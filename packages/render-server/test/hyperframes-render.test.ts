// Plan section 5, "`hyperframes render` succeeds on every exported fixture (both modes)": a whole render of
// the exported fixtures without media, through the real HyperFrames producer and the chrome-headless-shell that
// `hyperframes browser ensure` caches (CI installs it before the tests), as a PNG sequence (no FFmpeg: no
// encode, no video or audio to read). The fixtures with video and audio, and the MP4 encode of all six, render
// in CI's Docker job (test/docker/hyperframes-fixtures.test.ts), where the image has FFmpeg.
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type * as HyperframesProducer from '@hyperframes/producer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cubicBezier } from '@canvasforge/core';
import { contentProblems, frameContent, THUMB_HEIGHT, THUMB_WIDTH, thumbnail } from './frame-content.js';
import { tempDir } from './helpers.js';
import { exportFixtures, type ExportedFixture } from './hyperframes-fixtures.js';
import { decodePng, pixel, type DecodedPng } from './png.js';

let root = '';
let fixtures: ExportedFixture[] = [];

beforeAll(async () => {
	root = await tempDir('cf-hyperframes-render-');
	fixtures = await exportFixtures(join(root, 'projects'), ['mode1-2d', 'mode2-editable']);
});
afterAll(async () => {
	if (root) await rm(root, { recursive: true, force: true });
});

/** Render the whole project (or `range` of it) as PNG frames; returns the frame files in order. */
async function renderAll(fixture: Pick<ExportedFixture, 'name' | 'dir' | 'fps'>, range?: { startSeconds: number; endSeconds: number }): Promise<string[]> {
	const hf: typeof HyperframesProducer = await import('@hyperframes/producer');
	const out = join(root, 'frames', fixture.name);
	const job = hf.createRenderJob({ fps: fixture.fps, quality: 'draft', format: 'png-sequence', ...(range ? { range } : {}) });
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

	it('mode 2: the editable (HTML + Web Animations) fixture renders every frame, driven by its Web Animations', { timeout: 180_000 }, async () => {
		const fixture = fixtures.find((candidate) => candidate.name === 'mode2-editable')!;
		const frames = await renderAll(fixture);
		expect(frames).toHaveLength(fixture.frames);
		const at = async (index: number): Promise<DecodedPng> => decodePng(new Uint8Array(await readFile(frames[index]!)));
		const first = await at(0);
		expect([first.width, first.height]).toEqual([fixture.width, fixture.height]);
		// No third-party script and no timeline: the producer seeks the page's Web Animations.
		const html = await readFile(join(fixture.dir, 'index.html'), 'utf8');
		expect(html).not.toMatch(/<script [^>]*src=|gsap/iu);
		expect(html).toContain('data-no-timeline');
		// Scene e1 (#1e293b): the green rounded rect (100 x 80, centred) starts at x 90 and its keyframes move it to x 520 by 1200 ms.
		const green = [0x22, 0xc5, 0x5e, 255];
		const slate = [0x1e, 0x29, 0x3b, 255];
		near(pixel(first, 5, 5), slate);
		near(pixel(first, 90, 40), green);
		near(pixel(await at(36), 90, 40), slate);
		// Mid-motion (frame 9 = 300 ms): centred at core's eased x (cubic-bezier 0.2, 0.8, 0.2, 1), rotated less than 3 degrees.
		const midX = Math.round(90 + 430 * cubicBezier(0.2, 0.8, 0.2, 1, 300 / 1200));
		const mid = await at(9);
		for (const dx of [-40, 0, 40]) near(pixel(mid, midX + dx, 40), green);
		for (const dx of [-62, 62]) near(pixel(mid, midX + dx, 40), slate);
		// 2000 ms is in scene e2 (#0f172a), shown after the wipe.
		near(pixel(await at(60), 5, 355), [0x0f, 0x17, 0x2a, 255]);
		// Scene e3 (#3f1d38, from 3000 ms): the 80 px square spins about (320, 180), 360 degrees a second. At 0 degrees
		// (frame 90) the point 50 px right of the centre is background; at 48 degrees (frame 94) a corner covers it.
		near(pixel(await at(90), 370, 180), [0x3f, 0x1d, 0x38, 255]);
		near(pixel(await at(94), 370, 180), [0xfb, 0x92, 0x3c, 255]);
		// The picture changes over time (tweens, effects, scenes): many distinct frames.
		const hashes = new Set(await Promise.all(frames.map(async (file) => createHash('sha256').update(await readFile(file)).digest('hex'))));
		expect(hashes.size).toBeGreaterThan(fixture.frames / 2);
		await expectContent(frames);
	});

	it('mode 2 as a sub-composition: its Web Animations wait for the host clip start', { timeout: 120_000 }, async () => {
		// HyperFrames seeks Web Animations in host time: the exported project, mounted at data-start="1" in a host
		// composition, must show at host 1.0 s / 1.3 s what it shows alone at 0 / 300 ms (the green rect's keyframes).
		const fixture = fixtures.find((candidate) => candidate.name === 'mode2-editable')!;
		const html = await readFile(join(fixture.dir, 'index.html'), 'utf8');
		const id = /data-composition-id="([^"]+)"/u.exec(html)![1]!;
		const dir = join(root, 'projects', 'nested-mode2');
		await mkdir(dir, { recursive: true });
		await cp(fixture.dir, join(dir, 'editable'), { recursive: true });
		const { width, height } = fixture;
		await writeFile(
			join(dir, 'index.html'),
			`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: #000; }</style>
  </head>
  <body>
    <div id="host" data-composition-id="cf-host" data-start="0" data-duration="${1 + fixture.durationS}" data-width="${width}" data-height="${height}" data-no-timeline>
      <div id="sub" data-composition-id="${id}" data-composition-src="editable/index.html" data-start="1" data-duration="${fixture.durationS}" data-track-index="1" data-width="${width}" data-height="${height}"></div>
    </div>
  </body>
</html>
`
		);
		const frames = await renderAll({ name: 'nested-mode2', dir, fps: fixture.fps }, { startSeconds: 1, endSeconds: 1 + 10 / fixture.fps });
		expect(frames).toHaveLength(10);
		const at = async (index: number): Promise<DecodedPng> => decodePng(new Uint8Array(await readFile(frames[index]!)));
		const green = [0x22, 0xc5, 0x5e, 255];
		const slate = [0x1e, 0x29, 0x3b, 255];
		// Host 1.0 s = composition 0 ms: the rect at its start (x 90).
		const first = await at(0);
		near(pixel(first, 5, 5), slate);
		near(pixel(first, 90, 40), green);
		// Host 1.3 s = composition 300 ms: centred at core's eased x, as in the top-level render.
		const midX = Math.round(90 + 430 * cubicBezier(0.2, 0.8, 0.2, 1, 300 / 1200));
		const mid = await at(9);
		for (const dx of [-40, 0, 40]) near(pixel(mid, midX + dx, 40), green);
		for (const dx of [-62, 62]) near(pixel(mid, midX + dx, 40), slate);
	});
});
