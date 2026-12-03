/**
 * The frame engine: what draws an exported HyperFrames mode 1 project in
 * headless Chrome and encodes it (plan D10, section 2.12 step 5). The
 * default is the HyperFrames producer (`@hyperframes/producer` 0.9.107,
 * loaded on first use, D17); tests and other hosts can pass their own.
 */
import { readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type * as HyperframesEngine from '@hyperframes/engine';
import type * as HyperframesProducer from '@hyperframes/producer';

/** A video render request: the project folder (with `index.html`) to `outputPath`. */
export interface EngineVideoJob {
	projectDir: string;
	outputPath: string;
	format: 'mp4' | 'webm';
	fps: number;
	quality: 'draft' | 'standard' | 'high';
	signal: AbortSignal;
	/** Fraction 0..1 of the render. */
	onProgress: (fraction: number) => void;
}

/** A still: frame `frame` (at `fps`) of the project as a PNG at `outputPath`. */
export interface EngineFrameJob {
	projectDir: string;
	outputPath: string;
	fps: number;
	frame: number;
	signal: AbortSignal;
	/** The project's canvas size in CSS pixels, when known (lets a warm browser of that size be reused). */
	width?: number;
	height?: number;
}

/** Renders exported projects. Implementations must stop (and kill their children) when `signal` aborts. */
export interface RenderEngine {
	renderVideo(job: EngineVideoJob): Promise<void>;
	renderFrame(job: EngineFrameJob): Promise<void>;
	/** Releases what the engine keeps between renders (a warm browser). Optional; renders may follow and warm up again. */
	close?(): Promise<void>;
}

/** Where one render's time went, from the producer's own perf summary. */
export interface EnginePerf {
	kind: 'video' | 'frame';
	/** Wall time of the producer call. */
	elapsedMs: number;
	/** The producer's stage times (`compileMs`, `videoExtractMs`, `captureMs`, `encodeMs`, ...). */
	stages: Record<string, number>;
	workers?: number;
	/** Why the producer chose that many capture workers (its `workerSizing.boundBy`), when it sized them itself. */
	workersBoundBy?: string;
	totalFrames?: number;
	captureAvgMs?: number;
	/** Stills: whether the warm browser was reused (`hit`), not used (`miss`) or not enabled (`off`). */
	warmBrowser?: 'hit' | 'miss' | 'off';
}

/** Options of {@link hyperframesEngine}. */
export interface HyperframesEngineOptions {
	/** The `chrome-headless-shell` binary; default the one `npx hyperframes browser ensure` cached (or `PRODUCER_HEADLESS_SHELL_PATH`). */
	chromePath?: string;
	/** Producer log lines (default: dropped). */
	log?: (level: 'error' | 'warn' | 'info' | 'debug', message: string, meta?: Record<string, unknown>) => void;
	/**
	 * Keep one headless browser warm between stills, for this many milliseconds after the last one (default 0: off,
	 * every still launches its own browser). The engine holds a lease on the producer's browser pool with the same
	 * launch fingerprint the producer computes for a one-frame PNG render, so the producer reuses that browser
	 * instead of launching one. A still of another size replaces it; {@link RenderEngine.close} releases it. A warm
	 * browser keeps a Chrome process (and Node's event loop) alive until it is released, so it suits servers, not
	 * one-shot scripts.
	 */
	warmBrowserMs?: number;
	/**
	 * Compile each project on a fresh worker thread, as the producer does by default (`true`), or on this thread
	 * (default `false`). Producer 0.9.107 starts a worker thread per render for the compile step and loads its
	 * modules there each time: about 0.35 s (Apple M-series) to 0.7 s (4 vCPU runner) per render, while the compile
	 * of an exported CanvasForge project itself takes a few milliseconds. The producer has no option for this, only
	 * the process-wide `HF_COMPILE_WORKER_ENTRY` variable: when it is unset, `false` sets it to a path that does
	 * not exist, which makes the producer compile on the calling thread (without its compile deadline; the render's
	 * wall-clock limit still applies). A value the host set is left alone.
	 */
	compileInWorker?: boolean;
	/** Called after each producer render with where its time went. */
	onPerf?: (perf: EnginePerf) => void;
	/**
	 * Chrome capture workers per video render (default: the producer's automatic sizing). Producer 0.9.107 sizes
	 * workers from the CPU count and a capture-cost estimate; on a 4-vCPU host it picks one worker for a CanvasForge
	 * export (`boundBy: contention`), and 2-4 explicit workers rendered no faster there (each frame is a CPU-bound
	 * SwiftShader draw). A number here is passed as the render's `workers`, for hosts with more cores.
	 */
	workers?: number;
}

/** `HF_COMPILE_WORKER_ENTRY` value that makes producer 0.9.107 compile on the calling thread (a file that never exists). */
export const COMPILE_ON_CALLING_THREAD = '/nonexistent/canvasforge-compile-on-calling-thread.js';

type Producer = typeof HyperframesProducer;
let producer: Promise<Producer> | undefined;

/** `@hyperframes/producer`, imported once on first use. */
function loadProducer(): Promise<Producer> {
	producer ??= import('@hyperframes/producer').catch((error: unknown) => {
		producer = undefined;
		throw error;
	});
	return producer;
}

type Engine = typeof HyperframesEngine;
type Lease = Awaited<ReturnType<Engine['acquireBrowser']>>;
let engineModule: Promise<Engine> | undefined;

/** `@hyperframes/engine` (the producer's own browser pool and launch arguments), imported once on first use. */
function loadEngine(): Promise<Engine> {
	engineModule ??= import('@hyperframes/engine').catch((error: unknown) => {
		engineModule = undefined;
		throw error;
	});
	return engineModule;
}

/**
 * A lease on the producer's browser pool with the launch fingerprint producer 0.9.107 computes for a one-frame
 * `png-sequence` render of a `width` x `height` project: the same steps as the engine's `createCaptureSession`
 * (headless shell, GPU mode probe, `buildChromeArgs` in screenshot mode, the producer's protocol timeout scaled to
 * the canvas). While the lease is held the pool keeps that browser, and the producer's own `acquireBrowser` gets
 * it instead of launching one. If the producer computes another fingerprint (another version, a page-network
 * restriction), it launches its own browser as before: `renderFrame` notices and drops the lease.
 */
async function acquireWarmBrowser(chromePath: string | undefined, width: number, height: number, signal: AbortSignal): Promise<Lease> {
	const hfe = await loadEngine();
	const config = hfe.resolveConfig(chromePath ? { chromePath } : undefined);
	const browserGpuMode = await hfe.resolveBrowserGpuMode(config.browserGpuMode, { chromePath: hfe.resolveHeadlessShellPath(config), browserTimeout: config.browserTimeout });
	const args = hfe.buildChromeArgs({ width, height, captureMode: 'screenshot', requiresWebGpu: false }, { ...config, browserGpuMode });
	return hfe.acquireBrowser(args, {
		...config,
		forceScreenshot: true,
		protocolTimeout: hfe.scaleProtocolTimeoutForComposition(config.protocolTimeout, { width, height }),
		signal
	});
}

/**
 * The HyperFrames producer as a {@link RenderEngine}: `createRenderJob` +
 * `executeRenderJob` for video (H.264 + AAC MP4, VP9 + Opus WebM), and a
 * one-frame `png-sequence` render (`range` of one frame) for stills.
 * Chrome and FFmpeg are found by the producer itself (the cached headless
 * shell; FFmpeg on `PATH` or `HYPERFRAMES_FFMPEG_PATH`).
 */
export function hyperframesEngine(options: HyperframesEngineOptions = {}): RenderEngine {
	const logger = {
		error: (message: string, meta?: Record<string, unknown>) => options.log?.('error', message, meta),
		warn: (message: string, meta?: Record<string, unknown>) => options.log?.('warn', message, meta),
		info: (message: string, meta?: Record<string, unknown>) => options.log?.('info', message, meta),
		debug: (message: string, meta?: Record<string, unknown>) => options.log?.('debug', message, meta),
		isLevelEnabled: () => options.log !== undefined
	};
	const producerConfig = (hf: Producer) => (options.chromePath ? { producerConfig: hf.resolveConfig({ chromePath: options.chromePath }) } : {});
	const warmMs = Math.max(0, options.warmBrowserMs ?? 0);
	let warm: { key: string; lease: Lease; generation: number; timer?: ReturnType<typeof setTimeout> } | undefined;
	/** Set when the producer did not reuse a warm browser: warming is pointless with this producer and setup. */
	let warmUnsupported = false;
	let warmGeneration = 0;
	let warming: Promise<void> = Promise.resolve();
	const releaseHeld = async (): Promise<void> => {
		const held = warm;
		warm = undefined;
		if (!held) return;
		if (held.timer) clearTimeout(held.timer);
		await held.lease.release().catch(() => undefined);
	};
	const dropWarm = async (): Promise<void> => {
		const targetGeneration = ++warmGeneration;
		const step = warming.then(async () => {
			if (warm && warm.generation <= targetGeneration) await releaseHeld();
		});
		warming = step.then(
			() => undefined,
			() => undefined
		);
		await step;
	};
	const report = (perf: Omit<EnginePerf, 'stages' | 'workers' | 'workersBoundBy' | 'totalFrames' | 'captureAvgMs'>, job: ReturnType<Producer['createRenderJob']>): void => {
		if (!options.onPerf) return;
		const summary = job.perfSummary;
		options.onPerf({
			...perf,
			stages: { ...(summary?.stages ?? {}) },
			...(summary?.workers !== undefined ? { workers: summary.workers } : {}),
			...(summary?.workerSizing?.boundBy !== undefined ? { workersBoundBy: String(summary.workerSizing.boundBy) } : {}),
			...(summary?.totalFrames !== undefined ? { totalFrames: summary.totalFrames } : {}),
			...(summary?.captureAvgMs !== undefined ? { captureAvgMs: summary.captureAvgMs } : {})
		});
	};
	const run = async (hf: Producer, job: ReturnType<Producer['createRenderJob']>, projectDir: string, outputPath: string, signal: AbortSignal, onProgress?: (fraction: number) => void): Promise<void> => {
		signal.throwIfAborted();
		// The producer gets a private signal per render, aborted once the render settles. Producer 0.9.107's
		// `encodeWhileCapturing` (H.264 MP4 with JPEG capture and several capture workers) builds
		// `AbortSignal.any([input.abortSignal, stop.signal])` and adds an abort listener that it never
		// removes. Node keeps such a composite signal alive while it has listeners and none of its sources
		// has aborted; after a successful render neither source does, so every MP4 job retained the
		// listener's closure (the render input, about 1 MB with the HyperFrames runtime script) for the life
		// of the process. Aborting the private signal once the render settles lets Node drop the composite.
		// Upstream, the producer should remove that listener (or abort `stop`) when the encode ends; this
		// scope can go once a pinned producer does.
		const scope = new AbortController();
		const forward = (): void => scope.abort(signal.reason);
		signal.addEventListener('abort', forward, { once: true });
		const previousCompileWorkerEntry = process.env.HF_COMPILE_WORKER_ENTRY;
		const overrideCompileWorkerEntry = options.compileInWorker !== true && previousCompileWorkerEntry === undefined;
		if (overrideCompileWorkerEntry) process.env.HF_COMPILE_WORKER_ENTRY = COMPILE_ON_CALLING_THREAD;
		try {
			await hf.executeRenderJob(
				job,
				projectDir,
				outputPath,
				(state) => {
					onProgress?.(Math.min(1, Math.max(0, state.progress / 100)));
				},
				scope.signal
			);
		} finally {
			if (overrideCompileWorkerEntry) {
				if (previousCompileWorkerEntry === undefined) delete process.env.HF_COMPILE_WORKER_ENTRY;
				else process.env.HF_COMPILE_WORKER_ENTRY = previousCompileWorkerEntry;
			}
			signal.removeEventListener('abort', forward);
			scope.abort(new Error('render settled'));
		}
		if (job.status !== 'complete') throw new Error(job.error ?? `HyperFrames render ended as ${job.status}`);
	};
	return {
		async renderVideo(request) {
			request.signal.throwIfAborted();
			await dropWarm();
			const hf = await loadProducer();
			const job = hf.createRenderJob({
				fps: request.fps,
				quality: request.quality,
				format: request.format,
				...(options.workers !== undefined ? { workers: options.workers } : {}),
				logger,
				...producerConfig(hf)
			});
			const started = performance.now();
			await run(hf, job, request.projectDir, request.outputPath, request.signal, request.onProgress);
			report({ kind: 'video', elapsedMs: performance.now() - started }, job);
		},
		async renderFrame(request) {
			const hf = await loadProducer();
			const outDir = `${request.outputPath}.frames`;
			// The frame's start and end rounded to frames by the producer: exactly [frame, frame + 1).
			const job = hf.createRenderJob({
				fps: request.fps,
				quality: 'high',
				format: 'png-sequence',
				range: { startSeconds: request.frame / request.fps, endSeconds: (request.frame + 1) / request.fps },
				logger,
				...producerConfig(hf)
			});
			// A warm browser of this size: reuse the one held, or launch and hold one (the producer then gets it from the pool).
			let lease: Lease | undefined;
			if (warmMs > 0 && !warmUnsupported && request.width !== undefined && request.height !== undefined) {
				const { width, height } = request;
				// Serialised, so concurrent stills never hold two leases (the pool counts both; dropping one keeps the other).
				const step = warming.then(async () => {
					const generation = warmGeneration;
					const key = `${width}x${height}`;
					if (warm && (warm.key !== key || !warm.lease.browser.connected)) await releaseHeld();
					if (!warm) {
						try {
							const acquired = await acquireWarmBrowser(options.chromePath, width, height, request.signal);
							if (warmGeneration !== generation) {
								await acquired.release().catch(() => undefined);
								return undefined;
							}
							warm = { key, lease: acquired, generation };
						} catch (error) {
							// The producer launches (and reports) on its own; this still just runs cold.
							if (request.signal.aborted) throw error;
							options.log?.('warn', `[canvasforge] the warm browser did not start: ${error instanceof Error ? error.message : String(error)}`);
							return undefined;
						}
					}
					if (warm.timer) clearTimeout(warm.timer);
					warm.timer = undefined;
					return warm.lease;
				});
				warming = step.then(
					() => undefined,
					() => undefined
				);
				lease = await step;
			}
			let opened = false;
			const onTarget = (): void => {
				opened = true;
			};
			lease?.browser.on('targetcreated', onTarget);
			const started = performance.now();
			let failed = false;
			try {
				await run(hf, job, request.projectDir, outDir, request.signal);
				report({ kind: 'frame', elapsedMs: performance.now() - started, warmBrowser: lease ? (opened ? 'hit' : 'miss') : 'off' }, job);
				if (lease && !opened) {
					// The producer launched its own browser: its fingerprint differs from ours. Stop holding a useless one.
					warmUnsupported = true;
					options.log?.('warn', '[canvasforge] the producer did not reuse the warm browser; still renders launch their own browser');
					await dropWarm();
				}
				const frames = (await readdir(outDir)).filter((name) => name.endsWith('.png')).sort();
				if (frames.length !== 1) throw new Error(`HyperFrames wrote ${frames.length} frames for a one-frame range`);
				await rename(join(outDir, frames[0]!), request.outputPath);
			} catch (error) {
				failed = true;
				throw error;
			} finally {
				lease?.browser.off('targetcreated', onTarget);
				if (failed || request.signal.aborted) {
					if (warm && warm.lease === lease) await dropWarm();
				} else if (warm && warm.lease === lease) {
					const held = warm;
					held.timer = setTimeout(() => {
						if (warm === held) void dropWarm();
					}, warmMs);
					held.timer.unref?.();
				}
				await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
			}
		},
		close: dropWarm
	};
}
