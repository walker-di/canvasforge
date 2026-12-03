import {
	PathDataError,
	clampCornerRadius,
	colorAdjustmentMatrix,
	linearGradientLine,
	parseHexColor,
	placeImage,
	sanitizeFontFamily,
	shapeVertices,
	isNeutralFilter,
	layoutText,
	nodeIntrinsicSize,
	parsePathData,
	pathBounds,
	resolveNodeState,
	sampleNumber,
	truncateLayout,
	type Animatable,
	type CFDocument,
	type Filter as DocFilter,
	type ImageNode,
	type Model3dNode,
	type Node,
	type NodeState,
	type Paint,
	type PathCommand,
	type Stroke,
	type SvgNode,
	type TextLayout,
	type TextMeasurer,
	type TextNode,
	type TextStyle,
	type VideoNode
} from '@canvasforge/core';
import { DropShadowFilter } from 'pixi-filters';
import {
	AlphaFilter,
	BlurFilter,
	CanvasTextMetrics,
	ColorMatrixFilter,
	Container,
	FillGradient,
	Graphics,
	GraphicsPath,
	ImageSource,
	Matrix,
	Rectangle,
	Sprite,
	Text,
	TextStyle as PixiTextStyle,
	Texture,
	extensions,
	OverlayBlend,
	type BLEND_MODES,
	type Filter,
	type TextStyleFontWeight
} from 'pixi.js';
import { AssetCache } from './assets.js';
import { ChromaKeyFilter } from './chroma-key.js';
import { explainSvgClassification, readSvgViewport, svgViewportTransform } from '@canvasforge/core';
import { SVG_MAX_RASTER_SIDE, recolorSvgCached, vectorSvgMarkup } from './svg.js';
import type { VideoFrame } from './video.js';
import { buildProcedural, drawProcedural, type ProceduralDisplay } from './procedural.js';

let overlayRegistered = false;

/**
 * Register PixiJS's filter-based `overlay` blend mode once per page. Done
 * explicitly (instead of a bare `pixi.js/advanced-blend-modes` import) so a
 * bundler honouring `sideEffects: false` cannot drop it.
 */
export function registerOverlayBlend(): void {
	if (overlayRegistered) return;
	overlayRegistered = true;
	extensions.add(OverlayBlend);
}

const warned = new Set<string>();

/** `console.warn` a message once per page (keyed by `key`); never called per frame for the same key. */
export function warnOnce(key: string, message: string): void {
	if (warned.has(key)) return;
	warned.add(key);
	console.warn(`[canvasforge/renderer-pixi] ${message}`);
}

/** Placeholder fill: `#64748b` at 35 % alpha. */
const PLACEHOLDER_FILL = { color: 0x64748b, alpha: 0.35 };
/** Placeholder outline: 2 px `#94a3b8`, drawn inside the box. */
const PLACEHOLDER_STROKE = { color: 0x94a3b8, width: 2, alignment: 1 };

/** Anything owned by a display that must be released with it. */
interface Disposable {
	destroy(): void;
}

/** Per-frame text state of a text node display. */
interface TextContent {
	layout: TextLayout;
	/** Container holding the drawn runs; replaced when `visibleChars` changes. */
	holder: Container;
	shown: number | undefined;
	/** Resolution of the Pixi `Text` objects (device px per canvas px). */
	resolution: number;
}

/** A node's display: its container (carrying the node transform) plus per-frame hooks. */
export interface NodeEntry {
	node: Node;
	container: Container;
	/** Intrinsic size used for the pivot (`anchor * size`). */
	width: number;
	height: number;
	children: NodeEntry[];
	/** The enclosing group's entry; `undefined` for a direct layer child. */
	parent: NodeEntry | undefined;
	/**
	 * The node's built filters in document order (neutral ones are never built).
	 * The container carries them, except while the node is a mask target (the
	 * renderer then detaches them: a mask target's filters do not apply).
	 */
	filters: Filter[];
	/** Blur filters whose strength is re-sampled and rescaled every frame. */
	blurs: { filter: BlurFilter; strength: Animatable<number> }[];
	/** Drop shadows whose offset and blur are rescaled every frame. */
	shadows: { filter: DropShadowFilter; blur: number; offsetX: number; offsetY: number }[];
	/**
	 * Node-local px to output (render target) px, as of the last
	 * `applyNodeState`: filter lengths are node-local and go through it.
	 */
	world: Matrix;
	text?: TextContent;
	owned: Disposable[];
	/** Every Pixi `Text` under this node (not under child entries), for resolution changes. */
	texts: Set<Text>;
	/**
	 * Blend mode the children draw with: the node's own or inherited one, or
	 * `'normal'` when the node has filters (its blend mode then applies to the
	 * filter output, see `buildNode`).
	 */
	childBlend: NonNullable<Node['blendMode']>;
	/**
	 * Asset this node's own content draws (image or svg node), set even when it
	 * drew a placeholder. The renderer counts these over its retained scenes to
	 * decide which cached textures may be released.
	 */
	assetId?: string;
	/**
	 * Raster this node's texture-mode SVG draws (see `AssetCache.rasterKey`),
	 * set even when it drew a placeholder. Rasters of the same asset that no
	 * retained entry names (an earlier recolour or size) are released.
	 */
	rasterKey?: string;
	/** Video node display (CF-303): the sprite over the provider's frame, or the placeholder. */
	video?: VideoDisplay;
	/** Procedural node display (CF-307): its Graphics, redrawn whenever the time changes. */
	procedural?: ProceduralDisplay;
	/** 3D node display (CF-308): the sprite over the bridge's last frame, or the placeholder. */
	model3d?: Model3dDisplay;
}

/**
 * The drawn state of a model3d node (CF-308): a sprite stretched over the
 * node box showing the 3D bridge's last `ImageBitmap` (owned here and closed
 * when replaced or released) through one Pixi `ImageSource`, re-uploaded only
 * when a new frame arrives, or the placeholder while there is none.
 */
export interface Model3dDisplay {
	sprite: Sprite;
	placeholder: Graphics;
	source: ImageSource | undefined;
	bitmap: ImageBitmap | undefined;
	/** What the shown frame was drawn for (node object, time, size); `undefined` when nothing is shown. */
	drawnNode: Node | undefined;
	drawnMs: number;
	drawnWidth: number;
	drawnHeight: number;
}

/**
 * The drawn state of a video node: a sprite over a Pixi `ImageSource` that
 * wraps the provider's resource (a `<video>` element or a canvas; the
 * renderer never plays, pauses or releases it), cut by `crop` and stretched
 * over the node box, or the placeholder while there is no frame.
 */
export interface VideoDisplay {
	sprite: Sprite;
	placeholder: Graphics;
	/** The provider resource the source wraps. */
	resource: VideoFrame['resource'] | undefined;
	source: ImageSource | undefined;
	/** `VideoFrame.version` last uploaded. */
	version: number;
	/** Texture view (crop frame) of `source` the sprite draws. */
	view: Texture | undefined;
	/** Pixel size `view` was cut for. */
	width: number;
	height: number;
}

/** What node builders need from the renderer. */
export interface BuildContext {
	doc: CFDocument;
	assets: AssetCache;
	measurer: TextMeasurer;
	/** Resolution SVG texture rasters are sized at (device px per canvas px; `resolution * scale` during a scaled export). */
	resolution: number;
	/** Rasterisation resolution of new Pixi `Text` objects (higher during scaled exports). */
	textResolution: number;
	/** Called for every built entry (the renderer indexes them by node id). */
	register(entry: NodeEntry): void;
}

const BLEND: Readonly<Record<NonNullable<Node['blendMode']>, BLEND_MODES>> = {
	normal: 'normal',
	multiply: 'multiply',
	screen: 'screen',
	add: 'add',
	overlay: 'overlay'
};

/**
 * Asset id an image node draws: the literal id, or for a `{ var }` reference
 * the variable's default value. `undefined` when the variable is unknown.
 */
export function resolveImageAssetId(doc: CFDocument, node: ImageNode): string | undefined {
	if (typeof node.assetId === 'string') return node.assetId;
	return doc.variables[node.assetId.var]?.default;
}

/**
 * Device-pixel raster size of an SVG node in texture mode: `ceil(size *
 * resolution)` per axis, at least 1; when a side would exceed
 * {@link SVG_MAX_RASTER_SIDE} (4096) both sides are scaled down by the same
 * factor first, so the raster keeps the node's aspect (the sprite is still
 * drawn at the node size, only less sharp).
 */
export function svgRasterSize(node: SvgNode, resolution: number): { width: number; height: number } {
	const width = Math.abs(node.width) * resolution;
	const height = Math.abs(node.height) * resolution;
	const fit = Math.min(1, SVG_MAX_RASTER_SIDE / width, SVG_MAX_RASTER_SIDE / height);
	return {
		width: Math.min(SVG_MAX_RASTER_SIDE, Math.max(1, Math.ceil(width * fit))),
		height: Math.min(SVG_MAX_RASTER_SIDE, Math.max(1, Math.ceil(height * fit)))
	};
}

/** Classification cache by markup (rebuilding a node must not re-parse it). */
const classified = new Map<string, ReturnType<typeof explainSvgClassification>>();

function classification(xml: string): ReturnType<typeof explainSvgClassification> {
	let result = classified.get(xml);
	if (result === undefined) {
		result = explainSvgClassification(xml);
		classified.set(xml, result);
		if (classified.size > 64) classified.delete(classified.keys().next().value as string);
	}
	return result;
}

/**
 * Whether an SVG node draws as a raster texture. The node's `mode` wins when
 * it is `texture`; a `vector` node whose markup, after its `recolor`,
 * classifies as texture (`classifySvg`: Pixi's parser cannot draw it, e.g.
 * a `<text>`, or a recolour to a translucent colour) falls back to texture,
 * with one console warning per asset naming the reasons.
 */
export function svgUsesTexture(node: SvgNode, xml: string): boolean {
	if (node.mode === 'texture') return true;
	const result = classification(recolorSvgCached(xml, node.recolor));
	if (result.mode === 'vector') return false;
	warnOnce(`svg-vector-fallback:${node.assetId}`, `svg asset "${node.assetId}" is drawn as a texture although its node asks for vector mode: ${result.reasons.join(', ')}`);
	return true;
}

function placeholder(width: number, height: number): Graphics {
	return new Graphics().rect(0, 0, width, height).fill(PLACEHOLDER_FILL).stroke(PLACEHOLDER_STROKE);
}

function sortedStops(stops: readonly { offset: number; color: string }[]): { offset: number; color: string }[] {
	return [...stops].sort((a, b) => a.offset - b.offset).map((stop) => ({ offset: stop.offset, color: stop.color }));
}

/**
 * Fill the current path of `g` with a document paint over `box` (node px).
 * Linear gradients follow {@link linearGradientLine} in global texture space;
 * radial gradients are centred in the shape bounds with radius 0.5 of each
 * axis (elliptical, like SVG `objectBoundingBox`).
 */
function fillPaint(g: Graphics, paint: Paint, box: { x: number; y: number; width: number; height: number }, owned: Disposable[]): void {
	if (typeof paint === 'string') {
		const { rgb, alpha } = parseHexColor(paint);
		g.fill({ color: rgb, alpha });
		return;
	}
	const colorStops = sortedStops(paint.stops);
	const gradient =
		paint.type === 'linear'
			? new FillGradient({ type: 'linear', ...linearGradientLine(box, paint.angle ?? 0), colorStops, textureSpace: 'global' })
			: new FillGradient({
					type: 'radial',
					center: { x: 0.5, y: 0.5 },
					innerRadius: 0,
					outerCenter: { x: 0.5, y: 0.5 },
					outerRadius: 0.5,
					colorStops,
					textureSpace: 'local'
				});
	owned.push(gradient);
	g.fill(gradient);
}

/** Stroke the current path. Dashes are not supported in milestone 1: drawn solid with one warning. */
function strokePath(g: Graphics, stroke: Stroke): void {
	if (!(stroke.width > 0)) return;
	if (stroke.dash && stroke.dash.length > 0) warnOnce('dash', 'dashed strokes are not supported yet; drawing them solid');
	const { rgb, alpha } = parseHexColor(stroke.color);
	g.stroke({ width: stroke.width, color: rgb, alpha, cap: stroke.cap ?? 'butt', join: stroke.join ?? 'miter', alignment: 0.5 });
}

function graphicsPath(commands: readonly PathCommand[]): GraphicsPath {
	const path = new GraphicsPath();
	for (const command of commands) {
		switch (command.type) {
			case 'M':
				path.moveTo(command.x, command.y);
				break;
			case 'L':
				path.lineTo(command.x, command.y);
				break;
			case 'C':
				path.bezierCurveTo(command.x1, command.y1, command.x2, command.y2, command.x, command.y);
				break;
			case 'Q':
				path.quadraticCurveTo(command.x1, command.y1, command.x, command.y);
				break;
			case 'Z':
				path.closePath();
				break;
		}
	}
	return path;
}

/**
 * Release a filter built by {@link buildFilters} with the sub-filters PixiJS
 * does not destroy itself (the two passes of a `BlurFilter`, the blur and
 * copy passes of a `DropShadowFilter`).
 */
function disposeFilter(filter: Filter): void {
	if (filter instanceof BlurFilter) {
		filter.blurXFilter.destroy();
		filter.blurYFilter.destroy();
	} else if (filter instanceof DropShadowFilter) {
		const inner = filter as unknown as { _blurFilter?: Filter; _basePass?: Filter };
		inner._blurFilter?.destroy();
		inner._basePass?.destroy();
	}
	filter.destroy();
}

/** Straight `0..1` r, g, b of a document colour. */
function rgbUnit(color: string): [number, number, number] {
	const { rgb } = parseHexColor(color);
	return [((rgb >> 16) & 0xff) / 255, ((rgb >> 8) & 0xff) / 255, (rgb & 0xff) / 255];
}

/**
 * Build the PixiJS filters of a node in document order (core `Filter`).
 * Neutral filters (core `isNeutralFilter`) are not built. Every filter runs
 * at the render target's resolution (`'inherit'`), so scaled exports stay
 * sharp. Blur strengths and drop-shadow offsets and blurs are node-local px:
 * {@link applyNodeState} samples and scales them every frame.
 */
function buildFilters(filters: readonly DocFilter[] | undefined, entry: NodeEntry): Filter[] {
	const out: Filter[] = [];
	for (const filter of filters ?? []) {
		if (isNeutralFilter(filter)) continue;
		switch (filter.type) {
			case 'blur': {
				const blur = new BlurFilter({ strength: sampleNumber(filter.strength, 0), resolution: 'inherit' });
				entry.blurs.push({ filter: blur, strength: filter.strength });
				out.push(blur);
				break;
			}
			case 'color':
			case 'color_matrix': {
				const matrix = new ColorMatrixFilter({ resolution: 'inherit' });
				matrix.matrix = (filter.type === 'color' ? colorAdjustmentMatrix(filter) : [...filter.matrix]) as ColorMatrixFilter['matrix'];
				out.push(matrix);
				break;
			}
			case 'drop_shadow': {
				const { rgb, alpha } = parseHexColor(filter.color);
				const shadow = new DropShadowFilter({
					color: rgb,
					alpha: filter.alpha * alpha,
					blur: filter.blur,
					offset: { x: filter.offsetX, y: filter.offsetY },
					resolution: 'inherit' as unknown as number
				});
				entry.shadows.push({ filter: shadow, blur: filter.blur, offsetX: filter.offsetX, offsetY: filter.offsetY });
				out.push(shadow);
				break;
			}
			case 'chroma_key':
				out.push(
					new ChromaKeyFilter({ keyColor: rgbUnit(filter.color), similarity: filter.similarity, smoothness: filter.smoothness, spill: filter.spill })
				);
				break;
		}
	}
	for (const filter of out) entry.owned.push({ destroy: () => disposeFilter(filter) });
	return out;
}

/**
 * Scale the length-valued filter parameters of `entry` (node-local px) by
 * its current world matrix `m` (node px to output px), see core `Filter`:
 * a blur radius `s` becomes `s * |(a, c)|` horizontally and `s * |(b, d)|`
 * vertically (the extents of a transformed circle, exact for any uniform
 * scale and rotation); a drop-shadow offset is transformed by the linear
 * part of `m` (it turns with the node); a drop-shadow blur is multiplied by
 * `sqrt(|det m|)`. A filter that comes out with nothing to do is disabled.
 */
function scaleFilters(entry: NodeEntry, localMs: number): void {
	const m = entry.world;
	if (entry.blurs.length > 0) {
		const kx = Math.hypot(m.a, m.c);
		const ky = Math.hypot(m.b, m.d);
		for (const blur of entry.blurs) {
			const strength = sampleNumber(blur.strength, localMs);
			const x = strength * kx;
			const y = strength * ky;
			if (blur.filter.strengthX !== x) blur.filter.strengthX = x;
			if (blur.filter.strengthY !== y) blur.filter.strengthY = y;
			blur.filter.enabled = x > 0 || y > 0;
		}
	}
	if (entry.shadows.length > 0) {
		const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
		for (const shadow of entry.shadows) {
			const x = m.a * shadow.offsetX + m.c * shadow.offsetY;
			const y = m.b * shadow.offsetX + m.d * shadow.offsetY;
			const blur = shadow.blur * k;
			if (shadow.filter.offsetX !== x || shadow.filter.offsetY !== y) shadow.filter.offset = { x, y };
			if (shadow.filter.blur !== blur) shadow.filter.blur = blur;
			// pixi-filters' Kawase pass still samples +-0.5 logical px at blur 0, which
			// softens a hard shadow edge; a zero pixel size makes blur 0 exact.
			const pixelSize = blur > 0 ? 1 : 0;
			if (shadow.filter.pixelSizeX !== pixelSize) shadow.filter.pixelSize = pixelSize;
		}
	}
}

function pixiTextStyle(style: TextStyle): PixiTextStyle {
	const { rgb, alpha } = parseHexColor(style.fill);
	return new PixiTextStyle({
		fontFamily: [sanitizeFontFamily(style.fontFamily), 'sans-serif'],
		fontSize: style.fontSize,
		fontWeight: String(style.fontWeight) as TextStyleFontWeight,
		fontStyle: style.italic ? 'italic' : 'normal',
		fill: { color: rgb, alpha },
		letterSpacing: style.letterSpacing,
		wordWrap: false,
		padding: 0
	});
}

/**
 * Draw a laid-out text into a new container: one background rect per run
 * with a background colour (line box height), ONE Pixi `Text` per run placed
 * so that its baseline sits on the line baseline (Pixi puts the baseline at
 * its own font ascent below the text origin, so `y = baseline - pixiAscent`),
 * and underline / strike-through as filled rects in the run colour:
 * thickness `max(1, fontSize / 15)`, underline top at `baseline + fontSize * 0.08`,
 * strike centre at `baseline - fontSize * 0.3`.
 */
function drawTextLayout(layout: TextLayout, resolution: number, texts: Set<Text>): Container {
	const holder = new Container();
	const backgrounds = new Graphics();
	const decorations = new Graphics();
	holder.addChild(backgrounds);
	for (const line of layout.lines) {
		for (const run of line.runs) {
			const style = run.style;
			if (style.background) {
				const { rgb, alpha } = parseHexColor(style.background);
				backgrounds.rect(run.x, line.top, run.width, line.height).fill({ color: rgb, alpha });
			}
			if (run.text.length === 0) continue;
			const pixiStyle = pixiTextStyle(style);
			const text = new Text({ text: run.text, style: pixiStyle, resolution });
			const ascent = CanvasTextMetrics.measureFont(pixiStyle._fontString).ascent;
			text.position.set(run.x, line.baseline - ascent);
			holder.addChild(text);
			texts.add(text);
			const thickness = Math.max(1, style.fontSize / 15);
			const { rgb, alpha } = parseHexColor(style.fill);
			if (style.underline) {
				decorations.rect(run.x, line.baseline + style.fontSize * 0.08, run.width, thickness).fill({ color: rgb, alpha });
			}
			if (style.strike) {
				decorations.rect(run.x, line.baseline - style.fontSize * 0.3 - thickness / 2, run.width, thickness).fill({ color: rgb, alpha });
			}
		}
	}
	holder.addChild(decorations);
	return holder;
}

function buildText(node: TextNode, entry: NodeEntry, context: BuildContext): void {
	const layout = layoutText(
		{ text: node.text, runs: node.runs, base: node.base, paragraph: node.paragraph, width: node.width },
		context.measurer
	);
	const size = nodeIntrinsicSize(node, () => layout.height);
	entry.width = size.width;
	entry.height = size.height;
	const holder = drawTextLayout(layout, context.textResolution, entry.texts);
	entry.container.addChild(holder);
	entry.text = { layout, holder, shown: undefined, resolution: context.textResolution };
}

/** Swap the drawn runs of a text entry when its typewriter count changes. */
function updateText(entry: NodeEntry, visibleChars: number | undefined): void {
	const text = entry.text;
	if (!text || text.shown === visibleChars) return;
	const layout = visibleChars === undefined ? text.layout : truncateLayout(text.layout, visibleChars);
	for (const child of text.holder.children) if (child instanceof Text) entry.texts.delete(child);
	const holder = drawTextLayout(layout, text.resolution, entry.texts);
	entry.container.addChildAt(holder, entry.container.getChildIndex(text.holder));
	destroyDisplay(text.holder);
	text.holder = holder;
	text.shown = visibleChars;
}

function buildImage(node: ImageNode, entry: NodeEntry, context: BuildContext): void {
	const assetId = resolveImageAssetId(context.doc, node);
	if (assetId !== undefined) entry.assetId = assetId;
	const texture = assetId === undefined ? 'error' : context.assets.getImage(assetId);
	if (texture === undefined || texture === 'error') {
		entry.container.addChild(placeholder(node.width, node.height));
		return;
	}
	const source = texture.source;
	const placement = placeImage(source.width, source.height, node.width, node.height, node.fit, node.crop);
	if (!(placement.dest.width > 0 && placement.dest.height > 0)) return;
	const { frame, dest } = placement;
	const view = new Texture({ source, frame: new Rectangle(frame.x, frame.y, frame.width, frame.height) });
	entry.owned.push({ destroy: () => view.destroy(false) });
	const sprite = new Sprite(view);
	sprite.position.set(dest.x, dest.y);
	sprite.setSize(dest.width, dest.height);
	if (node.tint) sprite.tint = parseHexColor(node.tint).rgb;
	entry.container.addChild(sprite);
}

function buildVideo(node: VideoNode, entry: NodeEntry): void {
	const placeholderRect = placeholder(node.width, node.height);
	const sprite = new Sprite(Texture.EMPTY);
	sprite.visible = false;
	entry.container.addChild(placeholderRect, sprite);
	const video: VideoDisplay = { sprite, placeholder: placeholderRect, resource: undefined, source: undefined, version: -1, view: undefined, width: 0, height: 0 };
	entry.video = video;
	entry.owned.push({ destroy: () => releaseVideoTexture(video) });
}

/** Drop the texture view and source of a video display (never the provider's resource) and show the placeholder. */
export function releaseVideoTexture(video: VideoDisplay): void {
	if (!video.sprite.destroyed) {
		video.sprite.texture = Texture.EMPTY;
		video.sprite.visible = false;
	}
	if (!video.placeholder.destroyed) video.placeholder.visible = true;
	video.view?.destroy(false);
	video.source?.destroy();
	video.view = undefined;
	video.source = undefined;
	video.resource = undefined;
	video.version = -1;
	video.width = 0;
	video.height = 0;
}

/**
 * Show `frame` (or the placeholder when there is none) on a video node
 * display: a new Pixi `ImageSource` when the provider's resource changed, a
 * re-upload when its version changed, and a texture view cut by the node's
 * `crop` (normalised to the frame, like images; video always fills its box,
 * core `placeImage` with `fill`) when the frame size changed.
 */
export function updateVideoDisplay(entry: NodeEntry, frame: VideoFrame | undefined): void {
	const video = entry.video;
	if (!video) return;
	if (!frame || !(frame.width > 0 && frame.height > 0)) {
		if (video.source) releaseVideoTexture(video);
		return;
	}
	if (video.resource !== frame.resource || !video.source) {
		releaseVideoTexture(video);
		video.source = new ImageSource({ resource: frame.resource, label: `video:${entry.node.id}` });
		video.resource = frame.resource;
		video.version = frame.version;
	} else if (video.version !== frame.version || video.width !== frame.width || video.height !== frame.height) {
		if (video.source.pixelWidth !== frame.width || video.source.pixelHeight !== frame.height) video.source.resize(frame.width, frame.height, 1);
		video.source.update();
		video.version = frame.version;
	}
	if (!video.view || video.width !== frame.width || video.height !== frame.height) {
		video.view?.destroy(false);
		video.view = undefined;
		const node = entry.node as VideoNode;
		const placement = placeImage(frame.width, frame.height, node.width, node.height, 'fill', node.crop);
		video.width = frame.width;
		video.height = frame.height;
		if (!(placement.dest.width > 0 && placement.dest.height > 0)) {
			video.sprite.visible = false;
			video.placeholder.visible = false;
			return;
		}
		const { frame: region, dest } = placement;
		video.view = new Texture({ source: video.source, frame: new Rectangle(region.x, region.y, region.width, region.height) });
		video.sprite.texture = video.view;
		video.sprite.position.set(dest.x, dest.y);
		video.sprite.setSize(dest.width, dest.height);
	}
	video.sprite.visible = true;
	video.placeholder.visible = false;
}

function buildModel3d(node: Model3dNode, entry: NodeEntry): void {
	const placeholderRect = placeholder(node.width, node.height);
	const sprite = new Sprite(Texture.EMPTY);
	sprite.visible = false;
	entry.container.addChild(placeholderRect, sprite);
	const display: Model3dDisplay = { sprite, placeholder: placeholderRect, source: undefined, bitmap: undefined, drawnNode: undefined, drawnMs: Number.NaN, drawnWidth: 0, drawnHeight: 0 };
	entry.model3d = display;
	entry.owned.push({ destroy: () => releaseModel3dTexture(display) });
}

/** Drop the frame of a 3D display (closing its bitmap and texture source) and show the placeholder. */
export function releaseModel3dTexture(display: Model3dDisplay): void {
	if (!display.sprite.destroyed) {
		display.sprite.texture = Texture.EMPTY;
		display.sprite.visible = false;
	}
	if (!display.placeholder.destroyed) display.placeholder.visible = true;
	const texture = display.source ? textureOfSource.get(display.source) : undefined;
	texture?.destroy(false);
	display.source?.destroy();
	display.bitmap?.close();
	display.source = undefined;
	display.bitmap = undefined;
	display.drawnNode = undefined;
	display.drawnMs = Number.NaN;
	display.drawnWidth = 0;
	display.drawnHeight = 0;
}

/** The full-frame texture over each 3D display's source (destroyed with the source). */
const textureOfSource = new WeakMap<ImageSource, Texture>();

/**
 * Whether a 3D display must ask the bridge for a new frame: nothing shown
 * yet, or the node object (any edit), the scene time or the pixel size
 * changed since the shown frame.
 */
export function model3dNeedsDraw(display: Model3dDisplay, node: Node, localMs: number, width: number, height: number): boolean {
	return display.bitmap === undefined || display.drawnNode !== node || display.drawnMs !== localMs || display.drawnWidth !== width || display.drawnHeight !== height;
}

/**
 * Show a new 3D frame (`bitmap`, owned from here on) on a model3d display,
 * stretched over the node box, or the placeholder when it is `undefined`.
 * The previous bitmap is closed; the texture source is reused (re-uploaded)
 * while the frame size stays the same and replaced when it changes.
 */
export function updateModel3dDisplay(entry: NodeEntry, bitmap: ImageBitmap | undefined, localMs: number): void {
	const display = entry.model3d;
	if (!display) {
		bitmap?.close();
		return;
	}
	const node = entry.node as Model3dNode;
	if (!bitmap || !(bitmap.width > 0 && bitmap.height > 0)) {
		bitmap?.close();
		releaseModel3dTexture(display);
		return;
	}
	const previous = display.bitmap;
	if (display.source && (display.source.pixelWidth !== bitmap.width || display.source.pixelHeight !== bitmap.height)) {
		// A new size gets a new source and texture: resizing a source updates its texture's frame
		// but not its `orig` size, which `setSize` scales by, so the sprite would show a corner of
		// the frame magnified (a stage frame at one resolution, then a scaled export, CF-308).
		const stale = display.source;
		display.sprite.texture = Texture.EMPTY;
		textureOfSource.get(stale)?.destroy(false);
		stale.destroy();
		display.source = undefined;
	}
	if (!display.source) {
		display.source = new ImageSource({ resource: bitmap, label: `model3d:${node.id}` });
		const texture = new Texture({ source: display.source });
		textureOfSource.set(display.source, texture);
		display.sprite.texture = texture;
	} else {
		display.source.resource = bitmap;
		display.source.update();
	}
	previous?.close();
	display.bitmap = bitmap;
	display.drawnNode = node;
	display.drawnMs = localMs;
	display.drawnWidth = bitmap.width;
	display.drawnHeight = bitmap.height;
	display.sprite.position.set(0, 0);
	display.sprite.setSize(node.width, node.height);
	display.sprite.visible = true;
	display.placeholder.visible = false;
}

function buildSvg(node: SvgNode, entry: NodeEntry, context: BuildContext): void {
	entry.assetId = node.assetId;
	const xml = context.assets.getSvg(node.assetId);
	if (xml === undefined || xml === 'error') {
		entry.container.addChild(placeholder(node.width, node.height));
		return;
	}
	if (svgUsesTexture(node, xml)) {
		const size = svgRasterSize(node, context.resolution);
		entry.rasterKey = AssetCache.rasterKey(node.assetId, size.width, size.height, node.recolor);
		const texture = context.assets.getSvgRaster(node.assetId, size.width, size.height, node.recolor);
		if (texture === undefined || texture === 'error') {
			entry.container.addChild(placeholder(node.width, node.height));
			return;
		}
		const sprite = new Sprite(texture);
		sprite.setSize(node.width, node.height);
		entry.container.addChild(sprite);
		return;
	}
	const markup = vectorSvgMarkup(xml, node.recolor);
	const graphics = new Graphics();
	try {
		graphics.svg(markup);
	} catch (error) {
		graphics.destroy({ context: true });
		context.assets.recordError(node.assetId, `svg vector parse failed: ${error instanceof Error ? error.message : String(error)}`);
		entry.container.addChild(placeholder(node.width, node.height));
		return;
	}
	const transform = svgViewportTransform(readSvgViewport(markup), node.width, node.height);
	graphics.position.set(transform.offsetX, transform.offsetY);
	graphics.scale.set(transform.scaleX, transform.scaleY);
	entry.container.addChild(graphics);
	// The browser clips an SVG to its viewport (the node box, as in texture mode): content past
	// the viewBox, or cut by preserveAspectRatio "slice", must not paint outside the node.
	const bounds = graphics.getLocalBounds();
	const left = Math.min(0, node.width);
	const top = Math.min(0, node.height);
	const right = Math.max(0, node.width);
	const bottom = Math.max(0, node.height);
	const x0 = transform.offsetX + Math.min(bounds.minX * transform.scaleX, bounds.maxX * transform.scaleX);
	const x1 = transform.offsetX + Math.max(bounds.minX * transform.scaleX, bounds.maxX * transform.scaleX);
	const y0 = transform.offsetY + Math.min(bounds.minY * transform.scaleY, bounds.maxY * transform.scaleY);
	const y1 = transform.offsetY + Math.max(bounds.minY * transform.scaleY, bounds.maxY * transform.scaleY);
	const epsilon = 1e-3;
	if (x0 < left - epsilon || y0 < top - epsilon || x1 > right + epsilon || y1 > bottom + epsilon) {
		const clip = new Graphics().rect(left, top, right - left, bottom - top).fill(0xffffff);
		entry.container.addChild(clip);
		graphics.mask = clip;
	}
}

function buildContent(node: Node, entry: NodeEntry, context: BuildContext): void {
	switch (node.type) {
		case 'group':
			for (const child of node.children) {
				const childEntry = buildNode(child, context, entry);
				entry.children.push(childEntry);
				entry.container.addChild(childEntry.container);
			}
			return;
		case 'shape': {
			const g = new Graphics();
			if (node.shape === 'rect') {
				const radius = clampCornerRadius(node);
				if (radius > 0) g.roundRect(0, 0, node.width, node.height, radius);
				else g.rect(0, 0, node.width, node.height);
			} else if (node.shape === 'ellipse') {
				g.ellipse(node.width / 2, node.height / 2, Math.abs(node.width) / 2, Math.abs(node.height) / 2);
			} else {
				g.poly(shapeVertices(node.shape, node.width, node.height, node.points, node.innerRatio), true);
			}
			const box = { x: 0, y: 0, width: node.width, height: node.height };
			if (node.fill !== undefined) fillPaint(g, node.fill, box, entry.owned);
			if (node.stroke) strokePath(g, node.stroke);
			entry.container.addChild(g);
			return;
		}
		case 'path': {
			let commands: PathCommand[];
			try {
				commands = parsePathData(node.d);
			} catch (error) {
				if (error instanceof PathDataError) {
					warnOnce(`path:${node.id}`, `path "${node.id}" has malformed data and is not drawn: ${error.message}`);
					return;
				}
				throw error;
			}
			if (commands.length === 0) return;
			const g = new Graphics().path(graphicsPath(commands));
			const bounds = pathBounds(commands);
			if (node.fill !== undefined) fillPaint(g, node.fill, bounds, entry.owned);
			if (node.stroke) strokePath(g, node.stroke);
			entry.container.addChild(g);
			return;
		}
		case 'text':
			buildText(node, entry, context);
			return;
		case 'image':
			buildImage(node, entry, context);
			return;
		case 'svg':
			buildSvg(node, entry, context);
			return;
		case 'video':
			buildVideo(node, entry);
			return;
		case 'procedural':
			buildProcedural(node, entry, context.textResolution);
			return;
		case 'model3d':
			buildModel3d(node, entry);
			return;
		case 'audio':
			return;
	}
}

/**
 * Build the display of `node` (and, for groups, of its whole subtree).
 *
 * The node's `Container` carries the node transform, opacity, blend mode and
 * filters; drawn content is a child of it. Content per type (milestone 1):
 * group -> child displays; shape/path -> `Graphics`; text -> runs from the
 * shared `layoutText`; image -> `Sprite` placed by `placeImage`; svg ->
 * `Graphics.svg()` (vector) or a rasterised texture; video -> a sprite over
 * the video provider's frame (`updateVideoDisplay`, per frame), the
 * placeholder rect without one; procedural -> a `Graphics` redrawn from core
 * `proceduralPrimitives` per frame (`drawProcedural`, CF-307); model3d -> a
 * sprite over the 3D bridge's frame (`updateModel3dDisplay`, CF-308), the
 * placeholder rect without one; audio -> nothing. Missing or failed
 * assets draw the placeholder. Masks are linked later by the renderer.
 */
export function buildNode(node: Node, context: BuildContext, parent?: NodeEntry): NodeEntry {
	const container = new Container({ label: node.id });
	const size = nodeIntrinsicSize(node);
	const entry: NodeEntry = {
		node,
		container,
		width: size.width,
		height: size.height,
		children: [],
		parent,
		filters: [],
		blurs: [],
		shadows: [],
		world: new Matrix(),
		owned: [],
		texts: new Set(),
		childBlend: 'normal'
	};
	entry.filters = buildFilters(node.filters, entry);
	const blend = node.blendMode ?? parent?.childBlend ?? 'normal';
	if (entry.filters.length > 0 && blend !== 'normal') {
		// A filtered node is drawn into a texture first: blending its content there (with a
		// transparent backdrop) turned multiply and overlay black and dropped screen and add. The
		// filter output is blended with the scene instead, by a last pass carrying the blend mode.
		container.blendMode = 'normal';
		const carrier = blendCarrier(blend);
		entry.owned.push({ destroy: () => carrier.destroy() });
		entry.filters.push(carrier);
	} else {
		if (node.blendMode) {
			if (node.blendMode === 'overlay') registerOverlayBlend();
			container.blendMode = BLEND[node.blendMode];
		}
		entry.childBlend = blend;
	}
	buildContent(node, entry, context);
	if (entry.filters.length > 0) container.filters = entry.filters;
	context.register(entry);
	return entry;
}

/**
 * The last filter of a filtered node with a blend mode: a pass-through
 * (`AlphaFilter` at 1) drawn with the blend mode, or PixiJS's `OverlayBlend`
 * filter for `overlay` (not a GPU blend function).
 */
function blendCarrier(blend: Exclude<NonNullable<Node['blendMode']>, 'normal'>): Filter {
	if (blend === 'overlay') {
		registerOverlayBlend();
		const filter = new OverlayBlend();
		filter.resolution = 'inherit' as unknown as number;
		return filter;
	}
	const filter = new AlphaFilter({ alpha: 1, resolution: 'inherit' as unknown as number });
	filter.blendMode = BLEND[blend];
	return filter;
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * Apply the evaluated state of `entry` (and its subtree) at scene-local
 * `localMs`, using core `resolveNodeState`: position, scale, rotation and
 * skew (degrees -> radians), pivot = anchor * intrinsic size, alpha =
 * opacity, visible. `parent` maps the parent's px to output px (for a layer
 * child: the scene camera); the node's own world matrix is kept in
 * `entry.world` and scales its filters (see `scaleFilters`). Blur strengths
 * are re-sampled and text runs follow the typewriter count. Pure function of
 * the document, `localMs` and `parent`.
 */
export function applyNodeState(entry: NodeEntry, localMs: number, sceneDurationMs: number, parent: Matrix): void {
	const state = applyNodeTransform(entry, localMs, sceneDurationMs, parent);
	if (!state.visible) return;
	scaleFilters(entry, localMs);
	if (entry.text) updateText(entry, state.visibleChars);
	if (entry.procedural) drawProcedural(entry, localMs);
	for (const child of entry.children) applyNodeState(child, localMs, sceneDurationMs, entry.world);
}

/**
 * Transform, alpha and visibility of one entry (not its children), and its
 * world matrix from `parent`. Mask targets inside hidden groups need this
 * too, since `applyNodeState` stops at an invisible node.
 */
export function applyNodeTransform(entry: NodeEntry, localMs: number, sceneDurationMs: number, parent: Matrix): NodeState {
	const state = resolveNodeState(entry.node, localMs, sceneDurationMs);
	const container = entry.container;
	container.position.set(state.x, state.y);
	container.scale.set(state.scaleX, state.scaleY);
	container.rotation = state.rotation * DEG_TO_RAD;
	container.skew.set(state.skewX * DEG_TO_RAD, state.skewY * DEG_TO_RAD);
	container.pivot.set(state.anchorX * entry.width, state.anchorY * entry.height);
	container.alpha = state.opacity;
	container.visible = state.visible;
	container.updateLocalTransform();
	entry.world.copyFrom(parent).append(container.localTransform);
	return state;
}

/**
 * Destroy a display subtree built by this module, releasing Graphics
 * contexts and Text textures but never shared asset textures.
 */
export function destroyDisplay(container: Container): void {
	for (const child of [...container.children]) destroyDisplay(child);
	container.mask = null;
	container.filters = null;
	if (container instanceof Graphics) container.destroy({ context: true });
	else if (container instanceof Text) container.destroy({ style: true });
	else if (container instanceof Sprite) container.destroy({ texture: false });
	else container.destroy();
}

/**
 * Set the rasterisation resolution of every Pixi `Text` in an entry tree
 * (used for scaled exports so text stays sharp). Text redraws lazily.
 */
export function setTextResolution(entry: NodeEntry, resolution: number): void {
	for (const item of walkEntries(entry)) {
		if (item.text) item.text.resolution = resolution;
		if (item.procedural) item.procedural.resolution = resolution;
		for (const text of item.texts) text.resolution = resolution;
	}
}

/** Visit `entry` and every entry below it, parents first. */
export function* walkEntries(entry: NodeEntry): Generator<NodeEntry> {
	yield entry;
	for (const child of entry.children) yield* walkEntries(child);
}

/** Release an entry tree: the Pixi displays plus owned gradients, filters and texture views. */
export function destroyEntry(entry: NodeEntry): void {
	const owned: Disposable[] = [];
	for (const item of walkEntries(entry)) owned.push(...item.owned);
	destroyDisplay(entry.container);
	for (const item of owned) item.destroy();
}
