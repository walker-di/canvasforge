/**
 * Golden images (plan 2.3: per-node-type golden PNGs, at most 0.5 % of pixels may differ).
 *
 * Every fixture below is rendered once and compared with `test/goldens/<name>.png`
 * using pixelmatch (threshold 0.1, anti-aliased pixels ignored). The test
 * fails when more than 0.5 % of the pixels differ.
 *
 * Regenerating: a golden is (re)written, and the test passes with a console
 * note, when its PNG is missing, or when the run sets
 * `VITE_CF_UPDATE_GOLDENS=1`. (`CF_UPDATE_GOLDENS` itself cannot reach the
 * browser: Vite only exposes `VITE_`-prefixed variables through
 * `import.meta.env`, and the shared vitest config defines no custom command.)
 * So either delete the PNGs to regenerate, or run
 *   VITE_CF_UPDATE_GOLDENS=1 bunx vitest run --project renderer-pixi packages/renderer-pixi/test/golden.test.ts
 * Always LOOK at regenerated PNGs before committing them: a golden that
 * captures a bug is worse than none.
 *
 * The goldens are produced by headless Chromium with SwiftShader (ANGLE)
 * WebGL, as configured in the root vitest.config.ts, with the Inter font
 * (400 and 700, latin subset, from @fontsource/inter) loaded as FontFaces.
 * Other GPUs or browsers rasterise edges and text differently and are not
 * expected to match.
 */
import type { AssetRef, CFDocument, ImageNode, Node, Scene, SvgNode, TextNode } from '@canvasforge/core';
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
import interRegularUrl from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
import pixelmatch from 'pixelmatch';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import type { PixelData } from '../src/index.js';
import { cleanup, doc, identity, layer, makeRenderer, memoryAssets, pngBytes, rect, scene, text, utf8 } from './helpers.js';

afterEach(cleanup);

/** Maximum share of differing pixels. */
const MAX_DIFF_RATIO = 0.005;
/** pixelmatch colour threshold. */
const THRESHOLD = 0.1;
declare const __CF_CI__: boolean;
declare const __CF_PLATFORM__: string;
/** Where CI writes the actual render of a missing or mismatching golden; uploaded as a workflow artifact. */
const ACTUAL_DIR = 'packages/renderer-pixi/test/__actual__';
const UPDATE = import.meta.env.VITE_CF_UPDATE_GOLDENS === '1';
/** Golden directory. Vitest 4.1 resolves `commands.readFile` / `writeFile` paths against the project root, not the test file. */
const GOLDEN_DIR = 'packages/renderer-pixi/test/goldens';

const faces: FontFace[] = [];

beforeAll(async () => {
	for (const [url, weight] of [
		[interRegularUrl, '400'],
		[interBoldUrl, '700']
	] as const) {
		const face = new FontFace('Inter', `url(${url})`, { weight, style: 'normal' });
		await face.load();
		document.fonts.add(face);
		faces.push(face);
	}
});

afterAll(() => {
	for (const face of faces.splice(0)) document.fonts.delete(face);
});

// ---------------------------------------------------------------- fixtures

const base = { visible: true, locked: false, transform: { ...identity }, opacity: 1 };

interface Fixture {
	name: string;
	width: number;
	height: number;
	document: CFDocument;
	/** Document time to render. Default 0. */
	ms?: number;
	assets?: () => Promise<Record<string, Uint8Array>>;
	/** Draws text: the baseline lives under `goldens/<platform>/`, since glyph rasterisation differs by OS. */
	platformText?: boolean;
}

function asset(id: string, kind: AssetRef['kind'], mime: string): AssetRef {
	return { id, kind, src: `asset:${id}`, mime };
}

function single(nodes: Node[], width: number, height: number, sceneExtra: Partial<Scene> = {}, docExtra: Partial<CFDocument> = {}): CFDocument {
	return doc([scene('s', nodes, { background: '#1e1e28', ...sceneExtra })], { width, height, ...docExtra });
}

/** 8x4 test image: left half red over green, right half blue over yellow. */
function testImage(): Promise<Uint8Array> {
	const rgba: number[] = [];
	for (let y = 0; y < 4; y++) {
		for (let x = 0; x < 8; x++) {
			if (x < 4) rgba.push(...(y < 2 ? [255, 0, 0, 255] : [0, 200, 0, 255]));
			else rgba.push(...(y < 2 ? [0, 64, 255, 255] : [255, 220, 0, 255]));
		}
	}
	return pngBytes(8, 4, rgba);
}

function image(id: string, x: number, extra: Partial<ImageNode>): ImageNode {
	return { ...base, id, type: 'image', assetId: 'photo', width: 28, height: 28, fit: 'fill', transform: { ...identity, x, y: 2 }, ...extra };
}

const vectorSvg =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect x="1" y="1" width="18" height="18" rx="3" fill="#2266ff"/><circle cx="10" cy="10" r="6" fill="#ffcc00"/><path d="M4 16 L10 4 L16 16 Z" fill="#ff3366"/></svg>';
const textureSvg =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><g transform="rotate(45 10 10)"><rect x="4" y="4" width="12" height="12" fill="#22cc88"/></g><circle cx="10" cy="10" r="3" fill="#ffffff" stroke="#000000" stroke-dasharray="1 1"/></svg>';

function textNode(): TextNode {
	return text('t', 'Hello bold world\nstrike under', {
		width: 180,
		transform: { ...identity, x: 6, y: 6 },
		base: { fontFamily: 'Inter', fontSize: 18, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 },
		runs: [
			{ start: 6, end: 10, style: { fontWeight: 700, fill: '#ffcc00' } },
			{ start: 11, end: 16, style: { underline: true } },
			{ start: 17, end: 23, style: { strike: true, fill: '#ff6666' } },
			{ start: 24, end: 29, style: { fontWeight: 700, background: '#2244aa', underline: true } }
		]
	});
}

function transitionDoc(kind: 'crossfade' | 'fade_color'): CFDocument {
	const incoming =
		kind === 'fade_color'
			? scene('b', [rect('e', { shape: 'ellipse', width: 40, height: 40, fill: '#ffff00', transform: { ...identity, x: 12, y: 12 } })], {
					background: '#0000ff',
					transitionIn: { kind, color: '#00ff00', durationMs: 200 }
				})
			: scene('b', [rect('e', { shape: 'ellipse', width: 40, height: 40, fill: '#ffff00', transform: { ...identity, x: 12, y: 12 } })], {
					background: '#0000ff',
					transitionIn: { kind, durationMs: 200 }
				});
	return doc([scene('a', [rect('w', { width: 24, height: 48, fill: '#ffffff', transform: { ...identity, x: 8, y: 8 } })], { background: '#ff0000' }), incoming]);
}

function blendDoc(): CFDocument {
	const gradient = { type: 'linear' as const, angle: 0, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] };
	const modes = ['normal', 'multiply', 'screen', 'add', 'overlay'] as const;
	const nodes: Node[] = [rect('bg', { width: 100, height: 60, fill: gradient })];
	modes.forEach((mode, index) => {
		nodes.push(rect(`b-${mode}`, { width: 100, height: 10, fill: '#ff6020', blendMode: mode, transform: { ...identity, y: 5 + index * 11 } }));
	});
	return single(nodes, 100, 60);
}

function layerOpacityDoc(): CFDocument {
	const s = scene('s', [rect('under', { width: 40, height: 40, fill: '#ff0000', transform: { ...identity, x: 4, y: 4 } })], { background: '#1e1e28' });
	s.layers.push(layer('half', [rect('over', { width: 40, height: 40, fill: '#00aaff', transform: { ...identity, x: 20, y: 20 } })], { opacity: 0.5 }));
	return doc([s]);
}

function cameraDoc(): CFDocument {
	const quad = (id: string, x: number, y: number, fill: string) => rect(id, { width: 32, height: 32, fill, transform: { ...identity, x, y } });
	return single(
		[
			quad('q1', 0, 0, '#ff0000'),
			quad('q2', 32, 0, '#00ff00'),
			quad('q3', 0, 32, '#0000ff'),
			quad('q4', 32, 32, '#ffffff'),
			rect('dot', { shape: 'ellipse', width: 8, height: 8, fill: '#000000', transform: { ...identity, x: 28, y: 28 } })
		],
		64,
		64,
		{ camera: { rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } } }
	);
}

const fixtures: Fixture[] = [
	{
		name: 'rect-gradient',
		width: 96,
		height: 48,
		document: single(
			[
				rect('lin', {
					width: 40,
					height: 40,
					cornerRadius: 8,
					transform: { ...identity, x: 4, y: 4 },
					fill: { type: 'linear', angle: 30, stops: [{ offset: 0, color: '#ff0080' }, { offset: 0.5, color: '#ffcc00' }, { offset: 1, color: '#00ccff' }] }
				}),
				rect('rad', {
					width: 40,
					height: 40,
					transform: { ...identity, x: 52, y: 4 },
					fill: { type: 'radial', stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#3300aa' }] }
				})
			],
			96,
			48
		)
	},
	{
		name: 'shapes-stroke',
		width: 120,
		height: 44,
		document: single(
			[
				rect('ellipse', { shape: 'ellipse', width: 36, height: 28, fill: '#22aa66', stroke: { color: '#ffffff', width: 3 }, transform: { ...identity, x: 4, y: 8 } }),
				rect('polygon', { shape: 'polygon', points: 6, width: 36, height: 36, fill: '#aa2266', stroke: { color: '#ffcc00', width: 2, join: 'round' }, transform: { ...identity, x: 44, y: 4 } }),
				rect('star', { shape: 'star', points: 5, innerRatio: 0.45, width: 36, height: 36, fill: undefined, stroke: { color: '#66ccff', width: 2, join: 'miter' }, transform: { ...identity, x: 82, y: 4 } })
			],
			120,
			44
		)
	},
	{
		name: 'path',
		width: 64,
		height: 64,
		document: single(
			[
				{
					...base,
					id: 'p',
					type: 'path',
					d: 'M8 56 C8 8 56 8 56 56 Q32 40 8 56 Z',
					fill: '#ff8800',
					stroke: { color: '#ffffff', width: 3, join: 'round', cap: 'round' }
				}
			],
			64,
			64
		)
	},
	{ name: 'text-runs', width: 192, height: 64, document: single([textNode()], 192, 64), platformText: true },
	{
		name: 'image-fit',
		width: 128,
		height: 32,
		assets: async () => ({ photo: await testImage() }),
		document: single(
			[
				image('cover', 2, { fit: 'cover' }),
				image('contain', 34, { fit: 'contain' }),
				image('crop', 66, { fit: 'fill', crop: { x: 0.25, y: 0, w: 0.5, h: 1 } }),
				image('tint', 98, { fit: 'fill', tint: '#80ff80' })
			],
			128,
			32,
			{},
			{ assets: { photo: asset('photo', 'image', 'image/png') } }
		)
	},
	{
		name: 'svg-vector-texture',
		width: 96,
		height: 48,
		assets: async () => ({ vec: utf8(vectorSvg), tex: utf8(textureSvg) }),
		document: single(
			[
				{ ...base, id: 'vector', type: 'svg', assetId: 'vec', mode: 'vector', width: 40, height: 40, transform: { ...identity, x: 4, y: 4 } } satisfies SvgNode,
				{ ...base, id: 'texture', type: 'svg', assetId: 'tex', mode: 'vector', width: 40, height: 40, transform: { ...identity, x: 52, y: 4 } } satisfies SvgNode
			],
			96,
			48,
			{},
			{ assets: { vec: asset('vec', 'svg', 'image/svg+xml'), tex: asset('tex', 'svg', 'image/svg+xml') } }
		)
	},
	{
		name: 'group-transform',
		width: 64,
		height: 64,
		document: single(
			[
				{
					...base,
					id: 'g',
					type: 'group',
					transform: { ...identity, x: 32, y: 32, rotation: 30, scaleX: 1.5, scaleY: 1, skewX: 10 },
					opacity: 0.8,
					children: [
						rect('a', { width: 16, height: 16, fill: '#ff0000', transform: { ...identity, x: -16, y: -16 } }),
						rect('b', { width: 16, height: 16, fill: '#00ff00', transform: { ...identity, x: 0, y: -16 } }),
						rect('c', { width: 16, height: 16, fill: '#0000ff', transform: { ...identity, x: -16, y: 0, rotation: 45, anchorX: 0.5, anchorY: 0.5 } })
					]
				}
			],
			64,
			64
		)
	},
	{ name: 'layer-opacity', width: 64, height: 64, document: layerOpacityDoc() },
	{
		name: 'blur',
		width: 64,
		height: 64,
		document: single([rect('r', { width: 24, height: 24, fill: '#ffffff', transform: { ...identity, x: 20, y: 20 }, filters: [{ type: 'blur', strength: 6 }] })], 64, 64)
	},
	{
		name: 'color-matrix',
		width: 96,
		height: 32,
		assets: async () => ({ photo: await testImage() }),
		document: single(
			[
				image('plain', 2, {}),
				image('graded', 34, { filters: [{ type: 'color', brightness: 1.2, contrast: 0.3, saturation: -0.4, hue: 90 }] }),
				image('swapped', 66, { filters: [{ type: 'color_matrix', matrix: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0] }] })
			],
			96,
			32,
			{},
			{ assets: { photo: asset('photo', 'image', 'image/png') } }
		)
	},
	{
		name: 'drop-shadow',
		width: 64,
		height: 64,
		document: single(
			[
				rect('r', {
					shape: 'star',
					points: 5,
					width: 36,
					height: 36,
					fill: '#ffcc00',
					transform: { ...identity, x: 8, y: 8 },
					filters: [{ type: 'drop_shadow', color: '#00ffcc', alpha: 0.8, blur: 2, offsetX: 8, offsetY: 8 }]
				})
			],
			64,
			64,
			{ background: '#303040' }
		)
	},
	{
		name: 'mask',
		width: 96,
		height: 48,
		document: single(
			[
				rect('m1', { shape: 'ellipse', width: 32, height: 32, transform: { ...identity, x: 8, y: 8 } }),
				rect('m2', { shape: 'star', points: 5, width: 32, height: 32, transform: { ...identity, x: 56, y: 8 } }),
				rect('normal', { width: 40, height: 40, fill: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#ffff00' }] }, transform: { ...identity, x: 4, y: 4 }, mask: { nodeId: 'm1' } }),
				rect('inverse', { width: 40, height: 40, fill: '#00ccff', transform: { ...identity, x: 52, y: 4 }, mask: { nodeId: 'm2', inverse: true } })
			],
			96,
			48
		)
	},
	{ name: 'blend-modes', width: 100, height: 60, document: blendDoc() },
	{ name: 'camera-rect', width: 64, height: 64, document: cameraDoc() },
	{ name: 'crossfade-0.5', width: 64, height: 64, ms: 900, document: transitionDoc('crossfade') },
	{ name: 'fade-color-0.25', width: 64, height: 64, ms: 850, document: transitionDoc('fade_color') },
	{ name: 'fade-color-0.75', width: 64, height: 64, ms: 950, document: transitionDoc('fade_color') },
	// CF-307: procedural nodes, drawn from their seed and the node time (no text, so one golden for every platform).
	{
		name: 'procedural',
		width: 160,
		height: 64,
		ms: 700,
		document: single(
			[
				{ ...base, id: 'chart', type: 'procedural', width: 48, height: 56, preset: 'bar-chart', seed: 1, params: { values: '3, -1, 5, 2', growMs: 1000, staggerMs: 100 }, transform: { ...identity, x: 4, y: 4 } },
				{ ...base, id: 'dots', type: 'procedural', width: 48, height: 56, preset: 'particles', seed: 5, params: { count: 80, size: 2.5, speed: 30 }, transform: { ...identity, x: 56, y: 4 } },
				{ ...base, id: 'bars', type: 'procedural', width: 48, height: 26, preset: 'spectrum', seed: 9, params: { bars: 12, shape: 'mirror' }, transform: { ...identity, x: 108, y: 4 } },
				{ ...base, id: 'wave', type: 'procedural', width: 48, height: 26, preset: 'spectrum', seed: 9, params: { bars: 12, shape: 'wave', lineWidth: 2 }, opacity: 0.6, transform: { ...identity, x: 108, y: 34 } }
			],
			160,
			64,
			{ durationMs: 3000 }
		)
	},
	{
		name: 'placeholders',
		width: 128,
		height: 32,
		document: single(
			[
				{ ...base, id: 'v', type: 'video', assetId: 'none', width: 28, height: 28, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: false, transform: { ...identity, x: 2, y: 2 } },
				{
					...base,
					id: 'm3',
					type: 'model3d',
					width: 28,
					height: 28,
					source: { kind: 'primitive', shape: 'cube' },
					rotX: 0,
					rotY: 0,
					rotZ: 0,
					camera: { fov: 45, distance: 3 },
					environment: 'none',
					transform: { ...identity, x: 34, y: 2 }
				},
				// CF-307 draws procedural nodes; another failed image keeps this golden's pixels at x 66.
				image('missing-a', 66, { assetId: 'gone' }),
				image('missing', 98, { assetId: 'gone' })
			],
			128,
			32,
			{},
			{ assets: { gone: asset('gone', 'image', 'image/png') } }
		)
	}
];

// ---------------------------------------------------------------- comparison

function toBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
	const binary = atob(value);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/** Straight RGBA of a PNG. */
async function decodePng(bytes: Uint8Array): Promise<PixelData> {
	const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context.drawImage(bitmap, 0, 0);
	return { width: bitmap.width, height: bitmap.height, pixels: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
}

async function readGolden(path: string): Promise<Uint8Array | undefined> {
	try {
		return fromBase64(await commands.readFile(path, 'base64'));
	} catch {
		return undefined;
	}
}

describe('goldens', () => {
	for (const fixture of fixtures) {
		it(fixture.name, async () => {
			const renderer = await makeRenderer({
				width: fixture.width,
				height: fixture.height,
				assets: memoryAssets(fixture.assets ? await fixture.assets() : {})
			});
			renderer.setDocument(fixture.document);
			await renderer.renderAt(fixture.ms ?? 0);
			await renderer.whenReady();
			const actual = await renderer.readPixels();
			const relative = fixture.platformText ? `${__CF_PLATFORM__}/${fixture.name}.png` : `${fixture.name}.png`;
			const path = `${GOLDEN_DIR}/${relative}`;
			const stored = UPDATE ? undefined : await readGolden(path);
			const png = async (): Promise<Uint8Array> => new Uint8Array(await (await renderer.extract({ format: 'png' })).arrayBuffer());
			if (!stored) {
				// In CI a missing baseline is an error: writing it would make the test pass with nothing compared.
				if (!UPDATE && __CF_CI__) {
					await commands.writeFile(`${ACTUAL_DIR}/${relative}`, toBase64(await png()), 'base64');
					throw new Error(`missing golden ${path}; the actual render is in the CI artifact (${ACTUAL_DIR}/${relative}); review it and commit it`);
				}
				const bytes = await png();
				await commands.writeFile(path, toBase64(bytes), 'base64');
				console.info(`[golden] wrote ${path} (${UPDATE ? 'VITE_CF_UPDATE_GOLDENS=1' : 'missing'}); review it before committing`);
				expect(bytes.length).toBeGreaterThan(0);
				return;
			}
			const golden = await decodePng(stored);
			expect([actual.width, actual.height], 'golden size').toEqual([golden.width, golden.height]);
			const differing = pixelmatch(actual.pixels, golden.pixels, null, actual.width, actual.height, { threshold: THRESHOLD });
			const ratio = differing / (actual.width * actual.height);
			if (ratio > MAX_DIFF_RATIO && __CF_CI__) await commands.writeFile(`${ACTUAL_DIR}/${relative}`, toBase64(await png()), 'base64');
			expect(ratio, `${differing} of ${actual.width * actual.height} pixels differ from ${path}`).toBeLessThanOrEqual(MAX_DIFF_RATIO);
		});
	}
});
