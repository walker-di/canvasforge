/**
 * SVG preflight for the Pixi renderer (plan section 2.3). The sanitiser,
 * classification, viewport maths and recolour live in `@canvasforge/core`
 * (CF-206: DOM-free, shared with the exporters) and are re-exported here for
 * compatibility; this module adds what only the renderer needs.
 */
import { normalizeSvgPaints, parseXml, recolorSvg, serializeXml, type XmlElement } from '@canvasforge/core';

export {
	SVG_VECTOR_MAX_PATH_COMMANDS,
	SvgSanitizeError,
	classifySvg,
	countSvgPathCommands,
	readSvgViewport,
	recolorSvg,
	sanitizeSvg,
	svgViewportTransform,
	withSvgPixelSize,
	type SvgViewport
} from '@canvasforge/core';

/** Largest side, in device px, of an SVG texture-mode raster (plan §2.3: textures up to 4096²). */
export const SVG_MAX_RASTER_SIDE = 4096;

/** Entries kept by {@link recolorSvgCached}. */
const RECOLOR_CACHE_LIMIT = 64;
const recolorCache = new Map<string, string>();

/**
 * `recolorSvg` with a small cache (by markup and map), so rebuilding a
 * recoloured node does not re-parse its markup every time.
 */
export function recolorSvgCached(xml: string, recolor: Readonly<Record<string, string>> | undefined): string {
	if (!recolor || Object.keys(recolor).length === 0) return xml;
	const key = `${JSON.stringify(Object.entries(recolor).sort())}\n${xml}`;
	const hit = recolorCache.get(key);
	if (hit !== undefined) {
		recolorCache.delete(key);
		recolorCache.set(key, hit);
		return hit;
	}
	const value = recolorSvg(xml, recolor);
	recolorCache.set(key, value);
	if (recolorCache.size > RECOLOR_CACHE_LIMIT) recolorCache.delete(recolorCache.keys().next().value as string);
	return value;
}

const vectorCache = new Map<string, string>();

/** Elements that draw nothing but that PixiJS's SVG parser warns about ("elements unsupported"). */
const NON_DRAWING = new Set(['title', 'desc']);

/**
 * Prepare `element`'s subtree for Pixi's parser; whether anything changed.
 * Removes `<title>` and `<desc>` (any prefix), and writes SVG's default
 * `stop-color="#000000"` on every `<stop>` without one (Pixi reads
 * `stop-color` with `Color.setValue(null)` there and throws).
 */
function prepareForPixi(element: XmlElement): boolean {
	let changed = false;
	element.children = element.children.filter((child) => {
		if (child.kind !== 'element') return true;
		const local = child.name.slice(child.name.indexOf(':') + 1);
		if (NON_DRAWING.has(local)) {
			changed = true;
			return false;
		}
		if (local === 'stop' && !child.attributes.some((attribute) => attribute.name === 'stop-color')) {
			child.attributes.push({ name: 'stop-color', value: '#000000' });
			changed = true;
		}
		if (prepareForPixi(child)) changed = true;
		return true;
	});
	return changed;
}

/**
 * Markup handed to PixiJS `Graphics.svg()` for a vector-mode node: the
 * recoloured markup with every paint colour written as hex
 * (`normalizeSvgPaints`), since Pixi's colour parser does not read every CSS
 * colour syntax, without `<title>`/`<desc>` (which draw nothing, but Pixi
 * warns about each), and with the default `stop-color` written on stops that
 * omit it (Pixi throws on those). Cached like {@link recolorSvgCached}.
 */
export function vectorSvgMarkup(xml: string, recolor: Readonly<Record<string, string>> | undefined): string {
	const recoloured = recolorSvgCached(xml, recolor);
	const hit = vectorCache.get(recoloured);
	if (hit !== undefined) return hit;
	const painted = normalizeSvgPaints(recoloured);
	const root = parseXml(painted);
	const value = prepareForPixi(root) ? serializeXml(root) : painted;
	vectorCache.set(recoloured, value);
	if (vectorCache.size > RECOLOR_CACHE_LIMIT) vectorCache.delete(vectorCache.keys().next().value as string);
	return value;
}
