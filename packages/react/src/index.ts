/**
 * `@canvasforge/react`: React 18 / 19 bindings for the CanvasForge editor
 * (plan section 2.11, CF-502). The editor module is imported when a stage
 * mounts, never at module load, so this entry point is safe to import during
 * server rendering and keeps Pixi out of the first bundle (D17).
 */
export { CanvasForgeStage, EditorProvider, type CanvasForgeStageProps, type EditorModule, type EditorProviderProps, type StageEditorOptions } from './stage.js';
export { EditorContext, useEditor } from './context.js';
export {
	downloadBlob,
	shallowEqual,
	useCuts,
	useEditorSelector,
	useEditorState,
	useExport,
	useSelection,
	useTimeline,
	type ExportApi,
	type ExportKind,
	type SelectionApi,
	type TimelineApi
} from './hooks.js';
export { en, formatMessage, ja, ptBR, resolveMessages, type ReactMessageOverrides, type ReactMessages } from './messages.js';
export type { CFDocument, Editor, EditorState } from '@canvasforge/editor';
export type { Cut } from '@canvasforge/storyboard';
