/**
 * Whether a rendered frame sequence shows something and moves: a frame count alone (FFprobe's
 * `nb_read_frames`) follows the composition's declared duration, so a blank render, or a mode 2 project
 * whose animations never ran, has the right count too. These measures read small greyscale thumbnails (8-bit luma,
 * one byte per pixel, frames back to back), as FFmpeg writes them with
 * `-vf scale=W:H:flags=area,format=gray -f rawvideo` or {@link thumbnail} makes them from decoded PNG frames.
 */

/** Thumbnail size the checks use (16:9; other aspect ratios are squeezed, which the measures do not mind). */
export const THUMB_WIDTH = 64;
export const THUMB_HEIGHT = 36;

/** A frame whose luma standard deviation is below this is one flat colour. */
const FLAT_STDDEV = 2;
/** A thumbnail pixel changed when its luma moved by more than this (well above encoder noise). */
const PIXEL_DELTA = 24;
/** A frame changed from the one before when at least this many thumbnail pixels changed. */
const CHANGED_PIXELS = 2;

export interface FrameContent {
	frames: number;
	/** Frames of one flat colour. */
	flatFrames: number;
	/** Frames (after the first) that differ from the frame before. */
	changingFrames: number;
	/** Most thumbnail pixels changed between the first frame and any other. */
	maxChangedFromFirst: number;
}

function changedPixels(a: Uint8Array, b: Uint8Array): number {
	let n = 0;
	for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > PIXEL_DELTA) n++;
	return n;
}

/** Measure `gray`, frames of `width` x `height` luma bytes back to back. */
export function frameContent(gray: Uint8Array, width = THUMB_WIDTH, height = THUMB_HEIGHT): FrameContent {
	const size = width * height;
	if (gray.length % size !== 0) throw new Error(`${gray.length} bytes is not a whole number of ${width} x ${height} frames`);
	const frames = gray.length / size;
	const frame = (index: number): Uint8Array => gray.subarray(index * size, (index + 1) * size);
	let flatFrames = 0;
	let changingFrames = 0;
	let maxChangedFromFirst = 0;
	for (let index = 0; index < frames; index++) {
		const current = frame(index);
		let sum = 0;
		let squares = 0;
		for (const value of current) {
			sum += value;
			squares += value * value;
		}
		const mean = sum / size;
		if (Math.sqrt(Math.max(0, squares / size - mean * mean)) < FLAT_STDDEV) flatFrames++;
		if (index === 0) continue;
		if (changedPixels(current, frame(index - 1)) >= CHANGED_PIXELS) changingFrames++;
		maxChangedFromFirst = Math.max(maxChangedFromFirst, changedPixels(current, frame(0)));
	}
	return { frames, flatFrames, changingFrames, maxChangedFromFirst };
}

/**
 * The checks a whole render must pass: not blank (at most a tenth of the frames one flat colour, e.g. a
 * fade through black), it moves (at least a twentieth of the frames, and two, differ from the one before)
 * and it is not the same picture throughout (some frame differs from the first in 1 % of the thumbnail).
 */
export function contentProblems(content: FrameContent, width = THUMB_WIDTH, height = THUMB_HEIGHT): string[] {
	const problems: string[] = [];
	if (content.frames === 0) return ['no frames'];
	if (content.flatFrames > content.frames / 10) problems.push(`${content.flatFrames} of ${content.frames} frames are one flat colour`);
	const moving = Math.max(2, Math.ceil(content.frames / 20));
	if (content.changingFrames < moving) problems.push(`only ${content.changingFrames} of ${content.frames} frames differ from the frame before (want ${moving})`);
	const changed = Math.ceil((width * height) / 100);
	if (content.maxChangedFromFirst < changed) problems.push(`no frame differs from the first in more than ${content.maxChangedFromFirst} thumbnail pixels (want ${changed})`);
	return problems;
}

/** A {@link THUMB_WIDTH} x {@link THUMB_HEIGHT} luma thumbnail (area average, BT.601 weights) of an RGBA frame. */
export function thumbnail(frame: { width: number; height: number; rgba: Uint8Array }, width = THUMB_WIDTH, height = THUMB_HEIGHT): Uint8Array {
	const out = new Uint8Array(width * height);
	for (let ty = 0; ty < height; ty++) {
		const y0 = Math.floor((ty * frame.height) / height);
		const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * frame.height) / height));
		for (let tx = 0; tx < width; tx++) {
			const x0 = Math.floor((tx * frame.width) / width);
			const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * frame.width) / width));
			let sum = 0;
			for (let y = y0; y < y1; y++) {
				for (let x = x0; x < x1; x++) {
					const o = (y * frame.width + x) * 4;
					sum += 0.299 * frame.rgba[o]! + 0.587 * frame.rgba[o + 1]! + 0.114 * frame.rgba[o + 2]!;
				}
			}
			out[ty * width + tx] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
		}
	}
	return out;
}
