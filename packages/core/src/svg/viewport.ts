/**
 * SVG viewport maths without a DOM (CF-206): lengths with units, the
 * `viewBox` / `preserveAspectRatio` of the root, the intrinsic size of a
 * document and the mapping of user space into a node box.
 */
import { getAttribute, parseXml, serializeXml, setAttribute, SVG_LIMITS, type SvgLimits, type XmlElement } from './xml.js';

/** Size an SVG gets when neither its `width`/`height` nor its `viewBox` gives one (the CSS default object size). */
export const SVG_DEFAULT_SIZE: Readonly<{ width: number; height: number }> = Object.freeze({ width: 300, height: 150 });

/**
 * Px per unit for absolute SVG/CSS lengths. `em` and `ex` assume the CSS
 * initial font size of 16 px (an `ex` is taken as half an `em`), `rem` too.
 */
export const SVG_LENGTH_UNITS: Readonly<Record<string, number>> = Object.freeze({
	'': 1,
	px: 1,
	pt: 4 / 3,
	pc: 16,
	in: 96,
	cm: 96 / 2.54,
	mm: 96 / 25.4,
	q: 96 / 101.6,
	em: 16,
	rem: 16,
	ex: 8
});

/**
 * Parse an SVG length (`"12"`, `"12px"`, `"9pt"`, `"2.5em"`, `"1e2"`) into
 * px with {@link SVG_LENGTH_UNITS}. Returns `null` for a percentage (it is
 * relative to a container the SVG does not know), an unknown unit, `auto`,
 * text that is not a number, or a value that is not finite and `> 0`.
 */
export function parseSvgLength(value: string | undefined): number | null {
	if (value === undefined) return null;
	const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z]*)\s*$/u.exec(value);
	if (!match) return null;
	const unit = match[2]!.toLowerCase();
	const factor = Object.hasOwn(SVG_LENGTH_UNITS, unit) ? SVG_LENGTH_UNITS[unit] : undefined;
	if (factor === undefined) return null;
	const px = Number(match[1]) * factor;
	return Number.isFinite(px) && px > 0 ? px : null;
}

/** The `viewBox` and `preserveAspectRatio` of an SVG root element. */
export interface SvgViewport {
	x: number;
	y: number;
	width: number;
	height: number;
	/** Alignment from `preserveAspectRatio` (`'none'` stretches). Default `'xMidYMid'`. */
	align: string;
	/** `'meet'` (default) or `'slice'`. */
	meetOrSlice: 'meet' | 'slice';
}

/** Four finite numbers with positive sizes, else `null`. */
export function parseViewBox(value: string | undefined): [number, number, number, number] | null {
	if (value === undefined) return null;
	const parts = value
		.trim()
		.split(/[\s,]+/u)
		.filter((part) => part.length > 0)
		.map(Number);
	if (parts.length !== 4 || !parts.every(Number.isFinite) || !(parts[2]! > 0) || !(parts[3]! > 0)) return null;
	return parts as [number, number, number, number];
}

/** Viewport of a parsed root element; see {@link readSvgViewport}. */
export function viewportOf(root: XmlElement): SvgViewport | undefined {
	const [alignToken, modeToken] = (getAttribute(root, 'preserveAspectRatio') ?? '').trim().split(/\s+/u);
	const align = alignToken && alignToken.length > 0 ? alignToken : 'xMidYMid';
	const meetOrSlice = modeToken === 'slice' ? 'slice' : 'meet';
	const box = parseViewBox(getAttribute(root, 'viewBox'));
	if (box) return { x: box[0], y: box[1], width: box[2], height: box[3], align, meetOrSlice };
	const width = parseSvgLength(getAttribute(root, 'width'));
	const height = parseSvgLength(getAttribute(root, 'height'));
	if (width !== null && height !== null) return { x: 0, y: 0, width, height, align, meetOrSlice };
	return undefined;
}

/**
 * Read the viewport of an SVG document (no DOM needed).
 *
 * The viewBox comes from the `viewBox` attribute when it has four finite
 * numbers with positive sizes, else from absolute `width`/`height` (units
 * converted to px, see {@link parseSvgLength}) at origin 0, else it is
 * `undefined` (the caller draws the content unscaled). Sanitised SVG always
 * has a valid `viewBox`.
 * @throws SvgSanitizeError when `xml` is not well-formed.
 */
export function readSvgViewport(xml: string): SvgViewport | undefined {
	return viewportOf(parseXml(xml, { ...SVG_LIMITS, maxBytes: Math.max(SVG_LIMITS.maxBytes, xml.length * 4) }));
}

/** Where {@link SvgIntrinsicSize} came from. */
export type SvgSizeSource = 'size' | 'viewBox' | 'default';

/** Intrinsic size of an SVG document in px. */
export interface SvgIntrinsicSize {
	width: number;
	height: number;
	/**
	 * `size`: absolute `width` and `height` (or one of them with the viewBox
	 * aspect); `viewBox`: the viewBox size; `default`: {@link SVG_DEFAULT_SIZE}
	 * (no usable size; a percentage size counts as none).
	 */
	source: SvgSizeSource;
}

/**
 * Intrinsic size rule (CF-206), in this order:
 * 1. absolute `width` and `height` → that size;
 * 2. one of them absolute and a valid `viewBox` → the other from the viewBox aspect;
 * 3. a valid `viewBox` → its width and height (1 user unit = 1 px);
 * 4. one of them absolute without a viewBox → the other from {@link SVG_DEFAULT_SIZE};
 * 5. otherwise {@link SVG_DEFAULT_SIZE}.
 * Percentages, `auto` and unknown units are ignored (see {@link parseSvgLength}).
 */
export function intrinsicSizeOf(root: XmlElement): SvgIntrinsicSize {
	const width = parseSvgLength(getAttribute(root, 'width'));
	const height = parseSvgLength(getAttribute(root, 'height'));
	const box = parseViewBox(getAttribute(root, 'viewBox'));
	if (width !== null && height !== null) return { width, height, source: 'size' };
	if (box && width !== null) return { width, height: (width * box[3]) / box[2], source: 'size' };
	if (box && height !== null) return { width: (height * box[2]) / box[3], height, source: 'size' };
	if (box) return { width: box[2], height: box[3], source: 'viewBox' };
	if (width !== null) return { width, height: SVG_DEFAULT_SIZE.height, source: 'size' };
	if (height !== null) return { width: SVG_DEFAULT_SIZE.width, height, source: 'size' };
	return { width: SVG_DEFAULT_SIZE.width, height: SVG_DEFAULT_SIZE.height, source: 'default' };
}

/**
 * Intrinsic size of an SVG document (see `intrinsicSizeOf` for the rule).
 * @throws SvgSanitizeError when `xml` is not well-formed.
 */
export function svgIntrinsicSize(xml: string, limits: Readonly<SvgLimits> = SVG_LIMITS): SvgIntrinsicSize {
	return intrinsicSizeOf(parseXml(xml, limits));
}

/**
 * Transform that maps SVG user space into a `width` x `height` box, following
 * SVG `preserveAspectRatio`: `none` stretches each axis; otherwise one uniform
 * scale (`min` of the axis ratios for `meet`, `max` for `slice`) with the
 * content aligned by the `x(Min|Mid|Max)Y(Min|Mid|Max)` keyword (unknown
 * keywords centre). A missing viewport yields the identity
 * (`scale 1, offset 0`). A point `p` lands at `p * scale + offset`.
 */
export function svgViewportTransform(
	viewport: SvgViewport | undefined,
	width: number,
	height: number
): { scaleX: number; scaleY: number; offsetX: number; offsetY: number } {
	if (!viewport) return { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 };
	const rx = width / viewport.width;
	const ry = height / viewport.height;
	if (viewport.align === 'none') {
		return { scaleX: rx, scaleY: ry, offsetX: -viewport.x * rx, offsetY: -viewport.y * ry };
	}
	const scale = viewport.meetOrSlice === 'slice' ? Math.max(rx, ry) : Math.min(rx, ry);
	const freeX = width - viewport.width * scale;
	const freeY = height - viewport.height * scale;
	const factor = (token: string): number => (token === 'Min' ? 0 : token === 'Max' ? 1 : 0.5);
	const match = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/u.exec(viewport.align);
	const fx = match ? factor(match[1] as string) : 0.5;
	const fy = match ? factor(match[2] as string) : 0.5;
	return {
		scaleX: scale,
		scaleY: scale,
		offsetX: freeX * fx - viewport.x * scale,
		offsetY: freeY * fy - viewport.y * scale
	};
}

/**
 * Return `xml` with explicit pixel `width`/`height` attributes on its root,
 * so a browser `Image` rasterises it at exactly that size (no DOM needed).
 * A root without a valid `viewBox` gets one from its viewport (or its
 * intrinsic size), so the content scales instead of being cropped.
 * @throws SvgSanitizeError when `xml` is not well-formed.
 */
export function withSvgPixelSize(xml: string, width: number, height: number): string {
	const root = parseXml(xml, { ...SVG_LIMITS, maxBytes: Math.max(SVG_LIMITS.maxBytes, xml.length * 4) });
	if (!parseViewBox(getAttribute(root, 'viewBox'))) {
		const viewport = viewportOf(root);
		const size = viewport ?? { x: 0, y: 0, ...intrinsicSizeOf(root) };
		setAttribute(root, 'viewBox', `${size.x} ${size.y} ${size.width} ${size.height}`);
	}
	setAttribute(root, 'width', String(width));
	setAttribute(root, 'height', String(height));
	return serializeXml(root);
}
