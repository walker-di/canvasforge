# @canvasforge/webmcp

W3C WebMCP (`document.modelContext` / `navigator.modelContext`) toolset and registration helpers for driving a [`@canvasforge/editor`](../editor/README.md) instance from browser AI agents.

## Install

```sh
npm install @canvasforge/webmcp@next
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Depends only on `@canvasforge/core`, `@canvasforge/editor`, and `@canvasforge/storyboard` with zero external runtime dependencies.

## Quick start

```ts
import { registerWebMcpTools } from '@canvasforge/webmcp';

const registration = registerWebMcpTools(editor, {
	prefix: 'canvasforge_',
	confirm: async (req) => window.confirm(`Allow ${req.toolName}?`)
});

// Later, on unmount or teardown:
registration.dispose();
```

If neither `document.modelContext` nor `navigator.modelContext` is available (for example during SSR or in browsers without WebMCP), `registerWebMcpTools` returns `{ supported: false, ... }` safely without throwing.

## Protocol & context discovery

- `resolveModelContext(explicit?)`: returns `explicit` when passed (or `null` when passed `null` or an invalid object), otherwise inspects `document.modelContext` first and falls back to `navigator.modelContext` with SSR-safe checks.
- `isWebMcpSupported(explicit?)`: checks whether the resolved context exposes `registerTool`.
- `registerWebMcpTools(editor, options?)`: passes `{ signal }` (`AbortController`) to `registerTool`, suppresses `AbortError` rejections caused by disposal, forwards non-abort registration errors to `options.onError`, wires an optional external `options.signal`, and provides an idempotent `dispose()` that aborts and invokes optional legacy `unregisterTool(name)`.

## Options & safety controls

- `prefix`: string prepended to built-in tool names (default `'canvasforge_'`).
- `categories`: subset of `WEBMCP_CATEGORIES` (`'inspect'`, `'navigate'`, `'scenes'`, `'elements'`, `'timeline'`, `'templates'`, `'storyboard'`, `'export'`).
- `readOnly`: when `true`, registers only tools annotated with `readOnlyHint: true`.
- `include` / `exclude`: allow-list / deny-list matching either raw names (`'get_node'`) or prefixed names (`'canvasforge_get_node'`).
- `extraTools`: host-defined `WebMcpToolDefinition` entries (duplicate tool names throw an `Error`).
- `maxSnapshotSide`: maximum pixel side length for `export_snapshot` (default `1280`).
- `confirm`: optional confirmation gate for destructive tools (`destructiveHint: true`). Executed inside `client?.requestUserInteraction?.(...)` when provided by the WebMCP host; returning `false` returns `{ ok: false, code: 'cancelled', ... }`.

## Tool categories (52 built-in tools)

| Category | Tools |
|---|---|
| `inspect` | `get_editor_state`, `get_document_summary`, `get_scene_tree`, `get_node`, `find_nodes` |
| `navigate` | `select_nodes`, `select_scene`, `seek`, `set_playback`, `set_zoom`, `undo`, `redo` |
| `scenes` | `update_document`, `add_scene`, `duplicate_scene`, `update_scene`, `move_scene`, `remove_scene`, `add_layer`, `update_layer`, `remove_layer` |
| `elements` | `insert_element`, `insert_model3d`, `import_svg`, `update_nodes`, `set_text_content`, `remove_nodes`, `set_mask`, `clear_mask`, `set_filters`, `set_effects`, `set_procedural_params`, `get_svg_palette`, `recolor_svg` |
| `timeline` | `set_clip_window`, `set_keyframe`, `delete_keyframes`, `set_camera` |
| `templates` | `define_variable`, `update_variable`, `remove_variable`, `bind_variable`, `set_template_preview` |
| `storyboard` | `list_cuts`, `update_storyboard_meta`, `renumber_cuts`, `export_storyboard` |
| `export` | `export_snapshot`, `export_svg`, `export_json`, `plan_export`, `replace_document` |

Every tool validates inputs at runtime (`WebMcpInputError`) and formats `CommandError`, `TemplateError`, `SvgSanitizeError`, `RangeError`, and `Error` into structured `{ ok: false, code, message, details? }` responses without leaking unhandled exceptions.

## Tests

- Node unit tests: `bunx vitest run --project core packages/webmcp`
- Chromium browser integration test: `bunx vitest run --project editor packages/webmcp/test/webmcp.browser.test.ts`
