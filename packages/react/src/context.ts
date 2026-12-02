import type { Editor } from '@canvasforge/editor';
import { createContext, useContext } from 'react';

/**
 * The editor of the closest `<CanvasForgeStage>` (or `<EditorProvider>`):
 * `null` while the editor loads, after it failed to start and after unmount.
 */
export const EditorContext = createContext<Editor | null>(null);
EditorContext.displayName = 'CanvasForgeEditor';

/**
 * The editor of the closest `<CanvasForgeStage>` or `<EditorProvider>`, or
 * `null` while it loads (the editor module is imported on mount, D17) and
 * outside any provider. Re-renders when the editor appears or goes; use
 * {@link useEditorState} or the other hooks to follow its state.
 */
export function useEditor(): Editor | null {
	return useContext(EditorContext);
}
