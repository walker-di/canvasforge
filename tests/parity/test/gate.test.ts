// The parity gates (CF-407): the plan's SSIM numbers (section 2.14, RNF-02), the "lower of the two scores" rule, and the
// pixel guard next to SSIM, which catches what an SSIM mean over a mostly flat frame lets through.
import { describe, expect, it } from 'vitest';
import { IMAGE_GATE, IMAGE_PIXEL_GUARD, VIDEO_GATE, VIDEO_PIXEL_GUARD, pixelGuardFor } from '../../../fixtures/parity/scenes.js';
import { frameFailures, gatedScore, type FrameScores } from '../report.js';
import { pixelStats, rgbToYuv420p, ssim, ssimPlanes, yuv420pToRgb, type RgbaImage } from '../ssim.js';

/** A 480 x 270 golden-like frame: a flat background with a few lines of dark "glyphs" (seeded 1 to 3 px strokes). */
function textFrame(background: readonly [number, number, number] = [248, 249, 250], ink: readonly [number, number, number] = [33, 37, 41]): RgbaImage {
	const width = 480;
	const height = 270;
	const data = new Uint8Array(width * height * 4);
	for (let o = 0; o < data.length; o += 4) data.set([...background, 255], o);
	let state = 7;
	const next = (): number => {
		state = (Math.imul(state, 1103515245) + 12345) >>> 0;
		return state / 4294967296;
	};
	for (let line = 0; line < 4; line++) {
		const y0 = 24 + line * 28;
		for (let x = 20; x < 300; x += 2) {
			if (next() < 0.45) continue;
			const top = y0 + Math.floor(next() * 6);
			const bottom = y0 + 12 + Math.floor(next() * 6);
			for (let y = top; y < bottom; y++) data.set([...ink, 255], (y * width + x) * 4);
		}
	}
	return { width, height, data };
}

function scores(a: RgbaImage, b: RgbaImage): FrameScores {
	return { ssim: ssim(a, b).all, ...pixelStats(a, b) };
}

const copy = (image: RgbaImage): RgbaImage => ({ ...image, data: new Uint8Array(image.data) });

describe('parity gates', () => {
	it('are the plan numbers: SSIM >= 0.99 for stills, >= 0.98 for frames through a video codec', () => {
		expect(IMAGE_GATE).toBe(0.99);
		expect(VIDEO_GATE).toBe(0.98);
		expect(pixelGuardFor(IMAGE_GATE)).toBe(IMAGE_PIXEL_GUARD);
		expect(pixelGuardFor(VIDEO_GATE)).toBe(VIDEO_PIXEL_GUARD);
		expect(IMAGE_PIXEL_GUARD).toEqual({ maxDiffRatio: 0.001, maxMeanShift: 1, maxTileShift: 4 });
		expect(VIDEO_PIXEL_GUARD).toEqual({ maxDiffRatio: 0.05, maxMeanShift: 2, maxTileShift: 12 });
	});

	it('gate the lower of the two SSIM scores, and fail a pair without any', () => {
		expect(gatedScore({ ssim: 0.995, ffmpegSsim: 0.97 })).toBe(0.97);
		expect(gatedScore({ ssim: 0.97, ffmpegSsim: 0.995 })).toBe(0.97);
		expect(gatedScore({ ssim: 0.993 })).toBe(0.993);
		expect(gatedScore({ ffmpegSsim: 0.993 })).toBe(0.993);
		expect(gatedScore({})).toBeUndefined();
		const clean = { diffRatio: 0, meanShift: 0, tileShift: 0 };
		// A low FFmpeg score fails even when the TS score passes.
		expect(frameFailures({ ...clean, ssim: 0.999, ffmpegSsim: 0.985 }, IMAGE_GATE, IMAGE_PIXEL_GUARD)).toEqual(['SSIM 0.98500 < 0.99']);
		expect(frameFailures({ ...clean, ssim: 0.985 }, VIDEO_GATE, VIDEO_PIXEL_GUARD)).toEqual([]);
		expect(frameFailures({ ...clean, ssim: 0.975 }, VIDEO_GATE, VIDEO_PIXEL_GUARD)).toHaveLength(1);
		expect(frameFailures(clean, IMAGE_GATE, IMAGE_PIXEL_GUARD)).toEqual(['no SSIM score']);
		expect(frameFailures({ ...clean, ssim: Number.NaN }, IMAGE_GATE, IMAGE_PIXEL_GUARD)).toHaveLength(1);
	});

	it('pass an identical frame and one with anti-aliasing-sized noise', () => {
		const a = textFrame();
		expect(frameFailures(scores(a, a), IMAGE_GATE, IMAGE_PIXEL_GUARD)).toEqual([]);
		const b = copy(a);
		// +-2 on every 7th byte of colour: what two Chrome builds' rasterisers differ by.
		for (let o = 0; o < b.data.length; o += 7) if (o % 4 !== 3) b.data[o] = Math.max(0, Math.min(255, b.data[o]! + (o % 2 ? 2 : -2)));
		expect(frameFailures(scores(a, b), IMAGE_GATE, IMAGE_PIXEL_GUARD)).toEqual([]);
	});

	it('fail a missing word that SSIM alone lets through', () => {
		const a = textFrame();
		const b = copy(a);
		for (let y = 26; y < 42; y++) for (let x = 100; x < 140; x++) b.data.set([248, 249, 250, 255], (y * a.width + x) * 4);
		const scored = scores(a, b);
		expect(scored.ssim).toBeGreaterThanOrEqual(IMAGE_GATE);
		const failures = frameFailures(scored, IMAGE_GATE, IMAGE_PIXEL_GUARD);
		expect(failures.some((failure) => failure.startsWith('differing pixels'))).toBe(true);
		expect(failures.some((failure) => failure.startsWith('16 x 16 window shift'))).toBe(true);
		// Through a video codec too (the tile shift does not average away).
		expect(scored.ssim).toBeGreaterThanOrEqual(VIDEO_GATE);
		expect(frameFailures(scored, VIDEO_GATE, VIDEO_PIXEL_GUARD).some((failure) => failure.startsWith('16 x 16 window shift'))).toBe(true);
	});

	it('fail a whole-frame colour shift that SSIM alone lets through', () => {
		const grey = textFrame([200, 214, 229]);
		const shifted = copy(grey);
		for (let o = 0; o < shifted.data.length; o += 4) shifted.data[o] = Math.min(255, shifted.data[o]! + 6);
		const onGrey = scores(grey, shifted);
		expect(onGrey.ssim).toBeGreaterThanOrEqual(IMAGE_GATE);
		expect(onGrey.diffRatio).toBe(0);
		expect(frameFailures(onGrey, IMAGE_GATE, IMAGE_PIXEL_GUARD).some((failure) => failure.startsWith('mean colour shift'))).toBe(true);
		expect(frameFailures(onGrey, VIDEO_GATE, VIDEO_PIXEL_GUARD).some((failure) => failure.startsWith('mean colour shift'))).toBe(true);
		// On a white frame most red is already at 255: the shift shows only around the ink, in the 16 x 16 windows.
		const light = textFrame();
		const tinted = copy(light);
		for (let o = 0; o < tinted.data.length; o += 4) tinted.data[o] = Math.min(255, tinted.data[o]! + 6);
		const onLight = scores(light, tinted);
		expect(onLight.ssim).toBeGreaterThanOrEqual(IMAGE_GATE);
		expect(frameFailures(onLight, IMAGE_GATE, IMAGE_PIXEL_GUARD).length).toBeGreaterThan(0);
	});

	it('pixelStats: tile shift over every 16 x 16 window at an 8 px stride, including the last row and column', () => {
		const a = textFrame([0, 0, 0]);
		const b = copy(a);
		// An 8 x 8 change in the bottom-right corner: its windows are reached only by clamping the last stride.
		for (let y = 262; y < 270; y++) for (let x = 472; x < 480; x++) b.data.set([255, 0, 0, 255], (y * a.width + x) * 4);
		const stats = pixelStats(a, b);
		expect(stats.tileShift).toBeCloseTo((255 * 64) / 256, 6);
		expect(stats.meanShift).toBeCloseTo((255 * 64) / (480 * 270), 6);
		expect(stats.diffRatio).toBeCloseTo(64 / (480 * 270), 9);
		expect(() => pixelStats(a, { width: 8, height: 8, data: new Uint8Array(256) })).toThrow(RangeError);
	});

	describe('encoded video frames, SSIM scored on the codec\'s yuv420p planes', () => {
		// The motion scene's typewriter line: thin saturated orange glyphs on a dark background, the worst case for 4:2:0.
		const orangeText = (): RgbaImage => textFrame([13, 27, 42], [252, 163, 17]);
		/** What a 4:2:0 codec does to a frame even when it adds no other error: encode BT.709 limited range, decode. */
		const through420 = (image: RgbaImage, matrix: 'bt709' | 'bt601' = 'bt709'): RgbaImage => yuv420pToRgb(rgbToYuv420p(image), matrix);

		it('score a bit-exact renderer above the video gate that the chroma subsampling alone puts under it in RGB planes', () => {
			const still = orangeText();
			const decoded = through420(still);
			const rgb = ssim(still, decoded).all;
			const yuv = ssimPlanes(rgbToYuv420p(still), rgbToYuv420p(decoded)).all;
			const stats = pixelStats(still, decoded);
			expect(rgb).toBeLessThan(VIDEO_GATE);
			expect(yuv).toBeGreaterThanOrEqual(VIDEO_GATE);
			const ssimFailure = (score: number): boolean => frameFailures({ ssim: score, ...stats }, VIDEO_GATE, VIDEO_PIXEL_GUARD).some((failure) => failure.startsWith('SSIM'));
			expect(ssimFailure(rgb)).toBe(true);
			expect(ssimFailure(yuv)).toBe(false);
			// (This synthetic frame, unanti-aliased 1 px strokes and nearest-neighbour chroma, is far harsher than real text, so
			// its pixel statistics say nothing about the guard: the real codec floor is measured on every run, see scenes.ts.)
		});

		it('still fail a BT.601 / BT.709 matrix mismatch through the RGB guard, which the YUV score cannot see', () => {
			// The motion scene's saturated shapes: flat red and orange panels on the dark background.
			const still = orangeText();
			for (const [x0, rgb] of [[320, [230, 57, 70]], [400, [252, 163, 17]]] as const) for (let y = 150; y < 230; y++) for (let x = x0; x < x0 + 64; x++) still.data.set([...rgb, 255], (y * still.width + x) * 4);
			// The same planes decoded with the wrong matrix: identical yuv420p, so the YUV SSIM is exactly 1.
			expect(ssimPlanes(rgbToYuv420p(still), rgbToYuv420p(still)).all).toBe(1);
			// Against the correct decode, so only the matrix differs (not the subsampling).
			const stats = pixelStats(through420(still), through420(still, 'bt601'));
			const failures = frameFailures({ ssim: 1, ...stats }, VIDEO_GATE, VIDEO_PIXEL_GUARD);
			expect(failures.some((failure) => failure.startsWith('16 x 16 window shift'))).toBe(true);
		});

		it('still fail a missing word', () => {
			const still = orangeText();
			const broken = copy(still);
			for (let y = 26; y < 42; y++) for (let x = 100; x < 140; x++) broken.data.set([13, 27, 42, 255], (y * still.width + x) * 4);
			const decoded = through420(broken);
			const yuv = ssimPlanes(rgbToYuv420p(still), rgbToYuv420p(decoded)).all;
			const failures = frameFailures({ ssim: yuv, ...pixelStats(still, decoded) }, VIDEO_GATE, VIDEO_PIXEL_GUARD);
			expect(failures.some((failure) => failure.startsWith('16 x 16 window shift'))).toBe(true);
		});
	});
});
