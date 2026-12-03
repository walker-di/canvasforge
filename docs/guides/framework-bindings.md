---
title: Framework bindings
---

# Framework bindings

The editor (`@canvasforge/editor`) is framework-free: it owns the store, the clock, the renderer and the stage interaction, and reports changes through `subscribe` and `on`. The bindings are thin layers over it.

| | `@canvasforge/svelte` | `@canvasforge/react` | No framework |
|---|---|---|---|
| Stage with direct manipulation | `<Stage>` | `<CanvasForgeStage>` | `createEditor({ mount })` |
| Ready-made UI | `<Studio>`, panels, timeline, scene strip, playback bar, storyboard views | none: you build the toolbar | none |
| State | the `editor` object (`getState`, `subscribe`) | hooks (`useSelection`, `useTimeline`, `useExport`, `useCuts`, …) | `getState`, `subscribe`, `on` |
| Peers | `svelte` 5, `pixi.js` 8 | `react` and `react-dom` 18 or 19, `pixi.js` 8 | `pixi.js` 8 |
| Messages | en, ja, pt-BR | en, ja, pt-BR (stage strings) | English defaults; override them with `createEditor({ messages })` |
| Editor module | imported statically (the package uses editor values, so importing it loads the editor) | loaded with `import()` when the stage mounts (no editor code on the server) | your import |
| Editor lifetime | `<Studio>` creates it and destroys it on unmount; `<Stage>` only mounts the `editor` you pass, so you destroy it | `<CanvasForgeStage>` creates it and destroys it on unmount | you call `destroy()` |

Destroying the editor frees its WebGL context. The editor's `mediabunny` and `three` peers are needed too; they are downloaded only for video and 3D.

## Svelte

`<Studio>` is the whole editor UI. It creates its editor from `document`, `assets` and `options`, and calls `onchange` with a new frozen document once per committed edit:

<!-- snippet: examples/guides/src/svelte/App.svelte#svelte-studio -->
```svelte
<script lang="ts">
	import { untrack } from 'svelte';
	import { createMemoryAssetLoader, type CFDocument } from '@canvasforge/editor';
	import { Studio } from '@canvasforge/svelte';

	let { initial }: { initial: CFDocument } = $props();
	// The first document; later ones come from onchange.
	let document = $state.raw(untrack(() => initial));
	const assets = createMemoryAssetLoader({});
</script>

<div style="height: 100dvh">
	<Studio {document} {assets} onchange={(next) => (document = next)} />
</div>
```

For your own layout, create the editor yourself and place the parts you want. The panels find the editor through `<EditorProvider>`:

<!-- snippet: examples/guides/src/svelte/StageOnly.svelte#svelte-stage -->
```svelte
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { createEditor, createMemoryAssetLoader, type CFDocument, type Editor } from '@canvasforge/editor';
	import { EditorProvider, Inspector, PlaybackBar, SceneStrip, Stage } from '@canvasforge/svelte';

	let { initial }: { initial: CFDocument } = $props();
	let editor: Editor | null = $state(null);

	// The editor is created once; <Stage> moves its canvas into the page.
	const ready = createEditor({ document: untrack(() => initial), assets: createMemoryAssetLoader({}) }).then((created) => (editor = created));
	onDestroy(() => void ready.then((created) => created.destroy()));
</script>

{#if editor}
	<EditorProvider {editor}>
		<div style="display: grid; grid-template-columns: 1fr 280px; height: 100dvh">
			<div style="display: flex; flex-direction: column; min-height: 0">
				<Stage {editor} />
				<PlaybackBar {editor} />
				<SceneStrip {editor} />
			</div>
			<Inspector />
		</div>
	</EditorProvider>
{/if}
```

Theming is plain CSS custom properties (`--cf-bg`, `--cf-panel`, `--cf-ink`, `--cf-accent`, …) with light and dark defaults; `<Studio theme>` picks `light`, `dark` or `auto`. Every control is reachable by keyboard and named for screen readers.

## React

`<CanvasForgeStage>` is a controlled component: `document` in, `onChange` out. Children render above the stage with the editor in context, so they can use the hooks:

<!-- snippet: examples/guides/src/react/App.tsx#react-stage -->
```tsx
import { useState } from 'react';
import { CanvasForgeStage, downloadBlob, useEditor, useExport, useSelection, useTimeline, type CFDocument } from '@canvasforge/react';

function Toolbar() {
	const editor = useEditor(); // null while the editor module loads
	const { ids } = useSelection();
	const { playing, togglePlay } = useTimeline();
	const exporter = useExport();
	return (
		<div role="toolbar" aria-label="Editor">
			<button disabled={!editor} onClick={() => editor?.insertElement('text')}>Add text</button>
			<button disabled={!editor} onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</button>
			<button
				disabled={!editor || exporter.running !== null}
				onClick={async () => downloadBlob(await exporter.png(), 'scene.png')}
			>
				Export PNG
			</button>
			<span role="status">{ids.length} selected</span>
		</div>
	);
}

/** A controlled stage: `onChange` reports a new frozen document per committed edit. */
export function App({ initial }: { initial: CFDocument }) {
	const [document, setDocument] = useState(initial);
	return (
		<CanvasForgeStage document={document} onChange={setDocument} style={{ height: '100vh' }}>
			<Toolbar />
		</CanvasForgeStage>
	);
}
```

- Passing a reported document back (`onChange={setDocument}`) changes nothing; any other new `document` replaces the editor's document and resets its history.
- Pass a stable object: a document built inline on every render replaces the editor's document on every render.
- The stage is safe under `StrictMode`, and the package's entry point reads no `window` at load, so it can be imported during server rendering.

There are no React panels or storyboard views. Build them from the editor API: the panel models (`layerTreeRows`, `numberFieldEdits`, `timelineRows`, …) are exported by `@canvasforge/editor` without any UI.

## Next

- The READMEs of [`@canvasforge/svelte`](https://github.com/walker-di/canvasforge/tree/main/packages/svelte#readme) and [`@canvasforge/react`](https://github.com/walker-di/canvasforge/tree/main/packages/react#readme) list every prop and hook.
- [`examples/react-minimal`](https://github.com/walker-di/canvasforge/tree/main/examples/react-minimal) and `apps/studio` are complete hosts.
