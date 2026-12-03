// Samples of docs/guides/webmcp.md. They are type-checked by `bun run check:docs` and run in Node (examples/guides/test).
// #region register
import type { Editor } from '@canvasforge/editor';
import {
	createWebMcpToolset,
	isWebMcpSupported,
	registerWebMcpTools,
	type WebMcpModelContext,
	type WebMcpRegistration,
	type WebMcpToolDefinition
} from '@canvasforge/webmcp';

/**
 * Registers the 52 built-in CanvasForge tools on `document.modelContext ?? navigator.modelContext`.
 * Safe in SSR or browsers without WebMCP (returns `{ supported: false, ... }` without throwing).
 */
export function attachEditorWebMcp(editor: Editor, signal?: AbortSignal): WebMcpRegistration {
	if (!isWebMcpSupported()) {
		return registerWebMcpTools(editor, { modelContext: null });
	}
	return registerWebMcpTools(editor, {
		signal,
		onError: (error, toolName) => console.warn(`WebMCP registration failed for ${toolName}`, error)
	});
}
// #endregion register

// #region filter-confirm
/** Registers a read-only subset (`inspect` and `storyboard`) under a custom prefix. */
export function registerReadOnlyInspector(editor: Editor, modelContext?: WebMcpModelContext | null): WebMcpRegistration {
	return registerWebMcpTools(editor, {
		modelContext,
		prefix: 'cf_read_',
		categories: ['inspect', 'storyboard'],
		readOnly: true
	});
}

/**
 * Registers authoring tools with a confirmation gate for destructive actions (`remove_nodes`,
 * `remove_scene`, `remove_layer`, `remove_variable`, `replace_document`). When the host supplies
 * `ModelContextClient.requestUserInteraction`, `registerWebMcpTools` runs `confirm` inside it.
 */
export function registerGuardedAuthoring(
	editor: Editor,
	askUser: (message: string) => Promise<boolean> | boolean,
	modelContext?: WebMcpModelContext | null
): WebMcpRegistration {
	return registerWebMcpTools(editor, {
		modelContext,
		prefix: 'canvasforge_',
		categories: ['inspect', 'navigate', 'scenes', 'elements', 'export'],
		confirm: async (req) => askUser(`Allow ${req.toolName} (${req.category})?`)
	});
}
// #endregion filter-confirm

// #region custom-tool
/** Builds a filtered CanvasForge toolset with a host-specific tool appended via `extraTools`. */
export function buildHostToolset(
	editor: Editor,
	onSaveProject: () => Promise<{ id: string }>
): readonly WebMcpToolDefinition[] {
	const saveTool: WebMcpToolDefinition = {
		name: 'host_save_project',
		title: 'Save Project',
		description: 'Persist the current CanvasForge document to the host workspace.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: { idempotentHint: true },
		async execute(_input, client) {
			const confirmed = client?.requestUserInteraction
				? await client.requestUserInteraction(() => true)
				: true;
			if (!confirmed) return { ok: false, code: 'cancelled', message: 'Save cancelled' };
			const saved = await onSaveProject();
			return { ok: true, id: saved.id, revision: editor.getState().revision };
		}
	};

	return createWebMcpToolset(editor, {
		categories: ['inspect', 'elements', 'export'],
		extraTools: [saveTool]
	});
}
// #endregion custom-tool

// #region studio-view
export type StudioViewName = 'design' | 'board' | 'ekonte' | 'animatic';

/**
 * Lazily loads `@canvasforge/webmcp` only when `document.modelContext ?? navigator.modelContext` is present,
 * registers the built-in `canvasforge_*` tools plus Studio view tools, and aborts cleanly on teardown.
 */
export function connectStudioWebMcp(
	editor: Editor,
	viewAccess: { getView: () => StudioViewName; setView: (next: StudioViewName) => void }
): () => void {
	const controller = new AbortController();
	const globals = globalThis as {
		document?: { modelContext?: unknown };
		navigator?: { modelContext?: unknown };
	};
	const context = globals.document?.modelContext ?? globals.navigator?.modelContext;
	if (!context || typeof (context as { registerTool?: unknown }).registerTool !== 'function') {
		return () => controller.abort();
	}

	const views: readonly StudioViewName[] = ['design', 'board', 'ekonte', 'animatic'];
	void import('@canvasforge/webmcp').then(({ registerWebMcpTools }) => {
		if (controller.signal.aborted) return;
		const getViewTool: WebMcpToolDefinition = {
			name: 'canvasforge_get_studio_view',
			title: 'Get Studio View',
			description: 'Read the active Studio view (design, board, ekonte, or animatic).',
			inputSchema: { type: 'object', properties: {}, additionalProperties: false },
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute: () => ({ ok: true, view: viewAccess.getView() })
		};
		const setViewTool: WebMcpToolDefinition = {
			name: 'canvasforge_set_studio_view',
			title: 'Set Studio View',
			description: 'Switch the active Studio view between design, board, ekonte, and animatic.',
			inputSchema: {
				type: 'object',
				properties: { view: { type: 'string', enum: [...views] } },
				required: ['view'],
				additionalProperties: false
			},
			annotations: { idempotentHint: true },
			execute(input) {
				const raw = typeof input === 'object' && input !== null ? (input as { view?: unknown }).view : undefined;
				if (typeof raw !== 'string' || !views.includes(raw as StudioViewName)) {
					return { ok: false, code: 'invalid_input', message: `"view" must be one of: ${views.join(', ')}` };
				}
				viewAccess.setView(raw as StudioViewName);
				return { ok: true, view: viewAccess.getView() };
			}
		};
		registerWebMcpTools(editor, {
			signal: controller.signal,
			extraTools: [getViewTool, setViewTool]
		});
	});

	return () => controller.abort();
}
// #endregion studio-view
