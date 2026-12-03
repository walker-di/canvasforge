/**
 * Where the server benches send their jobs (CF-505): the render-server container over HTTP (CI's stress
 * workflow: `CF_RENDER_URL`, `CF_RENDER_TOKEN`, `CF_RENDER_CONTAINER`), or, without those, a local
 * `node packages/render-server/dist/server.js` started here (needs `bun run build` and the headless shell
 * `hyperframes browser ensure` caches). Both answer the same questions: the server's process table
 * (render children and zombies), its memory and its work folder.
 *
 * Locally the server runs with its work folder and its `TMPDIR` inside one private folder, so a Chrome or
 * FFmpeg process orphaned by a kill (reparented to launchd / init, out of the server's process tree) is
 * still found through its command line, which names that folder (Chrome's profile, FFmpeg's paths), or
 * because it was seen below the server before. The container mode reads the whole container's /proc.
 *
 * Both run the server with the Node inspector on a loopback port so `heap()` can force a GC in it and
 * read its JS heap (inspector.ts): in the container `node --inspect=127.0.0.1:9229 dist/server.js`,
 * started by the stress workflow without publishing that port; locally `--inspect=127.0.0.1:0`.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { renderLeftovers } from '../../../packages/render-server/test/processes.js';
import { ROOT } from '../paths.js';
import { CONTAINER_INSPECT_PORT, GC_SCRIPT, inspectorUrl, parseHeapUsage, type HeapUsage } from './inspector.js';

const run = promisify(execFile);

/** One process of the server's world (the container, or the server process and its descendants). */
export interface Proc {
	pid: number;
	ppid: number;
	/** `ps` / `/proc` state letter (`Z` = zombie). */
	state: string;
	comm: string;
	rssKb: number;
	/** Full command line (local mode; empty in the container). */
	args?: string;
}

/** Memory of the server's world after a job. */
export interface Memory {
	/** Sum of the resident set sizes of every process (kB): the plan's "container RSS". */
	rssKb: number;
	/** Resident set of the server (Node) process alone (kB). */
	serverRssKb: number;
	/** cgroup v2 anonymous memory of the container (kB), when readable. */
	cgroupAnonKb?: number;
}

export interface Target {
	mode: 'container' | 'local';
	url: string;
	token: string;
	/** The process table (container) or the server and its descendants (local). */
	processes(): Promise<Proc[]>;
	memory(): Promise<Memory>;
	/** The server's `process.memoryUsage()` after two forced full GCs (through its loopback inspector). */
	heap(): Promise<HeapUsage>;
	/** Entries of the server's work folder. */
	workEntries(): Promise<string[]>;
	/** Entries of the system temp folder (`/tmp` in the container), where Chrome and the producer keep their own files; `null` locally (shared with every other process). */
	tmpEntries(): Promise<string[] | null>;
	/** Whether this target has a working FFmpeg (the container always does). */
	ffmpeg: boolean;
	/** The server's log so far (stdout and stderr): its `perf` lines (`LOG_RENDER_PERF=1`) say where each job's time went. */
	logs(): Promise<string>;
	describe(): Record<string, string>;
	close(): Promise<void>;
}

/**
 * Render children a finished job must not leave among `procs`: FFmpeg / FFprobe, zombies, and Chrome other than
 * the server's one warm browser (`WARM_BROWSER_MS`; `allowWarmBrowser` false counts every Chrome process).
 * The rule is the Docker integration tests' (packages/render-server/test/processes.ts).
 */
export function leftovers(procs: readonly Proc[], options: { allowWarmBrowser?: boolean } = {}): Proc[] {
	return renderLeftovers(procs, options);
}

/** Poll until no render child or zombie is left (up to `waitMs`); returns what is left. */
export async function settleChildren(target: Target, waitMs = 10_000, options: { allowWarmBrowser?: boolean } = {}): Promise<Proc[]> {
	const deadline = Date.now() + waitMs;
	for (;;) {
		const left = leftovers(await target.processes(), options);
		if (left.length === 0 || Date.now() >= deadline) return left;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
}

// ---------------------------------------------------------------- container

/** Node script run in the container: the process table from /proc (the slim image has no procps). */
const PROC_SCRIPT = `const fs=require('fs');const out=[];for(const d of fs.readdirSync('/proc')){if(!/^[0-9]+$/.test(d)||d===String(process.pid))continue;try{const s=fs.readFileSync('/proc/'+d+'/stat','utf8');const m=/^(\\d+) \\((.*)\\) (\\S) (\\d+)/.exec(s);const st=fs.readFileSync('/proc/'+d+'/status','utf8');const r=/VmRSS:\\s+(\\d+)/.exec(st);if(m)out.push({pid:+m[1],comm:m[2],state:m[3],ppid:+m[4],rssKb:r?+r[1]:0});}catch{}}let anon=null;try{const ms=fs.readFileSync('/sys/fs/cgroup/memory.stat','utf8');const a=/^anon (\\d+)$/m.exec(ms);if(a)anon=Math.round(+a[1]/1024);}catch{}process.stdout.write(JSON.stringify({procs:out,anon}));`;

function containerTarget(url: string, token: string, container: string, workDir: string): Target {
	const snapshot = async (): Promise<{ procs: Proc[]; anon: number | null }> => {
		const { stdout } = await run('docker', ['exec', container, 'node', '-e', PROC_SCRIPT], { maxBuffer: 4 * 1024 * 1024 });
		return JSON.parse(stdout) as { procs: Proc[]; anon: number | null };
	};
	return {
		mode: 'container',
		url,
		token,
		ffmpeg: true,
		async processes() {
			return (await snapshot()).procs;
		},
		async memory() {
			const { procs, anon } = await snapshot();
			const server = procs.find((proc) => proc.comm === 'node' && proc.ppid === 1) ?? procs.find((proc) => proc.comm === 'node');
			return { rssKb: procs.reduce((sum, proc) => sum + proc.rssKb, 0), serverRssKb: server?.rssKb ?? 0, ...(anon !== null ? { cgroupAnonKb: anon } : {}) };
		},
		async heap() {
			try {
				const { stdout } = await run('docker', ['exec', container, 'node', '-e', GC_SCRIPT], { maxBuffer: 1024 * 1024 });
				return parseHeapUsage(stdout);
			} catch (error) {
				throw new Error(`cannot read the server's heap through its inspector: start the container with \`node --inspect=127.0.0.1:${CONTAINER_INSPECT_PORT} dist/server.js\` (port not published): ${String(error)}`);
			}
		},
		async workEntries() {
			const { stdout } = await run('docker', ['exec', container, 'node', '-e', `const fs=require('fs');let e=[];try{e=fs.readdirSync(${JSON.stringify(workDir)})}catch{}process.stdout.write(JSON.stringify(e))`]);
			return JSON.parse(stdout) as string[];
		},
		async tmpEntries() {
			const { stdout } = await run('docker', ['exec', container, 'node', '-e', `process.stdout.write(JSON.stringify(require('fs').readdirSync('/tmp')))`]);
			return JSON.parse(stdout) as string[];
		},
		async logs() {
			const { stdout, stderr } = await run('docker', ['logs', container], { maxBuffer: 64 * 1024 * 1024 });
			return `${stdout}\n${stderr}`;
		},
		describe: () => ({ mode: 'container (HTTP)', container, workDir }),
		async close() {}
	};
}

// ---------------------------------------------------------------- local

async function psTable(): Promise<Proc[]> {
	// Two calls: `comm` and `args` may both hold spaces, so each goes last in its own table.
	const [table, commands] = await Promise.all([
		run('ps', ['-A', '-o', 'pid=,ppid=,stat=,rss=,comm='], { maxBuffer: 16 * 1024 * 1024 }),
		run('ps', ['-A', '-ww', '-o', 'pid=,args='], { maxBuffer: 64 * 1024 * 1024 })
	]);
	const args = new Map(
		commands.stdout
			.split('\n')
			.map((line) => /^\s*(\d+)\s+(.*)$/u.exec(line))
			.filter((match): match is RegExpExecArray => match !== null)
			.map((match) => [Number(match[1]), match[2]!] as const)
	);
	return table.stdout
		.split('\n')
		.map((line) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/u.exec(line))
		.filter((match): match is RegExpExecArray => match !== null)
		.map((match) => ({ pid: Number(match[1]), ppid: Number(match[2]), state: match[3]!, rssKb: Number(match[4]), comm: match[5]!.trim(), args: args.get(Number(match[1])) ?? '' }));
}

/** `root` and every process below it. */
function descendants(table: readonly Proc[], root: number): Proc[] {
	const out: Proc[] = [];
	const queue = [root];
	while (queue.length > 0) {
		const pid = queue.shift()!;
		for (const proc of table) {
			if (proc.pid === pid && !out.includes(proc)) out.push(proc);
			if (proc.ppid === pid) queue.push(proc.pid);
		}
	}
	return out;
}

/**
 * The local server's world in a process table: the server and its descendants, plus processes that left
 * the tree (orphans reparented to launchd / init) yet still belong to it: their command line names the
 * server's private folder `marker`, or they were seen below the server before (`seen`: pid to `comm`,
 * updated here; a reused pid with another `comm` does not count).
 */
export function serverWorld(table: readonly Proc[], serverPid: number, marker: string, seen: Map<number, string>): Proc[] {
	const world = descendants(table, serverPid);
	for (const proc of world) seen.set(proc.pid, proc.comm);
	for (const proc of table) {
		if (world.includes(proc)) continue;
		if ((marker !== '' && (proc.args ?? '').includes(marker)) || seen.get(proc.pid) === proc.comm) world.push(proc);
	}
	return world;
}

/** Whether `ffmpeg -version` runs here (the development machine's FFmpeg may be broken). */
export async function ffmpegWorks(): Promise<boolean> {
	try {
		await run(process.env.HYPERFRAMES_FFMPEG_PATH ?? 'ffmpeg', ['-hide_banner', '-version']);
		return true;
	} catch {
		return false;
	}
}

/** Options of {@link localTarget} (tests start a stand-in server script). */
export interface LocalTargetOptions {
	/** The server script run with `node` (default `packages/render-server/dist/server.js`). */
	script?: string;
	/** How long to wait for `/health` (default 30 s). */
	healthTimeoutMs?: number;
	/** Folder the private `cf-bench-server-*` folder is made in (default the system temp folder). */
	tmpRoot?: string;
}

/** A local server process with a private work and temp folder; on a failed start both are cleaned up. */
export async function localTarget(options: LocalTargetOptions = {}): Promise<Target> {
	const token = randomBytes(24).toString('hex');
	const root = await mkdtemp(join(options.tmpRoot ?? tmpdir(), 'cf-bench-server-'));
	const workDir = join(root, 'work');
	const tmp = join(root, 'tmp');
	let child: ChildProcess | undefined;
	const stop = async (): Promise<void> => {
		if (child && child.exitCode === null && child.signalCode === null) {
			const exited = new Promise((resolve) => child!.once('exit', resolve));
			child.kill('SIGTERM');
			const timer = setTimeout(() => child!.kill('SIGKILL'), 10_000);
			await exited;
			clearTimeout(timer);
		}
		await rm(root, { recursive: true, force: true });
	};
	try {
		await mkdir(workDir);
		await mkdir(tmp);
		const port = 18_000 + Math.floor(Math.random() * 2000);
		// `CF_BENCH_SERVER_NODE_ARGS`: extra Node flags for the local server (e.g. `--expose-gc --import <probe>` when hunting a leak).
		const nodeArgs = (process.env.CF_BENCH_SERVER_NODE_ARGS ?? '').split(' ').filter((arg) => arg !== '');
		// The inspector on an ephemeral loopback port, for `heap()`; its URL is read from stderr.
		const spawned: ChildProcess = spawn('node', ['--inspect=127.0.0.1:0', ...nodeArgs, options.script ?? join(ROOT, 'packages/render-server/dist/server.js')], {
			// TMPDIR: Chrome's profile and the producer's scratch files land in the private folder too.
			env: { ...process.env, TOKEN: token, PORT: String(port), HOST: '127.0.0.1', WORK_DIR: workDir, TMPDIR: tmp, LOG_RENDER_PERF: '1' },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		child = spawned;
		let log = '';
		let stderr = '';
		// The whole log is kept (the benches read its perf lines); a few hundred jobs write well under a megabyte.
		spawned.stdout?.on('data', (chunk: Buffer) => (log += chunk.toString()));
		spawned.stderr?.on('data', (chunk: Buffer) => {
			log += chunk.toString();
			// Only the start (the inspector's banner) is needed.
			if (stderr.length < 64 * 1024) stderr += chunk.toString();
		});
		const url = `http://127.0.0.1:${port}`;
		const deadline = Date.now() + (options.healthTimeoutMs ?? 30_000);
		for (;;) {
			try {
				if ((await fetch(`${url}/health`)).ok) break;
			} catch {
				// not listening yet
			}
			if (spawned.exitCode !== null || spawned.signalCode !== null || Date.now() > deadline) throw new Error(`the local render server did not start (run bun run build first): ${log}`);
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
		const pid = spawned.pid!;
		const ffmpeg = await ffmpegWorks();
		const seen = new Map<number, string>();
		const world = async (): Promise<Proc[]> => serverWorld(await psTable(), pid, root, seen);
		return {
			mode: 'local',
			url,
			token,
			ffmpeg,
			processes: world,
			async memory() {
				const procs = await world();
				return { rssKb: procs.reduce((sum, proc) => sum + proc.rssKb, 0), serverRssKb: procs.find((proc) => proc.pid === pid)?.rssKb ?? 0 };
			},
			async heap() {
				const ws = inspectorUrl(stderr);
				if (ws === null) throw new Error(`the local server printed no inspector URL: ${stderr.slice(0, 2000)}`);
				const { stdout } = await run('node', ['-e', GC_SCRIPT], { env: { ...process.env, CF_INSPECT_WS: ws }, maxBuffer: 1024 * 1024 });
				return parseHeapUsage(stdout);
			},
			async workEntries() {
				return readdir(workDir).catch(() => []);
			},
			async tmpEntries() {
				return null;
			},
			async logs() {
				return log;
			},
			describe: () => ({ mode: 'local dist/server.js', node: process.version, platform: `${process.platform} ${process.arch}`, ffmpeg: ffmpeg ? 'working' : 'not working (video and FFmpeg outputs skipped)' }),
			close: stop
		};
	} catch (error) {
		await stop();
		throw error;
	}
}

/** The container when `CF_RENDER_URL`, `CF_RENDER_TOKEN` and `CF_RENDER_CONTAINER` are set, else a local server process. */
export async function openTarget(): Promise<Target> {
	const url = process.env.CF_RENDER_URL ?? '';
	const token = process.env.CF_RENDER_TOKEN ?? '';
	const container = process.env.CF_RENDER_CONTAINER ?? '';
	if (url || token || container) {
		if (!url || !token || !container) throw new Error('set all of CF_RENDER_URL, CF_RENDER_TOKEN and CF_RENDER_CONTAINER, or none (local server)');
		// The image's default work folder (`<tmpdir>/canvasforge-render`, tmpdir /tmp) unless WORK_DIR overrides it.
		return containerTarget(url, token, container, process.env.CF_RENDER_WORK_DIR ?? '/tmp/canvasforge-render');
	}
	return localTarget();
}

/** One job's `perf` line of the server log (`LOG_RENDER_PERF=1`, packages/render-server/src/app.ts). */
export interface JobPerf {
	output: string;
	ms: number;
	/** Milliseconds per renderBundle step (`unpack`, `transcode`, `export`, `render`, `convert`, ...). */
	steps: Record<string, number>;
	engine?: { kind: string; elapsedMs: number; stages: Record<string, number>; workers?: number; totalFrames?: number; captureAvgMs?: number; warmBrowser?: string };
}

/** The `perf` lines of `log` by job id. */
export function parsePerfLines(log: string): Map<string, JobPerf> {
	const out = new Map<string, JobPerf>();
	for (const match of log.matchAll(/canvasforge render ([0-9a-f-]{36}) perf (\{.*\})$/gmu)) {
		try {
			out.set(match[1]!, JSON.parse(match[2]!) as JobPerf);
		} catch {
			// a line cut by the log driver
		}
	}
	return out;
}
