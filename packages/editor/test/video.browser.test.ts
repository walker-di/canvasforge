// CF-303: video in the editor with the PixiJS renderer: lazy media module, insertVideo (one undo
// step, limits), exact frames while paused / scrubbing and in PNG exports.
import type { PixelData } from '@canvasforge/renderer-pixi';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { colorDistance, encodeTestVideo, frameColor, testCodec, type Rgb } from '../../video/test/media.js';
import { createEditor, createMemoryAssetLoader, loadMediaModule, type Editor, type EditorOptions } from '../src/index.js';
import { doc, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];
let clip: Uint8Array;

beforeAll(async () => {
	expect(await testCodec(), 'VP9 or VP8 encode + decode in this browser').not.toBeNull();
	clip = await encodeTestVideo({ frames: 8, fps: 10 });
});

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

async function make(options: Partial<EditorOptions> = {}): Promise<Editor> {
	const editor = await createEditor({
		document: doc([scene('s', 1000, [])]),
		assets: createMemoryAssetLoader({}),
		fonts: { ensure: async () => {} },
		resolution: 1,
		scheduler: manualScheduler(),
		interactive: false,
		...options
	});
	editors.push(editor);
	return editor;
}

function webm(bytes: Uint8Array = clip, name = 'clip.webm'): File {
	return new File([new Uint8Array(bytes)], name, { type: 'video/webm' });
}

function centre(pixels: PixelData): Rgb {
	const i = (Math.floor(pixels.height / 2) * pixels.width + Math.floor(pixels.width / 2)) * 4;
	return [pixels.pixels[i] as number, pixels.pixels[i + 1] as number, pixels.pixels[i + 2] as number];
}

function expectFrame(actual: Rgb, index: number, label: string): void {
	expect(colorDistance(actual, frameColor(index)), `${label}: got ${actual.join(',')}`).toBeLessThanOrEqual(14);
}

describe('editor video (CF-303)', () => {
	it('does not load the media module for a document without video', async () => {
		const media = vi.fn(loadMediaModule);
		const editor = await make({ document: doc([scene('s', 1000, [rect('r')])]), media });
		await editor.whenIdle();
		editor.commands.addScene();
		await editor.whenIdle();
		expect(media).not.toHaveBeenCalled();
		expect(editor.media).toBeNull();
	});

	it('inserts a video as one undo step and shows exact frames while paused and scrubbing', async () => {
		const media = vi.fn(loadMediaModule);
		const editor = await make({ media });
		const { nodeId, assetId } = await editor.insertVideo(webm());
		expect(media).toHaveBeenCalledTimes(1);
		const document = editor.store.get();
		expect(document.assets[assetId]).toMatchObject({ kind: 'video', mime: 'video/webm', width: 64, height: 48, durationMs: 800, hasAudio: false });
		expect(document.assets[assetId]?.src).toMatch(/^blob:/u);
		const node = document.scenes[0]?.layers[0]?.children.find((child) => child.id === nodeId);
		expect(node).toMatchObject({ type: 'video', name: 'clip', trimInMs: 0, playbackRate: 1, loop: false, muted: true });
		expect(editor.media?.mode).toBe('exact');

		for (const [ms, index] of [
			[0, 0],
			[350, 3],
			[120, 1],
			[799, 7],
			[200, 2]
		] as const) {
			editor.seek(ms);
			await editor.whenIdle();
			expectFrame(centre(await editor.renderer.readPixels()), index, `scrub ${ms} ms`);
		}
		const png = await createImageBitmap(await editor.export.png());
		const canvas = new OffscreenCanvas(png.width, png.height);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(png, 0, 0);
		png.close();
		const data = context.getImageData(32, 24, 1, 1).data;
		expectFrame([data[0] as number, data[1] as number, data[2] as number], 2, 'png export');

		expect(editor.undo()).toBe(true);
		const undone = editor.store.get();
		expect(undone.assets[assetId]).toBeUndefined();
		expect(undone.scenes[0]?.layers[0]?.children).toEqual([]);
		expect(editor.redo()).toBe(true);
		expect(editor.store.get().assets[assetId]).toBeDefined();
	});

	it('loads the media module for a document that already has video and plays in preview mode', async () => {
		const editor = await make();
		const { assetId } = await editor.insertVideo(webm());
		const saved = editor.store.get();
		const second = await make({ document: saved, assets: createMemoryAssetLoader({ [assetId]: clip }) });
		await vi.waitFor(() => expect(second.media).not.toBeNull());
		second.seek(450);
		await second.whenIdle();
		expectFrame(centre(await second.renderer.readPixels()), 4, 'loaded document');
		second.play();
		await second.whenIdle();
		expect(second.media?.mode).toBe('preview');
		second.pause();
		await second.whenIdle();
		expect(second.media?.mode).toBe('exact');
	});

	it('rejects files over the limits, other types and video when media is off', async () => {
		const editor = await make();
		await expect(editor.insertVideo(new File(['x'], 'a.mov', { type: 'video/quicktime' }))).rejects.toMatchObject({ code: 'unsupported' });
		await expect(editor.insertVideo(webm(), { maxBytes: 100 })).rejects.toMatchObject({ code: 'too_large' });
		await expect(editor.insertVideo(webm(), { maxDurationMs: 500 })).rejects.toMatchObject({ code: 'too_long' });
		await expect(editor.insertVideo(webm(new Uint8Array(256).fill(3)))).rejects.toMatchObject({ code: 'unsupported' });
		const limited = await make({ videoLimits: { maxDurationMs: 100 } });
		await expect(limited.insertVideo(webm())).rejects.toMatchObject({ code: 'too_long' });
		const off = await make({ media: false });
		await expect(off.insertVideo(webm())).rejects.toMatchObject({ code: 'unsupported' });
		expect(off.media).toBeNull();
		expect(editor.store.get().assets).toEqual({});
	});
});
