import type { AssetRef } from '@canvasforge/core';

/** Generated binary asset returned by an {@link EditorAiProvider}. */
export interface EditorAiGeneratedAsset {
	readonly bytes: Uint8Array;
	readonly mime: string;
	readonly width: number;
	readonly height: number;
	readonly label?: string;
	readonly parallax?: number;
	readonly meta?: Readonly<Record<string, unknown>>;
}

/** Progress event emitted during long-running AI operations. */
export interface EditorAiProgressEvent {
	readonly stage: string;
	readonly message?: string;
	readonly progress?: number;
}

/** Grounding citation metadata returned by AI generation. */
export interface EditorAiGroundingResult {
	readonly citations?: readonly { readonly title?: string; readonly uri?: string }[];
	readonly searchSuggestionsHtml?: string;
}

/** Result returned by single-image AI operations (`generate`, `edit`, `editLayer`, `cutout`, `inpaintMask`, `upscale`, `generatePerceptionMap`). */
export interface EditorAiImageResult {
	readonly asset: EditorAiGeneratedAsset;
	readonly interactionId?: string;
	readonly text?: string;
	readonly grounding?: EditorAiGroundingResult;
	readonly meta?: Readonly<Record<string, unknown>>;
}

/** Result returned by multi-layer decomposition (`decomposeLayers`). */
export interface EditorAiDecomposeResult {
	readonly layers: readonly EditorAiGeneratedAsset[];
	readonly interactionId?: string;
	readonly meta?: Readonly<Record<string, unknown>>;
}

/** Result returned by layered SVG generation (`generateLayeredSvg`). */
export interface EditorAiSvgResult {
	readonly svg: string;
	readonly preview?: EditorAiGeneratedAsset;
	readonly interactionId?: string;
	readonly meta?: Readonly<Record<string, unknown>>;
}

/** Result returned by parallel variant generation (`generateVariants`). */
export interface EditorAiVariantsResult {
	readonly variants: readonly EditorAiImageResult[];
}

/** Turn record stored in an {@link EditorAiSessionState}. */
export interface EditorAiSessionTurn {
	readonly index: number;
	readonly operation: string;
	readonly prompt?: string;
	readonly interactionId?: string;
}

/** Serializable AI session state exposed by {@link EditorAiController.getSession}. */
export interface EditorAiSessionState {
	readonly interactionId: string | null;
	readonly turns: readonly EditorAiSessionTurn[];
}

/** Structural input for `generate`. */
export interface EditorAiGenerateOptions {
	readonly prompt: string;
	readonly aspectRatio?: string;
	readonly resolution?: '1K' | '2K' | '4K' | '8K';
	readonly background?: 'auto' | 'transparent' | 'opaque';
	readonly mimeType?: string;
	readonly thinkingLevel?: 'minimal' | 'medium' | 'high';
	readonly references?: readonly { readonly bytes: Uint8Array; readonly mime: string; readonly role?: string; readonly label?: string }[];
	readonly palette?: { readonly hexColors?: readonly string[]; readonly fonts?: readonly string[] };
	readonly grounding?: Readonly<Record<string, unknown>>;
	readonly sceneId?: string;
	readonly layerId?: string;
	readonly name?: string;
	readonly storage?: 'inline' | 'external';
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `edit`. */
export interface EditorAiEditOptions {
	readonly prompt: string;
	readonly nodeId?: string;
	readonly baseImage?: { readonly bytes: Uint8Array; readonly mime: string };
	readonly resolution?: '1K' | '2K' | '4K' | '8K';
	readonly background?: 'auto' | 'transparent' | 'opaque';
	readonly thinkingLevel?: 'minimal' | 'medium' | 'high';
	readonly previousInteractionId?: string;
	readonly mode?: 'replace' | 'new-layer';
	readonly sceneId?: string;
	readonly storage?: 'inline' | 'external';
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `editLayer`. */
export interface EditorAiEditLayerOptions {
	readonly prompt: string;
	readonly layerId: string;
	readonly sceneId?: string;
	readonly resolution?: '1K' | '2K' | '4K' | '8K';
	readonly thinkingLevel?: 'minimal' | 'medium' | 'high';
	readonly previousInteractionId?: string;
	readonly storage?: 'inline' | 'external';
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `decomposeLayers`. */
export interface EditorAiDecomposeLayersOptions {
	readonly prompt?: string;
	readonly preset?: 'parallax-3' | 'design-split' | 'custom';
	readonly layerNames?: readonly string[];
	readonly nodeId?: string;
	readonly layerId?: string;
	readonly sceneId?: string;
	readonly sourceImage?: { readonly bytes: Uint8Array; readonly mime: string };
	readonly resolution?: '1K' | '2K' | '4K' | '8K';
	readonly storage?: 'inline' | 'external';
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `generateLayeredSvg`. */
export interface EditorAiLayeredSvgOptions {
	readonly prompt: string;
	readonly aspectRatio?: string;
	readonly sceneId?: string;
	readonly decompose?: boolean;
	readonly name?: string;
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `cutout` / `removeBackground`. */
export interface EditorAiCutoutOptions {
	readonly nodeId: string;
	readonly prompt?: string;
	readonly annotationOverlayPng?: Uint8Array;
	readonly sceneId?: string;
	readonly storage?: 'inline' | 'external';
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `inpaintMask`. */
export interface EditorAiInpaintMaskOptions {
	readonly prompt: string;
	readonly nodeId?: string;
	readonly layerId?: string;
	readonly sceneId?: string;
	readonly maskPng?: Uint8Array;
	readonly maskStyle?: 'binary' | 'soft';
	readonly resolution?: '1K' | '2K' | '4K' | '8K';
	readonly storage?: 'inline' | 'external';
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `upscale`. */
export interface EditorAiUpscaleOptions {
	readonly nodeId: string;
	readonly targetResolution: '2K' | '4K' | '8K';
	readonly sceneId?: string;
	readonly storage?: 'inline' | 'external';
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `generatePerceptionMap`. */
export interface EditorAiPerceptionMapOptions {
	readonly kind: 'segmentation' | 'depth' | 'normals';
	readonly prompt?: string;
	readonly nodeId?: string;
	readonly sceneId?: string;
	readonly storage?: 'inline' | 'external';
	readonly signal?: AbortSignal;
	readonly onProgress?: (event: EditorAiProgressEvent) => void;
}

/** Structural input for `generateVariants`. */
export interface EditorAiVariantsOptions extends EditorAiGenerateOptions {
	readonly count: number;
}

/**
 * Provider-agnostic structural interface matching `@canvasforge/ai`'s
 * `ImageGenerationProvider`. Keeping this structural lets `@canvasforge/editor`
 * stay decoupled with zero mandatory runtime dependency on `@canvasforge/ai`.
 */
export interface EditorAiProvider {
	generate(request: Record<string, unknown>): Promise<EditorAiImageResult>;
	edit(request: Record<string, unknown>): Promise<EditorAiImageResult>;
	editLayer?(request: Record<string, unknown>): Promise<EditorAiImageResult>;
	decomposeLayers?(request: Record<string, unknown>): Promise<EditorAiDecomposeResult>;
	generateLayeredSvg?(request: Record<string, unknown>): Promise<EditorAiSvgResult>;
	removeBackground?(request: Record<string, unknown>): Promise<EditorAiImageResult>;
	cutout?(request: Record<string, unknown>): Promise<EditorAiImageResult>;
	inpaintMask?(request: Record<string, unknown>): Promise<EditorAiImageResult>;
	upscale?(request: Record<string, unknown>): Promise<EditorAiImageResult>;
	generatePerceptionMap?(request: Record<string, unknown>): Promise<EditorAiImageResult>;
	generateVariants?(request: Record<string, unknown>): Promise<EditorAiVariantsResult>;
	resetSession?(): void;
}

/** Lazy loader or direct instance accepted by `EditorOptions.ai`. */
export type EditorAiProviderLoader = EditorAiProvider | (() => Promise<EditorAiProvider>);

/** Result of an AI operation that inserted or updated a node in the document. */
export interface EditorAiNodeOutcome {
	readonly nodeId: string;
	readonly assetId: string;
	readonly asset: AssetRef;
	readonly interactionId?: string;
	readonly text?: string;
	readonly grounding?: EditorAiGroundingResult;
}

/** Result of an AI operation that inserted multiple layers (decompose / layered SVG). */
export interface EditorAiLayersOutcome {
	readonly layerIds: readonly string[];
	readonly nodeIds: readonly string[];
	readonly assetIds: readonly string[];
	readonly interactionId?: string;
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
