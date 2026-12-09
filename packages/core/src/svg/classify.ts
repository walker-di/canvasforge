/**
 * Vector / texture preflight for SVG assets (CF-206, plan §2.3).
 *
 * PixiJS `Graphics.svg()` draws only a subset of SVG: shapes and paths with
 * flat fills and strokes, and linear/radial gradients declared directly in
 * `<defs>` with `stop-color` attributes. Everything else must be rasterised
 * by the browser (texture mode). This module decides which, from the
 * sanitised markup, without a DOM.
 */
import { hasTranslucentPaint } from './colors.js';
import { parseCssDeclarations } from './css.js';
import { getAttribute, parseXml, SVG_LIMITS, walkElements, type SvgLimits, type XmlElement } from './xml.js';

/** More path commands than this sends an SVG to texture mode. */
export const SVG_VECTOR_MAX_PATH_COMMANDS = 2000;

/** Elements that force texture mode: the plan's list plus `use`, `symbol`, `marker`, `textPath`, `tspan` and a nested `svg`. */
const TEXTURE_ELEMENTS: ReadonlySet<string> = new Set(['style', 'text', 'tspan', 'textPath', 'clipPath', 'mask', 'filter', 'pattern', 'image', 'use', 'symbol', 'marker']);

/**
 * Attributes (and the same CSS properties in a `style` attribute) that force
 * texture mode: the plan's `transform`, `gradientTransform` and
 * `stroke-dasharray`, plus properties Pixi ignores and would draw wrongly.
 */
const TEXTURE_PROPERTIES: ReadonlySet<string> = new Set([
	'transform',
	'transform-origin',
	'gradientTransform',
	'patternTransform',
	'stroke-dasharray',
	'stroke-dashoffset',
	'clip-path',
	'mask',
	'filter',
	'marker',
	'marker-start',
	'marker-mid',
	'marker-end',
	'stop-opacity',
	'display',
	'visibility',
	'paint-order',
	'vector-effect',
	'mix-blend-mode'
]);

/**
 * Stroke properties Pixi's parser reads but never applies (it always draws
 * butt caps and miter joins with limit 10): any other value forces texture.
 */
const STROKE_DEFAULTS: Readonly<Record<string, string>> = { 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-miterlimit': '10' };

/** Paint properties whose value Pixi parses itself (it cannot resolve `currentColor`, `inherit` or a `url()` fallback). */
const PAINTS: ReadonlySet<string> = new Set(['fill', 'stroke', 'stop-color']);

/**
 * Geometry attributes Pixi reads with `Number(value)`: a unit, even `px`, or a
 * percentage reads as `NaN` and the shape is not drawn.
 */
const GEOMETRY: ReadonlySet<string> = new Set(['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2']);
/** Paint numbers Pixi reads with `Number(value)` from attributes and `style` declarations alike. */
const PAINT_NUMBERS: ReadonlySet<string> = new Set(['stroke-width', 'fill-opacity', 'stroke-opacity', 'opacity']);
const PLAIN_NUMBER = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/u;

/** Elements Pixi draws (it walks every other element only for its children). */
const SHAPES: ReadonlySet<string> = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);

/** Paint state inherited down the tree, as the browser and as Pixi's parser see it. */
interface PaintState {
	/** Nearest declared `fill` / `stroke` / `fill-opacity` / `stroke-opacity` (browser inheritance). */
	fill?: string;
	stroke?: string;
	fillOpacity?: string;
	strokeOpacity?: string;
	/** Pixi: nearest `fill` / `stroke` other than `none` (it cannot turn an inherited paint off). */
	pixiFill?: string;
	pixiStroke?: string;
	/** Pixi: alpha merged only from elements that set their own (non-`none`) paint. */
	pixiFillAlpha?: string;
	pixiStrokeAlpha?: string;
}

function opacityValue(value: string | undefined): number {
	if (value === undefined) return 1;
	const number = Number(value);
	return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 1;
}

/** Declared presentation values of `element`: attributes, overridden by its `style` declarations. */
function declaredValues(element: XmlElement): Map<string, string> {
	const values = new Map<string, string>();
	for (const attribute of element.attributes) if (attribute.name !== 'style') values.set(attribute.name, attribute.value.trim());
	const style = getAttribute(element, 'style');
	if (style !== undefined) for (const declaration of parseCssDeclarations(style).declarations) values.set(declaration.property, declaration.value);
	return values;
}

/**
 * Pixi's `Graphics.svg()` inherits paint differently from SVG: `fill="none"`
 * cannot cancel an inherited fill, a shape with a stroke (its own or
 * inherited) and no fill anywhere gets no default black fill, a shape with no paint at all under `fill="none"` gets a
 * black one, `fill-opacity` / `stroke-opacity` / `opacity` are only applied
 * on an element that sets its own paint, `opacity` replaces the paint
 * opacities instead of multiplying them, and group `opacity` is lost (and
 * could not be matched per shape where children overlap). Add a reason for
 * each case where Pixi would draw `name` differently from the browser.
 */
function paintReasons(name: string, declared: ReadonlyMap<string, string>, inherited: PaintState, reasons: Set<string>): PaintState {
	const fill = declared.get('fill');
	const stroke = declared.get('stroke');
	const ownFill = fill !== undefined && fill !== 'none';
	const ownStroke = stroke !== undefined && stroke !== 'none';
	const state: PaintState = {
		fill: fill ?? inherited.fill,
		stroke: stroke ?? inherited.stroke,
		fillOpacity: declared.get('fill-opacity') ?? inherited.fillOpacity,
		strokeOpacity: declared.get('stroke-opacity') ?? inherited.strokeOpacity,
		pixiFill: ownFill ? fill : inherited.pixiFill,
		pixiStroke: ownStroke ? stroke : inherited.pixiStroke,
		pixiFillAlpha: ownFill ? (declared.get('opacity') ?? declared.get('fill-opacity') ?? inherited.pixiFillAlpha) : inherited.pixiFillAlpha,
		pixiStrokeAlpha: ownStroke ? (declared.get('opacity') ?? declared.get('stroke-opacity') ?? inherited.pixiStrokeAlpha) : inherited.pixiStrokeAlpha
	};
	const opacity = declared.get('opacity');
	if (opacity !== undefined && opacityValue(opacity) !== 1 && !SHAPES.has(name)) reasons.add('group opacity');
	if (!SHAPES.has(name)) return state;

	// What the browser paints.
	const fills = name !== 'line' && (state.fill ?? '#000000') !== 'none';
	const strokes = (state.stroke ?? 'none') !== 'none';
	// What Pixi paints: with neither paint inherited it fills black.
	const pixiFills = name !== 'line' && (state.pixiFill !== undefined || state.pixiStroke === undefined);
	const pixiStrokes = state.pixiStroke !== undefined;
	if (fills !== pixiFills) reasons.add(fills ? 'stroke without fill (SVG fills black)' : 'fill: none under a painted parent');
	if (strokes !== pixiStrokes) reasons.add('stroke: none under a painted parent');

	if (opacity !== undefined && opacityValue(opacity) !== 1) {
		// Pixi sets each paint's alpha to `opacity`, on paints the shape sets itself only.
		if (fills && strokes) reasons.add('opacity on a filled and stroked shape');
		else if ((fills && (!ownFill || state.fillOpacity !== undefined)) || (strokes && (!ownStroke || state.strokeOpacity !== undefined))) {
			reasons.add('opacity with inherited paint or paint opacity');
		}
		return state;
	}
	if (fills && opacityValue(state.fillOpacity) !== opacityValue(pixiFills && state.pixiFill !== undefined ? state.pixiFillAlpha : undefined)) {
		reasons.add('inherited fill-opacity');
	}
	if (strokes && opacityValue(state.strokeOpacity) !== opacityValue(state.pixiStrokeAlpha)) reasons.add('inherited stroke-opacity');
	return state;
}

/** Numbers each command letter takes per (explicit or implicit) repetition. */
const ARITY: Readonly<Record<string, number>> = { m: 2, l: 2, t: 2, h: 1, v: 1, c: 6, s: 4, q: 4, a: 7, z: 0 };
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const SEPARATORS = /[\s,]*/y;

/**
 * Commands in one path `d` string, counting implicit repeats: a command
 * letter followed by `k` times its argument count of numbers is `k`
 * commands (`M` pairs after the first are implicit `L`s, so they count too);
 * an incomplete last repetition counts as one, a letter without numbers
 * (`Z`, or a truncated command) as one. Arc flags are read as single digits,
 * so compact arcs (`a1 1 0 012 2`) count exactly. Numbers before the first
 * command letter and unknown characters are skipped.
 */
export function countPathDataCommands(data: string): number {
	let count = 0;
	let arity = 0;
	let isArc = false;
	let numbers = 0;
	const flush = (): void => {
		if (arity > 0) count += Math.max(1, Math.ceil(numbers / arity));
	};
	let pos = 0;
	while (pos < data.length) {
		SEPARATORS.lastIndex = pos;
		SEPARATORS.exec(data);
		pos = SEPARATORS.lastIndex;
		if (pos >= data.length) break;
		const ch = data[pos]!;
		const letterArity = ARITY[ch.toLowerCase()];
		if (letterArity !== undefined && /[a-zA-Z]/u.test(ch)) {
			flush();
			if (letterArity === 0) count++;
			arity = letterArity;
			isArc = ch === 'a' || ch === 'A';
			numbers = 0;
			pos++;
			continue;
		}
		const slot = arity > 0 ? numbers % arity : -1;
		if (isArc && (slot === 3 || slot === 4) && (ch === '0' || ch === '1')) {
			numbers++;
			pos++;
			continue;
		}
		NUMBER.lastIndex = pos;
		const match = NUMBER.exec(data);
		if (!match) {
			pos++;
			continue;
		}
		pos = NUMBER.lastIndex;
		if (arity > 0) numbers++;
	}
	flush();
	return count;
}

function localName(element: XmlElement): string {
	return element.name.slice(element.name.indexOf(':') + 1);
}

function countElementCommands(element: XmlElement): number {
	const name = localName(element);
	if (name === 'path') return countPathDataCommands(getAttribute(element, 'd') ?? '');
	if (name === 'polygon' || name === 'polyline') {
		return Math.ceil(((getAttribute(element, 'points') ?? '').match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/gu)?.length ?? 0) / 2);
	}
	return 0;
}

function parseLenient(xml: string, limits?: Partial<SvgLimits>): XmlElement | null {
	try {
		const merged = limits ? { ...SVG_LIMITS, ...limits } : SVG_LIMITS;
		return parseXml(xml, { ...merged, maxBytes: Math.max(merged.maxBytes, xml.length * 4) });
	} catch {
		return null;
	}
}

/**
 * Number of path commands in `xml`: every `<path d>` (see
 * {@link countPathDataCommands}) plus one line command per coordinate pair
 * of every `<polygon points>` / `<polyline points>` (rounded up). 0 for
 * markup that is not well-formed.
 */
export function countSvgPathCommands(xml: string): number {
	const root = parseLenient(xml);
	if (!root) return 0;
	let count = 0;
	for (const element of walkElements(root)) count += countElementCommands(element);
	return count;
}

/** Why an SVG is drawn as a texture (empty for vector mode). */
export interface SvgClassification {
	mode: 'vector' | 'texture';
	/** Human-readable reasons, first occurrence of each, in document order (`<text>`, `transform`, `path commands > 2000`, ...). */
	reasons: string[];
}

/**
 * {@link classifySvg} with the reasons. Run it on sanitised XML.
 */
export function explainSvgClassification(xml: string, limits?: Partial<SvgLimits>): SvgClassification {
	const root = parseLenient(xml, limits);
	if (!root) return { mode: 'texture', reasons: ['not well-formed'] };
	const reasons = new Set<string>();
	let commands = 0;
	/** `drawn`: outside `<defs>` (Pixi and the browser draw nothing in there directly). */
	const visit = (element: XmlElement, inDefs: boolean, depth: number, drawn: boolean, paint: PaintState): void => {
		// Local names, so unsanitised prefixed markup (`<svg:clipPath>`) is classified too.
		const name = localName(element);
		const declared = declaredValues(element);
		const inheritedPaint = drawn ? paintReasons(name, declared, paint, reasons) : paint;
		for (const property of ['fill', 'stroke']) {
			const value = declared.get(property);
			// Pixi compares with "none" exactly; any other spelling goes to its colour parser and throws.
			if (value !== undefined && value !== 'none' && value.toLowerCase() === 'none') reasons.add(`${property}: ${value}`);
		}
		for (const property of PAINT_NUMBERS) {
			const value = declared.get(property);
			if (value !== undefined && !PLAIN_NUMBER.test(value)) reasons.add(`${property} with units`);
		}
		// Pixi ignores spreadMethod (always pad).
		if ((name === 'linearGradient' || name === 'radialGradient') && (declared.get('spreadMethod') ?? 'pad') !== 'pad') reasons.add('gradient spreadMethod');
		if (TEXTURE_ELEMENTS.has(name)) reasons.add(`<${name}>`);
		if (name === 'svg' && depth > 0) reasons.add('nested <svg>');
		if ((name === 'linearGradient' || name === 'radialGradient') && !inDefs) reasons.add('gradient outside <defs>');
		if ((name === 'linearGradient' || name === 'radialGradient') && getAttribute(element, 'href') !== undefined) reasons.add('gradient href');
		const shape = name !== 'svg' && name !== 'pattern' && name !== 'marker' && name !== 'mask' && name !== 'filter';
		for (const attribute of element.attributes) {
			if (TEXTURE_PROPERTIES.has(attribute.name)) reasons.add(attribute.name);
			else if (Object.hasOwn(STROKE_DEFAULTS, attribute.name) && attribute.value.trim() !== STROKE_DEFAULTS[attribute.name]) reasons.add(`${attribute.name}: ${attribute.value.trim()}`);
			else if (PAINTS.has(attribute.name) && /currentcolor|inherit|url\([^)]*\)\s*\S/iu.test(attribute.value)) reasons.add(`${attribute.name}: ${attribute.value.trim()}`);
			else if (shape && GEOMETRY.has(attribute.name) && !PLAIN_NUMBER.test(attribute.value)) reasons.add(`${attribute.name} with units`);
			else if (attribute.name === 'style') {
				for (const declaration of parseCssDeclarations(attribute.value).declarations) {
					if (TEXTURE_PROPERTIES.has(declaration.property)) reasons.add(declaration.property);
					else if (Object.hasOwn(STROKE_DEFAULTS, declaration.property) && declaration.value !== STROKE_DEFAULTS[declaration.property]) {
						reasons.add(`${declaration.property}: ${declaration.value}`);
					}
					// Pixi reads stop colours and gradient stops from attributes only.
					else if (declaration.property === 'stop-color') reasons.add('stop-color in style');
					// Pixi's style reader would pass "!important" to its colour and number parsers.
					else if (/!\s*important/iu.test(declaration.value)) reasons.add('!important');
					else if (PAINTS.has(declaration.property) && /currentcolor|inherit|url\([^)]*\)\s*\S/iu.test(declaration.value)) {
						reasons.add(`${declaration.property}: ${declaration.value}`);
					}
				}
			}
		}
		commands += countElementCommands(element);
		// Pixi reads gradients only from direct children of a `<defs>`.
		for (const child of element.children) if (child.kind === 'element') visit(child, name === 'defs', depth + 1, drawn && name !== 'defs', inheritedPaint);
	};
	visit(root, false, 0, true, {});
	// Pixi keeps only the RGB of a paint colour (`#rrggbbaa`, `rgba()`): a translucent one needs the browser.
	if (hasTranslucentPaint(root)) reasons.add('translucent colour');
	if (commands > SVG_VECTOR_MAX_PATH_COMMANDS) reasons.add(`more than ${SVG_VECTOR_MAX_PATH_COMMANDS} path commands (${commands})`);
	return { mode: reasons.size > 0 ? 'texture' : 'vector', reasons: [...reasons] };
}

/**
 * Decide how an SVG asset can be drawn (plan §2.3). Run it on sanitised XML.
 *
 * Returns `'texture'` when the markup uses anything PixiJS `Graphics.svg()`
 * cannot draw faithfully. The plan's list: a `transform` attribute,
 * `<style>`, `<text>`, `<clipPath>`, `<mask>`, `<filter>`, `<pattern>`,
 * `<image>`, `gradientTransform`, `stroke-dasharray`, or more than
 * {@link SVG_VECTOR_MAX_PATH_COMMANDS} path commands (implicit repeats
 * count, see {@link countPathDataCommands}). Added after reading Pixi's
 * parser (8.x): `<use>`, `<symbol>`, `<marker>`, `<tspan>`, `<textPath>`, a
 * nested `<svg>`; the attributes `transform-origin`, `patternTransform`,
 * `stroke-dashoffset`, `clip-path`, `mask`, `filter`, `marker*`,
 * `stop-opacity`, `display`, `visibility`, `paint-order`, `vector-effect`,
 * `mix-blend-mode`, and `stroke-linecap` / `stroke-linejoin` /
 * `stroke-miterlimit` other than `butt` / `miter` / `10` (Pixi ignores
 * them), also inside a `style` attribute; `stop-color` set in a
 * `style` attribute; `currentColor`, `inherit` or a `url()` fallback colour
 * in `fill`/`stroke`/`stop-color`; a translucent paint colour (`#rrggbbaa`,
 * `rgba()`, ...: Pixi drops the alpha); a gradient outside `<defs>`, with an
 * `href` or a `spreadMethod` other than `pad`; shape geometry, `stroke-width`
 * or `*opacity` that is not a plain number (Pixi reads them with `Number()`,
 * so even `2px` or `50%` is `NaN`), also in a `style` attribute;
 * `!important` in a `style` attribute; `fill`/`stroke` spelled `None`; and
 * every paint-inheritance case Pixi draws differently from SVG (see
 * `paintReasons`: `fill="none"` under a filled parent, a shape under a
 * stroke-only parent, `opacity` on a group or combined with
 * `fill-opacity`/`stroke-opacity` or with both paints, inherited paint
 * opacities). Otherwise `'vector'`.
 * Markup that is not well-formed is `'texture'` (the safe choice).
 */
export function classifySvg(xml: string): 'vector' | 'texture' {
	return explainSvgClassification(xml).mode;
}
