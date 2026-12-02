---
title: Editing
---

# Editing

The editor (`@canvasforge/editor`) puts direct manipulation from `@canvasforge/interaction` over the PixiJS canvas: an overlay element on top of the canvas draws handles, guides and the marquee, takes pointer and keyboard input, and turns each gesture into store commands. The Svelte `<Studio>` and the React stage use the same editor, so everything here works in both.

On the stage: click selects (Shift toggles, Ctrl/Cmd picks inside groups), dragging moves, a press on empty space draws a marquee, the eight square handles resize (Shift keeps the ratio, Alt resizes from the centre), the round handle rotates (snapping to 15°, Shift to 45°), Ctrl/Cmd on an edge handle skews, and a double-click enters a group or starts text editing.

## Selection

<!-- snippet: examples/guides/src/editing.ts#selection -->
```ts
/** Selects nodes, reads the selection back and listens to changes. */
export function selectNodes(editor: Editor, ids: readonly string[]): () => void {
	editor.select(ids); // the stage selection (empty array clears it)
	console.log(editor.getState().selection); // ids in selection order
	let previous = editor.getState().selection;
	return editor.subscribe((state) => {
		if (state.selection !== previous) {
			previous = state.selection;
			console.log('selection', state.selection);
		}
	});
}
```

`EditorState.selection` never names a node that is no longer in its `document`. Playing hides the overlay and cancels a drag; switching scenes clears the selection.

## Transforms

Stage drags are one undo step each. From code, `commands.setNodesProps` edits several nodes in one transaction; every resulting node is validated and one failure refuses the whole list:

<!-- snippet: examples/guides/src/editing.ts#transforms -->
```ts
/** Moves, scales and rotates nodes in one undo step. */
export function arrange(editor: Editor, ids: readonly string[]): void {
	editor.commands.setNodesProps(
		ids.map((id, index) => ({ id, patch: { transform: { x: 200 + index * 160, y: 360, rotation: index * 15, scaleX: 1.2, scaleY: 1.2 } } }))
	);
	// Transform fields are merged one level deep, so the fields left out (skew, anchor) keep their values.
}
```

Locked nodes (or nodes in a locked layer or group) cannot be selected on the stage, and `removeNodes` skips them. Grouping, ungrouping, z-order and masks are stage commands too (Ctrl/Cmd+G, Shift+Ctrl/Cmd+G, Ctrl/Cmd+] and [, `useAsMask` / `releaseMask`).

## Keyboard

`handleKeydown` gives the stage the first look at a key and tells you whether it handled it:

<!-- snippet: examples/guides/src/editing.ts#keyboard -->
```ts
/** Hands keys to the stage first (arrows nudge, Delete, Ctrl/Cmd+A, Ctrl/Cmd+G, ...), then to the page. */
export function wireKeyboard(editor: Editor): () => void {
	const onKeydown = (event: KeyboardEvent) => {
		if (editor.handleKeydown(event)) return; // handled (and preventDefault'ed) by the stage
		const mod = event.ctrlKey || event.metaKey;
		if (mod && event.key.toLowerCase() === 'z') {
			event.preventDefault();
			if (event.shiftKey) editor.redo();
			else editor.undo();
		}
	};
	window.addEventListener('keydown', onKeydown);
	return () => window.removeEventListener('keydown', onKeydown);
}
```

The stage handles Delete / Backspace, arrows (Shift for 10 px), Ctrl/Cmd+A, grouping, duplicate (Ctrl/Cmd+D), z-order and Escape. `<Studio>` and the React stage add undo, redo and Space for play / pause.

## Crop

Crop is non-destructive: it writes a normalised `crop` rectangle on an image or video node and keeps the source untouched. It works on one unlocked image or video whose asset declares its pixel size, and not while playing:

<!-- snippet: examples/guides/src/editing.ts#crop -->
```ts
/** Crop mode on the stage for an image or video node; each crop drag is one undo step. */
export function cropImage(editor: Editor, imageId: string): boolean {
	editor.select([imageId]);
	if (!editor.beginCrop()) return false; // not croppable: locked, playing, no declared size, ...
	// The user drags the crop frame and its handles on the stage here; Enter or Escape also leaves crop mode.
	return editor.endCrop();
}
```

Double-clicking a selected image or video also enters crop mode, and Enter, Escape or a press outside the node leaves it. `resetCrop` removes the crop again (one undo step).

## Smart guides and snapping

<!-- snippet: examples/guides/src/editing.ts#snapping -->
```ts
/** Smart guides: moves and resizes snap to the canvas and to other nodes within 6 CSS px. */
export function toggleSnapping(editor: Editor): boolean {
	const next = !editor.getState().snapping;
	editor.setSnapping(next); // Ctrl/Cmd during a drag turns it off for that move only
	return next;
}
```

Moves and resizes snap to the canvas edges and centre and to the edges and centres of other nodes, with equal-spacing hints. The snap distance (6 CSS px) is fixed. The `interaction` option of `createEditor` sets the numeric steps (`nudge`, `bigNudge`, `dragThreshold`); its `snap` hook is not a distance but replaces the built-in smart guides with your own snapping, and no guides are drawn.

## Text

Text is edited in place in a visible `contenteditable` box laid over the stage (plan D8), so IME composition, the clipboard and selection come from the browser. While the box is open the GPU node is hidden; on commit the session is one `text` history entry with its style runs:

<!-- snippet: examples/guides/src/editing.ts#text -->
```ts
/** Inline text editing with IME: a contenteditable box over the stage, committed as one undo step. */
export function styleText(editor: Editor, textId: string): void {
	editor.select([textId]);
	editor.beginTextEdit(); // the selected text node; the GPU node is hidden while the box is open
	editor.toggleTextStyle('bold'); // applies to the text selection inside the box
	editor.setTextStyle({ fill: '#e0533d', fontSize: 64 });
	editor.endTextEdit(); // commit (pass { commit: false } to discard)
	// Without an open box the same calls style the whole selected text nodes.
	editor.setTextStyle({ letterSpacing: 2 });
}
```

Font sizes are clamped to the schema range, and a style that varies over the selection reads as `MIXED` in `EditorState.textStyle`.

## Undo and redo

<!-- snippet: examples/guides/src/editing.ts#undo -->
```ts
/** Undo and redo walk the store's history; a stage drag is one entry. */
export function undoTwice(editor: Editor): void {
	const { canUndo } = editor.getState();
	if (canUndo) editor.undo();
	editor.undo();
	editor.redo();
	console.log(editor.store.history().map((entry) => entry.label)); // e.g. ['add-node', 'set-props']
}
```

Undo during a stage drag cancels the drag instead. With `createEditor({ history: 'external' })` the host owns history: `undo` and `redo` return `false` and the host rebuilds its own stack from `editor.on('change', (doc, patches, source) => …)`.

## Panels

`@canvasforge/svelte` ships the Elements, Layers, Inspector, Templates and Timeline panels. They are built on framework-free models the editor exports (`layerTreeRows`, `planTreeDrop`, `numberField`, `numberFieldEdits`, `timelineRows`, …), so a React or vanilla host can build the same panels; see the API reference of `@canvasforge/editor`.
