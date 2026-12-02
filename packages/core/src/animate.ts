import type { Animatable, Easing, Keyframe, Ms, NormRect } from './types.js';

/** `value` clamped to `0..1` (`NaN` is returned unchanged). */
export function clamp01(value: number): number {
	return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Solve a CSS-style cubic bezier easing: given progress `x` on the time axis,
 * return the eased value. Control points are `(x1, y1)` and `(x2, y2)`.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
	if (x <= 0) return 0;
	if (x >= 1) return 1;
	const bezier = (a: number, b: number, t: number) => {
		const inverse = 1 - t;
		return 3 * inverse * inverse * t * a + 3 * inverse * t * t * b + t * t * t;
	};
	const slope = (a: number, b: number, t: number) => {
		const inverse = 1 - t;
		return 3 * inverse * inverse * a + 6 * inverse * t * (b - a) + 3 * t * t * (1 - b);
	};
	// Newton-Raphson first; it converges in a few steps for well-formed curves.
	let t = x;
	for (let step = 0; step < 8; step++) {
		const error = bezier(x1, x2, t) - x;
		if (Math.abs(error) < 1e-7) return bezier(y1, y2, t);
		const derivative = slope(x1, x2, t);
		if (Math.abs(derivative) < 1e-6) break;
		t -= error / derivative;
	}
	// Bisection fallback: always converges because x(t) is monotonic for x1, x2 in 0..1.
	let low = 0;
	let high = 1;
	t = x;
	for (let step = 0; step < 40; step++) {
		const value = bezier(x1, x2, t);
		if (Math.abs(value - x) < 1e-7) break;
		if (value < x) low = t;
		else high = t;
		t = (low + high) / 2;
	}
	return bezier(y1, y2, t);
}

/** Map linear progress `0..1` through an easing. */
export function ease(easing: Easing | undefined, progress: number): number {
	const t = clamp01(progress);
	if (easing === undefined || easing === 'linear') return t;
	if (easing === 'ease_in') return t * t;
	if (easing === 'ease_out') return 1 - (1 - t) * (1 - t);
	if (easing === 'ease_in_out') return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
	const [x1, y1, x2, y2] = easing.cubicBezier;
	return cubicBezier(x1, y1, x2, y2, t);
}

/** Linear interpolation between two values of a type at `factor` (`0` is `from`, `1` is `to`). */
export type Lerp<T> = (from: T, to: T, factor: number) => T;

/** {@link Lerp} for numbers. */
export const lerpNumber: Lerp<number> = (from, to, factor) => from + (to - from) * factor;

/** {@link Lerp} for normalised rectangles (component-wise). */
export const lerpNormRect: Lerp<NormRect> = (from, to, factor) => ({
	x: lerpNumber(from.x, to.x, factor),
	y: lerpNumber(from.y, to.y, factor),
	w: lerpNumber(from.w, to.w, factor),
	h: lerpNumber(from.h, to.h, factor)
});

/** Whether an {@link Animatable} value is keyframed rather than a constant. */
export function isAnimated<T>(value: Animatable<T>): value is { keyframes: Keyframe<T>[] } {
	return typeof value === 'object' && value !== null && Array.isArray((value as { keyframes?: unknown }).keyframes);
}

/**
 * Sample an animatable value at scene-local time `localMs`.
 *
 * Before the first keyframe the first value holds; after the last keyframe
 * the last value holds. Between two keyframes the easing of the earlier one
 * applies. The function is pure, so frames can be requested in any order.
 */
export function sample<T>(value: Animatable<T>, localMs: Ms, lerp: Lerp<T>): T {
	if (!isAnimated(value)) return value;
	const frames = value.keyframes;
	const first = frames[0];
	const last = frames[frames.length - 1];
	if (first === undefined || last === undefined) throw new Error('an animated value needs at least one keyframe');
	if (localMs <= first.atMs) return first.value;
	if (localMs >= last.atMs) return last.value;

	// Binary search for the keyframe at or before `localMs`.
	let low = 0;
	let high = frames.length - 1;
	while (high - low > 1) {
		const middle = (low + high) >> 1;
		if (frames[middle]!.atMs <= localMs) low = middle;
		else high = middle;
	}
	const from = frames[low]!;
	const to = frames[high]!;
	const progress = (localMs - from.atMs) / (to.atMs - from.atMs);
	return lerp(from.value, to.value, ease(from.easing, progress));
}

/** The value of an animatable number at a scene-local time (eased between keyframes, held before the first and after the last). */
export function sampleNumber(value: Animatable<number>, localMs: Ms): number {
	return sample(value, localMs, lerpNumber);
}

/** The value of an animatable normalised rectangle (e.g. a scene camera) at a scene-local time. */
export function sampleNormRect(value: Animatable<NormRect>, localMs: Ms): NormRect {
	return sample(value, localMs, lerpNormRect);
}
