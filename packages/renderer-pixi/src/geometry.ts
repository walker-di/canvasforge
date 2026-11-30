import type { NormRect, ShapeNode } from '@canvasforge/core';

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

/** Where an image's source pixels land inside its node box. */
export interface ImagePlacement {
	/** Region of the source image to draw, source px. */
	frame: { x: number; y: number; width: number; height: number };
	/** Where that region is drawn, node px. */
	dest: { x: number; y: number; width: number; height: number };
}

/**
 * Place an image of `sourceWidth` x `sourceHeight` px in a `width` x `height`
 * node box.
 *
 * `crop` (normalised to the source) selects the source region first; it is
 * clamped to the image, and a crop with no area left after clamping falls
 * back to the whole image. Then:
 * - `fill` stretches the region over the whole box;
 * - `contain` scales it uniformly to fit inside the box, centred (letterbox);
 * - `cover` scales it uniformly to cover the box, centred, and narrows the
 *   source frame to the visible part, so nothing is drawn outside the box
 *   (this is the clip of plan CF-105 without a stencil mask).
 * Degenerate boxes or sources (size <= 0) give a zero-size `dest`.
 */
export function placeImage(
	sourceWidth: number,
	sourceHeight: number,
	width: number,
	height: number,
	fit: 'fill' | 'contain' | 'cover',
	crop?: NormRect
): ImagePlacement {
	let frame = { x: 0, y: 0, width: sourceWidth, height: sourceHeight };
	if (crop) {
		const x0 = Math.min(1, Math.max(0, crop.x));
		const y0 = Math.min(1, Math.max(0, crop.y));
		const x1 = Math.min(1, Math.max(0, crop.x + crop.w));
		const y1 = Math.min(1, Math.max(0, crop.y + crop.h));
		if (x1 > x0 && y1 > y0) {
			frame = { x: x0 * sourceWidth, y: y0 * sourceHeight, width: (x1 - x0) * sourceWidth, height: (y1 - y0) * sourceHeight };
		}
	}
	if (!(frame.width > 0 && frame.height > 0 && width > 0 && height > 0)) {
		return { frame, dest: { x: 0, y: 0, width: 0, height: 0 } };
	}
	if (fit === 'fill') return { frame, dest: { x: 0, y: 0, width, height } };
	if (fit === 'contain') {
		const scale = Math.min(width / frame.width, height / frame.height);
		const w = frame.width * scale;
		const h = frame.height * scale;
		return { frame, dest: { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h } };
	}
	const scale = Math.max(width / frame.width, height / frame.height);
	const visibleWidth = width / scale;
	const visibleHeight = height / scale;
	return {
		frame: {
			x: frame.x + (frame.width - visibleWidth) / 2,
			y: frame.y + (frame.height - visibleHeight) / 2,
			width: visibleWidth,
			height: visibleHeight
		},
		dest: { x: 0, y: 0, width, height }
	};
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
