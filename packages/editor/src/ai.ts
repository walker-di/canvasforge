import type { AssetRef } from '@canvasforge/core';

/** Aspect ratios supported by structurally compatible AI providers (e.g. `@canvasforge/ai`). */
export type EditorAiAspectRatio =
	| '1:1'
	| '3:2'
	| '2:3'
	| '4:3'
	| '3:4'
	| '5:4'
	| '4:5'
	| '16:9'
	| '9:16'
	| '21:9'
	| '4:1'
	| '1:4'
	| '8:1'
	| '1:8';

/** Output resolution tiers. */
export type EditorAiResolution = '1K' | '2K' | '4K' | '8K';

/** Supported output MIME types. */
export type EditorAiOutputMimeType = 'image/png' | 'image/jpeg';

/** Supported thinking levels. */
export type EditorAiThinkingLevel = 'minimal' | 'medium' | 'high';

/** Supported background transparency modes. */
export type EditorAiBackground = 'auto' | 'transparent' | 'opaque';

/** Binary or URI-backed image input passed to an {@link EditorAiProvider}. */
export interface EditorAiImageInput {
	readonly bytes?: Uint8Array | undefined;
	readonly base64?: string | undefined;
	readonly uri?: string | undefined;
	readonly mimeType: string;
	readonly width?: number | undefined;
	readonly height?: number | undefined;
	readonly label?: string | undefined;
}

/** Reference image input for an {@link EditorAiProvider}. */
export interface EditorAiReferenceImage extends EditorAiImageInput {
	readonly role: 'object' | 'character' | 'style';
}

/** Prompt-level palette and typography specification. */
export interface EditorAiPaletteSpec {
	readonly hexColors?: readonly string[] | undefined;
	readonly fonts?: readonly string[] | undefined;
	readonly notes?: string | undefined;
}

/** Grounding configuration for an {@link EditorAiProvider}. */
export interface EditorAiGroundingConfig {
	readonly webSearch?: boolean | undefined;
	readonly imageSearch?: boolean | undefined;
}

/** Generated binary or SVG asset returned by an {@link EditorAiProvider} (matches `@canvasforge/ai` `AiGeneratedAsset`). */
export interface EditorAiGeneratedAsset {
	readonly mimeType: string;
	readonly bytes: Uint8Array;
	readonly width?: number | undefined;
	readonly height?: number | undefined;
	readonly svgText?: string | undefined;
	readonly label?: string | undefined;
	readonly role?: string | undefined;
	readonly layerIndex?: number | undefined;
	readonly thoughtSignature?: string | undefined;
	readonly provenance?: Readonly<Record<string, unknown>> | undefined;
}

/** Progress event emitted during long-running AI operations. */
export interface EditorAiProgressEvent {
	readonly stage: string;
	readonly message?: string | undefined;
	readonly progress?: number | undefined;
	readonly thoughtSummary?: string | undefined;
	readonly hop?: number | undefined;
	readonly totalHops?: number | undefined;
	readonly variantIndex?: number | undefined;
}

/** Grounding citation metadata returned by AI generation. */
export interface EditorAiGroundingResult {
	readonly citations: readonly { readonly uri: string; readonly title?: string | undefined }[];
	readonly searchSuggestionsHtml?: string | undefined;
}

/** Common operation result returned by an {@link EditorAiProvider} (matches `@canvasforge/ai` `AiOperationResult`). */
export interface EditorAiOperationResult {
	readonly assets: readonly EditorAiGeneratedAsset[];
	readonly interactionId?: string | undefined;
	readonly thoughtSignature?: string | undefined;
	readonly text?: string | undefined;
	readonly thoughtSummary?: string | undefined;
	readonly grounding?: EditorAiGroundingResult | undefined;
	readonly estimatedMicroUsd?: number | undefined;
}

/** Result returned by layered SVG generation (matches `@canvasforge/ai` `AiLayeredSvgResult`). */
export interface EditorAiLayeredSvgResult extends EditorAiOperationResult {
	readonly svgAsset: EditorAiGeneratedAsset;
	readonly previewAsset?: EditorAiGeneratedAsset | undefined;
}

/** Result returned by parallel variant generation (matches `@canvasforge/ai` `AiVariantsResult`). */
export interface EditorAiVariantsResult {
	readonly variants: readonly EditorAiOperationResult[];
	readonly totalEstimatedMicroUsd?: number | undefined;
}

/** Turn record stored in an {@link EditorAiSessionState}. */
export interface EditorAiSessionTurn {
	readonly index: number;
	readonly operation: string;
	readonly prompt?: string | undefined;
	readonly interactionId?: string | undefined;
}

/** Serializable AI session state exposed by {@link EditorAiController.getSession}. */
export interface EditorAiSessionState {
	readonly interactionId: string | null;
	readonly turns: readonly EditorAiSessionTurn[];
}

/** Structural request passed to `EditorAiProvider.generate`. */
export interface EditorAiProviderGenerateRequest {
	readonly prompt: string;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly background?: EditorAiBackground | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly thinkingLevel?: EditorAiThinkingLevel | undefined;
	readonly references?: readonly EditorAiReferenceImage[] | undefined;
	readonly palette?: EditorAiPaletteSpec | undefined;
	readonly grounding?: EditorAiGroundingConfig | undefined;
	readonly previousInteractionId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.edit`. */
export interface EditorAiProviderEditRequest {
	readonly image: EditorAiImageInput;
	readonly prompt: string;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly background?: EditorAiBackground | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly thinkingLevel?: EditorAiThinkingLevel | undefined;
	readonly previousInteractionId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.editLayer`. */
export interface EditorAiProviderEditLayerRequest {
	readonly layerImage: EditorAiImageInput;
	readonly layerIndex: number;
	readonly layerName?: string | undefined;
	readonly prompt: string;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly thinkingLevel?: EditorAiThinkingLevel | undefined;
	readonly previousInteractionId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.decomposeLayers`. */
export interface EditorAiProviderDecomposeRequest {
	readonly image: EditorAiImageInput;
	readonly preset?: 'parallax-3' | 'design-split' | 'custom' | undefined;
	readonly layerNames?: readonly string[] | undefined;
	readonly prompt?: string | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.generateLayeredSvg`. */
export interface EditorAiProviderLayeredSvgRequest {
	readonly prompt: string;
	readonly images?: readonly EditorAiImageInput[] | undefined;
	readonly palette?: EditorAiPaletteSpec | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly thinkingLevel?: EditorAiThinkingLevel | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.removeBackground`. */
export interface EditorAiProviderCutoutRequest {
	readonly image: EditorAiImageInput;
	readonly annotatedImage?: EditorAiImageInput | undefined;
	readonly subject?: string | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.inpaintMask`. */
export interface EditorAiProviderInpaintMaskRequest {
	readonly baseImage: EditorAiImageInput;
	readonly maskImage: EditorAiImageInput;
	readonly mode?: 'hard' | 'soft' | undefined;
	readonly prompt: string;
	readonly resolution?: EditorAiResolution | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.upscale`. */
export interface EditorAiProviderUpscaleRequest {
	readonly images: readonly EditorAiImageInput[];
	readonly targetResolution?: '2K' | '4K' | '8K' | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly autoTwoHopFor8K?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.generatePerceptionMap`. */
export interface EditorAiProviderPerceptionMapRequest {
	readonly image: EditorAiImageInput;
	readonly kind: 'segmentation' | 'depth' | 'normals';
	readonly depthMode?: 'first-surface' | 'through-glass' | undefined;
	readonly prompt?: string | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural request passed to `EditorAiProvider.generateVariants`. */
export interface EditorAiProviderVariantsRequest extends EditorAiProviderGenerateRequest {
	readonly count?: number | undefined;
	readonly concurrency?: number | undefined;
}

/**
 * Provider-agnostic structural interface matching `@canvasforge/ai`'s
 * `ImageGenerationProvider`. Keeping this structural lets `@canvasforge/editor`
 * stay decoupled with zero runtime dependency on `@canvasforge/ai` while
 * accepting `createNanoBanana3Provider(...)` directly with zero adapter.
 */
export interface EditorAiProvider {
	generate(request: EditorAiProviderGenerateRequest): Promise<EditorAiOperationResult>;
	edit(request: EditorAiProviderEditRequest): Promise<EditorAiOperationResult>;
	editLayer?(request: EditorAiProviderEditLayerRequest): Promise<EditorAiOperationResult>;
	decomposeLayers?(request: EditorAiProviderDecomposeRequest): Promise<EditorAiOperationResult>;
	generateLayeredSvg?(request: EditorAiProviderLayeredSvgRequest): Promise<EditorAiLayeredSvgResult>;
	removeBackground?(request: EditorAiProviderCutoutRequest): Promise<EditorAiOperationResult>;
	inpaintMask?(request: EditorAiProviderInpaintMaskRequest): Promise<EditorAiOperationResult>;
	upscale?(request: EditorAiProviderUpscaleRequest): Promise<EditorAiOperationResult>;
	generatePerceptionMap?(request: EditorAiProviderPerceptionMapRequest): Promise<EditorAiOperationResult>;
	generateVariants?(request: EditorAiProviderVariantsRequest): Promise<EditorAiVariantsResult>;
	resetSession?(): void;
}

/** Structural input for `editor.ai.generate`. */
export interface EditorAiGenerateOptions {
	readonly prompt: string;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly background?: EditorAiBackground | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly thinkingLevel?: EditorAiThinkingLevel | undefined;
	readonly references?: readonly EditorAiReferenceImage[] | undefined;
	readonly palette?: EditorAiPaletteSpec | undefined;
	readonly grounding?: EditorAiGroundingConfig | undefined;
	readonly sceneId?: string | undefined;
	readonly layerId?: string | undefined;
	readonly name?: string | undefined;
	readonly storage?: 'inline' | 'external' | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.edit`. */
export interface EditorAiEditOptions {
	readonly prompt: string;
	readonly nodeId?: string | undefined;
	readonly image?: EditorAiImageInput | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly background?: EditorAiBackground | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly thinkingLevel?: EditorAiThinkingLevel | undefined;
	readonly previousInteractionId?: string | undefined;
	readonly mode?: 'replace' | 'new-layer' | undefined;
	readonly sceneId?: string | undefined;
	readonly storage?: 'inline' | 'external' | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.editLayer`. */
export interface EditorAiEditLayerOptions {
	readonly prompt: string;
	readonly layerId: string;
	readonly sceneId?: string | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly thinkingLevel?: EditorAiThinkingLevel | undefined;
	readonly previousInteractionId?: string | undefined;
	readonly storage?: 'inline' | 'external' | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.decomposeLayers`. */
export interface EditorAiDecomposeLayersOptions {
	readonly prompt?: string | undefined;
	readonly preset?: 'parallax-3' | 'design-split' | 'custom' | undefined;
	readonly layerNames?: readonly string[] | undefined;
	readonly nodeId?: string | undefined;
	readonly layerId?: string | undefined;
	readonly sceneId?: string | undefined;
	readonly image?: EditorAiImageInput | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly storage?: 'inline' | 'external' | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.generateLayeredSvg`. */
export interface EditorAiLayeredSvgOptions {
	readonly prompt: string;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly thinkingLevel?: EditorAiThinkingLevel | undefined;
	readonly sceneId?: string | undefined;
	readonly decompose?: boolean | undefined;
	readonly name?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.cutout`. */
export interface EditorAiCutoutOptions {
	readonly nodeId: string;
	readonly prompt?: string | undefined;
	readonly annotationOverlayPng?: Uint8Array | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly sceneId?: string | undefined;
	readonly storage?: 'inline' | 'external' | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.inpaintMask`. */
export interface EditorAiInpaintMaskOptions {
	readonly prompt: string;
	readonly nodeId?: string | undefined;
	readonly layerId?: string | undefined;
	readonly sceneId?: string | undefined;
	readonly maskPng?: Uint8Array | undefined;
	readonly maskStyle?: 'binary' | 'soft' | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly storage?: 'inline' | 'external' | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.upscale`. */
export interface EditorAiUpscaleOptions {
	readonly nodeId: string;
	readonly targetResolution: '2K' | '4K' | '8K';
	readonly mimeType?: EditorAiOutputMimeType | undefined;
	readonly autoTwoHopFor8K?: boolean | undefined;
	readonly sceneId?: string | undefined;
	readonly storage?: 'inline' | 'external' | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.generatePerceptionMap`. */
export interface EditorAiPerceptionMapOptions {
	readonly kind: 'segmentation' | 'depth' | 'normals';
	readonly depthMode?: 'first-surface' | 'through-glass' | undefined;
	readonly prompt?: string | undefined;
	readonly nodeId?: string | undefined;
	readonly aspectRatio?: EditorAiAspectRatio | undefined;
	readonly resolution?: EditorAiResolution | undefined;
	readonly sceneId?: string | undefined;
	readonly storage?: 'inline' | 'external' | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: EditorAiProgressEvent) => void) | undefined;
}

/** Structural input for `editor.ai.generateVariants`. */
export interface EditorAiVariantsOptions extends EditorAiGenerateOptions {
	readonly count: number;
	readonly concurrency?: number | undefined;
}

/** Lazy loader or direct instance accepted by `EditorOptions.ai`. */
export type EditorAiProviderLoader = EditorAiProvider | (() => Promise<EditorAiProvider>);

/** Result of an AI operation that inserted or updated a node in the document. */
export interface EditorAiNodeOutcome {
	readonly nodeId: string;
	readonly assetId: string;
	readonly asset: AssetRef;
	readonly interactionId?: string | undefined;
	readonly text?: string | undefined;
	readonly grounding?: EditorAiGroundingResult | undefined;
}

/** Result of an AI operation that inserted multiple layers (decompose / layered SVG). */
export interface EditorAiLayersOutcome {
	readonly layerIds: readonly string[];
	readonly nodeIds: readonly string[];
	readonly assetIds: readonly string[];
	readonly interactionId?: string | undefined;
}

/** Optional AI controller exposed as `editor.ai`. */
export interface EditorAiController {
	/** Whether an AI provider was configured on `EditorOptions.ai`. */
	readonly available: boolean;
	generate(opts: EditorAiGenerateOptions): Promise<EditorAiNodeOutcome>;
	edit(opts: EditorAiEditOptions): Promise<EditorAiNodeOutcome>;
	editLayer(opts: EditorAiEditLayerOptions): Promise<EditorAiNodeOutcome>;
	decomposeLayers(opts: EditorAiDecomposeLayersOptions): Promise<EditorAiLayersOutcome>;
	generateLayeredSvg(opts: EditorAiLayeredSvgOptions): Promise<EditorAiLayersOutcome>;
	cutout(opts: EditorAiCutoutOptions): Promise<EditorAiNodeOutcome>;
	inpaintMask(opts: EditorAiInpaintMaskOptions): Promise<EditorAiNodeOutcome>;
	upscale(opts: EditorAiUpscaleOptions): Promise<EditorAiNodeOutcome>;
	generatePerceptionMap(opts: EditorAiPerceptionMapOptions): Promise<EditorAiNodeOutcome>;
	generateVariants(opts: EditorAiVariantsOptions): Promise<EditorAiVariantsResult>;
	getSession(): EditorAiSessionState;
	resetSession(): void;
}

/** Default parallax depths for the 3-layer BG/MG/FG preset. */
export const PARALLAX_3_DEPTHS = [0.3, 0.7, 1.1] as const;

/** Default layer labels for the 3-layer BG/MG/FG preset. */
export const PARALLAX_3_LABELS = ['Background', 'Midground', 'Foreground'] as const;

/**
 * Pure deterministic auto-sway parallax offset for host-driven animation loops.
 * Hosts pass a phase in radians (e.g. from their own `requestAnimationFrame`
 * loop) so `packages/editor/src` stays 100% deterministic.
 */
export function computeAutoSwayOffset(phaseRad: number, amplitude = 0.04): { readonly x: number; readonly y: number } {
	const phase = Number.isFinite(phaseRad) ? phaseRad : 0;
	const amp = Number.isFinite(amplitude) ? amplitude : 0;
	return {
		x: Math.sin(phase) * amp,
		y: Math.cos(phase * 0.5) * amp * 0.5
	};
}
