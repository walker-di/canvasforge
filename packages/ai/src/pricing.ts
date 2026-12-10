/**
 * Exact Google Nano Banana 3 (`gemini-nano-banana-3`) pricing, pixel dimension
 * tables across all 14 aspect ratios and 4 resolution tiers, and 8K upscale
 * eligibility maths.
 *
 * Units:
 * - Monetary amounts are integer micro-USD (`1_000_000` micro-USD = `$1.00 USD`).
 * - Dimensions are integer pixels (`width`, `height`).
 */

import {
	adaptRequestForModel,
	getGeminiImageModelSpec,
	type GeminiImageModelId,
	type GeminiImageResolution
} from './models.js';
import type { AiOperationKind, Nb3AspectRatio, Nb3Resolution, Nb3ThinkingLevel } from './types.js';

/** Pixel dimensions for one aspect ratio and resolution tier. */
export interface Nb3Dimensions {
	readonly width: number;
	readonly height: number;
}

/**
 * Exact standard-tier output image pricing in micro-USD (`$30.00 / 1M` output image tokens):
 * - `1K`: 1,120 tokens = `$0.0336` (`33_600` micro-USD)
 * - `2K`: 1,680 tokens = `$0.0504` (`50_400` micro-USD)
 * - `4K`: 3,780 tokens = `$0.1134` (`113_400` micro-USD)
 * - `8K`: 11,340 tokens = `$0.3402` (`340_200` micro-USD)
 */
export const NB3_IMAGE_MICRO_USD: Readonly<Record<Nb3Resolution, number>> = Object.freeze({
	'1K': 33_600,
	'2K': 50_400,
	'4K': 113_400,
	'8K': 340_200
});

/** Output image token counts per resolution tier on `gemini-nano-banana-3`. */
export const NB3_IMAGE_OUTPUT_TOKENS: Readonly<Record<Nb3Resolution, number>> = Object.freeze({
	'1K': 1_120,
	'2K': 1_680,
	'4K': 3_780,
	'8K': 11_340
});

/**
 * Conservative thinking-token headroom in micro-USD (`$7.50 / 1M` output text+thinking tokens)
 * added to pre-flight estimates for reasoning-enabled operations.
 */
export const NB3_THINKING_HEADROOM_MICRO_USD: Readonly<Record<Nb3ThinkingLevel, number>> = Object.freeze({
	minimal: 1_500,
	medium: 6_000,
	high: 18_000
});

/** Input image token cost at default `HIGH` media resolution (1,120 tokens at `$1.50 / 1M` = `1_680` micro-USD). */
export const NB3_INPUT_IMAGE_MICRO_USD = 1_680;

/** Patch side length in pixels used by Nano Banana 3 for 8K upscale eligibility checks (`32×32`). */
export const NB3_PATCH_SIZE_PX = 32;

/** Minimum 32×32 patch count (strictly greater than 2,048) required for direct single-hop 8K upscaling. */
export const NB3_8K_MIN_PATCHES = 2_048;

/** Alternative minimum long-side pixel length (`>= 4096`) qualifying an input for direct single-hop 8K upscaling. */
export const NB3_8K_MIN_LONG_SIDE_PX = 4_096;

/**
 * Exact Nano Banana 3 pixel dimensions for all 14 supported aspect ratios across
 * `1K`, `2K`, `4K` and `8K`. Portrait ratios invert landscape `W×H`.
 */
export const NB3_ASPECT_DIMENSIONS: Readonly<Record<Nb3AspectRatio, Readonly<Record<Nb3Resolution, Nb3Dimensions>>>> =
	Object.freeze({
		'1:1': Object.freeze({
			'1K': { width: 1024, height: 1024 },
			'2K': { width: 2048, height: 2048 },
			'4K': { width: 4096, height: 4096 },
			'8K': { width: 8192, height: 8192 }
		}),
		'3:2': Object.freeze({
			'1K': { width: 1248, height: 832 },
			'2K': { width: 2496, height: 1664 },
			'4K': { width: 4992, height: 3328 },
			'8K': { width: 9984, height: 6656 }
		}),
		'2:3': Object.freeze({
			'1K': { width: 832, height: 1248 },
			'2K': { width: 1664, height: 2496 },
			'4K': { width: 3328, height: 4992 },
			'8K': { width: 6656, height: 9984 }
		}),
		'4:3': Object.freeze({
			'1K': { width: 1152, height: 864 },
			'2K': { width: 2336, height: 1752 },
			'4K': { width: 4672, height: 3504 },
			'8K': { width: 9344, height: 7008 }
		}),
		'3:4': Object.freeze({
			'1K': { width: 864, height: 1152 },
			'2K': { width: 1752, height: 2336 },
			'4K': { width: 3504, height: 4672 },
			'8K': { width: 7008, height: 9344 }
		}),
		'5:4': Object.freeze({
			'1K': { width: 1120, height: 895 },
			'2K': { width: 2272, height: 1817 },
			'4K': { width: 4544, height: 3634 },
			'8K': { width: 9088, height: 7268 }
		}),
		'4:5': Object.freeze({
			'1K': { width: 895, height: 1120 },
			'2K': { width: 1817, height: 2272 },
			'4K': { width: 3634, height: 4544 },
			'8K': { width: 7268, height: 9088 }
		}),
		'16:9': Object.freeze({
			'1K': { width: 1344, height: 756 },
			'2K': { width: 2720, height: 1530 },
			'4K': { width: 5440, height: 3060 },
			'8K': { width: 10880, height: 6120 }
		}),
		'9:16': Object.freeze({
			'1K': { width: 756, height: 1344 },
			'2K': { width: 1530, height: 2720 },
			'4K': { width: 3060, height: 5440 },
			'8K': { width: 6120, height: 10880 }
		}),
		'21:9': Object.freeze({
			'1K': { width: 1493, height: 640 },
			'2K': { width: 3061, height: 1312 },
			'4K': { width: 6122, height: 2624 },
			'8K': { width: 12244, height: 5248 }
		}),
		'4:1': Object.freeze({
			'1K': { width: 2048, height: 512 },
			'2K': { width: 4096, height: 1024 },
			'4K': { width: 8192, height: 2048 },
			'8K': { width: 16384, height: 4096 }
		}),
		'1:4': Object.freeze({
			'1K': { width: 512, height: 2048 },
			'2K': { width: 1024, height: 4096 },
			'4K': { width: 2048, height: 8192 },
			'8K': { width: 4096, height: 16384 }
		}),
		'8:1': Object.freeze({
			'1K': { width: 2816, height: 352 },
			'2K': { width: 5632, height: 704 },
			'4K': { width: 11264, height: 1408 },
			'8K': { width: 22528, height: 2816 }
		}),
		'1:8': Object.freeze({
			'1K': { width: 352, height: 2816 },
			'2K': { width: 704, height: 5632 },
			'4K': { width: 1408, height: 11264 },
			'8K': { width: 2816, height: 22528 }
		})
	});

/**
 * Look up exact output pixel dimensions for an aspect ratio and resolution tier.
 *
 * @param aspectRatio One of the 14 Nano Banana 3 aspect ratios.
 * @param resolution Target resolution tier (`'1K' | '2K' | '4K' | '8K'`).
 */
export function getNanoBanana3Dimensions(aspectRatio: Nb3AspectRatio, resolution: Nb3Resolution): Nb3Dimensions {
	return NB3_ASPECT_DIMENSIONS[aspectRatio][resolution];
}

/**
 * Compute whether an input image of `width × height` pixels qualifies for single-hop
 * direct `8K` upsampling (`task: 'upscale'`).
 *
 * Per Google's Nano Banana 3 specification, `8K` upsampling requires a `>= 2K`-tier input:
 * strictly more than `2048` patches of `32×32` pixels (`ceil(w/32) * ceil(h/32) > 2048`),
 * OR a long side of at least `4096` pixels (`max(w, h) >= 4096`).
 * Non-positive or non-finite dimensions return `false`.
 */
export function isInputEligibleFor8KUpscale(width: number, height: number): boolean {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		return false;
	}
	if (Math.max(width, height) >= NB3_8K_MIN_LONG_SIDE_PX) {
		return true;
	}
	const patches = Math.ceil(width / NB3_PATCH_SIZE_PX) * Math.ceil(height / NB3_PATCH_SIZE_PX);
	return patches > NB3_8K_MIN_PATCHES;
}

/** Input descriptor for {@link estimateNanoBanana3MicroUsd}. */
export interface Nb3CostEstimateInput {
	/** Operation kind being estimated. */
	readonly operation: AiOperationKind;
	/** Target output resolution tier. Default `'1K'`. */
	readonly resolution?: Nb3Resolution | undefined;
	/** Thinking level (ignored for `upscale`, which bills 0 thinking tokens). Default `'medium'`. */
	readonly thinkingLevel?: Nb3ThinkingLevel | undefined;
	/**
	 * Number of output images/layers billed:
	 * - `decompose_layers`: number of layers (`3..6`, default `3`).
	 * - `svg_layering`: estimated number of newly generated embedded raster layers (default `3`; flattened preview is free).
	 * - `variants`: number of variants (default `4`).
	 * - `upscale`: number of input images being upsampled (default `1`).
	 * - all other operations: default `1`.
	 */
	readonly imageCount?: number | undefined;
	/** Number of input images sent (base image + references + mask). */
	readonly inputImageCount?: number | undefined;
	/** Source input dimensions for `upscale` when checking 2-hop `1K -> 2K -> 8K` eligibility. */
	readonly inputDimensions?: Nb3Dimensions | undefined;
	/** Force 2-hop `1K -> 2K -> 8K` accounting for `upscale`. */
	readonly twoHop8K?: boolean | undefined;
	/** Whether Batch API 50% discount applies (`generateContent` Batch only). Default `false`. */
	readonly batch?: boolean | undefined;
}

/**
 * Estimate the cost of a Nano Banana 3 operation in integer micro-USD (`1_000_000` = `$1.00`).
 *
 * Accounts for:
 * - Multi-layer raster decomposition (every returned layer bills at its rendered tier).
 * - Automatic 2-hop `1K -> 2K -> 8K` upscaling (`2K` hop + `8K` hop + input image tokens; 0 thinking tokens).
 * - `svg_layering` (active-turn embedded raster layers + SVG XML/thinking headroom; flattened PNG preview is free).
 * - Thinking token headroom for non-upscale operations.
 */
export function estimateNanoBanana3MicroUsd(input: Nb3CostEstimateInput): number {
	const resolution: Nb3Resolution = input.resolution ?? '1K';
	const thinkingLevel: Nb3ThinkingLevel = input.thinkingLevel ?? 'medium';
	const inputImages = Math.max(0, Math.floor(input.inputImageCount ?? 0));

	let total = 0;

	if (input.operation === 'upscale') {
		const count = Math.max(1, Math.floor(input.imageCount ?? 1));
		const needsTwoHop =
			resolution === '8K' &&
			(input.twoHop8K === true ||
				(input.inputDimensions !== undefined &&
					!isInputEligibleFor8KUpscale(input.inputDimensions.width, input.inputDimensions.height)));
		if (needsTwoHop) {
			// Hop 1: input -> 2K; Hop 2: 2K -> 8K. Zero thinking tokens billed on upscale.
			total = count * (NB3_INPUT_IMAGE_MICRO_USD + NB3_IMAGE_MICRO_USD['2K'] + NB3_INPUT_IMAGE_MICRO_USD + NB3_IMAGE_MICRO_USD['8K']);
		} else {
			total = count * (NB3_INPUT_IMAGE_MICRO_USD + NB3_IMAGE_MICRO_USD[resolution]);
		}
	} else if (input.operation === 'decompose_layers') {
		const layers = Math.max(1, Math.floor(input.imageCount ?? 3));
		total =
			Math.max(1, inputImages) * NB3_INPUT_IMAGE_MICRO_USD +
			layers * NB3_IMAGE_MICRO_USD[resolution] +
			NB3_THINKING_HEADROOM_MICRO_USD[thinkingLevel];
	} else if (input.operation === 'svg_layering') {
		// Flattened PNG preview is free (0 image tokens). Embedded generated raster layers bill at tier.
		// Add extra SVG XML output token headroom (~12_000 micro-USD for ~1.6K output XML tokens).
		const embeddedLayers = Math.max(0, Math.floor(input.imageCount ?? 3));
		const svgXmlHeadroom = 12_000;
		total =
			inputImages * NB3_INPUT_IMAGE_MICRO_USD +
			embeddedLayers * NB3_IMAGE_MICRO_USD[resolution] +
			NB3_THINKING_HEADROOM_MICRO_USD[thinkingLevel] +
			svgXmlHeadroom;
	} else if (input.operation === 'variants') {
		const count = Math.max(1, Math.floor(input.imageCount ?? 4));
		const perVariant =
			inputImages * NB3_INPUT_IMAGE_MICRO_USD +
			NB3_IMAGE_MICRO_USD[resolution] +
			NB3_THINKING_HEADROOM_MICRO_USD[thinkingLevel];
		total = count * perVariant;
	} else {
		const count = Math.max(1, Math.floor(input.imageCount ?? 1));
		total =
			inputImages * NB3_INPUT_IMAGE_MICRO_USD +
			count * NB3_IMAGE_MICRO_USD[resolution] +
			NB3_THINKING_HEADROOM_MICRO_USD[thinkingLevel];
	}

	return input.batch ? Math.round(total * 0.5) : Math.round(total);
}

/**
 * Per-model, per-resolution standard-tier output image pricing in integer micro-USD
 * (`1_000_000` micro-USD = `$1.00 USD`) across all 6 supported Gemini image models.
 */
export const GEMINI_IMAGE_MICRO_USD: Readonly<
	Record<GeminiImageModelId, Readonly<Partial<Record<GeminiImageResolution, number>>>>
> = Object.freeze({
	'gemini-nano-banana-3': Object.freeze({
		'1K': 33_600,
		'2K': 50_400,
		'4K': 113_400,
		'8K': 340_200
	}),
	'gemini-nano-banana-2.1': Object.freeze({
		'1K': 33_600,
		'2K': 50_400,
		'4K': 113_400
	}),
	'gemini-3-pro-image': Object.freeze({
		'1K': 134_000,
		'2K': 134_000,
		'4K': 240_000
	}),
	'gemini-3.1-flash-image': Object.freeze({
		'512': 45_000,
		'1K': 67_000,
		'2K': 101_000,
		'4K': 151_000
	}),
	'gemini-3.1-flash-lite-image': Object.freeze({
		'1K': 33_600
	}),
	'gemini-2.5-flash-image': Object.freeze({
		'1K': 39_000
	})
});

/** Input descriptor for {@link estimateGeminiImageMicroUsd}. */
export interface GeminiImageCostEstimateInput {
	/** Operation kind being estimated. */
	readonly operation: AiOperationKind;
	/** Target output resolution tier (`512`, `1K`, `2K`, `4K`, `8K`). Default `'1K'`. */
	readonly resolution?: GeminiImageResolution | undefined;
	/** Thinking level (clamped or omitted per model spec; ignored for `upscale`). Default `'medium'`. */
	readonly thinkingLevel?: Nb3ThinkingLevel | undefined;
	/** Number of output images/layers billed. */
	readonly imageCount?: number | undefined;
	/** Number of input images sent (base image + references + mask). */
	readonly inputImageCount?: number | undefined;
	/** Source input dimensions for `upscale` when checking 2-hop `1K -> 2K -> 8K` eligibility. */
	readonly inputDimensions?: Nb3Dimensions | undefined;
	/** Force 2-hop `1K -> 2K -> 8K` accounting for `upscale`. */
	readonly twoHop8K?: boolean | undefined;
	/** Whether Batch API 50% discount applies. Default `false`. */
	readonly batch?: boolean | undefined;
}

/**
 * Look up approximate output pixel dimensions for any {@link GeminiImageResolution}
 * (including `'512'`, computed as half of the `'1K'` dimensions).
 */
export function getGeminiImageDimensions(
	aspectRatio: Nb3AspectRatio,
	resolution: GeminiImageResolution
): Nb3Dimensions {
	if (resolution === '512') {
		const base1k = NB3_ASPECT_DIMENSIONS[aspectRatio]['1K'];
		return {
			width: Math.round(base1k.width / 2),
			height: Math.round(base1k.height / 2)
		};
	}
	return NB3_ASPECT_DIMENSIONS[aspectRatio][resolution];
}

/**
 * Estimate the cost of an operation on any supported {@link GeminiImageModelId} in
 * integer micro-USD (`1_000_000` = `$1.00`). Automatically clamps unsupported resolutions
 * and thinking levels to the target model's capabilities.
 */
export function estimateGeminiImageMicroUsd(
	modelId: GeminiImageModelId,
	input: GeminiImageCostEstimateInput
): number {
	const spec = getGeminiImageModelSpec(modelId);
	const requestedResolution: GeminiImageResolution = input.resolution ?? '1K';
	const { adapted } = adaptRequestForModel(modelId, {
		resolution: requestedResolution,
		thinkingLevel: input.thinkingLevel ?? 'medium'
	});
	const effectiveResolution: GeminiImageResolution = adapted.resolution ?? spec.resolutions[0] ?? '1K';

	if (modelId === 'gemini-nano-banana-3' && effectiveResolution !== '512') {
		return estimateNanoBanana3MicroUsd({
			operation: input.operation,
			resolution: effectiveResolution,
			thinkingLevel: adapted.thinkingLevel ?? 'medium',
			imageCount: input.imageCount,
			inputImageCount: input.inputImageCount,
			inputDimensions: input.inputDimensions,
			twoHop8K: input.twoHop8K,
			batch: input.batch
		});
	}

	const modelPricing = GEMINI_IMAGE_MICRO_USD[modelId];
	const unitImagePrice = modelPricing[effectiveResolution] ?? modelPricing['1K'] ?? 33_600;
	const inputImages = Math.max(0, Math.floor(input.inputImageCount ?? 0));

	let thinkingHeadroom = 0;
	if (input.operation !== 'upscale') {
		if (spec.thinkingLevels.length > 0) {
			thinkingHeadroom = NB3_THINKING_HEADROOM_MICRO_USD[adapted.thinkingLevel ?? spec.thinkingLevels[0]!];
		} else if (spec.thinkingSummaries) {
			// Models with built-in non-configurable thinking (e.g. gemini-3-pro-image).
			thinkingHeadroom = NB3_THINKING_HEADROOM_MICRO_USD.medium;
		}
	}

	let total = 0;
	if (input.operation === 'variants') {
		const count = Math.max(1, Math.floor(input.imageCount ?? 4));
		total = count * (inputImages * NB3_INPUT_IMAGE_MICRO_USD + unitImagePrice + thinkingHeadroom);
	} else {
		const count = Math.max(1, Math.floor(input.imageCount ?? 1));
		total = inputImages * NB3_INPUT_IMAGE_MICRO_USD + count * unitImagePrice + thinkingHeadroom;
	}

	return input.batch ? Math.round(total * 0.5) : Math.round(total);
}

/**
 * Estimate the combined micro-USD cost of comparing multiple {@link GeminiImageModelId}s
 * on the same prompt/edit operation.
 */
export function estimateCompareMicroUsd(
	models: readonly GeminiImageModelId[],
	input: Omit<GeminiImageCostEstimateInput, 'operation'> & { readonly operation?: AiOperationKind | undefined } = {}
): number {
	const op: AiOperationKind = input.operation ?? 'generate';
	let total = 0;
	for (const modelId of models) {
		total += estimateGeminiImageMicroUsd(modelId, { ...input, operation: op });
	}
	return total;
}
