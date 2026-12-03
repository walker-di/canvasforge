// Mode 2 (CF-402): animation tracks of the editable composition. One track per element and CSS
// property, written as one Web Animations keyframe list over the whole document; HyperFrames seeks
// every animation (`document.getAnimations()`, `currentTime` = document ms). Pure; no DOM.
import { bezierRange, cssEasing, evalEasing, LINEAR, segmentEasings, truncatedEasingRange, type SegmentEasing } from './ease.js';
import { num } from './format.js';
import type { Easing } from '@canvasforge/core';

/** A track value: a number (a registered `<number>` custom property or `opacity`) or CSS text (`visibility`, `width`). */
export type TrackValue = number | string;

/** A change on a track: a jump at `startMs` (`endMs === startMs`), or a segment from `from` to `to`. */
interface Piece {
	readonly startMs: number;
	readonly endMs: number;
	readonly from: TrackValue;
	readonly to: TrackValue;
	readonly easing: SegmentEasing;
}

/** One keyframe: document ms, value, easing of the segment to the next keyframe. */
export interface TrackKeyframe {
	readonly ms: number;
	readonly value: TrackValue;
	readonly easing: SegmentEasing;
}

class Track {
	readonly pieces: Piece[] = [];
	constructor(
		readonly id: string,
		readonly property: string,
		readonly initial: TrackValue
	) {}
}

/** Text of a track value in the script: numbers at 6 decimals, strings as JSON. */
function valueText(value: TrackValue): string {
	return typeof value === 'number' ? num(value, 6) : JSON.stringify(value);
}

/** Time text of a keyframe (ms, 3 decimals: µs). */
function msText(ms: number): string {
	return num(ms, 3);
}

/**
 * The tracks of one composition, in creation order (the script's order).
 * Pieces of one track are applied in time order; a piece that starts
 * before the previous one ends cuts that one short (as a later tween
 * overrides an earlier one), and nothing runs past the document's end (so
 * every animation ends with the composition: HyperFrames infers a duration
 * floor from the animations' end times).
 */
export class Tracks {
	private readonly tracks = new Map<string, Track>();

	/** The track of `property` on element `id`, created with `initial` (the value before its first change). */
	private track(id: string, property: string, initial: TrackValue): Track {
		const key = `${id}\u0000${property}`;
		let track = this.tracks.get(key);
		if (!track) {
			track = new Track(id, property, initial);
			this.tracks.set(key, track);
		}
		return track;
	}

	/** Declare a track with its initial value (no-op when it exists). */
	declare(id: string, property: string, initial: TrackValue): void {
		this.track(id, property, initial);
	}

	/** Jump to `value` at document `ms` (an event time: see `eventMs`). */
	set(id: string, property: string, ms: number, value: TrackValue, initial: TrackValue): void {
		this.track(id, property, initial).pieces.push({ startMs: ms, endMs: ms, from: value, to: value, easing: LINEAR });
	}

	/** A segment with a segment easing. A zero or negative duration is a jump to `to` at `startMs`. */
	segment(id: string, property: string, startMs: number, endMs: number, from: TrackValue, to: TrackValue, easing: SegmentEasing, initial: TrackValue): void {
		const track = this.track(id, property, initial);
		if (!(endMs > startMs)) track.pieces.push({ startMs, endMs: startMs, from: to, to, easing: LINEAR });
		else track.pieces.push({ startMs, endMs, from, to, easing });
	}

	/**
	 * A segment eased by a core easing, like core `sample` between two
	 * keyframes. `ease_in_out` becomes two exact halves.
	 */
	tween(id: string, property: string, startMs: number, endMs: number, from: number, to: number, easing: Easing | undefined, initial: TrackValue): void {
		const parts = segmentEasings(easing);
		if (parts.length === 1 || !(endMs > startMs)) {
			this.segment(id, property, startMs, endMs, from, to, parts[0] as SegmentEasing, initial);
			return;
		}
		const midMs = (startMs + endMs) / 2;
		const mid = (from + to) / 2;
		this.segment(id, property, startMs, midMs, from, mid, parts[0] as SegmentEasing, initial);
		this.segment(id, property, midMs, endMs, mid, to, parts[1] as SegmentEasing, initial);
	}

	/** Keyframes of every track that changes over `[0, durationMs]`, in creation order (a constant track is just its element's inline value). */
	keyframes(durationMs: number): { id: string; property: string; frames: TrackKeyframe[] }[] {
		return [...this.tracks.values()]
			.filter((track) => track.pieces.length > 0)
			.map((track) => ({ id: track.id, property: track.property, frames: trackKeyframes(track, durationMs) }))
			.filter(({ frames }) => frames.some((frame) => frame.value !== (frames[0] as TrackKeyframe).value));
	}

	/**
	 * The script lines that create the animations: the duration, the easing
	 * table, one track per line (`[element id, CSS property, [[ms, value,
	 * easing index?], …]]`), the composition's start in the page (the sum of
	 * the numeric `data-start`s from `#cf-root` up: 0 at the top level, the
	 * host's start in a sub-composition, since HyperFrames' Web Animations
	 * adapter seeks host time) and the loop that calls `element.animate()`
	 * with that `delay` and `fill: "both"` and pauses each animation at 0
	 * (HyperFrames then sets `currentTime` to the page time of each frame).
	 */
	script(durationMs: number): string[] {
		const tracks = durationMs > 0 ? this.keyframes(durationMs) : [];
		if (tracks.length === 0) return ['// No animated values.'];
		const easings: string[] = ['linear'];
		const easingIndex = new Map<string, number>([['linear', 0]]);
		const indexOf = (easing: SegmentEasing): number => {
			const text = cssEasing(easing);
			let index = easingIndex.get(text);
			if (index === undefined) {
				index = easings.length;
				easings.push(text);
				easingIndex.set(text, index);
			}
			return index;
		};
		const rows = tracks.map(({ id, property, frames }) => {
			const list = frames.map((frame) => {
				const index = indexOf(frame.easing);
				return `[${msText(frame.ms)}, ${valueText(frame.value)}${index > 0 ? `, ${index}` : ''}]`;
			});
			return `[${JSON.stringify(id)}, ${JSON.stringify(property)}, [${list.join(', ')}]]`;
		});
		return [
			`const durationMs = ${msText(durationMs)};`,
			'// Easing of the segment from a keyframe to the next (by index; none is linear).',
			`const easings = [${easings.map((text) => JSON.stringify(text)).join(', ')}];`,
			'// [element id, CSS property, [[document ms, value, easing index?], …]]',
			'const tracks = [',
			...rows.map((row, index) => `  ${row}${index < rows.length - 1 ? ',' : ''}`),
			'];',
			'// The composition\'s start in the page (ms): 0 at the top level, the host\'s data-start when it is',
			'// mounted as a sub-composition (HyperFrames seeks Web Animations in host time, so they wait that long).',
			'let startMs = 0;',
			"for (let node = document.getElementById('cf-root'); node; node = node.parentElement) {",
			"  const start = Number.parseFloat(node.getAttribute('data-start') ?? '');",
			'  if (Number.isFinite(start)) startMs += start * 1000;',
			'}',
			'for (const [id, property, frames] of tracks) {',
			'  const element = document.getElementById(id);',
			'  if (!element) continue;',
			'  const keyframes = frames.map(([ms, value, easing = 0]) => ({ offset: ms / durationMs, easing: easings[easing], [property]: String(value) }));',
			"  element.animate(keyframes, { delay: startMs, duration: durationMs, fill: 'both', iterations: 1 }).pause();",
			'}'
		];
	}
}

/** Value of a piece at `ms` inside it. */
function pieceValue(piece: Piece, ms: number): TrackValue {
	if (!(piece.endMs > piece.startMs)) return piece.to;
	if (typeof piece.from !== 'number' || typeof piece.to !== 'number') return ms < piece.endMs ? piece.from : piece.to;
	const e = evalEasing(piece.easing, (ms - piece.startMs) / (piece.endMs - piece.startMs));
	return piece.from + (piece.to - piece.from) * e;
}

/**
 * Keyframes of a track: the initial value at 0, then each piece in time
 * order (a hold to its start, a jump when its start value differs, the
 * segment), the last value held to `durationMs`. A segment cut short (by the
 * next piece or the end) keeps its end values and gets a truncated easing,
 * so it reaches the value it has at the cut.
 */
function trackKeyframes(track: Track, durationMs: number): TrackKeyframe[] {
	const pieces = track.pieces
		.map((piece, order) => ({ piece, order }))
		.sort((a, b) => a.piece.startMs - b.piece.startMs || a.order - b.order)
		.map(({ piece }) => piece);
	const frames: { ms: number; value: TrackValue; easing: SegmentEasing }[] = [{ ms: 0, value: track.initial, easing: LINEAR }];
	let value: TrackValue = track.initial;
	const push = (ms: number, next: TrackValue, easing: SegmentEasing = LINEAR): void => {
		const last = frames[frames.length - 1] as { ms: number; value: TrackValue; easing: SegmentEasing };
		if (last.ms === ms && last.value === next) {
			last.easing = easing;
			return;
		}
		frames.push({ ms, value: next, easing });
	};
	for (let i = 0; i < pieces.length; i++) {
		const piece = pieces[i] as Piece;
		const start = Math.max(0, piece.startMs);
		if (start > durationMs) break;
		if (!(piece.endMs > piece.startMs)) {
			if (value !== piece.to) {
				push(start, value);
				push(start, piece.to);
			}
			value = piece.to;
			continue;
		}
		const next = pieces[i + 1];
		const limit = Math.min(durationMs, next ? Math.max(start, next.startMs) : Infinity);
		const end = Math.min(piece.endMs, limit);
		const startValue = pieceValue(piece, start);
		if (value !== startValue) push(start, value);
		if (!(end > start)) {
			value = startValue;
			push(start, value);
			continue;
		}
		// A segment cut short (by the next piece, the document end, or one that would start before 0)
		// keeps its end values and covers part of its easing (output relative to the whole change).
		const p0 = (start - piece.startMs) / (piece.endMs - piece.startMs);
		const p1 = (end - piece.startMs) / (piece.endMs - piece.startMs);
		if (p0 === 0 && p1 === 1) {
			push(start, piece.from, piece.easing);
			push(end, piece.to);
			value = piece.to;
			continue;
		}
		// A cut cubic-bezier is its sub-curve, exactly: a cubic-bezier() between the values at the cut.
		const sub = piece.easing.kind === 'bezier' && typeof piece.from === 'number' && typeof piece.to === 'number' ? bezierRange(piece.easing.points, p0, p1) : undefined;
		if (sub && typeof piece.from === 'number' && typeof piece.to === 'number') {
			const change = piece.to - piece.from;
			value = piece.from + change * sub.y1;
			push(start, piece.from + change * sub.y0, sub.easing);
			push(end, value);
			continue;
		}
		const easing = truncatedEasingRange(piece.easing, p0, p1);
		push(start, piece.from, easing);
		push(end, piece.to);
		// The value the segment reaches (a `linear()` may end short of `to`): held from here.
		value = pieceValue(piece, end);
		if (typeof value === 'number' && typeof piece.to === 'number' && Math.abs(value - piece.to) <= 1e-9 * Math.max(1, Math.abs(piece.to))) value = piece.to;
		if (value !== piece.to) push(end, value);
	}
	push(durationMs, value);
	return frames;
}
