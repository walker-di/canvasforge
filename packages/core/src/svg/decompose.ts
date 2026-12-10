/**
 * Native SVG-to-Nodes decomposer (`decomposeSvg`).
 *
 * Parses and sanitises an SVG document (with {@link SVG_LAYERED_LIMITS} by
 * default so layered SVGs embedding high-resolution raster `<image>` data URIs
 * pass cleanly) and walks the tree into native CanvasForge {@link Layer}s,
 * {@link ImageNode}s (extracting embedded base64 raster images into standalone
 * {@link AssetRef}s + decoded `Uint8Array` payloads), editable {@link TextNode}s,
 * {@link PathNode}s, and {@link ShapeNode}s. Subtrees that rely on unsupported
 * paint/compositing features (`<filter>`, `<pattern>`, `<mask>`,
 * `<linearGradient>`, `<radialGradient>`, or `url(#...)` references) fall back
 * to an isolated {@link SvgNode} so the rest of the document remains natively
 * editable.
 *
 * Pure and deterministic: no wall-clock, random, or async calls.
 */
import { MAX_CANVAS_SIDE } from '../schema.js';
import type {
	AssetRef,
	Color,
	GroupNode,
	Id,
	ImageNode,
	Layer,
	Node,
	NodeTransform,
	PathNode,
	ShapeNode,
	Stroke,
	SvgNode,
	TextNode,
	TextRun,
	TextStyle
} from '../types.js';
import { normalizeSvgColor } from './colors.js';
import { parseCssDeclarations } from './css.js';
import { decodeDataUrl, encodeBase64, encodeUtf8, SVG_MIME } from './import.js';
import { sanitizeSvgDetailed } from './sanitize.js';
import { intrinsicSizeOf, parseSvgLength } from './viewport.js';
import {
	getAttribute,
	parseXml,
	serializeXml,
	SVG_LAYERED_LIMITS,
	type SvgLimits,
	type XmlElement
} from './xml.js';

/** Options of {@link decomposeSvg}. */
export interface DecomposeSvgOptions {
	/** Limits passed to the SVG sanitiser and XML parser (default {@link SVG_LAYERED_LIMITS}). */
	limits?: Partial<SvgLimits> | undefined;
	/** Deterministic prefix for generated layer, node and asset ids (default `'svg'`). */
	idPrefix?: string | undefined;
	/** Default font family for `<text>` elements without `font-family` (default `'sans-serif'`). */
	defaultFontFamily?: string | undefined;
	/** Default font size in px for `<text>` elements without `font-size` (default `16`). */
	defaultFontSize?: number | undefined;
}

/** A non-fatal note emitted by {@link decomposeSvg}. */
export interface DecomposedSvgWarning {
	/** Machine-readable warning category. */
	code: 'sanitized' | 'default_size' | 'fallback_svg' | 'skipped_element' | 'invalid_data_uri';
	/** Human-readable description. */
	message: string;
}

/** Result of {@link decomposeSvg}. */
export interface DecomposedSvgResult {
	/** Intrinsic SVG width in px. */
	width: number;
	/** Intrinsic SVG height in px. */
	height: number;
	/** Native CanvasForge layers extracted from the SVG. */
	layers: Layer[];
	/** Standalone assets extracted during decomposition (raster images and fallback SVG subtrees). */
	assets: Record<Id, AssetRef>;
	/** Decoded binary payloads keyed by asset id. */
	binaryPayloads: Record<Id, Uint8Array>;
	/** Non-fatal warnings recorded during decomposition. */
	warnings: DecomposedSvgWarning[];
}

interface InheritedStyle {
	fill?: string | undefined;
	stroke?: string | undefined;
	strokeWidth?: string | undefined;
	strokeLinecap?: string | undefined;
	strokeLinejoin?: string | undefined;
	strokeDasharray?: string | undefined;
	fillOpacity?: string | undefined;
	strokeOpacity?: string | undefined;
	fontFamily?: string | undefined;
	fontSize?: string | undefined;
	fontWeight?: string | undefined;
	fontStyle?: string | undefined;
	textAnchor?: string | undefined;
	letterSpacing?: string | undefined;
}

const MAX_NODE_SIDE = MAX_CANVAS_SIDE * 4;
const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,/iu;
const URL_REF_RE = /url\(\s*#([^)]+)\s*\)/iu;
const UNSUPPORTED_ELEMENTS: ReadonlySet<string> = new Set([
	'filter',
	'pattern',
	'mask',
	'linearGradient',
	'radialGradient',
	'use'
]);
const NON_DRAWABLE_ELEMENTS: ReadonlySet<string> = new Set([
	'defs',
	'title',
	'desc',
	'metadata',
	'style',
	'clipPath',
	'filter',
	'pattern',
	'mask',
	'linearGradient',
	'radialGradient',
	'symbol',
	'marker'
]);

function round3(value: number): number {
	return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

function readLocalProps(element: XmlElement): Map<string, string> {
	const props = new Map<string, string>();
	for (const attr of element.attributes) {
		if (attr.name !== 'style') props.set(attr.name, attr.value.trim());
	}
	const style = getAttribute(element, 'style');
	if (style) {
		for (const decl of parseCssDeclarations(style).declarations) {
			props.set(decl.property, decl.value.trim());
		}
	}
	return props;
}

function mergeInherited(parent: InheritedStyle, props: Map<string, string>): InheritedStyle {
	const pick = (key: string, fallback: string | undefined): string | undefined => {
		const raw = props.get(key);
		if (raw === undefined || raw === 'inherit') return fallback;
		return raw;
	};
	return {
		fill: pick('fill', parent.fill),
		stroke: pick('stroke', parent.stroke),
		strokeWidth: pick('stroke-width', parent.strokeWidth),
		strokeLinecap: pick('stroke-linecap', parent.strokeLinecap),
		strokeLinejoin: pick('stroke-linejoin', parent.strokeLinejoin),
		strokeDasharray: pick('stroke-dasharray', parent.strokeDasharray),
		fillOpacity: pick('fill-opacity', parent.fillOpacity),
		strokeOpacity: pick('stroke-opacity', parent.strokeOpacity),
		fontFamily: pick('font-family', parent.fontFamily),
		fontSize: pick('font-size', parent.fontSize),
		fontWeight: pick('font-weight', parent.fontWeight),
		fontStyle: pick('font-style', parent.fontStyle),
		textAnchor: pick('text-anchor', parent.textAnchor),
		letterSpacing: pick('letter-spacing', parent.letterSpacing)
	};
}

function parseOpacity(raw: string | undefined, fallback = 1): number {
	if (raw === undefined) return fallback;
	const n = Number.parseFloat(raw);
	return Number.isFinite(n) ? clamp(n, 0, 1) : fallback;
}

function parseNumber(raw: string | undefined, fallback = 0): number {
	if (raw === undefined) return fallback;
	const parsed = parseSvgLength(raw);
	if (parsed !== null && Number.isFinite(parsed)) return parsed;
	const n = Number.parseFloat(raw);
	return Number.isFinite(n) ? n : fallback;
}

function isHidden(props: Map<string, string>): boolean {
	return props.get('display') === 'none' || props.get('visibility') === 'hidden';
}

function applyAlphaToColor(hex: Color, alphaFactor: number): Color {
	if (alphaFactor >= 1) return hex;
	const baseAlpha = hex.length === 9 ? Number.parseInt(hex.slice(7, 9), 16) / 255 : 1;
	const combined = Math.round(clamp(baseAlpha * alphaFactor, 0, 1) * 255);
	const alphaHex = combined.toString(16).padStart(2, '0');
	return `${hex.slice(0, 7)}${alphaHex}`;
}

function resolveFill(style: InheritedStyle, defaultBlack = true): Color | undefined {
	const raw = style.fill;
	if (raw === undefined) return defaultBlack ? '#000000' : undefined;
	if (raw.toLowerCase() === 'none' || raw.toLowerCase() === 'transparent') return undefined;
	const normalized = normalizeSvgColor(raw);
	if (!normalized) return undefined;
	const fillOpacity = parseOpacity(style.fillOpacity, 1);
	return applyAlphaToColor(normalized, fillOpacity);
}

function resolveStroke(style: InheritedStyle): Stroke | undefined {
	const raw = style.stroke;
	if (!raw || raw.toLowerCase() === 'none' || raw.toLowerCase() === 'transparent') return undefined;
	const normalized = normalizeSvgColor(raw);
	if (!normalized) return undefined;
	const width = Math.max(0, parseNumber(style.strokeWidth, 1));
	const strokeOpacity = parseOpacity(style.strokeOpacity, 1);
	const stroke: Stroke = {
		color: applyAlphaToColor(normalized, strokeOpacity),
		width
	};
	if (style.strokeLinecap === 'round' || style.strokeLinecap === 'butt') {
		stroke.cap = style.strokeLinecap;
	}
	if (style.strokeLinejoin === 'round' || style.strokeLinejoin === 'miter') {
		stroke.join = style.strokeLinejoin;
	}
	if (style.strokeDasharray && style.strokeDasharray !== 'none') {
		const nums = style.strokeDasharray
			.split(/[\s,]+/u)
			.map((s) => Number.parseFloat(s))
			.filter((n) => Number.isFinite(n) && n >= 0);
		if (nums.length > 0) stroke.dash = nums;
	}
	return stroke;
}

function defaultTransform(x = 0, y = 0): NodeTransform {
	return {
		x: round3(x),
		y: round3(y),
		scaleX: 1,
		scaleY: 1,
		rotation: 0,
		skewX: 0,
		skewY: 0,
		anchorX: 0,
		anchorY: 0
	};
}

function parseTransformAttr(raw: string | undefined, baseX = 0, baseY = 0): NodeTransform {
	const t = defaultTransform(baseX, baseY);
	if (!raw) return t;
	const re = /([a-zA-Z]+)\s*\(([^)]*)\)/gu;
	let match: RegExpExecArray | null;
	while ((match = re.exec(raw)) !== null) {
		const fn = match[1]!.toLowerCase();
		const args = match[2]!
			.trim()
			.split(/[\s,]+/u)
			.map((s) => Number.parseFloat(s))
			.filter((n) => Number.isFinite(n));
		if (fn === 'translate' && args.length >= 1) {
			t.x = round3((t.x as number) + args[0]!);
			t.y = round3((t.y as number) + (args[1] ?? 0));
		} else if (fn === 'scale' && args.length >= 1) {
			t.scaleX = round3((t.scaleX as number) * args[0]!);
			t.scaleY = round3((t.scaleY as number) * (args[1] ?? args[0]!));
		} else if (fn === 'rotate' && args.length >= 1) {
			t.rotation = round3((t.rotation as number) + args[0]!);
		} else if (fn === 'skewx' && args.length >= 1) {
			t.skewX = round3((t.skewX as number) + args[0]!);
		} else if (fn === 'skewy' && args.length >= 1) {
			t.skewY = round3((t.skewY as number) + args[0]!);
		}
	}
	return t;
}

function parseFontFamily(raw: string | undefined, fallback: string): string {
	if (!raw) return fallback;
	const first = raw
		.split(',')[0]
		?.trim()
		.replace(/^['"]|['"]$/gu, '')
		.trim();
	return first && first.length > 0 ? first.slice(0, 120) : fallback;
}

function parseFontWeight(raw: string | undefined): number {
	if (!raw) return 400;
	const lower = raw.toLowerCase();
	if (lower === 'bold' || lower === 'bolder') return 700;
	if (lower === 'normal') return 400;
	if (lower === 'lighter') return 300;
	const n = Math.round(Number.parseFloat(raw));
	return Number.isFinite(n) ? clamp(n, 100, 900) : 400;
}

function parseTextAlign(raw: string | undefined): 'left' | 'center' | 'right' {
	if (raw === 'middle') return 'center';
	if (raw === 'end') return 'right';
	return 'left';
}

/**
 * Returns a human-readable reason if `element` itself uses an unsupported SVG
 * feature (`filter`, `mask`, `pattern`, `linearGradient`, `radialGradient`,
 * `url(#...)`), or `null` when it can be decomposed natively.
 */
function directUnsupportedReason(element: XmlElement, props: Map<string, string>): string | null {
	if (UNSUPPORTED_ELEMENTS.has(element.name)) return `<${element.name}>`;
	for (const attr of ['filter', 'mask', 'clip-path'] as const) {
		const value = props.get(attr);
		if (value && value !== 'none') return `${attr}="${value}"`;
	}
	for (const paint of ['fill', 'stroke'] as const) {
		const value = props.get(paint);
		if (value && URL_REF_RE.test(value)) return `${paint}="${value}"`;
	}
	return null;
}

/**
 * Whether any descendant of `element` contains an unsupported element or
 * paint/compositing reference (used only when an element is not a container `<g>`).
 */
function subtreeUnsupportedReason(element: XmlElement): string | null {
	const props = readLocalProps(element);
	const own = directUnsupportedReason(element, props);
	if (own !== null) return own;
	for (const child of element.children) {
		if (child.kind === 'element') {
			const reason = subtreeUnsupportedReason(child);
			if (reason !== null) return reason;
		}
	}
	return null;
}

function elementName(element: XmlElement, fallback: string): string {
	const id = getAttribute(element, 'id');
	if (id && id.trim().length > 0) return id.trim().slice(0, 200);
	const dataName = getAttribute(element, 'data-name');
	if (dataName && dataName.trim().length > 0) return dataName.trim().slice(0, 200);
	return fallback;
}

/**
 * Decompose an SVG string into native CanvasForge layers, editable nodes,
 * standalone assets, and decoded binary payloads.
 *
 * Sanitises input with {@link SVG_LAYERED_LIMITS} by default (up to 32 MiB,
 * 16 MiB attributes) so layered SVGs with embedded raster `<image>` data URIs
 * succeed out of the box.
 *
 * @throws SvgSanitizeError if the SVG is empty, malformed, exceeds limits, or
 * has a non-`<svg>` root element.
 */
export function decomposeSvg(svgText: string, options: DecomposeSvgOptions = {}): DecomposedSvgResult {
	const limits: SvgLimits = { ...SVG_LAYERED_LIMITS, ...options.limits };
	const idPrefix = options.idPrefix ?? 'svg';
	const defaultFontFamily = options.defaultFontFamily ?? 'sans-serif';
	const defaultFontSize = options.defaultFontSize ?? 16;

	const sanitized = sanitizeSvgDetailed(svgText, limits);
	const root = parseXml(sanitized.xml, {
		...limits,
		maxBytes: Math.max(limits.maxBytes, sanitized.xml.length * 4)
	});

	const warnings: DecomposedSvgWarning[] = [];
	const { removed } = sanitized;
	if (removed.elements + removed.attributes + removed.styles > 0) {
		warnings.push({
			code: 'sanitized',
			message: `removed ${removed.elements} element(s), ${removed.attributes} attribute(s) and ${removed.styles} style declaration(s)`
		});
	}

	const size = intrinsicSizeOf(root);
	if (size.source === 'default') {
		warnings.push({
			code: 'default_size',
			message: 'the SVG declares no size; it was given 300 x 150'
		});
	}
	const width = Math.max(1, round3(size.width));
	const height = Math.max(1, round3(size.height));
	const viewBox = getAttribute(root, 'viewBox') ?? `0 0 ${width} ${height}`;

	const defsElements = root.children.filter(
		(child): child is XmlElement => child.kind === 'element' && (child.name === 'defs' || child.name === 'style')
	);
	const defsXml = defsElements.map((el) => serializeXml(el)).join('');

	const assets: Record<Id, AssetRef> = {};
	const binaryPayloads: Record<Id, Uint8Array> = {};
	let layerCounter = 0;
	let nodeCounter = 0;
	let imageAssetCounter = 0;
	let svgAssetCounter = 0;

	const nextLayerId = (): Id => `${idPrefix}-l-${++layerCounter}`;
	const nextNodeId = (): Id => `${idPrefix}-n-${++nodeCounter}`;
	const nextImageAssetId = (): Id => `${idPrefix}-img-${++imageAssetCounter}`;
	const nextSvgAssetId = (): Id => `${idPrefix}-svg-${++svgAssetCounter}`;

	const makeFallbackSvgNode = (element: XmlElement, reason: string): SvgNode => {
		const assetId = nextSvgAssetId();
		const wrappedXml = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}">${defsXml}${serializeXml(element)}</svg>`;
		const bytes = encodeUtf8(wrappedXml);
		binaryPayloads[assetId] = bytes;
		assets[assetId] = {
			id: assetId,
			kind: 'svg',
			src: `data:${SVG_MIME};base64,${encodeBase64(bytes)}`,
			mime: SVG_MIME,
			bytes: bytes.length,
			width,
			height
		};
		warnings.push({
			code: 'fallback_svg',
			message: `preserved <${element.name}> as isolated SvgNode (${reason})`
		});
		return {
			id: nextNodeId(),
			name: elementName(element, `SVG (${element.name})`),
			type: 'svg',
			visible: true,
			locked: false,
			transform: defaultTransform(0, 0),
			opacity: 1,
			assetId,
			mode: 'texture',
			width: clamp(width, 0.001, MAX_NODE_SIDE),
			height: clamp(height, 0.001, MAX_NODE_SIDE)
		};
	};

	const convertImage = (element: XmlElement, props: Map<string, string>): ImageNode | null => {
		const href = props.get('href') ?? props.get('xlink:href');
		if (!href || !DATA_IMAGE_RE.test(href)) {
			warnings.push({
				code: 'invalid_data_uri',
				message: `<image> skipped: href is not a supported base64 data:image/(png|jpeg|webp|gif) URI`
			});
			return null;
		}
		const decoded = decodeDataUrl(href);
		if (!decoded || decoded.bytes.length === 0) {
			warnings.push({
				code: 'invalid_data_uri',
				message: '<image> skipped: failed to decode base64 image payload'
			});
			return null;
		}
		const x = parseNumber(props.get('x'), 0);
		const y = parseNumber(props.get('y'), 0);
		const w = clamp(Math.max(1, parseNumber(props.get('width'), width)), 1, MAX_NODE_SIDE);
		const h = clamp(Math.max(1, parseNumber(props.get('height'), height)), 1, MAX_NODE_SIDE);
		const assetId = nextImageAssetId();
		binaryPayloads[assetId] = decoded.bytes;
		assets[assetId] = {
			id: assetId,
			kind: 'image',
			src: href,
			mime: decoded.mime,
			bytes: decoded.bytes.length,
			width: w,
			height: h
		};
		return {
			id: nextNodeId(),
			name: elementName(element, 'Image'),
			type: 'image',
			visible: !isHidden(props),
			locked: false,
			transform: parseTransformAttr(props.get('transform'), x, y),
			opacity: parseOpacity(props.get('opacity'), 1),
			assetId,
			width: round3(w),
			height: round3(h),
			fit: 'fill'
		};
	};

	const convertText = (element: XmlElement, props: Map<string, string>, inherited: InheritedStyle): TextNode | null => {
		const merged = mergeInherited(inherited, props);
		const baseFontSize = clamp(Math.max(1, parseNumber(merged.fontSize, defaultFontSize)), 1, 2000);
		const baseStyle: TextStyle = {
			fontFamily: parseFontFamily(merged.fontFamily, defaultFontFamily),
			fontSize: baseFontSize,
			fontWeight: parseFontWeight(merged.fontWeight),
			italic: merged.fontStyle === 'italic' || merged.fontStyle === 'oblique',
			fill: resolveFill(merged, true) ?? '#000000',
			letterSpacing: parseNumber(merged.letterSpacing, 0)
		};

		let fullText = '';
		const runs: TextRun[] = [];

		const appendSegment = (segmentText: string, segStyle?: Partial<TextStyle>): void => {
			if (segmentText.length === 0) return;
			const start = fullText.length;
			fullText += segmentText;
			const end = fullText.length;
			if (segStyle && Object.keys(segStyle).length > 0) {
				runs.push({ start, end, style: segStyle });
			}
		};

		let lastTspanY: number | undefined;
		for (const child of element.children) {
			if (child.kind === 'text') {
				const cleaned = child.value.replace(/\s+/gu, ' ');
				if (cleaned.trim().length > 0 || fullText.length > 0) {
					appendSegment(cleaned);
				}
			} else if (child.kind === 'element' && child.name === 'tspan') {
				const tProps = readLocalProps(child);
				const tMerged = mergeInherited(merged, tProps);
				const tY = tProps.has('y') ? parseNumber(tProps.get('y'), 0) : undefined;
				const tDy = tProps.has('dy') ? parseNumber(tProps.get('dy'), 0) : 0;
				if (fullText.length > 0 && ((tY !== undefined && lastTspanY !== undefined && tY !== lastTspanY) || tDy > 0)) {
					fullText += '\n';
				}
				if (tY !== undefined) lastTspanY = tY;

				const tText = child.children
					.map((c) => (c.kind === 'text' ? c.value : ''))
					.join('')
					.replace(/\s+/gu, ' ');

				const override: Partial<TextStyle> = {};
				const tFamily = parseFontFamily(tMerged.fontFamily, baseStyle.fontFamily);
				if (tFamily !== baseStyle.fontFamily) override.fontFamily = tFamily;
				const tSize = clamp(Math.max(1, parseNumber(tMerged.fontSize, baseStyle.fontSize)), 1, 2000);
				if (tSize !== baseStyle.fontSize) override.fontSize = tSize;
				const tWeight = parseFontWeight(tMerged.fontWeight);
				if (tWeight !== baseStyle.fontWeight) override.fontWeight = tWeight;
				const tItalic = tMerged.fontStyle === 'italic' || tMerged.fontStyle === 'oblique';
				if (tItalic !== baseStyle.italic) override.italic = tItalic;
				const tFill = resolveFill(tMerged, true) ?? baseStyle.fill;
				if (tFill !== baseStyle.fill) override.fill = tFill;
				const tLetterSpacing = parseNumber(tMerged.letterSpacing, baseStyle.letterSpacing);
				if (tLetterSpacing !== baseStyle.letterSpacing) override.letterSpacing = tLetterSpacing;

				appendSegment(tText, override);
			}
		}

		// Trim leading/trailing whitespace while keeping run indices aligned.
		const leadingTrim = fullText.length - fullText.trimStart().length;
		const trimmed = fullText.trim();
		if (trimmed.length === 0) return null;

		const adjustedRuns: TextRun[] = [];
		for (const run of runs) {
			const s = Math.max(0, run.start - leadingTrim);
			const e = Math.min(trimmed.length, run.end - leadingTrim);
			if (s < e) {
				const prev = adjustedRuns[adjustedRuns.length - 1];
				const clampedStart = prev ? Math.max(prev.end, s) : s;
				if (clampedStart < e) adjustedRuns.push({ start: clampedStart, end: e, style: run.style });
			}
		}

		const align = parseTextAlign(merged.textAnchor);
		const rawX = parseNumber(props.get('x'), 0);
		const rawY = parseNumber(props.get('y'), 0);
		const maxLineChars = Math.max(...trimmed.split('\n').map((line) => line.length), 1);
		const estimatedWidth = clamp(Math.max(baseFontSize, Math.ceil(maxLineChars * baseFontSize * 0.65)), 1, MAX_NODE_SIDE);
		const nodeX = align === 'center' ? rawX - estimatedWidth / 2 : align === 'right' ? rawX - estimatedWidth : rawX;
		const nodeY = rawY - baseFontSize * 0.85;

		return {
			id: nextNodeId(),
			name: elementName(element, trimmed.slice(0, 32)),
			type: 'text',
			visible: !isHidden(props),
			locked: false,
			transform: parseTransformAttr(props.get('transform'), nodeX, nodeY),
			opacity: parseOpacity(props.get('opacity'), 1),
			width: round3(estimatedWidth),
			autoHeight: true,
			text: trimmed.slice(0, 20_000),
			runs: adjustedRuns,
			paragraph: { align, lineHeight: 1.2 },
			base: baseStyle
		};
	};

	const convertPath = (element: XmlElement, props: Map<string, string>, inherited: InheritedStyle): PathNode | null => {
		const d = props.get('d')?.trim();
		if (!d || d.length === 0) return null;
		const merged = mergeInherited(inherited, props);
		const fill = resolveFill(merged, true);
		const stroke = resolveStroke(merged);
		const node: PathNode = {
			id: nextNodeId(),
			name: elementName(element, 'Path'),
			type: 'path',
			visible: !isHidden(props),
			locked: false,
			transform: parseTransformAttr(props.get('transform'), 0, 0),
			opacity: parseOpacity(props.get('opacity'), 1),
			d: d.slice(0, 200_000)
		};
		if (fill !== undefined) node.fill = fill;
		if (stroke !== undefined) node.stroke = stroke;
		return node;
	};

	const convertRect = (element: XmlElement, props: Map<string, string>, inherited: InheritedStyle): ShapeNode | null => {
		const w = parseNumber(props.get('width'), 0);
		const h = parseNumber(props.get('height'), 0);
		if (!(w > 0) || !(h > 0)) return null;
		const x = parseNumber(props.get('x'), 0);
		const y = parseNumber(props.get('y'), 0);
		const rx = parseNumber(props.get('rx'), 0);
		const ry = parseNumber(props.get('ry'), 0);
		const cornerRadius = Math.max(0, rx || ry);
		const merged = mergeInherited(inherited, props);
		const fill = resolveFill(merged, true);
		const stroke = resolveStroke(merged);
		const node: ShapeNode = {
			id: nextNodeId(),
			name: elementName(element, 'Rect'),
			type: 'shape',
			shape: 'rect',
			visible: !isHidden(props),
			locked: false,
			transform: parseTransformAttr(props.get('transform'), x, y),
			opacity: parseOpacity(props.get('opacity'), 1),
			width: clamp(round3(w), 0.001, MAX_NODE_SIDE),
			height: clamp(round3(h), 0.001, MAX_NODE_SIDE)
		};
		if (cornerRadius > 0) node.cornerRadius = round3(cornerRadius);
		if (fill !== undefined) node.fill = fill;
		if (stroke !== undefined) node.stroke = stroke;
		return node;
	};

	const convertEllipseOrCircle = (element: XmlElement, props: Map<string, string>, inherited: InheritedStyle): ShapeNode | null => {
		const cx = parseNumber(props.get('cx'), 0);
		const cy = parseNumber(props.get('cy'), 0);
		const rx = element.name === 'circle' ? parseNumber(props.get('r'), 0) : parseNumber(props.get('rx'), 0);
		const ry = element.name === 'circle' ? rx : parseNumber(props.get('ry'), 0);
		if (!(rx > 0) || !(ry > 0)) return null;
		const merged = mergeInherited(inherited, props);
		const fill = resolveFill(merged, true);
		const stroke = resolveStroke(merged);
		const node: ShapeNode = {
			id: nextNodeId(),
			name: elementName(element, element.name === 'circle' ? 'Circle' : 'Ellipse'),
			type: 'shape',
			shape: 'ellipse',
			visible: !isHidden(props),
			locked: false,
			transform: parseTransformAttr(props.get('transform'), cx - rx, cy - ry),
			opacity: parseOpacity(props.get('opacity'), 1),
			width: clamp(round3(rx * 2), 0.001, MAX_NODE_SIDE),
			height: clamp(round3(ry * 2), 0.001, MAX_NODE_SIDE)
		};
		if (fill !== undefined) node.fill = fill;
		if (stroke !== undefined) node.stroke = stroke;
		return node;
	};

	const convertPolygon = (element: XmlElement, props: Map<string, string>, inherited: InheritedStyle): ShapeNode | null => {
		const rawPoints = props.get('points')?.trim();
		if (!rawPoints) return null;
		const coords = rawPoints
			.split(/[\s,]+/u)
			.map((s) => Number.parseFloat(s))
			.filter((n) => Number.isFinite(n));
		const pairCount = Math.floor(coords.length / 2);
		if (pairCount < 3) return null;
		let minX = Number.POSITIVE_INFINITY;
		let minY = Number.POSITIVE_INFINITY;
		let maxX = Number.NEGATIVE_INFINITY;
		let maxY = Number.NEGATIVE_INFINITY;
		for (let i = 0; i < pairCount * 2; i += 2) {
			const px = coords[i]!;
			const py = coords[i + 1]!;
			if (px < minX) minX = px;
			if (px > maxX) maxX = px;
			if (py < minY) minY = py;
			if (py > maxY) maxY = py;
		}
		const w = Math.max(1, maxX - minX);
		const h = Math.max(1, maxY - minY);
		const merged = mergeInherited(inherited, props);
		const fill = resolveFill(merged, true);
		const stroke = resolveStroke(merged);
		const node: ShapeNode = {
			id: nextNodeId(),
			name: elementName(element, 'Polygon'),
			type: 'shape',
			shape: 'polygon',
			visible: !isHidden(props),
			locked: false,
			transform: parseTransformAttr(props.get('transform'), minX, minY),
			opacity: parseOpacity(props.get('opacity'), 1),
			width: clamp(round3(w), 0.001, MAX_NODE_SIDE),
			height: clamp(round3(h), 0.001, MAX_NODE_SIDE),
			points: clamp(pairCount, 3, 64)
		};
		if (fill !== undefined) node.fill = fill;
		if (stroke !== undefined) node.stroke = stroke;
		return node;
	};

	const convertElement = (element: XmlElement, inherited: InheritedStyle): Node | null => {
		if (NON_DRAWABLE_ELEMENTS.has(element.name)) return null;
		const props = readLocalProps(element);

		if (element.name === 'g') {
			const ownUnsupported = directUnsupportedReason(element, props);
			if (ownUnsupported !== null) {
				return makeFallbackSvgNode(element, ownUnsupported);
			}
			const nextInherited = mergeInherited(inherited, props);
			const children: Node[] = [];
			for (const child of element.children) {
				if (child.kind !== 'element') continue;
				const converted = convertElement(child, nextInherited);
				if (converted) children.push(converted);
			}
			if (children.length === 0) return null;
			const group: GroupNode = {
				id: nextNodeId(),
				name: elementName(element, 'Group'),
				type: 'group',
				visible: !isHidden(props),
				locked: false,
				transform: parseTransformAttr(props.get('transform'), 0, 0),
				opacity: parseOpacity(props.get('opacity'), 1),
				children
			};
			return group;
		}

		const unsupported = subtreeUnsupportedReason(element);
		if (unsupported !== null) {
			return makeFallbackSvgNode(element, unsupported);
		}

		switch (element.name) {
			case 'image':
				return convertImage(element, props);
			case 'text':
				return convertText(element, props, inherited);
			case 'path':
				return convertPath(element, props, inherited);
			case 'rect':
				return convertRect(element, props, inherited);
			case 'circle':
			case 'ellipse':
				return convertEllipseOrCircle(element, props, inherited);
			case 'polygon':
				return convertPolygon(element, props, inherited);
			default:
				warnings.push({
					code: 'skipped_element',
					message: `skipped unsupported <${element.name}> element`
				});
				return null;
		}
	};

	const rootStyle = mergeInherited({}, readLocalProps(root));
	const layers: Layer[] = [];
	let looseNodes: Node[] = [];

	const flushLooseNodes = (): void => {
		if (looseNodes.length === 0) return;
		layers.push({
			id: nextLayerId(),
			name: `Layer ${layers.length + 1}`,
			visible: true,
			locked: false,
			opacity: 1,
			children: looseNodes
		});
		looseNodes = [];
	};

	for (const child of root.children) {
		if (child.kind !== 'element') continue;
		if (NON_DRAWABLE_ELEMENTS.has(child.name)) continue;

		if (child.name === 'g') {
			flushLooseNodes();
			const props = readLocalProps(child);
			const ownUnsupported = directUnsupportedReason(child, props);
			const layerName = elementName(child, `Layer ${layers.length + 1}`);
			if (ownUnsupported !== null) {
				layers.push({
					id: nextLayerId(),
					name: layerName,
					visible: !isHidden(props),
					locked: false,
					opacity: parseOpacity(props.get('opacity'), 1),
					children: [makeFallbackSvgNode(child, ownUnsupported)]
				});
				continue;
			}
			const nextInherited = mergeInherited(rootStyle, props);
			const children: Node[] = [];
			for (const grand of child.children) {
				if (grand.kind !== 'element') continue;
				const converted = convertElement(grand, nextInherited);
				if (converted) children.push(converted);
			}
			const hasTransform = Boolean(props.get('transform'));
			const layerChildren: Node[] =
				hasTransform && children.length > 0
					? [
							{
								id: nextNodeId(),
								name: layerName,
								type: 'group',
								visible: true,
								locked: false,
								transform: parseTransformAttr(props.get('transform'), 0, 0),
								opacity: 1,
								children
							}
						]
					: children;
			layers.push({
				id: nextLayerId(),
				name: layerName,
				visible: !isHidden(props),
				locked: false,
				opacity: parseOpacity(props.get('opacity'), 1),
				children: layerChildren
			});
		} else {
			const converted = convertElement(child, rootStyle);
			if (converted) looseNodes.push(converted);
		}
	}
	flushLooseNodes();

	return {
		width,
		height,
		layers,
		assets,
		binaryPayloads,
		warnings
	};
}
