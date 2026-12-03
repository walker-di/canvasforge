// Plan section 5, "`hyperframes render` succeeds on every exported fixture (both modes)": a whole render of
// the exported fixtures without media, through the real HyperFrames producer and the chrome-headless-shell that
// `hyperframes browser ensure` caches (CI installs it before the tests), as a PNG sequence (no FFmpeg: no
// encode, no video or audio to read). The fixtures with video and audio, and the MP4 encode of all six, render
// in CI's Docker job (test/docker/hyperframes-fixtures.test.ts), where the image has FFmpeg.
import { createHash } from 'node:crypto';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type * as HyperframesProducer from '@hyperframes/producer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contentProblems, frameContent, THUMB_HEIGHT, THUMB_WIDTH, thumbnail } from './frame-content.js';
import { tempDir } from './helpers.js';
import { exportFixtures, GSAP_VENDOR_DIR, type ExportedFixture } from './hyperframes-fixtures.js';
import { decodePng, pixel, type DecodedPng } from './png.js';

let root = '';
let fixtures: ExportedFixture[] = [];
const vendorBefore = process.env.HYPERFRAMES_GSAP_VENDOR_DIR;

beforeAll(async () => {
	root = await tempDir('cf-hyperframes-render-');
	fixtures = await exportFixtures(join(root, 'projects'), ['mode1-2d', 'mode2-editable']);
	// Mode 2 loads GSAP from the pinned CDN URL: the producer takes it from the installed package instead.
	process.env.HYPERFRAMES_GSAP_VENDOR_DIR = GSAP_VENDOR_DIR;
});
afterAll(async () => {
	if (vendorBefore === undefined) delete process.env.HYPERFRAMES_GSAP_VENDOR_DIR;
	else process.env.HYPERFRAMES_GSAP_VENDOR_DIR = vendorBefore;
	if (root) await rm(root, { recursive: true, force: true });
});

/** Render the whole project as PNG frames; returns the frame files in order. */
async function renderAll(fixture: ExportedFixture): Promise<string[]> {
	const hf: typeof HyperframesProducer = await import('@hyperframes/producer');
	const out = join(root, 'frames', fixture.name);
	const job = hf.createRenderJob({ fps: fixture.fps, quality: 'draft', format: 'png-sequence' });
	await hf.executeRenderJob(job, fixture.dir, out, () => {});
	expect(job.status, job.error).toBe('complete');
	return (await readdir(out))
		.filter((name) => name.endsWith('.png'))
		.sort()
		.map((name) => join(out, name));
}

/** The content checks the Docker job applies to every fixture's MP4 (frame-content.ts), here on the PNG frames. */
async function expectContent(frames: string[]): Promise<void> {
	const gray = new Uint8Array(frames.length * THUMB_WIDTH * THUMB_HEIGHT);
	for (const [index, file] of frames.entries()) gray.set(thumbnail(decodePng(new Uint8Array(await readFile(file)))), index * THUMB_WIDTH * THUMB_HEIGHT);
	const content = frameContent(gray);
	expect(contentProblems(content), JSON.stringify(content)).toEqual([]);
}

const near = (actual: number[], expected: number[], tolerance = 3): void => {
	expect(actual.every((value, i) => Math.abs(value - expected[i]!) <= tolerance), `${actual.join(',')} vs ${expected.join(',')}`).toBe(true);
};

describe('hyperframes render of the exported fixtures without media (RF-13)', () => {
	it('mode 1: the 2d fixture renders every frame, in the document colours', { timeout: 180_000 }, async () => {
		const fixture = fixtures.find((candidate) => candidate.name === 'mode1-2d')!;
		const frames = await renderAll(fixture);
		expect(frames).toHaveLength(fixture.frames);
		const at = async (index: number): Promise<DecodedPng> => decodePng(new Uint8Array(await readFile(frames[index]!)));
		const mid = await at(21);
		expect([mid.width, mid.height]).toEqual([fixture.width, fixture.height]);
		// Scene s1 at 700 ms (as in png-engine.test.ts): background #1e3a8a, the keyframed square (#22c55e) at x 250..370.
		expect(pixel(mid, 5, 5)).toEqual([0x1e, 0x3a, 0x8a, 255]);
		expect(pixel(mid, 310, 120)).toEqual([0x22, 0xc5, 0x5e, 255]);
		expect(pixel(await at(0), 310, 120)).toEqual([0x1e, 0x3a, 0x8a, 255]);
		await expectContent(frames);
	});

	it('mode 2: the editable (HTML + GSAP) fixture renders every frame, driven by its GSAP timeline', { timeout: 180_000 }, async () => {
		const fixture = fixtures.find((candidate) => candidate.name === 'mode2-editable')!;
		const frames = await renderAll(fixture);
		expect(frames).toHaveLength(fixture.frames);
		const at = async (index: number): Promise<DecodedPng> => decodePng(new Uint8Array(await readFile(frames[index]!)));
		const first = await at(0);
		expect([first.width, first.height]).toEqual([fixture.width, fixture.height]);
		// Scene e1 (#1e293b): the green rounded rect starts centred at x 90 and the timeline moves it to x 520 by 1200 ms.
		near(pixel(first, 5, 5), [0x1e, 0x29, 0x3b, 255]);
		near(pixel(first, 90, 40), [0x22, 0xc5, 0x5e, 255]);
		near(pixel(await at(36), 90, 40), [0x1e, 0x29, 0x3b, 255]);
		// 2000 ms is in scene e2 (#0f172a), shown by the timeline after the wipe.
		near(pixel(await at(60), 5, 355), [0x0f, 0x17, 0x2a, 255]);
		// The picture changes over time (tweens, effects, scenes): many distinct frames.
		const hashes = new Set(await Promise.all(frames.map(async (file) => createHash('sha256').update(await readFile(file)).digest('hex'))));
		expect(hashes.size).toBeGreaterThan(fixture.frames / 2);
		await expectContent(frames);
	});
});
