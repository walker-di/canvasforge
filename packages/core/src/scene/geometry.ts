import type { Ms, Node, TextNode } from '../types.js';
import { resolveNodeState, type NodeState } from './node-state.js';
import { PathDataError, pathBounds, type Rect } from './path.js';

export type { Rect } from './path.js';

/**
 * 2D affine matrix `[a, b, c, d, tx, ty]` (PixiJS layout). It maps a point
 * `(x, y)` to `(a*x + c*y + tx, b*x + d*y + ty)`.
 */
export type Matrix = readonly [a: number, b: number, c: number, d: number, tx: number, ty: number];

/** The identity matrix. */
export const IDENTITY_MATRIX: Matrix = Object.freeze([1, 0, 0, 1, 0, 0] as const);

const DEG_TO_RAD = Math.PI / 180;

/**
 * Compose two matrices. The result applies `child` first, then `parent`
 * (`parent × child`), i.e. it maps child-local points to the parent's parent
 * space when `child` is a node's local matrix and `parent` its parent's
 * world matrix.
 */
export function multiplyMatrix(parent: Matrix, child: Matrix): Matrix {
	const [pa, pb, pc, pd, ptx, pty] = parent;
	const [ca, cb, cc, cd, ctx, cty] = child;
	return [
		pa * ca + pc * cb,
		pb * ca + pd * cb,
		pa * cc + pc * cd,
		pb * cc + pd * cd,
		pa * ctx + pc * cty + ptx,
		pb * ctx + pd * cty + pty
	];
}

/**
 * Inverse of `m`, or `null` when `m` is singular (determinant 0, for example
 * a zero scale), numerically singular (an entry of the inverse overflows, for
 * example a subnormal determinant) or not finite.
 */
export function invertMatrix(m: Matrix): Matrix | null {
	const [a, b, c, d, tx, ty] = m;
	const det = a * d - b * c;
	if (det === 0 || !Number.isFinite(det)) return null;
	const inverse: Matrix = [d / det, -b / det, -c / det, a / det, (c * ty - d * tx) / det, (b * tx - a * ty) / det];
	return inverse.every(Number.isFinite) ? inverse : null;
}

/** Map the point `(x, y)` through `m`. */
export function applyMatrix(m: Matrix, x: number, y: number): { x: number; y: number } {
	return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

/**
 * Local matrix of a node, identical to PixiJS v8
 * `Container.updateLocalTransform` with `position = (x, y)`, `scale`,
 * `rotation = rad(rotation)`, `skew = (rad(skewX), rad(skewY))` and
 * `pivot = (anchorX * width, anchorY * height)`:
 *
 * `a = cos(r + skY) sX`, `b = sin(r + skY) sX`, `c = -sin(r - skX) sY`,
 * `d = cos(r - skX) sY`, `tx = x - (px a + py c)`, `ty = y - (px b + py d)`.
 *
 * `width`/`height` are the node's intrinsic size in px (see
 * `nodeIntrinsicSize`); they only position the pivot. Degrees are converted
 * with `deg * (Math.PI / 180)`.
 */
export function localMatrix(state: NodeState, width: number, height: number): Matrix {
	const r = state.rotation * DEG_TO_RAD;
	const skewX = state.skewX * DEG_TO_RAD;
	const skewY = state.skewY * DEG_TO_RAD;
	const a = Math.cos(r + skewY) * state.scaleX;
	const b = Math.sin(r + skewY) * state.scaleX;
	const c = -Math.sin(r - skewX) * state.scaleY;
	const d = Math.cos(r - skewX) * state.scaleY;
	const px = state.anchorX * width;
	const py = state.anchorY * height;
	return [a, b, c, d, state.x - (px * a + py * c), state.y - (px * b + py * d)];
}

/**
 * Axis-aligned bounds of `rect` after mapping its four corners through `m`.
 * A zero-size rect yields the zero-size bounds of its transformed origin.
 */
export function transformRectBounds(m: Matrix, rect: Rect): Rect {
	const x0 = rect.x;
	const y0 = rect.y;
	const x1 = rect.x + rect.width;
	const y1 = rect.y + rect.height;
	const corners = [applyMatrix(m, x0, y0), applyMatrix(m, x1, y0), applyMatrix(m, x1, y1), applyMatrix(m, x0, y1)];
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const corner of corners) {
		if (corner.x < minX) minX = corner.x;
		if (corner.x > maxX) maxX = corner.x;
		if (corner.y < minY) minY = corner.y;
		if (corner.y > maxY) maxY = corner.y;
	}
	return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Smallest rect containing every rect (zero-size rects count as points), or `null` for an empty list. */
export function unionRects(rects: Rect[]): Rect | null {
	if (rects.length === 0) return null;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const rect of rects) {
		if (rect.x < minX) minX = rect.x;
		if (rect.y < minY) minY = rect.y;
		if (rect.x + rect.width > maxX) maxX = rect.x + rect.width;
		if (rect.y + rect.height > maxY) maxY = rect.y + rect.height;
	}
	return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Path bounds that treat malformed path data as an empty path (renderers draw nothing for it). */
function safePathBounds(d: string): Rect {
	try {
		return pathBounds(d);
	} catch (error) {
		if (error instanceof PathDataError) return { x: 0, y: 0, width: 0, height: 0 };
		throw error;
	}
}

/**
 * Intrinsic (untransformed) size of a node in px.
 *
 * - shape, image, svg, video, model3d, procedural: `width` x `height`.
 * - text: `width` x height, where height is `textHeight(node)` (the laid-out
 *   height, falling back to `node.height ?? 0` when no measurer is given) for
 *   `autoHeight` text, and `node.height ?? 0` otherwise.
 * - path: the size of `pathBounds(node.d)`; 0 x 0 for empty or malformed data.
 * - audio and group: 0 x 0 (groups have no intrinsic box; use `nodeBounds`).
 */
export function nodeIntrinsicSize(
	node: Node,
	textHeight?: (node: TextNode) => number
): { width: number; height: number } {
	switch (node.type) {
		case 'text':
			return {
				width: node.width,
				height: node.autoHeight ? (textHeight?.(node) ?? node.height ?? 0) : (node.height ?? 0)
			};
		case 'path': {
			const bounds = safePathBounds(node.d);
			return { width: bounds.width, height: bounds.height };
		}
		case 'audio':
		case 'group':
			return { width: 0, height: 0 };
		default:
			return { width: node.width, height: node.height };
	}
}

/**
 * Axis-aligned bounds of `node` at scene-local `localMs`, in its PARENT's
 * coordinate space (canvas px for top-level nodes).
 *
 * Leaves (audio included, with its 0 x 0 box): the intrinsic box
 * `{0, 0, width, height}` (for paths, the `pathBounds` rect in path
 * coordinates) mapped through the node's local matrix, so an audio node
 * yields the zero-size bounds of its transformed origin. The pivot is
 * `anchor * size` measured from the path coordinate origin, exactly as
 * `localMatrix` receives it.
 *
 * Groups: `transformRectBounds(groupLocal, unionRects(childBounds))`, i.e.
 * the union of the children's bounds (each already in group space) mapped
 * through the group's local matrix with a 0 x 0 pivot size. For rotated or
 * skewed groups this is the box of a box, so it can be looser than the
 * tightest hull of the leaves.
 *
 * Visibility and clip windows are ignored (editors need bounds of hidden
 * nodes). Returns `null` for an audio node (never drawn, CF-304) and for a
 * group with no bounded descendant (an empty group, or one containing only
 * empty groups or audio nodes).
 */
export function nodeBounds(
	node: Node,
	localMs: Ms,
	sceneDurationMs: Ms,
	textHeight?: (node: TextNode) => number
): Rect | null {
	// Audio nodes are never drawn (CF-304): no box, so they never stretch a group or selection box.
	if (node.type === 'audio') return null;
	const state = resolveNodeState(node, localMs, sceneDurationMs);
	if (node.type === 'group') {
		const rects: Rect[] = [];
		for (const child of node.children) {
			const rect = nodeBounds(child, localMs, sceneDurationMs, textHeight);
			if (rect) rects.push(rect);
		}
		const union = unionRects(rects);
		return union ? transformRectBounds(localMatrix(state, 0, 0), union) : null;
	}
	let local: Rect;
	let width: number;
	let height: number;
	if (node.type === 'path') {
		local = safePathBounds(node.d);
		width = local.width;
		height = local.height;
	} else {
		({ width, height } = nodeIntrinsicSize(node, textHeight));
		local = { x: 0, y: 0, width, height };
	}
	return transformRectBounds(localMatrix(state, width, height), local);
}
