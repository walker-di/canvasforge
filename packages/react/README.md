# @canvasforge/react

React bindings for the CanvasForge editor (plan section 2.11, CF-502): a stage component and hooks over the framework-free [`@canvasforge/editor`](../editor/README.md) controller, plus storyboard cuts from [`@canvasforge/storyboard`](../storyboard/README.md). The Svelte counterpart, with the full Studio UI, is [`@canvasforge/svelte`](../svelte/README.md); this package is the stage and the hooks, and you build the toolbar.

## Install

```sh
npm install @canvasforge/react@next pixi.js react react-dom
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Peer dependencies: `pixi.js` (`^8.23.0`), `react` (`^18.2.0 || ^19.0.0`), `react-dom` (`^18.2.0 || ^19.0.0`); optional peer: `@types/react` (same range) for TypeScript projects, since React ships no declarations. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

`react` and `react-dom` (`^18.2.0 || ^19.0.0`) and `pixi.js` (`^8.23.0`) are peer dependencies. The editor's `mediabunny` and `three` peers are needed too (it loads them only for video and 3D).

```tsx
import { useState } from 'react';
import { CanvasForgeStage, downloadBlob, useEditor, useExport, useSelection, type CFDocument } from '@canvasforge/react';

function Toolbar() {
	const editor = useEditor(); // null while the editor loads
	const { ids } = useSelection();
	const exporter = useExport();
	return (
		<div>
			<button disabled={!editor} onClick={() => editor?.insertElement('text')}>Add text</button>
			<button disabled={!editor || exporter.running !== null} onClick={async () => downloadBlob(await exporter.png(), 'scene.png')}>PNG</button>
			<span>{ids.length} selected</span>
		</div>
	);
}

export function App({ initial }: { initial: CFDocument }) {
	const [document, setDocument] = useState(initial);
	return (
		<CanvasForgeStage document={document} onChange={setDocument} style={{ height: '100vh' }}>
			<Toolbar />
		</CanvasForgeStage>
	);
}
```

The whole editor with selection, text, image and PNG / MP4 export is [`examples/react-minimal`](https://github.com/walker-di/canvasforge/blob/main/examples/react-minimal/README.md), in under 80 lines.

## Loading, StrictMode and server rendering

- The editor module (Pixi, the renderer, the interaction) is imported with `import('@canvasforge/editor')` when a stage mounts, not when this package loads (D17): bundlers put it in a chunk of its own, and this package's entry point reads no `window` or `document` at module load, so it imports and renders on a server. Server rendering emits the empty stage frame with the loading status (`aria-busy`); the editor starts in the browser after hydration.
- One editor per mounted stage. Under `StrictMode` (mount, unmount, mount again) the editor of the discarded mount is destroyed as soon as its creation resolves, and nothing is created when the stage unmounted before the module loaded; unmounting destroys the editor (clock, interaction, renderer and its WebGL context, canvas and overlay).
- **Effects run again on a mounted stage.** React 19 `<Activity mode="hidden">` (then visible again) and Fast Refresh run the stage's effects' cleanup and setup without unmounting it: the editor is destroyed and a new one is created from the **last committed document** (the last one `onChange` reported, or the one swapped in), not from the initial `document` prop, so edits survive even when the host never renders reports back. The new editor starts with empty undo history and selection, and `onReady` is called again with it.
- While the editor loads, `useEditor()` is `null` and the hooks return empty values (no selection, time 0, no cuts); their actions do nothing and exports reject.

## `<CanvasForgeStage>`

| Prop | Type | Default | |
|---|---|---|---|
| `document` | `CFDocument` | required | Read when the editor is created; later values are controlled updates (below). |
| `onChange` | `(document) => void` | none | The new document once per committed change (below). |
| `assets` | `AssetLoader` | empty memory loader | Asset bytes for the renderer. Inserted images are `data:` assets and need no loader. Read once. |
| `fonts` | `FontLoader` | browser loader | Read once. |
| `options` | `StageEditorOptions` | none | Further `createEditor` options (`history`, `resolution`, `media`, `pdf`, `svgExporter`, `hyperframes`, `model3d`, `interaction`, `messages`, …; not `document`, `mount`, `assets`, `fonts`). Read once. |
| `zoom` | `number \| 'fit'` | `'fit'` | Applied on start and whenever it changes. Numbers make the stage scroll. |
| `messages` | `Partial<ReactMessages>` | `en` | `ja` and `ptBR` are exported (`stage`, `untitledScene`, `loading`, `loadFailed`). The stage interaction's own strings go in `options.messages` (see the editor README). |
| `label` | `string` | `stage` message | Accessible name of the stage group (default "Canvas preview: *scene*"). |
| `keyboard` | `boolean` | `true` | Shortcuts for keys pressed inside the component, below. |
| `onReady` | `(editor) => void` | none | Once the editor runs and is mounted. |
| `onError` | `(error) => void` | none | A failed start (also shown as an `alert` in the stage), the editor's `error` events, a failed `replaceDocument`. |
| `loadEditor` | `() => Promise<EditorModule>` | `import('@canvasforge/editor')` | Preloading or tests. |
| `className`, `style` | | | Of the root element, a flex column: `children`, then the stage, which fills the rest. Give it a height. |
| `children` | `ReactNode` | none | Rendered above the stage with the editor in context, so they can call the hooks. |

### `document` and `onChange`

The same contract as the Svelte `<Studio document onchange>` (both report a controlled swap):

- **Initial document.** `document` is read when the editor is created. The editor works on a `structuredClone`, so your object is never frozen or changed.
- **Reports.** `onChange` gets a new, deeply frozen document once per store transaction (each command, insert, undo or redo, or an edit made on `editor.store` directly) and once per stage drag, when it commits; the live updates during a drag are not reported.
- **Feeding it back.** Passing a reported document back as `document` (the usual `onChange={setDocument}`) changes nothing: no replacement, no history loss. A host that renders an older report while newer ones are on the way (batched or deferred state) is not mistaken for a new document either.
- **Controlled swap.** Any other new `document` value (a loaded file, a template, the host's own undo) replaces the editor's document with `editor.replaceDocument`: the history is reset and `onChange` is called once with the editor's frozen copy of it (so a host that saves every `onChange` saves the swapped-in document too). Passing that copy back, or the same object again, is no change, so there is no feedback loop. A refused replacement (an invalid document) changes nothing and goes to `onError`.
- Pass a stable object: a document built inline on every render (`document={makeDoc()}`) is a new document each time and replaces the editor's on every render.

### Keyboard

With `keyboard` on, for keys pressed inside the component (not in text fields): the stage interaction first (arrows, Delete, Escape, Ctrl/Cmd+A, …, from the focused stage; Ctrl/Cmd shortcuts from anywhere inside), then Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y redo, and Space on the stage plays or pauses. Handled keys are `preventDefault`ed. The stage overlay is focusable (Tab reaches it) and shows a focus ring (`--cf-focus`). Theme the backdrop with `--cf-stage` and `--cf-checker`.

## Hooks

Every hook takes an optional `editor` argument; by default it uses the closest stage's (or `<EditorProvider editor>`'s) editor. They subscribe with `useSyncExternalStore` to `editor.subscribe` and re-render only when their slice of the state changes.

| Hook | Returns |
|---|---|
| `useEditor()` | The `Editor` of the closest stage or provider, or `null`. |
| `useEditorState(editor?)` | The whole `EditorState` (every change, playhead ticks included), or `null`. |
| `useEditorSelector(selector, editor?, isEqual?)` | A slice of the state; `selector` gets `null` without an editor; default equality `shallowEqual`. A new `selector` (or `isEqual`) is run again on that render, so it may close over props or state; an equal result keeps the previous value. |
| `useSelection(editor?)` | `{ ids, select(ids), clear() }`: the stage selection in selection order. Playhead moves do not re-render it. |
| `useTimeline(editor?)` | `{ timeMs, sceneLocalMs, durationMs, fps, playing, activeSceneId, activeSceneIndex, sceneCount, play, pause, togglePlay, seek(ms), selectScene(id), nextScene, previousScene }`. Re-renders on every playhead move. |
| `useExport(editor?)` | `{ png(opts?), svg(opts?), pdf(opts?), video(opts), hyperframes(opts?), running, progress, error, abort() }` over `editor.export`: one export at a time (another call, or a call without an editor, rejects with `InvalidStateError`); `running` is `'png' \| 'svg' \| 'pdf' \| 'video' \| 'hyperframes' \| null`; `progress` 0..1 for PDF (pages), video (frames) and HyperFrames (files), `null` for PNG and SVG; your own `onProgress` is still called. `abort()` passes through the export's `AbortSignal` (PDF, video, HyperFrames stop early; PNG and SVG finish but reject) and the call rejects with `AbortError`, which also lands in `error`. An export still running when the component unmounts is aborted. |
| `useCuts(editor?)` | `@canvasforge/storyboard` `listCuts` of the current document (label, timing, transition, storyboard notes per cut), recomputed when the document changes. |

Other exports: `EditorProvider` (`{ editor, children }`, for an editor you keep from `onReady`), `EditorContext`, `downloadBlob(blob, filename)` (a temporary `<a download>`, URL revoked on the next task), `shallowEqual`, `en` / `ja` / `ptBR`, `resolveMessages`, `formatMessage`, and the `CFDocument`, `Editor`, `EditorState` and `Cut` types.

## Not included

No panels (layers, inspector, timeline tracks) and no Board / Ekonte / Animatic views: those are Svelte components in `@canvasforge/svelte`; React hosts build them from the editor API and `@canvasforge/storyboard` (`useCuts`).

## Tests

`packages/react/test`: the `react` Vitest browser project (react-dom/client in headless Chromium with SwiftShader WebGL): StrictMode lifecycle with no editor or Pixi renderer left after unmount, an editor whose creation (held in the renderer factory) resolves after unmount and is destroyed, no `createEditor` call when the module resolves after unmount, `<Activity>` hide and show keeping the edited document, a failed start, `ja` messages and a messages switch on an unnamed scene, `useEditorSelector` with a selector that changes while the state does not, `useSelection`, `useTimeline` with a manual frame scheduler, `useCuts`, `onChange` once per transaction and once per stage drag, reported documents rendered back (also late), controlled swaps reported once, keyboard, and `useExport` PNG, WebM and MP4 (decoded with mediabunny; MP4 support is asserted, it is VP9 in MP4 where Chromium has no H.264 encoder), abort, one-at-a-time and abort on unmount. `ssr.test.ts` (core project, Node) imports the package and server-renders a stage with the hooks without loading the editor.
