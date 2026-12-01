import type { TextStyle } from '../types.js';

/**
 * Metrics of a piece of text in one style. All values are canvas pixels.
 */
export interface TextMetrics {
	/** Advance width of the text, WITHOUT `letterSpacing` (the layout adds it per grapheme). */
	width: number;
	/** Distance from the baseline up to the top of the font box (positive). */
	ascent: number;
	/** Distance from the baseline down to the bottom of the font box (positive). */
	descent: number;
}

/**
 * Measures text for the shared layout (plan decision D7). Implementations must
 * be deterministic: the same `(text, style)` must always return the same
 * metrics, on every machine that renders the document, so line breaks never
 * differ between the editor, the preview and the exporters.
 */
export interface TextMeasurer {
	/**
	 * Measure `text` in `style`. `text` never contains a newline and never splits
	 * a grapheme cluster when called by `layoutText`. Must return `width: 0` for
	 * the empty string while still reporting the style's ascent and descent.
	 *
	 * Widths need not be additive or grow with the text (kerning, ligatures and
	 * contextual shaping may make `measure(a + b)` narrower than `measure(a)`), but
	 * appending text must never take away more than half: `measure(a + b).width >=
	 * measure(a).width / 2`. Every real font engine satisfies this, since shaping
	 * only changes the glyphs around the junction; `layoutText` relies on it to
	 * break long runs without break opportunities in linear time.
	 */
	measure(text: string, style: TextStyle): TextMetrics;
}

/** Options of {@link createFixedMeasurer}. Every value is a multiple of `fontSize` (em). */
export interface FixedMeasurerOptions {
	/** Advance of a narrow grapheme (Latin, digits, punctuation, spaces...). Default `0.5`. */
	charEm?: number;
	/** Advance of a wide grapheme (CJK, fullwidth forms, emoji presentation). Default `1`. */
	wideEm?: number;
	/** Ascent. Default `0.8`. */
	ascentEm?: number;
	/** Descent. Default `0.2`. */
	descentEm?: number;
}

const graphemeSegmenter: Intl.Segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });

/**
 * Split `text` into extended grapheme clusters (UAX #29) using `Intl.Segmenter`.
 * Internal helper shared by the text module; not part of the package API.
 */
export function splitGraphemes(text: string): string[] {
	const out: string[] = [];
	for (const segment of graphemeSegmenter.segment(text)) out.push(segment.segment);
	return out;
}

/**
 * UTF-16 offsets of every grapheme cluster boundary of `text`, sorted, always
 * including `0` and `text.length` (so `''` yields `[0]`). Internal helper.
 */
export function graphemeBoundaries(text: string): number[] {
	const out: number[] = [];
	for (const segment of graphemeSegmenter.segment(text)) out.push(segment.index);
	out.push(text.length);
	return out;
}

/**
 * Number of extended grapheme clusters (user-perceived characters) in `text`.
 * `'👨‍👩‍👧'` and `'é'` count as 1, `'\r\n'` counts as 1, `''` is 0.
 */
export function graphemeCount(text: string): number {
	if (text.length === 0) return 0;
	let count = 0;
	for (const _segment of graphemeSegmenter.segment(text)) count++;
	return count;
}

const EMOJI_PRESENTATION = /\p{Emoji_Presentation}/u;
const EMOJI = /\p{Emoji}/u;

/**
 * Whether a grapheme cluster is drawn at full (double) width: East Asian Wide
 * or Fullwidth code points (CJK radicals and ideographs, Hiragana, Katakana,
 * Hangul syllables, CJK symbols and punctuation U+3000-303F, fullwidth forms
 * U+FF00-FF60 and U+FFE0-FFE6) and emoji shown in emoji presentation
 * (Emoji_Presentation, or any emoji followed by VS16 U+FE0F, e.g. keycaps).
 * A cluster that contains VS15 U+FE0E (text presentation) is narrow.
 * The decision uses the first code point of the cluster except for emoji.
 * Internal helper.
 */
export function isWideGrapheme(grapheme: string): boolean {
	const cp = grapheme.codePointAt(0);
	if (cp === undefined) return false;
	if (
		(cp >= 0x1100 && cp <= 0x115f) || // Hangul Jamo leading consonants (wide)
		(cp >= 0x2e80 && cp <= 0x2fdf) || // CJK radicals, Kangxi radicals
		(cp >= 0x3000 && cp <= 0x303f) || // CJK symbols and punctuation
		(cp >= 0x3040 && cp <= 0x30ff) || // Hiragana, Katakana
		(cp >= 0x3100 && cp <= 0x31ff) || // Bopomofo, Hangul compatibility jamo, Katakana ext.
		(cp >= 0x3400 && cp <= 0x4dbf) || // CJK Ext. A
		(cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified Ideographs
		(cp >= 0xac00 && cp <= 0xd7a3) || // Hangul syllables
		(cp >= 0xf900 && cp <= 0xfaff) || // CJK compatibility ideographs
		(cp >= 0xff00 && cp <= 0xff60) || // Fullwidth forms
		(cp >= 0xffe0 && cp <= 0xffe6) || // Fullwidth signs
		(cp >= 0x20000 && cp <= 0x3fffd) // CJK Ext. B and later
	) {
		return true;
	}
	// VS15 (U+FE0E) forces text presentation: narrow, even for Emoji_Presentation.
	if (grapheme.includes('\uFE0E')) return false;
	if (EMOJI_PRESENTATION.test(grapheme)) return true;
	return grapheme.includes('️') && EMOJI.test(grapheme);
}

/**
 * A font-free, fully deterministic measurer: every grapheme cluster advances
 * `fontSize * charEm`, or `fontSize * wideEm` when it is wide (see
 * {@link isWideGrapheme}). Ascent and descent are `fontSize * ascentEm` and
 * `fontSize * descentEm`. Weight, italic and family do not change anything.
 *
 * The width is the sum, over the graphemes in order, of
 * `fontSize * (wide ? wideEm : charEm)` (fontSize 10 with the defaults: 5 px
 * per Latin grapheme, 10 px per CJK grapheme). Used by tests and by hosts
 * that render without real fonts (e.g. server-side layout previews).
 */
export function createFixedMeasurer(options: FixedMeasurerOptions = {}): TextMeasurer {
	const charEm = options.charEm ?? 0.5;
	const wideEm = options.wideEm ?? 1;
	const ascentEm = options.ascentEm ?? 0.8;
	const descentEm = options.descentEm ?? 0.2;
	return {
		measure(text: string, style: TextStyle): TextMetrics {
			const size = style.fontSize;
			let width = 0;
			for (const segment of graphemeSegmenter.segment(text)) {
				width += size * (isWideGrapheme(segment.segment) ? wideEm : charEm);
			}
			return {
				width,
				ascent: size * ascentEm,
				descent: size * descentEm
			};
		}
	};
}
