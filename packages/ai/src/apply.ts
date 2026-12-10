/**
 * Pure `@canvasforge/core` document applicators for AI generation results.
 *
 * Every applicator executes through atomic, undoable `@canvasforge/core` store commands
 * (`addAssetsAndLayers`, `swapNodeAsset`, `updateDocumentMeta`) and records structured
 * `meta.ai` provenance on created assets, layers and nodes.
 */

import {
	addAssetsAndLayers,
	createId,
	decomposeSvg,
	findScene,
	swapNodeAsset,
	updateDocumentMeta,
	type AssetRef,
	type DecomposedSvgWarning,
	type DecomposeSvgOptions,
	type DocumentStore,
	type ImageNode,
	type Layer,
	type NodeTransform
} from '@canvasforge/core';
import {
	getGeminiImageModelSpec,
	isGeminiImageModelId,
	type GeminiImageModelId
} from './models.js';
import { encodeBase64Bytes } from './nano-banana-3.js';
import { NB3_PARALLAX_3_DEPTHS } from './prompts.js';
import {
	AiError,
	type AiCompareModelEntry,
	type AiGeneratedAsset,
	type AiGenerationProvenance,
	type AiLayeredSvgResult,
	type AiOperationResult,
	type AiSessionState,
	type AiUpscaleResult,
	type Nb3LayerPreset,
	type Nb3PerceptionKind
} from './types.js';

/**
 * Callback that maps a generated binary asset to a CanvasForge `AssetRef.src` string
 * (e.g. an external R2/IndexedDB URL or `asset:<path>`). When omitted, applicators
 * fall back to inline `data:<mime>;base64,...` URLs.
 */
export type AiAssetSourceResolver = (asset: AiGeneratedAsset, assetId: string) => string;

/** Common options accepted by document applicators. */
export interface ApplyAiCommonOptions {
	/** Custom asset `src` resolver for external storage (default: inline `data:` URL). */
	readonly resolveAssetSrc?: AiAssetSourceResolver | undefined;
	/** Custom undo history label. */
	readonly label?: string | undefined;
	/** Optional updated {@link AiSessionState} to persist in `document.meta.aiSession`. */
	readonly session?: AiSessionState | undefined;
	/** Optional ID generator override for deterministic tests. */
	readonly createId?: ((prefix: string) => string) | undefined;
}

function defaultAssetSrc(asset: AiGeneratedAsset): string {
	return `data:${asset.mimeType};base64,${encodeBase64Bytes(asset.bytes)}`;
}

function makeTransform(): NodeTransform {
	return {
		x: 0,
		y: 0,
		scaleX: 1,
		scaleY: 1,
		rotation: 0,
		skewX: 0,
		skewY: 0,
		anchorX: 0,
		anchorY: 0
	};
}

function getSceneSize(store: DocumentStore, sceneId: string): { readonly width: number; readonly height: number } {
	const doc = store.get();
	const found = findScene(doc, sceneId);
	if (!found) {
		throw new AiError('INVALID_ARGUMENT', `Scene "${sceneId}" not found in document.`);
	}
	return { width: found.scene.width ?? doc.width, height: found.scene.height ?? doc.height };
}

function buildImageAssetRef(
	asset: AiGeneratedAsset,
	assetId: string,
	resolveAssetSrc?: AiAssetSourceResolver
): AssetRef {
	const src = resolveAssetSrc ? resolveAssetSrc(asset, assetId) : defaultAssetSrc(asset);
	return {
		id: assetId,
		kind: 'image',
		src,
		mime: asset.mimeType,
		bytes: asset.bytes.byteLength,
		...(asset.width !== undefined ? { width: asset.width } : {}),
		...(asset.height !== undefined ? { height: asset.height } : {}),
		...(asset.provenance !== undefined ? { meta: { ai: asset.provenance } } : {})
	};
}

function buildFullCanvasImageNode(
	nodeId: string,
	assetId: string,
	width: number,
	height: number,
	options?: {
		readonly name?: string | undefined;
		readonly fit?: 'fill' | 'contain' | 'cover' | undefined;
		readonly meta?: Record<string, unknown> | undefined;
	}
): ImageNode {
	return {
		id: nodeId,
		type: 'image',
		...(options?.name !== undefined ? { name: options.name } : {}),
		visible: true,
		locked: false,
		transform: makeTransform(),
		opacity: 1,
		assetId,
		width,
		height,
		fit: options?.fit ?? 'contain',
		...(options?.meta !== undefined ? { meta: options.meta } : {})
	};
}

function persistSessionIfPresent(store: DocumentStore, session: AiSessionState | undefined): void {
	if (!session) return;
	updateDocumentMeta(store, { aiSession: session }, 'ai-update-session');
}

/** Options for {@link applyGeneratedImage}. */
export interface ApplyGeneratedImageOptions extends ApplyAiCommonOptions {
	/** Layer display name (default: asset label or `'AI Image'`). */
	readonly layerName?: string | undefined;
	/** Node display name (default: `layerName`). */
	readonly nodeName?: string | undefined;
	/** Image fit mode inside the scene canvas. Default `'contain'`. */
	readonly fit?: 'fill' | 'contain' | 'cover' | undefined;
	/** Index in `result.assets` to apply. Default `0`. */
	readonly assetIndex?: number | undefined;
	/** Layer insertion index (`0..scene.layers.length`). Default appends on top. */
	readonly index?: number | undefined;
}

/** Result of {@link applyGeneratedImage}. */
export interface ApplyGeneratedImageResult {
	readonly assetId: string;
	readonly layerId: string;
	readonly nodeId: string;
}

/**
 * Insert a generated image from an {@link AiOperationResult} as a new layer and full-canvas
 * `ImageNode` in one atomic undoable transaction.
 */
export function applyGeneratedImage(
	store: DocumentStore,
	sceneId: string,
	result: AiOperationResult,
	options?: ApplyGeneratedImageOptions
): ApplyGeneratedImageResult {
	const asset = result.assets[options?.assetIndex ?? 0];
	if (!asset) {
		throw new AiError('INVALID_ARGUMENT', 'AiOperationResult contains no generated image asset to apply.');
	}
	const { width, height } = getSceneSize(store, sceneId);
	const genId = options?.createId ?? createId;
	const assetId = genId('a');
	const nodeId = genId('n');
	const layerName = options?.layerName ?? asset.label ?? 'AI Image';
	const meta = asset.provenance ? { ai: asset.provenance } : undefined;

	const assetRef = buildImageAssetRef(asset, assetId, options?.resolveAssetSrc);
	const node = buildFullCanvasImageNode(nodeId, assetId, width, height, {
		name: options?.nodeName ?? layerName,
		fit: options?.fit ?? 'contain',
		meta
	});

	const added = addAssetsAndLayers(store, sceneId, {
		assets: [assetRef],
		layers: [
			{
				name: layerName,
				children: [node],
				...(meta ? { meta } : {})
			}
		],
		index: options?.index,
		label: options?.label ?? 'ai-generate-image'
	});

	persistSessionIfPresent(store, options?.session);

	return {
		assetId,
		layerId: added.layerIds[0]!,
		nodeId
	};
}

/** Options for {@link applyLayerDecomposition}. */
export interface ApplyLayerDecompositionOptions extends ApplyAiCommonOptions {
	/** Decomposition preset used (`'parallax-3'` assigns `[0.3, 0.7, 1.1]` parallax depths). */
	readonly preset?: Nb3LayerPreset | undefined;
	/** Explicit per-layer parallax depth overrides (bottom to top). */
	readonly parallaxDepths?: readonly number[] | undefined;
	/** Image fit mode for each full-canvas layer node. Default `'fill'`. */
	readonly fit?: 'fill' | 'contain' | 'cover' | undefined;
	/** Layer insertion index (`0..scene.layers.length`). Default appends on top. */
	readonly index?: number | undefined;
}

/** Result of {@link applyLayerDecomposition}. */
export interface ApplyLayerDecompositionResult {
	readonly assetIds: readonly string[];
	readonly layerIds: readonly string[];
	readonly nodeIds: readonly string[];
}

function resolveParallaxDepth(
	index: number,
	count: number,
	preset: Nb3LayerPreset | undefined,
	explicitDepths: readonly number[] | undefined
): number | undefined {
	if (explicitDepths && explicitDepths[index] !== undefined) {
		return explicitDepths[index];
	}
	if (preset !== 'parallax-3') return undefined;
	if (count === 3) {
		return NB3_PARALLAX_3_DEPTHS[index];
	}
	if (count <= 1) return 1;
	// Interpolate smoothly across [0.3 .. 1.1] for non-3 layer counts under parallax-3 preset.
	const t = index / (count - 1);
	return Math.round((0.3 + t * 0.8) * 100) / 100;
}

/**
 * Insert all z-ordered raster layers from a layer-decomposition {@link AiOperationResult}
 * into `sceneId` in ONE atomic undoable transaction.
 *
 * Sets `Layer.parallax` to `[0.3, 0.7, 1.1]` when `preset === 'parallax-3'`.
 */
export function applyLayerDecomposition(
	store: DocumentStore,
	sceneId: string,
	result: AiOperationResult,
	options?: ApplyLayerDecompositionOptions
): ApplyLayerDecompositionResult {
	if (result.assets.length === 0) {
		throw new AiError('INVALID_ARGUMENT', 'Layer decomposition result contains no layers.');
	}
	const { width, height } = getSceneSize(store, sceneId);
	const genId = options?.createId ?? createId;
	const assets: AssetRef[] = [];
	const layers: Partial<Layer>[] = [];
	const nodeIds: string[] = [];

	for (let i = 0; i < result.assets.length; i++) {
		const asset = result.assets[i]!;
		const assetId = genId('a');
		const nodeId = genId('n');
		const name = asset.label ?? `Layer ${i}`;
		const parallax = resolveParallaxDepth(i, result.assets.length, options?.preset, options?.parallaxDepths);
		const meta = asset.provenance ? { ai: asset.provenance } : undefined;

		assets.push(buildImageAssetRef(asset, assetId, options?.resolveAssetSrc));
		const node = buildFullCanvasImageNode(nodeId, assetId, width, height, {
			name,
			fit: options?.fit ?? 'fill',
			meta
		});
		nodeIds.push(nodeId);
		layers.push({
			name,
			children: [node],
			...(parallax !== undefined ? { parallax } : {}),
			...(meta ? { meta } : {})
		});
	}

	const added = addAssetsAndLayers(store, sceneId, {
		assets,
		layers,
		index: options?.index,
		label: options?.label ?? 'ai-decompose-layers'
	});

	persistSessionIfPresent(store, options?.session);

	return {
		assetIds: added.assetIds,
		layerIds: added.layerIds,
		nodeIds
	};
}

/** Options for {@link applySvgLayering}. */
export interface ApplySvgLayeringOptions extends ApplyAiCommonOptions {
	/** Options forwarded to `@canvasforge/core`'s `decomposeSvg`. */
	readonly decomposeOptions?: DecomposeSvgOptions | undefined;
	/** Layer insertion index (`0..scene.layers.length`). Default appends on top. */
	readonly index?: number | undefined;
}

/** Result of {@link applySvgLayering}. */
export interface ApplySvgLayeringResult {
	readonly assetIds: readonly string[];
	readonly layerIds: readonly string[];
	readonly binaryPayloads: Readonly<Record<string, Uint8Array>>;
	readonly warnings: readonly DecomposedSvgWarning[];
	readonly width: number;
	readonly height: number;
}

/**
 * Decompose a native Nano Banana 3 layered SVG (`AiLayeredSvgResult` or raw SVG text) into
 * editable CanvasForge layers (`ImageNode`, `TextNode`, `PathNode`, `ShapeNode`) via
 * `@canvasforge/core`'s `decomposeSvg` and insert them atomically into `sceneId`.
 */
export function applySvgLayering(
	store: DocumentStore,
	sceneId: string,
	result: AiLayeredSvgResult,
	options?: ApplySvgLayeringOptions
): ApplySvgLayeringResult {
	const svgText =
		result.svgAsset.svgText ??
		new TextDecoder().decode(result.svgAsset.bytes);
	if (!svgText.trim()) {
		throw new AiError('INVALID_ARGUMENT', 'SVG layering result contains empty SVG text.');
	}

	const decomposed = decomposeSvg(svgText, options?.decomposeOptions);
	const provenance = result.svgAsset.provenance;

	const assets: Record<string, AssetRef> = {};
	for (const [id, ref] of Object.entries(decomposed.assets)) {
		const payload = decomposed.binaryPayloads[id];
		const customSrc =
			options?.resolveAssetSrc && payload
				? options.resolveAssetSrc(
						{
							mimeType: ref.mime,
							bytes: payload,
							width: ref.width,
							height: ref.height,
							provenance
						},
						id
					)
				: undefined;
		assets[id] = {
			...ref,
			...(customSrc !== undefined ? { src: customSrc } : {}),
			...(provenance ? { meta: { ...(ref.meta ?? {}), ai: provenance } } : {})
		};
	}

	const layers: Partial<Layer>[] = decomposed.layers.map((layer) => ({
		...layer,
		...(provenance ? { meta: { ...(layer.meta ?? {}), ai: provenance } } : {})
	}));

	const added = addAssetsAndLayers(store, sceneId, {
		assets,
		layers,
		index: options?.index,
		label: options?.label ?? 'ai-svg-layering'
	});

	persistSessionIfPresent(store, options?.session);

	return {
		assetIds: added.assetIds,
		layerIds: added.layerIds,
		binaryPayloads: decomposed.binaryPayloads,
		warnings: decomposed.warnings,
		width: decomposed.width,
		height: decomposed.height
	};
}

/** Result of {@link applyUpscale} and {@link applyLayerEdit}. */
export interface ApplySwapAssetResult {
	readonly assetId: string;
}

/**
 * Swap an existing node's image asset in place with an upscaled {@link AiUpscaleResult}
 * while preserving the node's transform, crop, filters, masks and animations.
 */
export function applyUpscale(
	store: DocumentStore,
	sceneId: string,
	nodeId: string,
	result: AiUpscaleResult,
	options?: ApplyAiCommonOptions
): ApplySwapAssetResult {
	const asset = result.assets[0];
	if (!asset) {
		throw new AiError('INVALID_ARGUMENT', 'Upscale result contains no asset.');
	}
	const genId = options?.createId ?? createId;
	const assetId = genId('a');
	const newAsset = buildImageAssetRef(asset, assetId, options?.resolveAssetSrc);

	swapNodeAsset(store, sceneId, nodeId, {
		newAsset,
		...(asset.provenance ? { meta: { ai: asset.provenance } } : {}),
		label: options?.label ?? 'ai-upscale'
	});

	persistSessionIfPresent(store, options?.session);

	return { assetId };
}

/**
 * Swap an isolated layer node's image asset in place with an edited {@link AiOperationResult}
 * from `provider.editLayer`.
 */
export function applyLayerEdit(
	store: DocumentStore,
	sceneId: string,
	nodeId: string,
	result: AiOperationResult,
	options?: ApplyAiCommonOptions
): ApplySwapAssetResult {
	const asset = result.assets[0];
	if (!asset) {
		throw new AiError('INVALID_ARGUMENT', 'Layer edit result contains no asset.');
	}
	const genId = options?.createId ?? createId;
	const assetId = genId('a');
	const newAsset = buildImageAssetRef(asset, assetId, options?.resolveAssetSrc);

	swapNodeAsset(store, sceneId, nodeId, {
		newAsset,
		...(asset.provenance ? { meta: { ai: asset.provenance } } : {}),
		label: options?.label ?? 'ai-edit-layer'
	});

	persistSessionIfPresent(store, options?.session);

	return { assetId };
}

/** Options for {@link applyDensePerceptionMap}. */
export interface ApplyDensePerceptionMapOptions extends ApplyAiCommonOptions {
	/** Perception map kind (`'segmentation' | 'depth' | 'normals'`). */
	readonly kind: Nb3PerceptionKind;
	/** Optional layer name override. */
	readonly layerName?: string | undefined;
	/** Whether the perception layer starts visible. Default `false` (utility reference layer). */
	readonly visible?: boolean | undefined;
	/** Layer insertion index. Default appends on top. */
	readonly index?: number | undefined;
}

const PERCEPTION_LABELS: Readonly<Record<Nb3PerceptionKind, string>> = Object.freeze({
	segmentation: 'Segmentation Map',
	depth: 'Depth Map',
	normals: 'Surface Normals'
});

/**
 * Insert a dense visual perception map (`segmentation`, `depth`, or `normals`) as a tagged
 * reference layer in `sceneId` in one atomic undoable transaction.
 */
export function applyDensePerceptionMap(
	store: DocumentStore,
	sceneId: string,
	result: AiOperationResult,
	options: ApplyDensePerceptionMapOptions
): ApplyGeneratedImageResult {
	const asset = result.assets[0];
	if (!asset) {
		throw new AiError('INVALID_ARGUMENT', 'Perception map result contains no asset.');
	}
	const { width, height } = getSceneSize(store, sceneId);
	const genId = options.createId ?? createId;
	const assetId = genId('a');
	const nodeId = genId('n');
	const layerName = options.layerName ?? PERCEPTION_LABELS[options.kind];
	const meta: Record<string, unknown> = {
		perceptionKind: options.kind,
		...(asset.provenance ? { ai: asset.provenance } : {})
	};

	const assetRef = buildImageAssetRef(asset, assetId, options.resolveAssetSrc);
	const node = buildFullCanvasImageNode(nodeId, assetId, width, height, {
		name: layerName,
		fit: 'fill',
		meta
	});

	const added = addAssetsAndLayers(store, sceneId, {
		assets: [assetRef],
		layers: [
			{
				name: layerName,
				visible: options.visible ?? false,
				children: [node],
				meta
			}
		],
		index: options.index,
		label: options.label ?? `ai-perception-${options.kind}`
	});

	persistSessionIfPresent(store, options.session);

	return {
		assetId,
		layerId: added.layerIds[0]!,
		nodeId
	};
}

/** Options for {@link applyComparisonLayers}. */
export interface ApplyComparisonLayersOptions extends ApplyAiCommonOptions {
	/** Image fit mode for each comparison layer node. Default `'contain'`. */
	readonly fit?: 'fill' | 'contain' | 'cover' | undefined;
	/** Layer insertion index (`0..scene.layers.length`). Default appends on top. */
	readonly index?: number | undefined;
	/** Optional prefix prepended to each model layer name (e.g. `'Compare'`). */
	readonly namePrefix?: string | undefined;
	/**
	 * When `true`, only the topmost inserted comparison layer starts visible and earlier
	 * layers start hidden so users can toggle between models cleanly. Default `false`.
	 */
	readonly soloTopLayer?: boolean | undefined;
}

/** Result of {@link applyComparisonLayers}. */
export interface ApplyComparisonLayersResult {
	readonly assetIds: readonly string[];
	readonly layerIds: readonly string[];
	readonly nodeIds: readonly string[];
	readonly appliedModels: readonly GeminiImageModelId[];
}

/**
 * Insert each successful model output from {@link AiCompareModelEntry} entries as a
 * named CanvasForge `Layer` + `ImageNode` with provenance metadata in ONE atomic
 * undoable command. Entries that failed or produced no assets are skipped.
 */
export function applyComparisonLayers(
	store: DocumentStore,
	sceneId: string,
	entries: readonly AiCompareModelEntry[],
	options?: ApplyComparisonLayersOptions
): ApplyComparisonLayersResult {
	const successful = entries.filter(
		(entry): entry is AiCompareModelEntry & { readonly result: AiOperationResult } =>
			entry.result !== undefined && entry.result.assets.length > 0
	);
	if (successful.length === 0) {
		throw new AiError('INVALID_ARGUMENT', 'Comparison entries contain no successful image assets to apply.');
	}

	const { width, height } = getSceneSize(store, sceneId);
	const genId = options?.createId ?? createId;
	const assets: AssetRef[] = [];
	const layers: Partial<Layer>[] = [];
	const nodeIds: string[] = [];
	const appliedModels: GeminiImageModelId[] = [];

	for (let i = 0; i < successful.length; i++) {
		const entry = successful[i]!;
		const asset = entry.result.assets[0]!;
		const assetId = genId('a');
		const nodeId = genId('n');
		const modelLabel = isGeminiImageModelId(entry.model)
			? getGeminiImageModelSpec(entry.model).label
			: entry.model;
		const layerName = options?.namePrefix ? `${options.namePrefix} - ${modelLabel}` : modelLabel;
		const provenance: AiGenerationProvenance = asset.provenance ?? {
			provider: 'nano-banana-3',
			model: entry.model,
			operation: 'compare'
		};
		const meta: Record<string, unknown> = {
			ai: provenance,
			aiCompare: {
				model: entry.model,
				latencyMs: entry.latencyMs,
				adaptations: [...entry.adaptations]
			}
		};

		assets.push(buildImageAssetRef({ ...asset, provenance }, assetId, options?.resolveAssetSrc));
		const node = buildFullCanvasImageNode(nodeId, assetId, width, height, {
			name: layerName,
			fit: options?.fit ?? 'contain',
			meta
		});
		nodeIds.push(nodeId);
		appliedModels.push(entry.model);

		const visible = options?.soloTopLayer ? i === successful.length - 1 : true;
		layers.push({
			name: layerName,
			visible,
			children: [node],
			meta
		});
	}

	const added = addAssetsAndLayers(store, sceneId, {
		assets,
		layers,
		index: options?.index,
		label: options?.label ?? 'ai-compare-layers'
	});

	persistSessionIfPresent(store, options?.session);

	return {
		assetIds: added.assetIds,
		layerIds: added.layerIds,
		nodeIds,
		appliedModels
	};
}
