// renderBundle (CF-404) in Node: real SVG and PDF output, the browser steps with a fake engine and a fake FFmpeg,
// limits, typed errors, malicious bundles, and temp-folder cleanup on success, error, abort and timeout.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { frameToMs, packBundle, resolveFrame, scenePosterMs, sha256Hex, writeZip, type CFDocument } from '@canvasforge/core';
import { stillFrame } from '../src/render.js';
import { DEFAULT_RENDER_LIMITS, RenderError, renderBundle, resolveLimits, type RenderBundleInput, type RenderProgress } from '../src/index.js';
import { alive, fakeEngine, fakeFfmpeg, fixtureBundle, list, outlinable2dBundle, tempDir, TINY_PNG } from './helpers.js';

const cleanup: string[] = [];
async function workDir(): Promise<string> {
	const dir = await tempDir();
	cleanup.push(dir);
	return dir;
}
afterEach(async () => {
	await Promise.all(cleanup.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function rejection(promise: Promise<unknown>): Promise<RenderError> {
	const error = await promise.then(
		() => undefined,
		(reason: unknown) => reason
	);
	expect(error).toBeInstanceOf(RenderError);
	return error as RenderError;
}

describe('limits', () => {
	it('has the plan defaults and validates overrides', () => {
		expect(DEFAULT_RENDER_LIMITS).toEqual({
			maxVideoWidth: 1920,
			maxVideoHeight: 1080,
			maxImageWidth: 3840,
			maxImageHeight: 2160,
			maxFps: 30,
			maxDurationMs: 180_000,
			maxBundleBytes: 150 * 1024 * 1024,
			maxWallClockMs: 900_000,
			maxEntries: 2000,
			maxAssetBytes: 100 * 1024 * 1024,
			maxDocumentBytes: 16 * 1024 * 1024,
			maxNodes: 10_000,
			maxKeyframes: 100_000,
			maxTextLength: 1_000_000,
			maxAssets: 2000,
			maxScenes: 2000,
			maxAudioClips: 5000,
			maxAssetSide: 24_576,
			maxAssetPixels: 70_000_000,
			maxFontBytes: 32 * 1024 * 1024,
			maxSourceVideoWidth: 3840,
			maxSourceVideoHeight: 2160,
			maxSourceVideoDurationMs: 1_800_000,
			maxSourceAudioDurationMs: 1_800_000
		});
		expect(resolveLimits({ maxFps: 24 }).maxFps).toBe(24);
		for (const bad of [{ maxFps: 0 }, { maxFps: 2.5 }, { maxDurationMs: Number.NaN }, { nope: 1 } as never]) {
			expect(() => resolveLimits(bad)).toThrow(RenderError);
		}
	});
});

describe('SVG (no browser, RF-12)', () => {
	it('draws a scene of the Studio demo with text as outlines at its poster time, under the 50 ms page target warm', async () => {
		const dir = await workDir();
		const { doc, bundle } = await fixtureBundle('studio');
		const stages: RenderProgress['stage'][] = [];
		const result = await renderBundle({ bundle, output: { kind: 'svg', sceneId: 'data' }, workDir: dir, onProgress: (p) => stages.push(p.stage) });
		expect(result.mime).toBe('image/svg+xml');
		const svg = await readFile(result.path, 'utf8');
		expect(svg.startsWith('<svg')).toBe(true);
		expect(svg).toContain('<path');
		expect(svg).not.toContain('<text');
		expect(result.bytes).toBe(Buffer.byteLength(svg));
		expect(stages[0]).toBe('unpack');
		expect(stages.at(-1)).toBe('done');
		// The poster frame (the grown chart), not the empty first frame.
		expect(scenePosterMs(doc, 'data')).toBeGreaterThan(0);
		const start = await renderBundle({ bundle, output: { kind: 'svg', sceneId: 'data', atMs: 0 }, workDir: dir });
		expect(await readFile(start.path, 'utf8')).not.toBe(svg);
		// Warm timing of the SVG step alone is reported by the bench below; here the whole call must stay small.
		const t0 = performance.now();
		await renderBundle({ bundle, output: { kind: 'svg', sceneId: 'cover' }, workDir: dir });
		expect(performance.now() - t0).toBeLessThan(2000);
		// Only the outputs are left: the temp project folders are gone.
		expect((await list(dir)).every((name) => name.endsWith('.svg'))).toBe(true);
	});

	it('page time bench: a warm 1280 x 720 page with outlined text', async () => {
		const dir = await workDir();
		const { bundle } = await fixtureBundle('studio');
		await renderBundle({ bundle, output: { kind: 'svg', sceneId: 'cover' }, workDir: dir });
		const total: number[] = [];
		const page: number[] = [];
		for (let i = 0; i < 5; i++) {
			let svgStart = 0;
			let svgEnd = 0;
			const t0 = performance.now();
			await renderBundle({
				bundle,
				output: { kind: 'svg', sceneId: 'cover' },
				workDir: dir,
				onProgress: (p) => {
					if (p.stage === 'svg' && p.fraction === 0) svgStart = performance.now();
					if (p.stage === 'svg' && p.fraction === 1) svgEnd = performance.now();
				}
			});
			total.push(performance.now() - t0);
			page.push(svgEnd - svgStart);
		}
		const median = (values: number[]): number => [...values].sort((a, b) => a - b)[2]!;
		console.info(`render-server SVG: page step (fonts + toSVG) median ${median(page).toFixed(1)} ms, whole call (unpack, hashes, write) ${median(total).toFixed(1)} ms`);
		// The plan target is < 50 ms per page; these bounds leave room for a loaded shared machine.
		expect(median(page)).toBeLessThan(250);
		expect(median(total)).toBeLessThan(500);
	});

	it('rejects text whose font cannot be outlined (WOFF2 only) with missing_fonts', async () => {
		const { bundle } = await fixtureBundle('2d');
		const error = await rejection(renderBundle({ bundle, output: { kind: 'svg' }, workDir: await workDir() }));
		expect(error.code).toBe('missing_fonts');
		expect(error.families).toEqual(['Inter']);
	});

	it('draws the 2d fixture once its font is WOFF, and reports unknown scenes and bad times', async () => {
		const dir = await workDir();
		const { bundle } = await outlinable2dBundle();
		const result = await renderBundle({ bundle, output: { kind: 'svg', sceneId: 's2' }, workDir: dir });
		expect(await readFile(result.path, 'utf8')).toContain('viewBox="0 0 640 360"');
		expect((await rejection(renderBundle({ bundle, output: { kind: 'svg', sceneId: 'nope' }, workDir: dir }))).code).toBe('unknown_scene');
		expect((await rejection(renderBundle({ bundle, output: { kind: 'svg', sceneId: 's1', atMs: 1400 }, workDir: dir }))).code).toBe('invalid_options');
	});
});

describe('PDF (exporter-pdf in Node with linkedom, RF-12)', () => {
	it('writes one page per scene of the Studio demo', async () => {
		const dir = await workDir();
		const { doc, bundle } = await fixtureBundle('studio');
		const result = await renderBundle({ bundle, output: { kind: 'pdf' }, workDir: dir });
		expect(result.mime).toBe('application/pdf');
		const pdf = await readFile(result.path);
		expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
		const pages = pdf.toString('latin1').match(/\/Type \/Page[^s]/g) ?? [];
		expect(pages).toHaveLength(doc.scenes.length);
		// Filters, video and 3D need a browser rasterizer, which the Node path does not have: reported, not fatal.
		expect(result.warnings.some((warning) => warning.source === 'pdf')).toBe(true);
		const two = await renderBundle({ bundle, output: { kind: 'pdf', sceneIds: ['data', 'cover'] }, workDir: dir });
		expect((await readFile(two.path)).toString('latin1').match(/\/Type \/Page[^s]/g)).toHaveLength(2);
		expect((await rejection(renderBundle({ bundle, output: { kind: 'pdf', sceneIds: ['nope'] }, workDir: dir }))).code).toBe('unknown_scene');
	});

	it('maps missing outlines to missing_fonts', async () => {
		const { bundle } = await fixtureBundle('2d');
		const error = await rejection(renderBundle({ bundle, output: { kind: 'pdf' }, workDir: await workDir() }));
		expect(error.code).toBe('missing_fonts');
		expect(error.families).toEqual(['Inter']);
	});
});

describe('options and limits', () => {
	it('rejects malformed options with invalid_options', async () => {
		const dir = await workDir();
		const { bundle } = await fixtureBundle('2d');
		const outputs: unknown[] = [
			undefined,
			{ kind: 'gif' },
			{ kind: 'video', format: 'mov' },
			{ kind: 'video', format: 'mp4', fps: 29 },
			{ kind: 'video', format: 'mp4', quality: 'max' },
			{ kind: 'image', format: 'webp' },
			{ kind: 'image', format: 'png', scale: 0 },
			{ kind: 'image', format: 'png', atMs: -1 },
			{ kind: 'svg', sceneId: '' },
			{ kind: 'pdf', sceneIds: [] }
		];
		for (const output of outputs) {
			const error = await rejection(renderBundle({ bundle, output, workDir: dir } as RenderBundleInput));
			expect(error.code, JSON.stringify(output)).toBe('invalid_options');
		}
		expect((await rejection(renderBundle({ bundle, output: { kind: 'svg' }, workDir: '' }))).code).toBe('invalid_options');
		expect((await rejection(renderBundle({ bundle, output: { kind: 'svg' }, variables: { a: 1 } as never, workDir: dir }))).code).toBe('invalid_options');
		expect(await list(dir)).toEqual([]);
	});

	it('enforces the size, fps, duration, bundle and image limits with limit_exceeded', async () => {
		const dir = await workDir();
		const engine = fakeEngine();
		const ff = await fakeFfmpeg();
		cleanup.push(ff.dir);
		const big = await fixtureBundle('2d', (doc) => ({ ...doc, width: 2560, height: 1440 }));
		const huge = await fixtureBundle('2d', (doc) => ({ ...doc, width: 8192, height: 4608 }));
		const cases: [Partial<RenderBundleInput>, string][] = [
			[{ bundle: big.bundle, output: { kind: 'video', format: 'mp4' } }, 'maxVideoWidth'],
			[{ output: { kind: 'video', format: 'mp4', fps: 60 } }, 'maxFps'],
			[{ output: { kind: 'video', format: 'mp4' }, limits: { maxDurationMs: 3000 } }, 'maxDurationMs'],
			[{ output: { kind: 'svg' }, limits: { maxBundleBytes: 1024 } }, 'maxBundleBytes'],
			[{ output: { kind: 'image', format: 'png', scale: 7 } }, 'maxImageWidth'],
			// Chrome draws the frame at the document size before FFmpeg scales it down: that size counts too.
			[{ bundle: huge.bundle, output: { kind: 'image', format: 'png', scale: 0.25 } }, 'maxImageWidth']
		];
		const { bundle } = await fixtureBundle('2d');
		for (const [input, limit] of cases) {
			const error = await rejection(renderBundle({ bundle, workDir: dir, engine, ...input } as RenderBundleInput));
			expect(error.code, limit).toBe('limit_exceeded');
			expect(error.limit).toBe(limit);
		}
		// A portrait 1080 x 1920 video fits the 1920 x 1080 limit; a 60 fps document renders at 30 by default.
		const portrait = await fixtureBundle('2d', (doc) => ({ ...doc, width: 1080, height: 1920, fps: 60 }));
		await renderBundle({ bundle: portrait.bundle, output: { kind: 'video', format: 'mp4' }, workDir: dir, engine });
		expect(engine.videos.at(-1)?.fps).toBe(30);
		expect(engine.frames).toHaveLength(0);
		// A document within the image limit may still be scaled down.
		await renderBundle({ bundle: big.bundle, output: { kind: 'image', format: 'png', scale: 0.5 }, workDir: dir, engine, ffmpeg: ff });
		expect(engine.frames).toHaveLength(1);
		expect((await list(dir)).filter((name) => name.startsWith('.'))).toEqual([]);
	});

	it('reads a bundle from a path, and refuses one over the limit before reading it', async () => {
		const dir = await workDir();
		const { bundle } = await outlinable2dBundle();
		const path = join(dir, 'in.cfz');
		await writeFile(path, bundle);
		const result = await renderBundle({ bundle: path, output: { kind: 'svg' }, workDir: dir });
		expect(result.bytes).toBeGreaterThan(0);
		const error = await rejection(renderBundle({ bundle: path, output: { kind: 'svg' }, workDir: dir, limits: { maxBundleBytes: 100 } }));
		expect(error.limit).toBe('maxBundleBytes');
	});

	it('applies template variables, and rejects values that do not fit', async () => {
		const dir = await workDir();
		const { bundle } = await outlinable2dBundle((doc) => ({
			...doc,
			variables: { headline: { type: 'text', default: 'Hello' } },
			scenes: doc.scenes.map((scene, index) =>
				index === 0 ? { ...scene, layers: scene.layers.map((layer) => ({ ...layer, children: layer.children.map((node) => (node.type === 'text' ? { ...node, text: '{{headline}}' } : node)) })) } : scene
			)
		}));
		const plain = await readFile((await renderBundle({ bundle, output: { kind: 'svg', sceneId: 's1', atMs: 0 }, workDir: dir })).path, 'utf8');
		const filled = await readFile((await renderBundle({ bundle, output: { kind: 'svg', sceneId: 's1', atMs: 0 }, variables: { headline: 'Different words' }, workDir: dir })).path, 'utf8');
		expect(filled).not.toBe(plain);
		const error = await rejection(renderBundle({ bundle, output: { kind: 'svg' }, variables: { headline: 'x'.repeat(20_001) }, workDir: dir }));
		expect(error.code).toBe('invalid_variables');
	});
});

describe('malicious bundles (the first CF-404 cases; the full suite is security.test.ts)', () => {
	const docWithSrc = (src: string): CFDocument => {
		const base: CFDocument = {
			schemaVersion: '1.0',
			id: 'evil',
			title: 'Evil',
			width: 64,
			height: 64,
			fps: 30,
			background: '#000000',
			fonts: [],
			assets: { pic: { id: 'pic', kind: 'image', src, mime: 'image/png' } },
			variables: {},
			audioTracks: [],
			scenes: [{ id: 's', name: 's', durationMs: 1000, layers: [{ id: 'l', name: 'l', visible: true, locked: false, opacity: 1, children: [] }] }]
		};
		return base;
	};

	it('rejects a remote URL in the document before any browser or FFmpeg step', async () => {
		const dir = await workDir();
		const engine = fakeEngine();
		const bundle = writeZip([{ path: 'document.json', data: JSON.stringify(docWithSrc('https://example.com/x.png')) }]);
		const error = await rejection(renderBundle({ bundle, output: { kind: 'video', format: 'mp4' }, workDir: dir, engine }));
		expect(error.code).toBe('bundle_rejected');
		expect(error.bundleCode).toBe('not_self_contained');
		expect(engine.videos).toHaveLength(0);
	});

	it('rejects path traversal and unexpected entries', async () => {
		const dir = await workDir();
		const doc = JSON.stringify(docWithSrc('asset:assets/a.png'));
		const traversal = zipSync({ 'document.json': strToU8(doc), '../evil.png': TINY_PNG }, { level: 0 });
		expect((await rejection(renderBundle({ bundle: traversal, output: { kind: 'svg' }, workDir: dir }))).bundleCode).toBe('bad_path');
		const extra = zipSync({ 'document.json': strToU8(doc), 'assets/a.png': TINY_PNG, 'index.html': strToU8('<script></script>') }, { level: 0 });
		expect((await rejection(renderBundle({ bundle: extra, output: { kind: 'svg' }, workDir: dir }))).bundleCode).toBe('unexpected_entry');
		expect((await rejection(renderBundle({ bundle: new Uint8Array([1, 2, 3]), output: { kind: 'svg' }, workDir: dir }))).bundleCode).toBe('bad_zip');
		expect(await list(dir)).toEqual([]);
	});

	it('rejects a bundle whose entries expand past the limit (declared sizes, before inflating)', async () => {
		const dir = await workDir();
		const doc = docWithSrc('asset:assets/a.png');
		const bundle = await packBundle(doc, async () => {
			const png = new Uint8Array(4096);
			png.set(TINY_PNG);
			return png;
		});
		const error = await rejection(renderBundle({ bundle, output: { kind: 'svg' }, workDir: dir, limits: { maxBundleBytes: bundle.length - 1 } }));
		expect(error.code).toBe('limit_exceeded');
		const zeros = new Uint8Array(200_000);
		const name = `assets/${await sha256Hex(zeros)}.png`;
		const zipped = zipSync({ 'document.json': strToU8(JSON.stringify(docWithSrc(`asset:${name}`))), [name]: zeros }, { level: 9 });
		expect(zipped.length).toBeLessThan(10_000);
		const bomb = await rejection(renderBundle({ bundle: zipped, output: { kind: 'svg' }, workDir: dir, limits: { maxBundleBytes: 100_000 } }));
		expect(bomb.code).toBe('limit_exceeded');
		expect(bomb.bundleCode).toBe('too_large');
	});

	it('rejects a template value that names a URL instead of a bundle asset', async () => {
		const dir = await workDir();
		const doc = docWithSrc('asset:assets/a.png');
		const withVar: CFDocument = {
			...doc,
			variables: { photo: { type: 'image', default: 'pic' } },
			scenes: [
				{
					...doc.scenes[0]!,
					layers: [
						{
							...doc.scenes[0]!.layers[0]!,
							children: [
								{
									id: 'img',
									type: 'image',
									visible: true,
									locked: false,
									transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
									opacity: 1,
									assetId: { var: 'photo' },
									width: 64,
									height: 64,
									fit: 'fill'
								}
							]
						}
					]
				}
			]
		};
		const bundle = await packBundle(withVar, async () => TINY_PNG);
		const error = await rejection(renderBundle({ bundle, output: { kind: 'svg' }, variables: { photo: 'https://example.com/x.png' }, workDir: dir }));
		expect(error.code).toBe('invalid_variables');
	});
});

describe('video and image steps (fake engine, fake FFmpeg)', () => {
	it('transcodes video assets to WebM at the output fps with a 1 s GOP and hands the engine a mode 1 project', async () => {
		const dir = await workDir();
		const ff = await fakeFfmpeg({ probe: { video: true, audio: false, durationS: 3 } });
		cleanup.push(ff.dir);
		const engine = fakeEngine();
		const { doc, bundle } = await fixtureBundle('media');
		const stages = new Set<string>();
		const result = await renderBundle({ bundle, output: { kind: 'video', format: 'mp4', quality: 'draft' }, workDir: dir, engine, ffmpeg: ff, onProgress: (p) => stages.add(p.stage) });
		expect(result.mime).toBe('video/mp4');
		expect(await readFile(result.path, 'utf8')).toBe('FAKE-mp4');
		expect([...stages]).toEqual(['unpack', 'transcode', 'export', 'render', 'done']);
		const job = engine.videos[0]!;
		expect(job).toMatchObject({ format: 'mp4', fps: 30, quality: 'draft' });
		const project = JSON.parse(new TextDecoder().decode(job.files.get('document.json')!)) as CFDocument;
		const video = project.assets['clip-video']!;
		expect(video.mime).toBe('video/webm');
		// The fake probe finds no sound although the fixture declares it; the probe decides.
		expect(video.hasAudio).toBe(false);
		const file = job.files.get(video.src.slice('asset:'.length))!;
		expect(new TextDecoder().decode(file)).toMatch(/^FAKE:webm:\d+$/);
		const args = (await readFile(ff.log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as string[]);
		expect(args).toHaveLength(1);
		const transcode = args[0]!;
		for (const [flag, value] of [['-c:v', 'libvpx-vp9'], ['-r', '30'], ['-fps_mode', 'cfr'], ['-g', '30'], ['-keyint_min', '30'], ['-pix_fmt', 'yuv420p']]) {
			expect(transcode[transcode.lastIndexOf(flag!) + 1], flag).toBe(value);
		}
		// Output format last; the input is read only through the file protocol with the demuxer of its verified type.
		expect(transcode.slice(-3, -1)).toEqual(['-f', 'webm']);
		expect(transcode.slice(3, transcode.indexOf('-i'))).toEqual(['-protocol_whitelist', 'file', '-f', 'matroska']);
		expect(transcode).toContain('-an');
		expect(job.files.has('index.html')).toBe(true);
		expect(job.files.has('runtime/canvasforge-runtime.js')).toBe(true);
		expect(doc.scenes).toHaveLength(2);
		expect((await list(dir)).filter((name) => name.startsWith('.'))).toEqual([]);
	});

	it('keeps sound and alpha when the source has them', async () => {
		const ff = await fakeFfmpeg({ probe: { video: true, audio: true, alpha: true } });
		cleanup.push(ff.dir);
		const engine = fakeEngine();
		const { bundle } = await fixtureBundle('media');
		await renderBundle({ bundle, output: { kind: 'video', format: 'webm', fps: 25 }, workDir: await workDir(), engine, ffmpeg: ff });
		const transcode = JSON.parse((await readFile(ff.log, 'utf8')).trim()) as string[];
		expect(transcode.slice(0, 11)).toEqual(['-hide_banner', '-nostdin', '-y', '-protocol_whitelist', 'file', '-f', 'matroska', '-c:v', 'libvpx-vp9', '-i', transcode[10]]);
		expect(transcode[transcode.indexOf('-pix_fmt') + 1]).toBe('yuva420p');
		expect(transcode[transcode.indexOf('-c:a') + 1]).toBe('libopus');
		expect(transcode[transcode.indexOf('-r') + 1]).toBe('25');
		const project = JSON.parse(new TextDecoder().decode(engine.videos[0]!.files.get('document.json')!)) as CFDocument;
		expect(project.assets['clip-video']!.hasAudio).toBe(true);
		expect(engine.videos[0]!.format).toBe('webm');
	});

	it('decodes alpha sources with the libvpx decoder of their own codec, and other alpha codecs natively', async () => {
		const cases: [{ codec: string; pixFmt: string; tags?: Record<string, string> }, string | undefined][] = [
			// WebM keeps VP8 / VP9 alpha in a side plane (ALPHA_MODE=1 on a yuv420p stream), which only libvpx decodes.
			[{ codec: 'vp8', pixFmt: 'yuv420p', tags: { ALPHA_MODE: '1' } }, 'libvpx'],
			[{ codec: 'vp9', pixFmt: 'yuv420p', tags: { alpha_mode: '1' } }, 'libvpx-vp9'],
			[{ codec: 'prores', pixFmt: 'yuva444p10le' }, undefined],
			[{ codec: 'png', pixFmt: 'rgba' }, undefined]
		];
		for (const [probe, decoder] of cases) {
			const ff = await fakeFfmpeg({ probe: { video: true, audio: false, ...probe } });
			cleanup.push(ff.dir);
			const { bundle } = await fixtureBundle('media');
			await renderBundle({ bundle, output: { kind: 'video', format: 'webm' }, workDir: await workDir(), engine: fakeEngine(), ffmpeg: ff });
			const transcode = JSON.parse((await readFile(ff.log, 'utf8')).trim()) as string[];
			const beforeInput = transcode.slice(0, transcode.indexOf('-i'));
			expect(beforeInput, probe.codec).toEqual(['-hide_banner', '-nostdin', '-y', '-protocol_whitelist', 'file', '-f', 'matroska', ...(decoder ? ['-c:v', decoder] : [])]);
			expect(transcode[transcode.indexOf('-pix_fmt') + 1], probe.codec).toBe('yuva420p');
		}
	});

	it('reports a failing transcode as transcode_failed and a missing FFmpeg likewise', async () => {
		const dir = await workDir();
		const ff = await fakeFfmpeg({ failWith: 1 });
		cleanup.push(ff.dir);
		const { bundle } = await fixtureBundle('media');
		const error = await rejection(renderBundle({ bundle, output: { kind: 'video', format: 'mp4' }, workDir: dir, engine: fakeEngine(), ffmpeg: ff }));
		expect(error.code).toBe('transcode_failed');
		// FFmpeg's own words (binary, paths, stderr) stay in the cause, for the server log.
		expect(error.message).toBe('video asset clip-video could not be transcoded');
		expect((error.cause as { stderr?: string }).stderr).toContain('fake ffmpeg: refusing');
		const missing = await rejection(renderBundle({ bundle, output: { kind: 'video', format: 'mp4' }, workDir: dir, engine: fakeEngine(), ffmpeg: { ffmpegPath: join(dir, 'none'), ffprobePath: join(dir, 'none') } }));
		expect(missing.code).toBe('transcode_failed');
		expect(await list(dir)).toEqual([]);
	});

	it('renders a still at the scene poster frame by default, silent, and converts JPEG and scaled stills with FFmpeg', async () => {
		const dir = await workDir();
		const ff = await fakeFfmpeg();
		cleanup.push(ff.dir);
		const engine = fakeEngine();
		const { doc, bundle } = await fixtureBundle('media');
		const png = await renderBundle({ bundle, output: { kind: 'image', format: 'png', sceneId: 'm2' }, workDir: dir, engine, ffmpeg: ff });
		expect(new Uint8Array(await readFile(png.path))).toEqual(TINY_PNG);
		const poster = scenePosterMs(doc, 'm2');
		expect(engine.frames[0]!.frame).toBe(Math.round(((3000 + poster) * 30) / 1000));
		expect(engine.frames[0]!.fps).toBe(30);
		const index = new TextDecoder().decode(engine.frames[0]!.files.get('index.html')!);
		expect(index).not.toContain('<audio');
		await renderBundle({ bundle, output: { kind: 'image', format: 'png', sceneId: 'm1', atMs: 500 }, workDir: dir, engine, ffmpeg: ff });
		expect(engine.frames[1]!.frame).toBe(15);
		const jpeg = await renderBundle({ bundle, output: { kind: 'image', format: 'jpeg', scale: 2 }, workDir: dir, engine, ffmpeg: ff });
		expect(jpeg.mime).toBe('image/jpeg');
		expect(jpeg.path.endsWith('.jpg')).toBe(true);
		const calls = (await readFile(ff.log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as string[]);
		const convert = calls.at(-1)!;
		expect(convert).toContain('scale=1280:720:flags=lanczos');
		expect(convert[convert.indexOf('-c:v') + 1]).toBe('mjpeg');
		// The still conversion reads its input through the same guard as every other FFmpeg call.
		expect(convert.slice(convert.indexOf('-protocol_whitelist'), convert.indexOf('-i'))).toEqual(['-protocol_whitelist', 'file']);
	});

	it('draws a still inside its scene when the scene starts between two frames', async () => {
		const dir = await workDir();
		const engine = fakeEngine();
		// 30 fps, scene s1 1410 ms: s2 starts at 1410 ms, between frame 42 (1400 ms, still s1) and frame 43 (1433 ms).
		const { doc, bundle } = await fixtureBundle('2d', (base) => ({ ...base, scenes: base.scenes.map((scene) => (scene.id === 's1' ? { ...scene, durationMs: 1410 } : scene)) }));
		for (const atMs of [0, 5]) {
			await renderBundle({ bundle, output: { kind: 'image', format: 'png', sceneId: 's2', atMs }, workDir: dir, engine });
			const frame = engine.frames.at(-1)!.frame;
			expect(frame, `atMs ${atMs}`).toBe(43);
			expect(doc.scenes[resolveFrame(doc, frameToMs(frame, 30)).sceneIndex]!.id).toBe('s2');
		}
		// The last frame of s1 likewise stays in s1.
		await renderBundle({ bundle, output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 1409 }, workDir: dir, engine });
		expect(doc.scenes[resolveFrame(doc, frameToMs(engine.frames.at(-1)!.frame, 30)).sceneIndex]!.id).toBe('s1');
	});

	it('clamps still frames to the frame times of the scene, including rounding at its end', () => {
		// 24 fps: frame 1 is drawn at round(41.67) = 42 ms, which is the start of the next scene when this one ends at 42 ms.
		expect(stillFrame(0, 42, 41, 24)).toBe(0);
		expect(stillFrame(42, 1000, 0, 24)).toBe(1);
		expect(stillFrame(1010, 2010, 0, 30)).toBe(31);
		expect(stillFrame(0, 1000, 500, 30)).toBe(15);
		expect(() => stillFrame(10, 20, 0, 30)).toThrow(RenderError);
	});

	it('maps an engine failure to render_failed and leaves no output or temp folder', async () => {
		const dir = await workDir();
		const { bundle } = await fixtureBundle('2d');
		const error = await rejection(renderBundle({ bundle, output: { kind: 'video', format: 'mp4' }, workDir: dir, engine: fakeEngine({ fail: new Error('chrome crashed') }) }));
		expect(error.code).toBe('render_failed');
		expect(error.message).toBe('the render failed');
		expect((error.cause as Error).message).toBe('chrome crashed');
		expect(await list(dir)).toEqual([]);
	});

	it('maps a document font missing from the bundle to missing_fonts', async () => {
		const { bundle } = await fixtureBundle('2d', (doc) => ({ ...doc, fonts: [] }));
		const error = await rejection(renderBundle({ bundle, output: { kind: 'video', format: 'mp4' }, workDir: await workDir(), engine: fakeEngine() }));
		expect(error.code).toBe('missing_fonts');
		expect(error.families).toEqual(['Inter']);
	});
});

describe('abort, timeout and cleanup', () => {
	it('kills a running FFmpeg on abort, rejects with aborted and deletes the temp folder', async () => {
		const dir = await workDir();
		const ff = await fakeFfmpeg({ sleepMs: 60_000 });
		cleanup.push(ff.dir);
		const { bundle } = await fixtureBundle('media');
		const controller = new AbortController();
		const pending = renderBundle({ bundle, output: { kind: 'video', format: 'mp4' }, workDir: dir, engine: fakeEngine(), ffmpeg: ff, signal: controller.signal });
		let pid = 0;
		for (let i = 0; i < 200 && pid === 0; i++) {
			await sleep(25);
			pid = Number(await readFile(ff.pidFile, 'utf8').catch(() => '0'));
		}
		expect(pid).toBeGreaterThan(0);
		expect(alive(pid)).toBe(true);
		controller.abort(new Error('stop'));
		const error = await rejection(pending);
		expect(error.code).toBe('aborted');
		expect(alive(pid)).toBe(false);
		expect(await list(dir)).toEqual([]);
	});

	it('aborts the engine and reports timeout when the wall clock runs out', async () => {
		const dir = await workDir();
		const { bundle } = await fixtureBundle('2d');
		const error = await rejection(renderBundle({ bundle, output: { kind: 'video', format: 'mp4' }, workDir: dir, engine: fakeEngine({ delayMs: 30_000 }), limits: { maxWallClockMs: 300 } }));
		expect(error.code).toBe('timeout');
		expect(error.limit).toBe('maxWallClockMs');
		expect(await list(dir)).toEqual([]);
	});

	it('rejects at once for an already aborted signal', async () => {
		const dir = await workDir();
		const { bundle } = await fixtureBundle('2d');
		const error = await rejection(renderBundle({ bundle, output: { kind: 'svg' }, workDir: dir, signal: AbortSignal.abort() }));
		expect(error.code).toBe('aborted');
		expect(await list(dir)).toEqual([]);
	});
});
