import { encodeBase64, parseDocument, totalDurationMs } from '@canvasforge/core';
import type { Editor, TemplateValues } from '@canvasforge/editor';
import {
	WebMcpInputError,
	asRecord,
	fail,
	ok,
	optBoolean,
	optEnum,
	optInt,
	optNumber,
	optString
} from '../validate.js';
import {
	defineTool,
	parseStringMap,
	requireSceneInDoc,
	resolveTargetSceneId,
	summarizeDataUrl,
	type BuiltTool
} from './shared.js';

const SNAPSHOT_FORMATS = ['png', 'jpeg', 'webp'] as const;
const EXPORT_PLAN_TARGETS = ['all', 'hyperframes', 'video'] as const;
const VIDEO_FORMATS = ['mp4', 'webm'] as const;

function parseOptionalVariables(raw: unknown): TemplateValues | null | undefined {
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	return parseStringMap(raw, 'variables');
}

function stripJsonDataUrls(docObj: Record<string, unknown>): { sanitized: Record<string, unknown>; stripped: number } {
	let stripped = 0;
	const rawAssets = docObj['assets'];
	if (rawAssets && typeof rawAssets === 'object' && !Array.isArray(rawAssets)) {
		const nextAssets: Record<string, unknown> = {};
		for (const [assetId, assetVal] of Object.entries(rawAssets as Record<string, unknown>)) {
			if (assetVal && typeof assetVal === 'object' && !Array.isArray(assetVal)) {
				const rec = { ...(assetVal as Record<string, unknown>) };
				if (typeof rec['src'] === 'string' && rec['src'].startsWith('data:')) {
					rec['src'] = summarizeDataUrl(rec['src']);
					stripped++;
				}
				nextAssets[assetId] = rec;
			} else {
				nextAssets[assetId] = assetVal;
			}
		}
		return { sanitized: { ...docObj, assets: nextAssets }, stripped };
	}
	return { sanitized: docObj, stripped };
}

export function createExportTools(editor: Editor, maxSnapshotSide: number): BuiltTool[] {
	return [
		defineTool('export', {
			name: 'export_snapshot',
			title: 'Export Snapshot',
			description: 'Render a raster snapshot (PNG/JPEG/WebP) of a scene, capped by `maxSnapshotSide`, returning base64 dataUrl and dimensions.',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string' },
					atMs: { type: 'number', minimum: 0 },
					scale: { type: 'number', exclusiveMinimum: 0 },
					format: { type: 'string', enum: [...SNAPSHOT_FORMATS] },
					variables: { type: ['object', 'null'], additionalProperties: { type: 'string' } },
					strictVariables: { type: 'boolean' }
				},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true },
			async execute(input) {
				const doc = editor.store.get();
				const sceneId = resolveTargetSceneId(editor, optString(input, 'sceneId'));
				const { scene } = requireSceneInDoc(doc, sceneId);
				const atMs = optNumber(input, 'atMs', { min: 0 });
				const requestedScale = optNumber(input, 'scale', { min: 0.0001 }) ?? 1;
				const format = optEnum(input, 'format', SNAPSHOT_FORMATS) ?? 'png';
				const variables = parseOptionalVariables(input['variables']);
				const strictVariables = optBoolean(input, 'strictVariables');

				const sceneWidth = scene.width ?? doc.width;
				const sceneHeight = scene.height ?? doc.height;
				const longestSide = Math.max(sceneWidth, sceneHeight);
				const effectiveScale =
					longestSide * requestedScale > maxSnapshotSide
						? maxSnapshotSide / longestSide
						: requestedScale;

				const blob = await editor.export.png({
					sceneId,
					scale: effectiveScale,
					format,
					...(atMs !== undefined ? { atMs } : {}),
					...(variables !== undefined ? { variables } : {}),
					...(strictVariables !== undefined ? { strictVariables } : {})
				});
				const bytes = new Uint8Array(await blob.arrayBuffer());
				const mime = blob.type || `image/${format}`;
				const dataUrl = `data:${mime};base64,${encodeBase64(bytes)}`;
				const width = Math.max(1, Math.round(sceneWidth * effectiveScale));
				const height = Math.max(1, Math.round(sceneHeight * effectiveScale));
				return ok({
					mime,
					width,
					height,
					bytes: bytes.byteLength,
					dataUrl
				});
			}
		}),
		defineTool('export', {
			name: 'export_svg',
			title: 'Export SVG',
			description: 'Export the active or specified scene as an SVG document when an SVG exporter is configured.',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string' },
					variables: { type: ['object', 'null'], additionalProperties: { type: 'string' } }
				},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true },
			async execute(input) {
				if (!editor.export.svgAvailable) {
					return fail('unsupported', 'SVG export is unavailable: no svgExporter was configured on this editor');
				}
				const sceneId = optString(input, 'sceneId');
				const variables = parseOptionalVariables(input['variables']);
				const result = await editor.export.svg({
					...(sceneId !== undefined ? { sceneId } : {}),
					...(variables !== undefined ? { variables } : {})
				});
				return ok({
					svg: result.svg,
					warnings: result.warnings
				});
			}
		}),
		defineTool('export', {
			name: 'export_json',
			title: 'Export Document JSON',
			description: 'Export the canonical CanvasForge document JSON, summarizing embedded `data:` URLs unless `includeDataUrls: true`.',
			inputSchema: {
				type: 'object',
				properties: {
					includeDataUrls: { type: 'boolean', description: 'Keep raw data: URLs in asset.src (default false).' },
					variables: { type: 'object', additionalProperties: { type: 'string' } }
				},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute(input) {
				const includeDataUrls = optBoolean(input, 'includeDataUrls') ?? false;
				const variables =
					input['variables'] !== undefined ? parseStringMap(input['variables'], 'variables') : undefined;
				const rawJson = editor.export.json(variables);
				if (includeDataUrls) {
					return ok({ json: rawJson, includeDataUrls: true, strippedDataUrls: 0 });
				}
				const parsed = JSON.parse(rawJson) as Record<string, unknown>;
				const { sanitized, stripped } = stripJsonDataUrls(parsed);
				return ok({
					json: JSON.stringify(sanitized, null, 2),
					includeDataUrls: false,
					strippedDataUrls: stripped
				});
			}
		}),
		defineTool('export', {
			name: 'plan_export',
			title: 'Plan Export',
			description: 'Inspect export capabilities and compute preflight plans for HyperFrames editable export and/or MP4/WebM video export.',
			inputSchema: {
				type: 'object',
				properties: {
					target: { type: 'string', enum: [...EXPORT_PLAN_TARGETS] },
					videoFormat: { type: 'string', enum: [...VIDEO_FORMATS] },
					width: { type: 'integer', minimum: 2 },
					height: { type: 'integer', minimum: 2 },
					fps: { type: 'integer', minimum: 1 },
					audio: { type: 'boolean' },
					variables: { type: ['object', 'null'], additionalProperties: { type: 'string' } }
				},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true },
			async execute(input) {
				const target = optEnum(input, 'target', EXPORT_PLAN_TARGETS) ?? 'all';
				const videoFormat = optEnum(input, 'videoFormat', VIDEO_FORMATS) ?? 'mp4';
				const width = optInt(input, 'width', { min: 2 });
				const height = optInt(input, 'height', { min: 2 });
				const fps = optInt(input, 'fps', { min: 1 });
				const audio = optBoolean(input, 'audio');
				const variables = parseOptionalVariables(input['variables']);

				const result: Record<string, unknown> = {
					target,
					hyperframesAvailable: editor.export.hyperframesAvailable,
					videoAvailable: editor.export.videoAvailable,
					svgAvailable: editor.export.svgAvailable,
					pdfAvailable: editor.export.pdfAvailable
				};
				const warnings: string[] = [];

				if (target === 'hyperframes' || target === 'all') {
					if (!editor.export.hyperframesAvailable) {
						if (target === 'hyperframes') {
							return fail('unsupported', 'HyperFrames export is unavailable on this editor');
						}
						warnings.push('hyperframes export is unavailable');
					} else {
						try {
							result['hyperframes'] = await editor.export.planHyperframes(
								variables !== undefined ? { variables } : undefined
							);
						} catch (err) {
							if (target === 'hyperframes') throw err;
							warnings.push(`hyperframes plan failed: ${err instanceof Error ? err.message : String(err)}`);
						}
					}
				}

				if (target === 'video' || target === 'all') {
					if (!editor.export.videoAvailable) {
						if (target === 'video') {
							return fail('unsupported', 'Video export is unavailable on this editor');
						}
						warnings.push('video export is unavailable');
					} else {
						try {
							result['video'] = await editor.export.planVideo({
								format: videoFormat,
								...(width !== undefined ? { width } : {}),
								...(height !== undefined ? { height } : {}),
								...(fps !== undefined ? { fps } : {}),
								...(audio !== undefined ? { audio } : {})
							});
						} catch (err) {
							if (target === 'video') throw err;
							warnings.push(`video plan failed: ${err instanceof Error ? err.message : String(err)}`);
						}
					}
				}

				if (warnings.length > 0) result['warnings'] = warnings;
				return ok(result);
			}
		}),
		defineTool('export', {
			name: 'replace_document',
			title: 'Replace Document',
			description: 'Validate a full CanvasForge document JSON object via `parseDocument` and replace the current document (resets undo history).',
			inputSchema: {
				type: 'object',
				properties: {
					document: { type: 'object', description: 'Complete CanvasForge v1.0 document JSON object.' }
				},
				required: ['document'],
				additionalProperties: false
			},
			annotations: { destructiveHint: true },
			execute(input) {
				if (!('document' in input) || input['document'] === undefined) {
					throw new WebMcpInputError('"document" is required', { field: 'document' });
				}
				const rawDoc = asRecord(input['document'], 'document');
				const parsed = parseDocument(rawDoc);
				if (!parsed.ok) {
					return fail('invalid_document', 'Document failed schema validation', { issues: parsed.issues });
				}
				editor.replaceDocument(parsed.value);
				return ok({
					id: parsed.value.id,
					title: parsed.value.title,
					sceneCount: parsed.value.scenes.length,
					durationMs: totalDurationMs(parsed.value),
					activeSceneId: editor.getState().activeSceneId
				});
			}
		})
	];
}
