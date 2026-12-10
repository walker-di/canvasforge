/**
 * Native Google Nano Banana 3 (`gemini-nano-banana-3`) provider implementation
 * supporting both direct Gemini Developer API (`v1beta/interactions` default +
 * `v1beta/models/...:generateContent` fallback) and server-side proxy transport.
 *
 * Zero Node/Bun built-ins and zero external runtime dependencies — runs identically
 * in browsers, Node 22+, Bun and Cloudflare Workers.
 */

import { validateBinaryMaskDimensions } from './alpha.js';
import {
	GEMINI_IMAGE_RESOLUTIONS,
	adaptRequestForModel,
	getGeminiImageModelSpec,
	isGeminiImageModelId,
	type GeminiImageModelId,
	type GeminiImageResolution
} from './models.js';
import {
	estimateGeminiImageMicroUsd,
	estimateNanoBanana3MicroUsd,
	getGeminiImageDimensions,
	isInputEligibleFor8KUpscale
} from './pricing.js';
import {
	buildCutoutPrompt,
	buildLayerDecompositionPrompt,
	buildPerceptionMapPrompt,
	buildSoftMaskPrompt,
	composeStyledPrompt
} from './prompts.js';
import { getActiveAiSessionTurn } from './session.js';
import {
	AiError,
	NB3_ASPECT_RATIOS,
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
	type Nb3OutputMimeType,
	type Nb3PersonGeneration,
	type Nb3ReferenceImage,
	type Nb3Resolution,
	type Nb3ThinkingLevel
} from './types.js';

/** Exact GA model ID for Google Nano Banana 3 on Gemini Developer API & Vertex AI. */
export const NB3_MODEL_ID = 'gemini-nano-banana-3';

/** Required `Api-Revision` header for Gemini Interactions API (`v1beta`). */
export const NB3_API_REVISION = '2026-05-20';

/** Default Gemini Developer API base URL. */
export const NB3_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';

/** Inline payload byte threshold (15 MB) above which images auto-upload via Gemini Files API. */
export const NB3_INLINE_UPLOAD_THRESHOLD_BYTES = 15 * 1024 * 1024;

/** Maximum total reference images per Nano Banana 3 turn. */
export const NB3_MAX_REFERENCES = 14;

/** Maximum high-fidelity object reference images per Nano Banana 3 turn. */
export const NB3_MAX_OBJECT_REFERENCES = 10;

/** Maximum character reference images per Nano Banana 3 turn. */
export const NB3_MAX_CHARACTER_REFERENCES = 4;

/** Declared capability profile for Google Nano Banana 3 (`gemini-nano-banana-3`). */
export const NB3_CAPABILITIES: AiCapabilities = Object.freeze({
	aspectRatios: NB3_ASPECT_RATIOS,
	resolutions: NB3_RESOLUTIONS,
	transparency: true,
	layerDecomposition: true,
	layeredSvg: true,
	hardMaskInpaint: true,
	upscale: true,
	densePerception: true,
	grounding: true,
	multiTurn: true,
	streaming: true,
	maxReferences: NB3_MAX_REFERENCES,
	maxObjectReferences: NB3_MAX_OBJECT_REFERENCES,
	maxCharacterReferences: NB3_MAX_CHARACTER_REFERENCES
});

/** Direct Gemini Developer API transport configuration. */
export interface NanoBanana3DirectOptions {
	readonly transport: 'direct';
	/** Gemini Developer API key (`GEMINI_API_KEY` or `GOOGLE_API_KEY`). */
	readonly apiKey: string;
	/** Optional API base URL override. Default `https://generativelanguage.googleapis.com`. */
	readonly baseUrl?: string | undefined;
	/** REST endpoint mode: `'interactions'` (recommended default) or `'generateContent'` fallback. */
	readonly apiMode?: 'interactions' | 'generateContent' | undefined;
	/** `Api-Revision` header for Interactions API. Default `'2026-05-20'`. */
	readonly apiRevision?: string | undefined;
	/** Enable SSE streaming on Interactions API requests. Default `false`. */
	readonly stream?: boolean | undefined;
	/** Total inline image byte threshold triggering Gemini Files API upload. Default `15 MiB`. */
	readonly inlineUploadThresholdBytes?: number | undefined;
	/** Optional `fetch` implementation override (useful for testing or custom runtimes). */
	readonly fetch?: typeof fetch | undefined;
	/** Optional model ID override. Default `'gemini-nano-banana-3'`. */
	readonly model?: string | undefined;
	/** Optional ISO timestamp factory for provenance records. */
	readonly now?: (() => string) | undefined;
}

/** Browser-safe proxy transport configuration (e.g. `/api/imagelab/generate`). */
export interface NanoBanana3ProxyOptions {
	readonly transport: 'proxy';
	/** Proxy HTTP endpoint accepting JSON POST and returning JSON or SSE (`text/event-stream`). */
	readonly endpoint: string;
	/** Optional extra request headers (e.g. CSRF or auth headers). */
	readonly headers?: Readonly<Record<string, string>> | undefined;
	/** Optional `fetch` implementation override. */
	readonly fetch?: typeof fetch | undefined;
	/** Optional model ID override reported in provenance. Default `'gemini-nano-banana-3'`. */
	readonly model?: string | undefined;
	/** Optional ISO timestamp factory for provenance records. */
	readonly now?: (() => string) | undefined;
}

/** Configuration union for {@link createNanoBanana3Provider}. */
export type NanoBanana3ProviderOptions = NanoBanana3DirectOptions | NanoBanana3ProxyOptions;

const FORBIDDEN_SAMPLING_KEYS = [
	'max_output_tokens',
	'maxOutputTokens',
	'temperature',
	'top_p',
	'topP',
	'top_k',
	'topK',
	'seed',
	'logprobs',
	'responseLogprobs'
] as const;

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < B64_ALPHABET.length; i++) {
	B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Pure Web-compatible Uint8Array -> base64 encoder (no Node `Buffer`, no stack overflow on 8K). */
export function encodeBase64Bytes(bytes: Uint8Array): string {
	let out = '';
	const len = bytes.length;
	let i = 0;
	for (; i + 2 < len; i += 3) {
		const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
		out +=
			B64_ALPHABET[(n >>> 18) & 63]! +
			B64_ALPHABET[(n >>> 12) & 63]! +
			B64_ALPHABET[(n >>> 6) & 63]! +
			B64_ALPHABET[n & 63]!;
	}
	if (i < len) {
		const b0 = bytes[i] ?? 0;
		const b1 = i + 1 < len ? (bytes[i + 1] ?? 0) : 0;
		const n = (b0 << 16) | (b1 << 8);
		out += B64_ALPHABET[(n >>> 18) & 63]! + B64_ALPHABET[(n >>> 12) & 63]!;
		out += i + 1 < len ? B64_ALPHABET[(n >>> 6) & 63]! : '=';
		out += '=';
	}
	return out;
}

/** Pure Web-compatible base64 -> Uint8Array decoder (no Node `Buffer`). */
export function decodeBase64Bytes(base64: string): Uint8Array {
	const cleaned = base64.replace(/[\r\n\s]/g, '');
	const len = cleaned.length;
	if (len === 0) return new Uint8Array(0);
	let padding = 0;
	if (cleaned.endsWith('==')) padding = 2;
	else if (cleaned.endsWith('=')) padding = 1;
	const byteLen = Math.max(0, Math.floor((len * 3) / 4) - padding);
	const out = new Uint8Array(byteLen);
	let outIdx = 0;
	for (let i = 0; i < len; i += 4) {
		const c0 = cleaned.charCodeAt(i);
		const c1 = cleaned.charCodeAt(i + 1);
		const c2 = cleaned.charCodeAt(i + 2);
		const c3 = cleaned.charCodeAt(i + 3);
		const v0 = c0 < 128 ? (B64_LOOKUP[c0] ?? 255) : 255;
		const v1 = c1 < 128 ? (B64_LOOKUP[c1] ?? 255) : 255;
		const v2 = c2 === 61 ? 0 : c2 < 128 ? (B64_LOOKUP[c2] ?? 255) : 255;
		const v3 = c3 === 61 ? 0 : c3 < 128 ? (B64_LOOKUP[c3] ?? 255) : 255;
		if (v0 === 255 || v1 === 255 || (c2 !== 61 && v2 === 255) || (c3 !== 61 && v3 === 255)) {
			throw new AiError('INVALID_RESPONSE', 'Malformed base64 payload returned by provider.');
		}
		const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
		if (outIdx < byteLen) out[outIdx++] = (n >>> 16) & 255;
		if (outIdx < byteLen) out[outIdx++] = (n >>> 8) & 255;
		if (outIdx < byteLen) out[outIdx++] = n & 255;
	}
	return out;
}

function assertNoForbiddenParams(raw: object): void {
	const record = raw as Record<string, unknown>;
	for (const key of FORBIDDEN_SAMPLING_KEYS) {
		if (record[key] !== undefined) {
			throw new AiError(
				'UNSUPPORTED_PARAMETER',
				`Parameter "${key}" is unsupported on Nano Banana 3 (${NB3_MODEL_ID}) and must be omitted.`,
				{ details: { parameter: key } }
			);
		}
	}
}

function assertValidResolution(resolution: string | undefined): asserts resolution is Nb3Resolution | undefined {
	if (resolution === undefined) return;
	if (!(NB3_RESOLUTIONS as readonly string[]).includes(resolution)) {
		throw new AiError(
			'INVALID_ARGUMENT',
			`Unsupported resolution "${resolution}". Nano Banana 3 supports ${NB3_RESOLUTIONS.join(', ')} (uppercase K required).`,
			{ details: { resolution } }
		);
	}
}

function assertValidGeminiResolution(
	resolution: string | undefined
): asserts resolution is GeminiImageResolution | undefined {
	if (resolution === undefined) return;
	if (!(GEMINI_IMAGE_RESOLUTIONS as readonly string[]).includes(resolution)) {
		throw new AiError(
			'INVALID_ARGUMENT',
			`Unsupported resolution "${resolution}". Supported resolutions: ${GEMINI_IMAGE_RESOLUTIONS.join(', ')}.`,
			{ details: { resolution } }
		);
	}
}

function assertNb3FeatureSupported(
	activeModel: string,
	feature: 'transparency' | 'layerDecomposition' | 'layeredSvg' | 'hardMaskInpaint' | 'upscale' | 'densePerception',
	operationName: string
): void {
	if (!isGeminiImageModelId(activeModel)) return;
	const spec = getGeminiImageModelSpec(activeModel);
	if (!spec[feature]) {
		throw new AiError(
			'UNSUPPORTED_OPERATION',
			`Operation "${operationName}" is not supported on model "${activeModel}". Use "${NB3_MODEL_ID}" instead.`,
			{ details: { model: activeModel, operation: operationName, feature } }
		);
	}
}

function assertValidThinkingLevel(level: string | undefined): asserts level is Nb3ThinkingLevel | undefined {
	if (level === undefined) return;
	if (!(NB3_THINKING_LEVELS as readonly string[]).includes(level)) {
		throw new AiError(
			'INVALID_ARGUMENT',
			`Unsupported thinkingLevel "${level}". Nano Banana 3 supports ${NB3_THINKING_LEVELS.join(', ')}.`,
			{ details: { thinkingLevel: level } }
		);
	}
}

function assertValidBackgroundMime(background: Nb3Background | undefined, mimeType: Nb3OutputMimeType | undefined): void {
	if (background === 'transparent' && mimeType === 'image/jpeg') {
		throw new AiError(
			'TRANSPARENT_JPEG_CONFLICT',
			'Cannot combine background "transparent" with mimeType "image/jpeg". Use "image/png" or omit mimeType.'
		);
	}
}

function assertValidReferences(references: readonly Nb3ReferenceImage[] | undefined): void {
	if (!references || references.length === 0) return;
	if (references.length > NB3_MAX_REFERENCES) {
		throw new AiError(
			'REFERENCE_LIMIT_EXCEEDED',
			`Too many reference images (${references.length}). Nano Banana 3 allows at most ${NB3_MAX_REFERENCES} total references.`,
			{ details: { count: references.length, max: NB3_MAX_REFERENCES } }
		);
	}
	let objects = 0;
	let characters = 0;
	for (const ref of references) {
		if (ref.role === 'object') objects++;
		else if (ref.role === 'character') characters++;
	}
	if (objects > NB3_MAX_OBJECT_REFERENCES) {
		throw new AiError(
			'REFERENCE_LIMIT_EXCEEDED',
			`Too many object references (${objects}). Nano Banana 3 allows at most ${NB3_MAX_OBJECT_REFERENCES} object references.`,
			{ details: { objects, maxObjects: NB3_MAX_OBJECT_REFERENCES } }
		);
	}
	if (characters > NB3_MAX_CHARACTER_REFERENCES) {
		throw new AiError(
			'REFERENCE_LIMIT_EXCEEDED',
			`Too many character references (${characters}). Nano Banana 3 allows at most ${NB3_MAX_CHARACTER_REFERENCES} character references.`,
			{ details: { characters, maxCharacters: NB3_MAX_CHARACTER_REFERENCES } }
		);
	}
}

function mergeReferences(
	requestRefs: readonly Nb3ReferenceImage[] | undefined,
	presetRefs: readonly Nb3ReferenceImage[] | undefined
): readonly Nb3ReferenceImage[] {
	if (!presetRefs?.length) return requestRefs ?? [];
	if (!requestRefs?.length) return presetRefs;
	return [...presetRefs, ...requestRefs];
}

function resolveSessionChain(
	options: AiCommonRequestOptions,
	activeModel: string
): {
	readonly previousInteractionId?: string | undefined;
	readonly thoughtSignature?: string | undefined;
	readonly turnIndex: number;
} {
	if (options.session && options.session.model !== activeModel) {
		return {
			previousInteractionId: undefined,
			thoughtSignature: undefined,
			turnIndex: 0
		};
	}
	const activeTurn = getActiveAiSessionTurn(options.session);
	return {
		previousInteractionId: options.previousInteractionId ?? activeTurn?.interactionId,
		thoughtSignature: options.thoughtSignature ?? activeTurn?.thoughtSignature,
		turnIndex: options.session ? options.session.turns.length : 0
	};
}

function estimateImageInputBytes(img: Nb3ImageInput): number {
	if (img.bytes) return img.bytes.byteLength;
	if (img.base64) return Math.floor((img.base64.length * 3) / 4);
	return 0;
}

function getImageInputBytes(img: Nb3ImageInput): Uint8Array {
	if (img.bytes) return img.bytes;
	if (img.base64) return decodeBase64Bytes(img.base64);
	throw new AiError('INVALID_ARGUMENT', 'Image input must provide bytes, base64, or uri.');
}

function getImageInputBase64(img: Nb3ImageInput): string {
	if (img.base64) return img.base64;
	if (img.bytes) return encodeBase64Bytes(img.bytes);
	throw new AiError('INVALID_ARGUMENT', 'Image input must provide bytes, base64, or uri.');
}

interface PreparedImageBlock {
	readonly mimeType: string;
	readonly data?: string | undefined;
	readonly uri?: string | undefined;
	readonly referenceType?: 'base_image' | 'mask' | undefined;
}

interface InternalCallSpec {
	readonly model: string;
	readonly operation: AiOperationKind;
	readonly prompt?: string | undefined;
	readonly images: readonly {
		readonly input: Nb3ImageInput;
		readonly referenceType?: 'base_image' | 'mask' | undefined;
	}[];
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	readonly resolution?: GeminiImageResolution | undefined;
	readonly omitImageSize?: boolean | undefined;
	readonly background?: Nb3Background | undefined;
	readonly mimeType?: Nb3OutputMimeType | undefined;
	readonly thinkingLevel?: Nb3ThinkingLevel | undefined;
	readonly thinkingSummaries?: 'auto' | 'none' | undefined;
	readonly personGeneration?: Nb3PersonGeneration | undefined;
	readonly grounding?: Nb3GroundingConfig | undefined;
	readonly task?: 'upscale' | 'svg_layering' | undefined;
	readonly responseModalities?: readonly ('text' | 'image')[] | undefined;
	readonly previousInteractionId?: string | undefined;
	readonly thoughtSignature?: string | undefined;
	readonly store?: boolean | undefined;
	readonly turnIndex?: number | undefined;
	readonly layerNames?: readonly string[] | undefined;
	readonly layerIndex?: number | undefined;
	readonly layerName?: string | undefined;
	readonly assetRole?: AiAssetRole | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((event: AiProgressEvent) => void) | undefined;
}

function mapHttpError(status: number, bodyText: string): AiError {
	let parsedCode: string | undefined;
	let parsedMessage: string | undefined;
	try {
		const json = JSON.parse(bodyText) as { error?: { message?: string; status?: string; code?: string }; code?: string; message?: string };
		parsedMessage = json.error?.message ?? json.message;
		parsedCode = json.error?.status ?? json.error?.code ?? json.code;
	} catch {
		// plain text error body
	}
	const message = parsedMessage || bodyText || `HTTP ${status}`;
	const lower = `${parsedCode ?? ''} ${message}`.toLowerCase();

	if (status === 401 || status === 403) {
		return new AiError('AUTH_ERROR', message, { status, retryable: false });
	}
	if (status === 429) {
		return new AiError('RATE_LIMITED', message, { status, retryable: true });
	}
	if (status === 408 || status === 504 || status === 524) {
		return new AiError('TIMEOUT', message, { status, retryable: true });
	}
	if (
		lower.includes('safety') ||
		lower.includes('jailbreak') ||
		lower.includes('prohibited_content') ||
		lower.includes('blocklist')
	) {
		return new AiError('SAFETY_BLOCKED', message, { status, retryable: false });
	}
	if (status === 400) {
		return new AiError('INVALID_ARGUMENT', message, { status, retryable: false });
	}
	return new AiError('PROVIDER_ERROR', message, { status, retryable: status >= 500 });
}

interface ParsedSseEvent {
	readonly event?: string | undefined;
	readonly data: string;
}

async function readSseStream(
	body: ReadableStream<Uint8Array>,
	onEvent: (evt: ParsedSseEvent) => void
): Promise<void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';

	const flushBlock = (block: string) => {
		const trimmed = block.trim();
		if (!trimmed) return;
		let eventName: string | undefined;
		const dataLines: string[] = [];
		for (const rawLine of block.split(/\r?\n/)) {
			if (rawLine.startsWith(':')) continue;
			if (rawLine.startsWith('event:')) {
				eventName = rawLine.slice(6).trim();
			} else if (rawLine.startsWith('data:')) {
				dataLines.push(rawLine.slice(5).trimStart());
			}
		}
		if (dataLines.length > 0) {
			onEvent({ event: eventName, data: dataLines.join('\n') });
		}
	};

	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let sepIdx: number;
			while ((sepIdx = buffer.search(/\r?\n\r?\n/)) !== -1) {
				const block = buffer.slice(0, sepIdx);
				const match = /\r?\n\r?\n/.exec(buffer.slice(sepIdx));
				buffer = buffer.slice(sepIdx + (match?.[0].length ?? 2));
				flushBlock(block);
			}
		}
		buffer += decoder.decode();
		if (buffer.trim()) {
			flushBlock(buffer);
		}
	} finally {
		reader.releaseLock();
	}
}

function buildMultipartUploadBody(
	mimeType: string,
	bytes: Uint8Array,
	displayName: string
): { readonly body: Uint8Array; readonly contentType: string } {
	const boundary = '----CanvasForgeNb3UploadBoundary7MA4YWxkTrZu0gW';
	const metaHeader =
		`--${boundary}\r\n` +
		'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
		`${JSON.stringify({ file: { display_name: displayName, mime_type: mimeType } })}\r\n` +
		`--${boundary}\r\n` +
		`Content-Type: ${mimeType}\r\n\r\n`;
	const footer = `\r\n--${boundary}--\r\n`;
	const headBytes = textEncoder.encode(metaHeader);
	const footBytes = textEncoder.encode(footer);
	const body = new Uint8Array(headBytes.byteLength + bytes.byteLength + footBytes.byteLength);
	body.set(headBytes, 0);
	body.set(bytes, headBytes.byteLength);
	body.set(footBytes, headBytes.byteLength + bytes.byteLength);
	return { body, contentType: `multipart/related; boundary=${boundary}` };
}

function buildProvenance(
	model: string,
	spec: InternalCallSpec,
	extra: {
		readonly interactionId?: string | undefined;
		readonly thoughtSignature?: string | undefined;
		readonly layerIndex?: number | undefined;
		readonly layerName?: string | undefined;
		readonly estimatedMicroUsd: number;
		readonly createdAt?: string | undefined;
	}
): AiGenerationProvenance {
	return {
		provider: 'nano-banana-3',
		model,
		operation: spec.operation,
		...(spec.prompt !== undefined ? { prompt: spec.prompt } : {}),
		...(spec.resolution !== undefined ? { resolution: spec.resolution } : {}),
		...(spec.aspectRatio !== undefined ? { aspectRatio: spec.aspectRatio } : {}),
		...(extra.interactionId !== undefined ? { interactionId: extra.interactionId } : {}),
		...(extra.thoughtSignature !== undefined ? { thoughtSignature: extra.thoughtSignature } : {}),
		...(spec.turnIndex !== undefined ? { turnIndex: spec.turnIndex } : {}),
		...(extra.layerIndex !== undefined ? { layerIndex: extra.layerIndex } : {}),
		...(extra.layerName !== undefined ? { layerName: extra.layerName } : {}),
		...(extra.createdAt !== undefined ? { createdAt: extra.createdAt } : {}),
		estimatedMicroUsd: extra.estimatedMicroUsd,
		synthId: true,
		c2pa: true
	};
}

interface RawInteractionStep {
	readonly type?: string;
	readonly signature?: string;
	readonly summary?: readonly { readonly type?: string; readonly text?: string }[];
	readonly content?: readonly {
		readonly type?: string;
		readonly text?: string;
		readonly mime_type?: string;
		readonly data?: string;
		readonly uri?: string;
		readonly annotations?: readonly {
			readonly type?: string;
			readonly url?: string;
			readonly uri?: string;
			readonly title?: string;
			readonly start_index?: number;
			readonly end_index?: number;
		}[];
	}[];
	readonly google_search_result?: {
		readonly search_suggestions?: string;
	};
}

interface RawInteractionResponse {
	readonly id?: string;
	readonly status?: string;
	readonly steps?: readonly RawInteractionStep[];
	readonly outputs?: readonly {
		readonly type?: string;
		readonly text?: string;
		readonly mime_type?: string;
		readonly data?: string;
		readonly uri?: string;
		readonly annotations?: readonly {
			readonly type?: string;
			readonly url?: string;
			readonly uri?: string;
			readonly title?: string;
			readonly start_index?: number;
			readonly end_index?: number;
		}[];
	}[];
	readonly usage?: {
		readonly total_input_tokens?: number;
		readonly total_output_tokens?: number;
		readonly total_thought_tokens?: number;
		readonly total_tokens?: number;
	};
	readonly errors?: readonly { readonly code?: string; readonly message?: string }[];
}

function parseInteractionsResponse(
	raw: RawInteractionResponse,
	model: string,
	spec: InternalCallSpec,
	createdAt?: string
): AiOperationResult {
	if (raw.status === 'failed' && raw.errors?.length) {
		const err = raw.errors[0]!;
		const isSafety = err.code === 'safety' || err.code === 'jailbreak' || err.code === 'prohibited_content' || err.code === 'blocklist';
		throw new AiError(isSafety ? 'SAFETY_BLOCKED' : 'PROVIDER_ERROR', err.message ?? 'Interaction failed.', {
			details: { errors: raw.errors }
		});
	}

	const expectedDims =
		spec.aspectRatio && spec.resolution ? getGeminiImageDimensions(spec.aspectRatio, spec.resolution) : undefined;

	const textParts: string[] = [];
	const thoughtSummaries: string[] = [];
	const citations: Nb3GroundingCitation[] = [];
	let searchSuggestionsHtml: string | undefined;
	const rawImages: { readonly mimeType: string; readonly bytes: Uint8Array; readonly svgText?: string | undefined }[] = [];

	const collectContent = (
		blocks: readonly {
			readonly type?: string;
			readonly text?: string;
			readonly mime_type?: string;
			readonly data?: string;
			readonly annotations?: readonly {
				readonly type?: string;
				readonly url?: string;
				readonly uri?: string;
				readonly title?: string;
				readonly start_index?: number;
				readonly end_index?: number;
			}[];
		}[]
	) => {
		for (const block of blocks) {
			if (block.type === 'text' && typeof block.text === 'string') {
				textParts.push(block.text);
			}
			if (block.annotations) {
				for (const ann of block.annotations) {
					if (ann.type === 'url_citation' && (ann.url || ann.uri)) {
						citations.push({
							uri: ann.url ?? ann.uri!,
							...(ann.title !== undefined ? { title: ann.title } : {}),
							...(ann.start_index !== undefined ? { startIndex: ann.start_index } : {}),
							...(ann.end_index !== undefined ? { endIndex: ann.end_index } : {})
						});
					}
				}
			}
			if (block.type === 'image' && block.data) {
				const mimeType = block.mime_type ?? 'image/png';
				const bytes = decodeBase64Bytes(block.data);
				const svgText = mimeType === 'image/svg+xml' ? textDecoder.decode(bytes) : undefined;
				rawImages.push({ mimeType, bytes, svgText });
			}
		}
	};

	if (raw.steps) {
		for (const step of raw.steps) {
			if (step.type === 'thought') {
				if (step.summary) {
					for (const item of step.summary) {
						if (item.type === 'text' && item.text) thoughtSummaries.push(item.text);
					}
				}
				continue;
			}
			if (step.google_search_result?.search_suggestions) {
				searchSuggestionsHtml = step.google_search_result.search_suggestions;
			}
			if (step.content) {
				collectContent(step.content);
			}
		}
	} else if (raw.outputs) {
		collectContent(raw.outputs);
	}

	const estimatedMicroUsd = isGeminiImageModelId(model)
		? estimateGeminiImageMicroUsd(model, {
				operation: spec.operation,
				resolution: spec.resolution ?? '1K',
				thinkingLevel: spec.thinkingLevel ?? 'medium',
				imageCount: spec.operation === 'svg_layering' ? undefined : Math.max(1, rawImages.length),
				inputImageCount: spec.images.length
			})
		: estimateNanoBanana3MicroUsd({
				operation: spec.operation,
				resolution: (spec.resolution === '512' ? '1K' : spec.resolution) ?? '1K',
				thinkingLevel: spec.thinkingLevel ?? 'medium',
				imageCount: spec.operation === 'svg_layering' ? undefined : Math.max(1, rawImages.length),
				inputImageCount: spec.images.length
			});

	const assets: AiGeneratedAsset[] = rawImages.map((img, idx) => {
		const isSvg = img.mimeType === 'image/svg+xml';
		const role: AiAssetRole =
			spec.operation === 'svg_layering'
				? isSvg
					? 'svg'
					: 'preview'
				: spec.assetRole ?? (spec.operation === 'decompose_layers' ? 'layer' : 'image');
		const layerIndex =
			spec.operation === 'decompose_layers'
				? idx
				: spec.operation === 'edit_layer'
					? spec.layerIndex
					: undefined;
		const layerName =
			spec.operation === 'decompose_layers'
				? spec.layerNames?.[idx] ?? `Layer ${idx}`
				: spec.layerName;

		return {
			mimeType: img.mimeType,
			bytes: img.bytes,
			...(expectedDims ? { width: expectedDims.width, height: expectedDims.height } : {}),
			...(img.svgText !== undefined ? { svgText: img.svgText } : {}),
			...(layerName !== undefined ? { label: layerName } : {}),
			role,
			...(layerIndex !== undefined ? { layerIndex } : {}),
			provenance: buildProvenance(model, spec, {
				interactionId: raw.id,
				layerIndex,
				layerName,
				estimatedMicroUsd,
				createdAt
			})
		};
	});

	const grounding: Nb3GroundingResult | undefined =
		citations.length > 0 || searchSuggestionsHtml !== undefined
			? {
					citations,
					...(searchSuggestionsHtml !== undefined ? { searchSuggestionsHtml } : {})
				}
			: undefined;

	const usage: AiTokenUsage | undefined = raw.usage
		? {
				inputTokens: raw.usage.total_input_tokens,
				outputTokens: raw.usage.total_output_tokens,
				thinkingTokens: raw.usage.total_thought_tokens,
				totalTokens: raw.usage.total_tokens
			}
		: undefined;

	return {
		assets,
		...(raw.id !== undefined ? { interactionId: raw.id } : {}),
		...(textParts.length > 0 ? { text: textParts.join('\n') } : {}),
		...(thoughtSummaries.length > 0 ? { thoughtSummary: thoughtSummaries.join('\n') } : {}),
		...(grounding !== undefined ? { grounding } : {}),
		...(usage !== undefined ? { usage } : {}),
		estimatedMicroUsd
	};
}

interface RawGenerateContentResponse {
	readonly candidates?: readonly {
		readonly content?: {
			readonly parts?: readonly {
				readonly text?: string;
				readonly thought?: boolean;
				readonly thoughtSignature?: string;
				readonly inlineData?: {
					readonly mimeType?: string;
					readonly data?: string;
				};
			}[];
		};
		readonly groundingMetadata?: {
			readonly searchEntryPoint?: { readonly renderedContent?: string };
			readonly groundingChunks?: readonly {
				readonly web?: { readonly uri?: string; readonly title?: string };
			}[];
		};
	}[];
	readonly usageMetadata?: {
		readonly promptTokenCount?: number;
		readonly candidatesTokenCount?: number;
		readonly thoughtsTokenCount?: number;
		readonly totalTokenCount?: number;
	};
}

function parseGenerateContentResponse(
	raw: RawGenerateContentResponse,
	model: string,
	spec: InternalCallSpec,
	createdAt?: string
): AiOperationResult {
	const candidate = raw.candidates?.[0];
	const parts = candidate?.content?.parts ?? [];
	const expectedDims =
		spec.aspectRatio && spec.resolution ? getGeminiImageDimensions(spec.aspectRatio, spec.resolution) : undefined;

	const textParts: string[] = [];
	const thoughtSummaries: string[] = [];
	let topSignature: string | undefined;
	const rawImages: {
		readonly mimeType: string;
		readonly bytes: Uint8Array;
		readonly svgText?: string | undefined;
		readonly thoughtSignature?: string | undefined;
	}[] = [];

	for (const part of parts) {
		if (part.thought === true) {
			if (part.text) thoughtSummaries.push(part.text);
			continue;
		}
		if (part.thoughtSignature && !topSignature) {
			topSignature = part.thoughtSignature;
		}
		if (typeof part.text === 'string') {
			textParts.push(part.text);
		}
		if (part.inlineData?.data) {
			const mimeType = part.inlineData.mimeType ?? 'image/png';
			const bytes = decodeBase64Bytes(part.inlineData.data);
			const svgText = mimeType === 'image/svg+xml' ? textDecoder.decode(bytes) : undefined;
			rawImages.push({
				mimeType,
				bytes,
				svgText,
				thoughtSignature: part.thoughtSignature
			});
		}
	}

	const estimatedMicroUsd = isGeminiImageModelId(model)
		? estimateGeminiImageMicroUsd(model, {
				operation: spec.operation,
				resolution: spec.resolution ?? '1K',
				thinkingLevel: spec.thinkingLevel ?? 'medium',
				imageCount: spec.operation === 'svg_layering' ? undefined : Math.max(1, rawImages.length),
				inputImageCount: spec.images.length
			})
		: estimateNanoBanana3MicroUsd({
				operation: spec.operation,
				resolution: (spec.resolution === '512' ? '1K' : spec.resolution) ?? '1K',
				thinkingLevel: spec.thinkingLevel ?? 'medium',
				imageCount: spec.operation === 'svg_layering' ? undefined : Math.max(1, rawImages.length),
				inputImageCount: spec.images.length
			});

	const assets: AiGeneratedAsset[] = rawImages.map((img, idx) => {
		const isSvg = img.mimeType === 'image/svg+xml';
		const role: AiAssetRole =
			spec.operation === 'svg_layering'
				? isSvg
					? 'svg'
					: 'preview'
				: spec.assetRole ?? (spec.operation === 'decompose_layers' ? 'layer' : 'image');
		const layerIndex =
			spec.operation === 'decompose_layers'
				? idx
				: spec.operation === 'edit_layer'
					? spec.layerIndex
					: undefined;
		const layerName =
			spec.operation === 'decompose_layers'
				? spec.layerNames?.[idx] ?? `Layer ${idx}`
				: spec.layerName;

		return {
			mimeType: img.mimeType,
			bytes: img.bytes,
			...(expectedDims ? { width: expectedDims.width, height: expectedDims.height } : {}),
			...(img.svgText !== undefined ? { svgText: img.svgText } : {}),
			...(layerName !== undefined ? { label: layerName } : {}),
			role,
			...(layerIndex !== undefined ? { layerIndex } : {}),
			...(img.thoughtSignature !== undefined ? { thoughtSignature: img.thoughtSignature } : {}),
			provenance: buildProvenance(model, spec, {
				thoughtSignature: img.thoughtSignature ?? topSignature,
				layerIndex,
				layerName,
				estimatedMicroUsd,
				createdAt
			})
		};
	});

	const citations: Nb3GroundingCitation[] = [];
	for (const chunk of candidate?.groundingMetadata?.groundingChunks ?? []) {
		if (chunk.web?.uri) {
			citations.push({
				uri: chunk.web.uri,
				...(chunk.web.title !== undefined ? { title: chunk.web.title } : {})
			});
		}
	}
	const searchSuggestionsHtml = candidate?.groundingMetadata?.searchEntryPoint?.renderedContent;
	const grounding: Nb3GroundingResult | undefined =
		citations.length > 0 || searchSuggestionsHtml !== undefined
			? {
					citations,
					...(searchSuggestionsHtml !== undefined ? { searchSuggestionsHtml } : {})
				}
			: undefined;

	const usage: AiTokenUsage | undefined = raw.usageMetadata
		? {
				inputTokens: raw.usageMetadata.promptTokenCount,
				outputTokens: raw.usageMetadata.candidatesTokenCount,
				thinkingTokens: raw.usageMetadata.thoughtsTokenCount,
				totalTokens: raw.usageMetadata.totalTokenCount
			}
		: undefined;

	return {
		assets,
		...(topSignature !== undefined ? { thoughtSignature: topSignature } : {}),
		...(textParts.length > 0 ? { text: textParts.join('\n') } : {}),
		...(thoughtSummaries.length > 0 ? { thoughtSummary: thoughtSummaries.join('\n') } : {}),
		...(grounding !== undefined ? { grounding } : {}),
		...(usage !== undefined ? { usage } : {}),
		estimatedMicroUsd
	};
}

/**
 * Create a native Google Nano Banana 3 (`gemini-nano-banana-3`) {@link ImageGenerationProvider}.
 *
 * Supports:
 * - `transport: 'direct'`: calls Gemini Developer API `v1beta/interactions` (with `Api-Revision: 2026-05-20`,
 *   SSE streaming, automatic Gemini Files API upload above 15 MB, and optional `generateContent` fallback).
 * - `transport: 'proxy'`: calls a server-side proxy endpoint (JSON or SSE + binary asset URL fetching)
 *   so browser apps never expose API keys.
 */
export function createNanoBanana3Provider(options: NanoBanana3ProviderOptions): ImageGenerationProvider {
	const model = options.model ?? NB3_MODEL_ID;
	const fetchImpl = options.fetch ?? globalThis.fetch;
	if (typeof fetchImpl !== 'function') {
		throw new AiError('INVALID_ARGUMENT', 'No fetch implementation available in this environment.');
	}

	async function uploadToFilesApi(
		direct: NanoBanana3DirectOptions,
		img: Nb3ImageInput,
		index: number,
		signal?: AbortSignal
	): Promise<string> {
		const baseUrl = (direct.baseUrl ?? NB3_DEFAULT_BASE_URL).replace(/\/+$/, '');
		const bytes = getImageInputBytes(img);
		const { body, contentType } = buildMultipartUploadBody(
			img.mimeType,
			bytes,
			img.label ?? `nb3-input-${index}`
		);
		const response = await fetchImpl(`${baseUrl}/upload/v1beta/files?uploadType=multipart`, {
			method: 'POST',
			headers: {
				'x-goog-api-key': direct.apiKey,
				'Content-Type': contentType
			},
			body: body as unknown as BodyInit,
			signal
		});
		if (!response.ok) {
			throw mapHttpError(response.status, await response.text());
		}
		const payload = (await response.json()) as { file?: { uri?: string }; uri?: string };
		const uri = payload.file?.uri ?? payload.uri;
		if (!uri) {
			throw new AiError('INVALID_RESPONSE', 'Gemini Files API upload response did not include a file URI.');
		}
		return uri;
	}

	async function prepareDirectImages(
		direct: NanoBanana3DirectOptions,
		spec: InternalCallSpec
	): Promise<readonly PreparedImageBlock[]> {
		const threshold = direct.inlineUploadThresholdBytes ?? NB3_INLINE_UPLOAD_THRESHOLD_BYTES;
		let totalInlineBytes = 0;
		for (const item of spec.images) {
			if (!item.input.uri) {
				totalInlineBytes += estimateImageInputBytes(item.input);
			}
		}

		const shouldUpload = totalInlineBytes > threshold;
		if (shouldUpload) {
			spec.onProgress?.({
				stage: 'uploading',
				message: `Uploading large media payload (${Math.round(totalInlineBytes / (1024 * 1024))} MB) via Gemini Files API...`
			});
		}

		const prepared: PreparedImageBlock[] = [];
		for (let i = 0; i < spec.images.length; i++) {
			const item = spec.images[i]!;
			if (item.input.uri) {
				prepared.push({
					mimeType: item.input.mimeType,
					uri: item.input.uri,
					referenceType: item.referenceType
				});
			} else if (shouldUpload) {
				const uri = await uploadToFilesApi(direct, item.input, i, spec.signal);
				prepared.push({
					mimeType: item.input.mimeType,
					uri,
					referenceType: item.referenceType
				});
			} else {
				prepared.push({
					mimeType: item.input.mimeType,
					data: getImageInputBase64(item.input),
					referenceType: item.referenceType
				});
			}
		}
		return prepared;
	}

	async function executeDirectInteractions(
		direct: NanoBanana3DirectOptions,
		spec: InternalCallSpec
	): Promise<AiOperationResult> {
		const baseUrl = (direct.baseUrl ?? NB3_DEFAULT_BASE_URL).replace(/\/+$/, '');
		const apiRevision = direct.apiRevision ?? NB3_API_REVISION;
		const preparedImages = await prepareDirectImages(direct, spec);

		const inputBlocks: Record<string, unknown>[] = [];
		for (const img of preparedImages) {
			const block: Record<string, unknown> = {
				type: 'image',
				mime_type: img.mimeType,
				...(img.uri ? { uri: img.uri } : { data: img.data })
			};
			if (img.referenceType) {
				block.annotations = [{ type: 'image_metadata', reference_type: img.referenceType }];
			}
			inputBlocks.push(block);
		}
		if (spec.prompt !== undefined && spec.task !== 'upscale') {
			inputBlocks.push({ type: 'text', text: spec.prompt });
		}

		const responseFormat: Record<string, unknown> = { type: 'image' };
		if (spec.aspectRatio && spec.task !== 'upscale') {
			responseFormat.aspect_ratio = spec.aspectRatio;
		}
		if (spec.resolution && !spec.omitImageSize) {
			responseFormat.image_size = spec.resolution;
		}
		if (spec.background && spec.task !== 'upscale' && spec.task !== 'svg_layering') {
			responseFormat.background = spec.background;
		}
		if (spec.mimeType && spec.task !== 'svg_layering') {
			responseFormat.mime_type = spec.mimeType;
		}

		const generationConfig: Record<string, unknown> = {};
		if (spec.task !== 'upscale') {
			if (spec.thinkingLevel) generationConfig.thinking_level = spec.thinkingLevel;
			if (spec.thinkingSummaries) generationConfig.thinking_summaries = spec.thinkingSummaries;
		}
		const imageConfig: Record<string, unknown> = {};
		if (spec.task) imageConfig.task = spec.task;
		if (spec.personGeneration && spec.task !== 'upscale') {
			imageConfig.person_generation = spec.personGeneration;
		}
		if (Object.keys(imageConfig).length > 0) {
			generationConfig.image_config = imageConfig;
		}

		const body: Record<string, unknown> = {
			model: spec.model,
			input:
				inputBlocks.length === 1 && inputBlocks[0]?.type === 'text'
					? (inputBlocks[0].text as string)
					: inputBlocks,
			response_format: responseFormat
		};

		if (spec.responseModalities && spec.responseModalities.length > 0) {
			body.response_modalities = [...spec.responseModalities];
		}
		if (Object.keys(generationConfig).length > 0) {
			body.generation_config = generationConfig;
		}
		if (spec.previousInteractionId && spec.task !== 'svg_layering' && spec.task !== 'upscale') {
			body.previous_interaction_id = spec.previousInteractionId;
		}
		if (spec.store !== undefined) {
			body.store = spec.store;
		}
		if (spec.grounding && spec.task !== 'svg_layering' && spec.task !== 'upscale') {
			const searchTypes: string[] = [];
			if (spec.grounding.webSearch) searchTypes.push('web_search');
			if (spec.grounding.imageSearch) searchTypes.push('image_search');
			if (searchTypes.length > 0) {
				body.tools = [{ type: 'google_search', search_types: searchTypes }];
			}
		}
		if (direct.stream) {
			body.stream = true;
		}

		spec.onProgress?.({ stage: 'generating', message: `Calling ${spec.model} via Interactions API...` });

		let response: Response;
		try {
			response = await fetchImpl(`${baseUrl}/v1beta/interactions`, {
				method: 'POST',
				headers: {
					'x-goog-api-key': direct.apiKey,
					'Content-Type': 'application/json',
					'Api-Revision': apiRevision
				},
				body: JSON.stringify(body),
				signal: spec.signal
			});
		} catch (cause) {
			if (spec.signal?.aborted) {
				throw new AiError('ABORTED', 'AI request was aborted.', { cause });
			}
			throw new AiError('NETWORK_ERROR', cause instanceof Error ? cause.message : 'Network error.', {
				retryable: true,
				cause
			});
		}

		if (!response.ok) {
			throw mapHttpError(response.status, await response.text());
		}

		const contentType = response.headers.get('content-type') ?? '';
		const createdAt = options.now?.();

		if (contentType.includes('text/event-stream') && response.body) {
			let finalInteraction: RawInteractionResponse | undefined;
			const streamedSteps: RawInteractionStep[] = [];
			let streamedId: string | undefined;

			await readSseStream(response.body, (evt) => {
				if (evt.data === '[DONE]') return;
				let parsed: Record<string, unknown>;
				try {
					parsed = JSON.parse(evt.data) as Record<string, unknown>;
				} catch {
					return;
				}
				const evtType = evt.event ?? (typeof parsed.event_type === 'string' ? parsed.event_type : undefined);
				if (typeof parsed.id === 'string') streamedId = parsed.id;
				if (parsed.interaction && typeof parsed.interaction === 'object') {
					const interaction = parsed.interaction as RawInteractionResponse;
					if (interaction.id) streamedId = interaction.id;
					if (evtType === 'interaction.complete' || evtType === 'interaction.completed' || interaction.status === 'completed') {
						finalInteraction = interaction;
					} else if (interaction.status === 'in_progress') {
						spec.onProgress?.({ stage: 'thinking', message: 'Model processing...' });
					}
					return;
				}
				if (evtType === 'content.delta' && parsed.delta && typeof parsed.delta === 'object') {
					const delta = parsed.delta as { type?: string; text?: string; mime_type?: string; data?: string };
					if (delta.type === 'thought_summary' && delta.text) {
						spec.onProgress?.({ stage: 'thinking', thoughtSummary: delta.text });
					} else if (delta.type === 'image' && delta.data) {
						streamedSteps.push({ type: 'model_output', content: [delta] });
					} else if (delta.type === 'text' && delta.text) {
						streamedSteps.push({ type: 'model_output', content: [delta] });
					}
					return;
				}
				if (parsed.steps || parsed.outputs) {
					finalInteraction = parsed as unknown as RawInteractionResponse;
				}
			});

			const interactionToParse: RawInteractionResponse =
				finalInteraction ?? { id: streamedId, status: 'completed', steps: streamedSteps };
			const result = parseInteractionsResponse(interactionToParse, spec.model, spec, createdAt);
			spec.onProgress?.({ stage: 'completed', progress: 1 });
			return result;
		}

		const json = (await response.json()) as RawInteractionResponse;
		const result = parseInteractionsResponse(json, spec.model, spec, createdAt);
		spec.onProgress?.({ stage: 'completed', progress: 1 });
		return result;
	}

	async function executeDirectGenerateContent(
		direct: NanoBanana3DirectOptions,
		spec: InternalCallSpec
	): Promise<AiOperationResult> {
		const baseUrl = (direct.baseUrl ?? NB3_DEFAULT_BASE_URL).replace(/\/+$/, '');
		const preparedImages = await prepareDirectImages(direct, spec);

		const parts: Record<string, unknown>[] = [];
		for (let i = 0; i < preparedImages.length; i++) {
			const img = preparedImages[i]!;
			const part: Record<string, unknown> = img.uri
				? { fileData: { mimeType: img.mimeType, fileUri: img.uri } }
				: { inlineData: { mimeType: img.mimeType, data: img.data } };
			if (img.referenceType) {
				part.imageMetadata = {
					referenceType: img.referenceType === 'base_image' ? 'BASE_IMAGE' : 'MASK'
				};
			}
			if (i === 0 && spec.thoughtSignature) {
				part.thoughtSignature = spec.thoughtSignature;
			}
			parts.push(part);
		}
		if (spec.prompt !== undefined && spec.task !== 'upscale') {
			const textPart: Record<string, unknown> = { text: spec.prompt };
			if (preparedImages.length === 0 && spec.thoughtSignature) {
				textPart.thoughtSignature = spec.thoughtSignature;
			}
			parts.push(textPart);
		}

		const imageConfig: Record<string, unknown> = {};
		if (spec.aspectRatio && spec.task !== 'upscale') imageConfig.aspectRatio = spec.aspectRatio;
		if (spec.resolution && !spec.omitImageSize) imageConfig.imageSize = spec.resolution;
		if (spec.background && spec.task !== 'upscale' && spec.task !== 'svg_layering') {
			imageConfig.background = spec.background.toUpperCase();
		}
		if (spec.task) {
			imageConfig.task = spec.task.toUpperCase();
		}
		if (spec.personGeneration && spec.task !== 'upscale') {
			imageConfig.personGeneration = spec.personGeneration.toUpperCase();
		}

		const generationConfig: Record<string, unknown> = {
			responseModalities: (spec.responseModalities ?? ['text', 'image']).map((m) => m.toUpperCase())
		};
		if (Object.keys(imageConfig).length > 0) {
			generationConfig.imageConfig = imageConfig;
		}
		if (spec.task !== 'upscale' && (spec.thinkingLevel || spec.thinkingSummaries)) {
			generationConfig.thinkingConfig = {
				...(spec.thinkingLevel ? { thinkingLevel: spec.thinkingLevel.toUpperCase() } : {}),
				...(spec.thinkingSummaries ? { includeThoughts: spec.thinkingSummaries === 'auto' } : {})
			};
		}

		const body: Record<string, unknown> = {
			contents: [{ role: 'user', parts }],
			generationConfig
		};
		if (spec.grounding && spec.task !== 'svg_layering' && spec.task !== 'upscale') {
			const searchTypes: string[] = [];
			if (spec.grounding.webSearch) searchTypes.push('web_search');
			if (spec.grounding.imageSearch) searchTypes.push('image_search');
			if (searchTypes.length > 0) {
				body.tools = [{ googleSearch: { searchTypes } }];
			}
		}

		spec.onProgress?.({ stage: 'generating', message: `Calling ${spec.model} via v1beta generateContent...` });

		let response: Response;
		try {
			response = await fetchImpl(`${baseUrl}/v1beta/models/${encodeURIComponent(spec.model)}:generateContent`, {
				method: 'POST',
				headers: {
					'x-goog-api-key': direct.apiKey,
					'Content-Type': 'application/json'
				},
				body: JSON.stringify(body),
				signal: spec.signal
			});
		} catch (cause) {
			if (spec.signal?.aborted) {
				throw new AiError('ABORTED', 'AI request was aborted.', { cause });
			}
			throw new AiError('NETWORK_ERROR', cause instanceof Error ? cause.message : 'Network error.', {
				retryable: true,
				cause
			});
		}

		if (!response.ok) {
			throw mapHttpError(response.status, await response.text());
		}

		const json = (await response.json()) as RawGenerateContentResponse;
		const result = parseGenerateContentResponse(json, spec.model, spec, options.now?.());
		spec.onProgress?.({ stage: 'completed', progress: 1 });
		return result;
	}

	async function executeProxy(
		proxy: NanoBanana3ProxyOptions,
		spec: InternalCallSpec
	): Promise<AiOperationResult> {
		const serializedImages = spec.images.map((item) => ({
			mimeType: item.input.mimeType,
			...(item.input.uri ? { uri: item.input.uri } : { base64: getImageInputBase64(item.input) }),
			...(item.input.width !== undefined ? { width: item.input.width } : {}),
			...(item.input.height !== undefined ? { height: item.input.height } : {}),
			...(item.referenceType !== undefined ? { referenceType: item.referenceType } : {})
		}));

		const payload: Record<string, unknown> = {
			model: spec.model,
			operation: spec.operation,
			...(spec.prompt !== undefined ? { prompt: spec.prompt } : {}),
			images: serializedImages,
			...(spec.aspectRatio !== undefined ? { aspectRatio: spec.aspectRatio } : {}),
			...(spec.resolution !== undefined ? { resolution: spec.resolution } : {}),
			...(spec.background !== undefined ? { background: spec.background } : {}),
			...(spec.mimeType !== undefined ? { mimeType: spec.mimeType } : {}),
			...(spec.thinkingLevel !== undefined ? { thinkingLevel: spec.thinkingLevel } : {}),
			...(spec.thinkingSummaries !== undefined ? { thinkingSummaries: spec.thinkingSummaries } : {}),
			...(spec.personGeneration !== undefined ? { personGeneration: spec.personGeneration } : {}),
			...(spec.grounding !== undefined ? { grounding: spec.grounding } : {}),
			...(spec.task !== undefined ? { task: spec.task } : {}),
			...(spec.previousInteractionId !== undefined ? { previousInteractionId: spec.previousInteractionId } : {}),
			...(spec.thoughtSignature !== undefined ? { thoughtSignature: spec.thoughtSignature } : {}),
			...(spec.store !== undefined ? { store: spec.store } : {}),
			...(spec.layerNames !== undefined ? { layerNames: spec.layerNames } : {}),
			...(spec.layerIndex !== undefined ? { layerIndex: spec.layerIndex } : {})
		};

		spec.onProgress?.({ stage: 'queued', message: 'Sending request to AI proxy...' });

		let response: Response;
		try {
			response = await fetchImpl(proxy.endpoint, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(proxy.headers ?? {})
				},
				body: JSON.stringify(payload),
				signal: spec.signal
			});
		} catch (cause) {
			if (spec.signal?.aborted) {
				throw new AiError('ABORTED', 'AI proxy request was aborted.', { cause });
			}
			throw new AiError('NETWORK_ERROR', cause instanceof Error ? cause.message : 'Proxy network error.', {
				retryable: true,
				cause
			});
		}

		if (!response.ok) {
			throw mapHttpError(response.status, await response.text());
		}

		interface ProxyAssetDescriptor {
			readonly mimeType: string;
			readonly base64?: string | undefined;
			readonly url?: string | undefined;
			readonly width?: number | undefined;
			readonly height?: number | undefined;
			readonly label?: string | undefined;
			readonly role?: AiAssetRole | undefined;
			readonly layerIndex?: number | undefined;
			readonly thoughtSignature?: string | undefined;
		}

		interface ProxyResultPayload {
			readonly assets?: readonly ProxyAssetDescriptor[] | undefined;
			readonly interactionId?: string | undefined;
			readonly thoughtSignature?: string | undefined;
			readonly text?: string | undefined;
			readonly thoughtSummary?: string | undefined;
			readonly grounding?: Nb3GroundingResult | undefined;
			readonly usage?: AiTokenUsage | undefined;
			readonly estimatedMicroUsd?: number | undefined;
		}

		const materializeAsset = async (desc: ProxyAssetDescriptor, idx: number, meta: {
			readonly interactionId?: string | undefined;
			readonly estimatedMicroUsd: number;
			readonly createdAt?: string | undefined;
		}): Promise<AiGeneratedAsset> => {
			let bytes: Uint8Array;
			if (desc.base64) {
				bytes = decodeBase64Bytes(desc.base64);
			} else if (desc.url) {
				const assetRes = await fetchImpl(desc.url, {
					method: 'GET',
					headers: proxy.headers ? { ...proxy.headers } : undefined,
					signal: spec.signal
				});
				if (!assetRes.ok) {
					throw mapHttpError(assetRes.status, await assetRes.text());
				}
				bytes = new Uint8Array(await assetRes.arrayBuffer());
			} else {
				throw new AiError('INVALID_RESPONSE', 'Proxy asset descriptor must include base64 or url.');
			}

			const isSvg = desc.mimeType === 'image/svg+xml';
			const svgText = isSvg ? textDecoder.decode(bytes) : undefined;
			const role: AiAssetRole =
				desc.role ??
				(spec.operation === 'svg_layering'
					? isSvg
						? 'svg'
						: 'preview'
					: spec.assetRole ?? (spec.operation === 'decompose_layers' ? 'layer' : 'image'));
			const layerIndex =
				desc.layerIndex ??
				(spec.operation === 'decompose_layers'
					? idx
					: spec.operation === 'edit_layer'
						? spec.layerIndex
						: undefined);
			const layerName =
				desc.label ??
				(spec.operation === 'decompose_layers'
					? spec.layerNames?.[idx] ?? `Layer ${idx}`
					: spec.layerName);

			return {
				mimeType: desc.mimeType,
				bytes,
				...(desc.width !== undefined ? { width: desc.width } : {}),
				...(desc.height !== undefined ? { height: desc.height } : {}),
				...(svgText !== undefined ? { svgText } : {}),
				...(layerName !== undefined ? { label: layerName } : {}),
				role,
				...(layerIndex !== undefined ? { layerIndex } : {}),
				...(desc.thoughtSignature !== undefined ? { thoughtSignature: desc.thoughtSignature } : {}),
				provenance: buildProvenance(spec.model, spec, {
					interactionId: meta.interactionId,
					thoughtSignature: desc.thoughtSignature,
					layerIndex,
					layerName,
					estimatedMicroUsd: meta.estimatedMicroUsd,
					createdAt: meta.createdAt
				})
			};
		};

		const contentType = response.headers.get('content-type') ?? '';
		const createdAt = options.now?.();
		let finalPayload: ProxyResultPayload = {};
		const streamedDescriptors: ProxyAssetDescriptor[] = [];

		if (contentType.includes('text/event-stream') && response.body) {
			await readSseStream(response.body, (evt) => {
				if (evt.data === '[DONE]') return;
				let parsed: Record<string, unknown>;
				try {
					parsed = JSON.parse(evt.data) as Record<string, unknown>;
				} catch {
					return;
				}
				const kind = evt.event ?? (typeof parsed.type === 'string' ? parsed.type : undefined);
				if (kind === 'progress') {
					spec.onProgress?.(parsed as unknown as AiProgressEvent);
				} else if (kind === 'asset') {
					streamedDescriptors.push(parsed as unknown as ProxyAssetDescriptor);
				} else if (kind === 'error') {
					const code = typeof parsed.code === 'string' ? parsed.code : 'PROVIDER_ERROR';
					const message = typeof parsed.message === 'string' ? parsed.message : 'Proxy stream error.';
					throw new AiError(code as AiError['code'], message);
				} else if (kind === 'result' || kind === 'done' || parsed.assets) {
					finalPayload = parsed as unknown as ProxyResultPayload;
				}
			});
		} else {
			finalPayload = (await response.json()) as ProxyResultPayload;
		}

		const descriptors = finalPayload.assets?.length ? finalPayload.assets : streamedDescriptors;
		const estimatedMicroUsd =
			finalPayload.estimatedMicroUsd ??
			(isGeminiImageModelId(spec.model)
				? estimateGeminiImageMicroUsd(spec.model, {
						operation: spec.operation,
						resolution: spec.resolution ?? '1K',
						thinkingLevel: spec.thinkingLevel ?? 'medium',
						imageCount: spec.operation === 'svg_layering' ? undefined : Math.max(1, descriptors.length),
						inputImageCount: spec.images.length
					})
				: estimateNanoBanana3MicroUsd({
						operation: spec.operation,
						resolution: (spec.resolution === '512' ? '1K' : spec.resolution) ?? '1K',
						thinkingLevel: spec.thinkingLevel ?? 'medium',
						imageCount: spec.operation === 'svg_layering' ? undefined : Math.max(1, descriptors.length),
						inputImageCount: spec.images.length
					}));

		spec.onProgress?.({ stage: 'decoding', message: `Loading ${descriptors.length} asset(s)...` });
		const assets: AiGeneratedAsset[] = [];
		for (let i = 0; i < descriptors.length; i++) {
			assets.push(
				await materializeAsset(descriptors[i]!, i, {
					interactionId: finalPayload.interactionId,
					estimatedMicroUsd,
					createdAt
				})
			);
		}

		spec.onProgress?.({ stage: 'completed', progress: 1 });
		return {
			assets,
			...(finalPayload.interactionId !== undefined ? { interactionId: finalPayload.interactionId } : {}),
			...(finalPayload.thoughtSignature !== undefined ? { thoughtSignature: finalPayload.thoughtSignature } : {}),
			...(finalPayload.text !== undefined ? { text: finalPayload.text } : {}),
			...(finalPayload.thoughtSummary !== undefined ? { thoughtSummary: finalPayload.thoughtSummary } : {}),
			...(finalPayload.grounding !== undefined ? { grounding: finalPayload.grounding } : {}),
			...(finalPayload.usage !== undefined ? { usage: finalPayload.usage } : {}),
			estimatedMicroUsd
		};
	}

	async function executeProxyCompare(
		proxy: NanoBanana3ProxyOptions,
		request: AiCompareRequest
	): Promise<AiCompareResult> {
		const refs = mergeReferences(request.references, request.stylePreset?.referenceImages);
		const prompt = composeStyledPrompt(request.prompt, {
			stylePreset: request.stylePreset,
			palette: request.palette
		});
		const serializedImage = request.image
			? {
					mimeType: request.image.mimeType,
					...(request.image.uri ? { uri: request.image.uri } : { base64: getImageInputBase64(request.image) }),
					...(request.image.width !== undefined ? { width: request.image.width } : {}),
					...(request.image.height !== undefined ? { height: request.image.height } : {})
				}
			: undefined;
		const serializedReferences = refs.map((ref) => ({
			role: ref.role,
			mimeType: ref.mimeType,
			...(ref.uri ? { uri: ref.uri } : { base64: getImageInputBase64(ref) }),
			...(ref.width !== undefined ? { width: ref.width } : {}),
			...(ref.height !== undefined ? { height: ref.height } : {})
		}));

		const payload: Record<string, unknown> = {
			operation: 'compare',
			models: [...request.models],
			prompt,
			...(serializedImage !== undefined ? { image: serializedImage } : {}),
			...(serializedReferences.length > 0 ? { references: serializedReferences } : {}),
			...(request.aspectRatio !== undefined ? { aspectRatio: request.aspectRatio } : {}),
			...(request.resolution !== undefined ? { resolution: request.resolution } : {}),
			...(request.background !== undefined ? { background: request.background } : {}),
			...(request.mimeType !== undefined ? { mimeType: request.mimeType } : {}),
			...(request.thinkingLevel !== undefined ? { thinkingLevel: request.thinkingLevel } : {}),
			...(request.thinkingSummaries !== undefined ? { thinkingSummaries: request.thinkingSummaries } : {}),
			...(request.personGeneration !== undefined ? { personGeneration: request.personGeneration } : {}),
			...(request.grounding !== undefined ? { grounding: request.grounding } : {}),
			...(request.concurrency !== undefined ? { concurrency: request.concurrency } : {})
		};

		request.onProgress?.({ stage: 'queued', message: 'Sending compare request to AI proxy...' });

		let response: Response;
		try {
			response = await fetchImpl(proxy.endpoint, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(proxy.headers ?? {})
				},
				body: JSON.stringify(payload),
				signal: request.signal
			});
		} catch (cause) {
			if (request.signal?.aborted) {
				throw new AiError('ABORTED', 'AI proxy compare request was aborted.', { cause });
			}
			throw new AiError('NETWORK_ERROR', cause instanceof Error ? cause.message : 'Proxy network error.', {
				retryable: true,
				cause
			});
		}

		if (!response.ok) {
			throw mapHttpError(response.status, await response.text());
		}

		interface ProxyCompareAssetDescriptor {
			readonly mimeType: string;
			readonly base64?: string | undefined;
			readonly url?: string | undefined;
			readonly width?: number | undefined;
			readonly height?: number | undefined;
			readonly label?: string | undefined;
			readonly role?: AiAssetRole | undefined;
			readonly thoughtSignature?: string | undefined;
		}

		interface ProxyCompareEntryPayload {
			readonly model: GeminiImageModelId;
			readonly result?: {
				readonly assets?: readonly ProxyCompareAssetDescriptor[] | undefined;
				readonly interactionId?: string | undefined;
				readonly thoughtSignature?: string | undefined;
				readonly text?: string | undefined;
				readonly thoughtSummary?: string | undefined;
				readonly grounding?: Nb3GroundingResult | undefined;
				readonly usage?: AiTokenUsage | undefined;
				readonly estimatedMicroUsd?: number | undefined;
			} | undefined;
			readonly error?: {
				readonly code?: string | undefined;
				readonly message?: string | undefined;
			} | undefined;
			readonly latencyMs?: number | undefined;
			readonly adaptations?: readonly string[] | undefined;
		}

		interface ProxyComparePayload {
			readonly prompt?: string | undefined;
			readonly entries?: readonly ProxyCompareEntryPayload[] | undefined;
			readonly totalEstimatedMicroUsd?: number | undefined;
		}

		const contentType = response.headers.get('content-type') ?? '';
		let json: ProxyComparePayload = {};
		if (contentType.includes('text/event-stream') && response.body) {
			await readSseStream(response.body, (evt) => {
				if (evt.data === '[DONE]') return;
				let parsed: Record<string, unknown>;
				try {
					parsed = JSON.parse(evt.data) as Record<string, unknown>;
				} catch {
					return;
				}
				const kind = evt.event ?? (typeof parsed.type === 'string' ? parsed.type : undefined);
				if (kind === 'progress') {
					request.onProgress?.(parsed as unknown as AiProgressEvent);
				} else if (kind === 'error') {
					const code = typeof parsed.code === 'string' ? parsed.code : 'PROVIDER_ERROR';
					const message = typeof parsed.message === 'string' ? parsed.message : 'Proxy compare stream error.';
					throw new AiError(code as AiError['code'], message);
				} else if (kind === 'result' || kind === 'done' || Array.isArray(parsed.entries)) {
					json = parsed as unknown as ProxyComparePayload;
				}
			});
		} else {
			json = (await response.json()) as ProxyComparePayload;
		}
		const createdAt = options.now?.();
		const entries: AiCompareModelEntry[] = [];
		let totalEstimatedMicroUsd = 0;

		for (const rawEntry of json.entries ?? []) {
			if (rawEntry.error) {
				entries.push({
					model: rawEntry.model,
					error: {
						code: (rawEntry.error.code as AiError['code'] | undefined) ?? 'PROVIDER_ERROR',
						message: rawEntry.error.message ?? 'Model comparison failed.'
					},
					latencyMs: rawEntry.latencyMs ?? 0,
					adaptations: rawEntry.adaptations ?? []
				});
				continue;
			}

			if (!rawEntry.result) {
				entries.push({
					model: rawEntry.model,
					error: { code: 'INVALID_RESPONSE', message: 'Proxy compare entry contained neither result nor error.' },
					latencyMs: rawEntry.latencyMs ?? 0,
					adaptations: rawEntry.adaptations ?? []
				});
				continue;
			}

			const descriptors = rawEntry.result.assets ?? [];
			const estimatedMicroUsd =
				rawEntry.result.estimatedMicroUsd ??
				(isGeminiImageModelId(rawEntry.model)
					? estimateGeminiImageMicroUsd(rawEntry.model, {
							operation: request.image ? 'edit' : 'generate',
							resolution: request.resolution ?? '1K',
							thinkingLevel: request.thinkingLevel ?? 'medium',
							imageCount: Math.max(1, descriptors.length),
							inputImageCount: (request.image ? 1 : 0) + refs.length
						})
					: 33_600);

			const entrySpec: InternalCallSpec = {
				model: rawEntry.model,
				operation: request.image ? 'edit' : 'generate',
				prompt,
				images: [],
				aspectRatio: request.aspectRatio,
				resolution: request.resolution
			};

			const assets: AiGeneratedAsset[] = [];
			for (const desc of descriptors) {
				let bytes: Uint8Array;
				if (desc.base64) {
					bytes = decodeBase64Bytes(desc.base64);
				} else if (desc.url) {
					const assetRes = await fetchImpl(desc.url, {
						method: 'GET',
						headers: proxy.headers ? { ...proxy.headers } : undefined,
						signal: request.signal
					});
					if (!assetRes.ok) {
						throw mapHttpError(assetRes.status, await assetRes.text());
					}
					bytes = new Uint8Array(await assetRes.arrayBuffer());
				} else {
					throw new AiError('INVALID_RESPONSE', 'Proxy compare asset descriptor must include base64 or url.');
				}

				const isSvg = desc.mimeType === 'image/svg+xml';
				const svgText = isSvg ? textDecoder.decode(bytes) : undefined;
				assets.push({
					mimeType: desc.mimeType,
					bytes,
					...(desc.width !== undefined ? { width: desc.width } : {}),
					...(desc.height !== undefined ? { height: desc.height } : {}),
					...(svgText !== undefined ? { svgText } : {}),
					...(desc.label !== undefined ? { label: desc.label } : {}),
					role: desc.role ?? 'image',
					...(desc.thoughtSignature !== undefined ? { thoughtSignature: desc.thoughtSignature } : {}),
					provenance: buildProvenance(rawEntry.model, entrySpec, {
						interactionId: rawEntry.result.interactionId,
						thoughtSignature: desc.thoughtSignature ?? rawEntry.result.thoughtSignature,
						estimatedMicroUsd,
						createdAt
					})
				});
			}

			totalEstimatedMicroUsd += estimatedMicroUsd;
			entries.push({
				model: rawEntry.model,
				result: {
					assets,
					...(rawEntry.result.interactionId !== undefined ? { interactionId: rawEntry.result.interactionId } : {}),
					...(rawEntry.result.thoughtSignature !== undefined ? { thoughtSignature: rawEntry.result.thoughtSignature } : {}),
					...(rawEntry.result.text !== undefined ? { text: rawEntry.result.text } : {}),
					...(rawEntry.result.thoughtSummary !== undefined ? { thoughtSummary: rawEntry.result.thoughtSummary } : {}),
					...(rawEntry.result.grounding !== undefined ? { grounding: rawEntry.result.grounding } : {}),
					...(rawEntry.result.usage !== undefined ? { usage: rawEntry.result.usage } : {}),
					estimatedMicroUsd
				},
				latencyMs: rawEntry.latencyMs ?? 0,
				adaptations: rawEntry.adaptations ?? []
			});
		}

		request.onProgress?.({ stage: 'completed', progress: 1 });
		return {
			prompt: json.prompt ?? request.prompt,
			entries,
			totalEstimatedMicroUsd: json.totalEstimatedMicroUsd ?? totalEstimatedMicroUsd
		};
	}

	async function dispatch(spec: InternalCallSpec): Promise<AiOperationResult> {
		if (options.transport === 'proxy') {
			return executeProxy(options, spec);
		}
		const modelPrefersGenerateContent =
			isGeminiImageModelId(spec.model) && getGeminiImageModelSpec(spec.model).preferredApiMode === 'generateContent';
		if (options.apiMode === 'generateContent' || modelPrefersGenerateContent) {
			return executeDirectGenerateContent(options, spec);
		}
		return executeDirectInteractions(options, spec);
	}

	const provider: ImageGenerationProvider = {
		id: 'nano-banana-3',
		model,
		capabilities: NB3_CAPABILITIES,

		async generate(request: AiGenerateRequest): Promise<AiOperationResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			const rawResolution = request.resolution ?? request.stylePreset?.defaultResolution ?? '1K';
			const rawAspectRatio = request.aspectRatio ?? request.stylePreset?.defaultAspectRatio;
			const rawThinkingLevel = request.thinkingLevel ?? request.stylePreset?.defaultThinkingLevel ?? 'medium';
			assertValidThinkingLevel(rawThinkingLevel);
			assertValidBackgroundMime(request.background, request.mimeType);

			const rawRefs = mergeReferences(request.references, request.stylePreset?.referenceImages);
			let resolution: GeminiImageResolution = rawResolution;
			let aspectRatio: Nb3AspectRatio | undefined = rawAspectRatio;
			let thinkingLevel: Nb3ThinkingLevel | undefined = rawThinkingLevel;
			let thinkingSummaries = request.thinkingSummaries;
			let grounding = request.grounding;
			let background = request.background;
			let refs: readonly Nb3ReferenceImage[] = rawRefs;
			let omitImageSize: boolean | undefined;

			if (activeModel === NB3_MODEL_ID) {
				assertValidResolution(rawResolution);
				assertValidReferences(rawRefs);
			} else {
				assertValidGeminiResolution(rawResolution);
				if (isGeminiImageModelId(activeModel)) {
					const spec = getGeminiImageModelSpec(activeModel);
					omitImageSize = spec.omitImageSize;
					const { adapted } = adaptRequestForModel(activeModel, {
						resolution: rawResolution,
						aspectRatio: rawAspectRatio,
						thinkingLevel: rawThinkingLevel,
						thinkingSummaries: request.thinkingSummaries,
						grounding: request.grounding,
						background: request.background,
						references: rawRefs
					});
					resolution = adapted.resolution ?? spec.resolutions[0] ?? '1K';
					aspectRatio = adapted.aspectRatio;
					thinkingLevel = adapted.thinkingLevel;
					thinkingSummaries = adapted.thinkingSummaries;
					grounding = adapted.grounding;
					background = adapted.background;
					refs = adapted.references ?? [];
				}
			}

			const prompt = composeStyledPrompt(request.prompt, {
				stylePreset: request.stylePreset,
				palette: request.palette
			});
			const chain = resolveSessionChain(request, activeModel);

			return dispatch({
				model: activeModel,
				operation: 'generate',
				prompt,
				images: refs.map((input) => ({ input })),
				aspectRatio,
				resolution,
				omitImageSize,
				background,
				mimeType: request.mimeType,
				thinkingLevel,
				thinkingSummaries,
				personGeneration: request.personGeneration,
				grounding,
				previousInteractionId: chain.previousInteractionId,
				thoughtSignature: chain.thoughtSignature,
				turnIndex: chain.turnIndex,
				store: request.store,
				signal: request.signal,
				onProgress: request.onProgress
			});
		},

		async edit(request: AiEditRequest): Promise<AiOperationResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			const rawResolution = request.resolution ?? request.stylePreset?.defaultResolution ?? '1K';
			const rawThinkingLevel = request.thinkingLevel ?? request.stylePreset?.defaultThinkingLevel ?? 'medium';
			assertValidThinkingLevel(rawThinkingLevel);
			assertValidBackgroundMime(request.background, request.mimeType);

			const rawRefs = mergeReferences(request.references, request.stylePreset?.referenceImages);
			let resolution: GeminiImageResolution = rawResolution;
			let aspectRatio: Nb3AspectRatio | undefined = request.aspectRatio;
			let thinkingLevel: Nb3ThinkingLevel | undefined = rawThinkingLevel;
			let thinkingSummaries = request.thinkingSummaries;
			let grounding = request.grounding;
			let background = request.background;
			let refs: readonly Nb3ReferenceImage[] = rawRefs;
			let omitImageSize: boolean | undefined;

			if (activeModel === NB3_MODEL_ID) {
				assertValidResolution(rawResolution);
				assertValidReferences(rawRefs);
			} else {
				assertValidGeminiResolution(rawResolution);
				if (isGeminiImageModelId(activeModel)) {
					const spec = getGeminiImageModelSpec(activeModel);
					omitImageSize = spec.omitImageSize;
					const { adapted } = adaptRequestForModel(activeModel, {
						resolution: rawResolution,
						aspectRatio: request.aspectRatio,
						thinkingLevel: rawThinkingLevel,
						thinkingSummaries: request.thinkingSummaries,
						grounding: request.grounding,
						background: request.background,
						references: rawRefs
					});
					resolution = adapted.resolution ?? spec.resolutions[0] ?? '1K';
					aspectRatio = adapted.aspectRatio;
					thinkingLevel = adapted.thinkingLevel;
					thinkingSummaries = adapted.thinkingSummaries;
					grounding = adapted.grounding;
					background = adapted.background;
					refs = adapted.references ?? [];
				}
			}

			const prompt = composeStyledPrompt(request.prompt, {
				stylePreset: request.stylePreset,
				palette: request.palette
			});
			const chain = resolveSessionChain(request, activeModel);

			return dispatch({
				model: activeModel,
				operation: 'edit',
				prompt,
				images: [{ input: request.image }, ...refs.map((input) => ({ input }))],
				aspectRatio,
				resolution,
				omitImageSize,
				background,
				mimeType: request.mimeType,
				thinkingLevel,
				thinkingSummaries,
				personGeneration: request.personGeneration,
				grounding,
				previousInteractionId: chain.previousInteractionId,
				thoughtSignature: chain.thoughtSignature,
				turnIndex: chain.turnIndex,
				store: request.store,
				signal: request.signal,
				onProgress: request.onProgress
			});
		},

		async decomposeLayers(request: AiDecomposeLayersRequest): Promise<AiOperationResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			assertNb3FeatureSupported(activeModel, 'layerDecomposition', 'decomposeLayers');
			const resolution = request.resolution ?? '2K';
			const thinkingLevel = request.thinkingLevel ?? 'high';
			assertValidResolution(resolution);
			assertValidThinkingLevel(thinkingLevel);

			const refs = mergeReferences(request.references, request.stylePreset?.referenceImages);
			assertValidReferences(refs);

			const built = buildLayerDecompositionPrompt({
				preset: request.preset,
				layerNames: request.layerNames,
				extraInstructions: request.prompt
			});
			const prompt = composeStyledPrompt(built.prompt, {
				stylePreset: request.stylePreset,
				palette: request.palette
			});
			const chain = resolveSessionChain(request, activeModel);

			// Critical NB3 rule: omit `background` (or 'auto') so Layer 0 remains opaque while Layers 1..N are RGBA PNGs.
			return dispatch({
				model: activeModel,
				operation: 'decompose_layers',
				prompt,
				images: [{ input: request.image }, ...refs.map((input) => ({ input }))],
				aspectRatio: request.aspectRatio,
				resolution,
				mimeType: 'image/png',
				thinkingLevel,
				thinkingSummaries: request.thinkingSummaries,
				personGeneration: request.personGeneration,
				grounding: request.grounding,
				previousInteractionId: chain.previousInteractionId,
				thoughtSignature: chain.thoughtSignature,
				turnIndex: chain.turnIndex,
				store: request.store,
				layerNames: built.layerNames,
				assetRole: 'layer',
				signal: request.signal,
				onProgress: request.onProgress
			});
		},

		async editLayer(request: AiEditLayerRequest): Promise<AiOperationResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			if (!Number.isInteger(request.layerIndex) || request.layerIndex < 0) {
				throw new AiError('INVALID_ARGUMENT', `layerIndex must be a non-negative integer, got ${request.layerIndex}.`);
			}
			const isBackgroundPlate = request.layerIndex === 0;
			if (!isBackgroundPlate) {
				assertNb3FeatureSupported(activeModel, 'transparency', 'editLayer');
			}
			const resolution = request.resolution ?? '2K';
			const thinkingLevel = request.thinkingLevel ?? 'medium';
			assertValidResolution(resolution);
			assertValidThinkingLevel(thinkingLevel);

			const background: Nb3Background = isBackgroundPlate ? 'opaque' : 'transparent';
			const mimeType: Nb3OutputMimeType = isBackgroundPlate ? (request.mimeType ?? 'image/png') : 'image/png';
			assertValidBackgroundMime(background, mimeType);

			const refs = mergeReferences(request.references, request.stylePreset?.referenceImages);
			assertValidReferences(refs);

			const prompt = composeStyledPrompt(request.prompt, {
				stylePreset: request.stylePreset,
				palette: request.palette
			});
			const chain = resolveSessionChain(request, activeModel);

			return dispatch({
				model: activeModel,
				operation: 'edit_layer',
				prompt,
				images: [{ input: request.layerImage }, ...refs.map((input) => ({ input }))],
				aspectRatio: request.aspectRatio,
				resolution,
				background,
				mimeType,
				thinkingLevel,
				thinkingSummaries: request.thinkingSummaries,
				personGeneration: request.personGeneration,
				grounding: request.grounding,
				previousInteractionId: chain.previousInteractionId,
				thoughtSignature: chain.thoughtSignature,
				turnIndex: chain.turnIndex,
				store: request.store,
				layerIndex: request.layerIndex,
				layerName: request.layerName ?? `Layer ${request.layerIndex}`,
				assetRole: 'layer',
				signal: request.signal,
				onProgress: request.onProgress
			});
		},

		async generateLayeredSvg(request: AiGenerateLayeredSvgRequest): Promise<AiLayeredSvgResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			assertNb3FeatureSupported(activeModel, 'layeredSvg', 'generateLayeredSvg');
			const resolution = request.resolution ?? request.stylePreset?.defaultResolution ?? '2K';
			const aspectRatio = request.aspectRatio ?? request.stylePreset?.defaultAspectRatio;
			const thinkingLevel = request.thinkingLevel ?? request.stylePreset?.defaultThinkingLevel ?? 'medium';
			assertValidResolution(resolution);
			assertValidThinkingLevel(thinkingLevel);

			const prompt = composeStyledPrompt(request.prompt, {
				stylePreset: request.stylePreset,
				palette: request.palette
			});

			// Hard NB3 rules: single-turn only (no previous_interaction_id), no tools, response_modalities: ['text', 'image'].
			const result = await dispatch({
				model: activeModel,
				operation: 'svg_layering',
				prompt,
				images: (request.images ?? []).map((input) => ({ input })),
				aspectRatio,
				resolution,
				thinkingLevel,
				thinkingSummaries: request.thinkingSummaries,
				personGeneration: request.personGeneration,
				task: 'svg_layering',
				responseModalities: ['text', 'image'],
				signal: request.signal,
				onProgress: request.onProgress
			});

			const svgAsset = result.assets.find((a) => a.mimeType === 'image/svg+xml');
			if (!svgAsset) {
				throw new AiError(
					'INVALID_RESPONSE',
					'Nano Banana 3 svg_layering response did not include an image/svg+xml asset.'
				);
			}
			const previewAsset = result.assets.find((a) => a.mimeType !== 'image/svg+xml');

			return {
				...result,
				svgAsset,
				...(previewAsset !== undefined ? { previewAsset } : {})
			};
		},

		async removeBackground(request: AiCutoutRequest): Promise<AiOperationResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			assertNb3FeatureSupported(activeModel, 'transparency', 'cutout');
			const resolution = request.resolution ?? '2K';
			const thinkingLevel = request.thinkingLevel ?? 'medium';
			assertValidResolution(resolution);
			assertValidThinkingLevel(thinkingLevel);

			const refs = mergeReferences(request.references, request.stylePreset?.referenceImages);
			assertValidReferences(refs);

			const cutoutPrompt = buildCutoutPrompt({
				subject: request.subject,
				hasAnnotatedMarkup: request.annotatedImage !== undefined
			});
			const prompt = composeStyledPrompt(cutoutPrompt, {
				stylePreset: request.stylePreset,
				palette: request.palette
			});
			const chain = resolveSessionChain(request, activeModel);

			const images: { readonly input: Nb3ImageInput }[] = [{ input: request.image }];
			if (request.annotatedImage) {
				images.push({ input: request.annotatedImage });
			}
			for (const ref of refs) {
				images.push({ input: ref });
			}

			return dispatch({
				model: activeModel,
				operation: 'cutout',
				prompt,
				images,
				aspectRatio: request.aspectRatio,
				resolution,
				background: 'transparent',
				mimeType: 'image/png',
				thinkingLevel,
				thinkingSummaries: request.thinkingSummaries,
				personGeneration: request.personGeneration,
				grounding: request.grounding,
				previousInteractionId: chain.previousInteractionId,
				thoughtSignature: chain.thoughtSignature,
				turnIndex: chain.turnIndex,
				store: request.store,
				assetRole: 'cutout',
				signal: request.signal,
				onProgress: request.onProgress
			});
		},

		async inpaintMask(request: AiInpaintMaskRequest): Promise<AiOperationResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			const mode = request.mode ?? 'hard';
			if (mode === 'hard') {
				assertNb3FeatureSupported(activeModel, 'hardMaskInpaint', 'inpaintMask');
			}
			const rawResolution = request.resolution ?? '2K';
			const rawThinkingLevel = request.thinkingLevel ?? 'medium';
			assertValidThinkingLevel(rawThinkingLevel);

			const rawRefs = mergeReferences(request.references, request.stylePreset?.referenceImages);
			let resolution: GeminiImageResolution = rawResolution;
			let thinkingLevel: Nb3ThinkingLevel | undefined = rawThinkingLevel;
			let thinkingSummaries = request.thinkingSummaries;
			let grounding = request.grounding;
			let refs: readonly Nb3ReferenceImage[] = rawRefs;
			let omitImageSize: boolean | undefined;

			if (activeModel === NB3_MODEL_ID) {
				assertValidResolution(rawResolution);
				assertValidReferences(rawRefs);
			} else {
				assertValidGeminiResolution(rawResolution);
				if (isGeminiImageModelId(activeModel)) {
					const spec = getGeminiImageModelSpec(activeModel);
					omitImageSize = spec.omitImageSize;
					const { adapted } = adaptRequestForModel(activeModel, {
						resolution: rawResolution,
						thinkingLevel: rawThinkingLevel,
						thinkingSummaries: request.thinkingSummaries,
						grounding: request.grounding,
						references: rawRefs
					});
					resolution = adapted.resolution ?? spec.resolutions[0] ?? '1K';
					thinkingLevel = adapted.thinkingLevel;
					thinkingSummaries = adapted.thinkingSummaries;
					grounding = adapted.grounding;
					refs = adapted.references ?? [];
				}
			}

			if (mode === 'hard') {
				if (request.maskImage.mimeType !== 'image/png') {
					throw new AiError(
						'MASK_NOT_PNG',
						`Hard binary mask must be lossless "image/png", got "${request.maskImage.mimeType}".`
					);
				}
				if (
					request.baseImage.width !== undefined &&
					request.baseImage.height !== undefined &&
					request.maskImage.width !== undefined &&
					request.maskImage.height !== undefined
				) {
					validateBinaryMaskDimensions(
						request.baseImage.width,
						request.baseImage.height,
						request.maskImage.width,
						request.maskImage.height
					);
				}
			}

			const rawPrompt = mode === 'soft' ? buildSoftMaskPrompt(request.prompt) : request.prompt;
			const prompt = composeStyledPrompt(rawPrompt, {
				stylePreset: request.stylePreset,
				palette: request.palette
			});
			const chain = resolveSessionChain(request, activeModel);

			const images: { readonly input: Nb3ImageInput; readonly referenceType?: 'base_image' | 'mask' | undefined }[] =
				mode === 'hard'
					? [
							{ input: request.baseImage, referenceType: 'base_image' },
							{ input: request.maskImage, referenceType: 'mask' }
						]
					: [{ input: request.baseImage }, { input: request.maskImage }];
			for (const ref of refs) {
				images.push({ input: ref });
			}

			return dispatch({
				model: activeModel,
				operation: 'inpaint_mask',
				prompt,
				images,
				resolution,
				omitImageSize,
				mimeType: request.mimeType,
				thinkingLevel,
				thinkingSummaries,
				personGeneration: request.personGeneration,
				grounding,
				previousInteractionId: chain.previousInteractionId,
				thoughtSignature: chain.thoughtSignature,
				turnIndex: chain.turnIndex,
				store: request.store,
				signal: request.signal,
				onProgress: request.onProgress
			});
		},

		async upscale(request: AiUpscaleRequest): Promise<AiUpscaleResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			assertNb3FeatureSupported(activeModel, 'upscale', 'upscale');
			const targetResolution = request.targetResolution ?? '2K';
			if (targetResolution !== '2K' && targetResolution !== '4K' && targetResolution !== '8K') {
				throw new AiError(
					'INVALID_ARGUMENT',
					`Upscale targetResolution must be "2K", "4K", or "8K", got "${String(targetResolution)}".`
				);
			}
			if (!request.images || request.images.length === 0 || request.images.length > NB3_MAX_REFERENCES) {
				throw new AiError(
					'INVALID_ARGUMENT',
					`Upscale requires between 1 and ${NB3_MAX_REFERENCES} images, got ${request.images?.length ?? 0}.`
				);
			}

			const needsTwoHop =
				targetResolution === '8K' &&
				request.images.some(
					(img) =>
						img.width !== undefined &&
						img.height !== undefined &&
						!isInputEligibleFor8KUpscale(img.width, img.height)
				);

			if (needsTwoHop && request.autoTwoHopFor8K === false) {
				throw new AiError(
					'UPSCALE_INPUT_TOO_SMALL',
					'Direct 8K upscaling requires >= 2K input (> 2048 32x32 patches or long side >= 4096px). Enable autoTwoHopFor8K or upscale to 2K first.'
				);
			}

			if (needsTwoHop) {
				request.onProgress?.({
					stage: 'upscaling',
					hop: 1,
					totalHops: 2,
					progress: 0.1,
					message: 'Hop 1/2: Upscaling input to 2K...'
				});
				const hop1 = await dispatch({
					model: activeModel,
					operation: 'upscale',
					images: request.images.map((input) => ({ input })),
					resolution: '2K',
					mimeType: request.mimeType,
					task: 'upscale',
					signal: request.signal
				});

				request.onProgress?.({
					stage: 'upscaling',
					hop: 2,
					totalHops: 2,
					progress: 0.55,
					message: 'Hop 2/2: Upscaling 2K intermediate to 8K...'
				});
				const intermediateImages: Nb3ImageInput[] = hop1.assets.map((asset) => ({
					bytes: asset.bytes,
					mimeType: asset.mimeType,
					width: asset.width,
					height: asset.height
				}));
				const hop2 = await dispatch({
					model: activeModel,
					operation: 'upscale',
					images: intermediateImages.map((input) => ({ input })),
					resolution: '8K',
					mimeType: request.mimeType,
					task: 'upscale',
					signal: request.signal,
					onProgress: request.onProgress
				});

				return {
					...hop2,
					hops: 2,
					estimatedMicroUsd: hop1.estimatedMicroUsd + hop2.estimatedMicroUsd
				};
			}

			const single = await dispatch({
				model: activeModel,
				operation: 'upscale',
				images: request.images.map((input) => ({ input })),
				resolution: targetResolution,
				mimeType: request.mimeType,
				task: 'upscale',
				signal: request.signal,
				onProgress: request.onProgress
			});

			return {
				...single,
				hops: 1
			};
		},

		async generatePerceptionMap(request: AiPerceptionMapRequest): Promise<AiOperationResult> {
			assertNoForbiddenParams(request);
			const activeModel = request.model ?? model;
			assertNb3FeatureSupported(activeModel, 'densePerception', 'generatePerceptionMap');
			const resolution = request.resolution ?? '2K';
			const thinkingLevel = request.thinkingLevel ?? 'high';
			assertValidResolution(resolution);
			assertValidThinkingLevel(thinkingLevel);

			const refs = mergeReferences(request.references, request.stylePreset?.referenceImages);
			assertValidReferences(refs);

			const prompt = buildPerceptionMapPrompt(request.kind, {
				depthMode: request.depthMode,
				extraInstructions: request.prompt
			});
			const chain = resolveSessionChain(request, activeModel);

			return dispatch({
				model: activeModel,
				operation: 'perception',
				prompt,
				images: [{ input: request.image }, ...refs.map((input) => ({ input }))],
				aspectRatio: request.aspectRatio,
				resolution,
				mimeType: 'image/png',
				thinkingLevel,
				thinkingSummaries: request.thinkingSummaries,
				personGeneration: request.personGeneration,
				previousInteractionId: chain.previousInteractionId,
				thoughtSignature: chain.thoughtSignature,
				turnIndex: chain.turnIndex,
				store: request.store,
				assetRole: 'perception',
				signal: request.signal,
				onProgress: request.onProgress
			});
		},

		async generateVariants(request: AiVariantsRequest): Promise<AiVariantsResult> {
			assertNoForbiddenParams(request);
			const count = Math.min(10, Math.max(1, Math.floor(request.count ?? 4)));
			const concurrency = Math.min(count, Math.max(1, Math.floor(request.concurrency ?? 4)));
			const results: AiOperationResult[] = new Array(count);
			let nextIndex = 0;

			const worker = async (): Promise<void> => {
				while (nextIndex < count) {
					const idx = nextIndex++;
					const { count: _c, concurrency: _k, ...genReq } = request;
					results[idx] = await provider.generate({
						...genReq,
						onProgress: request.onProgress
							? (evt) => request.onProgress?.({ ...evt, variantIndex: idx })
							: undefined
					});
				}
			};

			const workers: Promise<void>[] = [];
			for (let w = 0; w < concurrency; w++) {
				workers.push(worker());
			}
			await Promise.all(workers);

			let totalEstimatedMicroUsd = 0;
			for (const res of results) {
				totalEstimatedMicroUsd += res.estimatedMicroUsd;
			}

			return {
				variants: results,
				totalEstimatedMicroUsd
			};
		},

		async compare(request: AiCompareRequest): Promise<AiCompareResult> {
			assertNoForbiddenParams(request);
			if (!request.models || request.models.length === 0) {
				throw new AiError('INVALID_ARGUMENT', 'compare requires at least 1 model in request.models.');
			}
			for (const modelId of request.models) {
				if (!isGeminiImageModelId(modelId)) {
					throw new AiError('INVALID_ARGUMENT', `Unknown Gemini image model "${String(modelId)}" in compare request.`, {
						details: { model: modelId }
					});
				}
			}

			if (options.transport === 'proxy') {
				return executeProxyCompare(options, request);
			}

			const count = request.models.length;
			const concurrency = Math.min(count, Math.max(1, Math.floor(request.concurrency ?? 4)));
			const entries: AiCompareModelEntry[] = new Array(count);
			let nextIndex = 0;

			const rawRefs = mergeReferences(request.references, request.stylePreset?.referenceImages);
			const rawResolution = request.resolution ?? request.stylePreset?.defaultResolution ?? '1K';
			const rawAspectRatio = request.aspectRatio ?? request.stylePreset?.defaultAspectRatio;
			const rawThinkingLevel = request.thinkingLevel ?? request.stylePreset?.defaultThinkingLevel;

			const worker = async (): Promise<void> => {
				while (nextIndex < count) {
					const idx = nextIndex++;
					const modelId = request.models[idx]!;
					const startMs = Date.now();
					const { adapted, notes } = adaptRequestForModel(modelId, {
						resolution: rawResolution,
						aspectRatio: rawAspectRatio,
						thinkingLevel: rawThinkingLevel,
						thinkingSummaries: request.thinkingSummaries,
						grounding: request.grounding,
						background: request.background,
						references: rawRefs.length > 0 ? rawRefs : undefined
					});

					const onModelProgress = request.onProgress
						? (evt: AiProgressEvent) => request.onProgress?.({ ...evt, model: modelId })
						: undefined;

					try {
						const result = request.image
							? await provider.edit({
									model: modelId,
									image: request.image,
									prompt: request.prompt,
									aspectRatio: adapted.aspectRatio,
									resolution: adapted.resolution,
									background: adapted.background,
									mimeType: request.mimeType,
									thinkingLevel: adapted.thinkingLevel,
									thinkingSummaries: adapted.thinkingSummaries,
									personGeneration: request.personGeneration,
									grounding: adapted.grounding,
									palette: request.palette,
									references: adapted.references,
									stylePreset: request.stylePreset
										? { ...request.stylePreset, referenceImages: undefined }
										: undefined,
									store: request.store,
									signal: request.signal,
									onProgress: onModelProgress
								})
							: await provider.generate({
									model: modelId,
									prompt: request.prompt,
									aspectRatio: adapted.aspectRatio,
									resolution: adapted.resolution,
									background: adapted.background,
									mimeType: request.mimeType,
									thinkingLevel: adapted.thinkingLevel,
									thinkingSummaries: adapted.thinkingSummaries,
									personGeneration: request.personGeneration,
									grounding: adapted.grounding,
									palette: request.palette,
									references: adapted.references,
									stylePreset: request.stylePreset
										? { ...request.stylePreset, referenceImages: undefined }
										: undefined,
									store: request.store,
									signal: request.signal,
									onProgress: onModelProgress
								});

						entries[idx] = {
							model: modelId,
							result,
							latencyMs: Math.max(0, Date.now() - startMs),
							adaptations: notes
						};
					} catch (err) {
						const error =
							err instanceof AiError
								? { code: err.code, message: err.message }
								: {
										code: 'PROVIDER_ERROR' as const,
										message: err instanceof Error ? err.message : String(err)
									};
						entries[idx] = {
							model: modelId,
							error,
							latencyMs: Math.max(0, Date.now() - startMs),
							adaptations: notes
						};
					}
				}
			};

			const workers: Promise<void>[] = [];
			for (let w = 0; w < concurrency; w++) {
				workers.push(worker());
			}
			await Promise.all(workers);

			let totalEstimatedMicroUsd = 0;
			for (const entry of entries) {
				if (entry.result) {
					totalEstimatedMicroUsd += entry.result.estimatedMicroUsd;
				}
			}

			return {
				prompt: request.prompt,
				entries,
				totalEstimatedMicroUsd
			};
		}
	};

	return provider;
}

/**
 * Multi-model alias for {@link createNanoBanana3Provider} supporting all 6 Gemini image models
 * (`gemini-nano-banana-3`, `gemini-nano-banana-2.1`, `gemini-3-pro-image`, `gemini-3.1-flash-image`,
 * `gemini-3.1-flash-lite-image`, and `gemini-2.5-flash-image`) plus side-by-side `compare()`.
 */
export const createGeminiImageProvider = createNanoBanana3Provider;
