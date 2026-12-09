import { findNode, type CFDocument, type Node, type Scene, type TextMeasurer } from '@canvasforge/core';
import type { AssetLoader, FontLoader } from './fonts.js';
import type { Model3dBridge } from './model3d.js';
import { createRenderer, type Renderer, type RendererOptions, type RendererStats } from './renderer.js';

/** Options of {@link createNodeRasterizer}. */
export interface NodeRasterizerOptions {
	/** Source of asset bytes (as for `createRenderer`). */
	assets: AssetLoader;
	/** Font loader; default the renderer's browser loader. */
	fonts?: FontLoader;
	/** Text measurer of the layout; pass the one the preview renderer uses. */
	measurer?: TextMeasurer;
	/** Device px per node px of the rasters. Finite and `> 0`. Default 2 (sharp when the SVG is zoomed a little). */
	resolution?: number;
	/** Renderer factory (tests). Default `createRenderer`. */
	renderer?: (options: RendererOptions) => Promise<Renderer>;
	/**
	 * Attach video frames to the internal renderer once it exists (CF-303),
	 * e.g. `(renderer) => createMediaPipeline({ renderer, assets, mode: 'exact' })`
	 * from `@canvasforge/video`. The returned object is destroyed with the
	 * rasterizer. Without it video nodes rasterise as the placeholder.
	 */
	video?: (renderer: Renderer) => { destroy(): void };
	/**
	 * Create a 3D bridge for the internal renderer once it exists (CF-308),
	 * e.g. `() => createModel3dBridge({ three })` from `@canvasforge/renderer-3d`.
	 * The bridge is destroyed with the rasterizer. Without it 3D nodes
	 * rasterise as the placeholder.
	 */
	model3d?: () => Model3dBridge;
}

/** The node box a raster covers, node-local px (core `Rect`). */
export interface RasterBox {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Options of {@link NodeRasterizer.rasterizeLayer}. */
export interface RasterizeLayerOptions {
	/** Output image format. Default `'png'`. */
	format?: 'png' | 'jpeg' | 'webp';
	/** `0..1` for jpeg/webp; ignored for png. */
	quality?: number;
	/** Output scale multiplier over the scene dimensions. Finite and `> 0`. Default `1`. */
	scale?: number;
	/** Whether to apply the scene's virtual camera rect. Default `false`. */
	camera?: boolean;
	/** Whether to include the scene background instead of clearing to transparent. Default `false`. */
	includeBackground?: boolean;
}

/** Options of standalone {@link rasterizeLayer}. */
export interface StandaloneRasterizeLayerOptions extends NodeRasterizerOptions, RasterizeLayerOptions {}

/** Draws single nodes or layers in isolation (see {@link createNodeRasterizer}). */
export interface NodeRasterizer {
	/**
	 * Draw node `nodeId` of scene `sceneId` at scene-local `localMs` alone,
	 * over a transparent background, so that `box` (node-local px) fills the
	 * raster exactly, and resolve with a PNG `data:` URL. The node is drawn
	 * without its own transform, opacity, blend mode, mask, clip window and
	 * effects (an SVG exporter applies those around the image) but with its
	 * filters (a chroma key included) and its content as the renderer draws
	 * it (a video node shows its frame at `localMs` when a `video` pipeline is
	 * attached, see {@link NodeRasterizerOptions.video}; it keeps its clip
	 * window, so outside it nothing is drawn; a procedural node keeps it too,
	 * so its animation runs from the window start as on the stage, and draws
	 * its chart, particles or spectrum; a 3D node shows its model at `localMs`
	 * when a `model3d` bridge is attached, see {@link NodeRasterizerOptions.model3d}). Calls are serialised.
	 *
	 * `scale` (default 1, finite and `> 0`) multiplies the resolution for this
	 * call only: the raster is `box * resolution * scale` device px (text and
	 * texture-mode SVGs drawn at that density), e.g. for a node shown larger
	 * than its own px. Each side is capped at {@link MAX_RASTER_SIDE} device px
	 * (the whole raster scaled down to fit): compare the image size with
	 * `box * resolution * scale` to detect it.
	 * @throws Error (rejects) for an unknown scene or node, an empty box, an invalid `scale`, or after `destroy`.
	 */
	rasterize(doc: CFDocument, sceneId: string, nodeId: string, localMs: number, box: RasterBox, scale?: number): Promise<string>;
	/**
	 * Draw layer `layerId` of scene `sceneId` at scene-local `localMs` in
	 * isolation over a transparent background (unless `opts.includeBackground`
	 * is `true`) and resolve with the encoded image `Blob` (default PNG).
	 * Suitable for per-layer PNG export and per-layer AI editing. Calls are
	 * serialised with {@link NodeRasterizer.rasterize}.
	 * @throws Error (rejects) for an unknown scene or layer, an invalid `scale`, or after `destroy`.
	 */
	rasterizeLayer(doc: CFDocument, sceneId: string, layerId: string, localMs: number, opts?: RasterizeLayerOptions): Promise<Blob>;
	/** Resource counters of the internal renderer (zeros before the first raster). */
	stats(): RendererStats;
	/** Release the internal renderer (its GL context and every texture). Idempotent. */
	destroy(): void;
}

/** Largest raster side of {@link NodeRasterizer.rasterize}, device px (as texture-mode SVGs). */
export const MAX_RASTER_SIDE = 4096;
const MAX_SIDE = MAX_RASTER_SIDE;

const EMPTY_STATS: RendererStats = { scenesRetained: 0, texturesLive: 0, managedTextures: 0, videoTextures: 0, model3dTextures: 0, model3dPrepared: 0 };

async function blobToDataUrl(blob: Blob): Promise<string> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
}

/**
 * Create a {@link NodeRasterizer}: one transparent renderer, created on the
 * first call and reused (resized per node), that draws a one-node document
 * (the node with an identity transform placing `box` at the origin, scaled
 * so the box fills the whole canvas) and encodes it as PNG. Between calls it
 * keeps an empty document, so no asset texture of an earlier node stays
 * alive; `destroy` releases the renderer. This is the `rasterize` callback
 * of `toSVG` in a browser (plan section 2.7).
 */
export function createNodeRasterizer(options: NodeRasterizerOptions): NodeRasterizer {
	const resolution = options.resolution ?? 2;
	if (!Number.isFinite(resolution) || resolution <= 0) throw new Error(`createNodeRasterizer: resolution must be a finite number > 0, got ${resolution}`);
	const factory = options.renderer ?? createRenderer;
	let renderer: Renderer | undefined;
	let video: { destroy(): void } | undefined;
	let bridge: Model3dBridge | undefined;
	let creating: Promise<Renderer> | undefined;
	let destroyed = false;
	let queue: Promise<unknown> = Promise.resolve();

	async function ensureRenderer(width: number, height: number): Promise<Renderer> {
		if (renderer) {
			renderer.resize(width, height);
			return renderer;
		}
		creating ??= factory({
			width,
			height,
			resolution,
			transparent: true,
			assets: options.assets,
			...(options.fonts ? { fonts: options.fonts } : {}),
			...(options.measurer ? { measurer: options.measurer } : {})
		});
		let created: Renderer;
		try {
			created = await creating;
		} finally {
			creating = undefined;
		}
		if (destroyed) {
			created.destroy();
			throw new Error('node rasterizer destroyed');
		}
		renderer = created;
		if (options.video) video = options.video(created);
		if (options.model3d) {
			bridge = options.model3d();
			created.setModel3dBridge(bridge);
		}
		return created;
	}

	async function run(doc: CFDocument, sceneId: string, nodeId: string, localMs: number, box: RasterBox, scale: number): Promise<string> {
		if (destroyed) throw new Error('node rasterizer destroyed');
		if (!(Number.isFinite(scale) && scale > 0)) throw new Error(`rasterize: scale must be a finite number > 0, got ${scale}`);
		const sceneIndex = doc.scenes.findIndex((candidate) => candidate.id === sceneId);
		const scene = doc.scenes[sceneIndex];
		if (!scene) throw new Error(`rasterize: scene "${sceneId}" is not in the document`);
		const found = findNode(doc, nodeId);
		if (!found || found.sceneIndex !== sceneIndex) throw new Error(`rasterize: node "${nodeId}" is not in scene "${sceneId}"`);
		if (!(box.width > 0 && box.height > 0 && Number.isFinite(box.width) && Number.isFinite(box.height))) {
			throw new Error(`rasterize: the box of node "${nodeId}" is empty`);
		}
		// Whole canvas px per side (capped), with the node scaled so the box fills it exactly.
		const fit = Math.min(1, MAX_SIDE / (box.width * resolution * scale), MAX_SIDE / (box.height * resolution * scale));
		const maxCssSide = Math.max(1, Math.floor(MAX_SIDE / (resolution * scale)));
		const width = Math.min(maxCssSide, Math.max(1, Math.ceil(box.width * fit)));
		const height = Math.min(maxCssSide, Math.max(1, Math.ceil(box.height * fit)));
		const scaleX = width / box.width;
		const scaleY = height / box.height;
		const source = found.node;
		const isolated: Node = {
			...source,
			visible: true,
			opacity: 1,
			transform: { x: -box.x * scaleX, y: -box.y * scaleY, scaleX, scaleY, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }
		} as Node;
		delete isolated.mask;
		delete isolated.blendMode;
		// A video node keeps its clip window: playback starts at the window start (core videoMediaTime).
		// So does a procedural node: its animation time is relative to the window start (core proceduralTime).
		if (source.type !== 'video' && source.type !== 'procedural') delete isolated.clip;
		delete isolated.effects;
		const isolatedScene: Scene = {
			id: scene.id,
			name: scene.name,
			durationMs: scene.durationMs,
			width,
			height,
			background: '#00000000',
			layers: [{ id: 'cf-raster-layer', name: 'raster', visible: true, locked: false, opacity: 1, children: [isolated] }]
		};
		const target = await ensureRenderer(width, height);
		try {
			target.setDocument({ ...doc, scenes: [isolatedScene] });
			await target.renderScene(scene.id, localMs);
			return await blobToDataUrl(await target.extract(scale === 1 ? { format: 'png' } : { format: 'png', scale }));
		} finally {
			// Keep nothing of this node alive between calls.
			if (!destroyed) {
				const emptyDoc = { ...doc, scenes: [{ ...isolatedScene, layers: [] }] };
				target.setDocument(emptyDoc);
				await target.videoProvider()?.prepare([], emptyDoc).catch(() => undefined);
			}
		}
	}

	async function runLayer(
		doc: CFDocument,
		sceneId: string,
		layerId: string,
		localMs: number,
		opts: RasterizeLayerOptions = {}
	): Promise<Blob> {
		if (destroyed) throw new Error('node rasterizer destroyed');
		const scale = opts.scale ?? 1;
		if (!(Number.isFinite(scale) && scale > 0)) throw new Error(`rasterizeLayer: scale must be a finite number > 0, got ${scale}`);
		const scene = doc.scenes.find((candidate) => candidate.id === sceneId);
		if (!scene) throw new Error(`rasterizeLayer: scene "${sceneId}" is not in the document`);
		const layer = scene.layers.find((candidate) => candidate.id === layerId);
		if (!layer) throw new Error(`rasterizeLayer: layer "${layerId}" is not in scene "${sceneId}"`);
		const width = scene.width ?? doc.width;
		const height = scene.height ?? doc.height;
		const background = opts.includeBackground ? (scene.background ?? doc.background) : '#00000000';
		const bgLayer = opts.includeBackground
			? [
					{
						id: 'cf-raster-bg-layer',
						name: 'background',
						visible: true,
						locked: false,
						opacity: 1,
						children: [
							{
								id: 'cf-raster-bg-node',
								type: 'shape' as const,
								name: 'background',
								visible: true,
								locked: false,
								opacity: 1,
								transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
								shape: 'rect' as const,
								width,
								height,
								fill: background
							}
						]
					}
				]
			: [];
		const isolatedScene: Scene = {
			...scene,
			width,
			height,
			background,
			layers: [...bgLayer, { ...layer, visible: true }]
		};
		const target = await ensureRenderer(width, height);
		try {
			target.setDocument({ ...doc, scenes: [isolatedScene] });
			await target.renderScene(scene.id, localMs, { camera: opts.camera ?? false });
			return await target.extract({
				format: opts.format ?? 'png',
				...(opts.quality !== undefined ? { quality: opts.quality } : {}),
				scale: scale / resolution
			});
		} finally {
			if (!destroyed) {
				const emptyDoc = { ...doc, scenes: [{ ...isolatedScene, layers: [] }] };
				target.setDocument(emptyDoc);
				await target.videoProvider()?.prepare([], emptyDoc).catch(() => undefined);
			}
		}
	}

	return {
		rasterize(doc, sceneId, nodeId, localMs, box, scale = 1) {
			const result = queue.then(() => run(doc, sceneId, nodeId, localMs, box, scale));
			queue = result.catch(() => undefined);
			return result;
		},
		rasterizeLayer(doc, sceneId, layerId, localMs, opts) {
			const result = queue.then(() => runLayer(doc, sceneId, layerId, localMs, opts));
			queue = result.catch(() => undefined);
			return result;
		},
		stats() {
			return renderer && !destroyed ? renderer.stats() : { ...EMPTY_STATS };
		},
		destroy() {
			if (destroyed) return;
			destroyed = true;
			video?.destroy();
			video = undefined;
			renderer?.destroy();
			renderer = undefined;
			bridge?.destroy();
			bridge = undefined;
		}
	};
}

/**
 * Convenience one-shot helper that creates a {@link NodeRasterizer}, rasterises
 * `layerId` of `sceneId` at `localMs`, and destroys the internal renderer.
 */
export async function rasterizeLayer(
	doc: CFDocument,
	sceneId: string,
	layerId: string,
	localMs: number,
	opts: StandaloneRasterizeLayerOptions
): Promise<Blob> {
	const rasterizer = createNodeRasterizer({
		assets: opts.assets,
		...(opts.fonts ? { fonts: opts.fonts } : {}),
		...(opts.measurer ? { measurer: opts.measurer } : {}),
		resolution: opts.resolution ?? 1,
		...(opts.renderer ? { renderer: opts.renderer } : {}),
		...(opts.video ? { video: opts.video } : {}),
		...(opts.model3d ? { model3d: opts.model3d } : {})
	});
	try {
		return await rasterizer.rasterizeLayer(doc, sceneId, layerId, localMs, opts);
	} finally {
		rasterizer.destroy();
	}
}
