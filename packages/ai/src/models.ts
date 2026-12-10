/**
 * Gemini Image model catalog, capability specs, and request parameter adapter
 * for multi-model generation and side-by-side comparison.
 *
 * Zero DOM or Node dependencies; safe in browsers, Node 22+, Bun and Cloudflare Workers.
 */

import {
	AiError,
	NB3_ASPECT_RATIOS,
	type Nb3AspectRatio,
	type Nb3Background,
	type Nb3GroundingConfig,
	type Nb3ReferenceImage,
	type Nb3ThinkingLevel
} from './types.js';

/** All supported Google Gemini image model identifiers. */
export const GEMINI_IMAGE_MODEL_IDS = [
	'gemini-nano-banana-3',
	'gemini-nano-banana-2.1',
	'gemini-3-pro-image',
	'gemini-3.1-flash-image',
	'gemini-3.1-flash-lite-image',
	'gemini-2.5-flash-image'
] as const;

/** One of {@link GEMINI_IMAGE_MODEL_IDS}. */
export type GeminiImageModelId = (typeof GEMINI_IMAGE_MODEL_IDS)[number];

/** Output resolution tiers across the Gemini image model family (uppercase `K` required by the API). */
export const GEMINI_IMAGE_RESOLUTIONS = ['512', '1K', '2K', '4K', '8K'] as const;

/** One of {@link GEMINI_IMAGE_RESOLUTIONS}. */
export type GeminiImageResolution = (typeof GEMINI_IMAGE_RESOLUTIONS)[number];

/** Preferred Gemini Developer API endpoint mode for a model. */
export type GeminiImageApiMode = 'interactions' | 'generateContent';

/** Grounding search tool kinds supported by Gemini image models. */
export type GeminiImageGroundingTool = 'web_search' | 'image_search';

/** Complete capability and pricing profile for one Gemini image model. */
export interface GeminiImageModelSpec {
	/** Exact Gemini Developer API / Vertex AI model identifier. */
	readonly id: GeminiImageModelId;
	/** Human-readable display label. */
	readonly label: string;
	/** Preferred REST API mode (`'interactions'` or `'generateContent'`). */
	readonly preferredApiMode: GeminiImageApiMode;
	/** Supported output resolution tiers in ascending order. */
	readonly resolutions: readonly GeminiImageResolution[];
	/** When `true`, omit `image_size` / `imageSize` on wire requests (e.g. `gemini-2.5-flash-image`). */
	readonly omitImageSize?: boolean | undefined;
	/** Supported output aspect ratios. */
	readonly aspectRatios: readonly Nb3AspectRatio[];
	/** Configurable thinking levels (empty when thinking is fixed or unavailable). */
	readonly thinkingLevels: readonly Nb3ThinkingLevel[];
	/** Whether thought summaries (`thinking_summaries: 'auto'`) are supported. */
	readonly thinkingSummaries: boolean;
	/** Supported Google Search grounding tool types. */
	readonly grounding: readonly GeminiImageGroundingTool[];
	/** Maximum total reference images per turn. */
	readonly maxReferences: number;
	/** Maximum high-fidelity object reference images per turn. */
	readonly maxObjectReferences: number;
	/** Maximum character reference images per turn. */
	readonly maxCharacterReferences: number;
	/** Maximum style reference images per turn. */
	readonly maxStyleReferences: number;
	/** Native RGBA alpha transparency support. */
	readonly transparency: boolean;
	/** Prompt-driven multi-layer raster decomposition support. */
	readonly layerDecomposition: boolean;
	/** Native layered SVG (`image/svg+xml`) generation support. */
	readonly layeredSvg: boolean;
	/** Hard binary PNG mask inpainting support. */
	readonly hardMaskInpaint: boolean;
	/** Direct upsampling (`task: 'upscale'`) support. */
	readonly upscale: boolean;
	/** Promptable dense visual perception maps (segmentation / depth / normals). */
	readonly densePerception: boolean;
	/** Per-resolution standard-tier output image price in integer micro-USD (`1_000_000` = `$1.00`). */
	readonly pricingMicroUsd: Readonly<Partial<Record<GeminiImageResolution, number>>>;
}

const STANDARD_10_ASPECT_RATIOS: readonly Nb3AspectRatio[] = Object.freeze([
	'1:1',
	'3:2',
	'2:3',
	'4:3',
	'3:4',
	'5:4',
	'4:5',
	'16:9',
	'9:16',
	'21:9'
]);

/** Verified capability and pricing catalog for all 6 Gemini image models. */
export const GEMINI_IMAGE_MODELS: Readonly<Record<GeminiImageModelId, GeminiImageModelSpec>> = Object.freeze({
	'gemini-nano-banana-3': Object.freeze({
		id: 'gemini-nano-banana-3',
		label: 'Nano Banana 3',
		preferredApiMode: 'interactions',
		resolutions: Object.freeze(['1K', '2K', '4K', '8K'] as const),
		aspectRatios: NB3_ASPECT_RATIOS,
		thinkingLevels: Object.freeze(['minimal', 'medium', 'high'] as const),
		thinkingSummaries: true,
		grounding: Object.freeze(['web_search', 'image_search'] as const),
		maxReferences: 14,
		maxObjectReferences: 10,
		maxCharacterReferences: 4,
		maxStyleReferences: 0,
		transparency: true,
		layerDecomposition: true,
		layeredSvg: true,
		hardMaskInpaint: true,
		upscale: true,
		densePerception: true,
		pricingMicroUsd: Object.freeze({
			'1K': 33_600,
			'2K': 50_400,
			'4K': 113_400,
			'8K': 340_200
		})
	}),
	'gemini-nano-banana-2.1': Object.freeze({
		id: 'gemini-nano-banana-2.1',
		label: 'Nano Banana 2.1',
		preferredApiMode: 'interactions',
		resolutions: Object.freeze(['1K', '2K', '4K'] as const),
		aspectRatios: NB3_ASPECT_RATIOS,
		thinkingLevels: Object.freeze(['minimal', 'medium', 'high'] as const),
		thinkingSummaries: true,
		grounding: Object.freeze(['web_search', 'image_search'] as const),
		maxReferences: 14,
		maxObjectReferences: 10,
		maxCharacterReferences: 4,
		maxStyleReferences: 0,
		transparency: false,
		layerDecomposition: false,
		layeredSvg: false,
		hardMaskInpaint: false,
		upscale: false,
		densePerception: false,
		pricingMicroUsd: Object.freeze({
			'1K': 33_600,
			'2K': 50_400,
			'4K': 113_400
		})
	}),
	'gemini-3-pro-image': Object.freeze({
		id: 'gemini-3-pro-image',
		label: 'Gemini 3 Pro Image (Nano Banana Pro)',
		preferredApiMode: 'interactions',
		resolutions: Object.freeze(['1K', '2K', '4K'] as const),
		aspectRatios: STANDARD_10_ASPECT_RATIOS,
		thinkingLevels: Object.freeze([] as const),
		thinkingSummaries: true,
		grounding: Object.freeze(['web_search'] as const),
		maxReferences: 14,
		maxObjectReferences: 6,
		maxCharacterReferences: 5,
		maxStyleReferences: 3,
		transparency: false,
		layerDecomposition: false,
		layeredSvg: false,
		hardMaskInpaint: false,
		upscale: false,
		densePerception: false,
		pricingMicroUsd: Object.freeze({
			'1K': 134_000,
			'2K': 134_000,
			'4K': 240_000
		})
	}),
	'gemini-3.1-flash-image': Object.freeze({
		id: 'gemini-3.1-flash-image',
		label: 'Gemini 3.1 Flash Image (Nano Banana 2)',
		preferredApiMode: 'interactions',
		resolutions: Object.freeze(['512', '1K', '2K', '4K'] as const),
		aspectRatios: NB3_ASPECT_RATIOS,
		thinkingLevels: Object.freeze(['minimal', 'medium', 'high'] as const),
		thinkingSummaries: true,
		grounding: Object.freeze(['web_search', 'image_search'] as const),
		maxReferences: 14,
		maxObjectReferences: 10,
		maxCharacterReferences: 4,
		maxStyleReferences: 0,
		transparency: false,
		layerDecomposition: false,
		layeredSvg: false,
		hardMaskInpaint: false,
		upscale: false,
		densePerception: false,
		pricingMicroUsd: Object.freeze({
			'512': 45_000,
			'1K': 67_000,
			'2K': 101_000,
			'4K': 151_000
		})
	}),
	'gemini-3.1-flash-lite-image': Object.freeze({
		id: 'gemini-3.1-flash-lite-image',
		label: 'Gemini 3.1 Flash Lite Image (NB 2 Lite)',
		preferredApiMode: 'generateContent',
		resolutions: Object.freeze(['1K'] as const),
		aspectRatios: NB3_ASPECT_RATIOS,
		thinkingLevels: Object.freeze(['minimal', 'high'] as const),
		thinkingSummaries: false,
		grounding: Object.freeze([] as const),
		maxReferences: 1,
		maxObjectReferences: 1,
		maxCharacterReferences: 0,
		maxStyleReferences: 0,
		transparency: false,
		layerDecomposition: false,
		layeredSvg: false,
		hardMaskInpaint: false,
		upscale: false,
		densePerception: false,
		pricingMicroUsd: Object.freeze({
			'1K': 33_600
		})
	}),
	'gemini-2.5-flash-image': Object.freeze({
		id: 'gemini-2.5-flash-image',
		label: 'Gemini 2.5 Flash Image (Nano Banana)',
		preferredApiMode: 'generateContent',
		resolutions: Object.freeze(['1K'] as const),
		omitImageSize: true,
		aspectRatios: STANDARD_10_ASPECT_RATIOS,
		thinkingLevels: Object.freeze([] as const),
		thinkingSummaries: false,
		grounding: Object.freeze([] as const),
		maxReferences: 3,
		maxObjectReferences: 3,
		maxCharacterReferences: 0,
		maxStyleReferences: 0,
		transparency: false,
		layerDecomposition: false,
		layeredSvg: false,
		hardMaskInpaint: false,
		upscale: false,
		densePerception: false,
		pricingMicroUsd: Object.freeze({
			'1K': 39_000
		})
	})
});

const MODEL_ID_SET: ReadonlySet<string> = new Set(GEMINI_IMAGE_MODEL_IDS);

/** Type guard checking whether `id` is a supported {@link GeminiImageModelId}. */
export function isGeminiImageModelId(id: string): id is GeminiImageModelId {
	return MODEL_ID_SET.has(id);
}

/**
 * Look up the verified {@link GeminiImageModelSpec} for a {@link GeminiImageModelId}.
 * Throws {@link AiError} `INVALID_ARGUMENT` if an unknown model ID is passed at runtime.
 */
export function getGeminiImageModelSpec(id: GeminiImageModelId): GeminiImageModelSpec {
	if (!isGeminiImageModelId(id)) {
		throw new AiError(
			'INVALID_ARGUMENT',
			`Unknown Gemini image model "${String(id)}". Supported models: ${GEMINI_IMAGE_MODEL_IDS.join(', ')}.`,
			{ details: { model: id } }
		);
	}
	return GEMINI_IMAGE_MODELS[id];
}

/** Request options accepted by {@link adaptRequestForModel}. */
export interface AdaptRequestOptions {
	/** Desired output resolution tier. */
	readonly resolution?: GeminiImageResolution | undefined;
	/** Desired output aspect ratio. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Desired thinking level. */
	readonly thinkingLevel?: Nb3ThinkingLevel | undefined;
	/** Desired thinking summary mode. */
	readonly thinkingSummaries?: 'auto' | 'none' | undefined;
	/** Desired Google Search / Image Search grounding configuration. */
	readonly grounding?: Nb3GroundingConfig | undefined;
	/** Desired native background transparency mode. */
	readonly background?: Nb3Background | undefined;
	/** Desired reference images. */
	readonly references?: readonly Nb3ReferenceImage[] | undefined;
}

/** Output returned by {@link adaptRequestForModel}. */
export interface AdaptedRequestResult {
	/** Adjusted request options guaranteed to satisfy the target model's constraints. */
	readonly adapted: AdaptRequestOptions;
	/** Human-readable ASCII notes describing every parameter clamp, mapping or drop. */
	readonly notes: readonly string[];
}

function clampResolutionForSpec(
	requested: GeminiImageResolution,
	supported: readonly GeminiImageResolution[]
): GeminiImageResolution {
	const reqIdx = GEMINI_IMAGE_RESOLUTIONS.indexOf(requested);
	let bestLower: GeminiImageResolution | undefined;
	let bestHigher: GeminiImageResolution | undefined;
	for (const candidate of supported) {
		const candIdx = GEMINI_IMAGE_RESOLUTIONS.indexOf(candidate);
		if (candIdx <= reqIdx) {
			bestLower = candidate;
		} else if (bestHigher === undefined) {
			bestHigher = candidate;
		}
	}
	return bestLower ?? bestHigher ?? supported[0] ?? '1K';
}

function clampAspectRatioForSpec(
	requested: Nb3AspectRatio,
	supported: readonly Nb3AspectRatio[]
): Nb3AspectRatio {
	if (requested === '4:1' || requested === '8:1') {
		return supported.includes('21:9') ? '21:9' : supported[0] ?? '1:1';
	}
	if (requested === '1:4' || requested === '1:8') {
		return supported.includes('9:16') ? '9:16' : supported[0] ?? '1:1';
	}
	return supported[0] ?? '1:1';
}

/**
 * Clamp, map, or drop unsupported request parameters so a request can run cleanly on
 * the target {@link GeminiImageModelId}. Returns the adapted options alongside human-readable
 * notes explaining each change.
 */
export function adaptRequestForModel(
	modelId: GeminiImageModelId,
	options: AdaptRequestOptions
): AdaptedRequestResult {
	const spec = getGeminiImageModelSpec(modelId);
	const notes: string[] = [];

	let resolution = options.resolution;
	if (resolution !== undefined && !spec.resolutions.includes(resolution)) {
		const clamped = clampResolutionForSpec(resolution, spec.resolutions);
		notes.push(`Clamped resolution from ${resolution} to ${clamped} for ${modelId}.`);
		resolution = clamped;
	}

	let aspectRatio = options.aspectRatio;
	if (aspectRatio !== undefined && !spec.aspectRatios.includes(aspectRatio)) {
		const clamped = clampAspectRatioForSpec(aspectRatio, spec.aspectRatios);
		notes.push(`Clamped aspect ratio from ${aspectRatio} to ${clamped} for ${modelId}.`);
		aspectRatio = clamped;
	}

	let thinkingLevel = options.thinkingLevel;
	if (thinkingLevel !== undefined) {
		if (spec.thinkingLevels.length === 0) {
			notes.push(`Omitted thinkingLevel "${thinkingLevel}" (not configurable on ${modelId}).`);
			thinkingLevel = undefined;
		} else if (!spec.thinkingLevels.includes(thinkingLevel)) {
			const mapped: Nb3ThinkingLevel =
				thinkingLevel === 'medium' && spec.thinkingLevels.includes('minimal')
					? 'minimal'
					: spec.thinkingLevels[0]!;
			notes.push(`Mapped thinkingLevel from "${thinkingLevel}" to "${mapped}" for ${modelId}.`);
			thinkingLevel = mapped;
		}
	}

	let thinkingSummaries = options.thinkingSummaries;
	if (thinkingSummaries === 'auto' && !spec.thinkingSummaries) {
		notes.push(`Omitted thinkingSummaries "auto" (unsupported on ${modelId}).`);
		thinkingSummaries = undefined;
	}

	let grounding = options.grounding;
	if (grounding !== undefined) {
		let webSearch = grounding.webSearch;
		let imageSearch = grounding.imageSearch;
		if (webSearch && !spec.grounding.includes('web_search')) {
			notes.push(`Dropped web_search grounding (unsupported on ${modelId}).`);
			webSearch = false;
		}
		if (imageSearch && !spec.grounding.includes('image_search')) {
			notes.push(`Dropped image_search grounding (unsupported on ${modelId}).`);
			imageSearch = false;
		}
		if (!webSearch && !imageSearch) {
			grounding = undefined;
		} else {
			grounding = {
				...(webSearch ? { webSearch: true } : {}),
				...(imageSearch ? { imageSearch: true } : {})
			};
		}
	}

	let background = options.background;
	if (background === 'transparent' && !spec.transparency) {
		notes.push(`Dropped background "transparent" (unsupported on ${modelId}).`);
		background = undefined;
	}

	let references = options.references;
	if (references !== undefined && references.length > spec.maxReferences) {
		notes.push(`Trimmed references from ${references.length} to ${spec.maxReferences} for ${modelId}.`);
		references = references.slice(0, spec.maxReferences);
	}

	return {
		adapted: {
			...(resolution !== undefined ? { resolution } : {}),
			...(aspectRatio !== undefined ? { aspectRatio } : {}),
			...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
			...(thinkingSummaries !== undefined ? { thinkingSummaries } : {}),
			...(grounding !== undefined ? { grounding } : {}),
			...(background !== undefined ? { background } : {}),
			...(references !== undefined ? { references } : {})
		},
		notes
	};
}
