import type { Editor } from '@canvasforge/editor';
import { isWebMcpSupported, resolveModelContext } from './context.js';
import { createAiTools } from './tools/ai.js';
import { createElementTools } from './tools/elements.js';
import { createExportTools } from './tools/export.js';
import { createInspectTools } from './tools/inspect.js';
import { createNavigateTools } from './tools/navigate.js';
import { createSceneTools } from './tools/scenes.js';
import type { BuiltTool } from './tools/shared.js';
import { createStoryboardTools } from './tools/storyboard.js';
import { createTemplateTools } from './tools/templates.js';
import { createTimelineTools } from './tools/timeline.js';
import type {
	WebMcpCategory,
	WebMcpConfirmRequest,
	WebMcpRegistration,
	WebMcpRegistrationOptions,
	WebMcpToolClient,
	WebMcpToolDefinition,
	WebMcpToolResult,
	WebMcpToolsetOptions
} from './types.js';
import { fail, runTool } from './validate.js';

const DEFAULT_PREFIX = 'canvasforge_';
const DEFAULT_MAX_SNAPSHOT_SIDE = 1280;

function isAbortError(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		'name' in err &&
		(err as { name?: unknown }).name === 'AbortError'
	);
}

interface ToolEntry {
	readonly rawName: string;
	readonly category: WebMcpCategory | 'custom';
	readonly definition: WebMcpToolDefinition;
}

function wrapDestructive(
	entry: ToolEntry,
	confirm: NonNullable<WebMcpToolsetOptions['confirm']>
): WebMcpToolDefinition {
	if (entry.definition.annotations?.destructiveHint !== true) {
		return entry.definition;
	}
	const base = entry.definition;
	return {
		...base,
		execute(input: unknown, client?: WebMcpToolClient) {
			return runTool(async () => {
				const req: WebMcpConfirmRequest = {
					toolName: base.name,
					rawName: entry.rawName,
					category: entry.category,
					description: base.description,
					input
				};
				const runConfirm = () => confirm(req);
				const allowed = client?.requestUserInteraction
					? await client.requestUserInteraction(runConfirm)
					: await runConfirm();
				if (!allowed) {
					return fail('cancelled', `Action "${base.name}" was cancelled by user`, {
						toolName: base.name
					});
				}
				return (await base.execute(input, client)) as WebMcpToolResult;
			});
		}
	};
}

/**
 * Build the filtered, prefixed list of CanvasForge WebMCP tool definitions for an {@link Editor}.
 *
 * Rejects duplicate tool names (for example between built-in tools and `extraTools`) by throwing an `Error`.
 */
export function createWebMcpToolset(
	editor: Editor,
	options: WebMcpToolsetOptions = {}
): readonly WebMcpToolDefinition[] {
	const prefix = options.prefix ?? DEFAULT_PREFIX;
	const maxSnapshotSide = options.maxSnapshotSide ?? DEFAULT_MAX_SNAPSHOT_SIDE;
	if (!Number.isFinite(maxSnapshotSide) || maxSnapshotSide <= 0) {
		throw new RangeError(`maxSnapshotSide must be a finite positive number, got ${String(maxSnapshotSide)}`);
	}

	const built: BuiltTool[] = [
		...createInspectTools(editor),
		...createNavigateTools(editor),
		...createSceneTools(editor),
		...createElementTools(editor),
		...createTimelineTools(editor),
		...createTemplateTools(editor),
		...createStoryboardTools(editor),
		...createExportTools(editor, maxSnapshotSide),
		...(editor.ai.available ? createAiTools(editor) : [])
	];

	const categoryFilter = options.categories ? new Set(options.categories) : null;
	const entries: ToolEntry[] = [];
	for (const item of built) {
		if (categoryFilter && !categoryFilter.has(item.category)) continue;
		entries.push({
			rawName: item.rawName,
			category: item.category,
			definition: {
				...item.definition,
				name: `${prefix}${item.rawName}`
			}
		});
	}

	if (options.extraTools) {
		for (const extra of options.extraTools) {
			entries.push({
				rawName: extra.name,
				category: 'custom',
				definition: extra
			});
		}
	}

	const includeSet = options.include ? new Set(options.include) : null;
	const excludeSet = options.exclude ? new Set(options.exclude) : null;
	const seen = new Set<string>();
	const result: WebMcpToolDefinition[] = [];

	for (const entry of entries) {
		if (options.readOnly && entry.definition.annotations?.readOnlyHint !== true) continue;
		if (includeSet && !includeSet.has(entry.definition.name) && !includeSet.has(entry.rawName)) continue;
		if (excludeSet && (excludeSet.has(entry.definition.name) || excludeSet.has(entry.rawName))) continue;
		if (seen.has(entry.definition.name)) {
			throw new Error(`Duplicate WebMCP tool name: "${entry.definition.name}"`);
		}
		seen.add(entry.definition.name);
		result.push(options.confirm ? wrapDestructive(entry, options.confirm) : entry.definition);
	}

	return Object.freeze(result);
}

/**
 * Register the CanvasForge WebMCP toolset onto a W3C `ModelContext` (`document.modelContext` or
 * `navigator.modelContext` by default) and return an idempotent {@link WebMcpRegistration} handle.
 */
export function registerWebMcpTools(
	editor: Editor,
	options: WebMcpRegistrationOptions = {}
): WebMcpRegistration {
	const tools = createWebMcpToolset(editor, options);
	const toolNames = Object.freeze(tools.map((tool) => tool.name));
	const modelContext = resolveModelContext(options.modelContext);
	let disposed = false;

	if (!isWebMcpSupported(modelContext) || modelContext === null) {
		return {
			supported: false,
			tools,
			toolNames,
			modelContext: null,
			get disposed() {
				return disposed;
			},
			dispose() {
				disposed = true;
			}
		};
	}

	const controller = new AbortController();
	const registeredNames: string[] = [];

	const dispose = (): void => {
		if (disposed) return;
		disposed = true;
		options.signal?.removeEventListener('abort', dispose);
		controller.abort();
		if (typeof modelContext.unregisterTool === 'function') {
			for (const name of registeredNames) {
				try {
					void Promise.resolve(modelContext.unregisterTool(name)).catch(() => undefined);
				} catch {
					// Ignore legacy unregister errors during teardown.
				}
			}
		}
	};

	if (options.signal?.aborted) {
		dispose();
		return {
			supported: true,
			tools,
			toolNames,
			modelContext,
			get disposed() {
				return disposed;
			},
			dispose
		};
	}

	options.signal?.addEventListener('abort', dispose, { once: true });

	for (const tool of tools) {
		registeredNames.push(tool.name);
		try {
			Promise.resolve(modelContext.registerTool(tool, { signal: controller.signal })).catch((err: unknown) => {
				if (controller.signal.aborted && isAbortError(err)) return;
				options.onError?.(err, tool.name);
			});
		} catch (err: unknown) {
			if (controller.signal.aborted && isAbortError(err)) continue;
			options.onError?.(err, tool.name);
		}
	}

	return {
		supported: true,
		tools,
		toolNames,
		modelContext,
		get disposed() {
			return disposed;
		},
		dispose
	};
}
