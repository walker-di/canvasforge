// The frame content checks of the whole-fixture renders (frame-content.ts): a blank or frozen render must fail them.
import { describe, expect, it } from 'vitest';
import { contentProblems, frameContent, THUMB_HEIGHT, THUMB_WIDTH, thumbnail } from './frame-content.js';

const SIZE = THUMB_WIDTH * THUMB_HEIGHT;

/** `count` thumbnails, each drawn by `draw(frame, x, y)`. */
function sequence(count: number, draw: (frame: number, x: number, y: number) => number): Uint8Array {
	const out = new Uint8Array(count * SIZE);
	for (let f = 0; f < count; f++) for (let y = 0; y < THUMB_HEIGHT; y++) for (let x = 0; x < THUMB_WIDTH; x++) out[f * SIZE + y * THUMB_WIDTH + x] = draw(f, x, y);
	return out;
}

/** A dark background with a light 6 x 6 square at `x0`. */
const square = (x0: number, x: number, y: number): number => (x >= x0 && x < x0 + 6 && y >= 10 && y < 16 ? 220 : 30);

describe('frame content of a rendered sequence', () => {
	it('passes a square that moves across a background', () => {
		const content = frameContent(sequence(60, (f, x, y) => square(f, x, y)));
		expect(content).toMatchObject({ frames: 60, flatFrames: 0, changingFrames: 59 });
		expect(contentProblems(content)).toEqual([]);
	});

	it('fails a blank render (every frame one colour) with the right frame count', () => {
		const content = frameContent(sequence(60, () => 18));
		expect(content).toMatchObject({ frames: 60, flatFrames: 60, changingFrames: 0, maxChangedFromFirst: 0 });
		expect(contentProblems(content)).toHaveLength(3);
	});

	it('fails a frozen render: a picture that never moves (e.g. a timeline that never ran)', () => {
		const problems = contentProblems(frameContent(sequence(60, (_f, x, y) => square(20, x, y))));
		expect(problems.join('\n')).toMatch(/differ from the frame before/u);
		expect(problems.join('\n')).toMatch(/differs from the first/u);
		expect(problems.join('\n')).not.toMatch(/flat colour/u);
	});

	it('fails a render that is blank most of the time and ignores encoder noise', () => {
		// Noise of +-3 (encoder grain on a flat picture) does not count as motion.
		const noisy = frameContent(sequence(40, (f, x, y) => 50 + ((f * 7 + x * 3 + y) % 7) - 3));
		expect(noisy.changingFrames).toBe(0);
		const mostlyBlank = frameContent(sequence(40, (f, x, y) => (f < 4 ? square(f * 8, x, y) : 18)));
		expect(contentProblems(mostlyBlank).join('\n')).toMatch(/36 of 40 frames are one flat colour/u);
	});

	it('rejects a byte count that is not whole frames', () => {
		expect(() => frameContent(new Uint8Array(SIZE + 1))).toThrow(/whole number/u);
	});

	it('thumbnails an RGBA frame by area average', () => {
		const width = 128;
		const height = 72;
		const rgba = new Uint8Array(width * height * 4);
		// Left half white, right half black.
		for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(x < width / 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * width + x) * 4);
		const thumb = thumbnail({ width, height, rgba });
		expect(thumb).toHaveLength(SIZE);
		expect(thumb[0]).toBe(255);
		expect(thumb[THUMB_WIDTH - 1]).toBe(0);
	});
});
