// CF-207 text parity: text nodes drawn by the Pixi renderer and from toSVG's output (embedded
// fonts, `<text>` per run; and glyph outlines with `textAsPaths`), with the repo's test fonts
// (fontsource Inter latin 400/700 and Noto Sans JP japanese 400, WOFF), registered as FontFaces
// for Pixi and embedded as data: @font-face rules in the SVG.
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
import interRegularUrl from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
import notoJapaneseUrl from '@fontsource/noto-sans-jp/files/noto-sans-jp-japanese-400-normal.woff?url';
import { encodeBase64, type CFDocument, type TextMeasurer, type TextNode } from '@canvasforge/core';
import { createCanvasMeasurer, type Renderer } from '@canvasforge/renderer-pixi';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOpenTypeMeasurer, toSVGDetailed, type FontFileInput, type SvgFontFace } from '../src/index.js';
import { doc, layer, scene, textNode } from './fixtures.js';
import { differingFraction, inkFraction, parityRenderer, rasterSvg, renderPixi, ssim } from './parity-harness.js';

const INTER_LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const FONTS = [
	{ family: 'Inter', weight: 400, url: interRegularUrl, unicodeRange: INTER_LATIN },
	{ family: 'Inter', weight: 700, url: interBoldUrl, unicodeRange: INTER_LATIN },
	{ family: 'Noto Sans JP', weight: 400, url: notoJapaneseUrl }
] as const;

/**
 * Text antialiasing differs between canvas text (Pixi draws each run into a texture at 1x and
 * samples it at a fractional x) and SVG text, and Chromium's canvas kerns a little less than SVG
 * (docs/spikes/s5-text-parity.md): text gets a lower SSIM bar than vector scenes.
 */
const MIN_TEXT_SSIM = 0.93;
const MAX_TEXT_DIFFERING = 0.06;

declare const __CF_PLATFORM__: string;

/**
 * Glyph outlines against the renderer's canvas text. Both are placed from one OpenType layout, but
 * inside each run the canvas places glyphs with the browser's own advances, and Linux headless
 * Chromium rounds every advance to a whole pixel (docs/spikes/s5-text-parity.md, "Cross-platform
 * finding"): the canvas run drifts from the exact outlines by up to about a pixel per glyph. On
 * macOS, which keeps fractional advances, the text bar applies; on Linux the bar is looser.
 * Measured on Linux CI: Japanese 0.987-0.995 (full-width glyphs are whole pixels already), Latin
 * 0.761 (justify, long runs) to 0.957, at most 11.6 % of pixels differing.
 */
const LINUX = __CF_PLATFORM__ === 'linux';
const MIN_PATHS_SSIM = LINUX ? 0.75 : MIN_TEXT_SSIM;
const MAX_PATHS_DIFFERING = LINUX ? 0.15 : MAX_TEXT_DIFFERING;

const faces: FontFace[] = [];
const embedded: SvgFontFace[] = [];
const files: FontFileInput[] = [];
const metrics: string[] = [];
let canvasMeasurer: TextMeasurer;
let canvasRenderer: Renderer;

beforeAll(async () => {
	for (const font of FONTS) {
		const bytes = new Uint8Array(await (await fetch(font.url)).arrayBuffer());
		const face = new FontFace(font.family, bytes, { weight: String(font.weight), style: 'normal', ...('unicodeRange' in font ? { unicodeRange: font.unicodeRange } : {}) });
		await face.load();
		document.fonts.add(face);
		faces.push(face);
		embedded.push({
			family: font.family,
			weight: font.weight,
			src: `data:font/woff;base64,${encodeBase64(bytes)}`,
			format: 'woff',
			...('unicodeRange' in font ? { unicodeRange: font.unicodeRange } : {})
		});
		files.push({ family: font.family, weight: font.weight, style: 'normal', bytes });
	}
	await document.fonts.ready;
	canvasMeasurer = createCanvasMeasurer();
	canvasRenderer = await parityRenderer(400, 240, canvasMeasurer);
}, 60_000);

afterAll(() => {
	canvasRenderer?.destroy();
	for (const face of faces) document.fonts.delete(face);
	if (metrics.length > 0) console.log(`toSVG text parity (SSIM, differing fraction):\n${metrics.join('\n')}`);
});

const LATIN = 'CanvasForge lays out every paragraph once and hands the same lines to every target.';

function textDoc(nodes: TextNode[]): CFDocument {
	return doc([scene('s1', [layer('l', nodes)])], { width: 400, height: 240 });
}

const TEXT_FIXTURES: readonly { id: string; doc: CFDocument; localMs?: number }[] = [
	{
		id: 'latin-left',
		doc: textDoc([textNode('t', LATIN, { fontSize: 24 }, { width: 360 }, { x: 20, y: 16 })])
	},
	{
		id: 'latin-center-runs',
		doc: textDoc([
			textNode(
				't',
				'Bold, underlined and highlighted runs, centred.',
				{ fontSize: 26 },
				{
					width: 360,
					paragraph: { align: 'center', lineHeight: 1.3 },
					runs: [
						{ start: 0, end: 4, style: { fontWeight: 700 } },
						{ start: 6, end: 16, style: { underline: true, fill: '#1d4ed8' } },
						{ start: 21, end: 32, style: { background: '#fde047' } }
					]
				},
				{ x: 20, y: 30 }
			)
		])
	},
	{
		id: 'latin-right-strike-spacing',
		doc: textDoc([
			textNode('t', 'Right aligned, struck and spaced out.', { fontSize: 28, letterSpacing: 2 }, { width: 360, paragraph: { align: 'right', lineHeight: 1.2 }, runs: [{ start: 15, end: 21, style: { strike: true } }] }, { x: 20, y: 40 })
		])
	},
	{
		id: 'latin-justify',
		doc: textDoc([textNode('t', `${LATIN} ${LATIN}`, { fontSize: 22 }, { width: 360, paragraph: { align: 'justify', lineHeight: 1.25 } }, { x: 20, y: 16 })])
	},
	{
		id: 'japanese',
		doc: textDoc([textNode('t', '日本語の段落も同じ行で折り返します。句読点は行頭に来ません。', { fontFamily: 'Noto Sans JP', fontSize: 28 }, { width: 340 }, { x: 30, y: 30 })])
	},
	{
		id: 'mixed-runs',
		doc: textDoc([
			textNode(
				't',
				'CanvasForge で SVG を書き出す',
				{ fontFamily: 'Noto Sans JP', fontSize: 30 },
				{
					width: 360,
					paragraph: { align: 'left', lineHeight: 1.3 },
					runs: [
						{ start: 0, end: 12, style: { fontFamily: 'Inter', fontWeight: 700 } },
						{ start: 13, end: 17, style: { fontFamily: 'Inter', fill: '#dc2626' } }
					]
				},
				{ x: 20, y: 40, rotation: 8 }
			)
		])
	},
	{
		// Tabs draw as spaces in canvas text; italic is synthesised (only upright faces are loaded).
		id: 'tabs-synthetic-italic',
		doc: textDoc([textNode('t', 'Tab\tseparated\tand slanted words', { fontSize: 30, italic: true }, { width: 360 }, { x: 20, y: 40 })])
	},
	{
		// Bold Japanese with only a 400 face: the browser emboldens it.
		id: 'synthetic-bold-japanese',
		doc: textDoc([textNode('t', '太字の日本語', { fontFamily: 'Noto Sans JP', fontSize: 40, fontWeight: 700 }, { width: 360 }, { x: 30, y: 50 })])
	},
	{
		id: 'typewriter',
		localMs: 600,
		doc: textDoc([textNode('t', LATIN, { fontSize: 24 }, { width: 360, effects: [{ phase: 'in', preset: 'typewriter', durationMs: 1200 }] }, { x: 20, y: 16 })])
	}
];

async function compareText(id: string, document: CFDocument, localMs: number, measurer: TextMeasurer, renderer: Renderer, textAsPaths: boolean): Promise<{ ssim: number; differing: number }> {
	const { svg, warnings } = await toSVGDetailed(document, 's1', { localMs, measurer, textAsPaths, fontFaces: textAsPaths ? [] : embedded });
	expect(warnings).toEqual([]);
	const pixi = await renderPixi(renderer, document, 's1', localMs);
	const raster = await rasterSvg(svg, document.width, document.height);
	const result = { ssim: ssim(pixi, raster), differing: differingFraction(pixi, raster, 48) };
	// Guard against comparing two empty pictures.
	expect(inkFraction(raster, [255, 255, 255]), id).toBeGreaterThan(0.005);
	expect(inkFraction(pixi, [255, 255, 255]), id).toBeGreaterThan(0.005);
	metrics.push(`${textAsPaths ? 'paths ' : ''}${id}: ${result.ssim.toFixed(4)} ${(result.differing * 100).toFixed(2)} %`);
	return result;
}

describe('toSVG text vs Pixi renderer', () => {
	for (const fixture of TEXT_FIXTURES) {
		it(`${fixture.id} (<text>, canvas measurer)`, async () => {
			const result = await compareText(fixture.id, fixture.doc, fixture.localMs ?? 0, canvasMeasurer, canvasRenderer, false);
			expect(result.ssim).toBeGreaterThanOrEqual(MIN_TEXT_SSIM);
			expect(result.differing).toBeLessThanOrEqual(MAX_TEXT_DIFFERING);
		});
	}

	it('textAsPaths with the OpenType measurer (renderer laid out with the same measurer)', async () => {
		const measurer = createOpenTypeMeasurer(files, { fallbackFamilies: ['Noto Sans JP'] });
		const renderer = await parityRenderer(400, 240, measurer);
		try {
			// Measure every fixture first, so a failure reports all of them (the numbers are logged).
			const results: { id: string; ssim: number; differing: number }[] = [];
			for (const fixture of TEXT_FIXTURES) results.push({ id: fixture.id, ...(await compareText(fixture.id, fixture.doc, fixture.localMs ?? 0, measurer, renderer, true)) });
			for (const result of results) {
				expect(result.ssim, result.id).toBeGreaterThanOrEqual(MIN_PATHS_SSIM);
				expect(result.differing, result.id).toBeLessThanOrEqual(MAX_PATHS_DIFFERING);
			}
		} finally {
			renderer.destroy();
		}
	}, 20_000);
});
