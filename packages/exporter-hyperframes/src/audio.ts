import { audioGainPoints, isAnimated, resolveAudioSchedule, type AudioEvent, type CFDocument } from '@canvasforge/core';

/**
 * Largest gain HyperFrames accepts on `data-volume` and in a volume lane
 * (+12 dB, `MAX_AUDIO_GAIN` of `@hyperframes/core` 0.9.107). CanvasForge
 * volumes go up to 4; louder values are capped here.
 */
export const HYPERFRAMES_MAX_GAIN = 3.98;

/** Most points HyperFrames reads from one automation lane (`MAX_AUTOMATION_POINTS`). */
export const HYPERFRAMES_MAX_LANE_POINTS = 512;

/** A volume lane point in HyperFrames' automation format: clip-local seconds and linear gain. */
export interface LanePoint {
	readonly t: number;
	readonly v: number;
}

/** One `<audio>` element of the exported composition, as attribute values. */
export interface AudioElementSpec {
	/** Element id (`cf-audio-<n>`, n from 1 in schedule order): HyperFrames mixes only `audio[id][src]`. */
	readonly id: string;
	/** The CF-304 schedule event it plays (`AudioEvent.id`), written as `data-cf-event`. */
	readonly eventId: string;
	readonly assetId: string;
	/** Project-relative asset file. */
	readonly src: string;
	/** Seconds (`data-start`, `data-duration`, `data-media-start`). */
	readonly start: number;
	readonly duration: number;
	readonly mediaStart: number;
	/** `data-playback-rate`; omitted when 1. */
	readonly playbackRate: number;
	/** `data-volume` (static gain, capped at {@link HYPERFRAMES_MAX_GAIN}); omitted when a lane carries the gain. */
	readonly volume?: number;
	/** `data-fade-in` / `data-fade-out` in seconds (0 = none); only with a static volume. */
	readonly fadeIn: number;
	readonly fadeOut: number;
	/** Volume lane (`data-automation`) when the gain is not a static volume with clip-edge fades. */
	readonly lane?: readonly LanePoint[];
}

/** Seconds from integer ms, as an exact short decimal (no float noise such as 0.30000000000000004). */
export function msToSeconds(ms: number): number {
	return Number((ms / 1000).toFixed(6));
}

function capGain(value: number): number {
	return Number(Math.min(HYPERFRAMES_MAX_GAIN, Math.max(0, value)).toFixed(6));
}

/**
 * Whether the event's gain is what HyperFrames' static attributes express:
 * a constant volume times linear fades that start at this event's start and
 * end at its end (`data-fade-in` / `data-fade-out` fade over the element's
 * own window). Keyframed volume, and the later passes of a looping video
 * (whose fades span all passes), need a volume lane instead.
 */
function isStaticGain(event: AudioEvent): boolean {
	const gain = event.gain;
	if (isAnimated(gain.volume)) return false;
	const dur = event.endMs - event.startMs;
	const fadesInside = (gain.fadeInMs === 0 || gain.spanStartMs === event.startMs) && (gain.fadeOutMs === 0 || gain.spanEndMs === event.endMs);
	const fadesFit = gain.fadeInMs <= dur && gain.fadeOutMs <= dur && gain.fadeInMs + gain.fadeOutMs <= dur;
	return fadesInside && fadesFit;
}

/**
 * Reduce a gain curve to at most `limit` points while keeping its shape:
 * the point whose removal changes the curve least (its distance from the
 * line between its neighbours, Visvalingam-style) goes first, until the
 * curve fits. Endpoints always stay. Keyframe times, fade ends and abrupt
 * steps (two points 1 ms apart with very different gains) cost the most to
 * remove, so they are the last to go; even resampling would smear a step
 * into a ramp of `span / (limit - 1)`.
 */
export function reduceGainPoints<P extends { readonly timeMs: number; readonly value: number }>(points: readonly P[], limit: number): P[] {
	const n = points.length;
	if (n <= limit || n <= 2) return [...points];
	const prev = new Int32Array(n);
	const next = new Int32Array(n);
	const cost = new Float64Array(n);
	const version = new Uint32Array(n);
	const removed = new Uint8Array(n);
	for (let i = 0; i < n; i++) {
		prev[i] = i - 1;
		next[i] = i + 1;
	}
	const costOf = (i: number): number => {
		const a = points[prev[i]!]!;
		const b = points[i]!;
		const c = points[next[i]!]!;
		const span = c.timeMs - a.timeMs;
		const f = span > 0 ? (b.timeMs - a.timeMs) / span : 0;
		return Math.abs(b.value - (a.value + (c.value - a.value) * f));
	};
	// Binary min-heap of [cost, index, version]; stale entries are skipped when popped.
	const heap: [number, number, number][] = [];
	const less = (x: [number, number, number], y: [number, number, number]): boolean => x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]);
	const push = (entry: [number, number, number]): void => {
		heap.push(entry);
		let k = heap.length - 1;
		while (k > 0) {
			const parent = (k - 1) >> 1;
			if (!less(heap[k]!, heap[parent]!)) break;
			[heap[k], heap[parent]] = [heap[parent]!, heap[k]!];
			k = parent;
		}
	};
	const pop = (): [number, number, number] => {
		const top = heap[0]!;
		const last = heap.pop()!;
		if (heap.length > 0) {
			heap[0] = last;
			let k = 0;
			for (;;) {
				const l = 2 * k + 1;
				const r = l + 1;
				let m = k;
				if (l < heap.length && less(heap[l]!, heap[m]!)) m = l;
				if (r < heap.length && less(heap[r]!, heap[m]!)) m = r;
				if (m === k) break;
				[heap[k], heap[m]] = [heap[m]!, heap[k]!];
				k = m;
			}
		}
		return top;
	};
	for (let i = 1; i < n - 1; i++) {
		cost[i] = costOf(i);
		push([cost[i]!, i, 0]);
	}
	let left = n;
	while (left > limit && heap.length > 0) {
		const [, i, v] = pop();
		if (removed[i] || v !== version[i]) continue;
		removed[i] = 1;
		left--;
		const a = prev[i]!;
		const c = next[i]!;
		next[a] = c;
		prev[c] = a;
		for (const j of [a, c]) {
			if (j <= 0 || j >= n - 1) continue;
			// A neighbour never becomes cheaper to drop than the point just dropped (keeps the order monotone).
			cost[j] = Math.max(costOf(j), cost[i]!);
			version[j]!++;
			push([cost[j]!, j, version[j]!]);
		}
	}
	const out: P[] = [];
	for (let i = 0; i < n; i++) if (!removed[i]) out.push(points[i]!);
	return out;
}

/**
 * The event's gain as at most {@link HYPERFRAMES_MAX_LANE_POINTS} lane
 * points (core `audioGainPoints`, so the same breakpoints as the Web Audio
 * preview and the CF-305 mix), in seconds from the event start. Denser
 * curves are reduced with {@link reduceGainPoints}, which keeps keyframes,
 * fade ends and steps and drops the points that matter least.
 */
export function gainLane(event: AudioEvent): LanePoint[] {
	const points = reduceGainPoints(audioGainPoints(event), HYPERFRAMES_MAX_LANE_POINTS);
	return points.map((point) => ({ t: msToSeconds(point.timeMs - event.startMs), v: capGain(point.value) }));
}

/**
 * The `<audio>` elements of a document (CF-304 audio model): one per event
 * of core `resolveAudioSchedule` (audio nodes, unmuted video nodes whose
 * asset has `hasAudio: true`, document audio track clips; looping videos
 * one element per pass), in schedule order. `pathOf` maps an asset id to
 * its project file; events whose asset has no file are skipped (none, after
 * `prepareDocument`). Asset durations come from `AssetRef.durationMs`.
 */
export function audioElements(doc: CFDocument, pathOf: ReadonlyMap<string, string>): AudioElementSpec[] {
	const out: AudioElementSpec[] = [];
	for (const event of resolveAudioSchedule(doc)) {
		const src = pathOf.get(event.assetId);
		if (src === undefined || event.endMs <= event.startMs) continue;
		const base = {
			id: `cf-audio-${out.length + 1}`,
			eventId: event.id,
			assetId: event.assetId,
			src,
			start: msToSeconds(event.startMs),
			duration: msToSeconds(event.endMs - event.startMs),
			mediaStart: msToSeconds(event.mediaStartMs),
			playbackRate: event.playbackRate
		};
		if (isStaticGain(event)) {
			const volume = event.gain.volume as number;
			out.push({ ...base, volume: capGain(volume), fadeIn: msToSeconds(event.gain.fadeInMs), fadeOut: msToSeconds(event.gain.fadeOutMs) });
		} else {
			out.push({ ...base, fadeIn: 0, fadeOut: 0, lane: gainLane(event) });
		}
	}
	return out;
}
