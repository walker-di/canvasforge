// Preview audio (CF-304): a Web Audio graph that follows the timeline clock while it plays.
// One AudioContext (created on the first play), a master gain (volume, mute) and one
// AudioBufferSourceNode + GainNode per audio event, scheduled against the clock.
import { audioAssetIds, audioGainAt, resolveAudioSchedule, totalDurationMs, type AssetRef, type AudioEvent, type CFDocument } from '@canvasforge/core';
import type { AssetLoader } from '@canvasforge/renderer-pixi';
import { AudioDecodeCache, DEFAULT_AUDIO_SAMPLE_RATE, type AudioBufferProvider } from './audio-decode.js';
import { scheduleAudioEvent, type AudioContextLike, type AudioTimeline, type GainLike, type ScheduledAudio } from './audio-mix.js';

/**
 * Default drift (ms) between the clock and the audio beyond which playing
 * audio is rescheduled. The clock advances on animation frames (about 16 ms
 * apart) while audio runs on its own hardware clock, so a few ms of jitter
 * are normal; a drift beyond this on two ticks in a row (or beyond
 * {@link AUDIO_JUMP_MS} once: a seek or a loop wrap) stops the sources and
 * schedules them again from the clock time.
 */
export const AUDIO_MAX_DRIFT_MS = 30;
/** A clock jump (ms) larger than this reschedules at once (seek, loop wrap). */
export const AUDIO_JUMP_MS = 250;
/**
 * Fade (context seconds) around every cut the player makes itself: sources
 * stopped by a pause, seek, reschedule or document change ramp to silence
 * over this time before they stop, and sources started inside an event ramp
 * up over it, so neither end of the cut clicks.
 */
export const AUDIO_DECLICK_S = 0.01;
/** Default look-ahead (document ms): events starting within it are scheduled; later ones on later ticks. */
export const AUDIO_HORIZON_MS = 10_000;

/** An `AudioContext` as the player uses it (a real one, or a fake in tests). */
export interface PlayerAudioContext extends AudioContextLike {
	readonly state: string;
	resume(): Promise<void>;
	close(): Promise<void>;
	addEventListener(type: 'statechange', listener: () => void): void;
	removeEventListener(type: 'statechange', listener: () => void): void;
}

/** Clock state the player follows (see {@link AudioPlayer.update}). */
export interface AudioPlayerState {
	readonly doc: CFDocument;
	/** Clock time (document ms). */
	readonly timeMs: number;
	/** Whether the clock is playing in realtime. `false` while paused, scrubbing, in manual (exact) mode and while exporting. */
	readonly playing: boolean;
	/** Clock rate (document ms per ms). Default 1. */
	readonly rate?: number;
}

/** Options of {@link createAudioPlayer}. */
export interface AudioPlayerOptions {
	/** Source of asset bytes (used for the decode cache when `cache` is not given). */
	assets: AssetLoader;
	/** Decoded audio per asset. Default: an {@link AudioDecodeCache} over `assets` (destroyed with the player). */
	cache?: AudioBufferProvider;
	/** Creates the context on the first play. Default `new AudioContext({ latencyHint: 'interactive', sampleRate })`. */
	createContext?: () => PlayerAudioContext;
	/** Rate of the default context and of decoded audio (Hz). Default {@link DEFAULT_AUDIO_SAMPLE_RATE} (the export rate). */
	sampleRate?: number;
	/** Reschedule threshold in ms, default {@link AUDIO_MAX_DRIFT_MS}. */
	maxDriftMs?: number;
	/** Look-ahead in document ms, default {@link AUDIO_HORIZON_MS}. */
	horizonMs?: number;
	/** Master volume 0..4, default 1. */
	volume?: number;
	muted?: boolean;
	/** Warnings of the default cache (one per undecodable asset). */
	onWarning?: (assetId: string, message: string) => void;
}

/** Counters of an {@link AudioPlayer}. */
export interface AudioPlayerStats {
	/** Sources currently scheduled or playing. */
	activeSources: number;
	/** Sources started so far. */
	started: number;
	/** Sources stopped early (pause, seek, reschedule, document change). */
	stopped: number;
	/** Times the whole schedule was rebuilt (play, seek, drift, rate or document change). */
	reschedules: number;
	/** Events of the current document. */
	events: number;
	/** `AudioContext.state`, `'none'` before the first play. */
	contextState: string;
}

/** The preview audio graph (see {@link createAudioPlayer}). */
export interface AudioPlayer {
	/** Follow the clock: call on every clock tick, on play, pause and seek, and when the document changes. Cheap when nothing changed. */
	update(state: AudioPlayerState): void;
	readonly volume: number;
	readonly muted: boolean;
	/** Master volume, `0..4` (clamped). */
	setVolume(volume: number): void;
	setMuted(muted: boolean): void;
	/** The context once created (first play with something to hear), else `null`. */
	readonly context: PlayerAudioContext | null;
	stats(): AudioPlayerStats;
	/** Stop every source and close the context. Idempotent. */
	destroy(): void;
}

function defaultContext(sampleRate: number): PlayerAudioContext {
	const Context = (globalThis as { AudioContext?: new (options?: AudioContextOptions) => AudioContext }).AudioContext;
	if (!Context) throw new Error('this environment has no AudioContext');
	return new Context({ latencyHint: 'interactive', sampleRate }) as unknown as PlayerAudioContext;
}

/** What makes two schedules sound the same: the events, the document end and the assets they read. */
function scheduleSignature(doc: CFDocument, events: readonly AudioEvent[], endMs: number): string {
	return JSON.stringify([endMs, events, assetsOf(doc, events).map(assetKey)]);
}

function assetsOf(doc: CFDocument, events: readonly AudioEvent[]): AssetRef[] {
	return audioAssetIds(events)
		.map((id) => doc.assets[id])
		.filter((asset): asset is AssetRef => asset !== undefined);
}

function assetKey(asset: AssetRef): string {
	return `${asset.id}\u0000${asset.src}\u0000${asset.mime}\u0000${asset.sha256 ?? ''}`;
}

interface Active {
	readonly scheduled: ScheduledAudio;
}

class Player implements AudioPlayer {
	private ctx: PlayerAudioContext | null = null;
	private master: GainLike | null = null;
	private readonly cache: AudioBufferProvider;
	private readonly ownCache: AudioDecodeCache | undefined;
	private readonly maxDriftMs: number;
	private readonly horizonMs: number;
	private readonly sampleRate: number;
	private volumeValue: number;
	private mutedValue: boolean;
	private destroyed = false;
	/** The last context creation failed: not retried until the next play, warned once. */
	private contextFailed = false;
	private contextWarned = false;
	/** {@link scheduleSignature} of the current events, and the key list of the assets preloaded. */
	private signature = '';
	private preloaded = '';

	private doc: CFDocument | null = null;
	private events: AudioEvent[] = [];
	private endMs = 0;
	/** Clock state of the last update. */
	private playing = false;
	private rate = 1;
	private lastTimeMs = 0;
	/** While running: how document time maps to context time; `null` when stopped. */
	private timeline: AudioTimeline | null = null;
	/** Event ids already scheduled on `timeline`. */
	private readonly done = new Set<string>();
	private readonly active = new Map<string, Active>();
	private readonly pendingDecodes = new Set<string>();
	private driftTicks = 0;
	private waiting = false;
	private readonly onState = (): void => {
		if (this.destroyed || !this.ctx) return;
		if (this.ctx.state === 'running' && this.playing && this.doc) this.reschedule(this.lastTimeMs);
	};
	private counters = { started: 0, stopped: 0, reschedules: 0 };

	constructor(private readonly options: AudioPlayerOptions) {
		this.ownCache = options.cache ? undefined : new AudioDecodeCache({ assets: options.assets, ...(options.onWarning ? { onWarning: options.onWarning } : {}) });
		this.cache = options.cache ?? (this.ownCache as AudioDecodeCache);
		const drift = options.maxDriftMs ?? AUDIO_MAX_DRIFT_MS;
		if (!(drift > 0) || !Number.isFinite(drift)) throw new RangeError(`createAudioPlayer: maxDriftMs must be a finite number > 0, got ${drift}`);
		this.maxDriftMs = drift;
		const horizon = options.horizonMs ?? AUDIO_HORIZON_MS;
		if (!(horizon > 0)) throw new RangeError(`createAudioPlayer: horizonMs must be > 0, got ${horizon}`);
		this.horizonMs = horizon;
		this.sampleRate = options.sampleRate ?? DEFAULT_AUDIO_SAMPLE_RATE;
		if (!(Number.isInteger(this.sampleRate) && this.sampleRate >= 3000 && this.sampleRate <= 768_000)) throw new RangeError(`createAudioPlayer: sampleRate must be an integer in 3000..768000, got ${this.sampleRate}`);
		this.volumeValue = clampVolume(options.volume ?? 1);
		this.mutedValue = options.muted ?? false;
	}

	get volume(): number {
		return this.volumeValue;
	}

	get muted(): boolean {
		return this.mutedValue;
	}

	get context(): PlayerAudioContext | null {
		return this.ctx;
	}

	setVolume(volume: number): void {
		if (!Number.isFinite(volume)) throw new RangeError(`setVolume: volume must be a finite number, got ${volume}`);
		this.volumeValue = clampVolume(volume);
		this.applyMaster();
	}

	setMuted(muted: boolean): void {
		this.mutedValue = muted;
		this.applyMaster();
	}

	private applyMaster(): void {
		if (!this.master || !this.ctx) return;
		const value = this.mutedValue ? 0 : this.volumeValue;
		const now = this.ctx.currentTime;
		const gain = this.master.gain as typeof this.master.gain & { cancelAndHoldAtTime?: (time: number) => unknown };
		if (typeof gain.cancelAndHoldAtTime === 'function') {
			gain.cancelAndHoldAtTime(now);
		} else {
			const current = gain.value;
			gain.cancelScheduledValues?.(now);
			// A short ramp avoids a click when the volume jumps.
			gain.setValueAtTime(current, now);
		}
		gain.linearRampToValueAtTime(value, now + 0.015);
	}

	/** Rate decoded audio is asked for: the context's once it exists. */
	private bufferRate(): number {
		const rate = this.ctx?.sampleRate;
		return rate !== undefined && Number.isInteger(rate) && rate > 0 ? rate : this.sampleRate;
	}

	/** The context, created on first use. A failed creation is retried only when a new play starts (`retry`), and warned once. */
	private ensureContext(retry: boolean): PlayerAudioContext | null {
		if (this.ctx) return this.ctx;
		if (this.contextFailed && !retry) return null;
		try {
			const ctx = this.options.createContext ? this.options.createContext() : defaultContext(this.sampleRate);
			const master = ctx.createGain();
			master.gain.value = this.mutedValue ? 0 : this.volumeValue;
			master.connect(ctx.destination);
			ctx.addEventListener('statechange', this.onState);
			this.ctx = ctx;
			this.master = master;
			this.contextFailed = false;
		} catch (error) {
			this.contextFailed = true;
			if (!this.contextWarned) {
				this.contextWarned = true;
				console.warn('[canvasforge/video] audio playback is unavailable:', error);
			}
			return null;
		}
		// Buffers were preloaded at the default rate; a context at another rate needs its own.
		if (this.bufferRate() !== this.sampleRate) {
			this.preloaded = '';
			this.preload();
		}
		return this.ctx;
	}

	update(state: AudioPlayerState): void {
		if (this.destroyed) return;
		const rate = state.rate !== undefined && Number.isFinite(state.rate) && state.rate > 0 ? state.rate : 1;
		let changed = false;
		if (state.doc !== this.doc) {
			this.doc = state.doc;
			const events = resolveAudioSchedule(state.doc);
			const endMs = totalDurationMs(state.doc);
			const signature = scheduleSignature(state.doc, events, endMs);
			// An edit that does not change what is heard (moving a shape, renaming) keeps the sources playing.
			if (signature !== this.signature) {
				this.signature = signature;
				this.events = events;
				this.endMs = endMs;
				changed = true;
				this.preload();
			}
		}
		const wasPlaying = this.playing;
		this.playing = state.playing;
		this.lastTimeMs = state.timeMs;
		if (!state.playing || this.events.length === 0 || state.timeMs >= this.endMs) {
			if (this.timeline) this.stopAll();
			this.rate = rate;
			return;
		}
		const ctx = this.ensureContext(!wasPlaying);
		if (!ctx) return;
		if (ctx.state !== 'running') {
			// Autoplay: resume() inside the user gesture that starts playback. Until the context runs
			// (a page without a gesture yet, or no audio device) nothing is scheduled; the
			// statechange listener schedules from the clock time once it runs.
			if (!this.waiting || !wasPlaying) {
				this.waiting = true;
				ctx.resume().catch(() => undefined);
			}
			if (this.timeline) this.stopAll();
			this.rate = rate;
			return;
		}
		this.waiting = false;
		if (!this.timeline || changed || rate !== this.rate) {
			this.rate = rate;
			this.reschedule(state.timeMs);
			return;
		}
		const expected = this.timeline.anchorDocMs + (ctx.currentTime - this.timeline.anchorTime) * 1000 * this.timeline.rate;
		const drift = Math.abs(expected - state.timeMs);
		if (drift > AUDIO_JUMP_MS) {
			this.reschedule(state.timeMs);
			return;
		}
		if (drift > this.maxDriftMs) {
			this.driftTicks++;
			if (this.driftTicks >= 2) {
				this.reschedule(state.timeMs);
				return;
			}
		} else this.driftTicks = 0;
		this.topUp(expected);
	}

	/**
	 * Retain and start decoding every asset the schedule uses (so a later play starts without
	 * waiting). Only when that set of assets changed: an edit elsewhere never touches the cache.
	 */
	private preload(): void {
		const doc = this.doc;
		if (!doc) return;
		const assets = assetsOf(doc, this.events);
		const rate = this.bufferRate();
		const key = JSON.stringify([rate, assets.map(assetKey)]);
		if (key === this.preloaded) return;
		this.preloaded = key;
		this.cache.retain?.(this, assets, rate);
		const signature = this.signature;
		for (const asset of assets) {
			if (this.cache.peek(asset, rate) !== undefined) continue;
			this.requestDecode(asset, rate, signature);
		}
	}

	private requestDecode(asset: AssetRef, rate: number, signature: string, timeline?: AudioTimeline): void {
		const decodeKey = `${assetKey(asset)}@${rate}`;
		if (this.pendingDecodes.has(decodeKey)) return;
		this.pendingDecodes.add(decodeKey);
		void this.cache
			.get(asset, rate)
			.then(() => {
				// A buffer that arrives while playing joins at the current time.
				if (!this.destroyed && this.timeline && (timeline === undefined || this.timeline === timeline) && this.ctx && this.signature === signature) {
					this.topUp(this.docNow());
				}
			})
			.finally(() => {
				this.pendingDecodes.delete(decodeKey);
			});
	}

	private docNow(): number {
		const timeline = this.timeline as AudioTimeline;
		return timeline.anchorDocMs + ((this.ctx as PlayerAudioContext).currentTime - timeline.anchorTime) * 1000 * timeline.rate;
	}

	private reschedule(timeMs: number): void {
		const ctx = this.ctx;
		if (!ctx || ctx.state !== 'running') return;
		this.stopAll();
		this.counters.reschedules++;
		this.driftTicks = 0;
		this.timeline = { anchorTime: ctx.currentTime, anchorDocMs: timeMs, rate: this.rate };
		this.topUp(timeMs);
	}

	/** Schedule events overlapping `[nowMs, nowMs + horizon)` not scheduled yet whose audio is decoded. */
	private topUp(nowMs: number): void {
		const ctx = this.ctx;
		const timeline = this.timeline;
		const doc = this.doc;
		const signature = this.signature;
		if (!ctx || !timeline || !doc || !this.master) return;
		const horizonEnd = nowMs + this.horizonMs;
		for (const event of this.events) {
			if (event.startMs >= horizonEnd) break;
			if (event.endMs <= nowMs || this.done.has(event.id)) continue;
			const asset = doc.assets[event.assetId];
			if (!asset) {
				this.done.add(event.id);
				continue;
			}
			const rate = this.bufferRate();
			const buffer = this.cache.peek(asset, rate);
			if (buffer === undefined) {
				this.requestDecode(asset, rate, signature, timeline);
				continue;
			}
			this.done.add(event.id);
			if (buffer === null) continue;
			// Never in the past: a late part starts now, further into the media.
			const from = Math.max(nowMs, event.startMs);
			const scheduled = scheduleAudioEvent(ctx, this.master, event, buffer, timeline, from, this.endMs, { declickS: AUDIO_DECLICK_S });
			if (!scheduled) continue;
			this.counters.started++;
			const entry: Active = { scheduled };
			this.active.set(event.id, entry);
			scheduled.source.onended = () => {
				if (this.active.get(event.id) !== entry) return;
				this.active.delete(event.id);
				scheduled.source.disconnect();
				scheduled.gain.disconnect();
			};
		}
	}

	/**
	 * Stop every source. Sources already sounding ramp to silence over {@link AUDIO_DECLICK_S}
	 * first (from their gain at this moment) and are disconnected when they end; sources not
	 * started yet stop at once.
	 */
	private stopAll(): void {
		const ctx = this.ctx;
		const timeline = this.timeline;
		const now = ctx?.currentTime ?? 0;
		const running = ctx !== null && ctx.state === 'running' && timeline !== null;
		for (const { scheduled } of this.active.values()) {
			const { source, gain, event } = scheduled;
			const sounding = running && scheduled.when < now && scheduled.stopAt > now;
			const release = (): void => {
				source.disconnect();
				gain.disconnect();
			};
			if (sounding) {
				const docNow = (timeline as AudioTimeline).anchorDocMs + (now - (timeline as AudioTimeline).anchorTime) * 1000 * (timeline as AudioTimeline).rate;
				const end = Math.min(scheduled.stopAt, now + AUDIO_DECLICK_S);
				gain.gain.cancelScheduledValues?.(now);
				gain.gain.setValueAtTime(audioGainAt(event, Math.min(Math.max(docNow, event.startMs), event.endMs - 1e-6)), now);
				gain.gain.linearRampToValueAtTime(0, end);
				source.onended = release;
				try {
					source.stop(end);
				} catch {
					// Already stopped.
				}
			} else {
				source.onended = null;
				try {
					source.stop();
				} catch {
					// Already stopped.
				}
				release();
			}
			this.counters.stopped++;
		}
		this.active.clear();
		this.done.clear();
		this.timeline = null;
		this.driftTicks = 0;
	}

	stats(): AudioPlayerStats {
		return {
			activeSources: this.active.size,
			started: this.counters.started,
			stopped: this.counters.stopped,
			reschedules: this.counters.reschedules,
			events: this.events.length,
			contextState: this.ctx?.state ?? 'none'
		};
	}

	destroy(): void {
		if (this.destroyed) return;
		this.stopAll();
		this.destroyed = true;
		const ctx = this.ctx;
		this.ctx = null;
		if (ctx) {
			ctx.removeEventListener('statechange', this.onState);
			this.master?.disconnect();
			ctx.close().catch(() => undefined);
		}
		this.master = null;
		this.cache.retain?.(this, []);
		this.ownCache?.destroy();
	}
}

function clampVolume(volume: number): number {
	return Math.min(4, Math.max(0, volume));
}

/**
 * Create the preview audio graph (CF-304, plan 2.6). The host calls
 * {@link AudioPlayer.update} with the clock state on every clock tick, on
 * play, pause and seek, and when the document changes (the editor does).
 *
 * - **Context**: one `AudioContext`, created on the first update that plays
 *   something audible (never for a document without audio) and resumed
 *   there, so the play button's click (a user gesture) unlocks it under
 *   autoplay rules. A host that loads the player after the gesture (the
 *   editor loads this module lazily) creates and resumes the context inside
 *   the gesture itself and hands it over with `createContext`. When creating
 *   the context throws (no Web Audio, or the browser's context limit), one
 *   warning is logged and creation is tried again only on the next play. While the context is not running (no gesture yet, or no
 *   audio device) nothing is scheduled; when it starts running, playback is
 *   scheduled from the clock's time. A master `GainNode` carries the volume
 *   and mute.
 * - **Scheduling**: core `resolveAudioSchedule` gives the events; on play
 *   the player maps clock time to context time (`anchor`) and schedules
 *   every event overlapping `[now, now + horizonMs)` whose audio is decoded
 *   as an `AudioBufferSourceNode` (offset into the media, rate × clock rate)
 *   through a `GainNode` with the core gain automation; later events are
 *   added on later ticks, and an event whose audio finishes decoding while
 *   playing joins at the current time.
 * - **Sync**: on each update the expected document time from the context
 *   clock is compared with the clock's time. A jump beyond
 *   {@link AUDIO_JUMP_MS} (seek, loop wrap) or a drift beyond `maxDriftMs`
 *   (default {@link AUDIO_MAX_DRIFT_MS}) on two updates in a row stops every
 *   source and schedules again from the clock time; smaller differences are
 *   left alone (no continuous rate nudging). A rate change, or a document
 *   change that changes what is heard (the resolved events, the document
 *   end or the assets they read), reschedules too; other edits (moving a
 *   shape, renaming) leave the sources playing.
 * - **No clicks**: every cut the player makes ramps over
 *   {@link AUDIO_DECLICK_S}: stopped sources fade to silence before they stop
 *   (pause, seek, reschedule), and sources started inside an event fade in.
 * - **Decoded audio** is asked for at the context's rate (the default
 *   context runs at `sampleRate`, default 48 kHz like the export), so Web
 *   Audio never converts rates by linear interpolation. The player retains
 *   the assets of the current document in the cache (see
 *   `AudioDecodeCache`) and preloads them only when that set changes.
 * - **Silence**: nothing plays while the clock is paused, in manual (exact)
 *   mode or exporting (`playing: false`), or at the document end; pausing
 *   stops every source. Preview `<video>` elements stay muted: this graph
 *   owns all sound. Undecodable assets are silent (one warning each).
 * - `destroy` stops every source and closes the context.
 *
 * The player reads `AudioContext.currentTime` only to place sources in the
 * context's own timeline; document time always comes from the clock.
 */
export function createAudioPlayer(options: AudioPlayerOptions): AudioPlayer {
	return new Player(options);
}

