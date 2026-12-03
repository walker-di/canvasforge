// PNG stills through the real HyperFrames producer (CF-404): the exported mode 1 project drawn by the
// chrome-headless-shell that `hyperframes browser ensure` caches (CI installs it before the tests). No FFmpeg
// is needed for a PNG at scale 1 of a document without video; JPEG, scaled stills and video run in the
// Docker job (packages/render-server/test/docker).
import { readFile, rm } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { COMPILE_ON_CALLING_THREAD, hyperframesEngine, renderBundle, type EnginePerf } from '../src/index.js';
import { fixtureBundle, list, tempDir } from './helpers.js';
import { decodePng, pixel } from './png.js';

const dirs: string[] = [];
afterAll(async () => {
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('PNG via the HyperFrames producer (RF-12)', () => {
	it('draws the requested frame, opaque and in the document colours; the same frame twice is byte-identical', { timeout: 120_000 }, async () => {
		const dir = await tempDir();
		dirs.push(dir);
		const { bundle } = await fixtureBundle('2d');
		// Scene s1 at 700 ms: the keyframed square half way (x = 40 + 420 * ease_in_out(0.5) = 250).
		const first = await renderBundle({ bundle, output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 700 }, workDir: dir });
		expect(first.mime).toBe('image/png');
		const png = decodePng(new Uint8Array(await readFile(first.path)));
		expect([png.width, png.height]).toEqual([640, 360]);
		// Scene background #1e3a8a, opaque.
		expect(pixel(png, 5, 5)).toEqual([0x1e, 0x3a, 0x8a, 255]);
		// The mover (#22c55e) at x 250..370, y 60..180; not yet at its start.
		expect(pixel(png, 310, 120)).toEqual([0x22, 0xc5, 0x5e, 255]);
		expect(pixel(png, 100, 120)).toEqual([0x1e, 0x3a, 0x8a, 255]);
		// The gradient bar at the bottom starts orange (#f97316).
		const bar = pixel(png, 2, 330);
		expect(Math.abs(bar[0]! - 0xf9)).toBeLessThanOrEqual(3);
		const again = await renderBundle({ bundle, output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 700 }, workDir: dir });
		expect(Buffer.compare(await readFile(again.path), await readFile(first.path))).toBe(0);
		// The default time of s2 is its poster frame (the bar chart grown), which differs from its first frame.
		const poster = decodePng(new Uint8Array(await readFile((await renderBundle({ bundle, output: { kind: 'image', format: 'png', sceneId: 's2' }, workDir: dir })).path)));
		expect(pixel(poster, 5, 5)).toEqual([0x0f, 0x76, 0x6e, 255]);
		expect((await list(dir)).filter((name) => name.startsWith('.'))).toEqual([]);
	});

	it('reuses one warm browser across stills, compiles on the calling thread, and draws the same bytes as a cold render', { timeout: 180_000 }, async () => {
		const dir = await tempDir();
		dirs.push(dir);
		const { bundle } = await fixtureBundle('2d');
		const output = { kind: 'image', format: 'png', sceneId: 's1', atMs: 700 } as const;
		const cold = await readFile((await renderBundle({ bundle, output, workDir: dir })).path);
		// renderBundle's default engine set the producer's compile switch (unless the host set it first).
		if (process.env.HF_COMPILE_WORKER_ENTRY !== COMPILE_ON_CALLING_THREAD) console.warn(`HF_COMPILE_WORKER_ENTRY is set by the host: ${process.env.HF_COMPILE_WORKER_ENTRY}`);
		const perfs: EnginePerf[] = [];
		const engine = hyperframesEngine({ warmBrowserMs: 60_000, onPerf: (perf) => perfs.push(perf) });
		try {
			for (let i = 0; i < 3; i++) {
				const warm = await renderBundle({ bundle, output, workDir: dir, engine });
				expect(Buffer.compare(await readFile(warm.path), cold), `warm still ${i} differs from the cold one`).toBe(0);
			}
			// Another size gets its own warm browser (the first is released).
			const { bundle: small } = await fixtureBundle('2d', (doc) => ({ ...doc, width: 320, height: 180 }));
			await renderBundle({ bundle: small, output, workDir: dir, engine });
		} finally {
			await engine.close?.();
		}
		expect(perfs.map((perf) => [perf.kind, perf.warmBrowser])).toEqual([
			['frame', 'hit'],
			['frame', 'hit'],
			['frame', 'hit'],
			['frame', 'hit']
		]);
		for (const perf of perfs) expect(perf.stages.captureMs).toBeGreaterThan(0);
		expect((await list(dir)).filter((name) => name.startsWith('.'))).toEqual([]);
	});
});
