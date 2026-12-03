import { CommandError, findScene, type AssetRef, type CFDocument, type Scene } from '@canvasforge/core';
import type { Editor } from '@canvasforge/editor';
import type {
	WebMcpCategory,
	WebMcpJsonSchema,
	WebMcpToolAnnotations,
	WebMcpToolClient,
	WebMcpToolDefinition,
	WebMcpToolResult
} from '../types.js';
import { WebMcpInputError, asRecord, optNumber, reqNumber, runTool } from '../validate.js';

export interface BuiltTool {
	readonly rawName: string;
	readonly category: WebMcpCategory;
	readonly definition: WebMcpToolDefinition;
}

export interface ToolSpec {
	readonly name: string;
	readonly title?: string | undefined;
	readonly description: string;
	readonly inputSchema: WebMcpJsonSchema;
	readonly annotations?: WebMcpToolAnnotations | undefined;
	execute(input: Record<string, unknown>, client?: WebMcpToolClient): Promise<WebMcpToolResult> | WebMcpToolResult;
}

export function defineTool(category: WebMcpCategory, spec: ToolSpec): BuiltTool {
	return {
		rawName: spec.name,
		category,
		definition: {
			name: spec.name,
			...(spec.title !== undefined ? { title: spec.title } : {}),
			description: spec.description,
			inputSchema: spec.inputSchema,
			...(spec.annotations !== undefined ? { annotations: spec.annotations } : {}),
			execute(rawInput: unknown, client?: WebMcpToolClient) {
				return runTool(() => {
					const obj = asRecord(rawInput === undefined ? {} : rawInput);
					return spec.execute(obj, client);
				});
			}
		}
	};
}

export function requireSceneInDoc(doc: CFDocument, sceneId: string): { scene: Scene; index: number } {
	const found = findScene(doc, sceneId);
	if (!found) throw new CommandError('not_found', `scene "${sceneId}" not found`);
	return found;
}

export function resolveTargetSceneId(editor: Editor, explicitSceneId?: string): string {
	return explicitSceneId ?? editor.getState().activeSceneId;
}

export function ensureActiveScene(editor: Editor, sceneId?: string): string {
	const targetId = resolveTargetSceneId(editor, sceneId);
	if (targetId !== editor.getState().activeSceneId) {
		editor.selectScene(targetId);
	}
	return targetId;
}

export function parsePoint(raw: unknown, field = 'center'): { x: number; y: number } {
	const obj = asRecord(raw, field);
	return {
		x: reqNumber(obj, 'x'),
		y: reqNumber(obj, 'y')
	};
}

export function parseStringMap(raw: unknown, field: string): Record<string, string> {
	const obj = asRecord(raw, field);
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(obj)) {
		if (typeof value !== 'string') {
			throw new WebMcpInputError(`"${field}.${key}" must be a string`, { field: `${field}.${key}` });
		}
		out[key] = value;
	}
	return out;
}

export function parseOptionalNumber(raw: unknown, field: string): number | undefined {
	if (raw === undefined) return undefined;
	return optNumber({ [field]: raw }, field);
}

/** Convert JSON `null` values in an object (one level or nested plain objects) to `undefined` for store patches. */
export function nullToUndefinedShallow(obj: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(obj)) {
		if (value === null) {
			out[key] = undefined;
		} else if (typeof value === 'object' && !Array.isArray(value)) {
			out[key] = nullToUndefinedShallow(value as Record<string, unknown>);
		} else {
			out[key] = value;
		}
	}
	return out;
}

export function summarizeDataUrl(src: string): string {
	if (!src.startsWith('data:')) return src;
	const comma = src.indexOf(',');
	const header = comma >= 0 ? src.slice(0, comma) : 'data:';
	return `${header};[stripped ${src.length} chars]`;
}

export function classifyAssetSrc(src: string): 'data' | 'asset' | 'blob' | 'url' {
	if (src.startsWith('data:')) return 'data';
	if (src.startsWith('asset:')) return 'asset';
	if (src.startsWith('blob:')) return 'blob';
	return 'url';
}

export function summarizeAsset(asset: AssetRef): Record<string, unknown> {
	return {
		id: asset.id,
		kind: asset.kind,
		mime: asset.mime,
		srcKind: classifyAssetSrc(asset.src),
		src: summarizeDataUrl(asset.src),
		...(asset.bytes !== undefined ? { bytes: asset.bytes } : {}),
		...(asset.sha256 !== undefined ? { sha256: asset.sha256 } : {}),
		...(asset.width !== undefined ? { width: asset.width } : {}),
		...(asset.height !== undefined ? { height: asset.height } : {}),
		...(asset.durationMs !== undefined ? { durationMs: asset.durationMs } : {}),
		...(asset.hasAudio !== undefined ? { hasAudio: asset.hasAudio } : {})
	};
}
