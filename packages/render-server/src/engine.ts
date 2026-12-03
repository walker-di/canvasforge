/**
 * The frame engine: what draws an exported HyperFrames mode 1 project in
 * headless Chrome and encodes it (plan D10, section 2.12 step 5). The
 * default is the HyperFrames producer (`@hyperframes/producer` 0.9.107,
 * loaded on first use, D17); tests and other hosts can pass their own.
 */
import { readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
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
}

/** Renders exported projects. Implementations must stop (and kill their children) when `signal` aborts. */
export interface RenderEngine {
	renderVideo(job: EngineVideoJob): Promise<void>;
	renderFrame(job: EngineFrameJob): Promise<void>;
}

/** Options of {@link hyperframesEngine}. */
export interface HyperframesEngineOptions {
	/** The `chrome-headless-shell` binary; default the one `npx hyperframes browser ensure` cached (or `PRODUCER_HEADLESS_SHELL_PATH`). */
	chromePath?: string;
	/** Producer log lines (default: dropped). */
	log?: (level: 'error' | 'warn' | 'info' | 'debug', message: string, meta?: Record<string, unknown>) => void;
}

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
			signal.removeEventListener('abort', forward);
			scope.abort(new Error('render settled'));
		}
		if (job.status !== 'complete') throw new Error(job.error ?? `HyperFrames render ended as ${job.status}`);
	};
	return {
		async renderVideo(request) {
			const hf = await loadProducer();
			const job = hf.createRenderJob({
				fps: request.fps,
				quality: request.quality,
				format: request.format,
				logger,
				...producerConfig(hf)
			});
			await run(hf, job, request.projectDir, request.outputPath, request.signal, request.onProgress);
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
			try {
				await run(hf, job, request.projectDir, outDir, request.signal);
				const frames = (await readdir(outDir)).filter((name) => name.endsWith('.png')).sort();
				if (frames.length !== 1) throw new Error(`HyperFrames wrote ${frames.length} frames for a one-frame range`);
				await rename(join(outDir, frames[0]!), request.outputPath);
			} finally {
				await rm(outDir, { recursive: true, force: true });
			}
		}
	};
}
