# @canvasforge/svelte

Svelte 5 (runes) bindings for CanvasForge (plan §2.11, CF-107): a stage, a scene strip, a playback bar and a minimal `<Studio>` shell over the framework-free [`@canvasforge/editor`](../editor/README.md) controller.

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
| `<Studio>` | `document`, `assets`, `fonts?`, `messages?`, `theme?` (`'light' \| 'dark' \| 'auto'`), `onchange?(doc)`, `options?` (other `createEditor` options), `bind:editor?`, `actions?` (snippet at the end of the header), `headingLevel?` (1-6, default 2), `pageShortcuts?` (default `false`) | Header bar (title, Undo, Redo, Export PNG, Export JSON), stage, playback bar and scene strip. Creates the editor on mount and destroys it on unmount. Fills its parent's height. Renders no page landmarks (`header`, `main`, `footer`) so it fits inside a host layout; the title is an `h{headingLevel}`. |
| `<Stage>` | `editor`, `zoom?` (default `'fit'`), `messages?` | Moves `editor.canvas` into itself on a checkerboard backdrop. `role="img"` with an `aria-label` naming the active scene. Fills its flex parent; it needs a definite size, because `'fit'` measures it. |
| `<SceneStrip>` | `editor`, `messages?` | Scenes with number, name, duration and transition. Click, Enter or Space selects; Left/Right/Home/End move focus (roving tabindex, one tab stop); `aria-current="true"` on the active scene. Add, Duplicate, Delete (disabled on the last scene), Move left/right act on the active scene. |
| `<PlaybackBar>` | `editor`, `messages?` | Play/Pause, `current / total` timecode and a range input over the document time (step = one frame). |
| `<EditorProvider>` | `editor`, `children` | Sets the editor context for `useEditor()`. `<Studio>` already provides one. |

`<Studio>` updates: `onchange(doc)` runs after every committed change (commands, undo, redo, direct store edits). A new `document` prop that is not the document last reported replaces the editor's document (`replaceDocument`, history reset); passing back what `onchange` gave is a no-op. The editor works on a copy of the prop (`$state.snapshot`), so `$state` and `$state.raw` documents both work and the host's object is never frozen; the documents `onchange` reports are new and deep-frozen. A document the editor refuses (for example one without scenes) leaves the editor as it was and shows the error in the header status line.

Keyboard in `<Studio>` (never while focus is in an input, textarea, select or editable element): Space plays/pauses (not on buttons and links, which Space activates), Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z and Ctrl+Y redo, Page Up/Page Down select the previous/next scene. Keys count when focus is inside the Studio, or when nothing is focused (focus on the page body) and this Studio is the one the user last clicked or focused; clicking elsewhere on the page gives the keys back to the page, and with several Studios only the last-used one reacts. `pageShortcuts` lets a page that is only the Studio take body keys before the first interaction. Undo/redo shortcuts are not taken when there is nothing to undo or redo, so with `options={{ history: 'external' }}` they reach the host's own handler.

## Helpers

- `setEditorContext(editor)` / `useEditor()`: Svelte context; `useEditor()` throws when no ancestor provided an editor.
- `editorState(editor)`: `{ current }`, reactive in runes code (`svelte/store`'s `fromStore`). Inside a component `$editor` works too, because `editor.subscribe` follows the store contract.
- `en` (default), `ja`, `ptBR`, `locales` (`{ en, ja, 'pt-BR' }`): every visible string and `aria-label`. Components take partial overrides (`MessageOverrides`; `transitions` merges key by key). `resolveMessages(overrides, base?)` and `formatMessage(template, values)` are exported.

## Theming

Pure CSS custom properties, no Tailwind: `--cf-bg`, `--cf-panel`, `--cf-ink`, `--cf-muted`, `--cf-accent`, `--cf-on-accent` (text on the accent), `--cf-border`, `--cf-focus`, `--cf-stage` and `--cf-checker` (stage backdrop). `<Studio>` defines light defaults, dark defaults for `theme="dark"`, and follows `prefers-color-scheme` for `theme="auto"`. The defaults are declared with zero specificity, so a host rule such as `.cf-studio { --cf-accent: #b4232c; }` wins. The other components fall back to the light values when used outside `<Studio>`. Text and focus colours meet WCAG AA in both themes; every control has a visible focus ring.

## Checks and tests

- `bun run check:svelte` (root) runs `svelte-check` here and in `apps/studio`; it reads the editor's declaration files, so run `tsc -b` (`bun run build`) first. `bun run check` does both.
- ESLint lints `.svelte` files with `eslint-plugin-svelte`; the dependency-graph rule covers them, and `scripts/check-deps.ts` reads their `<script>` blocks. This package may import only `@canvasforge/editor` and `@canvasforge/storyboard`, which is why the editor re-exports the core and renderer types bindings need.
- Browser tests (`bun run test:browser`, Vitest project `svelte`): `test/*.test.ts` render `<Studio>` with the real PixiJS renderer in headless Chromium.
- `bun run build` (in this folder, also `prepack`) packages `src/` into `dist/` with `@sveltejs/package`, which is what `exports` points at. The package is not part of `tsc -b`; the root `bun run build` (`tsc -b` then `build:svelte`) and CI build it, so the published shape is checked on every run.

## Not in CF-107

Scene thumbnails in the strip (follow-up), panels, inspector, timeline tracks, board, ekonte and animatic views (later milestones).
