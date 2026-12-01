# @canvasforge/editor

Framework-free editor controller for CanvasForge (plan §2.11, CF-107, CF-201, CF-202, CF-203, CF-204, CF-205, CF-206, CF-209). It wires a document store (`@canvasforge/core`), a realtime timeline clock, a PixiJS renderer (`@canvasforge/renderer-pixi`) and the stage's direct manipulation (`@canvasforge/interaction`: selection, handles, smart guides and snapping, crop, inline text editing, marquee, grouping, keyboard commands) into one object that UI bindings (`@canvasforge/svelte`, `@canvasforge/react`) drive.

`pixi.js` `^8.23.0` is a peer dependency.

```ts
import { createEditor, createMemoryAssetLoader } from '@canvasforge/editor';

const editor = await createEditor({ document, mount: element, assets: createMemoryAssetLoader({ logo: logoBytes }) });
editor.subscribe((state) => render(state)); // called now and after every change
editor.commands.addScene();
window.addEventListener('keydown', (e) => {
	if (!editor.handleKeydown(e)) hostShortcuts(e); // selection shortcuts first
});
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
| `measurer` | `TextMeasurer` | canvas measurer | One instance shared by the renderer, the stage interaction and the SVG export. |
| `svgExporter` | `SvgExporter` | none | Enables `export.svg` (CF-207). The editor does not depend on an exporter (plan section 2.1), so the host passes one, e.g. `(input) => toSVGDetailed(input.document, input.sceneId, input)` from `@canvasforge/exporter-svg`. |
| `history` | `'internal' \| 'external'` | `'internal'` | `external`: the host owns undo; `undo`/`redo` return `false`. |
| `resolution` | `number` | `devicePixelRatio` or 1 | Device px per scene px of the canvas. |
| `renderer` | `RendererFactory` | renderer-pixi `createRenderer` | Injection point for tests. |
| `scheduler` | `FrameScheduler` | `requestAnimationFrame` | Frame source of the clock (tests drive it by hand). |
| `interactive` | `boolean` | `true` | Stage interaction (CF-201), created on the first `mount`. `false`: the canvas is view-only and `interaction` stays `null`. |
| `interaction` | `InteractionOptions` | none | `{ smartGuides?, snap?, nudge?, bigNudge?, dragThreshold?, announce? }`, passed to `createInteraction` (see the [interaction README](../interaction/README.md)). |
| `snapping` | `boolean` | `true` | Whether stage moves and resizes start snapping to smart guides (CF-202; falls back to `interaction.smartGuides`). Change it later with `setSnapping`. |
| `messages` | `InteractionMessageOverrides` | English | Viewport label, selection announcements, node type names and new group name of the interaction (later: `editor.interaction.setMessages`). |
| `media` | `false \| MediaModuleLoader` | `() => import('@canvasforge/video')` | Video (CF-303). Loaded the first time the document has a video asset, or on `insertVideo`; a document without video never loads it (nor mediabunny). `false`: video nodes draw as the placeholder and `insertVideo` rejects with `unsupported`. |
| `videoLimits` | `{ maxBytes?, maxDurationMs? }` | 200 MiB, 5 min | Defaults of `insertVideo`'s limits; read back (resolved) as `editor.videoLimits`. |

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
| `on(event, fn)` | `'change'` `(doc, patches, source)`, `'scene'` `(sceneId, index)`, `'time'` `(timeMs)`, `'commit'` `(doc, entry)` (a stage drag committed its one history entry), `'error'` `(error)`. Returns unsubscribe. |
| `interaction` | The stage `Interaction` (`selection`, `setSelection`, `selectAll`, `enterGroup`, `setTool`, `execute(command)`, `cancelGesture`, …), or `null` before the first mount, with `interactive: false` and after `destroy`. |
| `overlay` | The element laid over the canvas (`.cf-editor-overlay`, focusable, `aria-label` from `messages`) that holds the interaction's `aria-hidden` SVG; `null` without an interaction. |
| `handleKeydown(e)` | Routes a key to the interaction; returns whether it was handled (then `preventDefault()` was called). `false` without an interaction and while playing. |
| `selectScene(id)` | Activates a scene and seeks to its start. `CommandError` `not_found` for an unknown id. |
| `nextScene()` / `previousScene()` | Return `false` (no-op) at the ends. |
| `setSnapping(on)` | Turn smart-guide snapping of stage moves and resizes on or off (`EditorState.snapping`); works before the interaction exists. Moves and resizes snap within 6 CSS px to the canvas and to other nodes' edges and centres, with equal-spacing hints; Ctrl/Cmd during a drag turns it off for that move (see the interaction README). |
| `setZoom(z)` | A number (clamped to `MIN_ZOOM` 0.1 … `MAX_ZOOM` 8) or `'fit'` (default). `RangeError` for non-positive or non-finite numbers. |
| `seek(ms)` | Document time, clamped. The active scene follows the playhead. `RangeError` when not finite. |
| `play()` / `pause()` / `togglePlay()` | Play restarts from 0 at the end. Playback stops by itself at the end (no loop). |
| `undo()` / `redo()` | Internal history only; return `false` when nothing happened. During a stage drag that edits the document (move, resize, rotate, skew) they cancel the drag instead (returning `true`, or `false` with external history); a marquee, pan or press below the drag threshold is cancelled and the undo/redo still runs. |
| `beginCrop(id?)` / `endCrop()` / `resetCrop(id?)` | Crop mode on the stage (CF-203; see `@canvasforge/interaction`): `beginCrop` defaults to the only selected node and returns `false` without an interaction, while playing, or for a node that cannot be cropped (`cropBlocker`). `resetCrop` removes the crop of `id` (default: the node in crop mode, else the only selected node) in one `crop` transaction and works without an interaction. |
| `beginTextEdit(id?)` / `endTextEdit()` | Inline text editing on the stage (CF-204; see `@canvasforge/interaction`): `beginTextEdit` defaults to the only selected node and returns `false` without an interaction, while playing, or for a non-text or locked node. While editing the renderer does not draw the node (`renderer.setHiddenNodes`); the DOM box shows the text. `endTextEdit` commits the session as one `text` history entry. |
| `setTextStyle(patch)` / `toggleTextStyle(toggle)` | Style the text selection while editing (committed with the session), else the whole selected text nodes as one `text-style` entry. `patch` is a `TextStylePatch` (`null` removes a key; values are made schema-valid, so sizes clamp to `MIN_FONT_SIZE`-`MAX_FONT_SIZE`); `toggle` is `'bold' \| 'italic' \| 'underline' \| 'strike'`. Return whether something applied. |
| `importSvg(source, options?)` | Import an SVG (CF-206) from markup, a `File` or a `Blob` (a `Blob` over `limits.maxBytes` is refused before it is read): core `importSvg` (sanitise, classify) then `addImportedSvg`, so the asset and the node are one `import-svg` undo entry. Defaults: the active scene's top visible, unlocked, non-guide layer (`invalid` `CommandError` when there is none; `sceneId`/`layerId` to choose), fitted into 80 % of the scene (`maxWidth`/`maxHeight`), centred in the visible part of the canvas (`center`), named after the `<title>` or the file. Cancels a drag, selects the node (`select: false` to keep the selection). Resolves `{ nodeId, assetId, mode, warnings }`; rejects with `SvgSanitizeError` (`code`) for empty, oversized, too complex, malformed or non-SVG input, leaving the document untouched. |
| `setTemplatePreview(values \| null)` | Template preview (CF-209): the stage draws the document with these variable values (lenient: a bad value falls back to the default) through `renderer.setTemplateValues`. It is editor state only (`EditorState.templatePreview`, frozen); it is never written to the document or the history and is not undoable. `null` turns it off. While a text is edited inline the box shows the document's raw placeholders. Renaming a variable copies its preview value to the new name (the old name keeps it) and removing keeps it, so undo and redo find the values again. |
| `insertTemplatePlaceholder(name)` | Insert `{{name}}` at the caret of the open text session (as typed text, part of the session's one undo entry) and keep focus in the box. `false` without a session or for an invalid name. |
| `setImageVariableFile(name, file)` | Read a PNG, JPEG, GIF or WebP file (as `insertImage` does) and make it the default of image variable `name` (core `setVariableImage`, one undo entry). |
| `svgPalette(nodeId)` | The colours of an SVG node's asset (`listSvgColors`: normalised `#rrggbb[aa]`, most used first), the keys `setSvgColor` takes. Markup is read through the asset loader once per asset. |
| `replaceDocument(doc)` | `store.replace` (history reset) + `renderer.setDocument`. |
| `mount(el)` / `unmount()` | Move the canvas (and the overlay) into `el` / take them out. With `'fit'`, a `ResizeObserver` refits on mount resize. A statically positioned `el` is made `position: relative` while mounted, so the overlay can sit exactly over the canvas. `unmount` cancels a drag and keeps the selection. |
| `commands` | Scene-strip commands, below. |
| `export.png(opts?)` | `{ sceneId?, scale?, format?, variables? }` → `Blob`. `variables` (CF-209): omitted draws the template preview when one is on, `null` the template view, an object those values (checked strictly by core `applyTemplateVariables`; a bad value rejects with `TemplateError`). The active scene at its current local time, any other at 0, guides hidden, `scale` 1 = scene px (independent of `resolution`). |
| `export.svg(opts?)` | `{ sceneId?, variables? }` → `{ svg, warnings }` through `options.svgExporter`; `variables` as for `export.png`, applied to the `document` the exporter gets. Covers the active scene at its current local time, or any other scene at 0, with guides left out. The exporter gets `{ document, sceneId, localMs, measurer, loadAsset, rasterize }`. `rasterize` is a renderer-pixi `createNodeRasterizer`, created on first use and destroyed when the export ends; the stage renderer is not touched. Rejects without an exporter. |
| `export.svgAvailable` | `true` when an `svgExporter` was passed. |
| `export.json(variables?)` | `JSON.stringify(document, null, 2)`: the template, never the preview. With `variables`, the document with those values applied (`applyTemplateVariables`). |
| `whenIdle()` | Resolves when no render or export is queued or running. |
| `destroy()` | Idempotent: stops the clock, unsubscribes, disconnects the observer, destroys the interaction and the renderer, removes the canvas and the overlay. Later calls throw `editor destroyed`. |

### `EditorState`

`document`, `activeSceneId`, `activeSceneIndex`, `mode` (`'play'` exactly while playing, else `'edit'`), `timeMs` (document time), `sceneLocalMs`, `zoom` (`number | 'fit'`, as set), `displayScale` (effective CSS scale, resolves `'fit'`), `canUndo`, `canRedo`, `playing`, `durationMs`, `selection` (selected node ids, empty without an interaction), `enteredGroupId`, `tool` (`'select' \| 'crop' \| 'pan'`), `cropTarget` (the node in crop mode, or `null`), `snapping` (smart-guide snapping on or off), `textEditing` (the text node being edited, or `null`), `textStyle` (`TextStyleState` of the text selection while editing, else of the selected text nodes, else `null`; a property is `MIXED` when it varies), `revision` (+1 per published state; one change publishes once). Hover does not publish a state; selection, entered group, tool and the start and end of a drag do.

### Commands

`editor.commands` (`EditorCommands`, which extends `SceneCommands`). Each command is one store transaction with core's (or interaction's) label; arguments are validated first and a `CommandError` leaves the document untouched.

| Command | Label | |
|---|---|---|
| `addScene()` | `add-scene` | After the active scene: `Scene N`, `NEW_SCENE_DURATION_MS` (3000), one empty content layer, no explicit size (inherits the document size). Selects it and returns its id. |
| `duplicateScene(id = active)` | `duplicate-scene` | Copy right after the source with fresh ids; selects it and returns its id. |
| `removeScene(id = active)` | `remove-scene` | Returns `true`; the **last scene is refused with `false`** (no error, nothing recorded). `not_found` throws. |
| `moveScene(id, toIndex)` | `move-scene` | `toIndex` in the resulting order; integer in range or `invalid`. |
| `renameScene(id, name)` | `update-scene` | Targeted at the scene, so typing coalesces into one undo step. |
| `setSceneDuration(id, ms)` | `update-scene` | Integer 200 … 600000 ms or `invalid`. |
| `setFilters(nodeId, filters)` | `set-filters` | Replace the node's filter list (validated by core `filterSchema`: at most `MAX_FILTERS` (8), ranges in the `Filter` docs); `[]` removes the key. |
| `addFilter(nodeId, filter, index?)` / `updateFilter(nodeId, index, patch)` / `removeFilter(nodeId, index)` | `add-filter` / `update-filter` / `remove-filter` | One filter; `addFilter` returns its index; `updateFilter` merges fields (the type cannot change; `undefined` removes an optional field). Quick `updateFilter` calls on one filter coalesce (slider drags), as do quick `setFilters` calls on one node; every `addFilter` and `removeFilter` is its own undo step. |
| `setMask(nodeIds, targetId, { inverse? })` / `clearMask(nodeIds)` | `set-mask` / `clear-mask` | Mask with a shape or path of the same scene; refused (`invalid`) by core `maskBlocker`: self, ancestor, descendant, another scene, not a shape or path, a masked target, or a node that is a mask target itself (masks never chain). |
| `useAsMask(ids = selection)` / `releaseMask(ids = selection)` | `use-as-mask` / `release-mask` | The toolbar commands: the top-most shape or path masks the other selected nodes; release unmasks selected masked nodes and the nodes masked by a selected target. `null` and nothing recorded when they do not apply. |
| `setSvgRecolor(nodeId, map \| undefined)` | `set-svg-recolor` | Replace an SVG node's recolour map (keys and values normalised, identity entries dropped, at most `MAX_SVG_RECOLOR_ENTRIES`); `undefined` or `{}` removes it. Never coalesces. |
| `setSvgColor(nodeId, from, to \| null)` | `svg-recolor` | Map one original colour; `null` or the original removes the entry. Quick calls on the same node and colour coalesce (a colour-field drag), other colours or nodes do not. Alpha: a target with alpha is used as is; one without keeps the original's alpha (core `recolorTarget`). |
| `setNodesProps(edits, { label?, target? })` | `set-props` (or `label`) | CF-208: several nodes in ONE transaction (core `setNodesProps`: each resulting node validated, one failure refuses all, only changed keys written). With a `target`, quick repeats coalesce (the Inspector passes one per field and selection). |
| `updateDocument(patch)` | `update-document` | Title, width, height, fps, background (validated); quick edits coalesce. |
| `updateScene(sceneId, patch)` / `updateLayer(layerId, patch)` | `update-scene` / `update-layer` | Validated scene and layer fields; a layer's visible or locked change alone is its own step (`layer-visibility` / `layer-lock`). |
| `addLayer(sceneId, layer?)` | `add-layer` | An empty layer on top of the scene (`"Layer N"`); returns its id. |
| `removeLayer(layerId)` / `removeNodes(ids)` | `remove-layer` / `remove-nodes` | Locked nodes stay: `removeLayer` refuses (`invalid`) a locked layer or one holding locked nodes (`layerHasLocks`), `removeNodes` skips them. |
| `moveInTree(move)` | `move-node` / `move-layer` | Runs a `TreeMove` from `planTreeDrop` / `planTreeNudge`. |
| `defineVariable(name, def)` / `updateVariable(name, patch)` / `renameVariable(from, to)` / `removeVariable(name, { inline? })` | `define-variable` / `update-variable` / `rename-variable` / `remove-variable` | CF-209: core variable commands (see the [core README](../core/README.md#templates-cf-209)); remove refuses with `in_use` while the variable is used unless `inline`. Rename copies the template preview's value to the new name; remove keeps it (undo finds it again). |
| `bindImageVariable(nodeId, name \| null)` / `bindColorVariable(nodeId, slot, name \| null)` | `bind-variable` | Bind or unbind an image node or a colour slot (`fill`, `stroke`); both directions leave the default as the literal. |
| `insertPlaceholder(nodeId, name, at?)` | `insert-placeholder` | Insert `{{name}}` into a text node outside a text session (default: at the end). |
| `undo()` / `redo()` | | Same as `editor.undo` / `editor.redo`. |

### Panels (CF-208)

`editor.insertElement(kind, { sceneId?, layerId?, center?, select?, defaults? })` adds a rectangle, ellipse, polygon, star, line or arrow (path nodes) or text from `createElement`, centred in the visible part of the stage, on top of `insertionLayer` (the selection's layer, else the top-most visible, unlocked content layer; `invalid` when there is none), as one undo step (`add-node`), selected. `editor.insertImage(file, opts)` reads a PNG, JPEG, GIF or WebP file (at most `MAX_IMAGE_BYTES`, 25 MiB), stores it as a content-addressed `data:` asset `img-<sha256 prefix>` with its pixel size and adds an image node fitted into 80 % of the scene (`add-image`, one step); an SVG file goes to `importSvg`; failures reject with an `Error` whose `code` is `unsupported`, `too_large` or `decode`. `editor.select(ids)` sets the stage selection.

### Video (CF-303)

`editor.insertVideo(file, { maxBytes?, maxDurationMs?, name?, ...insert options })` accepts WebM or MP4 (`VIDEO_MIME_TYPES`) up to `MAX_VIDEO_BYTES` (200 MiB) and `MAX_VIDEO_DURATION_MS` (5 min), both overridable. It loads the media module, probes the file with mediabunny (`probeVideo`: size, duration, audio, whether this browser decodes the codec), and adds a video asset `vid-<sha256 prefix>` and a video node fitted into 80 % of the scene (`createVideoElement`: whole media, rate 1, no loop, muted) as one undo step (`add-video`), selected. Failures reject with an `Error` whose `code` is `unsupported`, `too_large`, `too_long` or `decode`. The asset's `src` is a `blob:` URL over the file for the session; the loader's `loadBlob` hands the `File` itself to the media pipeline, so it is read from disk on demand and never copied into memory (`createMemoryAssetLoader` also hands `Blob` entries and fetched URLs over as `Blob`s). A host that saves documents uploads the file and replaces `src`. `editor.media` is the attached `MediaPipeline` (or `null` before the module loads). The stage uses preview mode (`<video>` elements kept within 80 ms of the clock) while playing, and exact mode (frame-exact decode, awaited before the frame is shown) when paused, while scrubbing and during `export.png`. `export.svg` rasterises video nodes from exact frames through the node rasterizer's `video` hook; the 2-decoder cap is page-wide, so the stage and the rasterizer together never hold more than 2 decoders. mediabunny is an optional peer dependency: hosts that use video install it (`^1.61.0`). Inspector fields: `trimInMs`, `trimOutMs` (0 = to the end; the field is then left out), `playbackRate` (0.1..10), and the value fields `loop` and `muted`, one undo step per edit.

Framework-free models the Svelte (and later React) panels render: `layerTreeRows(scene, collapsed, previous?)` (rows front to back: the top layer first and, in a layer, its last child first; unchanged rows keep their objects), `treeAncestors`, `planTreeDrop(doc, sceneId, dragId, targetId, 'before' | 'after' | 'inside')` and `planTreeNudge(doc, sceneId, id, 'up' | 'down' | 'in' | 'out')` (core indices from panel positions; `null` for locked nodes or targets, a group into itself, or no change). Inspector: `NUMBER_FIELDS` (ranges from the schema), `clampField`, `numberField` / `valueField` (`{ value | MIXED, keyframed, locked }`), `numberFieldEdits` / `valueFieldEdits` (edits for `setNodesProps`; locked nodes skipped except for name, visible and locked; a keyframed field gets a keyframe at `round(localMs)` so it equals the value at the playhead; between whole milliseconds the solved keyframe value is clamped into the field's range, `keyframeAtPlayhead`), `parseDash`, `withAlpha`, `colorAlpha`, `gradientFrom`, `lockedNodeIds(doc)` (locked nodes, cached per document) and `maskActionState(doc, ids)` (whether Use as mask / Release mask apply, cached per document and selection, shared by the Studio header and the Inspector). Elements: `ELEMENT_KINDS`, `createElement`, `createImageElement`, `inkFor`, `DEFAULT_ELEMENT_FILL`, `IMAGE_MIME_TYPES`.

## Behaviour

- **Rendering.** Store patches go to `renderer.applyPatches` (`replace` → `setDocument`). While playing, clock ticks draw `renderer.renderAt(t)` with guide layers hidden; otherwise the active scene is drawn with `renderer.renderScene(activeSceneId, sceneLocalMs)` (guides shown). At most one render runs and one more waits; the waiting one draws whatever is current when it starts, so playback never builds a backlog. Exports queue behind the current render and the stage is redrawn after them.
- **Errors.** Render, patch-sync and listener errors never reject anywhere: they go to `'error'` listeners, or to `console.error` when there is none.
- **Active scene.** The playhead decides it (core `resolveFrame`: a boundary belongs to the scene that starts there, the very end to the last scene). When the document changes, the active scene keeps its id and local time (clamped into its new duration) and the playhead moves with it. If a transact, undo or redo removes it, the scene before it becomes active (the first scene if it was first) at local time 0, so undoing `addScene` returns to the scene that was active. `replaceDocument` keeps the scene by id, otherwise the same index clamped. Redo does not re-select the scene it restores.
- **Size and zoom.** The renderer is sized to the active scene (`scene.width ?? document.width` × `scene.height ?? document.height`) and resized when another size becomes active; during playback a transition between scenes of different sizes is drawn at the outgoing scene's size. `'fit'` fits the mount's content box (padding excluded). Give the mount its own size (e.g. a flex child with `min-height: 0; overflow: hidden`); a mount sized by its content would grow with the canvas.
- **Stage interaction (CF-201).** On the first mount the editor appends an overlay element after the canvas and positions it over the canvas's box (client rects, so fractional centring offsets are exact), and follows zoom, fit, mount resizes and scene size changes. It hands the interaction the view `{ sceneId: activeSceneId, localMs: sceneLocalMs, displayScale, enabled: !playing }` and refreshes it whenever one of those changes, so playing hides the overlay and cancels a drag, and a scene change clears the selection. It also refreshes the interaction on every store change before publishing, so a published `EditorState.selection` never names a node missing from its `document`. A drag is one store gesture: `change` fires with source `'gesture'` while it runs (renderer patches follow live), `commit` fires once at the end (the store does not notify on commit). Scene commands, `replaceDocument`, `undo` and `redo` cancel a drag first, so they never meet a `gesture_active` error.
- **Inline text (CF-204).** Undo, redo, scene commands, `selectScene` and `play` end a text session first, committing it, so undo while typing undoes the session as a whole. The edited node is hidden in the renderer only on the stage: `export.png` draws it, also when editing starts or ends while the export waits, and the stage gets the current hidden set when the export is done. The measurer is `options.measurer` or one canvas measurer, shared with the renderer and the SVG export.
- **SVG assets (CF-206).** The asset loader is wrapped in `withDataUrlAssets`, so `data:` assets (what `importSvg` creates) load without the host's help; other sources go to the host loader. Deleting an imported node keeps its asset in `doc.assets`. A vector node whose SVG needs texture mode is drawn as a texture by the renderer (one console warning per asset).
- **Determinism.** The editor never reads the wall clock or random numbers; time comes from the clock (the package is in the `check:determinism` scope).

## Re-exports for bindings

UI bindings may import only `@canvasforge/editor` and `@canvasforge/storyboard` (plan §2.1), so this package re-exports what they need: from core `findNode`, `maskBlocker`, `nodesMaskedBy`, `MaskBlocker`, `Filter`, `NodeMask`, `FILTER_TYPES`, `MAX_FILTERS`, `MAX_FILTER_BLUR`, `MAX_FILTER_OFFSET`, `COLOR_FILTER_RANGES`, `HistoryEntry`, `CFDocument`, `Scene`, `Layer`, `Node`, `Transition`, `NormRect`, `CFPatch`, `PatchSource`, `DocumentStore`, `TimelineClock`, `FrameScheduler`, `TextMeasurer`, `AssetRef`, `Color`, `Id`, `Ms`, `Fps`, `TimelineSegment`, `ResolvedFrame`, `ParseResult`, `ValidationIssue`, `CommandError`, `CommandErrorCode`, `formatTimecode`, `totalDurationMs`, `resolveTimeline`, `resolveFrame`, `frameToMs`, `frameCount`, `parseDocument`, `parseAnyVersion`, `MIN_SCENE_DURATION_MS`, `MAX_SCENE_DURATION_MS`, `TIMED_TRANSITION_KINDS`, `DIRECTIONAL_TRANSITION_KINDS`; from renderer-pixi `createRenderer`, `createBrowserFontLoader`, `AssetLoader`, `FontLoader`, `FontRequest`, `Renderer`, `RendererOptions`, `RenderOptions`, `ExtractOptions`, `PixelData`, `RendererStats`; from core also `BLEND_MODES`, `FPS_VALUES`, `MAX_CANVAS_SIDE`, `MAX_TEXT_LENGTH`, `TRANSITION_DIRECTIONS`, `isAnimated`, `sampleNumber`, `nodeIssues`, `DocumentFields`, `GroupNode`, `ImageNode`, `PathNode`, `ShapeNode`, `Paint`, `Stroke`, `Mixed`, `NodeParent`, `NodePropsEdit`, `SvgSanitizeError`, `SvgErrorCode`, `SVG_LIMITS`, `MAX_SVG_RECOLOR_ENTRIES`, `listSvgColors`, `normalizeSvgColor`, `recolorTarget`, `SvgColorUse`, `SvgImportWarning`, `SvgNode`, `MIXED`, `MIN_FONT_SIZE`, `MAX_FONT_SIZE`, `NO_BACKGROUND`, `TextNode`, `TextRun`, `TextStyle`, `TextStylePatch`, `TextStyleState`, `TextToggle`, and for templates (CF-209) `TemplateError`, `VARIABLE_TYPES`, `colorVarSlots`, `isColor`, `templatePlaceholder`, `templateVariableUses`, `variableNameIssue`, `variableValueIssue`, `ColorVarSlot`, `ColorVars`, `VariableDef`, `VariableType`, `VariableUses`, with the editor's own `TemplateValues` and panel models `templateVariableRows`, `defaultVariableValue`, `imageAssets`, `variablesOfType`, `colorBinding`, `imageBinding`, `placeholderVariableNames`, `anyColorSlotBound`; from interaction `MAX_SKEW_DEG`, `upsertAnimatable`, `isLockedInDocument`, `TEXT_TOOLBAR_ATTR`, `planUseAsMask`, `releasableMasks`, `MaskPlan`, `USE_AS_MASK_LABEL`, `RELEASE_MASK_LABEL`, `cropBlocker`, `CropBlocker`, `defaultInteractionMessages`, `Interaction`, `InteractionState`, `InteractionTool`, `InteractionGestureKind`, `InteractionOptions`, `InteractionMessages`, `InteractionMessageOverrides`, `KeyCommand`, `KeyLike`, `SnapHook`, `SnapProposal`.

`createMemoryAssetLoader(map)` builds an `AssetLoader` from `{ [assetId]: Uint8Array | Blob | url }`.

## Tests

- Node (`bun run test`, project `core`): `test/*.test.ts` drive the controller with a fake renderer (`renderer` option) and a manual `FrameScheduler`: state machine, coalescing, scene clamping, every command's apply → undo → redo equality, export, destroy.
- Browser (`bun run test:browser`, project `editor`): `test/*.browser.test.ts` use the real PixiJS renderer in headless Chromium. `video.browser.test.ts` (CF-303) encodes a WebM in the test: the media module loads only for documents with video, `insertVideo` is one undo step with its limits, and paused scrubbing and PNG export show exact frames. `interaction.browser.test.ts` drives the overlay with PointerEvents: overlay placement at fit, zoom 0.5, 2 and 3 and after a resize, one history entry per drag, undo during a drag, keyboard commands, play/scene-change rules, external history and a PNG export with no overlay pixels.

## Not yet

A text tool that draws text boxes (the Elements panel inserts text), clipboard, audio (CF-304), PDF/video export, scene thumbnails, and removing assets no node references any more.
