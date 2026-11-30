import type { Editor, EditorState } from '@canvasforge/editor';
import { getContext, hasContext, setContext } from 'svelte';
import { fromStore } from 'svelte/store';

const EDITOR_KEY = Symbol.for('@canvasforge/svelte/editor');

/**
 * Make `editor` available to descendants through {@link useEditor}. Call it
 * during component initialisation (Svelte's `setContext` rule). `<Studio>`
 * and `<EditorProvider>` call it for you.
 * @returns `editor`.
 */
export function setEditorContext(editor: Editor): Editor {
	return setContext(EDITOR_KEY, editor);
}

/**
 * The editor set by the closest ancestor's {@link setEditorContext}. Call it
 * during component initialisation.
 * @throws Error when no ancestor provided an editor.
 */
export function useEditor(): Editor {
	if (!hasContext(EDITOR_KEY)) {
		throw new Error('useEditor: no editor in context; render inside <Studio> or <EditorProvider>, or call setEditorContext(editor) in an ancestor');
	}
	return getContext<Editor>(EDITOR_KEY);
}

/**
 * Rune-friendly view of the editor state: `current` is reactive in `$derived`,
 * `$effect` and markup, and reads `editor.getState()` elsewhere. In a
 * component, `$editor` works as well, because {@link Editor.subscribe}
 * follows the Svelte store contract.
 */
export function editorState(editor: Editor): { readonly current: EditorState } {
	return fromStore(editor);
}
