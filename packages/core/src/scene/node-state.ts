import { clamp01, sampleNumber } from '../animate.js';
import type { Ms, Node } from '../types.js';
import { evalEffects } from './effects.js';

/**
 * Fully evaluated per-node state at one scene-local instant, after keyframes
 * and preset effects. This is what renderers and geometry helpers consume.
 */
export interface NodeState {
	/** Position of the pivot in parent space, canvas px. */
	x: number;
	y: number;
	scaleX: number;
	scaleY: number;
	/** Degrees, clockwise on screen (y points down). */
	rotation: number;
	/** Degrees. */
	skewX: number;
	/** Degrees. */
	skewY: number;
	/** Pivot as a fraction of the node's intrinsic width (0 = left edge). */
	anchorX: number;
	/** Pivot as a fraction of the node's intrinsic height (0 = top edge). */
	anchorY: number;
	/** 0..1, clamped. */
	opacity: number;
	visible: boolean;
	/** Text only: number of UTF-16 code units shown (typewriter); undefined means all. */
	visibleChars?: number;
}

/**
 * Whether scene-local `localMs` lies inside the node's clip window.
 *
 * The window is `[clip.startMs, clip.startMs + clip.durationMs)`: the end is
 * exclusive, except that the final instant of the scene
 * (`localMs === sceneDurationMs`) counts as inside when the window reaches
 * the scene end (`clip.startMs + clip.durationMs >= sceneDurationMs`), so a
 * node clipped to the end of the scene is still drawn on the last frame.
 * A node without a clip is always inside.
 */
export function isInsideClipWindow(node: Node, localMs: Ms, sceneDurationMs: Ms): boolean {
	const clip = node.clip;
	if (!clip) return true;
	const end = clip.startMs + clip.durationMs;
	if (localMs < clip.startMs) return false;
	if (localMs < end) return true;
	return localMs === sceneDurationMs && end >= sceneDurationMs;
}

/**
 * Evaluate a node at scene-local time `localMs`.
 *
 * Every animatable transform field and the opacity are sampled with
 * `sampleNumber`, then the node's effects (`evalEffects`) are applied:
 * `x += dx`, `y += dy`, both scales `*= scaleMul`, `rotation += rotationAdd`
 * and `opacity = clamp01(sampled * opacityMul)`. Only the product is clamped,
 * so a sampled opacity that overshoots 1 (for example a back-out
 * `cubicBezier` keyframe easing) stays fully opaque while a fade multiplies
 * it by a factor above `1 / sampled`.
 *
 * `visible` is `node.visible` combined with the clip window (see
 * `isInsideClipWindow`). Invisible nodes still get a fully evaluated state so
 * editors can show their bounds. `visibleChars` is present only when a
 * typewriter effect applies to a text node.
 */
export function resolveNodeState(node: Node, localMs: Ms, sceneDurationMs: Ms): NodeState {
	const transform = node.transform;
	const delta = evalEffects(node, localMs, sceneDurationMs);
	const state: NodeState = {
		x: sampleNumber(transform.x, localMs) + delta.dx,
		y: sampleNumber(transform.y, localMs) + delta.dy,
		scaleX: sampleNumber(transform.scaleX, localMs) * delta.scaleMul,
		scaleY: sampleNumber(transform.scaleY, localMs) * delta.scaleMul,
		rotation: sampleNumber(transform.rotation, localMs) + delta.rotationAdd,
		skewX: sampleNumber(transform.skewX, localMs),
		skewY: sampleNumber(transform.skewY, localMs),
		anchorX: transform.anchorX,
		anchorY: transform.anchorY,
		opacity: clamp01(sampleNumber(node.opacity, localMs) * delta.opacityMul),
		visible: node.visible && isInsideClipWindow(node, localMs, sceneDurationMs)
	};
	if (delta.visibleChars !== undefined) state.visibleChars = delta.visibleChars;
	return state;
}
