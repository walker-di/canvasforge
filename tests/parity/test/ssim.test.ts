// tests/parity/ssim.ts against a direct (window by window) implementation of FFmpeg's vf_ssim maths.
import { describe, expect, it } from 'vitest';
import { diffImage, flatten, parseYuv420p, rgbToYuv420p, ssim, ssimPlanes, yuv420pSize, yuv420pToRgb, type RgbaImage, type Yuv420pImage } from '../ssim.js';

/** Seeded pseudo-random picture (mulberry32), so every run sees the same pixels. */
function noise(width: number, height: number, seed: number, amplitude = 255, base?: RgbaImage): RgbaImage {
	let state = seed >>> 0;
	const next = (): number => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const data = new Uint8Array(width * height * 4);
	for (let o = 0; o < data.length; o += 4) {
		for (let c = 0; c < 3; c++) {
			const offset = Math.round((next() - 0.5) * amplitude);
			data[o + c] = Math.min(255, Math.max(0, (base ? base.data[o + c]! : 128) + offset));
		}
		data[o + 3] = 255;
	}
	return { width, height, data };
}

/** Reference: every 8 x 8 window at a 4 px stride summed directly, FFmpeg's constants and formula. */
function reference(a: RgbaImage, b: RgbaImage): number {
	const c1 = Math.trunc(0.01 * 0.01 * 255 * 255 * 64 + 0.5);
	const c2 = Math.trunc(0.03 * 0.03 * 255 * 255 * 64 * 63 + 0.5);
	const bw = a.width >> 2;
	const bh = a.height >> 2;
	let all = 0;
	for (let channel = 0; channel < 3; channel++) {
		let total = 0;
		for (let wy = 0; wy < bh - 1; wy++) {
			for (let wx = 0; wx < bw - 1; wx++) {
				let s1 = 0;
				let s2 = 0;
				let ss = 0;
				let s12 = 0;
				for (let y = wy * 4; y < wy * 4 + 8; y++) {
					for (let x = wx * 4; x < wx * 4 + 8; x++) {
						const p = a.data[(y * a.width + x) * 4 + channel]!;
						const q = b.data[(y * b.width + x) * 4 + channel]!;
						s1 += p;
						s2 += q;
						ss += p * p + q * q;
						s12 += p * q;
					}
				}
				const vars = ss * 64 - s1 * s1 - s2 * s2;
				const covar = s12 * 64 - s1 * s2;
				total += ((2 * s1 * s2 + c1) * (2 * covar + c2)) / ((s1 * s1 + s2 * s2 + c1) * (vars + c2));
			}
		}
		all += total / ((bw - 1) * (bh - 1)) / 3;
	}
	return all;
}

describe('ssim (FFmpeg vf_ssim on planar RGB)', () => {
	it('is exactly 1 for identical pictures, also flat ones', () => {
		const a = noise(48, 32, 1);
		expect(ssim(a, a)).toEqual({ r: 1, g: 1, b: 1, all: 1 });
		const flat = noise(16, 16, 2, 0);
		expect(ssim(flat, flat).all).toBe(1);
	});

	it('matches the direct window-by-window computation and is symmetric', () => {
		const a = noise(64, 40, 3);
		for (const [seed, amplitude] of [
			[4, 8],
			[5, 40],
			[6, 255]
		] as const) {
			const b = noise(64, 40, seed, amplitude, a);
			const score = ssim(a, b);
			expect(score.all).toBeCloseTo(reference(a, b), 12);
			expect(ssim(b, a).all).toBeCloseTo(score.all, 12);
			expect(score.all).toBeLessThan(1);
		}
	});

	it('falls as the difference grows', () => {
		const a = noise(64, 64, 7);
		const scores = [2, 10, 40, 120].map((amplitude) => ssim(a, noise(64, 64, 8, amplitude, a)).all);
		for (let i = 1; i < scores.length; i++) expect(scores[i]!).toBeLessThan(scores[i - 1]!);
	});

	it('scores channels separately and averages them', () => {
		const a = noise(32, 32, 9);
		const b = { ...a, data: a.data.slice() };
		for (let o = 0; o < b.data.length; o += 4) b.data[o] = 255 - b.data[o]!;
		const score = ssim(a, b);
		expect(score.g).toBe(1);
		expect(score.b).toBe(1);
		expect(score.r).toBeLessThan(0.5);
		expect(score.all).toBeCloseTo((score.r + 2) / 3, 12);
	});

	it('ignores pixels past the last whole 4 px block, as FFmpeg does', () => {
		const a = noise(18, 18, 10);
		const b = { ...a, data: a.data.slice() };
		for (let y = 0; y < 18; y++) for (const x of [16, 17]) b.data[(y * 18 + x) * 4] = 0;
		expect(ssim(a, b).all).toBe(1);
	});

	it('ignores alpha; flatten composites over a background first', () => {
		const a = noise(16, 16, 11);
		const b = { ...a, data: a.data.slice() };
		for (let o = 3; o < b.data.length; o += 4) b.data[o] = 0;
		expect(ssim(a, b).all).toBe(1);
		const flat = flatten(b, [10, 20, 30]);
		expect([...flat.data.subarray(0, 4)]).toEqual([10, 20, 30, 255]);
	});

	it('refuses different sizes, short data and pictures under 8 x 8 px', () => {
		expect(() => ssim(noise(16, 16, 1), noise(16, 12, 1))).toThrow(RangeError);
		expect(() => ssim(noise(4, 16, 1), noise(4, 16, 1))).toThrow(RangeError);
		expect(() => ssim({ width: 8, height: 8, data: new Uint8Array(10) }, noise(8, 8, 1))).toThrow(RangeError);
	});

	it('diffImage marks pixels over the threshold and reports their share', () => {
		const a = noise(10, 10, 12, 0);
		const b = { ...a, data: a.data.slice() };
		b.data[0] = 255;
		b.data[4] = a.data[4]! + 10;
		const diff = diffImage(a, b, 16);
		expect(diff.ratio).toBeCloseTo(1 / 100, 12);
		expect([...diff.image.data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
		expect(diff.image.data[4]).not.toBe(255);
	});
});

/** Planes of a seeded picture: Y from `noise`'s red channel, U and V from its green and blue at half size. */
function planes(width: number, height: number, seed: number): Yuv420pImage {
	const cw = Math.ceil(width / 2);
	const ch = Math.ceil(height / 2);
	const luma = noise(width, height, seed);
	const chroma = noise(cw, ch, seed + 1);
	const take = (image: RgbaImage, channel: number): Uint8Array => Uint8Array.from({ length: image.width * image.height }, (_, i) => image.data[i * 4 + channel]!);
	return { width, height, y: take(luma, 0), u: take(chroma, 1), v: take(chroma, 2) };
}

/** A copy of `image` with plane `name` replaced by `noise` around it. */
function perturb(image: Yuv420pImage, name: 'y' | 'u' | 'v', seed: number, amplitude: number): Yuv420pImage {
	const out = { ...image, y: image.y.slice(), u: image.u.slice(), v: image.v.slice() };
	const plane = out[name];
	let state = seed;
	for (let i = 0; i < plane.length; i++) {
		state = (Math.imul(state, 1103515245) + 12345) >>> 0;
		plane[i] = Math.max(0, Math.min(255, plane[i]! + Math.round((state / 4294967296 - 0.5) * amplitude)));
	}
	return out;
}

/** One plane as a grey RGBA picture (so `ssim` scores it with the RGB-plane code, all three channels equal). */
function grey(plane: Uint8Array, width: number, height: number): RgbaImage {
	const data = new Uint8Array(width * height * 4);
	for (let i = 0; i < plane.length; i++) data.set([plane[i]!, plane[i]!, plane[i]!, 255], i * 4);
	return { width, height, data };
}

describe('ssimPlanes (FFmpeg vf_ssim on yuv420p)', () => {
	it('is exactly 1 for identical planes', () => {
		const a = planes(64, 48, 21);
		expect(ssimPlanes(a, a)).toEqual({ y: 1, u: 1, v: 1, all: 1 });
	});

	it('scores each plane at its own size, like the RGB-plane code', () => {
		const a = planes(64, 48, 22);
		const b = perturb(perturb(perturb(a, 'y', 1, 30), 'u', 2, 30), 'v', 3, 30);
		const score = ssimPlanes(a, b);
		expect(score.y).toBeCloseTo(ssim(grey(a.y, 64, 48), grey(b.y, 64, 48)).all, 12);
		expect(score.u).toBeCloseTo(ssim(grey(a.u, 32, 24), grey(b.u, 32, 24)).all, 12);
		expect(score.v).toBeCloseTo(ssim(grey(a.v, 32, 24), grey(b.v, 32, 24)).all, 12);
	});

	it('weights the planes by size, (4 Y + U + V) / 6: a chroma-only change costs a sixth of a luma one', () => {
		const a = planes(64, 48, 23);
		const chromaOnly = ssimPlanes(a, perturb(a, 'u', 4, 40));
		expect(chromaOnly.y).toBe(1);
		expect(chromaOnly.v).toBe(1);
		expect(chromaOnly.u).toBeLessThan(1);
		expect(chromaOnly.all).toBeCloseTo((4 + chromaOnly.u + 1) / 6, 12);
		expect(1 - chromaOnly.all).toBeCloseTo((1 - chromaOnly.u) / 6, 12);
		const lumaOnly = ssimPlanes(a, perturb(a, 'y', 4, 40));
		expect(lumaOnly.all).toBeCloseTo((4 * lumaOnly.y + 2) / 6, 12);
		// Odd sizes: ceil(w / 2) x ceil(h / 2) chroma, weights by sample count.
		const odd = planes(33, 21, 24);
		const oddScore = ssimPlanes(odd, perturb(odd, 'v', 5, 40));
		expect(oddScore.all).toBeCloseTo((33 * 21 + 17 * 11 * (1 + oddScore.v)) / (33 * 21 + 2 * 17 * 11), 12);
	});

	it('refuses mismatched sizes and planes of the wrong size', () => {
		const a = planes(64, 48, 25);
		expect(() => ssimPlanes(a, planes(64, 40, 25))).toThrow(RangeError);
		expect(() => ssimPlanes(a, { ...a, u: a.u.subarray(1) })).toThrow(RangeError);
		expect(() => ssimPlanes(a, { ...a, y: a.y.subarray(0, 64 * 40) })).toThrow(RangeError);
		// Chroma under 8 x 8 (a 12 x 12 picture has 6 x 6 chroma).
		expect(() => ssimPlanes(planes(12, 12, 1), planes(12, 12, 1))).toThrow(RangeError);
	});

	it('parses raw yuv420p frames (Y, then U, then V)', () => {
		expect(yuv420pSize(480, 270)).toBe(480 * 270 * 1.5);
		expect(yuv420pSize(5, 3)).toBe(15 + 2 * 3 * 2);
		const bytes = Uint8Array.from({ length: yuv420pSize(4, 2) }, (_, i) => i);
		const parsed = parseYuv420p(bytes, 4, 2);
		expect([...parsed.y]).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		expect([...parsed.u]).toEqual([8, 9]);
		expect([...parsed.v]).toEqual([10, 11]);
		expect(() => parseYuv420p(bytes.subarray(1), 4, 2)).toThrow(RangeError);
	});

	it('rgbToYuv420p encodes BT.709 limited range, chroma averaged per 2 x 2 block, and round-trips flat colours', () => {
		const flat = (rgb: readonly [number, number, number]): RgbaImage => {
			const data = new Uint8Array(16 * 16 * 4);
			for (let o = 0; o < data.length; o += 4) data.set([...rgb, 255], o);
			return { width: 16, height: 16, data };
		};
		const black = rgbToYuv420p(flat([0, 0, 0]));
		const white = rgbToYuv420p(flat([255, 255, 255]));
		expect([black.y[0], black.u[0], black.v[0]]).toEqual([16, 128, 128]);
		expect([white.y[0], white.u[0], white.v[0]]).toEqual([235, 128, 128]);
		// BT.709 red: Y 63, Cb 102, Cr 240.
		const red = rgbToYuv420p(flat([255, 0, 0]));
		expect([red.y[0], red.u[0], red.v[0]]).toEqual([63, 102, 240]);
		for (const rgb of [[252, 163, 17], [13, 27, 42], [42, 157, 143]] as const) {
			const back = yuv420pToRgb(rgbToYuv420p(flat(rgb)));
			for (let c = 0; c < 3; c++) expect(Math.abs(back.data[c]! - rgb[c]!)).toBeLessThanOrEqual(2);
		}
	});
});
