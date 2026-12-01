import {
	addNode,
	createStore,
	removeNodes,
	reorderNode,
	setNodeProps,
	updateLayer,
	updateScene,
	type CFDocument,
	type CFPatch,
	type DocumentStore
} from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, doc, expectPixel, identity, layer, makeRenderer, memoryAssets, rect, scene } from './helpers.js';

afterEach(cleanup);

function fixture(): CFDocument {
	const s1 = scene('s1', [
		rect('a', { width: 40, height: 40, fill: '#ff0000' }),
		rect('b', { width: 40, height: 40, fill: '#00ff00', transform: { ...identity, x: 16, y: 16 } }),
		{
			id: 'g',
			type: 'group',
			visible: true,
			locked: false,
			opacity: 1,
			transform: { ...identity, x: 40, y: 0 },
			children: [rect('g1', { width: 16, height: 16, fill: '#0000ff' })]
		}
	]);
	s1.layers.push(layer('top', [rect('c', { width: 8, height: 8, fill: '#ffffff', transform: { ...identity, x: 50, y: 50 } })]));
	return doc([s1, scene('s2', [rect('d', { fill: '#ffff00' })], { background: '#222222' })]);
}

describe('applyPatches', () => {
	const edits: [string, (store: DocumentStore) => void][] = [
		['node prop', (store) => setNodeProps(store, 'a', { fill: '#ff00ff', width: 30 })],
		['nested node prop', (store) => setNodeProps(store, 'g1', { transform: { y: 20 } })],
		['add node', (store) => addNode(store, { sceneId: 's1', layerId: 's1-layer' }, rect('n', { fill: '#00ffff', transform: { ...identity, x: 4, y: 44 } }), 1)],
		['remove node', (store) => removeNodes(store, ['b'])],
		['reorder', (store) => reorderNode(store, 'a', 2)],
		['layer opacity', (store) => updateLayer(store, 's1-layer', { opacity: 0.5 })],
		['layer visibility', (store) => updateLayer(store, 'top', { visible: false })],
		['scene background', (store) => updateScene(store, 's1', { background: '#404040' })],
		['add mask', (store) => setNodeProps(store, 'b', { mask: { nodeId: 'c' } })]
	];

	for (const [label, edit] of edits) {
		it(`matches setDocument pixels after: ${label}`, async () => {
			const store = createStore(fixture());
			const incremental = await makeRenderer();
			incremental.setDocument(store.get());
			await incremental.renderAt(0);
			const before = await incremental.readPixels();
			const patches: CFPatch[] = [];
			store.subscribe((_doc, batch) => patches.push(...batch));
			edit(store);
			expect(patches.length).toBeGreaterThan(0);
			incremental.applyPatches(store.get(), patches);
			await incremental.renderAt(0);
			const patched = await incremental.readPixels();

			const fresh = await makeRenderer();
			fresh.setDocument(store.get());
			await fresh.renderAt(0);
			const full = await fresh.readPixels();
			expect(patched.pixels).toEqual(full.pixels);
			expect(patched.pixels).not.toEqual(before.pixels);
		});
	}

	it('keeps unchanged node displays and rebuilds edited ones', async () => {
		const store = createStore(fixture());
		const renderer = await makeRenderer();
		renderer.setDocument(store.get());
		await renderer.renderAt(0);
		const a = renderer.nodeDisplay('a');
		const b = renderer.nodeDisplay('b');
		expect(a).toBeDefined();
		const patches: CFPatch[] = [];
		store.subscribe((_doc, batch) => patches.push(...batch));
		setNodeProps(store, 'a', { width: 10 });
		renderer.applyPatches(store.get(), patches);
		await renderer.renderAt(0);
		expect(renderer.nodeDisplay('b')).toBe(b);
		expect(renderer.nodeDisplay('a')).not.toBe(a);
		removeNodes(store, ['b']);
		renderer.applyPatches(store.get(), patches.splice(0));
		await renderer.renderAt(0);
		expect(renderer.nodeDisplay('b')).toBeUndefined();
	});

	it('patches before the first setDocument act as setDocument', async () => {
		const renderer = await makeRenderer();
		renderer.applyPatches(fixture(), []);
		await renderer.renderAt(0);
		expectPixel(await renderer.readPixels(), 4, 4, [255, 0, 0, 255]);
	});

	it('undo patches restore the original pixels', async () => {
		const store = createStore(fixture());
		const renderer = await makeRenderer();
		renderer.setDocument(store.get());
		await renderer.renderAt(0);
		const original = await renderer.readPixels();
		const patches: CFPatch[] = [];
		store.subscribe((_doc, batch) => patches.push(...batch));
		removeNodes(store, ['a', 'g']);
		renderer.applyPatches(store.get(), patches.splice(0));
		await renderer.renderAt(0);
		store.undo();
		renderer.applyPatches(store.get(), patches.splice(0));
		await renderer.renderAt(0);
		expect((await renderer.readPixels()).pixels).toEqual(original.pixels);
	});
});

describe('determinism', () => {
	const animated = () =>
		doc([
			scene('s', [
				rect('r', {
					width: 20,
					height: 12,
					transform: {
						...identity,
						anchorX: 0.5,
						anchorY: 0.5,
						x: { keyframes: [{ atMs: 0, value: 10 }, { atMs: 90, value: 50, easing: 'ease_in_out' }] },
						y: 32,
						rotation: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 90, value: 135 }] }
					},
					opacity: { keyframes: [{ atMs: 0, value: 0.3 }, { atMs: 90, value: 1 }] }
				})
			])
		]);

	it('renders the same ms twice to identical pixels', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(animated());
		await renderer.renderAt(45);
		const first = await renderer.readPixels();
		await renderer.renderAt(45);
		expect((await renderer.readPixels()).pixels).toEqual(first.pixels);
	});

	it('gives identical pixels per time regardless of render order', async () => {
		const capture = async (order: number[]) => {
			const renderer = await makeRenderer();
			renderer.setDocument(animated());
			const out = new Map<number, Uint8ClampedArray>();
			for (const ms of order) {
				await renderer.renderAt(ms);
				out.set(ms, (await renderer.readPixels()).pixels);
			}
			return out;
		};
		const backwards = await capture([90, 0, 45]);
		const forwards = await capture([0, 45, 90]);
		for (const ms of [0, 45, 90]) expect(backwards.get(ms)).toEqual(forwards.get(ms));
		expect(forwards.get(0)).not.toEqual(forwards.get(90));
	});

	it('serialises concurrent renders in call order', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(animated());
		await Promise.all([renderer.renderAt(0), renderer.renderAt(90)]);
		const last = await renderer.readPixels();
		await renderer.renderAt(90);
		expect((await renderer.readPixels()).pixels).toEqual(last.pixels);
	});

	it('masks with a target in a later layer on the first frame and while it moves', async () => {
		const masked = () => {
			const s = scene('s', [rect('big', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'hole' } })]);
			s.layers.push(
				layer('top', [
					rect('hole', {
						width: 8,
						height: 8,
						transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 8 }, { atMs: 90, value: 48 }] }, y: 40 }
					})
				])
			);
			return doc([s]);
		};
		const capture = async (order: number[]) => {
			const renderer = await makeRenderer();
			renderer.setDocument(masked());
			const out = new Map<number, Awaited<ReturnType<typeof renderer.readPixels>>>();
			for (const ms of order) {
				await renderer.renderAt(ms);
				out.set(ms, await renderer.readPixels());
			}
			return out;
		};
		const forwards = await capture([0, 90]);
		const backwards = await capture([90, 0]);
		// The mask sits where the target is at each time, and the target itself is not drawn.
		expectPixel(forwards.get(0)!, 10, 42, [0, 255, 0, 255]);
		expectPixel(forwards.get(0)!, 50, 42, [0, 0, 0, 255]);
		expectPixel(forwards.get(90)!, 50, 42, [0, 255, 0, 255]);
		expectPixel(forwards.get(90)!, 10, 42, [0, 0, 0, 255]);
		for (const ms of [0, 90]) expect(backwards.get(ms)!.pixels).toEqual(forwards.get(ms)!.pixels);
	});
});

describe('resize and lifecycle', () => {
	it('resizes canvas and frame', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64 })])]));
		await renderer.renderAt(0);
		renderer.resize(32, 16);
		expect([renderer.canvas.width, renderer.canvas.height]).toEqual([32, 16]);
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expect([pixels.width, pixels.height]).toEqual([32, 16]);
		// The 64x64 scene is stretched to the output, so the full-size rect fills it.
		expectPixel(pixels, 31, 15, [255, 0, 0, 255]);
		expect(() => renderer.resize(0, 10)).toThrow('invalid size 0x10');
	});

	it('renders at resolution 2', async () => {
		const renderer = await makeRenderer({ resolution: 2 });
		renderer.setDocument(doc([scene('s', [rect('r', { width: 32, height: 64 })])]));
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expect([pixels.width, pixels.height, renderer.canvas.width]).toEqual([128, 128, 128]);
		expectPixel(pixels, 60, 60, [255, 0, 0, 255]);
		expectPixel(pixels, 68, 60, [0, 0, 0, 255]);
	});

	it('draws transparent output without backgrounds', async () => {
		const renderer = await makeRenderer({ transparent: true });
		renderer.setDocument(doc([scene('s', [rect('r', { width: 32, height: 64, fill: '#ff000080' })], { background: '#ffffff' })]));
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 48, 32, [0, 0, 0, 0]);
		expectPixel(pixels, 16, 32, [255, 0, 0, 128]);
	});

	it('exposes node displays after their scene rendered', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', [rect('r')]), scene('t', [rect('q')])]));
		expect(renderer.nodeDisplay('r')).toBeUndefined();
		await renderer.renderAt(0);
		expect(renderer.nodeDisplay('r')?.label).toBe('r');
		expect(renderer.nodeDisplay('q')).toBeUndefined();
		await renderer.renderScene('t', 0);
		expect(renderer.nodeDisplay('q')?.label).toBe('q');
	});

	it('whenReady settles after asset loads, setDocument retries failures', async () => {
		const table: Record<string, Uint8Array> = {};
		const assets = memoryAssets(table);
		const renderer = await makeRenderer({ assets });
		const document = doc(
			[scene('s', [{ id: 'i', type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'img', width: 64, height: 64, fit: 'fill' }])],
			{ assets: { img: { id: 'img', kind: 'image', src: 'asset:img', mime: 'image/png' } } }
		);
		renderer.setDocument(document);
		await renderer.renderAt(0);
		await renderer.whenReady();
		expect(renderer.getErrors()).toEqual([{ assetId: 'img', message: 'no bytes for img' }]);
		renderer.setDocument(document);
		expect(renderer.getErrors()).toEqual([]);
		expect(assets.calls).toEqual(['img']);
	});
});

describe('review regressions: masks and time', () => {
	const maskDoc = (extra: Parameters<typeof layer>[2]) => {
		const s = scene('s', [rect('big', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'hole' } })]);
		s.layers.push(
			layer(
				'masks',
				[
					rect('hole', {
						width: 8,
						height: 8,
						transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 8 }, { atMs: 90, value: 48 }] }, y: 40 }
					})
				],
				extra
			)
		);
		return doc([s]);
	};

	for (const [label, extra, hideGuides] of [
		['a hidden layer', { visible: false }, false],
		['a guide layer with hideGuides', { role: 'guide' as const }, true]
	] as const) {
		it(`mask target in ${label} follows its keyframes`, async () => {
			const renderer = await makeRenderer();
			renderer.setDocument(maskDoc(extra));
			await renderer.renderAt(90, { hideGuides });
			const late = await renderer.readPixels();
			expectPixel(late, 50, 42, [0, 255, 0, 255]);
			expectPixel(late, 10, 42, [0, 0, 0, 255]);
			await renderer.renderAt(0, { hideGuides });
			const early = await renderer.readPixels();
			expectPixel(early, 10, 42, [0, 255, 0, 255]);
			expectPixel(early, 50, 42, [0, 0, 0, 255]);
		});
	}

	it('rejects non-finite times', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s1', [rect('r', { width: 64, height: 64 })]), scene('s2', [rect('g', { width: 64, height: 64, fill: '#00ff00' })])]));
		await expect(renderer.renderAt(Number.NaN)).rejects.toThrow('renderAt: time must be a finite number of ms, got NaN');
		await expect(renderer.renderAt(Number.POSITIVE_INFINITY)).rejects.toThrow('got Infinity');
		await expect(renderer.renderScene('s1', Number.NaN)).rejects.toThrow('renderScene: time must be a finite number of ms, got NaN');
		await renderer.renderAt(0);
		expectPixel(await renderer.readPixels(), 32, 32, [255, 0, 0, 255]);
	});
});

describe('setHiddenNodes (CF-204: the node edited inline is hidden)', () => {
	it('hides nodes and groups from later frames without changing the document, and shows them again', async () => {
		const renderer = await makeRenderer();
		const document = fixture();
		renderer.setDocument(document);
		await renderer.renderScene('s1', 0);
		const shown = await renderer.readPixels();
		expectPixel(shown, 4, 4, [255, 0, 0, 255]);
		expectPixel(shown, 44, 4, [0, 0, 255, 255]);
		renderer.setHiddenNodes(['a', 'g', 'unknown']);
		expect(renderer.hiddenNodes().sort()).toEqual(['a', 'g', 'unknown']);
		await renderer.renderScene('s1', 0);
		const hidden = await renderer.readPixels();
		// "a" is gone (background shows), "b" still draws, the group "g" with its child is gone.
		expectPixel(hidden, 4, 4, [0, 0, 0, 255]);
		expectPixel(hidden, 20, 20, [0, 255, 0, 255]);
		expectPixel(hidden, 44, 4, [0, 0, 0, 255]);
		renderer.setHiddenNodes([]);
		await renderer.renderScene('s1', 0);
		const again = await renderer.readPixels();
		expect(again.pixels).toEqual(shown.pixels);
	});
});
