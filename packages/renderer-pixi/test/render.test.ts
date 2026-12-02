import type { GroupNode, Node, PathNode, SvgNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { classifySvg } from '../src/index.js';
import { cleanup, countInk, doc, expectPixel, identity, layer, makeRenderer, memoryAssets, pngBytes, px, rect, scene, text, utf8 } from './helpers.js';

afterEach(cleanup);

async function draw(nodes: Node[], ms = 0, sceneExtra = {}, docExtra = {}, rendererExtra = {}) {
	const renderer = await makeRenderer(rendererExtra);
	renderer.setDocument(doc([scene('s', nodes, sceneExtra)], docExtra));
	await renderer.renderAt(ms);
	return { renderer, pixels: await renderer.readPixels() };
}

describe('renderer: canvas and init', () => {
	it('initialises WebGL and reads the full canvas', async () => {
		const { renderer, pixels } = await draw([]);
		expect(renderer.canvas.width).toBe(64);
		expect(renderer.canvas.height).toBe(64);
		expect(pixels.width).toBe(64);
		expect(pixels.height).toBe(64);
		expect(pixels.pixels.length).toBe(64 * 64 * 4);
		expectPixel(pixels, 0, 0, [0, 0, 0, 255]);
	});

	it('clears to the scene background, falling back to the document background', async () => {
		const own = await draw([], 0, { background: '#336699' });
		expectPixel(own.pixels, 10, 10, [0x33, 0x66, 0x99, 255]);
		const inherited = await draw([], 0, {}, { background: '#102030' });
		expectPixel(inherited.pixels, 10, 10, [0x10, 0x20, 0x30, 255]);
	});

	it('rows run top to bottom', async () => {
		const { pixels } = await draw([rect('r', { width: 64, height: 16 })]);
		expectPixel(pixels, 32, 4, [255, 0, 0, 255]);
		expectPixel(pixels, 32, 60, [0, 0, 0, 255]);
	});
});

describe('renderer: shapes', () => {
	it('fills a rect', async () => {
		const { pixels } = await draw([rect('r', { transform: { ...identity, x: 8, y: 8 } })]);
		expectPixel(pixels, 20, 20, [255, 0, 0, 255]);
		expectPixel(pixels, 4, 4, [0, 0, 0, 255]);
		expectPixel(pixels, 50, 50, [0, 0, 0, 255]);
	});

	it('draws rect fills with alpha colours', async () => {
		const { pixels } = await draw([rect('r', { width: 64, height: 64, fill: '#ffffff80' })]);
		const value = Math.round(255 * (0x80 / 255));
		expectPixel(pixels, 32, 32, [value, value, value, 255]);
	});

	it('fills an ellipse at the centre, not in the corner', async () => {
		const { pixels } = await draw([rect('e', { shape: 'ellipse', width: 64, height: 64, fill: '#00ff00' })]);
		expectPixel(pixels, 32, 32, [0, 255, 0, 255]);
		expectPixel(pixels, 2, 2, [0, 0, 0, 255]);
		expectPixel(pixels, 61, 61, [0, 0, 0, 255]);
	});

	it('rounds rect corners', async () => {
		const { pixels } = await draw([rect('r', { width: 64, height: 64, cornerRadius: 24 })]);
		expectPixel(pixels, 1, 1, [0, 0, 0, 255]);
		expectPixel(pixels, 32, 1, [255, 0, 0, 255]);
	});

	it('draws polygons and stars inside their box', async () => {
		const polygon = await draw([rect('p', { shape: 'polygon', points: 4, width: 64, height: 64 })]);
		expectPixel(polygon.pixels, 32, 32, [255, 0, 0, 255]);
		expectPixel(polygon.pixels, 3, 3, [0, 0, 0, 255]);
		const star = await draw([rect('s', { shape: 'star', points: 5, innerRatio: 0.4, width: 64, height: 64 })]);
		expectPixel(star.pixels, 32, 32, [255, 0, 0, 255]);
		expectPixel(star.pixels, 32, 3, [255, 0, 0, 255]);
		expectPixel(star.pixels, 3, 3, [0, 0, 0, 255]);
	});

	it('strokes without a fill', async () => {
		const { pixels } = await draw([
			rect('r', { transform: { ...identity, x: 8, y: 8 }, width: 48, height: 48, fill: undefined, stroke: { color: '#00ff00', width: 4 } })
		]);
		expectPixel(pixels, 8, 32, [0, 255, 0, 255]);
		expectPixel(pixels, 32, 32, [0, 0, 0, 255]);
	});

	it('draws dashed strokes solid', async () => {
		const { pixels } = await draw([
			rect('r', { width: 64, height: 64, fill: undefined, stroke: { color: '#00ff00', width: 8, dash: [2, 2] } })
		]);
		expectPixel(pixels, 1, 32, [0, 255, 0, 255]);
		expectPixel(pixels, 1, 33, [0, 255, 0, 255]);
	});

	it('fills a path from its data', async () => {
		const path: PathNode = {
			id: 'p',
			type: 'path',
			visible: true,
			locked: false,
			transform: { ...identity },
			opacity: 1,
			d: 'M0 0 L64 0 L0 64 Z',
			fill: '#0000ff'
		};
		const { pixels } = await draw([path]);
		expectPixel(pixels, 8, 8, [0, 0, 255, 255]);
		expectPixel(pixels, 56, 56, [0, 0, 0, 255]);
	});

	it('skips malformed path data without throwing', async () => {
		const path: PathNode = {
			id: 'bad',
			type: 'path',
			visible: true,
			locked: false,
			transform: { ...identity },
			opacity: 1,
			d: 'M 0 0 L nope',
			fill: '#0000ff'
		};
		const { pixels } = await draw([path]);
		expectPixel(pixels, 8, 8, [0, 0, 0, 255]);
	});

	it('runs a linear gradient along its angle', async () => {
		const gradient = { type: 'linear' as const, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] };
		const horizontal = await draw([rect('g', { width: 64, height: 64, fill: { ...gradient, angle: 0 } })]);
		const left = px(horizontal.pixels, 2, 32)[0];
		const right = px(horizontal.pixels, 61, 32)[0];
		expect(left).toBeLessThan(30);
		expect(right).toBeGreaterThan(225);
		expect(Math.abs(px(horizontal.pixels, 32, 2)[0] - px(horizontal.pixels, 32, 61)[0])).toBeLessThanOrEqual(2);
		const vertical = await draw([rect('g', { width: 64, height: 64, fill: { ...gradient, angle: 90 } })]);
		expect(px(vertical.pixels, 32, 2)[0]).toBeLessThan(30);
		expect(px(vertical.pixels, 32, 61)[0]).toBeGreaterThan(225);
		expect(Math.abs(px(vertical.pixels, 2, 32)[0] - px(vertical.pixels, 61, 32)[0])).toBeLessThanOrEqual(2);
	});

	it('draws radial gradients from the centre out', async () => {
		const fill = { type: 'radial' as const, stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#000000' }] };
		const { pixels } = await draw([rect('g', { width: 64, height: 64, fill })]);
		expect(px(pixels, 32, 32)[0]).toBeGreaterThan(225);
		expect(px(pixels, 32, 1)[0]).toBeLessThan(30);
	});
});

describe('renderer: transforms, opacity and visibility', () => {
	it('rotates around the anchor', async () => {
		const bar = rect('r', {
			width: 40,
			height: 10,
			transform: { ...identity, x: 32, y: 32, anchorX: 0.5, anchorY: 0.5, rotation: 90 }
		});
		const { pixels } = await draw([bar]);
		expectPixel(pixels, 32, 15, [255, 0, 0, 255]);
		expectPixel(pixels, 32, 48, [255, 0, 0, 255]);
		expectPixel(pixels, 15, 32, [0, 0, 0, 255]);
		expectPixel(pixels, 48, 32, [0, 0, 0, 255]);
	});

	it('composes group and child transforms', async () => {
		const group: GroupNode = {
			id: 'g',
			type: 'group',
			visible: true,
			locked: false,
			transform: { ...identity, x: 16, scaleX: 2, scaleY: 2 },
			opacity: 1,
			children: [rect('c', { width: 8, height: 8, transform: { ...identity, x: 4 } })]
		};
		const { pixels } = await draw([group]);
		expectPixel(pixels, 30, 8, [255, 0, 0, 255]);
		expectPixel(pixels, 20, 8, [0, 0, 0, 255]);
		expectPixel(pixels, 30, 20, [0, 0, 0, 255]);
		expectPixel(pixels, 42, 8, [0, 0, 0, 255]);
	});

	it('blends a layer at opacity 0.5 over the background', async () => {
		const renderer = await makeRenderer();
		const s = scene('s', [], { background: '#204060' });
		s.layers = [layer('l', [rect('r', { width: 64, height: 64, fill: '#ffffff' })], { opacity: 0.5 })];
		renderer.setDocument(doc([s]));
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		const mix = (base: number) => Math.round(base + (255 - base) * 0.5);
		expectPixel(pixels, 32, 32, [mix(0x20), mix(0x40), mix(0x60), 255]);
	});

	it('applies node opacity', async () => {
		const { pixels } = await draw([rect('r', { width: 64, height: 64, opacity: 0.25, fill: '#ffffff' })]);
		const value = Math.round(255 * 0.25);
		expectPixel(pixels, 32, 32, [value, value, value, 255]);
	});

	it('does not draw hidden nodes or hidden layers', async () => {
		const hidden = await draw([rect('r', { width: 64, height: 64, visible: false })]);
		expectPixel(hidden.pixels, 32, 32, [0, 0, 0, 255]);
		const renderer = await makeRenderer();
		const s = scene('s', []);
		s.layers = [layer('l', [rect('r', { width: 64, height: 64 })], { visible: false })];
		renderer.setDocument(doc([s]));
		await renderer.renderAt(0);
		expectPixel(await renderer.readPixels(), 32, 32, [0, 0, 0, 255]);
	});

	it('hides guide layers only when asked', async () => {
		const renderer = await makeRenderer();
		const s = scene('s', []);
		s.layers = [layer('guides', [rect('r', { width: 64, height: 64 })], { role: 'guide' })];
		renderer.setDocument(doc([s]));
		await renderer.renderAt(0);
		expectPixel(await renderer.readPixels(), 32, 32, [255, 0, 0, 255]);
		await renderer.renderAt(0, { hideGuides: true });
		expectPixel(await renderer.readPixels(), 32, 32, [0, 0, 0, 255]);
	});

	it('shows a node only inside its clip window', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64, clip: { startMs: 100, durationMs: 200 } })])]));
		await renderer.renderAt(50);
		expectPixel(await renderer.readPixels(), 32, 32, [0, 0, 0, 255]);
		await renderer.renderAt(150);
		expectPixel(await renderer.readPixels(), 32, 32, [255, 0, 0, 255]);
		await renderer.renderAt(300);
		expectPixel(await renderer.readPixels(), 32, 32, [0, 0, 0, 255]);
	});

	it('samples keyframed x at two times', async () => {
		const renderer = await makeRenderer();
		const mover = rect('r', {
			width: 16,
			height: 16,
			transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 40 }] } }
		});
		renderer.setDocument(doc([scene('s', [mover])]));
		await renderer.renderAt(0);
		let pixels = await renderer.readPixels();
		expectPixel(pixels, 8, 8, [255, 0, 0, 255]);
		expectPixel(pixels, 48, 8, [0, 0, 0, 255]);
		await renderer.renderAt(1000);
		pixels = await renderer.readPixels();
		expectPixel(pixels, 8, 8, [0, 0, 0, 255]);
		expectPixel(pixels, 48, 8, [255, 0, 0, 255]);
		await renderer.renderAt(500);
		pixels = await renderer.readPixels();
		expectPixel(pixels, 22, 8, [255, 0, 0, 255]);
		expectPixel(pixels, 18, 8, [0, 0, 0, 255]);
	});
});

describe('renderer: text', () => {
	it('draws text runs inside the box', async () => {
		const renderer = await makeRenderer({ width: 128, height: 32 });
		renderer.setDocument(doc([scene('s', [text('t', 'MMMM', { base: { fontFamily: 'sans-serif', fontSize: 20, fontWeight: 700, italic: false, fill: '#ffffff', letterSpacing: 0 } })])], { width: 128, height: 32 }));
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expect(countInk(pixels, 0, 0, 64, 32, [0, 0, 0, 255])).toBeGreaterThan(40);
		expect(countInk(pixels, 80, 0, 128, 32, [0, 0, 0, 255])).toBe(0);
	});

	it('typewriter hides characters beyond the visible count', async () => {
		const renderer = await makeRenderer({ width: 128, height: 32 });
		const node = text('t', 'MMMMMMMM', {
			base: { fontFamily: 'sans-serif', fontSize: 14, fontWeight: 700, italic: false, fill: '#ffffff', letterSpacing: 0 },
			effects: [{ phase: 'in', preset: 'typewriter', durationMs: 1000 }]
		});
		renderer.setDocument(doc([scene('s', [node], { durationMs: 2000 })], { width: 128, height: 32 }));
		const black: [number, number, number, number] = [0, 0, 0, 255];
		await renderer.renderAt(1500);
		const full = await renderer.readPixels();
		expect(countInk(full, 0, 0, 40, 32, black)).toBeGreaterThan(20);
		expect(countInk(full, 64, 0, 128, 32, black)).toBeGreaterThan(20);
		await renderer.renderAt(500);
		const half = await renderer.readPixels();
		expect(countInk(half, 0, 0, 40, 32, black)).toBeGreaterThan(20);
		expect(countInk(half, 64, 0, 128, 32, black)).toBe(0);
		await renderer.renderAt(0);
		expect(countInk(await renderer.readPixels(), 0, 0, 128, 32, black)).toBe(0);
	});

	it('draws run backgrounds and underlines', async () => {
		const renderer = await makeRenderer();
		const node = text('t', 'ab', {
			width: 64,
			base: { fontFamily: 'sans-serif', fontSize: 20, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0, background: '#0000ff', underline: true }
		});
		renderer.setDocument(doc([scene('s', [node])]));
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 1, 1, [0, 0, 255, 255]);
		expectPixel(pixels, 40, 10, [0, 0, 0, 255]);
	});
});

describe('renderer: images and svg', () => {
	const asset = (id: string, kind: 'image' | 'svg', mime: string) => ({ id, kind, src: `asset:${id}`, mime });

	async function image(fit: 'fill' | 'contain' | 'cover') {
		const bytes = await pngBytes(2, 1, [255, 0, 0, 255, 0, 0, 255, 255]);
		const renderer = await makeRenderer({ assets: memoryAssets({ img: bytes }) });
		renderer.setDocument(
			doc(
				[
					scene('s', [
						{ id: 'i', type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'img', width: 64, height: 64, fit }
					])
				],
				{ assets: { img: asset('img', 'image', 'image/png') } }
			)
		);
		await renderer.renderAt(0);
		return { renderer, pixels: await renderer.readPixels() };
	}

	it('contains a 2x1 image: letterboxed, red left and blue right', async () => {
		const { pixels, renderer } = await image('contain');
		expectPixel(pixels, 32, 4, [0, 0, 0, 255]);
		expectPixel(pixels, 32, 60, [0, 0, 0, 255]);
		expectPixel(pixels, 4, 32, [255, 0, 0, 255]);
		expectPixel(pixels, 60, 32, [0, 0, 255, 255]);
		expect(renderer.getErrors()).toEqual([]);
	});

	it('covers with a 2x1 image: fills the box with the centre of the image', async () => {
		const { pixels } = await image('cover');
		// The visible source spans x 0.5..1.5, so linear sampling blends red into blue across the box.
		const blueAt = (x: number) => (x + 0.5) / 64;
		for (const [x, y] of [[16, 4], [16, 60], [48, 32]] as const) {
			expectPixel(pixels, x, y, [Math.round(255 * (1 - blueAt(x))), 0, Math.round(255 * blueAt(x)), 255]);
		}
	});

	it('fills with a 2x1 image: stretched over the whole box', async () => {
		const { pixels } = await image('fill');
		expectPixel(pixels, 4, 4, [255, 0, 0, 255]);
		expectPixel(pixels, 60, 60, [0, 0, 255, 255]);
	});

	it('draws a placeholder and records an error when an asset fails', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(
			doc(
				[scene('s', [{ id: 'i', type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'img', width: 64, height: 64, fit: 'fill' }])],
				{ assets: { img: asset('img', 'image', 'image/png') } }
			)
		);
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 32, 32, [Math.round(0x64 * 0.35), Math.round(0x74 * 0.35), Math.round(0x8b * 0.35), 255]);
		expectPixel(pixels, 0, 32, [0x94, 0xa3, 0xb8, 255]);
		expect(renderer.getErrors()).toEqual([{ assetId: 'img', message: 'no bytes for img' }]);
	});

	it('draws video nodes as placeholders and audio as nothing', async () => {
		const base = { visible: true, locked: false, transform: { ...identity }, opacity: 1 };
		const nodes: Node[] = [
			{ ...base, id: 'v', type: 'video', assetId: 'a', width: 32, height: 32, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: false },
			{ ...base, id: 'au', type: 'audio', assetId: 'a', trimInMs: 0, volume: 1 }
		];
		const { pixels } = await draw(nodes);
		const fill: [number, number, number, number] = [Math.round(0x64 * 0.35), Math.round(0x74 * 0.35), Math.round(0x8b * 0.35), 255];
		expectPixel(pixels, 16, 16, fill);
		expectPixel(pixels, 48, 16, [0, 0, 0, 255]);
		expectPixel(pixels, 16, 48, [0, 0, 0, 255]);
	});

	const vectorSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#00ff00"/></svg>';
	const textureSvg =
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g transform="translate(0 0)"><rect width="10" height="10" fill="#0000ff"/></g><script>alert(1)</script></svg>';

	it('classifies, then draws both vector and texture svgs', async () => {
		expect(classifySvg(vectorSvg)).toBe('vector');
		expect(classifySvg(textureSvg)).toBe('texture');
		const base = { type: 'svg' as const, visible: true, locked: false, opacity: 1, width: 32, height: 32 };
		const nodes: SvgNode[] = [
			{ ...base, id: 'v', assetId: 'vec', mode: 'vector', transform: { ...identity } },
			{ ...base, id: 't', assetId: 'tex', mode: 'vector', transform: { ...identity, x: 32, y: 32 } }
		];
		const renderer = await makeRenderer({ assets: memoryAssets({ vec: utf8(vectorSvg), tex: utf8(textureSvg) }) });
		renderer.setDocument(
			doc([scene('s', nodes)], { assets: { vec: asset('vec', 'svg', 'image/svg+xml'), tex: asset('tex', 'svg', 'image/svg+xml') } })
		);
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 16, 16, [0, 255, 0, 255]);
		expectPixel(pixels, 48, 48, [0, 0, 255, 255]);
		expectPixel(pixels, 48, 16, [0, 0, 0, 255]);
		expect(renderer.getErrors()).toEqual([]);
	});

	it('recolours svgs in both modes', async () => {
		const base = { type: 'svg' as const, visible: true, locked: false, opacity: 1, width: 32, height: 32, recolor: { '#00ff00': '#ff0000' } };
		const nodes: SvgNode[] = [
			{ ...base, id: 'v', assetId: 'vec', mode: 'vector', transform: { ...identity } },
			{ ...base, id: 't', assetId: 'vec', mode: 'texture', transform: { ...identity, x: 32, y: 32 } }
		];
		const renderer = await makeRenderer({ assets: memoryAssets({ vec: utf8(vectorSvg) }) });
		renderer.setDocument(doc([scene('s', nodes)], { assets: { vec: asset('vec', 'svg', 'image/svg+xml') } }));
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 16, 16, [255, 0, 0, 255]);
		expectPixel(pixels, 48, 48, [255, 0, 0, 255]);
	});
});

describe('renderer: filters, masks and blend modes', () => {
	it('blur spreads colour outside the shape', async () => {
		const square = rect('r', { width: 16, height: 16, fill: '#ffffff', transform: { ...identity, x: 24, y: 24 } });
		const sharp = await draw([square]);
		expectPixel(sharp.pixels, 20, 32, [0, 0, 0, 255]);
		const blurred = await draw([{ ...square, filters: [{ type: 'blur', strength: 8 }] }]);
		expect(px(blurred.pixels, 20, 32)[0]).toBeGreaterThan(20);
		expect(px(blurred.pixels, 32, 32)[0]).toBeLessThan(255);
	});

	it('animates blur strength per frame', async () => {
		const renderer = await makeRenderer();
		const square = rect('r', {
			width: 16,
			height: 16,
			fill: '#ffffff',
			transform: { ...identity, x: 24, y: 24 },
			filters: [{ type: 'blur', strength: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 8 }] } }]
		});
		renderer.setDocument(doc([scene('s', [square])]));
		await renderer.renderAt(0);
		expectPixel(await renderer.readPixels(), 20, 32, [0, 0, 0, 255]);
		await renderer.renderAt(1000);
		expect(px(await renderer.readPixels(), 20, 32)[0]).toBeGreaterThan(20);
	});

	it('applies colour filters', async () => {
		const gray = await draw([rect('r', { width: 64, height: 64, fill: '#ff0000', filters: [{ type: 'color', saturation: -1 }] })]);
		const [r, g, b] = px(gray.pixels, 32, 32);
		expect(Math.abs(r - g)).toBeLessThanOrEqual(2);
		expect(Math.abs(g - b)).toBeLessThanOrEqual(2);
		const swap = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0];
		const matrix = await draw([rect('r', { width: 64, height: 64, fill: '#ff0000', filters: [{ type: 'color_matrix', matrix: swap }] })]);
		expectPixel(matrix.pixels, 32, 32, [0, 0, 255, 255]);
	});

	it('draws a drop shadow at its offset', async () => {
		const { pixels } = await draw([
			rect('r', {
				width: 16,
				height: 16,
				fill: '#ffffff',
				transform: { ...identity, x: 8, y: 8 },
				filters: [{ type: 'drop_shadow', color: '#00ff00', alpha: 1, blur: 0, offsetX: 24, offsetY: 24 }]
			})
		]);
		expectPixel(pixels, 16, 16, [255, 255, 255, 255]);
		expect(px(pixels, 40, 40)[1]).toBeGreaterThan(200);
		expectPixel(pixels, 56, 8, [0, 0, 0, 255]);
	});

	it('applies chroma_key (keyed colour removed, far colours kept)', async () => {
		const { pixels } = await draw([
			rect('r', { width: 32, height: 64, filters: [{ type: 'chroma_key', color: '#ff0000', similarity: 0.5, smoothness: 0.1, spill: 0 }] }),
			rect('b', { width: 32, height: 64, fill: '#00ff00', transform: { ...identity, x: 32 }, filters: [{ type: 'chroma_key', color: '#ff0000', similarity: 0.5, smoothness: 0.1, spill: 0 }] })
		]);
		expectPixel(pixels, 16, 32, [0, 0, 0, 255]);
		expectPixel(pixels, 48, 32, [0, 255, 0, 255]);
	});

	it('masks with a node of the same scene, inverse too', async () => {
		const target = rect('m', { width: 32, height: 32, fill: '#0000ff' });
		const masked = rect('r', { width: 64, height: 64, mask: { nodeId: 'm' } });
		const normal = await draw([target, masked]);
		expectPixel(normal.pixels, 16, 16, [255, 0, 0, 255]);
		expectPixel(normal.pixels, 48, 48, [0, 0, 0, 255]);
		const inverse = await draw([target, { ...masked, mask: { nodeId: 'm', inverse: true } }]);
		expectPixel(inverse.pixels, 16, 16, [0, 0, 0, 255]);
		expectPixel(inverse.pixels, 48, 48, [255, 0, 0, 255]);
	});

	it('maps blend modes', async () => {
		const base = rect('base', { width: 64, height: 64, fill: '#808080' });
		const multiply = await draw([base, rect('top', { width: 64, height: 64, fill: '#ff0000', blendMode: 'multiply' })]);
		expectPixel(multiply.pixels, 32, 32, [128, 0, 0, 255]);
		const add = await draw([base, rect('top', { width: 64, height: 64, fill: '#400000', blendMode: 'add' })]);
		expectPixel(add.pixels, 32, 32, [0xc0, 128, 128, 255]);
		const screen = await draw([base, rect('top', { width: 64, height: 64, fill: '#000000', blendMode: 'screen' })]);
		expectPixel(screen.pixels, 32, 32, [128, 128, 128, 255]);
	});
});

describe('renderer: camera and transitions', () => {
	it('zooms through the camera rect', async () => {
		const corner = rect('r', { transform: { ...identity, x: 32, y: 32 } });
		const plain = await draw([corner]);
		expectPixel(plain.pixels, 4, 4, [0, 0, 0, 255]);
		const zoomed = await draw([corner], 0, { camera: { rect: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } } });
		expectPixel(zoomed.pixels, 4, 4, [255, 0, 0, 255]);
		expectPixel(zoomed.pixels, 60, 60, [255, 0, 0, 255]);
	});

	it('renderScene ignores the camera and transitions', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(doc([scene('s', [rect('r', { transform: { ...identity, x: 32, y: 32 } })], { camera: { rect: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } } })]));
		await renderer.renderScene('s', 0);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 4, 4, [0, 0, 0, 255]);
		expectPixel(pixels, 48, 48, [255, 0, 0, 255]);
		await expect(renderer.renderScene('missing', 0)).rejects.toThrow('unknown scene "missing"');
	});

	async function transition(kind: 'crossfade' | 'fade_color' | 'zoom') {
		const renderer = await makeRenderer();
		const incoming =
			kind === 'fade_color'
				? scene('b', [], { background: '#0000ff', transitionIn: { kind, color: '#00ff00', durationMs: 200 } })
				: scene('b', [], { background: '#0000ff', transitionIn: { kind, durationMs: 200 } });
		renderer.setDocument(doc([scene('a', [], { background: '#ff0000' }), incoming]));
		return renderer;
	}

	it('crossfade at progress 0.5 gives the midpoint colour', async () => {
		const renderer = await transition('crossfade');
		await renderer.renderAt(900);
		expectPixel(await renderer.readPixels(), 32, 32, [128, 0, 128, 255]);
		await renderer.renderAt(700);
		expectPixel(await renderer.readPixels(), 32, 32, [255, 0, 0, 255]);
		await renderer.renderAt(1000);
		expectPixel(await renderer.readPixels(), 32, 32, [0, 0, 255, 255]);
	});

	it('fade_color passes through the colour at the midpoint', async () => {
		const renderer = await transition('fade_color');
		await renderer.renderAt(900);
		expectPixel(await renderer.readPixels(), 32, 32, [0, 255, 0, 255]);
		await renderer.renderAt(850);
		expectPixel(await renderer.readPixels(), 32, 32, [128, 128, 0, 255]);
		await renderer.renderAt(950);
		expectPixel(await renderer.readPixels(), 32, 32, [0, 128, 128, 255]);
	});

	it('both kinds show only the outgoing scene at progress 0 and only the incoming scene at progress 1', async () => {
		for (const kind of ['crossfade', 'fade_color'] as const) {
			const renderer = await transition(kind);
			// The 200 ms window covers 800..1000 ms of scene a; 800 is progress 0, 1000 is scene b at local 0.
			await renderer.renderAt(800);
			expectPixel(await renderer.readPixels(), 32, 32, [255, 0, 0, 255]);
			await renderer.renderAt(1000);
			expectPixel(await renderer.readPixels(), 32, 32, [0, 0, 255, 255]);
		}
	});

	it('zoom between two solid frames weighs them like a crossfade at the midpoint (CF-301 shader)', async () => {
		const renderer = await transition('zoom');
		await renderer.renderAt(900);
		expectPixel(await renderer.readPixels(), 32, 32, [128, 0, 128, 255]);
	});
});

describe('review regressions: blend', () => {
	it('draws overlay with the overlay formula, not normal blending', async () => {
		const { pixels } = await draw([
			rect('base', { width: 64, height: 64, fill: '#c0c0c0' }),
			rect('top', { width: 64, height: 64, fill: '#404040', blendMode: 'overlay' })
		]);
		expectPixel(pixels, 32, 32, [161, 161, 161, 255]);
	});

	// A tiny blur keeps the centre of a 64 x 64 square unchanged: the filter only routes the node
	// through a texture. Before CF-207 the blend ran inside that texture (transparent backdrop):
	// multiply and overlay came out black, screen and add as normal. One test per case keeps each short.
	const blur = [{ type: 'blur' as const, strength: 1 }];
	const gray = rect('base', { width: 64, height: 64, fill: '#808080' });
	const filteredBlends: [string, Node[], [number, number, number, number]][] = [
		['multiply', [gray, rect('top', { width: 64, height: 64, fill: '#ff0000', blendMode: 'multiply', filters: blur })], [128, 0, 0, 255]],
		['screen', [gray, rect('top', { width: 64, height: 64, fill: '#000000', blendMode: 'screen', filters: blur })], [128, 128, 128, 255]],
		['add', [gray, rect('top', { width: 64, height: 64, fill: '#400000', blendMode: 'add', filters: blur })], [0xc0, 128, 128, 255]],
		['overlay', [rect('base', { width: 64, height: 64, fill: '#c0c0c0' }), rect('top', { width: 64, height: 64, fill: '#404040', blendMode: 'overlay', filters: blur })], [161, 161, 161, 255]],
		[
			'multiply on a filtered group',
			[gray, { id: 'g', type: 'group', visible: true, locked: false, opacity: 1, transform: identity, blendMode: 'multiply', filters: blur, children: [rect('top', { width: 64, height: 64, fill: '#ff0000' })] } as GroupNode],
			[128, 0, 0, 255]
		],
		[
			'screen inherited by a filtered child',
			[gray, { id: 'g', type: 'group', visible: true, locked: false, opacity: 1, transform: identity, blendMode: 'screen', children: [rect('top', { width: 64, height: 64, fill: '#000000', filters: blur })] } as GroupNode],
			[128, 128, 128, 255]
		]
	];
	for (const [label, nodes, expected] of filteredBlends) {
		it(`blends the output of a filtered node with the scene: ${label}`, async () => {
			expectPixel((await draw(nodes)).pixels, 32, 32, expected);
		});
	}
});

describe('renderer: scene camera in renderScene (CF-309)', () => {
	it('renderScene draws the whole canvas by default and through the camera with `camera: true`, like renderAt', async () => {
		const renderer = await makeRenderer();
		const keyframes = { keyframes: [{ atMs: 0, value: { x: 0, y: 0, w: 0.5, h: 0.5 } }, { atMs: 1000, value: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }] };
		renderer.setDocument(doc([scene('s', [rect('r', { width: 32, height: 32 })], { durationMs: 1000, camera: { rect: keyframes } })]));
		await renderer.renderScene('s', 0);
		const plain = await renderer.readPixels();
		expectPixel(plain, 16, 16, [255, 0, 0, 255]);
		expectPixel(plain, 48, 48, [0, 0, 0, 255]);
		await renderer.renderScene('s', 0, { camera: true });
		const cropped = await renderer.readPixels();
		// The top-left quarter (the red rect) fills the output.
		expectPixel(cropped, 48, 48, [255, 0, 0, 255]);
		await renderer.renderAt(0);
		expect([...(await renderer.readPixels()).pixels]).toEqual([...cropped.pixels]);
		// Sampled at the scene time: at 1000 ms the bottom-right quarter (black).
		await renderer.renderScene('s', 1000, { camera: true });
		expectPixel(await renderer.readPixels(), 16, 16, [0, 0, 0, 255]);
		// A scene without a camera draws the same either way.
		renderer.setDocument(doc([scene('s', [rect('r', { width: 32, height: 32 })])]));
		await renderer.renderScene('s', 0, { camera: true });
		expectPixel(await renderer.readPixels(), 48, 48, [0, 0, 0, 255]);
	});
});
