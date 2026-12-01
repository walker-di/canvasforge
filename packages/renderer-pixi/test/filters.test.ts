/**
 * CF-205: filters (units under scale and resolution, colour composition,
 * neutral filters, lifecycle), the chroma key (pixel maths against core
 * `chromaKeyPixel`, premultiplied edges, WGSL source; the WGSL on a WebGPU
 * device is in webgpu.test.ts) and mask rules.
 */
import {
	applyColorMatrix,
	colorAdjustmentMatrix,
	createStore,
	setFilters,
	setMask,
	clearMask,
	removeNodes,
	type CFDocument,
	type CFPatch,
	type Filter,
	type GroupNode,
	type Node,
	type TextNode
} from '@canvasforge/core';
import { FilterSystem, type Filter as PixiFilter } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHROMA_KEY_GLSL, CHROMA_KEY_WGSL, ChromaKeyFilter, type PixelData, type Renderer } from '../src/index.js';
import { expected, greenScreen, imageNode, key, photoAsset } from './chroma-fixtures.js';
import { cleanup, countInk, doc, expectPixel, identity, layer, makeRenderer, memoryAssets, pngBytes, px, rect, scene, text, type RGBA } from './helpers.js';

afterEach(cleanup);

const base = { visible: true, locked: false, transform: { ...identity }, opacity: 1 };

function group(id: string, children: Node[], extra: Partial<GroupNode> = {}): GroupNode {
	return { ...base, id, type: 'group', children, ...extra };
}

async function render(nodes: Node[], options: { width?: number; height?: number; background?: string; transparent?: boolean; resolution?: number } = {}): Promise<PixelData> {
	const width = options.width ?? 64;
	const height = options.height ?? 64;
	const renderer = await makeRenderer({ width, height, transparent: options.transparent ?? false, resolution: options.resolution ?? 1 });
	renderer.setDocument(doc([scene('s', nodes, { background: options.background ?? '#000000' })], { width, height }));
	await renderer.renderAt(0);
	return renderer.readPixels();
}

// ---------------------------------------------------------------- chroma key

async function keyed(png: Uint8Array, width: number, height: number, filter: Filter, background?: string): Promise<PixelData> {
	const renderer = await makeRenderer({ width, height, transparent: background === undefined, assets: memoryAssets({ photo: png }) });
	renderer.setDocument(doc([scene('s', [imageNode('i', width, height, { filters: [filter] })], { background: background ?? '#000000' })], { width, height, assets: photoAsset }));
	await renderer.renderAt(0);
	await renderer.whenReady();
	expect(renderer.getErrors()).toEqual([]);
	return renderer.readPixels();
}

/**
 * Compare every pixel with the reference maths, premultiplied (straight
 * colours of nearly transparent pixels are too coarse to compare): at most
 * `tolerance` per channel.
 */
function expectKeyed(actual: PixelData, source: PixelData, filter: Extract<Filter, { type: 'chroma_key' }>, tolerance = 3): void {
	const bad: string[] = [];
	for (let y = 0; y < source.height; y++) {
		for (let x = 0; x < source.width; x++) {
			const want = expected(source, x, y, filter);
			const got = px(actual, x, y);
			const premultiplied = (p: RGBA) => [(p[0] * p[3]) / 255, (p[1] * p[3]) / 255, (p[2] * p[3]) / 255, p[3]];
			const a = premultiplied(got);
			const b = premultiplied(want);
			if (a.some((value, index) => Math.abs(value - (b[index] as number)) > tolerance)) bad.push(`(${x},${y}) got ${got.join(',')} want ${want.join(',')}`);
		}
	}
	expect(bad.slice(0, 5), `${bad.length} pixels differ from chromaKeyPixel`).toEqual([]);
}

function alphaHistogram(data: PixelData): { clear: number; partial: number; opaque: number } {
	const out = { clear: 0, partial: 0, opaque: 0 };
	for (let i = 3; i < data.pixels.length; i += 4) {
		const alpha = data.pixels[i] as number;
		if (alpha === 0) out.clear++;
		else if (alpha === 255) out.opaque++;
		else out.partial++;
	}
	return out;
}

describe('chroma key', () => {
	it('keys a generated green screen exactly like the reference maths (hard edge, soft edge, spill)', async () => {
		const { png, source } = await greenScreen();
		for (const filter of [key(0.4, 0, 0), key(0.4, 0.1, 0), key(0.3, 0.15, 0.4)]) {
			const out = await keyed(png, source.width, source.height, filter);
			expectKeyed(out, source, filter);
			// The screen is gone, the subject stays opaque.
			expect(px(out, 1, 1)[3]).toBe(0);
			expect(px(out, 46, 30)[3]).toBe(0);
			expectPixel(out, 16, 16, [0xe0, 0x30, 0x20, 255]);
			expectPixel(out, 38, 16, [0x20, 0x40, 0xe0, 255]);
		}
		// Three renderers and three per-pixel comparisons: about 2 s alone, but past the 15 s default
		// when the whole suite shares the CPU (it timed out in three full local runs).
	}, 45_000);

	it('smoothness gives semi-transparent edge pixels, a hard key has none away from the anti-aliased edge', async () => {
		const { png, source } = await greenScreen();
		const hard = alphaHistogram(await keyed(png, source.width, source.height, key(0.25, 0, 0)));
		const soft = alphaHistogram(await keyed(png, source.width, source.height, key(0.25, 0.6, 0)));
		expect(hard.partial).toBe(0);
		expect(soft.partial).toBeGreaterThan(hard.partial + 20);
		// A larger similarity removes more.
		const wide = alphaHistogram(await keyed(png, source.width, source.height, key(0.7, 0, 0)));
		expect(wide.clear).toBeGreaterThan(hard.clear);
	});

	it('spill desaturates the green fringe and leaves far colours untouched', async () => {
		const { png, source } = await greenScreen();
		const off = await keyed(png, source.width, source.height, key(0.3, 0, 0));
		const on = await keyed(png, source.width, source.height, key(0.3, 0, 0.5));
		// The fringe ring (#7fd040, distance about 0.37 from green) stays opaque but loses its green cast.
		const ringOff = px(off, 16, 5);
		const ringOn = px(on, 16, 5);
		expect(ringOff).toEqual([0x7f, 0xd0, 0x40, 255]);
		expect(ringOn[3]).toBe(255);
		const chroma = (p: RGBA) => Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]);
		expect(chroma(ringOn)).toBeLessThan(chroma(ringOff) / 2);
		expect(px(on, 16, 16)).toEqual(px(off, 16, 16));
	});

	it('unpremultiplies before keying and premultiplies after (semi-transparent source pixels)', async () => {
		// Row 0: half-transparent green, half-transparent red, opaque green, transparent.
		const png = await pngBytes(4, 1, [0, 255, 0, 128, 255, 0, 0, 128, 0, 255, 0, 255, 0, 0, 0, 0]);
		const filter = key(0.2, 0.05, 0);
		const straight = await keyed(png, 4, 1, filter);
		// Keyed on the straight colour: half-transparent green is still the key colour.
		expect(px(straight, 0, 0)[3]).toBe(0);
		expectPixel(straight, 1, 0, [255, 0, 0, 128]);
		expect(px(straight, 2, 0)[3]).toBe(0);
		expect(px(straight, 3, 0)[3]).toBe(0);
		// Over an opaque background the keyed pixels leave exactly the background (no additive glow).
		const over = await keyed(png, 4, 1, filter, '#0000ff');
		expectPixel(over, 0, 0, [0, 0, 255, 255]);
		expectPixel(over, 1, 0, [128, 0, 127, 255]);
		expectPixel(over, 2, 0, [0, 0, 255, 255]);
	});

	it('all-zero parameters leave the image unchanged; output is identical across repeated renders', async () => {
		const { png, source } = await greenScreen();
		const plain = await keyed(png, source.width, source.height, { type: 'blur', strength: 0 });
		const zero = await keyed(png, source.width, source.height, key(0, 0, 0));
		expect(zero.pixels).toEqual(plain.pixels);
		const filter = key(0.4, 0.1, 0.2);
		const renderer = await makeRenderer({ width: 48, height: 32, transparent: true, assets: memoryAssets({ photo: png }) });
		renderer.setDocument(
			doc([scene('s', [imageNode('i', 48, 32, { filters: [filter] })], { durationMs: 1000 })], { width: 48, height: 32, assets: photoAsset })
		);
		await renderer.renderAt(0);
		const first = await renderer.readPixels();
		await renderer.renderAt(500);
		await renderer.renderAt(0);
		expect((await renderer.readPixels()).pixels).toEqual(first.pixels);
	});

	it('exposes the filter class with settable uniforms', () => {
		const filter = new ChromaKeyFilter({ keyColor: [0, 1, 0], similarity: 0.4, smoothness: 0.1, spill: 0.2 });
		expect([filter.keyColor, filter.similarity, filter.spill]).toEqual([[0, 1, 0], expect.closeTo(0.4, 6), expect.closeTo(0.2, 6)]);
		filter.keyColor = [0, 0, 1];
		filter.smoothness = 0;
		expect([filter.keyColor, filter.smoothness]).toEqual([[0, 0, 1], 0]);
		expect(filter.resolution).toBe('inherit');
		filter.destroy();
	});

	it('ships a WGSL program with the same constants, steps and Pixi filter bindings as the GLSL', () => {
		for (const binding of [
			'@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;',
			'@group(0) @binding(1) var uTexture: texture_2d<f32>;',
			'@group(0) @binding(2) var uSampler: sampler;',
			'@group(1) @binding(0) var<uniform> chromaKeyUniforms: ChromaKeyUniforms;'
		]) {
			expect(CHROMA_KEY_WGSL).toContain(binding);
		}
		expect(CHROMA_KEY_WGSL).toMatch(/@vertex\s+fn mainVertex/);
		expect(CHROMA_KEY_WGSL).toMatch(/@fragment\s+fn mainFragment/);
		// Same coefficients and steps in both languages.
		const constants = (source: string) => [...source.matchAll(/const (?:vec3 )?(CB|CR|LUMA)[^(]*\(([^)]*)\)/g)].map((match) => `${match[1]}=${match[2]}`);
		expect(constants(CHROMA_KEY_WGSL)).toEqual(constants(CHROMA_KEY_GLSL));
		expect(constants(CHROMA_KEY_GLSL)).toHaveLength(3);
		for (const step of ['color.rgb / color.a', 'ramp(', 'mix(rgb', 'rgb * alpha, alpha', 't * t * (3.0 - 2.0 * t)']) {
			expect(CHROMA_KEY_GLSL).toContain(step);
			expect(CHROMA_KEY_WGSL).toContain(step);
		}
	});

});

// ---------------------------------------------------------------- colour and units

describe('filter maths and units', () => {
	it('composes brightness, contrast, saturation and hue into one matrix in the documented order', async () => {
		const adjust = { brightness: 0.6, contrast: 1.2, saturation: -0.6, hue: 150 };
		const out = await render([rect('r', { width: 64, height: 64, fill: '#c04020', filters: [{ type: 'color', ...adjust }] })]);
		const want = applyColorMatrix(colorAdjustmentMatrix(adjust), [0xc0 / 255, 0x40 / 255, 0x20 / 255, 1]).map((value) => Math.round(value * 255)) as RGBA;
		expectPixel(out, 32, 32, want);
		// Applying the steps in the reverse order gives another colour, so the order is observable.
		let reverse: [number, number, number, number] = [0xc0 / 255, 0x40 / 255, 0x20 / 255, 1];
		for (const step of [{ brightness: 0.6 }, { contrast: 1.2 }, { saturation: -0.6 }, { hue: 150 }]) reverse = applyColorMatrix(colorAdjustmentMatrix(step), reverse);
		expect(Math.max(...reverse.map((value, index) => Math.abs(Math.round(value * 255) - (want[index] as number))))).toBeGreaterThan(8);
	});

	it('neutral filters are skipped: pixels identical to no filter, anti-aliased edges included', async () => {
		const shape = () => rect('e', { shape: 'ellipse', width: 41, height: 29, fill: '#ffcc00', transform: { ...identity, x: 31, y: 30, rotation: 17, anchorX: 0.5, anchorY: 0.5 } });
		const plain = await render([shape()]);
		for (const filters of [
			[{ type: 'color' }],
			[{ type: 'color', brightness: 1, contrast: 0, saturation: 0, hue: 0 }],
			[{ type: 'color_matrix', matrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0] }],
			[{ type: 'blur', strength: 0 }],
			[{ type: 'drop_shadow', color: '#000000', alpha: 0, blur: 3, offsetX: 4, offsetY: 4 }],
			[{ type: 'chroma_key', color: '#00ff00', similarity: 0, smoothness: 0, spill: 0 }]
		] as Filter[][]) {
			expect((await render([{ ...shape(), filters }])).pixels, JSON.stringify(filters)).toEqual(plain.pixels);
		}
	});

	it('a blur strength is node-local px: scale 2 with strength 4 equals strength 8 at scale 1', async () => {
		const small = await render([rect('r', { width: 16, height: 16, fill: '#ffffff', transform: { ...identity, x: 16, y: 16, scaleX: 2, scaleY: 2 }, filters: [{ type: 'blur', strength: 4 }] })]);
		const big = await render([rect('r', { width: 32, height: 32, fill: '#ffffff', transform: { ...identity, x: 16, y: 16 }, filters: [{ type: 'blur', strength: 8 }] })]);
		const unscaled = await render([rect('r', { width: 32, height: 32, fill: '#ffffff', transform: { ...identity, x: 16, y: 16 }, filters: [{ type: 'blur', strength: 4 }] })]);
		let worst = 0;
		for (let i = 0; i < big.pixels.length; i++) worst = Math.max(worst, Math.abs((small.pixels[i] as number) - (big.pixels[i] as number)));
		expect(worst).toBeLessThanOrEqual(3);
		// ...and visibly wider than strength 4 in output px.
		expect(px(big, 12, 32)[0]).toBeGreaterThan(px(unscaled, 12, 32)[0] + 10);
	});

	it('an animated blur of 0 at a frame draws exactly like no filter at that frame', async () => {
		const square = rect('r', { width: 16, height: 16, fill: '#ffffff', transform: { ...identity, x: 24, y: 24, rotation: 10 } });
		const plain = await render([square]);
		const animated = await render([{ ...square, filters: [{ type: 'blur', strength: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 8 }] } }] }]);
		expect(animated.pixels).toEqual(plain.pixels);
	});

	const shadowed = (extra: Partial<Node> = {}): Node =>
		rect('r', {
			width: 8,
			height: 8,
			fill: '#ffffff',
			transform: { ...identity, x: 16, y: 16 },
			filters: [{ type: 'drop_shadow', color: '#00ff00', alpha: 1, blur: 0, offsetX: 8, offsetY: 4 }],
			...extra
		} as Partial<typeof rect extends (...args: never[]) => infer R ? R : never>);

	/** Bounding box of pixels whose green clearly beats red (the shadow). */
	function shadowBox(data: PixelData): { x0: number; y0: number; x1: number; y1: number } {
		const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
		for (let y = 0; y < data.height; y++) {
			for (let x = 0; x < data.width; x++) {
				const [r, g] = px(data, x, y);
				if (g > 128 && r < 64) {
					box.x0 = Math.min(box.x0, x);
					box.y0 = Math.min(box.y0, y);
					box.x1 = Math.max(box.x1, x + 1);
					box.y1 = Math.max(box.y1, y + 1);
				}
			}
		}
		return box;
	}

	it('drop shadow offsets are node-local px: they scale and turn with the node and its groups', async () => {
		expect(shadowBox(await render([shadowed()]))).toEqual({ x0: 24, y0: 20, x1: 32, y1: 28 });
		// Scale 2: the 16 px square throws its shadow 16 px right and 8 px down.
		expect(shadowBox(await render([shadowed({ transform: { ...identity, x: 8, y: 8, scaleX: 2, scaleY: 2 } })]))).toEqual({ x0: 24, y0: 16, x1: 40, y1: 32 });
		// Inside a group scaled 2 and rotated 90 degrees: (8, 4) becomes (-8, 16) * ... in output px.
		const turned = await render([group('g', [shadowed({ transform: { ...identity } })], { transform: { ...identity, x: 40, y: 8, rotation: 90, scaleX: 2, scaleY: 2 } })]);
		// The square covers x 24..40, y 8..24; its shadow is moved by (-8, 16) * 2 / 2... = (-8 * 2, 8 * 2) = (-8, 16) rotated: (-4*2, 8*2).
		expect(shadowBox(turned)).toEqual({ x0: 16, y0: 24, x1: 32, y1: 40 });
	});

	it('drop shadows follow the camera and the resolution, and the colour alpha multiplies `alpha`', async () => {
		const width = 64;
		const zoomed = await (async () => {
			const renderer = await makeRenderer({ width, height: width });
			renderer.setDocument(doc([scene('s', [shadowed()], { background: '#000000', camera: { rect: { x: 0, y: 0, w: 0.5, h: 0.5 } } })]));
			await renderer.renderAt(0);
			return renderer.readPixels();
		})();
		// Camera zoom 2: everything, shadow offset included, doubles.
		const sharp = await render([shadowed()], { resolution: 2 });
		expect({ zoomed: shadowBox(zoomed), sharp: shadowBox(sharp), size: [sharp.width, sharp.height] }).toEqual({ zoomed: { x0: 48, y0: 40, x1: 64, y1: 56 }, sharp: { x0: 48, y0: 40, x1: 64, y1: 56 }, size: [128, 128] });
		const translucent = await render([shadowed({ filters: [{ type: 'drop_shadow', color: '#00ff0080', alpha: 1, blur: 0, offsetX: 8, offsetY: 4 }] } as Partial<Node>)]);
		expectPixel(translucent, 28, 26, [0, 128, 0, 255]);
	});

	it('a scaled export of a blurred, shadowed node matches a native resolution-2 render', async () => {
		const nodes = (): Node[] => [
			rect('r', {
				shape: 'star',
				width: 24,
				height: 24,
				fill: '#ffcc00',
				transform: { ...identity, x: 12, y: 12 },
				filters: [
					{ type: 'blur', strength: 2 },
					{ type: 'drop_shadow', color: '#3060ff', alpha: 0.8, blur: 3, offsetX: 6, offsetY: 6 }
				]
			})
		];
		const one = await makeRenderer();
		one.setDocument(doc([scene('s', nodes())]));
		await one.renderAt(0);
		const exported = await createImageBitmap(await one.extract({ scale: 2 }));
		const canvas = new OffscreenCanvas(128, 128);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(exported, 0, 0);
		const scaled = context.getImageData(0, 0, 128, 128).data;
		const native = await render(nodes(), { resolution: 2 });
		let differing = 0;
		for (let i = 0; i < scaled.length; i += 4) {
			for (let c = 0; c < 3; c++) {
				if (Math.abs((scaled[i + c] as number) - (native.pixels[i + c] as number)) > 6) {
					differing++;
					break;
				}
			}
		}
		expect(differing).toBeLessThan(128 * 128 * 0.01);
	});

	it('every filter runs at the render resolution: a one-device-px bar stays one px wide at resolution 2', async () => {
		// A white bar 0.5 document px wide covers exactly device column 20 at resolution 2. A filter pass at
		// resolution 1 would rasterise it into a half-resolution texture and smear it over columns 20 and 21.
		const bar = (filters?: Filter[]) => rect('bar', { width: 0.5, height: 16, fill: '#ffffff', transform: { ...identity, x: 10, y: 8 }, ...(filters ? { filters } : {}) });
		const renderer = await makeRenderer({ resolution: 2 });
		const draw = async (node: Node) => {
			renderer.setDocument(doc([scene('s', [node])]));
			await renderer.renderAt(0);
			return renderer.readPixels();
		};
		const plain = await draw(bar());
		expect([px(plain, 20, 20)[0], px(plain, 21, 20)[0]]).toEqual([255, 0]);
		for (const filter of [
			{ type: 'blur', strength: 0.01 },
			{ type: 'color', saturation: -0.5 },
			{ type: 'color_matrix', matrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0.001] },
			{ type: 'drop_shadow', color: '#00ff00', alpha: 1, blur: 0, offsetX: 20, offsetY: 0 },
			{ type: 'chroma_key', color: '#ff0000', similarity: 0.01, smoothness: 0, spill: 0 }
		] as Filter[]) {
			const out = await draw(bar([filter]));
			const [left, right] = [px(out, 20, 20)[0], px(out, 21, 20)[0]];
			expect({ type: filter.type, left: left > 240, right: right < 16 }).toEqual({ type: filter.type, left: true, right: true });
		}
	});

	it('filters a group as a whole', async () => {
		const pair = group('g', [rect('a', { width: 8, height: 8, fill: '#ffffff' }), rect('b', { width: 8, height: 8, fill: '#ffffff', transform: { ...identity, x: 16 } })], {
			transform: { ...identity, x: 8, y: 8 },
			filters: [{ type: 'drop_shadow', color: '#00ff00', alpha: 1, blur: 0, offsetX: 4, offsetY: 12 }]
		});
		const out = await render([pair]);
		expectPixel(out, 14, 22, [0, 255, 0, 255]);
		expectPixel(out, 30, 22, [0, 255, 0, 255]);
		expectPixel(out, 22, 22, [0, 0, 0, 255]);
	});
});

// ---------------------------------------------------------------- masks

const green: RGBA = [0, 255, 0, 255];
const black: RGBA = [0, 0, 0, 255];

/** A 64x64 green square masked by `target` (a 16x16 rect at 8,8 unless overridden), plus a second layer. */
function maskScene(target: Node, masked: Partial<Node> = {}, extraNodes: Node[] = []): CFDocument {
	const s = scene('s', [rect('big', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: target.id }, ...masked } as Partial<Node> as never), target, ...extraNodes]);
	return doc([s]);
}

/** One renderer per test, re-fed with each document (setDocument replaces the whole scene graph). */
let shared: Renderer | undefined;
afterEach(() => {
	shared = undefined;
});

async function renderDoc(document: CFDocument, ms = 0, options: { hideGuides?: boolean } = {}): Promise<PixelData> {
	shared ??= await makeRenderer();
	const renderer = shared;
	renderer.setDocument(document);
	await renderer.renderAt(ms, options);
	return renderer.readPixels();
}

const hole = (extra: Partial<Node> = {}): Node => rect('hole', { width: 16, height: 16, fill: '#ff0000', transform: { ...identity, x: 8, y: 8 }, ...extra } as never);

describe('masks', () => {
	it('never draws the target as content; inverse shows the rest', async () => {
		const normal = await renderDoc(maskScene(hole()));
		expectPixel(normal, 16, 16, green);
		expectPixel(normal, 40, 40, black);
		const inverse = await renderDoc(maskScene(hole(), { mask: { nodeId: 'hole', inverse: true } }));
		expectPixel(inverse, 16, 16, black);
		expectPixel(inverse, 40, 40, green);
		expect(countInk(normal, 0, 0, 64, 64, black)).toBe(16 * 16);
	});

	it('masks across layers, with the target below or above the masked node', async () => {
		for (const targetFirst of [true, false]) {
			const s = scene('s', [rect('big', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'hole' } })]);
			const masks = layer('masks', [hole()]);
			if (targetFirst) s.layers.unshift(masks);
			else s.layers.push(masks);
			const out = await renderDoc(doc([s]));
			expectPixel(out, 16, 16, green);
			expectPixel(out, 40, 40, black);
		}
	});

	it('shares one target between several nodes', async () => {
		const out = await renderDoc(
			doc([
				scene('s', [
					rect('a', { width: 32, height: 64, fill: '#00ff00', mask: { nodeId: 'disc' } }),
					rect('b', { width: 32, height: 64, fill: '#0000ff', transform: { ...identity, x: 32 }, mask: { nodeId: 'disc' } }),
					rect('disc', { shape: 'ellipse', width: 48, height: 48, transform: { ...identity, x: 8, y: 8 } })
				])
			])
		);
		expectPixel(out, 20, 32, green);
		expectPixel(out, 44, 32, [0, 0, 255, 255]);
		expectPixel(out, 2, 2, black);
		expectPixel(out, 62, 62, black);
	});

	it('a target that is not visible covers nothing (own flag, clip window or hidden group); its layer does not count', async () => {
		const cases: [string, CFDocument][] = [
			['hidden target', maskScene(hole({ visible: false }))],
			['outside its clip window', maskScene(hole({ clip: { startMs: 500, durationMs: 100 } }))],
			['inside a hidden group', maskScene(group('gh', [hole()], { visible: false }))]
		];
		for (const [label, document] of cases) {
			// For the hidden group the masked node points at the hole inside it.
			const fixed = structuredClone(document);
			(fixed.scenes[0]!.layers[0]!.children[0] as Node).mask = { nodeId: 'hole' };
			const normal = await renderDoc(fixed);
			expect(countInk(normal, 0, 0, 64, 64, black), label).toBe(0);
			(fixed.scenes[0]!.layers[0]!.children[0] as Node).mask = { nodeId: 'hole', inverse: true };
			const inverse = await renderDoc(fixed);
			expect(countInk(inverse, 0, 0, 64, 64, black), label).toBe(64 * 64);
		}
		// A target in a hidden layer, or in a guide layer while guides are hidden, still masks: green only
		// inside the hole (a dropped mask would leave all 64x64 green).
		for (const [label, extra, options] of [
			['hidden layer', { visible: false }, {}],
			['guide layer, guides hidden', { role: 'guide' as const }, { hideGuides: true }]
		] as const) {
			const masked = doc([scene('s', [rect('big', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'hole' } })])]);
			masked.scenes[0]!.layers.push(layer('masks', [hole()], extra));
			const out = await renderDoc(masked, 0, options);
			expectPixel(out, 16, 16, green);
			expectPixel(out, 40, 40, black);
			expect(countInk(out, 0, 0, 64, 64, black), label).toBe(16 * 16);
		}
	});

	it('ignores the target opacity (own and its group), colours, filters and its own mask', async () => {
		for (const [label, target] of [
			['opacity 0', hole({ opacity: 0 })],
			['transparent fill', hole({ fill: '#ff000000' })],
			['blurred', hole({ filters: [{ type: 'blur', strength: 6 }] })],
			['masked itself', hole({ mask: { nodeId: 'other' } })],
			['in a transparent group', group('gt', [hole()], { opacity: 0 })]
		] as [string, Node][]) {
			const out = await renderDoc(maskScene(target, { mask: { nodeId: 'hole' } }, [rect('other', { width: 4, height: 4, fill: '#ffffff', transform: { ...identity, x: 60, y: 60 } })]));
			expectPixel(out, 9, 9, green);
			expectPixel(out, 23, 23, green);
			expectPixel(out, 6, 16, black);
			expectPixel(out, 26, 16, black);
			expect(countInk(out, 0, 0, 56, 56, black), label).toBe(16 * 16);
		}
	});

	it('draws a node unmasked (with one warning) when its mask breaks a rule', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const cases: [string, Node[]][] = [
				['self', [rect('n1', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'n1' } })]],
				['missing', [rect('n2', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'ghost' } })]],
				['ancestor', [group('n3g', [rect('n3', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'n3g' } })])]],
				['descendant', [group('n4', [rect('n4c', { width: 64, height: 64, fill: '#00ff00' }), hole()], { mask: { nodeId: 'hole' } })]],
				['text target', [rect('n5', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'label' } }), text('label', 'Hi') as TextNode]],
				['group target', [rect('n6', { width: 64, height: 64, fill: '#00ff00', mask: { nodeId: 'box' } }), group('box', [hole()])]]
			];
			for (const [label, nodes] of cases) {
				const out = await renderDoc(doc([scene('s', nodes)]));
				expectPixel(out, 40, 40, green);
				expect(warn.mock.calls.some(([message]) => String(message).includes('is drawn unmasked')), label).toBe(true);
				warn.mockClear();
			}
		} finally {
			warn.mockRestore();
		}
	});

	it('clips the masked node after its own filters (a shadow outside the mask is cut off)', async () => {
		const out = await renderDoc(
			maskScene(rect('hole', { width: 32, height: 32, transform: { ...identity, x: 0, y: 0 } }), {
				width: 16,
				height: 16,
				fill: '#ffffff',
				transform: { ...identity, x: 4, y: 4 },
				filters: [{ type: 'drop_shadow', color: '#00ff00', alpha: 1, blur: 0, offsetX: 20, offsetY: 20 }]
			} as Partial<Node>)
		);
		expectPixel(out, 10, 10, [255, 255, 255, 255]);
		expectPixel(out, 28, 28, green);
		expectPixel(out, 34, 34, black);
	});

	it('hiding a mask target with setHiddenNodes keeps its mask', async () => {
		const renderer = await makeRenderer();
		renderer.setDocument(maskScene(hole()));
		await renderer.renderAt(0);
		const before = await renderer.readPixels();
		renderer.setHiddenNodes(['hole']);
		await renderer.renderAt(0);
		expect((await renderer.readPixels()).pixels).toEqual(before.pixels);
	});
});

// ---------------------------------------------------------------- sync and lifecycle

describe('filter and mask edits', () => {
	function fixture(): CFDocument {
		return doc([
			scene('s', [
				rect('a', { width: 40, height: 40, fill: '#ff8800', transform: { ...identity, x: 4, y: 4 } }),
				rect('b', { width: 30, height: 30, fill: '#0088ff', transform: { ...identity, x: 30, y: 30 } }),
				rect('m', { shape: 'ellipse', width: 30, height: 30, transform: { ...identity, x: 20, y: 20 }, filters: [{ type: 'blur', strength: 3 }] })
			])
		]);
	}

	const edits: [string, (store: ReturnType<typeof createStore>) => void][] = [
		['add filters', (store) => setFilters(store, 'a', [{ type: 'drop_shadow', color: '#00ff00', alpha: 1, blur: 2, offsetX: 4, offsetY: 4 }, { type: 'color', hue: 90 }])],
		['chroma key', (store) => setFilters(store, 'b', [{ type: 'chroma_key', color: '#0088ff', similarity: 0.1, smoothness: 0, spill: 0 }])],
		['mask', (store) => setMask(store, ['a', 'b'], 'm')],
		['inverse mask', (store) => setMask(store, 'a', 'm', { inverse: true })],
		[
			'release mask',
			(store) => {
				setMask(store, 'a', 'm');
				clearMask(store, 'a');
			}
		]
	];

	for (const [label, edit] of edits) {
		it(`patch sync equals full sync after: ${label}`, async () => {
			const store = createStore(fixture());
			const incremental = await makeRenderer();
			incremental.setDocument(store.get());
			await incremental.renderAt(0);
			const patches: CFPatch[] = [];
			store.subscribe((_doc, batch) => patches.push(...batch));
			edit(store);
			incremental.applyPatches(store.get(), patches);
			await incremental.renderAt(0);
			const full = await makeRenderer();
			full.setDocument(store.get());
			await full.renderAt(0);
			expect((await incremental.readPixels()).pixels).toEqual((await full.readPixels()).pixels);
		});
	}

	it('destroys every filter pass (the inner blur and drop shadow passes too) on replace, remove, node removal and destroy', async () => {
		// Filters own no texture sources (their render textures come from Pixi's pool), so a leak of
		// filter objects is invisible to managedTextures: check each pass that ran was destroyed.
		const applied = vi.spyOn(FilterSystem.prototype, 'applyFilter');
		const ran = (): Set<PixiFilter> => {
			const passes = new Set(applied.mock.calls.map((call) => call[0] as PixiFilter));
			applied.mockClear();
			return passes;
		};
		const destroyed = (passes: Set<PixiFilter>) => [...passes].map((pass) => (pass as unknown as { _destroyed: boolean })._destroyed);
		const store = createStore(doc([scene('s', [rect('a', { width: 40, height: 40, fill: '#ff8800' }), rect('b', { width: 20, height: 20, fill: '#0088ff', transform: { ...identity, x: 40, y: 40 } })])]));
		const renderer = await makeRenderer();
		renderer.setDocument(store.get());
		const patches: CFPatch[] = [];
		store.subscribe((_doc, batch) => patches.push(...batch));
		const draw = async () => {
			renderer.applyPatches(store.get(), patches.splice(0));
			await renderer.renderAt(0);
		};
		const all: Filter[] = [
			{ type: 'blur', strength: 2 },
			{ type: 'drop_shadow', color: '#000000', alpha: 0.5, blur: 2, offsetX: 2, offsetY: 2 },
			{ type: 'chroma_key', color: '#ff8800', similarity: 0.1, smoothness: 0.1, spill: 0.1 },
			{ type: 'color', saturation: -0.5 }
		];
		try {
			setFilters(store, 'a', all);
			await draw();
			const first = ran();
			// The blur runs as its x and y passes; the drop shadow as itself, its blur and its copy pass.
			expect(first.size).toBeGreaterThanOrEqual(6);
			const names = [...first].map((pass) => pass.constructor.name);
			expect(names.filter((name) => /BlurFilterPass$/.test(name))).toHaveLength(2);
			expect(names.filter((name) => /KawaseBlurFilter$/.test(name))).toHaveLength(1);
			setFilters(store, 'a', [{ type: 'blur', strength: 3 }]);
			await draw();
			expect(destroyed(first).every(Boolean), 'replaced').toBe(true);
			const second = ran();
			setFilters(store, 'a', []);
			await draw();
			expect(destroyed(second).every(Boolean), 'removed').toBe(true);
			setFilters(store, 'b', all);
			await draw();
			const third = ran();
			removeNodes(store, ['b']);
			await draw();
			expect(destroyed(third).every(Boolean), 'node removed').toBe(true);
			setFilters(store, 'a', all);
			await draw();
			const fourth = ran();
			expect(destroyed(fourth).some(Boolean)).toBe(false);
			renderer.destroy();
			expect(destroyed(fourth).every(Boolean), 'renderer destroyed').toBe(true);
		} finally {
			applied.mockRestore();
		}
	});

	it('keeps managed textures flat over 100 cycles of adding and removing filters and masks', async () => {
		const store = createStore(fixture());
		const renderer = await makeRenderer();
		renderer.setDocument(store.get());
		await renderer.renderAt(0);
		const patches: CFPatch[] = [];
		store.subscribe((_doc, batch) => patches.push(...batch));
		const counts: number[] = [];
		for (let i = 0; i < 100; i++) {
			setFilters(store, 'a', [
				{ type: 'blur', strength: 1 + (i % 3) },
				{ type: 'drop_shadow', color: '#000000', alpha: 0.5, blur: 2, offsetX: 2, offsetY: 2 },
				{ type: 'chroma_key', color: '#ff8800', similarity: 0.1, smoothness: 0.1, spill: 0.1 },
				{ type: 'color', saturation: -0.5 }
			]);
			setMask(store, 'b', 'm', { inverse: i % 2 === 0 });
			renderer.applyPatches(store.get(), patches.splice(0));
			await renderer.renderAt(0);
			setFilters(store, 'a', []);
			clearMask(store, 'b');
			renderer.applyPatches(store.get(), patches.splice(0));
			await renderer.renderAt(0);
			counts.push(renderer.stats().managedTextures);
		}
		expect(counts[99]).toBe(counts[9]);
		expect(counts[99]).toBeLessThanOrEqual(counts[0]! + 2);
	}, 60_000);
});
