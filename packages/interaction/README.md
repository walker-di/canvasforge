# @canvasforge/interaction

Direct manipulation for CanvasForge (plan §2.5, CF-201): hit testing, selection boxes, transform handles (move, resize, rotate, skew), marquee, grouping and keyboard commands. It depends on `@canvasforge/core` only: geometry comes from core (`resolveNodeState`, `localMatrix`, `nodeIntrinsicSize`, `nodeBounds`), never from renderer display objects, and the overlay is DOM/SVG laid over the canvas, so exports never contain it.

The package has two layers:

- **Pure modules** (run anywhere, Node-tested): `hitTest`, `marqueeHits`, `selectionBox`, `computeTransform` / `applyTransformEdits`, the selection commands and `resolveKeyCommand`.
- **DOM layer** (browser-tested): `createInteraction`, which draws the overlay and turns pointer and keyboard input into store gestures and transactions.

Smart guides (CF-202), crop (CF-203), inline text editing (CF-204), panels (CF-208) and clipboard copy/paste are not part of this package yet; `options.snap` is the hook CF-202 plugs into.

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
	options: { snap, nudge: 1, bigNudge: 10, dragThreshold: 3 },
	onCommit: (entry) => hostHistory.push(entry) // optional, for history: 'external'
});
interaction.subscribe((state) => render(state)); // { selection, enteredGroupId, tool, hoverId, gesture }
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
| `messages` | `InteractionMessageOverrides` | `viewport`, `selectionNone`, `selectionOne` (`{name}`: the node name, or its type from `nodeTypes`), `selectionMany` (`{count}`), `groupName` (name of a group made by Ctrl/Cmd+G), `nodeTypes` (merged key by key). English defaults in `defaultInteractionMessages`; `resolveInteractionMessages` merges. |
| `options.snap` | `SnapHook` | Adjusts the pointer delta of moves and resizes. Default none. |
| `options.nudge` / `bigNudge` | `number` | Arrow / Shift+arrow step in scene px. Defaults 1 / 10. |
| `options.dragThreshold` | `number` | CSS px of travel before a press becomes a drag. Default 3. |
| `options.announce` | `boolean` | Default `true`. `false` keeps the overlay's live region empty, for hosts that announce the selection in their own status line (the Svelte `Studio`). |
| `onCommit` | `(entry: HistoryEntry) => void` | Called with the history entry of every committed drag (also with external history, where the store records nothing). |

| `Interaction` | |
|---|---|
| `selection`, `enteredGroupId`, `tool` | Current values (getters). |
| `overlay` | The overlay `SVGSVGElement`. |
| `getState()` / `subscribe(fn)` | Svelte store contract over `InteractionState` `{ selection, enteredGroupId, tool, hoverId, gesture }`; `gesture` is `null` or `'move' \| 'resize' \| 'rotate' \| 'skew' \| 'marquee' \| 'pan'` once a drag passed the threshold. |
| `setSelection(ids)` / `clearSelection()` / `selectAll()` | Unknown ids and ids outside the view's scene are dropped. Locked nodes can be selected (outline, no handles). `selectAll` takes the selectable nodes at the current level. |
| `enterGroup(id \| null)` | Make a group's children the pick level, or leave. Non-groups are ignored. |
| `setTool('select' \| 'pan')` | `pan`: dragging scrolls the nearest scrollable ancestor. No zoom gestures. |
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
- A drag is one store gesture (label `transform`, target `selectionKey(selection)`), committed on `pointerup`, cancelled by Escape, `pointercancel` or a lost pointer capture. A press without 3 CSS px of travel commits nothing.

### Keyboard (`handleKeydown`)

| Keys | Effect | History |
|---|---|---|
| Escape | Cancel a drag; else leave the entered group (selecting it); else clear the selection. Returns `false` when there is nothing to do. | — |
| Delete / Backspace | Remove the selection (locked nodes stay) | `remove-nodes` |
| Arrows / Shift+arrows | Nudge 1 / 10 scene px | `nudge`, target `nudge:<selectionKey>` (repeats coalesce) |
| Ctrl/Cmd+A | Select all at the current level | — |
| Ctrl/Cmd+G / Shift+Ctrl/Cmd+G | Group (selects the group) / ungroup (selects the children) | `group-nodes` / `ungroup` (one per group) |
| Ctrl/Cmd+D | Duplicate, offset +10/+10, select the copies | `duplicate-nodes` |
| Ctrl/Cmd+] / [ (Shift: to front / back) | Z-order | `bring-forward`, `send-backward`, `bring-to-front`, `send-to-back` |

While a drag runs, every shortcut except Escape is swallowed (returns `true`, does nothing). Undo/redo (Ctrl/Cmd+Z) are not handled: they stay with the host.

## Store gestures (`@canvasforge/core`)

`store.beginGesture(label, { target? })` returns a `Gesture` `{ active, label, update(recipe), commit(), cancel() }`:

- `update` applies to the document at once and notifies subscribers with source `'gesture'` (renderers preview live).
- `commit` records exactly one history entry (a minimal diff from the start document; `null` and nothing recorded when there is no net change) and returns it, also with `history: 'external'`. Gesture entries never coalesce with neighbouring transacts.
- `cancel` restores the exact start document (same object) and notifies with the inverse patches.
- One gesture at a time: `beginGesture`, `transact`, `undo`, `redo` and `clearHistory` throw `StoreError` (`code: 'gesture_active'`) while one is active, so a host calls `interaction.cancelGesture()` before undoing during a drag. `replace` ends the gesture silently (the replace notification supersedes it). `store.activeGesture()` returns the active gesture.

## Pure API

| Export | |
|---|---|
| `hitTest(doc, sceneId, localMs, point, { measurer?, enteredGroupId?, deep? })` | Topmost selectable node id (scene px), or `null`. Excludes hidden/locked layers, invisible nodes (own flag, ancestors, clip window) and locked nodes. Ellipses hit exactly, other leaves by oriented box (a stroked path's box grows by half the stroke width, so straight lines are hit along their stroke); groups through their descendants. Resolves to the outermost group, the entered group's child, or with `deep` the leaf. |
| `marqueeHits(doc, sceneId, localMs, rect, opts)` | Ids at the current level whose oriented box intersects `rect`. |
| `selectableAtLevel(doc, sceneId, localMs, opts)` | What Ctrl/Cmd+A selects. |
| `selectionBox(doc, sceneId, localMs, ids, { measurer? })` | `OrientedBox` `{ matrix, rect, corners, center, bounds }`: one node's oriented box, or the axis-aligned union for several. `handlePoint(box, handle)` gives handle positions. |
| `computeTransform(input)` | Edits of one drag frame from the start document: move, resize, rotate or skew (see the JSDoc for the exact rules and the multi-selection approximation for rotated members). |
| `applyTransformEdits(draft, startDoc, edits, localMs)` | Write the edits; animated fields get a keyframe at `round(localMs)` (existing keyframe: value replaced, easing kept; new keyframe: the neighbouring easing). Width, height and anchor stay static. |
| `nudgeSelection`, `removeSelection`, `duplicateSelection`, `groupSelection`, `ungroupSelection`, `reorderSelection` | The keyboard commands, usable from toolbars (the Studio's Group / Ungroup / Delete buttons). |
| `resolveKeyCommand(e, { nudge?, bigNudge? })` | The shortcut table above as data. |
| `placeScene`, `placeNode`, `placeSceneById` | Every node of a scene with its world matrix, local box, effective visibility and lock state. |

Rotation moves each node so that its box centre turns exactly about the selection centre, whatever its parents (under a non-uniformly scaled parent the shape itself is also sheared on screen).

Resize writes `width`/`height` for shape, image, svg, video, text (width only when `autoHeight`; the top edge stays fixed while the height re-lays out, or the vertical centre with Alt and in a multi-selection), model3d and procedural nodes (clamped to at least 1 px, never flipped), and `scaleX`/`scaleY` for path, group and audio nodes (dragging across the opposite side flips them).
