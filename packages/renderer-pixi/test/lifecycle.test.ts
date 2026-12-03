import { createStore, setNodeProps, type CFDocument, type CFPatch, type ImageNode, type Node, type SvgNode } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRenderer, type Renderer } from '../src/index.js';
import { cleanup, doc, expectPixel, identity, layer, makeRenderer, memoryAssets, pngBytes, rect, scene, text, utf8, type RGBA } from './helpers.js';

afterEach(cleanup);

const base = { visible: true, locked: false, transform: { ...identity }, opacity: 1 };

function imageNode(id: string, assetId: string, extra: Partial<ImageNode> = {}): ImageNode {
	return { ...base, id, type: 'image', assetId, width: 64, height: 64, fit: 'fill', ...extra };
}

function imageAsset(id: string) {
	return { id, kind: 'image' as const, src: `asset:${id}`, mime: 'image/png' };
}

/** Solid `size` x `size` PNG of one colour. */
async function solidPng(color: RGBA, size = 4): Promise<Uint8Array> {
	return pngBytes(size, size, Array.from({ length: size * size }, () => color).flat());
}

/** The WEBGL_lose_context extension of the renderer's (already created) context. */
function loseContextOf(renderer: Renderer): WEBGL_lose_context {
	const gl = renderer.canvas.getContext('webgl2') ?? renderer.canvas.getContext('webgl');
	const extension = gl?.getExtension('WEBGL_lose_context');
	if (!extension) throw new Error('WEBGL_lose_context unavailable');
	return extension;
}

function nextEvent(target: EventTarget, type: string): Promise<void> {
	return new Promise((resolve) => target.addEventListener(type, () => resolve(), { once: true }));
}

async function loseContext(renderer: Renderer): Promise<WEBGL_lose_context> {
	const extension = loseContextOf(renderer);
	const lost = nextEvent(renderer.canvas, 'webglcontextlost');
	extension.loseContext();
	await lost;
	// The browser allows restoreContext() only after the lost event finished dispatching.
	await new Promise((resolve) => setTimeout(resolve, 0));
	return extension;
}

async function restoreContext(renderer: Renderer, extension: WEBGL_lose_context): Promise<void> {
	const restored = nextEvent(renderer.canvas, 'webglcontextrestored');
	extension.restoreContext();
	await restored;
	await renderer.whenReady();
}

const vectorSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#00ff00"/></svg>';
const textureSvg =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g transform="translate(0 0)"><circle cx="5" cy="5" r="5" fill="#0000ff"/></g></svg>';

/** A 128x128 document with every node type, every filter, masks (normal and inverse), blend modes, text and an image. */
async function everything(): Promise<{ document: CFDocument; table: Record<string, Uint8Array> }> {
	const table = {
		img: await pngBytes(2, 2, [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]),
		vec: utf8(vectorSvg),
		tex: utf8(textureSvg)
	};
	const nodes: Node[] = [
		rect('r', { width: 40, height: 40, fill: { type: 'linear', angle: 45, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] } }),
		rect('e', { shape: 'ellipse', width: 30, height: 20, transform: { ...identity, x: 44 }, stroke: { color: '#ffffff', width: 2 } }),
		rect('p', { shape: 'polygon', points: 6, width: 24, height: 24, transform: { ...identity, x: 80 }, fill: { type: 'radial', stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#000000' }] } }),
		rect('s', { shape: 'star', points: 5, width: 24, height: 24, transform: { ...identity, x: 104 }, filters: [{ type: 'blur', strength: 2 }] }),
		{ ...base, id: 'path', type: 'path', d: 'M0 0 L20 0 L10 20 Z', fill: '#ffff00', stroke: { color: '#00ffff', width: 1 }, transform: { ...identity, y: 44 } },
		text('t', 'Hi there', {
			width: 80,
			transform: { ...identity, x: 24, y: 44 },
			runs: [{ start: 0, end: 2, style: { underline: true, fill: '#ff00ff' } }, { start: 3, end: 8, style: { strike: true, background: '#333333' } }]
		}),
		imageNode('i', 'img', { width: 32, height: 32, fit: 'cover', tint: '#ffcc88', transform: { ...identity, y: 72 }, filters: [{ type: 'color', saturation: -0.5 }] }),
		{ ...base, id: 'sv', type: 'svg', assetId: 'vec', mode: 'vector', width: 24, height: 24, transform: { ...identity, x: 36, y: 72 } } satisfies SvgNode,
		{ ...base, id: 'st', type: 'svg', assetId: 'tex', mode: 'vector', width: 24, height: 24, transform: { ...identity, x: 64, y: 72 } } satisfies SvgNode,
		{
			...base,
			id: 'g',
			type: 'group',
			transform: { ...identity, x: 92, y: 72, rotation: 15 },
			filters: [{ type: 'drop_shadow', color: '#000000', alpha: 0.6, blur: 2, offsetX: 3, offsetY: 3 }],
			children: [rect('g1', { width: 12, height: 12, fill: '#00ff00', blendMode: 'overlay' }), rect('g2', { width: 12, height: 12, transform: { ...identity, x: 12 }, blendMode: 'multiply' })]
		},
		rect('masked', { width: 32, height: 24, fill: '#ff8800', transform: { ...identity, y: 104 }, mask: { nodeId: 'hole' } }),
		rect('inv', { width: 32, height: 24, fill: '#0088ff', transform: { ...identity, x: 40, y: 104 }, mask: { nodeId: 'hole2', inverse: true } }),
		rect('hole', { shape: 'ellipse', width: 16, height: 16, transform: { ...identity, y: 106 } }),
		rect('hole2', { width: 16, height: 16, transform: { ...identity, x: 48, y: 106 } }),
		rect('cm', {
			width: 16,
			height: 16,
			transform: { ...identity, x: 80, y: 104 },
			filters: [{ type: 'color_matrix', matrix: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0] }]
		}),
		{ ...base, id: 'v', type: 'video', assetId: 'none', width: 12, height: 12, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: false, transform: { ...identity, x: 100, y: 104 } },
		{ ...base, id: 'pr', type: 'procedural', width: 12, height: 12, preset: 'particles', seed: 1, params: {}, transform: { ...identity, x: 114, y: 104 } },
		{
			...base,
			id: 'm3',
			type: 'model3d',
			width: 12,
			height: 12,
			source: { kind: 'primitive', shape: 'cube' },
			rotX: 0,
			rotY: 0,
			rotZ: 0,
			camera: { fov: 45, distance: 3 },
			environment: 'none',
			transform: { ...identity, x: 100, y: 116 }
		},
		{ ...base, id: 'au', type: 'audio', assetId: 'none', trimInMs: 0, volume: 1 }
	];
	const s = scene('s', nodes, { background: '#202020' });
	s.layers.push(layer('over', [rect('o', { width: 8, height: 8, fill: '#ffffff', transform: { ...identity, x: 120, y: 0 } })], { opacity: 0.5 }));
	const document = doc([s], {
		width: 128,
		height: 128,
		assets: {
			img: imageAsset('img'),
			vec: { id: 'vec', kind: 'svg', src: 'asset:vec', mime: 'image/svg+xml' },
			tex: { id: 'tex', kind: 'svg', src: 'asset:tex', mime: 'image/svg+xml' }
		}
	});
	return { document, table };
}

describe('WebGL context loss', () => {
	async function fixture() {
		const table = { img: await solidPng([0, 0, 255, 255]) };
		const document = doc(
			[
				scene('s', [
					imageNode('i', 'img', { width: 32, height: 64 }),
					rect('r', { width: 32, height: 32, fill: '#00ff00', transform: { ...identity, x: 32 }, filters: [{ type: 'blur', strength: 1 }] }),
					text('t', 'Ab', { transform: { ...identity, x: 32, y: 32 } })
				])
			],
			{ assets: { img: imageAsset('img') } }
		);
		const assets = memoryAssets(table);
		const renderer = await makeRenderer({ assets });
		renderer.setDocument(document);
		return { renderer, document, assets };
	}

	it('suspends drawing while lost and restores identical pixels', async () => {
		const { renderer, assets } = await fixture();
		expect(renderer.contextLost).toBe(false);
		await renderer.renderAt(0);
		const before = await renderer.readPixels();
		expectPixel(before, 8, 8, [0, 0, 255, 255]);
		const extension = await loseContext(renderer);
		expect(renderer.contextLost).toBe(true);
		await expect(renderer.renderAt(500)).resolves.toBeUndefined();
		await expect(renderer.readPixels()).rejects.toThrow('context lost');
		await expect(renderer.extract()).rejects.toThrow('context lost');
		await expect(renderer.extract({ scale: 2 })).rejects.toThrow('context lost');
		// Validation still runs while lost.
		await expect(renderer.renderScene('missing', 0)).rejects.toThrow('unknown scene "missing"');
		await renderer.renderAt(0);
		await restoreContext(renderer, extension);
		expect(renderer.contextLost).toBe(false);
		const after = await renderer.readPixels();
		expect(after.pixels).toEqual(before.pixels);
		// Textures were rebuilt from the document, so the image was decoded again.
		expect(assets.calls).toEqual(['img', 'img']);
		const png = await createImageBitmap(await renderer.extract({ scale: 2 }));
		expect([png.width, png.height]).toEqual([128, 128]);
	});

	it('re-renders the last time requested while lost', async () => {
		const renderer = await makeRenderer();
		const mover = rect('r', { width: 16, height: 16, transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 48 }] } } });
		renderer.setDocument(doc([scene('s', [mover])]));
		await renderer.renderAt(0);
		const extension = await loseContext(renderer);
		await renderer.renderAt(1000);
		await restoreContext(renderer, extension);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 56, 8, [255, 0, 0, 255]);
		expectPixel(pixels, 8, 8, [0, 0, 0, 255]);
	});

	it('shows document changes made while lost (setDocument and applyPatches)', async () => {
		const { renderer, document } = await fixture();
		await renderer.renderAt(0);
		const extension = await loseContext(renderer);
		const store = createStore(document);
		const patches: CFPatch[] = [];
		store.subscribe((_doc, batch) => patches.push(...batch));
		setNodeProps(store, 'r', { fill: '#ff00ff', filters: [] });
		renderer.applyPatches(store.get(), patches.splice(0));
		await renderer.renderAt(0);
		await restoreContext(renderer, extension);
		expectPixel(await renderer.readPixels(), 48, 8, [255, 0, 255, 255]);

		const second = await loseContext(renderer);
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64, fill: '#ffff00' })])]));
		await renderer.renderAt(0);
		await restoreContext(renderer, second);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 8, 8, [255, 255, 0, 255]);
		expectPixel(pixels, 60, 60, [255, 255, 0, 255]);
	});

	it('restores with nothing rendered yet and renders normally afterwards', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64 })])]));
		const extension = await loseContext(renderer);
		await restoreContext(renderer, extension);
		await expect(renderer.readPixels()).rejects.toThrow('nothing rendered yet');
		await renderer.renderAt(0);
		expectPixel(await renderer.readPixels(), 32, 32, [255, 0, 0, 255]);
	});

	it('rejects reads with "context lost" when the context is lost before the first render', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64 })])]));
		const extension = await loseContext(renderer);
		await expect(renderer.readPixels()).rejects.toThrow('context lost');
		await expect(renderer.extract()).rejects.toThrow('context lost');
		await expect(renderer.extract({ scale: 2 })).rejects.toThrow('context lost');
		await renderer.renderAt(0);
		await expect(renderer.readPixels()).rejects.toThrow('context lost');
		await restoreContext(renderer, extension);
		expectPixel(await renderer.readPixels(), 32, 32, [255, 0, 0, 255]);
	});

	it('rejects reads instead of returning a blank frame when the re-render after restore fails', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s1', [rect('r', { width: 64, height: 64 })]), scene('s2', [rect('r2', { width: 64, height: 64, fill: '#00ff00' })])]));
		await renderer.renderScene('s2', 0);
		expectPixel(await renderer.readPixels(), 32, 32, [0, 255, 0, 255]);
		const extension = await loseContext(renderer);
		// The last request (scene s2) no longer exists once the context comes back.
		renderer.setDocument(doc([scene('s1', [rect('r', { width: 64, height: 64 })])]));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			await restoreContext(renderer, extension);
			expect(warn.mock.calls.some(([message]) => String(message).includes('unknown scene "s2"'))).toBe(true);
		} finally {
			warn.mockRestore();
		}
		await expect(renderer.readPixels()).rejects.toThrow('nothing rendered yet');
		await expect(renderer.extract()).rejects.toThrow('nothing rendered yet');
		await renderer.renderScene('s1', 0);
		expectPixel(await renderer.readPixels(), 32, 32, [255, 0, 0, 255]);
	});

	it('restores the frame of a running transition', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(
			doc([scene('a', [], { background: '#ff0000' }), scene('b', [], { background: '#0000ff', transitionIn: { kind: 'crossfade', durationMs: 200 } })])
		);
		await renderer.renderAt(900);
		const before = await renderer.readPixels();
		const extension = await loseContext(renderer);
		await restoreContext(renderer, extension);
		expect((await renderer.readPixels()).pixels).toEqual(before.pixels);
		expectPixel(before, 32, 32, [128, 0, 128, 255]);
	});

	it('destroys cleanly while lost', async () => {
		const renderer = await createRenderer({ width: 64, height: 64, assets: memoryAssets(), fonts: { ensure: async () => {} } });
		renderer.setDocument(doc([scene('s', [rect('r')])]));
		await renderer.renderAt(0);
		await loseContext(renderer);
		expect(() => renderer.destroy()).not.toThrow();
		expect(renderer.contextLost).toBe(true);
		expect(() => renderer.stats()).toThrow('renderer destroyed');
	});
});

describe('asset lifecycle', () => {
	const colors: RGBA[] = [
		[255, 0, 0, 255],
		[0, 255, 0, 255],
		[0, 0, 255, 255],
		[255, 255, 0, 255],
		[0, 255, 255, 255],
		[255, 0, 255, 255]
	];

	async function sixScenes(shared = false) {
		const table: Record<string, Uint8Array> = {};
		const assets: CFDocument['assets'] = {};
		for (const [index, color] of colors.entries()) {
			table[`img${index}`] = await solidPng(color);
			assets[`img${index}`] = imageAsset(`img${index}`);
		}
		table.shared = await solidPng([255, 255, 255, 255]);
		assets.shared = imageAsset('shared');
		const scenes = colors.map((_color, index) => {
			const nodes: Node[] = [imageNode(`i${index}`, `img${index}`, { width: 32 })];
			if (shared && (index === 0 || index === 3)) nodes.push(imageNode(`sh${index}`, 'shared', { width: 32, transform: { ...identity, x: 32 } }));
			return scene(`s${index}`, nodes);
		});
		const loader = memoryAssets(table);
		const renderer = await makeRenderer({ assets: loader });
		renderer.setDocument(doc(scenes, { assets }));
		return { renderer, loader };
	}

	it('keeps at most the rendered scene and its neighbours, and releases their textures', async () => {
		const { renderer, loader } = await sixScenes();
		const live: number[] = [];
		const retained: number[] = [];
		let first: Uint8ClampedArray | undefined;
		for (let index = 0; index < 6; index++) {
			await renderer.renderAt(index * 1000 + 500);
			const pixels = await renderer.readPixels();
			expectPixel(pixels, 8, 8, colors[index] as RGBA);
			if (index === 0) first = pixels.pixels;
			const stats = renderer.stats();
			live.push(stats.texturesLive);
			retained.push(stats.scenesRetained);
			expect(stats.texturesLive).toBeLessThanOrEqual(3);
		}
		// Rendering in order only ever builds the previous neighbour: scene n-2 is evicted when n is drawn.
		expect(live).toEqual([1, 2, 2, 2, 2, 2]);
		expect(retained).toEqual([1, 2, 2, 2, 2, 2]);
		expect(renderer.nodeDisplay('i0')).toBeUndefined();
		expect(renderer.nodeDisplay('i4')).toBeDefined();
		await renderer.renderAt(500);
		expect((await renderer.readPixels()).pixels).toEqual(first);
		expect(renderer.stats()).toMatchObject({ scenesRetained: 1, texturesLive: 1 });
		expect(loader.calls).toEqual(['img0', 'img1', 'img2', 'img3', 'img4', 'img5', 'img0']);
	});

	it('keeps an asset alive while any retained scene still uses it', async () => {
		const { renderer, loader } = await sixScenes(true);
		await renderer.renderAt(500);
		await renderer.renderAt(3500);
		// Scene 0 is gone but scene 3 shares the texture, so it was not loaded twice.
		expect(renderer.stats()).toMatchObject({ scenesRetained: 1, texturesLive: 2 });
		expect(loader.calls).toEqual(['img0', 'shared', 'img3']);
		expectPixel(await renderer.readPixels(), 48, 8, [255, 255, 255, 255]);
		await renderer.renderAt(5500);
		expect(renderer.stats()).toMatchObject({ scenesRetained: 1, texturesLive: 1 });
		await renderer.renderAt(500);
		expect(loader.calls).toEqual(['img0', 'shared', 'img3', 'img5', 'img0', 'shared']);
	});

	it('renderScene evicts outside the window of the scene it drew', async () => {
		const { renderer } = await sixScenes();
		await renderer.renderScene('s1', 0);
		await renderer.renderScene('s4', 0);
		await renderer.renderScene('s3', 0);
		// s3's window is s2..s4; s1 was evicted when s4 rendered.
		expect(renderer.stats()).toMatchObject({ scenesRetained: 2, texturesLive: 2 });
		expect(renderer.nodeDisplay('i4')).toBeDefined();
		expect(renderer.nodeDisplay('i1')).toBeUndefined();
	});

	it('evicts around both scenes of a running transition', async () => {
		const table = { a: await solidPng([255, 0, 0, 255]), b: await solidPng([0, 0, 255, 255]), z: await solidPng([0, 255, 0, 255]) };
		const renderer = await makeRenderer({ assets: memoryAssets(table) });
		renderer.setDocument(
			doc(
				[
					scene('s0', [imageNode('ia', 'a')]),
					scene('s1', [imageNode('ib', 'b')], { transitionIn: { kind: 'crossfade', durationMs: 200 } }),
					scene('s2', []),
					scene('s3', [imageNode('iz', 'z')])
				],
				{ assets: { a: imageAsset('a'), b: imageAsset('b'), z: imageAsset('z') } }
			)
		);
		await renderer.renderAt(3500);
		expect(renderer.stats()).toMatchObject({ scenesRetained: 1, texturesLive: 1 });
		await renderer.renderAt(900);
		expectPixel(await renderer.readPixels(), 32, 32, [128, 0, 128, 255]);
		// Drawn: s0 and s1; window s0..s2, so s3 (and its texture) went away.
		expect(renderer.stats()).toMatchObject({ scenesRetained: 2, texturesLive: 2 });
		expect(renderer.nodeDisplay('iz')).toBeUndefined();
	});

	it('reports managed GPU textures', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', [rect('r')])]));
		await renderer.renderAt(0);
		expect(renderer.stats().managedTextures).toBeGreaterThan(0);
		expect(renderer.stats().texturesLive).toBe(0);
	});
});

describe('lifecycle stress', () => {
	it('survives 100 create/destroy cycles with every node type', async () => {
		const { document, table } = await everything();
		const errors: unknown[] = [];
		for (let i = 0; i < 100; i++) {
			try {
				const renderer = await createRenderer({ width: 128, height: 128, assets: memoryAssets(table), fonts: { ensure: async () => {} } });
				renderer.setDocument(document);
				await renderer.renderAt(i % 3 === 0 ? 0 : 500);
				if (i === 0 || i === 99) {
					expect(renderer.getErrors()).toEqual([]);
					expectPixel(await renderer.readPixels(), 28, 108, [0x20, 0x20, 0x20, 255]);
				}
				renderer.destroy();
				renderer.destroy();
				expect(() => renderer.setDocument(document)).toThrow('renderer destroyed');
			} catch (error) {
				errors.push(error);
			}
		}
		expect(errors).toEqual([]);
	}, 600_000);

	it('keeps managed textures flat over 100 setDocument + renderAt cycles', async () => {
		const { document, table } = await everything();
		const renderer = await makeRenderer({ width: 128, height: 128, assets: memoryAssets(table) });
		const counts: number[] = [];
		for (let i = 1; i <= 100; i++) {
			renderer.setDocument(structuredClone(document));
			await renderer.renderAt((i % 4) * 250);
			await renderer.whenReady();
			counts.push(renderer.stats().managedTextures);
		}
		expect(renderer.getErrors()).toEqual([]);
		expect(counts[99]).toBe(counts[9]);
		// The image and the rasterised texture-mode svg; the vector svg needs no texture.
		expect(renderer.stats().texturesLive).toBe(2);
	}, 600_000);
});

describe('image export', () => {
	const formats = ['png', 'jpeg', 'webp'] as const;

	async function exporter() {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', [rect('r', { width: 32, height: 64, fill: '#ff8000' })], { background: '#204080' })]));
		await renderer.renderAt(0);
		return renderer;
	}

	async function decode(blob: Blob): Promise<{ width: number; height: number; at(x: number, y: number): RGBA }> {
		const bitmap = await createImageBitmap(blob);
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(bitmap, 0, 0);
		return {
			width: bitmap.width,
			height: bitmap.height,
			at: (x, y) => [...context.getImageData(x, y, 1, 1).data] as RGBA
		};
	}

	for (const format of formats) {
		for (const scale of [1, 2]) {
			it(`exports ${format} at ${scale}x`, async () => {
				const renderer = await exporter();
				const blob = await renderer.extract({ format, scale, ...(format === 'png' ? {} : { quality: 0.95 }) });
				expect(blob.type).toBe(`image/${format}`);
				const image = await decode(blob);
				expect([image.width, image.height]).toEqual([64 * scale, 64 * scale]);
				const tolerance = format === 'png' ? 0 : 6;
				const close = (actual: RGBA, expected: RGBA) => actual.every((value, index) => Math.abs(value - (expected[index] as number)) <= tolerance);
				const left = image.at(16 * scale, 32 * scale);
				const right = image.at(48 * scale, 32 * scale);
				expect(close(left, [255, 128, 0, 255]), `left = ${left.join(',')}`).toBe(true);
				expect(close(right, [0x20, 0x40, 0x80, 255]), `right = ${right.join(',')}`).toBe(true);
				// A scaled export leaves the on-screen frame at its own size.
				expect((await renderer.readPixels()).width).toBe(64);
			});
		}
	}

	it('re-rasterises texture-mode SVGs at the export scale (matches a native resolution-2 render)', async () => {
		const detailed =
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="16" y="16" width="32" height="32" fill="#ff8000" transform="rotate(30 32 32)"/>' +
			'<circle cx="32" cy="32" r="24" fill="none" stroke="#ffffff" stroke-width="3" stroke-dasharray="4 3"/></svg>';
		const table = { art: utf8(detailed) };
		const document = doc([scene('s', [{ ...base, id: 'v', type: 'svg', assetId: 'art', mode: 'texture', width: 64, height: 64 } satisfies SvgNode])], {
			assets: { art: { id: 'art', kind: 'svg', src: 'asset:art', mime: 'image/svg+xml' } }
		});
		const read = async (blob: Blob): Promise<Uint8ClampedArray> => {
			const bitmap = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
			context.drawImage(bitmap, 0, 0);
			return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
		};
		const scaled = await makeRenderer({ assets: memoryAssets(table) });
		scaled.setDocument(document);
		await scaled.renderAt(0);
		const before = await scaled.readPixels();
		const exported = await read(await scaled.extract({ scale: 2 }));
		const native = await makeRenderer({ assets: memoryAssets(table), resolution: 2 });
		native.setDocument(document);
		await native.renderAt(0);
		const reference = await read(await native.extract());
		expect(exported.length).toBe(128 * 128 * 4);
		expect(reference.length).toBe(exported.length);
		let differing = 0;
		for (let i = 0; i < exported.length; i += 4) {
			for (let c = 0; c < 4; c++) {
				if (Math.abs((exported[i + c] as number) - (reference[i + c] as number)) > 2) {
					differing++;
					break;
				}
			}
		}
		expect(differing).toBeLessThan(128 * 128 * 0.005);
		// The on-screen 1x frame and later 1x renders are unchanged by the scaled export.
		expect((await scaled.readPixels()).pixels).toEqual(before.pixels);
		await scaled.renderAt(0);
		expect((await scaled.readPixels()).pixels).toEqual(before.pixels);
	});

	it('rejects reads before the first render and invalid scales', async () => {
		const renderer = await makeRenderer();
		await expect(renderer.readPixels()).rejects.toThrow('nothing rendered yet');
		await expect(renderer.extract()).rejects.toThrow('nothing rendered yet');
		await expect(renderer.renderAt(0)).rejects.toThrow('call setDocument() first');
		renderer.setDocument(doc([scene('s', [])]));
		await expect(renderer.extract({ scale: 0 })).rejects.toThrow('nothing rendered yet');
		await renderer.renderAt(0);
		await expect(renderer.extract({ scale: -1 })).rejects.toThrow('invalid extract scale -1');
		await expect(renderer.extract({ scale: Number.NaN })).rejects.toThrow('invalid extract scale NaN');
		await expect(renderer.extract({ format: 'toString' as never })).rejects.toThrow('unsupported format "toString"');
		await expect(renderer.extract({ format: 'gif' as never })).rejects.toThrow('unsupported format "gif"');
	});

	it('does not cache superseded font loads or dispose retired loaders when setDocument races prepare()', async () => {
		const calls: string[] = [];
		let releaseFirst: (() => void) | undefined;
		const fonts = {
			ensure: vi.fn(async (requests: readonly { family: string }[]) => {
				calls.push(requests.map((r) => r.family).join(','));
				if (calls.length === 1) {
					await new Promise<void>((resolve) => {
						releaseFirst = resolve;
					});
				}
			}),
			dispose: vi.fn()
		};
		const renderer = await makeRenderer({ fonts });
		const d1 = doc([scene('s', [text('t1', 'Hi', { base: { fontFamily: 'RaceFont', fontSize: 18, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 } })])]);
		const d2 = doc([scene('s', [text('t2', 'Yo', { base: { fontFamily: 'RaceFont', fontSize: 18, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 } })])]);
		renderer.setDocument(d1);
		const p1 = renderer.renderAt(0);
		await vi.waitFor(() => expect(calls).toEqual(['RaceFont']));
		// Supersede doc1 while its font load is still pending, then let the first load resolve.
		renderer.setDocument(d2);
		releaseFirst?.();
		await p1;
		// Because doc2 bumped version before load1 resolved, load1 must NOT mark RaceFont ensured for doc2.
		await renderer.renderAt(0);
		expect(calls).toEqual(['RaceFont', 'RaceFont']);
	});

	it('closes ImageBitmaps on asset release, sync, stale-generation decode, and destroy', async () => {
		const closeSpy = vi.spyOn(ImageBitmap.prototype, 'close');
		try {
			const png = await solidPng([255, 0, 0, 255], 4);
			let releaseSlow: ((bytes: Uint8Array) => void) | undefined;
			let slow = true;
			const assets = {
				loadBytes: vi.fn(async (asset: { id: string }) => {
					if (asset.id === 'slow' && slow) {
						return await new Promise<Uint8Array>((resolve) => {
							releaseSlow = resolve;
						});
					}
					return png;
				})
			};
			const renderer = await makeRenderer({ assets });
			const dImg = doc([scene('s', [imageNode('img', 'fast')])], { assets: { fast: imageAsset('fast') } });
			renderer.setDocument(dImg);
			await renderer.renderAt(0);
			expect(renderer.stats().texturesLive).toBeGreaterThan(0);

			// Switching documents drops the old ImageBitmap texture and closes its ImageBitmap.
			renderer.setDocument(doc([scene('s', [rect('r')])]));
			expect(closeSpy).toHaveBeenCalledTimes(1);

			// A decode that finishes after setDocument() invalidated its generation closes immediately without leaking.
			renderer.setDocument(doc([scene('s', [imageNode('img2', 'slow')])], { assets: { slow: imageAsset('slow') } }));
			const pendingSlow = renderer.renderAt(0);
			await vi.waitFor(() => expect(releaseSlow).toBeTypeOf('function'));
			renderer.setDocument(doc([scene('s', [rect('r2')])]));
			releaseSlow?.(png);
			await pendingSlow;
			expect(closeSpy).toHaveBeenCalledTimes(2);

			// Same on destroy() when textures are live.
			slow = false;
			renderer.setDocument(dImg);
			await renderer.renderAt(0);
			renderer.destroy();
			expect(closeSpy).toHaveBeenCalledTimes(3);
		} finally {
			closeSpy.mockRestore();
		}
	});

	it('recreates scaled extract targets on concurrent resize() and handles destroy() safely', async () => {
		let triggerOnce = false;
		const renderer = await makeRenderer({ width: 32, height: 32 });
		renderer.setVideoProvider({
			mode: 'exact',
			prepare: async () => {
				if (triggerOnce) {
					triggerOnce = false;
					renderer.resize(48, 24);
				}
			},
			frame: () => undefined,
			whenReady: async () => {}
		});
		renderer.setDocument(
			doc([
				scene('s', [
					rect('r', { width: 64, height: 64, fill: '#00ff00' }),
					{ id: 'v', type: 'video', visible: true, locked: false, transform: { ...identity }, opacity: 1, width: 8, height: 8, fit: 'fill', assetId: 'vid', volume: 1, playbackRate: 1 }
				])
			])
		);
		await renderer.renderAt(0);
		// Second extract calls draw() which triggers resize(48, 24) mid-framePixels.
		triggerOnce = true;
		const blob = await renderer.extract({ format: 'png', scale: 2 });
		const bitmap = await createImageBitmap(blob);
		expect({ width: bitmap.width, height: bitmap.height }).toEqual({ width: 96, height: 48 });
		bitmap.close();

		// Destroying while an extract is queued/running never fails trying to restore/unbind display on a destroyed root.
		const pendingExtract = renderer.extract({ format: 'png', scale: 2 });
		renderer.destroy();
		await expect(pendingExtract).rejects.toThrow(/destroyed/u);
	});

	it('renders filtered nodes with overlay blend mode at resolution > 1 and scaled extract', async () => {
		const renderer = await makeRenderer({ width: 32, height: 32, resolution: 2 });
		const backdrop = rect('bg', { width: 32, height: 32, fill: '#808080' });
		const top = rect('fg', {
			width: 32,
			height: 32,
			fill: '#ff0000',
			blendMode: 'overlay',
			effects: [{ type: 'blur', radius: 2 }]
		});
		renderer.setDocument(doc([scene('s', [backdrop, top])], { width: 32, height: 32 }));
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expect(pixels.width).toBe(64);
		expectPixel(pixels, 32, 32, [255, 0, 0, 255], 4);
		const scaled = await renderer.extract({ format: 'png', scale: 2 });
		const bitmap = await createImageBitmap(scaled);
		expect({ width: bitmap.width, height: bitmap.height }).toEqual({ width: 128, height: 128 });
		bitmap.close();
	});
});
