/**
 * Geometry of shapes, gradients and the scene camera, shared by the Pixi
 * renderer and the exporters (moved from renderer-pixi in CF-207 so both draw
 * from the same numbers).
 */
import type { NormRect, ShapeNode } from '../types.js';

/** Sides of a `polygon` shape without `points`. */
export const DEFAULT_POLYGON_POINTS = 6;
/** Tips of a `star` shape without `points`. */
export const DEFAULT_STAR_POINTS = 5;
/** Inner radius / outer radius of a `star` without `innerRatio`. */
export const DEFAULT_STAR_INNER_RATIO = 0.5;

/**
 * Vertices of a `polygon` or `star` shape, flat `[x0, y0, x1, y1, ...]` in
 * node px, inscribed in the ellipse that fills the `width` x `height` box.
 *
 * The first vertex points straight up (angle -90 deg) and the rest follow
 * clockwise on screen. A polygon has `points` vertices (default
 * {@link DEFAULT_POLYGON_POINTS}); a star has `2 * points` (default
 * {@link DEFAULT_STAR_POINTS} tips) alternating between the outer ellipse and
 * the inner one scaled by `innerRatio` (default
 * {@link DEFAULT_STAR_INNER_RATIO}, clamped to `0..1`). `points` is floored
 * and raised to at least 3.
 */
export function shapeVertices(
	shape: 'polygon' | 'star',
	width: number,
	height: number,
	points?: number,
	innerRatio?: number
): number[] {
	const count = Math.max(3, Math.floor(points ?? (shape === 'star' ? DEFAULT_STAR_POINTS : DEFAULT_POLYGON_POINTS)));
	const rx = width / 2;
	const ry = height / 2;
	const out: number[] = [];
	if (shape === 'polygon') {
		for (let i = 0; i < count; i++) {
			const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
			out.push(rx + rx * Math.cos(angle), ry + ry * Math.sin(angle));
		}
		return out;
	}
	const ratio = Math.min(1, Math.max(0, innerRatio ?? DEFAULT_STAR_INNER_RATIO));
	for (let i = 0; i < count * 2; i++) {
		const angle = -Math.PI / 2 + (i * Math.PI) / count;
		const factor = i % 2 === 0 ? 1 : ratio;
		out.push(rx + rx * factor * Math.cos(angle), ry + ry * factor * Math.sin(angle));
	}
	return out;
}

/** Clamp a rect corner radius to half the smaller side (negative becomes 0). */
export function clampCornerRadius(shape: Pick<ShapeNode, 'width' | 'height' | 'cornerRadius'>): number {
	const radius = shape.cornerRadius ?? 0;
	if (!(radius > 0)) return 0;
	return Math.min(radius, Math.abs(shape.width) / 2, Math.abs(shape.height) / 2);
}

/**
 * Endpoints of a linear gradient over the box `{x, y, width, height}`.
 *
 * `angleDeg` is measured clockwise on screen from the +x axis: `0` runs left
 * to right, `90` top to bottom. Like CSS `linear-gradient`, the gradient line
 * passes through the box centre and is just long enough for the first and
 * last stops to touch opposite corners: half-length
 * `(|w cos a| + |h sin a|) / 2`.
 */
export function linearGradientLine(
	box: { x: number; y: number; width: number; height: number },
	angleDeg: number
): { start: { x: number; y: number }; end: { x: number; y: number } } {
	const angle = (angleDeg * Math.PI) / 180;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const half = (Math.abs(box.width * cos) + Math.abs(box.height * sin)) / 2;
	const cx = box.x + box.width / 2;
	const cy = box.y + box.height / 2;
	return { start: { x: cx - cos * half, y: cy - sin * half }, end: { x: cx + cos * half, y: cy + sin * half } };
}

/**
 * Camera transform of a scene container: the normalised camera `rect` of a
 * `sceneWidth` x `sceneHeight` scene is stretched over the
 * `outputWidth` x `outputHeight` render target.
 *
 * `scale = (output / scene) / rect.(w|h)` and
 * `position = -rect.(x|y) * output / rect.(w|h)`. With the full rect and equal
 * sizes this is the identity.
 */
export function cameraTransform(
	rect: NormRect,
	sceneWidth: number,
	sceneHeight: number,
	outputWidth: number,
	outputHeight: number
): { scaleX: number; scaleY: number; x: number; y: number } {
	return {
		scaleX: outputWidth / sceneWidth / rect.w,
		scaleY: outputHeight / sceneHeight / rect.h,
		x: (-rect.x * outputWidth) / rect.w,
		y: (-rect.y * outputHeight) / rect.h
	};
}
