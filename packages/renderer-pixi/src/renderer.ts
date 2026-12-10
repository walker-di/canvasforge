import {
	FULL_NORM_RECT,
	isTransition3d,
	layerCameraTransform,
	transition3dGeometry,
	transitionUniforms,
	createTemplateResolver,
	isInsideClipWindow,
	parseHexColor,
	proceduralFontFamily,
	resolveFrame,
	sampleNormRect,
	type AssetRef,
	type CFDocument,
	type CFPatch,
	type Layer,
	type Model3dNode,
	type Node,
	type NormRect,
	type Scene,
	type TextMeasurer,
	type Transition,
	type Transition3dGeometry,
	type TransitionUniforms,
	videoMediaTime
} from '@canvasforge/core';
import { Application, Container, Graphics, RenderTexture, Sprite, Texture, updateRenderGroupTransforms, type Matrix } from 'pixi.js';
import { AssetCache, DEFAULT_PREVIEW_MAX_TEXTURE_SIDE, type AssetError } from './assets.js';
import { createBrowserFontLoader, fontRequestKey, type AssetLoader, type FontLoader, type FontRequest } from './fonts.js';
import { createCanvasMeasurer } from './measure.js';
import {
	applyNodeState,
	applyNodeTransform,
	buildNode,
	destroyEntry,
	model3dNeedsDraw,
	releaseModel3dTexture,
	releaseVideoTexture,
	resolveImageAssetId,
	setTextResolution,
	svgRasterSize,
	svgUsesTexture,
	updateModel3dDisplay,
	updateVideoDisplay,
	walkEntries,
	warnOnce,
	type BuildContext,
	type NodeEntry
} from './nodes.js';
import { planPatches } from './patches.js';
import { TransitionMesh3d } from './transition-mesh.js';
import { TransitionQuad } from './transition-quad.js';
import type { VideoFrameProvider, VideoFrameRequest } from './video.js';
import { model3dDrawSize, type Model3dBridge } from './model3d.js';

/** Options of {@link createRenderer}. */
export interface RendererOptions {
	/** Canvas to draw into; a new one is created when omitted. */
	canvas?: HTMLCanvasElement;
	/** Output size in CSS/canvas px. Scenes are stretched to it (see `Renderer.renderAt`). */
	width: number;
	height: number;
	/** Device px per canvas px. Default `1` (never `devicePixelRatio`, so renders are machine independent). */
	resolution?: number;
	/** GPU backend. Default `'webgl'`. */
	preference?: 'webgl' | 'webgpu';
	/** Source of asset bytes (images, SVG, fonts). */
	assets: AssetLoader;
	/** Font loader. Default: `createBrowserFontLoader(doc, assets)` for each document set. */
	fonts?: FontLoader;
	/** Text measurer for the shared layout. Default: `createCanvasMeasurer()`. */
	measurer?: TextMeasurer;
	/** Clear to transparent and skip scene backgrounds (for compositing). Default `false`. */
	transparent?: boolean;
	/** Video frames (CF-303), e.g. a `@canvasforge/video` media pipeline; see {@link Renderer.setVideoProvider}. */
	video?: VideoFrameProvider;
	/** 3D frames (CF-308), e.g. `@canvasforge/renderer-3d` `createModel3dBridge`; see {@link Renderer.setModel3dBridge}. */
	model3d?: Model3dBridge;
	/** Maximum decoded image texture side for interactive preview, px. Clamped to GPU `MAX_TEXTURE_SIZE`. Default `4096`. */
	previewMaxTextureSide?: number;
	/** Intra-scene VRAM byte budget for decoded image textures. Default `512 MiB`. */
	textureByteBudget?: number;
	/** Override detected GPU `MAX_TEXTURE_SIZE` (useful for testing tiled export and texture clamping). */
	maxTextureSize?: number;
}

/** Options of {@link Renderer.renderAt} and {@link Renderer.renderScene}. */
export interface RenderOptions {
	/** Hide layers with `role: 'guide'`. Default `false`. */
	hideGuides?: boolean;
	/**
	 * {@link Renderer.renderScene} only: draw the scene through its camera rect
	 * at `localMs` (as {@link Renderer.renderAt} does), the "camera view" of an
	 * editor and what image exports show. Default `false`: the whole scene
	 * canvas, so node coordinates map 1:1. `renderAt` always applies the camera.
	 */
	camera?: boolean;
}

/** Options of {@link Renderer.extract}. */
export interface ExtractOptions {
	/** Default `'png'`. */
	format?: 'png' | 'jpeg' | 'webp';
	/** `0..1` for jpeg/webp; ignored for png. */
	quality?: number;
	/** Output scale over `width * resolution`. Default `1`. */
	scale?: number;
}

/** Straight (not premultiplied) RGBA pixels, rows top to bottom. */
export interface PixelData {
	/** Device px. */
	width: number;
	height: number;
	pixels: Uint8ClampedArray;
}

/** Resource counters of a renderer (see {@link Renderer.stats}). */
export interface RendererStats {
	/** Scenes whose display tree is currently built (at most the rendered scenes and their neighbours). */
	scenesRetained: number;
	/** Decoded asset textures the renderer's cache owns (raster images plus rasterised SVGs). */
	texturesLive: number;
	/**
	 * Texture sources currently uploaded to the GPU and tracked by Pixi (the
	 * non-null entries of `app.renderer.texture.managedTextures`): asset
	 * textures, gradients, text textures, render targets and pooled filter
	 * textures together.
	 */
	managedTextures: number;
	/** Video nodes currently drawing a provider frame (each holds one texture source over the provider's resource). */
	videoTextures: number;
	/** 3D nodes currently showing a bridge frame (each holds one `ImageBitmap` and one texture source, CF-308). */
	model3dTextures: number;
	/** 3D nodes the bridge holds a model for on this renderer's behalf (released with `Model3dBridge.dispose` when they leave the retained scenes). */
	model3dPrepared: number;
}

/**
 * Draws CanvasForge documents with PixiJS v8. Every frame is an explicit, awaited render.
 *
 * Asset lifecycle (plan 2.3): after every drawn frame, only the display trees
 * of scenes within one index of a rendered scene (the active scene and, during
 * a transition, the incoming one) are kept; the others are destroyed. Asset
 * textures are reference counted by the image / svg nodes of those retained
 * trees and destroyed when the count drops to zero, so a long document keeps
 * at most about three scenes' textures alive. Rendering an evicted scene again
 * rebuilds it and loads its assets again (same pixels).
 *
 * Context loss (a lost WebGL context or a lost WebGPU device): while the
 * context is lost ({@link Renderer.contextLost}), `renderAt` / `renderScene`
 * resolve without drawing but remember the request, and `extract` /
 * `readPixels` reject with an Error mentioning "context lost". When the
 * browser restores the context (WebGL) or Pixi has requested a new device
 * (WebGPU), every display and asset texture is rebuilt from the current
 * document and the last requested frame is drawn again (queued like a render;
 * `whenReady()` waits for it). A WebGPU device that cannot be replaced (no
 * adapter) stays lost and is reported by `getErrors()` under
 * {@link GPU_DEVICE_ERROR_ID}.
 */
export interface Renderer {
	/** The canvas drawn into. */
	readonly canvas: HTMLCanvasElement;
	/** Detected (or overridden) GPU maximum texture dimension in px. */
	readonly maxTextureSize: number;
	/**
	 * `true` from the moment the WebGL context is lost until the renderer has
	 * handled `webglcontextrestored`, or (WebGPU) from the moment the device is
	 * lost until Pixi has replaced it with a new device. Stays `true` when the
	 * replacement fails.
	 */
	readonly contextLost: boolean;
	/**
	 * Full sync: drop every display, release assets the new document no longer references.
	 *
	 * Template variables (CF-209) are resolved before drawing through core
	 * `resolveTemplate`: without {@link Renderer.setTemplateValues} values,
	 * image variables and colour bindings draw their defaults and text
	 * placeholders draw as written (the template view).
	 */
	setDocument(doc: CFDocument): void;
	/**
	 * Draw template `values` (CF-209 preview): text placeholders replaced,
	 * images and colours swapped, through core `resolveTemplate` (lenient: a
	 * value that does not fit its variable draws the default). `null` returns
	 * to the template view. The document itself is not changed. A call with a
	 * different object rebuilds the displays (a full sync); later
	 * `applyPatches` stay incremental. Takes effect from the next render.
	 */
	setTemplateValues(values: Readonly<Record<string, string>> | null): void;
	/** The values set by {@link Renderer.setTemplateValues} (`null` for the template view). */
	templateValues(): Readonly<Record<string, string>> | null;
	/**
	 * Incremental sync with the patches (immer, from the store) that turned the
	 * previous document into `doc`. Produces exactly the pixels `setDocument(doc)`
	 * would; see `planPatches` for the rebuild granularity.
	 */
	applyPatches(doc: CFDocument, patches: readonly CFPatch[]): void;
	/**
	 * Draw document time `ms` (core `resolveFrame`): the active scene at its
	 * local time through its camera rect, or both scenes of a running
	 * transition composited. Resolves once the frame is on the canvas, after
	 * every font and texture it needs has loaded. Calls are serialised.
	 * Times before 0 or past the end clamp (core `resolveFrame`).
	 * @throws Error (rejects) when `ms` is `NaN` or infinite.
	 */
	renderAt(ms: number, opts?: RenderOptions): Promise<void>;
	/**
	 * Editor view: draw one scene at `localMs`, without transitions and, unless
	 * `opts.camera`, without its camera (the whole scene canvas), so node
	 * coordinates map 1:1.
	 * @throws Error (rejects) when the scene does not exist or `localMs` is `NaN` or infinite.
	 */
	renderScene(sceneId: string, localMs: number, opts?: RenderOptions): Promise<void>;
	/**
	 * Encode the last rendered frame. `scale` other than 1 re-renders that
	 * frame at `resolution * scale` (text and texture-mode SVGs re-rasterised
	 * at that resolution, so the result matches a renderer created with that
	 * resolution).
	 * @throws Error (rejects) while the context is lost ("context lost", checked first), or
	 * before the first render and after a restore whose re-render failed ("nothing rendered yet").
	 */
	extract(opts?: ExtractOptions): Promise<Blob>;
	/**
	 * RGBA of the last rendered frame at full canvas size (device px). Rejects
	 * before the first render and while the context is lost ("context lost").
	 */
	readPixels(): Promise<PixelData>;
	/** Container of a node while its scene's display tree is built (rendered and still retained); `undefined` otherwise. */
	nodeDisplay(id: string): Container | undefined;
	/**
	 * Hide nodes by id from every later frame without changing the document
	 * (an editor hides the text node it edits inline in a DOM overlay, plan
	 * decision D8). A hidden group hides its children. Unknown ids are kept
	 * and apply once such a node exists. Replaces the previous set; pass an
	 * empty list to show them again. Takes effect from the next render (the
	 * caller re-renders). Mask targets are never drawn as content, so hiding
	 * one changes nothing: its mask still applies. (A hidden group still hides
	 * a mask target inside it.)
	 */
	setHiddenNodes(ids: Iterable<string>): void;
	/** Ids hidden by {@link Renderer.setHiddenNodes} (a copy). */
	hiddenNodes(): string[];
	/** Resolves when queued renders, every pending font / texture load and the video provider's work have settled. */
	whenReady(): Promise<void>;
	/**
	 * Draw video nodes from `provider` (CF-303), or with the placeholder rect
	 * again with `null` (the default unless `RendererOptions.video` was given).
	 * For every frame the renderer first lists the video nodes it will draw
	 * (`VideoFrameProvider.prepare`; awaited in the provider's `exact` mode,
	 * so `renderAt` / `renderScene` / `extract` resolve with exact frames),
	 * then draws each one as a sprite over the provider's frame, cut by its
	 * `crop` and stretched over its box, with its opacity, filters, mask and
	 * blend mode like any node. Takes effect from the next render.
	 */
	setVideoProvider(provider: VideoFrameProvider | null): void;
	/** The provider set by {@link Renderer.setVideoProvider} (or the `video` option), `null` without one. */
	videoProvider(): VideoFrameProvider | null;
	/**
	 * Draw model3d nodes with `bridge` (CF-308, plan D18), or as the
	 * placeholder rect again with `null` (the default unless
	 * `RendererOptions.model3d` was given). For every frame the renderer awaits
	 * `Model3dBridge.prepare` for each 3D node it will draw (so `renderAt`,
	 * `renderScene`, `extract` and `whenReady` resolve with the model loaded),
	 * then shows the bridge's frame as a sprite stretched over the node box,
	 * with its opacity, filters, mask, clip window, effects and blend mode like
	 * any node; a node asks for a new frame only when its time, its node
	 * object or its pixel size changed. Models of nodes that leave the retained
	 * scenes (or the document) are released with `Model3dBridge.dispose`, also
	 * when the bridge is replaced and on `destroy`. The renderer never destroys
	 * the bridge itself. Takes effect from the next render.
	 */
	setModel3dBridge(bridge: Model3dBridge | null): void;
	/** The bridge set by {@link Renderer.setModel3dBridge} (or the `model3d` option), `null` without one. */
	model3dBridge(): Model3dBridge | null;
	/** Resize the output (canvas and offscreen targets). The next render draws at the new size. */
	resize(width: number, height: number): void;
	/**
	 * Set a non-mutating interactive parallax preview offset in normalised scene
	 * units (e.g. from pointer hover or deterministic auto-sway). Takes effect
	 * on the next render without modifying the document.
	 */
	setParallaxOffset(dx: number, dy: number): void;
	/** Current non-mutating parallax preview offset. */
	parallaxOffset(): { readonly x: number; readonly y: number };
	/**
	 * Asset loads that failed (those nodes draw as placeholders; cleared by
	 * `setDocument`), then, under {@link GPU_DEVICE_ERROR_ID}, a lost WebGPU
	 * device that could not be replaced (kept until a later device is restored).
	 */
	getErrors(): ReadonlyArray<AssetError>;
	/** Current resource counters, e.g. to check that textures do not leak. Valid until `destroy`. */
	stats(): RendererStats;
	/** Release the GPU context, every display and every texture. The renderer is unusable afterwards. */
	destroy(): void;
}

interface LayerEntry {
	container: Container;
	/** Top-level node entries by node id. */
	nodes: Map<string, NodeEntry>;
	order: string[];
}

interface SceneEntry {
	root: Container;
	background: Graphics;
	backgroundKey: string;
	camera: Container;
	layers: Map<string, LayerEntry>;
	layerOrder: string[];
	/** Layers holding mask targets used from another layer, and the layers that use them. */
	crossMasks: { targets: Set<LayerEntry>; masked: Set<LayerEntry> };
	/** Entries currently linked as a mask target (never drawn as content). */
	maskTargets: Set<NodeEntry>;
}

interface Targets {
	frame: RenderTexture;
	a: RenderTexture;
	b: RenderTexture;
	resolution: number;
}

/** One model3d node a frame draws (CF-308). */
interface Model3dRequest {
	readonly node: Model3dNode;
	readonly asset: AssetRef | undefined;
	/** Scene-local time it is drawn at. */
	readonly localMs: number;
}

type Request =
	| { kind: 'at'; ms: number; hideGuides: boolean }
	| { kind: 'scene'; sceneId: string; localMs: number; hideGuides: boolean; camera: boolean };

function* walkNodes(nodes: readonly Node[]): Generator<Node> {
	for (const node of nodes) {
		yield node;
		if (node.type === 'group') yield* walkNodes(node.children);
	}
}

function* sceneNodes(scene: Scene): Generator<Node> {
	for (const layer of scene.layers) yield* walkNodes(layer.children);
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Asset ids a document references (nodes and font manifest). */
function referencedAssets(doc: CFDocument): Set<string> {
	const ids = new Set<string>();
	for (const font of doc.fonts) ids.add(font.assetId);
	for (const scene of doc.scenes) {
		for (const node of sceneNodes(scene)) {
			if (node.type === 'image') {
				const id = resolveImageAssetId(doc, node);
				if (id !== undefined) ids.add(id);
			} else if (node.type === 'svg' || node.type === 'video' || node.type === 'audio') ids.add(node.assetId);
			else if (node.type === 'model3d' && node.source.kind === 'asset') ids.add(node.source.assetId);
		}
	}
	return ids;
}

/** Whether `inner` is `outer` or below it in the entry tree. */
function isInside(inner: NodeEntry, outer: NodeEntry): boolean {
	for (let item: NodeEntry | undefined = inner; item; item = item.parent) if (item === outer) return true;
	return false;
}

/**
 * Bring a mask target and its groups up to date for this frame, even when a
 * hidden group stopped {@link applyNodeState} above it (its visibility then
 * still hides the mask, as core `NodeMask` says), and make its opacity and
 * its groups' opacity irrelevant: a stencil mask with alpha 0 would draw nothing.
 */
function syncMaskTarget(target: NodeEntry, localMs: number, sceneDurationMs: number, root: Matrix): void {
	const chain: NodeEntry[] = [];
	for (let item: NodeEntry | undefined = target; item; item = item.parent) chain.unshift(item);
	let parent = root;
	for (const item of chain) {
		applyNodeTransform(item, localMs, sceneDurationMs, parent);
		parent = item.world;
	}
	target.container.alpha = 1;
}

/** Straight-alpha copy of premultiplied RGBA. */
function unpremultiply(pixels: Uint8ClampedArray): Uint8ClampedArray {
	const out = new Uint8ClampedArray(pixels);
	for (let i = 0; i < out.length; i += 4) {
		const alpha = out[i + 3] as number;
		if (alpha === 0 || alpha === 255) continue;
		out[i] = Math.round(((out[i] as number) * 255) / alpha);
		out[i + 1] = Math.round(((out[i + 1] as number) * 255) / alpha);
		out[i + 2] = Math.round(((out[i + 2] as number) * 255) / alpha);
	}
	return out;
}

/** Message of the Error that `extract` / `readPixels` reject with while the context is lost. */
const CONTEXT_LOST_MESSAGE = 'GPU context lost: the frame cannot be read until the browser restores it';

/** `assetId` under which `Renderer.getErrors()` reports a lost WebGPU device that could not be replaced. */
export const GPU_DEVICE_ERROR_ID = '#gpu-device';

/** What Pixi 8.23's WebGPU renderer passes to its `contextChange` runner. */
interface GpuLike {
	readonly device: { readonly lost: Promise<{ reason?: string; message: string }> };
}

function isGpu(value: unknown): value is GpuLike {
	return typeof value === 'object' && value !== null && 'device' in value && typeof (value as GpuLike).device?.lost?.then === 'function';
}

/**
 * Pixi 8.23 `GpuDeviceSystem` (`renderer.device`) replaces a lost device in
 * its private `_restoreDevice` and only logs a warning when that fails (no
 * adapter). The instance method is wrapped so the failure reaches `onFailure`;
 * Pixi's own catch still runs. A Pixi without that method leaves the device
 * reported lost without the error.
 */
function observeDeviceRestore(app: Application, onFailure: (error: unknown) => void): void {
	const system = (app.renderer as { device?: { _restoreDevice?: () => Promise<void> } }).device;
	const original = system?._restoreDevice;
	if (!system || typeof original !== 'function') return;
	system._restoreDevice = async function (this: unknown): Promise<void> {
		try {
			await original.call(this);
		} catch (error) {
			onFailure(error);
			throw error;
		}
	};
}

/**
 * Number of texture sources the WebGL / WebGPU texture system currently
 * manages (0 for any other backend). Pixi 8.23 `managedTextures` is
 * `Object.values` of a hash whose released slots are set to `null` rather
 * than deleted (until its GC compacts it), so the raw `.length` also counts
 * textures that were already destroyed; only live entries are counted here.
 */
function managedTextureCount(app: Application): number {
	const system: object = app.renderer.texture;
	if (!('managedTextures' in system)) return 0;
	let count = 0;
	for (const source of system.managedTextures as readonly unknown[]) if (source) count++;
	return count;
}

const MIME: Readonly<Record<NonNullable<ExtractOptions['format']>, string>> = {
	png: 'image/png',
	jpeg: 'image/jpeg',
	webp: 'image/webp'
};

/** Conservative fallback for GPU maximum texture dimension in px. */
export const DEFAULT_MAX_TEXTURE_SIZE = 4096;

/** Detect GPU `MAX_TEXTURE_SIZE` (WebGL) or `maxTextureDimension2D` (WebGPU), with conservative fallback. */
function detectMaxTextureSize(app: Application, override?: number): number {
	if (override !== undefined && Number.isFinite(override) && override >= 64) return Math.floor(override);
	const gl = (app.renderer as { gl?: WebGLRenderingContext | WebGL2RenderingContext }).gl;
	if (gl && typeof gl.getParameter === 'function') {
		const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as unknown;
		if (typeof max === 'number' && Number.isFinite(max) && max >= 256) return Math.floor(max);
	}
	const gpu = (app.renderer as { gpu?: { device?: { limits?: { maxTextureDimension2D?: number } } } }).gpu;
	const webgpuMax = gpu?.device?.limits?.maxTextureDimension2D;
	if (typeof webgpuMax === 'number' && Number.isFinite(webgpuMax) && webgpuMax >= 256) return Math.floor(webgpuMax);
	return DEFAULT_MAX_TEXTURE_SIZE;
}

/** Clamp a render-target resolution so `width * res` and `height * res` stay within `maxTextureSize`. */
function clampTargetResolution(width: number, height: number, resolution: number, maxTextureSize: number): number {
	const safeW = Math.max(1, width);
	const safeH = Math.max(1, height);
	const clamped = Math.min(resolution, maxTextureSize / safeW, maxTextureSize / safeH);
	return Math.max(1 / Math.max(safeW, safeH), clamped);
}

class PixiRenderer implements Renderer {
	/** The document as drawn: `source` with template variables resolved (core `resolveTemplate`). */
	private doc: CFDocument | undefined;
	/** The document as given to `setDocument` / `applyPatches`. */
	private source: CFDocument | undefined;
	private values: Readonly<Record<string, string>> | null = null;
	private readonly resolveTemplate = createTemplateResolver();
	private version = 0;
	private destroyed = false;
	private readonly scenes = new Map<string, SceneEntry>();
	private readonly entries = new Map<string, NodeEntry>();
	private hidden: ReadonlySet<string> = new Set();
	private readonly dirtyScenes = new Set<string>();
	private readonly dirtyLayers = new Set<string>();
	private readonly dirtyNodes = new Set<string>();
	/** Entries of video nodes in retained scenes (CF-303). */
	private readonly videoEntries = new Set<NodeEntry>();
	private provider: VideoFrameProvider | null;
	/** Entries of model3d nodes in retained scenes (CF-308). */
	private readonly model3dEntries = new Set<NodeEntry>();
	private bridge: Model3dBridge | null;
	/** Node ids the bridge prepared for this renderer and has not disposed yet. */
	private readonly preparedModels = new Set<string>();
	private readonly assets: AssetCache;
	private readonly measurer: TextMeasurer;
	private fontLoader: FontLoader | undefined;
	/** Loaders this renderer created and replaced; disposed after the next prepare (so shared faces are not reloaded). */
	private readonly retiredFontLoaders: FontLoader[] = [];
	private readonly ensuredFonts = new Set<string>();
	private readonly fontLoads = new Set<Promise<void>>();
	private targets: Targets;
	private readonly presentRoot = new Container();
	private readonly presentSprite = new Sprite();
	private readonly compositeRoot = new Container();
	/** Full-frame quad drawing the 2D transitions (CF-301); it samples both scene targets itself. */
	private readonly transitionQuad = new TransitionQuad();
	/** Perspective-projected mesh drawing the 3D transitions (CF-302) from the same two scene targets. */
	private readonly transitionMesh = new TransitionMesh3d();
	private readonly compositeRoot3d = new Container();
	/** Reused per frame, so a 3D composite allocates nothing. */
	private readonly transition3dValues: Transition3dGeometry = transition3dGeometry('cube3d', 0, 1, 1);
	/**
	 * WebGL 1 (Pixi's fallback when WebGL 2 is unavailable) cannot compile the
	 * quad's or the 3D mesh's GLSL ES 3.0, so there every timed transition is
	 * drawn with these additive sprites: `wa·A + wb·B + wc·colour` with weights
	 * that do not depend on the pixel (crossfade, fade_color; any other kind,
	 * the 3D kinds included, crossfades).
	 */
	private readonly webgl1: boolean;
	private readonly fallbackRoot = new Container();
	private readonly fallbackA = new Sprite();
	private readonly fallbackB = new Sprite();
	private readonly fallbackColor = new Sprite(Texture.WHITE);
	/** Reused per frame, so compositing allocates nothing. */
	private readonly transitionValues: TransitionUniforms = transitionUniforms({ kind: 'crossfade', durationMs: 0 }, 0, 1, 1);
	private width: number;
	private height: number;
	private readonly resolution: number;
	readonly maxTextureSize: number;
	private parallaxOffsetValue: { x: number; y: number } | undefined;
	private lastBackground: string | undefined;
	private lastRequest: Request | undefined;
	private chain: Promise<unknown> = Promise.resolve();
	private textResolution: number;
	/** Resolution SVG texture rasters are made at: `resolution`, or `resolution * scale` during a scaled export. */
	private rasterResolution: number;
	private lost = false;
	private readonly onContextLost = (event: Event): void => {
		// Without preventDefault the browser never restores the context.
		event.preventDefault();
		if (!this.destroyed) this.lost = true;
	};
	private readonly onContextRestored = (): void => {
		if (this.destroyed) return;
		this.lost = false;
		this.rebuildAfterRestore('WebGL context restore');
	};
	/** The WebGPU device whose loss is watched (`undefined` with WebGL). */
	private device: GpuLike['device'] | undefined;
	/** Why the last lost WebGPU device could not be replaced; cleared by a successful restore. */
	private deviceError: string | undefined;
	/** Pixi `contextChange` runner item: with WebGPU, a new device after a loss. */
	private readonly gpuRunner = {
		contextChange: (gpu: unknown): void => {
			if (this.destroyed || !isGpu(gpu) || gpu.device === this.device) return;
			this.watchDevice(gpu.device);
			this.deviceError = undefined;
			this.lost = false;
			this.rebuildAfterRestore('WebGPU device restore');
		}
	};

	private watchDevice(device: GpuLike['device']): void {
		this.device = device;
		void device.lost.then(() => {
			// A device replaced or destroyed with the renderer is no loss.
			if (!this.destroyed && this.device === device) this.lost = true;
		});
	}

	constructor(
		private readonly app: Application,
		private readonly options: RendererOptions
	) {
		this.width = options.width;
		this.height = options.height;
		this.resolution = options.resolution ?? 1;
		this.maxTextureSize = detectMaxTextureSize(app, options.maxTextureSize);
		this.textResolution = this.resolution;
		this.rasterResolution = this.resolution;
		const previewMaxSide = Math.min(this.maxTextureSize, options.previewMaxTextureSide ?? DEFAULT_PREVIEW_MAX_TEXTURE_SIDE);
		this.assets = new AssetCache(options.assets, {
			maxTextureSide: previewMaxSide,
			...(options.textureByteBudget !== undefined ? { textureByteBudget: options.textureByteBudget } : {}),
			onEvictImage: (assetId) => this.markAssetNodesDirty(assetId)
		});
		this.measurer = options.measurer ?? createCanvasMeasurer();
		this.fontLoader = options.fonts;
		this.provider = options.video ?? null;
		this.bridge = options.model3d ?? null;
		this.targets = this.createTargets(this.resolution);
		this.presentRoot.addChild(this.presentSprite);
		this.compositeRoot.addChild(this.transitionQuad);
		this.compositeRoot3d.addChild(this.transitionMesh);
		this.webgl1 = (app.renderer as { context?: { webGLVersion?: number } }).context?.webGLVersion === 1;
		for (const sprite of [this.fallbackA, this.fallbackB, this.fallbackColor]) sprite.blendMode = 'add';
		this.fallbackRoot.addChild(this.fallbackA, this.fallbackB, this.fallbackColor);
		// Pixi's own GL context system listened first, so on restore it has already re-created its
		// GPU state (contextChange runner) by the time our handler rebuilds the document.
		app.canvas.addEventListener('webglcontextlost', this.onContextLost, false);
		app.canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
		// WebGPU: Pixi's GpuDeviceSystem watched the device first, so on loss it is already requesting
		// a new one; it emits contextChange (systems first, then this item) once that device is set.
		const gpu = (app.renderer as { gpu?: unknown }).gpu;
		if (isGpu(gpu)) {
			this.watchDevice(gpu.device);
			app.renderer.runners.contextChange.add(this.gpuRunner);
			observeDeviceRestore(app, (error) => {
				if (this.destroyed) return;
				this.deviceError = `WebGPU device lost and could not be restored: ${error instanceof Error ? error.message : String(error)}`;
			});
		}
	}

	get canvas(): HTMLCanvasElement {
		return this.app.canvas;
	}

	get contextLost(): boolean {
		if (this.lost || this.destroyed) return this.lost;
		// The lost event may be dispatched after the context is already unusable.
		const gl = (this.app.renderer as { gl?: WebGLRenderingContext | WebGL2RenderingContext }).gl;
		if (gl?.isContextLost()) this.lost = true;
		return this.lost;
	}

	/**
	 * Handle `webglcontextrestored` or a new WebGPU device: Pixi has
	 * re-initialised its systems on the restored context or new device
	 * (textures re-upload from their sources on next use). Drop
	 * every display tree, asset texture and render target, as `setDocument`
	 * would, so the next frame is built entirely on the new context, then draw
	 * the last requested frame again.
	 */
	private rebuildAfterRestore(what: string): void {
		this.version++;
		for (const id of [...this.scenes.keys()]) this.destroyScene(id);
		this.dirtyScenes.clear();
		this.dirtyLayers.clear();
		this.dirtyNodes.clear();
		this.assets.release(new Set());
		this.destroyTargets(this.targets);
		this.targets = this.createTargets(this.resolution);
		// The new targets hold nothing yet: until the re-render succeeds (drawRequest records the
		// request again) reads reject with "nothing rendered yet" instead of returning a blank frame.
		const request = this.lastRequest;
		this.lastRequest = undefined;
		if (!request || !this.doc) return;
		void this.enqueue(() => this.drawRequest(request)).catch((error: unknown) => {
			// Every failed restore is reported (not once per page): each one leaves the canvas empty.
			console.warn(
				`[canvasforge/renderer-pixi] re-render after ${what} failed: ${error instanceof Error ? error.message : String(error)}`
			);
		});
	}

	private assertAlive(): void {
		if (this.destroyed) throw new Error('renderer destroyed');
	}

	private requireDoc(): CFDocument {
		if (!this.doc) throw new Error('no document: call setDocument() first');
		return this.doc;
	}

	private markAssetNodesDirty(assetId: string): void {
		for (const scene of this.scenes.values()) {
			for (const layer of scene.layers.values()) {
				for (const [id, top] of layer.nodes) {
					for (const item of walkEntries(top)) {
						if (item.assetId === assetId) {
							this.dirtyNodes.add(id);
							break;
						}
					}
				}
			}
		}
	}

	private createTargets(resolution: number): Targets {
		const clamped = clampTargetResolution(this.width, this.height, resolution, this.maxTextureSize);
		const make = (): RenderTexture =>
			RenderTexture.create({ width: this.width, height: this.height, resolution: clamped, antialias: true });
		return { frame: make(), a: make(), b: make(), resolution: clamped };
	}

	/** Destroy `targets`, first unbinding them from the transition quad and the fallback sprites. */
	private destroyTargets(targets: Targets): void {
		if (!this.compositeRoot.destroyed) this.transitionQuad.releaseFrames();
		if (!this.compositeRoot3d.destroyed) this.transitionMesh.releaseFrames();
		if (!this.fallbackRoot.destroyed) {
			this.fallbackA.texture = Texture.EMPTY;
			this.fallbackB.texture = Texture.EMPTY;
		}
		targets.frame.destroy(true);
		targets.a.destroy(true);
		targets.b.destroy(true);
	}

	// ---------------------------------------------------------------- document sync

	private unlinkMasks(entry: SceneEntry): void {
		for (const layer of entry.layers.values()) {
			for (const top of layer.nodes.values()) for (const item of walkEntries(top)) if (item.container.mask) item.container.mask = null;
		}
		entry.maskTargets.clear();
	}

	private destroyNodeEntry(entry: NodeEntry): void {
		for (const item of walkEntries(entry)) {
			if (this.entries.get(item.node.id) === item) this.entries.delete(item.node.id);
			if (item.video) this.videoEntries.delete(item);
			if (item.model3d) this.model3dEntries.delete(item);
		}
		destroyEntry(entry);
	}

	private destroyLayerNodes(layer: LayerEntry): void {
		for (const entry of layer.nodes.values()) this.destroyNodeEntry(entry);
		layer.nodes.clear();
		layer.order = [];
	}

	private destroyScene(id: string): void {
		const entry = this.scenes.get(id);
		if (!entry) return;
		this.unlinkMasks(entry);
		for (const layer of entry.layers.values()) {
			this.destroyLayerNodes(layer);
			layer.container.destroy();
		}
		entry.background.destroy({ context: true });
		entry.camera.destroy();
		entry.root.destroy();
		this.scenes.delete(id);
	}

	setDocument(doc: CFDocument): void {
		this.assertAlive();
		for (const id of [...this.scenes.keys()]) this.destroyScene(id);
		this.dirtyScenes.clear();
		this.dirtyLayers.clear();
		this.dirtyNodes.clear();
		const resolved = this.resolveTemplate(doc, this.values);
		this.source = doc;
		this.doc = resolved;
		this.version++;
		this.assets.sync(doc.assets, referencedAssets(resolved));
		if (this.preparedModels.size > 0) {
			const keep = new Set<string>();
			for (const scene of resolved.scenes) {
				for (const node of sceneNodes(scene)) if (node.type === 'model3d') keep.add(node.id);
			}
			this.disposeModels(this.bridge, keep);
		}
		if (!this.options.fonts) {
			if (this.fontLoader) this.retiredFontLoaders.push(this.fontLoader);
			this.fontLoader = createBrowserFontLoader(doc, this.options.assets);
		}
		this.ensuredFonts.clear();
	}

	applyPatches(doc: CFDocument, patches: readonly CFPatch[]): void {
		this.assertAlive();
		if (!this.doc) {
			this.setDocument(doc);
			return;
		}
		const resolved = this.resolveTemplate(doc, this.values);
		const plan = planPatches(resolved, patches);
		if (plan.full) {
			this.setDocument(doc);
			return;
		}
		this.source = doc;
		this.doc = resolved;
		this.version++;
		for (const id of plan.scenes) this.dirtyScenes.add(id);
		for (const id of plan.layers) this.dirtyLayers.add(id);
		for (const id of plan.nodes) this.dirtyNodes.add(id);
		const alive = new Set(doc.scenes.map((scene) => scene.id));
		for (const id of [...this.scenes.keys()]) if (!alive.has(id)) this.destroyScene(id);
	}

	setTemplateValues(values: Readonly<Record<string, string>> | null): void {
		this.assertAlive();
		if (values === this.values) return;
		this.values = values;
		if (this.source) this.setDocument(this.source);
	}

	templateValues(): Readonly<Record<string, string>> | null {
		return this.values;
	}

	/** Whether reconciling `scene` would build or destroy anything. */
	private sceneNeedsWork(scene: Scene, entry: SceneEntry): boolean {
		const layerIds = scene.layers.map((layer) => layer.id);
		if (!sameOrder(layerIds, entry.layerOrder)) return true;
		for (const layer of scene.layers) {
			if (this.dirtyLayers.has(layer.id)) return true;
			const layerEntry = entry.layers.get(layer.id);
			if (!layerEntry) return true;
			if (!sameOrder(layer.children.map((node) => node.id), layerEntry.order)) return true;
			for (const node of layer.children) {
				const built = layerEntry.nodes.get(node.id);
				if (!built || built.node !== node || this.dirtyNodes.has(node.id)) return true;
			}
		}
		return false;
	}

	private buildContext(doc: CFDocument): BuildContext {
		return {
			doc,
			assets: this.assets,
			measurer: this.measurer,
			resolution: this.rasterResolution,
			textResolution: this.textResolution,
			register: (entry) => {
				this.entries.set(entry.node.id, entry);
				if (entry.video) this.videoEntries.add(entry);
				if (entry.model3d) this.model3dEntries.add(entry);
			}
		};
	}

	private reconcileLayer(layer: Layer, layerEntry: LayerEntry, context: BuildContext): void {
		if (this.dirtyLayers.has(layer.id)) {
			this.destroyLayerNodes(layerEntry);
			this.dirtyLayers.delete(layer.id);
		}
		const wanted = new Set<string>();
		for (const node of layer.children) {
			wanted.add(node.id);
			const built = layerEntry.nodes.get(node.id);
			if (built && (built.node !== node || this.dirtyNodes.has(node.id))) {
				this.destroyNodeEntry(built);
				layerEntry.nodes.delete(node.id);
			}
			this.dirtyNodes.delete(node.id);
			if (!layerEntry.nodes.has(node.id)) layerEntry.nodes.set(node.id, buildNode(node, context));
		}
		for (const [id, entry] of [...layerEntry.nodes]) {
			if (wanted.has(id)) continue;
			this.destroyNodeEntry(entry);
			layerEntry.nodes.delete(id);
		}
		const order = layer.children.map((node) => node.id);
		if (!sameOrder(order, layerEntry.order) || layerEntry.container.children.length !== order.length) {
			layerEntry.container.removeChildren();
			for (const id of order) layerEntry.container.addChild((layerEntry.nodes.get(id) as NodeEntry).container);
			layerEntry.order = order;
		}
	}

	/**
	 * Point every `node.mask` at the display of its target in the same scene,
	 * following core `NodeMask`. A mask is ignored (the node draws unmasked,
	 * with one console warning per node) when its target is missing from the
	 * scene, is the node itself, an ancestor or a descendant of it, or is not
	 * a shape or path node. A linked target is never drawn as content: its
	 * filters are detached and its own mask is ignored (masks never chain), so
	 * a node that is a mask target is not masked itself. A node referenced as
	 * a target only by such ignored chains is not drawn either.
	 */
	private linkMasks(entry: SceneEntry): void {
		const local = new Map<string, NodeEntry>();
		const layerOf = new Map<NodeEntry, LayerEntry>();
		for (const layer of entry.layers.values()) {
			for (const top of layer.nodes.values()) {
				for (const item of walkEntries(top)) {
					local.set(item.node.id, item);
					layerOf.set(item, layer);
				}
			}
		}
		entry.crossMasks = { targets: new Set(), masked: new Set() };
		entry.maskTargets.clear();
		const links: [NodeEntry, NodeEntry, boolean][] = [];
		const referenced = new Set<NodeEntry>();
		for (const item of local.values()) {
			if (!item.container.renderable) item.container.renderable = true;
			const mask = item.node.mask;
			if (!mask) continue;
			const target = local.get(mask.nodeId);
			const id = item.node.id;
			let problem: string | undefined;
			if (!target) problem = `its mask target "${mask.nodeId}" is not in this scene`;
			else if (target === item) problem = 'it cannot mask itself';
			else if (isInside(item, target)) problem = `its mask target "${mask.nodeId}" is one of its groups`;
			else if (isInside(target, item)) problem = `its mask target "${mask.nodeId}" is inside it`;
			else if (target.node.type !== 'shape' && target.node.type !== 'path') problem = `its mask target "${mask.nodeId}" is not a shape or path node`;
			if (problem !== undefined || !target) {
				warnOnce(`mask:${id}`, `node "${id}" is drawn unmasked: ${problem ?? 'invalid mask'}`);
				continue;
			}
			links.push([item, target, mask.inverse ?? false]);
			referenced.add(target);
		}
		for (const [item, target, inverse] of links) {
			if (referenced.has(item)) {
				warnOnce(`mask-chain:${item.node.id}`, `node "${item.node.id}" is a mask target, so its own mask is ignored (masks never chain)`);
				continue;
			}
			item.container.setMask({ mask: target.container, inverse });
			entry.maskTargets.add(target);
			const itemLayer = layerOf.get(item) as LayerEntry;
			const targetLayer = layerOf.get(target) as LayerEntry;
			if (itemLayer !== targetLayer) {
				entry.crossMasks.targets.add(targetLayer);
				entry.crossMasks.masked.add(itemLayer);
			}
		}
		for (const item of local.values()) {
			// A mask target draws only its coverage: no filters (restored once it is no longer a target).
			const wanted = entry.maskTargets.has(item) ? [] : item.filters;
			const current = item.container.filters ?? [];
			if (current.length !== wanted.length || current.some((filter, index) => filter !== wanted[index])) {
				item.container.filters = wanted.length > 0 ? wanted : null;
			}
			// Referenced only through an ignored chain: still a mask shape, so not content either.
			if (referenced.has(item) && !entry.maskTargets.has(item)) item.container.renderable = false;
		}
		// Pixi toggles `includeInBuild` on mask targets without telling the target's render
		// group, so an already-built layer would keep drawing (or keep hiding) the target.
		for (const layer of entry.layers.values()) {
			const group = layer.container.renderGroup;
			if (group) group.structureDidChange = true;
		}
	}

	/**
	 * A layer bakes its stencil-mask vertices from the target's `groupTransform` when it builds
	 * instructions, but Pixi computes a target layer's transforms only when it reaches that
	 * layer's render group, which can be later in the same frame. Masks across layers would then
	 * use stale (or, on the first frame, identity) transforms. Bring the target layers' transforms
	 * up to date first and rebuild the masked layers so every frame uses this frame's state.
	 */
	private syncCrossLayerMasks(entry: SceneEntry): void {
		const { targets, masked } = entry.crossMasks;
		if (masked.size === 0) return;
		for (const layer of targets) {
			const group = layer.container.renderGroup;
			if (group) updateRenderGroupTransforms(group, true);
		}
		for (const layer of masked) {
			const group = layer.container.renderGroup;
			if (group) group.structureDidChange = true;
		}
	}

	/** Make the cached display tree of `scene` match the document. */
	private reconcileScene(doc: CFDocument, scene: Scene): SceneEntry {
		if (this.dirtyScenes.has(scene.id)) {
			this.destroyScene(scene.id);
			this.dirtyScenes.delete(scene.id);
		}
		let entry = this.scenes.get(scene.id);
		if (!entry) {
			const root = new Container({ label: `scene:${scene.id}` });
			const background = new Graphics();
			const camera = new Container();
			root.addChild(background, camera);
			entry = {
				root,
				background,
				backgroundKey: '',
				camera,
				layers: new Map(),
				layerOrder: [],
				crossMasks: { targets: new Set(), masked: new Set() },
				maskTargets: new Set()
			};
			this.scenes.set(scene.id, entry);
		}
		if (!this.sceneNeedsWork(scene, entry)) return entry;
		this.unlinkMasks(entry);
		const context = this.buildContext(doc);
		const wanted = new Set<string>();
		for (const layer of scene.layers) {
			wanted.add(layer.id);
			let layerEntry = entry.layers.get(layer.id);
			if (!layerEntry) {
				layerEntry = { container: new Container({ isRenderGroup: true, label: `layer:${layer.id}` }), nodes: new Map(), order: [] };
				entry.layers.set(layer.id, layerEntry);
			}
			this.reconcileLayer(layer, layerEntry, context);
		}
		for (const [id, layerEntry] of [...entry.layers]) {
			if (wanted.has(id)) continue;
			this.destroyLayerNodes(layerEntry);
			layerEntry.container.destroy();
			entry.layers.delete(id);
		}
		const order = scene.layers.map((layer) => layer.id);
		if (!sameOrder(order, entry.layerOrder)) {
			entry.camera.removeChildren();
			for (const id of order) entry.camera.addChild((entry.layers.get(id) as LayerEntry).container);
			entry.layerOrder = order;
		}
		this.linkMasks(entry);
		// Linking a mask turns its target into a non-drawn stencil source. Layers whose own children
		// did not change keep cached render instructions, so re-add every layer's children to make
		// Pixi rebuild them; the result then equals a fresh build (patch sync = full sync).
		for (const layerEntry of entry.layers.values()) {
			const children = [...layerEntry.container.children];
			layerEntry.container.removeChildren();
			if (children.length > 0) layerEntry.container.addChild(...children);
		}
		return entry;
	}

	// ---------------------------------------------------------------- loading

	/** Load every font and texture the given scenes need. Never rejects; failures are recorded. */
	private async prepare(doc: CFDocument, scenes: readonly Scene[]): Promise<void> {
		const version = this.version;
		const loader = this.fontLoader;
		const fonts = new Map<string, FontRequest>();
		const loads: Promise<void>[] = [];
		const svgNodes: Extract<Node, { type: 'svg' }>[] = [];
		for (const scene of scenes) {
			for (const node of sceneNodes(scene)) {
				if (node.type === 'text') {
					const styles = [node.base, ...node.runs.map((run) => ({ ...node.base, ...run.style }))];
					for (const style of styles) {
						const request: FontRequest = { family: style.fontFamily, weight: style.fontWeight, style: style.italic ? 'italic' : 'normal' };
						const key = fontRequestKey(request);
						if (!this.ensuredFonts.has(key)) fonts.set(key, request);
					}
				} else if (node.type === 'procedural') {
					// CF-307: a bar chart's labels draw in their `font` family, weight 400.
					const family = proceduralFontFamily(node);
					if (family !== undefined) {
						const request: FontRequest = { family, weight: 400, style: 'normal' };
						const key = fontRequestKey(request);
						if (!this.ensuredFonts.has(key)) fonts.set(key, request);
					}
				} else if (node.type === 'image') {
					const id = resolveImageAssetId(doc, node);
					if (id === undefined) {
						const name = typeof node.assetId === 'string' ? node.assetId : node.assetId.var;
						this.assets.recordError(`var:${name}`, `image variable "${name}" is not defined`);
					} else loads.push(this.assets.requestImage(id));
				} else if (node.type === 'svg') {
					svgNodes.push(node);
					loads.push(this.assets.requestSvg(node.assetId));
				}
			}
		}
		if (fonts.size > 0 && loader) {
			const requests = [...fonts.values()];
			const load = loader.ensure(requests).catch((error: unknown) => {
				this.assets.recordError('fonts', error instanceof Error ? error.message : String(error));
			});
			this.fontLoads.add(load);
			void load.finally(() => this.fontLoads.delete(load));
			loads.push(
				load.then(() => {
					if (this.version === version && this.fontLoader === loader) {
						for (const key of fonts.keys()) this.ensuredFonts.add(key);
					}
				})
			);
		}
		await Promise.allSettled(loads);
		if (this.destroyed || this.version !== version) return;
		const rasters: Promise<void>[] = [];
		for (const node of svgNodes) {
			const xml = this.assets.getSvg(node.assetId);
			if (xml === undefined || xml === 'error' || !svgUsesTexture(node, xml)) continue;
			const size = svgRasterSize(node, this.rasterResolution);
			rasters.push(this.assets.requestSvgRaster(node.assetId, size.width, size.height, this.rasterResolution, node.recolor));
		}
		await Promise.allSettled(rasters);
		if (this.destroyed || this.version !== version) return;
		// The current loader now holds every face this frame needs; release the replaced ones.
		for (const retired of this.retiredFontLoaders.splice(0)) retired.dispose?.();
	}

	// ---------------------------------------------------------------- drawing

	private sceneSize(doc: CFDocument, scene: Scene): { width: number; height: number } {
		return { width: scene.width ?? doc.width, height: scene.height ?? doc.height };
	}

	/** Reconcile `scene` and apply per-layer parallax camera transforms, node states, masks, video, and 3D frames. */
	private prepareSceneForDraw(
		doc: CFDocument,
		scene: Scene,
		localMs: number,
		rect: NormRect,
		hideGuides: boolean,
		targetResolution: number,
		videos: readonly VideoFrameRequest[] = [],
		models: readonly Model3dRequest[] = []
	): SceneEntry {
		const entry = this.reconcileScene(doc, scene);
		const size = this.sceneSize(doc, scene);
		const background = scene.background ?? doc.background;
		this.lastBackground = background;
		const backgroundKey = this.options.transparent ? 'none' : `${background}|${this.width}x${this.height}`;
		if (backgroundKey !== entry.backgroundKey) {
			entry.background.clear();
			if (!this.options.transparent) {
				const { rgb, alpha } = parseHexColor(background);
				entry.background.rect(0, 0, this.width, this.height).fill({ color: rgb, alpha });
			}
			entry.backgroundKey = backgroundKey;
		}
		// Per-layer parallax camera transforms live on each LayerEntry.container so layers can move at different depths.
		entry.camera.position.set(0, 0);
		entry.camera.scale.set(1, 1);
		entry.camera.updateLocalTransform();
		const outSize = { width: this.width, height: this.height };
		const targetLayerTransform = new Map<NodeEntry, Matrix>();
		for (const layer of scene.layers) {
			const layerEntry = entry.layers.get(layer.id) as LayerEntry;
			const layerCam = layerCameraTransform(rect, size, outSize, layer.parallax ?? 1, this.parallaxOffsetValue);
			layerEntry.container.position.set(layerCam.x, layerCam.y);
			layerEntry.container.scale.set(layerCam.scaleX, layerCam.scaleY);
			layerEntry.container.updateLocalTransform();
			layerEntry.container.alpha = layer.opacity;
			layerEntry.container.visible = layer.visible && !(hideGuides && layer.role === 'guide');
			const layerRoot = layerEntry.container.localTransform;
			if (entry.maskTargets.size > 0) {
				for (const top of layerEntry.nodes.values()) {
					for (const item of walkEntries(top)) {
						if (entry.maskTargets.has(item)) targetLayerTransform.set(item, layerRoot);
					}
				}
			}
			// A hidden layer draws nothing, but mask targets in it still stencil other layers,
			// so their state must follow this frame too.
			if (!layerEntry.container.visible && !entry.crossMasks.targets.has(layerEntry)) continue;
			for (const node of layer.children) applyNodeState(layerEntry.nodes.get(node.id) as NodeEntry, localMs, scene.durationMs, layerRoot);
		}
		for (const maskTarget of entry.maskTargets) {
			// The mask is binary coverage: the target's (and its groups') opacity does not matter.
			syncMaskTarget(maskTarget, localMs, scene.durationMs, targetLayerTransform.get(maskTarget) ?? entry.camera.localTransform);
		}
		// After the frame's own visibility: a node of another retained scene may be hidden too, which
		// is harmless, since each draw sets every node's visibility again before this. Mask targets
		// are not content, so hiding one changes nothing.
		for (const id of this.hidden) {
			const hiddenEntry = this.entries.get(id);
			if (hiddenEntry && !entry.maskTargets.has(hiddenEntry)) hiddenEntry.container.visible = false;
		}
		const provider = this.provider;
		if (provider) {
			for (const video of videos) {
				const videoEntry = this.entries.get(video.nodeId);
				if (videoEntry) updateVideoDisplay(videoEntry, provider.frame(video.nodeId));
			}
		}
		const bridge = this.bridge;
		if (bridge && models.length > 0) this.drawModels(bridge, models, targetResolution);
		this.syncCrossLayerMasks(entry);
		return entry;
	}

	/** Apply the state of `scene` at `localMs` and render it into `target`. Synchronous. */
	private drawScene(
		doc: CFDocument,
		scene: Scene,
		localMs: number,
		rect: NormRect,
		hideGuides: boolean,
		target: RenderTexture,
		videos: readonly VideoFrameRequest[] = [],
		models: readonly Model3dRequest[] = []
	): void {
		const entry = this.prepareSceneForDraw(doc, scene, localMs, rect, hideGuides, target.source.resolution, videos, models);
		this.app.renderer.render({ container: entry.root, target, clear: true, clearColor: [0, 0, 0, 0] });
	}

	/**
	 * The video nodes `scene` draws at `localMs` (CF-303): in a shown layer
	 * (guides too unless `hideGuides`), shown with their groups, inside their
	 * clip windows and their groups', not hidden by `setHiddenNodes`; with
	 * their media time from core `videoMediaTime`.
	 */
	private videoRequests(doc: CFDocument, scene: Scene, localMs: number, hideGuides: boolean, out: VideoFrameRequest[], held = false): VideoFrameRequest[] {
		const visit = (nodes: readonly Node[]): void => {
			for (const node of nodes) {
				if (!node.visible || this.hidden.has(node.id) || !isInsideClipWindow(node, localMs, scene.durationMs)) continue;
				if (node.type === 'group') visit(node.children);
				else if (node.type === 'video') {
					const asset = doc.assets[node.assetId];
					const time = videoMediaTime(node, localMs, asset?.kind === 'video' ? asset.durationMs : undefined, scene.durationMs);
					out.push({ nodeId: node.id, node, asset, sceneId: scene.id, sceneLocalMs: localMs, mediaMs: time.mediaMs, ended: time.ended, ...(held ? { held: true } : {}) });
				}
			}
		};
		for (const layer of scene.layers) {
			if (!layer.visible || (hideGuides && layer.role === 'guide')) continue;
			visit(layer.children);
		}
		return out;
	}

	/**
	 * The model3d nodes `scene` draws at `localMs` (CF-308), by the rules of
	 * {@link PixiRenderer.videoRequests}: shown layers (guides unless
	 * `hideGuides`), shown nodes and groups inside their clip windows, not
	 * hidden by `setHiddenNodes`.
	 */
	private modelRequests(doc: CFDocument, scene: Scene, localMs: number, hideGuides: boolean, out: Model3dRequest[]): Model3dRequest[] {
		const visit = (nodes: readonly Node[]): void => {
			for (const node of nodes) {
				if (!node.visible || this.hidden.has(node.id) || !isInsideClipWindow(node, localMs, scene.durationMs)) continue;
				if (node.type === 'group') visit(node.children);
				else if (node.type === 'model3d') {
					const asset = node.source.kind === 'asset' && Object.hasOwn(doc.assets, node.source.assetId) ? doc.assets[node.source.assetId] : undefined;
					out.push({ node, asset, localMs });
				}
			}
		};
		for (const layer of scene.layers) {
			if (!layer.visible || (hideGuides && layer.role === 'guide')) continue;
			visit(layer.children);
		}
		return out;
	}

	/**
	 * Ask the bridge for a new frame of each requested 3D node whose time,
	 * node object or pixel size changed (CF-308). Sizes follow the node's
	 * world scale this frame and the target's resolution
	 * ({@link model3dDrawSize}).
	 */
	private drawModels(bridge: Model3dBridge, models: readonly Model3dRequest[], resolution: number): void {
		for (const request of models) {
			const entry = this.entries.get(request.node.id);
			const display = entry?.model3d;
			if (!entry || !display || !entry.container.visible) continue;
			const world = entry.world;
			const size = model3dDrawSize(entry.width, entry.height, Math.hypot(world.a, world.b), Math.hypot(world.c, world.d), resolution);
			if (!model3dNeedsDraw(display, entry.node, request.localMs, size.width, size.height)) continue;
			let bitmap: ImageBitmap | undefined;
			try {
				bitmap = bridge.draw(request.node.id, request.localMs, size);
			} catch (error) {
				warnOnce(`model3d-draw:${request.node.id}`, `3D node "${request.node.id}" could not be drawn: ${error instanceof Error ? error.message : String(error)}`);
			}
			updateModel3dDisplay(entry, bitmap, request.localMs);
		}
	}

	/** Drop the frames of model3d entries this frame does not draw (CF-308). */
	private dropStaleModels(drawn: ReadonlySet<string>): void {
		for (const entry of this.model3dEntries) if (entry.model3d?.bitmap && !drawn.has(entry.node.id)) releaseModel3dTexture(entry.model3d);
	}

	/** Release the bridge's models of prepared nodes that are not in `keep` (every one without `keep`). */
	private disposeModels(bridge: Model3dBridge | null, keep?: ReadonlySet<string>): void {
		for (const id of [...this.preparedModels]) {
			if (keep?.has(id)) continue;
			this.preparedModels.delete(id);
			try {
				bridge?.dispose(id);
			} catch (error) {
				warnOnce(`model3d-dispose:${id}`, `3D node "${id}" could not be released: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
	}

	/** Drop the textures of video entries this frame does not draw (their provider resources may be released). */
	private dropStaleVideos(drawn: ReadonlySet<string>): void {
		for (const entry of this.videoEntries) if (entry.video?.source && !drawn.has(entry.node.id)) releaseVideoTexture(entry.video);
	}

	/**
	 * Composite a transition from `targets.a` (outgoing) and `targets.b`
	 * (incoming) into `targets.frame`: the 2D kinds with the
	 * {@link TransitionQuad} (one full-frame pass computing core
	 * `transitionPixel`), the 3D kinds with the {@link TransitionMesh3d} (core
	 * `transition3dGeometry`, perspective-projected faces over a transparent
	 * clear), both drawn straight into the frame target (no intermediate
	 * texture). Lengths go in as the renderer's CSS size, so soft edges, glitch
	 * slices and the 3D camera are the same in output px at every resolution
	 * and export scale. Nothing is allocated: uniforms and vertices are written
	 * into reused objects.
	 */
	private composite(targets: Targets, transition: Exclude<Transition, { kind: 'cut' }>, progress: number): void {
		// The 3D kinds get a crossfade's values here, which only the WebGL 1 fallback uses.
		const values = transitionUniforms(transition, progress, this.width, this.height, this.transitionValues);
		if (this.webgl1) {
			this.compositeFallback(targets, values);
			return;
		}
		if (isTransition3d(transition)) {
			const mesh = this.transitionMesh;
			mesh.setGeometry(transition3dGeometry(transition.kind, progress, this.width, this.height, this.transition3dValues));
			mesh.setFrames(targets.a.source, targets.b.source);
			mesh.fitOutput(this.width, this.height);
			this.app.renderer.render({ container: this.compositeRoot3d, target: targets.frame, clear: true, clearColor: [0, 0, 0, 0] });
			return;
		}
		const quad = this.transitionQuad;
		quad.setUniforms(values);
		quad.setFrames(targets.a.source, targets.b.source);
		quad.fitOutput(this.width, this.height);
		this.app.renderer.render({ container: this.compositeRoot, target: targets.frame, clear: true, clearColor: [0, 0, 0, 0] });
	}

	/** WebGL 1 composite (see {@link PixiRenderer.webgl1}): crossfade, or fade_color through its colour. */
	private compositeFallback(targets: Targets, values: TransitionUniforms): void {
		const p = values.progress;
		let wa = 1 - p;
		let wb = p;
		let wc = 0;
		if (values.kind === 'fade_color') {
			wa = p < 0.5 ? 1 - 2 * p : 0;
			wc = p < 0.5 ? 2 * p : 2 - 2 * p;
			wb = p < 0.5 ? 0 : 2 * p - 1;
		}
		const { fallbackA: a, fallbackB: b, fallbackColor: fill } = this;
		a.texture = targets.a;
		b.texture = targets.b;
		a.alpha = wa;
		b.alpha = wb;
		a.visible = wa > 0;
		b.visible = wb > 0;
		const color = values.color;
		const alpha = color[3];
		fill.visible = wc > 0 && alpha > 0;
		if (fill.visible) {
			// The colour is premultiplied: tint with its straight value, scale by its alpha.
			const red = Math.round((color[0] / alpha) * 255);
			const green = Math.round((color[1] / alpha) * 255);
			const blue = Math.round((color[2] / alpha) * 255);
			fill.tint = (red << 16) | (green << 8) | blue;
			fill.alpha = wc * alpha;
			fill.width = this.width;
			fill.height = this.height;
		}
		this.app.renderer.render({ container: this.fallbackRoot, target: targets.frame, clear: true, clearColor: [0, 0, 0, 0] });
	}

	/**
	 * Load what `request` needs, then draw it into `targets.frame` (the
	 * renderer's own targets, read after loading, when `targets` is omitted).
	 * Re-prepares if the document changed meanwhile. Afterwards evicts scenes
	 * and textures outside the retained window (see {@link PixiRenderer.evict}).
	 * @returns `false`, without drawing anything, while the context is lost.
	 */
	private async draw(request: Request, targets?: Targets): Promise<boolean> {
		for (;;) {
			const doc = this.requireDoc();
			const version = this.version;
			const scenes = this.scenesFor(doc, request);
			if (this.contextLost) return false;
			await this.prepare(doc, scenes);
			this.assertAlive();
			if (version !== this.version) continue;
			if (this.contextLost) return false;
			// Video nodes of this frame (CF-303): the scene-local times are the ones drawn below.
			const frame = request.kind === 'at' ? resolveFrame(doc, request.ms) : undefined;
			const outgoingMs = request.kind === 'scene' ? request.localMs : (frame as NonNullable<typeof frame>).localMs;
			const videosA: VideoFrameRequest[] = [];
			const videosB: VideoFrameRequest[] = [];
			const provider = this.provider;
			if (provider) {
				this.videoRequests(doc, scenes[0] as Scene, outgoingMs, request.hideGuides, videosA);
				// The incoming scene stays at its local 0 for the whole transition: held (a still frame in preview).
				if (scenes[1]) this.videoRequests(doc, scenes[1], 0, request.hideGuides, videosB, true);
				const all = videosB.length > 0 ? [...videosA, ...videosB] : videosA;
				this.dropStaleVideos(new Set(all.map((video) => video.nodeId)));
				const pending = provider.prepare(all, doc);
				if (provider.mode === 'exact') {
					await pending;
					this.assertAlive();
					if (version !== this.version || this.provider !== provider) continue;
					if (this.contextLost) return false;
				} else {
					void pending.catch(() => undefined);
				}
			} else if (this.videoEntries.size > 0) {
				this.dropStaleVideos(new Set());
			}
			// 3D nodes of this frame (CF-308): every model is loaded before anything is drawn.
			const modelsA: Model3dRequest[] = [];
			const modelsB: Model3dRequest[] = [];
			const bridge = this.bridge;
			if (bridge) {
				this.modelRequests(doc, scenes[0] as Scene, outgoingMs, request.hideGuides, modelsA);
				if (scenes[1]) this.modelRequests(doc, scenes[1], 0, request.hideGuides, modelsB);
				const all = modelsB.length > 0 ? [...modelsA, ...modelsB] : modelsA;
				this.dropStaleModels(new Set(all.map((model) => model.node.id)));
				if (all.length > 0) {
					const context = { assets: this.options.assets };
					await Promise.all(
						all.map((model) => {
							this.preparedModels.add(model.node.id);
							return bridge.prepare(model.node, model.asset, context).catch((error: unknown) => {
								warnOnce(`model3d-prepare:${model.node.id}`, `3D node "${model.node.id}" could not be prepared: ${error instanceof Error ? error.message : String(error)}`);
							});
						})
					);
					this.assertAlive();
					if (version !== this.version || this.bridge !== bridge) continue;
					if (this.contextLost) return false;
				}
			} else if (this.model3dEntries.size > 0) {
				this.dropStaleModels(new Set());
			}
			const into = targets ?? this.targets;
			if (request.kind === 'scene' || !frame) {
				const scene = scenes[0] as Scene;
				const rect = request.kind === 'scene' && request.camera && scene.camera ? sampleNormRect(scene.camera.rect, outgoingMs) : FULL_NORM_RECT;
				this.drawScene(doc, scene, outgoingMs, rect, request.hideGuides, into.frame, videosA, modelsA);
				this.evict(doc, [doc.scenes.indexOf(scene)]);
				return true;
			}
			const outgoing = doc.scenes[frame.sceneIndex] as Scene;
			if (!frame.transition) {
				this.drawScene(doc, outgoing, frame.localMs, frame.cameraRect, request.hideGuides, into.frame, videosA, modelsA);
				this.evict(doc, [frame.sceneIndex]);
				return true;
			}
			const incoming = doc.scenes[frame.transition.toSceneIndex] as Scene;
			const incomingRect = incoming.camera ? sampleNormRect(incoming.camera.rect, 0) : FULL_NORM_RECT;
			this.drawScene(doc, outgoing, frame.localMs, frame.cameraRect, request.hideGuides, into.a, videosA, modelsA);
			this.drawScene(doc, incoming, 0, incomingRect, request.hideGuides, into.b, videosB, modelsB);
			this.composite(into, frame.transition.transition, frame.transition.progress);
			this.evict(doc, [frame.sceneIndex, frame.transition.toSceneIndex]);
			return true;
		}
	}

	/**
	 * Asset lifecycle (plan 2.3). Keep the display trees of scenes whose index
	 * is within 1 of a scene just drawn (`rendered`), destroy every other
	 * scene's tree, then release cached asset textures that no image / svg node
	 * of a retained tree uses (reference count zero), and SVG rasters no
	 * retained svg node draws (an earlier recolour or size of a kept asset). Neighbours that were never
	 * built stay unbuilt; nothing is preloaded.
	 */
	private evict(doc: CFDocument, rendered: readonly number[]): void {
		const retained = new Set<string>();
		doc.scenes.forEach((scene, index) => {
			if (rendered.some((drawn) => Math.abs(drawn - index) <= 1)) retained.add(scene.id);
		});
		for (const id of [...this.scenes.keys()]) if (!retained.has(id)) this.destroyScene(id);
		const used = new Set<string>();
		const usedRasters = new Set<string>();
		const models = new Set<string>();
		for (const entry of this.scenes.values()) {
			for (const layer of entry.layers.values()) {
				for (const top of layer.nodes.values()) {
					for (const item of walkEntries(top)) {
						if (item.assetId !== undefined) used.add(item.assetId);
						if (item.rasterKey !== undefined) usedRasters.add(item.rasterKey);
						if (item.model3d) models.add(item.node.id);
					}
				}
			}
		}
		this.assets.release(used, usedRasters);
		// CF-308: a 3D node outside the retained scenes (or deleted) gives its model back.
		if (this.preparedModels.size > 0) this.disposeModels(this.bridge, models);
	}

	/** Render task of `renderAt` / `renderScene`: draw, remember the request, present when drawn. */
	private async drawRequest(request: Request): Promise<void> {
		this.assertAlive();
		const drawn = await this.draw(request);
		this.lastRequest = request;
		if (drawn) this.present();
	}

	private scenesFor(doc: CFDocument, request: Request): Scene[] {
		if (request.kind === 'scene') {
			const scene = doc.scenes.find((item) => item.id === request.sceneId);
			if (!scene) throw new Error(`unknown scene "${request.sceneId}"`);
			return [scene];
		}
		const frame = resolveFrame(doc, request.ms);
		const scenes = [doc.scenes[frame.sceneIndex] as Scene];
		if (frame.transition) scenes.push(doc.scenes[frame.transition.toSceneIndex] as Scene);
		return scenes;
	}

	private present(): void {
		this.presentSprite.texture = this.targets.frame;
		if (this.options.transparent) {
			this.app.renderer.render({ container: this.presentRoot, clear: true, clearColor: [0, 0, 0, 0] });
			return;
		}
		const bg = this.lastBackground ?? this.doc?.background;
		if (bg !== undefined) {
			const { rgb, alpha } = parseHexColor(bg);
			const clearColor: [number, number, number, number] =
				alpha < 1 ? [0, 0, 0, 0] : [((rgb >> 16) & 0xff) / 255, ((rgb >> 8) & 0xff) / 255, (rgb & 0xff) / 255, 1];
			this.app.renderer.render({ container: this.presentRoot, clear: true, clearColor });
			return;
		}
		this.app.renderer.render({ container: this.presentRoot });
	}

	private enqueue<T>(task: () => Promise<T>): Promise<T> {
		const run = this.chain.then(task, task);
		this.chain = run.catch(() => undefined);
		return run;
	}

	renderAt(ms: number, opts: RenderOptions = {}): Promise<void> {
		this.assertAlive();
		if (!Number.isFinite(ms)) return Promise.reject(new Error(`renderAt: time must be a finite number of ms, got ${ms}`));
		const request: Request = { kind: 'at', ms, hideGuides: opts.hideGuides ?? false };
		return this.enqueue(() => this.drawRequest(request));
	}

	renderScene(sceneId: string, localMs: number, opts: RenderOptions = {}): Promise<void> {
		this.assertAlive();
		if (!Number.isFinite(localMs)) {
			return Promise.reject(new Error(`renderScene: time must be a finite number of ms, got ${localMs}`));
		}
		const request: Request = { kind: 'scene', sceneId, localMs, hideGuides: opts.hideGuides ?? false, camera: opts.camera ?? false };
		return this.enqueue(() => this.drawRequest(request));
	}

	private setAllTextResolution(resolution: number): void {
		this.textResolution = resolution;
		for (const scene of this.scenes.values()) {
			for (const layer of scene.layers.values()) for (const entry of layer.nodes.values()) setTextResolution(entry, resolution);
		}
	}

	/** Pixels of the frame (rendered again at `scale` when it is not 1). */
	private async framePixels(scale: number): Promise<PixelData> {
		// Loss is reported first: no read can succeed until the context is back, whatever was rendered.
		if (this.contextLost) throw new Error(CONTEXT_LOST_MESSAGE);
		const request = this.lastRequest;
		if (!request) throw new Error('nothing rendered yet: call renderAt() or renderScene() first');
		if (scale === 1) {
			const { pixels, width, height } = this.app.renderer.extract.pixels(this.targets.frame);
			return { width, height, pixels: unpremultiply(pixels) };
		}
		if (!(scale > 0) || !Number.isFinite(scale)) throw new Error(`invalid extract scale ${scale}`);
		let targetWidth = this.width;
		let targetHeight = this.height;
		let targets = this.createTargets(this.resolution * scale);
		this.setAllTextResolution(this.resolution * scale);
		this.setRasterResolution(this.resolution * scale);
		try {
			for (;;) {
				if (!(await this.draw(request, targets))) throw new Error(CONTEXT_LOST_MESSAGE);
				if (targetWidth === this.width && targetHeight === this.height) break;
				this.destroyTargets(targets);
				targetWidth = this.width;
				targetHeight = this.height;
				targets = this.createTargets(this.resolution * scale);
			}
			const { pixels, width, height } = this.app.renderer.extract.pixels(targets.frame);
			return { width, height, pixels: unpremultiply(pixels) };
		} finally {
			this.setAllTextResolution(this.resolution);
			this.setRasterResolution(this.resolution);
			this.destroyTargets(targets);
		}
	}

	/**
	 * Set the device-px resolution SVG texture rasters are made at (higher
	 * during a scaled export) and mark every top-level node containing an svg
	 * node dirty, so the next draw rebuilds those displays from a raster of
	 * the new size instead of stretching the old one.
	 */
	private setRasterResolution(resolution: number): void {
		if (resolution === this.rasterResolution) return;
		this.rasterResolution = resolution;
		for (const scene of this.scenes.values()) {
			for (const layer of scene.layers.values()) {
				for (const [id, top] of layer.nodes) {
					for (const item of walkEntries(top)) {
						if (item.node.type === 'svg') {
							this.dirtyNodes.add(id);
							break;
						}
					}
				}
			}
		}
	}

	/**
	 * Tiled `OffscreenCanvas` compositor for exports whose device dimensions
	 * exceed {@link PixiRenderer.maxTextureSize} (e.g. 4K/8K PNG export on GPUs
	 * with a 4096px texture limit). Each tile is rendered within `maxTextureSize`
	 * and stitched into a single full-resolution output canvas.
	 */
	private async extractTiled(
		scale: number,
		outWidth: number,
		outHeight: number,
		format: NonNullable<ExtractOptions['format']>,
		quality: number | undefined
	): Promise<Blob> {
		if (this.contextLost) throw new Error(CONTEXT_LOST_MESSAGE);
		const request = this.lastRequest;
		if (!request) throw new Error('nothing rendered yet: call renderAt() or renderScene() first');
		const effRes = this.resolution * scale;
		const doc = this.requireDoc();
		const scenes = this.scenesFor(doc, request);
		const frame = request.kind === 'at' ? resolveFrame(doc, request.ms) : undefined;
		// Mid-transition frames composite two render targets with full-frame UVs; draw at clamped max target and scale onto the output canvas.
		if (frame?.transition) {
			const { width, height, pixels } = await this.framePixels(scale);
			const srcCanvas = new OffscreenCanvas(width, height);
			const outCanvas = new OffscreenCanvas(outWidth, outHeight);
			try {
				const srcCtx = srcCanvas.getContext('2d');
				const outCtx = outCanvas.getContext('2d');
				if (!srcCtx || !outCtx) throw new Error('extract: no 2D context available');
				srcCtx.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
				outCtx.imageSmoothingEnabled = true;
				outCtx.imageSmoothingQuality = 'high';
				outCtx.drawImage(srcCanvas, 0, 0, outWidth, outHeight);
				return await outCanvas.convertToBlob(quality === undefined || format === 'png' ? { type: MIME[format] } : { type: MIME[format], quality });
			} finally {
				srcCanvas.width = 0;
				srcCanvas.height = 0;
				outCanvas.width = 0;
				outCanvas.height = 0;
			}
		}

		this.setAllTextResolution(effRes);
		this.setRasterResolution(effRes);
		const canvas = new OffscreenCanvas(outWidth, outHeight);
		let entry: SceneEntry | undefined;
		try {
			await this.prepare(doc, scenes);
			this.assertAlive();
			if (this.contextLost) throw new Error(CONTEXT_LOST_MESSAGE);
			const outgoingMs = request.kind === 'scene' ? request.localMs : (frame as NonNullable<typeof frame>).localMs;
			const scene = scenes[0] as Scene;
			const videos: VideoFrameRequest[] = [];
			const models: Model3dRequest[] = [];
			const provider = this.provider;
			if (provider) {
				this.videoRequests(doc, scene, outgoingMs, request.hideGuides, videos);
				const pending = provider.prepare(videos, doc);
				if (provider.mode === 'exact') await pending;
			}
			const bridge = this.bridge;
			if (bridge) {
				this.modelRequests(doc, scene, outgoingMs, request.hideGuides, models);
				if (models.length > 0) {
					const context = { assets: this.options.assets };
					await Promise.all(
						models.map((model) => {
							this.preparedModels.add(model.node.id);
							return bridge.prepare(model.node, model.asset, context).catch(() => undefined);
						})
					);
				}
			}
			const rect =
				request.kind === 'scene'
					? request.camera && scene.camera
						? sampleNormRect(scene.camera.rect, outgoingMs)
						: FULL_NORM_RECT
					: (frame as NonNullable<typeof frame>).cameraRect;
			entry = this.prepareSceneForDraw(doc, scene, outgoingMs, rect, request.hideGuides, effRes, videos, models);
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('extract: no 2D context available');
			const tileMax = Math.max(64, Math.min(this.maxTextureSize, 4096));
			const scaleX = outWidth / Math.max(1, this.width);
			const scaleY = outHeight / Math.max(1, this.height);
			for (let ty = 0; ty < outHeight; ty += tileMax) {
				const th = Math.min(tileMax, outHeight - ty);
				for (let tx = 0; tx < outWidth; tx += tileMax) {
					const tw = Math.min(tileMax, outWidth - tx);
					const tileTarget = RenderTexture.create({ width: tw, height: th, resolution: 1, antialias: true });
					try {
						entry.root.position.set(-tx, -ty);
						entry.root.scale.set(scaleX, scaleY);
						this.app.renderer.render({ container: entry.root, target: tileTarget, clear: true, clearColor: [0, 0, 0, 0] });
						const extracted = this.app.renderer.extract.pixels(tileTarget);
						const straight = unpremultiply(extracted.pixels);
						ctx.putImageData(new ImageData(straight as Uint8ClampedArray<ArrayBuffer>, extracted.width, extracted.height), tx, ty);
					} finally {
						tileTarget.destroy(true);
					}
				}
			}
			return await canvas.convertToBlob(quality === undefined || format === 'png' ? { type: MIME[format] } : { type: MIME[format], quality });
		} finally {
			if (entry) {
				entry.root.position.set(0, 0);
				entry.root.scale.set(1, 1);
			}
			this.setAllTextResolution(this.resolution);
			this.setRasterResolution(this.resolution);
			canvas.width = 0;
			canvas.height = 0;
		}
	}

	extract(opts: ExtractOptions = {}): Promise<Blob> {
		this.assertAlive();
		const format = opts.format ?? 'png';
		if (!Object.hasOwn(MIME, format)) return Promise.reject(new Error(`extract: unsupported format "${String(format)}"`));
		const scale = opts.scale ?? 1;
		return this.enqueue(async () => {
			this.assertAlive();
			if (this.contextLost) throw new Error(CONTEXT_LOST_MESSAGE);
			if (!this.lastRequest) throw new Error('nothing rendered yet: call renderAt() or renderScene() first');
			if (!(scale > 0) || !Number.isFinite(scale)) throw new Error(`invalid extract scale ${scale}`);
			const outWidth = Math.max(1, Math.round(this.width * this.resolution * scale));
			const outHeight = Math.max(1, Math.round(this.height * this.resolution * scale));
			if (outWidth > this.maxTextureSize || outHeight > this.maxTextureSize) {
				return this.extractTiled(scale, outWidth, outHeight, format, opts.quality);
			}
			const { width, height, pixels } = await this.framePixels(scale);
			const canvas = new OffscreenCanvas(width, height);
			try {
				const context = canvas.getContext('2d');
				if (!context) throw new Error('extract: no 2D context available');
				context.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
				const quality = format === 'png' ? undefined : opts.quality;
				return await canvas.convertToBlob(quality === undefined ? { type: MIME[format] } : { type: MIME[format], quality });
			} finally {
				canvas.width = 0;
				canvas.height = 0;
			}
		});
	}

	readPixels(): Promise<PixelData> {
		this.assertAlive();
		return this.enqueue(async () => {
			this.assertAlive();
			return this.framePixels(1);
		});
	}

	nodeDisplay(id: string): Container | undefined {
		return this.entries.get(id)?.container;
	}

	setHiddenNodes(ids: Iterable<string>): void {
		this.assertAlive();
		this.hidden = new Set(ids);
	}

	hiddenNodes(): string[] {
		return [...this.hidden];
	}

	async whenReady(): Promise<void> {
		await this.chain;
		await this.assets.whenSettled();
		while (this.fontLoads.size > 0) await Promise.allSettled([...this.fontLoads]);
		await this.provider?.whenReady();
	}

	setVideoProvider(provider: VideoFrameProvider | null): void {
		this.assertAlive();
		if (provider === this.provider) return;
		// The old provider's resources are no longer ours to draw.
		for (const entry of this.videoEntries) if (entry.video) releaseVideoTexture(entry.video);
		this.provider = provider;
	}

	videoProvider(): VideoFrameProvider | null {
		return this.provider;
	}

	setModel3dBridge(bridge: Model3dBridge | null): void {
		this.assertAlive();
		if (bridge === this.bridge) return;
		for (const entry of this.model3dEntries) if (entry.model3d) releaseModel3dTexture(entry.model3d);
		this.disposeModels(this.bridge);
		this.bridge = bridge;
	}

	model3dBridge(): Model3dBridge | null {
		return this.bridge;
	}

	resize(width: number, height: number): void {
		this.assertAlive();
		if (!(width > 0 && height > 0)) throw new Error(`invalid size ${width}x${height}`);
		this.width = width;
		this.height = height;
		this.version++;
		this.app.renderer.resize(width, height);
		this.destroyTargets(this.targets);
		this.targets = this.createTargets(this.resolution);
		this.lastRequest = undefined;
	}

	setParallaxOffset(dx: number, dy: number): void {
		this.assertAlive();
		const x = Number.isFinite(dx) ? dx : 0;
		const y = Number.isFinite(dy) ? dy : 0;
		this.parallaxOffsetValue = x === 0 && y === 0 ? undefined : { x, y };
	}

	parallaxOffset(): { readonly x: number; readonly y: number } {
		return this.parallaxOffsetValue ? { x: this.parallaxOffsetValue.x, y: this.parallaxOffsetValue.y } : { x: 0, y: 0 };
	}

	getErrors(): ReadonlyArray<AssetError> {
		const errors = this.assets.getErrors();
		if (this.deviceError !== undefined) errors.push({ assetId: GPU_DEVICE_ERROR_ID, message: this.deviceError });
		return errors;
	}

	stats(): RendererStats {
		this.assertAlive();
		return {
			scenesRetained: this.scenes.size,
			texturesLive: this.assets.liveTextureCount(),
			managedTextures: managedTextureCount(this.app),
			videoTextures: [...this.videoEntries].filter((entry) => entry.video?.source !== undefined).length,
			model3dTextures: [...this.model3dEntries].filter((entry) => entry.model3d?.bitmap !== undefined).length,
			model3dPrepared: this.preparedModels.size
		};
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.app.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
		this.app.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
		this.app.renderer.runners.contextChange.remove(this.gpuRunner);
		for (const id of [...this.scenes.keys()]) this.destroyScene(id);
		this.provider = null;
		this.disposeModels(this.bridge);
		this.bridge = null;
		this.presentSprite.texture = null as never;
		this.destroyTargets(this.targets);
		this.presentRoot.destroy({ children: true });
		this.compositeRoot.destroy({ children: true });
		this.compositeRoot3d.destroy({ children: true });
		this.fallbackRoot.destroy({ children: true });
		this.assets.destroy();
		if (!this.options.fonts) {
			for (const loader of this.retiredFontLoaders.splice(0)) loader.dispose?.();
			this.fontLoader?.dispose?.();
		}
		// `{ removeView: true }`, not `true`: `true` also releases Pixi's process-wide pools
		// (`releaseGlobalResources`), destroying pooled batches that other live renderers (the
		// editor stage while an export's node rasterizer is disposed) still draw with.
		this.app.destroy({ removeView: true }, { children: true, texture: true });
	}
}

/**
 * Create a PixiJS v8 renderer for CanvasForge documents (plan CF-105 / CF-106).
 *
 * The Pixi `Application` is initialised with `autoStart: false` and
 * `sharedTicker: false`; no ticker ever runs and nothing reads a clock, so a
 * frame depends only on the document and the requested time (RNF-03). Each
 * frame is drawn into an offscreen render texture (scene background first),
 * then presented on the canvas; `extract` / `readPixels` read that texture.
 *
 * Scenes whose size differs from `width` x `height` are stretched to it.
 * Call `setDocument` before rendering.
 */
export async function createRenderer(options: RendererOptions): Promise<Renderer> {
	const app = new Application();
	await app.init({
		...(options.canvas ? { canvas: options.canvas } : {}),
		preference: options.preference ?? 'webgl',
		autoStart: false,
		sharedTicker: false,
		antialias: true,
		width: options.width,
		height: options.height,
		resolution: options.resolution ?? 1,
		backgroundAlpha: 0,
		preserveDrawingBuffer: false,
		// WebGL needs the back buffer for filter-based blend modes (`overlay`); WebGPU ignores it.
		useBackBuffer: true
	});
	app.ticker.stop();
	return new PixiRenderer(app, options);
}
