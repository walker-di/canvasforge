# @canvasforge/interaction

Direct manipulation for CanvasForge (plan §2.5, CF-201, CF-202, CF-203, CF-204): hit testing, selection boxes, transform handles (move, resize, rotate, skew), smart guides and snapping, non-destructive crop of images and videos, inline rich text editing, marquee, grouping and keyboard commands. It depends on `@canvasforge/core` only: geometry comes from core (`resolveNodeState`, `localMatrix`, `nodeIntrinsicSize`, `nodeBounds`), never from renderer display objects, and the overlay is DOM/SVG laid over the canvas, so exports never contain it.

## Install

```sh
npm install @canvasforge/interaction@next
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

The package has two layers:

- **Pure modules** (run anywhere, Node-tested): `hitTest`, `marqueeHits`, `selectionBox`, `computeTransform` / `applyTransformEdits`, the smart guides (`collectSnapTargets`, `snapMove`, `snapResize`, `smartSnap`, `createSnapHook`), the crop maths (`cropLayout`, `cropFromExtent`, `panCrop`, `scaleCrop`, `cropBlocker`), the text commands (`commitTextEdit`, `styleTextNodes`, `toggleTextNodes`, `textNodesStyleState`; the run maths itself is core's `rich-edit`), the selection commands and `resolveKeyCommand`.
- **DOM layer** (browser-tested): `createInteraction`, which draws the overlay and turns pointer and keyboard input into store gestures and transactions, and `createTextEditor` with the run/DOM mapping helpers (`renderRichText`, `readDomText`, `domToOffset`, `offsetToDom`, `textStyleCss`, `paragraphCss`).

Panels (CF-208), clipboard copy/paste and a text tool that creates new text nodes are not part of this package yet.

## `createInteraction(config): Interaction`

```ts
import { createInteraction } from '@canvasforge/interaction';

const overlay = document.createElement('div'); // same CSS box as the canvas, stacked above it
const interaction = createInteraction({
	store, // core DocumentStore
	viewport: overlay,
	getView: () => ({ sceneId, localMs, displayScale, enabled: !playing }),
	measurer, // the renderer's TextMeasurer, so text boxes match the pixels
	messages, // optional InteractionMessageOverrides
	options: { smartGuides: true, nudge: 1, bigNudge: 10, dragThreshold: 3 },
	onCommit: (entry) => hostHistory.push(entry) // optional, for history: 'external'
});
interaction.subscribe((state) => render(state)); // { selection, enteredGroupId, tool, hoverId, gesture, snapping, cropTarget, textEditing, textStyle }
window.addEventListener('keydown', (e) => {
	if (!interaction.handleKeydown(e)) hostShortcuts(e);
});
// after any change of zoom, size, scene, time or play state:
interaction.refresh();
interaction.destroy();
```

| Config | | |
|---|---|---|
| `store` | `DocumentStore` | Every edit goes through it: drags as one `beginGesture('transform')`, keys as one `transact` each. |
| `viewport` | `HTMLElement` | Element exactly over the canvas (same CSS box). It receives the pointer events; an `aria-hidden` SVG and a visually hidden `aria-live` region are appended to it. A `position: static` viewport is made `relative`; `touch-action: none` and `user-select: none` are set; it gets `tabindex="0"` and an `aria-label` (from messages) unless it already has them. All of this is undone by `destroy()`. |
| `getView` | `() => InteractionView` | `{ sceneId, localMs, displayScale, enabled }`. Read on every event and on `refresh()`. `displayScale` is CSS px per scene px (the editor's `state.displayScale`). `enabled: false` (playing) hides the overlay, cancels a drag and ignores input. |
| `measurer` | `TextMeasurer` | Optional. Without it `autoHeight` text uses `node.height ?? 0`. |
| `messages` | `InteractionMessageOverrides` | `viewport`, `selectionNone`, `selectionOne` (`{name}`: the node name, or its type from `nodeTypes`), `selectionMany` (`{count}`), `cropStart` / `cropEnd` (`{name}`: crop mode announcements), `textEditStart` / `textEditEnd` (`{name}`: text editing announcements), `textEditor` (accessible name of the text box when the node has no name), `groupName` (name of a group made by Ctrl/Cmd+G), `nodeTypes` (merged key by key). English defaults in `defaultInteractionMessages`; `resolveInteractionMessages` merges. |
| `options.smartGuides` | `boolean` | Initial snapping state (see Smart guides below). Default `true`; change it later with `setSnapping`. |
| `options.snap` | `SnapHook` | A host hook that adjusts the pointer delta of moves and resizes. When given it replaces the built-in smart guides (and draws no guides); it runs only while snapping is on. Default none. |
| `options.nudge` / `bigNudge` | `number` | Arrow / Shift+arrow step in scene px. Defaults 1 / 10. |
| `options.dragThreshold` | `number` | CSS px of travel before a press becomes a drag. Default 3. |
| `options.keepsTextSession` | `(target: Element) => boolean` | Optional. Focus moving to an element it accepts keeps an inline text session open (host toolbars), in addition to elements inside `[data-cf-text-toolbar]` (`TEXT_TOOLBAR_ATTR`), which always do. Editor hosts pass it as `options.interaction.keepsTextSession`. |
| `options.announce` | `boolean` | Default `true`. `false` keeps the overlay's live region empty, for hosts that announce the selection in their own status line (the Svelte `Studio`). |
| `onCommit` | `(entry: HistoryEntry) => void` | Called with the history entry of every committed drag (also with external history, where the store records nothing). |

| `Interaction` | |
|---|---|
| `selection`, `enteredGroupId`, `tool`, `snapping`, `cropTarget`, `textEditing` | Current values (getters). |
| `overlay` | The overlay `SVGSVGElement`. |
| `getState()` / `subscribe(fn)` | Svelte store contract over `InteractionState` `{ selection, enteredGroupId, tool, hoverId, gesture, snapping, cropTarget, textEditing, textStyle }` (`textEditing`: the text node being edited or `null`; `textStyle`: the `TextStyleState` of the text selection while editing, else of the selected text nodes, else `null`); `gesture` is `null` or `'move' \| 'resize' \| 'rotate' \| 'skew' \| 'marquee' \| 'pan' \| 'crop-pan' \| 'crop-scale'` once a drag passed the threshold. |
| `setSelection(ids)` / `clearSelection()` / `selectAll()` | Unknown ids and ids outside the view's scene are dropped. Locked nodes can be selected (outline, no handles). `selectAll` takes the selectable nodes at the current level. |
| `enterGroup(id \| null)` | Make a group's children the pick level, or leave. Non-groups are ignored. |
| `setSnapping(on)` | Turn snapping (smart guides, or the host `snap` hook) on or off. A drag in progress follows at once: its guides are cleared, or its targets are collected on the next pointer move. |
| `setTool('select' \| 'crop' \| 'pan')` | `pan`: dragging scrolls the nearest scrollable ancestor. No zoom gestures. `crop` enters crop mode on the one selected node (ignored unless it can be cropped); another tool leaves it. |
| `beginCrop(id?)` / `endCrop()` | Enter crop mode on `id` (default the only selected node; it becomes the selection) / leave it. `beginCrop` returns `false` while disabled, outside the view's scene, or when `cropBlocker` names a reason (see Crop). |
| `beginTextEdit(id?)` / `endTextEdit({ commit? })` | Start inline editing of text node `id` (default the only selected node; all its text is selected) / end it, committing unless `commit: false`. `beginTextEdit` returns `false` while disabled, outside the view's scene, or for a non-text or locked node. |
| `setTextStyle(patch)` / `toggleTextStyle(toggle)` | While editing: style the text selection (or set the typing style at a collapsed caret), committed with the session. Otherwise: style the whole selected text nodes as one `text-style` entry. Return whether something applied. |
| `handleKeydown(e)` | Returns whether the key was handled (then `preventDefault()` was called). Route keys here first. |
| `execute(command)` | Run a `KeyCommand` directly (toolbar buttons: `{ type: 'group' }`, `{ type: 'ungroup' }`, `{ type: 'delete' }`, …) with the same rules as `handleKeydown`. Returns whether it did something. |
| `cancelGesture()` | Cancel a drag (document restored). Returns whether one was running. |
| `refresh()` | Re-read `getView()` and the store's document, prune ids that left the scene, and redraw. A changed `sceneId` clears the selection. A host that snapshots the selection from its own store listener (registered before the interaction's) calls it there, so it never sees removed ids. |
| `setMessages(messages)` | Replace the strings at runtime (a locale switch). The viewport's `aria-label` follows when the interaction set it. |
| `destroy()` | Idempotent teardown. |

### Pointer

- Press on a node: select it (Shift toggles; Ctrl/Cmd picks the deepest node). Pressing an already selected node of a multi-selection and releasing without a drag narrows the selection to it.
- Drag a selected node: move the whole selection (Shift locks to the dominant axis).
- Press on empty space: marquee (nodes whose oriented box intersects; Shift adds).
- Handles: 8 square resize handles (Shift keeps the ratio on corners: one signed factor for both axes, so they flip or clamp together; Alt resizes about the centre), a round rotate handle 24 CSS px above the top edge (the host leaves room for it around the canvas; magnetic 15° snap within 2°, Shift snaps to 45°, applied to the stored rotation, also under a mirrored parent), Ctrl/Cmd on an edge handle skews (±80°). Only corner handles are drawn when the box is under 12 CSS px; cursors follow the box rotation.
- Every overlay stroke (outlines, hover, selection box, marquee) is `OVERLAY_STROKE` (#1d3a9e) over a wider `OVERLAY_HALO` (white) stroke: any scene colour has at least 3:1 contrast with one of the two.
- Double-click a group: enter it and select the child under the pointer. A press outside the entered group leaves it.
- Double-click a selected text node: edit it inline with the caret at the pointer (see Inline text editing).
- A drag is one store gesture (label `transform`, target `selectionKey(selection)`), committed on `pointerup`, cancelled by Escape, `pointercancel` or a lost pointer capture. A press without 3 CSS px of travel commits nothing.

### Smart guides (CF-202)

On by default. A move or resize drag collects its targets when it starts: the scene canvas (left / centre / right, top / middle / bottom) and the axis-aligned bounds of every other drawn node (visible, on a visible layer, inside its clip window), leaving out the selected nodes that move, their descendants and their ancestor groups. Locked nodes, selected ones included, and `guide`-role layers (drawn while editing) are targets.

- **Move**: the selection's left / centre / right and top / middle / bottom snap per axis to the nearest target line within 6 CSS px (`SNAP_THRESHOLD_PX`; 6 / display scale in scene px). Ties go to the smaller distance, then edge-to-edge over centres, then the lower line. With the Shift axis lock only the free axis snaps. Only the members that move (not locked ones) drive the snap.
- **Equal spacing** (moves): against neighbours that overlap the box on the other axis, the box can centre between its two nearest neighbours or continue the gap of a neighbour pair on either side. It wins only when it needs a smaller move than the closest alignment; the hint is drawn whenever the box ends up exactly at equal spacing.
- **Resize**: only the edges the handle moves snap (both with Alt), and only when the box is axis-aligned (a multi-selection, or one node at a multiple of 90° without skew). Shift on a corner matches the edges where the ratio puts them and snaps the closer axis; `autoHeight` text snaps only its width edges. A selection with a locked member does not snap on resize.
- Ctrl/Cmd held during a move or corner resize turns snapping off for that pointer move. Keyboard nudges never snap.
- While dragging, the overlay draws guide lines (spanning the aligned targets and the dragged box) and equal-spacing markers in `GUIDE_STROKE` (#880050) over the `OVERLAY_HALO`; they go on commit and cancel, are never announced and are never part of the canvas.

### Crop (CF-203)

Crop is "adjust the image inside its frame": only `node.crop` (normalised to the source) changes, never the node box or the source. Image and video nodes can be cropped when they are unlocked (own flag, ancestors, layer), have a positive box, and their asset declares its pixel `width` and `height` (the interaction has no decoded textures; `cropBlocker(doc, id)` returns `'not-found' | 'not-media' | 'locked' | 'empty-box' | 'no-source-size'` or `null`). Video has no `fit` and crops as `fill`.

- Enter: double-click a selected image or video, Enter with exactly one such node selected, `beginCrop(id?)` or `setTool('crop')`. Leave: Enter, Escape (outside a drag; during a drag Escape cancels only the drag), a press outside the node, another selection, a scene change, disabling the view, `endCrop()`, `setTool('select')`, or an edit (undo included) that removes or locks the node. Undo and redo otherwise keep the mode. Leaving returns to the tool that was active before (`pan` stays `pan`). Entering and leaving are announced (`cropStart`, `cropEnd`); when leaving comes with a selection change, both are said together (`cropEnd` first), so `cropEnd` strings should end with sentence punctuation.
- Overlay: the whole source extent (dashed outline, its part outside the window (the frame, or the letterboxed rect for `contain`) covered by a hatch of `OVERLAY_HALO` and `OVERLAY_STROKE` stripes at `CROP_SHADE_OPACITY`, which differ by at least 2.5:1 over any colour; the image pixels are never drawn), the frame outline and four corner scale handles on the extent. A corner outside the visible part of the stage (the window cut by every ancestor that clips its overflow) gets its handle on the extent's diagonal at the edge of that area, and dragging it scales so the grabbed point of the image follows the pointer; the handles follow scrolling and window resizes. No resize or rotate handles.
- Pointer: a drag inside the frame or on the extent moves the image under the frame (clamped so the frame never shows outside the source); a corner handle scales it about the opposite corner (Alt: the centre), keeping its aspect ratio, never past the source (the frame stays covered) and never below 1 source px. Smart guides never apply. One drag = one store gesture labelled `crop` (target `crop:<id>`); a drag that leaves the picture where it was records nothing.
- Arrows / Shift+arrows move the image by 1 / 10 scene px on screen (converted through the node's world matrix), one `crop` transaction per press (repeats coalesce like nudges); a press against the clamp, or with no room to pan, records nothing.
- Written crops are rounded to `CROP_DECIMALS` (6) places, or more per axis when the source extent is large (deep zoom), so rounding never moves the picture by more than `CROP_TIDY_PX` (0.001) node px (`tidyCrop(crop, extent?)`).
- All maths is in node-local px, so rotated, skewed, scaled and mirrored nodes and parents work the same. For `cover`, the written crop is the visible region (box aspect), so the renderer's centring is a no-op and the picture does not jump.

### Keyboard (`handleKeydown`)

| Keys | Effect | History |
|---|---|---|
| Escape | Cancel a drag; else leave crop mode; else leave the entered group (selecting it); else clear the selection. Returns `false` when there is nothing to do. | — |
| Enter | Edit the one selected unlocked text node inline; enter crop mode on the one selected croppable node, or leave crop mode. Returns `false` otherwise. | — |
| Delete / Backspace | Remove the selection (locked nodes stay) | `remove-nodes` |
| Arrows / Shift+arrows | Nudge 1 / 10 scene px (in crop mode: move the image inside its frame) | `nudge`, target `nudge:<selectionKey>` (repeats coalesce); in crop mode `crop`, target `crop:<id>` |
| Ctrl/Cmd+A | Select all at the current level | — |
| Ctrl/Cmd+G / Shift+Ctrl/Cmd+G | Group (selects the group) / ungroup (selects the children) | `group-nodes` / `ungroup` (one per group) |
| Ctrl/Cmd+D | Duplicate, offset +10/+10, select the copies | `duplicate-nodes` |
| Ctrl/Cmd+] / [ (Shift: to front / back) | Z-order | `bring-forward`, `send-backward`, `bring-to-front`, `send-to-back` |
| Ctrl+Alt+M / Cmd+Option+M | Toggle mask (CF-205): when "Use as mask" applies (`planUseAsMask` is not `null`), use the top-most selected shape or path as the mask of the other selected nodes; otherwise release the selection's masks (a selected masked node, or a selected mask target). So the shortcut always does what the enabled button does, and pressing it again on a selection it just masked releases it. Only `key` "m" counts with Ctrl+Alt, so AltGr+M on Windows layouts still types its character; with Cmd+Option the physical key M also counts. | `release-mask` / `use-as-mask` |

While a drag runs, every shortcut except Escape is swallowed (returns `true`, does nothing). Undo/redo (Ctrl/Cmd+Z) are not handled: they stay with the host.

### Inline text editing (CF-204)

Plan D8: a `contenteditable` box (`[data-cf-text-editor]`, `role="textbox"`, `aria-multiline="true"`, named after the node) is laid over the text node inside the viewport with the node's world matrix as a CSS transform at the display scale, and the renderer hides the node while it is open (the editor calls `renderer.setHiddenNodes`). The box renders one span per run (`white-space: pre-wrap`, line breaks as literal `\n`); the document model, not the DOM, is the source of truth.

- Enter: double-click a selected text node (caret at the pointer), Enter with one unlocked text node selected or `beginTextEdit(id?)` (all text selected). Leave, committing: Escape, Ctrl/Cmd+Enter, a press outside the box, another selection, a tool change, a scene change, disabling the view, locking the node, `endTextEdit()`, or focus moving anywhere except a `[data-cf-text-toolbar]` element or one `options.keepsTextSession` accepts. A window blur keeps the session. A mouse press on a toolbar's non-focusable parts (label text, gaps, padding) does not move focus, and a press on a label focuses its field, so neither ends the session. Removing the node discards it. Start and end are announced (`textEditStart`, `textEditEnd`).
- Input goes through `beforeinput`: typed text takes the style of the character before the caret (the next one at the start of a line) or the typing style set at a collapsed caret, and text typed over a selection the style of its first character; Enter inserts a line break; paste and drop take plain text (`\r\n` normalised); Backspace and Delete remove whole grapheme clusters (emoji sequences, combining marks); word and line deletes use the browser's target ranges. Text past `MAX_TEXT_LENGTH` (20000) is cut.
- IME: while a composition runs nothing is re-rendered or recorded, and the model selection (with a typing style set there) stays where the composition started; on `compositionend` the box's text is diffed against the model, anchored on that selection and widened to whole graphemes (a changed half of a surrogate pair or a new combining mark never loses text), and the change is applied as one edit, within `MAX_TEXT_LENGTH`.
- Alt+F10 moves focus to the first enabled control of the first `[data-cf-text-toolbar]` element, keeping the session and the text selection; Escape on a toolbar control brings focus back to the box with that selection.
- Ctrl/Cmd+B / I / U toggle bold, italic and underline on the text selection; Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z and Ctrl+Y step the session's own undo stack (typing coalesces). Keys never reach `handleKeydown` while editing.
- The whole session is one history entry labelled `text` (target `text:<id>`) written as a single-update store gesture, so it never merges with another session; a session that changes nothing records nothing. Toolbar changes on whole nodes (`styleTextNodes`, `toggleTextNodes`) are one `text-style` entry each: the value goes to `base` and is removed from the runs. Every style command makes its values schema-valid first (core `sanitizeTextStylePatch`: size 1-2000 px, weight 100-900, invalid colours and types ignored); `background: null` removes a highlight, also over a base highlight. `InteractionState.textStyle` leaves out locked nodes (commands skip them), so it is `null` when only locked text is selected.
- The browser lays the box out with its own line breaker, so wrapping can differ slightly from core's `layoutText` while typing; the committed node is always drawn by the renderer from the model.

## Store gestures (`@canvasforge/core`)

`store.beginGesture(label, { target? })` returns a `Gesture` `{ active, label, update(recipe), commit(), cancel() }`:

- `update` applies to the document at once and notifies subscribers with source `'gesture'` (renderers preview live).
- `commit` records exactly one history entry (a minimal diff from the start document; `null` and nothing recorded when there is no net change) and returns it, also with `history: 'external'`. Gesture entries never coalesce with neighbouring transacts.
- `cancel` restores the exact start document (same object) and notifies with the inverse patches.
- One gesture at a time: `beginGesture`, `transact`, `undo`, `redo` and `clearHistory` throw `StoreError` (`code: 'gesture_active'`) while one is active, so a host calls `interaction.cancelGesture()` before undoing during a drag. `replace` ends the gesture silently (the replace notification supersedes it). `store.activeGesture()` returns the active gesture.

## Pure API

| Export | |
|---|---|
| `hitTest(doc, sceneId, localMs, point, { measurer?, enteredGroupId?, deep? })` | Topmost selectable node id (scene px), or `null`. Excludes hidden/locked layers, invisible nodes (own flag, ancestors, clip window) and locked nodes. Ellipses hit exactly, other leaves by oriented box (a stroked path's box grows by half the stroke width, so straight lines are hit along their stroke); groups through their descendants. Masks (CF-205) count as drawn: a mask target (core `sceneMasks`) is never hit, and a masked node, or a node in a masked group, is hit only where its target covers the point (an inverse mask: where it does not; a hidden target covers nothing; stars, polygons and paths cover their box). Resolves to the outermost group, the entered group's child, or with `deep` the leaf. |
| `marqueeHits(doc, sceneId, localMs, rect, opts)` | Ids at the current level whose oriented box intersects `rect`. Mask targets never match; a node clipped by a normal mask also needs `rect` to meet the box of its (shown) target. `selectableAtLevel` (Ctrl+A) still includes mask targets, so moving everything keeps masks aligned. |
| `selectableAtLevel(doc, sceneId, localMs, opts)` | What Ctrl/Cmd+A selects. |
| `selectionBox(doc, sceneId, localMs, ids, { measurer? })` | `OrientedBox` `{ matrix, rect, corners, center, bounds }`: one node's oriented box, or the axis-aligned union for several. `handlePoint(box, handle)` gives handle positions. |
| `computeTransform(input)` | Edits of one drag frame from the start document: move, resize, rotate or skew (see the JSDoc for the exact rules and the multi-selection approximation for rotated members). |
| `applyTransformEdits(draft, startDoc, edits, localMs)` | Write the edits; animated fields get a keyframe at `round(localMs)` whose value makes the field equal the edit at `localMs` (existing keyframe: value replaced, easing kept; new keyframe: the neighbouring easing). Width, height and anchor stay static. |
| `collectSnapTargets(doc, sceneId, localMs, ids, { measurer? })` | Smart-guide targets of a drag of `ids` (see Smart guides). Mask targets are not targets: they are never drawn. |
| `snapMove(targets, bounds, delta, { threshold, lockedAxis? })` / `snapResize(targets, box, handle, delta, modifiers, threshold, { lockHeight? })` | Snap a move or a resize: `{ delta, guides, spacing }`. |
| `smartSnap(targets, proposal, scale)` / `createSnapHook(targets, scale, onResult?)` / `snapThreshold(scale)` | Snap a `SnapProposal` at a view scale; a `SnapHook` for `computeTransform`. |
| `cropLayout(frame)` / `cropFromExtent(window, extent)` | Window (where the crop region is drawn) and extent (where the whole source would be drawn) in node-local px, consistent with core `placeImage` for every fit; and the inverse. `cropFrameOf(doc, id)` builds the `CropFrame` (box, source size from the asset, fit, crop). |
| `panCrop(frame, delta)` / `scaleCrop(frame, corner, pointer, { fromCenter? })` | New `{ crop, extent }` for a pan or a corner scale, with the limits above; they round-trip through `placeImage`. `tidyCrop` rounds to 6 decimals inside the source. |
| `resetCrop(store, id)` / `nudgeCrop(store, sceneId, localMs, id, delta)` | Remove the crop / move the image by scene px (label `crop`). |
| `nudgeSelection`, `removeSelection`, `duplicateSelection`, `groupSelection`, `ungroupSelection`, `reorderSelection` | The keyboard commands, usable from toolbars (the Studio's Group / Ungroup / Delete buttons). |
| `planUseAsMask(doc, ids)` / `useSelectionAsMask(store, ids)` | "Use as mask": the top-most selected shape or path (paint order) masks the other unlocked top-level selected nodes; one `use-as-mask` entry. `null` (nothing changes) with fewer than two nodes, no shape or path, several scenes, a locked or masked target, or a node core `maskBlocker` refuses (masks never chain). |
| `releasableMasks(doc, ids)` / `releaseSelectionMask(store, ids)` | "Release mask": removes the masks of the selected unlocked nodes and of the unlocked nodes masked by a selected node; one `release-mask` entry. The former target is drawn again. |
| `lockedNodeIds(doc)` | Every node locked by itself, an ancestor group or its layer, in one walk (`isLockedInDocument` for all nodes). `planUseAsMask`, `releasableMasks` and `topLevelSelection` also walk the document once, whatever the selection size. |
| `resolveKeyCommand(e, { nudge?, bigNudge? })` | The shortcut table above as data. |
| `placeScene`, `placeNode`, `placeSceneById` | Every node of a scene with its world matrix, local box, effective visibility and lock state. |

Rotation moves each node so that its box centre turns exactly about the selection centre, whatever its parents (under a non-uniformly scaled parent the shape itself is also sheared on screen).

Resize writes `width`/`height` for shape, image, svg, video, text (width only when `autoHeight`; the top edge stays fixed while the height re-lays out, or the vertical centre with Alt and in a multi-selection), model3d and procedural nodes (clamped to at least 1 px, never flipped), and `scaleX`/`scaleY` for path, group and audio nodes (dragging across the opposite side flips them).
