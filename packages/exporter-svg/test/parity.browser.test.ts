// CF-207 parity (plan 2.7): every vector fixture drawn by the Pixi renderer (`renderScene`) and by
// Chromium from the SVG that toSVG exports (an Image of a Blob URL drawn on a canvas, as a
// standalone .svg file is shown), compared with mean SSIM (8 x 8 windows, luma over white) and the
// fraction of pixels differing by more than 48 levels in some channel.
import { type CFDocument, type Node, type ProceduralNode } from '@canvasforge/core';
import { createNodeRasterizer, type Renderer } from '@canvasforge/renderer-pixi';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BLUR_SIGMA_PER_STRENGTH, DROP_SHADOW_SIGMA_BASE_PX, DROP_SHADOW_SIGMA_PER_BLUR, toSVGDetailed, type ToSvgOptions } from '../src/index.js';
import { PICTURE_PNG, VECTOR_FIXTURES, doc, image, imageAsset, layer, png, scene, shape, single } from './fixtures.js';
import { dataUrlAssets, differingFraction, edgeSigma, inkFraction, parityRenderer, rasterSvg, renderPixi, ssim } from './parity-harness.js';

/** Plan 2.7: SSIM >= 0.97 for vector-only scenes. */
const MIN_SSIM = 0.97;
/** Edge antialiasing differs (Pixi renders scenes without MSAA into its render target): allow a few edge pixels. */
const MAX_DIFFERING = 0.03;
const CHANNEL_TOLERANCE = 48;

let renderer: Renderer;
const metrics: string[] = [];

beforeAll(async () => {
	renderer = await parityRenderer(160, 120);
}, 30_000);

afterAll(() => {
	renderer?.destroy();
	if (metrics.length > 0) console.log(`toSVG parity (SSIM, differing fraction):\n${metrics.join('\n')}`);
});

async function compare(id: string, document: CFDocument, localMs = 0, options: Omit<ToSvgOptions, 'localMs'> = {}, expectWarnings = false): Promise<{ ssim: number; differing: number }> {
	const { svg, warnings } = await toSVGDetailed(document, 's1', { localMs, ...options });
	if (!expectWarnings) expect(warnings).toEqual([]);
	const pixi = await renderPixi(renderer, document, 's1', localMs);
	const raster = await rasterSvg(svg, document.width, document.height);
	const result = { ssim: ssim(pixi, raster), differing: differingFraction(pixi, raster, CHANNEL_TOLERANCE) };
	// Guard against comparing two empty pictures: every fixture covers at least 5 % of the canvas.
	expect(inkFraction(raster, [255, 255, 255]), id).toBeGreaterThan(0.05);
	metrics.push(`${id}: ${result.ssim.toFixed(4)} ${(result.differing * 100).toFixed(2)} %`);
	return result;
}

describe('toSVG vs Pixi renderer (vector fixtures)', () => {
	for (const fixture of VECTOR_FIXTURES) {
		it(`${fixture.id}`, async () => {
			const result = await compare(fixture.id, fixture.doc, fixture.localMs ?? 0);
			expect(result.ssim).toBeGreaterThanOrEqual(MIN_SSIM);
			expect(result.differing).toBeLessThanOrEqual(MAX_DIFFERING);
		});
	}
});

/** CF-307: procedural nodes are drawn as vectors from the same core primitives the renderer draws. */
function procedural(id: string, preset: ProceduralNode['preset'], params: ProceduralNode['params'], x: number, y: number, width: number, height: number, extra: Partial<ProceduralNode> = {}): Node {
	return { id, type: 'procedural', visible: true, locked: false, opacity: 1, transform: { x, y, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, width, height, preset, seed: 11, params, ...extra };
}

describe('toSVG vs Pixi renderer (procedural nodes, CF-307)', () => {
	const cases: { id: string; nodes: Node[]; ms: number }[] = [
		{ id: 'procedural-chart', ms: 600, nodes: [procedural('c', 'bar-chart', { values: '3, -1, 5, 2, 4', growMs: 1000, staggerMs: 80 }, 10, 10, 140, 100)] },
		{ id: 'procedural-particles', ms: 1400, nodes: [procedural('p', 'particles', { count: 300, size: 4, emitter: 'point', speed: 80 }, 20, 10, 120, 100)] },
		{
			id: 'procedural-spectrum',
			ms: 900,
			nodes: [
				procedural('s', 'spectrum', { bars: 16, shape: 'mirror' }, 10, 10, 140, 50),
				procedural('w', 'spectrum', { bars: 16, shape: 'wave', lineWidth: 4 }, 10, 65, 140, 50, { opacity: 0.7 })
			]
		}
	];
	for (const item of cases) {
		it(item.id, async () => {
			const document = single(item.nodes, {}, { durationMs: 3000 });
			const result = await compare(item.id, document, item.ms);
			expect(result.ssim).toBeGreaterThanOrEqual(MIN_SSIM);
			expect(result.differing).toBeLessThanOrEqual(MAX_DIFFERING);
		});
	}
});

describe('blur calibration (BLUR_SIGMA_PER_STRENGTH, DROP_SHADOW_SIGMA_*)', () => {
	it('matches the spread of a blurred edge within 6 %', async () => {
		const wide = await parityRenderer(400, 200);
		try {
			for (const strength of [4, 8, 16]) {
				const document = doc([scene('s1', [layer('l', [shape('r', 'rect', { fill: '#000000', width: 200, height: 160, filters: [{ type: 'blur', strength }] }, { x: 100, y: 20 })])])], {
					width: 400,
					height: 200
				});
				const pixi = edgeSigma(await renderPixi(wide, document, 's1', 0), 100, 40, 160, 0);
				const svg = edgeSigma(await rasterSvg((await toSVGDetailed(document, 's1')).svg, 400, 200), 100, 40, 160, 0);
				metrics.push(`blur ${strength}: sigma pixi ${pixi.toFixed(2)} svg ${svg.toFixed(2)} (k ${BLUR_SIGMA_PER_STRENGTH})`);
				expect(Math.abs(svg - pixi) / pixi).toBeLessThan(0.06);
			}
			for (const blur of [2, 4, 8]) {
				const document = doc(
					[scene('s1', [layer('l', [shape('r', 'rect', { fill: '#ff0000', width: 200, height: 20, filters: [{ type: 'drop_shadow', color: '#000000', blur, offsetX: 0, offsetY: 80, alpha: 1 }] }, { x: 100, y: 20 })])])],
					{ width: 400, height: 200 }
				);
				const pixi = edgeSigma(await renderPixi(wide, document, 's1', 0), 110, 40, 160, 1);
				const svg = edgeSigma(await rasterSvg((await toSVGDetailed(document, 's1')).svg, 400, 200), 110, 40, 160, 1);
				metrics.push(`shadow ${blur}: sigma pixi ${pixi.toFixed(2)} svg ${svg.toFixed(2)} (${DROP_SHADOW_SIGMA_PER_BLUR} x blur + ${DROP_SHADOW_SIGMA_BASE_PX})`);
				expect(Math.abs(svg - pixi) / pixi).toBeLessThan(0.06);
			}
		} finally {
			wide.destroy();
		}
	}, 20_000);
});

/** A green-screen picture: a red disc on pure green, keyed by the fixture's chroma key. */
const GREEN_SCREEN = png(40, 40, (x, y) => ((x - 20) ** 2 + (y - 20) ** 2 < 150 ? [220, 30, 30, 255] : [0, 255, 0, 255]));

const NOT_EXPRESSIBLE = single(
	[
		shape('under', 'rect', { fill: '#1e3a8a', width: 160, height: 60 }, { y: 60 }),
		image('keyed', 'green', { width: 60, height: 60, filters: [{ type: 'chroma_key', color: '#00ff00', similarity: 0.3, smoothness: 0.05, spill: 0.1 }] }, { x: 10, y: 30, rotation: 10 }),
		{
			id: 'clip',
			type: 'video',
			visible: true,
			locked: false,
			transform: { x: 90, y: 20, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			opacity: 0.8,
			assetId: 'movie',
			width: 60,
			height: 40,
			trimInMs: 0,
			playbackRate: 1,
			loop: false,
			volume: 1,
			muted: true
		}
	],
	{ assets: { green: imageAsset('green', GREEN_SCREEN), movie: { id: 'movie', kind: 'video', src: 'asset:movie.webm', mime: 'video/webm' }, pic: imageAsset('pic', PICTURE_PNG) } }
);

describe('nodes SVG cannot express', () => {
	it('embeds rasters from createNodeRasterizer (chroma key, video placeholder) like the renderer draws them', async () => {
		const rasterizer = createNodeRasterizer({ assets: dataUrlAssets, fonts: { ensure: async () => {} }, resolution: 1 });
		try {
			const options: Omit<ToSvgOptions, 'localMs'> = { rasterize: (nodeId, request) => rasterizer.rasterize(NOT_EXPRESSIBLE, request.sceneId, nodeId, request.localMs, request.box) };
			const { svg, warnings } = await toSVGDetailed(NOT_EXPRESSIBLE, 's1', options);
			expect(warnings).toEqual([]);
			expect(svg.match(/<image /gu)?.length).toBe(2);
			expect(svg).not.toContain('data-canvasforge-placeholder');
			const result = await compare('rasterized', NOT_EXPRESSIBLE, 0, options);
			expect(result.ssim).toBeGreaterThanOrEqual(MIN_SSIM);
			expect(result.differing).toBeLessThanOrEqual(MAX_DIFFERING);
		} finally {
			rasterizer.destroy();
		}
	});

	it('keeps what the blur and drop shadow of a rasterised node draw outside its box', async () => {
		const keyed = { type: 'chroma_key' as const, color: '#00ff00', similarity: 0.3, smoothness: 0.05, spill: 0.1 };
		const document = single(
			[
				image('shadowed', 'green', { width: 50, height: 50, filters: [keyed, { type: 'drop_shadow', color: '#000000', blur: 3, offsetX: 14, offsetY: 10, alpha: 0.8 }] }, { x: 10, y: 20 }),
				image('blurred', 'green', { width: 50, height: 50, filters: [keyed, { type: 'blur', strength: 4 }] }, { x: 95, y: 30 })
			],
			{ assets: { green: imageAsset('green', GREEN_SCREEN) } }
		);
		const rasterizer = createNodeRasterizer({ assets: dataUrlAssets, fonts: { ensure: async () => {} }, resolution: 1 });
		try {
			const options: Omit<ToSvgOptions, 'localMs'> = { rasterize: (nodeId, request) => rasterizer.rasterize(document, request.sceneId, nodeId, request.localMs, request.box) };
			const result = await compare('rasterized-filters', document, 0, options);
			expect(result.ssim).toBeGreaterThanOrEqual(MIN_SSIM);
			expect(result.differing).toBeLessThanOrEqual(MAX_DIFFERING);
		} finally {
			rasterizer.destroy();
		}
	});

	it('draws labelled placeholders and reports warnings without a rasterize callback', async () => {
		const { svg, warnings } = await toSVGDetailed(NOT_EXPRESSIBLE, 's1');
		expect(warnings.map((warning) => [warning.nodeId, warning.type, warning.reason])).toEqual([
			['keyed', 'image', 'not_expressible'],
			['clip', 'video', 'not_expressible']
		]);
		expect(svg.match(/data-canvasforge-placeholder/gu)?.length).toBe(2);
		// The video placeholder is the renderer's own placeholder, so that part still matches.
		const pixi = await renderPixi(renderer, NOT_EXPRESSIBLE, 's1', 0);
		const raster = await rasterSvg(svg, 160, 120);
		const crop = (data: typeof pixi): typeof pixi => {
			const pixels = new Uint8ClampedArray(60 * 40 * 4);
			for (let y = 0; y < 40; y++) pixels.set(data.pixels.subarray(((20 + y) * 160 + 90) * 4, ((20 + y) * 160 + 150) * 4), y * 60 * 4);
			return { width: 60, height: 40, pixels };
		};
		expect(ssim(crop(pixi), crop(raster))).toBeGreaterThanOrEqual(MIN_SSIM);
	});
});
