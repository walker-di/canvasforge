import type { CFPatch, SvgNode } from '@canvasforge/core';
import { describe, expect, it, vi } from 'vitest';
import {
	CANVAS_MEASURER_CACHE_LIMIT,
	DEFAULT_POLYGON_POINTS,
	DEFAULT_STAR_INNER_RATIO,
	DEFAULT_STAR_POINTS,
	SVG_MAX_RASTER_SIDE,
	SVG_VECTOR_MAX_PATH_COMMANDS,
	SvgSanitizeError,
	cameraTransform,
	clampCornerRadius,
	classifySvg,
	countSvgPathCommands,
	createBrowserFontLoader,
	createCanvasMeasurer,
	cssFontString,
	sanitizeFontFamily,
	fontRequestKey,
	linearGradientLine,
	parseHexColor,
	placeImage,
	planPatches,
	readSvgViewport,
	recolorSvg,
	sanitizeSvg,
	shapeVertices,
	svgViewportTransform,
	withSvgPixelSize
} from '../src/index.js';
import { svgRasterSize } from '../src/nodes.js';
import { vectorSvgMarkup } from '../src/svg.js';
import { doc, layer, memoryAssets, rect, scene } from './helpers.js';
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff?url';

const close = (actual: number[], expected: number[]) => {
	expect(actual.length).toBe(expected.length);
	actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index] as number, 10));
};

describe('parseHexColor', () => {
	it('parses #rrggbb and #rrggbbaa', () => {
		expect(parseHexColor('#ff8000')).toEqual({ rgb: 0xff8000, alpha: 1 });
		expect(parseHexColor('#FF800080')).toEqual({ rgb: 0xff8000, alpha: 128 / 255 });
		expect(parseHexColor('#00000000')).toEqual({ rgb: 0, alpha: 0 });
	});

	it('falls back to opaque black for anything else', () => {
		expect(parseHexColor('red')).toEqual({ rgb: 0, alpha: 1 });
		expect(parseHexColor('#fff')).toEqual({ rgb: 0, alpha: 1 });
		expect(parseHexColor('')).toEqual({ rgb: 0, alpha: 1 });
	});
});

describe('svg preflight', () => {
	const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`;

	it('classifies plain shapes as vector', () => {
		expect(classifySvg(svg('<rect width="10" height="10"/><path d="M0 0 L10 10 Z"/>'))).toBe('vector');
	});

	it('classifies every unsupported feature as texture', () => {
		for (const body of [
			'<g transform="scale(2)"><rect width="1" height="1"/></g>',
			'<style>rect{fill:red}</style>',
			'<text>hi</text>',
			'<clipPath id="c"/>',
			'<mask id="m"/>',
			'<filter id="f"/>',
			'<pattern id="p"/>',
			'<image href="data:image/png;base64,AA=="/>',
			'<use href="#a"/>',
			'<linearGradient gradientTransform="rotate(9)"/>',
			'<path d="M0 0 L1 1" stroke-dasharray="2"/>'
		]) {
			expect(classifySvg(svg(body)), body).toBe('texture');
		}
	});

	it('counts path commands and switches to texture above the limit', () => {
		expect(countSvgPathCommands(svg('<path d="M0 0 L1 1 Z"/><path d=\'m1 1h2v2z\'/>'))).toBe(7);
		expect(countSvgPathCommands(svg('<rect/>'))).toBe(0);
		const atLimit = `M0 0${' L1 1'.repeat(SVG_VECTOR_MAX_PATH_COMMANDS - 1)}`;
		expect(classifySvg(svg(`<path d="${atLimit}"/>`))).toBe('vector');
		expect(classifySvg(svg(`<path d="${atLimit} Z"/>`))).toBe('texture');
	});

	it('sanitises scripts, foreignObject, event handlers and external hrefs (core sanitiser)', () => {
		const dirty = svg(
			'<script>alert(1)</script><foreignObject><div/></foreignObject>' +
				'<rect onclick="x()" onLoad="y()" width="1"/>' +
				'<a href="https://evil.example/">x</a><use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#ok"/>' +
				'<image href="data:image/png;base64,AA=="/><image href="  javascript:alert(1)"/>'
		);
		const clean = sanitizeSvg(dirty);
		expect(clean).not.toContain('script');
		expect(clean).not.toContain('foreignObject');
		expect(clean).not.toContain('onclick');
		expect(clean).not.toContain('onLoad');
		expect(clean).not.toContain('evil.example');
		expect(clean).not.toContain('javascript');
		// CF-206: xlink:href is written as href; <a> is kept as a plain group.
		expect(clean).toContain('<use href="#ok"/>');
		expect(clean).toContain('href="data:image/png;base64,AA=="');
		expect(clean).toContain('<rect width="1"/>');
	});

	it('rejects malformed or non-svg markup', () => {
		expect(() => sanitizeSvg('<svg><rect></svg>')).toThrow(SvgSanitizeError);
		expect(() => sanitizeSvg('<html xmlns="http://www.w3.org/1999/xhtml"/>')).toThrow(expect.objectContaining({ code: 'not_svg' }));
	});

	it('caps texture rasters at 4096 px per side, keeping the aspect', () => {
		const node = { width: 3000, height: 1000 } as SvgNode;
		expect(svgRasterSize(node, 1)).toEqual({ width: 3000, height: 1000 });
		expect(svgRasterSize(node, 2)).toEqual({ width: SVG_MAX_RASTER_SIDE, height: 1366 });
		expect(svgRasterSize({ width: 10, height: 20000 } as SvgNode, 2)).toEqual({ width: 3, height: SVG_MAX_RASTER_SIDE });
		expect(svgRasterSize({ width: 0.1, height: 33.2 } as SvgNode, 1)).toEqual({ width: 1, height: 34 });
	});

	it('vectorSvgMarkup recolours, writes paints as hex and drops <title>/<desc> for Pixi', () => {
		const xml = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><title>T</title><g><desc>D</desc><rect fill="red" stroke="rgb(0 0 255)"/></g></svg>';
		expect(vectorSvgMarkup(xml, undefined)).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><g><rect fill="#ff0000" stroke="#0000ff"/></g></svg>');
		expect(vectorSvgMarkup(xml, { '#ff0000': '#00ff00' })).toContain('<rect fill="#00ff00" stroke="#0000ff"/>');
		const plain = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#123456"/></svg>';
		expect(vectorSvgMarkup(plain, undefined)).toBe(plain);
	});

	it('recolours whole hex tokens in one pass, case-insensitively', () => {
		expect(recolorSvg('<a fill="#FF0000" stroke="#00ff00"/>', { '#ff0000': '#00ff00', '#00FF00': '#ff0000' })).toBe(
			'<a fill="#00ff00" stroke="#ff0000"/>'
		);
		expect(recolorSvg('<a fill="#ff000080"/>', { '#ff0000': '#000000' })).toBe('<a fill="#ff000080"/>');
		expect(recolorSvg('<a fill="#ff0000"/>', undefined)).toBe('<a fill="#ff0000"/>');
		expect(recolorSvg('<a fill="#ff0000"/>', {})).toBe('<a fill="#ff0000"/>');
	});

	it('reads the viewport from viewBox, then width/height', () => {
		expect(readSvgViewport(svg(''))).toEqual({ x: 0, y: 0, width: 10, height: 10, align: 'xMidYMid', meetOrSlice: 'meet' });
		expect(readSvgViewport('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5,2 20 40" preserveAspectRatio="xMinYMax slice"/>')).toEqual({
			x: -5,
			y: 2,
			width: 20,
			height: 40,
			align: 'xMinYMax',
			meetOrSlice: 'slice'
		});
		expect(readSvgViewport('<svg xmlns="http://www.w3.org/2000/svg" width="30px" height="15" preserveAspectRatio="none"/>')).toEqual({
			x: 0,
			y: 0,
			width: 30,
			height: 15,
			align: 'none',
			meetOrSlice: 'meet'
		});
		expect(readSvgViewport('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 10"/>')).toBeUndefined();
	});

	it('maps the viewport into a box per preserveAspectRatio', () => {
		const viewport = { x: 0, y: 0, width: 10, height: 20, align: 'xMidYMid', meetOrSlice: 'meet' as const };
		expect(svgViewportTransform(viewport, 40, 40)).toEqual({ scaleX: 2, scaleY: 2, offsetX: 10, offsetY: 0 });
		expect(svgViewportTransform({ ...viewport, meetOrSlice: 'slice' }, 40, 40)).toEqual({ scaleX: 4, scaleY: 4, offsetX: 0, offsetY: -20 });
		expect(svgViewportTransform({ ...viewport, align: 'xMaxYMin' }, 40, 40)).toEqual({ scaleX: 2, scaleY: 2, offsetX: 20, offsetY: 0 });
		expect(svgViewportTransform({ ...viewport, align: 'none', x: 5, y: 10 }, 40, 40)).toEqual({ scaleX: 4, scaleY: 2, offsetX: -20, offsetY: -20 });
		expect(svgViewportTransform(undefined, 40, 40)).toEqual({ scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 });
	});

	it('sets a pixel size and keeps the original viewBox', () => {
		const sized = withSvgPixelSize('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="5"/>', 40, 20);
		expect(sized).toContain('width="40"');
		expect(sized).toContain('height="20"');
		expect(sized).toContain('viewBox="0 0 10 5"');
		expect(withSvgPixelSize(svg(''), 3, 4)).toContain('viewBox="0 0 10 10"');
	});
});

describe('geometry', () => {
	it('builds regular polygons from the top, clockwise', () => {
		close(shapeVertices('polygon', 10, 10, 4), [5, 0, 10, 5, 5, 10, 0, 5]);
		expect(shapeVertices('polygon', 10, 10).length).toBe(DEFAULT_POLYGON_POINTS * 2);
		expect(shapeVertices('polygon', 10, 10, 1).length).toBe(6);
		expect(shapeVertices('polygon', 10, 10, 4.9).length).toBe(8);
	});

	it('builds stars alternating outer and inner radii', () => {
		const star = shapeVertices('star', 20, 20, 4, 0.5);
		expect(star.length).toBe(16);
		close(star.slice(0, 4), [10, 0, 10 + 5 * Math.cos(-Math.PI / 4), 10 + 5 * Math.sin(-Math.PI / 4)]);
		expect(shapeVertices('star', 20, 20).length).toBe(DEFAULT_STAR_POINTS * 4);
		close(shapeVertices('star', 20, 20, 3, 2).slice(2, 4), [10 + 10 * Math.cos(-Math.PI / 6), 10 + 10 * Math.sin(-Math.PI / 6)]);
		close(shapeVertices('star', 20, 20, 3).slice(2, 4), [
			10 + 10 * DEFAULT_STAR_INNER_RATIO * Math.cos(-Math.PI / 6),
			10 + 10 * DEFAULT_STAR_INNER_RATIO * Math.sin(-Math.PI / 6)
		]);
	});

	it('clamps corner radii', () => {
		expect(clampCornerRadius({ width: 40, height: 10, cornerRadius: 8 })).toBe(5);
		expect(clampCornerRadius({ width: 40, height: 20, cornerRadius: 8 })).toBe(8);
		expect(clampCornerRadius({ width: 40, height: 20, cornerRadius: -3 })).toBe(0);
		expect(clampCornerRadius({ width: 40, height: 20 })).toBe(0);
	});

	it('spans linear gradients corner to corner like CSS', () => {
		expect(linearGradientLine({ x: 0, y: 0, width: 100, height: 50 }, 0)).toEqual({ start: { x: 0, y: 25 }, end: { x: 100, y: 25 } });
		const vertical = linearGradientLine({ x: 10, y: 0, width: 100, height: 50 }, 90);
		close([vertical.start.x, vertical.start.y, vertical.end.x, vertical.end.y], [60, 0, 60, 50]);
		const diagonal = linearGradientLine({ x: 0, y: 0, width: 10, height: 10 }, 45);
		close([diagonal.start.x, diagonal.start.y, diagonal.end.x, diagonal.end.y], [0, 0, 10, 10]);
	});

	it('places images by fit', () => {
		expect(placeImage(200, 100, 100, 100, 'fill')).toEqual({
			frame: { x: 0, y: 0, width: 200, height: 100 },
			dest: { x: 0, y: 0, width: 100, height: 100 }
		});
		expect(placeImage(200, 100, 100, 100, 'contain')).toEqual({
			frame: { x: 0, y: 0, width: 200, height: 100 },
			dest: { x: 0, y: 25, width: 100, height: 50 }
		});
		expect(placeImage(200, 100, 100, 100, 'cover')).toEqual({
			frame: { x: 50, y: 0, width: 100, height: 100 },
			dest: { x: 0, y: 0, width: 100, height: 100 }
		});
	});

	it('crops before fitting and clamps the crop', () => {
		expect(placeImage(200, 100, 50, 50, 'fill', { x: 0.5, y: 0, w: 0.5, h: 1 })).toEqual({
			frame: { x: 100, y: 0, width: 100, height: 100 },
			dest: { x: 0, y: 0, width: 50, height: 50 }
		});
		expect(placeImage(200, 100, 50, 50, 'fill', { x: 0.75, y: -1, w: 1, h: 3 }).frame).toEqual({ x: 150, y: 0, width: 50, height: 100 });
		expect(placeImage(200, 100, 50, 50, 'fill', { x: 2, y: 0, w: 1, h: 1 }).frame).toEqual({ x: 0, y: 0, width: 200, height: 100 });
	});

	it('gives degenerate boxes an empty destination', () => {
		expect(placeImage(200, 100, 0, 50, 'cover').dest).toEqual({ x: 0, y: 0, width: 0, height: 0 });
		expect(placeImage(0, 100, 50, 50, 'contain').dest).toEqual({ x: 0, y: 0, width: 0, height: 0 });
	});

	it('computes the camera transform', () => {
		expect(cameraTransform({ x: 0, y: 0, w: 1, h: 1 }, 64, 64, 64, 64)).toEqual({ scaleX: 1, scaleY: 1, x: -0, y: -0 });
		expect(cameraTransform({ x: 0.5, y: 0.25, w: 0.5, h: 0.5 }, 64, 64, 64, 64)).toEqual({ scaleX: 2, scaleY: 2, x: -64, y: -32 });
		expect(cameraTransform({ x: 0, y: 0, w: 1, h: 1 }, 128, 64, 64, 64)).toEqual({ scaleX: 0.5, scaleY: 1, x: -0, y: -0 });
	});
});

describe('planPatches', () => {
	const base = () => {
		const s1 = scene('s1', [rect('a'), rect('b')]);
		s1.layers.push(layer('l2', [rect('c')]));
		return doc([s1, scene('s2', [rect('d')])]);
	};
	const plan = (patches: CFPatch[]) => planPatches(base(), patches);
	const none = { full: false, scenes: [], layers: [], nodes: [] };

	it('rebuilds a top-level node for edits inside it', () => {
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 1, 'width'], value: 3 }])).toEqual({ ...none, nodes: ['b'] });
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 1, 'children', 0, 'transform', 'x'], value: 3 }])).toEqual({
			...none,
			nodes: ['c']
		});
	});

	it('marks added or replaced top-level nodes by value id and ignores removals', () => {
		expect(plan([{ op: 'add', path: ['scenes', 0, 'layers', 0, 'children', 2], value: rect('new') }])).toEqual({ ...none, nodes: ['new'] });
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 0], value: rect('a') }])).toEqual({ ...none, nodes: ['a'] });
		expect(plan([{ op: 'remove', path: ['scenes', 0, 'layers', 0, 'children', 0] }])).toEqual(none);
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 'length'], value: 1 }])).toEqual(none);
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 0], value: 7 }])).toEqual({ ...none, layers: ['s1-layer'] });
	});

	it('escalates to the layer when the batch also changes its children structurally', () => {
		expect(
			plan([
				{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 1, 'width'], value: 3 },
				{ op: 'remove', path: ['scenes', 0, 'layers', 0, 'children', 0] }
			])
		).toEqual({ ...none, layers: ['s1-layer'] });
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 9, 'width'], value: 3 }])).toEqual({ ...none, layers: ['s1-layer'] });
	});

	it('rebuilds layers whose children array is replaced; other layer fields are per frame', () => {
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 1, 'children'], value: [] }])).toEqual({ ...none, layers: ['l2'] });
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 1, 'opacity'], value: 0.5 }])).toEqual(none);
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 1], value: layer('l2', []) }])).toEqual({ ...none, layers: ['l2'] });
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 1, 'id'], value: 'x' }])).toEqual({ ...none, scenes: ['s1'] });
	});

	it('rebuilds the scene when its layers change structurally or are replaced', () => {
		expect(plan([{ op: 'add', path: ['scenes', 0, 'layers', 2], value: layer('l3', []) }])).toEqual(none);
		expect(
			plan([
				{ op: 'add', path: ['scenes', 0, 'layers', 2], value: layer('l3', []) },
				{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 0, 'width'], value: 1 }
			])
		).toEqual({ ...none, scenes: ['s1'] });
		expect(plan([{ op: 'replace', path: ['scenes', 1, 'layers'], value: [] }])).toEqual({ ...none, scenes: ['s2'] });
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'layers', 7, 'children', 0, 'x'], value: 1 }])).toEqual({ ...none, scenes: ['s1'] });
	});

	it('treats scene fields as per frame, replaced scenes as rebuilds', () => {
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'background'], value: '#ffffff' }])).toEqual(none);
		expect(plan([{ op: 'add', path: ['scenes', 0, 'camera'], value: { rect: { x: 0, y: 0, w: 1, h: 1 } } }])).toEqual(none);
		expect(plan([{ op: 'replace', path: ['scenes', 1], value: scene('s9', []) }])).toEqual({ ...none, scenes: ['s9'] });
		expect(plan([{ op: 'add', path: ['scenes', 2], value: scene('s3', []) }])).toEqual(none);
		expect(plan([{ op: 'remove', path: ['scenes', 0] }])).toEqual(none);
	});

	it('falls back to a full sync for root, assets, fonts, sizes and unreliable scene indices', () => {
		const full = { full: true, scenes: [], layers: [], nodes: [] };
		expect(plan([{ op: 'replace', path: [], value: base() }])).toEqual(full);
		expect(plan([{ op: 'add', path: ['assets', 'x'], value: {} }])).toEqual(full);
		expect(plan([{ op: 'replace', path: ['fonts'], value: [] }])).toEqual(full);
		expect(plan([{ op: 'replace', path: ['width'], value: 10 }])).toEqual(full);
		expect(plan([{ op: 'replace', path: ['variables', 'v'], value: {} }])).toEqual(full);
		expect(plan([{ op: 'replace', path: ['scenes'], value: [] }])).toEqual(full);
		expect(plan([{ op: 'replace', path: ['scenes', 0, 'id'], value: 'z' }])).toEqual(full);
		expect(plan([{ op: 'replace', path: ['scenes', 5, 'layers', 0, 'opacity'], value: 1 }])).toEqual(full);
		expect(
			plan([
				{ op: 'remove', path: ['scenes', 0] },
				{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'opacity'], value: 1 }
			])
		).toEqual(full);
	});

	it('ignores root fields that never change pixels', () => {
		expect(
			plan([
				{ op: 'replace', path: ['title'], value: 'x' },
				{ op: 'replace', path: ['background'], value: '#ffffff' },
				{ op: 'add', path: ['meta', 'k'], value: 1 },
				{ op: 'replace', path: ['fps'], value: 60 }
			])
		).toEqual(none);
	});
});

describe('text measurement', () => {
	it('builds CSS font strings', () => {
		expect(cssFontString({ fontFamily: 'Inter', fontSize: 16, fontWeight: 700, italic: false })).toBe('700 16px "Inter", sans-serif');
		expect(cssFontString({ fontFamily: 'My "Font"', fontSize: 9.5, fontWeight: 400, italic: true })).toBe('italic 400 9.5px "My \\"Font\\"", sans-serif');
	});

	it('measures again once a face is added, and never caches a face that is still loading', async () => {
		// One measurer is shared by the stage interaction (which lays text out on mount) and the
		// renderer (which awaits its fonts first). The demo cover then drew "open-sourceengine":
		// runs placed with the fallback's widths, drawn with the real face.
		const family = 'CF Measure Late';
		const style = { fontFamily: family, fontSize: 36, fontWeight: 700, italic: false, fill: '#000000', letterSpacing: 0 };
		const fresh = (text: string) => {
			const context = new OffscreenCanvas(1, 1).getContext('2d') as OffscreenCanvasRenderingContext2D;
			context.font = cssFontString(style);
			return context.measureText(text).width;
		};
		const measurer = createCanvasMeasurer();
		const fallback = measurer.measure('open-source', style).width;

		// Loading: in the set but not loaded, so check() is false and nothing is cached.
		const loading = new FontFace(family, `url(${interBoldUrl})`, { weight: '700', style: 'normal' });
		document.fonts.add(loading);
		try {
			expect(measurer.measure('open-source', style).width).toBe(fallback);
			await loading.load();
			expect(measurer.measure('open-source', style).width).toBe(fresh('open-source'));
			expect(fresh('open-source')).not.toBe(fallback);
		} finally {
			document.fonts.delete(loading);
		}

		// Loaded before it is added (what the browser FontLoader does): the added face clears the cache.
		const late = createCanvasMeasurer();
		const before = late.measure('engine', style).width;
		expect(before).toBe(fresh('engine'));
		const face = new FontFace(family, `url(${interBoldUrl})`, { weight: '700', style: 'normal' });
		await face.load();
		document.fonts.add(face);
		try {
			expect(fresh('engine')).not.toBe(before);
			expect(late.measure('engine', style).width).toBe(fresh('engine'));
		} finally {
			document.fonts.delete(face);
		}
	});

	it('measures with the canvas and caches results', () => {
		const measurer = createCanvasMeasurer();
		const style = { fontFamily: 'sans-serif', fontSize: 20, fontWeight: 400, italic: false, fill: '#000000', letterSpacing: 5 };
		const wide = measurer.measure('MMMM', style);
		const narrow = measurer.measure('iiii', style);
		expect(wide.width).toBeGreaterThan(narrow.width);
		expect(wide.ascent).toBeGreaterThan(0);
		expect(wide.descent).toBeGreaterThan(0);
		expect(measurer.measure('MMMM', style)).toEqual(wide);
		expect(measurer.measure('', style).width).toBe(0);
		expect(measurer.measure('', style).ascent).toBe(wide.ascent);
		const context = new OffscreenCanvas(1, 1).getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.font = cssFontString(style);
		expect(wide.width).toBe(context.measureText('MMMM').width);
		expect(CANVAS_MEASURER_CACHE_LIMIT).toBe(20_000);
	});
});

describe('fonts', () => {
	it('keys font requests', () => {
		expect(fontRequestKey({ family: 'Inter', weight: 700, style: 'italic' })).toBe('Inter|700|italic');
	});

	it('resolves for families outside the manifest without loading bytes', async () => {
		const assets = memoryAssets();
		const loader = createBrowserFontLoader(doc([scene('s', [])]), assets);
		await expect(loader.ensure([{ family: 'sans-serif', weight: 400, style: 'normal' }])).resolves.toBeUndefined();
		expect(assets.calls).toEqual([]);
	});

	it('rejects with the failing manifest faces and retries later', async () => {
		const assets = memoryAssets();
		const document = doc([scene('s', [])], {
			fonts: [{ family: 'Broken Face', weight: 400, style: 'normal', assetId: 'f1' }],
			assets: { f1: { id: 'f1', kind: 'font', src: 'asset:f1', mime: 'font/woff2' } }
		});
		const loader = createBrowserFontLoader(document, assets);
		await expect(loader.ensure([{ family: 'Broken Face', weight: 400, style: 'normal' }])).rejects.toThrow(
			'font loading failed: Broken Face 400 normal (asset "f1"): no bytes for f1'
		);
		await expect(loader.ensure([{ family: 'Broken Face', weight: 400, style: 'normal' }])).rejects.toThrow('no bytes for f1');
		expect(assets.calls).toEqual(['f1', 'f1']);
	});
});

describe('review regressions', () => {
	const svgDoc = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`;

	it('classifySvg counts implicit repeated path commands toward the limit', () => {
		const pairs = (n: number) => Array.from({ length: n }, (_, i) => `${i} ${i}`).join(' ');
		expect(countSvgPathCommands(svgDoc(`<path d="M0 0 L${pairs(3)}"/>`))).toBe(4);
		expect(countSvgPathCommands(svgDoc('<path d="M0 0 1 1 2 2h3 4v5c1 1 2 2 3 3 4 4 5 5 6 6z"/>'))).toBe(9);
		expect(countSvgPathCommands(svgDoc('<polyline points="0,0 1,1 2,2 3"/><polygon points=\'0 0 1 1\'/>'))).toBe(6);
		expect(countSvgPathCommands(svgDoc('<path d="M0,0L1-1.5.5.5Z"/>'))).toBe(4);
		expect(countSvgPathCommands(svgDoc('<path d="M0 0 a1 1 0 0 1 2 2 1 1 0 0 1 3 3"/>'))).toBe(3);
		expect(countSvgPathCommands(svgDoc('<path d="M0 0 a1 1 0 012 2"/>'))).toBe(2);
		expect(countSvgPathCommands(svgDoc('<path d="M"/>'))).toBe(1);
		expect(classifySvg(svgDoc(`<path d="M0 0 L${pairs(2500)}"/>`))).toBe('texture');
		expect(classifySvg(svgDoc(`<path d="M0 0 L${pairs(1999)}"/>`))).toBe('vector');
	});

	it('classifySvg sees namespace-prefixed unsupported elements', () => {
		expect(
			classifySvg(
				'<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:clipPath id="c"><svg:rect width="1" height="1"/></svg:clipPath></svg:svg>'
			)
		).toBe('texture');
		expect(classifySvg('<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:style>a{}</svg:style></svg:svg>')).toBe('texture');
		expect(classifySvg('<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:rect width="1" height="1"/></svg:svg>')).toBe('vector');
	});

	it('measurer results do not depend on call order for invalid font families', () => {
		const style = (fontFamily: string, fontSize: number) => ({ fontFamily, fontSize, fontWeight: 400, italic: false, fill: '#000000', letterSpacing: 0 });
		const a = createCanvasMeasurer();
		a.measure('abc', style('Arial', 80));
		const fromA = a.measure('abc', style('A\nB', 10));
		const b = createCanvasMeasurer();
		b.measure('abc', style('Arial', 5));
		const fromB = b.measure('abc', style('A\nB', 10));
		expect(fromA).toEqual(fromB);
		expect(fromA).toEqual(createCanvasMeasurer().measure('abc', style('A B', 10)));
		expect(cssFontString(style('A\nB\u0000C\u007f', 10))).toBe('400 10px "A B C ", sans-serif');
		expect(sanitizeFontFamily('In\tter\r\f')).toBe('In ter  ');
		expect(sanitizeFontFamily('Noto Sans ÄÖ "x"')).toBe('Noto Sans ÄÖ "x"');
	});
});

describe('font registrations', () => {
	type FakeFace = { family: string; source: Uint8Array; loaded: boolean };
	const fontDoc = (src: string, family = 'ProbeFam') =>
		doc([scene('s', [])], {
			fonts: [{ family, weight: 400, style: 'normal', assetId: 'f' }],
			assets: { f: { id: 'f', kind: 'font', src, mime: 'font/woff2' } }
		});

	function fakeFonts() {
		const added: FakeFace[] = [];
		class Face {
			loaded = false;
			constructor(
				public family: string,
				public source: ArrayBuffer
			) {}
			async load() {
				this.loaded = true;
				return this;
			}
		}
		vi.stubGlobal('FontFace', Face);
		const add = vi.spyOn(document.fonts, 'add').mockImplementation(((face: FakeFace) => {
			added.push(face);
			return document.fonts;
		}) as never);
		const del = vi.spyOn(document.fonts, 'delete').mockImplementation(((face: FakeFace) => {
			const index = added.indexOf(face);
			if (index >= 0) added.splice(index, 1);
			return index >= 0;
		}) as never);
		const load = vi.spyOn(document.fonts, 'load').mockImplementation((async () => []) as never);
		return {
			added,
			restore() {
				add.mockRestore();
				del.mockRestore();
				load.mockRestore();
				vi.unstubAllGlobals();
			}
		};
	}

	const sourceAssets = (pending: Set<string> = new Set()) => {
		const calls: string[] = [];
		return {
			calls,
			loadBytes: (asset: { src: string }) => {
				calls.push(asset.src);
				if (pending.has(asset.src)) return new Promise<Uint8Array>(() => {});
				return Promise.resolve(new TextEncoder().encode(asset.src));
			}
		};
	};

	it('registers new bytes for the same asset id', async () => {
		const fonts = fakeFonts();
		try {
			const assets = sourceAssets(new Set(['pending-a']));
			const first = createBrowserFontLoader(fontDoc('pending-a', 'ProbeFamA'), assets);
			void first.ensure([{ family: 'ProbeFamA', weight: 400, style: 'normal' }]);
			const second = createBrowserFontLoader(fontDoc('b', 'ProbeFamA'), assets);
			await second.ensure([{ family: 'ProbeFamA', weight: 400, style: 'normal' }]);
			expect(assets.calls).toEqual(['pending-a', 'b']);
			second.dispose?.();
			first.dispose?.();
		} finally {
			fonts.restore();
		}
	});

	it('replaces a superseded face and removes faces on dispose', async () => {
		const fonts = fakeFonts();
		try {
			const assets = sourceAssets();
			const request = [{ family: 'ProbeFamB', weight: 400, style: 'normal' as const }];
			const first = createBrowserFontLoader(fontDoc('x', 'ProbeFamB'), assets);
			await first.ensure(request);
			await first.ensure(request);
			expect(fonts.added.map((face) => new TextDecoder().decode(face.source))).toEqual(['x']);
			const shared = createBrowserFontLoader(fontDoc('x', 'ProbeFamB'), assets);
			await shared.ensure(request);
			expect(assets.calls).toEqual(['x']);
			first.dispose?.();
			expect(fonts.added.length).toBe(1);
			shared.dispose?.();
			expect(fonts.added).toEqual([]);
			const third = createBrowserFontLoader(fontDoc('y', 'ProbeFamB'), assets);
			const fourth = createBrowserFontLoader(fontDoc('z', 'ProbeFamB'), assets);
			await third.ensure(request);
			await fourth.ensure(request);
			expect(fonts.added.map((face) => new TextDecoder().decode(face.source))).toEqual(['z']);
			third.dispose?.();
			fourth.dispose?.();
			expect(fonts.added).toEqual([]);
		} finally {
			fonts.restore();
		}
	});

	it('invalidates createCanvasMeasurer cache when a font face is replaced with unchanged document.fonts.size', async () => {
		const fonts = fakeFonts();
		// Keep document.fonts.size constant across face replacement.
		Object.defineProperty(document.fonts, 'size', { configurable: true, get: () => 1 });
		try {
			const assets = sourceAssets();
			const first = createBrowserFontLoader(fontDoc('bytes-v1', 'SwapFam'), assets);
			await first.ensure([{ family: 'SwapFam', weight: 400, style: 'normal' }]);

			const measurer = createCanvasMeasurer();
			const style = { fontFamily: 'SwapFam', fontSize: 20, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 };
			const measureTextSpy = vi
				.spyOn(OffscreenCanvasRenderingContext2D.prototype, 'measureText')
				.mockImplementation(() => ({ width: 42 }) as TextMetrics);
			try {
				measurer.measure('Hello', style);
				measurer.measure('Hello', style);
				expect(measureTextSpy).toHaveBeenCalledTimes(1);

				// Replacing the face bumps fontGeneration() even though document.fonts.size stayed 1.
				const second = createBrowserFontLoader(fontDoc('bytes-v2', 'SwapFam'), assets);
				await second.ensure([{ family: 'SwapFam', weight: 400, style: 'normal' }]);
				measurer.measure('Hello', style);
				expect(measureTextSpy).toHaveBeenCalledTimes(2);
				second.dispose?.();
			} finally {
				measureTextSpy.mockRestore();
				first.dispose?.();
			}
		} finally {
			delete (document.fonts as unknown as { size?: number }).size;
			fonts.restore();
		}
	});

	it('normalizes string and numeric indices in planPatches layersStructural', () => {
		const document = doc([scene('s0', [rect('r0')])]);
		const patches: CFPatch[] = [
			{ op: 'add', path: ['scenes', 0, 'layers', 1], value: layer('l1', []) },
			{ op: 'replace', path: ['scenes', '0', 'layers', 0, 'children', 0, 'fill'], value: '#00ff00' }
		];
		const plan = planPatches(document, patches);
		expect(plan.full).toBe(false);
		expect(plan.scenes).toEqual(['s0']);
		expect(plan.nodes).toEqual([]);
	});
});
