/**
 * CF-401 mode 1 export, in Node: project files, the composition contract (`index.html`
 * attributes, durations, one `<audio>` per CF-304 audio event with HyperFrames' media attributes),
 * content-addressed asset files, font and asset checks, zip determinism, and HyperFrames' own
 * static validator (`validateHyperframeHtmlContract` of the pinned `@hyperframes/core`).
 */
import { validateHyperframeHtmlContract } from '@hyperframes/core/compiler';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { audioGainAt, audioGainPoints, parseDocument, resolveAudioSchedule, type AudioEvent, type CFDocument } from '@canvasforge/core';
import {
	HYPERFRAMES_MAX_GAIN,
	HYPERFRAMES_MAX_LANE_POINTS,
	HyperFramesExportError,
	type HyperFramesExportWarning,
	audioElements,
	compositionId,
	exportFrameSourceProject,
	gainLane,
	loadRuntime,
	referencedAssetIds,
	toZip,
	usedFontFamilies,
	type HyperFramesProject
} from '../src/index.js';
import { FONT_ASSET, MEDIA_MUSIC_ASSET, MEDIA_VIDEO_ASSET, MEDIA_VOICE_ASSET, fixture2d, fixtureMedia, rect, scene, text } from './fixtures.js';
import { interFont, nodeFixtures, tableLoader } from './node-assets.js';

const font = interFont('inter-latin-700-normal.woff2');
const video = new Uint8Array([1, 2, 3, 4, 5]);
const music = new Uint8Array([9, 8, 7]);
const voice = new Uint8Array([6, 6, 6, 6]);
const mediaLoader = () => tableLoader({ [FONT_ASSET]: font, [MEDIA_VIDEO_ASSET]: video, [MEDIA_MUSIC_ASSET]: music, [MEDIA_VOICE_ASSET]: voice });
const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

/** Attributes of every `<tag …>` in `html`, in order. */
function tags(html: string, tag: string): Record<string, string>[] {
	const out: Record<string, string>[] = [];
	for (const match of html.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, 'gu'))) {
		const attrs: Record<string, string> = {};
		for (const attr of match[1]!.matchAll(/([a-z-]+)(?:="([^"]*)")?/gu)) attrs[attr[1]!] = (attr[2] ?? '').replace(/&quot;/gu, '"').replace(/&amp;/gu, '&');
		out.push(attrs);
	}
	return out;
}

const scratch = mkdtempSync(join(tmpdir(), 'cf-hf-test-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function writeProject(project: HyperFramesProject, name: string): string {
	const dir = join(scratch, name);
	for (const [path, content] of project) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), content);
	}
	return dir;
}

describe('exportFrameSourceProject: files', () => {
	it('writes index.html, document.json, the runtime and content-addressed assets', async () => {
		const project = await exportFrameSourceProject(fixture2d(), { assets: tableLoader({ [FONT_ASSET]: font }) });
		const fontPath = `assets/${sha(font)}.woff2`;
		expect([...project.keys()]).toEqual(['index.html', 'document.json', 'runtime/canvasforge-runtime.js', 'runtime/LICENSES.txt', fontPath]);
		expect(project.get(fontPath)).toEqual(font);
		const runtime = await loadRuntime('2d');
		expect(project.get('runtime/canvasforge-runtime.js')).toBe(runtime.source);
		expect(runtime.sha256).toBe(sha(runtime.source));
		const written = JSON.parse(project.get('document.json') as string) as CFDocument;
		expect(parseDocument(written).ok).toBe(true);
		expect(written.assets[FONT_ASSET]).toMatchObject({ src: `asset:${fontPath}`, sha256: sha(font), bytes: font.length });
	});

	it('ships the licences of everything the runtime bundles (minifying drops their comments)', async () => {
		for (const variant of ['2d', '3d'] as const) {
			const runtime = await loadRuntime(variant);
			expect(runtime.source.startsWith('/*! CanvasForge HyperFrames runtime')).toBe(true);
			expect(runtime.source.slice(0, 2000)).toContain('./LICENSES.txt');
			const licenses = runtime.licenses!;
			expect(licenses).toContain('==== CanvasForge (MIT) ====');
			// Packages the bundle really contains, with their licence texts (MIT, ISC, BSD-3-Clause, MPL-2.0).
			for (const name of ['pixi.js', 'pixi-filters', 'earcut', 'tiny-lru', 'eventemitter3', 'ismobilejs', 'parse-svg-path', 'zod', 'colord', 'mediabunny']) {
				expect(licenses, `${variant}: ${name}`).toMatch(new RegExp(`==== ${name.replace('.', '\\.')}@[^ ]+ \\(`, 'u'));
			}
			expect(licenses).toContain('Mozilla Public License');
			expect(licenses).not.toMatch(/==== fflate@/u);
			if (variant === '3d') {
				expect(licenses).toMatch(/==== three@[^ ]+ \(MIT\) ====\nThe MIT License\n\nCopyright © 2010-\d+ three\.js authors/u);
				expect(licenses).toContain('meshoptimizer');
			} else expect(licenses).not.toMatch(/==== three@/u);
		}
		const project = await exportFrameSourceProject(fixture2d(), { assets: tableLoader({ [FONT_ASSET]: font }) });
		expect(project.get('runtime/LICENSES.txt')).toBe((await loadRuntime('2d')).licenses);
	});

	it('keeps only used fonts and assets, shares one file per content and decodes data: sources', async () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="red"/></svg>';
		const doc: CFDocument = {
			...fixture2d(),
			fonts: [...fixture2d().fonts, { family: 'Unused', weight: 400, style: 'normal', assetId: 'unused-font' }],
			assets: {
				...fixture2d().assets,
				'unused-font': { id: 'unused-font', kind: 'font', src: 'asset:unused.woff2', mime: 'font/woff2' },
				orphan: { id: 'orphan', kind: 'image', src: 'asset:orphan.png', mime: 'image/png' },
				'icon-a': { id: 'icon-a', kind: 'svg', src: `data:image/svg+xml,${encodeURIComponent(svg)}`, mime: 'image/svg+xml' },
				'icon-b': { id: 'icon-b', kind: 'svg', src: `data:image/svg+xml,${encodeURIComponent(svg)}`, mime: 'image/svg+xml' }
			}
		};
		const svgNode = (id: string, assetId: string) => ({ ...rect(id, 0, 0, 40, 40, '#000000'), type: 'svg' as const, assetId, mode: 'texture' as const });
		const { shape: _shape, fill: _fill, cornerRadius: _r, ...a } = svgNode('svg-a', 'icon-a');
		const { shape: _s2, fill: _f2, cornerRadius: _r2, ...b } = svgNode('svg-b', 'icon-b');
		doc.scenes[0]!.layers[0]!.children.push(a as never, b as never);
		const loader = tableLoader({ [FONT_ASSET]: font });
		const project = await exportFrameSourceProject(doc, { assets: loader });
		expect(loader.calls).toEqual([FONT_ASSET]);
		const svgPath = `assets/${sha(svg)}.svg`;
		expect([...project.keys()].filter((path) => path.startsWith('assets/'))).toEqual([svgPath, `assets/${sha(font)}.woff2`].sort());
		const written = JSON.parse(project.get('document.json') as string) as CFDocument;
		expect(Object.keys(written.assets).sort()).toEqual([FONT_ASSET, 'icon-a', 'icon-b'].sort());
		expect(written.fonts.map((entry) => entry.family)).toEqual(['Inter']);
		expect(written.assets['icon-a']!.src).toBe(`asset:${svgPath}`);
		expect(written.assets['icon-b']!.src).toBe(`asset:${svgPath}`);
	});

	it('lists used families and referenced assets', () => {
		expect(usedFontFamilies(fixture2d())).toEqual(['Inter']);
		const media = fixtureMedia();
		expect(referencedAssetIds(media, media.fonts)).toEqual([FONT_ASSET, MEDIA_VIDEO_ASSET, MEDIA_MUSIC_ASSET, MEDIA_VOICE_ASSET].sort());
	});

	it('gives the same files for the same input and a byte-identical zip', async () => {
		const first = toZip(await exportFrameSourceProject(fixtureMedia(), { assets: mediaLoader() }));
		const second = toZip(await exportFrameSourceProject(fixtureMedia(), { assets: mediaLoader() }));
		expect(sha(second)).toBe(sha(first));
		const entries = unzipSync(first);
		expect(Object.keys(entries)).toEqual(Object.keys(entries).sort());
		expect(Object.keys(entries)).toContain('index.html');
		expect(strFromU8(entries['index.html']!)).toContain('data-composition-id="cf-fixture-media"');
		// Fixed entry times: the DOS date of 2026-01-01 00:00 in every local header.
		const view = new DataView(first.buffer, first.byteOffset);
		expect(view.getUint32(0, true)).toBe(0x04034b50);
		expect(view.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (1 << 5) | 1);
		expect(view.getUint16(10, true)).toBe(0);
	});
});

describe('exportFrameSourceProject: composition contract (RF-13, mode 1)', () => {
	it('writes the root, the canvas clip and the frame-source script', async () => {
		const project = await exportFrameSourceProject(fixture2d(), { assets: tableLoader({ [FONT_ASSET]: font }) });
		const html = project.get('index.html') as string;
		const [root] = tags(html, 'div');
		expect(root).toMatchObject({
			id: 'cf-root',
			'data-composition-id': 'cf-fixture-2d',
			'data-start': '0',
			'data-duration': '4',
			'data-width': '640',
			'data-height': '360',
			'data-fps': '30',
			'data-no-timeline': ''
		});
		expect(tags(html, 'canvas')).toEqual([{ id: 'cf-canvas', class: 'clip', width: '640', height: '360', 'data-start': '0', 'data-duration': '4' }]);
		expect(tags(html, 'audio')).toEqual([]);
		expect(html).toContain("import { installDeterminismGuard, loadProject } from './runtime/canvasforge-runtime.js'");
		expect(html).toContain('window.__hyperframes.registerFrameSource({');
		expect(html).toContain('await project.renderAt(Math.round(sourceTime * 1000));');
		expect(html).toContain('<title>Fixture 2D</title>');
	});

	it('takes fps from the options and escapes the title and id', async () => {
		const doc = { ...fixture2d(), id: 'a b/<c>', title: 'Tom & "Jerry" <3' };
		const html = (await exportFrameSourceProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }), fps: 60 })).get('index.html') as string;
		expect(html).toContain('<title>Tom &amp; &quot;Jerry&quot; &lt;3</title>');
		expect(tags(html, 'div')[0]).toMatchObject({ 'data-composition-id': 'cf-a-b--c-', 'data-fps': '60' });
		expect(compositionId({ id: '' })).toBe('cf-document');
	});

	it('writes one <audio> per audio event with media start, volume and fades', async () => {
		const doc = fixtureMedia();
		const html = (await exportFrameSourceProject(doc, { assets: mediaLoader() })).get('index.html') as string;
		const audio = tags(html, 'audio');
		const events = resolveAudioSchedule(doc);
		expect(audio.map((element) => element['data-cf-event'])).toEqual(events.map((event) => event.id));
		expect(audio.map((element) => element.id)).toEqual(events.map((_, index) => `cf-audio-${index + 1}`));
		const byEvent = Object.fromEntries(audio.map((element) => [element['data-cf-event'], element]));
		const videoFile = `assets/${sha(video)}.webm`;
		const musicFile = `assets/${sha(music)}.weba`;
		const voiceFile = `assets/${sha(voice)}.weba`;
		// Document track clip: 0 → 5 s, from 1 s into the file, 0.6 with 1 s / 1.5 s fades.
		expect(byEvent['bed/0']).toMatchObject({ src: musicFile, 'data-start': '0', 'data-duration': '5', 'data-media-start': '1', 'data-volume': '0.6', 'data-fade-in': '1', 'data-fade-out': '1.5' });
		// Unmuted looping video (1.5 s file, 2.4 s window from 0.2 s): two passes, each restarting the file. The muted copy is silent.
		expect(byEvent['video-sound']).toMatchObject({ src: videoFile, 'data-start': '0.2', 'data-duration': '1.5', 'data-media-start': '0', 'data-volume': '0.8' });
		expect(byEvent['video-sound#1']).toMatchObject({ src: videoFile, 'data-start': '1.7', 'data-duration': '0.9', 'data-media-start': '0', 'data-volume': '0.8' });
		expect(Object.keys(byEvent).some((id) => id!.startsWith('video-muted'))).toBe(false);
		// Audio node: trims 0.5 → 2.5 s, clip window from 0.5 s, fades 0.3 / 0.5 s.
		expect(byEvent['voice-fades']).toMatchObject({ src: voiceFile, 'data-start': '0.5', 'data-duration': '2', 'data-media-start': '0.5', 'data-volume': '1', 'data-fade-in': '0.3', 'data-fade-out': '0.5' });
		// Keyframed volume: a volume lane in clip seconds instead of a static gain.
		const keyed = byEvent['voice-keyed']!;
		expect(keyed).toMatchObject({ 'data-start': '3', 'data-duration': '2', 'data-media-start': '0' });
		expect(keyed['data-volume']).toBeUndefined();
		const lane = JSON.parse(keyed['data-automation']!) as { version: number; lanes: { target: string; points: { t: number; v: number }[] }[] };
		expect(lane.version).toBe(1);
		expect(lane.lanes[0]!.target).toBe('volume');
		const points = lane.lanes[0]!.points;
		expect(points[0]).toEqual({ t: 0, v: 0.2 });
		expect(points.find((point) => point.t === 1)).toEqual({ t: 1, v: 1.5 });
		expect(points.at(-1)!.t).toBeLessThanOrEqual(2);
	});

	it('warns that sped-up video audio keeps its pitch in HyperFrames, and writes the rate', async () => {
		const quiet: unknown[] = [];
		await exportFrameSourceProject(fixtureMedia(), { assets: mediaLoader(), onWarning: (warning) => quiet.push(warning) });
		expect(quiet).toEqual([]);
		const doc = fixtureMedia();
		const node = doc.scenes[0]!.layers[0]!.children.find((child) => child.id === 'video-sound') as Extract<CFDocument['scenes'][number]['layers'][number]['children'][number], { type: 'video' }>;
		node.playbackRate = 2;
		const warnings: HyperFramesExportWarning[] = [];
		const project = await exportFrameSourceProject(doc, { assets: mediaLoader(), onWarning: (warning) => warnings.push(warning) });
		const sped = tags(project.get('index.html') as string, 'audio').filter((element) => element['data-cf-event']!.startsWith('video-sound'));
		expect(sped.length).toBeGreaterThan(0);
		expect(sped.every((element) => element['data-playback-rate'] === '2')).toBe(true);
		expect(warnings).toEqual([{ code: 'pitch_preserved', message: expect.stringContaining('pitch'), eventIds: sped.map((element) => element['data-cf-event']) }]);
	});

	it('a fade on a looping video uses a lane for later passes, and loud volumes are capped', () => {
		const doc = fixtureMedia();
		const node = doc.scenes[0]!.layers[0]!.children.find((child) => child.id === 'video-sound') as Extract<CFDocument['scenes'][number]['layers'][number]['children'][number], { type: 'video' }>;
		node.fadeInMs = 300;
		node.volume = 4;
		const pathOf = new Map([[MEDIA_VIDEO_ASSET, 'assets/v.webm'], [MEDIA_MUSIC_ASSET, 'assets/m.weba'], [MEDIA_VOICE_ASSET, 'assets/x.weba']]);
		const elements = audioElements(doc, pathOf);
		const first = elements.find((element) => element.eventId === 'video-sound')!;
		const second = elements.find((element) => element.eventId === 'video-sound#1')!;
		// The fade-in starts with the first pass, so that pass keeps static attributes (gain capped at +12 dB).
		expect(first).toMatchObject({ volume: HYPERFRAMES_MAX_GAIN, fadeIn: 0.3, fadeOut: 0 });
		expect(first.lane).toBeUndefined();
		// The later pass lies in the span of the same fade, so its gain is a lane: flat at the cap after the fade.
		expect(second.volume).toBeUndefined();
		expect(second.lane?.length).toBeGreaterThan(0);
		expect(second.lane?.every((point) => point.v === HYPERFRAMES_MAX_GAIN)).toBe(true);
	});

	it('reduces dense lanes to at most 512 points', () => {
		const doc = fixtureMedia();
		const events = resolveAudioSchedule(doc);
		const keyed = events.find((event) => event.id === 'voice-keyed')!;
		const frames = Array.from({ length: 400 }, (_, i) => ({ atMs: i * 5, value: i % 2, easing: 'ease_in_out' as const }));
		const dense = { ...keyed, gain: { ...keyed.gain, volume: { keyframes: frames } } };
		const lane = gainLane(dense);
		expect(lane.length).toBeLessThanOrEqual(HYPERFRAMES_MAX_LANE_POINTS);
		expect(lane[0]!.t).toBe(0);
		expect(lane.at(-1)!.t).toBe(2);
	});

	it('keeps a volume step a step when it reduces a long dense lane', () => {
		const keyed = resolveAudioSchedule(fixtureMedia()).find((event) => event.id === 'voice-keyed')!;
		// 60 s event: an eased ramp over 30 s (many points), a hold, then a 1 ms step down at 45 s.
		const event: AudioEvent = {
			...keyed,
			startMs: 0,
			endMs: 60_000,
			gain: {
				volume: { keyframes: [{ atMs: 0, value: 0.2, easing: 'ease_in_out' }, { atMs: 30_000, value: 1 }, { atMs: 44_999, value: 1 }, { atMs: 45_000, value: 0.1 }] },
				volumeOriginMs: 0,
				spanStartMs: 0,
				spanEndMs: 60_000,
				fadeInMs: 0,
				fadeOutMs: 0
			}
		};
		expect(audioGainPoints(event).length).toBeGreaterThan(HYPERFRAMES_MAX_LANE_POINTS);
		const lane = gainLane(event);
		expect(lane.length).toBeLessThanOrEqual(HYPERFRAMES_MAX_LANE_POINTS);
		// The step stays a 1 ms step (even resampling made it a ~117 ms ramp).
		expect(lane).toContainEqual({ t: 44.999, v: 1 });
		expect(lane).toContainEqual({ t: 45, v: 0.1 });
		const at = (ms: number): number => {
			const t = ms / 1000;
			let k = 0;
			while (k + 1 < lane.length && lane[k + 1]!.t <= t) k++;
			const a = lane[k]!;
			const b = lane[Math.min(k + 1, lane.length - 1)]!;
			return b.t > a.t ? a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t) : a.v;
		};
		let worst = 0;
		for (let ms = 0; ms < 60_000; ms++) worst = Math.max(worst, Math.abs(at(ms) - audioGainAt(event, ms)));
		expect(worst).toBeLessThan(0.01);
	});
});

describe('exportFrameSourceProject: errors', () => {
	it('refuses families without a font face unless fonts is fallback', async () => {
		const doc = fixture2d();
		doc.scenes[0]!.layers[0]!.children.push({ ...text('brand', 'x', 0, 0, 12), base: { ...text('brand', 'x', 0, 0, 12).base, fontFamily: 'Brand Sans' } });
		const error = await exportFrameSourceProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }) }).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(HyperFramesExportError);
		expect(error).toMatchObject({ code: 'missing_fonts', families: ['Brand Sans'] });
		const project = await exportFrameSourceProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }), fonts: 'fallback' });
		expect(project.has('index.html')).toBe(true);
	});

	it('needs no font file for CSS generic families (the Studio offers sans-serif and serif)', async () => {
		const doc = fixture2d();
		for (const family of ['sans-serif', 'serif', 'monospace']) {
			doc.scenes[0]!.layers[0]!.children.push({ ...text(family, 'x', 0, 0, 12), base: { ...text(family, 'x', 0, 0, 12).base, fontFamily: family } });
		}
		const project = await exportFrameSourceProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }) });
		expect(JSON.parse(project.get('document.json') as string).fonts.map((entry: { family: string }) => entry.family)).toEqual(['Inter']);
	});

	it('reports progress per file read or decoded, ending at the total', async () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';
		const doc: CFDocument = {
			...fixture2d(),
			fonts: [...fixture2d().fonts, { family: 'Unused', weight: 400, style: 'normal', assetId: 'unused-font' }],
			assets: {
				...fixture2d().assets,
				'unused-font': { id: 'unused-font', kind: 'font', src: 'asset:unused.woff2', mime: 'font/woff2' },
				icon: { id: 'icon', kind: 'svg', src: `data:image/svg+xml,${encodeURIComponent(svg)}`, mime: 'image/svg+xml' }
			}
		};
		const { shape: _shape, fill: _fill, cornerRadius: _r, ...icon } = { ...rect('icon', 0, 0, 40, 40, '#000000'), type: 'svg' as const, assetId: 'icon', mode: 'texture' as const };
		doc.scenes[0]!.layers[0]!.children.push(icon as never);
		const progress: { loaded: number; total: number }[] = [];
		await exportFrameSourceProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }), onProgress: (event) => progress.push(event) });
		expect(progress).toEqual([
			{ loaded: 0, total: 2 },
			{ loaded: 1, total: 2 },
			{ loaded: 2, total: 2 }
		]);
	});

	it('reports assets that are unknown or cannot be loaded', async () => {
		const doc = fixtureMedia();
		await expect(exportFrameSourceProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }) })).rejects.toMatchObject({
			code: 'missing_asset',
			assetIds: [MEDIA_VIDEO_ASSET, MEDIA_MUSIC_ASSET, MEDIA_VOICE_ASSET].sort()
		});
		delete doc.assets[MEDIA_VOICE_ASSET];
		await expect(exportFrameSourceProject(doc, { assets: mediaLoader() })).rejects.toMatchObject({ code: 'invalid' });
	});

	it('checks fps, the document and the fonts option, and honours an abort', async () => {
		const assets = tableLoader({ [FONT_ASSET]: font });
		await expect(exportFrameSourceProject(fixture2d(), { assets, fps: 29 })).rejects.toMatchObject({ code: 'invalid' });
		await expect(exportFrameSourceProject({ ...fixture2d(), scenes: [] }, { assets })).rejects.toMatchObject({ code: 'invalid' });
		await expect(exportFrameSourceProject(fixture2d(), { assets, fonts: 'nope' as never })).rejects.toMatchObject({ code: 'invalid' });
		const controller = new AbortController();
		controller.abort();
		await expect(exportFrameSourceProject(fixture2d(), { assets, signal: controller.signal })).rejects.toMatchObject({ code: 'aborted' });
	});

	it('writes a runtime given as text, without loading the packaged one', async () => {
		const project = await exportFrameSourceProject(fixture2d(), { assets: tableLoader({ [FONT_ASSET]: font }), runtime: 'export const x = 1;' });
		expect(project.get('runtime/canvasforge-runtime.js')).toBe('export const x = 1;');
	});
});

describe('HyperFrames validator (@hyperframes/core 0.9.107)', () => {
	for (const fixture of nodeFixtures()) {
		it(`accepts the ${fixture.name} fixture`, async () => {
			const project = await exportFrameSourceProject(fixture.document, { assets: fixture.assets });
			const dir = writeProject(project, fixture.name);
			const result = await validateHyperframeHtmlContract(project.get('index.html') as string, { dir });
			expect(result).toEqual({ isValid: true, missingKeys: [], failureReason: null });
		});
	}

	it('uses the 3D runtime variant for the Studio demo (it has a model3d node)', async () => {
		const studio = nodeFixtures().find((fixture) => fixture.name === 'studio')!;
		const project = await exportFrameSourceProject(studio.document, { assets: studio.assets });
		expect(project.get('runtime/canvasforge-runtime.js')).toBe((await loadRuntime('3d')).source);
	});

	it('flags a broken root (the validator is really checking)', async () => {
		const result = await validateHyperframeHtmlContract('<html><body><div data-composition-id="x"></div></body></html>');
		expect(result.isValid).toBe(false);
	});

	it('handles one more scene shape: a single short scene', async () => {
		const doc = { ...fixture2d(), scenes: [scene('only', 200, '#000000', [rect('r', 0, 0, 10, 10, '#ffffff')])] };
		const html = (await exportFrameSourceProject(doc, { assets: tableLoader({}) })).get('index.html') as string;
		expect(tags(html, 'div')[0]!['data-duration']).toBe('0.2');
	});

	it('matches font families case-insensitively and guards registerFrameSource outside HyperFrames', async () => {
		const doc = fixture2d();
		doc.scenes[0]!.layers[0]!.children.push({ ...text('ci', 'hi', 0, 0, 12), base: { ...text('ci', 'hi', 0, 0, 12).base, fontFamily: ' inter ' } });
		const project = await exportFrameSourceProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }) });
		const html = project.get('index.html') as string;
		expect(html).toContain('if (!window.__hyperframes?.registerFrameSource) return;');
		expect(JSON.parse(project.get('document.json') as string).fonts.map((entry: { family: string }) => entry.family)).toEqual(['Inter']);
	});

	it('uses a gain lane instead of static fade attributes when fades exceed pass duration', () => {
		const doc = fixtureMedia({ durationMs: 1000, width: 160, height: 90, hasAudio: true });
		const node = doc.scenes[0]!.layers[0]!.children.find((child) => child.id === 'video-sound') as Extract<CFDocument['scenes'][number]['layers'][number]['children'][number], { type: 'video' }>;
		node.fadeInMs = 1200; // pass 1 is 1000 ms (200..1200) inside a 2400 ms span: fadeInMs (1200) > pass dur (1000)
		const pathOf = new Map([[MEDIA_VIDEO_ASSET, 'assets/v.webm'], [MEDIA_MUSIC_ASSET, 'assets/m.weba'], [MEDIA_VOICE_ASSET, 'assets/x.weba']]);
		const spec = audioElements(doc, pathOf).find((el) => el.eventId === 'video-sound')!;
		expect(spec.volume).toBeUndefined();
		expect(spec.fadeIn).toBe(0);
		expect(spec.fadeOut).toBe(0);
		expect(spec.lane?.length).toBeGreaterThanOrEqual(2);
		expect(spec.lane?.[0]).toEqual({ t: 0, v: 0 });
		expect(spec.lane?.at(-1)?.v).toBeLessThan(0.8);
	});
});
