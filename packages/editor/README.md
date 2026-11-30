# @canvasforge/editor

Framework-free editor controller for CanvasForge (plan §2.11, CF-107). It wires a document store (`@canvasforge/core`), a realtime timeline clock and a PixiJS renderer (`@canvasforge/renderer-pixi`) into one object that UI bindings (`@canvasforge/svelte`, `@canvasforge/react`) drive.

`pixi.js` `^8.23.0` is a peer dependency.

```ts
import { createEditor, createMemoryAssetLoader } from '@canvasforge/editor';

const editor = await createEditor({ document, mount: element, assets: createMemoryAssetLoader({ logo: logoBytes }) });
editor.subscribe((state) => render(state)); // called now and after every change
editor.commands.addScene();
editor.play();
const png = await editor.export.png({ scale: 2 });
editor.destroy();
```

## `createEditor(options): Promise<Editor>`

| Option | Type | Default | |
|---|---|---|---|
| `document` | `CFDocument` | required | Needs at least one scene. Deep-frozen in place by the store. |
| `mount` | `HTMLElement` | none | Element the canvas is appended to (see `mount`). |
| `assets` | `AssetLoader` | required | Asset bytes (`createMemoryAssetLoader` for a table or URLs). |
| `fonts` | `FontLoader` | browser loader | renderer-pixi `createBrowserFontLoader`. |
| `measurer` | `TextMeasurer` | canvas measurer | |
| `history` | `'internal' \| 'external'` | `'internal'` | `external`: the host owns undo; `undo`/`redo` return `false`. |
| `resolution` | `number` | `devicePixelRatio` or 1 | Device px per scene px of the canvas. |
| `renderer` | `RendererFactory` | renderer-pixi `createRenderer` | Injection point for tests. |
| `scheduler` | `FrameScheduler` | `requestAnimationFrame` | Frame source of the clock (tests drive it by hand). |

Rejects when the document has no scene, the resolution is not a positive number, or the renderer cannot be created.

## `Editor`

| Member | |
|---|---|
| `store` | core `DocumentStore`. Edits made on it directly are picked up exactly like commands. |
| `clock` | core `TimelineClock`, realtime mode; its duration follows `totalDurationMs(document)`. |
| `renderer` | renderer-pixi `Renderer`. |
| `canvas` | The canvas. Attribute size = active scene px × `resolution`; CSS size = scene px × zoom. |
| `getState()` | Current `EditorState` (same frozen object until something changes). |
| `subscribe(fn)` | Svelte store contract: `fn(state)` now and on every change; returns unsubscribe. `$editor` works in Svelte; pass it to React's `useSyncExternalStore` with `getState`. |
| `on(event, fn)` | `'change'` `(doc, patches, source)`, `'scene'` `(sceneId, index)`, `'time'` `(timeMs)`, `'error'` `(error)`. Returns unsubscribe. |
| `selectScene(id)` | Activates a scene and seeks to its start. `CommandError` `not_found` for an unknown id. |
| `nextScene()` / `previousScene()` | Return `false` (no-op) at the ends. |
| `setZoom(z)` | A number (clamped to `MIN_ZOOM` 0.1 … `MAX_ZOOM` 8) or `'fit'` (default). `RangeError` for non-positive or non-finite numbers. |
| `seek(ms)` | Document time, clamped. The active scene follows the playhead. `RangeError` when not finite. |
| `play()` / `pause()` / `togglePlay()` | Play restarts from 0 at the end. Playback stops by itself at the end (no loop). |
| `undo()` / `redo()` | Internal history only; return `false` when nothing happened. |
| `replaceDocument(doc)` | `store.replace` (history reset) + `renderer.setDocument`. |
| `mount(el)` / `unmount()` | Move the canvas into `el` / take it out. With `'fit'`, a `ResizeObserver` refits on mount resize. |
| `commands` | Scene-strip commands, below. |
| `export.png(opts?)` | `{ sceneId?, scale?, format? }` → `Blob`. The active scene at its current local time, any other at 0, guides hidden, `scale` 1 = scene px (independent of `resolution`). |
| `export.json()` | `JSON.stringify(document, null, 2)`. |
| `whenIdle()` | Resolves when no render or export is queued or running. |
| `destroy()` | Idempotent: stops the clock, unsubscribes, disconnects the observer, destroys the renderer, removes the canvas. Later calls throw `editor destroyed`. |

### `EditorState`

`document`, `activeSceneId`, `activeSceneIndex`, `mode` (`'play'` exactly while playing, else `'edit'`), `timeMs` (document time), `sceneLocalMs`, `zoom` (`number | 'fit'`, as set), `displayScale` (effective CSS scale, resolves `'fit'`), `canUndo`, `canRedo`, `playing`, `durationMs`, `revision` (+1 per published state; one change publishes once).

### Commands

Each command is one store transaction with core's label; arguments are validated first and a `CommandError` leaves the document untouched.

| Command | Label | |
|---|---|---|
| `addScene()` | `add-scene` | After the active scene: `Scene N`, `NEW_SCENE_DURATION_MS` (3000), one empty content layer, no explicit size (inherits the document size). Selects it and returns its id. |
| `duplicateScene(id = active)` | `duplicate-scene` | Copy right after the source with fresh ids; selects it and returns its id. |
| `removeScene(id = active)` | `remove-scene` | Returns `true`; the **last scene is refused with `false`** (no error, nothing recorded). `not_found` throws. |
| `moveScene(id, toIndex)` | `move-scene` | `toIndex` in the resulting order; integer in range or `invalid`. |
| `renameScene(id, name)` | `update-scene` | Targeted at the scene, so typing coalesces into one undo step. |
| `setSceneDuration(id, ms)` | `update-scene` | Integer 200 … 600000 ms or `invalid`. |
| `undo()` / `redo()` | | Same as `editor.undo` / `editor.redo`. |

## Behaviour

- **Rendering.** Store patches go to `renderer.applyPatches` (`replace` → `setDocument`). While playing, clock ticks draw `renderer.renderAt(t)` with guide layers hidden; otherwise the active scene is drawn with `renderer.renderScene(activeSceneId, sceneLocalMs)` (guides shown). At most one render runs and one more waits; the waiting one draws whatever is current when it starts, so playback never builds a backlog. Exports queue behind the current render and the stage is redrawn after them.
- **Errors.** Render, patch-sync and listener errors never reject anywhere: they go to `'error'` listeners, or to `console.error` when there is none.
- **Active scene.** The playhead decides it (core `resolveFrame`: a boundary belongs to the scene that starts there, the very end to the last scene). When the document changes, the active scene keeps its id and local time (clamped into its new duration) and the playhead moves with it. If a transact, undo or redo removes it, the scene before it becomes active (the first scene if it was first) at local time 0, so undoing `addScene` returns to the scene that was active. `replaceDocument` keeps the scene by id, otherwise the same index clamped. Redo does not re-select the scene it restores.
- **Size and zoom.** The renderer is sized to the active scene (`scene.width ?? document.width` × `scene.height ?? document.height`) and resized when another size becomes active; during playback a transition between scenes of different sizes is drawn at the outgoing scene's size. `'fit'` fits the mount's content box (padding excluded). Give the mount its own size (e.g. a flex child with `min-height: 0; overflow: hidden`); a mount sized by its content would grow with the canvas.
- **Determinism.** The editor never reads the wall clock or random numbers; time comes from the clock (the package is in the `check:determinism` scope).

## Re-exports for bindings

UI bindings may import only `@canvasforge/editor` and `@canvasforge/storyboard` (plan §2.1), so this package re-exports what they need: from core `CFDocument`, `Scene`, `Layer`, `Node`, `Transition`, `CFPatch`, `PatchSource`, `DocumentStore`, `TimelineClock`, `FrameScheduler`, `TextMeasurer`, `AssetRef`, `Color`, `Id`, `Ms`, `Fps`, `TimelineSegment`, `ResolvedFrame`, `ParseResult`, `ValidationIssue`, `CommandError`, `CommandErrorCode`, `formatTimecode`, `totalDurationMs`, `resolveTimeline`, `resolveFrame`, `frameToMs`, `frameCount`, `parseDocument`, `parseAnyVersion`, `MIN_SCENE_DURATION_MS`, `MAX_SCENE_DURATION_MS`, `TIMED_TRANSITION_KINDS`, `DIRECTIONAL_TRANSITION_KINDS`; from renderer-pixi `createRenderer`, `createBrowserFontLoader`, `AssetLoader`, `FontLoader`, `FontRequest`, `Renderer`, `RendererOptions`, `RenderOptions`, `ExtractOptions`, `PixelData`, `RendererStats`.

`createMemoryAssetLoader(map)` builds an `AssetLoader` from `{ [assetId]: Uint8Array | Blob | url }`.

## Tests

- Node (`bun run test`, project `core`): `test/*.test.ts` drive the controller with a fake renderer (`renderer` option) and a manual `FrameScheduler`: state machine, coalescing, scene clamping, every command's apply → undo → redo equality, export, destroy.
- Browser (`bun run test:browser`, project `editor`): `test/*.browser.test.ts` use the real PixiJS renderer in headless Chromium.

## Not in CF-107

Selection and handles (CF-201), inline text editing (CF-204), panels (CF-208), media, SVG/PDF/video export, and scene thumbnails.
