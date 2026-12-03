// hyperframesEngine options against stand-ins for `@hyperframes/producer` and `@hyperframes/engine` (no
// Chrome): `workers` reaches the producer, `onPerf` gets the producer's perf summary, the compile switch
// (`HF_COMPILE_WORKER_ENTRY`) is set only when the host left it unset, and the warm browser: held between
// stills of one size, replaced for another size, released after its idle time and by `close()`, and dropped
// for good when the producer does not reuse it. The real producer reusing it (and drawing the same bytes as
// a cold render) is covered by png-engine.test.ts.
import { EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnginePerf } from '../src/engine.js';
import { tempDir } from './helpers.js';

class FakeBrowser extends EventEmitter {
	connected = true;
}

const state = vi.hoisted(() => ({
	jobs: [] as Record<string, unknown>[],
	/** Whether the producer's render opens its page in the held browser (the pool handed it over). */
	reuse: true,
	leases: [] as { browser: FakeBrowser; args: string[]; released: boolean }[],
	held: undefined as FakeBrowser | undefined,
	compileEnvObserved: [] as (string | undefined)[],
	leaseReleasedBeforeExecute: [] as boolean[],
	acquireGate: null as { started: () => void; release: Promise<void> } | null,
	onExecute: null as (() => Promise<void> | void) | null
}));

vi.mock('@hyperframes/producer', () => ({
	createRenderJob: (config: Record<string, unknown>) => {
		state.jobs.push(config);
		return { status: 'queued' as string, error: undefined as string | undefined, perfSummary: undefined as unknown };
	},
	resolveConfig: (config: unknown) => config,
	async executeRenderJob(job: { status: string; perfSummary?: unknown }, _projectDir: string, outputPath: string) {
		state.compileEnvObserved.push(process.env.HF_COMPILE_WORKER_ENTRY);
		state.leaseReleasedBeforeExecute.push(state.leases.every((lease) => lease.released));
		if (state.onExecute) await state.onExecute();
		const live = state.leases.filter((lease) => !lease.released);
		if (state.reuse && live.length > 0) live.at(-1)!.browser.emit('targetcreated');
		const config = state.jobs.at(-1)!;
		if (config.format === 'png-sequence') {
			await mkdir(outputPath, { recursive: true });
			await writeFile(join(outputPath, 'frame_000000.png'), 'png');
		}
		job.perfSummary = { stages: { compileMs: 4, captureMs: 40 }, workers: config.workers ?? 1, totalFrames: 1, captureAvgMs: 40, workerSizing: { boundBy: config.workers ? 'explicit' : 'contention' } };
		job.status = 'complete';
	}
}));

vi.mock('@hyperframes/engine', () => ({
	resolveConfig: () => ({ browserGpuMode: 'auto', browserTimeout: 1, protocolTimeout: 2 }),
	resolveBrowserGpuMode: async () => 'software',
	resolveHeadlessShellPath: () => '/fake/headless-shell',
	buildChromeArgs: (options: { width: number; height: number }) => [`--window-size=${options.width},${options.height}`],
	scaleProtocolTimeoutForComposition: (timeout: number) => timeout,
	async acquireBrowser(args: string[]) {
		if (state.acquireGate) {
			state.acquireGate.started();
			await state.acquireGate.release;
		}
		const lease = { browser: new FakeBrowser(), args, released: false };
		state.leases.push(lease);
		return {
			browser: lease.browser,
			captureMode: 'screenshot',
			async release() {
				lease.released = true;
			}
		};
	}
}));

const { COMPILE_ON_CALLING_THREAD, hyperframesEngine } = await import('../src/engine.js');

const dirs: string[] = [];
let dir = '';
beforeEach(async () => {
	dir = await tempDir();
	dirs.push(dir);
});
afterEach(() => {
	state.jobs.length = 0;
	state.leases.length = 0;
	state.reuse = true;
	state.compileEnvObserved.length = 0;
	state.leaseReleasedBeforeExecute.length = 0;
	state.acquireGate = null;
	state.onExecute = null;
	vi.useRealTimers();
});
afterAll(async () => {
	const { rm } = await import('node:fs/promises');
	await Promise.all(dirs.map((path) => rm(path, { recursive: true, force: true })));
});

const still = (name: string, size: { width?: number; height?: number } = { width: 640, height: 360 }) => ({
	projectDir: '/nowhere',
	outputPath: join(dir, `${name}.png`),
	fps: 30,
	frame: 0,
	signal: new AbortController().signal,
	...size
});

describe('hyperframesEngine options', () => {
	it('passes workers to video renders and reports the producer perf summary', async () => {
		const perfs: EnginePerf[] = [];
		const engine = hyperframesEngine({ workers: 3, onPerf: (perf) => perfs.push(perf) });
		await engine.renderVideo({ projectDir: '/nowhere', outputPath: join(dir, 'v.mp4'), format: 'mp4', fps: 30, quality: 'standard', signal: new AbortController().signal, onProgress: () => {} });
		expect(state.jobs[0]).toMatchObject({ workers: 3, format: 'mp4' });
		expect(perfs).toEqual([expect.objectContaining({ kind: 'video', workers: 3, workersBoundBy: 'explicit', totalFrames: 1, captureAvgMs: 40, stages: { compileMs: 4, captureMs: 40 } })]);
		await hyperframesEngine().renderVideo({ projectDir: '/nowhere', outputPath: join(dir, 'w.mp4'), format: 'mp4', fps: 30, quality: 'standard', signal: new AbortController().signal, onProgress: () => {} });
		expect(state.jobs[1]).not.toHaveProperty('workers');
	});

	it('scopes HF_COMPILE_WORKER_ENTRY around executeRenderJob unless the host set it', async () => {
		const before = process.env.HF_COMPILE_WORKER_ENTRY;
		try {
			delete process.env.HF_COMPILE_WORKER_ENTRY;
			const workerEngine = hyperframesEngine({ compileInWorker: true });
			const defaultEngine = hyperframesEngine();
			expect(process.env.HF_COMPILE_WORKER_ENTRY).toBeUndefined();

			await defaultEngine.renderFrame(still('default'));
			expect(process.env.HF_COMPILE_WORKER_ENTRY).toBeUndefined();

			await workerEngine.renderFrame(still('worker'));
			expect(process.env.HF_COMPILE_WORKER_ENTRY).toBeUndefined();

			process.env.HF_COMPILE_WORKER_ENTRY = '/host/compileWorker.js';
			await defaultEngine.renderFrame(still('host'));
			expect(process.env.HF_COMPILE_WORKER_ENTRY).toBe('/host/compileWorker.js');
			expect(state.compileEnvObserved).toEqual([COMPILE_ON_CALLING_THREAD, undefined, '/host/compileWorker.js']);
		} finally {
			if (before === undefined) delete process.env.HF_COMPILE_WORKER_ENTRY;
			else process.env.HF_COMPILE_WORKER_ENTRY = before;
		}
	});

	it('holds one warm browser per size, releases it after its idle time and on close()', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const perfs: EnginePerf[] = [];
		const engine = hyperframesEngine({ warmBrowserMs: 5_000, onPerf: (perf) => perfs.push(perf) });
		await engine.renderFrame(still('a'));
		await engine.renderFrame(still('b'));
		expect(state.leases.map((lease) => [lease.args[0], lease.released])).toEqual([['--window-size=640,360', false]]);
		// Another size: the first lease goes, a second is taken.
		await engine.renderFrame(still('c', { width: 320, height: 180 }));
		expect(state.leases.map((lease) => [lease.args[0], lease.released])).toEqual([
			['--window-size=640,360', true],
			['--window-size=320,180', false]
		]);
		expect(perfs.map((perf) => perf.warmBrowser)).toEqual(['hit', 'hit', 'hit']);
		// Idle for the warm time: released.
		await vi.advanceTimersByTimeAsync(5_000);
		expect(state.leases[1]!.released).toBe(true);
		// A new still warms up again; close() releases it.
		await engine.renderFrame(still('d'));
		expect(state.leases[2]!.released).toBe(false);
		await engine.close!();
		expect(state.leases[2]!.released).toBe(true);
	});

	it('stills without a size, or with warming off, run cold', async () => {
		const perfs: EnginePerf[] = [];
		await hyperframesEngine({ warmBrowserMs: 5_000, onPerf: (perf) => perfs.push(perf) }).renderFrame(still('a', {}));
		await hyperframesEngine({ onPerf: (perf) => perfs.push(perf) }).renderFrame(still('b'));
		expect(state.leases).toEqual([]);
		expect(perfs.map((perf) => perf.warmBrowser)).toEqual(['off', 'off']);
	});

	it('drops the warm browser for good when the producer launched its own', async () => {
		state.reuse = false;
		const perfs: EnginePerf[] = [];
		const logs: string[] = [];
		const engine = hyperframesEngine({ warmBrowserMs: 5_000, onPerf: (perf) => perfs.push(perf), log: (_level, message) => logs.push(message) });
		await engine.renderFrame(still('a'));
		await engine.renderFrame(still('b'));
		expect(perfs.map((perf) => perf.warmBrowser)).toEqual(['miss', 'off']);
		expect(state.leases).toHaveLength(1);
		expect(state.leases[0]!.released).toBe(true);
		expect(logs).toContain('[canvasforge] the producer did not reuse the warm browser; still renders launch their own browser');
	});

	it('releases an in-flight warm browser acquisition when close() races with renderFrame', async () => {
		let markStarted!: () => void;
		let releaseAcquire!: () => void;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const gate = new Promise<void>((resolve) => {
			releaseAcquire = resolve;
		});
		state.acquireGate = { started: markStarted, release: gate };

		const engine = hyperframesEngine({ warmBrowserMs: 5_000 });
		const pendingRender = engine.renderFrame(still('racing'));
		await started;

		const closing = engine.close!();
		releaseAcquire();
		await Promise.all([pendingRender, closing]);

		expect(state.leases).toHaveLength(1);
		expect(state.leases[0]!.released).toBe(true);
	});

	it('drops the warm browser on renderFrame failure or abort', async () => {
		const engine = hyperframesEngine({ warmBrowserMs: 5_000 });
		await engine.renderFrame(still('ok'));
		expect(state.leases[0]!.released).toBe(false);

		state.onExecute = () => {
			throw new Error('render boom');
		};
		await expect(engine.renderFrame(still('fail'))).rejects.toThrow('render boom');
		expect(state.leases[0]!.released).toBe(true);

		state.onExecute = null;
		await engine.renderFrame(still('re-warmed'));
		expect(state.leases[1]!.released).toBe(false);

		const controller = new AbortController();
		state.onExecute = () => {
			controller.abort(new Error('cancelled'));
		};
		await engine.renderFrame({ ...still('aborted'), signal: controller.signal });
		expect(state.leases[1]!.released).toBe(true);
	});

	it('drops the warm browser before starting renderVideo', async () => {
		const engine = hyperframesEngine({ warmBrowserMs: 5_000 });
		await engine.renderFrame(still('warm'));
		expect(state.leases[0]!.released).toBe(false);

		await engine.renderVideo({
			projectDir: '/nowhere',
			outputPath: join(dir, 'v.mp4'),
			format: 'mp4',
			fps: 30,
			quality: 'standard',
			signal: new AbortController().signal,
			onProgress: () => {}
		});
		expect(state.leases[0]!.released).toBe(true);
		expect(state.leaseReleasedBeforeExecute[1]).toBe(true);
	});
});
