import { decodeDataUrl, encodeBase64 } from '@canvasforge/core';
import type { Editor } from '@canvasforge/editor';
import {
	WebMcpInputError,
	ok,
	optBoolean,
	optEnum,
	optNumber,
	optString,
	optStringArray,
	reqEnum,
	reqString
} from '../validate.js';
import { defineTool, type BuiltTool } from './shared.js';

const ASPECT_RATIOS = ['1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '21:9', '4:1', '1:4', '8:1', '1:8'] as const;
const RESOLUTIONS = ['512', '1K', '2K', '4K', '8K'] as const;
const UPSCALE_RESOLUTIONS = ['2K', '4K', '8K'] as const;
const BACKGROUNDS = ['auto', 'transparent', 'opaque'] as const;
const THINKING_LEVELS = ['minimal', 'medium', 'high'] as const;
const LAYER_PRESETS = ['parallax-3', 'design-split', 'custom'] as const;
const PERCEPTION_KINDS = ['segmentation', 'depth', 'normals'] as const;
const MASK_STYLES = ['binary', 'soft'] as const;
const EXPORT_FORMATS = ['png', 'jpeg', 'webp'] as const;

export function createAiTools(editor: Editor): BuiltTool[] {
	return [
		defineTool('ai', {
			name: 'generate_image',
			title: 'Generate Image (AI)',
			description: 'Generate an image with the configured AI provider and insert it into the active or specified scene.',
			inputSchema: {
				type: 'object',
				properties: {
					prompt: { type: 'string', minLength: 1 },
					model: { type: 'string', minLength: 1 },
					aspectRatio: { type: 'string', enum: [...ASPECT_RATIOS] },
					resolution: { type: 'string', enum: [...RESOLUTIONS] },
					background: { type: 'string', enum: [...BACKGROUNDS] },
					thinkingLevel: { type: 'string', enum: [...THINKING_LEVELS] },
					sceneId: { type: 'string' },
					layerId: { type: 'string' },
					name: { type: 'string', maxLength: 200 }
				},
				required: ['prompt'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const prompt = reqString(input, 'prompt', { minLength: 1 });
				const model = optString(input, 'model', { minLength: 1 });
				const aspectRatio = optEnum(input, 'aspectRatio', ASPECT_RATIOS);
				const resolution = optEnum(input, 'resolution', RESOLUTIONS);
				const background = optEnum(input, 'background', BACKGROUNDS);
				const thinkingLevel = optEnum(input, 'thinkingLevel', THINKING_LEVELS);
				const sceneId = optString(input, 'sceneId');
				const layerId = optString(input, 'layerId');
				const name = optString(input, 'name', { maxLength: 200 });
				const outcome = await editor.ai.generate({
					prompt,
					...(model !== undefined ? { model } : {}),
					...(aspectRatio !== undefined ? { aspectRatio } : {}),
					...(resolution !== undefined ? { resolution } : {}),
					...(background !== undefined ? { background } : {}),
					...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
					...(sceneId !== undefined ? { sceneId } : {}),
					...(layerId !== undefined ? { layerId } : {}),
					...(name !== undefined ? { name } : {})
				});
				return ok({
					nodeId: outcome.nodeId,
					assetId: outcome.assetId,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {}),
					...(outcome.text !== undefined ? { text: outcome.text } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'edit_image',
			title: 'Edit Image (AI)',
			description: 'Edit an existing image node or the current scene with the configured AI provider.',
			inputSchema: {
				type: 'object',
				properties: {
					prompt: { type: 'string', minLength: 1 },
					model: { type: 'string', minLength: 1 },
					nodeId: { type: 'string' },
					sceneId: { type: 'string' },
					resolution: { type: 'string', enum: [...RESOLUTIONS] },
					background: { type: 'string', enum: [...BACKGROUNDS] },
					thinkingLevel: { type: 'string', enum: [...THINKING_LEVELS] },
					mode: { type: 'string', enum: ['replace', 'new-layer'] }
				},
				required: ['prompt'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const prompt = reqString(input, 'prompt', { minLength: 1 });
				const model = optString(input, 'model', { minLength: 1 });
				const nodeId = optString(input, 'nodeId');
				const sceneId = optString(input, 'sceneId');
				const resolution = optEnum(input, 'resolution', RESOLUTIONS);
				const background = optEnum(input, 'background', BACKGROUNDS);
				const thinkingLevel = optEnum(input, 'thinkingLevel', THINKING_LEVELS);
				const mode = optEnum(input, 'mode', ['replace', 'new-layer'] as const);
				const outcome = await editor.ai.edit({
					prompt,
					...(model !== undefined ? { model } : {}),
					...(nodeId !== undefined ? { nodeId } : {}),
					...(sceneId !== undefined ? { sceneId } : {}),
					...(resolution !== undefined ? { resolution } : {}),
					...(background !== undefined ? { background } : {}),
					...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
					...(mode !== undefined ? { mode } : {})
				});
				return ok({
					nodeId: outcome.nodeId,
					assetId: outcome.assetId,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'edit_layer',
			title: 'Edit Layer (AI)',
			description: 'Rasterise a single layer and edit it in isolation with the configured AI provider.',
			inputSchema: {
				type: 'object',
				properties: {
					layerId: { type: 'string' },
					prompt: { type: 'string', minLength: 1 },
					sceneId: { type: 'string' },
					resolution: { type: 'string', enum: [...RESOLUTIONS] },
					thinkingLevel: { type: 'string', enum: [...THINKING_LEVELS] }
				},
				required: ['layerId', 'prompt'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const layerId = reqString(input, 'layerId');
				const prompt = reqString(input, 'prompt', { minLength: 1 });
				const sceneId = optString(input, 'sceneId');
				const resolution = optEnum(input, 'resolution', RESOLUTIONS);
				const thinkingLevel = optEnum(input, 'thinkingLevel', THINKING_LEVELS);
				const outcome = await editor.ai.editLayer({
					layerId,
					prompt,
					...(sceneId !== undefined ? { sceneId } : {}),
					...(resolution !== undefined ? { resolution } : {}),
					...(thinkingLevel !== undefined ? { thinkingLevel } : {})
				});
				return ok({
					nodeId: outcome.nodeId,
					assetId: outcome.assetId,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'decompose_layers',
			title: 'Decompose Layers (AI)',
			description: 'Decompose a scene, layer, or image node into separate parallax or design layers.',
			inputSchema: {
				type: 'object',
				properties: {
					preset: { type: 'string', enum: [...LAYER_PRESETS] },
					prompt: { type: 'string' },
					layerNames: { type: 'array', items: { type: 'string' } },
					nodeId: { type: 'string' },
					layerId: { type: 'string' },
					sceneId: { type: 'string' },
					resolution: { type: 'string', enum: [...RESOLUTIONS] }
				},
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const preset = optEnum(input, 'preset', LAYER_PRESETS);
				const prompt = optString(input, 'prompt');
				const layerNames = optStringArray(input, 'layerNames');
				const nodeId = optString(input, 'nodeId');
				const layerId = optString(input, 'layerId');
				const sceneId = optString(input, 'sceneId');
				const resolution = optEnum(input, 'resolution', RESOLUTIONS);
				const outcome = await editor.ai.decomposeLayers({
					...(preset !== undefined ? { preset } : {}),
					...(prompt !== undefined ? { prompt } : {}),
					...(layerNames !== undefined ? { layerNames } : {}),
					...(nodeId !== undefined ? { nodeId } : {}),
					...(layerId !== undefined ? { layerId } : {}),
					...(sceneId !== undefined ? { sceneId } : {}),
					...(resolution !== undefined ? { resolution } : {})
				});
				return ok({
					layerIds: outcome.layerIds,
					nodeIds: outcome.nodeIds,
					assetIds: outcome.assetIds,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'generate_layered_svg',
			title: 'Generate Layered SVG (AI)',
			description: 'Generate a layered SVG with the AI provider and decompose it into native editable layers.',
			inputSchema: {
				type: 'object',
				properties: {
					prompt: { type: 'string', minLength: 1 },
					aspectRatio: { type: 'string', enum: [...ASPECT_RATIOS] },
					sceneId: { type: 'string' },
					decompose: { type: 'boolean' },
					name: { type: 'string', maxLength: 200 }
				},
				required: ['prompt'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const prompt = reqString(input, 'prompt', { minLength: 1 });
				const aspectRatio = optEnum(input, 'aspectRatio', ASPECT_RATIOS);
				const sceneId = optString(input, 'sceneId');
				const decompose = optBoolean(input, 'decompose');
				const name = optString(input, 'name', { maxLength: 200 });
				const outcome = await editor.ai.generateLayeredSvg({
					prompt,
					...(aspectRatio !== undefined ? { aspectRatio } : {}),
					...(sceneId !== undefined ? { sceneId } : {}),
					...(decompose !== undefined ? { decompose } : {}),
					...(name !== undefined ? { name } : {})
				});
				return ok({
					layerIds: outcome.layerIds,
					nodeIds: outcome.nodeIds,
					assetIds: outcome.assetIds,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'remove_background',
			title: 'Remove Background / Cutout (AI)',
			description: 'Remove the background or extract a subject cutout from an image node.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					prompt: { type: 'string' },
					sceneId: { type: 'string' }
				},
				required: ['nodeId'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const prompt = optString(input, 'prompt');
				const sceneId = optString(input, 'sceneId');
				const outcome = await editor.ai.cutout({
					nodeId,
					...(prompt !== undefined ? { prompt } : {}),
					...(sceneId !== undefined ? { sceneId } : {})
				});
				return ok({
					nodeId: outcome.nodeId,
					assetId: outcome.assetId,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'inpaint_mask',
			title: 'Inpaint Mask (AI)',
			description: 'Inpaint a masked region on a node or scene using the active mask brush overlay or a supplied mask PNG data URL.',
			inputSchema: {
				type: 'object',
				properties: {
					prompt: { type: 'string', minLength: 1 },
					nodeId: { type: 'string' },
					layerId: { type: 'string' },
					sceneId: { type: 'string' },
					maskDataUrl: { type: 'string', description: 'Optional binary/soft mask PNG data: URL.' },
					maskStyle: { type: 'string', enum: [...MASK_STYLES] },
					resolution: { type: 'string', enum: [...RESOLUTIONS] }
				},
				required: ['prompt'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const prompt = reqString(input, 'prompt', { minLength: 1 });
				const nodeId = optString(input, 'nodeId');
				const layerId = optString(input, 'layerId');
				const sceneId = optString(input, 'sceneId');
				const maskDataUrl = optString(input, 'maskDataUrl');
				const maskStyle = optEnum(input, 'maskStyle', MASK_STYLES);
				const resolution = optEnum(input, 'resolution', RESOLUTIONS);
				let maskPng: Uint8Array | undefined;
				if (maskDataUrl !== undefined) {
					const decoded = decodeDataUrl(maskDataUrl);
					if (!decoded) throw new WebMcpInputError('"maskDataUrl" is not a valid data: URL', { field: 'maskDataUrl' });
					maskPng = decoded.bytes;
				}
				const outcome = await editor.ai.inpaintMask({
					prompt,
					...(nodeId !== undefined ? { nodeId } : {}),
					...(layerId !== undefined ? { layerId } : {}),
					...(sceneId !== undefined ? { sceneId } : {}),
					...(maskPng !== undefined ? { maskPng } : {}),
					...(maskStyle !== undefined ? { maskStyle } : {}),
					...(resolution !== undefined ? { resolution } : {})
				});
				return ok({
					nodeId: outcome.nodeId,
					assetId: outcome.assetId,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'upscale_image',
			title: 'Upscale Image (AI)',
			description: 'Upscale an image node to 2K, 4K, or 8K with the configured AI provider.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					targetResolution: { type: 'string', enum: [...UPSCALE_RESOLUTIONS] },
					sceneId: { type: 'string' }
				},
				required: ['nodeId', 'targetResolution'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const targetResolution = reqEnum(input, 'targetResolution', UPSCALE_RESOLUTIONS);
				const sceneId = optString(input, 'sceneId');
				const outcome = await editor.ai.upscale({
					nodeId,
					targetResolution,
					...(sceneId !== undefined ? { sceneId } : {})
				});
				return ok({
					nodeId: outcome.nodeId,
					assetId: outcome.assetId,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'generate_perception_map',
			title: 'Generate Perception Map (AI)',
			description: 'Generate a segmentation, depth, or surface normals perception map as a guide layer.',
			inputSchema: {
				type: 'object',
				properties: {
					kind: { type: 'string', enum: [...PERCEPTION_KINDS] },
					prompt: { type: 'string' },
					nodeId: { type: 'string' },
					sceneId: { type: 'string' }
				},
				required: ['kind'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const kind = reqEnum(input, 'kind', PERCEPTION_KINDS);
				const prompt = optString(input, 'prompt');
				const nodeId = optString(input, 'nodeId');
				const sceneId = optString(input, 'sceneId');
				const outcome = await editor.ai.generatePerceptionMap({
					kind,
					...(prompt !== undefined ? { prompt } : {}),
					...(nodeId !== undefined ? { nodeId } : {}),
					...(sceneId !== undefined ? { sceneId } : {})
				});
				return ok({
					nodeId: outcome.nodeId,
					assetId: outcome.assetId,
					kind,
					...(outcome.interactionId !== undefined ? { interactionId: outcome.interactionId } : {})
				});
			}
		}),
		defineTool('ai', {
			name: 'export_layer_png',
			title: 'Export Layer PNG',
			description: 'Export a single layer as a base64 PNG/JPEG/WebP data URL.',
			inputSchema: {
				type: 'object',
				properties: {
					layerId: { type: 'string' },
					sceneId: { type: 'string' },
					scale: { type: 'number', exclusiveMinimum: 0 },
					format: { type: 'string', enum: [...EXPORT_FORMATS] },
					includeBackground: { type: 'boolean' }
				},
				required: ['layerId'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: true },
			async execute(input) {
				const layerId = reqString(input, 'layerId');
				const sceneId = optString(input, 'sceneId');
				const scale = optNumber(input, 'scale', { min: 0.01 });
				const format = optEnum(input, 'format', EXPORT_FORMATS);
				const includeBackground = optBoolean(input, 'includeBackground');
				const blob = await editor.export.layerPng(layerId, {
					...(sceneId !== undefined ? { sceneId } : {}),
					...(scale !== undefined ? { scale } : {}),
					...(format !== undefined ? { format } : {}),
					...(includeBackground !== undefined ? { includeBackground } : {})
				});
				const bytes = new Uint8Array(await blob.arrayBuffer());
				const mime = blob.type || 'image/png';
				return ok({
					layerId,
					mime,
					bytes: bytes.length,
					dataUrl: `data:${mime};base64,${encodeBase64(bytes)}`
				});
			}
		}),
		defineTool('ai', {
			name: 'compare_models',
			title: 'Compare Models (AI)',
			description: 'Run the same image prompt across multiple AI models side by side and optionally insert successful outputs as named layers.',
			inputSchema: {
				type: 'object',
				properties: {
					models: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1 },
					prompt: { type: 'string', minLength: 1 },
					aspectRatio: { type: 'string', enum: [...ASPECT_RATIOS] },
					resolution: { type: 'string', enum: [...RESOLUTIONS] },
					thinkingLevel: { type: 'string', enum: [...THINKING_LEVELS] },
					insertAsLayers: { type: 'boolean' },
					sceneId: { type: 'string' }
				},
				required: ['models', 'prompt'],
				additionalProperties: false
			},
			annotations: { openWorldHint: true },
			async execute(input) {
				const models = optStringArray(input, 'models', { minLength: 1, nonEmptyItems: true });
				if (!models) throw new WebMcpInputError('"models" is required', { field: 'models' });
				const prompt = reqString(input, 'prompt', { minLength: 1 });
				const aspectRatio = optEnum(input, 'aspectRatio', ASPECT_RATIOS);
				const resolution = optEnum(input, 'resolution', RESOLUTIONS);
				const thinkingLevel = optEnum(input, 'thinkingLevel', THINKING_LEVELS);
				const insertAsLayers = optBoolean(input, 'insertAsLayers');
				const sceneId = optString(input, 'sceneId');
				const comparison = await editor.ai.compare({
					models,
					prompt,
					...(aspectRatio !== undefined ? { aspectRatio } : {}),
					...(resolution !== undefined ? { resolution } : {}),
					...(thinkingLevel !== undefined ? { thinkingLevel } : {})
				});
				const inserted = insertAsLayers
					? await editor.ai.insertComparisonLayers(comparison.entries, {
							...(sceneId !== undefined ? { sceneId } : {})
						})
					: undefined;
				return ok({
					prompt: comparison.prompt,
					totalEstimatedMicroUsd: comparison.totalEstimatedMicroUsd,
					entries: comparison.entries.map((entry) => ({
						model: entry.model,
						ok: entry.error === undefined && (entry.result?.assets.length ?? 0) > 0,
						latencyMs: entry.latencyMs,
						adaptations: entry.adaptations,
						assetCount: entry.result?.assets.length ?? 0,
						...(entry.result?.estimatedMicroUsd !== undefined ? { estimatedMicroUsd: entry.result.estimatedMicroUsd } : {}),
						...(entry.error !== undefined ? { error: entry.error } : {})
					})),
					...(inserted
						? {
								layerIds: inserted.layerIds,
								nodeIds: inserted.nodeIds,
								assetIds: inserted.assetIds,
								appliedModels: inserted.appliedModels
							}
						: {})
				});
			}
		})
	];
}
