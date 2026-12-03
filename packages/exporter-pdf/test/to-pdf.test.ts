// toPDF in Node (CF-403): linkedom as the DOM, pdf.js (legacy build) to open the files and list
// what each page draws. The Chromium test (render.browser.test.ts) compares the drawn pages with Pixi.
import { applyTemplateVariables, encodeBase64, encodeUtf8, resolveTemplate, scenePosterMs, type CFDocument, type Node, type ProceduralNode } from '@canvasforge/core';
import { createOpenTypeMeasurer } from '@canvasforge/exporter-svg';
import { parseHTML } from 'linkedom';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { doc, group, image, imageAsset, layer, png, scene, shape, single, svgAsset, svgNode, textNode, STACK_SVG } from '../../exporter-svg/test/fixtures.js';
import { interBold, interRegular, readBytes, findFontFiles } from '../../exporter-svg/test/fonts.js';
import { PdfExportError, PT_PER_PX, documentOutlineMeasurer, toPDF, toPDFDetailed, type PdfDom, type PdfRasterizeRequest, type ToPdfOptions } from '../src/index.js';
import { prepareSvgForPdf } from '../src/svg-dom.js';
import { toSVG } from '@canvasforge/exporter-svg';

const dom = (): PdfDom => parseHTML('<!doctype html><html><head></head><body></body></html>') as unknown as PdfDom;
const measurer = createOpenTypeMeasurer([...interRegular(), ...interBold()]);

interface PageInfo {
	width: number;
	height: number;
	/** Image XObjects drawn: their pixel sizes. */
	images: { width: number; height: number }[];
	/** Text-showing operators (glyphs drawn from a font). */
	textOps: number;
	/** Filled or stroked paths. */
	paths: number;
}

/** Open a PDF with pdf.js and list each page's size and drawing operators. */
async function inspect(bytes: Uint8Array): Promise<{ pages: PageInfo[]; title: unknown }> {
	const task = getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
	try {
		const pdf = await task.promise;
		const pages: PageInfo[] = [];
		for (let number = 1; number <= pdf.numPages; number++) {
			const page = await pdf.getPage(number);
			const [x0, y0, x1, y1] = page.view as [number, number, number, number];
			const list = await page.getOperatorList();
			const info: PageInfo = { width: x1 - x0, height: y1 - y0, images: [], textOps: 0, paths: 0 };
			list.fnArray.forEach((fn, index) => {
				const args = list.argsArray[index] as unknown[];
				if (fn === OPS.paintImageXObject) info.images.push({ width: args[1] as number, height: args[2] as number });
				else if (fn === OPS.showText || fn === OPS.showSpacedText) info.textOps++;
				else if (fn === OPS.constructPath) info.paths++;
			});
			pages.push(info);
		}
		const meta = await pdf.getMetadata();
		return { pages, title: (meta.info as { Title?: unknown }).Title };
	} finally {
		await task.destroy();
	}
}

function threeScenes(): CFDocument {
	return doc(
		[
			scene('a', [layer('l', [shape('r', 'rect', { width: 100, height: 60, fill: '#2563eb' }, { x: 10, y: 10 })])]),
			scene('b', [layer('l', [shape('e', 'ellipse', { width: 300, height: 200, fill: '#16a34a' })])], { width: 400, height: 600 }),
			scene('c', [layer('l', [textNode('t', 'Hello PDF', { fontSize: 32 }, {}, { x: 8, y: 8 })])])
		],
		{ width: 640, height: 360, title: 'Three pages' }
	);
}

/** A raster of `box * pixelRatio` px (opaque red), like createNodeRasterizer with that resolution; sides above `maxSide` scaled down to fit, as it does. */
function rasterAtRatio(calls: PdfRasterizeRequest[], maxSide = Number.POSITIVE_INFINITY): NonNullable<ToPdfOptions['rasterize']> {
	return async (_nodeId, request) => {
		calls.push(request);
		const fit = Math.min(1, maxSide / (request.box.width * request.pixelRatio), maxSide / (request.box.height * request.pixelRatio));
		const width = Math.max(1, Math.ceil(request.box.width * request.pixelRatio * fit));
		const height = Math.max(1, Math.ceil(request.box.height * request.pixelRatio * fit));
		return `data:image/png;base64,${encodeBase64(png(width, height, () => [220, 38, 38, 255]))}`;
	};
}

describe('pages (RF-11: one PDF page per scene)', () => {
	it('writes one page per scene, sized to the scene (1 px = 0.75 pt), in sceneIds order', async () => {
		const result = await toPDFDetailed(threeScenes(), { dom: dom(), measurer });
		const { pages, title } = await inspect(result.bytes);
		expect(pages.map((page) => [page.width, page.height])).toEqual([
			[480, 270],
			[300, 450],
			[480, 270]
		]);
		expect(result.pages).toEqual([
			{ sceneId: 'a', atMs: 0, widthPt: 640 * PT_PER_PX, heightPt: 360 * PT_PER_PX },
			{ sceneId: 'b', atMs: 0, widthPt: 300, heightPt: 450 },
			{ sceneId: 'c', atMs: 0, widthPt: 480, heightPt: 270 }
		]);
		expect(title).toBe('Three pages');
		expect(result.bytes.subarray(0, 5)).toEqual(encodeUtf8('%PDF-'));

		const picked = await inspect(await toPDF(threeScenes(), { dom: dom(), measurer, sceneIds: ['b', 'a'] }));
		expect(picked.pages.map((page) => [page.width, page.height])).toEqual([
			[300, 450],
			[480, 270]
		]);
	});

	it('draws text as vector outlines: no font text and no image on a text-only page', async () => {
		const document = single([textNode('t', 'Vector text, ffi & 123', { fontSize: 28 }, {}, { x: 4, y: 4 }), textNode('b', 'Bold', { fontSize: 20, fontWeight: 700 }, {}, { x: 4, y: 60 })]);
		const { pages } = await inspect(await toPDF(document, { dom: dom(), measurer }));
		expect(pages).toHaveLength(1);
		expect(pages[0]?.textOps).toBe(0);
		expect(pages[0]?.images).toEqual([]);
		expect(pages[0]?.paths).toBeGreaterThan(0);
	});

	it('draws each scene at its poster time by default, or at atMs (one value or one per scene)', async () => {
		const fading: Node = { ...shape('f', 'rect', { width: 50, height: 50 }), clip: { startMs: 500, durationMs: 1000 } } as Node;
		const document = doc([scene('s1', [layer('l', [fading])]), scene('s2', [layer('l', [{ ...fading, id: 'g' } as Node])])]);
		// Default: the poster time (core scenePosterMs), here the clip start, so the rect is drawn.
		const poster = await toPDFDetailed(document, { dom: dom() });
		expect(poster.pages.map((page) => page.atMs)).toEqual([scenePosterMs(document, 's1'), scenePosterMs(document, 's2')]);
		expect(poster.pages.map((page) => page.atMs)).toEqual([500, 500]);
		const at0 = await inspect(await toPDF(document, { dom: dom(), atMs: 0 }));
		const at = await inspect(await toPDF(document, { dom: dom(), atMs: { s2: 100 } }));
		// The page clip and the background before the clip window starts; the rect too inside it.
		expect((await inspect(poster.bytes)).pages.map((page) => page.paths)).toEqual([3, 3]);
		expect(at0.pages.map((page) => page.paths)).toEqual([2, 2]);
		// A scene left out of the record uses its poster time.
		expect(at.pages.map((page) => page.paths)).toEqual([3, 2]);
		const all = await toPDFDetailed(document, { dom: dom(), atMs: 700 });
		expect(all.pages.map((page) => page.atMs)).toEqual([700, 700]);
	});

	it('draws a data scene settled: the grown chart bars, the faded-in particles (rasterized) and the spectrum', async () => {
		const procedural = (id: string, preset: ProceduralNode['preset'], x: number, y: number, params: ProceduralNode['params'], extra: Partial<ProceduralNode>): ProceduralNode => ({
			id,
			name: id,
			type: 'procedural',
			visible: true,
			locked: false,
			transform: { x, y, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			opacity: 1,
			width: 140,
			height: 100,
			preset,
			seed: 7,
			params,
			...extra
		});
		// As the Studio demo's Data scene: a chart that grows in and fades out, particles that zoom in (blurred, so drawn
		// from a raster), a spectrum that slides up after a delay; a cube transition into the next scene.
		const chart = procedural('chart', 'bar-chart', 4, 4, { values: '3, 5, 4, 7, 6, 9', growMs: 1200, staggerMs: 120, axis: 'none' }, { effects: [{ phase: 'out', preset: 'fade', durationMs: 400 }] });
		const particles = procedural('particles', 'particles', 150, 4, { count: 40, size: 3 }, {
			filters: [{ type: 'blur', strength: 2 }],
			effects: [
				{ phase: 'in', preset: 'zoom', durationMs: 500 },
				{ phase: 'loop', preset: 'pulse', durationMs: 1000, amount: 0.04 }
			]
		});
		const spectrum = procedural('spectrum', 'spectrum', 150, 110, { bars: 12, shape: 'mirror' }, {
			effects: [
				{ phase: 'in', preset: 'slide_up', durationMs: 600, delayMs: 300 },
				{ phase: 'out', preset: 'fade', durationMs: 500 }
			]
		});
		const document = doc(
			[scene('data', [layer('l', [chart, particles, spectrum])], { durationMs: 3000 }), scene('next', [layer('l', [])], { transitionIn: { kind: 'cube3d', durationMs: 900 } })],
			{ width: 300, height: 220 }
		);
		// 1200 + 5 * 120 ms: every bar grown, before the outgoing cube (2100 ms) and the out fades.
		expect(scenePosterMs(document, 'data')).toBe(1800);
		const run = async (atMs?: number) => {
			const calls: [string, number][] = [];
			const raster = rasterAtRatio([]);
			const rasterize: NonNullable<ToPdfOptions['rasterize']> = (nodeId, request) => {
				calls.push([nodeId, request.localMs]);
				return raster(nodeId, request);
			};
			const result = await toPDFDetailed(document, { dom: dom(), sceneIds: ['data'], rasterize, ...(atMs === undefined ? {} : { atMs }) });
			return { result, calls, page: (await inspect(result.bytes)).pages[0]! };
		};
		const settled = await run();
		expect(settled.result.pages[0]?.atMs).toBe(1800);
		// The particles' raster is asked for at the poster time and drawn.
		expect(settled.calls).toEqual([['particles', 1800]]);
		expect(settled.page.images).toHaveLength(1);
		// Six bars, twelve mirrored spectrum bars, the page clip and background (vector paths).
		expect(settled.page.paths).toBe(2 + 6 + 12);
		// At the scene start the chart has no bars, the particles and the spectrum are fully transparent.
		const start = await run(0);
		expect(start.result.pages[0]?.atMs).toBe(0);
		expect(start.page.paths).toBe(2);
		// An explicit time wins over the poster time.
		const late = await run(2900);
		expect(late.result.pages[0]?.atMs).toBe(2900);
		expect(late.calls).toEqual([['particles', 2900]]);
	});

	it('takes the poster time on the resolved template: a chart bound to a variable grows every bar', async () => {
		const chart: ProceduralNode = {
			id: 'chart',
			type: 'procedural',
			visible: true,
			locked: false,
			transform: { x: 4, y: 4, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			opacity: 1,
			width: 200,
			height: 100,
			preset: 'bar-chart',
			seed: 7,
			params: { values: '{{ sales }}', growMs: 1200, staggerMs: 120, axis: 'none' }
		};
		const document = doc([scene('data', [layer('l', [chart])], { durationMs: 4000 })], { width: 220, height: 120, variables: { sales: { type: 'text', default: '3, 5, 4, 7, 6, 9' } } });
		// The raw template has one "{{ sales }}" item; drawn, the chart has six bars: 1200 + 5 * 120 ms.
		expect(scenePosterMs(document, 'data')).toBe(1200);
		expect(scenePosterMs(resolveTemplate(document, null), 'data')).toBe(1800);
		const view = await toPDFDetailed(document, { dom: dom() });
		expect(view.pages[0]?.atMs).toBe(1800);
		expect((await inspect(view.bytes)).pages[0]?.paths).toBe(2 + 6);
		// With values: as many bars as the value has (8 here: 1200 + 7 * 120 ms, up to the next frame).
		const variables = { sales: '1, 2, 3, 4, 5, 6, 7, 8' };
		const baked = await toPDFDetailed(document, { dom: dom(), variables });
		expect(baked.pages[0]?.atMs).toBe(scenePosterMs(applyTemplateVariables(document, variables), 'data'));
		expect(baked.pages[0]?.atMs).toBeGreaterThanOrEqual(2040);
		expect((await inspect(baked.bytes)).pages[0]?.paths).toBe(2 + 8);
	});

	it('is deterministic: the same input gives the same bytes', async () => {
		const options = { measurer, rasterize: rasterAtRatio([]) };
		const document = threeScenes();
		const first = await toPDF(document, { ...options, dom: dom() });
		const second = await toPDF(document, { ...options, dom: dom() });
		expect(second).toEqual(first);
		const text = new TextDecoder('latin1').decode(first);
		expect(text).toContain("/CreationDate (D:20000101000000+00'00')");
		// A real creation date when asked.
		const dated = new TextDecoder('latin1').decode(await toPDF(document, { ...options, dom: dom(), creationDate: new Date(Date.UTC(2026, 11, 2, 12, 0, 0)) }));
		expect(dated).toContain('/CreationDate (D:20261202');
	});

	it('gives other content another file /ID (same document id and title)', async () => {
		const id = async (fill: string): Promise<string> => {
			const text = new TextDecoder('latin1').decode(await toPDF(single([shape('r', 'rect', { fill })]), { dom: dom() }));
			return /\/ID \[ <([0-9A-F]+)> <([0-9A-F]+)> \]/.exec(text)?.[1] ?? '';
		};
		const red = await id('#ff0000');
		expect(red).toMatch(/^[0-9A-F]{32}$/);
		expect(await id('#ff0000')).toBe(red);
		expect(await id('#0000ff')).not.toBe(red);
	});
});

describe('rasters', () => {
	const photo = imageAsset('photo');

	it('draws filtered and tinted nodes from rasters at the dpi; vector nodes stay vector', async () => {
		const calls: PdfRasterizeRequest[] = [];
		const document = single([shape('plain', 'rect', { width: 40, height: 30 }), shape('blurred', 'rect', { width: 48, height: 24, filters: [{ type: 'color', brightness: 1.3 }] }, { x: 60 }), image('tinted', 'photo', { tint: '#00ff00' }, { x: 10, y: 60 })], { assets: { photo } });
		const result = await toPDFDetailed(document, { dom: dom(), dpi: 192, rasterize: rasterAtRatio(calls) });
		expect(calls.map((call) => [call.pixelRatio, call.cause])).toEqual([
			[2, 'pdf'],
			[2, 'pdf']
		]);
		const { pages } = await inspect(result.bytes);
		// Box 48 x 24 node px (a colour filter draws nothing outside it) at 192 dpi = 2 raster px per node px.
		expect(pages[0]?.images).toEqual([
			{ width: 96, height: 48 },
			{ width: 120, height: 80 }
		]);
		expect(result.warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([
			['blurred', 'rasterized'],
			['tinted', 'rasterized']
		]);
	});

	it('asks for the dpi where the node is drawn: its scale, its group and the camera zoom', async () => {
		const tinted = (id: string, transform = {}): Node => image(id, 'photo', { width: 20, height: 10, tint: '#00ff00' }, transform);
		const document = doc([scene('s1', [layer('l', [tinted('plain'), tinted('scaled', { scaleX: 2, scaleY: 0.5, y: 20 }), group('g', [tinted('inner', { scaleX: 1.5, scaleY: 1.5 })], {}, { scaleX: 2, scaleY: 2, y: 40 })])])], { assets: { photo } });
		const calls: PdfRasterizeRequest[] = [];
		const result = await toPDFDetailed(document, { dom: dom(), dpi: 96, rasterize: rasterAtRatio(calls) });
		expect(calls.map((call) => [call.scale, call.pixelRatio])).toEqual([
			[1, 1],
			[2, 2],
			[3, 3]
		]);
		// Each raster covers the page area the node takes at 96 dpi (1 raster px per page px).
		expect((await inspect(result.bytes)).pages[0]?.images).toEqual([
			{ width: 20, height: 10 },
			{ width: 40, height: 20 },
			{ width: 60, height: 30 }
		]);
		expect(result.warnings.map((warning) => warning.dpi)).toEqual([96, 96, 96]);
		// A camera on half the scene doubles every node on the page.
		const zoomed = doc([scene('s1', [layer('l', [tinted('plain')])], { camera: { rect: { x: 0, y: 0, w: 0.5, h: 0.5 } } as never })], { assets: { photo } });
		const zoomCalls: PdfRasterizeRequest[] = [];
		await toPDFDetailed(zoomed, { dom: dom(), dpi: 192, rasterize: rasterAtRatio(zoomCalls) });
		expect(zoomCalls.map((call) => [call.scale, call.pixelRatio])).toEqual([[2, 4]]);
	});

	it('reports the dpi a raster prints at when the rasterizer caps its size', async () => {
		const video = { ...image('clip', 'v', { width: 120, height: 60 }), type: 'video', assetId: 'v', muted: true } as unknown as Node;
		const document = single([image('wide', 'photo', { width: 120, height: 60, tint: '#00ff00' }), video], { assets: { photo, v: { id: 'v', kind: 'video', src: 'asset:clip.webm', mime: 'video/webm' } } });
		// 120 px at 300 dpi asks for 375 px; a rasterizer capped at 250 px a side gives 200 dpi.
		const result = await toPDFDetailed(document, { dom: dom(), rasterize: rasterAtRatio([], 250) });
		expect(result.warnings.map((warning) => [warning.nodeId, warning.reason, warning.dpi])).toEqual([
			['wide', 'rasterized', 200],
			['clip', 'rasterized', 200]
		]);
		expect(result.warnings[0]?.message).toMatch(/at 200 dpi, below the requested 300 dpi/);
		// Uncapped: the requested dpi, and no warning for the video raster.
		const full = await toPDFDetailed(document, { dom: dom(), rasterize: rasterAtRatio([]) });
		expect(full.warnings.map((warning) => [warning.nodeId, warning.dpi])).toEqual([['wide', 300]]);
	});

	it('draws video, 3D and chroma key from rasters (exporter-svg), with the default 300 dpi', async () => {
		const calls: PdfRasterizeRequest[] = [];
		const video = { ...image('clip', 'v'), type: 'video', assetId: 'v', muted: true } as unknown as Node;
		const document = single([video], { assets: { v: { id: 'v', kind: 'video', src: 'asset:clip.webm', mime: 'video/webm' } } });
		const result = await toPDFDetailed(document, { dom: dom(), rasterize: rasterAtRatio(calls) });
		expect(calls.map((call) => [call.cause, call.pixelRatio])).toEqual([['svg', 300 / 96]]);
		const { pages } = await inspect(result.bytes);
		expect(pages[0]?.images).toEqual([{ width: Math.ceil(60 * 3.125), height: Math.ceil(40 * 3.125) }]);
		expect(result.warnings).toEqual([]);
	});

	it('without rasterize: filters are left out and video is a placeholder, with warnings', async () => {
		const video = { ...image('clip', 'v'), type: 'video', assetId: 'v', muted: true } as unknown as Node;
		const document = single([shape('blurred', 'rect', { filters: [{ type: 'blur', strength: 4 }] }), video], { assets: { v: { id: 'v', kind: 'video', src: 'asset:clip.webm', mime: 'video/webm' } } });
		const result = await toPDFDetailed(document, { dom: dom() });
		expect(result.warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([
			['clip', 'not_expressible'],
			['blurred', 'filter_dropped']
		]);
		expect((await inspect(result.bytes)).pages[0]?.images).toEqual([]);
	});

	it('rasterizes SVG assets svg2pdf.js cannot draw and texture-mode SVGs with an opacity', async () => {
		const filtered = svgAsset('filtered', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><filter id="f"><feGaussianBlur stdDeviation="1"/></filter><rect width="10" height="10" filter="url(#f)"/></svg>');
		const document = single([svgNode('a', 'filtered'), svgNode('b', 'stack', { mode: 'texture', opacity: 0.5 }, { x: 60 }), group('g', [svgNode('c', 'stack', { mode: 'texture' })], { opacity: 0.5 }, { y: 60 }), svgNode('d', 'stack', { mode: 'vector', opacity: 0.5 }, { x: 60, y: 60 })], {
			assets: { filtered, stack: svgAsset('stack', STACK_SVG) }
		});
		const calls: string[] = [];
		const rasterize = rasterAtRatio([]);
		const result = await toPDFDetailed(document, {
			dom: dom(),
			rasterize: (nodeId, request) => {
				calls.push(nodeId);
				return rasterize(nodeId, request);
			}
		});
		expect(calls).toEqual(['a', 'b', 'c']);
		expect((await inspect(result.bytes)).pages[0]?.images).toHaveLength(3);
	});

	it('rasterizes a texture-mode SVG faded at the page time by a fade effect or keyframes, not by its static opacity only', async () => {
		const stack = svgAsset('stack', STACK_SVG);
		const fadeIn = svgNode('f', 'stack', { mode: 'texture', effects: [{ phase: 'in', preset: 'fade', durationMs: 1000 }] } as never);
		const keyed = svgNode('k', 'stack', { mode: 'texture', opacity: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 1 }] } } as never, { x: 60 });
		const inGroup = group('g', [svgNode('c', 'stack', { mode: 'texture' })], { effects: [{ phase: 'in', preset: 'fade', durationMs: 1000 }] } as never, { y: 60 });
		const document = single([fadeIn, keyed, inGroup], { assets: { stack } });
		const run = async (atMs: number): Promise<string[]> => {
			const calls: string[] = [];
			const rasterize = rasterAtRatio([]);
			await toPDFDetailed(document, {
				dom: dom(),
				atMs,
				rasterize: (nodeId, request) => {
					calls.push(nodeId);
					return rasterize(nodeId, request);
				}
			});
			return calls;
		};
		expect(await run(500)).toEqual(['f', 'k', 'c']);
		// Once the fades are over the textures are opaque: vectors again.
		expect(await run(1500)).toEqual([]);
	});

	it('draws text in a family without outlines from a raster, or rejects with missing_fonts', async () => {
		const fonts = await documentOutlineMeasurer(single([]));
		const document = single([textNode('t', 'System font', { fontFamily: 'Comic Neue' })]);
		const error = await toPDF(document, { dom: dom(), measurer: fonts.measurer }).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(PdfExportError);
		expect((error as PdfExportError).code).toBe('missing_fonts');
		expect((error as PdfExportError).families).toEqual(['Comic Neue']);
		const calls: PdfRasterizeRequest[] = [];
		const result = await toPDFDetailed(document, { dom: dom(), measurer: fonts.measurer, rasterize: rasterAtRatio(calls) });
		expect(calls).toHaveLength(1);
		expect(Number.isFinite(calls[0]!.box.width)).toBe(true);
		expect(calls[0]!.box.width).toBeGreaterThan(0);
		expect(calls[0]!.box.height).toBeGreaterThan(0);
		expect((await inspect(result.bytes)).pages[0]?.images).toHaveLength(1);
		expect(result.warnings.map((warning) => warning.reason)).toEqual(['rasterized']);
	});
});

describe('masks, blend modes', () => {
	/** The clip operators of the page (masks become clips). */
	async function clips(document: CFDocument): Promise<{ text: string; warnings: string[] }> {
		const result = await toPDFDetailed(document, { dom: dom(), compress: false });
		return { text: new TextDecoder('latin1').decode(result.bytes), warnings: result.warnings.map((warning) => warning.reason) };
	}

	it('turns a shape mask into a clip, an inverse mask into an even-odd clip', async () => {
		const target = shape('star', 'star', { width: 60, height: 60, fill: '#ffffff', points: 5, innerRatio: 0.5 }, { x: 10, y: 10 });
		const plain = await clips(single([target, shape('box', 'rect', { width: 100, height: 100, fill: '#2563eb', mask: { nodeId: 'star' } })]));
		expect(plain.warnings).toEqual([]);
		expect(plain.text).toMatch(/\nW\nn\n[\s\S]*\nW\nn\n/); // the page clip, then the mask clip
		expect(plain.text).not.toContain('W*');
		const inverse = await clips(single([target, shape('box', 'rect', { width: 100, height: 100, fill: '#2563eb', mask: { nodeId: 'star', inverse: true } })]));
		expect(inverse.warnings).toEqual([]);
		expect(inverse.text).toContain('W*');
	});

	/** The clipPath paths prepareSvgForPdf makes for a document's scene. */
	async function clipPaths(document: CFDocument): Promise<{ d: string; rule: string | null }[]> {
		const { document: page } = parseHTML('<!doctype html><html><body></body></html>');
		const host = page.createElement('div');
		host.innerHTML = await toSVG(document, 's1');
		const root = host.querySelector('svg') as unknown as Element;
		prepareSvgForPdf(root, () => {});
		return Array.from(root.querySelectorAll('clipPath path')).map((path) => ({ d: path.getAttribute('d') ?? '', rule: path.getAttribute('clip-rule') }));
	}

	it('clips to the ring of a stroke-only rect or ellipse target, plain and inverse; keeps the masked node', async () => {
		const ring = shape('ring', 'ellipse', { fill: undefined, stroke: { width: 12, color: '#000000' }, width: 80, height: 80 }, { x: 20, y: 20 });
		const masked = (inverse: boolean): Node => shape('box', 'rect', { width: 120, height: 100, fill: '#2563eb', mask: { nodeId: 'ring', ...(inverse ? { inverse: true } : {}) } });
		const plain = await clips(single([ring, masked(false)]));
		expect(plain.warnings).toEqual([]);
		// The blue box is drawn (#2563eb), inside an even-odd clip.
		expect(plain.text).toMatch(/0\.15 0\.39 0\.92 rg/);
		expect(plain.text).toContain('W*');
		// Outline grown and shrunk by half the stroke (40 +- 6), even-odd: the ring.
		expect(await clipPaths(single([ring, masked(false)]))).toEqual([{ d: expect.stringMatching(/^M-6 40A46 46 .*M6 40A34 34 /) as unknown as string, rule: 'evenodd' }]);
		// Inverse: the region minus the ring (the disc inside it still shows).
		const inverse = await clipPaths(single([ring, masked(true)]));
		expect(inverse).toHaveLength(1);
		expect(inverse[0]?.rule).toBe('evenodd');
		expect(inverse[0]?.d).toMatch(/Z.*A46 46 .*Z.*A34 34 /);
		expect((await clips(single([ring, masked(true)]))).warnings).toEqual([]);
		// A stroke-only rect: its frame.
		const frame = shape('frame', 'rect', { fill: undefined, stroke: { width: 4, color: '#000000' }, width: 40, height: 20 });
		expect(await clipPaths(single([frame, shape('box', 'rect', { mask: { nodeId: 'frame' } })]))).toEqual([{ d: 'M-2 -2H42V22H-2ZM2 2H38V18H2Z', rule: 'evenodd' }]);
	});

	it('leaves the mask of a stroke-only polygon target out (with a warning) instead of hiding the node', async () => {
		const star = shape('star', 'star', { fill: undefined, stroke: { width: 6, color: '#000000' }, width: 60, height: 60, points: 5, innerRatio: 0.5 });
		const result = await clips(single([star, shape('box', 'rect', { width: 100, height: 100, fill: '#2563eb', mask: { nodeId: 'star' } })]));
		expect(result.warnings).toEqual(['mask_approximated']);
		expect(result.text).toMatch(/0\.15 0\.39 0\.92 rg/);
	});

	it('draws blend modes as normal, with a warning', async () => {
		const result = await clips(single([shape('a', 'rect'), shape('b', 'rect', { blendMode: 'multiply' })]));
		expect(result.warnings).toEqual(['blend_dropped']);
	});
});

describe('SVG assets without rasterize', () => {
	it('draws an SVG asset with text, a gradient mask and a style sheet without them (svg_feature_dropped) instead of failing in Node', async () => {
		const markup =
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><style>rect{fill:blue}</style><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>' +
			'<mask id="m"><rect width="40" height="40" fill="url(#g)"/></mask></defs><rect width="40" height="40" fill="#ff0000" mask="url(#m)"/><text x="1" y="8">Hi</text></svg>';
		for (const mode of ['vector', 'texture'] as const) {
			const document = single([svgNode('a', 'masked', { mode, width: 40, height: 40 })], { assets: { masked: svgAsset('masked', markup) } });
			const result = await toPDFDetailed(document, { dom: dom(), compress: false });
			expect(result.warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([['a', 'svg_feature_dropped']]);
			expect(result.warnings[0]?.message).toMatch(/masks.*text/);
			expect(result.warnings[0]?.message).toMatch(/<style> sheets/);
			const text = new TextDecoder('latin1').decode(result.bytes);
			// The red rect is drawn, unmasked: the page clip and the asset's viewport clip, no hard clip from its luminance mask.
			expect(text).toContain('\n1. 0. 0. rg\n');
			expect(text.match(/\nW\nn\n/g) ?? []).toHaveLength(2);
		}
	});
});

describe('errors', () => {
	const code = async (promise: Promise<unknown>): Promise<string | undefined> => {
		const error = await promise.then(
			() => undefined,
			(caught: unknown) => caught
		);
		expect(error).toBeInstanceOf(PdfExportError);
		return (error as PdfExportError).code;
	};

	it('rejects invalid options with typed errors', async () => {
		const document = threeScenes();
		expect(await code(toPDF(document, { dom: dom(), measurer, dpi: 10 }))).toBe('invalid');
		expect(await code(toPDF(document, { dom: dom(), measurer, sceneIds: [] }))).toBe('invalid');
		expect(await code(toPDF(document, { dom: dom(), measurer, sceneIds: ['a', 'a'] }))).toBe('invalid');
		expect(await code(toPDF(document, { dom: dom(), measurer, sceneIds: ['nope'] }))).toBe('unknown_scene');
		expect(await code(toPDF(document, { dom: dom(), measurer, atMs: -1 }))).toBe('invalid');
		expect(await code(toPDF(document, { dom: dom(), measurer, atMs: { a: Number.NaN } }))).toBe('invalid');
		expect(await code(toPDF(document, { dom: dom(), sceneIds: ['c'] }))).toBe('measurer_required');
		expect(await code(toPDF(document, { dom: dom(), sceneIds: ['c'], measurer: { measure: measurer.measure } }))).toBe('outlines_required');
		expect(await code(toPDF(single([], { width: 20_000 }), { dom: dom() }))).toBe('too_large');
	});

	it('needs a DOM outside a browser (unsupported_env)', async () => {
		expect(await code(toPDF(threeScenes(), { measurer }))).toBe('unsupported_env');
		// The globals a Node export installs are gone afterwards.
		await toPDF(threeScenes(), { dom: dom(), measurer });
		expect('document' in globalThis).toBe(false);
		expect('DOMParser' in globalThis).toBe(false);
	});

	it('aborts (before, between pages, inside a raster)', async () => {
		const controller = new AbortController();
		controller.abort();
		expect(await code(toPDF(threeScenes(), { dom: dom(), measurer, signal: controller.signal }))).toBe('aborted');

		const between = new AbortController();
		const progress: (string | undefined)[] = [];
		const run = toPDF(threeScenes(), {
			dom: dom(),
			measurer,
			signal: between.signal,
			onProgress: (p) => {
				progress.push(p.sceneId);
				if (p.done === 1) between.abort(new Error('stop'));
			}
		});
		expect(await code(run)).toBe('aborted');
		expect(progress).toEqual(['a', 'b']);

		const inside = new AbortController();
		const raster = rasterAtRatio([]);
		const blurred = single([shape('s', 'rect', { filters: [{ type: 'blur', strength: 2 }] })]);
		const pending = toPDF(blurred, {
			dom: dom(),
			signal: inside.signal,
			rasterize: async (nodeId, request) => {
				inside.abort();
				return raster(nodeId, request);
			}
		});
		expect(await code(pending)).toBe('aborted');
	});
});

describe('documentOutlineMeasurer', () => {
	it('reads TrueType / WOFF fonts of the document, skips WOFF2 and missing assets, keeps the layout measurer', async () => {
		const woff = readBytes(findFontFiles('inter', 'inter-latin-400-normal.woff')[0] as string);
		const woff2 = readBytes(findFontFiles('inter', 'inter-latin-700-normal.woff2')[0] as string);
		const document = single([], {
			fonts: [
				{ family: 'Inter', weight: 400, style: 'normal', assetId: 'inter-400' },
				{ family: 'Inter', weight: 700, style: 'normal', assetId: 'inter-700' },
				{ family: 'Gone', weight: 400, style: 'normal', assetId: 'gone' },
				{ family: 'Remote', weight: 400, style: 'normal', assetId: 'remote' }
			],
			assets: {
				'inter-400': { id: 'inter-400', kind: 'font', src: `data:font/woff;base64,${encodeBase64(woff)}`, mime: 'font/woff' },
				'inter-700': { id: 'inter-700', kind: 'font', src: 'asset:inter-700.woff2', mime: 'font/woff2' },
				remote: { id: 'remote', kind: 'font', src: 'https://example.invalid/remote.ttf', mime: 'font/ttf' }
			}
		});
		const layout = { measure: () => ({ width: 7, ascent: 8, descent: 2 }) };
		const result = await documentOutlineMeasurer(document, { layout, loadAsset: async (asset) => (asset.id === 'inter-700' ? woff2 : Promise.reject(new Error('offline'))) });
		expect(result.families).toEqual(['Inter']);
		expect(result.skipped.map((font) => [font.family, font.reason])).toEqual([
			['Inter', 'woff2'],
			['Gone', 'missing_asset'],
			['Remote', 'load_failed']
		]);
		const style = { fontFamily: 'inter', fontSize: 20, fontWeight: 400, italic: false, fill: '#000000', letterSpacing: 0 };
		expect(result.measurer.canOutline('INTER')).toBe(true);
		expect(result.measurer.canOutline('Remote')).toBe(false);
		expect(result.measurer.measure('abc', style).width).toBe(7);
		expect(result.measurer.outline('A', style, 0, 20)).toMatch(/^M/);
		expect(result.measurer.outline('A', { ...style, fontFamily: 'Remote' }, 0, 20)).toBe('');
		// The bold face is the WOFF2 file: bold text is not outlined (not a synthetic bold of the regular).
		expect(result.measurer.canOutline('Inter', 700)).toBe(false);
		expect(result.measurer.canOutline('Inter', 400, true)).toBe(true);
		expect(result.measurer.outlineParts('Bold', { ...style, fontWeight: 700 }, 0, 20)).toEqual([]);
		// toPDF draws the bold run from a raster, the regular one as outlines.
		const text = single([textNode('regular', 'Regular', {}), textNode('bold', 'Bold', { fontWeight: 700 }, {}, { y: 40 })], { fonts: document.fonts, assets: document.assets });
		const calls: string[] = [];
		const rasterize = rasterAtRatio([]);
		const pdf = await toPDFDetailed(text, {
			dom: dom(),
			measurer: result.measurer,
			loadAsset: async () => woff2,
			rasterize: (nodeId, request) => {
				calls.push(nodeId);
				return rasterize(nodeId, request);
			}
		});
		expect(calls).toEqual(['bold']);
		expect(pdf.warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([['bold', 'rasterized']]);
		expect((await inspect(pdf.bytes)).pages[0]?.images).toHaveLength(1);
		const error = await toPDF(text, { dom: dom(), measurer: result.measurer, loadAsset: async () => woff2 }).catch((caught: unknown) => caught);
		expect((error as PdfExportError).code).toBe('missing_fonts');
	});
});

describe('Node DOM', () => {
	it('draws a scene with every vector node type, an image and an embedded SVG', async () => {
		const document = single(
			[
				shape('r', 'rect', { cornerRadius: 6, stroke: { color: '#000000', width: 2 } }),
				shape('e', 'ellipse', { fill: { type: 'linear', angle: 45, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] } } as never, { x: 50 }),
				image('i', 'photo', {}, { x: 100 }),
				svgNode('s', 'stack', {}, { y: 50 }),
				textNode('t', 'Text', {}, {}, { x: 60, y: 60 })
			],
			{ assets: { photo: imageAsset('photo'), stack: svgAsset('stack', STACK_SVG) } }
		);
		const result = await toPDFDetailed(document, { dom: dom(), measurer });
		expect(result.warnings).toEqual([]);
		const { pages } = await inspect(result.bytes);
		expect(pages[0]?.images).toEqual([{ width: 32, height: 24 }]);
		expect(pages[0]?.textOps).toBe(0);
	});
});

describe('regression fixes', () => {
	it('rasterizes filtered PathNode, autoHeight TextNode and stroked ShapeNode into actual PDF images', async () => {
		const calls: PdfRasterizeRequest[] = [];
		const pathNode = {
			id: 'p',
			type: 'path',
			visible: true,
			locked: false,
			opacity: 1,
			transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			d: 'M10 10L60 40',
			stroke: { color: '#000000', width: 4 },
			filters: [{ type: 'color', brightness: 1.2 }]
		} as unknown as Node;
		const document = single([
			pathNode,
			textNode('t', 'Blurred', { fontSize: 20 }, { width: 120, filters: [{ type: 'color', brightness: 1.1 }] }, { y: 40 }),
			shape('s', 'rect', { width: 24, height: 18, stroke: { color: '#111111', width: 4 }, filters: [{ type: 'color', brightness: 1.3 }] }, { x: 80 })
		]);
		const result = await toPDFDetailed(document, { dom: dom(), dpi: 96, measurer, rasterize: rasterAtRatio(calls) });
		expect(calls).toHaveLength(3);
		for (const call of calls) {
			expect(Number.isFinite(call.box.width)).toBe(true);
			expect(call.box.width).toBeGreaterThan(0);
			expect(call.box.height).toBeGreaterThan(0);
		}
		expect((await inspect(result.bytes)).pages[0]?.images).toHaveLength(3);
	});

	it('ignores hidden layers and hidden nodes during missing_fonts pre-scan', async () => {
		const fonts = await documentOutlineMeasurer(single([]));
		const document = doc([
			scene('s1', [
				layer('visible', [shape('r', 'rect'), textNode('hiddenNode', 'Hidden', { fontFamily: 'MissingFont' }, { visible: false })]),
				layer('hiddenLayer', [textNode('inHiddenLayer', 'Also hidden', { fontFamily: 'AnotherMissingFont' })], { visible: false })
			])
		]);
		const result = await toPDFDetailed(document, { dom: dom(), measurer: fonts.measurer });
		expect(result.warnings).toEqual([]);
	});

	it('handles concurrent Node exports safely and rejects a concurrent dom-less call with unsupported_env', async () => {
		const blurred = single([shape('s', 'rect', { filters: [{ type: 'blur', strength: 2 }] })]);
		let entered!: () => void;
		let release!: () => void;
		const enteredPromise = new Promise<void>((r) => (entered = r));
		const gate = new Promise<void>((r) => (release = r));
		const raster = rasterAtRatio([]);
		const first = toPDF(blurred, {
			dom: dom(),
			rasterize: async (nodeId, req) => {
				entered();
				await gate;
				return raster(nodeId, req);
			}
		});
		const second = toPDF(threeScenes(), { dom: dom(), measurer });
		await enteredPromise;
		// While `first` holds the Node DOM shim on globalThis, a dom-less call must NOT mistake it for a browser DOM.
		await expect(toPDF(threeScenes(), { measurer })).rejects.toMatchObject({ code: 'unsupported_env' });
		release();
		const [a, b] = await Promise.all([first, second]);
		expect(a.subarray(0, 5)).toEqual(encodeUtf8('%PDF-'));
		expect(b.subarray(0, 5)).toEqual(encodeUtf8('%PDF-'));
		expect('document' in globalThis).toBe(false);
	});

	it('strips unsupported attributes on root <svg> and avoids empty svgProblems on SVG comments', async () => {
		const rootStyled = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" filter="url(#none)" style="mix-blend-mode:multiply;mask:url(#m)"><rect width="20" height="20" fill="#ff0000"/></svg>';
		const commentOnly = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><!-- <text>comment</text> --><rect width="20" height="20" fill="#00ff00"/></svg>';
		const document = single([svgNode('a', 'rootStyled'), svgNode('b', 'commentOnly', {}, { x: 30 })], {
			assets: { rootStyled: svgAsset('rootStyled', rootStyled), commentOnly: svgAsset('commentOnly', commentOnly) }
		});
		const result = await toPDFDetailed(document, { dom: dom() });
		expect(result.warnings).toHaveLength(1);
		expect(result.warnings[0]?.nodeId).toBe('a');
		expect(result.warnings[0]?.reason).toBe('svg_feature_dropped');
		expect(result.warnings[0]?.message).toContain('blend modes');
		expect(result.warnings[0]?.message).toContain('filters');
		expect(result.warnings[0]?.message).toContain('masks');
	});

	it('does not emit a rasterized warning when rasterize returns a non-data URL', async () => {
		const document = single([shape('s', 'rect', { filters: [{ type: 'blur', strength: 2 }] })]);
		const result = await toPDFDetailed(document, { dom: dom(), rasterize: async () => 'https://invalid.example/bad.png' });
		expect(result.warnings.map((w) => w.reason)).toEqual(['rasterize_failed']);
	});

	it('rasterizes faded vector-mode SVG nodes that classify as texture and isolates corrupt fonts in documentOutlineMeasurer', async () => {
		const transformed = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="10" height="10" transform="translate(2 2)" fill="#ff0000"/></svg>';
		const document = single([svgNode('v', 'tx', { mode: 'vector', opacity: 0.5 })], { assets: { tx: svgAsset('tx', transformed) } });
		const calls: string[] = [];
		const raster = rasterAtRatio([]);
		await toPDFDetailed(document, {
			dom: dom(),
			rasterize: (id, req) => {
				calls.push(id);
				return raster(id, req);
			}
		});
		expect(calls).toEqual(['v']);

		const woff = readBytes(findFontFiles('inter', 'inter-latin-400-normal.woff')[0] as string);
		const mixedFonts = single([], {
			fonts: [
				{ family: 'Inter', weight: 400, style: 'normal', assetId: 'good' },
				{ family: 'Inter', weight: 700, style: 'normal', assetId: 'corrupt' },
				{ family: 'BadLoad', weight: 400, style: 'normal', assetId: 'badload' }
			],
			assets: {
				good: { id: 'good', kind: 'font', src: `data:font/woff;base64,${encodeBase64(woff)}`, mime: 'font/woff' },
				corrupt: { id: 'corrupt', kind: 'font', src: `data:font/woff;base64,${encodeBase64(new Uint8Array([0x77, 0x4f, 0x46, 0x46, 1, 2]))}`, mime: 'font/woff' },
				badload: { id: 'badload', kind: 'font', src: 'asset:bad.ttf', mime: 'font/ttf' }
			}
		});
		const out = await documentOutlineMeasurer(mixedFonts, { loadAsset: async () => ({ bad: true }) as unknown as Uint8Array });
		expect(out.families).toEqual(['Inter']);
		expect(out.skipped.map((s) => [s.assetId, s.reason])).toEqual([
			['corrupt', 'unreadable'],
			['badload', 'load_failed']
		]);
		expect(out.measurer.canOutline('Inter', 400)).toBe(true);
		expect(out.measurer.canOutline('Inter', 700)).toBe(false);
	});
});
