// CF-303: the media pipeline on its own (no renderer): exact decode, decoder cache, frame lifetime,
// errors and preview elements. Media is encoded in the test (VP9 or VP8 WebM, flat colour frames).
import { videoMediaTime, type AssetRef, type CFDocument, type VideoNode } from '@canvasforge/core';
import type { AssetLoader, VideoFrameProvider, VideoFrameRequest } from '@canvasforge/renderer-pixi';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAX_LIVE_DECODERS, createMediaPipeline, probeVideo, type MediaClock, type MediaPipeline } from '../src/index.js';
import { canMuxMp4, colorDistance, encodeTestVideo, frameColor, nearestFrame, pixelOf, testCodec, type Rgb } from './media.js';

const EMPTY_DOC = {} as CFDocument;
const FPS = 10;
const FRAME_MS = 1000 / FPS;

function videoAsset(id: string, durationMs = 800): AssetRef {
	return { id, kind: 'video', src: `asset:${id}.webm`, mime: 'video/webm', width: 64, height: 48, durationMs, hasAudio: false };
}

function videoNode(id: string, assetId: string, extra: Partial<VideoNode> = {}): VideoNode {
	return {
		id,
		type: 'video',
		visible: true,
		locked: false,
		transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		assetId,
		width: 64,
		height: 48,
		trimInMs: 0,
		playbackRate: 1,
		loop: false,
		volume: 1,
		muted: true,
		...extra
	};
}

function request(nodeId: string, asset: AssetRef | undefined, mediaMs: number, node = videoNode(nodeId, asset?.id ?? 'missing'), held = false): VideoFrameRequest {
	return { nodeId, node, asset, sceneId: 's', sceneLocalMs: mediaMs, mediaMs, ended: false, ...(held ? { held: true } : {}) };
}

/** A renderer stand-in: the pipeline only attaches to it. */
function fakeRenderer() {
	let provider: VideoFrameProvider | null = null;
	return {
		setVideoProvider: vi.fn((next: VideoFrameProvider | null) => {
			provider = next;
		}),
		videoProvider: () => provider
	};
}

function loader(table: Record<string, Uint8Array>): AssetLoader & { loads: string[] } {
	const loads: string[] = [];
	return {
		loads,
		async loadBytes(asset) {
			loads.push(asset.id);
			const bytes = table[asset.id];
			if (!bytes) throw new Error(`no bytes for ${asset.id}`);
			return bytes;
		}
	};
}

/** Centre colour of the frame a pipeline holds for `nodeId`. */
function shown(pipeline: MediaPipeline, nodeId: string): Rgb {
	const frame = pipeline.frame(nodeId);
	if (!frame) throw new Error(`no frame for ${nodeId}`);
	return pixelOf(frame.resource as OffscreenCanvas, Math.floor(frame.width / 4), Math.floor(frame.height / 2));
}

let clip: Uint8Array;
let longClip: Uint8Array;
const pipelines: MediaPipeline[] = [];

function make(
	table: Record<string, Uint8Array>,
	options: { mode?: 'preview' | 'exact'; clock?: MediaClock; onWarning?: (id: string, message: string) => void; maxAssetBytes?: number } = {},
	assets: AssetLoader & { loads: string[] } = loader(table)
) {
	const renderer = fakeRenderer();
	const pipeline = createMediaPipeline({ renderer, assets, ...options });
	pipelines.push(pipeline);
	return { pipeline, renderer, assets };
}

beforeAll(async () => {
	const codec = await testCodec();
	// CI must not skip silently: Chromium (Playwright, also on Linux) always has a software VP8/VP9 codec.
	expect(codec, 'VP9 or VP8 encode + decode in this browser').not.toBeNull();
	clip = await encodeTestVideo({ frames: 8, fps: FPS });
	longClip = await encodeTestVideo({ frames: 40, fps: 20, width: 32, height: 24 });
});

afterEach(async () => {
	for (const pipeline of pipelines.splice(0)) {
		pipeline.destroy();
		await pipeline.whenReady();
	}
	vi.restoreAllMocks();
});

describe('probeVideo', () => {
	it('reads size, duration and tracks without decoding', async () => {
		const probe = await probeVideo(clip);
		expect(probe).toMatchObject({ width: 64, height: 48, hasAudio: false, canDecode: true });
		expect(probe.durationMs).toBe(800);
		expect(['vp8', 'vp9']).toContain(probe.codec);
		await expect(probeVideo(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).rejects.toMatchObject({ code: 'unsupported' });
	});
});

describe('exact mode', () => {
	it('attaches to the renderer and shows the sample at or before each media time', async () => {
		const { pipeline, renderer } = make({ a: clip });
		expect(renderer.setVideoProvider).toHaveBeenCalledWith(pipeline);
		expect(pipeline.mode).toBe('exact');
		const asset = videoAsset('a');
		const cases: [number, number][] = [
			[0, 0],
			[1, 0],
			[99, 0],
			[100, 1],
			[150, 1],
			[199, 1],
			[200, 2],
			[450, 4],
			[700, 7],
			[799, 7],
			[5000, 7]
		];
		for (const [ms, index] of cases) {
			await pipeline.prepare([request('n', asset, ms)], EMPTY_DOC);
			const rgb = shown(pipeline, 'n');
			expect(colorDistance(rgb, frameColor(index)), `${ms} ms -> frame ${index}, got ${rgb.join(',')}`).toBeLessThanOrEqual(12);
		}
		expect(pipeline.stats().openFrames).toBeLessThanOrEqual(pipeline.stats().liveDecoders);
	});

	it('gives the same pixels out of order as in order', async () => {
		const times = [0, 100, 250, 399, 400, 555, 700];
		const read = async (order: number[]) => {
			const { pipeline } = make({ a: clip });
			const out = new Map<number, Rgb>();
			for (const ms of order) {
				await pipeline.prepare([request('n', videoAsset('a'), ms)], EMPTY_DOC);
				out.set(ms, shown(pipeline, 'n'));
			}
			return times.map((ms) => out.get(ms));
		};
		const inOrder = await read(times);
		const shuffled = await read([555, 0, 700, 250, 399, 100, 400, 0]);
		expect(shuffled).toEqual(inOrder);
		expect(inOrder.map((rgb) => nearestFrame(rgb as Rgb, 8))).toEqual([0, 1, 2, 3, 4, 5, 7]);
	});

	it('steps forward with one running decoder instead of seeking from the key frame each time', async () => {
		const { pipeline } = make({ long: longClip });
		const asset = videoAsset('long', 2000);
		// 40 frames at 20 fps, one key frame (the first).
		for (let i = 0; i < 40; i++) {
			await pipeline.prepare([request('n', asset, i * 50)], EMPTY_DOC);
			expect(nearestFrame(shown(pipeline, 'n'), 10)).toBe(i % 10);
		}
		const forward = pipeline.stats();
		expect(forward.decoderSeeks).toBe(1);
		// Each frame decoded once (plus mediabunny's small read-ahead), not 1 + 2 + ... + 40.
		expect(forward.decodedSamples).toBeLessThanOrEqual(41);
		// Repeating a time inside the shown frame decodes nothing.
		await pipeline.prepare([request('n', asset, 1975)], EMPTY_DOC);
		expect(pipeline.stats().decodedSamples).toBe(forward.decodedSamples);
		// Going back restarts from the key frame.
		await pipeline.prepare([request('n', asset, 500)], EMPTY_DOC);
		expect(pipeline.stats().decoderSeeks).toBe(2);
		expect(nearestFrame(shown(pipeline, 'n'), 10)).toBe(0);
	});

	it('steps one decoder per node when two nodes of one asset play at the same or different times', async () => {
		const asset = videoAsset('long', 2000);
		// Same media time (a duplicate): the second node copies the frame the first one decoded.
		const same = make({ long: longClip }).pipeline;
		for (let i = 0; i < 40; i++) {
			await same.prepare([request('a', asset, i * 50), request('b', asset, i * 50)], EMPTY_DOC);
			expect([nearestFrame(shown(same, 'a'), 10), nearestFrame(shown(same, 'b'), 10)]).toEqual([i % 10, i % 10]);
		}
		expect(same.stats()).toMatchObject({ decoderSeeks: 1, liveDecoders: 1 });
		expect(same.stats().decodedSamples).toBeLessThanOrEqual(41);
		// 500 ms apart (picture in picture): each node steps its own decoder; none restarts from the key frame per frame.
		const apart = make({ long: longClip }).pipeline;
		for (let i = 0; i < 30; i++) {
			await apart.prepare([request('a', asset, 500 + i * 50), request('b', asset, i * 50)], EMPTY_DOC);
			expect([nearestFrame(shown(apart, 'a'), 10), nearestFrame(shown(apart, 'b'), 10)]).toEqual([(i + 10) % 10, i % 10]);
		}
		const stats = apart.stats();
		expect(stats.decoderSeeks).toBeLessThanOrEqual(2);
		expect(stats.decodedSamples).toBeLessThanOrEqual(2 * 41);
		expect(stats.liveDecoderAssets).toEqual(['long', 'long']);
		expect(stats.openFrames).toBeLessThanOrEqual(stats.liveDecoders);
	});

	it('shows source frame k at project frame k of a 30 fps document, for WebM (whole ms) and MP4 (time scale 30) clips', async (context) => {
		const codec = await testCodec();
		const formats: ('webm' | 'mp4')[] = ['webm'];
		if (codec && canMuxMp4(codec)) formats.push('mp4');
		for (const format of formats) {
			const bytes = await encodeTestVideo({ frames: 9, fps: 30, format });
			const asset: AssetRef = { ...videoAsset(format, 300), mime: `video/${format}` };
			const { pipeline } = make({ [format]: bytes });
			const node = videoNode('n', format);
			const got: number[] = [];
			// The playhead of project frame k sits at k * 1000 / 30 ms (fractional); core videoMediaTime maps it.
			for (let k = 0; k < 9; k++) {
				const mediaMs = videoMediaTime(node, (k * 1000) / 30, 300).mediaMs;
				await pipeline.prepare([request('n', asset, mediaMs, node)], EMPTY_DOC);
				got.push(nearestFrame(shown(pipeline, 'n'), 9));
			}
			expect(got, format).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
		}
		if (formats.length === 1) context.skip(`mediabunny cannot mux ${codec} into MP4; the WebM half ran`);
	});

	it('keeps at most two live decoders, closing the least recently used', async () => {
		const table = { a: clip, b: await encodeTestVideo({ frames: 4, offset: 3 }), c: await encodeTestVideo({ frames: 4, offset: 6 }) };
		const { pipeline } = make(table);
		const assets = { a: videoAsset('a'), b: videoAsset('b', 400), c: videoAsset('c', 400) };
		expect(MAX_LIVE_DECODERS).toBe(2);
		await pipeline.prepare([request('na', assets.a, 0), request('nb', assets.b, 0)], EMPTY_DOC);
		expect(pipeline.stats().liveDecoderAssets).toEqual(['a', 'b']);
		await pipeline.prepare([request('na', assets.a, 100), request('nb', assets.b, 100), request('nc', assets.c, 0)], EMPTY_DOC);
		const stats = pipeline.stats();
		expect(stats.liveDecoders).toBe(2);
		expect(stats.liveDecoderAssets).toEqual(['b', 'c']);
		expect(nearestFrame(shown(pipeline, 'na'), 8)).toBe(1);
		expect(nearestFrame(shown(pipeline, 'nb'), 8, 3)).toBe(1);
		expect(nearestFrame(shown(pipeline, 'nc'), 8, 6)).toBe(0);
		// Reopening a evicts b (now the least recently used; its node still shows its frame), not c.
		await pipeline.prepare([request('na', assets.a, 300), request('nb', assets.b, 150), request('nc', assets.c, 100)], EMPTY_DOC);
		expect(pipeline.stats().liveDecoderAssets).toEqual(['a', 'c']);
		expect(nearestFrame(shown(pipeline, 'nb'), 8, 3)).toBe(1);
		expect(pipeline.stats().openFrames).toBeLessThanOrEqual(2);
	});

	it('keeps the two-decoder cap across pipelines (a stage and an export rasterizer)', async () => {
		const table = { a: clip, b: await encodeTestVideo({ frames: 4, offset: 3 }), c: await encodeTestVideo({ frames: 4, offset: 6 }) };
		const stage = make(table).pipeline;
		const exporter = make(table).pipeline;
		await stage.prepare([request('na', videoAsset('a'), 100), request('nb', videoAsset('b', 400), 100)], EMPTY_DOC);
		expect(stage.stats()).toMatchObject({ liveDecoders: 2, pageDecoders: 2 });
		await exporter.prepare([request('nc', videoAsset('c', 400), 200)], EMPTY_DOC);
		expect(stage.stats().liveDecoders + exporter.stats().liveDecoders).toBe(2);
		expect(exporter.stats().pageDecoders).toBe(2);
		expect(nearestFrame(shown(exporter, 'nc'), 4, 6)).toBe(2);
		// The stage keeps the frames it decoded, and decodes again when it needs to.
		expect(nearestFrame(shown(stage, 'na'), 8)).toBe(1);
		await stage.prepare([request('na', videoAsset('a'), 300), request('nb', videoAsset('b', 400), 200)], EMPTY_DOC);
		expect(nearestFrame(shown(stage, 'na'), 8)).toBe(3);
		expect(nearestFrame(shown(stage, 'nb'), 4, 3)).toBe(2);
		expect(stage.stats().pageDecoders).toBeLessThanOrEqual(2);
		// Playback (preview mode) frees the stage's decoders.
		stage.setMode('preview');
		await stage.whenReady();
		expect(stage.stats().liveDecoders).toBe(0);
	});

	it('hands the loader bytes to a Blob without copying them, prefers loadBlob, and refuses oversized assets', async () => {
		const parts: unknown[] = [];
		const NativeBlob = globalThis.Blob;
		class RecordingBlob extends NativeBlob {
			constructor(blobParts?: BlobPart[], options?: BlobPropertyBag) {
				super(blobParts, options);
				parts.push(...(blobParts ?? []));
			}
		}
		vi.stubGlobal('Blob', RecordingBlob);
		try {
			const bytes = clip;
			const { pipeline } = make({ a: bytes });
			await pipeline.prepare([request('n', videoAsset('a'), 0)], EMPTY_DOC);
			expect(nearestFrame(shown(pipeline, 'n'), 8)).toBe(0);
			expect(parts.some((part) => part === bytes)).toBe(true);
		} finally {
			vi.unstubAllGlobals();
		}
		const file = new File([new Uint8Array(clip)], 'a.webm', { type: 'video/webm' });
		const blobLoader = Object.assign(loader({}), { loadBlob: vi.fn(async () => file) });
		const viaBlob = make({}, {}, blobLoader).pipeline;
		await viaBlob.prepare([request('n', videoAsset('a'), 300)], EMPTY_DOC);
		expect(nearestFrame(shown(viaBlob, 'n'), 8)).toBe(3);
		expect(blobLoader.loadBlob).toHaveBeenCalledTimes(1);
		expect(blobLoader.loads).toEqual([]);
		const warnings: string[] = [];
		const capped = make({ a: clip }, { maxAssetBytes: 100, onWarning: (_id, message) => warnings.push(message) }).pipeline;
		await capped.prepare([request('n', videoAsset('a'), 0)], EMPTY_DOC);
		expect(capped.frame('n')).toBeUndefined();
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toMatch(/larger than/);
	});

	it('closes every frame and decoder and releases its nodes', async () => {
		const { pipeline, renderer } = make({ a: clip });
		for (const ms of [0, 300, 100, 700]) await pipeline.prepare([request('n', videoAsset('a'), ms), request('m', videoAsset('a'), 800 - ms)], EMPTY_DOC);
		expect(pipeline.stats().frames).toBe(2);
		// A node that is no longer drawn is released; an asset no node uses closes its decoder.
		await pipeline.prepare([], EMPTY_DOC);
		await pipeline.whenReady();
		expect(pipeline.stats()).toMatchObject({ frames: 0, liveDecoders: 0, openFrames: 0 });
		expect(pipeline.frame('n')).toBeUndefined();
		await pipeline.prepare([request('n', videoAsset('a'), 200)], EMPTY_DOC);
		pipeline.destroy();
		await pipeline.whenReady();
		expect(renderer.setVideoProvider).toHaveBeenLastCalledWith(null);
		expect(pipeline.stats()).toMatchObject({ frames: 0, liveDecoders: 0, openFrames: 0, previewElements: 0, objectUrls: 0 });
		// Calls after destroy are harmless.
		await pipeline.prepare([request('n', videoAsset('a'), 0)], EMPTY_DOC);
		expect(pipeline.frame('n')).toBeUndefined();
	});
});

describe('errors', () => {
	it('draws the placeholder with one warning per asset for missing, unreadable and undecodable media', async () => {
		const warnings: string[] = [];
		const { pipeline } = make({ junk: new Uint8Array(64).fill(7), good: clip }, { onWarning: (id) => warnings.push(id) });
		const requests = [
			request('m1', undefined, 0, videoNode('m1', 'gone')),
			request('m2', undefined, 0, videoNode('m2', 'gone')),
			request('j', videoAsset('junk'), 0),
			request('x', { ...videoAsset('unloadable') }, 0),
			request('i', { id: 'img', kind: 'image', src: 'asset:i.png', mime: 'image/png' }, 0, videoNode('i', 'img')),
			request('g', videoAsset('good'), 300)
		];
		await pipeline.prepare(requests, EMPTY_DOC);
		await pipeline.prepare(requests, EMPTY_DOC);
		for (const id of ['m1', 'm2', 'j', 'x', 'i']) expect(pipeline.frame(id), id).toBeUndefined();
		expect(nearestFrame(shown(pipeline, 'g'), 8)).toBe(3);
		expect(warnings.sort()).toEqual(['gone', 'img', 'junk', 'unloadable']);
		expect(pipeline.getErrors().map((error) => error.assetId).sort()).toEqual(['gone', 'img', 'junk', 'unloadable']);
		expect(pipeline.stats().openFrames).toBeLessThanOrEqual(1);
	});

	it('treats a codec the browser cannot decode as unsupported', async () => {
		vi.spyOn(VideoDecoder, 'isConfigSupported').mockResolvedValue({ supported: false, config: { codec: 'vp9' } });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const { pipeline } = make({ a: clip });
		await pipeline.prepare([request('n', videoAsset('a'), 0)], EMPTY_DOC);
		expect(pipeline.frame('n')).toBeUndefined();
		expect(pipeline.getErrors()[0]?.message).toMatch(/cannot be decoded/);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0]?.[0])).toContain('[canvasforge/video]');
	});
});

describe('preview mode', () => {
	const clock = { playing: true, rate: 1 };

	async function previewWith(ids: string[], mediaMs = 0) {
		const made = make({ a: clip }, { mode: 'preview', clock });
		const requests = ids.map((id) => request(id, videoAsset('a'), mediaMs));
		await made.pipeline.prepare(requests, EMPTY_DOC);
		// The first call starts loading the bytes; the next one (after the load) creates the elements.
		await made.pipeline.whenReady();
		await made.pipeline.prepare(requests, EMPTY_DOC);
		return made;
	}

	it('creates one muted inline <video> per drawn node and releases it when the node leaves', async () => {
		clock.playing = true;
		const { pipeline } = await previewWith(['p', 'q']);
		const p = pipeline.previewElement('p') as HTMLVideoElement;
		const q = pipeline.previewElement('q') as HTMLVideoElement;
		expect(p).toBeInstanceOf(HTMLVideoElement);
		expect(q).not.toBe(p);
		expect([p.muted, p.playsInline, p.isConnected]).toEqual([true, true, false]);
		expect(pipeline.stats()).toMatchObject({ previewElements: 2, objectUrls: 1 });
		await pipeline.prepare([request('q', videoAsset('a'), 0)], EMPTY_DOC);
		expect(pipeline.previewElement('p')).toBeUndefined();
		expect(p.hasAttribute('src')).toBe(false);
		expect(pipeline.stats()).toMatchObject({ previewElements: 1, objectUrls: 1 });
		await pipeline.prepare([], EMPTY_DOC);
		expect(pipeline.stats()).toMatchObject({ previewElements: 0, objectUrls: 0 });
	});

	it('plays at the node rate and re-seeks only beyond 80 ms of drift', async () => {
		clock.playing = true;
		clock.rate = 1;
		const { pipeline } = await previewWith(['p']);
		const element = pipeline.previewElement('p') as HTMLVideoElement;
		const seeks = pipeline.stats().previewSeeks;
		const near = Math.round(element.currentTime * 1000) + 40;
		await pipeline.prepare([request('p', videoAsset('a'), near, videoNode('p', 'a', { playbackRate: 2 }))], EMPTY_DOC);
		expect(pipeline.stats().previewSeeks).toBe(seeks);
		expect(element.playbackRate).toBe(2);
		await pipeline.prepare([request('p', videoAsset('a'), 600)], EMPTY_DOC);
		expect(pipeline.stats().previewSeeks).toBe(seeks + 1);
		expect(element.currentTime).toBeCloseTo(0.6, 2);
		expect(element.playbackRate).toBe(1);
	});

	it('holds a still frame for a held request (the incoming scene of a transition) while the clock plays', async () => {
		clock.playing = true;
		const { pipeline } = await previewWith(['p']);
		const element = pipeline.previewElement('p') as HTMLVideoElement;
		const held = (): Promise<void> => pipeline.prepare([request('p', videoAsset('a'), 0, undefined, true)], EMPTY_DOC);
		await held();
		expect(element.paused).toBe(true);
		expect(element.currentTime).toBe(0);
		const seeks = pipeline.stats().previewSeeks;
		await new Promise((resolve) => setTimeout(resolve, 150));
		await held();
		expect(element.paused).toBe(true);
		expect(element.currentTime).toBe(0);
		expect(pipeline.stats().previewSeeks).toBe(seeks);
		// Not held any more (the scene starts): it plays.
		await pipeline.prepare([request('p', videoAsset('a'), 0)], EMPTY_DOC);
		expect(element.paused).toBe(false);
	});

	it('keeps the last uploaded frame (same resource and version) while the element seeks', async () => {
		clock.playing = false;
		const { pipeline } = await previewWith(['p'], 100);
		const element = pipeline.previewElement('p') as HTMLVideoElement;
		if (element.readyState < 2 || element.seeking) await new Promise((resolve) => element.addEventListener('seeked', resolve, { once: true }));
		await pipeline.prepare([request('p', videoAsset('a'), 100)], EMPTY_DOC);
		const before = pipeline.frame('p');
		expect(before?.resource).toBe(element);
		// A re-seek (drift, loop wrap, clock seek) drops readyState until the seek completes.
		await pipeline.prepare([request('p', videoAsset('a'), 600)], EMPTY_DOC);
		expect(element.seeking).toBe(true);
		const during = pipeline.frame('p');
		expect(during).toEqual(before);
		await new Promise((resolve) => element.addEventListener('seeked', resolve, { once: true }));
		await pipeline.prepare([request('p', videoAsset('a'), 600)], EMPTY_DOC);
		const after = pipeline.frame('p');
		expect(after?.resource).toBe(element);
		expect(after?.version).toBeGreaterThan(before?.version as number);
	});

	it('pauses and seeks exactly while the clock is paused, and in exact mode', async () => {
		clock.playing = false;
		const { pipeline } = await previewWith(['p'], 0);
		const element = pipeline.previewElement('p') as HTMLVideoElement;
		await pipeline.prepare([request('p', videoAsset('a'), 300)], EMPTY_DOC);
		expect(element.paused).toBe(true);
		expect(element.currentTime).toBeCloseTo(0.3, 3);
		clock.playing = true;
		await pipeline.prepare([request('p', videoAsset('a'), 300)], EMPTY_DOC);
		pipeline.setMode('exact');
		expect(element.paused).toBe(true);
		// Exact mode decodes the frame itself, whatever the element shows.
		await pipeline.prepare([request('p', videoAsset('a'), 300)], EMPTY_DOC);
		expect(pipeline.frame('p')?.resource).toBeInstanceOf(OffscreenCanvas);
		expect(nearestFrame(shown(pipeline, 'p'), 8)).toBe(3);
		expect(FRAME_MS).toBe(100);
	});

	it('does not re-seek infinitely when paused past element.duration or while seeking during playback', async () => {
		clock.playing = false;
		const { pipeline } = await previewWith(['p'], 100);
		const element = pipeline.previewElement('p') as HTMLVideoElement;
		if (element.readyState < 2 || element.seeking) await new Promise((resolve) => element.addEventListener('seeked', resolve, { once: true }));
		// Target past duration (800 ms): seek once to clamped duration, subsequent ticks do not re-seek.
		const beforeEnd = pipeline.stats().previewSeeks;
		await pipeline.prepare([request('p', videoAsset('a'), 5000)], EMPTY_DOC);
		expect(pipeline.stats().previewSeeks).toBe(beforeEnd + 1);
		if (element.seeking) await new Promise((resolve) => element.addEventListener('seeked', resolve, { once: true }));
		await pipeline.prepare([request('p', videoAsset('a'), 5000)], EMPTY_DOC);
		await pipeline.prepare([request('p', videoAsset('a'), 5000)], EMPTY_DOC);
		expect(pipeline.stats().previewSeeks).toBe(beforeEnd + 1);
		// While element.seeking is true during playback, small frame steps do not abort the in-flight seek.
		clock.playing = true;
		await pipeline.prepare([request('p', videoAsset('a'), 100)], EMPTY_DOC);
		const afterJump = pipeline.stats().previewSeeks;
		expect(element.seeking).toBe(true);
		await pipeline.prepare([request('p', videoAsset('a'), 116)], EMPTY_DOC);
		await pipeline.prepare([request('p', videoAsset('a'), 132)], EMPTY_DOC);
		expect(pipeline.stats().previewSeeks).toBe(afterJump);
	});
});
