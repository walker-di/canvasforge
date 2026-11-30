import type { TextMeasurer, TextMetrics, TextStyle } from '@canvasforge/core';

/**
 * Font family as the renderer uses it for measuring and drawing: every C0
 * control character (U+0000-U+001F) and DEL (U+007F) becomes a space, since
 * they make a CSS `font` value invalid (a browser would silently keep the
 * previous font). Other characters are kept as they are.
 */
export function sanitizeFontFamily(family: string): string {
	return family.replace(/[\u0000-\u001f\u007f]/gu, ' ');
}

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
 *   it reaches {@link CANVAS_MEASURER_CACHE_LIMIT} entries. Measure only after
 *   the fonts are loaded (see `FontLoader`): a measurement taken with a
 *   fallback face stays cached.
 *
 * Deterministic on one machine for one set of loaded fonts; different
 * machines may differ in sub-pixel advances, which is why export runs in the
 * same browser engine as the preview.
 */
export function createCanvasMeasurer(): TextMeasurer {
	const canvas = new OffscreenCanvas(1, 1);
	const context = canvas.getContext('2d');
	if (!context) throw new Error('createCanvasMeasurer: no 2D context available');
	const cache = new Map<string, TextMetrics>();
	return {
		measure(text: string, style: TextStyle): TextMetrics {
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
			if (cache.size >= CANVAS_MEASURER_CACHE_LIMIT) cache.clear();
			cache.set(key, result);
			return { ...result };
		}
	};
}
