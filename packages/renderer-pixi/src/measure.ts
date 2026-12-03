import { sanitizeFontFamily, type TextMeasurer, type TextMetrics, type TextStyle } from '@canvasforge/core';
import { fontGeneration } from './fonts.js';

// `sanitizeFontFamily` lives in @canvasforge/core (CF-207: the SVG exporter writes the same family).
export { sanitizeFontFamily } from '@canvasforge/core';

/**
 * CSS `font` shorthand for a document text style:
 * `[italic ]<weight> <size>px "<family>", sans-serif`. The family goes
 * through {@link sanitizeFontFamily}, then quotes and backslashes inside it
 * are escaped. The same sanitised family is what the renderer hands to
 * PixiJS, so measuring and drawing pick the same face.
 */
export function cssFontString(style: Pick<TextStyle, 'fontFamily' | 'fontSize' | 'fontWeight' | 'italic'>): string {
	const family = sanitizeFontFamily(style.fontFamily).replace(/["\\]/gu, (character) => `\\${character}`);
	return `${style.italic ? 'italic ' : ''}${style.fontWeight} ${style.fontSize}px "${family}", sans-serif`;
}

/** The document's (or worker's) `FontFaceSet`, if any. */
function fontSet(): FontFaceSet | undefined {
	return (globalThis as { document?: { fonts?: FontFaceSet } }).document?.fonts ?? (globalThis as { fonts?: FontFaceSet }).fonts;
}

/**
 * Whether every face `font` would use for `text` is loaded: `FontFaceSet.check`
 * is `false` only while a matching face in the set has not loaded (system and
 * unknown families count as ready). `true` where no font set exists.
 */
function faceReady(fonts: FontFaceSet | undefined, font: string, text: string): boolean {
	if (!fonts) return true;
	try {
		return fonts.check(font, text === '' ? ' ' : text);
	} catch {
		return true;
	}
}

/** Entries kept by one {@link createCanvasMeasurer} cache before it is cleared. */
export const CANVAS_MEASURER_CACHE_LIMIT = 20_000;

/**
 * A {@link TextMeasurer} backed by `OffscreenCanvas` 2D `measureText` (browser
 * or worker only).
 *
 * - `width` is `metrics.width` with the context's `letterSpacing` at `0px`
 *   (the shared layout adds letter spacing itself); `0` for `''`.
 * - `ascent` / `descent` are `fontBoundingBoxAscent` / `fontBoundingBoxDescent`,
 *   falling back to `0.8` / `0.2` of `fontSize` when the browser does not
 *   report them.
 * - A font string the browser rejects measures as `<fontSize>px sans-serif`
 *   (or `10px sans-serif` when even that is rejected), never with the font
 *   of an earlier call.
 * - Results are cached per `(font string, text)`. The cache is cleared when
 *   it reaches {@link CANVAS_MEASURER_CACHE_LIMIT} entries, and whenever the
 *   number of faces in `document.fonts` changes (a `FontLoader` adds a face
 *   only once it has loaded, so text measured before that with the fallback
 *   is measured again). A result taken while a face in the set is still
 *   loading (`document.fonts.check` is false) is not cached.
 *
 * Deterministic on one machine for one set of loaded fonts; different
 * machines may differ in sub-pixel advances, which is why export runs in the
 * same browser engine as the preview.
 *
 * Font hinting is one such difference: the widths follow the browser's glyph
 * advances, and Chrome on Linux at device pixel ratio 1 hints fonts fully by
 * default, rounding each advance to a whole pixel. The HyperFrames producer
 * launches its Chrome with `--font-render-hinting=none` (fractional advances),
 * so a line measured in the Studio in desktop Linux Chrome can be a few pixels
 * wider than in the export and break differently (the parity suite, CF-407,
 * gives its client the producer's flags for this reason). macOS ignores the
 * flag. Measuring from the font file's own advances instead of the browser's
 * would remove the dependency; that is a product follow-up, not done yet.
 */
export function createCanvasMeasurer(): TextMeasurer {
	const canvas = new OffscreenCanvas(1, 1);
	const context = canvas.getContext('2d');
	if (!context) throw new Error('createCanvasMeasurer: no 2D context available');
	const cache = new Map<string, TextMetrics>();
	let faceCount = -1;
	let faceEpoch = -1;
	return {
		measure(text: string, style: TextStyle): TextMetrics {
			const fonts = fontSet();
			const count = fonts?.size ?? 0;
			const epoch = fontGeneration();
			if (count !== faceCount || epoch !== faceEpoch) {
				cache.clear();
				faceCount = count;
				faceEpoch = epoch;
			}
			const font = cssFontString(style);
			const key = `${font}\u0000${text}`;
			const cached = cache.get(key);
			if (cached) return { ...cached };
			// Reset first: a font string the browser rejects leaves `context.font` unchanged, and the
			// result must never depend on what was measured before (RNF-03).
			context.font = '10px sans-serif';
			context.font = `${style.fontSize}px sans-serif`;
			context.font = font;
			if ('letterSpacing' in context) context.letterSpacing = '0px';
			const metrics = context.measureText(text);
			const ascent = Number.isFinite(metrics.fontBoundingBoxAscent) ? metrics.fontBoundingBoxAscent : style.fontSize * 0.8;
			const descent = Number.isFinite(metrics.fontBoundingBoxDescent) ? metrics.fontBoundingBoxDescent : style.fontSize * 0.2;
			const result: TextMetrics = { width: text.length === 0 ? 0 : metrics.width, ascent, descent };
			// A face the document declares but has not loaded yet measures with the fallback; caching
			// that would keep fallback widths after the face loads (the interaction lays text out
			// before the renderer has awaited its fonts), so such a result is returned but not kept.
			if (!faceReady(fonts, font, text)) return { ...result };
			if (cache.size >= CANVAS_MEASURER_CACHE_LIMIT) cache.clear();
			cache.set(key, result);
			return { ...result };
		}
	};
}
