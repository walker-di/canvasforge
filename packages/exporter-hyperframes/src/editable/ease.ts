// Mode 2 (CF-402): core easings as the CSS easing functions of Web Animations keyframes. Pure; no DOM.
import { cubicBezier, type Easing } from '@canvasforge/core';
import { num } from './format.js';

/**
 * The easing of one keyframe segment: CSS `linear`, a `cubic-bezier()`, or
 * a `linear()` through output values (`values[0]` at input 0, the last at
 * input 1), evenly spaced or at the given `inputs` (ascending, 0 first and 1
 * last). Values of a `points` easing may leave 0..1 (a curve cut short, an
 * overshoot).
 */
export type SegmentEasing =
	| { readonly kind: 'linear' }
	| { readonly kind: 'bezier'; readonly points: readonly [number, number, number, number] }
	| { readonly kind: 'points'; readonly values: readonly number[]; readonly inputs?: readonly number[] };

export const LINEAR: SegmentEasing = Object.freeze({ kind: 'linear' });

/** Core `ease_in` (t²): a cubic Bézier whose x is linear in its parameter, so it is exact. */
const EASE_IN: SegmentEasing = Object.freeze({ kind: 'bezier', points: [1 / 3, 0, 2 / 3, 1 / 3] as const });
/** Core `ease_out` (1 - (1 - t)²), exact the same way. */
const EASE_OUT: SegmentEasing = Object.freeze({ kind: 'bezier', points: [1 / 3, 2 / 3, 2 / 3, 1] as const });

/** The CSS text of a segment easing. */
export function cssEasing(easing: SegmentEasing): string {
	switch (easing.kind) {
		case 'linear':
			return 'linear';
		case 'bezier':
			return `cubic-bezier(${easing.points.map((value) => num(value, 9)).join(', ')})`;
		case 'points': {
			const inputs = easing.inputs;
			return `linear(${easing.values.map((value, i) => (inputs ? `${num(value, 6)} ${num((inputs[i] as number) * 100, 6)}%` : num(value, 6))).join(', ')})`;
		}
	}
}

/**
 * CSS easing of each core easing preset. Core's presets are quadratic, and a
 * quadratic is a cubic Bézier with control points at thirds, so `ease_in` and
 * `ease_out` are exact `cubic-bezier()`s. `ease_in_out` (2t², then the
 * mirrored half) is no single CSS curve: the exporter splits such a segment
 * at its midpoint (half the time, half the change) into an `ease_in` and an
 * `ease_out` half, which is exact too.
 */
export const EDITABLE_PRESET_EASINGS: Readonly<{ linear: string; ease_in: string; ease_out: string; ease_in_out: readonly [string, string] }> = Object.freeze({
	linear: 'linear',
	ease_in: cssEasing(EASE_IN),
	ease_out: cssEasing(EASE_OUT),
	ease_in_out: Object.freeze([cssEasing(EASE_IN), cssEasing(EASE_OUT)] as const)
});

/**
 * The segment easings of a core easing: one, or two halves for
 * `ease_in_out` (see {@link EDITABLE_PRESET_EASINGS}). `undefined` is linear,
 * as in core `ease`.
 */
export function segmentEasings(easing: Easing | undefined): readonly SegmentEasing[] {
	if (easing === undefined || easing === 'linear') return [LINEAR];
	if (easing === 'ease_in') return [EASE_IN];
	if (easing === 'ease_out') return [EASE_OUT];
	if (easing === 'ease_in_out') return [EASE_IN, EASE_OUT];
	return [{ kind: 'bezier', points: easing.cubicBezier }];
}

/** The output of a segment easing at input progress `p` (0..1), as the browser computes it. */
export function evalEasing(easing: SegmentEasing, p: number): number {
	const t = Math.min(1, Math.max(0, p));
	switch (easing.kind) {
		case 'linear':
			return t;
		case 'bezier': {
			const [x1, y1, x2, y2] = easing.points;
			return cubicBezier(x1, y1, x2, y2, t);
		}
		case 'points': {
			const values = easing.values;
			if (values.length === 1) return values[0] as number;
			const inputs = easing.inputs;
			if (inputs) {
				let index = 0;
				while (index < inputs.length - 2 && (inputs[index + 1] as number) <= t) index++;
				const a = inputs[index] as number;
				const b = inputs[index + 1] as number;
				const from = values[index] as number;
				const to = values[index + 1] as number;
				return b > a ? from + (to - from) * ((t - a) / (b - a)) : to;
			}
			const position = t * (values.length - 1);
			const index = Math.min(values.length - 2, Math.floor(position));
			const from = values[index] as number;
			const to = values[index + 1] as number;
			return from + (to - from) * (position - index);
		}
	}
}

/**
 * A `linear()` easing through `samples + 1` evenly spaced points of
 * `value(t)` for `t` in 0..1 (joined by straight lines, as the browser draws
 * `linear()`). Used for curves CSS has no function for: the `bounce`
 * in-effect and the sine waves of loop effects, sampled from core's own
 * formulas.
 */
export function sampledEasing(value: (t: number) => number, samples: number): SegmentEasing {
	const values: number[] = [];
	for (let i = 0; i <= samples; i++) values.push(value(i / samples));
	return { kind: 'points', values };
}

/** Largest error (output progress) of a `linear()` through a cut-short easing against the easing itself. */
const RANGE_TOLERANCE = 1e-5;
/** First and most samples of such a `linear()`. */
const RANGE_MIN_SAMPLES = 64;
const RANGE_MAX_SAMPLES = 4096;

/** De Casteljau split of a 1D cubic Bézier (control values `c`) at parameter `s`: the two halves. */
function splitCubic(c: readonly [number, number, number, number], s: number): [[number, number, number, number], [number, number, number, number]] {
	const [a, b, d, e] = c;
	const ab = a + (b - a) * s;
	const bd = b + (d - b) * s;
	const de = d + (e - d) * s;
	const abd = ab + (bd - ab) * s;
	const bde = bd + (de - bd) * s;
	const mid = abd + (bde - abd) * s;
	return [
		[a, ab, abd, mid],
		[mid, bde, de, e]
	];
}

/** The Bézier parameter where x(s) = `x` (x monotonic: control x in 0..1), by bisection to double precision. */
function bezierParameter(x1: number, x2: number, x: number): number {
	if (x <= 0) return 0;
	if (x >= 1) return 1;
	let low = 0;
	let high = 1;
	for (let step = 0; step < 60; step++) {
		const s = (low + high) / 2;
		const inverse = 1 - s;
		const value = 3 * inverse * inverse * s * x1 + 3 * inverse * s * s * x2 + s * s * s;
		if (value < x) low = s;
		else high = s;
	}
	return (low + high) / 2;
}

/**
 * The part `[p0, p1]` of a `cubic-bezier()` easing as a `cubic-bezier()` of
 * its own: the sub-curve (de Casteljau) scaled to the unit square, so it is
 * the same curve, exactly. `y0` / `y1` are the easing's outputs at `p0` /
 * `p1` (the keyframe values of the cut segment). `undefined` when the
 * sub-curve has no CSS form (flat output, or control x outside 0..1).
 */
export function bezierRange(points: readonly [number, number, number, number], p0: number, p1: number): { easing: SegmentEasing; y0: number; y1: number } | undefined {
	const [x1, y1, x2, y2] = points;
	const s0 = bezierParameter(x1, x2, p0);
	const s1 = bezierParameter(x1, x2, p1);
	if (!(s1 > s0)) return undefined;
	const cut = (c: [number, number, number, number]): [number, number, number, number] => {
		const tail = splitCubic(c, s0)[1];
		return splitCubic(tail, (s1 - s0) / (1 - s0))[0];
	};
	const xs = cut([0, x1, x2, 1]);
	const ys = cut([0, y1, y2, 1]);
	const xSpan = xs[3] - xs[0];
	const ySpan = ys[3] - ys[0];
	if (!(xSpan > 0) || Math.abs(ySpan) < 1e-6) return undefined;
	const nx1 = (xs[1] - xs[0]) / xSpan;
	const nx2 = (xs[2] - xs[0]) / xSpan;
	if (nx1 < -1e-12 || nx1 > 1 + 1e-12 || nx2 < -1e-12 || nx2 > 1 + 1e-12) return undefined;
	const clamp = (value: number) => Math.min(1, Math.max(0, value));
	return {
		easing: { kind: 'bezier', points: [clamp(nx1), (ys[1] - ys[0]) / ySpan, clamp(nx2), (ys[2] - ys[0]) / ySpan] },
		y0: evalEasing({ kind: 'bezier', points }, p0),
		y1: evalEasing({ kind: 'bezier', points }, p1)
	};
}

/**
 * The easing over `[p0, p1]` (0..1) of a segment, over the whole of a
 * shorter segment with the same end values: output progress
 * `E(p0 + (p1 - p0)·u)` (output relative to the whole change, so the
 * shorter segment starts at `E(p0)` and reaches `E(p1)` of the change).
 * Exact for `linear` and for a `points` easing (its breakpoints inside the
 * range, at their inputs); otherwise a `linear()` with as many evenly spaced
 * samples (64, doubled up to 4096) as it takes to stay within 1e-5 of the
 * easing between them (checked at quarter steps). A cut `cubic-bezier()`
 * is better written exactly with {@link bezierRange}.
 */
export function truncatedEasingRange(easing: SegmentEasing, p0: number, p1: number): SegmentEasing {
	if (easing.kind === 'linear') return { kind: 'points', values: [p0, p1] };
	if (easing.kind === 'points') {
		const span = p1 - p0;
		const count = easing.values.length - 1;
		const inputs: number[] = [0];
		const values: number[] = [evalEasing(easing, p0)];
		for (let k = 0; k <= count; k++) {
			const at = easing.inputs ? (easing.inputs[k] as number) : k / count;
			if (at > p0 && at < p1) {
				inputs.push((at - p0) / span);
				values.push(easing.values[k] as number);
			}
		}
		inputs.push(1);
		values.push(evalEasing(easing, p1));
		return inputs.length === 2 ? { kind: 'points', values } : { kind: 'points', values, inputs };
	}
	const exact = (u: number) => evalEasing(easing, p0 + (p1 - p0) * u);
	let candidate: SegmentEasing = LINEAR;
	for (let samples = RANGE_MIN_SAMPLES; samples <= RANGE_MAX_SAMPLES; samples *= 2) {
		candidate = sampledEasing(exact, samples);
		let worst = 0;
		for (let i = 0; i < samples && worst <= RANGE_TOLERANCE; i++) {
			for (const f of [0.25, 0.5, 0.75]) {
				const u = (i + f) / samples;
				worst = Math.max(worst, Math.abs(evalEasing(candidate, u) - exact(u)));
			}
		}
		if (worst <= RANGE_TOLERANCE) break;
	}
	return candidate;
}
