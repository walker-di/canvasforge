/**
 * `@canvasforge/ai` — Provider-agnostic AI image generation interfaces, native Google
 * Nano Banana 3 (`gemini-nano-banana-3`) direct & proxy provider, pricing and pixel
 * dimension tables, structured prompt builders, pure RGBA alpha utilities, serializable
 * session helpers and `@canvasforge/core` document applicators.
 *
 * Zero Node/Bun built-ins and zero external runtime dependencies beyond `@canvasforge/core`.
 */

export {
	GEMINI_IMAGE_MODELS,
	GEMINI_IMAGE_MODEL_IDS,
	GEMINI_IMAGE_RESOLUTIONS,
	adaptRequestForModel,
	getGeminiImageModelSpec,
	isGeminiImageModelId,
	type AdaptRequestOptions,
	type AdaptedRequestResult,
	type GeminiImageApiMode,
	type GeminiImageGroundingTool,
	type GeminiImageModelId,
	type GeminiImageModelSpec,
	type GeminiImageResolution
} from './models.js';

export {
	AiError,
	NB3_ASPECT_RATIOS,
	NB3_BACKGROUNDS,
	NB3_LAYER_PRESETS,
	NB3_PERCEPTION_KINDS,
	NB3_PERSON_GENERATIONS,
	NB3_RESOLUTIONS,
	NB3_THINKING_LEVELS,
	type AiAssetRole,
	type AiCapabilities,
	type AiCommonRequestOptions,
	type AiCompareModelEntry,
	type AiCompareRequest,
	type AiCompareResult,
	type AiCutoutRequest,
	type AiDecomposeLayersRequest,
	type AiEditLayerRequest,
	type AiEditRequest,
	type AiErrorCode,
	type AiGeneratedAsset,
	type AiGenerateLayeredSvgRequest,
	type AiGenerateRequest,
	type AiGenerationProvenance,
	type AiInpaintMaskRequest,
	type AiLayeredSvgResult,
	type AiOperationKind,
	type AiOperationResult,
	type AiPerceptionMapRequest,
	type AiProgressEvent,
	type AiSessionState,
	type AiSessionTurn,
	type AiTokenUsage,
	type AiUpscaleRequest,
	type AiUpscaleResult,
	type AiVariantsRequest,
	type AiVariantsResult,
	type ImageGenerationProvider,
	type Nb3AspectRatio,
	type Nb3Background,
	type Nb3GroundingCitation,
	type Nb3GroundingConfig,
	type Nb3GroundingResult,
	type Nb3ImageInput,
	type Nb3InputMimeType,
	type Nb3LayerPreset,
	type Nb3OutputMimeType,
	type Nb3PaletteSpec,
	type Nb3PerceptionKind,
	type Nb3PersonGeneration,
	type Nb3ReferenceImage,
	type Nb3Resolution,
	type Nb3ThinkingLevel,
	type StylePreset
} from './types.js';

export {
	GEMINI_IMAGE_MICRO_USD,
	NB3_8K_MIN_LONG_SIDE_PX,
	NB3_8K_MIN_PATCHES,
	NB3_ASPECT_DIMENSIONS,
	NB3_IMAGE_MICRO_USD,
	NB3_IMAGE_OUTPUT_TOKENS,
	NB3_INPUT_IMAGE_MICRO_USD,
	NB3_PATCH_SIZE_PX,
	NB3_THINKING_HEADROOM_MICRO_USD,
	estimateCompareMicroUsd,
	estimateGeminiImageMicroUsd,
	estimateNanoBanana3MicroUsd,
	getGeminiImageDimensions,
	getNanoBanana3Dimensions,
	isInputEligibleFor8KUpscale,
	type GeminiImageCostEstimateInput,
	type Nb3CostEstimateInput,
	type Nb3Dimensions
} from './pricing.js';

export {
	NB3_LAYER_PRESET_NAMES,
	NB3_PARALLAX_3_DEPTHS,
	buildCutoutPrompt,
	buildLayerDecompositionPrompt,
	buildPalettePromptDirective,
	buildPerceptionMapPrompt,
	buildSoftMaskPrompt,
	composeStyledPrompt
} from './prompts.js';

export {
	blendLayer0WithForegroundMask,
	computeTightAlphaBounds,
	validateBinaryMaskDimensions,
	type AlphaBounds
} from './alpha.js';

export {
	appendAiSessionTurn,
	branchAiSession,
	createAiSession,
	createStylePreset,
	getActiveAiSessionTurn,
	getAiSessionLineage,
	resetAiSession,
	resolveStylePresetMention,
	type AppendAiSessionTurnInput,
	type CreateAiSessionOptions
} from './session.js';

export {
	NB3_API_REVISION,
	NB3_CAPABILITIES,
	NB3_DEFAULT_BASE_URL,
	NB3_INLINE_UPLOAD_THRESHOLD_BYTES,
	NB3_MAX_CHARACTER_REFERENCES,
	NB3_MAX_OBJECT_REFERENCES,
	NB3_MAX_REFERENCES,
	NB3_MODEL_ID,
	createGeminiImageProvider,
	createNanoBanana3Provider,
	decodeBase64Bytes,
	encodeBase64Bytes,
	type NanoBanana3DirectOptions,
	type NanoBanana3ProviderOptions,
	type NanoBanana3ProxyOptions
} from './nano-banana-3.js';

export {
	applyComparisonLayers,
	applyDensePerceptionMap,
	applyGeneratedImage,
	applyLayerDecomposition,
	applyLayerEdit,
	applySvgLayering,
	applyUpscale,
	type ApplyAiCommonOptions,
	type ApplyComparisonLayersOptions,
	type ApplyComparisonLayersResult,
	type ApplyDensePerceptionMapOptions,
	type ApplyGeneratedImageOptions,
	type ApplyGeneratedImageResult,
	type ApplyLayerDecompositionOptions,
	type ApplyLayerDecompositionResult,
	type ApplySvgLayeringOptions,
	type ApplySvgLayeringResult,
	type ApplySwapAssetResult,
	type AiAssetSourceResolver
} from './apply.js';
