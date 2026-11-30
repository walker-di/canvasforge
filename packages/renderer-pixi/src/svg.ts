/**
 * SVG preflight for the Pixi renderer (plan section 2.3): sanitising, the
 * vector/texture classification and the viewBox mapping used by vector mode.
 */

/** Element names (matched with or without a namespace prefix) that PixiJS `Graphics.svg()` cannot draw faithfully. */
const TEXTURE_ELEMENTS: readonly string[] = ['style', 'text', 'clipPath', 'mask', 'filter', 'pattern', 'image', 'use'];

/** Markers that PixiJS `Graphics.svg()` cannot draw faithfully. */
const TEXTURE_MARKERS: readonly RegExp[] = [
	/\btransform\s*=/u,
	...TEXTURE_ELEMENTS.map((name) => new RegExp(`<(?:[\\w.-]+:)?${name}\\b`, 'u')),
	/\bgradientTransform\b/u,
	/\bstroke-dasharray\b/u
];

/** More path commands than this sends an SVG to texture mode. */
export const SVG_VECTOR_MAX_PATH_COMMANDS = 2000;

const PATH_D_ATTRIBUTE = /\sd\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
const POINTS_ATTRIBUTE = /\spoints\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
const PATH_TOKEN = /[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/gu;
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/gu;

/** Numbers each command letter takes per (explicit or implicit) repetition. */
const ARITY: Readonly<Record<string, number>> = { m: 2, l: 2, t: 2, h: 1, v: 1, c: 6, s: 4, q: 4, a: 7, z: 0 };

/** Commands in one path `d` string, counting implicit repeats. */
function countPathData(data: string): number {
	let count = 0;
	let arity = 0;
	let numbers = 0;
	const flush = (): void => {
		if (arity > 0) count += Math.max(1, Math.ceil(numbers / arity));
	};
	for (const [token] of data.matchAll(PATH_TOKEN)) {
		const letter = token.toLowerCase();
		const letterArity = ARITY[letter];
		if (letterArity === undefined) {
			numbers++;
			continue;
		}
		flush();
		if (letterArity === 0) {
			count++;
			arity = 0;
		} else arity = letterArity;
		numbers = 0;
	}
	flush();
	return count;
}

/**
 * Number of path commands in `xml`: every `d="..."` attribute, counting
 * implicit repeats (a command letter followed by `k` times its argument
 * count of numbers is `k` commands, rounded up, at least 1; `Z` is 1), plus
 * one line command per coordinate pair of every `points="..."` attribute
 * (`<polygon>` / `<polyline>`, rounded up). Arc flags written without
 * separators (`a1 1 0 012 2`) are read as one number, which can only
 * undercount by a fraction of one arc. Numbers before the first command
 * letter are ignored.
 */
export function countSvgPathCommands(xml: string): number {
	let count = 0;
	for (const match of xml.matchAll(PATH_D_ATTRIBUTE)) count += countPathData(match[1] ?? match[2] ?? '');
	for (const match of xml.matchAll(POINTS_ATTRIBUTE)) count += Math.ceil(((match[1] ?? match[2] ?? '').match(NUMBER)?.length ?? 0) / 2);
	return count;
}

/**
 * Decide how an SVG asset can be drawn.
 *
 * Returns `'texture'` when the markup uses anything PixiJS `Graphics.svg()`
 * does not support: a `transform=` attribute, `<style`, `<text`, `<clipPath`,
 * `<mask`, `<filter`, `<pattern`, `<image`, `gradientTransform`,
 * `stroke-dasharray`, more than {@link SVG_VECTOR_MAX_PATH_COMMANDS} path
 * commands, and also `<use` (references are not resolved by Pixi; this one
 * is an addition to the plan's list). Otherwise `'vector'`. Element markers
 * also match with a namespace prefix (`<svg:clipPath`). Matching is
 * case-sensitive like SVG itself. Run it on sanitised XML.
 */
export function classifySvg(xml: string): 'vector' | 'texture' {
	for (const marker of TEXTURE_MARKERS) if (marker.test(xml)) return 'texture';
	return countSvgPathCommands(xml) > SVG_VECTOR_MAX_PATH_COMMANDS ? 'texture' : 'vector';
}

/** Error thrown by {@link sanitizeSvg} for markup that is not a well-formed SVG document. */
export class SvgSanitizeError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SvgSanitizeError';
	}
}

const DROPPED_ELEMENTS = new Set(['script', 'foreignobject']);

function isSafeHref(value: string): boolean {
	const trimmed = value.trim();
	return trimmed.startsWith('#') || trimmed.toLowerCase().startsWith('data:');
}

/**
 * Sanitise SVG markup with `DOMParser` (browser only).
 *
 * Drops `<script>` and `<foreignObject>` elements (any case, with their
 * content), every `on*` event attribute, and every `href` / `xlink:href`
 * whose value does not start with `#` or `data:`. Returns the serialised
 * root `<svg>` element.
 *
 * @throws SvgSanitizeError when the XML does not parse or its root is not `<svg>`.
 */
export function sanitizeSvg(xml: string): string {
	const parsed = new DOMParser().parseFromString(xml, 'image/svg+xml');
	const root = parsed.documentElement;
	if (parsed.getElementsByTagName('parsererror').length > 0 || root.localName.toLowerCase() !== 'svg') {
		throw new SvgSanitizeError('not a well-formed SVG document');
	}
	const doomed: Element[] = [];
	const visit = (element: Element): void => {
		if (DROPPED_ELEMENTS.has(element.localName.toLowerCase())) {
			doomed.push(element);
			return;
		}
		for (const attribute of Array.from(element.attributes)) {
			const name = attribute.localName.toLowerCase();
			if (name.startsWith('on') || (name === 'href' && !isSafeHref(attribute.value))) {
				element.removeAttributeNode(attribute);
			}
		}
		for (const child of Array.from(element.children)) visit(child);
	};
	visit(root);
	for (const element of doomed) element.remove();
	return new XMLSerializer().serializeToString(root);
}

/**
 * Replace colours in SVG markup. Keys and values are `#rrggbb` (or
 * `#rrggbbaa`) document colours; keys match case-insensitively and only as
 * whole hex tokens (`#abc123` does not match inside `#abc1234f`). All
 * replacements happen in one pass, so `{ a: b, b: a }` swaps colours.
 * Returns `xml` unchanged for an empty or missing map.
 */
export function recolorSvg(xml: string, recolor: Readonly<Record<string, string>> | undefined): string {
	if (!recolor) return xml;
	const map = new Map<string, string>();
	for (const [from, to] of Object.entries(recolor)) map.set(from.toLowerCase(), to);
	if (map.size === 0) return xml;
	return xml.replace(/#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?(?![0-9a-fA-F])/gu, (token) => map.get(token.toLowerCase()) ?? token);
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

function numbersOf(value: string | null): number[] {
	if (value === null) return [];
	return value
		.trim()
		.split(/[\s,]+/u)
		.filter((part) => part.length > 0)
		.map(Number);
}

/**
 * Read the viewport of an SVG document (browser only).
 *
 * The viewBox comes from the `viewBox` attribute when it has four finite
 * numbers with positive sizes, else from the numeric `width`/`height`
 * attributes at origin 0, else it is `undefined` (the caller draws the
 * content unscaled).
 */
export function readSvgViewport(xml: string): SvgViewport | undefined {
	const root = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
	const [alignToken, modeToken] = (root.getAttribute('preserveAspectRatio') ?? '').trim().split(/\s+/u);
	const align = alignToken && alignToken.length > 0 ? alignToken : 'xMidYMid';
	const meetOrSlice = modeToken === 'slice' ? 'slice' : 'meet';
	const box = numbersOf(root.getAttribute('viewBox'));
	if (box.length === 4 && box.every(Number.isFinite) && (box[2] as number) > 0 && (box[3] as number) > 0) {
		return { x: box[0] as number, y: box[1] as number, width: box[2] as number, height: box[3] as number, align, meetOrSlice };
	}
	const width = Number.parseFloat(root.getAttribute('width') ?? '');
	const height = Number.parseFloat(root.getAttribute('height') ?? '');
	if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
		return { x: 0, y: 0, width, height, align, meetOrSlice };
	}
	return undefined;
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
 * so a browser `Image` rasterises it at exactly that size (browser only).
 * A root without a `viewBox` gets one from its original numeric size, so the
 * content scales instead of being cropped.
 */
export function withSvgPixelSize(xml: string, width: number, height: number): string {
	const parsed = new DOMParser().parseFromString(xml, 'image/svg+xml');
	const root = parsed.documentElement;
	if (!root.hasAttribute('viewBox')) {
		const viewport = readSvgViewport(xml);
		if (viewport) root.setAttribute('viewBox', `${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`);
	}
	root.setAttribute('width', String(width));
	root.setAttribute('height', String(height));
	return new XMLSerializer().serializeToString(root);
}
