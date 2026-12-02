// CF-308: 3D in the editor with the real renderer, @canvasforge/renderer-3d and Three: loaded only
// when the document has 3D, drawn on the stage, and present in PNG and video exports (frames by
// scene time, the same whatever order the export seeks in).
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSyntheticGlb } from '../../../scripts/synthetic-gltf.js';
import type { Model3dBridgeApi } from '@canvasforge/renderer-3d';
import { createEditor, createMemoryAssetLoader, createModel3dElement, loadModel3dModule, type Editor, type SvgExporter } from '../src/index.js';
import { doc, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

/** Mean colour of the pixels in a box around the centre of an image's RGBA. */
function centre(data: Uint8ClampedArray, width: number, height: number, half = 4): [number, number, number] {
	const sum = [0, 0, 0];
	let count = 0;
	for (let y = (height >> 1) - half; y < (height >> 1) + half; y++) {
		for (let x = (width >> 1) - half; x < (width >> 1) + half; x++) {
			const i = (y * width + x) * 4;
			for (let c = 0; c < 3; c++) sum[c] += data[i + c] as number;
			count++;
		}
	}
	return sum.map((value) => Math.round(value / count)) as [number, number, number];
}

async function pngPixels(blob: Blob): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
	const bitmap = await createImageBitmap(blob);
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context.drawImage(bitmap, 0, 0);
	return { width: bitmap.width, height: bitmap.height, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
}

const cubeScene = () => {
	const cube = createModel3dElement('m', { kind: 'primitive', shape: 'cube' }, { width: 128, height: 128 }, { x: 64, y: 64 });
	return { ...cube, environment: 'none' as const, rotX: 20, rotY: 30 };
};

describe('editor 3D (CF-308, browser)', () => {
	it('does not load the 3D module for a 2D document', async () => {
		const loader = vi.fn(loadModel3dModule);
		const editor = await createEditor({ document: doc([scene('s', 500, [rect('r')])]), assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1, scheduler: manualScheduler(), interactive: false, model3d: loader });
		editors.push(editor);
		await editor.export.png();
		expect(loader).not.toHaveBeenCalled();
		expect(editor.renderer.model3dBridge()).toBeNull();
	});

	it('draws a 3D node into the PNG export over the background, under a 2D node', async () => {
		const document = doc([scene('s', 1000, [rect('bg', { width: 128, height: 128, fill: '#ffffff' }), cubeScene(), rect('dot', { width: 8, height: 8, fill: '#ff0000', transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } })])], { width: 128, height: 128 });
		const editor = await createEditor({ document, assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1, scheduler: manualScheduler(), interactive: false });
		editors.push(editor);
		const png = await pngPixels(await editor.export.png());
		const [r, g, b] = centre(png.data, png.width, png.height);
		// The blue cube covers the white background at the centre.
		expect(b).toBeGreaterThan(r + 40);
		expect(g).toBeLessThan(200);
		// The red 2D dot in the corner is above everything.
		expect([...png.data.subarray(4 * (2 * png.width + 2), 4 * (2 * png.width + 2) + 3)]).toEqual([255, 0, 0]);
		expect(editor.renderer.model3dBridge()).not.toBeNull();
	});

	it('draws the 3D node again by itself once the stage bridge gets its WebGL context back', async () => {
		const document = doc([scene('s', 1000, [rect('bg', { width: 128, height: 128, fill: '#ffffff' }), cubeScene()])], { width: 128, height: 128 });
		const editor = await createEditor({ document, assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1, interactive: false });
		editors.push(editor);
		// The bridge loads three.js lazily: on a loaded CI runner that takes longer than waitFor's 1 s default.
		await vi.waitFor(() => expect(editor.renderer.model3dBridge()).not.toBeNull(), { timeout: 10_000 });
		await editor.whenIdle();
		const blue = async (): Promise<boolean> => {
			const pixels = await editor.renderer.readPixels();
			const [r, g, b] = centre(pixels.pixels, pixels.width, pixels.height);
			return b > r + 40 && g < 200;
		};
		await vi.waitFor(async () => expect(await blue()).toBe(true), { timeout: 10_000 });
		const bridge = editor.renderer.model3dBridge() as Model3dBridgeApi;
		const lose = bridge.renderer.getContext().getExtension('WEBGL_lose_context')!;
		lose.loseContext();
		await vi.waitFor(() => expect(bridge.stats().contextLost).toBe(true));
		// A frame drawn while the 3D context is lost shows the placeholder.
		editor.seek(100);
		await editor.whenIdle();
		expect(await blue()).toBe(false);
		// Paused, nothing else asks for a frame: the restore alone brings the cube back.
		lose.restoreContext();
		await vi.waitFor(() => expect(bridge.stats().contextLost).toBe(false));
		await vi.waitFor(async () => expect(await blue()).toBe(true), { timeout: 3000 });
	});

	it('rasterises a 3D node into the SVG export through a bridge of its own, destroyed afterwards', async () => {
		const document = doc([scene('s', 1000, [rect('bg', { width: 128, height: 128, fill: '#ffffff' }), cubeScene()])], { width: 128, height: 128 });
		const bridges: Model3dBridgeApi[] = [];
		const model3d = async () => {
			const module = await loadModel3dModule();
			return {
				...module,
				createModel3dBridge: (options: Parameters<typeof module.createModel3dBridge>[0]) => {
					const bridge = module.createModel3dBridge(options);
					bridges.push(bridge);
					return bridge;
				}
			};
		};
		const rasters: string[] = [];
		const svgExporter: SvgExporter = async (input) => {
			// The box is in the node's own coordinates: the whole 64 px node.
			rasters.push(await input.rasterize('m', { sceneId: input.sceneId, localMs: input.localMs, box: { x: 0, y: 0, width: 64, height: 64 } }));
			return { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', warnings: [] };
		};
		const editor = await createEditor({ document, assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1, scheduler: manualScheduler(), interactive: false, model3d, svgExporter });
		editors.push(editor);
		await editor.export.svg();
		expect(rasters).toHaveLength(1);
		const png = await pngPixels(await (await fetch(rasters[0] as string)).blob());
		// The blue cube, not the grey placeholder, at the centre of the raster.
		const [r, g, b] = centre(png.data, png.width, png.height);
		expect(b).toBeGreaterThan(r + 40);
		expect(g).toBeLessThan(200);
		// One bridge for the stage, one for the export's rasterizer, which is destroyed with it.
		const exportBridges = bridges.filter((bridge) => bridge !== editor.renderer.model3dBridge());
		expect(exportBridges).toHaveLength(1);
		expect(() => exportBridges[0]!.draw('m', 0, { width: 8, height: 8 })).toThrow(/destroyed/u);
	});

	it('exports a video whose frames show the animated glTF by scene time', async () => {
		const glb = buildSyntheticGlb();
		const node = { ...createModel3dElement('g', { kind: 'asset', assetId: 'gem' }, { width: 128, height: 128 }, { x: 64, y: 64 }), environment: 'none' as const, autoSpin: { axis: 'y' as const, degPerSec: 180 } };
		const document = doc([scene('s', 1000, [rect('bg', { width: 128, height: 128, fill: '#000000' }), node])], {
			width: 128,
			height: 128,
			fps: 10,
			assets: { gem: { id: 'gem', kind: 'model3d', src: 'asset:gem.glb', mime: 'model/gltf-binary' } }
		});
		const editor = await createEditor({ document, assets: createMemoryAssetLoader({ gem: glb }), fonts: { ensure: async () => {} }, resolution: 1, scheduler: manualScheduler(), interactive: false });
		editors.push(editor);
		const capability = await editor.export.canVideo('webm');
		expect(capability.supported, capability.reasons.join('; ')).toBe(true);
		const blob = (await editor.export.video({ format: 'webm', fps: 10 })) as Blob;
		const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
		const lit: number[] = [];
		const frames: Uint8ClampedArray[] = [];
		try {
			const track = await input.getPrimaryVideoTrack();
			const canvas = new OffscreenCanvas(track!.displayWidth, track!.displayHeight);
			const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
			for await (const sample of new VideoSampleSink(track!).samples()) {
				sample.draw(context, 0, 0);
				sample.close();
				const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
				frames.push(data);
				let count = 0;
				for (let i = 0; i < data.length; i += 4) if ((data[i] as number) + (data[i + 1] as number) + (data[i + 2] as number) > 90) count++;
				lit.push(count);
			}
		} finally {
			input.dispose();
		}
		expect(frames).toHaveLength(10);
		// Every frame shows the model (lit pixels on the black background), and it moves between frames.
		for (const count of lit) expect(count).toBeGreaterThan(400);
		let moved = 0;
		for (let i = 0; i < (frames[0] as Uint8ClampedArray).length; i += 4) if (Math.abs((frames[0] as Uint8ClampedArray)[i]! - (frames[5] as Uint8ClampedArray)[i]!) > 40) moved++;
		expect(moved).toBeGreaterThan(100);
	});
});
