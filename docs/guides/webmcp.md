---
title: WebMCP
---

# WebMCP

`@canvasforge/webmcp` exposes a W3C WebMCP toolset (52 built-in tools across 8 categories) and `ModelContext` registration helpers so browser AI agents can inspect, edit, animate, storyboard and export a CanvasForge [`@canvasforge/editor`](https://github.com/walker-di/canvasforge/tree/main/packages/editor#readme) instance.

## Browser support and context discovery

`registerWebMcpTools` resolves the host `ModelContext` through `resolveModelContext(explicit?)`:

1. If an explicit `modelContext` (object or `null`) is passed, global discovery is skipped.
2. Otherwise it checks `document.modelContext` first, then falls back to `navigator.modelContext`.
3. In WebMCP-capable browsers, `ModelContext` is exposed only in secure contexts (`https:` or `localhost`).

When neither context exposes `registerTool` (for example during server rendering or in browsers without WebMCP), `isWebMcpSupported()` returns `false` and `registerWebMcpTools` returns `{ supported: false, ... }` safely without throwing. Passing `options.signal` or calling `registration.dispose()` aborts the internal `AbortController` passed to `modelContext.registerTool(tool, { signal })`, ignores `AbortError` rejections caused by disposal, forwards any other registration error to `options.onError`, and calls legacy `unregisterTool(name)` when present.

## Quickstart

<!-- snippet: examples/guides/src/webmcp.ts#register -->
```ts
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
```

Call `registration.dispose()` (or abort the `AbortSignal` passed as `signal`) when the editor unmounts or the document session is replaced.

## Filtering, read-only mode and confirmation

Use `prefix` (default `'canvasforge_'`), `categories`, `readOnly`, `include`, `exclude` and `confirm` to scope what agents see and guard destructive changes:

<!-- snippet: examples/guides/src/webmcp.ts#filter-confirm -->
```ts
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
```

- `readOnly: true` keeps only the 12 built-in tools marked with `annotations.readOnlyHint === true` (`inspect`, `get_svg_palette`, `list_cuts`, `export_storyboard`, and the four non-destructive `export` tools).
- `include` and `exclude` accept either raw names (`'get_node'`) or prefixed names (`'canvasforge_get_node'`).
- `confirm` wraps every tool marked `annotations.destructiveHint === true` (`remove_nodes`, `remove_scene`, `remove_layer`, `remove_variable`, `replace_document`). When the browser host passes a `ModelContextClient`, `confirm` runs inside `client.requestUserInteraction(...)`; returning `false` cancels execution with `{ ok: false, code: 'cancelled' }`.
- `maxSnapshotSide` caps the longest pixel side returned by `export_snapshot` (default `1280`).

## Custom host tools

Use `createWebMcpToolset` (or `registerWebMcpTools` directly) with `extraTools` to append host-specific actions such as saving to your backend or switching application tabs. Duplicate tool names throw an `Error`:

<!-- snippet: examples/guides/src/webmcp.ts#custom-tool -->
```ts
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
```

## Studio and framework integration

To keep browsers without WebMCP at zero bundle cost, check `document.modelContext ?? navigator.modelContext` first and dynamically `import('@canvasforge/webmcp')` only when a context exists:

<!-- snippet: examples/guides/src/webmcp.ts#studio-view -->
```ts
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
```

- **Svelte 5:** run the helper inside `$effect` when `editor` is bound (`<Studio bind:editor bind:view />`) and return the cleanup callback so view changes stay live and session swaps dispose cleanly ([Framework bindings](./framework-bindings.md#svelte)).
- **React:** call `connectStudioWebMcp` (or `registerWebMcpTools`) inside `useEffect` once `useEditor()` resolves, returning `registration.dispose` ([Framework bindings](./framework-bindings.md#react)).
- **AI Maker Lab Storyboard (plan D15):** `StoryboardProject` remains the persisted source of truth (`schemaVersion` 1 or 2) with the CanvasForge document derived through one store and undo stack, so built-in `canvasforge_*` tools compose cleanly with host storyboard tools ([Storyboard views](./storyboard.md)).

## Built-in tool categories

All 52 built-in tools are grouped into 8 categories (`WEBMCP_CATEGORIES`). Under the default `'canvasforge_'` prefix, each tool is registered as `canvasforge_<rawName>`:

| Category | Count | Tools |
|---|---:|---|
| `inspect` | 5 | `get_editor_state` (RO), `get_document_summary` (RO), `get_scene_tree` (RO), `get_node` (RO), `find_nodes` (RO) |
| `navigate` | 7 | `select_nodes`, `select_scene`, `seek`, `set_playback`, `set_zoom`, `undo`, `redo` |
| `scenes` | 9 | `update_document`, `add_scene`, `duplicate_scene`, `update_scene`, `move_scene`, `remove_scene` (D), `add_layer`, `update_layer`, `remove_layer` (D) |
| `elements` | 13 | `insert_element`, `insert_model3d`, `import_svg`, `update_nodes`, `set_text_content`, `remove_nodes` (D), `set_mask`, `clear_mask`, `set_filters`, `set_effects`, `set_procedural_params`, `get_svg_palette` (RO), `recolor_svg` |
| `timeline` | 4 | `set_clip_window`, `set_keyframe`, `delete_keyframes`, `set_camera` |
| `templates` | 5 | `define_variable`, `update_variable`, `remove_variable` (D), `bind_variable`, `set_template_preview` |
| `storyboard` | 4 | `list_cuts` (RO), `update_storyboard_meta`, `renumber_cuts`, `export_storyboard` (RO) |
| `export` | 5 | `export_snapshot` (RO), `export_svg` (RO), `export_json` (RO), `plan_export` (RO), `replace_document` (D) |

*(RO = `readOnlyHint: true`; D = `destructiveHint: true`.)*

## Security invariants

Because agent tool arguments come from untrusted model output, `@canvasforge/webmcp` enforces the same boundaries as the rest of CanvasForge ([Security model](./security.md)):

- **SVG allow-list sanitisation:** `import_svg` passes raw markup through `editor.importSvg`, which runs core's allow-list sanitiser (`sanitizeSvgDetailed`) before storing the asset or creating the node. `<script>`, event handlers, `<foreignObject>`, external links and CSS at-rules are removed and returned in `warnings`.
- **Schema and input validation:** Every tool validates inputs at runtime (`WebMcpInputError`, `additionalProperties: false` in tool schemas), and `replace_document` validates the full document with `parseDocument` (`invalid_document` on failure). Errors (`WebMcpInputError`, `CommandError`, `TemplateError`, `SvgSanitizeError`, `RangeError`, `Error`) are converted by `formatError` into structured `{ ok: false, code, message, details? }` results instead of leaking unhandled exceptions.
- **Lock enforcement:** `remove_nodes` preserves locked nodes (reporting `skippedCount`), and `remove_layer` refuses if the layer or any node inside it is locked.
- **Single-step undo:** Document mutations run through `editor.commands` and store transactions so each tool call is a single undo entry (`undo` / `redo`), except `replace_document`, which replaces the document and resets history (`destructiveHint: true`).
- **No base64 asset leaks:** `get_document_summary` and `export_json` (with `includeDataUrls: false` by default) replace inline `data:` asset payloads with size summaries, and `export_snapshot` caps rendered image dimensions to `maxSnapshotSide` (default `1280` px).
