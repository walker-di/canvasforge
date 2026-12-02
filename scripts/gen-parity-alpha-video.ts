/**
 * Generates `fixtures/parity/alpha-video.webm` for the parity suite (CF-407): a synthetic 2-second, 30 fps,
 * 192 x 108 VP9 clip WITH an alpha channel (mediabunny `alpha: 'keep'`: the alpha plane is a second VP9
 * stream in WebM BlockAdditions, `AlphaMode` 1). A transparent background, an opaque ball crossing it, a
 * soft-edged (graded alpha) disc and a half-transparent bar, drawn on a canvas and encoded with WebCodecs +
 * mediabunny in headless Chromium via Playwright, like `scripts/gen-demo-video.ts`. No camera footage, fonts
 * or third-party media: every pixel comes from the drawing code below.
 *
 * The render server decodes such a file with the libvpx decoder (FFmpeg's native vp9 decoder drops alpha)
 * and keeps the alpha through its transcode; the client decodes it with mediabunny, which merges the alpha
 * stream. The `video` golden scene draws it over a striped background, so a lost or mis-premultiplied alpha
 * plane shows.
 *
 * Usage: `bun scripts/gen-parity-alpha-video.ts [output.webm]`. The committed file was made with it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = resolve(process.argv[2] ?? join(ROOT, 'fixtures/parity/alpha-video.webm'));
const MAX_BYTES = 100 * 1024;
const ORIGIN = 'https://alpha-video.invalid';

const entry = Bun.resolveSync('mediabunny', join(ROOT, 'packages/video'));
const packageDir = entry.slice(0, entry.lastIndexOf('/dist/'));
const bundle = readFileSync(join(packageDir, 'dist/bundles/mediabunny.min.mjs'), 'utf8');

/** Runs in the page: draws and encodes the clip, resolves with `{ base64 }`. Plain JS (it is sent as text). */
const PAGE_SCRIPT = String.raw`
(async ({ width, height, fps, frames }) => {
	const mb = await import('/mediabunny.mjs');
	if (!(await mb.canEncodeVideo('vp9', { width, height, bitrate: 400_000 }))) throw new Error('this Chromium cannot encode VP9');
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext('2d', { alpha: true });
	const target = new mb.BufferTarget();
	const output = new mb.Output({ format: new mb.WebMOutputFormat(), target });
	const source = new mb.CanvasSource(canvas, { codec: 'vp9', bitrate: 400_000, keyFrameInterval: 1, latencyMode: 'quality', alpha: 'keep' });
	output.addVideoTrack(source, { frameRate: fps });
	await output.start();
	for (let i = 0; i < frames; i++) {
		const t = i / frames;
		ctx.clearRect(0, 0, width, height);
		// A half-transparent bar across the bottom.
		ctx.fillStyle = 'rgba(6, 214, 160, 0.5)';
		ctx.fillRect(0, height - 24, width, 16);
		// A soft-edged disc: alpha falls from 1 to 0 over its outer half.
		const cx = width * 0.3;
		const cy = height * 0.45;
		const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 34);
		glow.addColorStop(0, 'rgba(255, 181, 71, 1)');
		glow.addColorStop(0.5, 'rgba(255, 181, 71, 1)');
		glow.addColorStop(1, 'rgba(255, 181, 71, 0)');
		ctx.fillStyle = glow;
		ctx.fillRect(cx - 34, cy - 34, 68, 68);
		// An opaque ball crossing the frame.
		ctx.fillStyle = '#ef476f';
		ctx.beginPath();
		ctx.arc(20 + (width - 40) * t, height * 0.4 + Math.sin(t * Math.PI * 2) * 20, 14, 0, Math.PI * 2);
		ctx.fill();
		await source.add(i / fps, 1 / fps);
	}
	source.close();
	await output.finalize();
	const bytes = new Uint8Array(target.buffer);
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return { base64: btoa(binary) };
})`;

const browser = await chromium.launch({ headless: true });
try {
	const page = await browser.newPage();
	await page.route(`${ORIGIN}/**`, (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === '/mediabunny.mjs') return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle });
		return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>alpha video</title>' });
	});
	await page.goto(`${ORIGIN}/`);
	const result = (await page.evaluate(`${PAGE_SCRIPT}(${JSON.stringify({ width: 192, height: 108, fps: 30, frames: 60 })})`)) as { base64: string };
	const bytes = Buffer.from(result.base64, 'base64');
	if (bytes.length > MAX_BYTES) throw new Error(`alpha video is ${bytes.length} bytes, over the ${MAX_BYTES} byte budget`);
	writeFileSync(OUTPUT, bytes);
	console.log(`wrote ${OUTPUT} (vp9 with alpha, ${bytes.length} bytes)`);
} finally {
	await browser.close();
}
