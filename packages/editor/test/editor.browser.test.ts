import type { PixelData } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, createMemoryAssetLoader, type Editor, type SvgExporter, type SvgExportInput } from '../src/index.js';
import { doc, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];
const mounts: HTMLElement[] = [];

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
	for (const mount of mounts.splice(0)) mount.remove();
});

function pixel(data: PixelData, x: number, y: number): number[] {
	const i = (y * data.width + x) * 4;
	return [...data.pixels.slice(i, i + 4)];
}

function expectColor(data: PixelData, x: number, y: number, expected: number[]): void {
	const actual = pixel(data, x, y);
	expect(
		actual.every((value, index) => Math.abs(value - (expected[index] as number)) <= 2),
		`pixel (${x}, ${y}) = [${actual.join(', ')}], expected [${expected.join(', ')}]`
	).toBe(true);
}

/** Two 1-second scenes: a red full-canvas rect, then a blue one (hard cut). */
function twoScenes() {
	return doc([
		scene('red', 1000, [rect('r', { width: 64, height: 48, fill: '#ff0000' })]),
		scene('blue', 1000, [rect('b', { width: 64, height: 48, fill: '#0000ff' })])
	]);
}

function makeMount(): HTMLElement {
	const mount = document.createElement('div');
	mount.style.width = '320px';
	mount.style.height = '240px';
	document.body.appendChild(mount);
	mounts.push(mount);
	return mount;
}

describe('editor with the PixiJS renderer', () => {
	it('draws the active scene, switches scenes while playing, exports and cleans up', async () => {
		const mount = makeMount();
		const scheduler = manualScheduler();
		const errors: unknown[] = [];
		const editor = await createEditor({
			document: twoScenes(),
			mount,
			assets: createMemoryAssetLoader({}),
			fonts: { ensure: async () => {} },
			resolution: 1,
			scheduler
		});
		editors.push(editor);
		editor.on('error', (error) => errors.push(error));

		expect(editor.canvas.parentElement).toBe(mount);
		expect([editor.canvas.width, editor.canvas.height]).toEqual([64, 48]);
		// Fit: min(320 / 64, 240 / 48) = 5.
		expect(editor.getState()).toMatchObject({ zoom: 'fit', displayScale: 5 });
		expect([editor.canvas.style.width, editor.canvas.style.height]).toEqual(['320px', '240px']);

		await editor.whenIdle();
		expectColor(await editor.renderer.readPixels(), 32, 24, [255, 0, 0, 255]);

		editor.play();
		scheduler.frame(0);
		scheduler.frame(400);
		await editor.whenIdle();
		expect(editor.getState()).toMatchObject({ activeSceneId: 'red', playing: true, timeMs: 400 });
		expectColor(await editor.renderer.readPixels(), 32, 24, [255, 0, 0, 255]);

		scheduler.frame(1300);
		await editor.whenIdle();
		expect(editor.getState()).toMatchObject({ activeSceneId: 'blue', activeSceneIndex: 1, playing: true, timeMs: 1300, sceneLocalMs: 300 });
		expectColor(await editor.renderer.readPixels(), 32, 24, [0, 0, 255, 255]);

		editor.pause();
		const stats = editor.renderer.stats();
		expect(stats.scenesRetained).toBeGreaterThanOrEqual(1);
		expect(stats.scenesRetained).toBeLessThanOrEqual(2);
		expect(stats.texturesLive).toBe(0);

		const png = await editor.export.png({ sceneId: 'red', scale: 2 });
		expect(png.type).toBe('image/png');
		const bitmap = await createImageBitmap(png);
		expect([bitmap.width, bitmap.height]).toEqual([128, 96]);
		bitmap.close();
		await editor.whenIdle();
		// The stage shows the active (blue) scene again after the export.
		expectColor(await editor.renderer.readPixels(), 32, 24, [0, 0, 255, 255]);

		// An edit through a command reaches the renderer through patches.
		editor.commands.addScene();
		await editor.whenIdle();
		expect(editor.getState()).toMatchObject({ activeSceneIndex: 2 });
		expectColor(await editor.renderer.readPixels(), 32, 24, [0, 0, 0, 255]);
		editor.undo();
		await editor.whenIdle();
		expectColor(await editor.renderer.readPixels(), 32, 24, [0, 0, 255, 255]);

		expect(errors).toEqual([]);
		const canvas = editor.canvas;
		editor.destroy();
		editor.destroy();
		expect(mount.childElementCount).toBe(0);
		expect(canvas.isConnected).toBe(false);
		expect(() => editor.renderer.stats()).toThrow('renderer destroyed');
	});

	it('mount / unmount move the canvas and fit follows the new mount', async () => {
		const first = makeMount();
		const second = makeMount();
		second.style.width = '128px';
		second.style.height = '200px';
		const editor = await createEditor({
			document: twoScenes(),
			assets: createMemoryAssetLoader({}),
			fonts: { ensure: async () => {} },
			resolution: 1
		});
		editors.push(editor);
		expect(editor.canvas.isConnected).toBe(false);
		editor.mount(first);
		expect(editor.getState().displayScale).toBe(5);
		editor.mount(second);
		expect(first.childElementCount).toBe(0);
		expect(editor.canvas.parentElement).toBe(second);
		expect(editor.getState().displayScale).toBe(2);
		second.style.width = '64px';
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		expect(editor.getState().displayScale).toBe(1);
		editor.setZoom(3);
		expect(editor.canvas.style.width).toBe('192px');
		editor.unmount();
		editor.unmount();
		expect(second.childElementCount).toBe(0);
	});
});

describe('export.svg (CF-207)', () => {
	it('hands the host exporter the document, playhead, shared measurer, asset loader and a disposable node rasterizer', async () => {
		const inputs: SvgExportInput[] = [];
		const rasters: string[] = [];
		const svgExporter: SvgExporter = async (input) => {
			inputs.push(input);
			rasters.push(await input.rasterize(input.sceneId === 'red' ? 'r' : 'b', { sceneId: input.sceneId, localMs: input.localMs, box: { x: 0, y: 0, width: 64, height: 48 } }));
			const bytes = await input.loadAsset({ id: 'inline', kind: 'image', src: 'data:image/png;base64,iVBORw0KGgo=', mime: 'image/png' });
			return { svg: `<svg xmlns="http://www.w3.org/2000/svg"><!-- ${bytes.length} --></svg>`, warnings: [{ nodeId: 'b', type: 'shape', reason: 'not_expressible', message: 'test' }] };
		};
		const editor = await createEditor({ document: twoScenes(), mount: makeMount(), assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1, svgExporter });
		editors.push(editor);
		expect(editor.export.svgAvailable).toBe(true);
		editor.seek(1250);
		await editor.whenIdle();
		const result = await editor.export.svg();
		expect(result.svg).toContain('<!-- 8 -->');
		expect(result.warnings).toHaveLength(1);
		expect(inputs[0]).toMatchObject({ sceneId: 'blue', localMs: 250 });
		expect(inputs[0]?.document).toBe(editor.store.get());
		expect(inputs[0]?.measurer).toBeDefined();
		await editor.export.svg({ sceneId: 'red' });
		expect(inputs[1]).toMatchObject({ sceneId: 'red', localMs: 0 });
		// The rasterizer drew node b (the blue rect) of the requested scene.
		const bitmap = await createImageBitmap(await (await fetch(rasters[0] as string)).blob());
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(bitmap, 0, 0);
		expect([...context.getImageData(10, 10, 1, 1).data]).toEqual([0, 0, 255, 255]);
		await expect(editor.export.svg({ sceneId: 'nope' })).rejects.toThrow();
		// The stage keeps drawing after the export's rasterizer was destroyed.
		editor.seek(100);
		await editor.whenIdle();
		editor.seek(1100);
		await editor.whenIdle();
		const pixels = await editor.renderer.readPixels();
		expect(pixel(pixels, 32, 24)).toEqual([0, 0, 255, 255]);
	});

	it('is unavailable without an svgExporter', async () => {
		const editor = await createEditor({ document: twoScenes(), assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1 });
		editors.push(editor);
		expect(editor.export.svgAvailable).toBe(false);
		await expect(editor.export.svg()).rejects.toThrow(/svgExporter/u);
	});
});
