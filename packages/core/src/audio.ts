// Audio schedule of a document (CF-304): which sources sound when, from which media time, at which
// gain. Pure and DOM-free, so the preview audio graph, the offline mix (export) and a server agree.
import { clamp01, isAnimated, sampleNumber } from './animate.js';
import { resolveTimeline, totalDurationMs } from './time.js';
import type { Animatable, AssetRef, AudioClip, CFDocument, Id, Ms, Node } from './types.js';

/** Largest gain the schema accepts for `volume` (node volumes and clip volumes): `0..4` (+12 dB). */
export const MAX_AUDIO_VOLUME = 4;
/**
 * Default largest step (ms) between two automation points where the gain is
 * not linear in time (an eased volume keyframe, or a volume ramp under a
 * fade), see {@link audioGainPoints}.
 */
export const AUDIO_GAIN_STEP_MS = 20;
/**
 * How closely {@link audioGainPoints} joined by straight lines follow
 * {@link audioGainAt}: within `AUDIO_GAIN_TOLERANCE × the event's largest
 * volume` (0.2 %, about -54 dB below the signal).
 */
export const AUDIO_GAIN_TOLERANCE = 0.002;

/** Where an {@link AudioEvent} comes from. */
export type AudioEventSource =
	| {
			readonly kind: 'node';
			/** `audio` node, or an unmuted `video` node whose asset has audio. */
			readonly nodeType: 'audio' | 'video';
			readonly nodeId: Id;
			readonly sceneId: Id;
			readonly sceneIndex: number;
			/** Loop pass of a looping video node (0 for the first pass, and for every non-looping source). */
			readonly segment: number;
	  }
	| {
			readonly kind: 'clip';
			readonly trackId: Id;
			/** Index of the clip in `track.clips`. */
			readonly clipIndex: number;
	  };

/** How loud an {@link AudioEvent} is at a document time (see {@link audioGainAt}). */
export interface AudioGain {
	/** Node volume (keyframes in scene-local ms) or the clip's constant volume. Sampled values are clamped to `0..MAX_AUDIO_VOLUME`. */
	readonly volume: Animatable<number>;
	/** Document ms of scene-local time 0 for sampling `volume` (the scene start; 0 for document clips). */
	readonly volumeOriginMs: Ms;
	/** Start and end (document ms) of the whole sounding span the fades apply to (for a looping video, all its passes). */
	readonly spanStartMs: Ms;
	readonly spanEndMs: Ms;
	/** Linear fade-in from `spanStartMs` (ms), already clamped to half the span. 0 = none. */
	readonly fadeInMs: number;
	/** Linear fade-out to `spanEndMs` (ms), already clamped to half the span. 0 = none. */
	readonly fadeOutMs: number;
}

/**
 * One stretch of one source playing continuously (no jump in media time):
 * from document time `startMs` (inclusive) to `endMs` (exclusive), media
 * time `mediaStartMs + (t - startMs) * playbackRate`.
 */
export interface AudioEvent {
	/** Unique and stable: the node id (`<nodeId>#<pass>` for later loop passes) or `<trackId>/<clipIndex>`. */
	readonly id: string;
	readonly source: AudioEventSource;
	readonly assetId: Id;
	/** Document ms (integers, D5). */
	readonly startMs: Ms;
	readonly endMs: Ms;
	/** Media ms at `startMs` (an integer). */
	readonly mediaStartMs: Ms;
	/** Media ms advanced per document ms (`VideoNode.playbackRate`; 1 for audio nodes and clips). */
	readonly playbackRate: number;
	readonly gain: AudioGain;
}

/** Asset durations (ms) that override (or fill in) `AssetRef.durationMs`, e.g. probed or decoded lengths. */
export type AudioAssetDurations = Readonly<Record<string, number | undefined>> | ReadonlyMap<string, number>;

function durationOf(doc: CFDocument, assetId: string, overrides: AudioAssetDurations | undefined): number | undefined {
	const override =
		overrides instanceof Map
			? overrides.get(assetId)
			: overrides !== undefined && Object.hasOwn(overrides, assetId)
				? (overrides as Readonly<Record<string, number | undefined>>)[assetId]
				: undefined;
	const asset = Object.hasOwn(doc.assets, assetId) ? doc.assets[assetId] : undefined;
	const value = override ?? asset?.durationMs;
	return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}

function wholeMs(value: number | undefined): number | undefined {
	return value === undefined || !Number.isFinite(value) ? undefined : Math.max(0, Math.floor(value));
}

/** Fades clamped so that neither is longer than half the span (they may meet in the middle, never cross). */
function clampFades(span: number, fadeIn: number | undefined, fadeOut: number | undefined): { fadeInMs: number; fadeOutMs: number } {
	const half = Math.max(0, span) / 2;
	const fin = wholeMs(fadeIn) ?? 0;
	const fout = wholeMs(fadeOut) ?? 0;
	return { fadeInMs: Math.min(fin, half), fadeOutMs: Math.min(fout, half) };
}

/** The media timing shared by audio and video nodes (same rules as core `videoMediaTime`). */
interface NodeTiming {
	trimIn: number;
	/** Exclusive end of the trimmed span in media ms, `Infinity` when unknown. */
	end: number;
	rate: number;
	loop: boolean;
}

function nodeTiming(trimInMs: number, trimOutMs: number | undefined, assetDurationMs: number | undefined, rate: number, loop: boolean): NodeTiming {
	const trimIn = wholeMs(trimInMs) ?? 0;
	const trimOut = wholeMs(trimOutMs);
	let end: number = trimOut !== undefined && trimOut > trimIn ? trimOut : (assetDurationMs ?? Infinity);
	if (assetDurationMs !== undefined) end = Math.min(end, assetDurationMs);
	return { trimIn, end, rate: Number.isFinite(rate) && rate > 0 ? rate : 1, loop };
}

/** `floor(elapsed * rate)` with the epsilon of `videoMediaTime` (so `1000 * 0.29` is 290). */
function advanceOf(elapsed: number, rate: number): number {
	return Math.floor(elapsed * rate + 1e-6);
}

/** First whole elapsed ms `e` with `advanceOf(e, rate) >= target`. */
function firstElapsedReaching(target: number, rate: number): number {
	let e = Math.max(0, Math.ceil(target / rate - 1e-6));
	while (e > 0 && advanceOf(e - 1, rate) >= target) e--;
	while (advanceOf(e, rate) < target) e++;
	return e;
}

interface Pass {
	/** Elapsed ms (from the playback start) of the pass start and end (exclusive). */
	from: number;
	to: number;
	/** Media ms at `from`. */
	media: number;
	index: number;
}

/**
 * Passes of a node's playback in elapsed ms `[0, limit)`: one for a
 * non-looping source (until the trimmed span ends, then silence: a held
 * video frame has no sound), one per loop pass for a looping one.
 */
const MAX_LOOP_PASSES = 10_000;

function passes(timing: NodeTiming, limit: number): Pass[] {
	const span = timing.end - timing.trimIn;
	if (!(span > 0) || !(limit > 0)) return [];
	if (!Number.isFinite(span)) return [{ from: 0, to: limit, media: timing.trimIn, index: 0 }];
	if (!timing.loop) {
		const to = Math.min(limit, firstElapsedReaching(span, timing.rate));
		return to > 0 ? [{ from: 0, to, media: timing.trimIn, index: 0 }] : [];
	}
	const out: Pass[] = [];
	let from = 0;
	while (from < limit && out.length < MAX_LOOP_PASSES) {
		// Jump straight to the loop pass active at `from`, skipping zero-width passes when rate > span.
		const k = Math.floor(advanceOf(from, timing.rate) / span);
		const to = Math.min(limit, Math.max(from + 1, firstElapsedReaching((k + 1) * span, timing.rate)));
		out.push({ from, to, media: timing.trimIn + advanceOf(from, timing.rate) - k * span, index: k });
		from = to;
	}
	return out;
}

interface Window {
	start: number;
	end: number;
}

function intersect(a: Window, b: Window): Window {
	return { start: Math.max(a.start, b.start), end: Math.min(a.end, b.end) };
}

function sounding(node: Node, doc: CFDocument): boolean {
	if (node.type === 'audio') return true;
	if (node.type !== 'video' || node.muted) return false;
	return Object.hasOwn(doc.assets, node.assetId) && doc.assets[node.assetId]?.hasAudio === true;
}

/**
 * Every sounding source of `doc` as {@link AudioEvent}s on the document
 * timeline, sorted by `startMs`, then by document order (scenes, layers,
 * nodes front to back as stored, then audio tracks and their clips).
 *
 * Rules (integer ms, D5):
 *
 * - **Sources.** `audio` nodes; `video` nodes that are not `muted` and whose
 *   asset declares `hasAudio: true` (an asset without audio, or with
 *   `hasAudio` unknown, is silent); every clip of `doc.audioTracks`.
 * - **Silent nodes.** A node that is hidden (`visible: false`), inside a
 *   hidden group, in a hidden layer or in a `guide` layer never sounds (what
 *   is not drawn is not heard). Opacity does not change loudness.
 * - **Scene time.** A node sounds inside its scene's segment of
 *   `resolveTimeline` (scene start to the next scene's start) and inside its
 *   own clip window and every ancestor group's clip window. Playback starts
 *   at the node's own `clip.startMs` (scene start without a clip), from
 *   `trimInMs`, like `videoMediaTime`: an ancestor's window only gates it.
 * - **Transitions (D6).** A transition plays over the tail of the outgoing
 *   scene and the incoming scene is drawn frozen at its local time 0 until
 *   its own start (`resolveFrame`). Audio follows the same timeline: the
 *   outgoing scene's sources keep playing until the end of the outgoing
 *   scene, and the incoming scene's sources start at the incoming scene's
 *   start (after the transition), never during it. Transitions never move or
 *   fade audio; use the fades.
 * - **Media time.** `mediaMs = trimInMs + floor(elapsed * playbackRate)`
 *   (audio nodes and clips: rate 1), the same rule as `videoMediaTime`. The
 *   trimmed span ends at `trimOutMs` (when after `trimInMs`), else at the
 *   asset duration (`assetDurations`, else `AssetRef.durationMs`), else it
 *   is unbounded. A non-looping source is silent after its span ends (a held
 *   video frame has no sound). A looping video is split into one event per
 *   pass (ids `<nodeId>`, `<nodeId>#1`, `<nodeId>#2`, ...), each restarting
 *   at `trimInMs` on the first whole ms where `videoMediaTime` wraps.
 * - **Document clips.** A clip sounds from `startMs` for `durationMs`
 *   (capped at the asset end after `trimInMs` when the duration is known),
 *   from media time `trimInMs`, at its constant `volume`.
 * - **Document end.** Nothing sounds outside `[0, totalDurationMs(doc))`.
 * - **Fades.** Linear, over the whole sounding span of the source (after
 *   every cut above; for a looping video all its passes together): fade-in
 *   from the span start, fade-out to the span end, each clamped to half the
 *   span when longer (see {@link audioGainAt}).
 */
export function resolveAudioSchedule(doc: CFDocument, assetDurations?: AudioAssetDurations): AudioEvent[] {
	const total = totalDurationMs(doc);
	const documentWindow: Window = { start: 0, end: total };
	const events: { event: AudioEvent; order: number }[] = [];
	let order = 0;
	const push = (event: AudioEvent) => events.push({ event, order: order++ });

	for (const segment of resolveTimeline(doc)) {
		const scene = segment.scene;
		const sceneWindow = intersect({ start: segment.startMs, end: segment.endMs }, documentWindow);
		for (const layer of scene.layers) {
			if (!layer.visible || layer.role === 'guide') continue;
			const visit = (nodes: readonly Node[], gate: Window): void => {
				for (const node of nodes) {
					if (!node.visible) continue;
					const own: Window = node.clip
						? { start: segment.startMs + node.clip.startMs, end: segment.startMs + node.clip.startMs + node.clip.durationMs }
						: { start: segment.startMs, end: segment.endMs };
					const window = intersect(gate, own);
					if (node.type === 'group') {
						visit(node.children, window);
						continue;
					}
					if (window.end <= window.start || !sounding(node, doc)) continue;
					const media = node as Extract<Node, { type: 'audio' | 'video' }>;
					const timing = nodeTiming(
						media.trimInMs,
						media.trimOutMs,
						durationOf(doc, media.assetId, assetDurations),
						media.type === 'video' ? media.playbackRate : 1,
						media.type === 'video' ? media.loop : false
					);
					const playStart = own.start;
					const cut: Pass[] = [];
					for (const pass of passes(timing, window.end - playStart)) {
						const from = Math.max(pass.from, window.start - playStart);
						if (pass.to <= from) continue;
						const media0 = pass.media + advanceOf(from, timing.rate) - advanceOf(pass.from, timing.rate);
						cut.push({ from, to: pass.to, media: media0, index: pass.index });
					}
					if (cut.length === 0) continue;
					const spanStartMs = playStart + (cut[0] as Pass).from;
					const spanEndMs = playStart + (cut[cut.length - 1] as Pass).to;
					const fades = clampFades(spanEndMs - spanStartMs, media.fadeInMs, media.fadeOutMs);
					const gain: AudioGain = { volume: media.volume, volumeOriginMs: segment.startMs, spanStartMs, spanEndMs, ...fades };
					for (const pass of cut) {
						push({
							id: pass.index === 0 ? node.id : `${node.id}#${pass.index}`,
							source: { kind: 'node', nodeType: media.type, nodeId: node.id, sceneId: scene.id, sceneIndex: segment.index, segment: pass.index },
							assetId: media.assetId,
							startMs: playStart + pass.from,
							endMs: playStart + pass.to,
							mediaStartMs: pass.media,
							playbackRate: timing.rate,
							gain
						});
					}
				}
			};
			visit(layer.children, sceneWindow);
		}
	}

	for (const track of doc.audioTracks) {
		for (const [clipIndex, clip] of track.clips.entries()) {
			const event = clipEvent(doc, track.id, clipIndex, clip, documentWindow, assetDurations);
			if (event) push(event);
		}
	}

	events.sort((a, b) => a.event.startMs - b.event.startMs || a.order - b.order);
	return events.map((entry) => entry.event);
}

function clipEvent(doc: CFDocument, trackId: string, clipIndex: number, clip: AudioClip, documentWindow: Window, assetDurations: AudioAssetDurations | undefined): AudioEvent | undefined {
	const start = wholeMs(clip.startMs) ?? 0;
	const trimIn = wholeMs(clip.trimInMs) ?? 0;
	let length = wholeMs(clip.durationMs) ?? 0;
	const assetDuration = durationOf(doc, clip.assetId, assetDurations);
	if (assetDuration !== undefined) length = Math.min(length, assetDuration - trimIn);
	const window = intersect({ start, end: start + length }, documentWindow);
	if (!(window.end > window.start)) return undefined;
	const fades = clampFades(window.end - window.start, clip.fadeInMs, clip.fadeOutMs);
	return {
		id: `${trackId}/${clipIndex}`,
		source: { kind: 'clip', trackId, clipIndex },
		assetId: clip.assetId,
		startMs: window.start,
		endMs: window.end,
		mediaStartMs: trimIn + (window.start - start),
		playbackRate: 1,
		gain: { volume: clip.volume, volumeOriginMs: 0, spanStartMs: window.start, spanEndMs: window.end, ...fades }
	};
}

function clampVolume(value: number): number {
	return Number.isFinite(value) ? Math.min(MAX_AUDIO_VOLUME, Math.max(0, value)) : 0;
}

/** The fade factor (0..1) of `gain` at document ms `t`: linear in from the span start, linear out to the span end. */
export function audioFadeAt(gain: AudioGain, t: number): number {
	let factor = 1;
	if (gain.fadeInMs > 0) factor *= clamp01((t - gain.spanStartMs) / gain.fadeInMs);
	if (gain.fadeOutMs > 0) factor *= clamp01((gain.spanEndMs - t) / gain.fadeOutMs);
	return factor;
}

/**
 * Gain (linear amplitude, `0..MAX_AUDIO_VOLUME`) of `event` at document ms
 * `documentMs`: the volume sampled at scene-local `documentMs -
 * volumeOriginMs` (core `sampleNumber`, keyframe easings included, clamped
 * to `0..MAX_AUDIO_VOLUME`) times the fade-in factor `clamp01((t -
 * spanStart) / fadeIn)` times the fade-out factor `clamp01((spanEnd - t) /
 * fadeOut)`. Fades are clamped to half the sounding span by
 * {@link resolveAudioSchedule}, so a 3 s fade on a 2 s clip fades in over
 * the first second and out over the last. 0 outside `[startMs, endMs)`.
 */
export function audioGainAt(event: AudioEvent, documentMs: number): number {
	if (!(documentMs >= event.startMs && documentMs < event.endMs)) return 0;
	const gain = event.gain;
	return clampVolume(sampleNumber(gain.volume, documentMs - gain.volumeOriginMs)) * audioFadeAt(gain, documentMs);
}

/** One gain automation point: document ms and gain. */
export interface AudioGainPoint {
	readonly timeMs: number;
	readonly value: number;
}

/** Largest volume of `volume` (keyframe values, clamped; at least 1e-6). */
function peakVolume(volume: Animatable<number>): number {
	const values = isAnimated(volume) ? volume.keyframes.map((frame) => frame.value) : [volume];
	return Math.max(1e-6, ...values.map(clampVolume));
}

function linearEasing(easing: unknown): boolean {
	return easing === undefined || easing === 'linear';
}

/**
 * Gain automation of `event` as points joined by straight lines (for Web
 * Audio `setValueAtTime` on the first point, then `linearRampToValueAtTime`
 * to each next one), from `startMs` to `endMs` (document ms) inside the
 * event. Breakpoints: the event ends, the fade ends and every volume
 * keyframe. Where the gain is not linear between two breakpoints (an eased
 * keyframe segment, or a volume ramp under a fade, which is quadratic) the
 * span is cut every `stepMs` at most and each piece is then halved until the
 * chord is within {@link AUDIO_GAIN_TOLERANCE} `× peak / 4` of the curve at
 * its quarter points (`peak` is the largest volume of the event, at least
 * 1e-6; halving stops at 1/64 ms). So joining the points with straight lines
 * matches {@link audioGainAt} within `AUDIO_GAIN_TOLERANCE × peak` (0.002 ×
 * the largest volume) for any keyframe spacing and easing, short eased
 * segments and steep `cubicBezier` curves included.
 */
export function audioGainPoints(event: AudioEvent, options: { startMs?: number; endMs?: number; stepMs?: number } = {}): AudioGainPoint[] {
	const from = Math.max(event.startMs, options.startMs ?? event.startMs);
	const to = Math.min(event.endMs, options.endMs ?? event.endMs);
	if (!(to > from)) return [];
	const step = options.stepMs !== undefined && options.stepMs > 0 ? options.stepMs : AUDIO_GAIN_STEP_MS;
	const gain = event.gain;
	const origin = gain.volumeOriginMs;
	const breaks = new Set<number>([from, to]);
	const add = (t: number) => {
		if (t > from && t < to) breaks.add(t);
	};
	if (gain.fadeInMs > 0) add(gain.spanStartMs + gain.fadeInMs);
	if (gain.fadeOutMs > 0) add(gain.spanEndMs - gain.fadeOutMs);
	const frames = isAnimated(gain.volume) ? gain.volume.keyframes : [];
	for (const frame of frames) add(origin + frame.atMs);
	const sorted = [...breaks].sort((a, b) => a - b);
	// Value at a point; the event end is exclusive, so its value is the limit from the left.
	const valueAt = (t: number) => clampVolume(sampleNumber(gain.volume, t - origin)) * audioFadeAt(gain, t);
	const points: AudioGainPoint[] = [];
	const pushPoint = (t: number) => points.push({ timeMs: t, value: valueAt(t) });
	const tolerance = (AUDIO_GAIN_TOLERANCE * peakVolume(gain.volume)) / 4;
	/** Push points over `(t0, t1]` (already sampled at `t0`), halving until the chord follows the curve. */
	const refine = (t0: number, v0: number, t1: number, v1: number, depth: number): void => {
		if (depth < 24 && t1 - t0 > 1 / 64) {
			for (const f of [0.25, 0.5, 0.75]) {
				if (Math.abs(valueAt(t0 + (t1 - t0) * f) - (v0 + (v1 - v0) * f)) > tolerance) {
					const tm = (t0 + t1) / 2;
					const vm = valueAt(tm);
					refine(t0, v0, tm, vm, depth + 1);
					refine(tm, vm, t1, v1, depth + 1);
					return;
				}
			}
		}
		points.push({ timeMs: t1, value: v1 });
	};
	pushPoint(sorted[0] as number);
	for (let i = 1; i < sorted.length; i++) {
		const a = sorted[i - 1] as number;
		const b = sorted[i] as number;
		const mid = (a + b) / 2;
		const fading = (gain.fadeInMs > 0 && mid < gain.spanStartMs + gain.fadeInMs) || (gain.fadeOutMs > 0 && mid > gain.spanEndMs - gain.fadeOutMs);
		let volumeLinear = true;
		let volumeConstant = true;
		if (frames.length > 1) {
			const local = mid - origin;
			const first = frames[0]!;
			const last = frames[frames.length - 1]!;
			if (local > first.atMs && local < last.atMs) {
				let k = 0;
				while (k + 1 < frames.length && frames[k + 1]!.atMs <= local) k++;
				const here = frames[k]!;
				const next = frames[k + 1]!;
				volumeConstant = here.value === next.value;
				volumeLinear = volumeConstant || linearEasing(here.easing);
			}
		}
		const fadesBoth = gain.fadeInMs > 0 && gain.fadeOutMs > 0 && mid < gain.spanStartMs + gain.fadeInMs && mid > gain.spanEndMs - gain.fadeOutMs;
		const linear = volumeLinear && (volumeConstant || !fading) && !fadesBoth;
		if (!linear) {
			const n = Math.max(1, Math.ceil((b - a) / step));
			let t0 = a;
			let v0 = (points[points.length - 1] as AudioGainPoint).value;
			for (let j = 1; j <= n; j++) {
				const t1 = j === n ? b : a + ((b - a) * j) / n;
				const v1 = valueAt(t1);
				refine(t0, v0, t1, v1, 0);
				t0 = t1;
				v0 = v1;
			}
		} else pushPoint(b);
	}
	return points;
}

/** Sounding sources of a document that need decoded audio: the assets of its events, in first-use order. */
export function audioAssetIds(events: readonly AudioEvent[]): Id[] {
	return [...new Set(events.map((event) => event.assetId))];
}

/** Whether `asset` can be a source of sound (an audio asset, or a video asset declaring an audio track). */
export function assetHasAudio(asset: AssetRef | undefined): boolean {
	return asset !== undefined && (asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio === true));
}
