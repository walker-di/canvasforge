// Spike S5 (plan section 1) and CF-104 acceptance "S5 fixtures snapshot": the shared core text
// layout drawn by the Pixi renderer and by an SVG of the same layout must break lines identically
// and keep every line's ink within 1 px horizontally. Findings: docs/spikes/s5-text-parity.md.
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
import interRegularUrl from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
import notoJapaneseUrl from '@fontsource/noto-sans-jp/files/noto-sans-jp-japanese-400-normal.woff2?url';
import { layoutText, type TextLayout, type TextMeasurer, type TextStyle } from '@canvasforge/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CanvasTextMetrics } from 'pixi.js';
import { createCanvasMeasurer, createRenderer, cssFontString, type PixelData, type Renderer } from '../src/index.js';
import { doc, identity, scene, text } from './helpers.js';
import {
	INK_ALPHA_THRESHOLD,
	INTER,
	INTER_LATIN_UNICODE_RANGE,
	MAX_INK_DRIFT_PX,
	NOTO_JP,
	PARITY_CANVAS,
	PARITY_ORIGIN,
	TEXT_PARITY_FIXTURES,
	compareInk,
	cssFamilyList,
	escapeXml,
	fontFaceRule,
	interStyle,
	layoutToSvg,
	lineBands,
	lineInkBoxes,
	notoStyle,
	roundTo,
	styleMatches,
	summarizeLayout,
	type EmbeddedFontFace,
	type InkDrift,
	type RowBand,
	type TextParityFixture
} from './text-parity-fixtures.js';

/**
 * Fixtures that are known to exceed the drift budget, with the reason (see the spike note).
 * They run as `it.fails` so the suite stays green while the gap stays visible.
 */
const KNOWN_DRIFT: Readonly<Record<string, string>> = {
	// Canvas 2D text (the measurer and Pixi Text) defaults to `fontKerning = 'auto'`, which in Chromium
	// applies only part of Inter's kerning, while SVG text applies all of it: line 1 is 6.64 px wider
	// on canvas (951.71 vs 945.07 px) and its right ink edge lands 7 px further right.
	// Fix: `fontKerning = 'normal'` in the measurer and in Pixi's text canvases (see the last describe).
	'kerning-72': "canvas fontKerning 'auto' kerns less than SVG"
};

interface LoadedFont {
	family: string;
	weight: 400 | 700;
	url: string;
	format: 'woff' | 'woff2';
	unicodeRange?: string;
}

const FONT_FILES: readonly LoadedFont[] = [
	{ family: INTER, weight: 400, url: interRegularUrl, format: 'woff', unicodeRange: INTER_LATIN_UNICODE_RANGE },
	{ family: INTER, weight: 700, url: interBoldUrl, format: 'woff', unicodeRange: INTER_LATIN_UNICODE_RANGE },
	{ family: NOTO_JP, weight: 400, url: notoJapaneseUrl, format: 'woff2' }
];

const measurer = createCanvasMeasurer();
const faces: FontFace[] = [];
const embedded: EmbeddedFontFace[] = [];
const drifts = new Map<string, InkDrift>();
let renderer: Renderer | undefined;

/** A renderer drawing into a transparent fixture-sized canvas, with the given measurer and no font loading (faces are registered up front). */
function parityRenderer(withMeasurer: TextMeasurer): Promise<Renderer> {
	return createRenderer({
		width: PARITY_CANVAS.width,
		height: PARITY_CANVAS.height,
		preference: 'webgl',
		assets: {
			loadBytes: async (asset) => {
				throw new Error(`S5 documents have no assets (${asset.id})`);
			}
		},
		fonts: { ensure: async () => {} },
		measurer: withMeasurer,
		transparent: true
	});
}

async function dataUrl(bytes: ArrayBuffer, mime: string): Promise<string> {
	const reader = new FileReader();
	const done = new Promise<string>((resolve, reject) => {
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
	});
	reader.readAsDataURL(new Blob([bytes], { type: mime }));
	return done;
}

beforeAll(async () => {
	for (const font of FONT_FILES) {
		const bytes = await (await fetch(font.url)).arrayBuffer();
		const face = new FontFace(font.family, bytes, {
			weight: String(font.weight),
			style: 'normal',
			...(font.unicodeRange ? { unicodeRange: font.unicodeRange } : {})
		});
		await face.load();
		document.fonts.add(face);
		faces.push(face);
		embedded.push({
			family: font.family,
			weight: font.weight,
			style: 'normal',
			src: await dataUrl(bytes, `font/${font.format}`),
			format: font.format,
			...(font.unicodeRange ? { unicodeRange: font.unicodeRange } : {})
		});
	}
	await document.fonts.ready;
	renderer = await parityRenderer(measurer);
}, 60_000);

afterAll(() => {
	renderer?.destroy();
	for (const face of faces) document.fonts.delete(face);
	if (drifts.size > 0) {
		const rows = TEXT_PARITY_FIXTURES.map((fixture) => {
			const drift = drifts.get(fixture.id);
			return drift
				? `${fixture.id}: lines ${drift.inkLines.join('/')} left ${drift.maxLeft} right ${drift.maxRight} vertical ${drift.maxVertical}`
				: `${fixture.id}: not measured`;
		});
		console.log(`S5 ink drift (px, renderer vs SVG):\n${rows.join('\n')}`);
	}
});

function layoutOf(fixture: TextParityFixture, withMeasurer: TextMeasurer = measurer): TextLayout {
	return layoutText({ text: fixture.text, runs: fixture.runs, base: fixture.base, paragraph: fixture.paragraph, width: fixture.width }, withMeasurer);
}

function fixtureFamilies(fixture: TextParityFixture): Set<string> {
	return new Set([fixture.base.fontFamily, ...fixture.runs.map((run) => run.style.fontFamily ?? fixture.base.fontFamily)]);
}

async function rasteriseSvg(svg: string): Promise<PixelData> {
	const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		const canvas = new OffscreenCanvas(PARITY_CANVAS.width, PARITY_CANVAS.height);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(image, 0, 0);
		const { data, width, height } = context.getImageData(0, 0, PARITY_CANVAS.width, PARITY_CANVAS.height);
		return { width, height, pixels: data };
	} finally {
		URL.revokeObjectURL(url);
	}
}

async function renderFixture(fixture: TextParityFixture, target: Renderer | undefined = renderer): Promise<PixelData> {
	if (!target) throw new Error('renderer not ready');
	const node = text('t', fixture.text, {
		transform: { ...identity, x: PARITY_ORIGIN.x, y: PARITY_ORIGIN.y },
		width: fixture.width,
		runs: fixture.runs,
		base: fixture.base,
		paragraph: fixture.paragraph
	});
	target.setDocument(doc([scene('s5', [node])], { width: PARITY_CANVAS.width, height: PARITY_CANVAS.height }));
	await target.renderScene('s5', 0);
	return target.readPixels();
}

/** Lay out `fixture`, draw it through `target` and as SVG, and compare the per-line ink. */
async function measureParity(fixture: TextParityFixture, withMeasurer: TextMeasurer, target: Renderer | undefined): Promise<{ drift: InkDrift; visibleLines: number }> {
	const layout = layoutOf(fixture, withMeasurer);
	const bands = lineBands(layout, PARITY_ORIGIN.y);
	const pixi = lineInkBoxes(await renderFixture(fixture, target), bands);
	const svg = lineInkBoxes(await svgFixture(fixture, layout), bands);
	const visibleLines = layout.lines.filter((line) => line.runs.some((run) => /\S/u.test(run.text))).length;
	return { drift: compareInk(pixi, svg), visibleLines };
}

/**
 * Run `body` with every canvas 2D context forced to `fontKerning = 'normal'` (set right before each
 * `measureText` / `fillText` / `strokeText`, since resizing a pooled canvas resets context state),
 * with Pixi's text metric caches cleared before and after. Simulates the proposed renderer fix
 * without touching renderer source.
 */
type TextContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const TEXT_PROTOTYPES = (): TextContext[] => [CanvasRenderingContext2D.prototype, OffscreenCanvasRenderingContext2D.prototype];
const TEXT_METHODS = ['measureText', 'fillText', 'strokeText'] as const;
/** `"<prototype>.<method>"` labels in the order of {@link textContextMethods}. */
const TEXT_METHOD_NAMES: readonly string[] = ['CanvasRenderingContext2D', 'OffscreenCanvasRenderingContext2D'].flatMap((proto) => TEXT_METHODS.map((name) => `${proto}.${name}`));

/** The current text methods of both 2D context prototypes, in {@link TEXT_METHOD_NAMES} order. */
function textContextMethods(): unknown[] {
	return TEXT_PROTOTYPES().flatMap((proto) => TEXT_METHODS.map((name) => proto[name]));
}

/** Unpatched text methods, captured at module load before any test can wrap them. */
const textMethodsBefore = textContextMethods();
const kerningFixture = TEXT_PARITY_FIXTURES.find((fixture) => fixture.id === 'kerning-72') as TextParityFixture;

async function withNormalKerning<T>(body: () => Promise<T>): Promise<T> {
	const prototypes = TEXT_PROTOTYPES();
	const methods = TEXT_METHODS;
	const originals = prototypes.map((proto) => methods.map((name) => proto[name]));
	const clearPixiCaches = (): void => {
		CanvasTextMetrics.clearMetrics();
		(CanvasTextMetrics as unknown as { _measurementCache?: { clear(): void } })._measurementCache?.clear();
	};
	prototypes.forEach((proto, index) => {
		methods.forEach((name, methodIndex) => {
			const original = originals[index]?.[methodIndex] as (...args: unknown[]) => unknown;
			Object.defineProperty(proto, name, {
				configurable: true,
				writable: true,
				value: function (this: TextContext, ...args: unknown[]): unknown {
					this.fontKerning = 'normal';
					return original.apply(this, args);
				}
			});
		});
	});
	clearPixiCaches();
	try {
		return await body();
	} finally {
		prototypes.forEach((proto, index) => {
			methods.forEach((name, methodIndex) => {
				Object.defineProperty(proto, name, { configurable: true, writable: true, value: originals[index]?.[methodIndex] });
			});
		});
		clearPixiCaches();
	}
}

async function svgFixture(fixture: TextParityFixture, layout: TextLayout): Promise<PixelData> {
	const families = fixtureFamilies(fixture);
	const svg = layoutToSvg(layout, {
		width: PARITY_CANVAS.width,
		height: PARITY_CANVAS.height,
		originX: PARITY_ORIGIN.x,
		originY: PARITY_ORIGIN.y,
		fonts: embedded.filter((face) => families.has(face.family))
	});
	return rasteriseSvg(svg);
}

function pixelData(width: number, height: number, ink: readonly [number, number, number][]): PixelData {
	const pixels = new Uint8ClampedArray(width * height * 4);
	for (const [x, y, alpha] of ink) pixels[(y * width + x) * 4 + 3] = alpha;
	return { width, height, pixels };
}

describe('S5 helpers', () => {
	it('builds styles', () => {
		expect(interStyle(24)).toEqual({ fontFamily: 'Inter', fontSize: 24, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 });
		expect(interStyle(40, 700, { letterSpacing: 6 })).toEqual({ fontFamily: 'Inter', fontSize: 40, fontWeight: 700, italic: false, fill: '#ffffff', letterSpacing: 6 });
		expect(notoStyle(36, { letterSpacing: 4 })).toEqual({ fontFamily: 'Noto Sans JP', fontSize: 36, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 4 });
	});

	it('styles regex matches as runs', () => {
		expect(styleMatches('ab CD ef CD', /CD/gu, { fontWeight: 700 })).toEqual([
			{ start: 3, end: 5, style: { fontWeight: 700 } },
			{ start: 9, end: 11, style: { fontWeight: 700 } }
		]);
		expect(styleMatches('abc', /x*/gu, { fontSize: 1 })).toEqual([]);
		expect(styleMatches('', /a/gu, {})).toEqual([]);
		expect(() => styleMatches('abc', /a/u, {})).toThrow('styleMatches: pattern needs the g flag');
		const style = { fontSize: 3 };
		const runs = styleMatches('a a', /a/gu, style);
		expect(runs[0]?.style).not.toBe(style);
		expect(runs[0]?.style).not.toBe(runs[1]?.style);
	});

	it('rounds to fixed decimals without float noise or negative zero', () => {
		expect(roundTo(0.1 + 0.2)).toBe('0.30');
		expect(roundTo(1.005)).toBe('1.01');
		expect(roundTo(-1.005)).toBe('-1.01');
		expect(roundTo(12)).toBe('12.00');
		expect(roundTo(-0)).toBe('0.00');
		expect(roundTo(-0.001)).toBe('0.00');
		expect(roundTo(2.345, 0.1)).toBe('2.3');
		expect(roundTo(7.5, 1)).toBe('8');
		expect(roundTo(Number.NaN)).toBe('NaN');
		expect(roundTo(-Infinity)).toBe('-Infinity');
	});

	it('summarises a layout line by line', () => {
		const style = interStyle(10);
		const layout: TextLayout = {
			width: 100,
			height: 24,
			lines: [
				{ start: 0, end: 5, top: 0, baseline: 9, height: 12, width: 50.004, hardBreak: false, runs: [{ start: 0, end: 5, text: 'hello', style, x: 0.125, width: 50 }] },
				{
					start: 6,
					end: 11,
					top: 12,
					baseline: 21,
					height: 12,
					width: 33.333,
					hardBreak: true,
					runs: [
						{ start: 6, end: 8, text: 'wo', style, x: 0, width: 20 },
						{ start: 8, end: 11, text: 'rld', style, x: 20.0049, width: 13 }
					]
				},
				{ start: 12, end: 12, top: 24, baseline: 33, height: 12, width: 0, hardBreak: true, runs: [] }
			]
		};
		expect(summarizeLayout(layout)).toEqual(['0-5 w=50.00 x=0.13', '6-11 w=33.33 x=0.00,20.00 /', '12-12 w=0.00 x= /']);
	});

	it('escapes XML and quotes font families like the renderer', () => {
		expect(escapeXml(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;');
		expect(escapeXml('')).toBe('');
		expect(cssFamilyList('Inter')).toBe('"Inter", sans-serif');
		expect(cssFamilyList('My "Font"\\x\n')).toBe('"My \\"Font\\"\\\\x ", sans-serif');
		// Same family quoting as the CSS font string the measurer and Pixi use.
		expect(cssFontString({ fontFamily: 'My "Font"', fontSize: 10, fontWeight: 400, italic: false })).toBe(`400 10px ${cssFamilyList('My "Font"')}`);
	});

	it('writes @font-face rules', () => {
		expect(fontFaceRule({ family: 'Inter', weight: 700, style: 'normal', src: 'data:font/woff;base64,AA==', format: 'woff', unicodeRange: 'U+0000-00FF' })).toBe(
			'@font-face{font-family:"Inter";font-style:normal;font-weight:700;src:url("data:font/woff;base64,AA==") format("woff");unicode-range:U+0000-00FF}'
		);
		expect(fontFaceRule({ family: 'A"B', weight: 400, style: 'italic', src: 'x"y', format: 'woff2' })).toBe(
			'@font-face{font-family:"A\\"B";font-style:italic;font-weight:400;src:url("x\\"y") format("woff2")}'
		);
	});

	it('draws one SVG <text> per run on the baseline', () => {
		const style: TextStyle = { ...interStyle(20, 700, { letterSpacing: -1.5, italic: true, fill: '#ff000080' }) };
		const layout: TextLayout = {
			width: 200,
			height: 24,
			lines: [
				{
					start: 0,
					end: 7,
					top: 0,
					baseline: 18.5,
					height: 24,
					width: 70,
					hardBreak: true,
					runs: [
						{ start: 0, end: 4, text: 'a<b ', style, x: 0, width: 40 },
						{ start: 4, end: 4, text: '', style, x: 40, width: 0 },
						{ start: 4, end: 7, text: 'c&d', style: interStyle(10), x: 40.25, width: 30 }
					]
				}
			]
		};
		const svg = layoutToSvg(layout, { width: 300, height: 50, originX: 10, originY: 5 });
		expect(svg).toBe(
			'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="50" viewBox="0 0 300 50">' +
				'<text x="10" y="23.5" font-family="&quot;Inter&quot;, sans-serif" font-size="20" font-weight="700" font-style="italic" fill="#ff000080" letter-spacing="-1.5" xml:space="preserve" style="white-space:pre">a&lt;b </text>' +
				'<text x="50.25" y="23.5" font-family="&quot;Inter&quot;, sans-serif" font-size="10" font-weight="400" font-style="normal" fill="#ffffff" letter-spacing="0" xml:space="preserve" style="white-space:pre">c&amp;d</text>' +
				'</svg>'
		);
		const withFonts = layoutToSvg({ width: 0, height: 0, lines: [] }, {
			width: 1,
			height: 1,
			originX: 0,
			originY: 0,
			fonts: [{ family: 'F', weight: 400, style: 'normal', src: 'data:a', format: 'woff' }]
		});
		expect(withFonts).toBe(
			'<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewBox="0 0 1 1"><style>@font-face{font-family:&quot;F&quot;;font-style:normal;font-weight:400;src:url(&quot;data:a&quot;) format(&quot;woff&quot;)}</style></svg>'
		);
		expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('parsererror')).toHaveLength(0);
		expect(new DOMParser().parseFromString(withFonts, 'image/svg+xml').querySelector('style')?.textContent).toBe(
			'@font-face{font-family:"F";font-style:normal;font-weight:400;src:url("data:a") format("woff")}'
		);
	});

	it('maps line boxes to canvas bands', () => {
		const style = interStyle(10);
		const line = { start: 0, end: 0, baseline: 0, width: 0, hardBreak: true, runs: [] };
		expect(lineBands({ width: 0, height: 0, lines: [] }, 5)).toEqual([]);
		expect(
			lineBands({ width: 10, height: 25.5, lines: [{ ...line, top: 0, height: 12.5 }, { ...line, top: 12.5, height: 13, runs: [{ start: 0, end: 0, text: '', style, x: 0, width: 0 }] }] }, 4)
		).toEqual([
			{ top: 4, bottom: 16.5 },
			{ top: 16.5, bottom: 29.5 }
		]);
	});

	it('finds ink extents per band by row centre and alpha threshold', () => {
		const data = pixelData(10, 6, [
			[2, 0, 255],
			[7, 1, 33],
			[9, 1, 32],
			[4, 2, 200],
			[1, 3, 100],
			[8, 5, 255]
		]);
		// Row 2 has its centre (2.5) in the second band; row 5 is outside every band.
		expect(lineInkBoxes(data, [{ top: 0, bottom: 2.5 }, { top: 2.5, bottom: 4 }, { top: 4, bottom: 5 }])).toEqual([
			{ left: 2, right: 7, top: 0, bottom: 1 },
			{ left: 1, right: 4, top: 2, bottom: 3 },
			null
		]);
		expect(lineInkBoxes(data, [{ top: -10, bottom: 100 }], 99)).toEqual([{ left: 1, right: 8, top: 0, bottom: 5 }]);
		expect(lineInkBoxes(data, [])).toEqual([]);
		// Overlapping bands: the first band that contains the row wins.
		expect(lineInkBoxes(data, [{ top: 0, bottom: 6 }, { top: 0, bottom: 6 }])).toEqual([{ left: 1, right: 8, top: 0, bottom: 5 }, null]);
		expect(INK_ALPHA_THRESHOLD).toBe(32);
	});

	it('compares ink boxes line by line', () => {
		const box = (left: number, right: number, top = 0, bottom = 10) => ({ left, right, top, bottom });
		expect(compareInk([box(10, 50), null, box(5, 30, 20, 30)], [box(11, 49), null, box(5, 32, 21, 30)])).toEqual({
			inkLines: [2, 2],
			sameLines: true,
			maxLeft: 1,
			maxRight: 2,
			maxVertical: 1,
			maxHorizontal: 2
		});
		expect(compareInk([box(0, 9), box(3, 4)], [box(0, 9), null])).toEqual({
			inkLines: [2, 1],
			sameLines: false,
			maxLeft: 0,
			maxRight: 0,
			maxVertical: 0,
			maxHorizontal: Infinity
		});
		expect(compareInk([], [])).toEqual({ inkLines: [0, 0], sameLines: true, maxLeft: 0, maxRight: 0, maxVertical: 0, maxHorizontal: 0 });
		expect(() => compareInk([null], [])).toThrow('compareInk: 1 lines vs 0');
	});
});

describe('S5 fonts', () => {
	it('loads Inter 400/700 and Noto Sans JP 400 as FontFaces', () => {
		expect(faces.map((face) => `${face.family} ${face.weight} ${face.status}`)).toEqual(['Inter 400 loaded', 'Inter 700 loaded', 'Noto Sans JP 400 loaded']);
		expect(document.fonts.check('400 24px "Inter"', 'Ag')).toBe(true);
		expect(document.fonts.check('700 24px "Inter"', 'Ag')).toBe(true);
		expect(document.fonts.check('400 24px "Noto Sans JP"', '日本語')).toBe(true);
	});

	it('draws every visible character of every run with its own font, never the fallback', () => {
		// A character the loaded face covers draws differently from the bare fallback face.
		const canvas = new OffscreenCanvas(64, 64);
		const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
		const draw = (font: string, character: string): Uint8ClampedArray => {
			context.clearRect(0, 0, 64, 64);
			context.font = font;
			context.fillStyle = '#ffffff';
			context.fillText(character, 8, 44);
			return context.getImageData(0, 0, 64, 64).data;
		};
		const missing: string[] = [];
		const checked = new Set<string>();
		for (const fixture of TEXT_PARITY_FIXTURES) {
			for (const line of layoutOf(fixture).lines) {
				for (const run of line.runs) {
					for (const character of run.text) {
						if (/\s/u.test(character)) continue;
						const style = { ...run.style, fontSize: 32 };
						const key = `${cssFontString(style)}|${character}`;
						if (checked.has(key)) continue;
						checked.add(key);
						const own = draw(cssFontString(style), character);
						const fallback = draw(`${style.fontWeight} 32px sans-serif`, character);
						if (own.every((value, index) => value === fallback[index])) missing.push(`${style.fontFamily} ${style.fontWeight} ${character}`);
					}
				}
			}
		}
		expect(checked.size).toBeGreaterThan(100);
		expect(missing).toEqual([]);
	});
});

describe('S5 layout (CF-104 acceptance: S5 fixtures snapshot)', () => {
	it('has 20 fixtures with unique ids and 24-96 px sizes', () => {
		expect(TEXT_PARITY_FIXTURES).toHaveLength(20);
		expect(new Set(TEXT_PARITY_FIXTURES.map((fixture) => fixture.id)).size).toBe(20);
		const sizes = TEXT_PARITY_FIXTURES.flatMap((fixture) => [fixture.base.fontSize, ...fixture.runs.map((run) => run.style.fontSize ?? fixture.base.fontSize)]);
		expect(Math.min(...sizes)).toBe(24);
		expect(Math.max(...sizes)).toBe(96);
		const aligns = new Set(TEXT_PARITY_FIXTURES.map((fixture) => fixture.paragraph.align));
		expect([...aligns].sort()).toEqual(['center', 'justify', 'left', 'right']);
	});

	it('every fixture fits the fixture canvas', () => {
		for (const fixture of TEXT_PARITY_FIXTURES) {
			const layout = layoutOf(fixture);
			expect(PARITY_ORIGIN.y + layout.height, fixture.id).toBeLessThanOrEqual(PARITY_CANVAS.height - 8);
			expect(PARITY_ORIGIN.x + fixture.width, fixture.id).toBeLessThanOrEqual(PARITY_CANVAS.width - PARITY_ORIGIN.x);
			for (const line of layout.lines) expect(line.width, fixture.id).toBeLessThanOrEqual(fixture.width + 1e-6);
		}
	});

	it('line breaks, line widths and run positions', () => {
		const summary = Object.fromEntries(TEXT_PARITY_FIXTURES.map((fixture) => [fixture.id, summarizeLayout(layoutOf(fixture))]));
		expect(summary).toMatchInlineSnapshot(`
			{
			  "display-96": [
			    "0-24 w=1095.47 x=0.00",
			    "25-29 w=212.77 x=0.00 /",
			  ],
			  "hard-breaks-32": [
			    "0-10 w=128.11 x=0.00 /",
			    "11-39 w=390.42 x=0.00 /",
			    "40-40 w=0.00 x= /",
			    "41-60 w=285.98 x=0.00 /",
			    "61-61 w=0.00 x= /",
			  ],
			  "japanese-32-left": [
			    "0-25 w=796.80 x=0.00",
			    "25-50 w=800.00 x=0.00",
			    "50-56 w=188.80 x=0.00 /",
			  ],
			  "japanese-40-right": [
			    "0-17 w=676.00 x=24.00",
			    "17-31 w=556.00 x=144.00 /",
			  ],
			  "japanese-48-center": [
			    "0-18 w=864.00 x=18.00",
			    "18-28 w=475.20 x=212.40 /",
			  ],
			  "japanese-letterspacing-36": [
			    "0-19 w=758.92 x=0.00",
			    "19-29 w=400.00 x=0.00 /",
			  ],
			  "kerning-72": [
			    "0-25 w=951.71 x=0.00",
			    "26-37 w=518.31 x=0.00 /",
			  ],
			  "latin-24-left": [
			    "0-54 w=635.25 x=0.00",
			    "55-108 w=614.94 x=0.00",
			    "109-162 w=613.08 x=0.00",
			    "163-195 w=358.39 x=0.00 /",
			  ],
			  "latin-28-justify": [
			    "0-51 w=662.55 x=0.00,113.87,126.43,176.00,188.56,294.80,307.36,349.40,361.96,415.04,427.60,507.84,520.40,547.55,560.10,624.98,637.53",
			    "51-104 w=651.89 x=0.00,91.62,104.30,150.73,163.42,221.71,234.40,264.85,277.53,350.42,363.10,432.46,445.15,487.19,499.88,546.32,559.00,605.43,618.12,645.27,657.96",
			    "105-141 w=461.49 x=0.00 /",
			  ],
			  "latin-32-right": [
			    "0-43 w=648.80 x=111.20",
			    "44-91 w=669.94 x=90.06 /",
			  ],
			  "latin-36-center": [
			    "0-53 w=895.57 x=2.21",
			    "54-90 w=566.93 x=166.54 /",
			  ],
			  "latin-bold-48-left": [
			    "0-41 w=982.64 x=0.00",
			    "42-62 w=468.52 x=0.00 /",
			  ],
			  "letterspacing-tight-64": [
			    "0-37 w=1038.38 x=0.00 /",
			  ],
			  "letterspacing-wide-40": [
			    "0-29 w=880.74 x=0.00",
			    "30-61 w=965.86 x=0.00 /",
			  ],
			  "long-word-48": [
			    "0-15 w=398.46 x=0.00",
			    "15-33 w=405.38 x=0.00",
			    "33-45 w=299.25 x=0.00",
			    "46-53 w=184.55 x=0.00 /",
			  ],
			  "mixed-ja-latin-36": [
			    "0-31 w=870.33 x=0.00,223.96,474.52,548.10,584.10,654.33",
			    "31-58 w=698.81 x=0.00,68.40,253.46,289.46,378.41 /",
			  ],
			  "mixed-ja-latin-justify-28": [
			    "0-41 w=633.16 x=0.00,59.81,68.37,96.37,104.93,168.49,177.05,242.06,250.62,284.49,293.05,321.05,329.61,413.61,422.16,478.16,486.72,514.72,523.28,603.44,612.00",
			    "41-73 w=597.44 x=0.00,28.00,41.20,97.20,110.39,166.39,179.59,207.59,220.78,276.78,289.98,317.98,331.17,468.37,481.57,545.61,558.80",
			    "74-101 w=398.99 x=0.00,57.29,141.29 /",
			  ],
			  "mixed-sizes": [
			    "0-55 w=952.21 x=0.00,490.45,807.42,825.64,942.99",
			    "56-93 w=666.16 x=0.00,65.47,369.15 /",
			  ],
			  "mixed-weights-36": [
			    "0-50 w=872.03 x=13.98,211.75,221.88,347.58,431.36,508.58,633.23,700.85,710.97,780.74",
			    "51-98 w=830.95 x=34.52,100.76,203.63,345.39,455.08,529.38,682.65,766.74 /",
			  ],
			  "punctuation-40": [
			    "0-51 w=998.57 x=0.00",
			    "52-66 w=254.90 x=0.00 /",
			  ],
			}
		`);
	});
});

describe('S5 line isolation: per-band ink is the ink of that line alone', () => {
	it('drawn alone, every line keeps its ink inside its own line box, with 1 px of vertical slack', async () => {
		// The parity check assigns rows to line boxes. A line whose ink (descenders, ascenders) reaches
		// another line's box, or would after a 1 px vertical offset between the rasters, makes that
		// box's extents partly another line's: then a line is never really compared.
		const leaks: string[] = [];
		let measured = 0;
		for (const fixture of TEXT_PARITY_FIXTURES) {
			const layout = layoutOf(fixture);
			const bands = lineBands(layout, PARITY_ORIGIN.y);
			for (const [index, line] of layout.lines.entries()) {
				const alone = await svgFixture(fixture, { ...layout, lines: [line] });
				const ink = lineInkBoxes(alone, [{ top: 0, bottom: PARITY_CANVAS.height }])[0] ?? null;
				if (!ink) continue;
				measured++;
				const band = bands[index] as RowBand;
				if (ink.top - 0.5 < band.top || ink.bottom + 1.5 >= band.bottom) {
					leaks.push(`${fixture.id} line ${index}: ink rows ${ink.top}..${ink.bottom}, box ${roundTo(band.top)}..${roundTo(band.bottom)}`);
				}
			}
		}
		expect(measured).toBe(TEXT_PARITY_FIXTURES.reduce((sum, fixture) => sum + layoutOf(fixture).lines.filter((line) => line.runs.some((run) => /\S/u.test(run.text))).length, 0));
		expect(leaks).toEqual([]);
	}, 60_000);
});

describe('S5 raster parity: renderer vs SVG of the same layout', () => {
	for (const fixture of TEXT_PARITY_FIXTURES) {
		const known = KNOWN_DRIFT[fixture.id];
		const test = known ? it.fails : it;
		test(`${fixture.id}: ${fixture.description}${known ? ` (known gap: ${known})` : ''}`, async () => {
			const { drift, visibleLines } = await measureParity(fixture, measurer, renderer);
			drifts.set(fixture.id, drift);
			expect(drift.inkLines, 'lines with ink (renderer, SVG)').toEqual([visibleLines, visibleLines]);
			expect(drift.sameLines).toBe(true);
			expect(drift.maxLeft, 'max left-edge drift, px').toBeLessThanOrEqual(MAX_INK_DRIFT_PX);
			expect(drift.maxRight, 'max right-edge drift, px').toBeLessThanOrEqual(MAX_INK_DRIFT_PX);
		});
	}
});

describe("S5 proposed fix: fontKerning 'normal' for canvas text", () => {
	it('closes every known gap: all 20 fixtures within 1 px when canvas text kerns like SVG', async () => {
		const results = await withNormalKerning(async () => {
			const kerned = createCanvasMeasurer();
			const target = await parityRenderer(kerned);
			try {
				const out: Record<string, string> = {};
				for (const fixture of TEXT_PARITY_FIXTURES) {
					const { drift, visibleLines } = await measureParity(fixture, kerned, target);
					const ok = drift.sameLines && drift.inkLines[0] === visibleLines && drift.inkLines[1] === visibleLines && drift.maxHorizontal <= MAX_INK_DRIFT_PX;
					out[fixture.id] = `${ok ? 'ok' : 'FAIL'} left ${drift.maxLeft} right ${drift.maxRight}`;
				}
				return out;
			} finally {
				target.destroy();
			}
		});
		console.log(`S5 ink drift with fontKerning 'normal':\n${Object.entries(results).map(([id, row]) => `${id}: ${row}`).join('\n')}`);
		expect(Object.entries(results).filter(([, row]) => !row.startsWith('ok'))).toEqual([]);
		// The patch is gone afterwards: the prototype methods are the originals again, and a fresh
		// measurer (the shared one answers from its cache) is back to the partial 'auto' kerning.
		const current = textContextMethods();
		textMethodsBefore.forEach((method, index) => expect(current[index], TEXT_METHOD_NAMES[index]).toBe(method));
		expect(roundTo(layoutOf(kerningFixture, createCanvasMeasurer()).lines[0]?.width ?? 0)).toBe('951.71');
	}, 60_000);

	it('a measurer that already measured a text cannot see a later kerning patch, so the restore check needs a fresh one', () => {
		const warm = createCanvasMeasurer();
		expect(roundTo(layoutOf(kerningFixture, warm).lines[0]?.width ?? 0)).toBe('951.71');
		const original = OffscreenCanvasRenderingContext2D.prototype.measureText;
		// Simulates a restore that failed: the measurer's OffscreenCanvas context stays forced to 'normal'.
		Object.defineProperty(OffscreenCanvasRenderingContext2D.prototype, 'measureText', {
			configurable: true,
			writable: true,
			value: function (this: OffscreenCanvasRenderingContext2D, text: string): TextMetrics {
				this.fontKerning = 'normal';
				return original.call(this, text);
			}
		});
		try {
			expect(roundTo(layoutOf(kerningFixture, warm).lines[0]?.width ?? 0)).toBe('951.71');
			expect(roundTo(layoutOf(kerningFixture, createCanvasMeasurer()).lines[0]?.width ?? 0)).toBe('945.07');
		} finally {
			Object.defineProperty(OffscreenCanvasRenderingContext2D.prototype, 'measureText', { configurable: true, writable: true, value: original });
		}
		expect(OffscreenCanvasRenderingContext2D.prototype.measureText).toBe(original);
		expect(roundTo(layoutOf(kerningFixture, createCanvasMeasurer()).lines[0]?.width ?? 0)).toBe('951.71');
	});
});
