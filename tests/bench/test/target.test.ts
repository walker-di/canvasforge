// The local server target of the server benches (CF-505): a failed start leaves no process or folder
// behind, `close()` returns after the server died from a signal, orphans reparented out of the
// server's process tree are still seen, and `heap()` forces a GC in the server through its loopback
// inspector. Stand-in server scripts, no render server or Chrome.
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GC_SCRIPT, inspectorUrl, parseHeapUsage } from '../server/inspector.js';
import { leftovers, localTarget, serverWorld, type Proc } from '../server/target.js';

let dir: string;
const pids: number[] = [];

const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!(await check())) {
		if (Date.now() > deadline) throw new Error('condition not met in time');
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

const pidFile = (name: string): string => join(dir, `${name}.pid`);
const readPid = async (name: string): Promise<number> => Number(await readFile(pidFile(name), 'utf8'));

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'cf-bench-target-test-'));
	// Never answers /health.
	await writeFile(join(dir, 'silent.mjs'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(pidFile('silent'))}, String(process.pid));\nsetInterval(() => {}, 1000);\n`);
	// Answers /health; on /orphan starts a helper that starts a grandchild (its command line names TMPDIR, as
	// Chrome's profile does) and exits, so the grandchild is reparented out of the server's tree.
	await writeFile(
		join(dir, 'healthy.mjs'),
		[
			"import { createServer } from 'node:http';",
			"import { spawn } from 'node:child_process';",
			"import { writeFileSync } from 'node:fs';",
			`writeFileSync(${JSON.stringify(pidFile('healthy'))}, String(process.pid));`,
			'let garbage;',
			'createServer((req, res) => {',
			// /garbage: 32 MB reachable only through a WeakRef; /alive: whether it still is.
			"  if (req.url === '/garbage') { garbage = new WeakRef({ bytes: new Uint8Array(32 * 1024 * 1024).fill(1) }); res.end('ok'); return; }",
			"  if (req.url === '/alive') { res.end(String(garbage?.deref() !== undefined)); return; }",
			"  if (req.url === '/orphan') {",
			"    const grandchild = `require('fs').writeFileSync(${JSON.stringify(" + JSON.stringify(pidFile('orphan')) + ')}, String(process.pid)); setInterval(() => {}, 1000)`;',
			"    const helper = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}, '--', '--user-data-dir=' + process.env.TMPDIR + '/profile'], { detached: true, stdio: 'ignore' }).unref()`;",
			"    spawn(process.execPath, ['-e', helper], { stdio: 'ignore' }).on('exit', () => res.end('ok'));",
			'    return;',
			'  }',
			"  res.end('ok');",
			"}).listen(Number(process.env.PORT), '127.0.0.1');"
		].join('\n')
	);
});

afterAll(async () => {
	for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
	await rm(dir, { recursive: true, force: true });
});

describe('localTarget', () => {
	it('kills the server and removes its folder when it does not start in time', async () => {
		const root = await mkdtemp(join(dir, 'root-'));
		await expect(localTarget({ script: join(dir, 'silent.mjs'), healthTimeoutMs: 1500, tmpRoot: root })).rejects.toThrow(/did not start/u);
		const pid = await readPid('silent');
		pids.push(pid);
		await until(() => !alive(pid));
		expect(await readdir(root)).toEqual([]);
	});

	it('close() returns when the server already died from a signal, and removes its folder', async () => {
		const root = await mkdtemp(join(dir, 'root-'));
		const target = await localTarget({ script: join(dir, 'healthy.mjs'), tmpRoot: root });
		const pid = await readPid('healthy');
		pids.push(pid);
		process.kill(pid, 'SIGKILL');
		await until(() => !alive(pid));
		await new Promise((resolve) => setTimeout(resolve, 100));
		const closed = await Promise.race([target.close().then(() => 'closed'), new Promise((resolve) => setTimeout(() => resolve('hung'), 5000))]);
		expect(closed).toBe('closed');
		expect(await readdir(root)).toEqual([]);
	});

	it('sees a process orphaned out of the server tree whose command line names the private folder', async () => {
		const root = await mkdtemp(join(dir, 'root-'));
		const target = await localTarget({ script: join(dir, 'healthy.mjs'), tmpRoot: root });
		try {
			await (await fetch(`${target.url}/orphan`)).text();
			await until(async () => (await readFile(pidFile('orphan'), 'utf8').catch(() => '')) !== '');
			const orphan = await readPid('orphan');
			pids.push(orphan);
			const server = await readPid('healthy');
			await until(async () => (await target.processes()).some((proc) => proc.pid === orphan && proc.ppid !== server));
			const procs = await target.processes();
			const found = procs.find((proc) => proc.pid === orphan)!;
			expect(found.ppid).not.toBe(server);
			expect(procs.some((proc) => proc.pid === server)).toBe(true);
		} finally {
			await target.close();
		}
	});
});

describe('heap()', () => {
	it('forces a full GC in the local server through its loopback inspector and returns its memoryUsage()', async () => {
		const root = await mkdtemp(join(dir, 'root-'));
		const target = await localTarget({ script: join(dir, 'healthy.mjs'), tmpRoot: root });
		try {
			pids.push(await readPid('healthy'));
			await (await fetch(`${target.url}/garbage`)).text();
			expect(await (await fetch(`${target.url}/alive`)).text()).toBe('true');
			const heap = await target.heap();
			expect(await (await fetch(`${target.url}/alive`)).text()).toBe('false');
			expect(heap.heapUsed).toBeGreaterThan(0);
			expect(heap.heapUsed).toBeLessThan(heap.heapTotal);
			expect(heap.rss).toBeGreaterThan(heap.heapUsed);
			// The 32 MB went with the GC.
			expect(heap.arrayBuffers).toBeLessThan(16 * 1024 * 1024);
		} finally {
			await target.close();
		}
	});

	it('reads the inspector URL only from a loopback banner and checks the client output', () => {
		expect(inspectorUrl('Debugger listening on ws://127.0.0.1:53211/2b7f0a4e-1c9d-4a8e-9f00-0123456789ab\nFor help, see: https://nodejs.org/en/docs/inspector\n')).toBe(
			'ws://127.0.0.1:53211/2b7f0a4e-1c9d-4a8e-9f00-0123456789ab'
		);
		expect(inspectorUrl('Debugger listening on ws://0.0.0.0:9229/abc')).toBeNull();
		expect(inspectorUrl('listening on 8080')).toBeNull();
		expect(parseHeapUsage('{"rss":5,"heapTotal":4,"heapUsed":3,"external":2,"arrayBuffers":1}').heapUsed).toBe(3);
		expect(() => parseHeapUsage('{"rss":5,"heapTotal":4,"heapUsed":3,"external":2}')).toThrow(/arrayBuffers/u);
		// The client refuses a non-loopback inspector.
		const refused = spawnSync(process.execPath, ['-e', GC_SCRIPT], { env: { ...process.env, CF_INSPECT_WS: 'ws://10.0.0.1:9229/x' }, encoding: 'utf8' });
		expect(refused.status).toBe(1);
		expect(refused.stderr).toMatch(/not a loopback inspector/u);
	});
});

describe('serverWorld', () => {
	const proc = (pid: number, ppid: number, comm: string, args = comm): Proc => ({ pid, ppid, state: 'S', comm, rssKb: 1000, args });

	it('adds orphans that name the private folder or were seen below the server, not unrelated processes', () => {
		const marker = '/tmp/cf-bench-server-abc';
		const seen = new Map<number, string>();
		const first = serverWorld([proc(100, 1, 'node'), proc(101, 100, 'chrome-headless-shell'), proc(102, 101, 'chrome-helper')], 100, marker, seen);
		expect(first.map((entry) => entry.pid)).toEqual([100, 101, 102]);
		// The shell was killed: its helper is reparented to 1; another helper names the profile; an unrelated
		// Chrome of the desktop and a reused pid with another name are not the server's.
		const table = [
			proc(100, 1, 'node'),
			proc(102, 1, 'chrome-helper'),
			proc(103, 1, 'chrome-gpu', `chrome-gpu --user-data-dir=${marker}/tmp/profile`),
			proc(104, 1, 'Google Chrome'),
			proc(101, 1, 'bash')
		];
		const world = serverWorld(table, 100, marker, seen);
		expect(world.map((entry) => entry.pid).sort()).toEqual([100, 102, 103]);
		expect(leftovers(world).map((entry) => entry.pid).sort()).toEqual([102, 103]);
	});
});

// `ps -ww` (full command lines) on this platform: the orphan scan reads them.
it('ps prints full command lines', () => {
	expect(spawnSync('ps', ['-A', '-ww', '-o', 'pid=,args='], { encoding: 'utf8' }).status).toBe(0);
});
