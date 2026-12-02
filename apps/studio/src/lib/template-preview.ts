import type { Editor } from '@canvasforge/editor';

/**
 * Draw a template's variables at their defaults on the stage (CF-503): turn
 * on the editor's template preview with no values of its own, so the
 * showcase cover reads "CanvasForge" instead of its `{{headline}}`
 * placeholder in the Design view and while playing. Nothing happens for a
 * document without variables or when a preview is already on. The document
 * and the history are unchanged; the Templates panel's toggle turns the
 * preview off again.
 * @returns Whether the preview was turned on.
 */
export function previewTemplateDefaults(editor: Pick<Editor, 'getState' | 'setTemplatePreview'>): boolean {
	const state = editor.getState();
	if (state.templatePreview !== null || Object.keys(state.document.variables).length === 0) return false;
	editor.setTemplatePreview({});
	return true;
}
