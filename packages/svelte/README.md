# @canvasforge/svelte

Svelte 5 (runes) bindings for CanvasForge (plan §2.11, CF-107, CF-201, CF-202, CF-203, CF-204): a stage with direct manipulation (selection, handles, smart guides, crop, inline text editing, marquee, grouping), a scene strip, a playback bar and a minimal `<Studio>` shell over the framework-free [`@canvasforge/editor`](../editor/README.md) controller.

Peer dependencies: `svelte` `^5.0.0` and `pixi.js` `^8.23.0`. Components ship as `.svelte` files with `<script lang="ts">` (Svelte 5 compiles TypeScript natively), resolved through the `svelte` export condition like other Svelte libraries.

```svelte
<script lang="ts">
	import { createMemoryAssetLoader, type CFDocument } from '@canvasforge/editor';
	import { Studio } from '@canvasforge/svelte';

	let { initial }: { initial: CFDocument } = $props();
	let document = $state.raw(initial);
	const assets = createMemoryAssetLoader({ logo: '/logo.png' });
</script>

<div style="height: 100dvh">
	<Studio {document} {assets} onchange={(next) => (document = next)} />
</div>
```

## Components

| Component | Props | |
|---|---|---|
| `<Studio>` | `document`, `assets`, `fonts?`, `messages?`, `theme?` (`'light' \| 'dark' \| 'auto'`), `onchange?(doc)`, `options?` (other `createEditor` options), `bind:editor?`, `actions?` (snippet at the end of the header), `headingLevel?` (1-6, default 2), `pageShortcuts?` (default `false`) | Header bar (title, Undo, Redo, Export PNG, Export JSON; Group, Ungroup and Delete selected, enabled by the stage selection while paused, moving focus to the stage when they disable themselves; a "Snap to guides" toggle button (`aria-pressed`, disabled while playing); a status row with two live regions, one for export and document errors, one announcing the selection), stage, playback bar and scene strip. Creates the editor on mount and destroys it on unmount. Fills its parent's height. Renders no page landmarks (`header`, `main`, `footer`) so it fits inside a host layout; the title is an `h{headingLevel}`. |
| `<Stage>` | `editor`, `zoom?` (default `'fit'`), `messages?` | Moves `editor.canvas` and the editor's selection overlay into itself on a checkerboard backdrop. `role="group"` with an `aria-label` naming the active scene; the overlay inside is focusable (Tab reaches it) and shows a focus ring outside the canvas, on the stage backdrop. The canvas fits inside a 32 px margin, so selection handles and the rotate handle of a node at the canvas edge stay on screen. Fills its flex parent; it needs a definite size, because `'fit'` measures it. |
| `<SceneStrip>` | `editor`, `messages?` | Scenes with number, name, duration and transition. Click, Enter or Space selects; Left/Right/Home/End move focus (roving tabindex, one tab stop); `aria-current="true"` on the active scene. Add, Duplicate, Delete (disabled on the last scene), Move left/right act on the active scene. |
| `<PlaybackBar>` | `editor`, `messages?` | Play/Pause, `current / total` timecode and a range input over the document time (step = one frame). |
| `<EditorProvider>` | `editor`, `children` | Sets the editor context for `useEditor()`. `<Studio>` already provides one. |

`<Studio>` updates: `onchange(doc)` runs after every committed change (commands, undo, redo, direct store edits, and once per stage drag when it commits; the live updates during a drag are not reported). A new `document` prop that is not the document last reported replaces the editor's document (`replaceDocument`, history reset); passing back what `onchange` gave is a no-op. The editor works on a copy of the prop (`$state.snapshot`), so `$state` and `$state.raw` documents both work and the host's object is never frozen; the documents `onchange` reports are new and deep-frozen. A document the editor refuses (for example one without scenes) leaves the editor as it was and shows the error in the header status line.

Stage editing in `<Studio>` (CF-201, from `editor.interaction`): click selects (Shift toggles, Ctrl/Cmd picks inside groups), dragging moves the selection, a press on empty space draws a marquee, the 8 square handles resize (Shift keeps the ratio, Alt from the centre), the round handle rotates (snaps to 15° when close, Shift to 45°), Ctrl/Cmd on an edge handle skews, double-click enters a group. Moves and resizes snap to smart guides (CF-202: the canvas and other nodes' edges and centres within 6 CSS px, with equal-spacing hints) while "Snap to guides" is pressed; it starts from `options.snapping` (default on), and holding Ctrl/Cmd during a drag turns snapping off for that move. Crop (CF-203): the "Crop" toggle (`aria-pressed`; enabled for exactly one unlocked image or video whose asset declares its size, and not while playing), Enter on the stage or a double-click enter crop mode: drag inside the frame to move the image, drag a corner to scale it (Alt from the centre), arrows move it, Enter or Escape finish. Entering from the toggle moves focus to the stage, so arrows, Enter and Escape work at once. "Reset crop" removes the crop of that node (focus then moves to the stage, as the button disables itself). When the asset has no size the toggle stays disabled and says why (description, tooltip and the selection status line). The status line announces the start and end of crop mode (the end together with the new selection when a press outside or another selection ends it). Text (CF-204): with text nodes selected, or while editing one, the header shows a "Text formatting" group (`role="group"`, `data-cf-text-toolbar`): Bold, Italic, Underline, Strikethrough and Highlight toggles (`aria-pressed` `true`, `false` or `mixed` when the text differs; Highlight applies the highlight colour or removes it), Size (it always shows the size in effect: entries are clamped to 1-2000 px and one that is not applied is undone), Text colour and Highlight colour (named "not applied" when the text has no highlight); all disabled while playing and for locked text. On selected nodes they style the whole node (one undo step each); while editing they style the text selection, and pressing them (or a field's label) keeps the session, the focus and the selection. Alt+F10 in the text box moves focus to the group, keeping the session, and Escape there returns to the text. Double-click or Enter on a selected text node edits it in place; Escape or a press outside ends editing, and the session is one undo step. Undo and Redo in the header commit the session and then act. The status line announces the start and end of text editing. Tab from the text box ends editing. One drag is one undo step. Plain keys (arrows, Delete/Backspace, Escape) edit the selection only while focus is on the stage or the page body; Ctrl/Cmd shortcuts work from any Studio control. The interaction's strings come from `messages` (`canvasArea`, `selectionNone`, `selectionOne`, `selectionMany`, `cropStart`, `cropEnd`, `groupName`, `nodeTypes`; the Studio's own `crop`, `resetCrop`, `cropNeedsSize`, `textToolbar`, `bold`, `italic`, `underline`, `strikethrough`, `fontSize`, `textColor`, `backgroundColor`, `highlight`, `mixed`, `mixedField`, `noneField`, `textEditStart`, `textEditEnd`, `textEditor`) and follow it when it changes; the header's selection region announces selection changes, so the overlay's own live region is turned off (`options.interaction.announce` overrides that).

Keyboard in `<Studio>` (never while focus is in an input, textarea, select or editable element): keys go to `editor.handleKeydown` first (Delete/Backspace, arrows and Shift+arrows nudge, Ctrl/Cmd+A, Ctrl/Cmd+G and Shift+Ctrl/Cmd+G, Ctrl/Cmd+D, Ctrl/Cmd+] and [ with Shift for front/back, Escape), then to the Studio's own shortcuts: Space plays/pauses (not on buttons and links, which Space activates), Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z and Ctrl+Y redo, Page Up/Page Down select the previous/next scene. Keys count when focus is inside the Studio, or when nothing is focused (focus on the page body) and this Studio is the one the user last clicked or focused; clicking elsewhere on the page gives the keys back to the page, and with several Studios only the last-used one reacts. `pageShortcuts` lets a page that is only the Studio take body keys before the first interaction. Undo/redo shortcuts are not taken when there is nothing to undo or redo, so with `options={{ history: 'external' }}` they reach the host's own handler.

## Helpers

- `setEditorContext(editor)` / `useEditor()`: Svelte context; `useEditor()` throws when no ancestor provided an editor.
- `editorState(editor)`: `{ current }`, reactive in runes code (`svelte/store`'s `fromStore`). Inside a component `$editor` works too, because `editor.subscribe` follows the store contract.
- `en` (default), `ja`, `ptBR`, `locales` (`{ en, ja, 'pt-BR' }`): every visible string and `aria-label`. Components take partial overrides (`MessageOverrides`; `transitions` merges key by key). `resolveMessages(overrides, base?)` and `formatMessage(template, values)` are exported.

## Theming

Pure CSS custom properties, no Tailwind: `--cf-bg`, `--cf-panel`, `--cf-ink`, `--cf-muted`, `--cf-accent`, `--cf-on-accent` (text on the accent), `--cf-border`, `--cf-focus`, `--cf-stage` and `--cf-checker` (stage backdrop). `<Studio>` defines light defaults, dark defaults for `theme="dark"`, and follows `prefers-color-scheme` for `theme="auto"`. The defaults are declared with zero specificity, so a host rule such as `.cf-studio { --cf-accent: #b4232c; }` wins. The other components fall back to the light values when used outside `<Studio>`. Text and focus colours meet WCAG AA in both themes; every control has a visible focus ring.

## Checks and tests

- `bun run check:svelte` (root) runs `svelte-check` here and in `apps/studio`; it reads the editor's declaration files, so run `tsc -b` (`bun run build`) first. `bun run check` does both.
- ESLint lints `.svelte` files with `eslint-plugin-svelte`; the dependency-graph rule covers them, and `scripts/check-deps.ts` reads their `<script>` blocks. This package may import only `@canvasforge/editor` and `@canvasforge/storyboard`, which is why the editor re-exports the core and renderer types bindings need.
- Browser tests (`bun run test:browser`, Vitest project `svelte`): `test/*.test.ts` render `<Studio>` with the real PixiJS renderer in headless Chromium. `stage-editing.test.ts` drives the stage with Playwright clicks and drags and with PointerEvents at exact client coordinates: click, Shift-click, marquee, drag then one Undo, Shift corner resize, Shift rotate to 45°, Escape mid-drag, Ctrl+G / Shift+Ctrl+G and the header buttons, overlay placement at fit and zoom 2, the keyboard-only path and the Japanese strings.
- `bun run build` (in this folder, also `prepack`) packages `src/` into `dist/` with `@sveltejs/package`, which is what `exports` points at. The package is not part of `tsc -b`; the root `bun run build` (`tsc -b` then `build:svelte`) and CI build it, so the published shape is checked on every run.

## Not yet

Scene thumbnails in the strip (follow-up); font family and letter-spacing controls in the text group, panels and inspector (CF-208), timeline tracks, board, ekonte and animatic views (later milestones).
