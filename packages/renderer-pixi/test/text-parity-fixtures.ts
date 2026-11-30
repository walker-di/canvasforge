// Spike S5 (text parity) fixtures and the pure helpers the parity test uses:
// layout summaries for snapshots, an SVG drawing of a layout, and per-line ink extents.
import type { ParagraphStyle, TextLayout, TextRun, TextStyle } from '@canvasforge/core';
import { sanitizeFontFamily } from '../src/index.js';
import type { PixelData } from '../src/index.js';

/** Raster size of one fixture, px (both the renderer canvas and the SVG canvas). */
export const PARITY_CANVAS: { readonly width: number; readonly height: number } = { width: 1200, height: 400 };

/** Top-left corner of every fixture's text box on the canvas, px. Leaves room for glyphs that overhang the box. */
export const PARITY_ORIGIN: { readonly x: number; readonly y: number } = { x: 40, y: 24 };

/** A pixel is ink when its alpha is strictly greater than this (0-255). */
export const INK_ALPHA_THRESHOLD = 32;

/** Plan S5 pass criterion: maximum horizontal ink drift per line edge, px at 1080p-like sizes. */
export const MAX_INK_DRIFT_PX = 1;

/** Family name the Inter faces (400, 700; latin subset) are registered under. */
export const INTER = 'Inter';

/** Family name the Noto Sans JP face (400; `japanese` subset) is registered under. */
export const NOTO_JP = 'Noto Sans JP';

/**
 * Unicode range of the fontsource `inter-latin-*` files, copied from
 * `@fontsource/inter/index.css`. Registering the faces with it keeps
 * characters outside the subset on the fallback font, as in a page that
 * loads the fontsource CSS.
 */
export const INTER_LATIN_UNICODE_RANGE =
	'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';

/** One S5 paragraph: the text fields of a `TextNode` plus an id and why it is there. */
export interface TextParityFixture {
	/** Stable kebab-case id (snapshot key, test name). */
	id: string;
	/** What the fixture exercises. */
	description: string;
	text: string;
	runs: TextRun[];
	base: TextStyle;
	paragraph: ParagraphStyle;
	/** Text box width, px. */
	width: number;
}

/** A white Inter style of `fontSize` px and `fontWeight`; `extra` overrides any field. */
export function interStyle(fontSize: number, fontWeight: 400 | 700 = 400, extra: Partial<TextStyle> = {}): TextStyle {
	return { fontFamily: INTER, fontSize, fontWeight, italic: false, fill: '#ffffff', letterSpacing: 0, ...extra };
}

/** A white Noto Sans JP 400 style of `fontSize` px; `extra` overrides any field. */
export function notoStyle(fontSize: number, extra: Partial<TextStyle> = {}): TextStyle {
	return { fontFamily: NOTO_JP, fontSize, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0, ...extra };
}

/**
 * One run per match of `pattern` in `text`, in order, each with `style`.
 * `pattern` must have the `g` flag (throws otherwise, since a non-global
 * pattern would loop forever); empty matches are skipped. Offsets are UTF-16.
 */
export function styleMatches(text: string, pattern: RegExp, style: Partial<TextStyle>): TextRun[] {
	if (!pattern.global) throw new Error('styleMatches: pattern needs the g flag');
	const runs: TextRun[] = [];
	for (const match of text.matchAll(pattern)) {
		if (match[0].length === 0) continue;
		runs.push({ start: match.index, end: match.index + match[0].length, style: { ...style } });
	}
	return runs;
}

/** Runs of Latin letters, digits and the punctuation/spaces between them (for Japanese text with Latin words). */
const LATIN_PIECES = /[A-Za-z0-9][A-Za-z0-9. ]*[A-Za-z0-9]|[A-Za-z0-9]/gu;
/** Runs of Japanese script (kanji, kana, prolonged mark, CJK punctuation and brackets). */
const JAPANESE_PIECES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。「」]+/gu;

const mixedJaLatin = 'CanvasForgeで動画を作り、SVGとPDFに書き出します。Version 1.0は2026年に公開予定です。';
const mixedJustify = 'Inter と Noto Sans JP を 混ぜた 段落 は justify でも 同じ 隙間 の 配分 に なります。 Latin words and 日本語 share one line box.';
const mixedSizes = 'Mixed sizes share one baseline: BIG words, small print, and medium bold in a single line box.';
const mixedWeights = 'Alternating regular and bold words test that every run starts exactly where the previous one ends.';

/**
 * The 20 S5 paragraphs: Latin (Inter 400/700), Japanese (Noto Sans JP 400)
 * and mixed runs; left, center, right and justify; positive and negative
 * letter spacing; hard breaks (including an empty line and a trailing
 * newline); a word longer than the box; kerning pairs; 24-96 px sizes so the
 * glyphs resemble 1080p use. Noto runs only hold Japanese characters (the
 * `japanese` subset has no Latin glyphs); every space sits in an Inter run.
 * Every fixture fits {@link PARITY_CANVAS} at {@link PARITY_ORIGIN}.
 */
export const TEXT_PARITY_FIXTURES: readonly TextParityFixture[] = [
	{
		id: 'latin-24-left',
		description: 'Inter 400 24 px body copy, left aligned, many soft breaks',
		text: 'CanvasForge lays out every paragraph once, in the core package, and hands the same lines to the preview, the exporters and the render server. Nothing wraps twice, so nothing can wrap differently.',
		runs: [],
		base: interStyle(24),
		paragraph: { align: 'left', lineHeight: 1.4 },
		width: 640
	},
	{
		id: 'latin-bold-48-left',
		description: 'Inter 700 48 px headline, left aligned',
		text: 'Bold headlines break at the same words in every single output.',
		runs: [],
		base: interStyle(48, 700),
		// 1.25, like every Inter fixture with large glyphs: see the line-isolation guard and kerning-72.
		paragraph: { align: 'left', lineHeight: 1.25 },
		width: 1000
	},
	{
		id: 'latin-36-center',
		description: 'Inter 400 36 px, centered (fractional line starts)',
		text: 'Centred captions keep their balance: each line starts at half of the space it leaves free.',
		runs: [],
		base: interStyle(36),
		paragraph: { align: 'center', lineHeight: 1.3 },
		width: 900
	},
	{
		id: 'latin-32-right',
		description: 'Inter 400 32 px, right aligned',
		text: 'Right aligned credits end on the same pixel column, line after line, whatever their length.',
		runs: [],
		base: interStyle(32),
		paragraph: { align: 'right', lineHeight: 1.35 },
		width: 760
	},
	{
		id: 'latin-28-justify',
		description: 'Inter 400 28 px, justified (widened gap runs), last line flush left',
		text: 'Justified text spreads the free space of each soft-broken line over its gaps, while the last line of the paragraph stays flush left as usual.',
		runs: [],
		base: interStyle(28),
		paragraph: { align: 'justify', lineHeight: 1.4 },
		width: 700
	},
	{
		id: 'letterspacing-wide-40',
		description: 'Inter 700 40 px uppercase with +6 px letter spacing',
		text: 'TRACKED UPPERCASE TITLES NEED EXTRA ROOM BETWEEN EVERY LETTER',
		runs: [],
		base: interStyle(40, 700, { letterSpacing: 6 }),
		paragraph: { align: 'left', lineHeight: 1.3 },
		width: 1000
	},
	{
		id: 'letterspacing-tight-64',
		description: 'Inter 700 64 px with -2 px letter spacing',
		text: 'Tight display tracking for large type',
		runs: [],
		base: interStyle(64, 700, { letterSpacing: -2 }),
		// 1.25: at 1.15 the descenders end 0.6 px above the box bottom, so 1 px lower ink would be ignored.
		paragraph: { align: 'left', lineHeight: 1.25 },
		width: 1100
	},
	{
		id: 'hard-breaks-32',
		description: 'Hard breaks: \\n, an empty line and a trailing newline (final empty line)',
		text: 'First line\nSecond line, a little longer\n\nAfter an empty line\n',
		runs: [],
		base: interStyle(32),
		paragraph: { align: 'left', lineHeight: 1.3 },
		width: 1000
	},
	{
		id: 'long-word-48',
		description: 'A word wider than the box, broken at grapheme boundaries',
		text: 'Pneumonoultramicroscopicsilicovolcanoconiosis appears',
		runs: [],
		base: interStyle(48),
		paragraph: { align: 'left', lineHeight: 1.2 },
		width: 420
	},
	{
		id: 'display-96',
		description: 'Inter 700 96 px display type, break after a hyphen',
		text: 'Ninety-six pixel display type',
		runs: [],
		base: interStyle(96, 700),
		// 1.25: at 1.1 the descenders of line 1 (y, p) reach line 2's box and set its right edge,
		// so line 2 ("type") was never compared.
		paragraph: { align: 'left', lineHeight: 1.25 },
		width: 1100
	},
	{
		id: 'kerning-72',
		description: 'Inter 700 72 px kerning pairs (AV, AW, To, Ty, Yo, P.)',
		text: 'AWAY TO VAULT. Ty, Yo, P. AVATAR WAVE',
		runs: [],
		base: interStyle(72, 700),
		// 1.25 keeps the descenders of "Ty, Yo," inside their own line box (Inter's font box is 1.21 em),
		// so a 1 px vertical offset cannot move ink into the next line's band.
		paragraph: { align: 'left', lineHeight: 1.25 },
		width: 1100
	},
	{
		id: 'mixed-sizes',
		description: 'Runs of 64, 24 and 48 px (bold) on a 32 px base: shared baseline, max line height',
		text: mixedSizes,
		runs: [
			...styleMatches(mixedSizes, /BIG words/gu, { fontSize: 64, fontWeight: 700 }),
			...styleMatches(mixedSizes, /small print/gu, { fontSize: 24 }),
			...styleMatches(mixedSizes, /medium bold/gu, { fontSize: 48, fontWeight: 700 })
		],
		base: interStyle(32),
		paragraph: { align: 'left', lineHeight: 1.2 },
		width: 1000
	},
	{
		id: 'mixed-weights-36',
		description: 'Alternating Inter 400 / 700 words at 36 px, centered',
		text: mixedWeights,
		runs: styleMatches(mixedWeights, /(?<=^|\s)(?:regular|bold|that|starts|where|previous|ends\.|Alternating|test)(?=\s|$)/gu, { fontWeight: 700 }),
		base: interStyle(36),
		paragraph: { align: 'center', lineHeight: 1.3 },
		width: 900
	},
	{
		id: 'punctuation-40',
		description: 'Digits, currency, em dashes, curly quotes and brackets',
		text: 'Price: $1,299.00 \u2014 50% off (today only!) \u2014 \u201cquoted\u201d & \u2018single\u2019 #42',
		runs: [],
		base: interStyle(40),
		paragraph: { align: 'left', lineHeight: 1.3 },
		width: 1000
	},
	{
		id: 'japanese-32-left',
		description: 'Noto Sans JP 32 px, left aligned, CJK breaks with kinsoku (、。 never start a line)',
		text: '日本語の段落も同じ行分割で描画されます。句読点は行頭に来ないように処理し、長い文章でも幅に合わせて折り返します。',
		runs: [],
		base: notoStyle(32),
		paragraph: { align: 'left', lineHeight: 1.5 },
		width: 800
	},
	{
		id: 'japanese-48-center',
		description: 'Noto Sans JP 48 px, centered',
		text: '中央揃えの見出しは、どの出力でも同じ位置に表示されます。',
		runs: [],
		base: notoStyle(48),
		paragraph: { align: 'center', lineHeight: 1.4 },
		width: 900
	},
	{
		id: 'japanese-40-right',
		description: 'Noto Sans JP 40 px, right aligned, brackets (「 never ends a line)',
		text: '右揃えのテキストは行末が揃います。「括弧」の扱いも確認します。',
		runs: [],
		base: notoStyle(40),
		paragraph: { align: 'right', lineHeight: 1.4 },
		width: 700
	},
	{
		id: 'japanese-letterspacing-36',
		description: 'Noto Sans JP 36 px with +4 px letter spacing',
		text: '字間を広げた日本語のテキストでも、改行位置は変わりません。',
		runs: [],
		base: notoStyle(36, { letterSpacing: 4 }),
		paragraph: { align: 'left', lineHeight: 1.5 },
		width: 760
	},
	{
		id: 'mixed-ja-latin-36',
		description: 'Noto Sans JP base with Inter runs for Latin words and digits',
		text: mixedJaLatin,
		runs: styleMatches(mixedJaLatin, LATIN_PIECES, { fontFamily: INTER }),
		base: notoStyle(36),
		paragraph: { align: 'left', lineHeight: 1.4 },
		width: 900
	},
	{
		id: 'mixed-ja-latin-justify-28',
		description: 'Inter base with Noto runs for Japanese words, justified on spaces',
		text: mixedJustify,
		runs: styleMatches(mixedJustify, JAPANESE_PIECES, { fontFamily: NOTO_JP, fontWeight: 400 }),
		base: interStyle(28),
		paragraph: { align: 'justify', lineHeight: 1.5 },
		width: 640
	}
];

/**
 * Round to the nearest multiple of `step` (default 0.01 px) and return it as
 * a fixed-point string with as many decimals as `step` has (`0.01` -> 2), so
 * snapshots never show float noise (`0.1 + 0.2` -> `'0.30'`). Halves round
 * away from zero after removing float noise below 1e-9 of a step; `-0` and
 * values that round to zero print without a sign. Non-finite values print as
 * `String(value)` (`'NaN'`, `'Infinity'`).
 */
export function roundTo(value: number, step = 0.01): string {
	if (!Number.isFinite(value)) return String(value);
	const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
	const units = value / step;
	const nudged = units + Math.sign(units) * 1e-9;
	const rounded = Math.sign(nudged) * Math.round(Math.abs(nudged)) * step;
	const text = rounded.toFixed(decimals);
	return /^-0(?:\.0*)?$/u.test(text) ? text.slice(1) : text;
}

/**
 * One line per laid-out line for snapshots:
 * `"<start>-<end> w=<width> x=<run x>,<run x>..."` with widths and run x
 * rounded by {@link roundTo}; a hard-broken line ends with `" /"`. A line
 * without runs prints `x=` with nothing after it.
 */
export function summarizeLayout(layout: TextLayout): string[] {
	return layout.lines.map((line) => {
		const xs = line.runs.map((run) => roundTo(run.x)).join(',');
		return `${line.start}-${line.end} w=${roundTo(line.width)} x=${xs}${line.hardBreak ? ' /' : ''}`;
	});
}

/** Escape `& < > " '` for XML text and attribute values. */
export function escapeXml(value: string): string {
	return value.replace(/[&<>"']/gu, (character) => {
		switch (character) {
			case '&':
				return '&amp;';
			case '<':
				return '&lt;';
			case '>':
				return '&gt;';
			case '"':
				return '&quot;';
			default:
				return '&#39;';
		}
	});
}

/**
 * CSS `font-family` value for a document family, matching what the renderer
 * draws with: the family through `sanitizeFontFamily`, double-quoted (quotes
 * and backslashes escaped), then `, sans-serif`. Not XML-escaped; pass it
 * through {@link escapeXml} for an attribute.
 */
export function cssFamilyList(family: string): string {
	return `"${sanitizeFontFamily(family).replace(/["\\]/gu, (character) => `\\${character}`)}", sans-serif`;
}

/** One `@font-face` of the SVG's embedded fonts. */
export interface EmbeddedFontFace {
	family: string;
	weight: number;
	style: 'normal' | 'italic';
	/** URL of the font bytes; a `data:` URL, since an SVG image may not load anything else. */
	src: string;
	/** CSS `format()` of the bytes, e.g. `'woff'` or `'woff2'`. */
	format: string;
	/** CSS `unicode-range`; omitted when absent. */
	unicodeRange?: string;
}

/**
 * A CSS `@font-face` rule for `face`, on one line:
 * `@font-face{font-family:"<family>";font-style:<style>;font-weight:<weight>;src:url("<src>") format("<format>")[;unicode-range:<range>]}`.
 * Family and src are double-quoted with quotes and backslashes escaped.
 */
export function fontFaceRule(face: EmbeddedFontFace): string {
	const quote = (value: string): string => `"${value.replace(/["\\]/gu, (character) => `\\${character}`)}"`;
	const range = face.unicodeRange ? `;unicode-range:${face.unicodeRange}` : '';
	return `@font-face{font-family:${quote(sanitizeFontFamily(face.family))};font-style:${face.style};font-weight:${face.weight};src:url(${quote(face.src)}) format(${quote(face.format)})${range}}`;
}

/** Options of {@link layoutToSvg}. */
export interface LayoutSvgOptions {
	/** SVG viewport size, px. */
	width: number;
	height: number;
	/** Position of the text box's top-left corner, px. */
	originX: number;
	originY: number;
	/** Fonts embedded as `@font-face` rules in a `<style>` element (none when empty or omitted). */
	fonts?: readonly EmbeddedFontFace[];
}

/**
 * SVG drawing of a laid-out text: one `<text>` per run with a non-empty
 * text, at `x = originX + run.x` and `y = originY + line.baseline` (SVG text
 * `y` is the alphabetic baseline), with `font-family` from
 * {@link cssFamilyList}, `font-size`, `font-weight`, `font-style`, `fill` and
 * `letter-spacing` (px) from the run style, and `white-space: pre` plus
 * `xml:space="preserve"` so spaces are kept and never collapsed. Run text and
 * attribute values are XML-escaped. Backgrounds and decorations are not
 * drawn (S5 compares glyphs only). The root has `width`/`height` attributes
 * and a matching `viewBox`, so it rasterises 1:1.
 */
export function layoutToSvg(layout: TextLayout, options: LayoutSvgOptions): string {
	const parts: string[] = [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${options.width}" height="${options.height}" viewBox="0 0 ${options.width} ${options.height}">`
	];
	const fonts = options.fonts ?? [];
	if (fonts.length > 0) parts.push(`<style>${escapeXml(fonts.map(fontFaceRule).join(''))}</style>`);
	for (const line of layout.lines) {
		for (const run of line.runs) {
			if (run.text.length === 0) continue;
			const style = run.style;
			const attributes = [
				`x="${options.originX + run.x}"`,
				`y="${options.originY + line.baseline}"`,
				`font-family="${escapeXml(cssFamilyList(style.fontFamily))}"`,
				`font-size="${style.fontSize}"`,
				`font-weight="${style.fontWeight}"`,
				`font-style="${style.italic ? 'italic' : 'normal'}"`,
				`fill="${escapeXml(style.fill)}"`,
				`letter-spacing="${style.letterSpacing}"`,
				'xml:space="preserve"',
				'style="white-space:pre"'
			];
			parts.push(`<text ${attributes.join(' ')}>${escapeXml(run.text)}</text>`);
		}
	}
	parts.push('</svg>');
	return parts.join('');
}

/** A horizontal band of canvas rows, px: `[top, bottom)`. */
export interface RowBand {
	top: number;
	bottom: number;
}

/** Line boxes of `layout` on the canvas, px: `[originY + line.top, originY + line.top + line.height)`. */
export function lineBands(layout: TextLayout, originY: number): RowBand[] {
	return layout.lines.map((line) => ({ top: originY + line.top, bottom: originY + line.top + line.height }));
}

/** Ink extents inside one band, inclusive pixel columns / rows. */
export interface InkBox {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/**
 * Ink extents per band: a pixel is ink when its alpha is greater than
 * `threshold` (default {@link INK_ALPHA_THRESHOLD}). Row `y` belongs to the
 * first band whose `[top, bottom)` contains the row centre `y + 0.5`, so
 * fractional line boxes split rows without overlap; rows outside the canvas
 * are ignored. Returns, per band, the first/last ink column and row
 * (inclusive), or `null` when the band holds no ink.
 */
export function lineInkBoxes(data: PixelData, bands: readonly RowBand[], threshold: number = INK_ALPHA_THRESHOLD): (InkBox | null)[] {
	const boxes: (InkBox | null)[] = bands.map(() => null);
	for (let y = 0; y < data.height; y++) {
		const centre = y + 0.5;
		const index = bands.findIndex((band) => centre >= band.top && centre < band.bottom);
		if (index < 0) continue;
		let left = -1;
		let right = -1;
		const row = y * data.width * 4;
		for (let x = 0; x < data.width; x++) {
			if ((data.pixels[row + x * 4 + 3] as number) > threshold) {
				if (left < 0) left = x;
				right = x;
			}
		}
		if (left < 0) continue;
		const box = boxes[index];
		if (box) {
			box.left = Math.min(box.left, left);
			box.right = Math.max(box.right, right);
			box.bottom = y;
		} else {
			boxes[index] = { left, right, top: y, bottom: y };
		}
	}
	return boxes;
}

/** Per-line difference between two ink measurements of the same layout. */
export interface InkDrift {
	/** Bands with ink in the first / second measurement. */
	inkLines: [number, number];
	/** Whether exactly the same bands hold ink in both. */
	sameLines: boolean;
	/** Max over lines with ink in both of `|left a - left b|`, px (0 when there is none). */
	maxLeft: number;
	/** Max over lines with ink in both of `|right a - right b|`, px (0 when there is none). */
	maxRight: number;
	/** Max over lines with ink in both of the top / bottom row difference, px (informative: the plan bounds horizontal drift). */
	maxVertical: number;
	/** `max(maxLeft, maxRight)`, or `Infinity` when `sameLines` is false. */
	maxHorizontal: number;
}

/**
 * Compare two {@link lineInkBoxes} results of equal length (throws on a
 * length mismatch). Lines where only one side has ink make `sameLines`
 * false and `maxHorizontal` `Infinity`; they do not count in the per-edge
 * maxima.
 */
export function compareInk(a: readonly (InkBox | null)[], b: readonly (InkBox | null)[]): InkDrift {
	if (a.length !== b.length) throw new Error(`compareInk: ${a.length} lines vs ${b.length}`);
	let maxLeft = 0;
	let maxRight = 0;
	let maxVertical = 0;
	let sameLines = true;
	let inkA = 0;
	let inkB = 0;
	a.forEach((boxA, index) => {
		const boxB = b[index] ?? null;
		if (boxA) inkA++;
		if (boxB) inkB++;
		if (!boxA || !boxB) {
			if (boxA !== boxB) sameLines = false;
			return;
		}
		maxLeft = Math.max(maxLeft, Math.abs(boxA.left - boxB.left));
		maxRight = Math.max(maxRight, Math.abs(boxA.right - boxB.right));
		maxVertical = Math.max(maxVertical, Math.abs(boxA.top - boxB.top), Math.abs(boxA.bottom - boxB.bottom));
	});
	return {
		inkLines: [inkA, inkB],
		sameLines,
		maxLeft,
		maxRight,
		maxVertical,
		maxHorizontal: sameLines ? Math.max(maxLeft, maxRight) : Infinity
	};
}
