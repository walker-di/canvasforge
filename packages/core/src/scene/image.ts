import type { NormRect } from '../types.js';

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
