// CF-305: exportVideo end to end in headless Chromium: WebM (VP9/VP8 + Opus, asserted, never
// skipped) exported from a real renderer-pixi renderer, then demuxed and decoded with mediabunny.
// Small documents (160 x 90, 10 fps, 1-2 s) keep each test well under 5 s.
import { frameToMs, type AssetRef, type AudioTrack, type CFDocument, type Scene, type ShapeNode, type VideoNode } from '@canvasforge/core';
import type { Renderer } from '@canvasforge/renderer-pixi';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, doc as makeDoc, identity, makeRenderer, memoryAssets, rect, scene } from '../../renderer-pixi/test/helpers.js';
import { VideoExportError, canExport, createMediaPipeline, exportVideo, measureAudioEncoderDelay, measureLoudness, planExport, renderExportAudio, type MediaPipeline, type VideoExportProgress } from '../src/index.js';
import { opusSupported, rms, signal, wavBytes } from './audio-media.js';
import { decodeExport as decode, type DecodedFrame } from './decode.js';
import { colorDistance, encodeTestVideo, frameColor, testCodec, type Rgb } from './media.js';

const W = 160;
const H = 90;
const FPS = 10;

function doc(scenes: Scene[], extra: Partial<CFDocument> = {}): CFDocument {
	return makeDoc(scenes, { width: W, height: H, fps: 30, ...extra });
}

/** A full-size flat rectangle (a scene's colour) and a 20 px square sliding from x 0 to x 140 over the scene. */
function slidingScene(id: string, fill: string, durationMs: number): Scene {
	const back: ShapeNode = rect(`${id}-back`, { width: W, height: H, fill });
	const square: ShapeNode = rect(`${id}-square`, {
		width: 20,
		height: 20,
		fill: '#ffffff',
		transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: durationMs, value: W - 20 }] }, y: 35 }
	});
	return scene(id, [back, square], { durationMs });
}

function rgbAt(pixels: Uint8ClampedArray, width: number, x: number, y: number): Rgb {
	const i = (y * width + x) * 4;
	return [pixels[i] as number, pixels[i + 1] as number, pixels[i + 2] as number];
}

/** Mean absolute channel difference between two RGBA images of the same size (alpha ignored). */
function meanDifference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
	let sum = 0;
	let count = 0;
	for (let i = 0; i < a.length; i += 4) {
		for (let c = 0; c < 3; c++) sum += Math.abs((a[i + c] as number) - (b[i + c] as number));
		count += 3;
	}
	return sum / count;
}

function expectColor(actual: Rgb, expected: Rgb, tolerance: number, label: string): void {
	expect(colorDistance(actual, expected), `${label}: got ${actual.join(',')}, expected ${expected.join(',')}`).toBeLessThanOrEqual(tolerance);
}

/** x of the centre of the white square in row 45 (the brightest run), or -1. */
function squareCentre(pixels: Uint8ClampedArray, width: number): number {
	let first = -1;
	let last = -1;
	for (let x = 0; x < width; x++) {
		const [r, g, b] = rgbAt(pixels, width, x, 45);
		if (r > 200 && g > 200 && b > 200) {
			if (first < 0) first = x;
			last = x;
		}
	}
	return first < 0 ? -1 : (first + last) / 2;
}

const RATE = 48_000;
let toneWav: Uint8Array;
const pipelines: MediaPipeline[] = [];

beforeAll(async () => {
	// CI (Linux Chromium, no proprietary codecs) must still encode WebM: assert it rather than skip.
	expect(await testCodec(), 'VP9 or VP8 encode + decode in this browser').not.toBeNull();
	expect(await opusSupported(), 'Opus encode + decode in this browser').toBe(true);
	// 2 s of a 440 Hz tone at -30 dBFS, left and right.
	toneWav = wavBytes([signal(2, RATE, (t) => 0.0316 * Math.sin(2 * Math.PI * 440 * t)), signal(2, RATE, (t) => 0.0316 * Math.sin(2 * Math.PI * 440 * t))], RATE);
});

afterEach(() => {
	for (const pipeline of pipelines.splice(0)) pipeline.destroy();
	cleanup();
});

async function rendererFor(document: CFDocument, options: Parameters<typeof makeRenderer>[0] = {}): Promise<Renderer> {
	const renderer = await makeRenderer({ width: W, height: H, ...options });
	renderer.setDocument(document);
	return renderer;
}

function toneTrack(extra: Partial<AudioTrack['clips'][number]> = {}): { assets: Record<string, AssetRef>; audioTracks: AudioTrack[] } {
	return {
		assets: { tone: { id: 'tone', kind: 'audio', src: 'asset:tone.wav', mime: 'audio/wav', durationMs: 2000 } },
		audioTracks: [{ id: 'music', name: 'Music', clips: [{ assetId: 'tone', startMs: 0, trimInMs: 0, durationMs: 2000, volume: 1, ...extra }] }]
	};
}

describe('canExport (CF-305)', () => {
	it('reports WebM with VP9/VP8 and Opus, and an MP4 video codec from the documented fallback order', async () => {
		const webm = await canExport('webm', { width: W, height: H, fps: FPS });
		expect(webm.supported, webm.reasons.join('; ')).toBe(true);
		expect(['vp9', 'vp8']).toContain(webm.videoCodec);
		expect(webm.audioCodec).toBe('opus');
		expect(webm.reasons).toEqual([]);
		const mp4 = await canExport('mp4', { width: W, height: H, fps: FPS });
		expect(mp4.videoCodec === null || ['avc', 'hevc', 'vp9', 'av1'].includes(mp4.videoCodec)).toBe(true);
		expect(mp4.audioCodec === null || ['aac', 'opus'].includes(mp4.audioCodec)).toBe(true);
		expect(mp4.supported).toBe(mp4.videoCodec !== null && mp4.audioCodec !== null);
		// Without H.264 / AAC encoders (Playwright's Chromium) MP4 falls back to VP9 + Opus, so it is always there.
		expect(mp4.supported, mp4.reasons.join('; ')).toBe(true);
		const silent = await canExport('mp4', { audio: false });
		expect(silent.supported).toBe(silent.videoCodec !== null);
		expect((await canExport('gif' as never)).supported).toBe(false);
	});
});

describe('exportVideo (CF-305)', () => {
	it('writes frame k as renderAt(frameToMs(k)): frame count, timestamps, duration, scene colours and the moving square', async () => {
		const document = doc([slidingScene('a', '#c81e1e', 1000), slidingScene('b', '#1e3cc8', 1000)]);
		const renderer = await rendererFor(document);
		const progress: VideoExportProgress[] = [];
		const blob = await exportVideo(document, { renderer, format: 'webm', fps: FPS, onProgress: (p) => progress.push(p) });
		expect(blob.type).toMatch(/^video\/webm/u);
		const decoded = await decode(blob);
		expect(decoded.frames).toHaveLength(20);
		expect(decoded.durationS).toBeGreaterThan(2 - 0.1 - 1e-6);
		expect(decoded.durationS).toBeLessThan(2 + 0.1 + 1e-6);
		expect(decoded.audio).toBeNull();
		decoded.frames.forEach((frame, k) => expect(frame.timestamp, `frame ${k}`).toBeCloseTo(k / FPS, 2));
		for (const k of [0, 4, 9, 10, 15, 19]) {
			const frame = decoded.frames[k] as DecodedFrame;
			expectColor(rgbAt(frame.pixels, W, 4, 4), k < 10 ? [200, 30, 30] : [30, 60, 200], 16, `frame ${k} corner`);
			// The square's x at the frame's own time: (W - 20) x local / 1000, centre 10 px further.
			const local = frameToMs(k, FPS) - (k < 10 ? 0 : 1000);
			expect(Math.abs(squareCentre(frame.pixels, W) - ((W - 20) * local) / 1000 - 10), `frame ${k} square`).toBeLessThanOrEqual(2);
			// And the whole frame against the renderer's own pixels at that time.
			await renderer.renderAt(frameToMs(k, FPS), { hideGuides: true });
			const reference = await renderer.readPixels();
			expect(meanDifference(frame.pixels, reference.pixels), `frame ${k} vs renderAt`).toBeLessThan(6);
		}
		expect(progress[0]).toMatchObject({ stage: 'prepare', framesDone: 0, framesTotal: 20 });
		expect(progress.filter((p) => p.stage === 'video').map((p) => p.framesDone)).toEqual(Array.from({ length: 21 }, (_, i) => i));
		expect(progress.at(-1)).toMatchObject({ stage: 'done', framesDone: 20, fraction: 1 });
	});

	it('writes MP4 with the codecs canExport picks (H.264 / AAC where the browser has them, else VP9 / Opus)', async () => {
		const document = doc([slidingScene('a', '#a03070', 1000)], toneTrack());
		const assets = memoryAssets({ tone: toneWav });
		const renderer = await rendererFor(document, { assets });
		const capability = await canExport('mp4', { width: W, height: H, fps: FPS });
		const blob = await exportVideo(document, { renderer, assets, format: 'mp4', fps: FPS });
		expect(blob.type).toMatch(/^video\/mp4/u);
		const decoded = await decode(blob);
		expect(decoded.frames).toHaveLength(10);
		expect(decoded.videoCodec).toBe(capability.videoCodec);
		expect(decoded.audioCodec).toBe(capability.audioCodec);
		expect(decoded.durationS).toBeGreaterThan(0.9);
		expectColor(rgbAt((decoded.frames[3] as DecodedFrame).pixels, W, 4, 4), [0xa0, 0x30, 0x70], 16, 'mp4 frame');
	});

	it('fills transparent areas with the document background (no premultiplied black)', async () => {
		const document = doc([scene('s', [rect('r', { width: 40, height: 30, fill: '#e01010', transform: { ...identity, x: 60, y: 30 } })], { durationMs: 500 })], { background: '#2a9d4bff' });
		// A transparent renderer skips scene backgrounds, as a compositing host would set it up.
		const renderer = await rendererFor(document, { transparent: true });
		const decoded = await decode(await exportVideo(document, { renderer, format: 'webm', fps: FPS, audio: false }));
		expect(decoded.frames).toHaveLength(5);
		for (const frame of decoded.frames) {
			expectColor(rgbAt(frame.pixels, W, 5, 5), [0x2a, 0x9d, 0x4b], 16, 'background');
			expectColor(rgbAt(frame.pixels, W, 80, 45), [0xe0, 0x10, 0x10], 20, 'rect');
		}
	});

	it('gives the same decoded frames and the same audio PCM on every export of a document', async () => {
		const extra = toneTrack({ fadeInMs: 300, fadeOutMs: 300 });
		const document = doc([slidingScene('a', '#30a0a0', 1000)], extra);
		const assets = memoryAssets({ tone: toneWav });
		const renderer = await rendererFor(document, { assets });
		const first = await decode(await exportVideo(document, { renderer, assets, format: 'webm', fps: FPS }));
		const second = await decode(await exportVideo(document, { renderer, assets, format: 'webm', fps: FPS }));
		expect(second.frames).toHaveLength(first.frames.length);
		first.frames.forEach((frame, k) => expect(meanDifference(frame.pixels, (second.frames[k] as DecodedFrame).pixels), `frame ${k}`).toBeLessThan(1));
		const pcmA = await renderExportAudio(document, { assets, durationMs: 1000 });
		const pcmB = await renderExportAudio(document, { assets, durationMs: 1000 });
		expect(pcmA && pcmB).toBeTruthy();
		for (let c = 0; c < 2; c++) expect(pcmB?.buffer.getChannelData(c)).toEqual(pcmA?.buffer.getChannelData(c));
		expect(pcmA?.loudness?.outputLufs).toBeCloseTo(-14, 3);
	});

	it('writes the document audio at -14 LUFS (within 0.5 LU after Opus) with the fades of the mix', async () => {
		const document = doc([scene('s', [rect('r', { width: W, height: H, fill: '#404040' })], { durationMs: 2000 })], toneTrack({ fadeInMs: 500, fadeOutMs: 500 }));
		const assets = memoryAssets({ tone: toneWav });
		const renderer = await rendererFor(document, { assets });
		const blob = await exportVideo(document, { renderer, assets, format: 'webm', fps: FPS });
		expect(blob.type).toMatch(/opus/u);
		const decoded = await decode(blob);
		expect(decoded.frames).toHaveLength(20);
		expect(decoded.audioCodec).toBe('opus');
		expect(decoded.sampleRate).toBe(48_000);
		const [left, right] = decoded.audio as Float32Array[];
		expect((left as Float32Array).length / 48_000).toBeGreaterThan(1.95);
		const loudness = measureLoudness([left as Float32Array, right as Float32Array], 48_000);
		expect(Math.abs(loudness.integratedLufs - -14), `${loudness.integratedLufs} LUFS`).toBeLessThanOrEqual(0.5);
		expect(loudness.truePeakDb).toBeLessThanOrEqual(-0.5);
		// Envelope: the fade-in quarter-way point is about a quarter of the plateau, the middle is full, the end fades out.
		const window = (fromS: number) => rms(left as Float32Array, Math.round(fromS * 48_000), Math.round((fromS + 0.05) * 48_000));
		const plateau = window(1);
		expect(window(0.1) / plateau).toBeGreaterThan(0.12);
		expect(window(0.1) / plateau).toBeLessThan(0.35);
		expect(window(0.7) / plateau).toBeGreaterThan(0.9);
		expect(window(1.85) / plateau).toBeLessThan(0.4);
		// A 440 Hz sine at -14 LUFS stereo: peak about -14 dBFS (0.2).
		expect(plateau * Math.SQRT2).toBeGreaterThan(0.15);
		expect(plateau * Math.SQRT2).toBeLessThan(0.25);
	});

	it('keeps sound in sync with the picture in WebM and MP4 (encoder delay such as AAC priming cancelled)', async () => {
		const burst = (t: number) => (t >= 0.5 && t < 0.51 ? 0.5 * Math.sin(2 * Math.PI * 1000 * (t - 0.5)) : 0);
		const click = wavBytes([signal(1, RATE, burst), signal(1, RATE, burst)], RATE);
		const document = doc([scene('s', [], { durationMs: 1000 })], {
			assets: { click: { id: 'click', kind: 'audio', src: 'asset:click.wav', mime: 'audio/wav', durationMs: 1000 } },
			audioTracks: [{ id: 't', name: 'Click', clips: [{ assetId: 'click', startMs: 0, trimInMs: 0, durationMs: 1000, volume: 1 }] }]
		});
		const assets = memoryAssets({ click });
		const renderer = await rendererFor(document, { assets });
		for (const format of ['webm', 'mp4'] as const) {
			const capability = await canExport(format, { width: W, height: H, fps: FPS });
			const delay = await measureAudioEncoderDelay(capability.audioCodec as 'opus', format);
			const decoded = await decode(await exportVideo(document, { renderer, assets, format, fps: FPS, loudness: false }));
			const left = (decoded.audio as Float32Array[])[0] as Float32Array;
			const onsetMs = (left.findIndex((value) => Math.abs(value) > 0.1) * 1000) / decoded.sampleRate;
			expect(Math.abs(onsetMs - 500), `${format} (${capability.audioCodec}, encoder delay ${delay} samples): onset at ${onsetMs} ms`).toBeLessThanOrEqual(2);
			// The file is no longer than the picture by more than one frame.
			expect(decoded.durationS, format).toBeLessThanOrEqual(1 + 1 / FPS + 1e-6);
		}
	});

	it('leaves the mix level alone with loudness: false, and writes no audio track with audio: false', async () => {
		const document = doc([scene('s', [], { durationMs: 1000 })], toneTrack());
		const assets = memoryAssets({ tone: toneWav });
		const renderer = await rendererFor(document, { assets });
		const raw = await renderExportAudio(document, { assets, loudness: false });
		expect(raw?.loudness).toBeNull();
		const source = signal(1, RATE, (t) => 0.0316 * Math.sin(2 * Math.PI * 440 * t));
		const level = measureLoudness([source, source], RATE).integratedLufs;
		expect(measureLoudness([raw?.buffer.getChannelData(0) as Float32Array, raw?.buffer.getChannelData(1) as Float32Array], 48_000).integratedLufs).toBeCloseTo(level, 1);
		const silent = await decode(await exportVideo(document, { renderer, assets, format: 'webm', fps: FPS, audio: false }));
		expect(silent.audio).toBeNull();
		expect(await renderExportAudio(doc([scene('s', [])]), { assets })).toBeNull();
	});

	it('draws video nodes frame-exactly through a pipeline of its own when the renderer has none', async () => {
		const clip = await encodeTestVideo({ frames: 10, fps: 10, width: 64, height: 48 });
		const asset: AssetRef = { id: 'clip', kind: 'video', src: 'asset:clip.webm', mime: 'video/webm', width: 64, height: 48, durationMs: 1000, hasAudio: false };
		const node: VideoNode = { id: 'v', type: 'video', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'clip', width: W, height: H, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: true };
		const document = doc([scene('s', [node], { durationMs: 1000 })], { assets: { clip: asset } });
		const assets = memoryAssets({ clip });
		const renderer = await rendererFor(document, { assets });
		const decoded = await decode(await exportVideo(document, { renderer, assets, format: 'webm', fps: FPS }));
		expect(decoded.frames).toHaveLength(10);
		decoded.frames.forEach((frame, k) => expectColor(rgbAt(frame.pixels, W, W / 2, H / 2), frameColor(k), 24, `frame ${k}`));
		// The export's own pipeline is gone again.
		expect(renderer.videoProvider()).toBeNull();
	});

	it('holds the pipeline in exact mode and the clock in manual mode while exporting, and restores both', async () => {
		const document = doc([scene('s', [], { durationMs: 300 })]);
		const renderer = await rendererFor(document);
		const pipeline = createMediaPipeline({ renderer, assets: memoryAssets(), mode: 'preview' });
		pipelines.push(pipeline);
		const clock = { mode: 'realtime' as 'realtime' | 'manual', setMode(mode: 'realtime' | 'manual') { this.mode = mode; } };
		const seen: string[] = [];
		await exportVideo(document, { renderer, format: 'webm', fps: FPS, clock, onProgress: () => seen.push(`${pipeline.mode}/${clock.mode}`) });
		expect(new Set(seen)).toEqual(new Set(['exact/manual']));
		expect([pipeline.mode, clock.mode]).toEqual(['preview', 'realtime']);
	});

	it('aborts mid-export: rejects with AbortError, closes every encoder and frame, restores the modes, and the renderer keeps working', async () => {
		const encoders: { state: string }[] = [];
		const frames = new Set<VideoFrame>();
		const OriginalVideoEncoder = globalThis.VideoEncoder;
		const OriginalAudioEncoder = globalThis.AudioEncoder;
		const OriginalVideoFrame = globalThis.VideoFrame;
		class TrackedVideoEncoder extends OriginalVideoEncoder {
			constructor(init: VideoEncoderInit) {
				super(init);
				encoders.push(this);
			}
		}
		class TrackedAudioEncoder extends OriginalAudioEncoder {
			constructor(init: AudioEncoderInit) {
				super(init);
				encoders.push(this);
			}
		}
		class TrackedVideoFrame extends OriginalVideoFrame {
			constructor(...args: ConstructorParameters<typeof VideoFrame>) {
				super(...args);
				frames.add(this);
			}
			override close(): void {
				frames.delete(this);
				super.close();
			}
		}
		Object.assign(globalThis, { VideoEncoder: TrackedVideoEncoder, AudioEncoder: TrackedAudioEncoder, VideoFrame: TrackedVideoFrame });
		try {
			const document = doc([slidingScene('a', '#806020', 2000)], toneTrack());
			const assets = memoryAssets({ tone: toneWav });
			const renderer = await rendererFor(document, { assets });
			const clock = { mode: 'realtime' as 'realtime' | 'manual', setMode(mode: 'realtime' | 'manual') { this.mode = mode; } };
			const controller = new AbortController();
			const promise = exportVideo(document, {
				renderer,
				assets,
				format: 'webm',
				fps: FPS,
				clock,
				signal: controller.signal,
				onProgress: (p) => {
					if (p.stage === 'video' && p.framesDone === 5) controller.abort();
				}
			});
			await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
			expect(encoders.length).toBeGreaterThanOrEqual(2);
			expect(encoders.map((encoder) => encoder.state)).toEqual(encoders.map(() => 'closed'));
			expect(frames.size).toBe(0);
			expect(clock.mode).toBe('realtime');
			await renderer.renderAt(500);
			expect((await renderer.readPixels()).width).toBe(W);
			// An already aborted signal rejects before anything starts.
			await expect(exportVideo(document, { renderer, assets, format: 'webm', signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
		} finally {
			Object.assign(globalThis, { VideoEncoder: OriginalVideoEncoder, AudioEncoder: OriginalAudioEncoder, VideoFrame: OriginalVideoFrame });
		}
	});

	it('refuses exports over the limits and bad options with VideoExportError codes', async () => {
		const document = doc([scene('s', [], { durationMs: 1000 })]);
		const renderer = await rendererFor(document);
		const fail = (options: Partial<Parameters<typeof exportVideo>[1]>, doc2 = document) => exportVideo(doc2, { renderer, format: 'webm', ...options });
		await expect(fail({ format: 'avi' as never })).rejects.toMatchObject({ code: 'invalid' });
		await expect(fail({ fps: 0 })).rejects.toMatchObject({ code: 'invalid' });
		await expect(fail({ fps: 120 })).rejects.toMatchObject({ code: 'too_large' });
		await expect(fail({ width: 4096, height: 2160 })).rejects.toMatchObject({ code: 'too_large' });
		await expect(fail({ limits: { maxDurationMs: 500 } })).rejects.toMatchObject({ code: 'too_long' });
		await expect(fail({ limits: { streamThresholdBytes: 10 } })).rejects.toMatchObject({ code: 'too_large' });
		await expect(fail({ videoBitrate: -1 })).rejects.toBeInstanceOf(VideoExportError);
		// Bitrates are whole bits per second (mediabunny and WebCodecs refuse fractions): invalid, not "unsupported".
		await expect(fail({ videoBitrate: 2_500_000.5 })).rejects.toMatchObject({ code: 'invalid' });
		await expect(fail({ audioBitrate: 128_000.5 }, doc([scene('s', [], { durationMs: 1000 })], toneTrack()))).rejects.toMatchObject({ code: 'invalid' });
		// Loudness options are checked up front too, even when nothing sounds.
		await expect(fail({ loudness: { targetLufs: 5 } })).rejects.toMatchObject({ code: 'invalid' });
		await expect(fail({ loudness: { ceilingDb: Number.NaN }, audio: false })).rejects.toMatchObject({ code: 'invalid' });
		// planExport runs the same checks without a renderer, and says when a target is needed.
		expect(() => planExport(document, { format: 'webm', width: 7680, height: 4320 })).toThrow(VideoExportError);
		const plan = planExport(document, { format: 'webm', fps: FPS, width: 1920, height: 1080, limits: { streamThresholdBytes: 1000 } });
		expect(plan).toMatchObject({ width: 1920, height: 1080, fps: FPS, framesTotal: 10, durationMs: 1000, audio: false, needsTarget: true });
		expect(planExport(document, { format: 'webm' }).needsTarget).toBe(false);
	});

	it('restores the modes and drops its own pipeline when onProgress throws on the first event', async () => {
		const clip = await encodeTestVideo({ frames: 5, fps: 10, width: 32, height: 24 });
		const asset: AssetRef = { id: 'clip', kind: 'video', src: 'asset:clip.webm', mime: 'video/webm', width: 32, height: 24, durationMs: 500, hasAudio: false };
		const node: VideoNode = { id: 'v', type: 'video', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'clip', width: W, height: H, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: true };
		const document = doc([scene('s', [node], { durationMs: 500 })], { assets: { clip: asset } });
		const assets = memoryAssets({ clip });
		const renderer = await rendererFor(document, { assets });
		const clock = { mode: 'realtime' as 'realtime' | 'manual', setMode(mode: 'realtime' | 'manual') { this.mode = mode; } };
		const boom = new Error('host progress handler failed');
		await expect(
			exportVideo(document, {
				renderer,
				assets,
				format: 'webm',
				fps: FPS,
				clock,
				onProgress: (p) => {
					if (p.stage === 'prepare') throw boom;
				}
			})
		).rejects.toBe(boom);
		expect(clock.mode).toBe('realtime');
		expect(renderer.videoProvider()).toBeNull();
		// The same with a pipeline of the host's: back in preview mode.
		const pipeline = createMediaPipeline({ renderer, assets, mode: 'preview' });
		pipelines.push(pipeline);
		await expect(exportVideo(document, { renderer, assets, format: 'webm', fps: FPS, clock, onProgress: () => { throw boom; } })).rejects.toBe(boom);
		expect([pipeline.mode, clock.mode]).toEqual(['preview', 'realtime']);
	});

	it('streams into a target when the estimated size is over the threshold, and odd sizes round down to even', async () => {
		const document = doc([slidingScene('a', '#2050a0', 1000)]);
		const renderer = await rendererFor(document);
		let bytes = new Uint8Array(0);
		let closed = false;
		const target = new WritableStream<{ type: 'write'; data: Uint8Array; position: number }>({
			write(chunk) {
				const end = chunk.position + chunk.data.length;
				if (end > bytes.length) {
					const grown = new Uint8Array(end);
					grown.set(bytes);
					bytes = grown;
				}
				bytes.set(chunk.data, chunk.position);
			},
			close() {
				closed = true;
			}
		});
		const result = await exportVideo(document, { renderer, format: 'webm', fps: FPS, width: 161, height: 91, target, limits: { streamThresholdBytes: 1 } });
		expect(result).toBeNull();
		expect(closed).toBe(true);
		const decoded = await decode(new Blob([bytes]));
		expect(decoded.frames).toHaveLength(10);
		// 161 x 91 rounds down to 160 x 90.
		expect(decoded.frames[0]?.pixels.length).toBe(W * H * 4);
		expectColor(rgbAt((decoded.frames[0] as DecodedFrame).pixels, W, 100, 5), [0x20, 0x50, 0xa0], 16, 'streamed frame');
	});

	/** A target that records what reached it: writes, close (commit) or abort (discard). */
	function spyTarget() {
		const events: string[] = [];
		let written = 0;
		const stream = new WritableStream<{ type: 'write'; data: Uint8Array; position: number }>({
			write(chunk) {
				written += chunk.data.length;
			},
			close() {
				events.push('close');
			},
			abort() {
				events.push('abort');
			}
		});
		return { stream, events, written: () => written };
	}

	it('aborts the target (never commits a partial file) when a streamed export is aborted or fails', async () => {
		const document = doc([slidingScene('a', '#2050a0', 2000)]);
		const renderer = await rendererFor(document);
		// Abort mid-way, after the header and some frames were written.
		const mid = spyTarget();
		const controller = new AbortController();
		const midway = exportVideo(document, {
			renderer,
			format: 'webm',
			fps: FPS,
			target: mid.stream,
			// Over the threshold, so the file is streamed in either reading of `target`.
			limits: { streamThresholdBytes: 1 },
			signal: controller.signal,
			onProgress: (p) => {
				if (p.stage === 'video' && p.framesDone === 12) controller.abort();
			}
		});
		await expect(midway).rejects.toMatchObject({ name: 'AbortError' });
		expect(mid.written()).toBeGreaterThan(0);
		await vi.waitFor(() => expect(mid.events).toEqual(['abort']));
		expect(mid.stream.locked).toBe(false);
		// Aborted before anything was written (at 'prepare'): the target is aborted too, not left open.
		const early = spyTarget();
		const before = new AbortController();
		await expect(
			exportVideo(document, {
				renderer,
				format: 'webm',
				fps: FPS,
				target: early.stream,
				signal: before.signal,
				onProgress: (p) => {
					if (p.stage === 'prepare') before.abort();
				}
			})
		).rejects.toMatchObject({ name: 'AbortError' });
		await vi.waitFor(() => expect(early.events).toEqual(['abort']));
		// An error (not an abort) mid-export: aborted as well.
		const failing = spyTarget();
		const failure = new Error('progress handler failed');
		await expect(
			exportVideo(document, {
				renderer,
				format: 'webm',
				fps: FPS,
				target: failing.stream,
				limits: { streamThresholdBytes: 1 },
				onProgress: (p) => {
					if (p.stage === 'video' && p.framesDone === 3) throw failure;
				}
			})
		).rejects.toBe(failure);
		await vi.waitFor(() => expect(failing.events).toEqual(['abort']));
		// A finished export closes it.
		const done = spyTarget();
		await expect(exportVideo(document, { renderer, format: 'webm', fps: FPS, target: done.stream })).resolves.toBeNull();
		expect(done.events).toEqual(['close']);
	});

	it('stops an in-memory export with too_large once its encoded bytes pass the limit (the estimate is no bound)', async () => {
		const document = doc([slidingScene('a', '#c0a020', 2000)]);
		const renderer = await rendererFor(document);
		// 1 kbit/s estimates 250 bytes for 2 s; the real file (header, a key frame) is larger.
		expect(planExport(document, { format: 'webm', fps: FPS, videoBitrate: 1000, limits: { streamThresholdBytes: 400 } }).needsTarget).toBe(false);
		await expect(exportVideo(document, { renderer, format: 'webm', fps: FPS, videoBitrate: 1000, limits: { streamThresholdBytes: 400 } })).rejects.toMatchObject({ code: 'too_large' });
	});

	it('does not cache a failed encoder delay probe, closes its encoder and warns through onWarning', async () => {
		const encoders: AudioEncoder[] = [];
		const Original = globalThis.AudioEncoder;
		let failNext = true;
		class FlakyAudioEncoder extends Original {
			constructor(init: AudioEncoderInit) {
				super(init);
				encoders.push(this);
			}
			override encode(data: AudioData): void {
				if (failNext) {
					failNext = false;
					throw new Error('transient encoder failure');
				}
				super.encode(data);
			}
		}
		Object.assign(globalThis, { AudioEncoder: FlakyAudioEncoder });
		try {
			// A bitrate no other test uses, so nothing is cached for it yet.
			expect(await measureAudioEncoderDelay('opus', 'webm', 48_000, 96_001)).toBe(0);
			expect(encoders).toHaveLength(1);
			expect(encoders[0]?.state).toBe('closed');
			// Probed again (not a cached 0), and this time it works.
			await measureAudioEncoderDelay('opus', 'webm', 48_000, 96_001);
			expect(encoders).toHaveLength(2);
			await measureAudioEncoderDelay('opus', 'webm', 48_000, 96_001);
			expect(encoders).toHaveLength(2);
			// In an export, a failed probe is reported and the export still finishes.
			failNext = true;
			const document = doc([scene('s', [], { durationMs: 500 })], toneTrack());
			const assets = memoryAssets({ tone: toneWav });
			const renderer = await rendererFor(document, { assets });
			const warnings: [string, string][] = [];
			const blob = await exportVideo(document, { renderer, assets, format: 'webm', fps: FPS, audioBitrate: 96_002, onWarning: (id, message) => warnings.push([id, message]) });
			expect((await decode(blob)).audio).not.toBeNull();
			expect(warnings).toHaveLength(1);
			expect(warnings[0]?.[0]).toBe('');
			expect(warnings[0]?.[1]).toMatch(/encoder delay/u);
		} finally {
			Object.assign(globalThis, { AudioEncoder: Original });
		}
	});

	it('aborts the target stream (never commits) when output.finalize() fails with a non-abort error', async () => {
		const document = doc([slidingScene('a', '#2050a0', 500)]);
		const renderer = await rendererFor(document);
		const target = spyTarget();
		const Original = globalThis.VideoEncoder;
		let finalizedStarted = false;
		class FailingFlushVideoEncoder extends Original {
			override async flush(): Promise<void> {
				if (finalizedStarted) throw new Error('encoder flush failed during finalize');
				await super.flush();
			}
		}
		Object.assign(globalThis, { VideoEncoder: FailingFlushVideoEncoder });
		try {
			await expect(
				exportVideo(document, {
					renderer,
					format: 'webm',
					fps: FPS,
					target: target.stream,
					limits: { streamThresholdBytes: 1 },
					onProgress: (p) => {
						if (p.stage === 'finalize') finalizedStarted = true;
					}
				})
			).rejects.toThrow('encoder flush failed during finalize');
			await vi.waitFor(() => expect(target.events).toEqual(['abort']));
		} finally {
			Object.assign(globalThis, { VideoEncoder: Original });
		}
	});

	it('renders doc.background behind 3D transitions on a default non-transparent renderer', async () => {
		const document = doc(
			[
				scene('a', [rect('ra', { width: W, height: H, fill: '#ff0000' })], { durationMs: 500 }),
				scene('b', [rect('rb', { width: W, height: H, fill: '#0000ff' })], {
					durationMs: 500,
					transitionIn: { kind: 'flip3d', durationMs: 400, easing: 'linear' }
				})
			],
			{ background: '#20c060' }
		);
		// Default renderer (transparent: false): flip3d at progress 0.5 is edge-on and exposes the document background.
		const renderer = await rendererFor(document);
		const decoded = await decode(await exportVideo(document, { renderer, format: 'webm', fps: FPS, audio: false }));
		// Frame 3 is at 300 ms -> progress 0.5 of the 400 ms transition (100..500 ms).
		const frame = decoded.frames[3] as DecodedFrame;
		expectColor(rgbAt(frame.pixels, W, 10, 10), [0x20, 0xc0, 0x60], 24, '3D transition background');
	});

	it('exports very short audio documents without writing an empty audio track when priming exceeds duration', async () => {
		const shortWav = wavBytes([signal(0.02, RATE, (t) => 0.3 * Math.sin(2 * Math.PI * 440 * t))], RATE);
		const document = doc([scene('s', [rect('r', { width: W, height: H, fill: '#4080c0' })], { durationMs: 20 })], {
			assets: { short: { id: 'short', kind: 'audio', src: 'asset:short.wav', mime: 'audio/wav', durationMs: 20 } },
			audioTracks: [{ id: 't', name: 'Short', clips: [{ assetId: 'short', startMs: 0, trimInMs: 0, durationMs: 20, volume: 1 }] }]
		});
		const assets = memoryAssets({ short: shortWav });
		const renderer = await rendererFor(document, { assets });
		// A 1-frame (100 ms at 10 fps) or 20 ms document at 50 fps must finish cleanly without muxer errors.
		const blob = await exportVideo(document, { renderer, assets, format: 'mp4', fps: 50 });
		const decoded = await decode(blob);
		expect(decoded.frames).toHaveLength(1);
	});
});
