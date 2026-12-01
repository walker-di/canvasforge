/**
 * Generates the Studio demo video `apps/studio/src/lib/demo-video.webm` (CF-303):
 * a synthetic 3-second, 30 fps, 480×270 clip of moving shapes and a frame
 * counter, drawn on a canvas and encoded with WebCodecs + mediabunny (VP9, or
 * VP8 when this Chromium cannot encode VP9) in headless Chromium via
 * Playwright. No camera footage, fonts or third-party media: every pixel comes
 * from the drawing code below, so the output is free to redistribute.
 *
 * Usage: `bun scripts/gen-demo-video.ts [output.webm]`. The committed file was
 * made with it; rerun only to change the clip (and keep it under 300 KB).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = resolve(process.argv[2] ?? join(ROOT, 'apps/studio/src/lib/demo-video.webm'));
const MAX_BYTES = 300 * 1024;
const ORIGIN = 'https://demo-video.invalid';

// mediabunny is a dependency of @canvasforge/video: load its single-file ES module bundle into the page.
const entry = Bun.resolveSync('mediabunny', join(ROOT, 'packages/video'));
const packageDir = entry.slice(0, entry.lastIndexOf('/dist/'));
const bundle = readFileSync(join(packageDir, 'dist/bundles/mediabunny.min.mjs'), 'utf8');

/** Runs in the page: draws and encodes the clip, resolves with `{ codec, base64 }`. Plain JS (it is sent as text). */
const PAGE_SCRIPT = String.raw`
(async ({ width, height, fps, frames }) => {
	const mb = await import('/mediabunny.mjs');
	let codec = null;
	for (const candidate of ['vp9', 'vp8']) {
		if (await mb.canEncodeVideo(candidate, { width, height, bitrate: 600_000 })) {
			codec = candidate;
			break;
		}
	}
	if (!codec) throw new Error('this Chromium cannot encode VP9 or VP8');
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext('2d');
	const target = new mb.BufferTarget();
	const output = new mb.Output({ format: new mb.WebMOutputFormat(), target });
	const source = new mb.CanvasSource(canvas, { codec, bitrate: 600_000, keyFrameInterval: 1, latencyMode: 'quality' });
	output.addVideoTrack(source, { frameRate: fps });
	await output.start();

	// Seven-segment digits drawn with rectangles (no fonts): segments a..g.
	const SEGMENTS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
	function digit(value, x, y, size, color) {
		const t = Math.max(2, Math.round(size / 6));
		const w = size;
		const h = size * 2;
		const bars = {
			a: [x, y, w, t], b: [x + w - t, y, t, h / 2], c: [x + w - t, y + h / 2, t, h / 2],
			d: [x, y + h - t, w, t], e: [x, y + h / 2, t, h / 2], f: [x, y, t, h / 2], g: [x, y + h / 2 - t / 2, w, t]
		};
		ctx.fillStyle = color;
		for (const s of SEGMENTS[value]) ctx.fillRect(...bars[s]);
	}

	for (let i = 0; i < frames; i++) {
		const t = i / frames;
		const sky = ctx.createLinearGradient(0, 0, 0, height);
		sky.addColorStop(0, '#16213e');
		sky.addColorStop(1, '#0f3460');
		ctx.fillStyle = sky;
		ctx.fillRect(0, 0, width, height);
		// Grid lines scrolling left.
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
		ctx.lineWidth = 1;
		for (let x = -((i * 4) % 40); x < width; x += 40) {
			ctx.beginPath();
			ctx.moveTo(x + 0.5, 0);
			ctx.lineTo(x + 0.5, height);
			ctx.stroke();
		}
		// A ball bouncing across, a square turning, a bar growing.
		const bx = 40 + (width - 80) * t;
		const by = height - 50 - Math.abs(Math.sin(t * Math.PI * 3)) * (height - 120);
		ctx.fillStyle = '#ffb547';
		ctx.beginPath();
		ctx.arc(bx, by, 22, 0, Math.PI * 2);
		ctx.fill();
		ctx.save();
		ctx.translate(width * 0.72, height * 0.38);
		ctx.rotate(t * Math.PI * 2);
		ctx.fillStyle = '#ef476f';
		ctx.fillRect(-30, -30, 60, 60);
		ctx.restore();
		ctx.fillStyle = '#06d6a0';
		ctx.fillRect(0, height - 8, Math.round(width * (i + 1) / frames), 8);
		// Frame counter, three digits.
		const label = String(i).padStart(3, '0');
		ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
		ctx.fillRect(12, 12, 96, 56);
		for (let d = 0; d < 3; d++) digit(Number(label[d]), 20 + d * 30, 20, 20, '#ffffff');
		await source.add(i / fps, 1 / fps);
	}
	source.close();
	await output.finalize();
	const bytes = new Uint8Array(target.buffer);
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return { codec, base64: btoa(binary) };
})`;

const browser = await chromium.launch({ headless: true });
try {
	const page = await browser.newPage();
	await page.route(`${ORIGIN}/**`, (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === '/mediabunny.mjs') return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle });
		return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>demo video</title>' });
	});
	await page.goto(`${ORIGIN}/`);
	const result = (await page.evaluate(`${PAGE_SCRIPT}(${JSON.stringify({ width: 480, height: 270, fps: 30, frames: 90 })})`)) as { codec: string; base64: string };
	const bytes = Buffer.from(result.base64, 'base64');
	if (bytes.length > MAX_BYTES) throw new Error(`demo video is ${bytes.length} bytes, over the ${MAX_BYTES} byte budget`);
	writeFileSync(OUTPUT, bytes);
	console.log(`wrote ${OUTPUT} (${result.codec}, ${bytes.length} bytes)`);
} finally {
	await browser.close();
}
