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
 *
 * Frames that went through a video codec are also scored in the codec's own domain ({@link ssimPlanes} on yuv420p,
 * planes weighted by size like FFmpeg): 4:2:0 chroma subsampling alone puts the RGB-plane SSIM of thin saturated text
 * below the video gate even for a renderer that matches the server bit for bit (see `VIDEO_GATE` in
 * fixtures/parity/scenes.ts), while the same pair scores about 0.999 in YUV.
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

/** One 8-bit plane: sample `(x, y)` is `data[offset + (y * width + x) * step]`. */
interface Plane {
	width: number;
	height: number;
	data: Uint8Array | Uint8ClampedArray;
	/** Bytes from one sample to the next (4 for a channel of RGBA, 1 for a planar plane). */
	step: number;
	offset: number;
}

/** Sums `[s1, s2, ss, s12]` of every 4 x 4 block of block row `by`, into `out` (4 numbers per block). */
function blockRow(a: Plane, b: Plane, by: number, blocks: number, out: Float64Array): void {
	const { width, step, offset } = a;
	for (let bx = 0; bx < blocks; bx++) {
		let s1 = 0;
		let s2 = 0;
		let ss = 0;
		let s12 = 0;
		for (let y = 0; y < 4; y++) {
			let o = offset + ((by * 4 + y) * width + bx * 4) * step;
			for (let x = 0; x < 4; x++, o += step) {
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

/** Mean SSIM of one plane (same layout in `a` and `b`). */
function planeSsim(a: Plane, b: Plane): number {
	const bw = a.width >> 2;
	const bh = a.height >> 2;
	if (bw < 2 || bh < 2) throw new RangeError(`ssim: planes must be at least 8 x 8 px, got ${a.width} x ${a.height}`);
	let previous = new Float64Array(bw * 4);
	let current = new Float64Array(bw * 4);
	blockRow(a, b, 0, bw, previous);
	let total = 0;
	for (let by = 1; by < bh; by++) {
		blockRow(a, b, by, bw, current);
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
	const channel = (image: RgbaImage, offset: number): Plane => ({ width: image.width, height: image.height, data: image.data, step: 4, offset });
	const r = planeSsim(channel(a, 0), channel(b, 0));
	const g = planeSsim(channel(a, 1), channel(b, 1));
	const bl = planeSsim(channel(a, 2), channel(b, 2));
	return { r, g, b: bl, all: (r + g + bl) / 3 };
}

// ------------------------------------------------------------------------------------- YUV 4:2:0 domain

/**
 * A picture as a video codec stores it: 8-bit planar YUV 4:2:0 (`yuv420p`), a full-size Y (luma) plane and U and V
 * (chroma) planes of `ceil(width / 2)` x `ceil(height / 2)`.
 */
export interface Yuv420pImage {
	width: number;
	height: number;
	y: Uint8Array;
	u: Uint8Array;
	v: Uint8Array;
}

/** SSIM per plane and overall, the planes weighted by their sample counts (FFmpeg: (4 Y + U + V) / 6 for even sizes). */
export interface YuvSsimScore {
	y: number;
	u: number;
	v: number;
	all: number;
}

/** Bytes of a raw yuv420p frame of `width` x `height`. */
export function yuv420pSize(width: number, height: number): number {
	return width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2);
}

/** The planes of a raw yuv420p frame (FFmpeg `-f rawvideo -pix_fmt yuv420p`: Y, then U, then V). */
export function parseYuv420p(bytes: Uint8Array, width: number, height: number): Yuv420pImage {
	if (bytes.length !== yuv420pSize(width, height)) throw new RangeError(`parseYuv420p: ${width} x ${height} needs ${yuv420pSize(width, height)} bytes, got ${bytes.length}`);
	const luma = width * height;
	const chroma = Math.ceil(width / 2) * Math.ceil(height / 2);
	return { width, height, y: bytes.subarray(0, luma), u: bytes.subarray(luma, luma + chroma), v: bytes.subarray(luma + chroma) };
}

/**
 * SSIM of two yuv420p pictures, as FFmpeg's `ssim` filter scores yuv420p input: each plane at its own size (the
 * chroma planes at half the width and height), "All" weighted by plane size, so for even sizes (4 Y + U + V) / 6.
 * @throws RangeError when the sizes differ, a plane has the wrong length, or a chroma plane is under 8 x 8.
 */
export function ssimPlanes(a: Yuv420pImage, b: Yuv420pImage): YuvSsimScore {
	if (a.width !== b.width || a.height !== b.height) throw new RangeError(`ssimPlanes: sizes differ (${a.width} x ${a.height} vs ${b.width} x ${b.height})`);
	const cw = Math.ceil(a.width / 2);
	const ch = Math.ceil(a.height / 2);
	for (const image of [a, b]) {
		if (image.y.length !== image.width * image.height) throw new RangeError('ssimPlanes: the Y plane must hold width * height bytes');
		if (image.u.length !== cw * ch || image.v.length !== cw * ch) throw new RangeError('ssimPlanes: the U and V planes must hold ceil(width / 2) * ceil(height / 2) bytes');
	}
	const plane = (data: Uint8Array, width: number, height: number): Plane => ({ width, height, data, step: 1, offset: 0 });
	const y = planeSsim(plane(a.y, a.width, a.height), plane(b.y, a.width, a.height));
	const u = planeSsim(plane(a.u, cw, ch), plane(b.u, cw, ch));
	const v = planeSsim(plane(a.v, cw, ch), plane(b.v, cw, ch));
	const luma = a.width * a.height;
	const chroma = cw * ch;
	return { y, u, v, all: (y * luma + (u + v) * chroma) / (luma + 2 * chroma) };
}

/** BT.709 luma coefficients. */
const KR = 0.2126;
const KB = 0.0722;
const KG = 1 - KR - KB;

/**
 * `image` (RGB, alpha ignored) in yuv420p with the producer's encoding: BT.709 matrix, limited ("tv") range (Y 16..235,
 * U and V 16..240), chroma averaged over each 2 x 2 block (a box filter; FFmpeg's `scale` filters chroma with its own
 * kernel, so this is close to, not bit-exact with, `RGB_TO_YUV_FILTER` (server.ts) in the container, which the compare step prefers).
 */
export function rgbToYuv420p(image: RgbaImage): Yuv420pImage {
	const { width, height } = image;
	const cw = Math.ceil(width / 2);
	const ch = Math.ceil(height / 2);
	const y = new Uint8Array(width * height);
	const u = new Uint8Array(cw * ch);
	const v = new Uint8Array(cw * ch);
	const cb = new Float64Array(cw * ch);
	const cr = new Float64Array(cw * ch);
	const count = new Float64Array(cw * ch);
	for (let py = 0; py < height; py++) {
		for (let px = 0; px < width; px++) {
			const o = (py * width + px) * 4;
			const r = image.data[o]! / 255;
			const g = image.data[o + 1]! / 255;
			const b = image.data[o + 2]! / 255;
			const luma = KR * r + KG * g + KB * b;
			y[py * width + px] = Math.round(16 + 219 * luma);
			const c = (py >> 1) * cw + (px >> 1);
			cb[c] = cb[c]! + (b - luma) / (2 * (1 - KB));
			cr[c] = cr[c]! + (r - luma) / (2 * (1 - KR));
			count[c] = count[c]! + 1;
		}
	}
	for (let c = 0; c < cb.length; c++) {
		u[c] = Math.round(128 + (224 * cb[c]!) / count[c]!);
		v[c] = Math.round(128 + (224 * cr[c]!) / count[c]!);
	}
	return { width, height, y, u, v };
}

/** The RGB picture of `image` decoded with `matrix` (limited range, chroma repeated over each 2 x 2 block): for tests and diagnostics. */
export function yuv420pToRgb(image: Yuv420pImage, matrix: 'bt709' | 'bt601' = 'bt709'): RgbaImage {
	const [kr, kb] = matrix === 'bt709' ? [KR, KB] : [0.299, 0.114];
	const kg = 1 - kr - kb;
	const { width, height } = image;
	const cw = Math.ceil(width / 2);
	const data = new Uint8Array(width * height * 4);
	const byte = (value: number): number => Math.max(0, Math.min(255, Math.round(value * 255)));
	for (let py = 0; py < height; py++) {
		for (let px = 0; px < width; px++) {
			const luma = (image.y[py * width + px]! - 16) / 219;
			const c = (py >> 1) * cw + (px >> 1);
			const pb = (image.u[c]! - 128) / 224;
			const pr = (image.v[c]! - 128) / 224;
			const r = luma + 2 * (1 - kr) * pr;
			const b = luma + 2 * (1 - kb) * pb;
			const g = (luma - kr * r - kb * b) / kg;
			data.set([byte(r), byte(g), byte(b), 255], (py * width + px) * 4);
		}
	}
	return { width, height, data };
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
