// Render-server benches (CF-505, plan section 2.14 and PRD section 8), against the container over HTTP in
// CI's stress workflow or a local `dist/server.js` (see target.ts):
//
// - KPI still: a 1080p PNG (the Studio demo cover at 1920 x 1080), one cold and five warm renders, timed
//   in process with `renderBundle` and a warm engine (`hyperframesEngine({ warmBrowserMs })`, the bundle
//   bytes to the written file: "JSON parse to final buffer") when this machine has the producer's headless
//   shell, and end to end over HTTP (POST to downloaded output; the server keeps its browser warm). Target
//   < 500 ms warm, reported, with where the time went (the server's `perf` log lines, LOG_RENDER_PERF=1).
// - KPI video factor: the first 10 s of the Studio demo at 1920 x 1080 and 30 fps to MP4 (H.264 + AAC),
//   render seconds over 10 s. Target < 4x real time on CPU, reported.
// - Stress: 50 sequential jobs in one server (stills, SVG, PDF, JPEG, MP4, WebM and a cancelled render
//   every tenth job). Hard gates: no Chrome (but the server's one warm browser) / FFmpeg child or zombie left
//   after any job and no Chrome at all once the warm browser's idle time passed, no temp folder
//   left in the work folder, the server's JS heap after a forced GC (jobs 41-50 vs 11-20 means) at most
//   4 % higher, and container RSS (window medians) within a loose 25 % band. External and ArrayBuffer
//   memory after GC are recorded.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hyperframesEngine, renderBundle, type EnginePerf, type JobInfo } from '@canvasforge/render-server';
import { fixtureBundle, outlinable2dBundle } from '../../../packages/render-server/test/helpers.js';
import { OUT } from '../paths.js';
import {
	HEAP_GC_TOLERANCE,
	RSS_TOLERANCE,
	SERVER_STRESS_JOBS,
	STILL_TARGET_MS,
	VIDEO_FACTOR_CPU_TARGET,
	flatness,
	median,
	metric,
	recordJson,
	type BenchRecord,
	type Metric
} from '../results.js';
import { onlyScenes } from '../scenes.js';
import { still1080Bundle, video1080Bundle } from './bundles.js';
import type { HeapUsage } from './inspector.js';
import { openTarget, parsePerfLines, settleChildren, type JobPerf, type Memory, type Target } from './target.js';

const WARM_STILLS = 5;
/**
 * Memory windows: jobs 11-20 (after every job kind, a cancel included, ran once: the server's modules, the
 * producer and V8's heap grow to their working size over the first round) against the last ten jobs.
 */
const WARMUP_WINDOW = { from: 11, to: 20 } as const;
const FINAL_WINDOW = { from: SERVER_STRESS_JOBS - 9, to: SERVER_STRESS_JOBS } as const;

let target: Target;
const dirs: string[] = [];

beforeAll(async () => {
	target = await openTarget();
	const health = await fetch(`${target.url}/health`);
	expect(health.status).toBe(200);
});

afterAll(async () => {
	await target?.close();
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const auth = (): Record<string, string> => ({ authorization: `Bearer ${target.token}` });

async function write(record: BenchRecord): Promise<void> {
	await mkdir(OUT, { recursive: true });
	await writeFile(join(OUT, `${record.bench}.json`), recordJson(record));
}

function environment(extra: Record<string, string> = {}): Record<string, string> {
	return { ...target.describe(), runnerCpus: `${cpus().length} x ${cpus()[0]?.model ?? 'unknown'}`, ...extra };
}

/** POST a job; returns its id. */
async function submit(bundle: Uint8Array, output: unknown): Promise<string> {
	const form = new FormData();
	form.set('bundle', new Blob([new Uint8Array(bundle)]), 'job.cfz');
	form.set('options', JSON.stringify({ output }));
	const response = await fetch(`${target.url}/render`, { method: 'POST', headers: auth(), body: form });
	expect(response.status, await response.clone().text()).toBe(202);
	return ((await response.json()) as { id: string }).id;
}

async function info(id: string): Promise<JobInfo> {
	return (await (await fetch(`${target.url}/render/${id}`, { headers: auth() })).json()) as JobInfo;
}

/** Poll every `intervalMs` until `accept` (default: a final status), failing after `timeoutMs`. */
async function poll(id: string, accept: (job: JobInfo) => boolean = (job) => ['succeeded', 'failed', 'cancelled'].includes(job.status), intervalMs = 25, timeoutMs = 20 * 60_000): Promise<JobInfo> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const job = await info(id);
		if (accept(job)) return job;
		if (['succeeded', 'failed', 'cancelled'].includes(job.status)) throw new Error(`job ended ${job.status}: ${JSON.stringify(job.error)}`);
		if (Date.now() > deadline) throw new Error(`job ${id} did not finish in time: ${JSON.stringify(job)}`);
		await new Promise((resolve) => setTimeout(resolve, intervalMs));
	}
}

/** One job over HTTP to completion with its output downloaded; wall time from POST to the last byte. */
async function httpJob(bundle: Uint8Array, output: unknown, intervalMs = 25): Promise<{ ms: number; job: JobInfo; bytes: Uint8Array }> {
	const started = performance.now();
	const id = await submit(bundle, output);
	const job = await poll(id, undefined, intervalMs);
	expect(job.status, JSON.stringify(job.error)).toBe('succeeded');
	const response = await fetch(`${target.url}/render/${id}/output`, { headers: auth() });
	expect(response.status).toBe(200);
	const bytes = new Uint8Array(await response.arrayBuffer());
	return { ms: performance.now() - started, job, bytes };
}

const ms = (value: number | undefined): string => (value === undefined ? '?' : `${Math.round(value)}`);

/** Medians of renderBundle's steps and the producer's main stages over `perfs`, as one line. */
function perfNote(perfs: readonly JobPerf[]): string {
	if (perfs.length === 0) return 'no perf lines in the server log';
	const med = (pick: (perf: JobPerf) => number | undefined): number | undefined => {
		const values = perfs.map(pick).filter((value): value is number => value !== undefined);
		return values.length === 0 ? undefined : median(values);
	};
	const steps = [...new Set(perfs.flatMap((perf) => Object.keys(perf.steps)))].map((step) => `${step} ${ms(med((perf) => perf.steps[step]))}`);
	const stages = ['compileMs', 'videoExtractMs', 'audioProcessMs', 'captureMs', 'encodeMs', 'assembleMs'].filter((stage) => perfs.some((perf) => perf.engine?.stages[stage] !== undefined)).map((stage) => `${stage.replace(/Ms$/u, '')} ${ms(med((perf) => perf.engine?.stages[stage]))}`);
	const workers = med((perf) => perf.engine?.workers);
	const warm = perfs.filter((perf) => perf.engine?.warmBrowser !== undefined);
	const hits = warm.filter((perf) => perf.engine?.warmBrowser === 'hit').length;
	return [
		`steps (ms, median of ${perfs.length}): ${steps.join(', ')}`,
		stages.length > 0 ? `producer stages (ms): ${stages.join(', ')}${workers !== undefined ? `, ${workers} capture worker(s)` : ''}` : '',
		warm.length > 0 ? `warm browser reused ${hits}/${warm.length}` : ''
	]
		.filter((part) => part !== '')
		.join('; ');
}

/** The producer's headless shell cached by `hyperframes browser ensure` (needed for an in-process still). */
function headlessShellCached(): boolean {
	if (process.env.PRODUCER_HEADLESS_SHELL_PATH) return existsSync(process.env.PRODUCER_HEADLESS_SHELL_PATH);
	return existsSync(join(process.env.HOME ?? '', '.cache/hyperframes/chrome'));
}

describe('render-server KPI benches (CF-505)', () => {
	it('a warm 1080p still: in process (JSON parse to final buffer) and over HTTP', async () => {
		const { bundle } = await still1080Bundle();
		const output = { kind: 'image', format: 'png', sceneId: 'cover' } as const;
		const metrics: Metric[] = [];
		const series: Record<string, number[]> = {};
		const notes: string[] = [];
		if (headlessShellCached()) {
			const workDir = await mkdtemp(join(tmpdir(), 'cf-bench-still-'));
			dirs.push(workDir);
			const times: number[] = [];
			const perfs: EnginePerf[] = [];
			// How a long-lived host renders stills: one engine that keeps its browser warm between them.
			const engine = hyperframesEngine({ warmBrowserMs: 60_000, onPerf: (perf) => perfs.push(perf) });
			for (let i = 0; i <= WARM_STILLS; i++) {
				const started = performance.now();
				const result = await renderBundle({ bundle, output, workDir, engine });
				times.push(performance.now() - started);
				const png = await readFile(result.path);
				expect(png.readUInt32BE(16), 'PNG width').toBe(1920);
				expect(png.readUInt32BE(20), 'PNG height').toBe(1080);
				await rm(result.path, { force: true });
			}
			await engine.close?.();
			series['inProcessMs'] = times.map(Math.round);
			const warm = median(times.slice(1));
			const warmPerfs = perfs.slice(1);
			notes.push(
				`In process, warm stills (producer, medians): ${perfNote(warmPerfs.map((perf) => ({ output: 'image/png', ms: perf.elapsedMs, steps: {}, engine: perf })))}.`
			);
			metrics.push(
				metric({
					id: 'still-in-process',
					label: '1080p PNG still, warm, renderBundle in process',
					value: warm,
					unit: 'ms',
					target: `< ${STILL_TARGET_MS} ms`,
					gate: 'report',
					limit: STILL_TARGET_MS,
					note: `median of ${WARM_STILLS} after a cold ${Math.round(times[0]!)} ms`
				})
			);
		} else {
			metrics.push({ id: 'still-in-process', label: '1080p PNG still, warm, renderBundle in process', value: null, unit: 'ms', target: `< ${STILL_TARGET_MS} ms`, gate: 'report', pass: null, note: 'no producer headless shell on this runner (measured over HTTP instead)' });
		}
		const http: number[] = [];
		const server: number[] = [];
		const ids: string[] = [];
		for (let i = 0; i <= WARM_STILLS; i++) {
			const { ms: elapsed, job, bytes } = await httpJob(bundle, output);
			ids.push(job.id);
			expect([new DataView(bytes.buffer).getUint32(16), new DataView(bytes.buffer).getUint32(20)]).toEqual([1920, 1080]);
			http.push(elapsed);
			server.push((job.seconds ?? 0) * 1000);
		}
		series['httpMs'] = http.map(Math.round);
		series['serverSeconds'] = server.map((ms) => ms / 1000);
		metrics.push(
			metric({
				id: 'still-http',
				label: '1080p PNG still, warm, over HTTP (POST to downloaded PNG)',
				value: median(http.slice(1)),
				unit: 'ms',
				target: `< ${STILL_TARGET_MS} ms`,
				gate: 'report',
				limit: STILL_TARGET_MS,
				note: `median of ${WARM_STILLS} after a cold ${Math.round(http[0]!)} ms; server-side job time ${median(server.slice(1)).toFixed(0)} ms (0.1 s resolution)`
			})
		);
		const logged = parsePerfLines(await target.logs());
		notes.push(
			`Over HTTP, warm stills: ${perfNote(ids.slice(1).flatMap((id) => logged.get(id) ?? []))}.`,
			'Each still is a one-frame png-sequence render by the HyperFrames producer: a fresh page loads the exported project, the CanvasForge runtime draws the frame with WebGL on SwiftShader (no GPU), and the page is captured. The engine keeps one browser warm between stills (a lease on the producer\'s browser pool) and has the producer compile on the calling thread (no worker thread per render); what is left is the page and the software-rasterised first draw.',
			'The SVG fast path (svg-fast-path record) is the hard gate for server stills (plan 2.14).'
		);
		await write({ bench: 'server-still', title: 'Server 1080p still (warm)', environment: environment(), metrics, series, notes, recordedAt: new Date().toISOString() });
		for (const entry of metrics) console.info(`${entry.label}: ${entry.value === null ? 'not measured' : `${entry.value.toFixed(0)} ms`} (${entry.note ?? ''})`);
	});

	it('the video render factor of a 10 s 1080p30 clip', async () => {
		const metrics: Metric[] = [];
		const videoNotes: string[] = [];
		if (!target.ffmpeg) {
			// Only on a development machine without a working FFmpeg; the container always has one.
			expect(target.mode).toBe('local');
			metrics.push({ id: 'video-factor', label: '10 s 1080p30 MP4 render factor', value: null, unit: 'x', target: `< ${VIDEO_FACTOR_CPU_TARGET}x on CPU`, gate: 'report', pass: null, note: 'no working FFmpeg on this machine; measured in the container by the stress workflow' });
		} else {
			const { doc, bundle } = await video1080Bundle();
			const durationS = doc.scenes.reduce((sum, scene) => sum + scene.durationMs, 0) / 1000;
			expect(durationS).toBe(10);
			const { ms, job, bytes } = await httpJob(bundle, { kind: 'video', format: 'mp4', quality: 'standard' }, 250);
			expect(bytes.length).toBeGreaterThan(10_000);
			const seconds = job.seconds ?? ms / 1000;
			const perf = parsePerfLines(await target.logs()).get(job.id);
			videoNotes.push(`Where the time went: ${perfNote(perf ? [perf] : [])}.`);
			metrics.push(
				metric({
					id: 'video-factor',
					label: '10 s 1080p30 MP4 render factor (render time / clip time)',
					value: seconds / durationS,
					unit: 'x',
					target: `< ${VIDEO_FACTOR_CPU_TARGET}x on CPU (< 1.5x on GPU)`,
					gate: 'report',
					limit: VIDEO_FACTOR_CPU_TARGET,
					note: `${seconds.toFixed(1)} s server-side (${(ms / 1000).toFixed(1)} s end to end incl. upload, VP9 transcode of the clip and download), ${(bytes.length / 2 ** 20).toFixed(1)} MiB`
				})
			);
		}
		await write({
			bench: 'server-video',
			title: 'Server video render factor (10 s, 1080p30)',
			environment: environment({ clip: 'first 10 s of the Studio demo at 1920 x 1080, 30 fps, quality standard' }),
			metrics,
			notes: [...videoNotes, 'The GitHub runner (4 vCPU, no GPU) stands in for the Cloudflare standard-4 instance (4 vCPU) of plan D12; spike S4 measures the real instance.'],
			recordedAt: new Date().toISOString()
		});
		console.info(`video factor: ${metrics[0]!.value === null ? metrics[0]!.note : `${metrics[0]!.value.toFixed(2)}x (${metrics[0]!.note})`}`);
	});
});

describe('render-server stress (CF-505)', () => {
	it(`${SERVER_STRESS_JOBS} sequential jobs leave no children, zombies or temp folders, and the heap after GC stays flat`, async () => {
		const svgPdf = (await outlinable2dBundle()).bundle;
		const twoD = (await fixtureBundle('2d')).bundle;
		const shortVideo = (await fixtureBundle('2d', (doc) => ({ ...doc, scenes: doc.scenes.map((scene) => ({ ...scene, durationMs: 1000 })) }))).bundle;
		const kinds: { name: string; bundle: Uint8Array; output: unknown; ffmpeg?: boolean; cancel?: boolean }[] = [
			{ name: 'png', bundle: twoD, output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 700 } },
			{ name: 'svg', bundle: svgPdf, output: { kind: 'svg', sceneId: 's1' } },
			{ name: 'mp4', bundle: shortVideo, output: { kind: 'video', format: 'mp4', quality: 'draft' }, ffmpeg: true },
			{ name: 'pdf', bundle: svgPdf, output: { kind: 'pdf' } },
			{ name: 'jpeg', bundle: twoD, output: { kind: 'image', format: 'jpeg', sceneId: 's2', scale: 0.5 }, ffmpeg: true },
			{ name: 'webm', bundle: shortVideo, output: { kind: 'video', format: 'webm', quality: 'draft' }, ffmpeg: true },
			{ name: 'png-s2', bundle: twoD, output: { kind: 'image', format: 'png', sceneId: 's2' } }
		];
		if (target.ffmpeg) {
			// The Studio demo's 3D scene (shared Three.js bridge in Chrome) with its video transcoded by FFmpeg first.
			const { doc } = await fixtureBundle('studio');
			const depth = await fixtureBundle('studio', () => onlyScenes(doc, ['depth']));
			kinds.push({ name: 'png-3d', bundle: depth.bundle, output: { kind: 'image', format: 'png', sceneId: 'depth' }, ffmpeg: true });
		}
		const usable = kinds.filter((kind) => target.ffmpeg || !kind.ffmpeg);
		const cancelKind = { name: 'cancelled', bundle: target.ffmpeg ? shortVideo : twoD, output: target.ffmpeg ? { kind: 'video', format: 'webm', quality: 'draft' } : { kind: 'image', format: 'png', sceneId: 's1' }, cancel: true };
		const memory: Memory[] = [];
		const heaps: HeapUsage[] = [];
		const done: string[] = [];
		const problems: string[] = [];
		const seconds: number[] = [];
		const tmpCounts: number[] = [];
		let k = 0;
		for (let index = 1; index <= SERVER_STRESS_JOBS; index++) {
			const kind = index % 10 === 0 ? cancelKind : usable[k++ % usable.length]!;
			const started = performance.now();
			if (kind.cancel) {
				const id = await submit(kind.bundle, kind.output);
				// Cancel while Chrome (or FFmpeg) runs.
				await poll(id, (job) => job.status === 'running' && job.progress.stage !== 'unpack', 25);
				const response = await fetch(`${target.url}/render/${id}`, { method: 'DELETE', headers: auth() });
				expect(((await response.json()) as JobInfo).status).toBe('cancelled');
			} else {
				await httpJob(kind.bundle, kind.output, 100);
			}
			seconds.push((performance.now() - started) / 1000);
			const left = await settleChildren(target);
			if (left.length > 0) problems.push(`job ${index} (${kind.name}): left ${left.map((proc) => `${proc.comm}[${proc.pid}] ${proc.state}`).join(', ')}`);
			const entries = await target.workEntries();
			const temps = entries.filter((entry) => entry.startsWith('.cf-render-'));
			if (temps.length > 0 || entries.length > 1) problems.push(`job ${index} (${kind.name}): work folder holds ${entries.join(', ')}`);
			// Two forced full GCs in the server first: the heap gate's sample, and RSS without garbage in it.
			heaps.push(await target.heap());
			memory.push(await target.memory());
			const tmp = await target.tmpEntries();
			if (tmp !== null) tmpCounts.push(tmp.length);
			done.push(kind.name);
		}
		const mb = (bytes: number): number => bytes / 2 ** 20;
		const heapUsed = heaps.map((entry) => mb(entry.heapUsed));
		const external = heaps.map((entry) => mb(entry.external));
		const arrayBuffers = heaps.map((entry) => mb(entry.arrayBuffers));
		const heapFlat = flatness(heapUsed, WARMUP_WINDOW, FINAL_WINDOW, HEAP_GC_TOLERANCE, 'growth');
		const externalFlat = flatness(external, WARMUP_WINDOW, FINAL_WINDOW, HEAP_GC_TOLERANCE, 'growth');
		const arrayBuffersFlat = flatness(arrayBuffers, WARMUP_WINDOW, FINAL_WINDOW, HEAP_GC_TOLERANCE, 'growth');
		const rss = memory.map((entry) => entry.rssKb / 1024);
		const flat = flatness(rss, WARMUP_WINDOW, FINAL_WINDOW, RSS_TOLERANCE, 'band', 'median');
		const serverRss = memory.map((entry) => entry.serverRssKb / 1024);
		const serverFlat = flatness(serverRss, WARMUP_WINDOW, FINAL_WINDOW, RSS_TOLERANCE, 'band');
		const windows = `jobs ${FINAL_WINDOW.from}-${FINAL_WINDOW.to} vs ${WARMUP_WINDOW.from}-${WARMUP_WINDOW.to}`;
		const round = (value: number): number => Math.round(value * 100) / 100;
		// The server's warm browser (WARM_BROWSER_MS, 30 s by default) must go once its idle time has passed.
		const final = await settleChildren(target, 60_000, { allowWarmBrowser: false });
		const metrics: Metric[] = [
			{ id: 'leftovers', label: 'Jobs leaving Chrome (beyond the warm browser) / FFmpeg children or zombies; any Chrome after the warm idle time', value: problems.filter((problem) => problem.includes('left')).length, unit: '', target: '0', gate: 'hard', pass: !problems.some((problem) => problem.includes('left')) && final.length === 0 },
			{ id: 'temp-folders', label: 'Jobs leaving temp folders or stale outputs', value: problems.filter((problem) => problem.includes('work folder')).length, unit: '', target: '0', gate: 'hard', pass: !problems.some((problem) => problem.includes('work folder')) },
			{
				id: 'heap-after-gc',
				label: `Server JS heap after forced GC (heapUsed), ${windows}`,
				value: heapFlat.change * 100,
				unit: '%',
				target: `at most +${HEAP_GC_TOLERANCE * 100} %`,
				gate: 'hard',
				pass: heapFlat.pass,
				note: `window means ${heapFlat.baseline.toFixed(2)} MB -> ${heapFlat.final.toFixed(2)} MB`
			},
			{
				id: 'external-after-gc',
				label: `Server external memory after forced GC, ${windows}`,
				value: externalFlat.change * 100,
				unit: '%',
				gate: 'report',
				pass: null,
				note: `window means ${externalFlat.baseline.toFixed(2)} MB -> ${externalFlat.final.toFixed(2)} MB`
			},
			{
				id: 'array-buffers-after-gc',
				label: `Server ArrayBuffer memory after forced GC, ${windows}`,
				value: arrayBuffersFlat.change * 100,
				unit: '%',
				gate: 'report',
				pass: null,
				note: `window means ${arrayBuffersFlat.baseline.toFixed(2)} MB -> ${arrayBuffersFlat.final.toFixed(2)} MB`
			},
			{
				id: 'rss',
				label: `RSS (window medians), ${windows}`,
				value: flat.change * 100,
				unit: '%',
				target: `within +/-${RSS_TOLERANCE * 100} % (loose band; the heap after GC is the leak gate)`,
				gate: 'hard',
				pass: flat.pass,
				note: `window medians ${flat.baseline.toFixed(1)} MB -> ${flat.final.toFixed(1)} MB; server process window means ${serverFlat.baseline.toFixed(1)} -> ${serverFlat.final.toFixed(1)} MB (${(serverFlat.change * 100).toFixed(1)} %)`
			},
			...(tmpCounts.length > 0
				? [
						metric({
							id: 'tmp-entries',
							label: `Entries in the container's /tmp after job ${SERVER_STRESS_JOBS} (Chrome and producer scratch files)`,
							value: tmpCounts[tmpCounts.length - 1]!,
							unit: '',
							target: `<= ${tmpCounts[WARMUP_WINDOW.to - 1]} (after job ${WARMUP_WINDOW.to})`,
							gate: 'hard',
							limit: tmpCounts[WARMUP_WINDOW.to - 1]!,
							compare: 'atMost'
						})
					]
				: []),
			metric({ id: 'job-seconds', label: 'Median job time (end to end)', value: median(seconds), unit: 's', gate: 'report' })
		];
		const cgroup = memory.map((entry) => entry.cgroupAnonKb).filter((value): value is number => value !== undefined);
		await write({
			bench: 'server-stress',
			title: `Render-server stress (${SERVER_STRESS_JOBS} sequential jobs)`,
			environment: environment({ jobs: done.join(' ') }),
			metrics,
			series: { heapUsedMb: heapUsed.map(round), externalMb: external.map(round), arrayBuffersMb: arrayBuffers.map(round), rssMb: rss.map((value) => Math.round(value * 10) / 10), serverRssMb: serverRss.map((value) => Math.round(value * 10) / 10), ...(cgroup.length > 0 ? { cgroupAnonMb: cgroup.map((value) => Math.round(value / 102.4) / 10) } : {}), ...(tmpCounts.length > 0 ? { tmpEntries: tmpCounts } : {}), jobSeconds: seconds.map((value) => Math.round(value * 10) / 10) },
			notes: [
				'After every job: the process table is polled up to 10 s for Chrome, chrome-headless-shell, FFmpeg or FFprobe processes and zombies; the work folder may hold only the last output (the server keeps one finished job).',
				`Heap gate: after every job the bench forces two full GCs in the server through its Node inspector on a loopback port (CDP HeapProfiler.collectGarbage; in the container the port is not published) and reads process.memoryUsage(). The mean heapUsed of ${windows} may grow at most ${HEAP_GC_TOLERANCE * 100} % (locally +1.3 to +1.9 % flat; +6.2 % with the 0.9 MB per MP4 job producer signal leak fixed in CF-505's follow-up). External and ArrayBuffer memory are recorded.`,
				`RSS is the sum of VmRSS over every process in the container (locally: the server process and its descendants), sampled after the children are gone and after the forced GC. It moves by about 40 MB either way with V8's heap headroom and the allocator, so it only has a loose +/-${RSS_TOLERANCE * 100} % band on window medians; compare window statistics, not single samples.`,
				target.mode === 'local'
					? 'Local mode: the process checks see the server, its descendants, and orphans reparented out of its tree when their command line names the server\'s private work / TMPDIR folder or they were seen below the server before. An orphaned helper whose command line names neither and that was never sampled under the server is not seen; only the container mode (all of /proc) rules that out.'
					: 'Container mode: the process checks read every process in the container from /proc, orphans included.',
				...problems
			],
			recordedAt: new Date().toISOString()
		});
		console.info(
			`stress: ${done.length} jobs, heap after GC ${heapFlat.baseline.toFixed(2)} -> ${heapFlat.final.toFixed(2)} MB (${(heapFlat.change * 100).toFixed(1)} %), external ${externalFlat.baseline.toFixed(2)} -> ${externalFlat.final.toFixed(2)} MB, arrayBuffers ${arrayBuffersFlat.baseline.toFixed(2)} -> ${arrayBuffersFlat.final.toFixed(2)} MB, RSS medians ${flat.baseline.toFixed(1)} -> ${flat.final.toFixed(1)} MB (${(flat.change * 100).toFixed(1)} %), problems: ${problems.length === 0 ? 'none' : problems.join('; ')}`
		);
		expect(problems).toEqual([]);
		expect(final).toEqual([]);
		if (tmpCounts.length > 0) expect(tmpCounts[tmpCounts.length - 1], `/tmp entries: ${tmpCounts.join(' ')}`).toBeLessThanOrEqual(tmpCounts[WARMUP_WINDOW.to - 1]!);
		expect(heapFlat.pass, `heap after GC ${heapFlat.baseline.toFixed(2)} -> ${heapFlat.final.toFixed(2)} MB: ${heapUsed.map((value) => value.toFixed(1)).join(' ')}`).toBe(true);
		expect(flat.pass, `RSS medians ${flat.baseline.toFixed(1)} -> ${flat.final.toFixed(1)} MB`).toBe(true);
	});
});
