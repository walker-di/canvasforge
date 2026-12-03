// createNodeRasterizer (CF-207): one node drawn alone so that a node-local box fills a PNG, the
// renderer reused across calls without keeping textures alive, and a clean `destroy` that leaves
// other live renderers drawing.
import type { CFDocument, ImageNode, ProceduralNode } from '@canvasforge/core';
import { GlobalResourceRegistry } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_RASTER_SIDE, createNodeRasterizer, createRenderer, type NodeRasterizer, type PixelData } from '../src/index.js';
import { cleanup, doc, expectPixel, identity, makeRenderer, memoryAssets, pngBytes, rect, scene, type RGBA } from './helpers.js';

const rasterizers: NodeRasterizer[] = [];

afterEach(() => {
	for (const rasterizer of rasterizers.splice(0)) rasterizer.destroy();
	cleanup();
});

/** Decode a PNG `data:` URL into straight RGBA pixels. */
async function decode(url: string): Promise<PixelData> {
	const bitmap = await createImageBitmap(await (await fetch(url)).blob());
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context.drawImage(bitmap, 0, 0);
	return { width: bitmap.width, height: bitmap.height, pixels: new Uint8ClampedArray(context.getImageData(0, 0, bitmap.width, bitmap.height).data) };
}

/** A 20 x 10 rect, left half red and right half blue (two rects in a group), rotated, faded and masked in the document. */
function twoTone(): CFDocument {
	return doc([
		scene('s', [
			rect('m', { width: 4, height: 4 }),
			{
				id: 'g',
				type: 'group',
				visible: true,
				locked: false,
				opacity: 0.3,
				blendMode: 'multiply',
				mask: { nodeId: 'm' },
				transform: { ...identity, x: 30, y: 12, rotation: 25 },
				children: [rect('left', { width: 10, height: 10, fill: '#ff0000' }), rect('right', { width: 10, height: 10, fill: '#0000ff', transform: { ...identity, x: 10 } })]
			}
		])
	]);
}

function make(options: Partial<Parameters<typeof createNodeRasterizer>[0]> = {}): NodeRasterizer {
	const rasterizer = createNodeRasterizer({ assets: memoryAssets(), fonts: { ensure: async () => {} }, resolution: 1, ...options });
	rasterizers.push(rasterizer);
	return rasterizer;
}

describe('createNodeRasterizer', () => {
	it('maps the node-local box onto the whole raster, without the node transform, opacity, blend or mask', async () => {
		const rasterizer = make({ resolution: 2 });
		const raster = await decode(await rasterizer.rasterize(twoTone(), 's', 'g', 0, { x: 0, y: 0, width: 20, height: 10 }));
		expect([raster.width, raster.height]).toEqual([40, 20]);
		expectPixel(raster, 5, 10, [255, 0, 0, 255]);
		expectPixel(raster, 35, 10, [0, 0, 255, 255]);
		// A box offset into the node: only the blue half, filling the raster.
		const right = await decode(await rasterizer.rasterize(twoTone(), 's', 'g', 0, { x: 10, y: 0, width: 10, height: 10 }));
		expect([right.width, right.height]).toEqual([20, 20]);
		expectPixel(right, 1, 1, [0, 0, 255, 255]);
		expectPixel(right, 18, 18, [0, 0, 255, 255]);
		// A box larger than the node: transparent around it.
		const padded = await decode(await rasterizer.rasterize(twoTone(), 's', 'g', 0, { x: -5, y: -5, width: 30, height: 20 }));
		expectPixel(padded, 4, 4, [0, 0, 0, 0]);
		expectPixel(padded, 14, 20, [255, 0, 0, 255]);
	});

	it('keeps a procedural node clip window, so its animation starts at the window start as on the stage (CF-307 review)', async () => {
		const chart: ProceduralNode = {
			id: 'chart',
			type: 'procedural',
			visible: true,
			locked: false,
			opacity: 1,
			transform: { ...identity },
			width: 20,
			height: 20,
			preset: 'bar-chart',
			seed: 1,
			params: { values: '1', colors: '#ff0000', gap: 0, radius: 0, axis: 'none', growMs: 1000, staggerMs: 0 },
			clip: { startMs: 1000, durationMs: 3000 }
		};
		const document = doc([scene('s', [chart], { durationMs: 5000 })]);
		const rasterizer = make();
		const box = { x: 0, y: 0, width: 20, height: 20 };
		// Scene time 1000 is the window start: node time 0, so the bar has not grown yet.
		const start = await decode(await rasterizer.rasterize(document, 's', 'chart', 1000, box));
		expectPixel(start, 10, 2, [0, 0, 0, 0]);
		// Scene time 3000 is node time 2000: fully grown.
		const grown = await decode(await rasterizer.rasterize(document, 's', 'chart', 3000, box));
		expectPixel(grown, 10, 2, [255, 0, 0, 255]);
	});

	it('keeps texture counts flat across calls and releases everything on destroy', async () => {
		const png = await pngBytes(2, 2, Array.from({ length: 4 }, () => [0, 255, 0, 255] as RGBA).flat());
		const image: ImageNode = { id: 'pic', type: 'image', visible: true, locked: false, opacity: 1, transform: { ...identity }, assetId: 'pic', width: 16, height: 16, fit: 'fill' };
		const document = doc([scene('s', [image])], { assets: { pic: { id: 'pic', kind: 'image', src: 'asset:pic', mime: 'image/png' } } });
		const rasterizer = make({ assets: memoryAssets({ pic: png }) });
		expect(rasterizer.stats()).toEqual({ scenesRetained: 0, texturesLive: 0, managedTextures: 0, videoTextures: 0, model3dTextures: 0, model3dPrepared: 0 });
		const counts: number[] = [];
		for (let i = 0; i < 6; i++) {
			const raster = await decode(await rasterizer.rasterize(document, 's', 'pic', 0, { x: 0, y: 0, width: 16 + (i % 3), height: 16 }));
			expectPixel(raster, 8, 8, [0, 255, 0, 255]);
			counts.push(rasterizer.stats().managedTextures);
			expect(rasterizer.stats().texturesLive).toBe(0);
		}
		expect(new Set(counts.slice(1)).size).toBe(1);
		rasterizer.destroy();
		rasterizer.destroy();
		expect(rasterizer.stats()).toEqual({ scenesRetained: 0, texturesLive: 0, managedTextures: 0, videoTextures: 0, model3dTextures: 0, model3dPrepared: 0 });
		await expect(rasterizer.rasterize(document, 's', 'pic', 0, { x: 0, y: 0, width: 16, height: 16 })).rejects.toThrow(/destroyed/u);
	});

	it('draws a call at resolution * scale, capped at MAX_RASTER_SIDE device px per side', async () => {
		const rasterizer = make({ resolution: 2 });
		const box = { x: 0, y: 0, width: 20, height: 10 };
		const scaled = await decode(await rasterizer.rasterize(twoTone(), 's', 'g', 0, box, 1.5));
		expect([scaled.width, scaled.height]).toEqual([60, 30]);
		expectPixel(scaled, 10, 15, [255, 0, 0, 255]);
		expectPixel(scaled, 50, 15, [0, 0, 255, 255]);
		// The next call without a scale is back at the rasterizer's resolution.
		const plain = await decode(await rasterizer.rasterize(twoTone(), 's', 'g', 0, box));
		expect([plain.width, plain.height]).toEqual([40, 20]);
		// 2000 x 10 node px at 2 x 4 = 16000 device px wide: scaled down to fit 4096.
		const wide = await decode(await rasterizer.rasterize(twoTone(), 's', 'left', 0, { x: 0, y: 0, width: 2000, height: 10 }, 4));
		expect(wide.width).toBe(MAX_RASTER_SIDE);
		expect(wide.height).toBeLessThan(80);
		await expect(rasterizer.rasterize(twoTone(), 's', 'g', 0, box, 0)).rejects.toThrow(/scale/u);
	});

	it('leaves another live renderer drawing after destroy (Pixi global pools are not released)', async () => {
		const stage = await makeRenderer();
		const document = doc([scene('s', [rect('a', { width: 64, height: 64, fill: '#00ff00' })])]);
		stage.setDocument(document);
		// Several frames: the stage's live batches come from Pixi's shared batch pool, whose array
		// keeps references to them; releasing the global pools would destroy those batches.
		const rasterizer = make();
		await rasterizer.rasterize(twoTone(), 's', 'g', 0, { x: 0, y: 0, width: 20, height: 10 });
		for (let i = 0; i < 3; i++) await stage.renderScene('s', i);
		rasterizer.destroy();
		// A renderer destroyed right after the stage drew must not release Pixi's process-wide pools:
		// the pool array still references batches the stage draws with (Batch.destroy nulls them).
		const release = vi.spyOn(GlobalResourceRegistry, 'release');
		const other = await createRenderer({ width: 8, height: 8, preference: 'webgl', assets: memoryAssets(), fonts: { ensure: async () => {} } });
		other.destroy();
		expect(release).not.toHaveBeenCalled();
		release.mockRestore();
		stage.setDocument(doc([scene('s', [rect('a', { width: 64, height: 64, fill: '#00ff00' }), rect('b', { width: 20, height: 20, fill: '#0000ff' })])]));
		for (let i = 0; i < 3; i++) await stage.renderScene('s', i);
		const pixels = await stage.readPixels();
		expectPixel(pixels, 40, 40, [0, 255, 0, 255]);
		expectPixel(pixels, 10, 10, [0, 0, 255, 255]);
	});

	it('rejects unknown scenes and nodes, empty boxes and a bad resolution', async () => {
		const rasterizer = make();
		const box = { x: 0, y: 0, width: 10, height: 10 };
		await expect(rasterizer.rasterize(twoTone(), 'nope', 'g', 0, box)).rejects.toThrow(/scene "nope"/u);
		await expect(rasterizer.rasterize(twoTone(), 's', 'nope', 0, box)).rejects.toThrow(/node "nope"/u);
		await expect(rasterizer.rasterize(twoTone(), 's', 'g', 0, { ...box, width: 0 })).rejects.toThrow(/empty/u);
		expect(() => createNodeRasterizer({ assets: memoryAssets(), resolution: 0 })).toThrow(/resolution/u);
		// Still usable after rejected calls.
		const raster = await decode(await rasterizer.rasterize(twoTone(), 's', 'left', 0, box));
		expectPixel(raster, 5, 5, [255, 0, 0, 255]);
	});

	it('releases model3d and video resources immediately after rasterize() before destroy()', async () => {
		const disposedModels: string[] = [];
		const videoPrepared: number[] = [];
		const bridge = {
			prepare: async () => {},
			draw: () => {
				const canvas = new OffscreenCanvas(4, 4);
				canvas.getContext('2d')?.fillRect(0, 0, 4, 4);
				return canvas.transferToImageBitmap();
			},
			info: () => ({ triangles: 12, clipNames: [], warnings: [] }),
			dispose: (nodeId: string) => {
				disposedModels.push(nodeId);
			},
			destroy: () => {}
		};
		const rasterizer = make({
			model3d: () => bridge,
			video: (target) => {
				const provider = {
					mode: 'exact' as const,
					prepare: async (_req: unknown, document: CFDocument) => {
						videoPrepared.push(document.scenes[0]?.layers.length ?? -1);
					},
					frame: () => undefined,
					whenReady: async () => {},
					destroy: () => {}
				};
				target.setVideoProvider(provider);
				return provider;
			}
		});
		const mDoc = doc([
			scene('s', [
				{ id: 'm', type: 'model3d', visible: true, locked: false, transform: { ...identity }, opacity: 1, width: 16, height: 16, source: { kind: 'primitive', shape: 'cube' } },
				{ id: 'v', type: 'video', visible: true, locked: false, transform: { ...identity }, opacity: 1, width: 16, height: 16, fit: 'fill', assetId: 'vid', volume: 1, playbackRate: 1 }
			])
		]);
		await rasterizer.rasterize(mDoc, 's', 'm', 0, { x: 0, y: 0, width: 16, height: 16 });
		expect(disposedModels).toEqual(['m']);
		await rasterizer.rasterize(mDoc, 's', 'v', 0, { x: 0, y: 0, width: 16, height: 16 });
		expect(videoPrepared).toEqual([1, 0, 1, 0]);
	});

	it('recovers if renderer creation rejects once and caps CSS output dimensions to MAX_RASTER_SIDE', async () => {
		let failOnce = true;
		const rasterizer = make({
			resolution: 2,
			renderer: async (opts) => {
				if (failOnce) {
					failOnce = false;
					throw new Error('transient gpu init failure');
				}
				return createRenderer(opts);
			}
		});
		const d = twoTone();
		await expect(rasterizer.rasterize(d, 's', 'left', 0, { x: 0, y: 0, width: 10, height: 10 })).rejects.toThrow('transient gpu init failure');
		// Next call creates a fresh renderer instead of awaiting the rejected promise forever.
		const ok = await decode(await rasterizer.rasterize(d, 's', 'left', 0, { x: 0, y: 0, width: 10, height: 10 }));
		expectPixel(ok, 5, 5, [255, 0, 0, 255]);

		// Oversized box * resolution * scale must stay within MAX_RASTER_SIDE pixels per side.
		const scaledUrl = await rasterizer.rasterize(d, 's', 'left', 0, { x: 0, y: 0, width: 1000, height: 500 }, 3);
		const scaled = await decode(scaledUrl);
		expect(scaled.width).toBeLessThanOrEqual(MAX_RASTER_SIDE);
		expect(scaled.height).toBeLessThanOrEqual(MAX_RASTER_SIDE);
	});
});
