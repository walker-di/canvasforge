// Audio scheduling shared by the preview player and the offline mix (CF-304): one
// AudioBufferSourceNode -> GainNode (automation from core audioGainPoints) per AudioEvent.
import { audioAssetIds, audioGainAt, audioGainPoints, resolveAudioSchedule, totalDurationMs, type AssetRef, type AudioAssetDurations, type AudioEvent, type CFDocument } from '@canvasforge/core';
import type { AssetLoader } from '@canvasforge/renderer-pixi';
import { AudioDecodeCache, type AudioBufferProvider } from './audio-decode.js';

/** The parts of an `AudioParam` the scheduler uses. */
export interface AudioParamLike {
	value: number;
	setValueAtTime(value: number, time: number): unknown;
	linearRampToValueAtTime(value: number, time: number): unknown;
	cancelScheduledValues?(time: number): unknown;
}

/** The parts of an `AudioNode` the scheduler uses. */
export interface AudioNodeLike {
	connect(destination: AudioNodeLike): unknown;
	disconnect(): void;
}

/** The parts of an `AudioBufferSourceNode` the scheduler uses. */
export interface AudioBufferSourceLike extends AudioNodeLike {
	buffer: AudioBuffer | null;
	readonly playbackRate: AudioParamLike;
	start(when?: number, offset?: number): void;
	stop(when?: number): void;
	onended: ((this: never, event: Event) => unknown) | null;
}

/** The parts of a `GainNode` the scheduler uses. */
export interface GainLike extends AudioNodeLike {
	readonly gain: AudioParamLike;
}

/** The parts of a `BaseAudioContext` the scheduler uses (a real `AudioContext` / `OfflineAudioContext`, or a fake in tests). */
export interface AudioContextLike {
	readonly currentTime: number;
	/** Rate of the context (Hz); decoded audio is converted to it. A fake without one counts as 48 kHz. */
	readonly sampleRate?: number;
	readonly destination: AudioNodeLike;
	createBufferSource(): AudioBufferSourceLike;
	createGain(): GainLike;
}

/**
 * Maps document time to context time: document ms `anchorDocMs` happens at
 * context second `anchorTime`, and the document advances `rate` ms per ms.
 */
export interface AudioTimeline {
	readonly anchorTime: number;
	readonly anchorDocMs: number;
	readonly rate: number;
}

/** Context second at which document ms `docMs` plays on `timeline`. */
export function contextTimeOf(timeline: AudioTimeline, docMs: number): number {
	return timeline.anchorTime + (docMs - timeline.anchorDocMs) / 1000 / timeline.rate;
}

/** A scheduled event: its source and gain nodes. */
export interface ScheduledAudio {
	readonly event: AudioEvent;
	readonly source: AudioBufferSourceLike;
	readonly gain: GainLike;
	/** Context seconds of the start and stop. */
	readonly when: number;
	readonly stopAt: number;
	/** Seconds into the buffer at `when`. */
	readonly offset: number;
}

/** Options of {@link scheduleAudioEvent}. */
export interface ScheduleAudioOptions {
	/**
	 * Fade-in (context seconds) applied when the part starts inside the event
	 * (a restart after a pause, seek or reschedule), so the cut-in waveform
	 * does not click. Starts at an event's own start are left exact. Default 0.
	 */
	readonly declickS?: number;
}

/**
 * Schedule the part of `event` between document ms `fromMs` and `toMs`
 * (clamped to the event) on `context`: an `AudioBufferSourceNode` over
 * `buffer` starting at the context time of the part's start, at buffer
 * offset `(mediaStartMs + (start - startMs) × playbackRate) / 1000` s, playing
 * at `playbackRate × timeline.rate` and stopped at the part's end, through a
 * `GainNode` whose gain follows core `audioGainPoints` (`setValueAtTime`
 * then `linearRampToValueAtTime`) into `output`; with `declickS` and a part
 * starting inside the event, the gain ramps up from 0 over that time first.
 * Returns `null` when nothing of the part is left (empty, or the offset is
 * past the end of the buffer).
 */
export function scheduleAudioEvent(
	context: AudioContextLike,
	output: AudioNodeLike,
	event: AudioEvent,
	buffer: AudioBuffer,
	timeline: AudioTimeline,
	fromMs: number,
	toMs = Infinity,
	options: ScheduleAudioOptions = {}
): ScheduledAudio | null {
	const start = Math.max(event.startMs, fromMs);
	const end = Math.min(event.endMs, toMs);
	if (!(end > start)) return null;
	const offset = (event.mediaStartMs + (start - event.startMs) * event.playbackRate) / 1000;
	if (!(offset < buffer.duration)) return null;
	const when = contextTimeOf(timeline, start);
	const stopAt = contextTimeOf(timeline, end);
	const source = context.createBufferSource();
	source.buffer = buffer;
	source.playbackRate.value = event.playbackRate * timeline.rate;
	const gain = context.createGain();
	let points = audioGainPoints(event, { startMs: start, endMs: end });
	const declickMs = options.declickS && options.declickS > 0 && start > event.startMs ? Math.min(options.declickS * 1000 * timeline.rate, (end - start) / 2) : 0;
	if (declickMs > 0) {
		const joinMs = start + declickMs;
		points = [{ timeMs: start, value: 0 }, { timeMs: joinMs, value: audioGainAt(event, joinMs) }, ...points.filter((point) => point.timeMs > joinMs)];
	}
	const first = points[0];
	if (first) {
		gain.gain.value = first.value;
		gain.gain.setValueAtTime(first.value, Math.max(0, contextTimeOf(timeline, first.timeMs)));
		for (let i = 1; i < points.length; i++) {
			const point = points[i] as (typeof points)[number];
			gain.gain.linearRampToValueAtTime(point.value, Math.max(0, contextTimeOf(timeline, point.timeMs)));
		}
	}
	source.connect(gain);
	gain.connect(output);
	source.start(Math.max(0, when), offset);
	source.stop(Math.max(0, stopAt));
	return { event, source, gain, when, stopAt, offset };
}

/** Options of {@link renderAudioMix}. */
export interface RenderAudioMixOptions {
	/** Source of asset bytes; needed unless `cache` is given. */
	assets?: AssetLoader;
	/** Decoded audio per asset (e.g. the preview player's, so nothing is decoded twice). Default: a cache of its own over `assets`, dropped afterwards. */
	cache?: AudioBufferProvider;
	/** Default 48000. */
	sampleRate?: number;
	/** Default 2 (mono sources are spread to both channels by Web Audio's speaker rules). */
	channels?: number;
	/** Document ms the mix starts at. Default 0. */
	startMs?: number;
	/** Length of the mix in ms. Default: to the end of the document. */
	durationMs?: number;
	/** Asset durations overriding `AssetRef.durationMs` (core `resolveAudioSchedule`). */
	assetDurations?: AudioAssetDurations;
	/**
	 * Aborts the mix: the promise rejects with an `AbortError` (or the
	 * signal's reason) as soon as the signal fires, also in the middle of a
	 * decode or of the offline render. Work already running (a decode, the
	 * render) finishes in the background and its result is dropped; a decode
	 * still lands in a shared `cache`.
	 */
	signal?: AbortSignal;
	/** Warnings of the own cache (one per undecodable asset). */
	onWarning?: (assetId: string, message: string) => void;
}

function abortError(signal: AbortSignal): Error {
	return signal.reason instanceof Error ? signal.reason : new DOMException('renderAudioMix was aborted', 'AbortError');
}

function throwIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) throw abortError(signal);
}

/** `promise`, or a rejection as soon as `signal` aborts (the work behind `promise` is not stopped). */
function abortable<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) return Promise.reject(abortError(signal));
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

/**
 * Mix the whole audio of `doc` (or `[startMs, startMs + durationMs)`) into
 * one `AudioBuffer` with an `OfflineAudioContext(channels, ceil(durationMs ×
 * sampleRate / 1000), sampleRate)` (plan 2.6, export step 3): every event of
 * core `resolveAudioSchedule` overlapping the range is scheduled with
 * {@link scheduleAudioEvent} (offset, playback rate, gain automation) into
 * the destination. Every asset is decoded at the mix rate first
 * (band-limited conversion, see `decodeAudioBlob`) and retained in the cache
 * while the mix runs: the offline render needs all of them at once, so a
 * document whose audio exceeds the cache cap mixes the assets that fit and
 * leaves the rest silent with a warning. Undecodable assets are silence (one
 * warning each). Deterministic: the same document and media give the same samples (events
 * are scheduled in schedule order; no clock is read). Loudness
 * normalisation and muxing are CF-305.
 */
export async function renderAudioMix(doc: CFDocument, options: RenderAudioMixOptions = {}): Promise<AudioBuffer> {
	const sampleRate = options.sampleRate ?? 48_000;
	const channels = options.channels ?? 2;
	if (!(Number.isInteger(sampleRate) && sampleRate >= 3000 && sampleRate <= 768_000)) throw new RangeError(`renderAudioMix: sampleRate must be an integer in 3000..768000, got ${sampleRate}`);
	if (!(Number.isInteger(channels) && channels >= 1 && channels <= 32)) throw new RangeError(`renderAudioMix: channels must be an integer in 1..32, got ${channels}`);
	const startMs = options.startMs ?? 0;
	if (!(Number.isFinite(startMs) && startMs >= 0)) throw new RangeError(`renderAudioMix: startMs must be a finite number >= 0, got ${startMs}`);
	const durationMs = options.durationMs ?? Math.max(0, totalDurationMs(doc) - startMs);
	if (!(Number.isFinite(durationMs) && durationMs >= 0)) throw new RangeError(`renderAudioMix: durationMs must be a finite number >= 0, got ${durationMs}`);
	let cache = options.cache;
	let own: AudioDecodeCache | undefined;
	if (!cache) {
		if (!options.assets) throw new TypeError('renderAudioMix: pass assets or cache');
		own = new AudioDecodeCache({ assets: options.assets, ...(options.onWarning ? { onWarning: options.onWarning } : {}) });
		cache = own;
	}
	const owner = {};
	try {
		throwIfAborted(options.signal);
		const endMs = startMs + durationMs;
		const events = resolveAudioSchedule(doc, options.assetDurations).filter((event) => event.endMs > startMs && event.startMs < endMs);
		const used = audioAssetIds(events)
			.map((id) => doc.assets[id])
			.filter((asset): asset is AssetRef => asset !== undefined);
		cache.retain?.(owner, used, sampleRate);
		const buffers = new Map<string, AudioBuffer | null>();
		for (const event of events) {
			if (buffers.has(event.assetId)) continue;
			const asset = doc.assets[event.assetId];
			buffers.set(event.assetId, asset ? await abortable(cache.get(asset, sampleRate), options.signal) : null);
		}
		throwIfAborted(options.signal);
		const length = Math.max(1, Math.ceil((durationMs * sampleRate) / 1000));
		const context = new OfflineAudioContext({ numberOfChannels: channels, length, sampleRate });
		const timeline: AudioTimeline = { anchorTime: 0, anchorDocMs: startMs, rate: 1 };
		for (const event of events) {
			const buffer = buffers.get(event.assetId);
			if (buffer) scheduleAudioEvent(context as unknown as AudioContextLike, context.destination as unknown as AudioNodeLike, event, buffer, timeline, startMs, endMs);
		}
		return await abortable(context.startRendering(), options.signal);
	} finally {
		cache.retain?.(owner, []);
		own?.destroy();
	}
}
