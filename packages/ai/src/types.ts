/**
 * Provider-agnostic AI image generation interfaces and native Google Nano Banana 3
 * (`gemini-nano-banana-3`) request, response, provenance and session types.
 *
 * Zero DOM or Node dependencies; safe in browsers, Node 22+, Bun and Cloudflare Workers.
 */

import type { GeminiImageModelId, GeminiImageResolution } from './models.js';

/** All 14 aspect ratios supported by Google Nano Banana 3 (`gemini-nano-banana-3`). */
export const NB3_ASPECT_RATIOS = [
	'1:1',
	'3:2',
	'2:3',
	'4:3',
	'3:4',
	'5:4',
	'4:5',
	'16:9',
	'9:16',
	'21:9',
	'4:1',
	'1:4',
	'8:1',
	'1:8'
] as const;

/** One of the 14 supported Nano Banana 3 aspect ratios. */
export type Nb3AspectRatio = (typeof NB3_ASPECT_RATIOS)[number];

/** Output resolution tiers supported by Nano Banana 3 (uppercase `K` required by the API). */
export const NB3_RESOLUTIONS = ['1K', '2K', '4K', '8K'] as const;

/** One of {@link NB3_RESOLUTIONS}. */
export type Nb3Resolution = (typeof NB3_RESOLUTIONS)[number];

/** Supported thinking levels for Nano Banana 3 (`low` and `xhigh` are not supported). */
export const NB3_THINKING_LEVELS = ['minimal', 'medium', 'high'] as const;

/** One of {@link NB3_THINKING_LEVELS}. */
export type Nb3ThinkingLevel = (typeof NB3_THINKING_LEVELS)[number];

/** Native alpha transparency background modes (`v1beta` Interactions & `generateContent`). */
export const NB3_BACKGROUNDS = ['auto', 'transparent', 'opaque'] as const;

/** One of {@link NB3_BACKGROUNDS}. */
export type Nb3Background = (typeof NB3_BACKGROUNDS)[number];

/** Person generation policy values supported on Gemini Developer API. */
export const NB3_PERSON_GENERATIONS = ['allow_all', 'allow_adult', 'allow_none'] as const;

/** One of {@link NB3_PERSON_GENERATIONS}. */
export type Nb3PersonGeneration = (typeof NB3_PERSON_GENERATIONS)[number];

/** Preset layer-decomposition recipes. */
export const NB3_LAYER_PRESETS = ['parallax-3', 'design-split', 'custom'] as const;

/** One of {@link NB3_LAYER_PRESETS}. */
export type Nb3LayerPreset = (typeof NB3_LAYER_PRESETS)[number];

/** Promptable dense visual perception map kinds supported by Nano Banana 3. */
export const NB3_PERCEPTION_KINDS = ['segmentation', 'depth', 'normals'] as const;

/** One of {@link NB3_PERCEPTION_KINDS}. */
export type Nb3PerceptionKind = (typeof NB3_PERCEPTION_KINDS)[number];

/** Raster MIME types accepted as input images. */
export type Nb3InputMimeType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

/** Raster MIME types produced for image outputs. */
export type Nb3OutputMimeType = 'image/png' | 'image/jpeg';

/** High-level AI operation kinds tracked in provenance and sessions. */
export type AiOperationKind =
	| 'generate'
	| 'edit'
	| 'decompose_layers'
	| 'edit_layer'
	| 'svg_layering'
	| 'cutout'
	| 'inpaint_mask'
	| 'upscale'
	| 'perception'
	| 'variants'
	| 'compare';

/**
 * Binary or URI-backed image input passed to an AI operation.
 * Supply at least one of `bytes`, `base64`, or `uri`.
 */
export interface Nb3ImageInput {
	/** Raw encoded image bytes (PNG, JPEG, WebP or GIF). */
	readonly bytes?: Uint8Array | undefined;
	/** Base64-encoded image payload (without `data:` prefix). */
	readonly base64?: string | undefined;
	/** Already-uploaded file URI (e.g. Gemini Files API URI) or remote HTTPS URL. */
	readonly uri?: string | undefined;
	/** MIME type of the encoded image. */
	readonly mimeType: string;
	/** Optional pixel width (used for 8K upscale eligibility and mask dimension validation). */
	readonly width?: number | undefined;
	/** Optional pixel height (used for 8K upscale eligibility and mask dimension validation). */
	readonly height?: number | undefined;
	/** Optional human-readable label for prompts or diagnostics. */
	readonly label?: string | undefined;
}

/**
 * Reference image slot for Nano Banana 3.
 * Nano Banana 3 allows at most 14 reference images per turn: up to 10 `object` and 4 `character` references.
 */
export interface Nb3ReferenceImage extends Nb3ImageInput {
	/** Semantic slot role for client-side cap validation and prompt framing. */
	readonly role: 'object' | 'character' | 'style';
}

/**
 * Prompt-level colour palette and typography specification.
 * Nano Banana 3 has no dedicated API fields for palette or font control; these are injected into the prompt.
 */
export interface Nb3PaletteSpec {
	/** Exact 6-digit `#RRGGBB` hex colours to enforce in the output. */
	readonly hexColors?: readonly string[] | undefined;
	/** Named typefaces / fonts to request for rendered typography. */
	readonly fonts?: readonly string[] | undefined;
	/** Optional extra styling notes (e.g. "matte paper grain", "editorial Swiss grid"). */
	readonly notes?: string | undefined;
}

/** Google Search / Image Search grounding configuration for Interactions and `generateContent`. */
export interface Nb3GroundingConfig {
	/** Enable Google Web Search grounding (`web_search`). */
	readonly webSearch?: boolean | undefined;
	/** Enable Google Image Search grounding (`image_search`). */
	readonly imageSearch?: boolean | undefined;
}

/** One source citation returned by Google Search grounding. */
export interface Nb3GroundingCitation {
	/** Source URL. */
	readonly uri: string;
	/** Optional source page title. */
	readonly title?: string | undefined;
	/** Optional start character offset in the response text. */
	readonly startIndex?: number | undefined;
	/** Optional end character offset in the response text. */
	readonly endIndex?: number | undefined;
}

/** Grounding metadata returned by a grounded generation turn. */
export interface Nb3GroundingResult {
	/** Inline URL citations referenced by the model. */
	readonly citations: readonly Nb3GroundingCitation[];
	/**
	 * Raw HTML widget for Google Search suggestions (`search_suggestions`).
	 * Must be displayed verbatim per Google Search grounding Terms of Service when present.
	 */
	readonly searchSuggestionsHtml?: string | undefined;
}

/** Provider capability declaration for UI and orchestration feature detection. */
export interface AiCapabilities {
	/** Supported aspect ratios. */
	readonly aspectRatios: readonly Nb3AspectRatio[];
	/** Supported output resolution tiers. */
	readonly resolutions: readonly GeminiImageResolution[];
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
	/** Google Search / Image Search grounding support. */
	readonly grounding: boolean;
	/** Multi-turn stateful/stateless editing support. */
	readonly multiTurn: boolean;
	/** SSE streaming progress support. */
	readonly streaming: boolean;
	/** Maximum total reference images per turn (14 for NB3). */
	readonly maxReferences: number;
	/** Maximum high-fidelity object references per turn (10 for NB3). */
	readonly maxObjectReferences: number;
	/** Maximum character references per turn (4 for NB3). */
	readonly maxCharacterReferences: number;
}

/** Provenance metadata attached to generated assets, layers and nodes (`meta.ai`). */
export interface AiGenerationProvenance {
	/** Provider identifier (e.g. `'nano-banana-3'`). */
	readonly provider: string;
	/** Exact model identifier (e.g. `'gemini-nano-banana-3'`). */
	readonly model: string;
	/** Operation that produced this asset. */
	readonly operation: AiOperationKind;
	/** Prompt used for generation or editing, when applicable. */
	readonly prompt?: string | undefined;
	/** Output resolution tier requested or achieved. */
	readonly resolution?: GeminiImageResolution | undefined;
	/** Output aspect ratio requested or inferred. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Interactions API interaction ID for multi-turn continuation. */
	readonly interactionId?: string | undefined;
	/** `generateContent` thought signature echoed on stateless follow-up turns. */
	readonly thoughtSignature?: string | undefined;
	/** Zero-based turn index within an {@link AiSessionState}. */
	readonly turnIndex?: number | undefined;
	/** Zero-based z-order layer index for multi-layer decompositions. */
	readonly layerIndex?: number | undefined;
	/** Human-readable layer name (e.g. `'Background'`, `'Midground'`, `'Foreground'`). */
	readonly layerName?: string | undefined;
	/** ISO-8601 UTC timestamp when produced. */
	readonly createdAt?: string | undefined;
	/** Estimated generation cost in micro-USD (`1_000_000` micro-USD = `$1.00`). */
	readonly estimatedMicroUsd?: number | undefined;
	/** Whether the output carries an imperceptible SynthID watermark. */
	readonly synthId?: boolean | undefined;
	/** Whether the output carries C2PA Content Credentials. */
	readonly c2pa?: boolean | undefined;
}

/** Semantic role of a generated asset within an operation's output list. */
export type AiAssetRole = 'image' | 'layer' | 'svg' | 'preview' | 'perception' | 'cutout';

/** One binary or SVG asset returned by an AI provider call. */
export interface AiGeneratedAsset {
	/** MIME type (`image/png`, `image/jpeg`, `image/svg+xml`, ...). */
	readonly mimeType: string;
	/** Decoded raw asset bytes (UTF-8 bytes for `image/svg+xml`). */
	readonly bytes: Uint8Array;
	/** Optional decoded or expected pixel width. */
	readonly width?: number | undefined;
	/** Optional decoded or expected pixel height. */
	readonly height?: number | undefined;
	/** Decoded UTF-8 SVG text when `mimeType === 'image/svg+xml'`. */
	readonly svgText?: string | undefined;
	/** Human-readable label (e.g. layer name or variant name). */
	readonly label?: string | undefined;
	/** Semantic role of this asset. */
	readonly role?: AiAssetRole | undefined;
	/** Zero-based layer index for multi-layer outputs. */
	readonly layerIndex?: number | undefined;
	/** Per-part thought signature from `generateContent`, when present. */
	readonly thoughtSignature?: string | undefined;
	/** Structured generation provenance suitable for `meta.ai`. */
	readonly provenance?: AiGenerationProvenance | undefined;
}

/** Streaming progress event emitted via `onProgress`. */
export interface AiProgressEvent {
	/** Current lifecycle stage. */
	readonly stage: 'queued' | 'uploading' | 'thinking' | 'generating' | 'decoding' | 'upscaling' | 'completed' | 'failed';
	/** Optional human-readable status message. */
	readonly message?: string | undefined;
	/** Optional fractional progress in `0..1`. */
	readonly progress?: number | undefined;
	/** Optional model thought summary text when `thinkingSummaries: 'auto'`. */
	readonly thoughtSummary?: string | undefined;
	/** 1-based hop index during 2-hop upscaling (`1K -> 2K -> 8K`). */
	readonly hop?: number | undefined;
	/** Total hops during multi-hop upscaling. */
	readonly totalHops?: number | undefined;
	/** 0-based variant index during parallel variant generation. */
	readonly variantIndex?: number | undefined;
	/** Model identifier during multi-model comparison. */
	readonly model?: GeminiImageModelId | undefined;
}

/** Structured error codes thrown by {@link AiError}. */
export type AiErrorCode =
	| 'INVALID_ARGUMENT'
	| 'UNSUPPORTED_PARAMETER'
	| 'UNSUPPORTED_OPERATION'
	| 'TRANSPARENT_JPEG_CONFLICT'
	| 'REFERENCE_LIMIT_EXCEEDED'
	| 'MASK_DIMENSION_MISMATCH'
	| 'MASK_NOT_PNG'
	| 'UPSCALE_INPUT_TOO_SMALL'
	| 'AUTH_ERROR'
	| 'RATE_LIMITED'
	| 'SAFETY_BLOCKED'
	| 'TIMEOUT'
	| 'NETWORK_ERROR'
	| 'ABORTED'
	| 'PROVIDER_ERROR'
	| 'INVALID_RESPONSE';

/** Structured error thrown by `@canvasforge/ai` validation, transport and provider calls. */
export class AiError extends Error {
	/** Machine-readable error code. */
	readonly code: AiErrorCode;
	/** HTTP status code when the failure came from an HTTP response. */
	readonly status: number | undefined;
	/** Whether retrying the same request later may succeed. */
	readonly retryable: boolean;
	/** Optional structured diagnostics. */
	readonly details: Readonly<Record<string, unknown>> | undefined;

	constructor(
		code: AiErrorCode,
		message: string,
		options?: {
			status?: number | undefined;
			retryable?: boolean | undefined;
			details?: Readonly<Record<string, unknown>> | undefined;
			cause?: unknown;
		}
	) {
		super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
		this.name = 'AiError';
		this.code = code;
		this.status = options?.status;
		this.retryable = options?.retryable ?? false;
		this.details = options?.details;
	}
}

/** One recorded turn in a serializable {@link AiSessionState}. */
export interface AiSessionTurn {
	/** Unique turn identifier within the session. */
	readonly id: string;
	/** Parent turn ID (`undefined` for the root turn). */
	readonly parentId?: string | undefined;
	/** Interactions API interaction ID returned by the model. */
	readonly interactionId?: string | undefined;
	/** `generateContent` thought signature returned by the model. */
	readonly thoughtSignature?: string | undefined;
	/** Operation executed on this turn. */
	readonly operation: AiOperationKind;
	/** Prompt text sent on this turn, when applicable. */
	readonly prompt?: string | undefined;
	/** Output resolution tier used on this turn. */
	readonly resolution?: GeminiImageResolution | undefined;
	/** Output aspect ratio used on this turn. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** ISO-8601 UTC timestamp for this turn. */
	readonly createdAt: string;
	/** Number of assets returned by this turn. */
	readonly assetCount: number;
	/** Optional model text response summary. */
	readonly textSummary?: string | undefined;
}

/** Plain JSON-serializable multi-turn AI session state (can be stored in `CFDocument.meta`). */
export interface AiSessionState {
	/** Session identifier. */
	readonly id: string;
	/** Provider identifier (e.g. `'nano-banana-3'`). */
	readonly provider: string;
	/** Model identifier (e.g. `'gemini-nano-banana-3'`). */
	readonly model: string;
	/** Currently active head turn ID (used for `previous_interaction_id`). */
	readonly activeTurnId?: string | undefined;
	/** Ordered list of turns in the session (supports branching via `parentId`). */
	readonly turns: readonly AiSessionTurn[];
	/** Optional active {@link StylePreset.id}. */
	readonly stylePresetId?: string | undefined;
}

/** Reusable app-level style preset (`@stylename` equivalent built in CanvasForge). */
export interface StylePreset {
	/** Unique preset identifier. */
	readonly id: string;
	/** Display name shown in the UI. */
	readonly name: string;
	/** Optional `@handle` shorthand (without `@`). */
	readonly handle?: string | undefined;
	/** Optional human-readable description. */
	readonly description?: string | undefined;
	/** Optional prompt prefix prepended before the user's prompt. */
	readonly promptPrefix?: string | undefined;
	/** Optional prompt suffix appended after the user's prompt. */
	readonly promptSuffix?: string | undefined;
	/** Optional palette and font directives. */
	readonly palette?: Nb3PaletteSpec | undefined;
	/** Optional style/character/object reference images merged into requests. */
	readonly referenceImages?: readonly Nb3ReferenceImage[] | undefined;
	/** Optional default aspect ratio. */
	readonly defaultAspectRatio?: Nb3AspectRatio | undefined;
	/** Optional default resolution tier. */
	readonly defaultResolution?: GeminiImageResolution | undefined;
	/** Optional default thinking level. */
	readonly defaultThinkingLevel?: Nb3ThinkingLevel | undefined;
}

/** Token usage counts reported by the model, when returned. */
export interface AiTokenUsage {
	readonly inputTokens?: number | undefined;
	readonly outputTokens?: number | undefined;
	readonly thinkingTokens?: number | undefined;
	readonly totalTokens?: number | undefined;
}

/** Base options shared by generation and editing operations. */
export interface AiCommonRequestOptions {
	/** Optional Gemini image model override for this request (defaults to the provider's model). */
	readonly model?: GeminiImageModelId | undefined;
	/** Abort signal to cancel in-flight HTTP or streaming requests. */
	readonly signal?: AbortSignal | undefined;
	/** Optional progress callback for streaming and multi-hop operations. */
	readonly onProgress?: ((event: AiProgressEvent) => void) | undefined;
	/** Optional session state to chain `previous_interaction_id` / `thoughtSignature`. */
	readonly session?: AiSessionState | undefined;
	/** Explicit previous interaction ID override (takes precedence over `session`). */
	readonly previousInteractionId?: string | undefined;
	/** Explicit `generateContent` thought signature override for stateless continuation. */
	readonly thoughtSignature?: string | undefined;
	/** Optional reusable style preset merged into prompt, palette and references. */
	readonly stylePreset?: StylePreset | undefined;
	/** Thinking depth (`minimal`, `medium`, `high`). Default `'medium'`. */
	readonly thinkingLevel?: Nb3ThinkingLevel | undefined;
	/** Whether to request thought summaries (`'auto' | 'none'`). Default `'none'`. */
	readonly thinkingSummaries?: 'auto' | 'none' | undefined;
	/** Person generation safety policy. */
	readonly personGeneration?: Nb3PersonGeneration | undefined;
	/** Optional Google Web/Image Search grounding. */
	readonly grounding?: Nb3GroundingConfig | undefined;
	/** Optional prompt-level hex palette and font directives. */
	readonly palette?: Nb3PaletteSpec | undefined;
	/** Optional reference images (max 14 total: 10 objects + 4 characters). */
	readonly references?: readonly Nb3ReferenceImage[] | undefined;
	/** Whether Interactions API should retain state (`store`, default `true`). */
	readonly store?: boolean | undefined;
}

/** Request for text-to-image generation (`provider.generate`). */
export interface AiGenerateRequest extends AiCommonRequestOptions {
	/** Natural-language image prompt. */
	readonly prompt: string;
	/** Output aspect ratio. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Output resolution tier (`512`, `1K`, `2K`, `4K`, `8K`). Default `'1K'`. */
	readonly resolution?: GeminiImageResolution | undefined;
	/** Native background transparency mode (`auto`, `transparent`, `opaque`). */
	readonly background?: Nb3Background | undefined;
	/** Output MIME type (`image/png` or `image/jpeg`). Cannot pair `image/jpeg` with `transparent`. */
	readonly mimeType?: Nb3OutputMimeType | undefined;
}

/** Request for image editing (`provider.edit`). */
export interface AiEditRequest extends AiCommonRequestOptions {
	/** Base image to edit. */
	readonly image: Nb3ImageInput;
	/** Natural-language edit instruction. */
	readonly prompt: string;
	/** Optional output aspect ratio (omit to preserve source aspect ratio). */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Output resolution tier (`512`, `1K`, `2K`, `4K`, `8K`). */
	readonly resolution?: GeminiImageResolution | undefined;
	/** Native background transparency mode. */
	readonly background?: Nb3Background | undefined;
	/** Output MIME type. */
	readonly mimeType?: Nb3OutputMimeType | undefined;
}

/** Request for prompt-driven raster layer decomposition (`provider.decomposeLayers`). */
export interface AiDecomposeLayersRequest extends AiCommonRequestOptions {
	/** Source image to decompose into 3–6 full-canvas raster PNG layers. */
	readonly image: Nb3ImageInput;
	/** Preset recipe (`parallax-3`, `design-split`, or `custom`). Default `'parallax-3'`. */
	readonly preset?: Nb3LayerPreset | undefined;
	/** Explicit layer names in z-order (bottom to top), used for `custom` or to override preset names. */
	readonly layerNames?: readonly string[] | undefined;
	/** Optional extra instructions appended to the decomposition prompt. */
	readonly prompt?: string | undefined;
	/** Output aspect ratio matching the source image. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Output resolution tier for each layer (`1K` or `2K` recommended). Default `'2K'`. */
	readonly resolution?: Nb3Resolution | undefined;
}

/** Request for editing one isolated raster layer (`provider.editLayer`). */
export interface AiEditLayerRequest extends AiCommonRequestOptions {
	/** The isolated layer PNG to edit. */
	readonly layerImage: Nb3ImageInput;
	/** Zero-based z-order layer index (`0` = opaque background plate, `1..N` = transparent foreground). */
	readonly layerIndex: number;
	/** Optional human-readable layer name. */
	readonly layerName?: string | undefined;
	/** Natural-language edit instruction for this layer. */
	readonly prompt: string;
	/** Optional output aspect ratio. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Output resolution tier. */
	readonly resolution?: Nb3Resolution | undefined;
	/** Output MIME type (`image/png` forced for layers `>= 1`). */
	readonly mimeType?: Nb3OutputMimeType | undefined;
}

/** Request for native layered SVG generation (`provider.generateLayeredSvg`, `task: 'svg_layering'`). */
export interface AiGenerateLayeredSvgRequest {
	/** Optional Gemini image model override (layered SVG is only supported on `gemini-nano-banana-3`). */
	readonly model?: GeminiImageModelId | undefined;
	/** Natural-language prompt describing the layered graphic / poster / diagram. */
	readonly prompt: string;
	/** Optional source or style-guide image(s) (single-turn only; no tools supported). */
	readonly images?: readonly Nb3ImageInput[] | undefined;
	/** Optional palette and font directives. */
	readonly palette?: Nb3PaletteSpec | undefined;
	/** Optional reusable style preset. */
	readonly stylePreset?: StylePreset | undefined;
	/** Output aspect ratio. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Output resolution tier for embedded raster layers. Default `'2K'`. */
	readonly resolution?: Nb3Resolution | undefined;
	/** Thinking level (`medium` or `high` recommended). Default `'medium'`. */
	readonly thinkingLevel?: Nb3ThinkingLevel | undefined;
	/** Thought summaries visibility. */
	readonly thinkingSummaries?: 'auto' | 'none' | undefined;
	/** Person generation policy. */
	readonly personGeneration?: Nb3PersonGeneration | undefined;
	/** Abort signal. */
	readonly signal?: AbortSignal | undefined;
	/** Optional progress callback. */
	readonly onProgress?: ((event: AiProgressEvent) => void) | undefined;
}

/** Request for native alpha background removal / object cutout (`provider.removeBackground`). */
export interface AiCutoutRequest extends AiCommonRequestOptions {
	/** Clean original image (Image 1). */
	readonly image: Nb3ImageInput;
	/**
	 * Optional annotated copy of `image` (Image 2, e.g. with a red box/circle/arrow)
	 * for visual-markup cutout disambiguation in crowded scenes.
	 */
	readonly annotatedImage?: Nb3ImageInput | undefined;
	/** Optional subject description (e.g. "the espresso cup on the left"). */
	readonly subject?: string | undefined;
	/** Optional output aspect ratio. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Output resolution tier. */
	readonly resolution?: Nb3Resolution | undefined;
}

/** Request for hard binary PNG mask or soft doodle mask inpainting (`provider.inpaintMask`). */
export interface AiInpaintMaskRequest extends AiCommonRequestOptions {
	/** Opaque base image to edit. */
	readonly baseImage: Nb3ImageInput;
	/**
	 * Mask image:
	 * - For `mode: 'hard'` (default): lossless `image/png` with exact dimensions of `baseImage`
	 *   (white `> 127` editable, black `<= 127` preserved).
	 * - For `mode: 'soft'`: annotated doodle/box overlay image for looser lighting/shadow blending.
	 */
	readonly maskImage: Nb3ImageInput;
	/** Mask editing mode (`'hard'` binary mask or `'soft'` doodle overlay). Default `'hard'`. */
	readonly mode?: 'hard' | 'soft' | undefined;
	/** Natural-language edit instruction for the masked region. */
	readonly prompt: string;
	/** Output resolution tier. */
	readonly resolution?: Nb3Resolution | undefined;
	/** Output MIME type. */
	readonly mimeType?: Nb3OutputMimeType | undefined;
}

/** Request for direct upsampling (`provider.upscale`, `task: 'upscale'`). */
export interface AiUpscaleRequest {
	/** Optional Gemini image model override (upscale is only supported on `gemini-nano-banana-3`). */
	readonly model?: GeminiImageModelId | undefined;
	/** One to 14 images to upsample (image-only: no user text, no aspect_ratio, no tools). */
	readonly images: readonly Nb3ImageInput[];
	/** Target resolution tier (`'2K' | '4K' | '8K'`). Default `'2K'`. */
	readonly targetResolution?: Exclude<Nb3Resolution, '1K'> | undefined;
	/** Output MIME type (`image/png` or `image/jpeg`). */
	readonly mimeType?: Nb3OutputMimeType | undefined;
	/**
	 * When `targetResolution === '8K'` and an input image is below the 2K eligibility threshold
	 * (`<= 2048` 32x32 patches and `max(w, h) < 4096`), automatically perform a 2-hop `1K -> 2K -> 8K`
	 * upscale instead of throwing {@link AiError} `UPSCALE_INPUT_TOO_SMALL`. Default `true`.
	 */
	readonly autoTwoHopFor8K?: boolean | undefined;
	/** Abort signal. */
	readonly signal?: AbortSignal | undefined;
	/** Optional progress callback. */
	readonly onProgress?: ((event: AiProgressEvent) => void) | undefined;
}

/** Request for promptable dense visual perception map (`provider.generatePerceptionMap`). */
export interface AiPerceptionMapRequest extends AiCommonRequestOptions {
	/** Source image to analyze. */
	readonly image: Nb3ImageInput;
	/** Perception map kind (`'segmentation' | 'depth' | 'normals'`). */
	readonly kind: Nb3PerceptionKind;
	/** For `depth`: steer through transparent glass (`'through-glass'`) vs first surface (`'first-surface'`). */
	readonly depthMode?: 'first-surface' | 'through-glass' | undefined;
	/** Optional extra instructions. */
	readonly prompt?: string | undefined;
	/** Output aspect ratio matching the source image. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** Output resolution tier. Default `'2K'`. */
	readonly resolution?: Nb3Resolution | undefined;
}

/** Request for parallel variant generation (`provider.generateVariants`). */
export interface AiVariantsRequest extends AiGenerateRequest {
	/** Number of parallel variants to generate (`1..10`). Default `4`. */
	readonly count?: number | undefined;
	/** Maximum concurrent in-flight requests. Default `4`. */
	readonly concurrency?: number | undefined;
}

/** Request for parallel multi-model side-by-side comparison (`provider.compare`). */
export interface AiCompareRequest extends Omit<AiGenerateRequest, 'model'> {
	/** Ordered list of Gemini image models to compare (at least 1). */
	readonly models: readonly GeminiImageModelId[];
	/** Optional base image to compare image editing (`edit`) instead of text-to-image (`generate`). */
	readonly image?: Nb3ImageInput | undefined;
	/** Maximum concurrent in-flight model calls. Default `4`. */
	readonly concurrency?: number | undefined;
}

/** One model's outcome inside an {@link AiCompareResult}. */
export interface AiCompareModelEntry {
	/** Model identifier that was invoked. */
	readonly model: GeminiImageModelId;
	/** Operation result when this model succeeded; `undefined` on failure. */
	readonly result?: AiOperationResult | undefined;
	/** Structured error summary when this model failed; `undefined` on success. */
	readonly error?:
		| {
				readonly code: AiErrorCode;
				readonly message: string;
		  }
		| undefined;
	/** Wall-clock latency in milliseconds for this model's call. */
	readonly latencyMs: number;
	/** Human-readable ASCII notes for any parameters clamped, mapped or omitted for this model. */
	readonly adaptations: readonly string[];
}

/** Result of `provider.compare`. */
export interface AiCompareResult {
	/** Prompt used for comparison. */
	readonly prompt: string;
	/** Per-model outcomes in the same order as `request.models`. */
	readonly entries: readonly AiCompareModelEntry[];
	/** Sum of `estimatedMicroUsd` across all successful entries. */
	readonly totalEstimatedMicroUsd: number;
}

/** Common result fields returned by every single-call AI operation. */
export interface AiOperationResult {
	/** Generated binary/SVG assets in z-order. */
	readonly assets: readonly AiGeneratedAsset[];
	/** Interactions API interaction ID, when returned. */
	readonly interactionId?: string | undefined;
	/** Top-level thought signature (`generateContent`), when returned. */
	readonly thoughtSignature?: string | undefined;
	/** Optional model text response. */
	readonly text?: string | undefined;
	/** Optional model thought summary text. */
	readonly thoughtSummary?: string | undefined;
	/** Optional Google Search grounding citations & suggestions HTML. */
	readonly grounding?: Nb3GroundingResult | undefined;
	/** Token usage counts reported by the provider. */
	readonly usage?: AiTokenUsage | undefined;
	/** Estimated cost in micro-USD (`1_000_000` micro-USD = `$1.00`). */
	readonly estimatedMicroUsd: number;
}

/** Result of `provider.generateLayeredSvg`. */
export interface AiLayeredSvgResult extends AiOperationResult {
	/** The self-contained layered SVG asset (`mimeType: 'image/svg+xml'`). */
	readonly svgAsset: AiGeneratedAsset;
	/** Flattened composite raster preview asset (0 image tokens billed), when returned. */
	readonly previewAsset?: AiGeneratedAsset | undefined;
}

/** Result of `provider.upscale`. */
export interface AiUpscaleResult extends AiOperationResult {
	/** Number of upscale hops executed (`1` for direct, `2` for `1K -> 2K -> 8K`). */
	readonly hops: 1 | 2;
}

/** Result of `provider.generateVariants`. */
export interface AiVariantsResult {
	/** Individual variant results in requested order. */
	readonly variants: readonly AiOperationResult[];
	/** Sum of estimated micro-USD across all variants. */
	readonly totalEstimatedMicroUsd: number;
}

/**
 * Provider-agnostic AI image generation contract implemented by {@link createNanoBanana3Provider}
 * and consumable by `@canvasforge/editor` or custom host apps.
 */
export interface ImageGenerationProvider {
	/** Stable provider identifier (e.g. `'nano-banana-3'`). */
	readonly id: string;
	/** Backing model identifier (e.g. `'gemini-nano-banana-3'`). */
	readonly model: string;
	/** Declared provider capabilities. */
	readonly capabilities: AiCapabilities;
	/** Text-to-image generation (with optional references, palette, grounding and multi-turn session). */
	generate(request: AiGenerateRequest): Promise<AiOperationResult>;
	/** Natural-language editing of an existing image. */
	edit(request: AiEditRequest): Promise<AiOperationResult>;
	/** Decompose an existing image into 3–6 z-ordered full-canvas raster PNG layers. */
	decomposeLayers(request: AiDecomposeLayersRequest): Promise<AiOperationResult>;
	/** Edit one isolated raster layer (`opaque` for Layer 0, `transparent` for Layers 1..N). */
	editLayer(request: AiEditLayerRequest): Promise<AiOperationResult>;
	/** Generate a native layered SVG (`image/svg+xml`) plus a flattened preview (`task: 'svg_layering'`). */
	generateLayeredSvg(request: AiGenerateLayeredSvgRequest): Promise<AiLayeredSvgResult>;
	/** Remove background / extract an RGBA transparent cutout (optionally with visual-markup Image 2). */
	removeBackground(request: AiCutoutRequest): Promise<AiOperationResult>;
	/** Inpaint/edit using a hard binary PNG mask or soft doodle annotation overlay. */
	inpaintMask(request: AiInpaintMaskRequest): Promise<AiOperationResult>;
	/** Direct upsampling (`2K`, `4K`, `8K`) with automatic 2-hop `1K -> 2K -> 8K` when needed. */
	upscale(request: AiUpscaleRequest): Promise<AiUpscaleResult>;
	/** Generate a pixel-aligned dense visual perception map (`segmentation`, `depth`, or `normals`). */
	generatePerceptionMap(request: AiPerceptionMapRequest): Promise<AiOperationResult>;
	/** Generate multiple independent image variants in parallel with bounded concurrency. */
	generateVariants(request: AiVariantsRequest): Promise<AiVariantsResult>;
	/** Compare multiple Gemini image models side by side in parallel with automatic parameter adaptation. */
	compare(request: AiCompareRequest): Promise<AiCompareResult>;
}
