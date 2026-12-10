import {
	CommandError,
	SVG_LAYERED_LIMITS,
	SVG_LIMITS,
	addAssetsAndLayers as coreAddAssetsAndLayers,
	applyTemplateVariables,
	decomposeSvg,
	resolveTemplate,
	scenePosterMs,
	swapNodeAsset as coreSwapNodeAsset,
	bindColorVariable as coreBindColorVariable,
	bindImageVariable as coreBindImageVariable,
	defineVariable as coreDefineVariable,
	removeVariable as coreRemoveVariable,
	insertPlaceholder as coreInsertPlaceholder,
	setVariableImage as coreSetVariableImage,
	renameVariable as coreRenameVariable,
	updateVariable as coreUpdateVariable,
	templatePlaceholder,
	variableNameIssue,
	type ColorVarSlot,
	type VariableDef,
	addFilter as coreAddFilter,
	addEffect as coreAddEffect,
	setEffects as coreSetEffects,
	updateEffect as coreUpdateEffect,
	removeEffect as coreRemoveEffect,
	type EffectRef,
	type ProceduralNode,
	addImage as coreAddImage,
	addVideo as coreAddVideo,
	addAudio as coreAddAudio,
	addModel3d as coreAddModel3d,
	documentHasModel3d,
	type Model3dNode,
	type Model3dPrimitive,
	resolveAudioSchedule,
	addAudioTrack as coreAddAudioTrack,
	removeAudioTrack as coreRemoveAudioTrack,
	renameAudioTrack as coreRenameAudioTrack,
	addAudioClip as coreAddAudioClip,
	updateAudioClip as coreUpdateAudioClip,
	removeAudioClip as coreRemoveAudioClip,
	type AudioClip,
	addNode as coreAddNode,
	createId,
	encodeBase64,
	moveLayer as coreMoveLayer,
	moveNode as coreMoveNode,
	addLayer as coreAddLayer,
	removeLayer as coreRemoveLayer,
	setNodesProps as coreSetNodesProps,
	planNodesProps,
	sha256Hex,
	updateDocument as coreUpdateDocument,
	updateLayer as coreUpdateLayer,
	type DocumentFields,
	type Layer,
	type NodePropsEdit,
	addImportedSvg,
	findNode,
	decodeDataUrl,
	iterateNodes,
	importSvg as coreImportSvg,
	listSvgColors,
	sanitizeSvg,
	addScene as coreAddScene,
	clearMask as coreClearMask,
	createStore,
	createTimelineClock,
	duplicateScene as coreDuplicateScene,
	moveScene as coreMoveScene,
	removeFilter as coreRemoveFilter,
	removeScene as coreRemoveScene,
	resolveFrame,
	setFilters as coreSetFilters,
	setMask as coreSetMask,
	setSvgColor as coreSetSvgColor,
	setSvgRecolor as coreSetSvgRecolor,
	totalDurationMs,
	updateFilter as coreUpdateFilter,
	updateScene,
	type AssetRef,
	type CFDocument,
	type Filter,
	type CFPatch,
	type DocumentStore,
	type Easing,
	type FrameScheduler,
	type Gesture,
	type HistoryEntry,
	type NodeLocation,
	type PatchSource,
	type Scene,
	type SvgColorUse,
	type SvgImportOptions,
	type SvgImportWarning,
	type TextMeasurer,
	type TextStylePatch,
	type TextStyleState,
	type TextToggle,
	type TimelineClock,
	type Animatable,
	cameraKeyframes,
	cameraPresetForMove,
	cameraPresetKeyframes,
	clampCameraRect,
	planCameraDrag,
	removeCameraKeyframe as coreRemoveCameraKeyframe,
	sameCameraRect,
	sceneCameraRect,
	setCamera as coreSetCamera,
	setCameraEasing as coreSetCameraEasing,
	FULL_NORM_RECT,
	MIN_CAMERA_SIZE,
	type CameraHandle,
	type CameraPreset,
	type Keyframe,
	type NormRect
} from '@canvasforge/core';
import {
	createInteraction,
	nodeLocalRect,
	removeSelection,
	releaseSelectionMask,
	resetCrop as resetNodeCrop,
	useSelectionAsMask,
	type Interaction,
	type MaskPlan,
	type InteractionMessageOverrides,
	type InteractionOptions,
	type InteractionState,
	type InteractionTool,
	type KeyLike
} from '@canvasforge/interaction';
import { createCanvasMeasurer, createNodeRasterizer, createRenderer, type AssetLoader, type FontLoader, type NodeRasterizer, type RasterBox, type Renderer, type RendererOptions } from '@canvasforge/renderer-pixi';
import {
	IMAGE_MIME_TYPES,
	MAX_IMAGE_BYTES,
	MAX_VIDEO_BYTES,
	MAX_VIDEO_DURATION_MS,
	VIDEO_MIME_TYPES,
	MAX_AUDIO_BYTES,
	MAX_AUDIO_DURATION_MS,
	createAudioElement,
	createElement,
	createImageElement,
	createVideoElement,
	isAcceptedAudioFile,
	type ElementDefaults,
	type ElementKind
} from './elements.js';
import {
	computeAutoSwayOffset,
	PARALLAX_3_DEPTHS,
	PARALLAX_3_LABELS,
	type EditorAiCompareModelEntry,
	type EditorAiCompareRequest,
	type EditorAiCompareResult,
	type EditorAiComparisonLayersOutcome,
	type EditorAiController,
	type EditorAiCutoutOptions,
	type EditorAiDecomposeLayersOptions,
	type EditorAiEditLayerOptions,
	type EditorAiEditOptions,
	type EditorAiGenerateOptions,
	type EditorAiInpaintMaskOptions,
	type EditorAiInsertComparisonLayersOptions,
	type EditorAiLayeredSvgOptions,
	type EditorAiLayersOutcome,
	type EditorAiNodeOutcome,
	type EditorAiPerceptionMapOptions,
	type EditorAiProvider,
	type EditorAiProviderLoader,
	type EditorAiSessionState,
	type EditorAiSessionTurn,
	type EditorAiUpscaleOptions,
	type EditorAiVariantsOptions,
	type EditorAiVariantsResult
} from './ai.js';
import { MAX_MODEL3D_FILE_BYTES, MODEL3D_FILE_TYPES, createModel3dElement, loadModel3dModule, model3dFileType, type Model3dModule, type Model3dModuleLoader } from './model3d.js';
import type { Model3dBridgeApi, Model3dInfo, Model3dWarning } from '@canvasforge/renderer-3d';
import {
	loadHyperFramesModule,
	maskedRasterDocument,
	type EditableExportPlan,
	type HyperFramesExportMode,
	type HyperFramesExportProgress,
	type HyperFramesExportWarning,
	type HyperFramesModule,
	type HyperFramesModuleLoader
} from './hyperframes.js';
import { SessionVideos, createGestureAudioContext, documentHasMedia, documentHasVideo, loadMediaModule, type GestureAudioContext, type MediaModule, type MediaModuleLoader } from './media.js';
import type { AudioPlayer, ExportVideoOptions, LoudnessOptions, MediaPipeline, PlayerAudioContext, VideoExportCapability, VideoExportFormat, VideoExportLimits, VideoExportPlan, VideoExportProgress } from '@canvasforge/video';
import { insertionLayer, layerHasLocks, type TreeMove } from './panels.js';
import { adjacentCameraKeyframe, cameraKeyframeAt, cameraValueWithRect, snapCameraCentre, type StageView } from './camera.js';
import { lockedNodeIds } from './inspector.js';
import { fileStem, readSvgSource, withDataUrlAssets } from './svg.js';
import type { PdfExportProgress, PdfExportWarningInfo, PdfModule, PdfModuleLoader, PdfPageInfo, PdfSkippedFont } from './pdf.js';
import {
	adjacentKeyframeTime,
	copyKeyframes as copyTimelineKeyframes,
	animatableAt as animatableOf,
	frameStepMs,
	keyframeKey,
	lastPlayheadMs,
	playheadKeyframes,
	planAddKeyframe,
	planAudioClipMove,
	planClipWindow,
	planKeyframeDelete,
	planKeyframeEasing,
	planKeyframeMove,
	planKeyframePaste,
	planSetClipWindow,
	propertyRowId,
	sceneStart as timelineSceneStart,
	timelineSnapTargets,
	type ClipEdge,
	type ClipWindow,
	type KeyframeClipboard,
	type KeyframeMovePlan,
	type KeyframePastePlan,
	type KeyframeProperty,
	type KeyframeRef,
	type TimelineSnap
} from './timeline.js';

/** Smallest zoom {@link Editor.setZoom} accepts; smaller numbers are clamped up to it. */
export const MIN_ZOOM = 0.1;
/** Largest zoom {@link Editor.setZoom} accepts; larger numbers are clamped down to it. */
export const MAX_ZOOM = 8;
/** Duration (ms) of a scene created by {@link SceneCommands.addScene}. */
export const NEW_SCENE_DURATION_MS = 3000;

/** `edit`: the active scene is drawn alone at its local time. `play`: the clock runs and the timeline is drawn with transitions. */
export type EditorMode = 'edit' | 'play';

/** A zoom factor (CSS px per scene px) or `'fit'` (fit the mount element). */
export type EditorZoom = number | 'fit';

/** Creates the renderer. Injected in tests; the default is renderer-pixi's `createRenderer`. */
export type RendererFactory = (options: RendererOptions) => Promise<Renderer>;

/** Snapshot of everything a UI binding shows. A new object is published on every change (compare `revision`). */
export interface EditorState {
	/** Current document (deeply frozen; never mutate it). */
	readonly document: CFDocument;
	/** Id of the scene on the stage. */
	readonly activeSceneId: string;
	/** Index of the active scene in `document.scenes`. */
	readonly activeSceneIndex: number;
	/** `play` exactly while the clock is playing. */
	readonly mode: EditorMode;
	/** Playhead in document time (ms), within `[0, durationMs]`. */
	readonly timeMs: number;
	/** Playhead inside the active scene (ms), `timeMs` minus the scene's start. */
	readonly sceneLocalMs: number;
	/** Zoom as set: a number in `[MIN_ZOOM, MAX_ZOOM]` or `'fit'`. */
	readonly zoom: EditorZoom;
	/** Effective CSS scale of the canvas (scene px to CSS px); equals `zoom` unless `zoom` is `'fit'`. Not in the CF-107 spec; added for bindings. */
	readonly displayScale: number;
	/** Whether {@link Editor.undo} would do something (always `false` with external history). */
	readonly canUndo: boolean;
	/** Whether {@link Editor.redo} would do something (always `false` with external history). */
	readonly canRedo: boolean;
	/** Whether the clock is playing. */
	readonly playing: boolean;
	/** Total document duration (ms), core `totalDurationMs`. */
	readonly durationMs: number;
	/** Selected node ids on the stage (CF-201), in selection order. Always empty without an {@link Editor.interaction}. */
	readonly selection: readonly string[];
	/** Group the user entered on the stage (double-click), or `null`. */
	readonly enteredGroupId: string | null;
	/** Pointer tool of the stage: `select` (default), `crop` (crop mode, CF-203) or `pan`. */
	readonly tool: InteractionTool;
	/** The image or video node in crop mode (CF-203), or `null`. See {@link Editor.beginCrop}. */
	readonly cropTarget: string | null;
	/** Whether stage moves and resizes snap to smart guides (CF-202). See {@link Editor.setSnapping}. */
	readonly snapping: boolean;
	/** The text node being edited inline on the stage (CF-204), or `null`. See {@link Editor.beginTextEdit}. */
	readonly textEditing: string | null;
	/**
	 * Effective text style for a toolbar (pressed states): of the text
	 * selection while editing, else of the selected unlocked text nodes when
	 * every selected node is text; `null` otherwise (then style commands do
	 * nothing, e.g. only locked text is selected). Values that differ are
	 * `'mixed'`. See `InteractionState.textStyle`.
	 */
	readonly textStyle: TextStyleState | null;
	/**
	 * Template preview values the stage draws (CF-209), or `null` when the
	 * stage shows the template itself. See {@link Editor.setTemplatePreview}.
	 */
	readonly templatePreview: TemplateValues | null;
	/**
	 * What the stage draws while editing (CF-309): `canvas` (default) the
	 * whole scene canvas, `camera` the active scene through its camera (view
	 * only: the stage interaction is off, as while playing). Playback and
	 * exports always use the camera. See {@link EditorCamera.setView}.
	 */
	readonly stageView: StageView;
	/**
	 * Whether {@link EditorExport.video} is running (CF-305): playback is
	 * paused and `play()` does nothing until it ends. Edits stay possible; the
	 * export draws the document as it was when it started.
	 */
	readonly exportingVideo: boolean;
	/** Increments by one each time a new state is published. Starts at 0. */
	readonly revision: number;
}

/** Template variable values by name (CF-209): text, an image asset id, or a `#rrggbb[aa]` colour. */
export type TemplateValues = Readonly<Record<string, string>>;

/** Shared empty selection of {@link EditorState.selection}. */
const NO_SELECTION: readonly string[] = Object.freeze([]);

/** Listener signatures of {@link Editor.on}. */
export interface EditorEvents {
	/** After each store change (transact, undo, redo, replace), with the store's frozen patches. */
	change: (document: CFDocument, patches: readonly CFPatch[], source: PatchSource) => void;
	/** When the active scene changes (selection, playhead crossing a boundary, removal). */
	scene: (sceneId: string, index: number) => void;
	/** When the playhead moves (document time, ms). */
	time: (timeMs: number) => void;
	/**
	 * After a stage drag (move, resize, rotate, skew) commits, with the document
	 * and the drag's single history entry. During the drag, `change` fires with
	 * source `gesture` for every live update (and once more when a drag is
	 * cancelled, restoring the start document); this event marks the commit.
	 * With `history: 'external'` it is how the host records drags.
	 */
	commit: (document: CFDocument, entry: HistoryEntry) => void;
	/** Render, patch-sync and listener errors. Without any `error` listener they go to `console.error`. */
	error: (error: unknown) => void;
	/**
	 * When a 3D node's model finished loading or failed (CF-308): its
	 * {@link Editor.model3dInfo} changed (clip names, triangle count, error).
	 */
	model3d: (nodeId: string) => void;
}

/** Options of {@link createEditor}. */
export interface EditorOptions {
	/** Initial document. It is deep-frozen in place by the store (pass a copy to keep mutating yours). Needs at least one scene. */
	document: CFDocument;
	/** Element to append the canvas to. See {@link Editor.mount}. */
	mount?: HTMLElement;
	/** Source of asset bytes. */
	assets: AssetLoader;
	/** Font loader; default renderer-pixi's browser loader (`createBrowserFontLoader`). */
	fonts?: FontLoader;
	/** Text measurer of the renderer, the stage interaction and the SVG export; default one renderer-pixi canvas measurer shared by all three. */
	measurer?: TextMeasurer;
	/**
	 * SVG exporter behind {@link EditorExport.svg} (plan section 2.7). The
	 * editor does not depend on `@canvasforge/exporter-svg` (plan section 2.1):
	 * the host passes it, e.g.
	 * `svgExporter: (input) => toSVGDetailed(input.document, input.sceneId, input)`.
	 * Without it `export.svg` rejects and `export.svgAvailable` is `false`.
	 */
	svgExporter?: SvgExporter;
	/**
	 * Loader of the PDF exporter behind {@link EditorExport.pdf} (CF-403, plan
	 * section 2.8). The editor does not depend on `@canvasforge/exporter-pdf`
	 * (plan section 2.1): the host passes
	 * `pdf: () => import('@canvasforge/exporter-pdf')`, so the exporter, jsPDF
	 * and svg2pdf.js load on the first PDF export only. Without it
	 * `export.pdf` rejects with code `unsupported` and `export.pdfAvailable`
	 * is `false`.
	 */
	pdf?: PdfModuleLoader;
	/** `internal` (default): the store keeps undo/redo. `external`: the host owns history; `undo`/`redo` return `false`. */
	history?: 'internal' | 'external';
	/** Device px per scene px of the canvas. Finite and `> 0`. Default `globalThis.devicePixelRatio` or 1. */
	resolution?: number;
	/** Renderer factory (tests). Default renderer-pixi `createRenderer`. */
	renderer?: RendererFactory;
	/** Frame source of the realtime clock (tests). Default `requestAnimationFrame`. */
	scheduler?: FrameScheduler;
	/**
	 * Direct manipulation on the stage (CF-201: selection, handles, marquee,
	 * grouping, keyboard commands). Default `true`: the editor creates its
	 * {@link Editor.interaction} on the first {@link Editor.mount} (an editor
	 * that is never mounted has none). `false` keeps the canvas view-only.
	 */
	interactive?: boolean;
	/** Tuning of the stage interaction (snap hook, nudge steps, drag threshold, `announce`). */
	interaction?: InteractionOptions;
	/**
	 * Whether stage moves and resizes start snapping to smart guides (CF-202).
	 * Default `true` (or `interaction.smartGuides` when that is set). Change it
	 * later with {@link Editor.setSnapping}.
	 */
	snapping?: boolean;
	/**
	 * Strings of the stage interaction (viewport label, selection
	 * announcements, node type names, new group name); English by default.
	 * Change them later with `editor.interaction.setMessages`.
	 */
	messages?: InteractionMessageOverrides;
	/**
	 * Video playback and frame-exact decoding (CF-303). By default the editor
	 * loads `@canvasforge/video` with a dynamic `import()` the first time the
	 * document has a video asset (or on {@link Editor.insertVideo}), so a host
	 * whose documents have no video never downloads it or mediabunny. Pass
	 * your own loader to control the chunk, or `false` to turn video off
	 * (video nodes draw as a placeholder, `insertVideo` rejects with code
	 * `unsupported`).
	 */
	media?: false | MediaModuleLoader;
	/**
	 * HyperFrames export (CF-401, {@link EditorExport.hyperframes}). The editor
	 * loads `@canvasforge/exporter-hyperframes` (and its runtime bundle) with a
	 * dynamic `import()` on the first export only. Pass your own loader to
	 * control the chunk, or `false` to turn the export off (it rejects with
	 * code `unsupported`).
	 */
	hyperframes?: false | HyperFramesModuleLoader;
	/** Defaults of {@link EditorVideoInsertOptions} limits: `maxBytes` (200 MiB) and `maxDurationMs` (5 min). */
	videoLimits?: { maxBytes?: number; maxDurationMs?: number };
	/**
	 * Play sound while playing (CF-304): audio nodes, unmuted video nodes with
	 * an audio track and document audio tracks, through the media module's
	 * Web Audio graph (loaded like video: only for a document with audio or
	 * video, or on {@link Editor.insertAudio}). Default `true`; `false` keeps
	 * the editor silent (no `AudioContext` is ever created) and a document
	 * with audio but no video then never loads the media module either.
	 */
	audio?: boolean;
	/** Defaults of {@link EditorAudioInsertOptions} limits: `maxBytes` (50 MiB) and `maxDurationMs` (20 min). */
	audioLimits?: { maxBytes?: number; maxDurationMs?: number };
	/**
	 * 3D nodes (CF-308). By default the editor loads `@canvasforge/renderer-3d`
	 * and Three with dynamic `import()`s the first time the document has a
	 * model3d node or asset (or on {@link Editor.insertModel3d} /
	 * {@link Editor.insertModel3dFile}), so a host whose documents have no 3D
	 * never downloads Three. Pass your own loader to control the chunks, or
	 * `false` to turn 3D off (model3d nodes draw as a placeholder,
	 * `insertModel3dFile` rejects with code `unsupported`).
	 */
	model3d?: false | Model3dModuleLoader;
	/** Defaults of {@link Editor.insertImage} limits: `maxBytes` (default `MAX_IMAGE_BYTES`, 25 MiB). */
	imageLimits?: { maxBytes?: number };
	/**
	 * Optional external image storage hook used when `insertImage(..., { storage: 'external' })`
	 * or `editor.ai` stores a large 4K/8K image outside `CFDocument` JSON. Returns
	 * the `AssetRef.src` URI (e.g. R2/IndexedDB key) that `options.assets` can load.
	 */
	storeImageAsset?: (
		bytes: Uint8Array,
		meta: { readonly id: string; readonly mime: string; readonly sha256: string; readonly width: number; readonly height: number; readonly name?: string }
	) => Promise<string> | string;
	/**
	 * Optional lazy AI provider (structurally matching `@canvasforge/ai`'s
	 * `ImageGenerationProvider`) powering `editor.ai`.
	 */
	ai?: EditorAiProviderLoader;
}

/** Options of {@link Editor.insertAudio}. */
export interface EditorAudioInsertOptions extends EditorInsertOptions {
	/** Node or track name. Default the file name without extension. */
	name?: string;
	/** Largest file accepted (bytes). Default `audioLimits.maxBytes` of the editor, else `MAX_AUDIO_BYTES` (50 MiB). */
	maxBytes?: number;
	/** Longest audio accepted (ms). Default `audioLimits.maxDurationMs`, else `MAX_AUDIO_DURATION_MS` (20 min). */
	maxDurationMs?: number;
	/**
	 * `'node'` (default): an audio node in a layer of the scene (sounds in that
	 * scene). `'track'`: a new document audio track with one clip from
	 * `startMs` (default 0) for the whole file, cut at the document end.
	 */
	as?: 'node' | 'track';
	/** Start of the clip for `as: 'track'` (document ms). Default 0. */
	startMs?: number;
}

/** Preview sound of an editor (see {@link Editor.audio}). */
export interface EditorAudio {
	/** Whether the editor plays sound at all (`EditorOptions.audio`). */
	readonly enabled: boolean;
	/** Master volume `0..4` (1 = as mixed). */
	readonly volume: number;
	readonly muted: boolean;
	/** Set the master volume (clamped to `0..4`). @throws RangeError when not finite. */
	setVolume(volume: number): void;
	setMuted(muted: boolean): void;
	/** The Web Audio player once the media module is loaded (diagnostics and tests), else `null`. */
	readonly player: AudioPlayer | null;
}

/** Options of {@link EditorExport.png}. */
export interface PngExportOptions {
	/** Scene to export; default the active scene. */
	sceneId?: string;
	/** Output px per scene px. Default 1 (the scene's own size, whatever the editor resolution). */
	scale?: number;
	/** Default `'png'`. */
	format?: 'png' | 'jpeg' | 'webp';
	/**
	 * Scene-local time to draw (ms, CF-501: storyboard pictures use core
	 * `scenePosterMs`). Clamped to the scene's duration. Default: the playhead
	 * for the active scene, 0 for the others.
	 */
	atMs?: number;
	/**
	 * Template values to draw (CF-209). Default: the stage's preview values
	 * ({@link EditorState.templatePreview}), so the export shows what the
	 * stage shows; `null` exports the template view (placeholders as
	 * written, variable defaults for images and colours). Explicit values are
	 * checked first with core `applyTemplateVariables` (rejects with
	 * `TemplateError`).
	 */
	variables?: TemplateValues | null;
	/**
	 * When `false`, explicit `variables` resolve leniently like the stage preview
	 * instead of rejecting with `TemplateError` on missing or empty defaults
	 * (used for thumbnails). Default `true`.
	 */
	strictVariables?: boolean;
}

/** What the editor hands an {@link SvgExporter}: the arguments of exporter-svg `toSVGDetailed(document, sceneId, input)`. */
export interface SvgExportInput {
	/** The current document (frozen). */
	document: CFDocument;
	sceneId: string;
	/** Scene-local time: the playhead for the active scene, 0 for the others (as `export.png`). */
	localMs: number;
	/** Always `true`: exports draw the scene through its camera rect (CF-309; exporter-svg `camera`). */
	camera: true;
	/** The measurer the stage lays text out with, so lines break as on the stage. */
	measurer: TextMeasurer;
	/** Asset bytes through the editor's loader (`data:` URLs decoded locally); the exporter fetches nothing itself. */
	loadAsset: (asset: AssetRef) => Promise<Uint8Array>;
	/** Draws a node SVG cannot express (video, 3D, chroma key, a chroma-keyed procedural node included) as a PNG `data:` URL, with renderer-pixi `createNodeRasterizer`. */
	rasterize: (nodeId: string, request: { sceneId: string; localMs: number; box: RasterBox }) => Promise<string>;
}

/** One node the SVG export drew differently from the document (exporter-svg `SvgExportWarning`). */
export interface SvgExportWarningInfo {
	nodeId: string;
	type: string;
	reason: string;
	message: string;
}

/** Result of an {@link SvgExporter} and of {@link EditorExport.svg}. */
export interface SvgExportOutput {
	svg: string;
	warnings: readonly SvgExportWarningInfo[];
}

/** See {@link EditorOptions.svgExporter}. */
export type SvgExporter = (input: SvgExportInput) => Promise<SvgExportOutput>;

/** Options of {@link EditorExport.svg}. */
export interface SvgExportOptions {
	/** Scene to export; default the active scene. */
	sceneId?: string;
	/**
	 * Template values (CF-209), as {@link PngExportOptions.variables}: default
	 * the stage's preview values, `null` for the template view. With values,
	 * the exporter receives the document with them applied (core
	 * `resolveTemplate`, after explicit values passed `applyTemplateVariables`).
	 */
	variables?: TemplateValues | null;
}

/** Options of {@link EditorExport.pdf} (CF-403). */
export interface PdfExportOptions {
	/** Scenes to export, one page each, in this order. Default every scene in document order. */
	sceneIds?: readonly string[];
	/** Raster density of what is drawn from rasters (filters, tints, video, 3D, text without font outlines). Default 300; 36..1200. */
	dpi?: number;
	/**
	 * Scene-local time of each page, ms: one value for every scene or one per
	 * scene id (others use their poster time). Default: every scene at its
	 * poster time (core `scenePosterMs`: the first frame at which its
	 * entrances have settled), whatever the playhead.
	 */
	atMs?: number | Readonly<Record<string, number>>;
	/** Template values to bake in, as {@link SvgExportOptions.variables} (default the stage preview, `null` the template view). */
	variables?: TemplateValues | null;
	/** Aborts the export (it rejects with code `aborted`). Destroying the editor aborts it too. */
	signal?: AbortSignal;
	onProgress?: (progress: PdfExportProgress) => void;
}

/** Result of {@link EditorExport.pdf}. */
export interface PdfExportOutput {
	/** The file, `application/pdf`. */
	blob: Blob;
	/** One entry per page: scene id, time drawn and size in PDF points (1 scene px = 0.75 pt). */
	pages: readonly PdfPageInfo[];
	/** Nodes drawn differently from the document (rasters, dropped blend modes, approximated masks...). */
	warnings: readonly PdfExportWarningInfo[];
	/** Document fonts that could not be outlined (WOFF2, missing): text in those families was drawn from rasters. */
	skippedFonts: readonly PdfSkippedFont[];
}

/** Options of {@link EditorExport.hyperframes} (CF-401, CF-402). */
export interface HyperFramesExportOptions {
	/**
	 * `'frame-source'` (default, mode 1 "exact"): the CanvasForge runtime draws
	 * every frame. `'editable'` (mode 2): positioned HTML / SVG animated by Web
	 * Animations, no runtime and no third-party script; `'gsap'` is its
	 * deprecated former name. Nodes it cannot express (3D, procedural,
	 * chroma key, some masks: see {@link EditorExport.planHyperframes}) are
	 * drawn by the editor's node rasterizer as PNGs (one per output frame when
	 * their content moves).
	 */
	mode?: HyperFramesExportMode;
	/** Template values to bake in, as {@link SvgExportOptions.variables} (default the stage preview, `null` the template view). */
	variables?: TemplateValues | null;
	/** Composition frame rate (`data-fps`); default the document's. One of core `FPS_VALUES`. */
	fps?: number;
	/** `'require'` (default) refuses a text family without a font face (`missing_fonts`); `'fallback'` exports anyway. */
	fonts?: 'require' | 'fallback';
	/** Aborts the export (it rejects with code `aborted`). Destroying the editor aborts it too. */
	signal?: AbortSignal;
	/** `'assets'` (and in mode 2 `'rasters'`) progress comes from the exporter, then `'zip'` and `'done'`. */
	onProgress?: (progress: HyperFramesExportProgress) => void;
	/** What the project cannot reproduce exactly (e.g. `pitch_preserved` for sped-up video audio; mode 2 `rasterized`, `transition_fallback`); the export still resolves. */
	onWarning?: (warning: HyperFramesExportWarning) => void;
}

/** Options of {@link EditorExport.video} (CF-305): those of `@canvasforge/video` `exportVideo`, minus what the editor supplies. */
export interface VideoExportOptions {
	/** `'mp4'` or `'webm'`; check {@link EditorExport.canVideo} first. */
	format: VideoExportFormat;
	/** Default the document's `fps`. */
	fps?: number;
	/** Output size; default the document size (odd sizes are rounded down to even). Scenes of another size are stretched to it, as in `renderAt`. */
	width?: number;
	height?: number;
	/** Bits/s; default mediabunny `QUALITY_HIGH`. */
	videoBitrate?: number;
	audioBitrate?: number;
	/** Write the document's audio (default `true`; no audio track when nothing sounds). */
	audio?: boolean;
	/** Loudness target and true-peak ceiling (default -14 LUFS, -1 dBTP), or `false` to keep the mix level. */
	loudness?: LoudnessOptions | false;
	/** Overrides of the export limits (3840 x 2160, 60 fps, 20 minutes, 1.5 GB in memory). */
	limits?: Partial<VideoExportLimits>;
	/**
	 * Where to write the file instead of memory, e.g. a `FileSystemWritableFileStream`
	 * (see `exportVideo`; needed when {@link EditorExport.planVideo} says `needsTarget`). The
	 * export then resolves `null`; it closes the stream only after a complete file and aborts it on
	 * any rejection (abort, error, `destroy()`).
	 */
	target?: ExportVideoOptions['target'];
	/** Aborts the export (as does {@link Editor.destroy}). */
	signal?: AbortSignal;
	onProgress?: (progress: VideoExportProgress) => void;
	/** Template values to draw, as {@link PngExportOptions.variables} (default the stage preview, `null` the template view). */
	variables?: TemplateValues | null;
}

/** Export helpers of {@link Editor.export}. */
/** Options of {@link EditorExport.layerPng}. */
export interface LayerPngExportOptions {
	/** Scene containing the layer; default the active scene. */
	sceneId?: string;
	/** Output px per scene px. Default `1`. */
	scale?: number;
	/** Default `'png'`. */
	format?: 'png' | 'jpeg' | 'webp';
	/** `0..1` for jpeg/webp; ignored for png. */
	quality?: number;
	/** Scene-local time to draw (ms). Default: playhead for active scene, `0` otherwise. */
	atMs?: number;
	/** Whether to apply the scene camera rect. Default `false`. */
	camera?: boolean;
	/** Whether to include the scene background instead of clearing transparently. Default `false`. */
	includeBackground?: boolean;
}

/** Options of {@link EditorExport.nodePng}. */
export interface NodePngExportOptions {
	/** Output px per node px. Default `1`. */
	scale?: number;
	/** Scene-local time to draw (ms). Default: playhead for active scene, `0` otherwise. */
	atMs?: number;
}

/** Non-mutating interactive parallax preview controller exposed as {@link Editor.parallax}. */
export interface EditorParallax {
	/** Set a non-mutating parallax preview offset in normalised scene units and re-render. */
	setPreviewOffset(dx: number, dy: number): void;
	/** Reset the parallax preview offset to `(0, 0)` and re-render. */
	resetPreviewOffset(): void;
	/** Current parallax preview offset. */
	getPreviewOffset(): { readonly x: number; readonly y: number };
	/** Deterministic auto-sway offset for a host-driven `requestAnimationFrame` phase in radians. */
	computeAutoSwayOffset(phaseRad: number, amplitude?: number): { readonly x: number; readonly y: number };
}

export interface EditorExport {
	/**
	 * Draw one scene (the active one at its current local time, any other at
	 * local time 0; guide layers hidden; through the scene's camera, CF-309,
	 * whatever the stage view) and encode it. Runs in the render
	 * queue, then the stage view is drawn again.
	 * @throws CommandError `not_found` (rejects) for an unknown `sceneId`; Error for an invalid `scale`.
	 */
	png(opts?: PngExportOptions): Promise<Blob>;
	/**
	 * Export one layer in isolation as a transparent PNG (or JPEG/WebP) `Blob`
	 * without touching the stage.
	 */
	layerPng(layerId: string, opts?: LayerPngExportOptions): Promise<Blob>;
	/**
	 * Export one node in isolation as a transparent PNG `Blob` without touching
	 * the stage.
	 */
	nodePng(nodeId: string, opts?: NodePngExportOptions): Promise<Blob>;
	/** Whether {@link EditorExport.svg} can run (an `svgExporter` was passed). */
	readonly svgAvailable: boolean;
	/**
	 * Export one scene (the active one at its current local time, any other at
	 * local time 0; guide layers left out; through the scene's camera, CF-309) as an SVG document with the
	 * {@link EditorOptions.svgExporter}. Nodes SVG cannot express are drawn by
	 * a node rasterizer created for this export and destroyed after it; the
	 * stage is not touched.
	 * @throws Error (rejects) without an `svgExporter` or after `destroy`; CommandError `not_found` for an unknown `sceneId`; the exporter's errors.
	 */
	svg(opts?: SvgExportOptions): Promise<SvgExportOutput>;
	/** Whether {@link EditorExport.pdf} can be tried (a `pdf` loader was passed, see {@link EditorOptions.pdf}). */
	readonly pdfAvailable: boolean;
	/**
	 * Export scenes as a PDF, one page per scene sized to the scene (CF-403,
	 * `@canvasforge/exporter-pdf` `toPDFDetailed`), from the committed document
	 * of this moment (a stage drag is cancelled first; the stage is not
	 * touched). Text is vector: glyph outlines of the document's font files
	 * (TrueType, OpenType or WOFF; WOFF2 cannot be outlined), laid out with the
	 * stage's measurer so lines break as on the stage. What svg2pdf.js cannot
	 * draw is drawn by a node rasterizer created for this export at `dpi`
	 * (renderer-pixi `createNodeRasterizer`, video frames and 3D models
	 * included) and destroyed after it. Loads the exporter on first use.
	 * @throws (rejects) Error with `code` `'unsupported'` without a `pdf` loader or when it fails, `'aborted'` when aborted or destroyed;
	 * exporter-pdf `PdfExportError` (`invalid`, `unknown_scene`, `too_large`, `failed`...); core `TemplateError` for invalid explicit `variables`.
	 */
	pdf(opts?: PdfExportOptions): Promise<PdfExportOutput>;
	/**
	 * The current document as JSON, indented with 2 spaces: always the
	 * template (variables and placeholders kept), never preview values.
	 * With `variables`, the JSON of core `applyTemplateVariables(document,
	 * variables)` instead (throws `TemplateError`).
	 */
	json(variables?: TemplateValues): string;
	/** Whether {@link EditorExport.video} can be tried: media support is on (`EditorOptions.media` is not `false`). */
	readonly videoAvailable: boolean;
	/**
	 * What this browser can export (`@canvasforge/video` `canExport`) for the
	 * document at its size and frame rate (or `options`'), with audio when the
	 * document has something to hear. Loads the media module.
	 * @throws Error with `code` `'unsupported'` (rejects) when media support is off or cannot be loaded.
	 */
	canVideo(format: VideoExportFormat, options?: { width?: number; height?: number; fps?: number; audio?: boolean }): Promise<VideoExportCapability>;
	/**
	 * What {@link EditorExport.video} would write for the current document
	 * (`@canvasforge/video` `planExport`: size, frames, audio, estimated
	 * bytes and `needsTarget`, true when the file is too large to build in
	 * memory and needs a `target`). Checks the options like `video` does and
	 * allocates nothing. Loads the media module.
	 * @throws (rejects) Error with `code` `'unsupported'` as {@link EditorExport.canVideo}; `VideoExportError` for options `video` would refuse.
	 */
	planVideo(options: Omit<VideoExportOptions, 'signal' | 'onProgress' | 'variables' | 'target'>): Promise<VideoExportPlan>;
	/**
	 * Export the whole document as an MP4 or WebM video (CF-305,
	 * `@canvasforge/video` `exportVideo`): every frame drawn frame-exactly,
	 * the document's audio mixed and brought to -14 LUFS. Resolves the file
	 * as a `Blob`, or `null` when it was streamed into `target`.
	 *
	 * While it runs, playback is paused and held (`play()` does nothing,
	 * {@link EditorState.exportingVideo} is `true`, no preview sound). The
	 * export works on a snapshot: the document as it is when the call starts
	 * (a stage drag is cancelled and inline text editing committed first),
	 * drawn by a renderer of its own at the output size (resolution 1) with a
	 * media pipeline of its own in exact mode, so edits made meanwhile do not
	 * leak into the file and the stage keeps working. One export at a time.
	 * The options and limits are checked (`planExport`) before the export
	 * renderer is created. {@link Editor.destroy} aborts a running export
	 * (it rejects with an `AbortError`, its encoders and renderer are
	 * released and a `target` is aborted).
	 * Loads the media module (and mediabunny) on first use.
	 * @throws (rejects) Error with `code` `'unsupported'` when media support is off or cannot be loaded, `'busy'` while another video export runs;
	 * `@canvasforge/video` `VideoExportError` (`unsupported`, `invalid`, `too_large`, `too_long`, `context_lost`); a `DOMException` `AbortError` on abort;
	 * core `TemplateError` for invalid explicit `variables`.
	 */
	video(options: VideoExportOptions): Promise<Blob | null>;
	/** Whether {@link EditorExport.hyperframes} can be tried (`EditorOptions.hyperframes` is not `false`). */
	readonly hyperframesAvailable: boolean;
	/**
	 * Export the current document as a HyperFrames project in mode 1 (CF-401,
	 * `@canvasforge/exporter-hyperframes`): `index.html` with the composition
	 * root, the canvas clip that registers a frame source, one `<audio>` per
	 * audio event, `document.json`, the CanvasForge runtime bundle (the 3D
	 * variant when the document has 3D nodes) and the asset and font files it
	 * uses. Resolves the project zipped (deterministic bytes) as an
	 * `application/zip` Blob. Works on the committed document of this moment
	 * (a stage drag is cancelled first); the stage and playback are not
	 * touched. Loads the exporter on first use.
	 * @throws (rejects) Error with `code` `'unsupported'` when the export is off or the exporter cannot be loaded;
	 * With `mode: 'editable'` (CF-402) the project is the editable composition
	 * instead: `index.html` (HTML / SVG + paused Web Animations) and the
	 * files it references; nodes it cannot express are drawn by the editor's
	 * node rasterizer (renderer-pixi `createNodeRasterizer`, 1 device px per
	 * node px, video frames and 3D models included) as PNGs: one when the
	 * node's content is static, else one per output frame of its visible span.
	 * @throws (rejects) Error with `code` `'unsupported'` when the export is off or the exporter cannot be loaded;
	 * `HyperFramesExportError` (`invalid`, `missing_fonts`, `missing_asset`, `no_runtime`, `too_large`, `aborted`; mode 2 also `unsupported` when a raster fails);
	 * core `TemplateError` for invalid explicit `variables`.
	 */
	hyperframes(options?: HyperFramesExportOptions): Promise<Blob>;
	/**
	 * What the editable HyperFrames export (`mode: 'editable'`) draws from rasters
	 * and which transitions it draws as crossfades, for the current document
	 * (template values as {@link HyperFramesExportOptions.variables}). Loads
	 * the exporter on first use.
	 * @throws (rejects) Error with `code` `'unsupported'` when the export is off or the exporter has neither `planEditableExport` nor the deprecated `planGsapExport`.
	 */
	planHyperframes(options?: { variables?: TemplateValues | null }): Promise<EditableExportPlan>;
}

/** Scene-strip commands. Each edits the document through one store transaction labelled by core. */
export interface SceneCommands {
	/**
	 * Insert a scene after the active one (core `addScene`, label `add-scene`):
	 * name `Scene N`, {@link NEW_SCENE_DURATION_MS}, one empty content layer,
	 * no explicit size (it inherits the document size). Selects it.
	 * @returns The new scene id.
	 */
	addScene(): string;
	/**
	 * Duplicate a scene right after it (core `duplicateScene`, label `duplicate-scene`) and select the copy.
	 * @param sceneId Default the active scene.
	 * @returns The new scene id.
	 * @throws CommandError `not_found`.
	 */
	duplicateScene(sceneId?: string): string;
	/**
	 * Remove a scene (core `removeScene`, label `remove-scene`). Refusing the
	 * last scene is a no-op that returns `false` (no CommandError).
	 * @param sceneId Default the active scene.
	 * @returns `true` when removed.
	 * @throws CommandError `not_found`.
	 */
	removeScene(sceneId?: string): boolean;
	/**
	 * Move a scene to `toIndex` in the resulting order (core `moveScene`, label `move-scene`).
	 * @throws CommandError `not_found` or `invalid` (index not an integer in range).
	 */
	moveScene(sceneId: string, toIndex: number): void;
	/**
	 * Rename a scene (core `updateScene`, label `update-scene`, target the scene id, so typing coalesces).
	 * @throws CommandError `not_found`, or `invalid` when `name` is not a string.
	 */
	renameScene(sceneId: string, name: string): void;
	/**
	 * Set a scene's duration (core `updateScene`, label `update-scene`).
	 * @throws CommandError `not_found`, or `invalid` outside the schema range (integer 200..600000 ms).
	 */
	setSceneDuration(sceneId: string, durationMs: number): void;
	/** Same as {@link Editor.undo}. */
	undo(): boolean;
	/** Same as {@link Editor.redo}. */
	redo(): boolean;
}

/**
 * Scene-strip commands plus the node filter and mask commands (CF-205).
 * Each is one store transaction with core's (or interaction's) label;
 * a stage drag or text session ends first, and a `CommandError` leaves
 * the document untouched.
 */
export interface EditorCommands extends SceneCommands {
	/** Replace a node's filter list (core `setFilters`, label `set-filters`; `[]` removes the key). @throws CommandError `not_found` / `invalid`. */
	setFilters(nodeId: string, filters: readonly Filter[]): void;
	/** Insert a filter (core `addFilter`, label `add-filter`; default at the end). @returns Its index. @throws CommandError `not_found` / `invalid`. */
	addFilter(nodeId: string, filter: Filter, index?: number): number;
	/** Merge fields into filter `index` (core `updateFilter`, label `update-filter`; `undefined` removes an optional field; the type cannot change). @throws CommandError `not_found` / `invalid`. */
	updateFilter(nodeId: string, index: number, patch: Record<string, unknown>): void;
	/** Remove filter `index` (core `removeFilter`, label `remove-filter`). @throws CommandError `not_found`. */
	removeFilter(nodeId: string, index: number): void;
	/** Replace a node's preset effects (core `setEffects`, label `set-effects`; `[]` removes the key; used to reorder). @throws CommandError `not_found` / `invalid` (core `effectIssues`). */
	setEffects(nodeId: string, effects: readonly EffectRef[]): void;
	/** Insert an effect (core `addEffect`, label `add-effect`; default at the end). @returns Its index. @throws CommandError `not_found` / `invalid`. */
	addEffect(nodeId: string, effect: EffectRef, index?: number): number;
	/** Merge fields into effect `index` (core `updateEffect`, label `update-effect`, coalescing per effect; `undefined` restores a default). @throws CommandError `not_found` / `invalid`. */
	updateEffect(nodeId: string, index: number, patch: Partial<Record<keyof EffectRef, unknown>>): void;
	/** Remove effect `index` (core `removeEffect`, label `remove-effect`). @throws CommandError `not_found`. */
	removeEffect(nodeId: string, index: number): void;
	/**
	 * Set procedural parameters (CF-307) on a procedural node: `patch` keys are
	 * merged into `params` (`undefined` removes one, so its default applies),
	 * the written keys checked with core `proceduralParamIssues` (older params
	 * the node was loaded with are kept as they are). Label
	 * `set-procedural`, target `"<nodeId>:params.<keys>"`, so repeated edits of
	 * one field (a colour drag, typing) coalesce into one undo step.
	 * @throws CommandError `not_found` / `invalid` (not a procedural node, or a bad value).
	 */
	setProceduralParams(nodeId: string, patch: Readonly<Record<string, number | string | undefined>>): void;
	/**
	 * Change a procedural node's preset (CF-307): its params are reset to the
	 * new preset's defaults (an empty record). Label `set-procedural-preset`.
	 * @throws CommandError `not_found` / `invalid`.
	 */
	setProceduralPreset(nodeId: string, preset: ProceduralNode['preset']): void;
	/**
	 * Set a procedural node's `seed` (an integer; label `set-procedural-seed`).
	 * Edits coalesce per node (typing, stepping) unless `coalesce` is false, as
	 * for a Reseed button, which is always its own undo step.
	 * @throws CommandError `not_found` / `invalid`.
	 */
	setProceduralSeed(nodeId: string, seed: number, options?: { coalesce?: boolean }): void;
	/** Mask nodes with a shape or path of the same scene (core `setMask`, label `set-mask`). @throws CommandError `not_found` / `invalid` (core `maskBlocker`). */
	setMask(nodeIds: string | readonly string[], targetId: string, options?: { inverse?: boolean }): void;
	/** Remove the masks of nodes (core `clearMask`, label `clear-mask`). @throws CommandError `not_found`. */
	clearMask(nodeIds: string | readonly string[]): void;
	/**
	 * "Use as mask" (interaction `useSelectionAsMask`, label `use-as-mask`):
	 * the top-most shape or path of `ids` (default: the stage selection) masks
	 * the other unlocked ones. @returns The applied plan, or `null` (nothing changed).
	 */
	useAsMask(ids?: readonly string[]): MaskPlan | null;
	/**
	 * "Release mask" (interaction `releaseSelectionMask`, label `release-mask`)
	 * on `ids` (default: the stage selection). @returns The unmasked ids, or `null`.
	 */
	releaseMask(ids?: readonly string[]): string[] | null;
	/**
	 * Replace the recolour map of an svg node (core `setSvgRecolor`, label
	 * `set-svg-recolor`, one undo entry per call; `undefined` or `{}` resets
	 * it). Keys are the colours {@link Editor.svgPalette} lists.
	 * @throws CommandError `not_found` / `invalid`.
	 */
	setSvgRecolor(nodeId: string, recolor: Readonly<Record<string, string>> | undefined): void;
	/**
	 * Recolour one colour of an svg node (core `setSvgColor`, label
	 * `svg-recolor`): quick repeats on the same colour (a colour picker drag)
	 * coalesce into one undo entry. `to` equal to `from`, or `null`, removes it.
	 * @throws CommandError `not_found` / `invalid`.
	 */
	setSvgColor(nodeId: string, from: string, to: string | null): void;
	/** Add a document audio track (core `addAudioTrack`, label `add-audio-track`). @returns Its id. @throws CommandError `invalid` / `not_found`. */
	addAudioTrack(track?: { id?: string; name?: string; clips?: AudioClip[] }, index?: number): string;
	/** Remove a document audio track with its clips (core `removeAudioTrack`). @throws CommandError `not_found`. */
	removeAudioTrack(trackId: string): void;
	/** Rename a document audio track (core `renameAudioTrack`, coalescing). @throws CommandError `not_found` / `invalid`. */
	renameAudioTrack(trackId: string, name: string): void;
	/** Add a clip to a track (core `addAudioClip`: whole ms >= 0, a sounding asset, inside its duration). @returns Its index. @throws CommandError `not_found` / `invalid`. */
	addAudioClip(trackId: string, clip: AudioClip, index?: number): number;
	/** Change a clip's fields (core `updateAudioClip`, coalescing per clip). @throws CommandError `not_found` / `invalid`. */
	updateAudioClip(trackId: string, index: number, patch: Partial<AudioClip>): void;
	/** Remove a clip (core `removeAudioClip`). @throws CommandError `not_found`. */
	removeAudioClip(trackId: string, index: number): void;
	/**
	 * Edit several nodes in one transaction (core `setNodesProps`: each
	 * resulting node is validated against the schema, one failure refuses all).
	 * Label `opts.label ?? "set-props"`; pass `opts.target` to make a
	 * continuous edit (a colour drag) coalesce into one undo step. The inspector
	 * builds the edits with `numberFieldEdits` / `valueFieldEdits` (CF-208).
	 * @throws CommandError `not_found` / `invalid`.
	 */
	setNodesProps(edits: readonly NodePropsEdit[], opts?: { label?: string; target?: string }): void;
	/** Change the document's title, size, fps or background (core `updateDocument`, label `update-document`, coalescing). @throws CommandError `invalid`. */
	updateDocument(patch: Partial<DocumentFields>): void;
	/**
	 * Change a scene's own fields (core `updateScene`, label `update-scene`,
	 * target the scene id; validated against the schema: background colour,
	 * size, transition). `undefined` removes an optional field.
	 * @throws CommandError `not_found` / `invalid`.
	 */
	updateScene(sceneId: string, patch: Partial<Omit<Scene, 'id' | 'layers'>>): void;
	/**
	 * Change a layer (core `updateLayer`). Name edits coalesce per layer
	 * (label `update-layer`); visibility and lock toggles are each their own
	 * undo step (`label` `layer-visibility` / `layer-lock`, no target).
	 * @throws CommandError `not_found` / `invalid`.
	 */
	updateLayer(layerId: string, patch: Partial<Omit<Layer, 'id' | 'children'>>): void;
	/**
	 * Add an empty layer on top of a scene (core `addLayer`, label `add-layer`;
	 * default name `"Layer N"`). @returns The new layer id.
	 * @throws CommandError `not_found` / `invalid`.
	 */
	addLayer(sceneId: string, layer?: Partial<Omit<Layer, 'id' | 'children'>>): string;
	/**
	 * Remove a layer with its nodes (core `removeLayer`, label `remove-layer`).
	 * A locked layer, or one holding locked nodes (`layerHasLocks`), is refused,
	 * as the stage never deletes locked nodes.
	 * @throws CommandError `not_found` / `invalid` (locked).
	 */
	removeLayer(layerId: string): void;
	/** Remove nodes; locked ones stay (interaction `removeSelection`, label `remove-nodes`). @returns The removed ids. */
	removeNodes(ids: readonly string[]): string[];
	/**
	 * Declare a template variable (core `defineVariable`, label
	 * `define-variable`). @throws CommandError `invalid` / `in_use`.
	 */
	defineVariable(name: string, def: VariableDef): void;
	/**
	 * Change a variable's type or default (core `updateVariable`, label
	 * `update-variable`, coalescing per variable; a colour default rewrites the
	 * bound literals). @throws CommandError `not_found` / `invalid` / `in_use`.
	 */
	updateVariable(name: string, patch: Partial<VariableDef>): void;
	/** Rename a variable and every use (core `renameVariable`, label `rename-variable`). @throws CommandError `not_found` / `invalid`. */
	renameVariable(from: string, to: string): void;
	/**
	 * Remove a variable (core `removeVariable`, label `remove-variable`):
	 * refused with `in_use` while used, unless `inline` writes its default
	 * into every use. Preview values of the name are dropped.
	 * @throws CommandError `not_found` / `in_use` / `invalid`.
	 */
	removeVariable(name: string, options?: { inline?: boolean }): void;
	/** Bind an image node to an image variable, `null` unbinds (core `bindImageVariable`, label `bind-variable`). @throws CommandError. */
	bindImageVariable(nodeId: string, name: string | null): void;
	/** Bind a colour slot to a colour variable, `null` unbinds (core `bindColorVariable`, label `bind-variable`). @throws CommandError. */
	bindColorVariable(nodeId: string, slot: ColorVarSlot, name: string | null): void;
	/**
	 * Insert a `{{name}}` placeholder into a text node at UTF-16 offset `at`
	 * (default the end) without inline editing (core `insertPlaceholder`,
	 * label `insert-placeholder`). While editing inline use
	 * {@link Editor.insertTemplatePlaceholder}, which inserts at the caret.
	 * @throws CommandError `not_found` / `invalid`.
	 */
	insertPlaceholder(nodeId: string, name: string, at?: number): void;
	/** Run a layers-panel reorder planned by `planTreeDrop` / `planTreeNudge` (core `moveNode`, label `move-node`, or `moveLayer`, label `move-layer`). @throws CommandError `not_found` / `invalid`. */
	moveInTree(move: TreeMove): void;
}

/** Options of {@link Editor.insertElement} and {@link Editor.insertImage}. */
export interface EditorInsertOptions {
	/** Scene to insert into. Default the active scene. */
	sceneId?: string;
	/** Layer of that scene. Default the layer of the selection when it is a visible, unlocked content layer, else the top-most such layer (`insertionLayer`). */
	layerId?: string;
	/** Centre of the new element, scene px. Default the centre of the visible part of the stage (the scene centre when not mounted). */
	center?: { x: number; y: number };
	/** Select the new element (when it is on the active scene). Default `true`. */
	select?: boolean;
}

/** Options of {@link Editor.insertVideo}. */
export interface EditorVideoInsertOptions extends EditorInsertOptions {
	/** Node name. Default the file name without extension. */
	name?: string;
	/** Largest file accepted (bytes). Default `videoLimits.maxBytes` of the editor, else `MAX_VIDEO_BYTES` (200 MiB). */
	maxBytes?: number;
	/** Longest video accepted (ms). Default `videoLimits.maxDurationMs`, else `MAX_VIDEO_DURATION_MS` (5 min). */
	maxDurationMs?: number;
}

/** Options of {@link Editor.insertImage}. */
export interface EditorImageInsertOptions extends EditorInsertOptions {
	/** Node name. Default the file name without extension. */
	name?: string;
	/** Largest file accepted (bytes). Default `imageLimits.maxBytes`, else `MAX_IMAGE_BYTES` (25 MiB). */
	maxBytes?: number;
	/**
	 * `'inline'` (default): encode bytes as a `data:` URL inside `CFDocument`.
	 * `'external'`: store raw bytes outside `CFDocument` JSON (via `EditorOptions.storeImageAsset`
	 * or the editor's session image store) so 4K/8K assets do not bloat document JSON.
	 */
	storage?: 'inline' | 'external';
}

/** Options of {@link Editor.insertAssetImage}. */
export interface EditorAssetImageInsertOptions extends EditorInsertOptions {
	/** Node name. Default the asset id. */
	name?: string;
	/** Placement fit: `'contain'` (default, fitted to 80% of scene) or `'full-scene'` (exact scene bounds). */
	fit?: 'contain' | 'full-scene';
}

/** Options of {@link Editor.importSvg}. */
export interface EditorSvgImportOptions extends Pick<SvgImportOptions, 'mode' | 'limits'> {
	/** Scene to add to. Default the active scene. */
	sceneId?: string;
	/** Layer of that scene. Default its top-most visible, unlocked, non-guide layer. */
	layerId?: string;
	/** Centre of the node, scene px. Default the centre of the visible part of the stage (the scene centre when not mounted or for another scene). */
	center?: { x: number; y: number };
	/** Largest node size, scene px (aspect kept, never scaled up). Default 80 % of the scene's width and height. */
	maxWidth?: number;
	/** See `maxWidth`. */
	maxHeight?: number;
	/** Node name. Default the file name without extension, else the SVG `<title>`, else `"SVG"`. */
	name?: string;
	/** Select the new node on the stage (when it is on the active scene). Default `true`. */
	select?: boolean;
	/**
	 * When `true`, decompose the SVG via core `decomposeSvg` and insert the
	 * resulting assets and native editable layers in one atomic undoable command.
	 */
	decompose?: boolean;
}

/** Result of {@link Editor.importSvg}. */
export interface EditorSvgImport {
	nodeId: string;
	assetId: string;
	/** `node.mode` as added (`texture` when the SVG needs it). */
	mode: 'vector' | 'texture';
	/** Non-fatal notes from core `importSvg` (content removed, default size, vector fallback, downscaled). */
	warnings: SvgImportWarning[];
	/** Layer ids created when `decompose: true`. */
	layerIds?: string[];
	/** Node ids created when `decompose: true`. */
	nodeIds?: string[];
}

/** What a timeline drag edits (CF-306, {@link EditorTimeline.beginDrag}). */
export type TimelineDragSpec =
	/** A node's clip window: the whole window (`move`) or one edge. */
	| { readonly kind: 'clip'; readonly nodeId: string; readonly edge: ClipEdge }
	/** Keyframes of the active scene, moved together; `anchor` is the one under the pointer (it snaps). */
	| { readonly kind: 'keyframes'; readonly refs: readonly KeyframeRef[]; readonly anchor?: KeyframeRef }
	/** The start of a document audio track clip. */
	| { readonly kind: 'audio-clip'; readonly trackId: string; readonly index: number };

/** What one {@link TimelineDrag.update} did. */
export interface TimelineDragResult {
	/** The shift applied (ms) after snapping and clamping. */
	readonly deltaMs: number;
	/** The time an edge or the anchor snapped to (scene ms; document ms for an audio clip), or `null`. */
	readonly snappedTo: number | null;
	/** `clip`: the window now. */
	readonly clip?: ClipWindow;
	/** `keyframes`: the moved keyframes at their new times. */
	readonly refs?: readonly KeyframeRef[];
	/** `audio-clip`: the clip's start now (document ms). */
	readonly startMs?: number;
}

/**
 * A live timeline drag: a store gesture, so every update shows at once and the
 * whole drag is ONE undo step (label `timeline-move-clip`,
 * `timeline-trim-clip-start`, `timeline-trim-clip-end`,
 * `timeline-move-keyframes` or `timeline-move-audio-clip`).
 */
export interface TimelineDrag {
	/** `true` until `commit` or `cancel` (or an edit elsewhere cancels it). */
	readonly active: boolean;
	/**
	 * Apply the shift `deltaMs` from where the drag started (not cumulative).
	 * `snap` (the timeline zoom in px per ms) snaps to the playhead, scene
	 * edges, other clip edges and keyframes within `TIMELINE_SNAP_PX`; leave it
	 * out (Shift held) for no snapping.
	 */
	update(deltaMs: number, options?: { snap?: TimelineSnap }): TimelineDragResult;
	/** End the drag, recording one history entry (or none when nothing changed). Emits `commit`. */
	commit(): HistoryEntry | null;
	/** End the drag and restore the document as it was when it began. */
	cancel(): void;
}

/**
 * Timeline editing (CF-306) on the active scene. Every call is one undo step
 * (one store transaction or one gesture) labelled `timeline-*`; locked nodes
 * (themselves, their layer or a group) are never changed (`CommandError`
 * `invalid` for commands that name one). A stage drag or inline text session
 * ends first. The planners behind these (`planClipWindow`, `planKeyframeMove`,
 * ...) are exported for other bindings.
 */
export interface EditorTimeline {
	/**
	 * Start a drag (see {@link TimelineDrag}); a running timeline drag or stage
	 * drag is cancelled first.
	 * @throws CommandError `not_found` / `invalid` (a locked node).
	 */
	beginDrag(spec: TimelineDragSpec): TimelineDrag;
	/**
	 * Set a node's clip window (scene ms, clamped into the scene, at least one
	 * frame; label `timeline-set-clip`), or clear it with `null` (label
	 * `timeline-clear-clip`: visible for the whole scene).
	 */
	setClipWindow(nodeId: string, clip: ClipWindow | null): void;
	/**
	 * Move a clip window (`move`) or one edge by whole `frames` on the frame
	 * grid (keyboard), clamped like a drag. Quick repeats on the same node and
	 * edge coalesce into one undo step (label `timeline-nudge-clip`).
	 */
	nudgeClip(nodeId: string, edge: ClipEdge, frames: number): ClipWindow;
	/**
	 * Move the start of a document audio track clip by whole `frames` on the
	 * document's frame grid (keyboard), never before the document start
	 * (`planAudioClipMove`). Quick repeats on the same clip coalesce into one
	 * undo step (label `timeline-nudge-audio-clip`). Returns the clip's start
	 * (document ms).
	 * @throws CommandError `not_found`.
	 */
	nudgeAudioClip(trackId: string, index: number, frames: number): number;
	/** Move a clip window (`move`) or one edge to the playhead (label `timeline-set-clip`): for `move` its start goes there. */
	clipToPlayhead(nodeId: string, edge: ClipEdge): ClipWindow;
	/**
	 * Add a keyframe of `property` at the playhead holding its current value
	 * (`planAddKeyframe`; label `timeline-add-keyframe`). Returns its ref (also
	 * when one was already there; nothing changes then).
	 */
	addKeyframe(nodeId: string, property: KeyframeProperty): KeyframeRef;
	/**
	 * The Inspector's keyframe toggle: when every unlocked node of `nodeIds`
	 * that has `property` has a keyframe at the playhead, remove those
	 * (`timeline-remove-keyframe`); otherwise add one where missing
	 * (`timeline-add-keyframe`). One undo step. Returns what it did, `null`
	 * when nothing applies.
	 */
	toggleKeyframe(nodeIds: readonly string[], property: KeyframeProperty): 'added' | 'removed' | null;
	/** Delete keyframes (`planKeyframeDelete`; label `timeline-delete-keyframes`). Returns how many properties changed. */
	deleteKeyframes(refs: readonly KeyframeRef[]): number;
	/**
	 * Move keyframes by `deltaMs`, clamped so they keep their order and stay
	 * in the scene (`planKeyframeMove`; label `timeline-move-keyframes`).
	 */
	moveKeyframes(refs: readonly KeyframeRef[], deltaMs: number): KeyframeMovePlan;
	/**
	 * Move keyframes by whole `frames` (keyboard: arrows 1, Shift 10), the
	 * first ref landing on the frame grid. Quick repeats that move the
	 * keyframes the previous nudge left coalesce into one undo step (label
	 * `timeline-nudge-keyframes`); nudging another selection starts a new step.
	 */
	nudgeKeyframes(refs: readonly KeyframeRef[], frames: number): KeyframeMovePlan;
	/**
	 * Move keyframes so the earliest is at the scene start (`'start'`) or the
	 * latest at the last ms the playhead can reach (`'end'`: the scene end on
	 * the last scene, one ms before elsewhere; `lastPlayheadMs`), clamped like a move.
	 */
	moveKeyframesToEdge(refs: readonly KeyframeRef[], edge: 'start' | 'end'): KeyframeMovePlan;
	/** Set the easing of keyframes (`'linear'` removes it; label `timeline-easing`). @throws CommandError `invalid` (see `easingIssue`). */
	setEasing(refs: readonly KeyframeRef[], easing: Easing): void;
	/** Copy keyframes into the editor's keyframe clipboard. Returns how many were copied. */
	copyKeyframes(refs: readonly KeyframeRef[]): number;
	/** What {@link EditorTimeline.copyKeyframes} holds, or `null`. */
	readonly clipboard: KeyframeClipboard | null;
	/**
	 * Paste the clipboard onto `nodeId` from the playhead (`planKeyframePaste`;
	 * label `timeline-paste-keyframes`); one copied property may go to
	 * `property` instead.
	 * @throws CommandError `invalid` with an empty clipboard or a locked node.
	 */
	pasteKeyframes(nodeId: string, property?: KeyframeProperty): KeyframePastePlan;
	/**
	 * Move the playhead to the previous (-1) or next (1) keyframe of
	 * `nodeIds` (every animated property, or `property`) in the active scene.
	 * Returns the new scene-local time, or `null` (no keyframe that way).
	 */
	seekKeyframe(direction: 1 | -1, nodeIds: readonly string[], property?: KeyframeProperty): number | null;
	/**
	 * Move the playhead to `localMs` of the active scene, clamped into it (the
	 * very end only on the last scene; elsewhere it belongs to the next scene).
	 */
	seekLocal(localMs: number): void;
	/** The keyframes of `nodeIds` at the playhead (rounded to whole ms; `playheadKeyframes`, which counts a keyframe on the end of a scene that is not the last at its last ms). */
	keyframesAtPlayhead(nodeIds: readonly string[], property?: KeyframeProperty): KeyframeRef[];
}


/** Handle of a camera frame drag: the body (`move`) or a corner. */
export type CameraDragHandle = CameraHandle;

/** Options of one {@link CameraDrag.update}. */
export interface CameraDragUpdateOptions {
	/** Keep the frame's aspect while resizing (default `true`; the Studio frees it with Shift). */
	keepAspect?: boolean;
	/** Resize around the centre (the Studio uses Alt). */
	fromCentre?: boolean;
	/** Snap a moved frame's centre to the scene centre within this distance (normalised units, x and y). Default none. */
	snap?: { readonly x: number; readonly y: number };
}

/**
 * A live drag of the camera frame (CF-309): a store gesture, so every update
 * shows at once and the whole drag is ONE undo step (label `camera-move` or
 * `camera-resize`). On an animated camera it writes the keyframe at the
 * playhead (adding one there when there is none).
 */
export interface CameraDrag {
	/** `true` until `commit` or `cancel` (or an edit elsewhere cancels it). */
	readonly active: boolean;
	/** Apply the shift `dx`, `dy` (normalised scene units, from where the drag began; not cumulative). Returns the rect now. */
	update(dx: number, dy: number, options?: CameraDragUpdateOptions): NormRect;
	/** End the drag, recording one history entry (or none when nothing changed). Emits `commit`. */
	commit(): HistoryEntry | null;
	/** End the drag and restore the document as it was when it began. */
	cancel(): void;
}

/**
 * The virtual camera of the active scene (CF-309): `Scene.camera.rect`, a crop
 * of the scene canvas in `0..1` units, animatable. Every edit is one undo step
 * (one store transaction or one gesture; quick repeats of `setRect` /
 * `nudge` coalesce); a stage or timeline drag and inline text editing end
 * first. Rects are clamped into the scene (core `clampCameraRect`: at least
 * `MIN_CAMERA_SIZE` per side). The editor keeps the scene's aspect
 * (`w === h` in normalised units, so the output is not stretched) unless a
 * caller frees it (`keepAspect: false`). On an animated camera, rect edits
 * set the keyframe at the playhead (whole ms, at most `lastPlayheadMs`).
 */
export interface EditorCamera {
	/** Whether the active scene has a camera. */
	readonly enabled: boolean;
	/** Whether the active scene's camera is keyframed. */
	readonly animated: boolean;
	/** The active scene's camera rect at the playhead (the full frame without a camera). */
	rect(): NormRect;
	/** The camera keyframes of the active scene (empty when static or off). */
	keyframes(): readonly Keyframe<NormRect>[];
	/** Give the active scene a camera (default the full frame, static; label `camera-enable`). No-op when it has one. */
	enable(rect?: NormRect): void;
	/** Remove the active scene's camera (label `camera-disable`): the scene plays uncropped. */
	disable(): void;
	/** Reset the camera to the full frame, static, keyframes removed (label `camera-reset`); the camera stays on. */
	reset(): void;
	/**
	 * Set the rect (enabling the camera when off): clamped, then static or the
	 * keyframe at the playhead (label `camera-set-rect`; quick repeats coalesce).
	 * `keepAspect` (default `false` here: the fields edit one value at a time)
	 * makes `h` follow `w`. Returns the stored rect.
	 */
	setRect(rect: NormRect, options?: { keepAspect?: boolean }): NormRect;
	/** Move the frame by `dx`, `dy` (normalised units; keyboard arrows), clamped into the scene. Quick repeats coalesce (label `camera-nudge`). */
	nudge(dx: number, dy: number): NormRect;
	/** Scale the frame around its centre by `delta` (normalised width, aspect kept; keyboard), clamped. Quick repeats coalesce (label `camera-nudge`). */
	resizeBy(delta: number): NormRect;
	/** Start a drag of the frame (see {@link CameraDrag}); enables the camera when off. A running stage or timeline drag is cancelled first. */
	beginDrag(handle: CameraDragHandle): CameraDrag;
	/** Whether the camera has a keyframe at the playhead (whole ms). */
	keyframeAtPlayhead(): boolean;
	/**
	 * The Inspector's keyframe toggle: remove the keyframe at the playhead, or
	 * add one holding the current rect (a static or absent camera becomes
	 * animated). Labels `camera-add-keyframe` / `camera-remove-keyframe`.
	 */
	toggleKeyframe(): 'added' | 'removed';
	/** Delete the camera keyframes at `times` (label `camera-delete-keyframes`; the last one left keeps the camera static at its rect). Returns how many were removed. */
	deleteKeyframes(times: readonly number[]): number;
	/** Set the easing of the keyframes at `times` (label `camera-easing`). @throws CommandError `invalid`. */
	setEasing(times: readonly number[], easing: Easing): void;
	/** Move the playhead to the previous (-1) or next (1) camera keyframe. Returns the scene-local time, or `null`. */
	seekKeyframe(direction: 1 | -1): number | null;
	/**
	 * Replace the camera with a preset (core `cameraPresetKeyframes`: two
	 * keyframes from the scene start to its last playhead ms, label
	 * `camera-preset`).
	 */
	applyPreset(preset: CameraPreset, options?: { easing?: Easing }): void;
	/**
	 * Apply the preset matching the active scene's storyboard camera move
	 * (`StoryboardMeta.cameraMove`, core `cameraPresetForMove`). Returns the
	 * preset, or `null` (nothing changed) when the scene has no move or no
	 * preset expresses it.
	 */
	applyStoryboardMove(): CameraPreset | null;
	/** The preset {@link EditorCamera.applyStoryboardMove} would apply, or `null`. */
	storyboardPreset(): CameraPreset | null;
	/** {@link EditorState.stageView}. */
	readonly view: StageView;
	/** Switch the stage between the whole canvas and the camera view (not in the document or the history). Ends a stage drag first. */
	setView(view: StageView): void;
}

/** The editor controller. See {@link createEditor}. */
export interface Editor {
	/** The document store (core `createStore`). Edits made directly on it are picked up like commands. */
	readonly store: DocumentStore;
	/** Realtime timeline clock; its duration follows the document. Prefer {@link Editor.seek} / {@link Editor.play} over driving it directly. */
	readonly clock: TimelineClock;
	/** The renderer drawing into {@link Editor.canvas}. */
	readonly renderer: Renderer;
	/** The canvas: `width`/`height` attributes are the scene size times `resolution`; its CSS size is the scene size times the zoom. */
	readonly canvas: HTMLCanvasElement;
	/** Scene-strip commands. */
	readonly commands: EditorCommands;
	/** Export helpers. */
	readonly export: EditorExport;
	/** Timeline editing: clip windows, keyframes, easing, keyframe clipboard, drags (CF-306). */
	readonly timeline: EditorTimeline;
	/** The active scene's virtual camera: rect, keyframes, presets, frame drags and the stage view (CF-309). */
	readonly camera: EditorCamera;
	/**
	 * The stage interaction (selection, handles, marquee, keyboard commands),
	 * created on the first {@link Editor.mount} unless `interactive: false`;
	 * `null` before that and after {@link Editor.destroy}. Its viewport is
	 * {@link Editor.overlay}.
	 */
	readonly interaction: Interaction | null;
	/**
	 * Element the editor lays exactly over the canvas inside the mount (class
	 * `cf-editor-overlay`); it holds the interaction's SVG overlay and receives
	 * pointer input. `null` until the interaction exists.
	 */
	readonly overlay: HTMLElement | null;
	/**
	 * Route a key press to the stage interaction (Delete/Backspace, arrows,
	 * Ctrl/Cmd+A, +G, +Shift+G, +D, +], +[, Escape). Returns whether it was
	 * handled (then `preventDefault()` has been called); hosts fall through to
	 * their own shortcuts otherwise. `false` without an interaction or while
	 * playing.
	 */
	handleKeydown(event: KeyLike & { preventDefault?: () => void }): boolean;
	/**
	 * Turn smart-guide snapping of stage moves and resizes on or off
	 * ({@link EditorState.snapping}). Works before the interaction exists (the
	 * first mount uses it). A drag in progress follows from its next pointer move.
	 */
	setSnapping(on: boolean): void;
	/**
	 * Enter crop mode on the stage (CF-203; `Interaction.beginCrop`) for node
	 * `id`, default the only selected node: dragging moves or scales the image
	 * inside its frame, editing `crop` only. Returns `false` without an
	 * interaction, while playing, or when the node cannot be cropped
	 * (`cropBlocker`: not an image or video, locked, an empty box, or an
	 * asset without a declared pixel `width` and `height`).
	 */
	beginCrop(id?: string): boolean;
	/** Leave crop mode. Returns whether it was on. */
	endCrop(): boolean;
	/**
	 * Start inline text editing (CF-204; `Interaction.beginTextEdit`) on text
	 * node `id`, default the only selected node: a `contenteditable` box laid
	 * over the node, which the renderer stops drawing until editing ends.
	 * Returns `false` without an interaction, while playing, or for a node
	 * that is not an unlocked text node of the active scene.
	 */
	beginTextEdit(id?: string): boolean;
	/** End inline text editing, committing (default) or discarding it as one undo entry. Returns whether a session was open. */
	endTextEdit(options?: { commit?: boolean }): boolean;
	/**
	 * Text toolbar command (`Interaction.setTextStyle`): while editing, styles
	 * the text selection (or the typing style at the caret); otherwise the
	 * whole of each selected text node, as one undo entry. Returns whether it applied.
	 */
	setTextStyle(patch: TextStylePatch): boolean;
	/** Toggle bold, italic, underline or strike like {@link Editor.setTextStyle} (off when the whole target has it). */
	toggleTextStyle(toggle: TextToggle): boolean;
	/**
	 * Remove the crop of node `id` (default: the node in crop mode, else the
	 * only selected node) in one transaction labelled `crop`, so the whole
	 * source shows again; the node box does not change. Cancels a stage drag
	 * first. Returns whether anything changed (`false` for a node without a
	 * crop or one that cannot be cropped).
	 */
	resetCrop(id?: string): boolean;
	/**
	 * Template preview (CF-209): draw the stage with these values (text
	 * placeholders replaced, images and colours swapped; core
	 * `resolveTemplate`, so a value that does not fit its variable shows the
	 * default), or `null` to show the template. Not stored in the document and
	 * not in the history; kept across document changes, undo and redo
	 * (renaming a variable copies its value to the new name and keeps the old
	 * one, removing keeps it, so undoing either finds the value again). Selection, transforms and text
	 * editing keep working on the real document: the text being edited inline
	 * shows its raw `{{placeholders}}` (the editing box shows the document
	 * text). `export.png` / `export.svg` draw the preview by default;
	 * `export.json` never includes it.
	 */
	setTemplatePreview(values: TemplateValues | null): void;
	/**
	 * While a text is edited inline, insert the `{{name}}` placeholder at the
	 * caret (replacing the text selection) and focus the box again. Returns
	 * `false` without an inline session, during an IME composition, or for an
	 * invalid name (core `variableNameIssue`).
	 */
	insertTemplatePlaceholder(name: string): boolean;
	/**
	 * Import an SVG (CF-206) from markup or a `Blob`/`File`: core `importSvg`
	 * (sanitised, measured, classified; a `Blob` larger than the limit is
	 * refused before it is read) then core `addImportedSvg` (asset and node in
	 * one undo entry, label `import-svg`), centred in the view and fitted into
	 * 80 % of the scene by default, then selected. Ends a stage drag or text
	 * session first. The asset's `src` is a `data:` URL, which the editor
	 * decodes itself, so it draws with any host {@link AssetLoader}.
	 * @throws (rejects) core `SvgSanitizeError` (`empty`, `too_large`, `malformed`,
	 * `not_svg`, ...), `CommandError` (`not_found`; `invalid` when the scene has no
	 * visible, unlocked content layer), or an Error when the editor is destroyed.
	 */
	importSvg(source: string | Blob, options?: EditorSvgImportOptions): Promise<EditorSvgImport>;
	/**
	 * Convert an existing `SvgNode` into native editable layers via core
	 * `decomposeSvg` in one atomic undoable command.
	 */
	decomposeSvgNode(nodeId: string): Promise<EditorSvgImport>;
	/**
	 * The colours svg node `nodeId` paints with (core `listSvgColors` of its
	 * sanitised markup, most used first), for a recolour palette. Keys of
	 * `recolor` are these colours. Markup is read through the asset loader
	 * once per asset and cached.
	 * @throws (rejects) CommandError `not_found` / `invalid` (not an svg node, no asset), or the load / sanitise error.
	 */
	svgPalette(nodeId: string): Promise<SvgColorUse[]>;
	/**
	 * Insert a new element (CF-208 Elements panel): a rectangle, ellipse,
	 * polygon, star, line or arrow (path nodes) or text, sized and coloured for
	 * the scene (`createElement`), centred in the view, on top of the insertion
	 * layer, as ONE undo step (core `addNode`, label `add-node`), then selected.
	 * Ends a stage drag or text session first.
	 * @returns The new node id.
	 * @throws CommandError `not_found` (scene or layer), `invalid` when the scene has no visible, unlocked content layer.
	 */
	insertElement(kind: ElementKind, options?: EditorInsertOptions & { defaults?: ElementDefaults }): string;
	/**
	 * Insert a raster image file (PNG, JPEG, GIF or WebP, at most
	 * `MAX_IMAGE_BYTES`): its bytes become a content-addressed image asset
	 * (`img-<sha256>`, a `data:` URL the editor decodes itself, reused when the
	 * same picture is inserted again) with its intrinsic size, and an image
	 * node fitted into 80 % of the scene, centred in the view, in ONE undo step
	 * (core `addImage`, label `add-image`), then selected. An SVG file is
	 * routed to {@link Editor.importSvg}.
	 * @throws (rejects) Error with `code` `'too_large'`, `'unsupported'` (not a raster image) or `'decode'` (the browser cannot decode it); CommandError as {@link Editor.insertElement}.
	 */
	insertImage(file: Blob, options?: EditorImageInsertOptions): Promise<{ nodeId: string; assetId: string }>;
	/**
	 * Insert an already-stored external `AssetRef` (e.g. from IndexedDB, R2, or
	 * AI generation) into the document without base64-encoding its bytes.
	 */
	insertAssetImage(assetRef: AssetRef, options?: EditorAssetImageInsertOptions): { nodeId: string; assetId: string };
	/** Optional AI controller powered by `EditorOptions.ai`. */
	readonly ai: EditorAiController;
	/** Non-mutating interactive parallax preview controls. */
	readonly parallax: EditorParallax;
	/**
	 * Make an image file (PNG, JPEG, GIF or WebP up to 25 MiB, read like
	 * {@link Editor.insertImage}) the default of image variable `name` (core
	 * `setVariableImage`: asset and default in one undo step, label
	 * `update-variable`). Resolves with the asset id.
	 * @throws (rejects) Error with `code` `unsupported` / `too_large` / `decode`; CommandError `not_found` / `invalid`.
	 */
	setImageVariableFile(name: string, file: Blob): Promise<string>;
	/**
	 * Insert a video file (WebM or MP4, CF-303): probed with mediabunny (size,
	 * duration, audio, whether this browser decodes its codec), then a video
	 * asset (`vid-<sha256>`, `src` a `blob:` URL over the file for this
	 * session, read from disk on demand, never copied: a host that saves
	 * documents uploads the file and replaces `src`) and a video node fitted into 80 % of the scene
	 * (whole media, rate 1, muted), centred in the view, in ONE undo step (core
	 * `addVideo`, label `add-video`), then selected. Loads the media module
	 * first (see {@link EditorOptions.media}).
	 * @throws (rejects) Error with `code` `'unsupported'` (not WebM/MP4, no video track, a codec this browser cannot decode, or video off), `'too_large'`, `'too_long'` or `'decode'` (damaged); CommandError as {@link Editor.insertElement}.
	 */
	insertVideo(file: Blob, options?: EditorVideoInsertOptions): Promise<{ nodeId: string; assetId: string }>;
	/** The limits {@link Editor.insertVideo} applies by default: `EditorOptions.videoLimits`, else 200 MiB and 5 minutes (UIs show them). */
	readonly videoLimits: { readonly maxBytes: number; readonly maxDurationMs: number };
	/** The media pipeline once `@canvasforge/video` is loaded (diagnostics and tests), else `null`. */
	readonly media: MediaPipeline | null;
	/**
	 * Insert an audio file (WAV, MP3, Ogg, WebM or M4A, CF-304): probed with
	 * mediabunny (duration, whether this browser decodes its codec), then an
	 * audio asset (`aud-<sha256>`, `src` a session `blob:` URL over the file,
	 * like {@link Editor.insertVideo}) and an audio node playing it from the
	 * scene start (or, with `as: 'track'`, a document audio track with one
	 * clip), in ONE undo step (core `addAudio`, label `add-audio`; or
	 * `add-audio-track`), then selected. Audio nodes are never drawn: they are
	 * listed in Layers (with an audio icon) and edited in the Inspector. Loads
	 * the media module first.
	 * @throws (rejects) Error with `code` `'unsupported'` (not an accepted audio type, no audio track, a codec this browser cannot decode, or media off), `'too_large'`, `'too_long'` or `'decode'` (damaged); CommandError as {@link Editor.insertElement}.
	 */
	insertAudio(file: Blob, options?: EditorAudioInsertOptions): Promise<{ nodeId: string | null; trackId: string | null; assetId: string }>;
	/** The limits {@link Editor.insertAudio} applies by default: `EditorOptions.audioLimits`, else 50 MiB and 20 minutes. */
	readonly audioLimits: { readonly maxBytes: number; readonly maxDurationMs: number };
	/** Whether 3D is on (`EditorOptions.model3d` is not `false`); UIs hide the 3D elements without it. */
	readonly model3dAvailable: boolean;
	/**
	 * Insert a 3D primitive (CF-308): a model3d node drawing `shape` (`cube`,
	 * `torus`, `crystal` or `mockup`) in a square box half the scene's shorter
	 * side, room environment, default camera, centred in the view, as ONE undo
	 * step (core `addModel3d`, label `add-model3d`), then selected. Starts
	 * loading the 3D module (the node shows a placeholder until it is loaded).
	 * @returns The new node id.
	 * @throws CommandError as {@link Editor.insertElement}.
	 */
	insertModel3d(shape: Model3dPrimitive, options?: EditorInsertOptions & { name?: string }): string;
	/**
	 * Insert a 3D model file (CF-308): `.glb`, single-file `.gltf` (buffers and
	 * images embedded as `data:` URIs) or `.obj`, at most `MAX_MODEL3D_FILE_BYTES`
	 * (30 MiB). The file is parsed by the 3D bridge first (format, at most
	 * 500k triangles, no outside files, Draco / KTX2 only with decoders); its
	 * bytes become a content-addressed model3d asset (`m3d-<sha256>`, a `data:`
	 * URL) and a model3d node drawing it (its first animation clip, if any),
	 * in ONE undo step (label `add-model3d`), then selected. Resolves with the
	 * bridge's import warnings (`many_triangles` over 200k triangles,
	 * `texture_downscaled` for textures over 2048 px, `compressed_texture`),
	 * for the UI to show.
	 * @throws (rejects) Error with `code` `'unsupported'` (not a GLB / glTF / OBJ file, or 3D off), `'too_large'`, `'too_complex'`, `'external_resource'`, `'decoder_missing'` or `'decode'` (damaged); CommandError as {@link Editor.insertElement}.
	 */
	insertModel3dFile(file: Blob, options?: EditorInsertOptions & { name?: string }): Promise<{ nodeId: string; assetId: string; warnings: readonly Model3dWarning[] }>;
	/**
	 * What the stage's 3D bridge knows about model3d node `nodeId`: load state,
	 * animation clip names (for a clip picker), triangle count, warnings and
	 * the error of a model that cannot be drawn; `undefined` before the 3D
	 * module is loaded or the node was drawn. The `model3d` event says when it changes.
	 */
	model3dInfo(nodeId: string): Model3dInfo | undefined;
	/** Preview sound: master volume and mute (CF-304). */
	readonly audio: EditorAudio;
	/** Select nodes on the stage (interaction `setSelection`); `false` without an interaction. Ends a text session first. */
	select(ids: readonly string[]): boolean;
	/** Current state (the same object until something changes). */
	getState(): EditorState;
	/**
	 * Svelte store contract: calls `fn` immediately with the current state,
	 * then with each new state. Returns an idempotent unsubscribe.
	 */
	subscribe(fn: (state: EditorState) => void): () => void;
	/** Listen for an event (see {@link EditorEvents}). Returns an idempotent unsubscribe. */
	on<K extends keyof EditorEvents>(event: K, fn: EditorEvents[K]): () => void;
	/**
	 * Make `sceneId` active and move the playhead to its start. Called from a
	 * `change` listener (or any store subscriber) while a newer store change is
	 * still queued, the selection applies when the editor receives that change.
	 * @throws CommandError `not_found` (checked against the store's latest document).
	 */
	selectScene(sceneId: string): void;
	/** Select the next scene. Returns `false` (no-op) on the last scene. */
	nextScene(): boolean;
	/** Select the previous scene. Returns `false` (no-op) on the first scene. */
	previousScene(): boolean;
	/** Set the zoom; numbers are clamped to `[MIN_ZOOM, MAX_ZOOM]`. @throws RangeError for a non-finite or non-positive number. */
	setZoom(zoom: EditorZoom): void;
	/** Move the playhead to document time `ms` (clamped to the document). The active scene follows. @throws RangeError when not finite. */
	seek(ms: number): void;
	/** Start playback (from 0 when at the end). No-op while playing. */
	play(): void;
	/** Stop playback, keeping the playhead. No-op while paused. */
	pause(): void;
	/** {@link Editor.play} or {@link Editor.pause}. */
	togglePlay(): void;
	/**
	 * Undo the latest store entry. Returns `false` when there is nothing to
	 * undo, always with external history. During a stage drag that edits the
	 * document (move, resize, rotate, skew) it cancels the drag instead (the
	 * document returns to where the drag started) and returns `true` (still
	 * `false` with external history, so the host's own undo runs). A press
	 * that edits nothing (a marquee, a pan, a press still under the drag
	 * threshold) is cancelled and the undo runs as usual.
	 */
	undo(): boolean;
	/** Redo the latest undone entry. Returns `false` when there is nothing to redo, always with external history. During a stage drag it cancels the drag, as {@link Editor.undo} does. */
	redo(): boolean;
	/** Replace the whole document (store `replace`, history reset, renderer `setDocument`). Keeps the active scene by id, else by index clamped. */
	replaceDocument(document: CFDocument): void;
	/**
	 * Append the canvas to `element` (moving it from any previous mount) and fit
	 * to it when zoom is `'fit'`. When interactive, the overlay element is
	 * appended after the canvas and kept over it (absolutely positioned at the
	 * canvas's offset; a statically positioned `element` is made
	 * `position: relative` while mounted), and the first mount creates
	 * {@link Editor.interaction}.
	 */
	mount(element: HTMLElement): void;
	/** Remove the canvas and the overlay from the mount and stop observing its size. Cancels a stage drag; the selection is kept. Idempotent. */
	unmount(): void;
	/** Resolves once no render or export is queued or running (not in the CF-107 spec; useful for tests and screenshots). */
	whenIdle(): Promise<void>;
	/** Stop the clock, unsubscribe from the store, disconnect observers, destroy the renderer and remove the canvas. Idempotent. */
	destroy(): void;
}

type Listeners = { [K in keyof EditorEvents]: Set<EditorEvents[K]> };

function sceneSize(doc: CFDocument, scene: Scene): { width: number; height: number } {
	return { width: scene.width ?? doc.width, height: scene.height ?? doc.height };
}

function sceneStartMs(doc: CFDocument, index: number): number {
	let start = 0;
	for (let i = 0; i < index; i++) start += (doc.scenes[i] as Scene).durationMs;
	return start;
}

function clampZoom(zoom: number): number {
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function requireSceneIndex(doc: CFDocument, sceneId: string): number {
	const index = doc.scenes.findIndex((scene) => scene.id === sceneId);
	if (index < 0) throw new CommandError('not_found', `scene "${sceneId}" not found`);
	return index;
}

function defaultResolution(): number {
	const ratio = (globalThis as { devicePixelRatio?: number }).devicePixelRatio;
	return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/** Horizontal and vertical padding of an element (0 without `getComputedStyle`). */
function paddingOf(element: HTMLElement): { x: number; y: number } {
	if (typeof getComputedStyle !== 'function') return { x: 0, y: 0 };
	const style = getComputedStyle(element);
	const read = (value: string): number => Number.parseFloat(value) || 0;
	return { x: read(style.paddingLeft) + read(style.paddingRight), y: read(style.paddingTop) + read(style.paddingBottom) };
}

/** Whether `value` is a plain object (not an array or null). */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Write `value` into `owner[key]` leaf by leaf (an immer draft): equal numbers and strings are left
 * alone, objects and arrays of the same shape are written member by member, anything else is
 * replaced (a copy) and `undefined` removes the key. Values that return to where they started then
 * produce no patch.
 */
function assignValue(owner: Record<string, unknown>, key: string, value: unknown): void {
	if (value === undefined) {
		if (key in owner) delete owner[key];
		return;
	}
	const current = owner[key];
	if (isPlainRecord(value) && isPlainRecord(current)) {
		for (const item of Object.keys(current)) if (!(item in value)) delete current[item];
		for (const [item, next] of Object.entries(value)) assignValue(current, item, next);
		return;
	}
	if (Array.isArray(value) && Array.isArray(current) && current.length === value.length) {
		for (const [index, next] of value.entries()) assignValue(current as unknown as Record<string, unknown>, String(index), next);
		return;
	}
	if (current !== value) owner[key] = typeof value === 'object' && value !== null ? structuredClone(value) : value;
}

/** Merge a node patch like core `setNodesProps` (plain objects merged one level, `undefined` removes), value by value. */
function mergeNodeValues(node: Record<string, unknown>, patch: Readonly<Record<string, unknown>>): void {
	for (const [key, value] of Object.entries(patch)) {
		const current = node[key];
		if (isPlainRecord(value) && isPlainRecord(current)) for (const [item, next] of Object.entries(value)) assignValue(current, item, next);
		else assignValue(node, key, value);
	}
}

/**
 * Create an editor controller (plan §2.11, CF-107): a document store, a
 * realtime timeline clock and a renderer wired together, plus scene-strip
 * commands and export. Framework-free; UI bindings use
 * {@link Editor.subscribe} (Svelte store contract, also fits React's
 * `useSyncExternalStore`).
 *
 * Rendering: store patches go to `renderer.applyPatches` (`replace` to
 * `setDocument`). While playing, each clock tick draws `renderer.renderAt(t)`
 * (guides hidden); otherwise the active scene is drawn with
 * `renderer.renderScene(activeSceneId, sceneLocalMs)` (guides shown). Renders
 * are coalesced: at most one runs and one more waits, and the waiting one
 * draws whatever is current when it starts. Render errors never reject
 * anywhere: they go to `error` listeners (or `console.error` without one).
 *
 * The renderer is sized to the active scene (`scene.width ?? document.width`
 * by `scene.height ?? document.height`) and resized when the active scene's
 * size differs; during playback a transition between scenes of different
 * sizes is drawn at the active (outgoing) scene's size.
 *
 * Active scene rules: the playhead decides the active scene (core
 * `resolveFrame`: a boundary belongs to the scene starting there). When the
 * document changes, the active scene keeps its id and its local time (clamped
 * into its new duration) and the playhead moves with it. When the active
 * scene disappears through a transact, undo or redo, the scene before it
 * becomes active (the first scene when it was first), at local time 0; through
 * {@link Editor.replaceDocument}, the scene at the same index (clamped).
 *
 * @throws Error (rejects) when the document has no scene or `resolution` is invalid; renderer creation errors propagate.
 */
export async function createEditor(options: EditorOptions): Promise<Editor> {
	if (options.document.scenes.length === 0) throw new Error('createEditor: the document needs at least one scene');
	const resolution = options.resolution ?? defaultResolution();
	if (!Number.isFinite(resolution) || resolution <= 0) throw new Error(`createEditor: resolution must be a finite number > 0, got ${resolution}`);

	const store = createStore(options.document, { history: options.history ?? 'internal' });
	/** Video files inserted in this session (`blob:` sources; the pipeline reads the files themselves). */
	const sessionVideos = new SessionVideos();
	/** The host's loader, plus `data:` URLs decoded locally (imported SVGs) and session videos. */
	const sessionImages = new Map<string, Uint8Array>();
	const baseAssets = sessionVideos.wrap(withDataUrlAssets(options.assets));
	const assets: AssetLoader = {
		loadBytes(asset: AssetRef): Promise<Uint8Array> {
			const cached = sessionImages.get(asset.id);
			if (cached) return Promise.resolve(cached);
			return baseAssets.loadBytes(asset);
		},
		...(baseAssets.loadBlob
			? {
					loadBlob(asset: AssetRef): Promise<Blob> {
						const cached = sessionImages.get(asset.id);
						if (cached) return Promise.resolve(new Blob([new Uint8Array(cached)], { type: asset.mime }));
						return baseAssets.loadBlob!(asset);
					}
				}
			: {})
	};
	/** Sanitised SVG markup by asset id + src (for {@link Editor.svgPalette}). */
	const svgMarkup = new Map<string, Promise<string>>();
	let doc = store.get();
	const firstScene = doc.scenes[0] as Scene;
	let rendererSize = sceneSize(doc, firstScene);
	const factory = options.renderer ?? createRenderer;
	/**
	 * One measurer for the renderer, the interaction and the SVG export, so text lays out the same in
	 * all three. The default canvas measurer is created on its first use (an editor without text
	 * never needs a 2D context).
	 */
	let canvasMeasurer: TextMeasurer | undefined;
	const measurer: TextMeasurer = options.measurer ?? { measure: (text, style) => (canvasMeasurer ??= createCanvasMeasurer()).measure(text, style) };
	const renderer = await factory({
		width: rendererSize.width,
		height: rendererSize.height,
		resolution,
		assets,
		measurer,
		...(options.fonts ? { fonts: options.fonts } : {})
	});
	try {
		renderer.setDocument(doc);
	} catch (error) {
		renderer.destroy();
		throw error;
	}
	const canvas = renderer.canvas;
	const clock = createTimelineClock({
		durationMs: totalDurationMs(doc),
		mode: 'realtime',
		...(options.scheduler ? { scheduler: options.scheduler } : {})
	});

	let activeSceneId = firstScene.id;
	let activeSceneIndex = 0;
	let sceneLocalMs = 0;
	let zoom: EditorZoom = 'fit';
	let displayScale = 1;
	let destroyed = false;
	let mountElement: HTMLElement | undefined;
	let observer: ResizeObserver | undefined;
	/** Undoes the `position: relative` given to a static mount element. */
	let restoreMountPosition: (() => void) | undefined;
	const interactive = options.interactive ?? true;
	let interaction: Interaction | null = null;
	let overlayElement: HTMLElement | null = null;
	let interactionState: InteractionState | null = null;
	/** PNG exports drawing right now (they show every node, including one edited inline). */
	let exporting = 0;
	/** Video exports running (CF-305; at most one): playback is held paused meanwhile. */
	let videoExports = 0;
	/** Aborts of the running video and HyperFrames exports, called by destroy(). */
	const videoExportAborts = new Set<(reason: unknown) => void>();
	/** Nodes the stage does not draw: the text node edited inline (its DOM box shows it). */
	const stageHiddenNodes = (): string[] => {
		const id = interactionState?.textEditing ?? null;
		return id === null ? [] : [id];
	};
	/** The store gesture of a running timeline drag (CF-306) or camera frame drag (CF-309), or `null`. */
	let timelineGesture: Gesture | null = null;
	/** What the stage draws while editing (CF-309). */
	let stageView: StageView = 'canvas';
	/** The timeline's keyframe clipboard (CF-306). */
	let keyframeClipboard: KeyframeClipboard | null = null;
	/** Smart-guide snapping (CF-202); mirrors the interaction's once it exists. */
	let snapping = options.snapping ?? options.interaction?.smartGuides ?? true;
	let offInteraction: (() => void) | undefined;
	/** View last handed to the interaction; it is refreshed when this changes. */
	let viewKey = '';
	/** True while the editor moves the clock itself; ticks then keep the active scene instead of deriving it. */
	let syncing = false;
	/**
	 * Scene selected while a store notification is still queued (a command run
	 * from a `change` listener or another store subscriber): selected when the
	 * editor receives the document that contains it.
	 */
	let pendingSelectId: string | undefined;

	const listeners: Listeners = { change: new Set(), scene: new Set(), time: new Set(), commit: new Set(), error: new Set(), model3d: new Set() };
	const stateListeners = new Set<{ fn: (state: EditorState) => void }>();

	// ---------------------------------------------------------------------
	// Errors and events

	function report(error: unknown): void {
		if (listeners.error.size === 0) {
			console.error('[@canvasforge/editor]', error);
			return;
		}
		for (const fn of [...listeners.error]) {
			try {
				fn(error);
			} catch (inner) {
				console.error('[@canvasforge/editor] error listener threw', inner);
			}
		}
	}

	function emit<K extends Exclude<keyof EditorEvents, 'error'>>(event: K, ...args: Parameters<EditorEvents[K]>): void {
		for (const fn of [...listeners[event]] as ((...a: Parameters<EditorEvents[K]>) => void)[]) {
			try {
				fn(...args);
			} catch (error) {
				report(error);
			}
		}
	}

	// ---------------------------------------------------------------------
	// State publication (batched so one change publishes once)

	let revision = 0;
	let batchDepth = 0;
	let stateDirty = false;
	/** Template preview values the stage draws (CF-209); never in the document or the history. */
	let templatePreview: TemplateValues | null = null;

	function snapshot(): EditorState {
		const playing = clock.playing;
		return Object.freeze({
			document: doc,
			activeSceneId,
			activeSceneIndex,
			mode: playing ? 'play' : 'edit',
			timeMs: clock.timeMs,
			sceneLocalMs,
			zoom,
			displayScale,
			canUndo: store.canUndo(),
			canRedo: store.canRedo(),
			playing,
			durationMs: clock.durationMs,
			selection: interactionState?.selection ?? NO_SELECTION,
			enteredGroupId: interactionState?.enteredGroupId ?? null,
			tool: interactionState?.tool ?? 'select',
			cropTarget: interactionState?.cropTarget ?? null,
			snapping,
			textEditing: interactionState?.textEditing ?? null,
			textStyle: interactionState?.textStyle ?? null,
			templatePreview,
			stageView,
			exportingVideo: videoExports > 0,
			revision
		});
	}

	let state = snapshot();

	function publish(): void {
		// The interaction reads the view (scene, time, scale, play state) about to be published.
		// Refreshing it may prune or clear the selection; that lands in this same state rather
		// than in a nested publish.
		batchDepth++;
		try {
			syncInteractionView();
		} finally {
			batchDepth--;
		}
		stateDirty = false;
		revision++;
		state = snapshot();
		for (const entry of [...stateListeners]) {
			if (!stateListeners.has(entry)) continue;
			try {
				entry.fn(state);
			} catch (error) {
				report(error);
			}
		}
	}

	function changed(): void {
		if (destroyed) return;
		stateDirty = true;
		if (batchDepth === 0) publish();
	}

	function batch<T>(fn: () => T): T {
		batchDepth++;
		try {
			return fn();
		} finally {
			batchDepth--;
			if (batchDepth === 0 && stateDirty && !destroyed) publish();
		}
	}

	// ---------------------------------------------------------------------
	// Render queue: one task runs, at most one draw waits; exports queue behind.

	let tail: Promise<void> = Promise.resolve();
	let drawQueued = false;
	let drawDirty = false;
	/** CF-303: the media pipeline (null until `@canvasforge/video` is loaded) and its pending load. */
	let pipeline: MediaPipeline | null = null;
	let mediaLoad: Promise<MediaModule | undefined> | undefined;
	/** CF-304: the preview audio graph (null until the media module is loaded, or with `audio: false`). */
	let audioPlayer: AudioPlayer | null = null;
	const audioEnabled = options.audio ?? true;
	let audioVolume = 1;
	let audioMuted = false;
	/** An AudioContext created inside the play gesture while the media module was still loading; the player adopts it. */
	let gestureContext: GestureAudioContext | null = null;

	/** The player's context: the one made in the play gesture when there is one, else a new one. */
	function takeAudioContext(): PlayerAudioContext {
		const context = gestureContext ?? createGestureAudioContext();
		gestureContext = null;
		if (!context) throw new Error('this environment has no AudioContext');
		return context as unknown as PlayerAudioContext;
	}

	/** Load `@canvasforge/video` once and attach a media pipeline to the stage renderer. Resolves `undefined` when video is off or the load failed (reported). */
	function ensureMedia(): Promise<MediaModule | undefined> {
		if (options.media === false) return Promise.resolve(undefined);
		mediaLoad ??= (options.media ?? loadMediaModule)().then(
			(module) => {
				if (!destroyed && !pipeline) {
					pipeline = module.createMediaPipeline({ renderer, assets, clock, mode: clock.playing ? 'preview' : 'exact' });
					requestRender();
				}
				if (!destroyed && !audioPlayer && audioEnabled && module.createAudioPlayer) {
					audioPlayer = module.createAudioPlayer({ assets, volume: audioVolume, muted: audioMuted, createContext: takeAudioContext });
					syncAudio();
				}
				return module;
			},
			(error: unknown) => {
				mediaLoad = undefined;
				if (!destroyed) report(error);
				return undefined;
			}
		);
		return mediaLoad;
	}

	/** CF-308: the stage renderer's 3D bridge (null until `@canvasforge/renderer-3d` and Three are loaded) and its pending load. */
	let stageBridge: Model3dBridgeApi | null = null;
	let model3dLoad: Promise<{ module: Model3dModule; three: Awaited<ReturnType<Model3dModule['loadThree']>> } | undefined> | undefined;

	/** Load `@canvasforge/renderer-3d` and Three once (module and namespace). Resolves `undefined` when 3D is off or the load failed (reported). */
	function loadModel3d(): Promise<{ module: Model3dModule; three: Awaited<ReturnType<Model3dModule['loadThree']>> } | undefined> {
		if (options.model3d === false) return Promise.resolve(undefined);
		model3dLoad ??= (options.model3d ?? loadModel3dModule)()
			.then(async (module) => ({ module, three: await module.loadThree() }))
			.catch((error: unknown) => {
				model3dLoad = undefined;
				if (!destroyed) report(error);
				return undefined;
			});
		return model3dLoad;
	}

	/**
	 * A bridge for an export renderer (its own WebGL context; the caller
	 * destroys it), or `undefined` when `document` has no 3D or 3D is off.
	 */
	async function exportBridge(document: CFDocument): Promise<Model3dBridgeApi | undefined> {
		if (!documentHasModel3d(document)) return undefined;
		const loaded = await loadModel3d();
		return loaded ? loaded.module.createModel3dBridge({ three: loaded.three }) : undefined;
	}

	/**
	 * Load the 3D module and attach a bridge to the stage renderer (CF-308).
	 * The bridge's `prepare` is wrapped to fire the `model3d` event when a
	 * node's load state changes. Resolves with the bridge, or `undefined`.
	 */
	function ensureModel3d(): Promise<Model3dBridgeApi | undefined> {
		if (stageBridge) return Promise.resolve(stageBridge);
		return loadModel3d().then((loaded) => {
			if (!loaded || destroyed) return undefined;
			if (stageBridge) return stageBridge;
			const bridge = loaded.module.createModel3dBridge({
				three: loaded.three,
				// Frames drawn while the bridge's WebGL context was lost show placeholders: draw again once it is back.
				onContextRestored: () => {
					if (!destroyed) requestRender();
				}
			});
			const prepare = bridge.prepare.bind(bridge);
			bridge.prepare = async (node, asset, context) => {
				const before = bridge.info(node.id)?.state;
				await prepare(node, asset, context);
				const after = bridge.info(node.id)?.state;
				if (after !== before && after !== 'loading' && !destroyed) emit('model3d', node.id);
			};
			stageBridge = bridge;
			renderer.setModel3dBridge(bridge);
			requestRender();
			return bridge;
		});
	}

	/**
	 * Hand the clock state to the audio player (CF-304): on every tick, play, pause, seek and
	 * document change. Sound only while the realtime clock plays; never while paused, scrubbing or
	 * exporting.
	 */
	function syncAudio(): void {
		if (!audioPlayer || destroyed) return;
		try {
			audioPlayer.update({ doc, timeMs: clock.timeMs, playing: clock.playing && clock.mode === 'realtime' && exporting === 0 && videoExports === 0, rate: clock.rate });
		} catch (error) {
			report(error);
		}
	}

	function resizeRenderer(size: { width: number; height: number }): void {
		if (size.width === rendererSize.width && size.height === rendererSize.height) return;
		renderer.resize(size.width, size.height);
		rendererSize = size;
	}

	async function drawCurrent(): Promise<void> {
		const scene = doc.scenes[activeSceneIndex] as Scene;
		resizeRenderer(sceneSize(doc, scene));
		// Playback follows <video> elements; paused, scrubbing and editing show frame-exact decodes.
		pipeline?.setMode(clock.playing ? 'preview' : 'exact');
		if (clock.playing) await renderer.renderAt(clock.timeMs, { hideGuides: true });
		else if (stageView === 'camera') await renderer.renderScene(activeSceneId, sceneLocalMs, { hideGuides: true, camera: true });
		else await renderer.renderScene(activeSceneId, sceneLocalMs);
	}

	function requestRender(): void {
		if (destroyed) return;
		drawDirty = true;
		if (drawQueued) return;
		drawQueued = true;
		tail = tail.then(async () => {
			drawQueued = false;
			if (destroyed || !drawDirty) return;
			drawDirty = false;
			try {
				await drawCurrent();
			} catch (error) {
				if (!destroyed) report(error);
			}
		});
	}

	/** Set the stage's template preview values (a frozen copy), redraw and publish. */
	function setPreview(values: TemplateValues | null): void {
		const next = values === null ? null : Object.freeze({ ...values });
		if (next === null && templatePreview === null) return;
		templatePreview = next;
		if (exporting === 0) renderer.setTemplateValues(next);
		requestRender();
		changed();
	}

	/** The values an export draws: `undefined` = the stage preview. Explicit values are checked with core when `strict` (throws `TemplateError`). */
	function exportValues(values: TemplateValues | null | undefined, strict = true): TemplateValues | null {
		if (values === undefined) return templatePreview;
		if (values !== null && strict) applyTemplateVariables(doc, { ...values });
		return values;
	}

	function exclusive<T>(task: () => Promise<T>): Promise<T> {
		const run = tail.then(task);
		tail = run.then(
			() => undefined,
			() => undefined
		);
		return run;
	}

	// ---------------------------------------------------------------------
	// Layout

	function fitScale(size: { width: number; height: number }): number {
		if (!mountElement) return 1;
		const padding = paddingOf(mountElement);
		const width = mountElement.clientWidth - padding.x;
		const height = mountElement.clientHeight - padding.y;
		if (!(width > 0 && height > 0)) return displayScale;
		return clampZoom(Math.min(width / size.width, height / size.height));
	}

	function layout(): void {
		if (destroyed) return;
		const size = sceneSize(doc, doc.scenes[activeSceneIndex] as Scene);
		const scale = zoom === 'fit' ? fitScale(size) : zoom;
		if (scale !== displayScale) {
			displayScale = scale;
			changed();
		}
		canvas.style.width = `${size.width * scale}px`;
		canvas.style.height = `${size.height * scale}px`;
		placeOverlay();
	}

	// ---------------------------------------------------------------------
	// Stage interaction (CF-201)

	/**
	 * Lay the overlay element exactly over the canvas, wherever the host's CSS
	 * puts the canvas inside the mount (centred, scrolled, padded). The mount is
	 * positioned, so it is the overlay's containing block.
	 */
	function placeOverlay(): void {
		const element = overlayElement;
		if (!element || !mountElement || element.parentElement !== mountElement || canvas.parentElement !== mountElement) return;
		const size = sceneSize(doc, doc.scenes[activeSceneIndex] as Scene);
		// Client rects, not offsetLeft/offsetTop: those are rounded to whole px, while a centred canvas
		// often sits at a fractional offset. The overlay's containing block is the mount's padding box,
		// in scrolled-content coordinates.
		const mountBox = mountElement.getBoundingClientRect();
		const canvasBox = canvas.getBoundingClientRect();
		element.style.left = `${canvasBox.left - mountBox.left - mountElement.clientLeft + mountElement.scrollLeft + canvas.clientLeft}px`;
		element.style.top = `${canvasBox.top - mountBox.top - mountElement.clientTop + mountElement.scrollTop + canvas.clientTop}px`;
		element.style.width = `${size.width * displayScale}px`;
		element.style.height = `${size.height * displayScale}px`;
	}

	function interactionView(): { sceneId: string; localMs: number; displayScale: number; enabled: boolean } {
		// The camera view (CF-309) draws the scene cropped and scaled: node coordinates no longer map
		// 1:1 to the stage, so it is view-only, like playback.
		return { sceneId: activeSceneId, localMs: sceneLocalMs, displayScale, enabled: !clock.playing && stageView === 'canvas' };
	}

	/** Refresh the interaction when the view it reads (scene, time, scale, play state) changed. */
	function syncInteractionView(): void {
		if (!interaction) return;
		const next = interactionView();
		const key = `${next.sceneId}|${next.localMs}|${next.displayScale}|${next.enabled}`;
		if (key === viewKey) return;
		viewKey = key;
		placeOverlay();
		interaction.refresh();
	}

	/** Create the overlay element and the interaction (first interactive mount), and put the overlay in the mount. */
	function attachInteraction(element: HTMLElement): void {
		if (!interactive || destroyed) return;
		if (!overlayElement) {
			overlayElement = element.ownerDocument.createElement('div');
			overlayElement.className = 'cf-editor-overlay';
			overlayElement.style.position = 'absolute';
			overlayElement.style.left = '0px';
			overlayElement.style.top = '0px';
			overlayElement.style.margin = '0';
		}
		if (getComputedStyle(element).position === 'static') {
			const previous = element.style.position;
			element.style.position = 'relative';
			restoreMountPosition = () => {
				element.style.position = previous;
			};
		}
		element.appendChild(overlayElement);
		if (interaction) return;
		const created = createInteraction({
			store,
			viewport: overlayElement,
			getView: interactionView,
			measurer,
			messages: options.messages,
			options: { ...options.interaction, smartGuides: snapping },
			onCommit: (entry) => {
				// A commit does not notify store subscribers: publish canUndo/canRedo and tell the host.
				changed();
				emit('commit', store.get(), entry);
			}
		});
		interaction = created;
		viewKey = '';
		offInteraction = created.subscribe((next) => {
			const previous = interactionState;
			interactionState = next;
			snapping = next.snapping;
			// Hover is not editor state: publish only what EditorState carries, plus gesture start
			// and end (a committed drag changes canUndo).
			if (
				previous === null ||
				previous.selection !== next.selection ||
				previous.enteredGroupId !== next.enteredGroupId ||
				previous.tool !== next.tool ||
				previous.snapping !== next.snapping ||
				previous.cropTarget !== next.cropTarget ||
				previous.textEditing !== next.textEditing ||
				previous.textStyle !== next.textStyle ||
				previous.gesture !== next.gesture
			) {
				changed();
			}
			// The text node edited inline is drawn by its DOM box, not by the renderer (plan D8).
			// A PNG export in progress draws every node: it applies the stage's set when it finishes.
			if ((previous?.textEditing ?? null) !== next.textEditing) {
				if (exporting === 0) renderer.setHiddenNodes(stageHiddenNodes());
				requestRender();
			}
		});
	}

	/**
	 * Cancel a stage drag in progress (before anything that edits the store)
	 * and end inline text editing, committing it. Returns whether there was a drag.
	 */
	function cancelDrag(): boolean {
		interaction?.endTextEdit();
		const timelineCancelled = timelineGesture !== null && timelineGesture.active;
		timelineGesture?.cancel();
		timelineGesture = null;
		return (interaction?.cancelGesture() ?? false) || timelineCancelled;
	}

	/**
	 * Cancel a stage drag in progress; returns whether it was editing the
	 * document (its store gesture ended), so undo/redo stop there instead of
	 * also stepping history. A marquee, a pan or a press below the drag
	 * threshold returns `false`.
	 */
	function cancelEditingDrag(): boolean {
		// A text session ends first (committed), so undo then steps back over it.
		interaction?.endTextEdit();
		const before = store.activeGesture();
		cancelDrag();
		return before !== null && !before.active;
	}

	// ---------------------------------------------------------------------
	// Active scene and playhead

	function setActive(index: number, localMs: number): void {
		const scene = doc.scenes[index] as Scene;
		const sceneChanged = scene.id !== activeSceneId;
		if (sceneChanged || index !== activeSceneIndex || localMs !== sceneLocalMs) changed();
		activeSceneId = scene.id;
		activeSceneIndex = index;
		sceneLocalMs = localMs;
		if (sceneChanged) {
			// The new scene may have another size (canvas CSS size and fit scale follow it).
			layout();
			emit('scene', scene.id, index);
		}
	}

	/** Local time clamped into scene `index`, strictly before its end unless it is the last scene. */
	function clampLocal(index: number, localMs: number): number {
		const scene = doc.scenes[index] as Scene;
		const max = index === doc.scenes.length - 1 ? scene.durationMs : scene.durationMs - 1;
		return Math.min(Math.max(localMs, 0), Math.max(0, max));
	}

	/** Make scene `index` active at `localMs` and move the clock there without re-deriving the scene. */
	function place(index: number, localMs: number): void {
		const local = clampLocal(index, localMs);
		setActive(index, local);
		syncing = true;
		try {
			if (clock.durationMs !== totalDurationMs(doc)) clock.setDuration(totalDurationMs(doc));
			clock.seek(sceneStartMs(doc, index) + local);
			// A playing clock parked exactly on its (new) end would stop on the next
			// frame without a tick, leaving the published state at `playing: true`.
			if (clock.playing && clock.timeMs >= clock.durationMs) clock.pause();
		} finally {
			syncing = false;
		}
	}

	clock.onTick((timeMs) => {
		if (destroyed) return;
		batch(() => {
			if (!syncing) {
				const frame = resolveFrame(doc, timeMs);
				setActive(frame.sceneIndex, frame.localMs);
			}
			changed();
			emit('time', timeMs);
			requestRender();
		});
		syncAudio();
	});

	// ---------------------------------------------------------------------
	// Store sync

	function reconcile(previousIndex: number, source: PatchSource): void {
		if (pendingSelectId !== undefined) {
			const pending = doc.scenes.findIndex((scene) => scene.id === pendingSelectId);
			if (pending >= 0 || doc === store.get()) pendingSelectId = undefined;
			if (pending >= 0) {
				place(pending, 0);
				layout();
				return;
			}
		}
		let index = doc.scenes.findIndex((scene) => scene.id === activeSceneId);
		let local = sceneLocalMs;
		if (index < 0) {
			const last = doc.scenes.length - 1;
			index = source === 'replace' ? Math.min(previousIndex, last) : Math.max(0, Math.min(previousIndex - 1, last));
			local = 0;
		}
		place(index, local);
		layout();
	}

	const unsubscribeStore = store.subscribe((next, patches, source) => {
		if (destroyed) return;
		batch(() => {
			doc = next;
			if (!pipeline && documentHasMedia(next, audioEnabled)) void ensureMedia();
			if (!stageBridge && documentHasModel3d(next)) void ensureModel3d();
			try {
				if (source === 'replace') renderer.setDocument(next);
				else renderer.applyPatches(next, patches);
			} catch (error) {
				report(error);
			}
			reconcile(activeSceneIndex, source);
			// This listener runs before the interaction's own one (registered on mount), so make the
			// publish below refresh it: it prunes removed nodes from the selection before the
			// snapshot. Gesture updates only move nodes; they skip the extra refresh.
			if (source !== 'gesture') viewKey = '';
			changed();
			emit('change', next, patches, source);
			requestRender();
		});
		syncAudio();
	});

	// ---------------------------------------------------------------------
	// Public API

	function assertAlive(): void {
		if (destroyed) throw new Error('editor destroyed');
	}

	function selectScene(sceneId: string): void {
		assertAlive();
		const latest = store.get();
		if (latest !== doc) {
			// The store committed a change whose notification is still queued (we are
			// inside a store listener): select once the editor sees that document.
			requireSceneIndex(latest, sceneId);
			pendingSelectId = sceneId;
			return;
		}
		pendingSelectId = undefined;
		const index = requireSceneIndex(doc, sceneId);
		batch(() => {
			place(index, 0);
			changed();
			requestRender();
		});
	}

	function selectIndex(index: number): boolean {
		const scene = doc.scenes[index];
		if (!scene) return false;
		selectScene(scene.id);
		return true;
	}

	function seek(ms: number): void {
		assertAlive();
		if (!Number.isFinite(ms)) throw new RangeError(`seek: time must be a finite number of ms, got ${ms}`);
		batch(() => {
			clock.seek(ms);
			// A playhead parked on the very end while playing would stop silently on the next frame.
			if (clock.playing && clock.timeMs >= clock.durationMs) clock.pause();
			changed();
			requestRender();
		});
		syncAudio();
	}

	const internalHistory = (options.history ?? 'internal') === 'internal';

	function undo(): boolean {
		assertAlive();
		if (cancelEditingDrag()) return internalHistory;
		return store.undo();
	}

	function redo(): boolean {
		assertAlive();
		if (cancelEditingDrag()) return internalHistory;
		return store.redo();
	}

	/** Centre of the visible part of the stage in scene px (the scene centre when unmounted or scrolled out). */
	function viewCenter(scene: Scene): { x: number; y: number } {
		const size = sceneSize(doc, scene);
		const fallback = { x: size.width / 2, y: size.height / 2 };
		if (!mountElement || scene.id !== activeSceneId || !(displayScale > 0)) return fallback;
		const view = canvas.getBoundingClientRect();
		const port = mountElement.getBoundingClientRect();
		const left = Math.max(view.left, port.left);
		const right = Math.min(view.right, port.right);
		const top = Math.max(view.top, port.top);
		const bottom = Math.min(view.bottom, port.bottom);
		if (!(right > left && bottom > top) || !(view.width > 0 && view.height > 0)) return fallback;
		const scale = view.width / size.width;
		return { x: ((left + right) / 2 - view.left) / scale, y: ((top + bottom) / 2 - view.top) / scale };
	}

	async function importSvgInto(source: string | Blob, opts: EditorSvgImportOptions = {}): Promise<EditorSvgImport> {
		assertAlive();
		const maxBytes = opts.limits?.maxBytes ?? (opts.decompose ? SVG_LAYERED_LIMITS.maxBytes : SVG_LIMITS.maxBytes);
		const text = await readSvgSource(source, maxBytes);
		assertAlive();
		const latest = store.get();
		const sceneId = opts.sceneId ?? pendingSelectId ?? activeSceneId;
		const scene = latest.scenes[requireSceneIndex(latest, sceneId)] as Scene;
		if (opts.decompose) {
			cancelDrag();
			const decomposed = decomposeSvg(text, {
				...(opts.limits ? { limits: opts.limits } : {}),
				idPrefix: createId('svg')
			});
			for (const [assetId, payload] of Object.entries(decomposed.binaryPayloads)) {
				sessionImages.set(assetId, payload);
			}
			const added = coreAddAssetsAndLayers(store, sceneId, {
				assets: decomposed.assets,
				layers: decomposed.layers,
				label: 'import-svg-decompose'
			});
			const nodeIds: string[] = [];
			for (const layer of decomposed.layers) {
				for (const child of layer.children) nodeIds.push(child.id);
			}
			const firstNodeId = nodeIds[0] ?? '';
			const firstAssetId = added.assetIds[0] ?? '';
			if (opts.select !== false && firstNodeId && sceneId === activeSceneId) interaction?.setSelection([firstNodeId]);
			return {
				nodeId: firstNodeId,
				assetId: firstAssetId,
				mode: 'vector',
				warnings: decomposed.warnings.map((w) => ({ code: w.code as SvgImportWarning['code'], message: w.message })),
				layerIds: added.layerIds,
				nodeIds
			};
		}
		if (opts.layerId !== undefined && !scene.layers.some((item) => item.id === opts.layerId)) {
			throw new CommandError('not_found', `layer "${opts.layerId}" not found in scene "${sceneId}"`);
		}
		const size = sceneSize(latest, scene);
		const name = opts.name ?? fileStem(source);
		const imported = await coreImportSvg(text, {
			center: opts.center ?? viewCenter(scene),
			maxWidth: opts.maxWidth ?? size.width * 0.8,
			maxHeight: opts.maxHeight ?? size.height * 0.8,
			...(opts.mode !== undefined ? { mode: opts.mode } : {}),
			...(opts.limits !== undefined ? { limits: opts.limits } : {}),
			...(name !== undefined ? { name } : {})
		});
		assertAlive();
		cancelDrag();
		const target = insertTarget(opts);
		const nodeId = addImportedSvg(store, { sceneId: target.sceneId, layerId: target.layer.id }, imported);
		svgMarkup.set(`${imported.asset.id}|${imported.asset.src.length}|${imported.asset.sha256 ?? ''}`, Promise.resolve(imported.xml));
		if (opts.select !== false && target.sceneId === activeSceneId) interaction?.setSelection([nodeId]);
		return { nodeId, assetId: imported.asset.id, mode: imported.node.mode, warnings: imported.warnings };
	}

	async function decomposeSvgNode(nodeId: string): Promise<EditorSvgImport> {
		assertAlive();
		const latest = store.get();
		const found = findNode(latest, nodeId);
		if (!found) throw new CommandError('not_found', `node "${nodeId}" not found`);
		if (found.node.type !== 'svg') throw new CommandError('invalid', `node "${nodeId}" is not an svg node`);
		const asset = latest.assets[found.node.assetId];
		if (!asset) throw new CommandError('invalid', `svg node "${nodeId}" has no asset "${found.node.assetId}"`);
		const bytes = await assets.loadBytes(asset);
		const svgText = new TextDecoder().decode(bytes);
		const scene = latest.scenes[found.sceneIndex] as Scene;
		return importSvgInto(svgText, { sceneId: scene.id, decompose: true });
	}

	async function svgPalette(nodeId: string): Promise<SvgColorUse[]> {
		assertAlive();
		const latest = store.get();
		const node = findNode(latest, nodeId)?.node;
		if (!node) throw new CommandError('not_found', `node "${nodeId}" not found`);
		if (node.type !== 'svg') throw new CommandError('invalid', `node "${nodeId}" is not an svg node`);
		const asset = latest.assets[node.assetId];
		if (!asset) throw new CommandError('invalid', `svg node "${nodeId}" has no asset "${node.assetId}"`);
		const key = `${asset.id}|${asset.src.length}|${asset.sha256 ?? ''}`;
		let markup = svgMarkup.get(key);
		if (!markup) {
			markup = assets.loadBytes(asset).then((bytes) => sanitizeSvg(new TextDecoder().decode(bytes)));
			svgMarkup.set(key, markup);
			markup.catch(() => {
				if (svgMarkup.get(key) === markup) svgMarkup.delete(key);
			});
		}
		return listSvgColors(await markup);
	}

	/** Scene, layer and centre an insert goes to (see {@link EditorInsertOptions}). */
	function insertTarget(opts: EditorInsertOptions): { sceneId: string; scene: Scene; layer: Layer; center: { x: number; y: number }; size: { width: number; height: number } } {
		const latest = store.get();
		const sceneId = opts.sceneId ?? pendingSelectId ?? activeSceneId;
		const scene = latest.scenes[requireSceneIndex(latest, sceneId)] as Scene;
		const layer =
			opts.layerId !== undefined ? scene.layers.find((item) => item.id === opts.layerId) : insertionLayer(latest, sceneId, interactionState?.selection ?? NO_SELECTION);
		if (!layer) {
			throw new CommandError(opts.layerId !== undefined ? 'not_found' : 'invalid', opts.layerId !== undefined ? `layer "${opts.layerId}" not found in scene "${sceneId}"` : `scene "${sceneId}" has no visible, unlocked content layer`);
		}
		return { sceneId, scene, layer, center: opts.center ?? viewCenter(scene), size: sceneSize(latest, scene) };
	}

	/** Fresh node id that no scene, layer, node or track of the document uses. */
	function freshNodeId(): string {
		const used = new Set<string>();
		for (const track of store.get().audioTracks) used.add(track.id);
		for (const scene of store.get().scenes) {
			used.add(scene.id);
			for (const layer of scene.layers) used.add(layer.id);
		}
		for (const { node } of iterateNodes(store.get())) used.add(node.id);
		let id = createId('n');
		while (used.has(id)) id = createId('n');
		return id;
	}

	function insertElement(kind: ElementKind, opts: EditorInsertOptions & { defaults?: ElementDefaults } = {}): string {
		assertAlive();
		cancelDrag();
		const target = insertTarget(opts);
		const latest = store.get();
		const node = createElement(
			kind,
			freshNodeId(),
			{ ...target.size, background: target.scene.background ?? latest.background, fonts: latest.fonts },
			target.center,
			opts.defaults
		);
		const id = coreAddNode(store, { sceneId: target.sceneId, layerId: target.layer.id }, node);
		if (opts.select !== false && target.sceneId === activeSceneId) interaction?.setSelection([id]);
		return id;
	}

	const imageLimits = Object.freeze({
		maxBytes: options.imageLimits?.maxBytes ?? MAX_IMAGE_BYTES
	});

	/** Store raw raster bytes as an `AssetRef` (inline `data:` URL or external URI via `storeImageAsset` / session store). */
	async function buildImageAssetRef(
		bytes: Uint8Array,
		mime: string,
		width: number,
		height: number,
		storage: 'inline' | 'external' = 'inline',
		name?: string,
		meta?: Readonly<Record<string, unknown>>
	): Promise<AssetRef> {
		const sha256 = await sha256Hex(bytes);
		const id = `img-${sha256.slice(0, 16)}`;
		let src: string;
		if (storage === 'external') {
			sessionImages.set(id, bytes);
			src = options.storeImageAsset
				? await options.storeImageAsset(bytes, { id, mime, sha256, width, height, ...(name !== undefined ? { name } : {}) })
				: `asset://${id}`;
		} else {
			src = `data:${mime};base64,${encodeBase64(bytes)}`;
		}
		return {
			id,
			kind: 'image',
			src,
			mime,
			bytes: bytes.length,
			sha256,
			width,
			height,
			...(meta ? { meta: { ...meta } } : {})
		};
	}

	/** A PNG, JPEG, GIF or WebP file as a content-addressed image asset (errors carry `code`: unsupported, too_large, decode). */
	async function readImageAsset(
		file: Blob,
		opts: { maxBytes?: number; storage?: 'inline' | 'external'; name?: string } = {}
	): Promise<AssetRef> {
		const fail = (code: string, message: string): never => {
			throw Object.assign(new Error(message), { code });
		};
		const maxBytes = opts.maxBytes ?? imageLimits.maxBytes;
		if (!(IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) fail('unsupported', `insertImage: "${file.type || 'unknown'}" is not a PNG, JPEG, GIF or WebP image`);
		if (file.size > maxBytes) fail('too_large', `insertImage: the image is larger than ${maxBytes} bytes`);
		const bytes = new Uint8Array(await file.arrayBuffer());
		let width = 0;
		let height = 0;
		try {
			const bitmap = await createImageBitmap(new Blob([bytes], { type: file.type }));
			width = bitmap.width;
			height = bitmap.height;
			bitmap.close();
		} catch {
			fail('decode', 'insertImage: the image could not be decoded');
		}
		if (!(width > 0 && height > 0)) fail('decode', 'insertImage: the image has no size');
		return buildImageAssetRef(bytes, file.type, width, height, opts.storage ?? 'inline', opts.name);
	}

	async function insertImage(file: Blob, opts: EditorImageInsertOptions = {}): Promise<{ nodeId: string; assetId: string }> {
		assertAlive();
		const name = opts.name ?? fileStem(file);
		if (file.type === 'image/svg+xml' || /\.svg$/iu.test((file as { name?: string }).name ?? '')) {
			const imported = await importSvgInto(file, { ...opts, ...(name !== undefined ? { name } : {}) });
			return { nodeId: imported.nodeId, assetId: imported.assetId };
		}
		const asset = await readImageAsset(file, {
			...(opts.maxBytes !== undefined ? { maxBytes: opts.maxBytes } : {}),
			...(opts.storage !== undefined ? { storage: opts.storage } : {}),
			...(name !== undefined ? { name } : {})
		});
		const { width = 0, height = 0, id: assetId } = asset;
		assertAlive();
		cancelDrag();
		const target = insertTarget(opts);
		const node = createImageElement(freshNodeId(), assetId, { width, height }, { maxWidth: target.size.width * 0.8, maxHeight: target.size.height * 0.8 }, target.center, name);
		const nodeId = coreAddImage(store, { sceneId: target.sceneId, layerId: target.layer.id }, { asset, node });
		if (opts.select !== false && target.sceneId === activeSceneId) interaction?.setSelection([nodeId]);
		return { nodeId, assetId };
	}

	function insertAssetImage(assetRef: AssetRef, opts: EditorAssetImageInsertOptions = {}): { nodeId: string; assetId: string } {
		assertAlive();
		cancelDrag();
		const target = insertTarget(opts);
		const width = assetRef.width && assetRef.width > 0 ? assetRef.width : target.size.width;
		const height = assetRef.height && assetRef.height > 0 ? assetRef.height : target.size.height;
		const node =
			opts.fit === 'full-scene'
				? {
						id: freshNodeId(),
						type: 'image' as const,
						name: opts.name ?? assetRef.id,
						visible: true,
						locked: false,
						opacity: 1,
						transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
						assetId: assetRef.id,
						width: target.size.width,
						height: target.size.height,
						fit: 'cover' as const,
						...(assetRef.meta ? { meta: { ...assetRef.meta } } : {})
					}
				: {
						...createImageElement(
							freshNodeId(),
							assetRef.id,
							{ width, height },
							{ maxWidth: target.size.width * 0.8, maxHeight: target.size.height * 0.8 },
							target.center,
							opts.name ?? assetRef.id
						),
						...(assetRef.meta ? { meta: { ...assetRef.meta } } : {})
					};
		const nodeId = coreAddImage(store, { sceneId: target.sceneId, layerId: target.layer.id }, { asset: assetRef, node });
		if (opts.select !== false && target.sceneId === activeSceneId) interaction?.setSelection([nodeId]);
		return { nodeId, assetId: assetRef.id };
	}

	const videoLimits = Object.freeze({
		maxBytes: options.videoLimits?.maxBytes ?? MAX_VIDEO_BYTES,
		maxDurationMs: options.videoLimits?.maxDurationMs ?? MAX_VIDEO_DURATION_MS
	});

	async function insertVideo(file: Blob, opts: EditorVideoInsertOptions = {}): Promise<{ nodeId: string; assetId: string }> {
		assertAlive();
		const fail = (code: string, message: string): never => {
			throw Object.assign(new Error(message), { code });
		};
		const maxBytes = opts.maxBytes ?? videoLimits.maxBytes;
		const maxDurationMs = opts.maxDurationMs ?? videoLimits.maxDurationMs;
		if (!(VIDEO_MIME_TYPES as readonly string[]).includes(file.type)) fail('unsupported', `insertVideo: "${file.type || 'unknown'}" is not a WebM or MP4 video`);
		if (file.size > maxBytes) fail('too_large', `insertVideo: the video is larger than ${maxBytes} bytes`);
		const media = await ensureMedia();
		if (!media) fail('unsupported', 'insertVideo: video support is off or could not be loaded');
		const module = media as MediaModule;
		let probe: Awaited<ReturnType<MediaModule['probeVideo']>> | undefined;
		try {
			probe = await module.probeVideo(file);
		} catch (error) {
			const code = (error as { code?: unknown }).code;
			fail(code === 'unsupported' || code === 'no_video' ? 'unsupported' : 'decode', `insertVideo: ${error instanceof Error ? error.message : String(error)}`);
		}
		const info = probe as NonNullable<typeof probe>;
		if (!info.canDecode) fail('unsupported', `insertVideo: this browser cannot decode the "${info.codec ?? 'unknown'}" video codec`);
		if (!(info.durationMs > 0)) fail('decode', 'insertVideo: the video has no duration');
		if (info.durationMs > maxDurationMs) fail('too_long', `insertVideo: the video is longer than ${maxDurationMs} ms`);
		const sha256 = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
		assertAlive();
		const assetId = `vid-${sha256.slice(0, 16)}`;
		const src = sessionVideos.add(file);
		const asset: AssetRef = {
			id: assetId,
			kind: 'video',
			src,
			mime: file.type,
			bytes: file.size,
			sha256,
			width: info.width,
			height: info.height,
			durationMs: info.durationMs,
			hasAudio: info.hasAudio
		};
		try {
			cancelDrag();
			const target = insertTarget(opts);
			const name = opts.name ?? fileStem(file);
			// A video with an audio track is heard (CF-304); without one it stays muted.
			const node = createVideoElement(freshNodeId(), assetId, info, { maxWidth: target.size.width * 0.8, maxHeight: target.size.height * 0.8 }, target.center, name, { muted: !info.hasAudio });
			const nodeId = coreAddVideo(store, { sceneId: target.sceneId, layerId: target.layer.id }, { asset, node });
			if (opts.select !== false && target.sceneId === activeSceneId) interaction?.setSelection([nodeId]);
			return { nodeId, assetId };
		} catch (error) {
			if (!Object.values(store.get().assets).some((item) => item.src === src)) sessionVideos.release(src);
			throw error;
		}
	}

	const audioLimits = Object.freeze({
		maxBytes: options.audioLimits?.maxBytes ?? MAX_AUDIO_BYTES,
		maxDurationMs: options.audioLimits?.maxDurationMs ?? MAX_AUDIO_DURATION_MS
	});

	async function insertAudio(file: Blob, opts: EditorAudioInsertOptions = {}): Promise<{ nodeId: string | null; trackId: string | null; assetId: string }> {
		assertAlive();
		const fail = (code: string, message: string): never => {
			throw Object.assign(new Error(message), { code });
		};
		const maxBytes = opts.maxBytes ?? audioLimits.maxBytes;
		const maxDurationMs = opts.maxDurationMs ?? audioLimits.maxDurationMs;
		const fileName = (file as { name?: unknown }).name;
		if (!isAcceptedAudioFile({ type: file.type, ...(typeof fileName === 'string' ? { name: fileName } : {}) })) {
			fail('unsupported', `insertAudio: "${file.type || 'unknown'}" is not a WAV, MP3, Ogg, WebM or M4A audio file`);
		}
		if (file.size > maxBytes) fail('too_large', `insertAudio: the audio is larger than ${maxBytes} bytes`);
		const media = await ensureMedia();
		if (!media || !media.probeAudio) fail('unsupported', 'insertAudio: media support is off or could not be loaded');
		const probeAudio = (media as MediaModule).probeAudio as NonNullable<MediaModule['probeAudio']>;
		let probe: Awaited<ReturnType<typeof probeAudio>> | undefined;
		try {
			probe = await probeAudio(file);
		} catch (error) {
			const code = (error as { code?: unknown }).code;
			fail(code === 'unsupported' || code === 'no_audio' ? 'unsupported' : 'decode', `insertAudio: ${error instanceof Error ? error.message : String(error)}`);
		}
		const info = probe as NonNullable<typeof probe>;
		if (!info.canDecode) fail('unsupported', `insertAudio: this browser cannot decode the "${info.codec ?? 'unknown'}" audio codec`);
		if (!(info.durationMs > 0)) fail('decode', 'insertAudio: the audio has no duration');
		if (info.durationMs > maxDurationMs) fail('too_long', `insertAudio: the audio is longer than ${maxDurationMs} ms`);
		const sha256 = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
		assertAlive();
		const assetId = `aud-${sha256.slice(0, 16)}`;
		const src = sessionVideos.add(file);
		const asset: AssetRef = {
			id: assetId,
			kind: 'audio',
			src,
			mime: file.type || 'application/octet-stream',
			bytes: file.size,
			sha256,
			durationMs: info.durationMs
		};
		try {
			cancelDrag();
			const name = (opts.name ?? fileStem(file) ?? '').slice(0, 200) || 'Audio';
			if (opts.as === 'track') {
				const startMs = opts.startMs ?? 0;
				if (!Number.isInteger(startMs) || startMs < 0) throw new CommandError('invalid', `insertAudio: startMs must be a whole number of ms >= 0, got ${startMs}`);
				const latest = store.get();
				const total = totalDurationMs(latest);
				const durationMs = Math.max(1, Math.min(info.durationMs, total - startMs));
				if (startMs >= total) throw new CommandError('invalid', `insertAudio: startMs ${startMs} is at or after the document end (${total} ms)`);
				const existing = latest.assets[assetId];
				if (existing && (existing.kind !== 'audio' || existing.sha256 !== sha256)) throw new CommandError('invalid', `asset id "${assetId}" is already used by other content`);
				const used = new Set<string>(latest.audioTracks.map((track) => track.id));
				let trackId = createId('track');
				while (used.has(trackId)) trackId = createId('track');
				const clip: AudioClip = { assetId, startMs, trimInMs: 0, durationMs, volume: 1 };
				store.transact('add-audio-track', (draft) => {
					const root = draft as unknown as CFDocument;
					if (!existing) root.assets[assetId] = asset;
					root.audioTracks.push({ id: trackId, name, clips: [clip] });
				});
				return { nodeId: null, trackId, assetId };
			}
			const target = insertTarget(opts);
			const node = createAudioElement(freshNodeId(), assetId, target.center, name);
			const nodeId = coreAddAudio(store, { sceneId: target.sceneId, layerId: target.layer.id }, { asset, node });
			if (opts.select !== false && target.sceneId === activeSceneId) interaction?.setSelection([nodeId]);
			return { nodeId, trackId: null, assetId };
		} catch (error) {
			if (!Object.values(store.get().assets).some((item) => item.src === src)) sessionVideos.release(src);
			throw error;
		}
	}

	function insertModel3d(shape: Model3dPrimitive, opts: EditorInsertOptions & { name?: string } = {}): string {
		assertAlive();
		cancelDrag();
		const target = insertTarget(opts);
		const node = createModel3dElement(freshNodeId(), { kind: 'primitive', shape }, target.size, target.center, opts.name);
		const nodeId = coreAddModel3d(store, { sceneId: target.sceneId, layerId: target.layer.id }, { node });
		if (opts.select !== false && target.sceneId === activeSceneId) interaction?.setSelection([nodeId]);
		return nodeId;
	}

	async function insertModel3dFile(file: Blob, opts: EditorInsertOptions & { name?: string } = {}): Promise<{ nodeId: string; assetId: string; warnings: readonly Model3dWarning[] }> {
		assertAlive();
		const fail = (code: string, message: string): never => {
			throw Object.assign(new Error(message), { code });
		};
		const fileName = (file as { name?: unknown }).name;
		const type = model3dFileType({ type: file.type, ...(typeof fileName === 'string' ? { name: fileName } : {}) });
		if (!type) fail('unsupported', `insertModel3dFile: "${(typeof fileName === 'string' && fileName) || file.type || 'unknown'}" is not a .glb, .gltf or .obj model`);
		if (file.size > MAX_MODEL3D_FILE_BYTES) fail('too_large', `insertModel3dFile: the model is larger than ${MAX_MODEL3D_FILE_BYTES} bytes`);
		const bridge = await ensureModel3d();
		if (!bridge) fail('unsupported', 'insertModel3dFile: 3D support is off or could not be loaded');
		const mime = MODEL3D_FILE_TYPES[type as NonNullable<typeof type>];
		const bytes = new Uint8Array(await file.arrayBuffer());
		let warnings: readonly Model3dWarning[] = [];
		try {
			({ warnings } = await (bridge as Model3dBridgeApi).probe(bytes, { mime, ...(typeof fileName === 'string' ? { name: fileName } : {}) }));
		} catch (error) {
			const code = (error as { code?: unknown }).code;
			const passed = ['unsupported', 'too_large', 'too_complex', 'external_resource', 'decoder_missing'];
			fail(typeof code === 'string' && passed.includes(code) ? code : 'decode', `insertModel3dFile: ${error instanceof Error ? error.message : String(error)}`);
		}
		const sha256 = await sha256Hex(bytes);
		assertAlive();
		const assetId = `m3d-${sha256.slice(0, 16)}`;
		const asset: AssetRef = { id: assetId, kind: 'model3d', src: `data:${mime};base64,${encodeBase64(bytes)}`, mime, bytes: bytes.length, sha256 };
		cancelDrag();
		const target = insertTarget(opts);
		const node: Model3dNode = createModel3dElement(freshNodeId(), { kind: 'asset', assetId }, target.size, target.center, opts.name ?? fileStem(file));
		const nodeId = coreAddModel3d(store, { sceneId: target.sceneId, layerId: target.layer.id }, { asset, node });
		if (opts.select !== false && target.sceneId === activeSceneId) interaction?.setSelection([nodeId]);
		return { nodeId, assetId, warnings };
	}

	const audioApi: EditorAudio = {
		enabled: audioEnabled,
		get volume() {
			return audioVolume;
		},
		get muted() {
			return audioMuted;
		},
		setVolume(volume) {
			if (!Number.isFinite(volume)) throw new RangeError(`setVolume: volume must be a finite number, got ${volume}`);
			audioVolume = Math.min(4, Math.max(0, volume));
			audioPlayer?.setVolume(audioVolume);
		},
		setMuted(muted) {
			audioMuted = muted;
			audioPlayer?.setMuted(muted);
		},
		get player() {
			return audioPlayer;
		}
	};

	function requireProcedural(nodeId: string): ProceduralNode {
		const node = findNode(store.get(), nodeId)?.node;
		if (!node) throw new CommandError('not_found', `node "${nodeId}" not found`);
		if (node.type !== 'procedural') throw new CommandError('invalid', `node "${nodeId}" is not a procedural node`);
		return node;
	}

	const commands: EditorCommands = {
		addScene() {
			assertAlive();
			cancelDrag();
			// The store may be ahead of `doc` when called from a store listener.
			const latest = store.get();
			const activeId = pendingSelectId ?? activeSceneId;
			const at = latest.scenes.findIndex((scene) => scene.id === activeId);
			const id = coreAddScene(store, { durationMs: NEW_SCENE_DURATION_MS }, at < 0 ? latest.scenes.length : at + 1);
			selectScene(id);
			return id;
		},
		duplicateScene(sceneId = pendingSelectId ?? activeSceneId) {
			assertAlive();
			cancelDrag();
			const id = coreDuplicateScene(store, sceneId);
			selectScene(id);
			return id;
		},
		removeScene(sceneId = pendingSelectId ?? activeSceneId) {
			assertAlive();
			cancelDrag();
			const latest = store.get();
			requireSceneIndex(latest, sceneId);
			if (latest.scenes.length <= 1) return false;
			coreRemoveScene(store, sceneId);
			return true;
		},
		moveScene(sceneId, toIndex) {
			assertAlive();
			cancelDrag();
			coreMoveScene(store, sceneId, toIndex);
		},
		renameScene(sceneId, name) {
			assertAlive();
			cancelDrag();
			if (typeof name !== 'string') throw new CommandError('invalid', 'scene name must be a string');
			updateScene(store, sceneId, { name });
		},
		setSceneDuration(sceneId, durationMs) {
			assertAlive();
			cancelDrag();
			updateScene(store, sceneId, { durationMs });
		},
		setFilters(nodeId, filters) {
			assertAlive();
			cancelDrag();
			coreSetFilters(store, nodeId, filters);
		},
		addFilter(nodeId, filter, index) {
			assertAlive();
			cancelDrag();
			return coreAddFilter(store, nodeId, filter, index);
		},
		updateFilter(nodeId, index, patch) {
			assertAlive();
			cancelDrag();
			coreUpdateFilter(store, nodeId, index, patch);
		},
		removeFilter(nodeId, index) {
			assertAlive();
			cancelDrag();
			coreRemoveFilter(store, nodeId, index);
		},
		setEffects(nodeId, effects) {
			assertAlive();
			cancelDrag();
			coreSetEffects(store, nodeId, effects);
		},
		addEffect(nodeId, effect, index) {
			assertAlive();
			cancelDrag();
			return coreAddEffect(store, nodeId, effect, index);
		},
		updateEffect(nodeId, index, patch) {
			assertAlive();
			cancelDrag();
			coreUpdateEffect(store, nodeId, index, patch);
		},
		removeEffect(nodeId, index) {
			assertAlive();
			cancelDrag();
			coreRemoveEffect(store, nodeId, index);
		},
		setProceduralParams(nodeId, patch) {
			assertAlive();
			cancelDrag();
			requireProcedural(nodeId);
			const keys = Object.keys(patch).sort();
			if (keys.length === 0) return;
			coreSetNodesProps(store, [{ id: nodeId, patch: { params: { ...patch } } }], { label: 'set-procedural', target: `${nodeId}:params.${keys.join(',')}` });
		},
		setProceduralPreset(nodeId, preset) {
			assertAlive();
			cancelDrag();
			const node = requireProcedural(nodeId);
			if (node.preset === preset) return;
			// Every old key removed: setNodesProps merges records one level deep.
			const params: Record<string, undefined> = {};
			for (const key of Object.keys(node.params)) params[key] = undefined;
			coreSetNodesProps(store, [{ id: nodeId, patch: { preset, params } }], { label: 'set-procedural-preset' });
		},
		setProceduralSeed(nodeId, seed, options = {}) {
			assertAlive();
			cancelDrag();
			requireProcedural(nodeId);
			coreSetNodesProps(store, [{ id: nodeId, patch: { seed } }], options.coalesce === false ? { label: 'set-procedural-seed' } : { label: 'set-procedural-seed', target: `${nodeId}:seed` });
		},
		setMask(nodeIds, targetId, options = {}) {
			assertAlive();
			cancelDrag();
			coreSetMask(store, nodeIds, targetId, options.inverse === true ? { inverse: true } : {});
		},
		clearMask(nodeIds) {
			assertAlive();
			cancelDrag();
			coreClearMask(store, nodeIds);
		},
		useAsMask(ids) {
			assertAlive();
			cancelDrag();
			return useSelectionAsMask(store, ids ?? interaction?.selection ?? []);
		},
		releaseMask(ids) {
			assertAlive();
			cancelDrag();
			return releaseSelectionMask(store, ids ?? interaction?.selection ?? []);
		},
		setSvgRecolor(nodeId, recolor) {
			assertAlive();
			cancelDrag();
			coreSetSvgRecolor(store, nodeId, recolor);
		},
		setSvgColor(nodeId, from, to) {
			assertAlive();
			cancelDrag();
			coreSetSvgColor(store, nodeId, from, to);
		},
		addAudioTrack(track, index) {
			assertAlive();
			cancelDrag();
			return coreAddAudioTrack(store, track, index);
		},
		removeAudioTrack(trackId) {
			assertAlive();
			cancelDrag();
			coreRemoveAudioTrack(store, trackId);
		},
		renameAudioTrack(trackId, name) {
			assertAlive();
			cancelDrag();
			coreRenameAudioTrack(store, trackId, name);
		},
		addAudioClip(trackId, clip, index) {
			assertAlive();
			cancelDrag();
			return coreAddAudioClip(store, trackId, clip, index);
		},
		updateAudioClip(trackId, index, patch) {
			assertAlive();
			cancelDrag();
			coreUpdateAudioClip(store, trackId, index, patch);
		},
		removeAudioClip(trackId, index) {
			assertAlive();
			cancelDrag();
			coreRemoveAudioClip(store, trackId, index);
		},
		defineVariable(name, def) {
			assertAlive();
			cancelDrag();
			coreDefineVariable(store, name, def);
		},
		updateVariable(name, patch) {
			assertAlive();
			cancelDrag();
			coreUpdateVariable(store, name, patch);
		},
		renameVariable(from, to) {
			assertAlive();
			cancelDrag();
			coreRenameVariable(store, from, to);
			// The value is copied, not moved: undo brings `from` back and finds its value again.
			if (templatePreview && Object.hasOwn(templatePreview, from) && to !== from) {
				setPreview({ ...templatePreview, [to]: templatePreview[from]! });
			}
		},
		removeVariable(name, options = {}) {
			assertAlive();
			cancelDrag();
			// The preview value is kept, so undoing the removal shows it again (a value of an
			// unused name draws nothing).
			coreRemoveVariable(store, name, options);
		},
		bindImageVariable(nodeId, name) {
			assertAlive();
			cancelDrag();
			coreBindImageVariable(store, nodeId, name);
		},
		bindColorVariable(nodeId, slot, name) {
			assertAlive();
			cancelDrag();
			coreBindColorVariable(store, nodeId, slot, name);
		},
		insertPlaceholder(nodeId, name, at) {
			assertAlive();
			cancelDrag();
			coreInsertPlaceholder(store, nodeId, name, at);
		},
		setNodesProps(edits, opts = {}) {
			assertAlive();
			cancelDrag();
			coreSetNodesProps(store, edits, opts);
		},
		updateDocument(patch) {
			assertAlive();
			cancelDrag();
			coreUpdateDocument(store, patch);
		},
		updateScene(sceneId, patch) {
			assertAlive();
			cancelDrag();
			updateScene(store, sceneId, patch);
		},
		updateLayer(layerId, patch) {
			assertAlive();
			cancelDrag();
			const keys = Object.keys(patch);
			const toggle = keys.length === 1 && (keys[0] === 'visible' || keys[0] === 'locked') ? keys[0] : undefined;
			if (toggle === undefined) coreUpdateLayer(store, layerId, patch);
			else coreUpdateLayer(store, layerId, patch, { label: toggle === 'visible' ? 'layer-visibility' : 'layer-lock', target: undefined });
		},
		addLayer(sceneId, layer = {}) {
			assertAlive();
			cancelDrag();
			return coreAddLayer(store, sceneId, layer);
		},
		removeLayer(layerId) {
			assertAlive();
			cancelDrag();
			for (const scene of store.get().scenes) {
				const layer = scene.layers.find((item) => item.id === layerId);
				if (layer && layerHasLocks(layer)) throw new CommandError('invalid', `layer "${layerId}" is locked or holds locked nodes`);
			}
			coreRemoveLayer(store, layerId);
		},
		removeNodes(ids) {
			assertAlive();
			cancelDrag();
			return removeSelection(store, ids);
		},
		moveInTree(move) {
			assertAlive();
			cancelDrag();
			if (move.kind === 'layer') coreMoveLayer(store, move.id, move.index);
			else coreMoveNode(store, move.id, move.parent, move.index);
		},
		undo,
		redo
	};

	const exporter: EditorExport = {
		png(opts = {}) {
			if (destroyed) return Promise.reject(new Error('editor destroyed'));
			const scale = opts.scale ?? 1;
			if (!Number.isFinite(scale) || scale <= 0) return Promise.reject(new Error(`export.png: scale must be a finite number > 0, got ${scale}`));
			if (opts.atMs !== undefined && (!Number.isFinite(opts.atMs) || opts.atMs < 0)) return Promise.reject(new Error(`export.png: atMs must be a finite number >= 0, got ${opts.atMs}`));
			const sceneId = opts.sceneId ?? activeSceneId;
			let values: TemplateValues | null;
			try {
				requireSceneIndex(doc, sceneId);
				values = exportValues(opts.variables, opts.strictVariables !== false);
			} catch (error) {
				return Promise.reject(error);
			}
			const result = exclusive(async () => {
				if (destroyed) throw new Error('editor destroyed');
				const index = requireSceneIndex(doc, sceneId);
				const scene = doc.scenes[index] as Scene;
				resizeRenderer(sceneSize(doc, scene));
				const localMs = opts.atMs !== undefined ? Math.min(opts.atMs, scene.durationMs) : scene.id === activeSceneId ? sceneLocalMs : 0;
				if (documentHasVideo(doc)) await ensureMedia();
				if (documentHasModel3d(doc)) await ensureModel3d();
				if (destroyed) throw new Error('editor destroyed');
				pipeline?.setMode('exact');
				// The node being edited inline is hidden on the stage only, never in an export. Editing
				// may start or end while the export waits for fonts and textures: the subscriber leaves
				// the hidden set alone until the export is done, which then applies the current one.
				exporting++;
				if (renderer.hiddenNodes().length > 0) renderer.setHiddenNodes([]);
				if (values !== renderer.templateValues()) renderer.setTemplateValues(values);
				try {
					// Exports always show the output: through the scene camera (CF-309), whatever the stage view.
					await renderer.renderScene(scene.id, localMs, { hideGuides: true, camera: true });
					return await renderer.extract({ format: opts.format ?? 'png', scale: scale / resolution });
				} finally {
					exporting--;
					if (exporting === 0 && !destroyed && renderer.templateValues() !== templatePreview) renderer.setTemplateValues(templatePreview);
					const stage = stageHiddenNodes();
					if (exporting === 0 && !destroyed && stage.join('\n') !== renderer.hiddenNodes().join('\n')) renderer.setHiddenNodes(stage);
				}
			});
			// Draw the stage view again afterwards (the export replaced the canvas content).
			result.then(requestRender, requestRender);
			return result;
		},
		async layerPng(layerId: string, opts: LayerPngExportOptions = {}) {
			assertAlive();
			const doc = store.get();
			const sceneId = opts.sceneId ?? activeSceneId;
			const sceneIndex = requireSceneIndex(doc, sceneId);
			const scene = doc.scenes[sceneIndex] as Scene;
			if (!scene.layers.some((layer) => layer.id === layerId)) {
				throw new CommandError('not_found', `layer "${layerId}" not found in scene "${sceneId}"`);
			}
			const localMs = opts.atMs !== undefined ? Math.min(opts.atMs, scene.durationMs) : scene.id === activeSceneId ? sceneLocalMs : 0;
			const rasterizer = createNodeRasterizer({
				assets,
				...(options.fonts ? { fonts: options.fonts } : {}),
				measurer,
				resolution: 1,
				...(options.renderer ? { renderer: options.renderer } : {})
			});
			try {
				return await rasterizer.rasterizeLayer(doc, sceneId, layerId, localMs, {
					format: opts.format ?? 'png',
					...(opts.quality !== undefined ? { quality: opts.quality } : {}),
					...(opts.scale !== undefined ? { scale: opts.scale } : {}),
					...(opts.camera !== undefined ? { camera: opts.camera } : {}),
					...(opts.includeBackground !== undefined ? { includeBackground: opts.includeBackground } : {})
				});
			} finally {
				rasterizer.destroy();
			}
		},
		async nodePng(nodeId: string, opts: NodePngExportOptions = {}) {
			assertAlive();
			const doc = store.get();
			const found = findNode(doc, nodeId);
			if (!found) throw new CommandError('not_found', `node "${nodeId}" not found`);
			const scene = doc.scenes[found.sceneIndex] as Scene;
			const localMs = opts.atMs !== undefined ? Math.min(opts.atMs, scene.durationMs) : scene.id === activeSceneId ? sceneLocalMs : 0;
			const box = nodeLocalRect(found.node, sceneSize(doc, scene), localMs, scene.durationMs, measurer);
			if (!box) throw new CommandError('invalid', `node "${nodeId}" has no drawable bounds`);
			const rasterizer = createNodeRasterizer({
				assets,
				...(options.fonts ? { fonts: options.fonts } : {}),
				measurer,
				resolution: 1,
				...(options.renderer ? { renderer: options.renderer } : {})
			});
			try {
				const dataUrl = await rasterizer.rasterize(doc, scene.id, nodeId, localMs, box, opts.scale ?? 1);
				const decoded = decodeDataUrl(dataUrl);
				if (!decoded) throw new Error('export.nodePng: rasterizer returned no PNG');
				return new Blob([new Uint8Array(decoded.bytes)], { type: decoded.mime || 'image/png' });
			} finally {
				rasterizer.destroy();
			}
		},
		pdfAvailable: options.pdf !== undefined,
		async pdf(opts = {}) {
			assertAlive();
			const unsupported = (message: string): Error => Object.assign(new Error(message), { code: 'unsupported' });
			const loader = options.pdf;
			if (!loader) throw unsupported('export.pdf: no pdf loader was passed to createEditor');
			opts.signal?.throwIfAborted();
			cancelDrag();
			const values = exportValues(opts.variables);
			const snapshot = store.get();
			// Explicit values were checked strictly by exportValues; preview values apply leniently, as on the stage.
			const document = values === null ? snapshot : resolveTemplate(snapshot, values);
			// Every page at its scene's poster time unless the caller chose times (scenes missing from a record too):
			// the playhead does not change the file. Computed on the document as drawn (the template view resolves
			// procedural placeholders, e.g. a chart's values, to their defaults).
			const drawn = values === null ? resolveTemplate(snapshot, null) : document;
			const posters = Object.fromEntries(drawn.scenes.map((scene) => [scene.id, scenePosterMs(drawn, scene.id)]));
			const atMs = typeof opts.atMs === 'number' ? opts.atMs : { ...posters, ...opts.atMs };
			// The export's own signal: aborted by the caller's signal or by destroy().
			const controller = new AbortController();
			const abort = (reason: unknown): void => controller.abort(reason);
			const onCallerAbort = (): void => abort(opts.signal?.reason);
			opts.signal?.addEventListener('abort', onCallerAbort, { once: true });
			videoExportAborts.add(abort);
			let rasterizer: NodeRasterizer | undefined;
			try {
				let module: PdfModule;
				try {
					module = await loader();
				} catch (error) {
					throw unsupported(`export.pdf: the exporter could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
				}
				if (!module || typeof module.toPDFDetailed !== 'function' || typeof module.documentOutlineMeasurer !== 'function') throw unsupported('export.pdf: the module has no toPDFDetailed / documentOutlineMeasurer');
				assertAlive();
				const loadAsset = (asset: AssetRef): Promise<Uint8Array> => assets.loadBytes(asset);
				// Glyph outlines from the document's font files, placed by the stage's layout (D7).
				const fonts = await module.documentOutlineMeasurer(document, { loadAsset, layout: measurer });
				const media = documentHasVideo(document) ? await ensureMedia() : undefined;
				// 3D nodes rasterise through a bridge of the rasterizer's own (CF-308).
				const model3d = documentHasModel3d(document) ? await loadModel3d() : undefined;
				assertAlive();
				controller.signal.throwIfAborted();
				const result = await module.toPDFDetailed(document, {
					...(opts.sceneIds ? { sceneIds: opts.sceneIds } : {}),
					...(opts.dpi !== undefined ? { dpi: opts.dpi } : {}),
					atMs,
					measurer: fonts.measurer,
					loadAsset,
					title: document.title,
					signal: controller.signal,
					...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
					rasterize: (nodeId, request) => {
						// One rasterizer at the export's dpi (dpi / 96); each node at its own scale on the page on top.
						const scale = request.scale !== undefined && Number.isFinite(request.scale) && request.scale > 0 ? request.scale : 1;
						rasterizer ??= createNodeRasterizer({
							assets,
							measurer,
							renderer: factory,
							resolution: request.pixelRatio / scale,
							...(options.fonts ? { fonts: options.fonts } : {}),
							// Video nodes rasterise their frame-exact decode at `localMs`.
							...(media ? { video: (internal: Renderer) => media.createMediaPipeline({ renderer: internal, assets, mode: 'exact' }) } : {}),
							...(model3d ? { model3d: () => model3d.module.createModel3dBridge({ three: model3d.three }) } : {})
						});
						return rasterizer.rasterize(document, request.sceneId, nodeId, request.localMs, request.box, scale);
					}
				});
				assertAlive();
				const bytes = result.bytes;
				const blob = new Blob([bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes)], { type: 'application/pdf' });
				return { blob, pages: result.pages, warnings: result.warnings, skippedFonts: fonts.skipped };
			} catch (error) {
				// Aborted (by the caller or destroy()) before the exporter saw it: report it as the exporter does.
				if (controller.signal.aborted && !(error && typeof error === 'object' && 'code' in error && (error as { code: unknown }).code === 'aborted')) {
					throw Object.assign(new Error('the PDF export was aborted', { cause: controller.signal.reason }), { code: 'aborted' });
				}
				throw error;
			} finally {
				rasterizer?.destroy();
				opts.signal?.removeEventListener('abort', onCallerAbort);
				videoExportAborts.delete(abort);
			}
		},
		svgAvailable: options.svgExporter !== undefined,
		async svg(opts = {}) {
			assertAlive();
			const svgExporter = options.svgExporter;
			if (!svgExporter) throw new Error('export.svg: no svgExporter was passed to createEditor');
			cancelDrag();
			const sceneId = opts.sceneId ?? activeSceneId;
			const latest = store.get();
			requireSceneIndex(latest, sceneId);
			const values = exportValues(opts.variables);
			// Explicit values were checked strictly by exportValues; preview values draw leniently, as on the stage.
			const document = values === null ? latest : resolveTemplate(latest, values);
			const localMs = sceneId === activeSceneId ? sceneLocalMs : 0;
			const controller = new AbortController();
			const abort = (reason: unknown): void => controller.abort(reason);
			videoExportAborts.add(abort);
			let rasterizer: NodeRasterizer | undefined;
			try {
				const media = documentHasVideo(document) ? await ensureMedia() : undefined;
				assertAlive();
				controller.signal.throwIfAborted();
				// 3D nodes rasterise through a bridge of the rasterizer's own (CF-308).
				const model3d = documentHasModel3d(document) ? await loadModel3d() : undefined;
				assertAlive();
				controller.signal.throwIfAborted();
				const output = await svgExporter({
					document,
					sceneId,
					localMs,
					camera: true,
					measurer,
					loadAsset: (asset) => assets.loadBytes(asset),
					rasterize: (nodeId, request) => {
						assertAlive();
						controller.signal.throwIfAborted();
						rasterizer ??= createNodeRasterizer({
							assets,
							measurer,
							renderer: factory,
							...(options.fonts ? { fonts: options.fonts } : {}),
							// Video nodes rasterise their frame-exact decode at `localMs`.
							...(media ? { video: (internal: Renderer) => media.createMediaPipeline({ renderer: internal, assets, mode: 'exact' }) } : {}),
							...(model3d ? { model3d: () => model3d.module.createModel3dBridge({ three: model3d.three }) } : {})
						});
						return rasterizer.rasterize(document, request.sceneId, nodeId, request.localMs, request.box);
					}
				});
				assertAlive();
				controller.signal.throwIfAborted();
				return output;
			} finally {
				rasterizer?.destroy();
				videoExportAborts.delete(abort);
			}
		},
		json: (variables) => JSON.stringify(variables === undefined ? store.get() : applyTemplateVariables(store.get(), { ...variables }), null, 2),
		videoAvailable: options.media !== false,
		hyperframesAvailable: options.hyperframes !== false,
		async hyperframes(opts = {}) {
			assertAlive();
			opts.signal?.throwIfAborted();
			cancelDrag();
			const values = exportValues(opts.variables);
			const snapshot = store.get();
			// Explicit values were checked strictly by exportValues; preview values apply leniently, as on the stage.
			const document = values === null ? snapshot : resolveTemplate(snapshot, values);
			const requested = opts.mode ?? 'frame-source';
			// 'gsap' is the deprecated name of 'editable'.
			const mode = requested === 'gsap' ? 'editable' : requested;
			if (mode !== 'frame-source' && mode !== 'editable') throw Object.assign(new Error(`export.hyperframes: unknown mode ${JSON.stringify(requested)}`), { code: 'invalid' });
			// The export's own signal: aborted by the caller's signal or by destroy() (the raster phase of mode 2 can be long).
			const controller = new AbortController();
			const abort = (reason: unknown): void => controller.abort(reason);
			const onCallerAbort = (): void => abort(opts.signal?.reason);
			opts.signal?.addEventListener('abort', onCallerAbort, { once: true });
			videoExportAborts.add(abort);
			try {
				const module = await hyperframesModule();
				assertAlive();
				const report = opts.onProgress;
				// The exporter counts the files it reads (used fonts only, inline data: sources included), so loaded ends at total.
				let loaded = 0;
				let total = 0;
				const common = {
					assets,
					...(opts.onWarning ? { onWarning: opts.onWarning } : {}),
					...(opts.fps !== undefined ? { fps: opts.fps } : {}),
					...(opts.fonts !== undefined ? { fonts: opts.fonts } : {}),
					signal: controller.signal
				};
				let project: Map<string, string | Uint8Array>;
				if (mode === 'frame-source') {
					project = await module.exportFrameSourceProject(document, {
						...common,
						onProgress(progress) {
							loaded = progress.loaded;
							total = progress.total;
							report?.({ phase: 'assets', loaded, total });
						}
					});
				} else {
					const exportEditable = module.exportEditableProject ?? module.exportGsapProject;
					if (typeof exportEditable !== 'function') throw Object.assign(new Error('export.hyperframes: the module has no exportEditableProject'), { code: 'unsupported' });
					// Unsupported nodes are drawn by a node rasterizer of the editor's own (video frames and 3D models included).
					const media = documentHasVideo(document) ? await ensureMedia() : undefined;
					const model3d = documentHasModel3d(document) ? await loadModel3d() : undefined;
					assertAlive();
					let rasterizer: NodeRasterizer | undefined;
					try {
						project = await exportEditable(document, {
							...common,
							measurer,
							onProgress(progress) {
								loaded = progress.loaded;
								total = progress.total;
								report?.({ phase: progress.phase, loaded, total });
							},
							rasterize: async (request) => {
								rasterizer ??= createNodeRasterizer({
									assets,
									measurer,
									renderer: factory,
									resolution: 1,
									...(options.fonts ? { fonts: options.fonts } : {}),
									...(media ? { video: (internal: Renderer) => media.createMediaPipeline({ renderer: internal, assets, mode: 'exact' }) } : {}),
									...(model3d ? { model3d: () => model3d.module.createModel3dBridge({ three: model3d.three }) } : {})
								});
								controller.signal.throwIfAborted();
								// The editor's own document (same ids as request.doc): its asset sources are the ones the loader and the stage's font registrations know.
								const { doc: rasterDoc, nodeId } = request.mask ? maskedRasterDocument(document, request.sceneId, request.nodeId, request.mask) : { doc: document, nodeId: request.nodeId };
								const url = await rasterizer.rasterize(rasterDoc, request.sceneId, nodeId, request.localMs, request.box);
								const decoded = decodeDataUrl(url);
								if (!decoded) throw new Error('the node rasterizer returned no PNG');
								return decoded.bytes;
							}
						});
					} finally {
						rasterizer?.destroy();
					}
				}
				assertAlive();
				controller.signal.throwIfAborted();
				report?.({ phase: 'zip', loaded, total });
				const zip = module.toZip(project);
				report?.({ phase: 'done', loaded, total });
				return new Blob([zip.buffer instanceof ArrayBuffer ? (zip as Uint8Array<ArrayBuffer>) : new Uint8Array(zip)], { type: 'application/zip' });
			} catch (error) {
				// Aborted (by the caller or destroy()) before the exporter saw it: report it as the exporter does.
				if (controller.signal.aborted && !(error && typeof error === 'object' && 'code' in error && (error as { code: unknown }).code === 'aborted')) {
					throw Object.assign(new Error('the HyperFrames export was aborted', { cause: controller.signal.reason }), { code: 'aborted' });
				}
				throw error;
			} finally {
				opts.signal?.removeEventListener('abort', onCallerAbort);
				videoExportAborts.delete(abort);
			}
		},
		async planHyperframes(opts = {}) {
			assertAlive();
			const values = exportValues(opts.variables);
			const snapshot = store.get();
			const document = values === null ? snapshot : resolveTemplate(snapshot, values);
			const module = await hyperframesModule();
			assertAlive();
			const plan = module.planEditableExport ?? module.planGsapExport;
			if (typeof plan !== 'function') throw Object.assign(new Error('export.planHyperframes: the module has no planEditableExport'), { code: 'unsupported' });
			return plan(document);
		},
		async canVideo(format, opts = {}) {
			assertAlive();
			const module = await exportModule();
			const current = store.get();
			return (module.canExport as NonNullable<MediaModule['canExport']>)(format, {
				width: opts.width ?? current.width,
				height: opts.height ?? current.height,
				fps: opts.fps ?? current.fps,
				audio: opts.audio ?? resolveAudioSchedule(current).length > 0
			});
		},
		async planVideo(opts) {
			assertAlive();
			const module = await exportModule();
			if (!module.planExport) throw Object.assign(new Error('export.planVideo: the media module has no planExport'), { code: 'unsupported' });
			return module.planExport(store.get(), opts);
		},
		async video(opts) {
			assertAlive();
			if (videoExports > 0) throw Object.assign(new Error('export.video: another video export is running'), { code: 'busy' });
			opts.signal?.throwIfAborted();
			// The export draws the committed document of this moment: end a drag and inline editing first.
			cancelDrag();
			const values = exportValues(opts.variables);
			const snapshotDoc = store.get();
			videoExports++;
			batch(() => {
				if (clock.playing) {
					clock.pause();
					requestRender();
				}
				changed();
			});
			syncAudio();
			let exportRenderer: Renderer | undefined;
			let exportModel3d: Model3dBridgeApi | undefined;
			// The export's own signal: aborted by the caller's signal or by destroy().
			const controller = new AbortController();
			const abort = (reason: unknown): void => controller.abort(reason);
			const onCallerAbort = (): void => abort(opts.signal?.reason);
			opts.signal?.addEventListener('abort', onCallerAbort, { once: true });
			videoExportAborts.add(abort);
			try {
				const module = await exportModule();
				controller.signal.throwIfAborted();
				const { variables: _variables, signal: _signal, ...rest } = opts;
				// Refuse bad options and sizes over the limits before allocating a renderer of that size.
				const plan = module.planExport?.(snapshotDoc, { ...rest, streaming: rest.target !== undefined });
				const width = plan?.width ?? Math.max(2, Math.floor(opts.width ?? snapshotDoc.width));
				const height = plan?.height ?? Math.max(2, Math.floor(opts.height ?? snapshotDoc.height));
				// 3D nodes draw through a bridge of the export's own: frames depend only on node and time (CF-308).
				exportModel3d = await exportBridge(snapshotDoc);
				controller.signal.throwIfAborted();
				exportRenderer = await factory({
					width: width - (width % 2),
					height: height - (height % 2),
					resolution: 1,
					assets,
					measurer,
					...(options.fonts ? { fonts: options.fonts } : {}),
					...(exportModel3d ? { model3d: exportModel3d } : {})
				});
				controller.signal.throwIfAborted();
				exportRenderer.setDocument(snapshotDoc);
				if (values !== null) exportRenderer.setTemplateValues(values);
				return await (module.exportVideo as NonNullable<MediaModule['exportVideo']>)(snapshotDoc, {
					...rest,
					renderer: exportRenderer,
					assets,
					signal: controller.signal,
					// Held in manual mode (paused, play() a no-op) for the duration, restored afterwards.
					clock
				});
			} catch (error) {
				// The export never started (or the module threw before it touched the target): still discard the target.
				if (opts.target && !opts.target.locked) await opts.target.abort(error).catch(() => undefined);
				throw error;
			} finally {
				opts.signal?.removeEventListener('abort', onCallerAbort);
				videoExportAborts.delete(abort);
				exportRenderer?.destroy();
				exportModel3d?.destroy();
				videoExports--;
				if (!destroyed) {
					changed();
					syncAudio();
				}
			}
		}
	};

	/** The HyperFrames exporter module, or a rejection with code `unsupported`. */
	async function hyperframesModule(): Promise<HyperFramesModule> {
		const unsupported = (message: string): Error => Object.assign(new Error(message), { code: 'unsupported' });
		if (options.hyperframes === false) throw unsupported('export.hyperframes: the HyperFrames export is off (EditorOptions.hyperframes is false)');
		let module: HyperFramesModule;
		try {
			module = await (options.hyperframes ?? loadHyperFramesModule)();
		} catch (error) {
			throw unsupported(`export.hyperframes: the exporter could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (!module || typeof module.exportFrameSourceProject !== 'function' || typeof module.toZip !== 'function') throw unsupported('export.hyperframes: the module has no exportFrameSourceProject');
		return module;
	}

	/** The media module with its export functions, or a rejection with code `unsupported`. */
	async function exportModule(): Promise<MediaModule> {
		const unsupported = (message: string): Error => Object.assign(new Error(message), { code: 'unsupported' });
		if (options.media === false) throw unsupported('export.video: media support is off (EditorOptions.media is false)');
		let module: MediaModule | undefined;
		try {
			module = await (mediaLoad ?? (options.media ?? loadMediaModule)());
		} catch (error) {
			throw unsupported(`export.video: the media module could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (!module || !module.exportVideo || !module.canExport) throw unsupported('export.video: the media module has no exportVideo');
		return module;
	}

	// ---------------------------------------------------------------------
	// Timeline (CF-306)

	/** The active scene as the store sees it now (the store may be ahead of `doc` inside a listener). */
	function timelineScene(): { latest: CFDocument; sceneId: string; scene: Scene; localMs: number } {
		const latest = store.get();
		const sceneId = pendingSelectId ?? activeSceneId;
		const scene = latest.scenes[requireSceneIndex(latest, sceneId)] as Scene;
		const localMs = sceneId === activeSceneId ? sceneLocalMs : 0;
		return { latest, sceneId, scene, localMs };
	}

	function applyTimelineEdits(edits: readonly NodePropsEdit[], label: string, target?: string): void {
		if (edits.length === 0) return;
		coreSetNodesProps(store, edits, target === undefined ? { label } : { label, target });
	}

	function seekLocal(localMs: number): void {
		assertAlive();
		if (!Number.isFinite(localMs)) throw new RangeError(`seekLocal: time must be a finite number of ms, got ${localMs}`);
		const index = activeSceneIndex;
		seek(sceneStartMs(doc, index) + clampLocal(index, localMs));
	}

	const CLIP_DRAG_LABELS: Readonly<Record<ClipEdge, string>> = { move: 'timeline-move-clip', start: 'timeline-trim-clip-start', end: 'timeline-trim-clip-end' };

	function beginTimelineDrag(spec: TimelineDragSpec): TimelineDrag {
		assertAlive();
		cancelDrag();
		const { latest: start, sceneId, localMs } = timelineScene();
		const sceneOffset = timelineSceneStart(start, sceneId);
		let label: string;
		let targets: number[];
		if (spec.kind === 'clip') {
			// Validates the node (exists, unlocked) before the gesture starts.
			planClipWindow(start, sceneId, spec.nodeId, spec.edge, 0);
			label = CLIP_DRAG_LABELS[spec.edge];
			targets = timelineSnapTargets(start, sceneId, localMs, { clipsOf: [spec.nodeId] });
		} else if (spec.kind === 'keyframes') {
			label = 'timeline-move-keyframes';
			targets = timelineSnapTargets(start, sceneId, localMs, { keyframesOf: [...new Set(spec.refs.map((ref) => propertyRowId(ref.nodeId, ref.property)))] });
		} else {
			planAudioClipMove(start, spec.trackId, spec.index, 0);
			label = 'timeline-move-audio-clip';
			// Document time: the scene's targets shifted by its start, plus the other clips' edges.
			targets = timelineSnapTargets(start, sceneId, localMs).map((ms) => ms + sceneOffset);
			for (const track of start.audioTracks) {
				for (const [index, clip] of track.clips.entries()) {
					if (track.id === spec.trackId && index === spec.index) continue;
					targets.push(clip.startMs, clip.startMs + clip.durationMs);
				}
			}
		}
		const gesture = store.beginGesture(label);
		timelineGesture = gesture;
		/** Top-level node keys the drag has written (restored from `start` when a later update changes nothing). */
		const touched = new Map<string, Set<string>>();
		/**
		 * Where each node of `start` lives, indexed once per drag (an update over hundreds of nodes
		 * must not walk the document per node). Nodes keep their paths during the drag: an edit
		 * elsewhere cancels it.
		 */
		let startIndex: Map<string, NodeLocation> | null = null;
		const locate = (id: string): NodeLocation | undefined => {
			if (startIndex === null) {
				startIndex = new Map();
				for (const location of iterateNodes(start)) if (!startIndex.has(location.node.id)) startIndex.set(location.node.id, location);
			}
			return startIndex.get(id);
		};
		const write = (edits: readonly NodePropsEdit[]): void => {
			const byId = new Map<string, NodePropsEdit>();
			for (const edit of edits) {
				byId.set(edit.id, edit);
				let keys = touched.get(edit.id);
				if (!keys) touched.set(edit.id, (keys = new Set()));
				for (const key of Object.keys(edit.patch)) keys.add(key);
			}
			const restore: NodePropsEdit[] = [];
			for (const [id, keys] of touched) {
				const own = byId.get(id);
				const original = locate(id)?.node as unknown as Record<string, unknown> | undefined;
				if (!original) continue;
				const patch: Record<string, unknown> = {};
				for (const key of keys) if (!own || !(key in own.patch)) patch[key] = original[key];
				if (Object.keys(patch).length > 0) restore.push({ id, patch });
			}
			const all = [...restore, ...edits];
			// Validated like setNodesProps (throws CommandError), then written value by value, so a value
			// dragged back to where it started leaves no patch in the gesture's single history entry.
			if (planNodesProps(store.get(), all) === null) return;
			gesture.update((draft) => {
				for (const edit of all) {
					const location = locate(edit.id);
					if (!location) continue;
					let target: unknown = draft;
					for (const step of location.path) target = (target as Record<string | number, unknown>)[step];
					if (target) mergeNodeValues(target as Record<string, unknown>, edit.patch);
				}
			});
		};
		let last: TimelineDragResult = { deltaMs: 0, snappedTo: null };
		const drag: TimelineDrag = {
			get active() {
				return gesture.active;
			},
			update(deltaMs, opts = {}) {
				if (!gesture.active || destroyed) return last;
				const snap = opts.snap;
				if (spec.kind === 'clip') {
					const plan = planClipWindow(start, sceneId, spec.nodeId, spec.edge, deltaMs, { snap, targets });
					write(plan.edits);
					const base = findNode(start, spec.nodeId)?.node.clip;
					const from = spec.edge === 'end' ? (base ? base.startMs + base.durationMs : start.scenes.find((item) => item.id === sceneId)!.durationMs) : (base?.startMs ?? 0);
					const to = spec.edge === 'end' ? plan.clip.startMs + plan.clip.durationMs : plan.clip.startMs;
					last = { deltaMs: to - from, snappedTo: plan.snappedTo, clip: plan.clip };
				} else if (spec.kind === 'keyframes') {
					const plan = planKeyframeMove(start, sceneId, spec.refs, deltaMs, { snap, targets, ...(spec.anchor ? { anchor: spec.anchor } : {}) });
					write(plan.edits);
					last = { deltaMs: plan.deltaMs, snappedTo: plan.snappedTo, refs: plan.refs };
				} else {
					const plan = planAudioClipMove(start, spec.trackId, spec.index, deltaMs, { snap, targets });
					const trackIndex = start.audioTracks.findIndex((track) => track.id === spec.trackId);
					const original = start.audioTracks[trackIndex]!.clips[spec.index]!.startMs;
					if ((store.get().audioTracks[trackIndex]?.clips[spec.index]?.startMs ?? original) !== plan.startMs) {
						gesture.update((draft) => {
							(draft as unknown as CFDocument).audioTracks[trackIndex]!.clips[spec.index]!.startMs = plan.startMs;
						});
					}
					last = { deltaMs: plan.startMs - original, snappedTo: plan.snappedTo, startMs: plan.startMs };
				}
				return last;
			},
			commit() {
				if (!gesture.active) return null;
				if (timelineGesture === gesture) timelineGesture = null;
				const entry = gesture.commit();
				if (entry && !destroyed) {
					changed();
					emit('commit', store.get(), entry);
				}
				return entry;
			},
			cancel() {
				if (timelineGesture === gesture) timelineGesture = null;
				gesture.cancel();
			}
		};
		return drag;
	}

	/**
	 * Coalescing of keyboard nudges: a nudge continues the previous one (same store target, so quick
	 * repeats merge into one undo step) only when it moves exactly the keyframes the previous nudge
	 * left (times change with every nudge); another selection starts a new target.
	 */
	let lastNudge: { readonly target: string; readonly keys: string } | null = null;
	let nudgeSequence = 0;
	const nudgeKeys = (refs: readonly KeyframeRef[]): string => refs.map(keyframeKey).sort().join('\u0001');
	function nudgeTarget(refs: readonly KeyframeRef[]): string {
		const keys = nudgeKeys(refs);
		return lastNudge !== null && lastNudge.keys === keys ? lastNudge.target : `timeline-nudge:${++nudgeSequence}`;
	}

	const timeline: EditorTimeline = {
		beginDrag: beginTimelineDrag,
		setClipWindow(nodeId, clip) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId } = timelineScene();
			applyTimelineEdits(planSetClipWindow(latest, sceneId, nodeId, clip), clip === null ? 'timeline-clear-clip' : 'timeline-set-clip');
		},
		nudgeClip(nodeId, edge, frames) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId, scene } = timelineScene();
			const node = findNode(latest, nodeId)?.node;
			const clip = node?.clip;
			const at = edge === 'end' ? (clip ? clip.startMs + clip.durationMs : scene.durationMs) : (clip?.startMs ?? 0);
			const plan = planClipWindow(latest, sceneId, nodeId, edge, frameStepMs(at, Math.round(frames), latest.fps));
			applyTimelineEdits(plan.edits, 'timeline-nudge-clip', `timeline-clip:${nodeId}:${edge}`);
			return plan.clip;
		},
		nudgeAudioClip(trackId, index, frames) {
			assertAlive();
			cancelDrag();
			const latest = store.get();
			const trackIndex = latest.audioTracks.findIndex((track) => track.id === trackId);
			const clip = latest.audioTracks[trackIndex]?.clips[index];
			const plan = planAudioClipMove(latest, trackId, index, clip ? frameStepMs(clip.startMs, Math.round(frames), latest.fps) : 0);
			if (clip && plan.startMs !== clip.startMs) {
				store.transact(
					'timeline-nudge-audio-clip',
					(draft) => {
						(draft as unknown as CFDocument).audioTracks[trackIndex]!.clips[index]!.startMs = plan.startMs;
					},
					{ target: `timeline-audio:${trackId}:${index}` }
				);
			}
			return plan.startMs;
		},
		clipToPlayhead(nodeId, edge) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId, scene, localMs } = timelineScene();
			const node = findNode(latest, nodeId)?.node;
			const clip = node?.clip;
			const at = edge === 'end' ? (clip ? clip.startMs + clip.durationMs : scene.durationMs) : (clip?.startMs ?? 0);
			const plan = planClipWindow(latest, sceneId, nodeId, edge, Math.round(localMs) - at);
			applyTimelineEdits(plan.edits, 'timeline-set-clip');
			return plan.clip;
		},
		addKeyframe(nodeId, property) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId, localMs } = timelineScene();
			const plan = planAddKeyframe(latest, sceneId, nodeId, property, localMs);
			applyTimelineEdits(plan.edits, 'timeline-add-keyframe');
			return plan.ref;
		},
		toggleKeyframe(nodeIds, property) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId, localMs } = timelineScene();
			const locked = lockedNodeIds(latest);
			const ids = [...new Set(nodeIds)].filter((id) => {
				const node = findNode(latest, id)?.node;
				return node !== undefined && !locked.has(id) && animatableOf(node, property) !== undefined;
			});
			if (ids.length === 0) return null;
			const at = playheadKeyframes(latest, sceneId, ids, localMs, property);
			if (at.length === ids.length) {
				applyTimelineEdits(planKeyframeDelete(latest, sceneId, at, localMs), 'timeline-remove-keyframe');
				return 'removed';
			}
			const edits: NodePropsEdit[] = [];
			for (const id of ids) edits.push(...planAddKeyframe(latest, sceneId, id, property, localMs).edits);
			applyTimelineEdits(edits, 'timeline-add-keyframe');
			return 'added';
		},
		deleteKeyframes(refs) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId, localMs } = timelineScene();
			const edits = planKeyframeDelete(latest, sceneId, refs, localMs);
			applyTimelineEdits(edits, 'timeline-delete-keyframes');
			return edits.length;
		},
		moveKeyframes(refs, deltaMs) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId } = timelineScene();
			const plan = planKeyframeMove(latest, sceneId, refs, deltaMs);
			applyTimelineEdits(plan.edits, 'timeline-move-keyframes');
			return plan;
		},
		nudgeKeyframes(refs, frames) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId } = timelineScene();
			const first = refs[0];
			if (!first) return { deltaMs: 0, refs: [], edits: [], snappedTo: null };
			const plan = planKeyframeMove(latest, sceneId, refs, frameStepMs(first.atMs, Math.round(frames), latest.fps));
			const target = nudgeTarget(refs);
			applyTimelineEdits(plan.edits, 'timeline-nudge-keyframes', target);
			lastNudge = { target, keys: nudgeKeys(plan.refs) };
			return plan;
		},
		moveKeyframesToEdge(refs, edge) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId, scene } = timelineScene();
			if (refs.length === 0) return { deltaMs: 0, refs: [], edits: [], snappedTo: null };
			const times = refs.map((ref) => ref.atMs);
			const delta = edge === 'start' ? -Math.min(...times) : lastPlayheadMs(latest, scene.id) - Math.max(...times);
			const plan = planKeyframeMove(latest, sceneId, refs, delta);
			applyTimelineEdits(plan.edits, 'timeline-move-keyframes');
			return plan;
		},
		setEasing(refs, easing) {
			assertAlive();
			cancelDrag();
			const { latest, sceneId } = timelineScene();
			applyTimelineEdits(planKeyframeEasing(latest, sceneId, refs, easing), 'timeline-easing');
		},
		copyKeyframes(refs) {
			assertAlive();
			const copied = copyTimelineKeyframes(store.get(), refs);
			if (copied) keyframeClipboard = copied;
			return copied?.items.length ?? 0;
		},
		get clipboard() {
			return keyframeClipboard;
		},
		pasteKeyframes(nodeId, property) {
			assertAlive();
			if (!keyframeClipboard) throw new CommandError('invalid', 'the keyframe clipboard is empty');
			cancelDrag();
			const { latest, sceneId, localMs } = timelineScene();
			const plan = planKeyframePaste(latest, sceneId, keyframeClipboard, nodeId, localMs, property);
			applyTimelineEdits(plan.edits, 'timeline-paste-keyframes');
			return plan;
		},
		seekKeyframe(direction, nodeIds, property) {
			assertAlive();
			const time = adjacentKeyframeTime(doc, activeSceneId, nodeIds, sceneLocalMs, direction, property);
			if (time === null) return null;
			seekLocal(time);
			return time;
		},
		seekLocal,
		keyframesAtPlayhead(nodeIds, property) {
			return playheadKeyframes(doc, activeSceneId, nodeIds, sceneLocalMs, property);
		}
	};


	// ---------------------------------------------------------------------
	// Virtual camera (CF-309)

	/** The active scene as the store sees it now, with the playhead clamped to where keyframes may go. */
	function cameraScene(): { latest: CFDocument; sceneId: string; scene: Scene; atMs: number; localMs: number } {
		const { latest, sceneId, scene, localMs } = timelineScene();
		const atMs = Math.min(Math.max(0, Math.round(localMs)), lastPlayheadMs(latest, sceneId));
		return { latest, sceneId, scene, atMs, localMs };
	}

	/**
	 * Write a camera value (validated by core) unless it is the stored one. Without a `target` the write is its own
	 * undo step (enable, disable, reset, presets, keyframe add/delete, like CF-306's timeline ops); only nudges and
	 * repeated `setRect` of the same keyframe pass one, so quick repeats coalesce.
	 */
	function writeCamera(sceneId: string, scene: Scene, value: Animatable<NormRect> | null, label: string, target?: string): void {
		const current = scene.camera?.rect;
		if (value === null ? current === undefined : current !== undefined && JSON.stringify(current) === JSON.stringify(value)) return;
		coreSetCamera(store, sceneId, value, { label, target });
	}

	/** Quick keyboard nudges of one scene's camera coalesce into one undo step (store rule: same label and target within 500 ms, nothing in between). */
	const nudgeTargetOf = (sceneId: string): string => `camera-nudge:${sceneId}`;

	function setCameraRectAt(rect: NormRect, label: string, target?: string): NormRect {
		const { sceneId, scene, atMs } = cameraScene();
		writeCamera(sceneId, scene, cameraValueWithRect(scene, atMs, rect), label, target);
		return rect;
	}

	function beginCameraDrag(handle: CameraHandle): CameraDrag {
		assertAlive();
		cancelDrag();
		const { latest: start, sceneId, scene, atMs, localMs } = cameraScene();
		const sceneIndex = start.scenes.indexOf(scene);
		const startRect = sceneCameraRect(scene, localMs);
		const gesture = store.beginGesture(handle === 'move' ? 'camera-move' : 'camera-resize', { target: `camera:${sceneId}` });
		timelineGesture = gesture;
		let last = startRect;
		const drag: CameraDrag = {
			get active() {
				return gesture.active;
			},
			update(dx, dy, opts = {}) {
				if (!gesture.active || destroyed) return last;
				let rect = planCameraDrag(startRect, handle, dx, dy, { keepAspect: opts.keepAspect ?? true, fromCentre: opts.fromCentre ?? false });
				if (handle === 'move' && opts.snap) rect = snapCameraCentre(rect, opts.snap.x, opts.snap.y).rect;
				last = rect;
				// Planned from the start document, so dragging back to the start records nothing.
				gesture.update((draft) => {
					const target = (draft as unknown as CFDocument).scenes[sceneIndex] as Scene;
					target.camera = { rect: cameraValueWithRect(scene, atMs, rect) };
				});
				return rect;
			},
			commit() {
				if (!gesture.active) return null;
				if (timelineGesture === gesture) timelineGesture = null;
				// A frame dropped where it started records nothing (the document returns to the start one).
				if (sameCameraRect(last, startRect) && scene.camera) {
					gesture.cancel();
					return null;
				}
				const entry = gesture.commit();
				if (entry && !destroyed) {
					changed();
					emit('commit', store.get(), entry);
				}
				return entry;
			},
			cancel() {
				if (timelineGesture === gesture) timelineGesture = null;
				gesture.cancel();
			}
		};
		return drag;
	}

	function storyboardPreset(): CameraPreset | null {
		const scene = doc.scenes[activeSceneIndex] as Scene;
		return cameraPresetForMove(scene.storyboard?.cameraMove);
	}

	function applyCameraPreset(preset: CameraPreset, easing?: Easing): void {
		assertAlive();
		cancelDrag();
		const { latest, sceneId, scene } = cameraScene();
		const keyframes = cameraPresetKeyframes(preset, Math.max(1, lastPlayheadMs(latest, sceneId)), easing === undefined ? {} : { easing });
		writeCamera(sceneId, scene, { keyframes }, 'camera-preset');
	}

	const camera: EditorCamera = {
		get enabled() {
			return (doc.scenes[activeSceneIndex] as Scene).camera !== undefined;
		},
		get animated() {
			return cameraKeyframes(doc.scenes[activeSceneIndex] as Scene).length > 0;
		},
		rect: () => sceneCameraRect(doc.scenes[activeSceneIndex] as Scene, sceneLocalMs),
		keyframes: () => cameraKeyframes(doc.scenes[activeSceneIndex] as Scene),
		enable(rect) {
			assertAlive();
			cancelDrag();
			const { sceneId, scene } = cameraScene();
			if (scene.camera) return;
			writeCamera(sceneId, scene, rect ? clampCameraRect(rect) : { ...FULL_NORM_RECT }, 'camera-enable');
		},
		disable() {
			assertAlive();
			cancelDrag();
			const { sceneId, scene } = cameraScene();
			writeCamera(sceneId, scene, null, 'camera-disable');
		},
		reset() {
			assertAlive();
			cancelDrag();
			const { sceneId, scene } = cameraScene();
			writeCamera(sceneId, scene, { ...FULL_NORM_RECT }, 'camera-reset');
		},
		setRect(rect, opts = {}) {
			assertAlive();
			cancelDrag();
			const { sceneId, scene, atMs } = cameraScene();
			// Repeats on the same value (the static rect, or one keyframe) coalesce; a keyframe at another time is a new step.
			const slot = cameraKeyframes(scene).length > 0 ? `@${atMs}` : '';
			return setCameraRectAt(clampCameraRect(rect, { keepAspect: opts.keepAspect ?? false }), 'camera-set-rect', `camera-rect:${sceneId}${slot}`);
		},
		nudge(dx, dy) {
			assertAlive();
			cancelDrag();
			const { sceneId, scene, localMs } = cameraScene();
			const current = sceneCameraRect(scene, localMs);
			const next = planCameraDrag(current, 'move', dx, dy);
			if (!scene.camera || !sameCameraRect(next, current)) setCameraRectAt(next, 'camera-nudge', nudgeTargetOf(sceneId));
			return next;
		},
		resizeBy(delta) {
			assertAlive();
			cancelDrag();
			const { sceneId, scene, localMs } = cameraScene();
			const current = sceneCameraRect(scene, localMs);
			// Around the centre, aspect kept, then moved back inside the scene when it grew past an edge.
			const w = Math.min(1, Math.max(MIN_CAMERA_SIZE, current.w + (Number.isFinite(delta) ? delta : 0)));
			const h = Math.min(1, Math.max(MIN_CAMERA_SIZE, (current.h * w) / current.w));
			const width = (h * current.w) / current.h;
			const next = clampCameraRect({ x: current.x + current.w / 2 - width / 2, y: current.y + current.h / 2 - h / 2, w: width, h });
			if (!scene.camera || !sameCameraRect(next, current)) setCameraRectAt(next, 'camera-nudge', nudgeTargetOf(sceneId));
			return next;
		},
		beginDrag: beginCameraDrag,
		keyframeAtPlayhead() {
			const { scene, atMs } = cameraScene();
			return cameraKeyframeAt(scene, atMs);
		},
		toggleKeyframe() {
			assertAlive();
			cancelDrag();
			const { sceneId, scene, atMs, localMs } = cameraScene();
			if (cameraKeyframeAt(scene, atMs)) {
				coreRemoveCameraKeyframe(store, sceneId, atMs, { label: 'camera-remove-keyframe', target: undefined });
				return 'removed';
			}
			const rect = sceneCameraRect(scene, localMs);
			const frames = cameraKeyframes(scene);
			const value: Animatable<NormRect> = frames.length > 0 ? cameraValueWithRect(scene, atMs, rect) : { keyframes: [{ atMs, value: rect }] };
			writeCamera(sceneId, scene, value, 'camera-add-keyframe');
			return 'added';
		},
		deleteKeyframes(times) {
			assertAlive();
			cancelDrag();
			const { sceneId, scene, localMs } = cameraScene();
			const frames = cameraKeyframes(scene);
			const wanted = new Set(times);
			const remaining = frames.filter((frame) => !wanted.has(frame.atMs));
			const removed = frames.length - remaining.length;
			if (removed === 0) return 0;
			const value: Animatable<NormRect> = remaining.length <= 1 ? { ...(remaining[0]?.value ?? sceneCameraRect(scene, localMs)) } : { keyframes: remaining };
			writeCamera(sceneId, scene, value, 'camera-delete-keyframes');
			return removed;
		},
		setEasing(times, easing) {
			assertAlive();
			cancelDrag();
			const { sceneId } = cameraScene();
			coreSetCameraEasing(store, sceneId, times, easing, { label: 'camera-easing', target: undefined });
		},
		seekKeyframe(direction) {
			assertAlive();
			const time = adjacentCameraKeyframe(doc.scenes[activeSceneIndex] as Scene, sceneLocalMs, direction);
			if (time === null) return null;
			seekLocal(time);
			return time;
		},
		applyPreset(preset, opts = {}) {
			applyCameraPreset(preset, opts.easing);
		},
		applyStoryboardMove() {
			assertAlive();
			const preset = storyboardPreset();
			if (preset !== null) applyCameraPreset(preset);
			return preset;
		},
		storyboardPreset,
		get view() {
			return stageView;
		},
		setView(view) {
			assertAlive();
			if (view !== 'canvas' && view !== 'camera') throw new RangeError(`camera.setView: unknown view "${String(view)}"`);
			if (view === stageView) return;
			if (view === 'camera') cancelDrag();
			stageView = view;
			requestRender();
			changed();
		}
	};

	const parallaxApi: EditorParallax = {
		setPreviewOffset(dx: number, dy: number): void {
			assertAlive();
			renderer.setParallaxOffset(dx, dy);
			requestRender();
		},
		resetPreviewOffset(): void {
			assertAlive();
			renderer.setParallaxOffset(0, 0);
			requestRender();
		},
		getPreviewOffset(): { readonly x: number; readonly y: number } {
			assertAlive();
			return renderer.parallaxOffset();
		},
		computeAutoSwayOffset
	};

	let aiProviderInstance: EditorAiProvider | null = null;
	let aiProviderLoading: Promise<EditorAiProvider> | null = null;
	let aiInteractionId: string | null = null;
	let aiTurns: EditorAiSessionTurn[] = [];

	async function ensureAiProvider(): Promise<EditorAiProvider> {
		assertAlive();
		if (aiProviderInstance) return aiProviderInstance;
		const configured = options.ai;
		if (!configured) {
			throw Object.assign(new Error('editor.ai: no AI provider was configured on EditorOptions.ai'), { code: 'unsupported' });
		}
		if (typeof configured === 'function') {
			aiProviderLoading ??= configured().then((provider) => {
				aiProviderInstance = provider;
				aiProviderLoading = null;
				return provider;
			});
			return aiProviderLoading;
		}
		aiProviderInstance = configured;
		return configured;
	}

	function recordAiTurn(operation: string, prompt: string | undefined, interactionId: string | undefined): void {
		if (interactionId !== undefined) aiInteractionId = interactionId;
		aiTurns = [
			...aiTurns,
			{
				index: aiTurns.length,
				operation,
				...(prompt !== undefined ? { prompt } : {}),
				...(interactionId !== undefined ? { interactionId } : {})
			}
		];
	}

	async function readNodeOrSceneBytes(
		nodeId: string | undefined,
		sceneId: string | undefined
	): Promise<{ bytes: Uint8Array; mimeType: string; width: number; height: number; sceneId: string }> {
		const latest = store.get();
		if (nodeId !== undefined) {
			const found = findNode(latest, nodeId);
			if (!found) throw new CommandError('not_found', `node "${nodeId}" not found`);
			const scene = latest.scenes[found.sceneIndex] as Scene;
			const fallbackSize = sceneSize(latest, scene);
			if (found.node.type === 'image' && typeof found.node.assetId === 'string') {
				const asset = latest.assets[found.node.assetId];
				if (asset) {
					const bytes = await assets.loadBytes(asset);
					return {
						bytes,
						mimeType: asset.mime,
						width: asset.width ?? Math.round(found.node.width),
						height: asset.height ?? Math.round(found.node.height),
						sceneId: scene.id
					};
				}
			}
			const blob = await exporter.nodePng(nodeId);
			return {
				bytes: new Uint8Array(await blob.arrayBuffer()),
				mimeType: 'image/png',
				width: fallbackSize.width,
				height: fallbackSize.height,
				sceneId: scene.id
			};
		}
		const targetSceneId = sceneId ?? activeSceneId;
		const scene = latest.scenes[requireSceneIndex(latest, targetSceneId)] as Scene;
		const size = sceneSize(latest, scene);
		const blob = await exporter.png({ sceneId: targetSceneId, format: 'png' });
		return {
			bytes: new Uint8Array(await blob.arrayBuffer()),
			mimeType: 'image/png',
			width: size.width,
			height: size.height,
			sceneId: targetSceneId
		};
	}

	function firstGeneratedAsset(
		result: { readonly assets: readonly { readonly bytes: Uint8Array; readonly mimeType: string; readonly width?: number | undefined; readonly height?: number | undefined; readonly label?: string | undefined; readonly provenance?: Readonly<Record<string, unknown>> | undefined }[] },
		op: string
	) {
		const first = result.assets[0];
		if (!first) throw new Error(`editor.ai.${op}: provider returned no assets`);
		return first;
	}

	function provenanceMeta(provenance: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, unknown>> | undefined {
		return provenance ? { ai: provenance } : undefined;
	}

	const aiApi: EditorAiController = {
		available: options.ai !== undefined,
		async generate(opts: EditorAiGenerateOptions): Promise<EditorAiNodeOutcome> {
			const provider = await ensureAiProvider();
			const result = await provider.generate({
				prompt: opts.prompt,
				...(opts.model !== undefined ? { model: opts.model } : {}),
				...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.background !== undefined ? { background: opts.background } : {}),
				...(opts.mimeType !== undefined ? { mimeType: opts.mimeType } : {}),
				...(opts.thinkingLevel !== undefined ? { thinkingLevel: opts.thinkingLevel } : {}),
				...(opts.references !== undefined ? { references: opts.references } : {}),
				...(opts.palette !== undefined ? { palette: opts.palette } : {}),
				...(opts.grounding !== undefined ? { grounding: opts.grounding } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			const generated = firstGeneratedAsset(result, 'generate');
			const latest = store.get();
			const targetSceneId = opts.sceneId ?? activeSceneId;
			const size = sceneSize(latest, latest.scenes[requireSceneIndex(latest, targetSceneId)] as Scene);
			const meta = provenanceMeta(generated.provenance);
			const asset = await buildImageAssetRef(
				generated.bytes,
				generated.mimeType,
				generated.width ?? size.width,
				generated.height ?? size.height,
				opts.storage ?? 'external',
				opts.name ?? generated.label,
				meta
			);
			const inserted = insertAssetImage(asset, {
				...(opts.sceneId !== undefined ? { sceneId: opts.sceneId } : {}),
				...(opts.layerId !== undefined ? { layerId: opts.layerId } : {}),
				...(opts.name !== undefined ? { name: opts.name } : {}),
				fit: 'full-scene'
			});
			recordAiTurn('generate', opts.prompt, result.interactionId);
			return {
				nodeId: inserted.nodeId,
				assetId: inserted.assetId,
				asset,
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {}),
				...(result.text !== undefined ? { text: result.text } : {}),
				...(result.grounding !== undefined ? { grounding: result.grounding } : {})
			};
		},
		async edit(opts: EditorAiEditOptions): Promise<EditorAiNodeOutcome> {
			const provider = await ensureAiProvider();
			const base = opts.image
				? {
						bytes: opts.image.bytes ?? new Uint8Array(),
						mimeType: opts.image.mimeType,
						width: opts.image.width,
						height: opts.image.height,
						uri: opts.image.uri,
						base64: opts.image.base64,
						sceneId: opts.sceneId ?? activeSceneId
					}
				: await readNodeOrSceneBytes(opts.nodeId, opts.sceneId);
			const result = await provider.edit({
				image: {
					...(base.bytes.length > 0 ? { bytes: base.bytes } : {}),
					...('uri' in base && base.uri !== undefined ? { uri: base.uri } : {}),
					...('base64' in base && base.base64 !== undefined ? { base64: base.base64 } : {}),
					mimeType: base.mimeType,
					...(base.width !== undefined ? { width: base.width } : {}),
					...(base.height !== undefined ? { height: base.height } : {})
				},
				prompt: opts.prompt,
				...(opts.model !== undefined ? { model: opts.model } : {}),
				...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.background !== undefined ? { background: opts.background } : {}),
				...(opts.mimeType !== undefined ? { mimeType: opts.mimeType } : {}),
				...(opts.thinkingLevel !== undefined ? { thinkingLevel: opts.thinkingLevel } : {}),
				...(opts.previousInteractionId !== undefined
					? { previousInteractionId: opts.previousInteractionId }
					: aiInteractionId !== null
						? { previousInteractionId: aiInteractionId }
						: {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			const generated = firstGeneratedAsset(result, 'edit');
			const latest = store.get();
			const size = sceneSize(latest, latest.scenes[requireSceneIndex(latest, base.sceneId)] as Scene);
			const meta = provenanceMeta(generated.provenance);
			const asset = await buildImageAssetRef(
				generated.bytes,
				generated.mimeType,
				generated.width ?? base.width ?? size.width,
				generated.height ?? base.height ?? size.height,
				opts.storage ?? 'external',
				generated.label,
				meta
			);
			recordAiTurn('edit', opts.prompt, result.interactionId);
			if (opts.nodeId !== undefined && opts.mode !== 'new-layer') {
				coreSwapNodeAsset(store, base.sceneId, opts.nodeId, {
					newAsset: asset,
					...(meta ? { meta: { ...meta } } : {}),
					label: 'ai-edit'
				});
				return {
					nodeId: opts.nodeId,
					assetId: asset.id,
					asset,
					...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {}),
					...(result.text !== undefined ? { text: result.text } : {}),
					...(result.grounding !== undefined ? { grounding: result.grounding } : {})
				};
			}
			const inserted = insertAssetImage(asset, { sceneId: base.sceneId, fit: 'full-scene' });
			return {
				nodeId: inserted.nodeId,
				assetId: inserted.assetId,
				asset,
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {}),
				...(result.text !== undefined ? { text: result.text } : {}),
				...(result.grounding !== undefined ? { grounding: result.grounding } : {})
			};
		},
		async editLayer(opts: EditorAiEditLayerOptions): Promise<EditorAiNodeOutcome> {
			const provider = await ensureAiProvider();
			const latest = store.get();
			const sceneId = opts.sceneId ?? activeSceneId;
			const scene = latest.scenes[requireSceneIndex(latest, sceneId)] as Scene;
			const size = sceneSize(latest, scene);
			const layerIndex = scene.layers.findIndex((item) => item.id === opts.layerId);
			if (layerIndex < 0) throw new CommandError('not_found', `layer "${opts.layerId}" not found in scene "${sceneId}"`);
			const layer = scene.layers[layerIndex] as Layer;
			const layerBlob = await exporter.layerPng(opts.layerId, { sceneId, includeBackground: layerIndex === 0 });
			const layerBytes = new Uint8Array(await layerBlob.arrayBuffer());
			const prevId = opts.previousInteractionId ?? aiInteractionId ?? undefined;
			const result = provider.editLayer
				? await provider.editLayer({
						layerImage: { bytes: layerBytes, mimeType: 'image/png', width: size.width, height: size.height, label: layer.name },
						layerIndex,
						layerName: layer.name,
						prompt: opts.prompt,
						...(opts.model !== undefined ? { model: opts.model } : {}),
						...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
						...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
						...(opts.mimeType !== undefined ? { mimeType: opts.mimeType } : {}),
						...(opts.thinkingLevel !== undefined ? { thinkingLevel: opts.thinkingLevel } : {}),
						...(prevId !== undefined ? { previousInteractionId: prevId } : {}),
						...(opts.signal !== undefined ? { signal: opts.signal } : {}),
						...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
					})
				: await provider.edit({
						image: { bytes: layerBytes, mimeType: 'image/png', width: size.width, height: size.height, label: layer.name },
						prompt: opts.prompt,
						background: layerIndex === 0 ? 'opaque' : 'transparent',
						...(opts.model !== undefined ? { model: opts.model } : {}),
						...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
						...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
						...(opts.thinkingLevel !== undefined ? { thinkingLevel: opts.thinkingLevel } : {}),
						...(prevId !== undefined ? { previousInteractionId: prevId } : {}),
						...(opts.signal !== undefined ? { signal: opts.signal } : {}),
						...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
					});
			assertAlive();
			const generated = firstGeneratedAsset(result, 'editLayer');
			const meta = provenanceMeta(generated.provenance);
			const asset = await buildImageAssetRef(
				generated.bytes,
				generated.mimeType,
				generated.width ?? size.width,
				generated.height ?? size.height,
				opts.storage ?? 'external',
				layer.name,
				meta
			);
			recordAiTurn('editLayer', opts.prompt, result.interactionId);
			const singleImage = layer.children.length === 1 && layer.children[0]?.type === 'image' ? layer.children[0] : undefined;
			if (singleImage) {
				coreSwapNodeAsset(store, sceneId, singleImage.id, {
					newAsset: asset,
					...(meta ? { meta: { ...meta } } : {}),
					label: 'ai-edit-layer'
				});
				return {
					nodeId: singleImage.id,
					assetId: asset.id,
					asset,
					...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
				};
			}
			const inserted = insertAssetImage(asset, { sceneId, layerId: opts.layerId, name: layer.name, fit: 'full-scene' });
			return {
				nodeId: inserted.nodeId,
				assetId: inserted.assetId,
				asset,
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
			};
		},
		async decomposeLayers(opts: EditorAiDecomposeLayersOptions): Promise<EditorAiLayersOutcome> {
			const provider = await ensureAiProvider();
			if (!provider.decomposeLayers) {
				throw Object.assign(new Error('editor.ai.decomposeLayers: provider does not support decomposeLayers'), { code: 'unsupported' });
			}
			const sceneId = opts.sceneId ?? activeSceneId;
			const latestBefore = store.get();
			const sceneBefore = latestBefore.scenes[requireSceneIndex(latestBefore, sceneId)] as Scene;
			const sizeBefore = sceneSize(latestBefore, sceneBefore);
			let imageInput: { bytes?: Uint8Array; base64?: string; uri?: string; mimeType: string; width?: number; height?: number };
			if (opts.image) {
				imageInput = {
					...(opts.image.bytes !== undefined ? { bytes: opts.image.bytes } : {}),
					...(opts.image.base64 !== undefined ? { base64: opts.image.base64 } : {}),
					...(opts.image.uri !== undefined ? { uri: opts.image.uri } : {}),
					mimeType: opts.image.mimeType,
					...(opts.image.width !== undefined ? { width: opts.image.width } : {}),
					...(opts.image.height !== undefined ? { height: opts.image.height } : {})
				};
			} else if (opts.layerId !== undefined) {
				const blob = await exporter.layerPng(opts.layerId, { sceneId });
				imageInput = { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: 'image/png', width: sizeBefore.width, height: sizeBefore.height };
			} else {
				const base = await readNodeOrSceneBytes(opts.nodeId, sceneId);
				imageInput = { bytes: base.bytes, mimeType: base.mimeType, width: base.width, height: base.height };
			}
			const result = await provider.decomposeLayers({
				image: imageInput,
				...(opts.model !== undefined ? { model: opts.model } : {}),
				...(opts.preset !== undefined ? { preset: opts.preset } : {}),
				...(opts.layerNames !== undefined ? { layerNames: opts.layerNames } : {}),
				...(opts.prompt !== undefined ? { prompt: opts.prompt } : {}),
				...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			const latest = store.get();
			const scene = latest.scenes[requireSceneIndex(latest, sceneId)] as Scene;
			const size = sceneSize(latest, scene);
			const preset = opts.preset ?? 'parallax-3';
			const newAssets: AssetRef[] = [];
			const newLayers: Layer[] = [];
			const nodeIds: string[] = [];
			for (let i = 0; i < result.assets.length; i++) {
				const item = result.assets[i]!;
				const label = item.label ?? (preset === 'parallax-3' ? PARALLAX_3_LABELS[i] : undefined) ?? `Layer ${i + 1}`;
				const parallax = preset === 'parallax-3' ? (PARALLAX_3_DEPTHS[i] ?? 1) : 1;
				const meta = provenanceMeta(item.provenance);
				const asset = await buildImageAssetRef(
					item.bytes,
					item.mimeType,
					item.width ?? size.width,
					item.height ?? size.height,
					opts.storage ?? 'external',
					label,
					meta
				);
				newAssets.push(asset);
				const nodeId = createId('n');
				nodeIds.push(nodeId);
				newLayers.push({
					id: createId('l'),
					name: label,
					visible: true,
					locked: false,
					opacity: 1,
					parallax,
					...(meta ? { meta: { ...meta } } : {}),
					children: [
						{
							id: nodeId,
							type: 'image',
							name: label,
							visible: true,
							locked: false,
							opacity: 1,
							transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
							assetId: asset.id,
							width: size.width,
							height: size.height,
							fit: 'cover',
							...(meta ? { meta: { ...meta } } : {})
						}
					]
				});
			}
			const added = coreAddAssetsAndLayers(store, sceneId, {
				assets: newAssets,
				layers: newLayers,
				label: 'ai-decompose-layers'
			});
			recordAiTurn('decomposeLayers', opts.prompt, result.interactionId);
			return {
				layerIds: added.layerIds,
				nodeIds,
				assetIds: added.assetIds,
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
			};
		},
		async generateLayeredSvg(opts: EditorAiLayeredSvgOptions): Promise<EditorAiLayersOutcome> {
			const provider = await ensureAiProvider();
			if (!provider.generateLayeredSvg) {
				throw Object.assign(new Error('editor.ai.generateLayeredSvg: provider does not support generateLayeredSvg'), { code: 'unsupported' });
			}
			const result = await provider.generateLayeredSvg({
				prompt: opts.prompt,
				...(opts.model !== undefined ? { model: opts.model } : {}),
				...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.thinkingLevel !== undefined ? { thinkingLevel: opts.thinkingLevel } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			const svgText = result.svgAsset.svgText ?? new TextDecoder().decode(result.svgAsset.bytes);
			const imported = await importSvgInto(svgText, {
				...(opts.sceneId !== undefined ? { sceneId: opts.sceneId } : {}),
				...(opts.name !== undefined ? { name: opts.name } : {}),
				decompose: opts.decompose !== false
			});
			recordAiTurn('generateLayeredSvg', opts.prompt, result.interactionId);
			return {
				layerIds: imported.layerIds ?? [],
				nodeIds: imported.nodeIds ?? (imported.nodeId ? [imported.nodeId] : []),
				assetIds: imported.assetId ? [imported.assetId] : [],
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
			};
		},
		async cutout(opts: EditorAiCutoutOptions): Promise<EditorAiNodeOutcome> {
			const provider = await ensureAiProvider();
			if (!provider.removeBackground) {
				throw Object.assign(new Error('editor.ai.cutout: provider does not support removeBackground'), { code: 'unsupported' });
			}
			const base = await readNodeOrSceneBytes(opts.nodeId, opts.sceneId);
			const result = await provider.removeBackground({
				image: { bytes: base.bytes, mimeType: base.mimeType, width: base.width, height: base.height },
				...(opts.model !== undefined ? { model: opts.model } : {}),
				...(opts.annotationOverlayPng !== undefined
					? { annotatedImage: { bytes: opts.annotationOverlayPng, mimeType: 'image/png', width: base.width, height: base.height } }
					: {}),
				...(opts.prompt !== undefined ? { subject: opts.prompt } : {}),
				...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			const generated = firstGeneratedAsset(result, 'cutout');
			const meta = provenanceMeta(generated.provenance);
			const asset = await buildImageAssetRef(
				generated.bytes,
				generated.mimeType,
				generated.width ?? base.width,
				generated.height ?? base.height,
				opts.storage ?? 'external',
				generated.label,
				meta
			);
			coreSwapNodeAsset(store, base.sceneId, opts.nodeId, {
				newAsset: asset,
				...(meta ? { meta: { ...meta } } : {}),
				label: 'ai-cutout'
			});
			recordAiTurn('cutout', opts.prompt, result.interactionId);
			return {
				nodeId: opts.nodeId,
				assetId: asset.id,
				asset,
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
			};
		},
		async inpaintMask(opts: EditorAiInpaintMaskOptions): Promise<EditorAiNodeOutcome> {
			const provider = await ensureAiProvider();
			if (!provider.inpaintMask) {
				throw Object.assign(new Error('editor.ai.inpaintMask: provider does not support inpaintMask'), { code: 'unsupported' });
			}
			const base = await readNodeOrSceneBytes(opts.nodeId, opts.sceneId);
			const latest = store.get();
			const scene = latest.scenes[requireSceneIndex(latest, base.sceneId)] as Scene;
			const size = sceneSize(latest, scene);
			let maskPng = opts.maskPng;
			if (!maskPng && interaction) {
				maskPng =
					opts.maskStyle === 'soft'
						? await interaction.exportSoftAnnotationOverlay(base.width, base.height)
						: await interaction.exportBinaryMaskPng(base.width, base.height);
			}
			if (!maskPng) throw new CommandError('invalid', 'editor.ai.inpaintMask: no mask PNG provided or painted');
			const result = await provider.inpaintMask({
				baseImage: { bytes: base.bytes, mimeType: base.mimeType, width: base.width, height: base.height },
				maskImage: { bytes: maskPng, mimeType: 'image/png', width: base.width, height: base.height },
				mode: opts.maskStyle === 'soft' ? 'soft' : 'hard',
				prompt: opts.prompt,
				...(opts.model !== undefined ? { model: opts.model } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.mimeType !== undefined ? { mimeType: opts.mimeType } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			const generated = firstGeneratedAsset(result, 'inpaintMask');
			const meta = provenanceMeta(generated.provenance);
			const asset = await buildImageAssetRef(
				generated.bytes,
				generated.mimeType,
				generated.width ?? size.width,
				generated.height ?? size.height,
				opts.storage ?? 'external',
				generated.label,
				meta
			);
			recordAiTurn('inpaintMask', opts.prompt, result.interactionId);
			if (opts.nodeId !== undefined) {
				coreSwapNodeAsset(store, base.sceneId, opts.nodeId, {
					newAsset: asset,
					...(meta ? { meta: { ...meta } } : {}),
					label: 'ai-inpaint'
				});
				return {
					nodeId: opts.nodeId,
					assetId: asset.id,
					asset,
					...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
				};
			}
			const inserted = insertAssetImage(asset, { sceneId: base.sceneId, fit: 'full-scene' });
			return {
				nodeId: inserted.nodeId,
				assetId: inserted.assetId,
				asset,
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
			};
		},
		async upscale(opts: EditorAiUpscaleOptions): Promise<EditorAiNodeOutcome> {
			const provider = await ensureAiProvider();
			if (!provider.upscale) {
				throw Object.assign(new Error('editor.ai.upscale: provider does not support upscale'), { code: 'unsupported' });
			}
			const base = await readNodeOrSceneBytes(opts.nodeId, opts.sceneId);
			const result = await provider.upscale({
				images: [{ bytes: base.bytes, mimeType: base.mimeType, width: base.width, height: base.height }],
				...(opts.model !== undefined ? { model: opts.model } : {}),
				targetResolution: opts.targetResolution,
				...(opts.mimeType !== undefined ? { mimeType: opts.mimeType } : {}),
				...(opts.autoTwoHopFor8K !== undefined ? { autoTwoHopFor8K: opts.autoTwoHopFor8K } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			const generated = firstGeneratedAsset(result, 'upscale');
			const meta = provenanceMeta(generated.provenance);
			const asset = await buildImageAssetRef(
				generated.bytes,
				generated.mimeType,
				generated.width ?? base.width,
				generated.height ?? base.height,
				opts.storage ?? 'external',
				generated.label,
				meta
			);
			coreSwapNodeAsset(store, base.sceneId, opts.nodeId, {
				newAsset: asset,
				...(meta ? { meta: { ...meta } } : {}),
				label: 'ai-upscale'
			});
			recordAiTurn('upscale', undefined, result.interactionId);
			return {
				nodeId: opts.nodeId,
				assetId: asset.id,
				asset,
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
			};
		},
		async generatePerceptionMap(opts: EditorAiPerceptionMapOptions): Promise<EditorAiNodeOutcome> {
			const provider = await ensureAiProvider();
			if (!provider.generatePerceptionMap) {
				throw Object.assign(new Error('editor.ai.generatePerceptionMap: provider does not support generatePerceptionMap'), { code: 'unsupported' });
			}
			const base = await readNodeOrSceneBytes(opts.nodeId, opts.sceneId);
			const result = await provider.generatePerceptionMap({
				image: { bytes: base.bytes, mimeType: base.mimeType, width: base.width, height: base.height },
				...(opts.model !== undefined ? { model: opts.model } : {}),
				kind: opts.kind,
				...(opts.depthMode !== undefined ? { depthMode: opts.depthMode } : {}),
				...(opts.prompt !== undefined ? { prompt: opts.prompt } : {}),
				...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			const generated = firstGeneratedAsset(result, 'generatePerceptionMap');
			const meta = provenanceMeta(generated.provenance);
			const asset = await buildImageAssetRef(
				generated.bytes,
				generated.mimeType,
				generated.width ?? base.width,
				generated.height ?? base.height,
				opts.storage ?? 'external',
				`Perception (${opts.kind})`,
				meta
			);
			const latest = store.get();
			const scene = latest.scenes[requireSceneIndex(latest, base.sceneId)] as Scene;
			const size = sceneSize(latest, scene);
			const nodeId = createId('n');
			coreAddAssetsAndLayers(store, base.sceneId, {
				assets: [asset],
				layers: [
					{
						id: createId('l'),
						name: `Perception: ${opts.kind}`,
						visible: true,
						locked: false,
						opacity: 1,
						role: 'guide',
						children: [
							{
								id: nodeId,
								type: 'image',
								name: `Perception (${opts.kind})`,
								visible: true,
								locked: false,
								opacity: 1,
								transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
								assetId: asset.id,
								width: size.width,
								height: size.height,
								fit: 'cover',
								...(meta ? { meta: { ...meta } } : {})
							}
						]
					}
				],
				label: 'ai-perception-map'
			});
			recordAiTurn('generatePerceptionMap', opts.prompt, result.interactionId);
			return {
				nodeId,
				assetId: asset.id,
				asset,
				...(result.interactionId !== undefined ? { interactionId: result.interactionId } : {})
			};
		},
		async generateVariants(opts: EditorAiVariantsOptions): Promise<EditorAiVariantsResult> {
			const provider = await ensureAiProvider();
			if (!provider.generateVariants) {
				throw Object.assign(new Error('editor.ai.generateVariants: provider does not support generateVariants'), { code: 'unsupported' });
			}
			const result = await provider.generateVariants({
				prompt: opts.prompt,
				...(opts.model !== undefined ? { model: opts.model } : {}),
				count: opts.count,
				...(opts.concurrency !== undefined ? { concurrency: opts.concurrency } : {}),
				...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.background !== undefined ? { background: opts.background } : {}),
				...(opts.mimeType !== undefined ? { mimeType: opts.mimeType } : {}),
				...(opts.thinkingLevel !== undefined ? { thinkingLevel: opts.thinkingLevel } : {}),
				...(opts.references !== undefined ? { references: opts.references } : {}),
				...(opts.palette !== undefined ? { palette: opts.palette } : {}),
				...(opts.grounding !== undefined ? { grounding: opts.grounding } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			recordAiTurn('generateVariants', opts.prompt, undefined);
			return result;
		},
		async compare(opts: EditorAiCompareRequest): Promise<EditorAiCompareResult> {
			const provider = await ensureAiProvider();
			if (!provider.compare) {
				throw Object.assign(new Error('editor.ai.compare: provider does not support compare'), { code: 'unsupported' });
			}
			const result = await provider.compare({
				models: opts.models,
				prompt: opts.prompt,
				...(opts.image !== undefined ? { image: opts.image } : {}),
				...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio } : {}),
				...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
				...(opts.background !== undefined ? { background: opts.background } : {}),
				...(opts.mimeType !== undefined ? { mimeType: opts.mimeType } : {}),
				...(opts.thinkingLevel !== undefined ? { thinkingLevel: opts.thinkingLevel } : {}),
				...(opts.references !== undefined ? { references: opts.references } : {}),
				...(opts.palette !== undefined ? { palette: opts.palette } : {}),
				...(opts.grounding !== undefined ? { grounding: opts.grounding } : {}),
				...(opts.concurrency !== undefined ? { concurrency: opts.concurrency } : {}),
				...(opts.signal !== undefined ? { signal: opts.signal } : {}),
				...(opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {})
			});
			assertAlive();
			recordAiTurn('compare', opts.prompt, undefined);
			return result;
		},
		async insertComparisonLayers(
			entries: readonly EditorAiCompareModelEntry[],
			opts?: EditorAiInsertComparisonLayersOptions
		): Promise<EditorAiComparisonLayersOutcome> {
			assertAlive();
			const successful = entries.filter(
				(entry): entry is EditorAiCompareModelEntry & { readonly result: NonNullable<EditorAiCompareModelEntry['result']> } =>
					entry.result !== undefined && entry.result.assets.length > 0
			);
			if (successful.length === 0) {
				return { layerIds: [], nodeIds: [], assetIds: [], appliedModels: [] };
			}
			const sceneId = opts?.sceneId ?? activeSceneId;
			const latest = store.get();
			const scene = latest.scenes[requireSceneIndex(latest, sceneId)] as Scene;
			const size = sceneSize(latest, scene);
			const newAssets: AssetRef[] = [];
			const newLayers: Layer[] = [];
			const nodeIds: string[] = [];
			const appliedModels: string[] = [];
			for (let i = 0; i < successful.length; i++) {
				const entry = successful[i]!;
				const item = entry.result.assets[0]!;
				const layerName = opts?.namePrefix ? `${opts.namePrefix} - ${entry.model}` : entry.model;
				const provenance = item.provenance ?? { model: entry.model, operation: 'compare' };
				const meta: Record<string, unknown> = {
					ai: provenance,
					aiCompare: {
						model: entry.model,
						latencyMs: entry.latencyMs,
						adaptations: [...entry.adaptations]
					}
				};
				const asset = await buildImageAssetRef(
					item.bytes,
					item.mimeType,
					item.width ?? size.width,
					item.height ?? size.height,
					opts?.storage ?? 'external',
					layerName,
					meta
				);
				newAssets.push(asset);
				const nodeId = createId('n');
				nodeIds.push(nodeId);
				appliedModels.push(entry.model);
				const visible = opts?.soloTopLayer ? i === successful.length - 1 : true;
				newLayers.push({
					id: createId('l'),
					name: layerName,
					visible,
					locked: false,
					opacity: 1,
					meta: { ...meta },
					children: [
						{
							id: nodeId,
							type: 'image',
							name: layerName,
							visible: true,
							locked: false,
							opacity: 1,
							transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
							assetId: asset.id,
							width: size.width,
							height: size.height,
							fit: opts?.fit ?? 'contain',
							meta: { ...meta }
						}
					]
				});
			}
			assertAlive();
			const added = coreAddAssetsAndLayers(store, sceneId, {
				assets: newAssets,
				layers: newLayers,
				label: 'ai-compare-layers'
			});
			return {
				layerIds: added.layerIds,
				nodeIds,
				assetIds: added.assetIds,
				appliedModels
			};
		},
		getSession(): EditorAiSessionState {
			return Object.freeze({
				interactionId: aiInteractionId,
				turns: Object.freeze([...aiTurns])
			});
		},
		resetSession(): void {
			aiInteractionId = null;
			aiTurns = [];
			aiProviderInstance?.resetSession?.();
		}
	};

	const editor: Editor = {
		store,
		clock,
		timeline,
		camera,
		renderer,
		canvas,
		commands,
		export: exporter,
		get interaction() {
			return interaction;
		},
		get overlay() {
			return overlayElement;
		},
		handleKeydown(event) {
			if (destroyed || !interaction) return false;
			return interaction.handleKeydown(event);
		},
		setSnapping(on) {
			assertAlive();
			if (interaction) {
				interaction.setSnapping(on);
				return;
			}
			if (on === snapping) return;
			snapping = on;
			changed();
		},
		beginCrop(id) {
			assertAlive();
			return interaction?.beginCrop(id) ?? false;
		},
		endCrop() {
			assertAlive();
			return interaction?.endCrop() ?? false;
		},
		beginTextEdit(id) {
			assertAlive();
			return interaction?.beginTextEdit(id) ?? false;
		},
		endTextEdit(opts) {
			assertAlive();
			return interaction?.endTextEdit(opts) ?? false;
		},
		setTextStyle(patch) {
			assertAlive();
			return interaction?.setTextStyle(patch) ?? false;
		},
		toggleTextStyle(toggle) {
			assertAlive();
			return interaction?.toggleTextStyle(toggle) ?? false;
		},
		async setImageVariableFile(name, file) {
			assertAlive();
			const asset = await readImageAsset(file);
			assertAlive();
			cancelDrag();
			coreSetVariableImage(store, name, asset);
			return asset.id;
		},
		setTemplatePreview(values) {
			assertAlive();
			setPreview(values);
		},
		insertTemplatePlaceholder(name) {
			assertAlive();
			if (!interaction || variableNameIssue(name) !== undefined) return false;
			return interaction.insertText(templatePlaceholder(name));
		},
		resetCrop(id) {
			assertAlive();
			cancelDrag();
			const selection = interactionState?.selection ?? NO_SELECTION;
			const target = id ?? interactionState?.cropTarget ?? (selection.length === 1 ? selection[0] : undefined);
			if (target === undefined) return false;
			return resetNodeCrop(store, target);
		},
		importSvg: importSvgInto,
		decomposeSvgNode,
		svgPalette,
		insertElement,
		insertImage,
		insertAssetImage,
		ai: aiApi,
		parallax: parallaxApi,
		insertVideo,
		videoLimits,
		get media() {
			return pipeline;
		},
		insertAudio,
		audioLimits,
		model3dAvailable: options.model3d !== false,
		insertModel3d(shape, opts) {
			const id = insertModel3d(shape, opts);
			void ensureModel3d();
			return id;
		},
		insertModel3dFile,
		model3dInfo: (nodeId) => stageBridge?.info(nodeId),
		audio: audioApi,
		select(ids) {
			assertAlive();
			if (!interaction) return false;
			interaction.setSelection(ids);
			return true;
		},
		getState: () => state,
		subscribe(fn) {
			const entry = { fn };
			stateListeners.add(entry);
			try {
				fn(state);
			} catch (error) {
				stateListeners.delete(entry);
				throw error;
			}
			return () => {
				stateListeners.delete(entry);
			};
		},
		on(event, fn) {
			const set = listeners[event] as Set<typeof fn>;
			// Wrap so the same function added twice is two listeners, each removed by its own unsubscribe.
			const entry: typeof fn = ((...args: unknown[]) => (fn as (...a: unknown[]) => void)(...args)) as typeof fn;
			set.add(entry);
			return () => {
				set.delete(entry);
			};
		},
		selectScene: (sceneId: string) => {
			assertAlive();
			interaction?.endTextEdit();
			selectScene(sceneId);
		},
		nextScene: () => {
			assertAlive();
			return selectIndex(activeSceneIndex + 1);
		},
		previousScene: () => {
			assertAlive();
			return activeSceneIndex > 0 && selectIndex(activeSceneIndex - 1);
		},
		setZoom(next) {
			assertAlive();
			if (next !== 'fit' && (typeof next !== 'number' || !Number.isFinite(next) || next <= 0)) {
				throw new RangeError(`setZoom: zoom must be 'fit' or a finite number > 0, got ${String(next)}`);
			}
			batch(() => {
				const value = next === 'fit' ? next : clampZoom(next);
				if (value !== zoom) {
					zoom = value;
					changed();
				}
				layout();
			});
		},
		seek,
		play() {
			assertAlive();
			if (clock.playing || videoExports > 0) return;
			// Playing ends inline text editing (committing it) before the stage is disabled.
			interaction?.endTextEdit();
			batch(() => {
				clock.play();
				changed();
				requestRender();
			});
			// Inside the user gesture that started playback, so the AudioContext may start (autoplay rules).
			// While the media module is still loading there is no player yet: make and resume the context
			// here, in the gesture, and let the player adopt it (strict browsers refuse a later resume()).
			if (!audioPlayer && !gestureContext && audioEnabled && options.media !== false && resolveAudioSchedule(doc).length > 0) gestureContext = createGestureAudioContext();
			syncAudio();
		},
		pause() {
			assertAlive();
			if (!clock.playing) return;
			batch(() => {
				clock.pause();
				changed();
				requestRender();
			});
			syncAudio();
		},
		togglePlay() {
			if (clock.playing) editor.pause();
			else editor.play();
		},
		undo,
		redo,
		replaceDocument(next) {
			assertAlive();
			if (next.scenes.length === 0) throw new Error('replaceDocument: the document needs at least one scene');
			// `replace` ends a stage drag by itself; cancelling first restores the drag's start document
			// for listeners in between, so nothing observes a half-dragged document as committed.
			cancelDrag();
			store.replace(next);
		},
		mount(element) {
			assertAlive();
			editor.unmount();
			mountElement = element;
			element.appendChild(canvas);
			attachInteraction(element);
			if (typeof ResizeObserver === 'function') {
				observer = new ResizeObserver(() => {
					if (destroyed) return;
					// A resized mount moves a centred canvas even when its scale stays the same.
					if (zoom === 'fit') layout();
					else placeOverlay();
				});
				observer.observe(element);
				observer.observe(canvas);
			}
			batch(() => {
				layout();
				if (interaction) {
					viewKey = '';
					changed();
				}
			});
		},
		unmount() {
			cancelDrag();
			observer?.disconnect();
			observer = undefined;
			mountElement = undefined;
			canvas.remove();
			overlayElement?.remove();
			restoreMountPosition?.();
			restoreMountPosition = undefined;
		},
		async whenIdle() {
			for (;;) {
				const current = tail;
				await current;
				if (current === tail) return;
			}
		},
		destroy() {
			if (destroyed) return;
			editor.unmount();
			offInteraction?.();
			offInteraction = undefined;
			interaction?.destroy();
			interaction = null;
			overlayElement = null;
			destroyed = true;
			// A running video or HyperFrames export stops (rejects) and releases its encoders, rasterizer and renderer.
			for (const abort of [...videoExportAborts]) abort(new DOMException('the editor was destroyed', 'AbortError'));
			videoExportAborts.clear();
			clock.destroy();
			unsubscribeStore();
			stateListeners.clear();
			for (const set of Object.values(listeners)) set.clear();
			pipeline?.destroy();
			pipeline = null;
			audioPlayer?.destroy();
			audioPlayer = null;
			gestureContext?.close().catch(() => undefined);
			gestureContext = null;
			renderer.destroy();
			// After the renderer, which released its models on the bridge; the bridge is the editor's.
			stageBridge?.destroy();
			stageBridge = null;
			sessionVideos.destroy();
		}
	};

	canvas.style.display = 'block';
	if (options.mount) editor.mount(options.mount);
	else layout();
	state = snapshot();
	if (documentHasMedia(doc, audioEnabled)) void ensureMedia();
	if (documentHasModel3d(doc)) void ensureModel3d();
	requestRender();
	return editor;
}
