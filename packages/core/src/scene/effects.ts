import { clamp01, ease } from '../animate.js';
import type { EffectRef, Ms, Node } from '../types.js';

/**
 * Combined contribution of a node's preset effects at one instant.
 *
 * `dx`, `dy` (canvas px) and `rotationAdd` (degrees) are added to the node's
 * sampled transform; `scaleMul` multiplies both scale axes and `opacityMul`
 * multiplies the sampled opacity (the product is clamped to `0..1` by the
 * caller). `visibleChars` is set only for text nodes with a typewriter effect.
 */
export interface EffectDelta {
	dx: number;
	dy: number;
	scaleMul: number;
	rotationAdd: number;
	opacityMul: number;
	/** Text only: number of UTF-16 code units shown. `undefined` means all. */
	visibleChars?: number;
}

/** Default `durationMs` of `in` and `out` effects. */
export const EFFECT_DEFAULT_TRANSITION_MS: Ms = 500;
/** Default `durationMs` (the period) of `loop` effects. */
export const EFFECT_DEFAULT_LOOP_PERIOD_MS: Ms = 2000;

const TWO_PI = 2 * Math.PI;

/** Default `amount` per preset. `typewriter` has no amount. */
const DEFAULT_AMOUNT: Readonly<Record<EffectRef['preset'], number>> = {
	fade: 1,
	slide_up: 40,
	zoom: 0.6,
	spin: 90,
	typewriter: 0,
	float: 10,
	pulse: 0.05,
	orbit: 10,
	bounce: 60
};

/** The identity delta: what a node with no effects receives. */
function identityDelta(): EffectDelta {
	return { dx: 0, dy: 0, scaleMul: 1, rotationAdd: 0, opacityMul: 1 };
}

/**
 * Linear progress `0..1` of an `in` or `out` effect at `localMs`.
 *
 * - `in` starts at `windowStart + delayMs` and lasts `durationMs`.
 * - `out` ends at `windowEnd - delayMs` and lasts `durationMs`.
 *
 * A zero or negative duration is a step: progress is 0 before the start
 * instant (`in`) / end instant (`out`) and 1 from that instant on.
 */
function transitionProgress(
	phase: 'in' | 'out',
	effect: EffectRef,
	localMs: Ms,
	windowStart: Ms,
	windowEnd: Ms
): number {
	const delay = effect.delayMs ?? 0;
	const duration = effect.durationMs ?? EFFECT_DEFAULT_TRANSITION_MS;
	if (phase === 'in') {
		const start = windowStart + delay;
		if (duration <= 0) return localMs >= start ? 1 : 0;
		return clamp01((localMs - start) / duration);
	}
	const end = windowEnd - delay;
	if (duration <= 0) return localMs >= end ? 1 : 0;
	return clamp01((localMs - (end - duration)) / duration);
}

/**
 * Loop phase `0..1` (exclusive of 1) at `localMs`. Time before the loop start
 * (`windowStart + delayMs`) is held at phase 0. A zero or negative period
 * always yields phase 0.
 */
function loopPhase(effect: EffectRef, localMs: Ms, windowStart: Ms): number {
	const period = effect.durationMs ?? EFFECT_DEFAULT_LOOP_PERIOD_MS;
	if (period <= 0) return 0;
	const elapsed = Math.max(0, localMs - windowStart - (effect.delayMs ?? 0));
	return (elapsed % period) / period;
}

/**
 * Number of UTF-16 code units of `text` revealed at linear progress `p`:
 * `floor(text.length * p)`, moved down by one when it would split a
 * surrogate pair, so an emoji appears whole or not at all.
 */
export function typewriterCount(text: string, progress: number): number {
	let count = Math.floor(text.length * clamp01(progress));
	if (count > 0 && count < text.length) {
		const high = text.charCodeAt(count - 1);
		const low = text.charCodeAt(count);
		if (high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) count -= 1;
	}
	return count;
}

/** Apply one effect to `delta` in place. Unsupported preset/phase pairs do nothing. */
function applyEffect(
	delta: EffectDelta,
	node: Node,
	effect: EffectRef,
	localMs: Ms,
	windowStart: Ms,
	windowEnd: Ms
): void {
	const amount = effect.amount ?? DEFAULT_AMOUNT[effect.preset];
	const { phase, preset } = effect;

	if (phase === 'loop') {
		const u = loopPhase(effect, localMs, windowStart);
		const angle = TWO_PI * u;
		switch (preset) {
			case 'fade':
				delta.opacityMul *= 1 - amount * (0.5 - 0.5 * Math.cos(angle));
				return;
			case 'spin':
				// `amount` is degrees per period; the spec's loop default is a full turn.
				delta.rotationAdd += (effect.amount ?? 360) * u;
				return;
			case 'float':
				delta.dy += amount * Math.sin(angle);
				return;
			case 'pulse':
				delta.scaleMul *= 1 + amount * Math.sin(angle);
				return;
			case 'orbit':
				delta.dx += amount * (Math.cos(angle) - 1);
				delta.dy += amount * Math.sin(angle);
				return;
			default:
				return;
		}
	}

	const p = transitionProgress(phase, effect, localMs, windowStart, windowEnd);
	const e = ease('ease_out', p);
	if (phase === 'in') {
		switch (preset) {
			case 'fade':
				delta.opacityMul *= e;
				return;
			case 'slide_up':
				delta.dy += amount * (1 - e);
				delta.opacityMul *= e;
				return;
			case 'zoom':
				delta.scaleMul *= amount + (1 - amount) * e;
				delta.opacityMul *= e;
				return;
			case 'spin':
				delta.rotationAdd += -amount * (1 - e);
				delta.opacityMul *= e;
				return;
			case 'typewriter': {
				if (node.type !== 'text') return;
				const count = typewriterCount(node.text, p);
				delta.visibleChars = delta.visibleChars === undefined ? count : Math.min(delta.visibleChars, count);
				return;
			}
			case 'bounce':
				delta.dy += -amount * (1 - p) * (1 - p) * Math.abs(Math.cos(3 * Math.PI * p));
				return;
			default:
				return;
		}
	}

	switch (preset) {
		case 'fade':
			delta.opacityMul *= 1 - e;
			return;
		case 'slide_up':
			delta.dy -= amount * e;
			delta.opacityMul *= 1 - e;
			return;
		case 'zoom':
			delta.scaleMul *= 1 - (1 - amount) * e;
			delta.opacityMul *= 1 - e;
			return;
		case 'spin':
			delta.rotationAdd += amount * e;
			delta.opacityMul *= 1 - e;
			return;
		default:
			return;
	}
}

/**
 * Evaluate every preset effect of `node` at scene-local time `localMs`.
 *
 * The effect window is the node's clip window (`[clip.startMs,
 * clip.startMs + clip.durationMs]`) or the whole scene (`[0,
 * sceneDurationMs]`) when there is no clip. `in` effects start at the window
 * start plus `delayMs`; `out` effects end at the window end minus `delayMs`;
 * loops start at the window start plus `delayMs` and hold phase 0 before it.
 * `in`/`out` last `durationMs ?? 500` ms, loop periods are
 * `durationMs ?? 2000` ms.
 *
 * Effects combine in array order: offsets and rotation add, scale and
 * opacity multiply. Several typewriter effects keep the smallest count.
 * Unsupported preset/phase pairs (for example `float` with phase `in`, or
 * `typewriter` on a non-text node) are ignored. With no effects the result
 * is the identity (`dx = dy = rotationAdd = 0`, `scaleMul = opacityMul = 1`).
 *
 * Pure and time-driven only, so frames can be evaluated in any order.
 */
export function evalEffects(node: Node, localMs: Ms, sceneDurationMs: Ms): EffectDelta {
	const delta = identityDelta();
	const effects = node.effects;
	if (!effects || effects.length === 0) return delta;
	const clip = node.clip;
	const windowStart = clip?.startMs ?? 0;
	const windowEnd = clip ? clip.startMs + clip.durationMs : sceneDurationMs;
	for (const effect of effects) applyEffect(delta, node, effect, localMs, windowStart, windowEnd);
	return delta;
}
