// Public API of @canvasforge/editor (plan section 2.11, CF-107).
export {
	MAX_ZOOM,
	MIN_ZOOM,
	NEW_SCENE_DURATION_MS,
	createEditor,
	type Editor,
	type EditorEvents,
	type EditorExport,
	type EditorMode,
	type EditorOptions,
	type EditorState,
	type EditorZoom,
	type PngExportOptions,
	type RendererFactory,
	type SceneCommands
} from './editor.js';
export { createMemoryAssetLoader, type MemoryAssetSource } from './assets.js';

// Re-exports for UI bindings: @canvasforge/svelte and @canvasforge/react may import only
// @canvasforge/editor and @canvasforge/storyboard (plan §2.1), so what they need from core and
// renderer-pixi is re-exported here.
export {
	CommandError,
	DIRECTIONAL_TRANSITION_KINDS,
	MAX_SCENE_DURATION_MS,
	MIN_SCENE_DURATION_MS,
	TIMED_TRANSITION_KINDS,
	findNode,
	formatTimecode,
	frameCount,
	frameToMs,
	parseAnyVersion,
	parseDocument,
	resolveFrame,
	resolveTimeline,
	totalDurationMs,
	type AssetRef,
	type CFDocument,
	type CFPatch,
	type Color,
	type CommandErrorCode,
	type DocumentStore,
	type Fps,
	type FrameScheduler,
	type HistoryEntry,
	type Id,
	type Layer,
	type Ms,
	type Node,
	type NormRect,
	type ParseResult,
	type PatchSource,
	type ResolvedFrame,
	type Scene,
	type TextMeasurer,
	type TimelineClock,
	type TimelineSegment,
	type Transition,
	type ValidationIssue
} from '@canvasforge/core';
export {
	cropBlocker,
	defaultInteractionMessages,
	type Interaction,
	type InteractionGestureKind,
	type InteractionMessageOverrides,
	type InteractionMessages,
	type InteractionOptions,
	type InteractionState,
	type InteractionTool,
	type CropBlocker,
	type KeyCommand,
	type KeyLike,
	type SnapHook,
	type SnapProposal
} from '@canvasforge/interaction';
export {
	createBrowserFontLoader,
	createRenderer,
	type AssetLoader,
	type ExtractOptions,
	type FontLoader,
	type FontRequest,
	type PixelData,
	type RenderOptions,
	type Renderer,
	type RendererOptions,
	type RendererStats
} from '@canvasforge/renderer-pixi';
