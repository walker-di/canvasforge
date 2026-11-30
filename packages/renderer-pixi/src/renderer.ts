import {
	FULL_NORM_RECT,
	resolveFrame,
	sampleNormRect,
	type CFDocument,
	type CFPatch,
	type Layer,
	type Node,
	type NormRect,
	type Scene,
	type TextMeasurer
} from '@canvasforge/core';
import { Application, Container, Graphics, RenderTexture, Sprite, updateRenderGroupTransforms } from 'pixi.js';
import { AssetCache, type AssetError } from './assets.js';
import { parseHexColor } from './color.js';
import { createBrowserFontLoader, fontRequestKey, type AssetLoader, type FontLoader, type FontRequest } from './fonts.js';
import { cameraTransform } from './geometry.js';
import { createCanvasMeasurer } from './measure.js';
import {
	applyNodeState,
	buildNode,
	destroyEntry,
	resolveImageAssetId,
	setTextResolution,
	svgRasterSize,
	svgUsesTexture,
	walkEntries,
	warnOnce,
	type BuildContext,
	type NodeEntry
} from './nodes.js';
import { planPatches } from './patches.js';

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
}

/** Options of {@link Renderer.renderAt} and {@link Renderer.renderScene}. */
export interface RenderOptions {
	/** Hide layers with `role: 'guide'`. Default `false`. */
	hideGuides?: boolean;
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

/** Draws CanvasForge documents with PixiJS v8. Every frame is an explicit, awaited render. */
export interface Renderer {
	/** The canvas drawn into. */
	readonly canvas: HTMLCanvasElement;
	/** Full sync: drop every display, release assets the new document no longer references. */
	setDocument(doc: CFDocument): void;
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
	 * Editor view: draw one scene at `localMs`, without transitions and
	 * without its camera (the whole scene canvas), so node coordinates map 1:1.
	 * @throws Error (rejects) when the scene does not exist or `localMs` is `NaN` or infinite.
	 */
	renderScene(sceneId: string, localMs: number, opts?: RenderOptions): Promise<void>;
	/**
	 * Encode the last rendered frame. `scale` other than 1 re-renders that
	 * frame at `resolution * scale` (text re-rasterised at that resolution).
	 * @throws Error (rejects) before the first render.
	 */
	extract(opts?: ExtractOptions): Promise<Blob>;
	/** RGBA of the last rendered frame at full canvas size (device px). Rejects before the first render. */
	readPixels(): Promise<PixelData>;
	/** Container of a node, once its scene has been rendered at least once; `undefined` otherwise. */
	nodeDisplay(id: string): Container | undefined;
	/** Resolves when queued renders and every pending font / texture load have settled. */
	whenReady(): Promise<void>;
	/** Resize the output (canvas and offscreen targets). The next render draws at the new size. */
	resize(width: number, height: number): void;
	/** Asset loads that failed (those nodes draw as placeholders). Cleared by `setDocument`. */
	getErrors(): ReadonlyArray<AssetError>;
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
}

interface Targets {
	frame: RenderTexture;
	a: RenderTexture;
	b: RenderTexture;
	resolution: number;
}

type Request =
	| { kind: 'at'; ms: number; hideGuides: boolean }
	| { kind: 'scene'; sceneId: string; localMs: number; hideGuides: boolean };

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

const MIME: Readonly<Record<NonNullable<ExtractOptions['format']>, string>> = {
	png: 'image/png',
	jpeg: 'image/jpeg',
	webp: 'image/webp'
};

class PixiRenderer implements Renderer {
	private doc: CFDocument | undefined;
	private version = 0;
	private destroyed = false;
	private readonly scenes = new Map<string, SceneEntry>();
	private readonly entries = new Map<string, NodeEntry>();
	private readonly dirtyScenes = new Set<string>();
	private readonly dirtyLayers = new Set<string>();
	private readonly dirtyNodes = new Set<string>();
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
	private readonly compositeA = new Sprite();
	private readonly compositeColor = new Graphics();
	private readonly compositeB = new Sprite();
	private width: number;
	private height: number;
	private readonly resolution: number;
	private lastRequest: Request | undefined;
	private chain: Promise<unknown> = Promise.resolve();
	private textResolution: number;

	constructor(
		private readonly app: Application,
		private readonly options: RendererOptions
	) {
		this.width = options.width;
		this.height = options.height;
		this.resolution = options.resolution ?? 1;
		this.textResolution = this.resolution;
		this.assets = new AssetCache(options.assets);
		this.measurer = options.measurer ?? createCanvasMeasurer();
		this.fontLoader = options.fonts;
		this.targets = this.createTargets(this.resolution);
		this.presentRoot.addChild(this.presentSprite);
		this.compositeRoot.addChild(this.compositeA, this.compositeColor, this.compositeB);
	}

	get canvas(): HTMLCanvasElement {
		return this.app.canvas;
	}

	private assertAlive(): void {
		if (this.destroyed) throw new Error('renderer destroyed');
	}

	private requireDoc(): CFDocument {
		if (!this.doc) throw new Error('no document: call setDocument() first');
		return this.doc;
	}

	private createTargets(resolution: number): Targets {
		const make = (): RenderTexture =>
			RenderTexture.create({ width: this.width, height: this.height, resolution, antialias: true });
		return { frame: make(), a: make(), b: make(), resolution };
	}

	private destroyTargets(targets: Targets): void {
		targets.frame.destroy(true);
		targets.a.destroy(true);
		targets.b.destroy(true);
	}

	// ---------------------------------------------------------------- document sync

	private unlinkMasks(entry: SceneEntry): void {
		for (const layer of entry.layers.values()) {
			for (const top of layer.nodes.values()) for (const item of walkEntries(top)) if (item.container.mask) item.container.mask = null;
		}
	}

	private destroyNodeEntry(entry: NodeEntry): void {
		for (const item of walkEntries(entry)) if (this.entries.get(item.node.id) === item) this.entries.delete(item.node.id);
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
		this.doc = doc;
		this.version++;
		this.assets.sync(doc.assets, referencedAssets(doc));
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
		const plan = planPatches(doc, patches);
		if (plan.full) {
			this.setDocument(doc);
			return;
		}
		this.doc = doc;
		this.version++;
		for (const id of plan.scenes) this.dirtyScenes.add(id);
		for (const id of plan.layers) this.dirtyLayers.add(id);
		for (const id of plan.nodes) this.dirtyNodes.add(id);
		const alive = new Set(doc.scenes.map((scene) => scene.id));
		for (const id of [...this.scenes.keys()]) if (!alive.has(id)) this.destroyScene(id);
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
			resolution: this.resolution,
			textResolution: this.textResolution,
			register: (entry) => {
				this.entries.set(entry.node.id, entry);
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

	/** Point every `node.mask` at the display of its target in the same scene. */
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
		for (const item of local.values()) {
			const mask = item.node.mask;
			if (!mask) continue;
			const target = local.get(mask.nodeId);
			if (!target || target === item) continue;
			let ancestor: Container | null = item.container.parent;
			let cyclic = false;
			while (ancestor) {
				if (ancestor === target.container) cyclic = true;
				ancestor = ancestor.parent;
			}
			if (cyclic) {
				warnOnce(`mask:${item.node.id}`, `node "${item.node.id}" cannot be masked by its own ancestor "${mask.nodeId}"`);
				continue;
			}
			item.container.setMask({ mask: target.container, inverse: mask.inverse ?? false });
			const itemLayer = layerOf.get(item) as LayerEntry;
			const targetLayer = layerOf.get(target) as LayerEntry;
			if (itemLayer !== targetLayer) {
				entry.crossMasks.targets.add(targetLayer);
				entry.crossMasks.masked.add(itemLayer);
			}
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
			entry = { root, background, backgroundKey: '', camera, layers: new Map(), layerOrder: [], crossMasks: { targets: new Set(), masked: new Set() } };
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
		if (fonts.size > 0 && this.fontLoader) {
			const requests = [...fonts.values()];
			const load = this.fontLoader.ensure(requests).catch((error: unknown) => {
				this.assets.recordError('fonts', error instanceof Error ? error.message : String(error));
			});
			this.fontLoads.add(load);
			void load.finally(() => this.fontLoads.delete(load));
			loads.push(
				load.then(() => {
					for (const key of fonts.keys()) this.ensuredFonts.add(key);
				})
			);
		}
		await Promise.allSettled(loads);
		const rasters: Promise<void>[] = [];
		for (const node of svgNodes) {
			const xml = this.assets.getSvg(node.assetId);
			if (xml === undefined || xml === 'error' || !svgUsesTexture(node, xml)) continue;
			const size = svgRasterSize(node, this.resolution);
			rasters.push(this.assets.requestSvgRaster(node.assetId, size.width, size.height, this.resolution, node.recolor));
		}
		await Promise.allSettled(rasters);
		// The current loader now holds every face this frame needs; release the replaced ones.
		for (const loader of this.retiredFontLoaders.splice(0)) loader.dispose?.();
	}

	// ---------------------------------------------------------------- drawing

	private sceneSize(doc: CFDocument, scene: Scene): { width: number; height: number } {
		return { width: scene.width ?? doc.width, height: scene.height ?? doc.height };
	}

	/** Apply the state of `scene` at `localMs` and render it into `target`. Synchronous. */
	private drawScene(doc: CFDocument, scene: Scene, localMs: number, rect: NormRect, hideGuides: boolean, target: RenderTexture): void {
		const entry = this.reconcileScene(doc, scene);
		const size = this.sceneSize(doc, scene);
		const background = scene.background ?? doc.background;
		const backgroundKey = this.options.transparent ? 'none' : `${background}|${this.width}x${this.height}`;
		if (backgroundKey !== entry.backgroundKey) {
			entry.background.clear();
			if (!this.options.transparent) {
				const { rgb, alpha } = parseHexColor(background);
				entry.background.rect(0, 0, this.width, this.height).fill({ color: rgb, alpha });
			}
			entry.backgroundKey = backgroundKey;
		}
		const camera = cameraTransform(rect, size.width, size.height, this.width, this.height);
		entry.camera.position.set(camera.x, camera.y);
		entry.camera.scale.set(camera.scaleX, camera.scaleY);
		for (const layer of scene.layers) {
			const layerEntry = entry.layers.get(layer.id) as LayerEntry;
			layerEntry.container.alpha = layer.opacity;
			layerEntry.container.visible = layer.visible && !(hideGuides && layer.role === 'guide');
			// A hidden layer draws nothing, but mask targets in it still stencil other layers,
			// so their state must follow this frame too.
			if (!layerEntry.container.visible && !entry.crossMasks.targets.has(layerEntry)) continue;
			for (const node of layer.children) applyNodeState(layerEntry.nodes.get(node.id) as NodeEntry, localMs, scene.durationMs);
		}
		this.syncCrossLayerMasks(entry);
		this.app.renderer.render({ container: entry.root, target, clear: true, clearColor: [0, 0, 0, 0] });
	}

	/** Composite a transition from `targets.a` (outgoing) and `targets.b` (incoming) into `targets.frame`. */
	private composite(targets: Targets, kind: string, progress: number, color: string | undefined): void {
		const a = this.compositeA;
		const b = this.compositeB;
		const fill = this.compositeColor;
		a.texture = targets.a;
		b.texture = targets.b;
		fill.clear();
		if (kind === 'fade_color' && color !== undefined) {
			const { rgb, alpha } = parseHexColor(color);
			fill.rect(0, 0, this.width, this.height).fill({ color: rgb, alpha });
			if (progress < 0.5) {
				a.visible = true;
				a.alpha = 1;
				fill.visible = true;
				fill.alpha = progress * 2;
				b.visible = false;
			} else {
				a.visible = false;
				fill.visible = true;
				fill.alpha = 1;
				b.visible = true;
				b.alpha = (progress - 0.5) * 2;
			}
		} else {
			// TODO(CF-301/CF-302): zoom, iris, glitch, slide, wipe and the 3D kinds get their own
			// shaders; milestone 1 draws every timed transition as a crossfade.
			a.visible = true;
			a.alpha = 1;
			fill.visible = false;
			b.visible = true;
			b.alpha = progress;
		}
		this.app.renderer.render({ container: this.compositeRoot, target: targets.frame, clear: true, clearColor: [0, 0, 0, 0] });
	}

	/** Load what `request` needs, then draw it into `targets.frame`. Re-prepares if the document changed meanwhile. */
	private async draw(request: Request, targets: Targets): Promise<void> {
		for (;;) {
			const doc = this.requireDoc();
			const version = this.version;
			const scenes = this.scenesFor(doc, request);
			await this.prepare(doc, scenes);
			this.assertAlive();
			if (version !== this.version) continue;
			if (request.kind === 'scene') {
				this.drawScene(doc, scenes[0] as Scene, request.localMs, FULL_NORM_RECT, request.hideGuides, targets.frame);
				return;
			}
			const frame = resolveFrame(doc, request.ms);
			const outgoing = doc.scenes[frame.sceneIndex] as Scene;
			if (!frame.transition) {
				this.drawScene(doc, outgoing, frame.localMs, frame.cameraRect, request.hideGuides, targets.frame);
				return;
			}
			const incoming = doc.scenes[frame.transition.toSceneIndex] as Scene;
			const incomingRect = incoming.camera ? sampleNormRect(incoming.camera.rect, 0) : FULL_NORM_RECT;
			this.drawScene(doc, outgoing, frame.localMs, frame.cameraRect, request.hideGuides, targets.a);
			this.drawScene(doc, incoming, 0, incomingRect, request.hideGuides, targets.b);
			const transition = frame.transition.transition;
			this.composite(targets, transition.kind, frame.transition.progress, transition.kind === 'fade_color' ? transition.color : undefined);
			return;
		}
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
		return this.enqueue(async () => {
			this.assertAlive();
			await this.draw(request, this.targets);
			this.lastRequest = request;
			this.present();
		});
	}

	renderScene(sceneId: string, localMs: number, opts: RenderOptions = {}): Promise<void> {
		this.assertAlive();
		if (!Number.isFinite(localMs)) {
			return Promise.reject(new Error(`renderScene: time must be a finite number of ms, got ${localMs}`));
		}
		const request: Request = { kind: 'scene', sceneId, localMs, hideGuides: opts.hideGuides ?? false };
		return this.enqueue(async () => {
			this.assertAlive();
			await this.draw(request, this.targets);
			this.lastRequest = request;
			this.present();
		});
	}

	private setAllTextResolution(resolution: number): void {
		this.textResolution = resolution;
		for (const scene of this.scenes.values()) {
			for (const layer of scene.layers.values()) for (const entry of layer.nodes.values()) setTextResolution(entry, resolution);
		}
	}

	/** Pixels of the frame (rendered again at `scale` when it is not 1). */
	private async framePixels(scale: number): Promise<PixelData> {
		const request = this.lastRequest;
		if (!request) throw new Error('nothing rendered yet: call renderAt() or renderScene() first');
		if (scale === 1) {
			const { pixels, width, height } = this.app.renderer.extract.pixels(this.targets.frame);
			return { width, height, pixels: unpremultiply(pixels) };
		}
		if (!(scale > 0) || !Number.isFinite(scale)) throw new Error(`invalid extract scale ${scale}`);
		const targets = this.createTargets(this.resolution * scale);
		this.setAllTextResolution(this.resolution * scale);
		try {
			await this.draw(request, targets);
			const { pixels, width, height } = this.app.renderer.extract.pixels(targets.frame);
			return { width, height, pixels: unpremultiply(pixels) };
		} finally {
			this.setAllTextResolution(this.resolution);
			this.destroyTargets(targets);
		}
	}

	extract(opts: ExtractOptions = {}): Promise<Blob> {
		this.assertAlive();
		const format = opts.format ?? 'png';
		const scale = opts.scale ?? 1;
		return this.enqueue(async () => {
			this.assertAlive();
			const { width, height, pixels } = await this.framePixels(scale);
			const canvas = new OffscreenCanvas(width, height);
			const context = canvas.getContext('2d');
			if (!context) throw new Error('extract: no 2D context available');
			context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
			const quality = format === 'png' ? undefined : opts.quality;
			return canvas.convertToBlob(quality === undefined ? { type: MIME[format] } : { type: MIME[format], quality });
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

	async whenReady(): Promise<void> {
		await this.chain;
		await this.assets.whenSettled();
		while (this.fontLoads.size > 0) await Promise.allSettled([...this.fontLoads]);
	}

	resize(width: number, height: number): void {
		this.assertAlive();
		if (!(width > 0 && height > 0)) throw new Error(`invalid size ${width}x${height}`);
		this.width = width;
		this.height = height;
		this.app.renderer.resize(width, height);
		this.destroyTargets(this.targets);
		this.targets = this.createTargets(this.resolution);
		this.lastRequest = undefined;
	}

	getErrors(): ReadonlyArray<AssetError> {
		return this.assets.getErrors();
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		for (const id of [...this.scenes.keys()]) this.destroyScene(id);
		this.presentSprite.texture = null as never;
		this.compositeA.texture = null as never;
		this.compositeB.texture = null as never;
		this.presentRoot.destroy({ children: true });
		this.compositeRoot.destroy({ children: true });
		this.destroyTargets(this.targets);
		this.assets.destroy();
		if (!this.options.fonts) {
			for (const loader of this.retiredFontLoaders.splice(0)) loader.dispose?.();
			this.fontLoader?.dispose?.();
		}
		this.app.destroy(true, { children: true, texture: true });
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
		backgroundAlpha: options.transparent ? 0 : 1,
		preserveDrawingBuffer: false,
		// WebGL needs the back buffer for filter-based blend modes (`overlay`); WebGPU ignores it.
		useBackBuffer: true
	});
	app.ticker.stop();
	return new PixiRenderer(app, options);
}
