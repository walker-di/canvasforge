/**
 * SSIM of two RGBA pictures, computed the way FFmpeg's `ssim` filter does on planar RGB (`gbrp`)
 * input (libavfilter/vf_ssim.c): per 8-bit plane, sums over 4 x 4 blocks combined into 8 x 8 windows
 * at a stride of 4 px, the constants `c1 = (0.01 * 255)^2 * 64` and `c2 = (0.03 * 255)^2 * 64 * 63`
 * (rounded like FFmpeg's integer constants), the window mean over `(w/4 - 1) * (h/4 - 1)` windows,
 * and "All" as the mean of the three planes (equal sizes, so equal weights). Pixels past the last
 * whole 4 px block are ignored, as in FFmpeg.
 *
 * Pure and deterministic (integer sums, float64 maths), so the same pair always gives the same
 * score; `tests/parity` gates on it everywhere and also on FFmpeg's own filter where FFmpeg runs
 * (the Docker job), forcing `format=gbrp` so both see the same planes.
 */

/** Straight RGBA pixels, rows top to bottom. */
export interface RgbaImage {
	width: number;
	height: number;
	/** `width * height * 4` bytes. */
	data: Uint8Array | Uint8ClampedArray;
}

/** SSIM per plane and overall ("All"), each in `-1..1` (1 = identical). */
export interface SsimScore {
	r: number;
	g: number;
	b: number;
	all: number;
}

const C1 = Math.trunc(0.01 * 0.01 * 255 * 255 * 64 + 0.5);
const C2 = Math.trunc(0.03 * 0.03 * 255 * 255 * 64 * 63 + 0.5);

/** SSIM of one 8 x 8 window from its sums over 64 pixels (FFmpeg `ssim_end1`). */
function windowSsim(s1: number, s2: number, ss: number, s12: number): number {
	const vars = ss * 64 - s1 * s1 - s2 * s2;
	const covar = s12 * 64 - s1 * s2;
	return ((2 * s1 * s2 + C1) * (2 * covar + C2)) / ((s1 * s1 + s2 * s2 + C1) * (vars + C2));
}

/** Sums `[s1, s2, ss, s12]` of every 4 x 4 block of block row `by` of `channel`, into `out` (4 numbers per block). */
function blockRow(a: RgbaImage, b: RgbaImage, channel: number, by: number, blocks: number, out: Float64Array): void {
	const stride = a.width * 4;
	for (let bx = 0; bx < blocks; bx++) {
		let s1 = 0;
		let s2 = 0;
		let ss = 0;
		let s12 = 0;
		for (let y = 0; y < 4; y++) {
			let o = (by * 4 + y) * stride + bx * 16 + channel;
			for (let x = 0; x < 4; x++, o += 4) {
				const p = a.data[o]!;
				const q = b.data[o]!;
				s1 += p;
				s2 += q;
				ss += p * p + q * q;
				s12 += p * q;
			}
		}
		out[bx * 4] = s1;
		out[bx * 4 + 1] = s2;
		out[bx * 4 + 2] = ss;
		out[bx * 4 + 3] = s12;
	}
}

/** Mean SSIM of one plane (`channel` 0 = R, 1 = G, 2 = B). */
function planeSsim(a: RgbaImage, b: RgbaImage, channel: number): number {
	const bw = a.width >> 2;
	const bh = a.height >> 2;
	if (bw < 2 || bh < 2) throw new RangeError(`ssim: pictures must be at least 8 x 8 px, got ${a.width} x ${a.height}`);
	let previous = new Float64Array(bw * 4);
	let current = new Float64Array(bw * 4);
	blockRow(a, b, channel, 0, bw, previous);
	let total = 0;
	for (let by = 1; by < bh; by++) {
		blockRow(a, b, channel, by, bw, current);
		for (let bx = 0; bx < bw - 1; bx++) {
			const i = bx * 4;
			const j = i + 4;
			total += windowSsim(
				previous[i]! + previous[j]! + current[i]! + current[j]!,
				previous[i + 1]! + previous[j + 1]! + current[i + 1]! + current[j + 1]!,
				previous[i + 2]! + previous[j + 2]! + current[i + 2]! + current[j + 2]!,
				previous[i + 3]! + previous[j + 3]! + current[i + 3]! + current[j + 3]!
			);
		}
		[previous, current] = [current, previous];
	}
	return total / ((bw - 1) * (bh - 1));
}

/**
 * SSIM of `a` against `b` (same size; alpha is ignored, so composite first if it matters).
 * @throws RangeError when the sizes differ or a picture is smaller than 8 x 8 px.
 */
export function ssim(a: RgbaImage, b: RgbaImage): SsimScore {
	if (a.width !== b.width || a.height !== b.height) throw new RangeError(`ssim: sizes differ (${a.width} x ${a.height} vs ${b.width} x ${b.height})`);
	if (a.data.length !== a.width * a.height * 4 || b.data.length !== b.width * b.height * 4) throw new RangeError('ssim: data must hold width * height * 4 bytes');
	const r = planeSsim(a, b, 0);
	const g = planeSsim(a, b, 1);
	const bl = planeSsim(a, b, 2);
	return { r, g, b: bl, all: (r + g + bl) / 3 };
}

/** A copy of `image` composited over an opaque `background` (`[r, g, b]`), alpha 255. */
export function flatten(image: RgbaImage, background: readonly [number, number, number] = [0, 0, 0]): RgbaImage {
	const out = new Uint8Array(image.width * image.height * 4);
	for (let o = 0; o < out.length; o += 4) {
		const alpha = image.data[o + 3]! / 255;
		for (let c = 0; c < 3; c++) out[o + c] = Math.round(image.data[o + c]! * alpha + background[c]! * (1 - alpha));
		out[o + 3] = 255;
	}
	return { width: image.width, height: image.height, data: out };
}

/**
 * Per-pixel difference picture for the report: grey copy of `a` with the pixels whose largest channel
 * difference exceeds `threshold` painted red, plus the share of such pixels.
 */
export function diffImage(a: RgbaImage, b: RgbaImage, threshold = 16): { image: RgbaImage; ratio: number } {
	const out = new Uint8Array(a.width * a.height * 4);
	let differing = 0;
	for (let o = 0; o < out.length; o += 4) {
		const delta = Math.max(Math.abs(a.data[o]! - b.data[o]!), Math.abs(a.data[o + 1]! - b.data[o + 1]!), Math.abs(a.data[o + 2]! - b.data[o + 2]!));
		if (delta > threshold) {
			differing++;
			out.set([255, 0, 0, 255], o);
		} else {
			const grey = Math.round((a.data[o]! * 0.299 + a.data[o + 1]! * 0.587 + a.data[o + 2]! * 0.114) * 0.35 + 160);
			out.set([grey, grey, grey, 255], o);
		}
	}
	return { image: { width: a.width, height: a.height, data: out }, ratio: differing / (a.width * a.height) };
}

/** Pixel-level differences SSIM averages away (see {@link pixelStats}). */
export interface PixelStats {
	/** Share of pixels whose largest channel difference exceeds the threshold (16). */
	diffRatio: number;
	/** Largest difference of a channel's mean over the whole picture, `0..255` (a colour shift or tint). */
	meanShift: number;
	/** Largest difference of a channel's mean over any 16 x 16 window (8 px stride), `0..255` (a missing or moved element). */
	tileShift: number;
}

/** Window side and stride of {@link PixelStats.tileShift}. */
export const TILE_SIZE = 16;
export const TILE_STRIDE = 8;

/**
 * Pixel-level comparison of `a` and `b` (same size, alpha ignored). SSIM is a mean over thousands of
 * windows, so a missing word or a small global colour shift on a mostly flat frame can still score
 * above 0.99; these three numbers do not average them away. Deterministic integer sums.
 * @throws RangeError when the sizes differ.
 */
export function pixelStats(a: RgbaImage, b: RgbaImage, threshold = 16): PixelStats {
	if (a.width !== b.width || a.height !== b.height) throw new RangeError(`pixelStats: sizes differ (${a.width} x ${a.height} vs ${b.width} x ${b.height})`);
	const { width, height } = a;
	const diffRatio = diffImage(a, b, threshold).ratio;
	let meanShift = 0;
	let tileShift = 0;
	// Summed-area table of the signed difference of one channel: (width + 1) x (height + 1).
	const table = new Float64Array((width + 1) * (height + 1));
	for (let channel = 0; channel < 3; channel++) {
		for (let y = 0; y < height; y++) {
			let row = 0;
			for (let x = 0; x < width; x++) {
				const o = (y * width + x) * 4 + channel;
				row += a.data[o]! - b.data[o]!;
				table[(y + 1) * (width + 1) + x + 1] = table[y * (width + 1) + x + 1]! + row;
			}
		}
		meanShift = Math.max(meanShift, Math.abs(table[height * (width + 1) + width]!) / (width * height));
		const sum = (x0: number, y0: number, x1: number, y1: number): number =>
			table[y1 * (width + 1) + x1]! - table[y0 * (width + 1) + x1]! - table[y1 * (width + 1) + x0]! + table[y0 * (width + 1) + x0]!;
		const tw = Math.min(TILE_SIZE, width);
		const th = Math.min(TILE_SIZE, height);
		for (let y = 0; ; y = Math.min(y + TILE_STRIDE, height - th)) {
			for (let x = 0; ; x = Math.min(x + TILE_STRIDE, width - tw)) {
				tileShift = Math.max(tileShift, Math.abs(sum(x, y, x + tw, y + th)) / (tw * th));
				if (x === width - tw) break;
			}
			if (y === height - th) break;
		}
	}
	return { diffRatio, meanShift, tileShift };
}
