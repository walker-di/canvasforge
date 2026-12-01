// CF-303: the media pipeline driving a real renderer-pixi renderer (WebGL): decoded frame colour,
// crop, opacity, transitions, the placeholder without a provider, and cleanup.
import type { AssetRef, Scene, VideoNode } from '@canvasforge/core';
import type { PixelData, VideoFrameRequest } from '@canvasforge/renderer-pixi';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, doc, identity, makeRenderer, memoryAssets, px, scene } from '../../renderer-pixi/test/helpers.js';
import { createMediaPipeline, type MediaPipeline } from '../src/index.js';
import { colorDistance, encodeTestVideo, frameColor, rightColor, testCodec, type Rgb } from './media.js';

const ASSET: AssetRef = { id: 'clip', kind: 'video', src: 'asset:clip.webm', mime: 'video/webm', width: 64, height: 48, durationMs: 800, hasAudio: false };

function video(extra: Partial<VideoNode> = {}): VideoNode {
	return {
		id: 'v',
		type: 'video',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		assetId: ASSET.id,
		width: 64,
		height: 64,
		trimInMs: 0,
		playbackRate: 1,
		loop: false,
		volume: 1,
		muted: true,
		...extra
	};
}

let split: Uint8Array;
const pipelines: MediaPipeline[] = [];

beforeAll(async () => {
	expect(await testCodec(), 'VP9 or VP8 encode + decode in this browser').not.toBeNull();
	split = await encodeTestVideo({ frames: 8, fps: 10, split: true });
});

afterEach(async () => {
	for (const pipeline of pipelines.splice(0)) {
		pipeline.destroy();
		await pipeline.whenReady();
	}
	cleanup();
});

async function setup(scenes: Scene[], withPipeline = true) {
	const assets = memoryAssets({ [ASSET.id]: split });
	const renderer = await makeRenderer({ assets });
	renderer.setDocument(doc(scenes, { assets: { [ASSET.id]: ASSET } }));
	let pipeline: MediaPipeline | undefined;
	if (withPipeline) {
		pipeline = createMediaPipeline({ renderer, assets, onWarning: () => undefined });
		pipelines.push(pipeline);
	}
	return { renderer, pipeline };
}

function rgb(pixels: PixelData, x: number, y: number): Rgb {
	const [r, g, b] = px(pixels, x, y);
	return [r, g, b];
}

function expectColor(actual: Rgb, expected: Rgb, tolerance = 14, label = ''): void {
	expect(colorDistance(actual, expected), `${label} got ${actual.join(',')}, expected ${expected.join(',')}`).toBeLessThanOrEqual(tolerance);
}

function scaled(color: Rgb, factor: number): Rgb {
	return [color[0] * factor, color[1] * factor, color[2] * factor];
}

describe('renderer + media pipeline', () => {
	it('draws the decoded frame of each time, awaited by renderAt, renderScene and whenReady', async () => {
		const { renderer, pipeline } = await setup([scene('s', [video()])]);
		for (const [ms, index] of [
			[0, 0],
			[250, 2],
			[120, 1],
			[799, 7],
			[950, 7]
		] as const) {
			await renderer.renderAt(ms);
			const pixels = await renderer.readPixels();
			expectColor(rgb(pixels, 12, 32), frameColor(index), 14, `${ms} ms left`);
			expectColor(rgb(pixels, 52, 32), rightColor(index), 14, `${ms} ms right`);
		}
		await renderer.renderScene('s', 450);
		await renderer.whenReady();
		expectColor(rgb(await renderer.readPixels(), 12, 32), frameColor(4));
		expect(renderer.stats().videoTextures).toBe(1);
		const blob = await renderer.extract();
		expect(blob.size).toBeGreaterThan(0);
		expect(pipeline?.stats().openFrames).toBeLessThanOrEqual(1);
	});

	it('crops the frame and applies opacity', async () => {
		// The right half of the frame stretched over the node.
		const cropped = await setup([scene('s', [video({ crop: { x: 0.5, y: 0, w: 0.5, h: 1 } })])]);
		await cropped.renderer.renderAt(300);
		const pixels = await cropped.renderer.readPixels();
		expectColor(rgb(pixels, 4, 32), rightColor(3), 14, 'crop left edge');
		expectColor(rgb(pixels, 60, 32), rightColor(3), 14, 'crop right edge');
		cleanup();
		const faded = await setup([scene('s', [video({ opacity: 0.5 })], { background: '#000000' })]);
		await faded.renderer.renderAt(0);
		expectColor(rgb(await faded.renderer.readPixels(), 12, 32), scaled(frameColor(0), 0.5), 14, 'opacity');
	});

	it('draws videos of both scenes during a crossfade', async () => {
		const a = scene('a', [video()], { durationMs: 1000 });
		const b = scene('b', [], { background: '#000000', transitionIn: { kind: 'crossfade', durationMs: 200 } });
		const { renderer } = await setup([a, b]);
		// 900 ms: midway through the transition; scene a's video shows its held last frame (7, ended at 800).
		await renderer.renderAt(900);
		expectColor(rgb(await renderer.readPixels(), 12, 32), scaled(frameColor(7), 0.5), 14, 'outgoing at 0.5');
		await renderer.renderAt(820);
		expectColor(rgb(await renderer.readPixels(), 12, 32), scaled(frameColor(7), 0.9), 14, 'outgoing at 0.1');
		await renderer.renderAt(1000);
		expectColor(rgb(await renderer.readPixels(), 12, 32), [0, 0, 0], 4, 'incoming only');
		expect(renderer.stats().videoTextures).toBe(0);
	});

	it('marks the incoming scene of a transition as held (a still frame), and only that scene', async () => {
		const a = scene('a', [video({ id: 'va' })], { durationMs: 1000 });
		const b = scene('b', [video({ id: 'vb' })], { transitionIn: { kind: 'crossfade', durationMs: 200 } });
		const { renderer, pipeline } = await setup([a, b]);
		const prepare = vi.spyOn(pipeline as MediaPipeline, 'prepare');
		const held = (): Record<string, boolean> =>
			Object.fromEntries((prepare.mock.lastCall?.[0] as VideoFrameRequest[]).map((request) => [request.nodeId, request.held === true]));
		await renderer.renderAt(900);
		expect(held()).toEqual({ va: false, vb: true });
		await renderer.renderAt(1100);
		expect(held()).toEqual({ vb: false });
	});

	it('draws the <video> element in preview mode once it has data', async () => {
		const clock = { playing: false, rate: 1 };
		const assets = memoryAssets({ [ASSET.id]: split });
		const renderer = await makeRenderer({ assets });
		renderer.setDocument(doc([scene('s', [video()])], { assets: { [ASSET.id]: ASSET } }));
		const pipeline = createMediaPipeline({ renderer, assets, clock, mode: 'preview' });
		pipelines.push(pipeline);
		await renderer.renderAt(350);
		await pipeline.whenReady();
		await renderer.renderAt(350);
		const element = pipeline.previewElement('v') as HTMLVideoElement;
		expect(element).toBeInstanceOf(HTMLVideoElement);
		if (element.readyState < 2 || element.seeking) {
			await new Promise<void>((resolve) => element.addEventListener('seeked', () => resolve(), { once: true }));
		}
		await renderer.renderAt(350);
		expect(pipeline.frame('v')?.resource).toBe(element);
		expectColor(rgb(await renderer.readPixels(), 12, 32), frameColor(3), 20, 'preview frame');
	});

	it('keeps the placeholder without a provider and after the pipeline is destroyed', async () => {
		const { renderer } = await setup([scene('s', [video()])], false);
		await renderer.renderAt(0);
		const placeholder = rgb(await renderer.readPixels(), 12, 32);
		expect(colorDistance(placeholder, frameColor(0))).toBeGreaterThan(40);
		expect(renderer.stats().videoTextures).toBe(0);
		const pipeline = createMediaPipeline({ renderer, assets: memoryAssets({ [ASSET.id]: split }) });
		await renderer.renderAt(0);
		expectColor(rgb(await renderer.readPixels(), 12, 32), frameColor(0));
		pipeline.destroy();
		await pipeline.whenReady();
		expect(renderer.videoProvider()).toBeNull();
		await renderer.renderAt(0);
		expectColor(rgb(await renderer.readPixels(), 12, 32), placeholder, 2, 'placeholder again');
		expect(renderer.stats().videoTextures).toBe(0);
	});
});
