/**
 * Allow-list SVG sanitiser (CF-206, plan §2.3 and §2.14). DOM-free and
 * deterministic: the same input gives the same output in Node, Workers and
 * browsers.
 *
 * It lives in `@canvasforge/core` because both the renderer
 * (`@canvasforge/renderer-pixi`) and the exporters (`@canvasforge/exporter-svg`
 * and, later, the PDF and HyperFrames exporters) need the same rules, and
 * core is the only package all of them may depend on (plan §2.1); core must
 * stay DOM-free, hence the own XML reader in `xml.ts`.
 *
 * The output is a fresh serialisation of what was understood and kept (never
 * the input with parts cut out), so nothing the reader skipped can survive.
 */
import { isSafeAttributeValue, parseCssDeclarations, parseCssStylesheet, serializeCssDeclarations, serializeCssStylesheet } from './css.js';
import { SVG_ELEMENTS } from './elements.js';
import { checkSvgExpansion } from './expansion.js';
import { intrinsicSizeOf, parseViewBox } from './viewport.js';
import { parseXml, serializeXml, SvgSanitizeError, SVG_LIMITS, type SvgLimits, type XmlChild, type XmlElement } from './xml.js';

export { SVG_ELEMENTS } from './elements.js';

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
export const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';
const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/** Elements whose text content is kept (all other text is whitespace for rendering and is dropped). */
const TEXT_ELEMENTS: ReadonlySet<string> = new Set(['text', 'tspan', 'textPath', 'title', 'desc', 'style']);

/** Elements whose child elements are dropped, keeping only their text. */
const TEXT_ONLY_ELEMENTS: ReadonlySet<string> = new Set(['title', 'desc']);

/** Elements whose `href` may point at a `#fragment` of the same document. */
const FRAGMENT_HREF_ELEMENTS: ReadonlySet<string> = new Set(['use', 'linearGradient', 'radialGradient', 'pattern', 'textPath', 'filter']);

/**
 * Attributes kept (no namespace, case-sensitive): geometry, presentation and
 * filter-primitive attributes. Any other attribute is dropped, so every event
 * handler (`onload`, `onClick`, `ONERROR`, ...) is gone whatever its case.
 * `href` / `xlink:href` are handled separately (see {@link sanitizeSvg}).
 */
export const SVG_ATTRIBUTES: ReadonlySet<string> = new Set([
	// core
	'id',
	'class',
	'style',
	'lang',
	'version',
	// presentation
	'alignment-baseline',
	'baseline-shift',
	'clip-path',
	'clip-rule',
	'color',
	'color-interpolation',
	'color-interpolation-filters',
	'direction',
	'display',
	'dominant-baseline',
	'fill',
	'fill-opacity',
	'fill-rule',
	'filter',
	'flood-color',
	'flood-opacity',
	'font-family',
	'font-size',
	'font-size-adjust',
	'font-stretch',
	'font-style',
	'font-variant',
	'font-weight',
	'image-rendering',
	'letter-spacing',
	'lighting-color',
	'marker-end',
	'marker-mid',
	'marker-start',
	'mask',
	'mask-type',
	'opacity',
	'overflow',
	'paint-order',
	'shape-rendering',
	'stop-color',
	'stop-opacity',
	'stroke',
	'stroke-dasharray',
	'stroke-dashoffset',
	'stroke-linecap',
	'stroke-linejoin',
	'stroke-miterlimit',
	'stroke-opacity',
	'stroke-width',
	'text-anchor',
	'text-decoration',
	'text-rendering',
	'transform',
	'transform-origin',
	'unicode-bidi',
	'vector-effect',
	'visibility',
	'word-spacing',
	'writing-mode',
	// geometry and element attributes
	'viewBox',
	'preserveAspectRatio',
	'width',
	'height',
	'x',
	'y',
	'x1',
	'y1',
	'x2',
	'y2',
	'cx',
	'cy',
	'r',
	'rx',
	'ry',
	'fx',
	'fy',
	'fr',
	'd',
	'points',
	'pathLength',
	'offset',
	'gradientUnits',
	'gradientTransform',
	'spreadMethod',
	'patternUnits',
	'patternContentUnits',
	'patternTransform',
	'clipPathUnits',
	'maskUnits',
	'maskContentUnits',
	'markerUnits',
	'markerWidth',
	'markerHeight',
	'refX',
	'refY',
	'orient',
	'dx',
	'dy',
	'rotate',
	'textLength',
	'lengthAdjust',
	'startOffset',
	'method',
	'spacing',
	'side',
	// filters
	'filterUnits',
	'primitiveUnits',
	'result',
	'in',
	'in2',
	'stdDeviation',
	'mode',
	'operator',
	'k1',
	'k2',
	'k3',
	'k4',
	'type',
	'values',
	'tableValues',
	'slope',
	'intercept',
	'amplitude',
	'exponent',
	'kernelMatrix',
	'order',
	'divisor',
	'bias',
	'targetX',
	'targetY',
	'edgeMode',
	'preserveAlpha',
	'surfaceScale',
	'diffuseConstant',
	'specularConstant',
	'specularExponent',
	'kernelUnitLength',
	'scale',
	'xChannelSelector',
	'yChannelSelector',
	'radius',
	'baseFrequency',
	'numOctaves',
	'seed',
	'stitchTiles',
	'azimuth',
	'elevation',
	'z',
	'pointsAtX',
	'pointsAtY',
	'pointsAtZ',
	'limitingConeAngle'
]);

/** Raster `data:` URIs an `<image>` may embed (base64 only). */
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$/iu;
/** Same-document fragment reference. */
const FRAGMENT = /^#[^\s"'()<>\\]+$/u;
/** Script-capable URL schemes and IE expressions, in any attribute. */
const SCRIPT_TEXT = /(?:javascript|vbscript|livescript)\s*:|expression\s*\(|data\s*:\s*text\/html/iu;

/** What {@link sanitizeSvgDetailed} removed, counted per kind. */
export interface SvgSanitizeReport {
	/** Elements dropped (with their subtrees, each dropped element counted once). */
	elements: number;
	/** Attributes dropped (including unsafe `href`, `url()` and style values). */
	attributes: number;
	/** CSS declarations and rules dropped from `style` attributes and `<style>` elements. */
	styles: number;
}

/** Result of {@link sanitizeSvgDetailed}. */
export interface SvgSanitizeResult {
	/** Sanitised markup (see {@link sanitizeSvg}). */
	xml: string;
	/** What was removed. All zero for an already clean document. */
	removed: SvgSanitizeReport;
	/** Whether a `viewBox` was added (the input had none that was valid). */
	addedViewBox: boolean;
}

interface Scope {
	/** Default namespace; `null` when none was declared (read as SVG, see {@link sanitizeSvg}). */
	defaultNs: string | null;
	prefixes: ReadonlyMap<string, string>;
}

function split(name: string): { prefix: string | null; local: string } {
	const colon = name.indexOf(':');
	return colon < 0 ? { prefix: null, local: name } : { prefix: name.slice(0, colon), local: name.slice(colon + 1) };
}

/** Child scope with the `xmlns` / `xmlns:*` declarations of `element`. */
function scopeOf(element: XmlElement, parent: Scope): Scope {
	let defaultNs = parent.defaultNs;
	let prefixes: Map<string, string> | undefined;
	for (const attribute of element.attributes) {
		if (attribute.name === 'xmlns') defaultNs = attribute.value.trim();
		else if (attribute.name.startsWith('xmlns:')) {
			prefixes ??= new Map(parent.prefixes);
			prefixes.set(attribute.name.slice(6), attribute.value.trim());
		}
	}
	return { defaultNs, prefixes: prefixes ?? parent.prefixes };
}

/** Namespace of an element name in `scope`; `null` default namespace reads as SVG. `undefined` for an unbound prefix. */
function elementNamespace(prefix: string | null, scope: Scope): string | undefined {
	if (prefix === null) return scope.defaultNs === null ? SVG_NAMESPACE : scope.defaultNs;
	if (prefix === 'xml') return XML_NAMESPACE;
	return scope.prefixes.get(prefix);
}

/**
 * Sanitise SVG markup and report what was removed. See {@link sanitizeSvg}.
 * @throws SvgSanitizeError (see {@link sanitizeSvg}).
 */
export function sanitizeSvgDetailed(xml: string, limits: Partial<SvgLimits> = {}): SvgSanitizeResult {
	if (typeof xml !== 'string' || xml.trim().length === 0) throw new SvgSanitizeError('empty', 'the SVG is empty');
	const effective: SvgLimits = { ...SVG_LIMITS, ...limits };
	const source = parseXml(xml, effective);
	const removed: SvgSanitizeReport = { elements: 0, attributes: 0, styles: 0 };
	const rootScope = scopeOf(source, { defaultNs: null, prefixes: new Map() });
	const rootName = split(source.name);
	if (rootName.local !== 'svg' || elementNamespace(rootName.prefix, rootScope) !== SVG_NAMESPACE) {
		throw new SvgSanitizeError('not_svg', `the root element is <${source.name}>, not an SVG <svg>`);
	}

	const cleanAttributes = (element: XmlElement, local: string, scope: Scope): XmlElement['attributes'] => {
		const out: XmlElement['attributes'] = [];
		let href: string | undefined;
		let xmlSpace: 'preserve' | 'default' | undefined;
		for (const attribute of element.attributes) {
			const { prefix, local: name } = split(attribute.name);
			if (attribute.name === 'xmlns' || prefix === 'xmlns') continue;
			const namespace = prefix === null ? null : prefix === 'xml' ? XML_NAMESPACE : scope.prefixes.get(prefix);
			const value = attribute.value;
			// Event handlers in any case or namespace, and script text anywhere, are never kept.
			if (/^on/iu.test(name) || SCRIPT_TEXT.test(value)) {
				removed.attributes++;
				continue;
			}
			if (name === 'href' && (namespace === null || namespace === XLINK_NAMESPACE)) {
				const trimmed = value.trim();
				const ok = local === 'image' ? DATA_IMAGE.test(trimmed) || FRAGMENT.test(trimmed) : FRAGMENT_HREF_ELEMENTS.has(local) && FRAGMENT.test(trimmed);
				// A plain `href` wins over `xlink:href` (SVG 2); either is written as `href`.
				if (ok && (href === undefined || namespace === null)) href = trimmed;
				else removed.attributes++;
				continue;
			}
			if (namespace === XML_NAMESPACE && name === 'space' && (value === 'preserve' || value === 'default')) {
				if (xmlSpace === undefined) {
					xmlSpace = value;
					out.push({ name: 'xml:space', value });
				} else {
					removed.attributes++;
				}
				continue;
			}
			if (namespace !== null || !SVG_ATTRIBUTES.has(name)) {
				removed.attributes++;
				continue;
			}
			if (name === 'style') {
				const parsed = parseCssDeclarations(value);
				removed.styles += parsed.dropped;
				if (parsed.declarations.length > 0) out.push({ name, value: serializeCssDeclarations(parsed.declarations) });
				continue;
			}
			if (!isSafeAttributeValue(value)) {
				removed.attributes++;
				continue;
			}
			out.push({ name, value });
		}
		if (href !== undefined) out.push({ name: 'href', value: href });
		return out;
	};

	const clean = (element: XmlElement, parentScope: Scope, isRoot: boolean): XmlElement | null => {
		const scope = scopeOf(element, parentScope);
		const { prefix, local: rawLocal } = split(element.name);
		if (elementNamespace(prefix, scope) !== SVG_NAMESPACE) return null;
		const local = rawLocal === 'a' ? 'g' : rawLocal;
		if (!SVG_ELEMENTS.has(local)) return null;
		const attributes = cleanAttributes(element, local, scope);
		if (local === 'image' && !attributes.some((attribute) => attribute.name === 'href')) return null;
		if (local === 'style') {
			const type = attributes.find((attribute) => attribute.name === 'type')?.value.trim().toLowerCase();
			if (type !== undefined && type !== 'text/css') return null;
			const css = element.children.map((child) => (child.kind === 'text' ? child.value : '')).join('');
			for (const child of element.children) {
				if (child.kind === 'element') removed.elements++;
			}
			const parsed = parseCssStylesheet(css);
			removed.styles += parsed.dropped;
			if (parsed.rules.length === 0) return null;
			return { kind: 'element', name: 'style', attributes: [], children: [{ kind: 'text', value: serializeCssStylesheet(parsed.rules) }] };
		}
		const children: XmlChild[] = [];
		for (const child of element.children) {
			if (child.kind === 'text') {
				if (TEXT_ELEMENTS.has(local)) children.push({ kind: 'text', value: child.value });
				continue;
			}
			// `<title>` and `<desc>` hold text only: they are HTML integration points, so markup
			// in them (a `<style>`, say) would act on the host page once the SVG is inlined in HTML.
			if (TEXT_ONLY_ELEMENTS.has(local)) {
				removed.elements++;
				continue;
			}
			const kept = clean(child, scope, false);
			if (kept) children.push(kept);
			else removed.elements++;
		}
		if (isRoot) attributes.unshift({ name: 'xmlns', value: SVG_NAMESPACE });
		return { kind: 'element', name: local, attributes, children };
	};

	const root = clean(source, { defaultNs: null, prefixes: new Map() }, true) as XmlElement;
	// `<use>`, paint servers, markers, clip paths, masks and filters re-draw what they reference:
	// bound the size of the drawn tree, not only of the source (a few KB of nested `<use>` can
	// otherwise expand to billions of elements and hang the browser that rasterises it).
	checkSvgExpansion(root, effective);
	let addedViewBox = false;
	if (!parseViewBox(root.attributes.find((attribute) => attribute.name === 'viewBox')?.value)) {
		// Without a viewBox, user units are px from the origin: give it the intrinsic size explicitly,
		// so every consumer (Pixi vector mode, rasterisation at any size) scales it the same way.
		const size = intrinsicSizeOf(root);
		root.attributes = root.attributes.filter((attribute) => attribute.name !== 'viewBox');
		const r = (value: number): number => Math.round(value * 1e6) / 1e6;
		root.attributes.push({ name: 'viewBox', value: `0 0 ${r(size.width)} ${r(size.height)}` });
		addedViewBox = true;
	}
	return { xml: serializeXml(root), removed, addedViewBox };
}

/**
 * Sanitise SVG markup with an allow-list (CF-206). DOM-free, deterministic.
 *
 * - Parsing is strict XML (see `parseXml`): malformed input throws, it is
 *   never partially kept. `<!DOCTYPE>` is skipped and its entities are never
 *   expanded (a document that uses them is rejected); processing
 *   instructions, comments and the XML declaration are dropped; CDATA reads
 *   as text. Limits: {@link SvgLimits} (`too_large`, `too_many_elements`,
 *   `too_deep`, `attribute_too_long`).
 * - The root must be `<svg>` in the SVG namespace, or unprefixed with no
 *   namespace declared at all (SVG pasted from HTML); otherwise `not_svg`.
 *   Elements in another namespace (by prefix or default namespace) are dropped.
 * - Only `SVG_ELEMENTS` are kept (with subtrees); `<a>` becomes `<g>`.
 *   Only {@link SVG_ATTRIBUTES} without a namespace are kept, plus
 *   `xml:space`. Event handlers (`on*`, any case, any namespace) and any
 *   attribute containing `javascript:`, `vbscript:`, `data:text/html` or
 *   `expression(` are dropped.
 * - `href` / `xlink:href` (output as `href`): on `<use>`, gradients,
 *   `<pattern>`, `<textPath>` and `<filter>` only a same-document
 *   `#fragment`; on `<image>` a `#fragment` or a base64
 *   `data:image/(png|jpeg|gif|webp)` URI (an `<image>` without one is
 *   dropped). Everything else (http(s), `file:`, relative paths,
 *   `data:image/svg+xml`, other documents' fragments) is dropped.
 * - Attribute values with a `url(...)` that is not `url(#id)`, a backslash
 *   (a CSS escape) or a CSS resource function (`image()`, `image-set()`,
 *   `-webkit-image-set()`, `cross-fade()`, `element()`, `paint()`, `src()`)
 *   are dropped. `style` attributes keep only `SVG_CSS_PROPERTIES` with
 *   safe values (no escapes, comments, `@`, script URLs, resource functions,
 *   non-fragment `url()`). `<style>` (type `text/css` or none) keeps only
 *   plain rules with the same declarations and selectors made of SVG element
 *   types (not `svg`), classes, ids and attribute selectors (no `*`, `html`,
 *   `body`, pseudo-classes or pseudo-elements, see `selectorSubjects`);
 *   every at-rule (`@import`, `@font-face`, `@media`) is dropped. Those
 *   rules can still match same-named classes, ids or element types of other
 *   SVG content when the output is inlined into an HTML page with other
 *   SVGs: an exporter that inlines several assets into one document must
 *   scope or rename them (or embed each as an image).
 * - Text is kept only in `<text>`, `<tspan>`, `<textPath>`, `<title>`,
 *   `<desc>` and `<style>`; `<title>` and `<desc>` keep only their text
 *   (they are HTML integration points, so markup in them would act on the
 *   host page once inlined).
 * - The drawn tree is bounded: `<use>`, paint-server, marker, clip-path,
 *   mask and filter references are expanded in the count (`checkSvgExpansion`)
 *   and more than {@link SvgLimits} `maxExpandedElements` is
 *   `too_many_elements`; reference chains deeper than 16 x `maxDepth` are
 *   `too_deep`.
 * - The output is well-formed XML with one root `<svg
 *   xmlns="http://www.w3.org/2000/svg">`, unprefixed element names, and
 *   always a valid `viewBox` (added from the intrinsic size, see
 *   `svgIntrinsicSize`, when missing or invalid). Sanitising sanitised
 *   output returns it unchanged.
 *
 * @throws SvgSanitizeError with `code` `empty`, `too_large`,
 * `too_many_elements`, `too_deep`, `attribute_too_long`, `malformed` or `not_svg`.
 */
export function sanitizeSvg(xml: string, limits: Partial<SvgLimits> = {}): string {
	return sanitizeSvgDetailed(xml, limits).xml;
}
