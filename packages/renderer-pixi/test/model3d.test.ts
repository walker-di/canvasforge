// CF-308: model3d nodes drawn over a 3D bridge's frames. The bridge here is a fake (flat colours
// drawn on a 2D OffscreenCanvas), so these tests cover the renderer's side of the contract without
// Three: preparing before drawing, z-order among 2D nodes, opacity / filters / masks / clip windows,
// redraws only when time, node or size change, pixel sizes, and releasing models and bitmaps.
// `@canvasforge/renderer-3d` has the tests with real Three frames.
import type { AssetRef, Model3dNode, Node } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { MODEL3D_DRAW_STEP, MODEL3D_MAX_DRAW_SIDE, createNodeRasterizer, model3dDrawSize, type Model3dBridge, type Model3dDrawSize, type PixelData } from '../src/index.js';
import { cleanup, doc, expectPixel, identity, makeRenderer, memoryAssets, rect, scene } from './helpers.js';

afterEach(cleanup);

function model(id: string, extra: Partial<Model3dNode> = {}): Model3dNode {
	return {
		id,
		type: 'model3d',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 32,
		height: 32,
		source: { kind: 'primitive', shape: 'cube' },
		rotX: 0,
		rotY: 0,
		rotZ: 0,
		camera: { fov: 35, distance: 4 },
		environment: 'none',
		...extra
	};
}

interface FakeBridge extends Model3dBridge {
	prepared: string[];
	draws: { id: string; localMs: number; size: Model3dDrawSize }[];
	disposed: string[];
	bitmaps: ImageBitmap[];
	/** Resolves prepare calls once set to resolve; prepare stays pending until then. */
	gate?: Promise<void>;
}

/** Green before 500 ms, blue from then on; `nothing` ids draw `undefined` (a failed model). */
function fakeBridge(nothing: readonly string[] = []): FakeBridge {
	const bridge: FakeBridge = {
		prepared: [],
		draws: [],
		disposed: [],
		bitmaps: [],
		async prepare(node) {
			bridge.prepared.push(node.id);
			await bridge.gate;
		},
		draw(id, localMs, size) {
			bridge.draws.push({ id, localMs, size });
			if (nothing.includes(id)) return undefined;
			const canvas = new OffscreenCanvas(size.width, size.height);
			const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
			context.fillStyle = localMs < 500 ? '#00ff00' : '#0000ff';
			context.fillRect(0, 0, size.width, size.height);
			const bitmap = canvas.transferToImageBitmap();
			bridge.bitmaps.push(bitmap);
			return bitmap;
		},
		dispose(id) {
			bridge.disposed.push(id);
		},
		destroy() {}
	};
	return bridge;
}

/** A closed ImageBitmap reports a 0 x 0 size. */
const closed = (bitmap: ImageBitmap): boolean => bitmap.width === 0 && bitmap.height === 0;

async function pixels(renderer: Awaited<ReturnType<typeof makeRenderer>>, ms = 0): Promise<PixelData> {
	await renderer.renderAt(ms);
	return renderer.readPixels();
}

describe('model3d nodes over a bridge (CF-308)', () => {
	it('draws the placeholder without a bridge and the bridge frame with one, between 2D nodes', async () => {
		const nodes: Node[] = [
			rect('back', { width: 40, height: 40, fill: '#ff0000' }),
			model('m', { transform: { ...identity, x: 8, y: 8 } }),
			rect('front', { width: 12, height: 12, fill: '#ffffff', transform: { ...identity, x: 30, y: 30 } })
		];
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', nodes)]));
		const before = await pixels(renderer);
		// The placeholder is translucent grey over the red rect.
		expect(before.pixels[(20 * 64 + 20) * 4 + 1]).toBeLessThan(128);
		const bridge = fakeBridge();
		renderer.setModel3dBridge(bridge);
		expect(renderer.model3dBridge()).toBe(bridge);
		const after = await pixels(renderer);
		expectPixel(after, 20, 20, [0, 255, 0, 255]); // the model over the red rect
		expectPixel(after, 4, 4, [255, 0, 0, 255]); // the red rect around it
		expectPixel(after, 35, 35, [255, 255, 255, 255]); // the white rect in front of the model
		expectPixel(after, 45, 20, [0, 0, 0, 255]); // background beyond everything
		expect(bridge.prepared).toEqual(['m']);
		expect(renderer.stats()).toMatchObject({ model3dTextures: 1, model3dPrepared: 1 });
	});

	it('applies opacity, colour filters, masks and blend modes like any node', async () => {
		const bridge = fakeBridge();
		const renderer = await makeRenderer({ model3d: bridge });
		renderer.setDocument(
			doc([
				scene('s', [
					rect('back', { width: 64, height: 64, fill: '#ff0000' }),
					model('half', { opacity: 0.5 }),
					model('dark', { transform: { ...identity, x: 32 }, filters: [{ type: 'color', brightness: 0.5 }] }),
					rect('mask', { width: 16, height: 16, transform: { ...identity, x: 0, y: 32 } }),
					model('masked', { transform: { ...identity, x: 0, y: 32 }, mask: { nodeId: 'mask' } }),
					model('screen', { transform: { ...identity, x: 32, y: 32 }, blendMode: 'screen' })
				])
			])
		);
		const data = await pixels(renderer);
		expectPixel(data, 16, 16, [128, 128, 0, 255], 3);
		expectPixel(data, 48, 16, [0, 128, 0, 255], 3);
		expectPixel(data, 8, 40, [0, 255, 0, 255]);
		expectPixel(data, 24, 56, [255, 0, 0, 255]);
		expectPixel(data, 48, 48, [255, 255, 0, 255]);
	});

	it('awaits prepare before drawing, so the first frame already shows the model', async () => {
		const bridge = fakeBridge();
		let open!: () => void;
		bridge.gate = new Promise((resolve) => (open = resolve));
		const renderer = await makeRenderer({ model3d: bridge });
		renderer.setDocument(doc([scene('s', [model('m')])]));
		const rendered = pixels(renderer);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(bridge.draws).toEqual([]);
		open();
		expectPixel(await rendered, 16, 16, [0, 255, 0, 255]);
	});

	it('asks for a new frame only when the time, the node or the pixel size changes', async () => {
		const bridge = fakeBridge();
		const renderer = await makeRenderer({ model3d: bridge });
		const first = doc([scene('s', [model('m')], { durationMs: 2000 })]);
		renderer.setDocument(first);
		await renderer.renderAt(100);
		await renderer.renderAt(100);
		expect(bridge.draws.map((draw) => draw.localMs)).toEqual([100]);
		expectPixel(await pixels(renderer, 600), 16, 16, [0, 0, 255, 255]);
		expect(bridge.draws.map((draw) => draw.localMs)).toEqual([100, 600]);
		// An edit (a new node object) redraws at the same time.
		const second = doc([scene('s', [model('m', { rotY: 30 })], { durationMs: 2000 })]);
		renderer.applyPatches(second, [{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 0, 'rotY'], value: 30 }]);
		await renderer.renderAt(600);
		expect(bridge.draws).toHaveLength(3);
		// The old frames were closed when replaced.
		expect(bridge.bitmaps.slice(0, 2).every(closed)).toBe(true);
		expect(closed(bridge.bitmaps[2]!)).toBe(false);
	});

	it('sizes frames by the world scale and resolution, in whole steps up to the cap', async () => {
		expect(model3dDrawSize(30, 20, 1, 1, 1)).toEqual({ width: 32, height: 24 });
		expect(model3dDrawSize(30, 20, 2, 2, 1.5)).toEqual({ width: 96, height: 64 });
		expect(model3dDrawSize(1, 1, 0.1, 0.1, 1)).toEqual({ width: MODEL3D_DRAW_STEP, height: MODEL3D_DRAW_STEP });
		expect(model3dDrawSize(10_000, 5000, 1, 1, 1)).toEqual({ width: MODEL3D_MAX_DRAW_SIDE, height: 1024 });
		expect(model3dDrawSize(40, 40, -1, 1, 1)).toEqual({ width: 40, height: 40 });
		expect(model3dDrawSize(40, 40, Number.NaN, 1, 1)).toEqual({ width: MODEL3D_DRAW_STEP, height: MODEL3D_DRAW_STEP });

		const bridge = fakeBridge();
		const renderer = await makeRenderer({ model3d: bridge, resolution: 2 });
		renderer.setDocument(doc([scene('s', [model('m', { width: 20, height: 12, transform: { ...identity, scaleX: 1.5, scaleY: 1.5 } })])]));
		await renderer.renderAt(0);
		expect(bridge.draws[0]?.size).toEqual({ width: 64, height: 40 });
		// A scaled export draws at the export resolution.
		await renderer.extract({ scale: 2 });
		expect(bridge.draws.at(-1)?.size).toEqual({ width: 120, height: 72 });
	});

	it('fits every frame to the node box when the frame size changes (stage, scaled export, stage again)', async () => {
		// A frame with a red left half and a green right half: a texture whose size is not kept in
		// step with its source shows a corner of the frame magnified, not the whole frame.
		const bridge = fakeBridge();
		bridge.draw = (id, localMs, size) => {
			bridge.draws.push({ id, localMs, size });
			const canvas = new OffscreenCanvas(size.width, size.height);
			const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
			context.fillStyle = '#ff0000';
			context.fillRect(0, 0, size.width / 2, size.height);
			context.fillStyle = '#00ff00';
			context.fillRect(size.width / 2, 0, size.width / 2, size.height);
			return canvas.transferToImageBitmap();
		};
		const renderer = await makeRenderer({ model3d: bridge });
		renderer.setDocument(doc([scene('s', [model('m', { width: 32, height: 32, transform: { ...identity, x: 16, y: 16 } })])]));
		const check = (data: PixelData, factor: number): void => {
			expectPixel(data, 20 * factor, 32 * factor, [255, 0, 0, 255]);
			expectPixel(data, 44 * factor, 32 * factor, [0, 255, 0, 255]);
			expectPixel(data, 52 * factor, 32 * factor, [0, 0, 0, 255]);
			expectPixel(data, 12 * factor, 32 * factor, [0, 0, 0, 255]);
		};
		check(await pixels(renderer), 1);
		expect(bridge.draws.at(-1)?.size).toEqual({ width: 32, height: 32 });
		const png = await createImageBitmap(await renderer.extract({ scale: 2 }));
		expect(bridge.draws.at(-1)?.size).toEqual({ width: 64, height: 64 });
		const canvas = new OffscreenCanvas(png.width, png.height);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(png, 0, 0);
		const image = context.getImageData(0, 0, png.width, png.height);
		check({ width: png.width, height: png.height, pixels: image.data }, 2);
		check(await pixels(renderer), 1);
		expect(bridge.draws.at(-1)?.size).toEqual({ width: 32, height: 32 });
	});

	it('skips hidden nodes, nodes outside their clip window, hidden layers and failed models', async () => {
		const bridge = fakeBridge(['failed']);
		const renderer = await makeRenderer({ model3d: bridge });
		renderer.setDocument(
			doc([
				scene('s', [
					model('hidden', { visible: false }),
					model('later', { clip: { startMs: 500, durationMs: 300 } }),
					model('failed', { transform: { ...identity, x: 32 } }),
					model('shown', { transform: { ...identity, y: 32 } })
				], { durationMs: 1000 })
			])
		);
		renderer.setHiddenNodes(['shown']);
		const data = await pixels(renderer);
		expect(new Set(bridge.prepared)).toEqual(new Set(['failed']));
		// A failed model keeps the placeholder.
		expect(data.pixels[(16 * 64 + 48) * 4 + 1]).toBeLessThan(200);
		renderer.setHiddenNodes([]);
		await renderer.renderAt(600);
		expect(new Set(bridge.prepared)).toEqual(new Set(['failed', 'later', 'shown']));
	});

	it('releases models that leave the document or the retained scenes, on a bridge change and on destroy', async () => {
		const bridge = fakeBridge();
		const renderer = await makeRenderer({ model3d: bridge });
		const scenes = [scene('a', [model('m1')]), scene('b', [rect('r')]), scene('c', [rect('r2')]), scene('d', [model('m4')])];
		renderer.setDocument(doc(scenes));
		await renderer.renderScene('a', 0);
		expect(renderer.stats()).toMatchObject({ model3dTextures: 1, model3dPrepared: 1 });
		// Scene d is more than one scene away from a: a's model is released when d is drawn.
		await renderer.renderScene('d', 0);
		expect(bridge.disposed).toEqual(['m1']);
		expect(closed(bridge.bitmaps[0]!)).toBe(true);
		// Removed from the document.
		renderer.setDocument(doc([scenes[0]!, scenes[1]!, scenes[2]!, scene('d', [rect('x')])]));
		await renderer.renderScene('d', 0);
		expect(bridge.disposed).toEqual(['m1', 'm4']);
		expect(renderer.stats()).toMatchObject({ model3dTextures: 0, model3dPrepared: 0 });
		// Replacing the bridge releases on the old one.
		await renderer.renderScene('a', 0);
		const next = fakeBridge();
		renderer.setModel3dBridge(next);
		expect(bridge.disposed).toEqual(['m1', 'm4', 'm1']);
		await renderer.renderScene('a', 0);
		renderer.destroy();
		expect(next.disposed).toEqual(['m1']);
		expect([...bridge.bitmaps, ...next.bitmaps].every(closed)).toBe(true);
	});

	it('rasterises a 3D node through a bridge of its own, destroyed with the rasterizer', async () => {
		const bridge = fakeBridge();
		let destroyed = 0;
		bridge.destroy = () => void destroyed++;
		const asset: AssetRef = { id: 'm3d', kind: 'model3d', src: 'asset:m.glb', mime: 'model/gltf-binary' };
		const rasterizer = createNodeRasterizer({ assets: memoryAssets(), fonts: { ensure: async () => {} }, resolution: 1, model3d: () => bridge });
		try {
			const document = doc([scene('s', [model('m', { width: 16, height: 16, source: { kind: 'asset', assetId: 'm3d' } })])], { assets: { m3d: asset } });
			const url = await rasterizer.rasterize(document, 's', 'm', 0, { x: 0, y: 0, width: 16, height: 16 });
			const bitmap = await createImageBitmap(await (await fetch(url)).blob());
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
			context.drawImage(bitmap, 0, 0);
			expect([...context.getImageData(8, 8, 1, 1).data]).toEqual([0, 255, 0, 255]);
			expect(bridge.prepared).toEqual(['m']);
		} finally {
			rasterizer.destroy();
		}
		expect(destroyed).toBe(1);
		expect(bridge.disposed).toEqual(['m']);
	});
});
