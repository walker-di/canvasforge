/**
 * FFmpeg steps of the render pipeline (plan section 2.12, step 3): video
 * assets are transcoded to VP9 + Opus WebM at a constant frame rate before
 * Chrome sees them (chrome-headless-shell has no H.264 / AAC decoders, spike
 * S3), and stills are converted or scaled. FFmpeg is spawned from `PATH` (or
 * the paths given), never through a shell; aborting kills it.
 */
import { ProcessError, runProcess } from './process.js';

/** Where the FFmpeg binaries are. Default: `FFMPEG_PATH` / `FFPROBE_PATH` from the environment, else `ffmpeg` / `ffprobe` on `PATH`. */
export interface FfmpegOptions {
	ffmpegPath?: string;
	ffprobePath?: string;
}

/** What {@link probeMedia} reads from a media file. */
export interface MediaProbe {
	/** Container duration, whole ms; absent when FFprobe reports none. */
	durationMs?: number;
	hasVideo: boolean;
	hasAudio: boolean;
	width?: number;
	height?: number;
	videoCodec?: string;
	audioCodec?: string;
	/** The video carries alpha (a pixel format with alpha, or VP8/VP9 `alpha_mode=1`). */
	alpha: boolean;
}

/** The binary paths actually used. */
export function ffmpegBinaries(options: FfmpegOptions = {}): { ffmpeg: string; ffprobe: string } {
	return {
		ffmpeg: options.ffmpegPath ?? process.env.FFMPEG_PATH ?? 'ffmpeg',
		ffprobe: options.ffprobePath ?? process.env.FFPROBE_PATH ?? 'ffprobe'
	};
}

interface ProbeStream {
	codec_type?: string;
	codec_name?: string;
	width?: number;
	height?: number;
	pix_fmt?: string;
	tags?: Record<string, string>;
}

/** Parse `ffprobe -of json` output (exported for tests). */
export function parseProbe(json: string): MediaProbe {
	let data: { streams?: ProbeStream[]; format?: { duration?: string } };
	try {
		data = JSON.parse(json) as typeof data;
	} catch {
		throw new Error('ffprobe printed no JSON');
	}
	const streams = Array.isArray(data.streams) ? data.streams : [];
	const video = streams.find((stream) => stream.codec_type === 'video');
	const audio = streams.find((stream) => stream.codec_type === 'audio');
	const seconds = Number(data.format?.duration);
	const tags = Object.fromEntries(Object.entries(video?.tags ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
	const alpha = video !== undefined && (/^(yuva|rgba|bgra|argb|abgr|gbrap|ya)/u.test(video.pix_fmt ?? '') || tags.alpha_mode === '1');
	return {
		...(Number.isFinite(seconds) && seconds > 0 ? { durationMs: Math.round(seconds * 1000) } : {}),
		hasVideo: video !== undefined,
		hasAudio: audio !== undefined,
		...(video?.width ? { width: video.width } : {}),
		...(video?.height ? { height: video.height } : {}),
		...(video?.codec_name ? { videoCodec: video.codec_name } : {}),
		...(audio?.codec_name ? { audioCodec: audio.codec_name } : {}),
		alpha
	};
}

/** Probe `path` with FFprobe. */
export async function probeMedia(path: string, options: FfmpegOptions = {}, signal?: AbortSignal): Promise<MediaProbe> {
	const { ffprobe } = ffmpegBinaries(options);
	const result = await runProcess(
		ffprobe,
		['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,pix_fmt:stream_tags', '-of', 'json', path],
		signal ? { signal } : {}
	);
	return parseProbe(result.stdout);
}

/**
 * The input decoder an alpha source needs: FFmpeg's native VP8 / VP9 decoders
 * drop the alpha plane WebM carries beside the colour, libvpx keeps it. Each
 * libvpx decoder reads only its own codec, so it follows the probed codec;
 * other codecs (ProRes 4444, PNG, QuickTime Animation, ...) decode alpha
 * natively and get no override.
 */
function alphaDecoder(options: { alpha: boolean; videoCodec?: string }): string | undefined {
	if (!options.alpha) return undefined;
	if (options.videoCodec === 'vp8') return 'libvpx';
	if (options.videoCodec === 'vp9') return 'libvpx-vp9';
	return undefined;
}

/**
 * FFmpeg arguments that transcode `input` to VP9 (+ Opus when it has sound)
 * WebM at a constant `fps`, one key frame per second (GOP = `fps`). Alpha is
 * kept (`yuva420p`) when the source has it. Exported for tests.
 */
export function transcodeArgs(input: string, output: string, options: { fps: number; alpha: boolean; hasAudio: boolean; videoCodec?: string }): string[] {
	const { fps } = options;
	const decoder = alphaDecoder(options);
	return [
		'-hide_banner',
		'-nostdin',
		'-y',
		...(decoder ? ['-c:v', decoder] : []),
		'-i',
		input,
		'-map',
		'0:v:0',
		...(options.hasAudio ? ['-map', '0:a:0'] : []),
		'-map_metadata',
		'-1',
		'-c:v',
		'libvpx-vp9',
		'-pix_fmt',
		options.alpha ? 'yuva420p' : 'yuv420p',
		'-r',
		String(fps),
		'-fps_mode',
		'cfr',
		'-g',
		String(fps),
		'-keyint_min',
		String(fps),
		'-deadline',
		'good',
		'-cpu-used',
		'4',
		'-row-mt',
		'1',
		'-crf',
		'30',
		'-b:v',
		'0',
		...(options.hasAudio ? ['-c:a', 'libopus', '-b:a', '128k', '-ar', '48000'] : ['-an']),
		'-f',
		'webm',
		output
	];
}

/**
 * Transcode a video asset to VP9/Opus WebM at a constant `fps` with a 1 s
 * GOP (S3: Chrome then decodes every asset). Resolves with the probe of the
 * result.
 */
export async function transcodeToWebm(input: string, output: string, options: FfmpegOptions & { fps: number; signal?: AbortSignal }): Promise<{ source: MediaProbe; result: MediaProbe }> {
	const { ffmpeg } = ffmpegBinaries(options);
	const source = await probeMedia(input, options, options.signal);
	if (!source.hasVideo) throw new Error('the file has no video stream');
	await runProcess(ffmpeg, transcodeArgs(input, output, { fps: options.fps, alpha: source.alpha, hasAudio: source.hasAudio, ...(source.videoCodec ? { videoCodec: source.videoCodec } : {}) }), options.signal ? { signal: options.signal } : {});
	const result = await probeMedia(output, options, options.signal);
	return { source, result };
}

/**
 * FFmpeg arguments that turn the PNG still `input` into `format` at
 * `width` x `height` (Lanczos when the size changes). JPEG is written at
 * quality 2 (of 2..31) over the opaque frame. Exported for tests.
 */
export function stillArgs(input: string, output: string, options: { format: 'png' | 'jpeg'; width: number; height: number; scaled: boolean }): string[] {
	return [
		'-hide_banner',
		'-nostdin',
		'-y',
		'-i',
		input,
		...(options.scaled ? ['-vf', `scale=${options.width}:${options.height}:flags=lanczos`] : []),
		'-frames:v',
		'1',
		...(options.format === 'jpeg' ? ['-pix_fmt', 'yuvj444p', '-q:v', '2', '-f', 'image2', '-c:v', 'mjpeg'] : ['-f', 'image2', '-c:v', 'png']),
		output
	];
}

/** Convert or scale a PNG still with FFmpeg (see {@link stillArgs}). */
export async function convertStill(input: string, output: string, options: FfmpegOptions & { format: 'png' | 'jpeg'; width: number; height: number; scaled: boolean; signal?: AbortSignal }): Promise<void> {
	const { ffmpeg } = ffmpegBinaries(options);
	await runProcess(ffmpeg, stillArgs(input, output, options), options.signal ? { signal: options.signal } : {});
}

/** A short description of an FFmpeg failure: the exit and the last stderr line. */
export function describeProcessError(error: unknown): string {
	if (error instanceof ProcessError) {
		const last = error.stderr.trim().split('\n').slice(-2).join(' / ');
		return last ? `${error.message}: ${last}` : error.message;
	}
	return error instanceof Error ? error.message : String(error);
}
