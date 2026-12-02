// CF-403 in Chromium: toPDF files opened and drawn by pdf.js (pdfjs-dist), compared with the Pixi
// renderer's drawing of the same scene (mean SSIM of luma, exporter-svg's parity harness). Rasters
// come from renderer-pixi `createNodeRasterizer` at the export dpi, as in the editor.
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
import interRegularUrl from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
import { encodeBase64, type CFDocument, type TextMeasurer } from '@canvasforge/core';
import { createCanvasMeasurer, createNodeRasterizer, type NodeRasterizer, type Renderer } from '@canvasforge/renderer-pixi';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VECTOR_FIXTURES, doc, image, imageAsset, layer, scene, shape, textNode, PICTURE_PNG } from '../../exporter-svg/test/fixtures.js';
import { dataUrlAssets, inkFraction, parityRenderer, renderPixi, ssim } from '../../exporter-svg/test/parity-harness.js';
import { documentOutlineMeasurer, toPDFDetailed, type ToPdfOptions } from '../src/index.js';
import { openPdf, pageDrawing, renderPdfPage } from './pdf-harness.js';

declare const __CF_PLATFORM__: string;

/**
 * Vector scenes: pdf.js fills the same geometry Pixi does, so the exporter-svg parity bar (plan 2.7,
 * 0.97) holds; rasterized filters are Pixi's own pixels.
 */
const MIN_VECTOR_SSIM = 0.97;
/**
 * Fixtures with a known, explained gap:
 * - `images`: pdf.js draws an image it scales up without smoothing unless the image has
 *   `/Interpolate true`, which jsPDF does not write; the fixture's 32 x 24 picture is drawn up to
 *   2.5x, so its pixels show as blocks where Pixi filters linearly (measured 0.94).
 * - `blur-skewed`: the blurred node is skewed; Pixi blurs it in scene px, but a raster is drawn in
 *   node px and then skewed with the node, so the blur follows the node's axes (measured 0.84).
 */
const FIXTURE_SSIM: Readonly<Record<string, number>> = { images: 0.92, 'blur-skewed': 0.8 };
/**
 * The mixed page (shapes, an image, text): text is glyph outlines placed by the stage's canvas
 * layout, drawn by pdf.js with its own antialiasing, while Pixi draws canvas text into a texture.
 * Linux headless Chromium rounds canvas glyph advances to whole pixels
 * (docs/spikes/s5-text-parity.md), so its canvas text drifts up to a pixel per glyph from the exact
 * outlines: the bar is lower there, still far above an empty or misplaced page.
 */
const MIN_MIXED_SSIM = __CF_PLATFORM__ === 'linux' ? 0.9 : 0.95;

const FONTS = [
	{ family: 'Inter', weight: 400, url: interRegularUrl, asset: 'inter-400' },
	{ family: 'Inter', weight: 700, url: interBoldUrl, asset: 'inter-700' }
] as const;

const faces: FontFace[] = [];
const fontAssets: Record<string, { id: string; kind: 'font'; src: string; mime: string }> = {};
const metrics: string[] = [];
let canvasMeasurer: TextMeasurer;
let renderer: Renderer;

beforeAll(async () => {
	for (const font of FONTS) {
		const bytes = new Uint8Array(await (await fetch(font.url)).arrayBuffer());
		const face = new FontFace(font.family, bytes, { weight: String(font.weight), style: 'normal' });
		await face.load();
		document.fonts.add(face);
		faces.push(face);
		fontAssets[font.asset] = { id: font.asset, kind: 'font', src: `data:font/woff;base64,${encodeBase64(bytes)}`, mime: 'font/woff' };
	}
	await document.fonts.ready;
	canvasMeasurer = createCanvasMeasurer();
	renderer = await parityRenderer(160, 120, canvasMeasurer);
}, 60_000);

afterAll(() => {
	renderer?.destroy();
	for (const face of faces) document.fonts.delete(face);
	if (metrics.length > 0) console.log(`toPDF vs Pixi (SSIM):\n${metrics.join('\n')}`);
});

/** A rasterizer at the export's dpi (created on the first raster; the test destroys it), each node at its scale on the page, as in the editor. */
function rasterizerFor(document: CFDocument, rasterizers: NodeRasterizer[]): NonNullable<ToPdfOptions['rasterize']> {
	let rasterizer: NodeRasterizer | undefined;
	return (nodeId, request) => {
		if (!rasterizer) {
			rasterizer = createNodeRasterizer({ assets: dataUrlAssets, fonts: { ensure: async () => {} }, measurer: canvasMeasurer, resolution: request.pixelRatio / request.scale });
			rasterizers.push(rasterizer);
		}
		return rasterizer.rasterize(document, request.sceneId, nodeId, request.localMs, request.box, request.scale);
	};
}

describe('pdf.js draws what Pixi draws', () => {
	// Blend modes are drawn as normal in PDF (blend_dropped), so the blend fixtures are left out.
	const fixtures = VECTOR_FIXTURES.filter((fixture) => !/blend/.test(fixture.id));
	for (const fixture of fixtures) {
		it(fixture.id, async () => {
			const rasterizers: NodeRasterizer[] = [];
			try {
				const localMs = fixture.localMs ?? 0;
				const result = await toPDFDetailed(fixture.doc, { atMs: localMs, dpi: 192, rasterize: rasterizerFor(fixture.doc, rasterizers), measurer: canvasMeasurer });
				expect(result.warnings.filter((warning) => warning.reason !== 'rasterized')).toEqual([]);
				const open = await openPdf(result.bytes);
				try {
					const page = await renderPdfPage(open.pdf, 1, fixture.doc.width, fixture.doc.height);
					const pixi = await renderPixi(renderer, fixture.doc, 's1', localMs);
					const value = ssim(pixi, page);
					metrics.push(`${fixture.id}: ${value.toFixed(4)}`);
					expect(inkFraction(page, [255, 255, 255])).toBeGreaterThan(0.05);
					expect(value).toBeGreaterThanOrEqual(FIXTURE_SSIM[fixture.id] ?? MIN_VECTOR_SSIM);
				} finally {
					await open.close();
				}
			} finally {
				for (const rasterizer of rasterizers) rasterizer.destroy();
			}
		});
	}
});

describe('masks intersected through groups', () => {
	it('draws a group mask pushed down onto blended children (nested clips) as Pixi draws it without the blends', async () => {
		const fixture = VECTOR_FIXTURES.find((candidate) => candidate.id === 'group-mask-blend') as (typeof VECTOR_FIXTURES)[number];
		const result = await toPDFDetailed(fixture.doc, { measurer: canvasMeasurer });
		// The blends are dropped; the masks are not.
		expect(new Set(result.warnings.map((warning) => warning.reason))).toEqual(new Set(['blend_dropped']));
		const normal = JSON.parse(JSON.stringify(fixture.doc).replace(/"blendMode":"\w+"/g, '"blendMode":"normal"')) as CFDocument;
		const open = await openPdf(result.bytes);
		try {
			const page = await renderPdfPage(open.pdf, 1, fixture.doc.width, fixture.doc.height);
			const value = ssim(await renderPixi(renderer, normal, 's1', 0), page);
			metrics.push(`group-mask-blend (blends as normal): ${value.toFixed(4)}`);
			expect(value).toBeGreaterThanOrEqual(MIN_VECTOR_SSIM);
		} finally {
			await open.close();
		}
	});
});

describe('stroke-only mask targets', () => {
	// The stage's stencil is the ring a stroke-only ellipse draws: the PDF clips to that ring (even-odd), plain and inverse.
	for (const inverse of [false, true]) {
		it(`draws a box masked by a ring${inverse ? ' (inverse)' : ''} as Pixi does`, async () => {
			const ring = shape('ring', 'ellipse', { fill: undefined, stroke: { width: 12, color: '#000000' }, width: 80, height: 80 }, { x: 20, y: 20 });
			const box = shape('box', 'rect', { width: 120, height: 100, fill: '#2563eb', mask: { nodeId: 'ring', ...(inverse ? { inverse: true } : {}) } }, { x: 10, y: 10 });
			const document = doc([scene('s1', [layer('l', [ring, box])])]);
			const result = await toPDFDetailed(document, {});
			expect(result.warnings).toEqual([]);
			const open = await openPdf(result.bytes);
			try {
				const page = await renderPdfPage(open.pdf, 1, document.width, document.height);
				const value = ssim(await renderPixi(renderer, document, 's1', 0), page);
				metrics.push(`ring mask${inverse ? ' (inverse)' : ''}: ${value.toFixed(4)}`);
				expect(inkFraction(page, [255, 255, 255])).toBeGreaterThan(0.05);
				expect(value).toBeGreaterThanOrEqual(MIN_VECTOR_SSIM);
			} finally {
				await open.close();
			}
		});
	}
});

describe('a mixed document', () => {
	function mixed(): CFDocument {
		return doc(
			[
				scene('cover', [
					layer('l', [
						shape('band', 'rect', { width: 400, height: 70, fill: '#1e3a8a' }),
						textNode('title', 'CanvasForge to PDF', { fontSize: 30, fontWeight: 700, fill: '#ffffff' }, { width: 380 }, { x: 16, y: 16 }),
						image('photo', 'photo', { width: 120, height: 90 }, { x: 16, y: 90 }),
						textNode('body', 'Vector text from the document fonts, laid out like the stage.', { fontSize: 18 }, { width: 240 }, { x: 150, y: 92 }),
						shape('dot', 'ellipse', { width: 50, height: 50, fill: '#f59e0b', filters: [{ type: 'blur', strength: 3 }] }, { x: 320, y: 170 })
					])
				]),
				scene('second', [layer('l', [shape('wide', 'rect', { width: 600, height: 100, fill: '#16a34a' })])], { width: 640, height: 200 })
			],
			{
				width: 400,
				height: 240,
				fonts: [
					{ family: 'Inter', weight: 400, style: 'normal', assetId: 'inter-400' },
					{ family: 'Inter', weight: 700, style: 'normal', assetId: 'inter-700' }
				],
				assets: { ...fontAssets, photo: imageAsset('photo', PICTURE_PNG) }
			}
		);
	}

	it('has one page per scene with the scene sizes, vector text, the blurred node as an image at the dpi, and page 1 matches Pixi', async () => {
		const document = mixed();
		const rasterizers: NodeRasterizer[] = [];
		const pixiRenderer = await parityRenderer(400, 240, canvasMeasurer);
		try {
			const fonts = await documentOutlineMeasurer(document, { layout: canvasMeasurer });
			expect(fonts.skipped).toEqual([]);
			const result = await toPDFDetailed(document, { measurer: fonts.measurer, rasterize: rasterizerFor(document, rasterizers), dpi: 300 });
			expect(result.warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([['dot', 'rasterized']]);
			const open = await openPdf(result.bytes);
			try {
				expect(open.pdf.numPages).toBe(2);
				const sizes = [];
				for (let number = 1; number <= 2; number++) sizes.push((await open.pdf.getPage(number)).view);
				expect(sizes).toEqual([
					[0, 0, 300, 180],
					[0, 0, 480, 150]
				]);
				const { images, textOps } = await pageDrawing(open.pdf, 1);
				expect(textOps).toBe(0);
				// The photo (its 32 x 24 source pixels) and the blurred dot: 50 node px plus the blur pad per side, at 300 dpi = 3.125 px per node px.
				expect(images[0]).toEqual([32, 24]);
				const [dotWidth, dotHeight] = images[1] as [number, number];
				expect(dotWidth).toBe(dotHeight);
				expect(dotWidth / 3.125).toBeGreaterThan(50);
				expect(dotWidth / 3.125).toBeLessThanOrEqual(100);
				const page = await renderPdfPage(open.pdf, 1, 400, 240);
				const pixi = await renderPixi(pixiRenderer, document, 'cover', 0);
				const value = ssim(pixi, page);
				metrics.push(`mixed page 1: ${value.toFixed(4)}`);
				expect(value).toBeGreaterThanOrEqual(MIN_MIXED_SSIM);
			} finally {
				await open.close();
			}
		} finally {
			pixiRenderer.destroy();
			for (const rasterizer of rasterizers) rasterizer.destroy();
		}
	});
});
