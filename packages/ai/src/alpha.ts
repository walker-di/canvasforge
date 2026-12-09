/**
 * Pure `Uint8Array` RGBA alpha & binary-mask utilities for Nano Banana 3 workflows.
 *
 * Zero DOM or Node dependencies; operates directly on row-major 8-bit RGBA buffers
 * (`length === width * height * 4`).
 */

import { AiError } from './types.js';

/** Tight pixel bounding box computed from an RGBA buffer's alpha channel. */
export interface AlphaBounds {
	/** Leftmost opaque pixel X coordinate (inclusive). */
	readonly x: number;
	/** Topmost opaque pixel Y coordinate (inclusive). */
	readonly y: number;
	/** Bounding box width in pixels (`0` when fully transparent). */
	readonly width: number;
	/** Bounding box height in pixels (`0` when fully transparent). */
	readonly height: number;
	/** Minimum alpha value observed across the image (`0..255`). */
	readonly minAlpha: number;
	/** Maximum alpha value observed across the image (`0..255`). */
	readonly maxAlpha: number;
	/** Whether any pixel had `alpha >= threshold`. */
	readonly hasOpaquePixels: boolean;
}

/**
 * Compute the tight bounding box of non-empty pixels in an RGBA buffer.
 *
 * Per Google's Nano Banana 3 alpha-hygiene guidance, trace empty pixels in generated
 * RGBA PNGs can carry alpha values of `1–5`, so `threshold` defaults to `16`
 * (`alpha < threshold` is treated as empty). Also reports `minAlpha` and `maxAlpha`
 * so callers can detect truly opaque vs transparent images rather than trusting PNG
 * colour mode alone.
 *
 * @param rgba Row-major RGBA buffer (`width * height * 4` bytes).
 * @param width Image width in pixels.
 * @param height Image height in pixels.
 * @param threshold Minimum alpha (`0..255`) counted as non-empty. Default `16`.
 */
export function computeTightAlphaBounds(
	rgba: Uint8Array,
	width: number,
	height: number,
	threshold = 16
): AlphaBounds {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
		throw new AiError('INVALID_ARGUMENT', `Invalid image dimensions: ${width}x${height}.`);
	}
	const expectedLength = width * height * 4;
	if (rgba.length < expectedLength) {
		throw new AiError(
			'INVALID_ARGUMENT',
			`RGBA buffer too short: expected at least ${expectedLength} bytes for ${width}x${height}, got ${rgba.length}.`
		);
	}

	let minX = width;
	let minY = height;
	let maxX = -1;
	let maxY = -1;
	let minAlpha = 255;
	let maxAlpha = 0;

	for (let y = 0; y < height; y++) {
		const rowOffset = y * width * 4;
		for (let x = 0; x < width; x++) {
			const alpha = rgba[rowOffset + x * 4 + 3] ?? 0;
			if (alpha < minAlpha) minAlpha = alpha;
			if (alpha > maxAlpha) maxAlpha = alpha;
			if (alpha >= threshold) {
				if (x < minX) minX = x;
				if (x > maxX) maxX = x;
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
		}
	}

	if (maxX < minX || maxY < minY) {
		return {
			x: 0,
			y: 0,
			width: 0,
			height: 0,
			minAlpha,
			maxAlpha,
			hasOpaquePixels: false
		};
	}

	return {
		x: minX,
		y: minY,
		width: maxX - minX + 1,
		height: maxY - minY + 1,
		minAlpha,
		maxAlpha,
		hasOpaquePixels: true
	};
}

/**
 * Blend an edited Layer 0 (background plate) back onto the original image strictly inside
 * a dilated mask of the foreground layers (`Layers 1..N`), keeping pixels outside the
 * foreground footprint byte-exact to `originalRgba`.
 *
 * Nano Banana 3 regenerates the entire Layer 0 frame during decomposition/edits; this helper
 * implements the official recommendation to preserve untouched background pixels while
 * adopting the newly inpainted/edited pixels behind foreground subjects.
 *
 * @param originalRgba Original full-canvas RGBA buffer (`width * height * 4`).
 * @param editedLayer0Rgba Regenerated/edited Layer 0 RGBA buffer (`width * height * 4`).
 * @param foregroundAlphas One or more foreground buffers — either 1-channel alpha (`width * height`) or 4-channel RGBA (`width * height * 4`).
 * @param width Canvas width in pixels.
 * @param height Canvas height in pixels.
 * @param dilatePx Chebyshev dilation radius in pixels applied to the union foreground mask. Default `2`.
 * @param alphaThreshold Minimum alpha (`0..255`) treated as covered by a foreground layer. Default `16`.
 */
export function blendLayer0WithForegroundMask(
	originalRgba: Uint8Array,
	editedLayer0Rgba: Uint8Array,
	foregroundAlphas: readonly Uint8Array[],
	width: number,
	height: number,
	dilatePx = 2,
	alphaThreshold = 16
): Uint8Array {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
		throw new AiError('INVALID_ARGUMENT', `Invalid image dimensions: ${width}x${height}.`);
	}
	const pixelCount = width * height;
	const rgbaLen = pixelCount * 4;
	if (originalRgba.length < rgbaLen || editedLayer0Rgba.length < rgbaLen) {
		throw new AiError(
			'INVALID_ARGUMENT',
			`RGBA buffers must be at least ${rgbaLen} bytes for ${width}x${height}.`
		);
	}

	// Build union foreground coverage mask (0 or 1 per pixel).
	const mask = new Uint8Array(pixelCount);
	for (const fg of foregroundAlphas) {
		if (fg.length === pixelCount) {
			for (let i = 0; i < pixelCount; i++) {
				if ((fg[i] ?? 0) >= alphaThreshold) {
					mask[i] = 1;
				}
			}
		} else if (fg.length >= rgbaLen) {
			for (let i = 0; i < pixelCount; i++) {
				if ((fg[i * 4 + 3] ?? 0) >= alphaThreshold) {
					mask[i] = 1;
				}
			}
		} else {
			throw new AiError(
				'INVALID_ARGUMENT',
				`Foreground mask buffer length ${fg.length} does not match ${pixelCount} (alpha) or ${rgbaLen} (RGBA).`
			);
		}
	}

	// Separable box dilation (horizontal then vertical) for Chebyshev radius `dilatePx`.
	const radius = Math.max(0, Math.floor(dilatePx));
	let dilated = mask;
	if (radius > 0) {
		const horiz = new Uint8Array(pixelCount);
		for (let y = 0; y < height; y++) {
			const row = y * width;
			let count = 0;
			const initEnd = Math.min(width - 1, radius);
			for (let x = 0; x <= initEnd; x++) {
				count += mask[row + x] ?? 0;
			}
			for (let x = 0; x < width; x++) {
				if (count > 0) horiz[row + x] = 1;
				const removeIdx = x - radius;
				if (removeIdx >= 0) count -= mask[row + removeIdx] ?? 0;
				const addIdx = x + radius + 1;
				if (addIdx < width) count += mask[row + addIdx] ?? 0;
			}
		}

		const vert = new Uint8Array(pixelCount);
		for (let x = 0; x < width; x++) {
			let count = 0;
			const initEnd = Math.min(height - 1, radius);
			for (let y = 0; y <= initEnd; y++) {
				count += horiz[y * width + x] ?? 0;
			}
			for (let y = 0; y < height; y++) {
				if (count > 0) vert[y * width + x] = 1;
				const removeY = y - radius;
				if (removeY >= 0) count -= horiz[removeY * width + x] ?? 0;
				const addY = y + radius + 1;
				if (addY < height) count += horiz[addY * width + x] ?? 0;
			}
		}
		dilated = vert;
	}

	const output = new Uint8Array(rgbaLen);
	for (let i = 0; i < pixelCount; i++) {
		const offset = i * 4;
		const src = dilated[i] === 1 ? editedLayer0Rgba : originalRgba;
		output[offset] = src[offset] ?? 0;
		output[offset + 1] = src[offset + 1] ?? 0;
		output[offset + 2] = src[offset + 2] ?? 0;
		output[offset + 3] = src[offset + 3] ?? 255;
	}

	return output;
}

/**
 * Validate that a hard binary mask PNG has exact EXIF-oriented pixel dimensions matching
 * its paired `base_image`. Throws {@link AiError} with code `MASK_DIMENSION_MISMATCH`
 * or `INVALID_ARGUMENT` on failure.
 */
export function validateBinaryMaskDimensions(
	baseWidth: number,
	baseHeight: number,
	maskWidth: number,
	maskHeight: number
): void {
	if (
		!Number.isInteger(baseWidth) ||
		!Number.isInteger(baseHeight) ||
		!Number.isInteger(maskWidth) ||
		!Number.isInteger(maskHeight) ||
		baseWidth <= 0 ||
		baseHeight <= 0 ||
		maskWidth <= 0 ||
		maskHeight <= 0
	) {
		throw new AiError(
			'INVALID_ARGUMENT',
			`Base (${baseWidth}x${baseHeight}) and mask (${maskWidth}x${maskHeight}) dimensions must be positive integers.`
		);
	}
	if (baseWidth !== maskWidth || baseHeight !== maskHeight) {
		throw new AiError(
			'MASK_DIMENSION_MISMATCH',
			`Binary mask dimensions (${maskWidth}x${maskHeight}) must exactly match base image dimensions (${baseWidth}x${baseHeight}).`,
			{ details: { baseWidth, baseHeight, maskWidth, maskHeight } }
		);
	}
}
