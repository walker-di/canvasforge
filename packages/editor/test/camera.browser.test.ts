// CF-309: exports always draw through the scene camera, whatever the stage view: the PNG, the
// video frames (real renderer, @canvasforge/video, decoded with mediabunny) and the stage in the
// camera view show the cropped scene; the canvas view shows the whole scene canvas.
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { colorDistance, testCodec, type Rgb } from '../../video/test/media.js';
import { createEditor, createMemoryAssetLoader, type CFDocument, type Editor } from '../src/index.js';
import { doc, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];

beforeAll(async () => {
	expect(await testCodec(), 'VP9 or VP8 encode + decode in this browser').not.toBeNull();
});

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

const RED: Rgb = [0xd0, 0x20, 0x20];
const BLUE: Rgb = [0x20, 0x40, 0xd0];

/** 96 x 64: left half red, right half blue; the camera frames the right half's top quarter... then pans. */
function halves(): CFDocument {
	return doc(
		[
			scene('a', 1000, [rect('left', { width: 48, height: 64, fill: '#d02020' }), rect('right', { width: 48, height: 64, fill: '#2040d0', transform: { x: 48, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } })], {
				camera: { rect: { keyframes: [{ atMs: 0, value: { x: 0.5, y: 0, w: 0.5, h: 0.5 } }, { atMs: 1000, value: { x: 0, y: 0.5, w: 0.5, h: 0.5 } }] } }
			})
		],
		{ width: 96, height: 64, fps: 25 }
	);
}

async function pngColour(blob: Blob, fx: number, fy: number): Promise<Rgb> {
	const bitmap = await createImageBitmap(blob);
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context.drawImage(bitmap, 0, 0);
	const data = context.getImageData(Math.floor(bitmap.width * fx), Math.floor(bitmap.height * fy), 1, 1).data;
	bitmap.close();
	return [data[0]!, data[1]!, data[2]!];
}

async function frameColours(blob: Blob): Promise<Rgb[]> {
	const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error('no video track');
		const canvas = new OffscreenCanvas(track.displayWidth, track.displayHeight);
		const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
		const out: Rgb[] = [];
		for await (const sample of new VideoSampleSink(track).samples()) {
			sample.draw(context, 0, 0);
			sample.close();
			// A quarter in from the left, at mid height: inside the camera frame's left half.
			const data = context.getImageData(canvas.width >> 2, canvas.height >> 1, 1, 1).data;
			out.push([data[0]!, data[1]!, data[2]!]);
		}
		return out;
	} finally {
		input.dispose();
	}
}

describe('camera in exports (CF-309, browser)', () => {
	it('PNG export and the camera view show the cropped scene; the canvas view shows the whole canvas', async () => {
		const editor = await createEditor({ document: halves(), assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1, scheduler: manualScheduler(), interactive: false });
		editors.push(editor);
		await editor.whenIdle();
		const stage = async (fx: number): Promise<Rgb> => {
			const pixels = await editor.renderer.readPixels();
			const at = (Math.floor(pixels.height / 2) * pixels.width + Math.floor(pixels.width * fx)) * 4;
			return [pixels.pixels[at]!, pixels.pixels[at + 1]!, pixels.pixels[at + 2]!];
		};
		// Canvas view: red on the left, blue on the right.
		expect(await stage(0.1)).toEqual([0xd0, 0x20, 0x20]);
		for (const view of ['canvas', 'camera'] as const) {
			editor.camera.setView(view);
			const png = await editor.export.png();
			// At 0 ms the camera frames the top right quarter: all blue.
			expect(colorDistance(await pngColour(png, 0.1, 0.5), BLUE), view).toBeLessThanOrEqual(2);
			expect(colorDistance(await pngColour(png, 0.9, 0.5), BLUE), view).toBeLessThanOrEqual(2);
		}
		// Camera view on the stage: cropped too.
		await editor.whenIdle();
		expect(await stage(0.1)).toEqual([0x20, 0x40, 0xd0]);
		// At the end the camera frames the bottom left quarter: all red.
		editor.seek(1000);
		await editor.whenIdle();
		expect(await stage(0.9)).toEqual([0xd0, 0x20, 0x20]);
		editor.camera.setView('canvas');
		await editor.whenIdle();
		expect(await stage(0.9)).toEqual([0x20, 0x40, 0xd0]);
	});

	it('video frames show the camera move in either view', async () => {
		const editor = await createEditor({ document: halves(), assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1, scheduler: manualScheduler(), interactive: false });
		editors.push(editor);
		editor.camera.setView('canvas');
		const capability = await editor.export.canVideo('webm');
		expect(capability.supported, capability.reasons.join('; ')).toBe(true);
		const blob = await editor.export.video({ format: 'webm', fps: 10, audio: false });
		const colours = await frameColours(blob as Blob);
		expect(colours).toHaveLength(10);
		// The sampled point (x = 1/4 of the output) maps to scene x = rect.x + rect.w / 4: blue while the
		// camera is still on the right half (rect.x > 0.25), red once it has passed x = 0.25 / 0.75.
		colours.forEach((rgb, k) => {
			const rectX = 0.5 * (1 - (k * 100) / 1000);
			const sceneX = rectX + 0.5 / 4;
			if (Math.abs(sceneX - 0.5) < 0.06) return;
			const expected = sceneX > 0.5 ? BLUE : RED;
			expect(colorDistance(rgb, expected), `frame ${k}: ${rgb.join(',')}`).toBeLessThanOrEqual(24);
		});
	});
});
