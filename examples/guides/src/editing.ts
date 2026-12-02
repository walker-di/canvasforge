// Samples of docs/guides/editing.md. Browser code: type-checked by `bun run check:docs`.
import type { Editor } from '@canvasforge/editor';

// #region selection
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
// #endregion selection

// #region transforms
/** Moves, scales and rotates nodes in one undo step. */
export function arrange(editor: Editor, ids: readonly string[]): void {
	editor.commands.setNodesProps(
		ids.map((id, index) => ({ id, patch: { transform: { x: 200 + index * 160, y: 360, rotation: index * 15, scaleX: 1.2, scaleY: 1.2 } } }))
	);
	// Transform fields are merged one level deep, so the fields left out (skew, anchor) keep their values.
}
// #endregion transforms

// #region keyboard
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
// #endregion keyboard

// #region crop
/** Crop mode on the stage for an image or video node; each crop drag is one undo step. */
export function cropImage(editor: Editor, imageId: string): boolean {
	editor.select([imageId]);
	if (!editor.beginCrop()) return false; // not croppable: locked, playing, no declared size, ...
	// The user drags the crop frame and its handles on the stage here; Enter or Escape also leaves crop mode.
	return editor.endCrop();
}
// #endregion crop

// #region snapping
/** Smart guides: moves and resizes snap to the canvas and to other nodes within 6 CSS px. */
export function toggleSnapping(editor: Editor): boolean {
	const next = !editor.getState().snapping;
	editor.setSnapping(next); // Ctrl/Cmd during a drag turns it off for that move only
	return next;
}
// #endregion snapping

// #region text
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
// #endregion text

// #region undo
/** Undo and redo walk the store's history; a stage drag is one entry. */
export function undoTwice(editor: Editor): void {
	const { canUndo } = editor.getState();
	if (canUndo) editor.undo();
	editor.undo();
	editor.redo();
	console.log(editor.store.history().map((entry) => entry.label)); // e.g. ['add-node', 'set-props']
}
// #endregion undo
