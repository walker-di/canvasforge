// Client video export (CF-305, plan 2.6 and decision D9): frame-exact renders of a renderer-pixi
// renderer encoded with WebCodecs through mediabunny (`Output` + `VideoSampleSource` +
// `AudioBufferSource`), the document's audio mixed offline (CF-304 `renderAudioMix`) and brought to a
// loudness target (BS.1770-4, `./loudness.ts`).
import { frameCount, frameToMs, parseHexColor, resolveAudioSchedule, totalDurationMs, type CFDocument, type Fps } from '@canvasforge/core';
import type { AssetLoader, Renderer } from '@canvasforge/renderer-pixi';
import {
	ALL_FORMATS,
	AudioBufferSink,
	AudioBufferSource,
	BufferSource as MediaBufferSource,
	BufferTarget,
	Input,
	Mp4OutputFormat,
	Output,
	QUALITY_HIGH,
	StreamTarget,
	VideoSample,
	VideoSampleSource,
	WebMOutputFormat,
	getFirstEncodableAudioCodec,
	getFirstEncodableVideoCodec,
	type AudioCodec,
	type StreamTargetChunk,
	type VideoCodec
} from 'mediabunny';
import { AudioDecodeCache, DEFAULT_AUDIO_SAMPLE_RATE, type AudioBufferProvider } from './audio-decode.js';
import { renderAudioMix } from './audio-mix.js';
import { loudnessOptionsProblem, normalizeLoudness, type LoudnessNormalization, type LoudnessOptions } from './loudness.js';
import { createMediaPipeline, type MediaMode } from './pipeline.js';

/** Container of an export. */
export type VideoExportFormat = 'mp4' | 'webm';

/** Video codecs tried per container, in order (the first this browser encodes wins). */
export const VIDEO_CODEC_PREFERENCE: Readonly<Record<VideoExportFormat, readonly VideoCodec[]>> = Object.freeze({
	// H.264 first (plays everywhere), then HEVC. A browser without either (Chromium builds without
	// proprietary codecs, e.g. Playwright's on Linux) writes VP9 or AV1 into MP4, which current
	// browsers play but some older players and editors do not.
	mp4: Object.freeze(['avc', 'hevc', 'vp9', 'av1'] as const),
	webm: Object.freeze(['vp9', 'vp8', 'av1'] as const)
});

/** Audio codecs tried per container, in order. */
export const AUDIO_CODEC_PREFERENCE: Readonly<Record<VideoExportFormat, readonly AudioCodec[]>> = Object.freeze({
	mp4: Object.freeze(['aac', 'opus'] as const),
	webm: Object.freeze(['opus'] as const)
});

/** Limits of an export (plan 2.6). Every field can be overridden per call. */
export interface VideoExportLimits {
	/** Longest side (px). Default 3840. */
	readonly maxWidth: number;
	/** Shortest side (px): 3840 x 2160 fits in either orientation. Default 2160. */
	readonly maxHeight: number;
	/** Highest frame rate. Default 60. */
	readonly maxFps: number;
	/** Longest document (ms). Default 20 minutes. */
	readonly maxDurationMs: number;
	/**
	 * Largest file built in memory (bytes). Default 1.5 GB. An export whose
	 * estimate ({@link estimateExportBytes}) is larger needs a `target` to
	 * stream into ({@link VideoExportPlan.needsTarget}); without one it is
	 * refused up front (`too_large`). The estimate is not a bound (the default
	 * `QUALITY_HIGH` encodes at a constant quality, so grainy footage can come
	 * out larger), so an in-memory export also counts its encoded bytes and
	 * stops with `too_large` as soon as they pass this limit. Peak memory of an
	 * in-memory export is about twice the file size for WebM (the file's pages
	 * and the returned `Blob`) and up to three times for MP4 (the encoded
	 * packets are also held until the fast-start `moov` box is written).
	 */
	readonly streamThresholdBytes: number;
}

/** Default {@link VideoExportLimits}. */
export const DEFAULT_EXPORT_LIMITS: VideoExportLimits = Object.freeze({
	maxWidth: 3840,
	maxHeight: 2160,
	maxFps: 60,
	maxDurationMs: 20 * 60 * 1000,
	streamThresholdBytes: 1_500_000_000
});

/** Sample rate of exported audio (Hz). */
export const EXPORT_AUDIO_SAMPLE_RATE = DEFAULT_AUDIO_SAMPLE_RATE;
/** Channels of exported audio. */
export const EXPORT_AUDIO_CHANNELS = 2;
/** Audio bitrate assumed by {@link estimateExportBytes} when none is given (bits/s). */
export const ESTIMATED_AUDIO_BITRATE = 192_000;
/** Bits per pixel per frame assumed by {@link estimateExportBytes} without a `videoBitrate` (generous for mediabunny's `QUALITY_HIGH`). */
export const ESTIMATED_BITS_PER_PIXEL = 0.12;

/** Why an export cannot run (see {@link VideoExportError}). */
export type VideoExportErrorCode = 'unsupported' | 'invalid' | 'too_large' | 'too_long' | 'context_lost';

/** An export that cannot start or could not finish. Aborts reject with a `DOMException` named `AbortError` instead. */
export class VideoExportError extends Error {
	readonly code: VideoExportErrorCode;
	constructor(code: VideoExportErrorCode, message: string) {
		super(message);
		this.name = 'VideoExportError';
		this.code = code;
	}
}

/** What this browser can export to a container (see {@link canExport}). */
export interface VideoExportCapability {
	readonly format: VideoExportFormat;
	/** Whether {@link exportVideo} can write this format (a video codec, and an audio codec when audio was asked for). */
	readonly supported: boolean;
	/** The video codec an export would use, or `null`. */
	readonly videoCodec: VideoCodec | null;
	/** The audio codec an export would use, or `null`. */
	readonly audioCodec: AudioCodec | null;
	/** Why something is missing (English, for logs; UIs show their own text). Empty when everything is there. */
	readonly reasons: readonly string[];
}

/** Options of {@link canExport}. */
export interface CanExportOptions {
	/** Output size; default 1280 x 720. Encoders may refuse very large or odd sizes. */
	width?: number;
	height?: number;
	/** Default 30. */
	fps?: number;
	/** Whether an audio encoder is needed. Default `true`. */
	audio?: boolean;
	/** Video bitrate (bits/s). Default mediabunny `QUALITY_HIGH`. */
	videoBitrate?: number;
}

function evenSize(value: number): number {
	const whole = Math.floor(value);
	return Math.max(2, whole - (whole % 2));
}

/**
 * Which codecs an export to `format` would use in this browser (mediabunny
 * `getFirstEncodableVideoCodec` / `getFirstEncodableAudioCodec` over
 * {@link VIDEO_CODEC_PREFERENCE} and {@link AUDIO_CODEC_PREFERENCE}). Never
 * rejects: a browser without WebCodecs reports `supported: false` with a reason.
 */
export async function canExport(format: VideoExportFormat, options: CanExportOptions = {}): Promise<VideoExportCapability> {
	const reasons: string[] = [];
	const wantAudio = options.audio ?? true;
	if (format !== 'mp4' && format !== 'webm') return { format, supported: false, videoCodec: null, audioCodec: null, reasons: [`unknown format ${String(format)}`] };
	let videoCodec: VideoCodec | null = null;
	let audioCodec: AudioCodec | null = null;
	if (typeof VideoEncoder === 'undefined') reasons.push('this browser has no WebCodecs VideoEncoder');
	else {
		try {
			videoCodec = await getFirstEncodableVideoCodec([...VIDEO_CODEC_PREFERENCE[format]], {
				width: evenSize(options.width ?? 1280),
				height: evenSize(options.height ?? 720),
				bitrate: options.videoBitrate ?? QUALITY_HIGH,
				frameRate: options.fps ?? 30
			});
		} catch {
			videoCodec = null;
		}
		if (!videoCodec) reasons.push(`no video encoder for ${format} (${VIDEO_CODEC_PREFERENCE[format].join(', ')})`);
	}
	if (typeof AudioEncoder === 'undefined') {
		if (wantAudio) reasons.push('this browser has no WebCodecs AudioEncoder');
	} else {
		try {
			audioCodec = await getFirstEncodableAudioCodec([...AUDIO_CODEC_PREFERENCE[format]], { numberOfChannels: EXPORT_AUDIO_CHANNELS, sampleRate: EXPORT_AUDIO_SAMPLE_RATE, bitrate: QUALITY_HIGH });
		} catch {
			audioCodec = null;
		}
		if (!audioCodec && wantAudio) reasons.push(`no audio encoder for ${format} (${AUDIO_CODEC_PREFERENCE[format].join(', ')})`);
	}
	return { format, supported: videoCodec !== null && (audioCodec !== null || !wantAudio), videoCodec, audioCodec, reasons };
}

/** Input of {@link estimateExportBytes}. */
export interface ExportSizeInput {
	width: number;
	height: number;
	fps: number;
	durationMs: number;
	/** Bits/s; default {@link ESTIMATED_BITS_PER_PIXEL} x width x height x fps. */
	videoBitrate?: number;
	/** Whether an audio track is written. Default `true`. */
	audio?: boolean;
}

/**
 * A rough estimate of an export's size in bytes (video and audio bitrates
 * times the duration). With an explicit `videoBitrate` it is close; with the
 * default `QUALITY_HIGH` (constant quality) noisy content can exceed it.
 */
export function estimateExportBytes(input: ExportSizeInput): number {
	const video = input.videoBitrate ?? ESTIMATED_BITS_PER_PIXEL * input.width * input.height * input.fps;
	const audio = input.audio === false ? 0 : ESTIMATED_AUDIO_BITRATE;
	return Math.ceil(((video + audio) * input.durationMs) / 1000 / 8);
}

/** Options of {@link renderExportAudio}. */
export interface RenderExportAudioOptions {
	/** Source of asset bytes; needed unless `cache` is given. */
	assets?: AssetLoader;
	/** Decoded audio shared with a player (nothing decoded twice). */
	cache?: AudioBufferProvider;
	/** Length of the mix (ms). Default the document duration. */
	durationMs?: number;
	/** Default {@link EXPORT_AUDIO_SAMPLE_RATE} (48 kHz). */
	sampleRate?: number;
	/** Loudness target and ceiling, or `false` to keep the mix as it is. Default `{ targetLufs: -14, ceilingDb: -1 }`. */
	loudness?: LoudnessOptions | false;
	signal?: AbortSignal;
	onWarning?: (assetId: string, message: string) => void;
}

/** Result of {@link renderExportAudio}. */
export interface ExportAudio {
	/** The PCM the export encodes (stereo). */
	readonly buffer: AudioBuffer;
	/** The loudness gain applied, or `null` with `loudness: false`. */
	readonly loudness: LoudnessNormalization | null;
}

/**
 * The audio an export encodes: the whole document mixed offline (CF-304
 * `renderAudioMix`, stereo at 48 kHz) and normalised to the loudness target
 * (see `normalizeLoudness`; a silent mix is left as it is). `null` when the
 * document has nothing to hear (no audio events), so the export has no audio
 * track. Deterministic: the same document and media give the same samples.
 */
export async function renderExportAudio(doc: CFDocument, options: RenderExportAudioOptions = {}): Promise<ExportAudio | null> {
	const durationMs = options.durationMs ?? totalDurationMs(doc);
	const events = resolveAudioSchedule(doc).filter((event) => event.startMs < durationMs);
	if (events.length === 0) return null;
	const sampleRate = options.sampleRate ?? EXPORT_AUDIO_SAMPLE_RATE;
	const buffer = await renderAudioMix(doc, {
		startMs: 0,
		durationMs,
		sampleRate,
		channels: EXPORT_AUDIO_CHANNELS,
		...(options.cache ? { cache: options.cache } : {}),
		...(options.assets ? { assets: options.assets } : {}),
		...(options.signal ? { signal: options.signal } : {}),
		...(options.onWarning ? { onWarning: options.onWarning } : {})
	});
	if (options.loudness === false) return { buffer, loudness: null };
	const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
	const loudness = normalizeLoudness(channels, sampleRate, options.loudness ?? {});
	return { buffer, loudness };
}

/** Successful probes only: a failed one is forgotten, so the next export probes again. */
const encoderDelays = new Map<string, Promise<number>>();
/** Largest encoder delay {@link measureAudioEncoderDelay} accepts (samples); more means the probe misread. */
const MAX_ENCODER_DELAY = 8192;

/**
 * Leading samples an audio encoder adds that the container written by
 * mediabunny does not mark for removal, so players start the sound that
 * much late (WebCodecs AAC in MP4: the 2112 priming samples; Opus pre-skip
 * is signalled in WebM and MP4, so 0). Measured once per codec, container,
 * rate and bitrate by encoding a 0.3 s probe with a tone burst at 100 ms and
 * decoding it again (about 50 ms of work); 0 when the probe fails (a
 * failure is not cached: the next call probes again). The export skips this many samples at the start of the mix, so sound and
 * picture stay in sync in every player (the first few ms of sound, under
 * the encoder's silent priming, are lost).
 */
export function measureAudioEncoderDelay(codec: AudioCodec, format: VideoExportFormat, sampleRate = EXPORT_AUDIO_SAMPLE_RATE, bitrate?: number): Promise<number> {
	return cachedEncoderDelay(codec, format, sampleRate, bitrate).catch(() => 0);
}

/** {@link measureAudioEncoderDelay} that rejects when the probe fails (and forgets the failure). */
function cachedEncoderDelay(codec: AudioCodec, format: VideoExportFormat, sampleRate: number, bitrate: number | undefined): Promise<number> {
	const key = `${codec}|${format}|${sampleRate}|${bitrate ?? 'q'}`;
	let delay = encoderDelays.get(key);
	if (!delay) {
		const probe = probeEncoderDelay(codec, format, sampleRate, bitrate);
		encoderDelays.set(key, probe);
		probe.catch(() => {
			if (encoderDelays.get(key) === probe) encoderDelays.delete(key);
		});
		delay = probe;
	}
	return delay;
}

async function probeEncoderDelay(codec: AudioCodec, format: VideoExportFormat, sampleRate: number, bitrate: number | undefined): Promise<number> {
	const burstAt = Math.round(0.1 * sampleRate);
	const probe = new AudioBuffer({ length: Math.round(0.3 * sampleRate), numberOfChannels: EXPORT_AUDIO_CHANNELS, sampleRate });
	for (let c = 0; c < EXPORT_AUDIO_CHANNELS; c++) {
		const data = probe.getChannelData(c);
		for (let i = 0; i < Math.round(0.01 * sampleRate); i++) data[burstAt + i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sampleRate);
	}
	const onset = (data: Float32Array): number => data.findIndex((value) => Math.abs(value) > 0.1);
	const expected = onset(probe.getChannelData(0));
	const target = new BufferTarget();
	const output = new Output({ format: format === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target });
	const source = new AudioBufferSource({ codec, bitrate: bitrate ?? QUALITY_HIGH });
	output.addAudioTrack(source);
	try {
		await output.start();
		await source.add(probe);
		source.close();
		await output.finalize();
	} finally {
		// Releases the probe's encoder when a step above failed.
		if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => undefined);
	}
	const input = new Input({ source: new MediaBufferSource(target.buffer as ArrayBuffer), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) return 0;
		let decodedAt = 0;
		for await (const { buffer } of new AudioBufferSink(track).buffers()) {
			const found = onset(buffer.getChannelData(0));
			if (found >= 0) {
				const delay = Math.round(((decodedAt + found) * sampleRate) / buffer.sampleRate) - expected;
				return delay > 0 && delay <= MAX_ENCODER_DELAY ? delay : 0;
			}
			decodedAt += buffer.length;
		}
		return 0;
	} finally {
		input.dispose();
	}
}

/** Stage of a running export (see {@link VideoExportProgress}). */
export type VideoExportStage = 'prepare' | 'audio' | 'video' | 'finalize' | 'done';

/** Progress of an export, reported through `onProgress`. */
export interface VideoExportProgress {
	readonly stage: VideoExportStage;
	/** Frames encoded so far, and in all. */
	readonly framesDone: number;
	readonly framesTotal: number;
	/** `framesDone / framesTotal` (1 once done). */
	readonly fraction: number;
}

/** Something with a mode that the export sets for its duration and restores afterwards. */
export interface ModeSwitch<M extends string> {
	readonly mode: M;
	setMode(mode: M): void;
}

/** Options of {@link exportVideo}. */
export interface ExportVideoOptions {
	/**
	 * The renderer to draw with, with the document already set
	 * (`setDocument`). Its canvas is copied into each frame and scaled to the
	 * output size, so create it at the output size with `resolution: 1` for
	 * the sharpest result. It is only read (no resize, no document change).
	 */
	renderer: Pick<Renderer, 'canvas' | 'contextLost' | 'whenReady' | 'renderAt' | 'videoProvider' | 'setVideoProvider'>;
	/** Source of asset bytes: video frames when the renderer has no video provider, and audio unless `audioCache` is given. */
	assets?: AssetLoader;
	format: VideoExportFormat;
	/** Default the document's `fps`. */
	fps?: number;
	/** Output size; default the document size. Odd sizes are rounded down to even (4:2:0 encoders need even sizes). */
	width?: number;
	height?: number;
	/** Video bitrate (bits/s). Default mediabunny `QUALITY_HIGH` (scaled to the size and codec). */
	videoBitrate?: number;
	/** Audio bitrate (bits/s). Default mediabunny `QUALITY_HIGH`. */
	audioBitrate?: number;
	/** Seconds between key frames. Default 2. */
	keyFrameIntervalS?: number;
	/** Write the document's audio. Default `true` (no audio track when the document has nothing to hear). */
	audio?: boolean;
	/** Loudness target and true-peak ceiling of the audio, or `false` to keep the mix level. Default `{ targetLufs: -14, ceilingDb: -1 }`. */
	loudness?: LoudnessOptions | false;
	/** Decoded audio to reuse (e.g. a preview player's cache). Default a cache of the export's own over `assets`. */
	audioCache?: AudioBufferProvider;
	/** The media pipeline drawing video for `renderer`: set to `exact` during the export and restored. Default the renderer's video provider when it has `setMode`. */
	media?: ModeSwitch<MediaMode>;
	/** A clock to hold in `manual` mode (paused) during the export and restore afterwards (e.g. the editor's). */
	clock?: ModeSwitch<'realtime' | 'manual'>;
	/** Overrides of {@link DEFAULT_EXPORT_LIMITS}. */
	limits?: Partial<VideoExportLimits>;
	/**
	 * Where to write the file instead of memory: a `WritableStream` of
	 * mediabunny `StreamTargetChunk`s (`{ type: 'write', data, position }`),
	 * for example a File System Access `FileSystemWritableFileStream` (from
	 * `showSaveFilePicker()` then `createWritable()`), which accepts these
	 * writes as they are. Needed when the estimate is over
	 * `limits.streamThresholdBytes` ({@link planExport} `needsTarget`); when
	 * given, the file is always streamed there (positioned writes: the stream
	 * must honour `position`) and the export resolves `null`.
	 *
	 * The export locks the stream for its whole run. It closes it only after
	 * the file is complete (for a `FileSystemWritableFileStream`, `close()`
	 * commits the file). Whenever the export rejects (bad options, abort,
	 * encoder error, lost context) it calls `abort()` on it instead, which
	 * discards a `FileSystemWritableFileStream`'s pending data and leaves the
	 * picked file as it was; the host need not clean up. A stream that is
	 * already locked is refused (`invalid`) and left alone.
	 */
	target?: WritableStream<StreamTargetChunk>;
	/** Aborts the export: it rejects with an `AbortError`, the output is cancelled (encoders released) and the modes are restored. */
	signal?: AbortSignal;
	onProgress?: (progress: VideoExportProgress) => void;
	/**
	 * Warnings that do not stop the export: media that cannot be played
	 * (missing or undecodable assets draw a placeholder or stay silent), and
	 * with `assetId` `''` the export's own fallbacks (the audio encoder delay
	 * probe failed, so the sound may start a few ms late).
	 */
	onWarning?: (assetId: string, message: string) => void;
}

/** The options {@link planExport} checks: those of {@link exportVideo} that decide the file. */
export type PlanExportOptions = Pick<ExportVideoOptions, 'format' | 'fps' | 'width' | 'height' | 'videoBitrate' | 'audioBitrate' | 'keyFrameIntervalS' | 'audio' | 'loudness' | 'limits'> & {
	/**
	 * Whether the export will get a `target`. `false` refuses an export that
	 * needs one (`too_large`, as {@link exportVideo} would); omitted, the plan
	 * only reports it (`needsTarget`).
	 */
	streaming?: boolean;
};

/** What an export of a document would write (see {@link planExport}). */
export interface VideoExportPlan {
	readonly format: VideoExportFormat;
	/** Output size after rounding down to even. */
	readonly width: number;
	readonly height: number;
	readonly fps: number;
	/** Frames written: `frameCount(duration, fps)`. */
	readonly framesTotal: number;
	/** Length of the video (ms): `framesTotal / fps`. */
	readonly durationMs: number;
	/** Whether an audio track is written (audio not turned off, and something sounds). */
	readonly audio: boolean;
	/** {@link estimateExportBytes} of this export. */
	readonly estimatedBytes: number;
	/** Whether the estimate is over `limits.streamThresholdBytes`, so the export needs a `target` to stream into. */
	readonly needsTarget: boolean;
	readonly limits: VideoExportLimits;
}

function abortError(signal: AbortSignal): Error {
	return signal.reason instanceof Error ? signal.reason : new DOMException('exportVideo was aborted', 'AbortError');
}

function throwIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) throw abortError(signal);
}

/** `promise`, or a rejection as soon as `signal` aborts. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) {
		promise.catch(() => undefined);
		return Promise.reject(abortError(signal));
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = (): void => reject(abortError(signal));
		signal.addEventListener('abort', onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener('abort', onAbort);
				resolve(value);
			},
			(error: unknown) => {
				signal.removeEventListener('abort', onAbort);
				reject(error);
			}
		);
	});
}

function hasVideo(doc: CFDocument): boolean {
	for (const asset of Object.values(doc.assets)) if (asset.kind === 'video') return true;
	return false;
}

/** The renderer's provider when it can switch modes (a media pipeline). */
function providerSwitch(renderer: ExportVideoOptions['renderer']): ModeSwitch<MediaMode> | undefined {
	const provider = renderer.videoProvider() as unknown as Partial<ModeSwitch<MediaMode>> | null;
	return provider && typeof provider.setMode === 'function' ? (provider as ModeSwitch<MediaMode>) : undefined;
}

/** `[from, to)` samples of `buffer` as a new `AudioBuffer`. */
function sliceBuffer(buffer: AudioBuffer, from: number, to: number): AudioBuffer {
	const slice = new AudioBuffer({ length: to - from, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
	for (let c = 0; c < buffer.numberOfChannels; c++) slice.copyToChannel(buffer.getChannelData(c).subarray(from, to), c);
	return slice;
}

/** Seconds of audio handed to the encoder at a time, ahead of the video, so the muxer interleaves without buffering the whole track. */
const AUDIO_CHUNK_S = 1;


function isBitrate(value: number | undefined): boolean {
	return value === undefined || (Number.isInteger(value) && value > 0);
}

/**
 * Check `options` against the limits and work out what an export of `doc`
 * would write (size, frames, audio, the size estimate and whether it needs a
 * `target`), without touching a renderer or an encoder. {@link exportVideo}
 * runs it first; a host can run it before allocating anything (the editor
 * does, before it creates its export renderer) and to decide whether to ask
 * the user for a file to stream into.
 *
 * @throws VideoExportError `invalid` (bad options: format, fps, size, a
 * bitrate that is not a positive integer, key frame interval, loudness),
 * `too_large` (size or fps over the limits, or `needsTarget` with
 * `streaming: false`), `too_long` (the document is longer than the limit).
 */
export function planExport(doc: CFDocument, options: PlanExportOptions): VideoExportPlan {
	const limits: VideoExportLimits = { ...DEFAULT_EXPORT_LIMITS, ...options.limits };
	const format = options.format;
	if (format !== 'mp4' && format !== 'webm') throw new VideoExportError('invalid', `exportVideo: format must be 'mp4' or 'webm', got ${String(format)}`);
	const fps = options.fps ?? doc.fps;
	if (!(Number.isFinite(fps) && fps > 0)) throw new VideoExportError('invalid', `exportVideo: fps must be a finite number > 0, got ${fps}`);
	if (fps > limits.maxFps) throw new VideoExportError('too_large', `exportVideo: ${fps} fps is over the limit of ${limits.maxFps}`);
	const rawWidth = options.width ?? doc.width;
	const rawHeight = options.height ?? doc.height;
	if (!(Number.isFinite(rawWidth) && Number.isFinite(rawHeight) && rawWidth >= 2 && rawHeight >= 2)) throw new VideoExportError('invalid', `exportVideo: size must be at least 2 x 2, got ${rawWidth} x ${rawHeight}`);
	const width = evenSize(rawWidth);
	const height = evenSize(rawHeight);
	if (Math.max(width, height) > limits.maxWidth || Math.min(width, height) > limits.maxHeight) throw new VideoExportError('too_large', `exportVideo: ${width} x ${height} is over the limit of ${limits.maxWidth} x ${limits.maxHeight}`);
	// mediabunny (and WebCodecs) take whole bits per second only.
	if (!isBitrate(options.videoBitrate)) throw new VideoExportError('invalid', `exportVideo: videoBitrate must be a positive integer, got ${options.videoBitrate}`);
	if (!isBitrate(options.audioBitrate)) throw new VideoExportError('invalid', `exportVideo: audioBitrate must be a positive integer, got ${options.audioBitrate}`);
	const keyFrameInterval = options.keyFrameIntervalS ?? 2;
	if (!(Number.isFinite(keyFrameInterval) && keyFrameInterval >= 0)) throw new VideoExportError('invalid', `exportVideo: keyFrameIntervalS must be a finite number >= 0, got ${keyFrameInterval}`);
	if (options.loudness !== undefined && options.loudness !== false) {
		const problem = loudnessOptionsProblem(options.loudness);
		if (problem) throw new VideoExportError('invalid', `exportVideo: ${problem}`);
	}
	const documentMs = totalDurationMs(doc);
	if (documentMs > limits.maxDurationMs) throw new VideoExportError('too_long', `exportVideo: the document lasts ${documentMs} ms, over the limit of ${limits.maxDurationMs} ms`);
	const framesTotal = frameCount(documentMs, fps as Fps);
	const durationMs = (framesTotal * 1000) / fps;
	const audio = options.audio !== false && resolveAudioSchedule(doc).length > 0;
	const estimatedBytes = estimateExportBytes({ width, height, fps, durationMs, audio, ...(options.videoBitrate !== undefined ? { videoBitrate: options.videoBitrate } : {}) });
	const needsTarget = estimatedBytes > limits.streamThresholdBytes;
	if (needsTarget && options.streaming === false) {
		throw new VideoExportError('too_large', `exportVideo: the file would be about ${Math.round(estimatedBytes / 1e6)} MB, over ${Math.round(limits.streamThresholdBytes / 1e6)} MB: pass a target (e.g. a FileSystemWritableFileStream) to stream it`);
	}
	return { format, width, height, fps, framesTotal, durationMs, audio, estimatedBytes, needsTarget, limits };
}

/** Size of the pages an in-memory export is written into (no doubling growth buffer, no final copy of it). */
const MEMORY_PAGE_BYTES = 1 << 20;

/** A file built from positioned writes in fixed-size pages, handed out as one `Blob`. */
class PagedFile {
	private pages: Uint8Array<ArrayBuffer>[] = [];
	size = 0;

	write(data: Uint8Array, position: number): void {
		let at = position;
		let offset = 0;
		while (offset < data.length) {
			const index = Math.floor(at / MEMORY_PAGE_BYTES);
			const within = at - index * MEMORY_PAGE_BYTES;
			while (this.pages.length <= index) this.pages.push(new Uint8Array(MEMORY_PAGE_BYTES));
			const count = Math.min(MEMORY_PAGE_BYTES - within, data.length - offset);
			(this.pages[index] as Uint8Array).set(data.subarray(offset, offset + count), within);
			offset += count;
			at += count;
		}
		this.size = Math.max(this.size, position + data.length);
	}

	/** The file as a `Blob`; the pages are released. */
	blob(type: string): Blob {
		const parts = this.pages.map((page, index) => page.subarray(0, Math.min(MEMORY_PAGE_BYTES, this.size - index * MEMORY_PAGE_BYTES)));
		this.pages = [];
		return new Blob(parts, { type });
	}
}

/**
 * The host's `target` behind a stream of our own, so mediabunny never
 * commits it by mistake: `Output.cancel()` closes its target, and closing a
 * `FileSystemWritableFileStream` commits the partial file. Here a close only
 * reaches the host when `complete()` says the file is whole; otherwise the
 * host stream is aborted.
 */
function guardTarget(host: WritableStream<StreamTargetChunk>, complete: () => boolean): { stream: WritableStream<StreamTargetChunk>; abort: (reason: unknown) => Promise<void> } {
	const writer = host.getWriter();
	let settled = false;
	const abort = async (reason: unknown): Promise<void> => {
		if (settled) return;
		settled = true;
		await writer.abort(reason).catch(() => undefined);
		writer.releaseLock();
	};
	const stream = new WritableStream<StreamTargetChunk>({
		write: (chunk) => writer.write(chunk),
		close: async () => {
			if (settled) return;
			if (!complete()) return abort(new DOMException('exportVideo did not finish', 'AbortError'));
			settled = true;
			try {
				await writer.close();
			} finally {
				writer.releaseLock();
			}
		},
		abort: (reason) => abort(reason)
	});
	return { stream, abort };
}

/**
 * Export `doc` as an MP4 or WebM file (plan 2.6, decision D9).
 *
 * 1. Checks the options and limits ({@link planExport}; an estimate over
 *    the stream threshold needs a `target`) and picks the codecs
 *    ({@link canExport}).
 * 2. Sets the media pipeline to `exact` and the clock to `manual` until the
 *    export ends (also on error or abort), then awaits
 *    `renderer.whenReady()`. A document with video and a renderer without a
 *    provider gets a pipeline of the export's own (destroyed afterwards).
 * 3. Audio ({@link renderExportAudio}): the whole document mixed at 48 kHz
 *    stereo and normalised to the loudness target, added in one-second
 *    chunks ahead of the video through an `AudioBufferSource`.
 * 4. Frame `k` of `frameCount(duration, fps)` is drawn with
 *    `renderer.renderAt(frameToMs(k, fps))` (guides hidden), copied onto a 2D
 *    `OffscreenCanvas` first filled with the document background (opaque:
 *    transparent areas get the background colour instead of premultiplied
 *    black) and encoded as a `VideoSample` at `k / fps` s lasting `1 / fps` s;
 *    each `add` is awaited (encoder back-pressure) and the sample closed.
 * 5. `output.finalize()`; resolves the file as a `Blob` (type from the
 *    output, e.g. `video/webm; codecs="vp09…, opus"`), or `null` when it was
 *    streamed into `target`.
 *
 * Deterministic: the same document and media give the same frames (up to
 * codec loss) and the same audio PCM; nothing reads a clock. On any
 * rejection the output is cancelled (encoders released), the modes are
 * restored and `target` is aborted (see {@link ExportVideoOptions.target}).
 *
 * @throws VideoExportError `invalid` (bad options, or a locked `target`),
 * `too_long`, `too_large` (size or fps over the limits, an estimated file
 * over the stream threshold without a `target`, or an in-memory file whose
 * encoded bytes pass the threshold), `unsupported` (no encoder for the
 * format), `context_lost` (the GPU context was lost mid-export); a
 * `DOMException` `AbortError` when `signal` aborts.
 */
export async function exportVideo(doc: CFDocument, options: ExportVideoOptions & { target?: undefined }): Promise<Blob>;
export async function exportVideo(doc: CFDocument, options: ExportVideoOptions): Promise<Blob | null>;
export async function exportVideo(doc: CFDocument, options: ExportVideoOptions): Promise<Blob | null> {
	if (options.target?.locked) throw new VideoExportError('invalid', 'exportVideo: the target stream is locked (already in use)');
	let canCommit: () => boolean = () => false;
	const host = options.target ? guardTarget(options.target, () => canCommit() && !options.signal?.aborted) : undefined;
	try {
		return await runExport(doc, options, host?.stream, (check) => {
			canCommit = check;
		});
	} catch (error) {
		// Nothing of a failed export may be committed: abort the host's stream (a no-op once settled).
		await host?.abort(error);
		throw error;
	}
}

async function runExport(
	doc: CFDocument,
	options: ExportVideoOptions,
	stream: WritableStream<StreamTargetChunk> | undefined,
	setCanCommit: (check: () => boolean) => void
): Promise<Blob | null> {
	const { renderer, signal } = options;
	const plan = planExport(doc, { ...options, streaming: stream !== undefined });
	const { format, width, height, fps, framesTotal, limits } = plan;
	const videoMs = plan.durationMs;
	const wantAudio = plan.audio;
	throwIfAborted(signal);

	const capability = await abortable(canExport(format, { width, height, fps, audio: wantAudio, ...(options.videoBitrate !== undefined ? { videoBitrate: options.videoBitrate } : {}) }), signal);
	if (!capability.videoCodec || (wantAudio && !capability.audioCodec)) throw new VideoExportError('unsupported', `exportVideo: this browser cannot export ${format}: ${capability.reasons.join('; ')}`);

	const report = (stage: VideoExportStage, framesDone: number): void => {
		if (!options.onProgress) return;
		options.onProgress({ stage, framesDone, framesTotal, fraction: stage === 'done' ? 1 : framesDone / framesTotal });
	};
	// Modes held for the duration (restored in `finally`, also after an error or abort).
	const restore: (() => void)[] = [];
	let ownPipeline: ReturnType<typeof createMediaPipeline> | undefined;
	let output: Output | undefined;
	let finalized = false;
	let ownCache: AudioDecodeCache | undefined;
	try {
		const clock = options.clock;
		if (clock && clock.mode !== 'manual') {
			const previous = clock.mode;
			clock.setMode('manual');
			restore.push(() => clock.setMode(previous));
		}
		const media = options.media ?? providerSwitch(renderer);
		if (media) {
			if (media.mode !== 'exact') {
				const previous = media.mode;
				media.setMode('exact');
				restore.push(() => media.setMode(previous));
			}
		} else if (hasVideo(doc) && options.assets && renderer.videoProvider() === null) {
			ownPipeline = createMediaPipeline({ renderer, assets: options.assets, mode: 'exact', ...(options.onWarning ? { onWarning: options.onWarning } : {}) });
		}

		report('prepare', 0);
		await abortable(renderer.whenReady(), signal);

		let audio: ExportAudio | null = null;
		if (wantAudio) {
			report('audio', 0);
			let cache = options.audioCache;
			if (!cache) {
				if (!options.assets) throw new VideoExportError('invalid', 'exportVideo: pass assets (or audioCache) to export a document with audio');
				ownCache = new AudioDecodeCache({ assets: options.assets, ...(options.onWarning ? { onWarning: options.onWarning } : {}) });
				cache = ownCache;
			}
			audio = await renderExportAudio(doc, {
				cache,
				durationMs: videoMs,
				loudness: options.loudness ?? {},
				...(signal ? { signal } : {})
			});
		}
		throwIfAborted(signal);

		// In memory: pages written through a StreamTarget (no doubling buffer, no copy at the end), and a
		// count of the encoded bytes so an export over the in-memory limit stops early (the estimate is
		// not a bound).
		const file = stream ? undefined : new PagedFile();
		let encodedBytes = 0;
		const checkMemory = (): void => {
			if (file && Math.max(encodedBytes, file.size) > limits.streamThresholdBytes) {
				throw new VideoExportError('too_large', `exportVideo: the encoded file passed ${Math.round(limits.streamThresholdBytes / 1e6)} MB, the in-memory limit: pass a target (e.g. a FileSystemWritableFileStream) to stream it`);
			}
		};
		const sink =
			stream ??
			new WritableStream<StreamTargetChunk>({
				write: (chunk) => {
					file?.write(chunk.data, chunk.position);
					checkMemory();
				}
			});
		const countPacket = (packet: { byteLength: number }): void => {
			encodedBytes += packet.byteLength;
		};
		const outputFormat = format === 'mp4' ? new Mp4OutputFormat({ fastStart: stream ? false : 'in-memory' }) : new WebMOutputFormat();
		output = new Output({ format: outputFormat, target: new StreamTarget(sink) });
		const videoSource = new VideoSampleSource({
			codec: capability.videoCodec,
			bitrate: options.videoBitrate ?? QUALITY_HIGH,
			keyFrameInterval: options.keyFrameIntervalS ?? 2,
			sizeChangeBehavior: 'deny',
			onEncodedPacket: countPacket
		});
		output.addVideoTrack(videoSource, { frameRate: fps });
		let audioSource: AudioBufferSource | undefined;
		/** Leading mix samples left out to cancel the encoder's unsignalled delay (see measureAudioEncoderDelay). */
		let audioSkip = 0;
		if (audio && capability.audioCodec) {
			const codec = capability.audioCodec;
			audioSkip = await abortable(
				cachedEncoderDelay(codec, format, audio.buffer.sampleRate, options.audioBitrate).catch((error: unknown) => {
					options.onWarning?.('', `exportVideo: could not measure the ${codec} encoder delay (${error instanceof Error ? error.message : String(error)}); the sound may start a few ms late`);
					return 0;
				}),
				signal
			);
			if (audio.buffer.length > audioSkip) {
				audioSource = new AudioBufferSource({ codec, bitrate: options.audioBitrate ?? QUALITY_HIGH, onEncodedPacket: countPacket });
				output.addAudioTrack(audioSource);
			}
		}
		await abortable(output.start(), signal);

		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext('2d', { alpha: false });
		if (!context) throw new VideoExportError('unsupported', 'exportVideo: no 2D OffscreenCanvas context');
		const background = `#${parseHexColor(doc.background).rgb.toString(16).padStart(6, '0')}`;

		const audioBuffer = audio?.buffer;
		let audioAt = Math.min(audioSkip, audioBuffer?.length ?? 0);
		const feedAudio = async (untilS: number): Promise<void> => {
			if (!audioSource || !audioBuffer) return;
			const end = Math.min(audioBuffer.length, Math.ceil(untilS * audioBuffer.sampleRate) + audioSkip);
			const chunk = Math.round(AUDIO_CHUNK_S * audioBuffer.sampleRate);
			while (audioAt < end) {
				const to = Math.min(audioBuffer.length, audioAt + chunk);
				await abortable(audioSource.add(sliceBuffer(audioBuffer, audioAt, to)), signal);
				audioAt = to;
			}
		};

		report('video', 0);
		for (let k = 0; k < framesTotal; k++) {
			throwIfAborted(signal);
			checkMemory();
			const timestamp = k / fps;
			await feedAudio(timestamp + AUDIO_CHUNK_S);
			await abortable(renderer.renderAt(frameToMs(k, fps as Fps), { hideGuides: true }), signal);
			if (renderer.contextLost) throw new VideoExportError('context_lost', `exportVideo: the GPU context was lost at frame ${k}`);
			// Copy right after the render resolves, before the browser can present and clear the
			// WebGL drawing buffer (the renderer does not preserve it).
			context.fillStyle = background;
			context.fillRect(0, 0, width, height);
			context.drawImage(renderer.canvas, 0, 0, width, height);
			const sample = new VideoSample(canvas, { timestamp, duration: 1 / fps });
			try {
				await abortable(videoSource.add(sample), signal);
			} finally {
				sample.close();
			}
			report('video', k + 1);
		}
		await feedAudio(Infinity);
		checkMemory();
		throwIfAborted(signal);
		report('finalize', framesTotal);
		videoSource.close();
		audioSource?.close();
		// Every frame and sample is in: the target may now be closed (committed) by finalize(),
		// unless Output cancels itself in finalize()'s catch before its finally closes the target.
		setCanCommit(() => output !== undefined && output.state !== 'canceled');
		try {
			await abortable(output.finalize(), signal);
		} catch (error) {
			setCanCommit(() => false);
			throw error;
		}
		finalized = true;
		checkMemory();
		report('done', framesTotal);
		if (!file) return null;
		return file.blob(await output.getMimeType());
	} finally {
		if (output && !finalized && output.state !== 'canceled' && output.state !== 'finalized') {
			// Releases the encoders and drops queued samples; an abort or error is reported by the throw.
			await output.cancel().catch(() => undefined);
		}
		ownCache?.destroy();
		ownPipeline?.destroy();
		for (const undo of restore.reverse()) undo();
	}
}
