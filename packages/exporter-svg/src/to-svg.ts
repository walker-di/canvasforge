/**
 * `toSVG` (plan section 2.7, CF-207): one scene of a CanvasForge document as
 * a standalone SVG document, drawn with the same maths as the Pixi renderer
 * (`renderScene`), from core helpers only. No DOM, no Pixi, no clock: a pure
 * function of its inputs, byte-identical for the same input.
 */
import {
	proceduralFontFamily,
	proceduralPrimitives,
	PathDataError,
	applyTemplateVariables,
	resolveTemplate,
	clampCornerRadius,
	colorAdjustmentMatrix,
	decodeDataUrl,
	decodeUtf8,
	encodeBase64,
	invertMatrix,
	isNeutralFilter,
	layerCameraTransform,
	layoutText,
	linearGradientLine,
	localMatrix,
	multiplyMatrix,
	nodeBounds,
	nodeIntrinsicSize,
	parseHexColor,
	parsePathData,
	pathBounds,
	placeImage,
	resolveNodeState,
	sampleNormRect,
	sampleNumber,
	sanitizeFontFamily,
	sceneMasks,
	shapeVertices,
	transformRectBounds,
	truncateLayout,
	unionRects,
	IDENTITY_MATRIX,
	type AssetRef,
	type CFDocument,
	type Filter,
	type ImageNode,
	type Layer,
	type Matrix,
	type Node,
	type NodeState,
	type Paint,
	type PathCommand,
	type PathNode,
	type ProceduralNode,
	type Rect,
	type Scene,
	type ShapeNode,
	type Stroke,
	type SvgNode,
	type TextLayout,
	type TextMeasurer,
	type TextNode,
	type TextStyle
} from '@canvasforge/core';
import { embedSvg } from './embed.js';
import { IdAllocator, element, isIdentityAttr, matrixAttr, num, text as escapeText } from './format.js';
import { sniffImage } from './image-info.js';

// ---------------------------------------------------------------- public types

/**
 * Gaussian standard deviation per unit of a `blur` filter's strength (both
 * in node px). PixiJS 8.23's `BlurFilter` (4 passes of a 5-tap kernel whose
 * spacing follows the strength) spreads a step edge like a Gaussian of
 * about 1.39 x strength. Measured in Chromium with the renderer
 * (exporter-svg `parity.browser.test.ts`, "blur calibration": the distance
 * between the 15.87 % and 84.13 % crossings of a blurred edge is 2 sigma;
 * 1.39 +- 0.03 for strengths 4 to 24 output px, slightly more below that).
 */
export const BLUR_SIGMA_PER_STRENGTH = 1.39;

/**
 * Gaussian standard deviation per unit of a `drop_shadow` filter's `blur`
 * (node px). pixi-filters 6.1's `DropShadowFilter` blurs with a 3-pass
 * Kawase blur that also samples half a pixel around each tap, so its
 * spread is about `1.33 * blur + 1` OUTPUT px for any `blur > 0` (see
 * {@link DROP_SHADOW_SIGMA_BASE_PX}); `blur` 0 is a hard edge. Measured like
 * {@link BLUR_SIGMA_PER_STRENGTH} (blur 1 to 16).
 */
export const DROP_SHADOW_SIGMA_PER_BLUR = 1.33;

/** The constant part of a blurred drop shadow's spread, in output px (see {@link DROP_SHADOW_SIGMA_PER_BLUR}). */
export const DROP_SHADOW_SIGMA_BASE_PX = 1;

/** Why a node was not drawn as the document describes it. */
export type SvgExportWarningReason =
	/** A video, 3D or chroma-keyed node without a `rasterize` callback: a placeholder was drawn. */
	| 'not_expressible'
	/** `rasterize` rejected or did not return a raster `data:` URL: a placeholder was drawn. */
	| 'rasterize_failed'
	/** The node's asset is not in `doc.assets` (or an image variable names no asset): a placeholder was drawn. */
	| 'asset_missing'
	/** The asset's `src` is not a `data:` URL and no `loadAsset` was given, or `loadAsset` failed: a placeholder was drawn. */
	| 'asset_unavailable'
	/**
	 * The asset's bytes are not a PNG, JPEG, GIF or WebP image (image nodes), not acceptable SVG, or
	 * an SVG that would nest deeper than core `parseXml` reads once embedded (svg nodes): a placeholder was drawn.
	 */
	| 'asset_invalid'
	/** An embedded SVG `<style>` selector could not be scoped exactly and was left out: the asset may draw differently. */
	| 'asset_style_dropped'
	/** `textAsPaths`: the fonts have no glyph for some drawn characters (emoji, symbols), drawn as `.notdef` boxes. */
	| 'glyph_missing'
	/** Malformed path data: the path draws nothing (as in the renderer), so the export still matches the preview. */
	| 'path_invalid';

/** One entry of {@link SvgExportResult.warnings}. */
export interface SvgExportWarning {
	nodeId: string;
	type: Node['type'];
	reason: SvgExportWarningReason;
	/** English explanation (for logs and status lines). */
	message: string;
}

/** What {@link ToSvgOptions.rasterize} is asked to draw. */
export interface RasterizeRequest {
	sceneId: string;
	/** The scene-local time of the export. */
	localMs: number;
	/**
	 * The box the image is placed on, node-local px (before the node's
	 * transform): `0, 0, width, height` for sized nodes, the union of the
	 * children's bounds for a group, grown on every side by what the node's
	 * blur and drop-shadow filters draw outside it. The raster must cover
	 * exactly this box, drawing the node without its transform, opacity,
	 * blend mode and mask (the SVG applies those) but with its filters.
	 */
	box: Rect;
	/**
	 * Output px per node px where the image is drawn: the larger axis scale
	 * of the node's transform with its groups, the scene camera and the
	 * `width` / `height` output size (`1` for an unscaled node without a
	 * camera zoom). A raster of `box * scale` px matches the output 1:1.
	 */
	scale: number;
}

/** A font embedded as an `@font-face` rule (see {@link ToSvgOptions.fontFaces}). */
export interface SvgFontFace {
	family: string;
	/** CSS weight; default 400. */
	weight?: number;
	/** Default `'normal'`. */
	style?: 'normal' | 'italic';
	/** A `data:font/(woff|woff2|ttf|otf|sfnt);base64,` or `data:application/(font-woff|x-font-ttf|x-font-otf|octet-stream);base64,` URL. */
	src: string;
	/** CSS `format()` hint, e.g. `'woff'`. */
	format?: 'woff' | 'woff2' | 'truetype' | 'opentype';
	/** CSS `unicode-range`, e.g. `'U+0000-00FF'`. */
	unicodeRange?: string;
}

/** Options of {@link toSVG} and {@link toSVGDetailed}. */
export interface ToSvgOptions {
	/** Scene-local time drawn (keyframes, effects, clip windows, typewriter). Finite. Default 0. */
	localMs?: number;
	/**
	 * The text measurer of the layout (core `layoutText`). Required when the
	 * exported layers contain a text node; use the one the preview used (the
	 * renderer's canvas measurer in a browser, `createOpenTypeMeasurer` on a
	 * server) so lines break the same way.
	 */
	measurer?: TextMeasurer;
	/**
	 * Draw text as glyph outlines (`<path>`) instead of `<text>`: needs a
	 * measurer with an `outline` method (`createOpenTypeMeasurer`). The
	 * output then needs no fonts. Default `false`.
	 */
	textAsPaths?: boolean;
	/**
	 * Draws a node SVG cannot express (video, model3d, any node
	 * with a chroma key) and resolves with a raster `data:image/(png|jpeg|gif|webp);base64,`
	 * URL covering `request.box` (renderer-pixi `createNodeRasterizer` does
	 * this in a browser). Without it such nodes are drawn as labelled
	 * placeholders and reported in the warnings.
	 */
	rasterize?: (nodeId: string, request: RasterizeRequest) => Promise<string>;
	/**
	 * Draw these nodes through {@link ToSvgOptions.rasterize} too, although
	 * SVG can express them: for a consumer of the SVG that cannot draw some
	 * of its features (`@canvasforge/exporter-pdf` rasterizes nodes with
	 * filters this way, as svg2pdf.js draws no SVG filters). Called once per
	 * drawn node, groups included (a group that returns `true` is drawn as one
	 * raster with its children). Ignored without `rasterize`.
	 */
	rasterizeIf?: (node: Node) => boolean;
	/**
	 * Bytes of an asset (image and svg nodes). The exporter never fetches
	 * anything itself: an asset whose `src` is a `data:` URL is decoded
	 * directly, any other `src` (`asset:` bundle paths, `https:` URLs, blob
	 * URLs) only through this callback. It may resolve with the bytes or with a
	 * `data:` URL. Without it, or when it rejects, the node draws a
	 * placeholder and a warning is reported.
	 */
	loadAsset?: (asset: AssetRef) => Promise<Uint8Array | string>;
	/** Export `guide` layers too. Default `false` (guide layers never export). */
	includeGuides?: boolean;
	/**
	 * Apply the scene's camera rect at `localMs` (as `Renderer.renderAt`
	 * does). Default `false`: the whole scene canvas, like `renderScene`.
	 */
	camera?: boolean;
	/**
	 * Template values (core `applyTemplateVariables`, strict: a value that does
	 * not fit its variable rejects with core `TemplateError`) applied before
	 * export. Default: none, the template view of the renderer (core
	 * `resolveTemplate(doc, null)`): text is drawn as written, image variables
	 * and colour bindings use their defaults.
	 */
	variables?: Record<string, string>;
	/** Output `width` attribute, px; default the scene width. The `viewBox` stays the scene, so the scene is stretched (like a renderer of that size). */
	width?: number;
	/** Output `height` attribute, px; default the scene height. */
	height?: number;
	/** Paint the scene background. Default `true` (`false` matches a `transparent` renderer). */
	background?: boolean;
	/**
	 * Fonts embedded as `@font-face` rules in a `<style>` (an SVG shown as an
	 * image cannot reach the page's fonts). Only `data:` font URLs are
	 * accepted. Default none: the viewer's fonts are used.
	 */
	fontFaces?: readonly SvgFontFace[];
}

/** Result of {@link toSVGDetailed}. */
export interface SvgExportResult {
	svg: string;
	/** Nodes drawn differently from the document (placeholders, failed assets, malformed paths), in document order. */
	warnings: SvgExportWarning[];
}

/** Code of an {@link SvgExportError}. */
export type SvgExportErrorCode = 'unknown_scene' | 'measurer_required' | 'outlines_required' | 'invalid_option';

/** Thrown (the promise rejects) for an export that cannot run at all. */
export class SvgExportError extends Error {
	readonly code: SvgExportErrorCode;

	constructor(code: SvgExportErrorCode, message: string) {
		super(message);
		this.name = 'SvgExportError';
		this.code = code;
	}
}

/** A measurer that can draw glyph outlines (`createOpenTypeMeasurer`). */
interface OutlineMeasurer extends TextMeasurer {
	outline(text: string, style: TextStyle, x: number, baseline: number): string;
	/** Outlines split by synthetic emboldening (see `OpenTypeMeasurer.outlineParts`). */
	outlineParts?(text: string, style: TextStyle, x: number, baseline: number): { d: string; embolden: number }[];
	hasGlyph?(char: string, style: TextStyle): boolean;
}

// ---------------------------------------------------------------- constants matching the renderer

/** Placeholder fill and outline (renderer-pixi `placeholder`). */
const PLACEHOLDER_FILL = '#64748b';
const PLACEHOLDER_FILL_ALPHA = 0.35;
const PLACEHOLDER_STROKE = '#94a3b8';
const PLACEHOLDER_STROKE_WIDTH = 2;
/** PixiJS's default stroke `miterLimit` (SVG's default is 4). */
const MITER_LIMIT = 10;

const BLEND_CSS: Readonly<Record<NonNullable<Node['blendMode']>, string>> = {
	normal: 'normal',
	multiply: 'multiply',
	screen: 'screen',
	add: 'plus-lighter',
	overlay: 'overlay'
};

/** Characters that never need a glyph: whitespace (drawn as advances) and default-ignorable code points (hidden). */
const WHITESPACE_OR_IGNORABLE = /^[\s\p{Default_Ignorable_Code_Point}]$/u;

const RASTER_DATA_URL = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]*={0,2}$/u;
const FONT_DATA_URL = /^data:(?:font\/(?:woff2?|ttf|otf|sfnt)|application\/(?:font-woff2?|x-font-ttf|x-font-otf|font-sfnt|octet-stream));base64,[A-Za-z0-9+/]*={0,2}$/u;
const UNICODE_RANGE = /^U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?(?:\s*,\s*U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?)*$/u;

// ---------------------------------------------------------------- small helpers

/** `#rrggbb` (lower case) and alpha of a document colour, like the renderer's `parseHexColor`. */
function color(value: string): { hex: string; alpha: number } {
	const { rgb, alpha } = parseHexColor(value);
	return { hex: `#${rgb.toString(16).padStart(6, '0')}`, alpha };
}

/** Opacity attribute value, or `undefined` when fully opaque. */
function opacity(value: number): string | undefined {
	const clamped = Math.min(1, Math.max(0, value));
	return clamped >= 1 ? undefined : num(clamped);
}

/**
 * A family name safe inside a quoted CSS string in an attribute or `<style>`:
 * the renderer's `sanitizeFontFamily` (controls become spaces), then every
 * character other than letters, marks, digits, spaces and `-_.'&+` becomes a
 * space (real family names keep their spelling; quotes, backslashes, `;{}()`
 * and `:` could otherwise end the string or read as `url(` / a scheme, which a
 * sanitiser drops).
 */
export function familyName(family: string): string {
	return sanitizeFontFamily(family)
		.replace(/[^\p{L}\p{M}\p{N} _.'&+-]/gu, ' ')
		.replace(/ {2,}/gu, ' ')
		.trim();
}

/** SVG `font-family` of a text run: the family (see {@link familyName}), then `sans-serif`. */
function fontFamily(family: string): string {
	const safe = familyName(family);
	return safe === '' ? 'sans-serif' : `"${safe}", sans-serif`;
}

function walk(nodes: readonly Node[], visit: (node: Node, ancestors: readonly Node[]) => void, ancestors: readonly Node[] = []): void {
	for (const node of nodes) {
		visit(node, ancestors);
		if (node.type === 'group') walk(node.children, visit, [...ancestors, node]);
	}
}

/** The asset id an image node draws (the renderer's `resolveImageAssetId`). */
function imageAssetId(doc: CFDocument, node: ImageNode): string | undefined {
	if (typeof node.assetId === 'string') return node.assetId;
	return doc.variables[node.assetId.var]?.default;
}

/** A filter SVG cannot express: a chroma key that changes pixels. */
function needsRaster(node: Node): boolean {
	if (node.type === 'video' || node.type === 'model3d') return true;
	return (node.filters ?? []).some((filter) => filter.type === 'chroma_key' && !isNeutralFilter(filter));
}

/**
 * Whether the renderer gives the node filters (any non-neutral one, chroma
 * key included). Such a node is drawn into a texture first: its content
 * composites there and its blend mode applies to the filter output
 * (renderer-pixi `buildNode`), so in the SVG it is one compositing unit.
 */
function hasRendererFilters(node: Node): boolean {
	return (node.filters ?? []).some((filter) => !isNeutralFilter(filter));
}

/** Which nodes are drawn from a raster: those SVG cannot express, and those the caller asks for (`rasterizeIf`). */
type RasterTest = (node: Node) => boolean;

/** A drawn element of its own in the SVG: a leaf, a rasterised node or a filtered group. */
function isUnit(node: Node, raster: RasterTest = needsRaster): boolean {
	return node.type !== 'group' || raster(node) || hasRendererFilters(node);
}

/** Whether a non-normal blend mode reaches a compositing unit inside `group` (whose own blend is `blend`). */
function blendsInside(group: Node, blend: NonNullable<Node['blendMode']>, raster: RasterTest = needsRaster): boolean {
	if (group.type !== 'group') return false;
	for (const child of group.children) {
		const own = child.blendMode ?? blend;
		if (isUnit(child, raster) ? own !== 'normal' : blendsInside(child, own, raster)) return true;
	}
	return false;
}

/** Whether the linear part of `m` is a rotation times a uniform scale (with or without a mirror). */
function isSimilarity(m: Matrix): boolean {
	const [a, b, c, d] = m;
	const tolerance = 1e-9 * (Math.abs(a) + Math.abs(b) + Math.abs(c) + Math.abs(d));
	return (Math.abs(a - d) <= tolerance && Math.abs(b + c) <= tolerance) || (Math.abs(a + d) <= tolerance && Math.abs(b - c) <= tolerance);
}

/** A box with non-negative size covering `0..width` x `0..height` (sizes may be negative). */
function normalizedBox(width: number, height: number): Rect {
	return { x: Math.min(0, width), y: Math.min(0, height), width: Math.abs(width), height: Math.abs(height) };
}

function pathData(commands: readonly PathCommand[]): string {
	let out = '';
	for (const command of commands) {
		switch (command.type) {
			case 'M':
			case 'L':
				out += `${command.type}${num(command.x)} ${num(command.y)}`;
				break;
			case 'C':
				out += `C${num(command.x1)} ${num(command.y1)} ${num(command.x2)} ${num(command.y2)} ${num(command.x)} ${num(command.y)}`;
				break;
			case 'Q':
				out += `Q${num(command.x1)} ${num(command.y1)} ${num(command.x)} ${num(command.y)}`;
				break;
			case 'Z':
				out += 'Z';
				break;
		}
	}
	return out;
}

// ---------------------------------------------------------------- the export

type Attributes = (readonly [string, string | undefined])[];

interface LoadedImage {
	kind: 'image';
	href: string;
	width: number;
	height: number;
}

interface LoadedSvg {
	kind: 'svg';
	markup: string;
}

type LoadedAsset = LoadedImage | LoadedSvg | { kind: 'error'; reason: SvgExportWarningReason; message: string };

/** What a node inherits from its layer and groups (see `Exporter.node`). */
interface NodeContext {
	/** Parent px to output px (the root camera included). */
	world: Matrix;
	/** Layer x group opacity. */
	alpha: number;
	/** Blend mode inherited from plain groups. */
	blend: NonNullable<Node['blendMode']>;
	/** Groups whose mask is pushed down to this subtree's compositing units. */
	masks: readonly Node[];
	/** Output depth of the node's `<g>` (the root `<svg>` is 1). */
	depth: number;
}

class Exporter {
	private readonly ids = new IdAllocator();
	private readonly defs: string[] = [];
	readonly warnings: SvgExportWarning[] = [];
	private readonly layouts = new Map<TextNode, TextLayout>();
	private readonly states = new Map<Node, NodeState>();
	private readonly parents = new Map<Node, Node | undefined>();
	private readonly assetCache = new Map<string, Promise<LoadedAsset>>();
	/** `<defs>` image ids by asset (id and src), see `imageDef`. */
	private readonly imageDefs = new Map<string, string>();
	private readonly masks: ReturnType<typeof sceneMasks>;
	private readonly byId = new Map<string, Node>();

	constructor(
		private readonly doc: CFDocument,
		private readonly scene: Scene,
		private readonly localMs: number,
		private readonly options: ToSvgOptions
	) {
		this.masks = sceneMasks(scene);
		for (const layer of scene.layers) {
			walk(layer.children, (node, ancestors) => {
				if (!this.byId.has(node.id)) this.byId.set(node.id, node);
				if (!this.parents.has(node)) this.parents.set(node, ancestors[ancestors.length - 1]);
			});
		}
	}

	private readonly forced = new Map<Node, boolean>();
	/** Whether the node is drawn from a raster: SVG cannot express it, or `rasterizeIf` asks for it (with a `rasterize` callback). */
	private readonly needsRaster = (node: Node): boolean => {
		if (needsRaster(node)) return true;
		const test = this.options.rasterizeIf;
		if (!test || !this.options.rasterize) return false;
		let forced = this.forced.get(node);
		if (forced === undefined) {
			forced = test(node) === true;
			this.forced.set(node, forced);
		}
		return forced;
	};

	private warn(node: Node, reason: SvgExportWarningReason, message: string): void {
		this.warnings.push({ nodeId: node.id, type: node.type, reason, message });
	}

	private state(node: Node): NodeState {
		let state = this.states.get(node);
		if (state === undefined) {
			state = resolveNodeState(node, this.localMs, this.scene.durationMs);
			this.states.set(node, state);
		}
		return state;
	}

	private layout(node: TextNode): TextLayout {
		let layout = this.layouts.get(node);
		if (layout === undefined) {
			const measurer = this.options.measurer as TextMeasurer;
			layout = layoutText({ text: node.text, runs: node.runs, base: node.base, paragraph: node.paragraph, width: node.width }, measurer);
			this.layouts.set(node, layout);
		}
		return layout;
	}

	/** Intrinsic size as the renderer uses it for the pivot (text: the laid-out height when `autoHeight`). */
	private size(node: Node): { width: number; height: number } {
		return nodeIntrinsicSize(node, (text) => this.layout(text).height);
	}

	private local(node: Node): Matrix {
		const size = this.size(node);
		return localMatrix(this.state(node), size.width, size.height);
	}

	/** Node px to scene px (layers have no transform; the camera is shared by every node, so it is left out). */
	private world(node: Node): Matrix {
		const parent = this.parents.get(node);
		return parent ? multiplyMatrix(this.world(parent), this.local(node)) : this.local(node);
	}

	/** Whether the node and all its groups are visible at this time (a mask target's visibility rule). */
	private shown(node: Node): boolean {
		for (let item: Node | undefined = node; item; item = this.parents.get(item)) if (!this.state(item).visible) return false;
		return true;
	}

	// ------------------------------------------------------------ assets

	private loadAsset(asset: AssetRef): Promise<LoadedAsset> {
		const key = `${asset.id}\u0000${asset.src}`;
		let pending = this.assetCache.get(key);
		if (pending === undefined) {
			pending = this.readAsset(asset);
			this.assetCache.set(key, pending);
		}
		return pending;
	}

	/** Id of the `<image>` in `<defs>` holding a raster asset's data at its own size; added on first use. */
	private imageDef(asset: AssetRef, loaded: LoadedImage): string {
		const key = `${asset.id}\u0000${asset.src}`;
		let id = this.imageDefs.get(key);
		if (id === undefined) {
			id = this.ids.id(asset.id, 'image');
			this.imageDefs.set(key, id);
			this.defs.push(
				element('image', [
					['id', id],
					['width', num(loaded.width)],
					['height', num(loaded.height)],
					['preserveAspectRatio', 'none'],
					['href', loaded.href]
				])
			);
		}
		return id;
	}

	private async readAsset(asset: AssetRef): Promise<LoadedAsset> {
		let bytes: Uint8Array;
		const decoded = asset.src.startsWith('data:') ? decodeDataUrl(asset.src) : null;
		if (decoded) bytes = decoded.bytes;
		else if (this.options.loadAsset) {
			try {
				const loaded = await this.options.loadAsset(asset);
				if (typeof loaded === 'string') {
					const fromUrl = decodeDataUrl(loaded);
					if (!fromUrl) return { kind: 'error', reason: 'asset_invalid', message: `loadAsset returned a string that is not a data: URL for asset "${asset.id}"` };
					bytes = fromUrl.bytes;
				} else if (loaded instanceof Uint8Array) bytes = loaded;
				else return { kind: 'error', reason: 'asset_invalid', message: `loadAsset returned neither bytes nor a data: URL for asset "${asset.id}"` };
			} catch (error) {
				return { kind: 'error', reason: 'asset_unavailable', message: `asset "${asset.id}" could not be loaded: ${error instanceof Error ? error.message : String(error)}` };
			}
		} else {
			return { kind: 'error', reason: 'asset_unavailable', message: `asset "${asset.id}" is not a data: URL and no loadAsset callback was given` };
		}
		if (asset.kind === 'svg') return { kind: 'svg', markup: decodeUtf8(bytes) };
		const info = sniffImage(bytes);
		if (!info) return { kind: 'error', reason: 'asset_invalid', message: `asset "${asset.id}" is not a PNG, JPEG, GIF or WebP image` };
		return { kind: 'image', href: `data:${info.mime};base64,${encodeBase64(bytes)}`, width: info.width, height: info.height };
	}

	// ------------------------------------------------------------ paints

	/** `fill` attributes of a paint over `box` (node px), with `alpha` multiplied into `fill-opacity`. */
	private fill(owner: string, paint: Paint | undefined, box: Rect, alpha: number): Attributes {
		if (paint === undefined) return [['fill', 'none']];
		if (typeof paint === 'string') {
			const { hex, alpha: a } = color(paint);
			return [
				['fill', hex],
				['fill-opacity', opacity(a * alpha)]
			];
		}
		const id = this.ids.id(owner, 'fill');
		const stops = [...paint.stops]
			.sort((a, b) => a.offset - b.offset)
			.map((stop) => {
				const { hex, alpha: a } = color(stop.color);
				return element('stop', [
					['offset', num(Math.min(1, Math.max(0, stop.offset)))],
					['stop-color', hex],
					['stop-opacity', opacity(a)]
				]);
			})
			.join('');
		if (paint.type === 'linear') {
			// The renderer's gradient line in node px (FillGradient textureSpace 'global').
			const line = linearGradientLine(box, paint.angle ?? 0);
			this.defs.push(
				element(
					'linearGradient',
					[
						['id', id],
						['gradientUnits', 'userSpaceOnUse'],
						['x1', num(line.start.x)],
						['y1', num(line.start.y)],
						['x2', num(line.end.x)],
						['y2', num(line.end.y)]
					],
					stops
				)
			);
		} else {
			// Centred in the shape bounds with radius 0.5 per axis (FillGradient textureSpace 'local').
			this.defs.push(
				element(
					'radialGradient',
					[
						['id', id],
						['gradientUnits', 'objectBoundingBox'],
						['cx', '0.5'],
						['cy', '0.5'],
						['r', '0.5']
					],
					stops
				)
			);
		}
		return [
			['fill', `url(#${id})`],
			['fill-opacity', opacity(alpha)]
		];
	}

	private stroke(stroke: Stroke | undefined, alpha: number): Attributes {
		if (!stroke || !(stroke.width > 0)) return [];
		const { hex, alpha: a } = color(stroke.color);
		const dash = (stroke.dash ?? []).filter((value) => Number.isFinite(value) && value >= 0);
		return [
			['stroke', hex],
			['stroke-opacity', opacity(a * alpha)],
			['stroke-width', num(stroke.width)],
			['stroke-linecap', stroke.cap === 'round' ? 'round' : undefined],
			['stroke-linejoin', stroke.join === 'round' ? 'round' : undefined],
			['stroke-miterlimit', stroke.join === 'round' ? undefined : String(MITER_LIMIT)],
			['stroke-dasharray', dash.length > 0 && dash.some((value) => value > 0) ? dash.map((value) => num(value)).join(' ') : undefined]
		];
	}

	/** The geometry element of a shape, with `paint` attributes. */
	private shapeElement(node: ShapeNode, paint: Attributes): string {
		if (node.shape === 'rect') {
			const box = normalizedBox(node.width, node.height);
			const radius = clampCornerRadius(node);
			return element('rect', [
				['x', box.x === 0 ? undefined : num(box.x)],
				['y', box.y === 0 ? undefined : num(box.y)],
				['width', num(box.width)],
				['height', num(box.height)],
				['rx', radius > 0 ? num(radius) : undefined],
				['ry', radius > 0 ? num(radius) : undefined],
				...paint
			]);
		}
		if (node.shape === 'ellipse') {
			return element('ellipse', [
				['cx', num(node.width / 2)],
				['cy', num(node.height / 2)],
				['rx', num(Math.abs(node.width) / 2)],
				['ry', num(Math.abs(node.height) / 2)],
				...paint
			]);
		}
		const vertices = shapeVertices(node.shape, node.width, node.height, node.points, node.innerRatio);
		const points: string[] = [];
		for (let i = 0; i + 1 < vertices.length; i += 2) points.push(`${num(vertices[i] as number)},${num(vertices[i + 1] as number)}`);
		return element('polygon', [['points', points.join(' ')], ...paint]);
	}

	/** Parsed path commands, or `null` (with one warning) for malformed data. */
	private pathCommands(node: PathNode, warn: boolean): PathCommand[] | null {
		try {
			return parsePathData(node.d);
		} catch (error) {
			if (!(error instanceof PathDataError)) throw error;
			if (warn) this.warn(node, 'path_invalid', `path "${node.id}" has malformed data and is not drawn: ${error.message}`);
			return null;
		}
	}

	// ------------------------------------------------------------ masks

	/** Mask target geometry painted `paint` (its fill and/or stroke area: the renderer's stencil is the target's coverage, whatever its colours). */
	private maskShape(target: Node, paint: string): string {
		const attributes = (fill: Paint | undefined, stroke: Stroke | undefined): Attributes => {
			const out: Attributes = [['fill', fill !== undefined ? paint : 'none']];
			if (stroke && stroke.width > 0) out.push(...this.stroke({ ...stroke, color: paint, dash: [] }, 1));
			return out;
		};
		if (target.type === 'shape') return this.shapeElement(target, attributes(target.fill, target.stroke));
		if (target.type === 'path') {
			const commands = this.pathCommands(target, false);
			if (!commands || commands.length === 0) return '';
			return element('path', [['d', pathData(commands)], ...attributes(target.fill, target.stroke)]);
		}
		return '';
	}

	/**
	 * The `<mask>` of the masks of `owners` (the node's own and those of
	 * ancestor groups pushed down to it, see `node`), intersected, in the
	 * user space of the element that references it (`world`: that space to
	 * scene px). `''` when there is none, `undefined` when the element cannot
	 * be drawn (degenerate space). `unit` names the generated ids.
	 */
	private mask(owners: readonly Node[], world: Matrix, unit: Node): string | undefined {
		if (owners.length === 0) return '';
		const inverse = invertMatrix(world);
		if (!inverse) return undefined;
		const sceneBox = { x: 0, y: 0, width: this.sceneSize().width, height: this.sceneSize().height };
		const rootInverse = invertMatrix(this.root);
		const coverBox = rootInverse ? (unionRects([sceneBox, transformRectBounds(rootInverse, sceneBox)]) ?? sceneBox) : sceneBox;
		const region = transformRectBounds(inverse, coverBox);
		const regionAttributes: Attributes = [
			['x', num(region.x)],
			['y', num(region.y)],
			['width', num(region.width)],
			['height', num(region.height)]
		];
		const ids = owners.map((_owner, index) => this.ids.id(unit.id, index === 0 ? 'mask' : `mask-${index + 1}`));
		owners.forEach((owner, index) => {
			const link = this.masks.links.get(owner.id) as NonNullable<ReturnType<typeof this.masks.links.get>>;
			const target = this.byId.get(link.nodeId) as Node;
			// Mask content: the target in scene px brought into the element's px.
			const toNode = multiplyMatrix(inverse, this.world(target));
			const place = (shape: string): string => (shape === '' ? '' : isIdentityAttr(toNode) ? shape : element('g', [['transform', matrixAttr(toNode)]], shape));
			const shown = this.shown(target);
			// Luminance mask: white shows, black hides. Inverse: everything except the target's coverage.
			let content = link.inverse
				? element('rect', [...regionAttributes, ['fill', '#ffffff']]) + (shown ? place(this.maskShape(target, '#000000')) : '')
				: shown
					? place(this.maskShape(target, '#ffffff'))
					: '';
			// Several masks: each one's content is masked by the next one (an intersection).
			const next = ids[index + 1];
			if (next !== undefined && content !== '') content = element('g', [['mask', `url(#${next})`]], content);
			this.defs.push(element('mask', [['id', ids[index] as string], ['maskUnits', 'userSpaceOnUse'], ...regionAttributes, ['maskContentUnits', 'userSpaceOnUse']], content));
		});
		return `url(#${ids[0] as string})`;
	}

	// ------------------------------------------------------------ filters

	/** Node-local bounds of what a node draws (before filters), for the filter region. */
	private contentBounds(node: Node): Rect {
		switch (node.type) {
			case 'group': {
				const rects: Rect[] = [];
				for (const child of node.children) {
					const rect = nodeBounds(child, this.localMs, this.scene.durationMs, (text) => this.layout(text).height);
					if (rect) rects.push(rect);
				}
				return unionRects(rects) ?? { x: 0, y: 0, width: 0, height: 0 };
			}
			case 'path': {
				const commands = this.pathCommands(node, false);
				const box = commands && commands.length > 0 ? pathBounds(commands) : { x: 0, y: 0, width: 0, height: 0 };
				const half = node.stroke && node.stroke.width > 0 ? node.stroke.width : 0;
				return { x: box.x - half, y: box.y - half, width: box.width + 2 * half, height: box.height + 2 * half };
			}
			case 'text': {
				const layout = this.layout(node);
				let minX = 0;
				let maxX = Math.max(0, node.width);
				for (const line of layout.lines) {
					for (const run of line.runs) {
						minX = Math.min(minX, run.x);
						maxX = Math.max(maxX, run.x + run.width);
					}
				}
				return { x: minX, y: 0, width: maxX - minX, height: Math.max(layout.height, this.size(node).height) };
			}
			case 'shape': {
				const box = normalizedBox(node.width, node.height);
				const half = node.stroke && node.stroke.width > 0 ? node.stroke.width : 0;
				return { x: box.x - half, y: box.y - half, width: box.width + 2 * half, height: box.height + 2 * half };
			}
			case 'audio':
				return { x: 0, y: 0, width: 0, height: 0 };
			default:
				return normalizedBox(node.width, node.height);
		}
	}

	/** What a node's blur and drop-shadow filters draw outside its content, node px (0 when none does). */
	private filterPad(filters: readonly Filter[]): number {
		let pad = 0;
		for (const filter of filters) {
			if (isNeutralFilter(filter)) continue;
			if (filter.type === 'blur') pad += 3 * Math.max(0, sampleNumber(filter.strength, this.localMs)) * BLUR_SIGMA_PER_STRENGTH;
			else if (filter.type === 'drop_shadow') pad += 3 * Math.max(0, filter.blur) * DROP_SHADOW_SIGMA_PER_BLUR + DROP_SHADOW_SIGMA_BASE_PX * 3 + Math.max(Math.abs(filter.offsetX), Math.abs(filter.offsetY));
		}
		return pad > 0 ? pad + 2 : 0;
	}

	/** Whether the node's blur or drop-shadow blur draws now (then it depends on the axes it runs along). */
	private blursNow(filters: readonly Filter[]): boolean {
		return filters.some(
			(filter) => !isNeutralFilter(filter) && ((filter.type === 'blur' && sampleNumber(filter.strength, this.localMs) > 0) || (filter.type === 'drop_shadow' && filter.blur > 0))
		);
	}

	/**
	 * The `<filter>` of a node's filters (chroma keys excluded), or
	 * `undefined` when none applies. `linear` `null`: the filter runs in the
	 * node's own px (exact when the node's world matrix is a similarity:
	 * the renderer blurs along the output axes, a node-space blur turns with
	 * the node). Otherwise the filter runs in scene px on an element without
	 * the node's transform and `linear` is the node's px to scene px, so the
	 * blur follows the renderer exactly: `strength * |(a, c)|` along x and
	 * `strength * |(b, d)|` along y, a drop shadow's offset turned and its
	 * blur scaled by `sqrt|det|`. `outputScale`: output px per user unit.
	 */
	private filter(node: Node, filters: readonly Filter[], outputScale: number, linear: Matrix | null): string | undefined {
		const primitives: string[] = [];
		let previous = 'SourceGraphic';
		let pad = 0;
		const scale = linear ? Math.sqrt(Math.abs(linear[0] * linear[3] - linear[1] * linear[2])) : 1;
		filters.forEach((filter, index) => {
			if (isNeutralFilter(filter) || filter.type === 'chroma_key') return;
			const result = `f${index}`;
			switch (filter.type) {
				case 'blur': {
					const sigma = Math.max(0, sampleNumber(filter.strength, this.localMs)) * BLUR_SIGMA_PER_STRENGTH;
					if (!(sigma > 0)) return;
					const sx = linear ? sigma * Math.hypot(linear[0], linear[2]) : sigma;
					const sy = linear ? sigma * Math.hypot(linear[1], linear[3]) : sigma;
					pad += 3 * Math.max(sx, sy);
					primitives.push(element('feGaussianBlur', [['in', previous], ['stdDeviation', num(sx) === num(sy) ? num(sx) : `${num(sx)} ${num(sy)}`], ['result', result]]));
					break;
				}
				case 'color':
				case 'color_matrix': {
					const matrix = filter.type === 'color' ? colorAdjustmentMatrix(filter) : filter.matrix;
					primitives.push(
						element('feColorMatrix', [
							['in', previous],
							['type', 'matrix'],
							['values', matrix.map((value) => num(value, 6)).join(' ')],
							['result', result]
						])
					);
					break;
				}
				case 'drop_shadow': {
					const { hex, alpha } = color(filter.color);
					// The renderer scales the blur by sqrt|det world|; the Kawase base spread is in output px.
					const sigma = filter.blur > 0 ? filter.blur * DROP_SHADOW_SIGMA_PER_BLUR * scale + DROP_SHADOW_SIGMA_BASE_PX / outputScale : 0;
					const dx = linear ? linear[0] * filter.offsetX + linear[2] * filter.offsetY : filter.offsetX;
					const dy = linear ? linear[1] * filter.offsetX + linear[3] * filter.offsetY : filter.offsetY;
					pad += 3 * sigma + Math.max(Math.abs(dx), Math.abs(dy));
					primitives.push(
						element('feDropShadow', [
							['in', previous],
							['dx', num(dx)],
							['dy', num(dy)],
							['stdDeviation', num(sigma)],
							['flood-color', hex],
							['flood-opacity', num(Math.min(1, Math.max(0, filter.alpha * alpha)))],
							['result', result]
						])
					);
					break;
				}
			}
			previous = result;
		});
		if (primitives.length === 0) return undefined;
		const box = linear ? transformRectBounds(linear, this.contentBounds(node)) : this.contentBounds(node);
		const margin = pad + 4 + 0.05 * Math.max(box.width, box.height);
		const id = this.ids.id(node.id, 'filter');
		this.defs.push(
			element(
				'filter',
				[
					['id', id],
					['filterUnits', 'userSpaceOnUse'],
					['x', num(box.x - margin)],
					['y', num(box.y - margin)],
					['width', num(box.width + 2 * margin)],
					['height', num(box.height + 2 * margin)],
					['color-interpolation-filters', 'sRGB']
				],
				primitives.join('')
			)
		);
		return `url(#${id})`;
	}

	// ------------------------------------------------------------ content

	private placeholder(node: Node, box: Rect, alpha: number, reason: string): string {
		const inset = PLACEHOLDER_STROKE_WIDTH / 2;
		const name = node.name ? `${node.type} "${node.name}"` : node.type;
		const fill = element('rect', [
			['x', box.x === 0 ? undefined : num(box.x)],
			['y', box.y === 0 ? undefined : num(box.y)],
			['width', num(box.width)],
			['height', num(box.height)],
			['fill', PLACEHOLDER_FILL],
			['fill-opacity', num(PLACEHOLDER_FILL_ALPHA * alpha)]
		]);
		const outline =
			box.width > 2 * inset && box.height > 2 * inset
				? element('rect', [
						['x', num(box.x + inset)],
						['y', num(box.y + inset)],
						['width', num(box.width - 2 * inset)],
						['height', num(box.height - 2 * inset)],
						['fill', 'none'],
						['stroke', PLACEHOLDER_STROKE],
						['stroke-opacity', opacity(alpha)],
						['stroke-width', String(PLACEHOLDER_STROKE_WIDTH)]
					])
				: '';
		return element('g', [['data-canvasforge-placeholder', node.type]], `${element('title', [], escapeText(`${name}: ${reason}`))}${fill}${outline}`);
	}

	/** `world`: the node's px to output px before the output size (camera included). */
	private async rasterized(node: Node, alpha: number, world: Matrix): Promise<string> {
		const content = this.contentBounds(node);
		// The raster keeps the node's filters, so it must also cover what a blur or shadow draws outside the box.
		const pad = content.width > 0 && content.height > 0 ? this.filterPad(node.filters ?? []) : 0;
		const box = { x: content.x - pad, y: content.y - pad, width: content.width + 2 * pad, height: content.height + 2 * pad };
		const fallback = (reason: SvgExportWarningReason, message: string): string => {
			this.warn(node, reason, message);
			return this.placeholder(node, content, alpha, message);
		};
		const what = node.type === 'video' || node.type === 'model3d' ? `a ${node.type} node` : needsRaster(node) ? 'a chroma key' : 'this node for the target (rasterizeIf)';
		if (!this.options.rasterize) return fallback('not_expressible', `SVG cannot express ${what}; pass a rasterize callback to embed a raster`);
		if (!(box.width > 0 && box.height > 0)) return '';
		let href: string;
		try {
			const axis = Math.max(Math.hypot(world[0], world[1]), Math.hypot(world[2], world[3])) * this.outputScale;
			const scale = Number.isFinite(axis) && axis > 0 ? axis : 1;
			href = await this.options.rasterize(node.id, { sceneId: this.scene.id, localMs: this.localMs, box: { ...box }, scale });
		} catch (error) {
			return fallback('rasterize_failed', `rasterize failed: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (typeof href !== 'string' || !RASTER_DATA_URL.test(href)) return fallback('rasterize_failed', 'rasterize did not return a data:image/(png|jpeg|gif|webp);base64 URL');
		return element('image', [
			['x', num(box.x)],
			['y', num(box.y)],
			['width', num(box.width)],
			['height', num(box.height)],
			['preserveAspectRatio', 'none'],
			['opacity', opacity(alpha)],
			['href', href]
		]);
	}

	private textContent(node: TextNode, alpha: number, visibleChars: number | undefined): string {
		const full = this.layout(node);
		const layout = visibleChars === undefined ? full : truncateLayout(full, visibleChars);
		const outlines = this.options.textAsPaths ? (this.options.measurer as OutlineMeasurer) : undefined;
		let backgrounds = '';
		let glyphs = '';
		let decorations = '';
		const missing = new Set<string>();
		for (const line of layout.lines) {
			for (const run of line.runs) {
				const style = run.style;
				if (style.background) {
					const { hex, alpha: a } = color(style.background);
					backgrounds += element('rect', [
						['x', num(run.x)],
						['y', num(line.top)],
						['width', num(run.width)],
						['height', num(line.height)],
						['fill', hex],
						['fill-opacity', opacity(a * alpha)]
					]);
				}
				if (run.text.length === 0) continue;
				const { hex, alpha: a } = color(style.fill);
				if (outlines) {
					if (outlines.hasGlyph) {
						for (const char of run.text) {
							if (!WHITESPACE_OR_IGNORABLE.test(char) && !outlines.hasGlyph(char, style)) missing.add(char);
						}
					}
					const parts = outlines.outlineParts ? outlines.outlineParts(run.text, style, run.x, line.baseline) : [{ d: outlines.outline(run.text, style, run.x, line.baseline), embolden: 0 }];
					for (const { d, embolden } of parts) {
						if (d === '') continue;
						// Synthetic bold (the browser's, see OpenTypeMeasurer.outlineParts): the outline stroked
						// and filled as one shape, so its opacity is a group opacity on the path.
						glyphs +=
							embolden > 0
								? element('path', [
										['d', d],
										['fill', hex],
										['stroke', hex],
										['stroke-width', num(embolden)],
										['opacity', opacity(a * alpha)]
									])
								: element('path', [['d', d], ['fill', hex], ['fill-opacity', opacity(a * alpha)]]);
					}
				} else {
					glyphs += element(
						'text',
						[
							['x', num(run.x)],
							['y', num(line.baseline)],
							['xml:space', 'preserve'],
							['font-family', fontFamily(style.fontFamily)],
							['font-size', num(style.fontSize)],
							['font-weight', String(Math.round(style.fontWeight))],
							['font-style', style.italic ? 'italic' : undefined],
							['letter-spacing', style.letterSpacing !== 0 ? num(style.letterSpacing) : undefined],
							['fill', hex],
							['fill-opacity', opacity(a * alpha)],
							['style', 'white-space:pre']
						],
						// Canvas text (the renderer) draws tabs and other ASCII whitespace as spaces.
						escapeText(run.text.replace(/[\t\n\f\r]/gu, ' '))
					);
				}
				// Underline and strike-through as the renderer draws them (filled rects in the run colour).
				const thickness = Math.max(1, style.fontSize / 15);
				const rect = (y: number): string =>
					element('rect', [
						['x', num(run.x)],
						['y', num(y)],
						['width', num(run.width)],
						['height', num(thickness)],
						['fill', hex],
						['fill-opacity', opacity(a * alpha)]
					]);
				if (style.underline) decorations += rect(line.baseline + style.fontSize * 0.08);
				if (style.strike) decorations += rect(line.baseline - style.fontSize * 0.3 - thickness / 2);
			}
		}
		if (missing.size > 0) {
			const list = [...missing].map((char) => `U+${(char.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')}`).join(', ');
			this.warn(node, 'glyph_missing', `the fonts have no glyph for ${list}: drawn as .notdef boxes (the preview uses system fonts for them)`);
		}
		return backgrounds + glyphs + decorations;
	}

	private async imageContent(node: ImageNode, alpha: number): Promise<string> {
		const assetId = imageAssetId(this.doc, node);
		const asset = assetId === undefined ? undefined : this.doc.assets[assetId];
		if (!asset) {
			const message = assetId === undefined ? `image variable "${(node.assetId as { var: string }).var}" has no default asset` : `asset "${assetId}" is not in the document`;
			this.warn(node, 'asset_missing', message);
			return this.placeholder(node, normalizedBox(node.width, node.height), alpha, message);
		}
		const loaded = await this.loadAsset(asset);
		if (loaded.kind === 'error') {
			this.warn(node, loaded.reason, loaded.message);
			return this.placeholder(node, normalizedBox(node.width, node.height), alpha, loaded.message);
		}
		if (loaded.kind !== 'image') {
			const message = `asset "${asset.id}" is not a raster image`;
			this.warn(node, 'asset_invalid', message);
			return this.placeholder(node, normalizedBox(node.width, node.height), alpha, message);
		}
		const { frame, dest } = placeImage(loaded.width, loaded.height, node.width, node.height, node.fit, node.crop);
		if (!(dest.width > 0 && dest.height > 0)) return '';
		let tint: string | undefined;
		if (node.tint) {
			const { rgb } = parseHexColor(node.tint);
			const r = ((rgb >> 16) & 0xff) / 255;
			const g = ((rgb >> 8) & 0xff) / 255;
			const b = (rgb & 0xff) / 255;
			const id = this.ids.id(node.id, 'tint');
			// Sprite tint: the texture colour times the tint colour (alpha unchanged).
			this.defs.push(
				element(
					'filter',
					[
						['id', id],
						['x', '0'],
						['y', '0'],
						['width', '1'],
						['height', '1'],
						['color-interpolation-filters', 'sRGB']
					],
					element('feColorMatrix', [
						['type', 'matrix'],
						['values', `${num(r, 6)} 0 0 0 0 0 ${num(g, 6)} 0 0 0 0 0 ${num(b, 6)} 0 0 0 0 0 1 0`]
					])
				)
			);
			tint = `url(#${id})`;
		}
		// The picture's bytes once per asset (in <defs>), every image node a <use> of it: a page that shows one
		// picture many times stays one copy of the data (CF-505: 71 copies made a 41 MB page of the S6 scene).
		const image = element('use', [
			['href', `#${this.imageDef(asset, loaded)}`],
			['filter', tint]
		]);
		// The source frame (crop, cover) shown in the destination rect: a nested viewport clips the rest.
		return element(
			'svg',
			[
				['x', num(dest.x)],
				['y', num(dest.y)],
				['width', num(dest.width)],
				['height', num(dest.height)],
				['viewBox', `${num(frame.x)} ${num(frame.y)} ${num(frame.width)} ${num(frame.height)}`],
				['preserveAspectRatio', 'none'],
				['opacity', opacity(alpha)]
			],
			image
		);
	}

	/** `depth`: the depth the node's content starts at in the output (its own `<g>` + 1). */
	private async svgContent(node: SvgNode, alpha: number, depth: number): Promise<string> {
		const asset = this.doc.assets[node.assetId];
		if (!asset) {
			const message = `asset "${node.assetId}" is not in the document`;
			this.warn(node, 'asset_missing', message);
			return this.placeholder(node, normalizedBox(node.width, node.height), alpha, message);
		}
		const loaded = await this.loadAsset(asset);
		if (loaded.kind === 'error') {
			this.warn(node, loaded.reason, loaded.message);
			return this.placeholder(node, normalizedBox(node.width, node.height), alpha, loaded.message);
		}
		if (loaded.kind !== 'svg') {
			const message = `asset "${asset.id}" is not an SVG asset`;
			this.warn(node, 'asset_invalid', message);
			return this.placeholder(node, normalizedBox(node.width, node.height), alpha, message);
		}
		if (node.width === 0 || node.height === 0 || !Number.isFinite(node.width) || !Number.isFinite(node.height)) return '';
		const rootId = this.ids.id(node.id, 'svg');
		const flipped = !(node.width > 0 && node.height > 0);
		let nested: string | undefined;
		try {
			// The asset's ids get the root id as prefix. Should one of them equal an id the export
			// already wrote (a crafted document can aim for that), another prefix is taken; the ids
			// are then reserved, so later generated ids avoid them too.
			for (let attempt = 1; nested === undefined; attempt++) {
				const embedded = embedSvg(loaded.markup, node.recolor, {
					prefix: attempt === 1 ? `${rootId}-` : `${rootId}-${attempt}-`,
					rootId,
					width: Math.abs(node.width),
					height: Math.abs(node.height),
					alpha,
					vectorRequested: node.mode !== 'texture',
					depth: depth + (flipped ? 1 : 0)
				});
				if (embedded.ids.some((id) => this.ids.has(id))) continue;
				for (const id of embedded.ids) this.ids.reserve(id);
				if (embedded.droppedSelectors > 0) {
					this.warn(node, 'asset_style_dropped', `asset "${asset.id}": ${embedded.droppedSelectors} <style> selector(s) on id substrings could not be scoped and were left out`);
				}
				nested = embedded.markup;
			}
		} catch (error) {
			const message = `asset "${asset.id}" is not acceptable SVG: ${error instanceof Error ? error.message : String(error)}`;
			this.warn(node, 'asset_invalid', message);
			return this.placeholder(node, normalizedBox(node.width, node.height), alpha, message);
		}
		// A negative size flips the drawing about the node origin, like the renderer's sprite / graphics scale.
		if (!flipped) return nested;
		return element('g', [['transform', `matrix(${node.width < 0 ? -1 : 1} 0 0 ${node.height < 0 ? -1 : 1} 0 0)`]], nested);
	}

	/**
	 * A procedural node (CF-307) as vector SVG, drawn from the same core
	 * `proceduralPrimitives` as the renderer: rects (`rx` for rounded bars),
	 * circles, round-capped polylines and centred label `<text>` (outlined
	 * with `textAsPaths`, missing glyphs reported as `glyph_missing`), each
	 * carrying the node's effective alpha. Content that can leave the node
	 * box (particles, chart labels) is clipped to it like the renderer's mask.
	 */
	private proceduralContent(node: ProceduralNode, alpha: number): string {
		const frame = proceduralPrimitives(node, this.localMs);
		const outlines = this.options.textAsPaths ? (this.options.measurer as OutlineMeasurer | undefined) : undefined;
		const missing = new Set<string>();
		let body = '';
		for (const primitive of frame.primitives) {
			const a = opacity(primitive.alpha * alpha);
			switch (primitive.kind) {
				case 'rect':
					body += element('rect', [
						['x', num(primitive.x)],
						['y', num(primitive.y)],
						['width', num(primitive.width)],
						['height', num(primitive.height)],
						['rx', primitive.radius > 0 ? num(primitive.radius) : undefined],
						['ry', primitive.radius > 0 ? num(primitive.radius) : undefined],
						['fill', primitive.color],
						['fill-opacity', a]
					]);
					break;
				case 'circle':
					body += element('circle', [
						['cx', num(primitive.x)],
						['cy', num(primitive.y)],
						['r', num(primitive.r)],
						['fill', primitive.color],
						['fill-opacity', a]
					]);
					break;
				case 'polyline': {
					const points: string[] = [];
					for (let i = 0; i + 1 < primitive.points.length; i += 2) points.push(`${num(primitive.points[i]!)},${num(primitive.points[i + 1]!)}`);
					if (points.length < 2) break;
					body += element('polyline', [
						['points', points.join(' ')],
						['fill', 'none'],
						['stroke', primitive.color],
						['stroke-opacity', a],
						['stroke-width', num(primitive.width)],
						['stroke-linecap', 'round'],
						['stroke-linejoin', 'round']
					]);
					break;
				}
				case 'text': {
					if (outlines?.outline) {
						const style: TextStyle = { fontFamily: primitive.fontFamily, fontSize: primitive.size, fontWeight: 400, italic: false, fill: primitive.color, letterSpacing: 0 };
						if (outlines.hasGlyph) {
							for (const char of primitive.text) if (!WHITESPACE_OR_IGNORABLE.test(char) && !outlines.hasGlyph(char, style)) missing.add(char);
						}
						const width = outlines.measure(primitive.text, style).width;
						const d = outlines.outline(primitive.text, style, primitive.x - width / 2, primitive.y);
						if (d !== '') body += element('path', [['d', d], ['fill', primitive.color], ['fill-opacity', a]]);
						break;
					}
					body += element(
						'text',
						[
							['x', num(primitive.x)],
							['y', num(primitive.y)],
							['text-anchor', 'middle'],
							['xml:space', 'preserve'],
							['font-family', fontFamily(primitive.fontFamily)],
							['font-size', num(primitive.size)],
							['fill', primitive.color],
							['fill-opacity', a]
						],
						escapeText(primitive.text)
					);
					break;
				}
			}
		}
		if (missing.size > 0) {
			const list = [...missing].map((char) => `U+${(char.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')}`).join(', ');
			this.warn(node, 'glyph_missing', `the fonts have no glyph for ${list} in the labels: drawn as .notdef boxes (the preview uses system fonts for them)`);
		}
		if (!frame.clip || body === '') return body;
		const id = this.ids.id(node.id, 'clip');
		const box = normalizedBox(node.width, node.height);
		this.defs.push(
			element(
				'clipPath',
				[
					['id', id],
					['clipPathUnits', 'userSpaceOnUse']
				],
				element('rect', [
					['x', box.x === 0 ? undefined : num(box.x)],
					['y', box.y === 0 ? undefined : num(box.y)],
					['width', num(box.width)],
					['height', num(box.height)]
				])
			)
		);
		return element('g', [['clip-path', `url(#${id})`]], body);
	}

	/** The drawn content of a leaf in its own px. */
	private async leafContent(node: Node, alpha: number, state: NodeState, depth: number): Promise<string> {
		switch (node.type) {
			case 'shape': {
				const box = { x: 0, y: 0, width: node.width, height: node.height };
				return this.shapeElement(node, [...this.fill(node.id, node.fill, box, alpha), ...this.stroke(node.stroke, alpha)]);
			}
			case 'path': {
				const commands = this.pathCommands(node, true);
				if (!commands || commands.length === 0) return '';
				const bounds = pathBounds(commands);
				return element('path', [['d', pathData(commands)], ...this.fill(node.id, node.fill, bounds, alpha), ...this.stroke(node.stroke, alpha)]);
			}
			case 'text':
				return this.textContent(node, alpha, state.visibleChars);
			case 'image':
				return this.imageContent(node, alpha);
			case 'svg':
				return this.svgContent(node, alpha, depth);
			case 'procedural':
				return this.proceduralContent(node, alpha);
			default:
				return '';
		}
	}

	/**
	 * One node: a `<g>` with its local transform (anchor included), its
	 * filters, its mask and its blend mode. Opacity is not a group opacity:
	 * PixiJS multiplies a container's alpha into every drawn primitive, so the
	 * effective alpha (layer x groups x node) is written on each primitive
	 * (`fill-opacity`, `stroke-opacity`, `opacity`).
	 *
	 * Blend modes and masks follow the renderer's compositing. A PixiJS blend
	 * mode is per primitive and a stencil mask does not isolate, while in
	 * SVG `mix-blend-mode`, `mask` and `filter` on a `<g>` make it an
	 * isolated group. So a blend mode goes on the compositing units (leaves,
	 * rasterised nodes and filtered groups, which the renderer draws into a
	 * texture and blends as a whole), inherited from plain groups; and the mask
	 * of a plain group with a blend mode inside it is pushed down to those
	 * units (each one intersects its own mask with its groups' masks), so the
	 * blend still reaches the scene behind.
	 *
	 * A blur or blurred drop shadow on a node whose world matrix is not a
	 * similarity (rotation with non-uniform scale or skew) runs in scene px
	 * (see `filter`): the node's `<g>` then undoes the parent transforms and
	 * an inner `<g>` carries the node's world matrix.
	 */
	private async node(node: Node, context: NodeContext): Promise<string> {
		if (this.masks.targets.has(node.id)) return '';
		if (node.type === 'audio') return '';
		const state = this.state(node);
		if (!state.visible) return '';
		const alpha = context.alpha * state.opacity;
		if (!(alpha > 0)) return '';
		const local = this.local(node);
		const world = multiplyMatrix(context.world, local);
		const blend = node.blendMode ?? context.blend;
		const raster = this.needsRaster(node);
		const unit = isUnit(node, this.needsRaster);
		const filters = node.filters ?? [];
		// Scene-space filter: needs the parent transform to be invertible.
		const sceneWorld = this.cameraless(world);
		const parentInverse = invertMatrix(context.world);
		const sceneSpace = !raster && parentInverse !== null && this.blursNow(filters) && !isSimilarity(sceneWorld);
		const contentDepth = context.depth + (sceneSpace ? 2 : 1);
		const pending = this.masks.links.has(node.id) ? [node, ...context.masks] : context.masks;
		const applyMasks = unit || pending.length === 0 || !blendsInside(node, blend, this.needsRaster);
		let content: string;
		if (raster) content = await this.rasterized(node, alpha, world);
		else if (node.type === 'group') {
			const child: NodeContext = { world, alpha, blend: unit ? 'normal' : blend, masks: applyMasks ? [] : pending, depth: contentDepth };
			const parts: string[] = [];
			for (const item of node.children) parts.push(await this.node(item, child));
			content = parts.join('');
		} else content = await this.leafContent(node, alpha, state, contentDepth);
		if (content === '') return '';
		// The element's own user space (to scene px): the scene itself for a scene-space filter.
		const mask = applyMasks ? this.mask(pending, sceneSpace ? IDENTITY_MATRIX : multiplyMatrix(this.cameraless(context.world), local), node) : '';
		if (mask === undefined) return '';
		const style = unit && blend !== 'normal' ? `mix-blend-mode:${BLEND_CSS[blend]}` : undefined;
		if (sceneSpace) {
			const rootScale = Math.sqrt(Math.abs(this.root[0] * this.root[3] - this.root[1] * this.root[2])) * this.outputScale;
			const filter = this.filter(node, filters, rootScale > 0 ? rootScale : 1, sceneWorld);
			const outer = multiplyMatrix(parentInverse, this.root);
			return element(
				'g',
				[
					['data-cf-node', node.id],
					['transform', isIdentityAttr(outer) ? undefined : matrixAttr(outer)],
					['filter', filter],
					['mask', mask === '' ? undefined : mask],
					['style', style]
				],
				element('g', [['transform', isIdentityAttr(sceneWorld) ? undefined : matrixAttr(sceneWorld)]], content)
			);
		}
		const outputScale = Math.sqrt(Math.abs(world[0] * world[3] - world[1] * world[2])) * this.outputScale;
		const filter = raster ? undefined : this.filter(node, filters, outputScale > 0 ? outputScale : 1, null);
		const attributes: Attributes = [
			['data-cf-node', node.id],
			['transform', isIdentityAttr(local) ? undefined : matrixAttr(local)],
			['filter', filter],
			['mask', mask === '' ? undefined : mask],
			['style', style]
		];
		return element('g', attributes, content);
	}

	/** Scene px of a parent world (the traversal's root matrix is the camera, masks work without it). */
	private cameraless(parentWorld: Matrix): Matrix {
		const inverse = invertMatrix(this.root);
		return inverse ? multiplyMatrix(inverse, parentWorld) : parentWorld;
	}

	private root: Matrix = IDENTITY_MATRIX;
	/** sqrt of the area scale from scene px to output px (the `width`/`height` overrides). */
	private outputScale = 1;

	sceneSize(): { width: number; height: number } {
		return { width: this.scene.width ?? this.doc.width, height: this.scene.height ?? this.doc.height };
	}

	async run(): Promise<string> {
		const { width, height } = this.sceneSize();
		const options = this.options;
		this.outputScale = Math.sqrt(((options.width ?? width) / width) * ((options.height ?? height) / height));
		const exportedLayers = this.exportedLayers();
		const cameraRect = options.camera && this.scene.camera ? sampleNormRect(this.scene.camera.rect, this.localMs) : undefined;
		const hasParallax = cameraRect !== undefined && exportedLayers.some((layer) => (layer.parallax ?? 1) !== 1);
		let cameraAttribute: string | undefined;
		if (cameraRect !== undefined && !hasParallax) {
			const camera = layerCameraTransform(cameraRect, { width, height }, { width, height }, 1);
			this.root = [camera.scaleX, 0, 0, camera.scaleY, camera.x, camera.y];
			if (!isIdentityAttr(this.root)) cameraAttribute = matrixAttr(this.root);
		}
		const layers: string[] = [];
		// Output depth (root <svg> = 1) of a top-level node's <g>: root > [camera <g>] > layer <g> > node.
		const nodeDepth = cameraAttribute ? 4 : 3;
		for (const layer of exportedLayers) {
			let layerTransformAttr: string | undefined;
			if (cameraRect !== undefined && hasParallax) {
				const camera = layerCameraTransform(cameraRect, { width, height }, { width, height }, layer.parallax ?? 1);
				this.root = [camera.scaleX, 0, 0, camera.scaleY, camera.x, camera.y];
				if (!isIdentityAttr(this.root)) layerTransformAttr = matrixAttr(this.root);
			}
			const parts: string[] = [];
			for (const node of layer.children) parts.push(await this.node(node, { world: this.root, alpha: layer.opacity, blend: 'normal', masks: [], depth: nodeDepth }));
			const content = parts.join('');
			if (content !== '') {
				layers.push(
					element(
						'g',
						layerTransformAttr ? [['data-cf-layer', layer.id], ['transform', layerTransformAttr]] : [['data-cf-layer', layer.id]],
						content
					)
				);
			}
		}
		let background = '';
		if (options.background !== false) {
			const { hex, alpha } = color(this.scene.background ?? this.doc.background);
			background = element('rect', [
				['width', num(width)],
				['height', num(height)],
				['fill', hex],
				['fill-opacity', opacity(alpha)]
			]);
		}
		const body = cameraAttribute ? element('g', [['transform', cameraAttribute]], layers.join('')) : layers.join('');
		const style = fontFaceSheet(options.fontFaces ?? []);
		const defs = this.defs.length > 0 || style !== '' ? element('defs', [], (style === '' ? '' : element('style', [], escapeText(style))) + this.defs.join('')) : '';
		const title = this.scene.name || this.doc.title;
		return element(
			'svg',
			[
				['xmlns', 'http://www.w3.org/2000/svg'],
				['width', num(options.width ?? width)],
				['height', num(options.height ?? height)],
				['viewBox', `0 0 ${num(width)} ${num(height)}`],
				['preserveAspectRatio', options.width !== undefined || options.height !== undefined ? 'none' : undefined]
			],
			(title ? element('title', [], escapeText(title)) : '') + defs + background + body
		);
	}

	/** Visible layers, guide layers only with `includeGuides`. */
	exportedLayers(): Layer[] {
		return this.scene.layers.filter((layer) => layer.visible && (this.options.includeGuides === true || layer.role !== 'guide'));
	}
}

/** `@font-face` rules of the embedded fonts (invalid entries are rejected up front). */
function fontFaceSheet(faces: readonly SvgFontFace[]): string {
	return faces
		.map((face) => {
			const family = familyName(face.family);
			const parts = [
				`font-family:"${family}"`,
				`font-style:${face.style ?? 'normal'}`,
				`font-weight:${Math.round(face.weight ?? 400)}`,
				`src:url("${face.src}")${face.format ? ` format("${face.format}")` : ''}`
			];
			if (face.unicodeRange) parts.push(`unicode-range:${face.unicodeRange}`);
			return `@font-face{${parts.join(';')}}`;
		})
		.join('\n');
}

function validateOptions(options: ToSvgOptions): void {
	const fail = (message: string): never => {
		throw new SvgExportError('invalid_option', message);
	};
	if (options.localMs !== undefined && !Number.isFinite(options.localMs)) fail(`localMs must be a finite number, got ${options.localMs}`);
	for (const key of ['width', 'height'] as const) {
		const value = options[key];
		if (value !== undefined && !(Number.isFinite(value) && value > 0)) fail(`${key} must be a finite number > 0, got ${value}`);
	}
	for (const face of options.fontFaces ?? []) {
		const problem = fontFaceProblem(face);
		if (problem !== undefined) fail(`fontFaces: ${problem}`);
	}
}

/** Why `toSVG` rejects a font face (`invalid_option`), or `undefined` when it accepts it. */
export function fontFaceProblem(face: SvgFontFace): string | undefined {
	if (typeof face.family !== 'string' || familyName(face.family) === '') return 'family must be a non-empty family name (letters, marks or digits)';
	if (typeof face.src !== 'string' || !FONT_DATA_URL.test(face.src)) return `src of "${face.family}" must be a base64 data: font URL`;
	if (face.weight !== undefined && !(Number.isFinite(face.weight) && face.weight >= 1 && face.weight <= 1000)) return `weight of "${face.family}" must be in [1, 1000]`;
	if (face.style !== undefined && face.style !== 'normal' && face.style !== 'italic') return `style of "${face.family}" must be "normal" or "italic"`;
	if (face.format !== undefined && !['woff', 'woff2', 'truetype', 'opentype'].includes(face.format)) return `unknown format "${face.format}"`;
	if (face.unicodeRange !== undefined && !UNICODE_RANGE.test(face.unicodeRange)) return `invalid unicodeRange "${face.unicodeRange}"`;
	return undefined;
}

/**
 * Export one scene as an SVG document, with the list of nodes it could not
 * draw as described (see {@link SvgExportWarning}). Pure: the same inputs
 * give byte-identical output; nothing is fetched (assets come from `data:`
 * URLs or {@link ToSvgOptions.loadAsset}).
 *
 * The output has `width`/`height` (the scene size or the overrides) and a
 * `viewBox` of the scene, the scene background, then the visible layers in
 * order (guide layers only with `includeGuides`), each node as a `<g>` with
 * its local matrix. It contains no script, no event handler, no
 * `foreignObject` and no external reference: only `data:` images and fonts
 * and same-document `#id` links, so it passes core `sanitizeSvg` with its
 * drawing intact.
 *
 * @throws SvgExportError (rejects) `unknown_scene`; `measurer_required` when
 *   the exported layers hold a text node and no measurer is given;
 *   `outlines_required` for `textAsPaths` without an outline measurer when
 *   the exported layers hold text (a text node, or a bar chart's labels);
 *   `invalid_option` for a non-finite `localMs`, a bad size or font face.
 */
export async function toSVGDetailed(doc: CFDocument, sceneId: string, options: ToSvgOptions = {}): Promise<SvgExportResult> {
	validateOptions(options);
	const source = options.variables ? applyTemplateVariables(doc, options.variables) : resolveTemplate(doc, null);
	const scene = source.scenes.find((candidate) => candidate.id === sceneId);
	if (!scene) throw new SvgExportError('unknown_scene', `scene "${sceneId}" is not in the document`);
	const exporter = new Exporter(source, scene, options.localMs ?? 0, options);
	let hasText = false;
	// Procedural labels (a bar chart's) are centred `<text>` without a measurer, but `textAsPaths` outlines them too.
	let hasLabels = false;
	for (const layer of exporter.exportedLayers()) {
		walk(layer.children, (node) => {
			hasText ||= node.type === 'text';
			hasLabels ||= node.type === 'procedural' && proceduralFontFamily(node) !== undefined;
		});
	}
	if (hasText && !options.measurer) throw new SvgExportError('measurer_required', 'the scene has text: pass the measurer the preview used (or createOpenTypeMeasurer)');
	if ((hasText || hasLabels) && options.textAsPaths && typeof (options.measurer as Partial<OutlineMeasurer> | undefined)?.outline !== 'function') {
		throw new SvgExportError('outlines_required', 'textAsPaths needs a measurer that draws glyph outlines (createOpenTypeMeasurer)');
	}
	const svg = await exporter.run();
	return { svg, warnings: exporter.warnings };
}

/**
 * Export one scene as an SVG document (plan section 2.7). Same as
 * {@link toSVGDetailed} but resolves with the markup only: call
 * `toSVGDetailed` when the warnings (placeholders, failed assets) matter.
 */
export async function toSVG(doc: CFDocument, sceneId: string, options: ToSvgOptions = {}): Promise<string> {
	return (await toSVGDetailed(doc, sceneId, options)).svg;
}

