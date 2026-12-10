import type { CameraAngle, CameraMoveType, ShotSize } from '@canvasforge/storyboard';
import type { AnimatableProperty, BLEND_MODES, EffectRef, FILTER_TYPES, Node, ProceduralPreset, Transition, CameraPreset, VariableType } from '@canvasforge/editor';

/** Every transition kind of the document schema (`Scene.transitionIn.kind`). */
export type TransitionKind = Transition['kind'];

/** Every node type of the document schema (`Node.type`). */
export type NodeKind = Node['type'];

/** Kinds of the Elements panel's buttons (the editor's `ElementKind` plus `svg`). */
export type ElementKind = 'rect' | 'ellipse' | 'polygon' | 'star' | 'line' | 'arrow' | 'text' | 'chart' | 'particles' | 'spectrum' | 'cube' | 'torus' | 'crystal' | 'mockup' | 'svg';

/** Every documented procedural parameter name (core `PROCEDURAL_PARAMS`, all presets; CF-307). */
export type ProceduralParamName =
	| 'values'
	| 'labels'
	| 'colors'
	| 'gap'
	| 'radius'
	| 'max'
	| 'growMs'
	| 'staggerMs'
	| 'axis'
	| 'axisColor'
	| 'labelColor'
	| 'labelSize'
	| 'font'
	| 'count'
	| 'emitter'
	| 'direction'
	| 'spread'
	| 'speed'
	| 'gravity'
	| 'lifetimeMs'
	| 'size'
	| 'sizeJitter'
	| 'fade'
	| 'shape'
	| 'bars'
	| 'minLevel'
	| 'lineWidth';

/** Every option of the procedural `choice` parameters (CF-307). */
export type ProceduralOptionName = 'baseline' | 'none' | 'area' | 'point' | 'line' | 'ring' | 'circle' | 'square' | 'bars' | 'mirror' | 'wave';

/** Effect phases and presets of the schema (CF-307). */
export type EffectPhase = EffectRef['phase'];
export type EffectPreset = EffectRef['preset'];

/** Every blend mode of the schema. */
export type BlendMode = (typeof BLEND_MODES)[number];

/** Every filter type of the schema. */
export type FilterType = (typeof FILTER_TYPES)[number];

/** Names of the keyframable properties of the Timeline (CF-306): core's animatable properties, plus `blur` for a blur filter's radius. */
export type KeyframePropertyName = AnimatableProperty | 'blur';

/**
 * Keys of {@link Messages} whose values are records: {@link resolveMessages} merges them key by key, so a
 * partial group in {@link MessageOverrides} keeps the other keys.
 */
export type NestedKey =
	| 'transitions'
	| 'nodeTypes'
	| 'elementKinds'
	| 'blendModes'
	| 'filterNames'
	| 'variableTypes'
	| 'keyframeProperties'
	| 'proceduralPresets'
	| 'proceduralParams'
	| 'proceduralOptions'
	| 'effectPhases'
	| 'effectPresets'
	| 'cameraPresets'
	| 'shotSizes'
	| 'cameraAngles'
	| 'cameraMoves';

const NESTED = [
	'transitions',
	'nodeTypes',
	'elementKinds',
	'blendModes',
	'filterNames',
	'variableTypes',
	'keyframeProperties',
	'proceduralPresets',
	'proceduralParams',
	'proceduralOptions',
	'effectPhases',
	'effectPresets',
	'cameraPresets',
	'shotSizes',
	'cameraAngles',
	'cameraMoves'
] as const satisfies readonly NestedKey[];
// Every nested key is listed (the array and the union stay the same set).
const NESTED_COMPLETE: Exclude<NestedKey, (typeof NESTED)[number]> extends never ? true : false = true;
void NESTED_COMPLETE;

/**
 * Every user-visible string and `aria-label` of the components. Strings may
 * contain `{name}` placeholders, filled by {@link formatMessage}.
 */
export interface Messages {
	/** Studio title when the document has none. */
	untitled: string;
	/** Name shown for a scene whose name is empty. Placeholder: `{number}` (1-based). */
	untitledScene: string;
	/** `aria-label` of the Studio header's button group. */
	toolbar: string;
	/** Undo button. */
	undo: string;
	/** Redo button. */
	redo: string;
	/** Export PNG button (active scene, scene size). */
	exportPng: string;
	/** Export JSON button (downloads the document). */
	exportJson: string;
	/** Export SVG button (active scene; shown only when the editor options carry an `svgExporter`). */
	exportSvg: string;
	/** Status after an SVG export that drew some elements as placeholders or skipped them. Placeholders: `{count}`, `{names}` (element names, comma separated). */
	exportSvgWarnings: string;
	/** Export PDF button (CF-403: every scene, one page each; shown only when the editor options carry a `pdf` loader). */
	exportPdf: string;
	/** Status while the PDF export draws a page. Placeholders: `{page}` (1-based), `{total}`. */
	exportPdfProgress: string;
	/** Status after a PDF export. Placeholders: `{name}` (file name), `{pages}`. */
	exportPdfDone: string;
	/** Status after a PDF export that drew some elements differently (blend modes, filters without a raster, approximated masks). Placeholders: `{name}`, `{count}`, `{names}`. */
	exportPdfWarnings: string;
	/** Status while an export runs. */
	exporting: string;
	/** Status after a failed export. Placeholder: `{error}`. */
	exportFailed: string;
	/** Header button that downloads the document as a HyperFrames project zip (CF-401; shown unless the editor's HyperFrames export is off). */
	exportHyperframes: string;
	/** Status while the HyperFrames project is built. Placeholders: `{loaded}`, `{total}` (asset and font files read). */
	exportHyperframesProgress: string;
	/** Status while the HyperFrames project is zipped. */
	exportHyperframesZipping: string;
	/** Status after a HyperFrames export. Placeholder: `{name}` (the downloaded file). */
	exportHyperframesDone: string;
	/** Status when text uses font families the document has no font files for. Placeholder: `{families}` (comma separated). */
	exportHyperframesMissingFonts: string;
	/** Status when asset files could not be read. Placeholder: `{count}`. */
	exportHyperframesMissingAssets: string;
	/** Title of the HyperFrames export dialog (CF-402). */
	exportHyperframesTitle: string;
	/** Legend of the export mode choice. */
	exportHyperframesMode: string;
	/** Mode 1 option (the runtime draws every frame in a canvas). */
	exportHyperframesExact: string;
	/** Description of mode 1. */
	exportHyperframesExactNote: string;
	/** Mode 2 option (HTML and SVG animated by Web Animations). */
	exportHyperframesEditable: string;
	/** Description of mode 2. */
	exportHyperframesEditableNote: string;
	/** Shown while the dialog checks what mode 2 can express. */
	exportHyperframesChecking: string;
	/** Heading of the list of elements mode 2 draws as images. Placeholder: `{count}`. */
	exportHyperframesRasterized: string;
	/** Reason an element is drawn as an image: a 3D element. */
	exportHyperframesReasonModel3d: string;
	/** Reason: a procedural element (chart, particles, spectrum). */
	exportHyperframesReasonProcedural: string;
	/** Reason: a chroma key filter. */
	exportHyperframesReasonChromaKey: string;
	/** Reason: a mask HTML cannot follow. */
	exportHyperframesReasonMask: string;
	/** Reason: a cropped video whose size is unknown. */
	exportHyperframesReasonMediaSize: string;
	/** Transitions mode 2 draws as crossfades (glitch). Placeholder: `{count}`. */
	exportHyperframesTransitionFallback: string;
	/** Mode 2 can write every element as HTML. */
	exportHyperframesAllEditable: string;
	/** Dialog button that closes it without exporting. */
	exportHyperframesCancel: string;
	/** Dialog button that starts the export. */
	exportHyperframesStart: string;
	/** Status while mode 2 draws elements as images. Placeholders: `{loaded}`, `{total}`. */
	exportHyperframesRasterProgress: string;
	/** Mode 2: blended elements whose blend mode only reaches inside their group or layer in HTML. Placeholder: `{count}`. */
	exportHyperframesBlendIsolated: string;
	/** Header button, shown while a HyperFrames export runs, that stops it. */
	exportHyperframesStop: string;
	/** Status after the HyperFrames export was stopped. */
	exportHyperframesCancelled: string;
	/** Header button that opens the video export dialog (CF-305). */
	exportVideo: string;
	/** Title of the video export dialog. */
	exportVideoTitle: string;
	/** Description in the video export dialog. Placeholders: `{width}`, `{height}`, `{fps}`. */
	exportVideoNote: string;
	/** Label of the format select. */
	exportVideoFormat: string;
	/** MP4 option of the format select. */
	exportVideoMp4: string;
	/** WebM option of the format select. */
	exportVideoWebm: string;
	/** Shown while the dialog asks the browser which formats it can encode. */
	exportVideoChecking: string;
	/** Shown for a format this browser cannot encode. Placeholder: `{format}`. */
	exportVideoUnavailable: string;
	/** Button that starts the export. */
	exportVideoStart: string;
	/** Button that stops a running export. */
	exportVideoCancel: string;
	/** Button that closes the dialog. */
	exportVideoClose: string;
	/** `aria-label` of the progress bar. */
	exportVideoProgressLabel: string;
	/** Status while frames are encoded. Placeholders: `{done}`, `{total}`. */
	exportVideoProgress: string;
	/** Status while the sound is mixed and levelled. */
	exportVideoAudio: string;
	/** Status while the file is finished. */
	exportVideoFinalize: string;
	/** Status after a finished export (the file is downloaded). Placeholder: `{name}`. */
	exportVideoDone: string;
	/** Status after Cancel. */
	exportVideoCancelled: string;
	/** Shown for both formats when video export could not be loaded at all (not a missing codec). */
	exportVideoLoadFailed: string;
	/** Status when the file is too large to build in memory and this browser cannot save to a file directly. Placeholder: `{size}` (MB). */
	exportVideoTooLarge: string;
	/** Status after a large export was written straight into the file the user picked. Placeholder: `{name}`. */
	exportVideoSaved: string;
	/** Status while the editor starts. */
	loading: string;
	/** Alert when the editor cannot start. Placeholder: `{error}`. */
	loadFailed: string;
	/** Status when a new `document` prop cannot replace the editor's document. Placeholder: `{error}`. */
	replaceFailed: string;
	/** `aria-label` of the stage (`role="group"`). Placeholder: `{scene}` (the active scene's name). */
	stage: string;
	/** `aria-label` of the focusable editing area laid over the canvas (keyboard editing starts here). */
	canvasArea: string;
	/** `aria-label` of the header's selection button group. */
	selectionActions: string;
	/** Group button (groups the selected elements; Ctrl/Cmd+G). */
	group: string;
	/** Ungroup button (ungroups the selected groups; Shift+Ctrl/Cmd+G). */
	ungroup: string;
	/** Use as mask button (the top-most selected shape masks the other selected elements; Ctrl+Alt+M / Cmd+Option+M). */
	useAsMask: string;
	/** Release mask button (removes the masks of the selected elements or of the elements a selected shape masks; Ctrl+Alt+M / Cmd+Option+M). */
	releaseMask: string;
	/** Delete button (removes the selected elements; Delete/Backspace). */
	deleteSelection: string;
	/** Toggle button (`aria-pressed`): moves and resizes on the stage snap to smart guides. */
	snapToGuides: string;
	/** Toggle button (`aria-pressed`): crop mode for the one selected image or video (CF-203; Enter on the stage, or double-click). */
	crop: string;
	/** Button: remove the crop of the selected image or video (the whole picture shows again). */
	resetCrop: string;
	/** Description of a disabled Crop button when the selected image or video's asset has no pixel size. */
	cropNeedsSize: string;
	/** Status line when crop mode starts. Placeholder: `{name}`. */
	cropStart: string;
	/** Status line when crop mode ends. Placeholder: `{name}`. */
	cropEnd: string;
	/** `aria-label` of the text toolbar (shown while a text element is selected or edited, CF-204). */
	textToolbar: string;
	/** Toggle button (`aria-pressed`, `mixed` when only part is bold): bold text (Ctrl/Cmd+B while editing). */
	bold: string;
	/** Toggle button: italic text (Ctrl/Cmd+I while editing). */
	italic: string;
	/** Toggle button: underlined text (Ctrl/Cmd+U while editing). */
	underline: string;
	/** Toggle button: strikethrough text. */
	strikethrough: string;
	/** Label of the font size field (px). */
	fontSize: string;
	/** Label of the text colour field. */
	textColor: string;
	/** Label of the highlight (text background) colour field. */
	backgroundColor: string;
	/** Toggle button (`aria-pressed`): highlight the text with the highlight colour, or remove the highlight. */
	highlight: string;
	/** Placeholder of a field whose value differs across the selected text. */
	mixed: string;
	/** Accessible name of a colour field whose value differs across the selected text. Placeholder: `{label}`. */
	mixedField: string;
	/** Accessible name of the highlight colour field when the text has no highlight. Placeholder: `{label}`. */
	noneField: string;
	/** Status line when inline text editing starts. Placeholder: `{name}`. */
	textEditStart: string;
	/** Status line when inline text editing ends. Placeholder: `{name}`. */
	textEditEnd: string;
	/** Accessible name of the inline text box of a text element without a name. */
	textEditor: string;
	/** Button: pick an SVG file to import (CF-206; also drop a file on the stage or paste SVG markup). */
	importSvg: string;
	/** Status after an import. Placeholder: `{name}`. */
	importedSvg: string;
	/** Status after an import from which unsafe or unsupported content was removed. Placeholder: `{name}`. */
	importedSvgCleaned: string;
	/** Status after a failed import, for an error without a message of its own. Placeholder: `{error}`. */
	importSvgFailed: string;
	/** Import error: the file or markup is empty. */
	svgErrorEmpty: string;
	/** Import error: the file is over the size limit. */
	svgErrorTooLarge: string;
	/** Import error: too many elements, nested too deep, or an attribute too long. */
	svgErrorTooComplex: string;
	/** Import error: the markup is not well-formed XML. */
	svgErrorMalformed: string;
	/** Import error: the file is not an SVG. */
	svgErrorNotSvg: string;
	/** Import error: the active scene has no visible, unlocked layer to import into. */
	svgErrorNoLayer: string;
	/** Status line when an SVG drop or paste arrives while another import is still running. */
	svgImportBusy: string;
	/** `aria-label` of the SVG recolour group (shown while one SVG element is selected). */
	svgColors: string;
	/** Accessible name of one recolour field. Placeholders: `{number}` (1-based), `{color}` (the original colour). */
	svgColor: string;
	/** Button: remove every recolour of the selected SVG element. */
	resetSvgColors: string;
	/** Status line when the selection becomes empty (announced, then shown until the next change). */
	selectionNone: string;
	/** Status line for one selected element. Placeholder: `{name}` (the element's name, or its type from {@link Messages.nodeTypes}). */
	selectionOne: string;
	/** Status line for several selected elements. Placeholder: `{count}`. */
	selectionMany: string;
	/** Name given to a group made with the Group button or Ctrl/Cmd+G. */
	groupName: string;
	/** Name of each node type, announced for an element without a name. */
	nodeTypes: Record<NodeKind, string>;
	/** `aria-label` of the playback bar. */
	playback: string;
	/** Play button (`aria-label` and visible text). */
	play: string;
	/** Pause button (`aria-label` and visible text). */
	pause: string;
	/** `aria-label` of the playhead slider. */
	seek: string;
	/** Spoken value of the playhead slider and title of the timecode. Placeholders: `{current}`, `{total}`. */
	timecode: string;
	/** `aria-label` of the scene list. */
	scenes: string;
	/** `aria-label` of the scene-strip button group. */
	sceneActions: string;
	/** `aria-label` of one scene in the strip. Placeholders: `{number}`, `{name}`, `{duration}`, `{transition}`. */
	sceneItem: string;
	/** Add scene button. */
	addScene: string;
	/** Duplicate scene button. */
	duplicateScene: string;
	/** Delete scene button (disabled on the last scene). */
	deleteScene: string;
	/** Move the active scene one place left. */
	moveSceneLeft: string;
	/** Move the active scene one place right. */
	moveSceneRight: string;
	/** Name of each transition kind, shown in the scene strip. A first scene without `transitionIn` shows `cut`. */
	transitions: Record<TransitionKind, string>;
	// Panels (CF-208)
	/** Heading and `aria-label` of the Elements panel (CF-208). */
	elementsPanel: string;
	/** `aria-label` of an Elements button. Placeholder: `{element}` (from `elementKinds`). */
	insertElement: string;
	/** Elements button: pick a PNG, JPEG, GIF or WebP file to insert as an image. */
	insertImage: string;
	/** `aria-label` of the image button. */
	insertImageLabel: string;
	/** `aria-label` of the Elements panel's SVG button (it reuses the SVG import). */
	insertSvgLabel: string;
	/** Description of the image button: accepted formats and size. */
	imageLimits: string;
	/** Content of a new text element. */
	newText: string;
	/** Status after an insert. Placeholder: `{name}`. */
	insertedElement: string;
	/** Status when the scene has no visible, unlocked layer to insert into. */
	insertNoLayer: string;
	/** Image insert error: the file is over the size limit. */
	imageErrorTooLarge: string;
	/** Image insert error: not a PNG, JPEG, GIF or WebP file. */
	imageErrorUnsupported: string;
	/** Image insert error: the browser cannot decode the file. */
	imageErrorDecode: string;
	/** Elements button: pick a WebM or MP4 file to insert as a video (CF-303). */
	insertVideo: string;
	/** `aria-label` of the video button. */
	insertVideoLabel: string;
	/** Description of the video button: accepted formats and limits (`{maxMb}`, `{maxMinutes}`: the editor's `videoLimits`). */
	videoLimits: string;
	/** Video insert error: the file is over the size limit (`{maxMb}`). */
	videoErrorTooLarge: string;
	/** Video insert error: the video is longer than the limit (`{maxMinutes}`). */
	videoErrorTooLong: string;
	/** Video insert error: not WebM or MP4, or a codec this browser cannot decode. */
	videoErrorUnsupported: string;
	/** Video insert error: the file is damaged. */
	videoErrorDecode: string;
	/** Elements button: pick a WAV, MP3, Ogg, WebM or M4A file to insert as audio (CF-304). */
	insertAudio: string;
	/** `aria-label` of the audio button. */
	insertAudioLabel: string;
	/** Description of the audio button: accepted formats and limits (`{maxMb}`, `{maxMinutes}`: the editor's `audioLimits`). */
	audioLimits: string;
	/** Audio insert error: the file is over the size limit (`{maxMb}`). */
	audioErrorTooLarge: string;
	/** Audio insert error: the audio is longer than the limit (`{maxMinutes}`). */
	audioErrorTooLong: string;
	/** Description of the audio button when the duration limit is under a minute (`{maxMb}`, `{maxSeconds}`). */
	audioLimitsSeconds: string;
	/** Audio insert error when the duration limit is under a minute (`{maxSeconds}`). */
	audioErrorTooLongSeconds: string;
	/** Audio insert error: not an accepted audio file, or a codec this browser cannot decode. */
	audioErrorUnsupported: string;
	/** Audio insert error: the file is damaged. */
	audioErrorDecode: string;
	/** Elements button: pick a GLB, glTF or OBJ file to insert as a 3D model (CF-308). */
	insertModel3d: string;
	/** `aria-label` of the 3D model button. */
	insertModel3dLabel: string;
	/** Description of the 3D model button: accepted formats and the size limit (`{maxMb}`). */
	model3dLimits: string;
	/** 3D model insert error: the file is over the size limit (`{maxMb}`). */
	model3dErrorTooLarge: string;
	/** 3D model insert error: not a GLB, glTF or OBJ file, or 3D is off. */
	model3dErrorUnsupported: string;
	/** 3D model insert error: more triangles than allowed. */
	model3dErrorTooComplex: string;
	/** 3D model insert error: a glTF that refers to files outside itself. */
	model3dErrorExternal: string;
	/** 3D model insert error: a compressed (Draco / KTX2) model without its decoder. */
	model3dErrorDecoder: string;
	/** 3D model insert error: the file is damaged. */
	model3dErrorDecode: string;
	/** Inspector 3D: the model file is damaged or cannot be read (bridge code `parse`). */
	model3dErrorDamaged: string;
	/** Inspector 3D: the node's model file is not in the document (bridge code `missing_asset`). */
	model3dErrorMissingAsset: string;
	/** Inspector 3D: the model file's bytes could not be loaded (bridge code `load`). */
	model3dErrorLoad: string;
	/** 3D import warning: more than 200,000 triangles (renderer-3d `WARN_MODEL3D_TRIANGLES`). */
	model3dWarnManyTriangles: string;
	/** 3D import warning: textures larger than `{maxPx}` px were scaled down. */
	model3dWarnTextureDownscaled: string;
	/** 3D import warning: compressed textures larger than `{maxPx}` px could not be scaled down. */
	model3dWarnCompressedTexture: string;
	/** 3D warning: the chosen animation clip is not in the model (drawn in its rest pose). */
	model3dWarnClipMissing: string;
	/** Inspector: title of the 3D section (CF-308). */
	model3dSection: string;
	/** Inspector 3D: what the element draws (a primitive's name or the model file). */
	fieldModelSource: string;
	fieldRotX: string;
	fieldRotY: string;
	fieldRotZ: string;
	/** Inspector 3D: axis of the auto-spin. */
	fieldSpinAxis: string;
	/** Inspector 3D: auto-spin speed in degrees per second (0: no spin). */
	fieldSpinSpeed: string;
	axisX: string;
	axisY: string;
	axisZ: string;
	/** Inspector 3D: camera field of view (degrees). */
	fieldFov: string;
	/** Inspector 3D: camera distance from the model. */
	fieldCameraDistance: string;
	/** Inspector 3D: lighting (environment). */
	fieldEnvironment: string;
	environmentRoom: string;
	environmentNone: string;
	/** Inspector 3D: checkbox that overrides the model's colours with one colour. */
	fieldMaterialColorOn: string;
	fieldMaterialColor: string;
	fieldMetalness: string;
	fieldRoughness: string;
	fieldWireframe: string;
	/** Inspector 3D: the glTF animation clip played by scene time. */
	fieldClip: string;
	/** Inspector 3D: clip option for the model's first clip. */
	clipFirst: string;
	/** Inspector 3D: the model file is still loading. */
	model3dLoading: string;
	/** Inspector 3D: the model cannot be drawn. Placeholder: `{error}` (a localized reason by error code). */
	model3dFailed: string;
	/** Status after a failed insert without a message of its own. Placeholder: `{error}`. */
	insertFailed: string;
	/** Heading of the Layers panel and `aria-label` of its tree. */
	layersPanel: string;
	/** Description of the layers tree (its keyboard). */
	layersHelp: string;
	/** `aria-label` of the Layers panel toolbar (acts on the current row). */
	layersActions: string;
	/** Name shown for a layer without a name. Placeholder: `{number}` (1-based, bottom layer first). */
	untitledLayer: string;
	/** Type name of a layer row. */
	layerType: string;
	/** Type name of a guide-role layer row (guides never export). */
	guideLayerType: string;
	/** Accessible name of a tree row. Placeholders: `{name}`, `{type}`, `{states}` (comma separated, may be empty). */
	treeItem: string;
	/** Row state: hidden. */
	stateHidden: string;
	/** Row state: locked. */
	stateLocked: string;
	/** Row state: the node is a mask. Placeholder: `{count}`. */
	stateMask: string;
	/** Row state: the node is masked. Placeholder: `{name}`. */
	stateMasked: string;
	/** Row state: the node has an inverse mask. Placeholder: `{name}`. */
	stateMaskedInverse: string;
	/** Toggle button (`aria-pressed` = visible) of a row. Placeholder: `{name}`. */
	toggleVisible: string;
	/** Toggle button (`aria-pressed` = locked) of a row. Placeholder: `{name}`. */
	toggleLocked: string;
	/** Button that opens a group or layer. Placeholder: `{name}`. */
	expandItem: string;
	/** Button that closes a group or layer. Placeholder: `{name}`. */
	collapseItem: string;
	/** Accessible name of the inline rename field. Placeholder: `{name}`. */
	renameItem: string;
	/** Toolbar button: rename the current row (F2). */
	rename: string;
	/** Toolbar toggle (`aria-pressed` = visible) for the current row. */
	showHide: string;
	/** Toolbar toggle (`aria-pressed` = locked) for the current row. */
	lockUnlock: string;
	/** Toolbar button: move the current row one place forward (Alt+Up). */
	bringForward: string;
	/** Toolbar button: move the current row one place back (Alt+Down). */
	sendBackward: string;
	/** Toolbar button: remove the current row (a layer with its contents) (Delete). */
	removeItem: string;
	/** Toolbar button: group the selected elements (same as Group). */
	groupSelection: string;
	/** Toolbar button: ungroup the selected groups (same as Ungroup). */
	ungroupSelection: string;
	/** Shown when the scene has no layers. */
	emptyScene: string;
	/** Toolbar button: add an empty layer on top of the active scene. */
	addLayer: string;
	/** Status when Remove is refused for a locked layer, or one holding locked elements. Placeholder: `{name}`. */
	removeLockedLayer: string;
	/** Description of the toolbar buttons that act on the current row. Placeholder: `{name}`. */
	layersTarget: string;
	/** Heading and `aria-label` of the Inspector. */
	inspector: string;
	/** Inspector section: the active scene (shown when nothing is selected). */
	sceneSection: string;
	/** Inspector section: the document. */
	documentSection: string;
	/** Inspector section: name, visibility and lock of the selection. */
	selectionSection: string;
	/** Inspector heading for several selected elements. Placeholder: `{count}`. */
	selectionCount: string;
	/** Inspector section: position, size, scale, rotation, skew, anchor. */
	transformSection: string;
	/** Inspector section: opacity and blend mode. */
	appearanceSection: string;
	/** Inspector section: shape-specific fields. */
	shapeSection: string;
	/** Inspector section: fill paint. */
	fillSection: string;
	/** Inspector section: stroke. */
	strokeSection: string;
	/** Inspector section: text style and paragraph. */
	textSection: string;
	/** Inspector section: image fit, tint and crop. */
	imageSection: string;
	/** Inspector section: video trim, speed, loop and sound (CF-303). */
	videoSection: string;
	/** Inspector section: audio trim, volume and fades (CF-304). */
	audioSection: string;
	/** Inspector section: SVG render mode and colours. */
	svgSection: string;
	/** Inspector section: filters. */
	filtersSection: string;
	/** Inspector section: mask. */
	maskSection: string;
	/** Field: element or scene name. */
	fieldName: string;
	/** Field: document title. */
	fieldTitle: string;
	/** Field: scene duration in ms. */
	fieldDuration: string;
	/** Field: background colour. */
	fieldBackground: string;
	/** Checkbox: the scene has its own size instead of the document's. */
	fieldCustomSize: string;
	/** Field: width (px). */
	fieldWidth: string;
	/** Field: height (px). */
	fieldHeight: string;
	/** Field: document frame rate. */
	fieldFps: string;
	/** Field: transition into the scene. */
	fieldTransition: string;
	/** Field: transition duration in ms. */
	fieldTransitionDuration: string;
	/** Field: colour of a fade-through-colour transition. */
	fieldTransitionColor: string;
	/** Field: direction of a slide or wipe transition. */
	fieldTransitionDirection: string;
	/** Transition direction (`left`): a slide or wipe comes in from the left edge. */
	directionLeft: string;
	/** Transition direction (`right`): from the right edge. */
	directionRight: string;
	/** Transition direction (`up`): from the top edge. */
	directionUp: string;
	/** Transition direction (`down`): from the bottom edge. */
	directionDown: string;
	/** Transition direction: B comes in from the top-left corner. */
	directionDiagonal: string;
	/** Field: easing of a transition's progress. */
	fieldTransitionEasing: string;
	/** Easing option: the kind's default. Placeholder: `{easing}` (the default's name). */
	easingDefault: string;
	/** Easing name. */
	easingLinear: string;
	/** Easing name. */
	easingEaseIn: string;
	/** Easing name. */
	easingEaseOut: string;
	/** Easing name. */
	easingEaseInOut: string;
	/** Easing name: a cubic bezier set through JSON or the API (shown, not selectable). */
	easingCustom: string;
	/** Full name of a slide or wipe (scene strip accessible name and tooltip). Placeholders: `{transition}`, `{direction}`. */
	transitionWithDirection: string;
	/** Short scene strip form of a slide or wipe: the kind and an arrow showing the way the incoming scene moves. Placeholders: `{transition}`, `{arrow}`. */
	transitionWithArrow: string;
	/** Field: x position (px). */
	fieldX: string;
	/** Field: y position (px). */
	fieldY: string;
	/** Field: horizontal scale. */
	fieldScaleX: string;
	/** Field: vertical scale. */
	fieldScaleY: string;
	/** Field: rotation (degrees). */
	fieldRotation: string;
	/** Field: horizontal skew (degrees). */
	fieldSkewX: string;
	/** Field: vertical skew (degrees). */
	fieldSkewY: string;
	/** Field: anchor x (0..1 of the box). */
	fieldAnchorX: string;
	/** Field: anchor y (0..1 of the box). */
	fieldAnchorY: string;
	/** Field: opacity (%). */
	fieldOpacity: string;
	/** Field: blend mode. */
	fieldBlendMode: string;
	/** Checkbox: the element is drawn. */
	fieldVisible: string;
	/** Checkbox: the element cannot be edited on the stage. */
	fieldLocked: string;
	/** Field: rectangle corner radius (px). */
	fieldCornerRadius: string;
	/** Field: number of points of a polygon or star. */
	fieldPoints: string;
	/** Field: star inner radius as a fraction of the outer one. */
	fieldInnerRatio: string;
	/** Field: fill kind. */
	fieldFillType: string;
	/** Fill type: no fill. */
	fillNone: string;
	/** Fill type: solid colour. */
	fillSolid: string;
	/** Fill type: linear gradient. */
	fillLinear: string;
	/** Fill type: radial gradient. */
	fillRadial: string;
	/** Field: solid fill colour. */
	fieldFillColor: string;
	/** Field: solid fill opacity (%). */
	fieldFillAlpha: string;
	/** Field: linear gradient angle (degrees). */
	fieldAngle: string;
	/** Field: gradient stop colour. Placeholder: `{number}`. */
	fieldStopColor: string;
	/** Field: gradient stop position (%). Placeholder: `{number}`. */
	fieldStopOffset: string;
	/** Note when the selected elements have different gradients. */
	gradientMixed: string;
	/** Checkbox: the element has a stroke. */
	fieldStroke: string;
	/** Field: stroke colour. */
	fieldStrokeColor: string;
	/** Field: stroke width (px). */
	fieldStrokeWidth: string;
	/** Field: dash pattern, lengths separated by spaces (empty = solid). */
	fieldStrokeDash: string;
	/** Description of the dash field. */
	dashHint: string;
	/** Field: line cap. */
	fieldStrokeCap: string;
	/** Line cap: flat. */
	capButt: string;
	/** Line cap or join: round. */
	capRound: string;
	/** Field: line join. */
	fieldStrokeJoin: string;
	/** Line join: sharp. */
	joinMiter: string;
	/** Field: font family. */
	fieldFontFamily: string;
	/** Field: font size (px). */
	fieldFontSize: string;
	/** Field: font weight (100-900). */
	fieldFontWeight: string;
	/** Checkbox: italic text. */
	fieldItalic: string;
	/** Field: text fill colour. */
	fieldTextFill: string;
	/** Field: letter spacing (px). */
	fieldLetterSpacing: string;
	/** Field: line height (multiple of the font size). */
	fieldLineHeight: string;
	/** Field: paragraph alignment. */
	fieldAlign: string;
	/** Alignment. */
	alignLeft: string;
	/** Alignment. */
	alignCenter: string;
	/** Alignment. */
	alignRight: string;
	/** Alignment. */
	alignJustify: string;
	/** Checkbox: the text box grows with its text. */
	fieldAutoHeight: string;
	/** Note in the text section while text is edited inline. */
	textTarget: string;
	/** Field: how the picture fills the image box. */
	fieldFit: string;
	/** Image fit: stretch. */
	fitFill: string;
	/** Image fit: contain. */
	fitContain: string;
	/** Image fit: cover. */
	fitCover: string;
	/** Field: tint colour. */
	fieldTint: string;
	/** Checkbox: the image is tinted. */
	fieldTintOn: string;
	/** Field: where the video starts in its media (ms). */
	fieldTrimIn: string;
	/** Field: where the video ends in its media (ms, 0 = the end). */
	fieldTrimOut: string;
	/** Description of the trim out field. */
	trimOutHint: string;
	/** Field: video playback speed (0.1 to 10). */
	fieldPlaybackRate: string;
	/** Checkbox: the video plays again from the trim in point. */
	fieldLoop: string;
	/** Checkbox: the video is silent. */
	fieldMuted: string;
	/** Field: loudness of an audio or video node in percent (100 = as recorded, up to 400; keyframable). */
	fieldVolume: string;
	/** Field: fade-in length in ms (0 = none). */
	fieldFadeIn: string;
	/** Field: fade-out length in ms (0 = none). */
	fieldFadeOut: string;
	/** Description of the audio trim out field. */
	audioTrimOutHint: string;
	/** Button: enter crop mode on the selected image (same as Crop). */
	editCrop: string;
	/** Button: remove the crop (same as Reset crop). */
	removeCrop: string;
	/** Field: how an SVG is drawn. */
	fieldRenderMode: string;
	/** SVG mode: vector. */
	modeVector: string;
	/** SVG mode: texture (picture). */
	modeTexture: string;
	/** Button: add a filter of the type picked in the next field. */
	addFilter: string;
	/** Field: type of the filter to add. */
	fieldFilterType: string;
	/** `aria-label` of one filter group. Placeholders: `{number}`, `{filter}`. */
	filterItem: string;
	/** Button: remove a filter. Placeholder: `{filter}`. */
	removeFilter: string;
	/** Button: apply a filter earlier. Placeholder: `{filter}`. */
	moveFilterUp: string;
	/** Button: apply a filter later. Placeholder: `{filter}`. */
	moveFilterDown: string;
	/** Note when a node has the most filters it may have. Placeholder: `{count}`. */
	filtersFull: string;
	/** Note in the filters section for several selected elements. */
	filtersOneOnly: string;
	/** Shown when the element has no filters. */
	noFilters: string;
	/** Filter field: blur radius (px). */
	fieldBlurStrength: string;
	/** Filter field. */
	fieldBrightness: string;
	/** Filter field. */
	fieldContrast: string;
	/** Filter field. */
	fieldSaturation: string;
	/** Filter field (degrees). */
	fieldHue: string;
	/** Filter field: the 20 numbers of a colour matrix, row by row. */
	fieldMatrix: string;
	/** Filter field: shadow colour. */
	fieldShadowColor: string;
	/** Filter field: shadow blur (px). */
	fieldShadowBlur: string;
	/** Filter field: shadow offset x (px). */
	fieldOffsetX: string;
	/** Filter field: shadow offset y (px). */
	fieldOffsetY: string;
	/** Filter field: shadow opacity (%). */
	fieldShadowAlpha: string;
	/** Filter field: chroma key colour. */
	fieldKeyColor: string;
	/** Filter field (0..1). */
	fieldSimilarity: string;
	/** Filter field (0..1). */
	fieldSmoothness: string;
	/** Filter field (0..1). */
	fieldSpill: string;
	/** Mask section: the element has no mask and masks nothing. */
	maskNone: string;
	/** Mask section: the element is masked. Placeholder: `{name}`. */
	maskedBy: string;
	/** Mask section: the element is a mask. Placeholder: `{count}`. */
	masksOthers: string;
	/** Checkbox: show the element only outside its mask. */
	fieldInverseMask: string;
	/** Button: the top-most selected shape masks the others (same as Use as mask). */
	maskWithTop: string;
	/** Button: remove masks (same as Release mask). */
	maskRemove: string;
	/** Description of a keyframed field: editing it sets a keyframe at the playhead. */
	keyframed: string;
	/** Accessible name of a keyframed field. Placeholder: `{label}`. */
	keyframedField: string;
	/** Error of a number field that does not hold a number. Placeholder: `{label}`. */
	invalidNumber: string;
	/** Error of the dash pattern field. Placeholder: `{label}`. */
	invalidDash: string;
	/** Error of the colour matrix field (not 20 numbers). Placeholder: `{label}`. */
	invalidMatrix: string;
	/** Note when every selected element is locked. */
	lockedNote: string;
	/** Status after an inspector edit was refused. Placeholder: `{error}`. */
	editFailed: string;
	/** Option: none. */
	noneOption: string;
	/** Templates panel title (CF-209). */
	templatesPanel: string;
	/** Templates panel: what variables do. */
	templatesHint: string;
	/** Label of the new variable's name field. */
	variableNameField: string;
	/** Label of the new variable's type select. */
	variableTypeField: string;
	/** Button: add the variable. */
	addVariable: string;
	/** Label of a variable's default editor. Placeholder: `{name}`. */
	variableDefault: string;
	/** Label of the rename field. Placeholder: `{name}`. */
	variableRename: string;
	/** Visible text of the Rename button. */
	renameShort: string;
	/** Accessible name of the Rename button. Placeholder: `{name}`. */
	renameVariable: string;
	/** Visible text of the Remove button. */
	removeShort: string;
	/** Accessible name of the Remove button. Placeholder: `{name}`. */
	removeVariable: string;
	/** Visible text of the button that removes a used variable and writes its default into each use. */
	removeInlineShort: string;
	/** Accessible name of that button. Placeholder: `{name}`. */
	removeVariableInline: string;
	/** Button: close a question without doing anything. */
	cancel: string;
	/** Question when removing a used variable. Placeholders: `{name}`, `{count}`. */
	variableInUse: string;
	/** Visible text of the Declare button of a used but undeclared name. */
	declareShort: string;
	/** Accessible name of the Declare button. Placeholder: `{name}`. */
	declareVariable: string;
	/** Heading of the used but undeclared names. */
	undeclaredHeading: string;
	/** How often a variable is used. Placeholder: `{count}`. */
	variableUses: string;
	/** Empty state. Placeholder: `{example}` (a placeholder such as `{{name}}`). */
	noVariables: string;
	/** Preview toggle (draws the stage with the preview values; the document is unchanged). */
	previewToggle: string;
	/** Label of a variable's preview value. Placeholder: `{name}`. */
	previewValue: string;
	/** Preview image option: use the default. */
	previewUseDefault: string;
	/** Error: empty name. */
	variableNameRequired: string;
	/** Error: name syntax. */
	invalidVariableName: string;
	/** Error: name taken. Placeholder: `{name}`. */
	variableNameTaken: string;
	/** Error: text longer than allowed. */
	invalidTextValue: string;
	/** Image select option: no image. */
	noImageOption: string;
	/** Visible text of the image upload button. */
	uploadImage: string;
	/** Accessible name of the image upload button. Placeholder: `{name}`. */
	uploadImageLabel: string;
	/** `aria-label` of the insert-placeholder button group. */
	insertPlaceholderGroup: string;
	/** Accessible name of an insert-placeholder button. Placeholder: `{placeholder}`. */
	insertPlaceholder: string;
	/** Hint while no text is being edited. */
	insertPlaceholderHint: string;
	/** Status after adding a variable. Placeholder: `{name}`. */
	variableAdded: string;
	/** Status after removing a variable. Placeholder: `{name}`. */
	variableRemoved: string;
	/** Status after renaming a variable. Placeholders: `{from}`, `{to}`. */
	variableRenamed: string;
	/** Inspector: fill colour variable select. */
	fieldFillVariable: string;
	/** Inspector: stroke colour variable select. */
	fieldStrokeVariable: string;
	/** Inspector: text colour variable select. */
	fieldTextFillVariable: string;
	/** Inspector: image variable select. */
	fieldImageVariable: string;
	/** Inspector note of a bound slot. Placeholder: `{name}`. */
	boundToVariable: string;
	/** Inspector: the "no variable" option of a variable select. */
	noVariableOption: string;
	/** Inspector note when several elements are selected and one of them binds the slot (its colour fields are read-only). */
	boundInSelection: string;
	/** Opacity field of a colour value (Templates panel, Inspector fade colour). Placeholder: `{label}` (the colour field's label). */
	variableOpacity: string;
	/** Studio text toolbar: the placeholder select next to the Insert placeholder button ({@link Messages.insertPlaceholderGroup}). */
	placeholderField: string;
	/** Names of the variable types. */
	variableTypes: Record<VariableType, string>;
	/** Names of the Elements panel's element kinds (button text; `{element}` of {@link Messages.insertElement}). */
	elementKinds: Record<ElementKind, string>;
	/** Names of the blend modes (Inspector). */
	blendModes: Record<BlendMode, string>;
	/** Names of the filter types (Inspector). */
	filterNames: Record<FilterType, string>;
	/** Timeline (CF-306): section title and its show / hide toggle (`aria-expanded`). */
	timeline: string;
	/** `aria-label` of the timeline's tracks tree. */
	timelineTracks: string;
	/** `aria-label` of the timeline toolbar. */
	timelineActions: string;
	/** Keyboard help of the tracks tree (its description). */
	timelineHelp: string;
	/** Zoom buttons of the timeline. */
	timelineZoomIn: string;
	timelineZoomOut: string;
	/** Fit the whole scene in the timeline width. */
	timelineZoomFit: string;
	/** `aria-label` of the time ruler (a slider that moves the playhead inside the scene). */
	timelinePlayhead: string;
	/** Toolbar: move the playhead to the previous / next keyframe of the current row. */
	timelinePreviousKeyframe: string;
	timelineNextKeyframe: string;
	/** Toolbar: add a keyframe at the playhead to the current row. */
	timelineAddKeyframe: string;
	/** Toolbar: delete the selected keyframes. */
	timelineDeleteKeyframes: string;
	/** Toolbar: open the easing editor for the selected keyframes. */
	timelineEditEasing: string;
	/** Toolbar: copy / paste keyframes (paste at the playhead). */
	timelineCopyKeyframes: string;
	timelinePasteKeyframes: string;
	/** Toolbar: remove the current row's clip window (shown for the whole scene). */
	timelineClearClip: string;
	/** Name of an element row. Placeholders: `{name}`, `{type}`, `{start}`, `{end}` (timecodes of its clip window). */
	timelineNodeRow: string;
	/** Name of a property row. Placeholders: `{property}`, `{name}`. */
	timelinePropertyRow: string;
	/** Name of a document audio track row. Placeholders: `{name}`, `{count}` (clips in this scene). */
	timelineAudioRow: string;
	/** Row name parts. Placeholder: `{count}`. */
	timelineRowKeyframes: string;
	timelineRowSelected: string;
	timelineRowLocked: string;
	timelineRowHidden: string;
	/** Row name part while its clip window is selected (arrows move it). */
	timelineRowClipSelected: string;
	/** Row name part when the clip windows of the groups above an element limit where it shows. Placeholders: `{start}`, `{end}`. */
	timelineRowLimited: string;
	/** Row name part when the clip windows of the groups above an element leave no time to show it. */
	timelineRowHiddenByGroup: string;
	/** Audio row name part while one of its clips is selected (arrows move it). Placeholders: `{position}`, `{time}` (its start). */
	timelineRowAudioClipSelected: string;
	/** Shown when the scene has no elements and the document no audio track. */
	timelineEmpty: string;
	/** Names of the keyframable properties (`blur`: a blur filter's radius). */
	keyframeProperties: Record<KeyframePropertyName, string>;
	/** Timeline status: keyframes moved. Placeholders: `{count}`, `{time}` (where the first one is now). */
	timelineMoved: string;
	/** Placeholder: `{count}`. */
	timelineDeleted: string;
	/** Placeholder: `{time}`. */
	timelineAdded: string;
	/** Placeholders: `{count}`, `{easing}`. */
	timelineEasingApplied: string;
	/** Placeholder: `{count}`. */
	timelineCopied: string;
	/** Placeholders: `{count}`, `{time}`. */
	timelinePasted: string;
	/** Paste with an empty keyframe clipboard. */
	timelinePasteEmpty: string;
	/** Placeholders: `{name}`, `{start}`, `{end}`. */
	timelineClipSet: string;
	/** Placeholder: `{name}`. */
	timelineClipCleared: string;
	/** Placeholders: `{name}` (track), `{time}`. */
	timelineAudioMoved: string;
	/** Space on an audio row selected a clip. Placeholders: `{name}` (track), `{position}`, `{count}`, `{time}` (its start). */
	timelineAudioClipSelected: string;
	/** Space on an audio row with no clip in this scene. Placeholder: `{name}`. */
	timelineAudioNoClips: string;
	/** Escape, a cancelled pointer or lost pointer capture ended a drag without changing anything. */
	timelineDragCancelled: string;
	/** A keyframe command without a selection. */
	timelineNoKeyframes: string;
	/** Placeholder: `{count}`. */
	timelineSelectedKeyframes: string;
	/** Placeholder: `{name}`. */
	timelineLockedRow: string;
	/** Placeholder: `{error}`. */
	timelineEditFailed: string;
	/** Easing editor (CF-306): dialog title. */
	easingEditorTitle: string;
	/** Easing editor description. */
	easingEditorNote: string;
	/** Shown when the selected keyframes have different easings. */
	easingMixed: string;
	/** `aria-label` of the curve preview. */
	easingCurve: string;
	/** Names of the two curve handles. */
	easingHandleStart: string;
	easingHandleEnd: string;
	/** Value of a handle. Placeholders: `{x}`, `{y}`. */
	easingHandleValue: string;
	/** Labels of the four numbers. */
	easingX1: string;
	easingY1: string;
	easingX2: string;
	easingY2: string;
	/** Placeholder: `{label}`. */
	easingRangeError: string;
	/** Placeholder: `{label}`. */
	easingNumberError: string;
	/** Applies the custom curve. */
	easingApply: string;
	/** Closes the easing editor. */
	easingClose: string;
	/** Inspector keyframe navigation (CF-306). Placeholder: `{label}` (the field). */
	keyframePrevious: string;
	keyframeNext: string;
	/** The add / remove keyframe toggle (`aria-pressed` when a keyframe is at the playhead). Placeholder: `{label}`. */
	keyframeToggle: string;
	/** Inspector Procedural section (CF-307): title. */
	proceduralSection: string;
	/** Shown when several elements are selected. */
	proceduralOneOnly: string;
	/** Preset select label. */
	fieldProceduralPreset: string;
	/** Seed field label. */
	fieldSeed: string;
	/** Reseed button text. */
	reseed: string;
	/** Reseed button `aria-label`. */
	reseedLabel: string;
	/** Note under a spectrum: its levels are synthetic. */
	spectrumSynthetic: string;
	/** Hint of a values list (a bar chart's `values`). */
	valuesHint: string;
	/** Hint of a colours list. */
	colorsHint: string;
	/** Hint of a labels list. */
	labelsHint: string;
	/** Error of a numbers list. Placeholder: `{label}`. */
	invalidValues: string;
	/** Error of a colours list. Placeholder: `{label}`. */
	invalidColors: string;
	/** Error of a list with too many items. Placeholders: `{label}`, `{count}` (the limit). */
	tooManyItems: string;
	/** Error of a text that is too long. Placeholders: `{label}`, `{count}` (the limit). */
	textTooLong: string;
	/** Procedural preset names (core `PROCEDURAL_PRESETS`). */
	proceduralPresets: Record<ProceduralPreset, string>;
	/** Procedural parameter labels. */
	proceduralParams: Record<ProceduralParamName, string>;
	/** Labels of the procedural choice options. */
	proceduralOptions: Record<ProceduralOptionName, string>;
	/** Inspector Effects section (CF-307): title. */
	effectsSection: string;
	/** Shown when several elements are selected. */
	effectsOneOnly: string;
	/** Shown without effects. */
	noEffects: string;
	/** An effect's list item name. Placeholders: `{number}` (1-based), `{phase}`, `{effect}`. */
	effectItem: string;
	/** Phase select label. */
	fieldEffectPhase: string;
	/** Preset select label. */
	fieldEffectPreset: string;
	/** Duration of an `in` / `out` effect (ms). */
	fieldEffectDuration: string;
	/** Period of a `loop` effect (ms). */
	fieldEffectPeriod: string;
	/** Delay (ms). */
	fieldEffectDelay: string;
	/** Amount (preset-dependent). */
	fieldEffectAmount: string;
	/** Add effect button. */
	addEffect: string;
	/** Placeholders: `{effect}` (the item name). */
	removeEffect: string;
	moveEffectUp: string;
	moveEffectDown: string;
	/** Placeholder: `{count}` (the limit). */
	effectsFull: string;
	/** Note under a typewriter effect of an element that is not text. */
	typewriterTextOnly: string;
	/** Effect phase names. */
	effectPhases: Record<EffectPhase, string>;
	/** Effect preset names. */
	effectPresets: Record<EffectPreset, string>;
	/** Timeline effect band title (CF-307). Placeholders: `{phase}`, `{effect}`, `{start}`, `{end}`. */
	timelineEffect: string;
	/** Inspector section of the scene's virtual camera (CF-309). */
	cameraSection: string;
	/** Checkbox turning the scene camera on and off. */
	cameraEnable: string;
	/** Camera rect fields (percent of the scene). */
	cameraX: string;
	cameraY: string;
	cameraWidth: string;
	cameraHeight: string;
	/** Name of the camera rect in the keyframe buttons (`{label}` of `keyframeToggle`, ...). */
	cameraFrame: string;
	/** "Keep scene aspect" checkbox of the camera fields. */
	cameraKeepAspect: string;
	/** Note when the camera's width and height differ (the output is stretched). */
	cameraStretched: string;
	/** Camera move preset select and its button. */
	cameraPreset: string;
	cameraPresetChoose: string;
	cameraApplyPreset: string;
	/** Button applying the scene's storyboard camera move. Placeholder: `{move}` (the preset name). */
	cameraApplyStoryboard: string;
	cameraReset: string;
	/** Status after a preset. Placeholder: `{preset}`. */
	cameraPresetApplied: string;
	/** Status when a typed camera field was moved back inside the scene. Placeholders: `{label}` (the field), `{value}` (the stored percent). */
	cameraClamped: string;
	/** Hint under the camera fields: how the stage frame works. */
	cameraHint: string;
	/** Header / stage toggle previewing the stage through the camera. */
	cameraView: string;
	/** Note on the stage while the camera view is on (the stage is view-only). */
	cameraViewNote: string;
	/** Tag of the camera frame on the stage. */
	cameraFrameTag: string;
	/** Accessible name of the stage camera frame. Placeholders: `{x}`, `{y}`, `{w}`, `{h}` (percent). */
	cameraFrameLabel: string;
	/** Accessible description of the stage camera frame (keys). */
	cameraFrameKeys: string;
	/** Timeline row of the camera keyframes. */
	cameraTrack: string;
	/** Title of a camera keyframe diamond on the timeline. Placeholder: `{time}`. */
	cameraKeyframe: string;
	/** Camera move preset names. */
	cameraPresets: Record<CameraPreset, string>;
	/** Storyboard views (CF-501): `aria-label` of the Studio's view switcher (tab list). */
	views: string;
	/** View switcher tabs: the editor, the board, the ekonte sheet and the animatic. */
	viewDesign: string;
	viewBoard: string;
	viewEkonte: string;
	viewAnimatic: string;
	/** Label of the timing notation select of the storyboard views. */
	timingMode: string;
	/** Timing notations: decimal seconds (`3.5s`), seconds plus frames (`3+12`). */
	timingSeconds: string;
	timingSecFrames: string;
	/** A cut by its label. Placeholder: `{cut}`. */
	cutName: string;
	/** Alternative text of a cut's picture. Placeholder: `{cut}`. */
	cutPicture: string;
	/** Shown in place of a picture that is still being drawn. */
	pictureLoading: string;
	/** Shown in place of a picture that could not be drawn. */
	pictureFailed: string;
	/** Tag of a cut that reuses a picture (bank shot). */
	reuseTag: string;
	/** Shot size names (storyboard `shotSize` codes). */
	shotSizes: Record<ShotSize, string>;
	/** Camera angle names (storyboard `cameraAngle` codes). */
	cameraAngles: Record<CameraAngle, string>;
	/** Camera move names (storyboard `cameraMove` codes). */
	cameraMoves: Record<CameraMoveType, string>;
	/** Board view heading. */
	boardTitle: string;
	/** `aria-label` of the board's list of cuts. */
	boardCuts: string;
	/** Summary next to the board and ekonte headings. Placeholders: `{count}` (cuts, plural), `{duration}`. */
	boardSummary: string;
	/** Accessible name of a board card. Placeholders: `{cut}`, `{name}`, `{duration}`, `{transition}`. */
	boardCard: string;
	/** Keyboard help of the board (also its list's description). */
	boardKeys: string;
	/** Buttons moving the active cut. */
	moveCutEarlier: string;
	moveCutLater: string;
	/** Announcement after a move. Placeholders: `{cut}`, `{position}`, `{total}`. */
	cutMoved: string;
	/** `aria-label` of the cut numbering group. */
	cutNumbering: string;
	/** Renumber button and its option (keep set numbers, number only the blank cuts). */
	renumberCuts: string;
	keepCutNumbers: string;
	/** Status after renumbering, and when every number was already right. */
	cutsRenumbered: string;
	cutsAlreadyNumbered: string;
	/** Ekonte view heading and its table caption. */
	ekonteTitle: string;
	ekonteCaption: string;
	/** Ekonte columns: CUT, PICTURE, ACTION / CAMERA, DIALOGUE / SE / BGM, TIME. */
	colCut: string;
	colPicture: string;
	colAction: string;
	colDialogue: string;
	colTime: string;
	/** Editable ekonte fields. */
	fieldAction: string;
	fieldDialogue: string;
	fieldSound: string;
	fieldTelop: string;
	cutDuration: string;
	/** Accessible name of a field in a row. Placeholders: `{field}`, `{cut}`. */
	fieldInCut: string;
	/** Error under a duration that cannot be read. */
	durationInvalid: string;
	/** Where a cut starts on the timeline. Placeholder: `{time}`. */
	cutStart: string;
	/** Button on an ekonte picture that selects the cut. Placeholder: `{cut}`. */
	selectCut: string;
	/** Status when an edit was refused. Placeholder: `{error}`. */
	editRefused: string;
	/** Animatic view heading. */
	animaticTitle: string;
	/** Accessible name of the animatic picture. Placeholder: `{cut}`. */
	animaticPicture: string;
	/** Transport buttons of the animatic. */
	previousCut: string;
	nextCut: string;
	/** Captions toggle (`aria-pressed`). */
	captions: string;
	/** Current cut of the animatic. Placeholders: `{cut}`, `{position}`, `{total}`. */
	animaticPosition: string;
	/** Keyboard help of the animatic. */
	animaticKeys: string;
	/** `aria-label` of the animatic's list of cuts, and a cut button in it. Placeholders: `{cut}`, `{duration}`. */
	animaticCuts: string;
	animaticGoToCut: string;
	/** Per-layer parallax depth label in LayersPanel. */
	layerParallax: string;
	/** Short parallax preset badges (BG / MG / FG). */
	parallaxBgPreset: string;
	parallaxMgPreset: string;
	parallaxFgPreset: string;
	/** Optional per-layer action button labels. */
	layerAiEdit: string;
	layerDecompose: string;
	layerExportPng: string;
	/** Read-only AI provenance section in Inspector. */
	aiProvenanceTitle: string;
	aiProvenanceModel: string;
	aiProvenancePrompt: string;
	aiProvenanceResolution: string;
	/** Button to decompose a selected SvgNode into native editable layers. */
	convertSvgToLayers: string;
	/** Status message after converting an SvgNode to editable layers. */
	convertSvgSuccess: string;
}

/** Partial overrides accepted by every component; the records (`transitions`, `nodeTypes`, `elementKinds`, `blendModes`, `filterNames`, `variableTypes`, `keyframeProperties`, `proceduralPresets`, `proceduralParams`, `proceduralOptions`, `effectPhases`, `effectPresets`, `cameraPresets`, `shotSizes`, `cameraAngles`, `cameraMoves`) are merged key by key. */
export type MessageOverrides = Partial<Omit<Messages, NestedKey>> & { [K in NestedKey]?: Partial<Messages[K]> };

/** English messages (the default). */
export const en: Messages = Object.freeze({
	untitled: 'Untitled',
	untitledScene: 'Scene {number}',
	toolbar: 'Document actions',
	undo: 'Undo',
	redo: 'Redo',
	exportPng: 'Export PNG',
	exportJson: 'Export JSON',
	exportSvg: 'Export SVG',
	exportSvgWarnings: 'SVG exported; {count} element(s) could not be drawn as in the editor: {names}',
	exportPdf: 'Export PDF',
	exportPdfProgress: 'Exporting PDF: page {page} of {total}…',
	exportPdfDone: 'Exported {name} ({pages, plural, one {# page} other {# pages}})',
	exportPdfWarnings: 'Exported {name}; {count} element(s) look different in the PDF: {names}',
	exporting: 'Exporting…',
	exportFailed: 'Export failed: {error}',
	exportHyperframes: 'Export HyperFrames',
	exportHyperframesProgress: 'Building the HyperFrames project… {loaded} of {total} files',
	exportHyperframesZipping: 'Zipping the HyperFrames project…',
	exportHyperframesDone: 'HyperFrames project exported: {name}',
	exportHyperframesMissingFonts: 'HyperFrames export failed: no font files for {families}. Add the fonts to the document and try again.',
	exportHyperframesMissingAssets: 'HyperFrames export failed: {count, plural, one {# media file} other {# media files}} could not be read.',
	exportHyperframesTitle: 'Export HyperFrames project',
	exportHyperframesMode: 'Mode',
	exportHyperframesExact: 'Exact (canvas)',
	exportHyperframesExactNote: 'The CanvasForge runtime draws every frame into a canvas, exactly as in the editor. The scene is not editable as HTML.',
	exportHyperframesEditable: 'Editable (HTML + Web Animations)',
	exportHyperframesEditableNote: 'Positioned HTML and SVG animated by the browser’s Web Animations, which you can edit in HyperFrames. No third-party script. Small differences from the editor are possible.',
	exportHyperframesChecking: 'Checking which elements can be written as HTML…',
	exportHyperframesRasterized: '{count, plural, one {# element is} other {# elements are}} drawn as images (not editable as HTML):',
	exportHyperframesReasonModel3d: '3D',
	exportHyperframesReasonProcedural: 'procedural',
	exportHyperframesReasonChromaKey: 'chroma key',
	exportHyperframesReasonMask: 'mask',
	exportHyperframesReasonMediaSize: 'video size unknown',
	exportHyperframesTransitionFallback: '{count, plural, one {# transition is} other {# transitions are}} drawn as a crossfade.',
	exportHyperframesAllEditable: 'Every element is written as HTML.',
	exportHyperframesCancel: 'Cancel',
	exportHyperframesStart: 'Export',
	exportHyperframesRasterProgress: 'Drawing elements as images… {loaded} of {total}',
	exportHyperframesBlendIsolated: '{count, plural, one {# blended element mixes} other {# blended elements mix}} only with its group or layer in HTML, not with everything behind it.',
	exportHyperframesStop: 'Cancel HyperFrames export',
	exportHyperframesCancelled: 'HyperFrames export cancelled',
	exportVideo: 'Export video',
	exportVideoTitle: 'Export video',
	exportVideoNote: 'The whole document with its sound, {width} × {height} at {fps} fps, levelled to −14 LUFS. Edits made while it exports are not included.',
	exportVideoFormat: 'Format',
	exportVideoMp4: 'MP4',
	exportVideoWebm: 'WebM',
	exportVideoChecking: 'Checking which formats this browser can encode…',
	exportVideoUnavailable: '{format} is not available in this browser.',
	exportVideoStart: 'Export',
	exportVideoCancel: 'Cancel export',
	exportVideoClose: 'Close',
	exportVideoProgressLabel: 'Export progress',
	exportVideoProgress: 'Frame {done} of {total}',
	exportVideoAudio: 'Mixing the sound…',
	exportVideoFinalize: 'Finishing the file…',
	exportVideoDone: 'Video exported: {name}',
	exportVideoCancelled: 'Export cancelled',
	exportVideoLoadFailed: 'Video export could not be loaded. Reload the page and try again.',
	exportVideoTooLarge: 'This video would be about {size} MB, too large to build in memory. Use a browser that can save files directly (such as Chrome or Edge), or export a shorter or smaller video.',
	exportVideoSaved: 'Video saved: {name}',
	loading: 'Loading the editor…',
	loadFailed: 'The editor could not start: {error}',
	replaceFailed: 'The new document could not be opened: {error}',
	stage: 'Canvas preview: {scene}',
	canvasArea: 'Canvas editing area. Arrow keys move the selection; Ctrl+A or Cmd+A selects all; Escape clears.',
	selectionActions: 'Selection actions',
	group: 'Group',
	ungroup: 'Ungroup',
	useAsMask: 'Use as mask',
	releaseMask: 'Release mask',
	deleteSelection: 'Delete selected',
	snapToGuides: 'Snap to guides',
	crop: 'Crop',
	resetCrop: 'Reset crop',
	cropNeedsSize: 'Cropping needs the image size (width and height) in its asset.',
	cropStart: 'Cropping {name}: drag to move the image in its frame, drag a corner to resize it, Enter or Escape when done',
	cropEnd: 'Finished cropping {name}.',
	textToolbar: 'Text formatting',
	bold: 'Bold',
	italic: 'Italic',
	underline: 'Underline',
	strikethrough: 'Strikethrough',
	fontSize: 'Size',
	textColor: 'Text colour',
	backgroundColor: 'Highlight colour',
	highlight: 'Highlight',
	mixed: 'Mixed',
	mixedField: '{label} (mixed)',
	noneField: '{label} (not applied)',
	textEditStart: 'Editing text in {name}. Escape or a click outside finishes; Ctrl or Cmd with B, I or U formats the selection; Alt+F10 moves to the formatting toolbar.',
	textEditEnd: 'Finished editing text in {name}.',
	textEditor: 'Text',
	importSvg: 'Import SVG',
	importedSvg: 'Imported {name}.',
	importedSvgCleaned: 'Imported {name}. Unsafe or unsupported content was removed.',
	importSvgFailed: 'The SVG could not be imported: {error}',
	svgErrorEmpty: 'The SVG could not be imported: the file is empty.',
	svgErrorTooLarge: 'The SVG could not be imported: the file is too large.',
	svgErrorTooComplex: 'The SVG could not be imported: it is too complex.',
	svgErrorMalformed: 'The SVG could not be imported: the file is damaged or not valid XML.',
	svgErrorNotSvg: 'The SVG could not be imported: the file is not an SVG.',
	svgErrorNoLayer: 'The SVG could not be imported: this scene has no visible, unlocked layer.',
	svgImportBusy: 'An SVG is still being imported. Try again when it is done.',
	svgColors: 'SVG colours',
	svgColor: 'Colour {number} ({color})',
	resetSvgColors: 'Reset colours',
	selectionNone: 'No elements selected',
	selectionOne: '1 element selected: {name}',
	selectionMany: '{count} elements selected',
	groupName: 'Group',
	nodeTypes: Object.freeze({
		group: 'group',
		shape: 'shape',
		path: 'path',
		text: 'text',
		image: 'image',
		svg: 'SVG',
		video: 'video',
		audio: 'audio',
		model3d: '3D model',
		procedural: 'procedural'
	}),
	playback: 'Playback',
	play: 'Play',
	pause: 'Pause',
	seek: 'Playhead',
	timecode: '{current} of {total}',
	scenes: 'Scenes',
	sceneActions: 'Scene actions',
	sceneItem: 'Scene {number}: {name}, {duration}, {transition}',
	addScene: 'Add scene',
	duplicateScene: 'Duplicate',
	deleteScene: 'Delete',
	moveSceneLeft: 'Move scene left',
	moveSceneRight: 'Move scene right',
	transitions: Object.freeze({
		cut: 'Cut',
		crossfade: 'Crossfade',
		zoom: 'Zoom',
		iris: 'Iris',
		glitch: 'Glitch',
		cube3d: 'Cube',
		flip3d: 'Flip',
		door3d: 'Door',
		fade_color: 'Fade through colour',
		slide: 'Slide',
		wipe: 'Wipe'
	}),
	elementsPanel: 'Elements',
	insertElement: 'Insert {element}',
	insertImage: 'Image',
	insertImageLabel: 'Insert image from a file',
	insertSvgLabel: 'Insert SVG file',
	imageLimits: 'PNG, JPEG, GIF or WebP, up to 25 MB. The picture is stored in the document.',
	newText: 'Text',
	insertedElement: 'Inserted {name}.',
	insertNoLayer: 'Nothing was inserted: this scene has no visible, unlocked layer.',
	imageErrorTooLarge: 'The image could not be inserted: the file is larger than 25 MB.',
	imageErrorUnsupported: 'The image could not be inserted: use a PNG, JPEG, GIF or WebP file.',
	imageErrorDecode: 'The image could not be inserted: the file is damaged or cannot be read.',
	insertVideo: 'Video',
	insertVideoLabel: 'Insert video from a file',
	videoLimits: 'WebM or MP4, up to {maxMb} MB and {maxMinutes} minutes.',
	videoErrorTooLarge: 'The video could not be inserted: the file is larger than {maxMb} MB.',
	videoErrorTooLong: 'The video could not be inserted: it is longer than {maxMinutes} minutes.',
	videoErrorUnsupported: 'The video could not be inserted: use a WebM or MP4 file this browser can play.',
	videoErrorDecode: 'The video could not be inserted: the file is damaged or cannot be read.',
	insertAudio: 'Audio',
	insertAudioLabel: 'Insert audio from a file',
	audioLimits: 'WAV, MP3, Ogg, WebM or M4A, up to {maxMb} MB and {maxMinutes} minutes.',
	audioErrorTooLarge: 'The audio could not be inserted: the file is larger than {maxMb} MB.',
	audioErrorTooLong: 'The audio could not be inserted: it is longer than {maxMinutes} minutes.',
	audioLimitsSeconds: 'WAV, MP3, Ogg, WebM or M4A, up to {maxMb} MB and {maxSeconds} seconds.',
	audioErrorTooLongSeconds: 'The audio could not be inserted: it is longer than {maxSeconds} seconds.',
	audioErrorUnsupported: 'The audio could not be inserted: use a WAV, MP3, Ogg, WebM or M4A file this browser can play.',
	audioErrorDecode: 'The audio could not be inserted: the file is damaged or cannot be read.',
	insertModel3d: '3D model',
	insertModel3dLabel: 'Insert a 3D model from a file',
	model3dLimits: 'GLB, single-file glTF or OBJ, up to {maxMb} MB.',
	model3dErrorTooLarge: 'The 3D model is larger than {maxMb} MB.',
	model3dErrorUnsupported: 'This file is not a GLB, glTF or OBJ model, or 3D is not available.',
	model3dErrorTooComplex: 'The 3D model has too many triangles (500,000 at most).',
	model3dErrorExternal: 'The glTF refers to files outside itself. Use a .glb or a .gltf with embedded data.',
	model3dErrorDecoder: 'The 3D model is compressed (Draco or KTX2) and no decoder is set up.',
	model3dErrorDecode: 'The 3D model could not be inserted: the file is damaged or cannot be read.',
	model3dErrorDamaged: 'The 3D model file is damaged or cannot be read.',
	model3dErrorMissingAsset: 'The 3D model file is missing from the document.',
	model3dErrorLoad: 'The 3D model file could not be loaded.',
	model3dWarnManyTriangles: 'The 3D model has more than 200,000 triangles and may draw slowly.',
	model3dWarnTextureDownscaled: 'Textures larger than {maxPx} px were scaled down.',
	model3dWarnCompressedTexture: 'Compressed textures larger than {maxPx} px could not be scaled down and may use a lot of memory.',
	model3dWarnClipMissing: 'The chosen animation clip is not in the model; it is shown in its rest pose.',
	model3dSection: '3D',
	fieldModelSource: 'Model',
	fieldRotX: 'Rotation X (°)',
	fieldRotY: 'Rotation Y (°)',
	fieldRotZ: 'Rotation Z (°)',
	fieldSpinAxis: 'Spin axis',
	fieldSpinSpeed: 'Spin (°/s)',
	axisX: 'X',
	axisY: 'Y',
	axisZ: 'Z',
	fieldFov: 'Field of view (°)',
	fieldCameraDistance: 'Camera distance',
	fieldEnvironment: 'Lighting',
	environmentRoom: 'Room',
	environmentNone: 'Plain lights',
	fieldMaterialColorOn: 'Override colour',
	fieldMaterialColor: 'Colour',
	fieldMetalness: 'Metalness',
	fieldRoughness: 'Roughness',
	fieldWireframe: 'Wireframe',
	fieldClip: 'Animation',
	clipFirst: 'First clip',
	model3dLoading: 'Loading the model…',
	model3dFailed: 'This model cannot be drawn. {error}',
	insertFailed: 'Nothing was inserted: {error}',
	layersPanel: 'Layers',
	layersHelp: 'Up and Down move between items, Right and Left open or close a group, Enter or Space selects, Shift or Ctrl adds to the selection, F2 renames, Alt with Up or Down moves an item forward or back, Alt with Right or Left moves it into the group above or out of its group, Delete removes it.',
	layersActions: 'Layer actions',
	untitledLayer: 'Layer {number}',
	layerType: 'layer',
	guideLayerType: 'guide layer',
	treeItem: '{name}, {type}{states}',
	stateHidden: 'hidden',
	stateLocked: 'locked',
	stateMask: 'mask of {count}',
	stateMasked: 'masked by {name}',
	stateMaskedInverse: 'masked outside {name}',
	toggleVisible: 'Visible: {name}',
	toggleLocked: 'Locked: {name}',
	expandItem: 'Expand {name}',
	collapseItem: 'Collapse {name}',
	renameItem: 'Name of {name}',
	rename: 'Rename',
	showHide: 'Visible',
	lockUnlock: 'Locked',
	bringForward: 'Bring forward',
	sendBackward: 'Send backward',
	removeItem: 'Remove',
	groupSelection: 'Group selection',
	ungroupSelection: 'Ungroup selection',
	emptyScene: 'This scene has no layers.',
	addLayer: 'Add layer',
	removeLockedLayer: '{name} is locked or holds locked elements. Unlock them to remove it.',
	layersTarget: 'Acts on {name}',
	inspector: 'Inspector',
	sceneSection: 'Scene',
	documentSection: 'Document',
	selectionSection: 'Element',
	selectionCount: '{count} elements',
	transformSection: 'Transform',
	appearanceSection: 'Appearance',
	shapeSection: 'Shape',
	fillSection: 'Fill',
	strokeSection: 'Stroke',
	textSection: 'Text style',
	imageSection: 'Image',
	videoSection: 'Video',
	audioSection: 'Audio',
	svgSection: 'SVG',
	filtersSection: 'Filters',
	maskSection: 'Mask',
	fieldName: 'Name',
	fieldTitle: 'Title',
	fieldDuration: 'Duration (ms)',
	fieldBackground: 'Background',
	fieldCustomSize: 'Own canvas dimensions',
	fieldWidth: 'Width',
	fieldHeight: 'Height',
	fieldFps: 'Frame rate (fps)',
	fieldTransition: 'Transition in',
	fieldTransitionDuration: 'Transition duration (ms)',
	fieldTransitionColor: 'Transition colour',
	fieldTransitionDirection: 'Direction',
	directionLeft: 'From the left',
	directionRight: 'From the right',
	directionUp: 'From the top',
	directionDown: 'From the bottom',
	directionDiagonal: 'From the top-left corner',
	fieldTransitionEasing: 'Easing',
	easingDefault: 'Default ({easing})',
	easingLinear: 'Linear',
	easingEaseIn: 'Ease in',
	easingEaseOut: 'Ease out',
	easingEaseInOut: 'Ease in and out',
	easingCustom: 'Custom curve',
	transitionWithDirection: '{transition} ({direction})',
	transitionWithArrow: '{transition} {arrow}',
	fieldX: 'X',
	fieldY: 'Y',
	fieldScaleX: 'Scale X',
	fieldScaleY: 'Scale Y',
	fieldRotation: 'Rotation (°)',
	fieldSkewX: 'Skew X (°)',
	fieldSkewY: 'Skew Y (°)',
	fieldAnchorX: 'Anchor X',
	fieldAnchorY: 'Anchor Y',
	fieldOpacity: 'Opacity (%)',
	fieldBlendMode: 'Blend mode',
	fieldVisible: 'Shown',
	fieldLocked: 'Lock editing',
	fieldCornerRadius: 'Corner radius',
	fieldPoints: 'Points',
	fieldInnerRatio: 'Inner radius ratio',
	fieldFillType: 'Fill type',
	fillNone: 'None',
	fillSolid: 'Solid colour',
	fillLinear: 'Linear gradient',
	fillRadial: 'Radial gradient',
	fieldFillColor: 'Fill colour',
	fieldFillAlpha: 'Fill opacity (%)',
	fieldAngle: 'Gradient angle (°)',
	fieldStopColor: 'Stop {number} colour',
	fieldStopOffset: 'Stop {number} position (%)',
	gradientMixed: 'The selected elements have different gradients: select one to edit its stops.',
	fieldStroke: 'Stroke enabled',
	fieldStrokeColor: 'Stroke colour',
	fieldStrokeWidth: 'Stroke width',
	fieldStrokeDash: 'Dash pattern',
	dashHint: 'Lengths in px separated by spaces, for example 8 4. Empty for a solid line.',
	fieldStrokeCap: 'Line ends',
	capButt: 'Flat',
	capRound: 'Round',
	fieldStrokeJoin: 'Corners',
	joinMiter: 'Sharp',
	fieldFontFamily: 'Font',
	fieldFontSize: 'Font size',
	fieldFontWeight: 'Weight',
	fieldItalic: 'Slanted (italic)',
	fieldTextFill: 'Text fill',
	fieldLetterSpacing: 'Letter spacing',
	fieldLineHeight: 'Line height',
	fieldAlign: 'Alignment',
	alignLeft: 'Left',
	alignCenter: 'Centre',
	alignRight: 'Right',
	alignJustify: 'Justify',
	fieldAutoHeight: 'Grow with text',
	textTarget: 'Applies to the selected text.',
	fieldFit: 'Fit',
	fitFill: 'Stretch',
	fitContain: 'Fit inside',
	fitCover: 'Fill the frame',
	fieldTint: 'Tint colour',
	fieldTintOn: 'Tinted',
	fieldTrimIn: 'Trim in (ms)',
	fieldTrimOut: 'Trim out (ms)',
	trimOutHint: '0 plays to the end of the video.',
	fieldPlaybackRate: 'Speed',
	fieldLoop: 'Loop',
	fieldMuted: 'Muted',
	fieldVolume: 'Volume (%)',
	fieldFadeIn: 'Fade in (ms)',
	fieldFadeOut: 'Fade out (ms)',
	audioTrimOutHint: '0 plays to the end of the audio.',
	editCrop: 'Edit crop',
	removeCrop: 'Remove crop',
	fieldRenderMode: 'Render as',
	modeVector: 'Vector',
	modeTexture: 'Texture',
	addFilter: 'Add filter',
	fieldFilterType: 'New filter type',
	filterItem: 'Filter {number}: {filter}',
	removeFilter: 'Remove {filter}',
	moveFilterUp: 'Move {filter} earlier',
	moveFilterDown: 'Move {filter} later',
	filtersFull: 'An element can have at most {count} filters.',
	filtersOneOnly: 'Select one element to edit its filters.',
	noFilters: 'No filters.',
	fieldBlurStrength: 'Blur radius',
	fieldBrightness: 'Brightness',
	fieldContrast: 'Contrast',
	fieldSaturation: 'Saturation',
	fieldHue: 'Hue shift (°)',
	fieldMatrix: 'Matrix (20 numbers)',
	fieldShadowColor: 'Shadow colour',
	fieldShadowBlur: 'Shadow blur',
	fieldOffsetX: 'Offset X',
	fieldOffsetY: 'Offset Y',
	fieldShadowAlpha: 'Shadow opacity (%)',
	fieldKeyColor: 'Key colour',
	fieldSimilarity: 'Similarity',
	fieldSmoothness: 'Smoothness',
	fieldSpill: 'Spill reduction',
	maskNone: 'No mask.',
	maskedBy: 'Masked by {name}.',
	masksOthers: 'Mask of {count} element(s).',
	fieldInverseMask: 'Show outside the mask',
	maskWithTop: 'Mask with top shape',
	maskRemove: 'Remove mask',
	keyframed: 'Animated: a change sets a keyframe at the playhead.',
	keyframedField: '{label} (animated)',
	invalidNumber: '{label}: enter a number.',
	invalidDash: '{label}: enter lengths in px separated by spaces, or leave it empty.',
	invalidMatrix: '{label}: enter exactly 20 numbers separated by spaces.',
	lockedNote: 'Locked elements cannot be edited here. Unlock them first.',
	editFailed: 'The change could not be applied: {error}',
	noneOption: 'None',
	templatesPanel: 'Templates',
	templatesHint: 'Variables fill text placeholders, images and colours each time the template is used.',
	variableNameField: 'New variable name',
	variableTypeField: 'Type',
	addVariable: 'Add variable',
	variableDefault: 'Default of {name}',
	variableRename: 'New name for {name}',
	renameShort: 'Rename',
	renameVariable: 'Rename {name}',
	removeShort: 'Remove',
	removeVariable: 'Remove {name}',
	removeInlineShort: 'Remove, keep default',
	removeVariableInline: 'Remove {name} and put its default in each place it is used',
	cancel: 'Cancel',
	variableInUse: '{name} is used {count} time(s). Remove it and put its default in each place?',
	declareShort: 'Declare',
	declareVariable: 'Declare {name}',
	undeclaredHeading: 'Used but not declared',
	variableUses: 'Used {count} time(s)',
	noVariables: 'No variables yet. Add one here, or type a placeholder such as {example} in a text.',
	previewToggle: 'Preview with values',
	previewValue: 'Preview value of {name}',
	previewUseDefault: 'Default',
	variableNameRequired: 'Enter a name.',
	invalidVariableName: 'A name starts with a letter or "_" and uses only letters, digits, "_", "." and "-".',
	variableNameTaken: '{name} is already declared or used.',
	invalidTextValue: 'Enter at most 20,000 characters.',
	noImageOption: 'No image',
	uploadImage: 'Upload…',
	uploadImageLabel: 'Upload an image as the default of {name}',
	insertPlaceholderGroup: 'Insert placeholder',
	insertPlaceholder: 'Insert {placeholder} at the text caret',
	insertPlaceholderHint: 'Edit a text on the stage to insert placeholders at the caret.',
	variableAdded: 'Added {name}.',
	variableRemoved: 'Removed {name}.',
	variableRenamed: 'Renamed {from} to {to}.',
	fieldFillVariable: 'Fill variable',
	fieldStrokeVariable: 'Stroke variable',
	fieldTextFillVariable: 'Text colour variable',
	fieldImageVariable: 'Image variable',
	boundToVariable: 'Bound to {name}: change its default in Templates.',
	noVariableOption: 'None',
	boundInSelection: 'A selected element takes this colour from a variable: select it alone to unbind it.',
	variableOpacity: '{label}: opacity (%)',
	placeholderField: 'Placeholder',
	variableTypes: Object.freeze({ text: 'Text', image: 'Image', color: 'Colour' }),
	elementKinds: Object.freeze({ rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Star', line: 'Line', arrow: 'Arrow', text: 'Text', chart: 'Chart', particles: 'Particles', spectrum: 'Spectrum', cube: 'Cube', torus: 'Torus', crystal: 'Crystal', mockup: 'Mockup', svg: 'SVG' }),
	blendModes: Object.freeze({ normal: 'Normal', multiply: 'Multiply', screen: 'Screen', add: 'Add', overlay: 'Overlay' }),
	filterNames: Object.freeze({ blur: 'Blur', color: 'Colour adjustment', color_matrix: 'Colour matrix', drop_shadow: 'Drop shadow', chroma_key: 'Chroma key' }),
	timeline: 'Timeline',
	timelineTracks: 'Tracks',
	timelineActions: 'Timeline actions',
	timelineHelp:
		'Up and Down move between rows; Right and Left open or close an element. Alt+Left and Alt+Right select the previous or next keyframe of the row (Shift adds it). On a row with selected keyframes, arrows move the selection by one frame (Shift: 10 frames), Home and End to the scene start or end, Enter edits their easing. K adds a keyframe at the playhead, Delete removes the selected ones. Space selects the row’s clip window: arrows move it, [ and ] set its start or end to the playhead, Delete clears it; on an audio track Space selects the next clip and arrows move it. Escape cancels a drag, then clears the selection. H shows or hides, L locks. Ctrl+C and Ctrl+V copy and paste keyframes at the playhead; + and - zoom.',
	timelineZoomIn: 'Zoom in',
	timelineZoomOut: 'Zoom out',
	timelineZoomFit: 'Fit',
	timelinePlayhead: 'Playhead in this scene',
	timelinePreviousKeyframe: 'Previous keyframe',
	timelineNextKeyframe: 'Next keyframe',
	timelineAddKeyframe: 'Add keyframe',
	timelineDeleteKeyframes: 'Delete keyframes',
	timelineEditEasing: 'Easing',
	timelineCopyKeyframes: 'Copy',
	timelinePasteKeyframes: 'Paste',
	timelineClearClip: 'Clear clip window',
	timelineNodeRow: '{name}, {type}, shown {start} to {end}',
	timelinePropertyRow: '{property} of {name}',
	timelineAudioRow: '{name}, audio track, {count, plural, one {# clip} other {# clips}} in this scene',
	timelineRowKeyframes: '{count, plural, one {# keyframe} other {# keyframes}}',
	timelineRowSelected: '{count} selected',
	timelineRowLocked: 'locked',
	timelineRowHidden: 'hidden',
	timelineRowClipSelected: 'clip window selected',
	timelineRowLimited: 'its group shows it only from {start} to {end}',
	timelineRowHiddenByGroup: 'its group’s clip window hides it',
	timelineRowAudioClipSelected: 'clip {position} selected, starts at {time}',
	timelineEmpty: 'This scene has no elements yet.',
	keyframeProperties: Object.freeze({
		'transform.x': 'X',
		'transform.y': 'Y',
		'transform.scaleX': 'Scale X',
		'transform.scaleY': 'Scale Y',
		'transform.rotation': 'Rotation',
		'transform.skewX': 'Skew X',
		'transform.skewY': 'Skew Y',
		opacity: 'Opacity',
		volume: 'Volume',
		rotX: 'Rotation X',
		rotY: 'Rotation Y',
		rotZ: 'Rotation Z',
		blur: 'Blur'
	}),
	timelineMoved: '{count, plural, one {# keyframe moved to {time}} other {# keyframes moved; the first is at {time}}}',
	timelineDeleted: '{count, plural, one {# keyframe} other {# keyframes}} deleted',
	timelineAdded: 'Keyframe added at {time}',
	timelineEasingApplied: 'Easing of {count, plural, one {# keyframe} other {# keyframes}}: {easing}',
	timelineCopied: '{count, plural, one {# keyframe} other {# keyframes}} copied',
	timelinePasted: '{count, plural, one {# keyframe} other {# keyframes}} pasted at {time}',
	timelinePasteEmpty: 'Copy keyframes first.',
	timelineClipSet: '{name} shown from {start} to {end}',
	timelineClipCleared: '{name} shown for the whole scene',
	timelineAudioMoved: '{name}: the clip starts at {time}',
	timelineAudioClipSelected: '{name}: clip {position} of {count} selected, starts at {time}',
	timelineAudioNoClips: '{name} has no clip in this scene.',
	timelineDragCancelled: 'Drag cancelled',
	timelineNoKeyframes: 'Select keyframes first.',
	timelineSelectedKeyframes: '{count, plural, one {# keyframe} other {# keyframes}} selected',
	timelineLockedRow: '{name} is locked.',
	timelineEditFailed: 'Could not change the timeline: {error}',
	easingEditorTitle: 'Keyframe easing',
	easingEditorNote: 'Shapes the motion from each selected keyframe to the next one.',
	easingMixed: 'The selected keyframes have different easings.',
	easingCurve: 'Curve preview',
	easingHandleStart: 'First handle',
	easingHandleEnd: 'Second handle',
	easingHandleValue: 'x {x}, y {y}',
	easingX1: 'x1',
	easingY1: 'y1',
	easingX2: 'x2',
	easingY2: 'y2',
	easingRangeError: '{label} must be between 0 and 1.',
	easingNumberError: '{label} must be a number.',
	easingApply: 'Apply curve',
	easingClose: 'Close',
	keyframePrevious: 'Previous keyframe of {label}',
	keyframeNext: 'Next keyframe of {label}',
	keyframeToggle: 'Keyframe of {label} at the playhead',
	proceduralSection: 'Procedural',
	proceduralOneOnly: 'Select one procedural element to edit its parameters.',
	fieldProceduralPreset: 'Kind',
	fieldSeed: 'Seed',
	reseed: 'Reseed',
	reseedLabel: 'New random seed',
	spectrumSynthetic: 'The bars follow a seeded synthetic animation; they do not react to audio.',
	valuesHint: 'Numbers separated by commas, or {{name}} of a text variable.',
	colorsHint: 'Colours such as #4f6bed, separated by commas.',
	labelsHint: 'Texts separated by commas.',
	invalidValues: '{label} must be numbers separated by commas.',
	invalidColors: '{label} must be colours such as #4f6bed separated by commas.',
	tooManyItems: '{label} can have at most {count} items.',
	textTooLong: '{label} can be at most {count} characters.',
	proceduralPresets: Object.freeze({ 'bar-chart': 'Bar chart', particles: 'Particles', spectrum: 'Spectrum' }),
	proceduralParams: Object.freeze({
		values: 'Values',
		labels: 'Labels',
		colors: 'Colours',
		gap: 'Gap (%)',
		radius: 'Corner radius',
		max: 'Scale top (0 = auto)',
		growMs: 'Grow in (ms)',
		staggerMs: 'Stagger (ms)',
		axis: 'Axis',
		axisColor: 'Axis colour',
		labelColor: 'Label colour',
		labelSize: 'Label size',
		font: 'Label font',
		count: 'Count',
		emitter: 'Emitter',
		direction: 'Direction (°)',
		spread: 'Spread (°)',
		speed: 'Speed',
		gravity: 'Gravity',
		lifetimeMs: 'Lifetime (ms)',
		size: 'Size',
		sizeJitter: 'Size variation (%)',
		fade: 'Fade (%)',
		shape: 'Shape',
		bars: 'Bars',
		minLevel: 'Lowest level (%)',
		lineWidth: 'Line width'
	}),
	proceduralOptions: Object.freeze({
		baseline: 'Baseline',
		none: 'None',
		area: 'Area',
		point: 'Point',
		line: 'Bottom edge',
		ring: 'Ring',
		circle: 'Circle',
		square: 'Square',
		bars: 'Bars',
		mirror: 'Mirrored',
		wave: 'Wave'
	}),
	effectsSection: 'Effects',
	effectsOneOnly: 'Select one element to edit its effects.',
	noEffects: 'No effects.',
	effectItem: 'Effect {number}: {phase} {effect}',
	fieldEffectPhase: 'Phase',
	fieldEffectPreset: 'Effect',
	fieldEffectDuration: 'Duration (ms)',
	fieldEffectPeriod: 'Period (ms)',
	fieldEffectDelay: 'Delay (ms)',
	fieldEffectAmount: 'Amount',
	addEffect: 'Add effect',
	removeEffect: 'Remove {effect}',
	moveEffectUp: 'Move {effect} earlier',
	moveEffectDown: 'Move {effect} later',
	effectsFull: 'An element can have at most {count} effects.',
	typewriterTextOnly: 'Typewriter reveals text elements only.',
	effectPhases: Object.freeze({ in: 'In', loop: 'Loop', out: 'Out' }),
	effectPresets: Object.freeze({
		fade: 'Fade',
		slide_up: 'Slide up',
		zoom: 'Zoom',
		spin: 'Spin',
		typewriter: 'Typewriter',
		float: 'Float',
		pulse: 'Pulse',
		orbit: 'Orbit',
		bounce: 'Bounce'
	}),
	timelineEffect: '{phase} {effect}: {start} to {end}',
	cameraSection: 'Camera',
	cameraEnable: 'Virtual camera',
	cameraX: 'Camera X (%)',
	cameraY: 'Camera Y (%)',
	cameraWidth: 'Camera width (%)',
	cameraHeight: 'Camera height (%)',
	cameraFrame: 'camera frame',
	cameraKeepAspect: 'Keep scene aspect',
	cameraStretched: 'Width and height differ, so the output is stretched.',
	cameraPreset: 'Camera move',
	cameraPresetChoose: 'Choose a move',
	cameraApplyPreset: 'Apply move',
	cameraApplyStoryboard: 'Apply storyboard move ({move})',
	cameraReset: 'Reset camera',
	cameraPresetApplied: 'Camera move applied: {preset}.',
	cameraClamped: '{label} was kept inside the scene: {value} %.',
	cameraHint: 'Drag the frame on the stage to move it, a corner to resize it (Shift frees the aspect, Alt resizes from the centre). Playback and exports show what the frame shows.',
	cameraView: 'Camera view',
	cameraViewNote: 'Camera view: the stage shows the output. Turn it off to edit.',
	cameraFrameTag: 'Camera',
	cameraFrameLabel: 'Camera frame: {x}% from the left, {y}% from the top, {w}% wide, {h}% high',
	cameraFrameKeys: 'Arrow keys move the frame (Shift: larger steps); plus and minus resize it.',
	cameraTrack: 'Camera',
	cameraKeyframe: 'Camera keyframe at {time}',
	cameraPresets: Object.freeze({
		'push-in': 'Push in',
		'pull-out': 'Pull out',
		'pan-left': 'Pan left',
		'pan-right': 'Pan right',
		'tilt-up': 'Tilt up',
		'tilt-down': 'Tilt down'
	}),
	views: 'Views',
	viewDesign: 'Design',
	viewBoard: 'Board',
	viewEkonte: 'Ekonte',
	viewAnimatic: 'Animatic',
	timingMode: 'Timing',
	timingSeconds: 'Seconds (3.5s)',
	timingSecFrames: 'Seconds + frames (3+12)',
	cutName: 'Cut {cut}',
	cutPicture: 'Picture of cut {cut}',
	pictureLoading: 'Drawing…',
	pictureFailed: 'No picture',
	reuseTag: 'Reuse',
	shotSizes: Object.freeze({ EWS: 'Extreme wide', WS: 'Wide', MLS: 'Medium long', MS: 'Medium', MCU: 'Medium close-up', CU: 'Close-up', ECU: 'Extreme close-up', INSERT: 'Insert' }),
	cameraAngles: Object.freeze({ eye: 'Eye level', high: 'High angle', low: 'Low angle', birds_eye: "Bird's-eye", worms_eye: "Worm's-eye", dutch: 'Dutch angle', ots: 'Over the shoulder', pov: 'Point of view' }),
	cameraMoves: Object.freeze({
		static: 'Static',
		pan_left: 'Pan left',
		pan_right: 'Pan right',
		tilt_up: 'Tilt up',
		tilt_down: 'Tilt down',
		dolly_in: 'Dolly in',
		dolly_out: 'Dolly out',
		truck_left: 'Truck left',
		truck_right: 'Truck right',
		zoom_in: 'Zoom in',
		zoom_out: 'Zoom out',
		handheld: 'Handheld',
		follow: 'Follow'
	}),
	boardTitle: 'Board',
	boardCuts: 'Cuts',
	boardSummary: '{count, plural, one {# cut} other {# cuts}} · {duration}',
	boardCard: 'Cut {cut}: {name}, {duration}, {transition}',
	boardKeys: 'Arrow keys move between cuts, Enter selects one, Alt with an arrow key moves it earlier or later. Cuts can also be dragged.',
	moveCutEarlier: 'Move cut earlier',
	moveCutLater: 'Move cut later',
	cutMoved: 'Cut {cut} moved to position {position} of {total}.',
	cutNumbering: 'Cut numbers',
	renumberCuts: 'Renumber cuts',
	keepCutNumbers: 'Keep set numbers',
	cutsRenumbered: 'Cuts renumbered.',
	cutsAlreadyNumbered: 'Cut numbers are already in order.',
	ekonteTitle: 'Ekonte',
	ekonteCaption: 'Ekonte sheet, one row per cut',
	colCut: 'Cut',
	colPicture: 'Picture',
	colAction: 'Action / camera',
	colDialogue: 'Dialogue / sound',
	colTime: 'Time',
	fieldAction: 'Action',
	fieldDialogue: 'Dialogue',
	fieldSound: 'Sound (SE / BGM)',
	fieldTelop: 'Telop',
	cutDuration: 'Duration',
	fieldInCut: '{field}, cut {cut}',
	durationInvalid: 'Type a duration such as 3.5, 3.5s or 3+12 (0.2 s to 10 min).',
	cutStart: 'Starts at {time}',
	selectCut: 'Select cut {cut}',
	editRefused: 'The change was not saved: {error}',
	animaticTitle: 'Animatic',
	animaticPicture: 'Animatic, cut {cut}',
	previousCut: 'Previous cut',
	nextCut: 'Next cut',
	captions: 'Captions',
	animaticPosition: 'Cut {cut} ({position} of {total})',
	animaticKeys: 'Space or K plays and pauses, Left and Right arrows go to the previous or next cut, comma and period step one frame, Home and End go to the start and the end.',
	animaticCuts: 'Cuts',
	animaticGoToCut: 'Go to cut {cut}, {duration}',
	layerParallax: 'Parallax',
	parallaxBgPreset: 'BG',
	parallaxMgPreset: 'MG',
	parallaxFgPreset: 'FG',
	layerAiEdit: 'Edit layer with AI',
	layerDecompose: 'Decompose layer',
	layerExportPng: 'Export layer PNG',
	aiProvenanceTitle: 'AI Provenance',
	aiProvenanceModel: 'Model',
	aiProvenancePrompt: 'Prompt',
	aiProvenanceResolution: 'Resolution',
	convertSvgToLayers: 'Convert SVG to Editable Layers',
	convertSvgSuccess: 'Converted SVG into editable layers.'
});

/** Japanese messages. */
export const ja: Messages = Object.freeze({
	untitled: '無題',
	untitledScene: 'シーン {number}',
	toolbar: 'ドキュメント操作',
	undo: '元に戻す',
	redo: 'やり直す',
	exportPng: 'PNG を書き出す',
	exportJson: 'JSON を書き出す',
	exportSvg: 'SVG を書き出す',
	exportSvgWarnings: 'SVG を書き出しました。{count} 個の要素はエディターと同じには描けませんでした: {names}',
	exportPdf: 'PDF を書き出す',
	exportPdfProgress: 'PDF を書き出し中: {page} / {total} ページ…',
	exportPdfDone: '{name} を書き出しました ({pages} ページ)',
	exportPdfWarnings: '{name} を書き出しました。{count} 個の要素は PDF で見た目が異なります: {names}',
	exporting: '書き出し中…',
	exportFailed: '書き出しに失敗しました: {error}',
	exportHyperframes: 'HyperFrames を書き出す',
	exportHyperframesProgress: 'HyperFrames プロジェクトを作成中… {loaded} / {total} ファイル',
	exportHyperframesZipping: 'HyperFrames プロジェクトを ZIP にまとめています…',
	exportHyperframesDone: 'HyperFrames プロジェクトを書き出しました: {name}',
	exportHyperframesMissingFonts: 'HyperFrames の書き出しに失敗しました: {families} のフォントファイルがありません。ドキュメントにフォントを追加してからもう一度お試しください。',
	exportHyperframesMissingAssets: 'HyperFrames の書き出しに失敗しました: {count} 個のメディアファイルを読み込めませんでした。',
	exportHyperframesTitle: 'HyperFrames プロジェクトを書き出す',
	exportHyperframesMode: 'モード',
	exportHyperframesExact: '正確（キャンバス）',
	exportHyperframesExactNote: 'CanvasForge のランタイムがすべてのフレームをキャンバスに描き、エディターと同じ見た目になります。HTML としては編集できません。',
	exportHyperframesEditable: '編集可能（HTML + Web Animations）',
	exportHyperframesEditableNote: '配置済みの HTML と SVG をブラウザーの Web Animations で動かします。HyperFrames で編集できます。外部スクリプトは使いません。エディターとわずかに異なる場合があります。',
	exportHyperframesChecking: 'HTML として書き出せる要素を確認しています…',
	exportHyperframesRasterized: '{count} 個の要素は画像として描かれます（HTML としては編集できません）:',
	exportHyperframesReasonModel3d: '3D',
	exportHyperframesReasonProcedural: 'プロシージャル',
	exportHyperframesReasonChromaKey: 'クロマキー',
	exportHyperframesReasonMask: 'マスク',
	exportHyperframesReasonMediaSize: '動画のサイズが不明',
	exportHyperframesTransitionFallback: '{count} 個のトランジションはクロスフェードとして描かれます。',
	exportHyperframesAllEditable: 'すべての要素が HTML として書き出されます。',
	exportHyperframesCancel: 'キャンセル',
	exportHyperframesStart: '書き出す',
	exportHyperframesRasterProgress: '要素を画像として描いています… {loaded} / {total}',
	exportHyperframesBlendIsolated: 'ブレンドモードを持つ {count} 個の要素は、HTML ではグループまたはレイヤーの中だけで合成され、背後のすべてとは合成されません。',
	exportHyperframesStop: 'HyperFrames の書き出しをキャンセル',
	exportHyperframesCancelled: 'HyperFrames の書き出しをキャンセルしました',
	exportVideo: '動画を書き出す',
	exportVideoTitle: '動画を書き出す',
	exportVideoNote: 'ドキュメント全体を音声付きで、{width} × {height}、{fps} fps、−14 LUFS の音量で書き出します。書き出し中の編集は含まれません。',
	exportVideoFormat: '形式',
	exportVideoMp4: 'MP4',
	exportVideoWebm: 'WebM',
	exportVideoChecking: 'このブラウザーで書き出せる形式を確認しています…',
	exportVideoUnavailable: '{format} はこのブラウザーでは使えません。',
	exportVideoStart: '書き出す',
	exportVideoCancel: '書き出しを中止',
	exportVideoClose: '閉じる',
	exportVideoProgressLabel: '書き出しの進行状況',
	exportVideoProgress: '{total} フレーム中 {done} フレーム',
	exportVideoAudio: '音声をミックスしています…',
	exportVideoFinalize: 'ファイルを仕上げています…',
	exportVideoDone: '動画を書き出しました: {name}',
	exportVideoCancelled: '書き出しを中止しました',
	exportVideoLoadFailed: '動画の書き出し機能を読み込めませんでした。ページを再読み込みしてもう一度お試しください。',
	exportVideoTooLarge: 'この動画は約 {size} MB になり、メモリー内で作成するには大きすぎます。ファイルに直接保存できるブラウザー（Chrome や Edge など）を使うか、短く小さい動画にしてください。',
	exportVideoSaved: '動画を保存しました: {name}',
	loading: 'エディターを読み込んでいます…',
	loadFailed: 'エディターを起動できませんでした: {error}',
	replaceFailed: '新しいドキュメントを開けませんでした: {error}',
	stage: 'キャンバスのプレビュー: {scene}',
	canvasArea: 'キャンバスの編集エリア。矢印キーで選択範囲を移動、Ctrl+A または Cmd+A ですべて選択、Esc で選択を解除します。',
	selectionActions: '選択範囲の操作',
	group: 'グループ化',
	ungroup: 'グループ解除',
	useAsMask: 'マスクとして使用',
	releaseMask: 'マスクを解除',
	deleteSelection: '選択した要素を削除',
	snapToGuides: 'ガイドにスナップ',
	crop: 'トリミング',
	resetCrop: 'トリミングをリセット',
	cropNeedsSize: 'トリミングするには、アセットに画像のサイズ（幅と高さ）が必要です。',
	cropStart: '{name} をトリミング中: ドラッグで枠内の画像を移動、角をドラッグで拡大・縮小、Enter または Esc で終了',
	cropEnd: '{name} のトリミングを終了しました。',
	textToolbar: '文字の書式',
	bold: '太字',
	italic: '斜体',
	underline: '下線',
	strikethrough: '取り消し線',
	fontSize: 'サイズ',
	textColor: '文字の色',
	backgroundColor: 'マーカーの色',
	highlight: 'マーカー',
	mixed: '混在',
	mixedField: '{label}（混在）',
	noneField: '{label}（未適用）',
	textEditStart: '{name} のテキストを編集中: Esc または枠の外をクリックで終了、Ctrl または Cmd と B・I・U で選択範囲を太字・斜体・下線にします。Alt+F10 で書式ツールバーに移動します。',
	textEditEnd: '{name} のテキスト編集を終了しました。',
	textEditor: 'テキスト',
	importSvg: 'SVGを読み込む',
	importedSvg: '{name}を読み込みました。',
	importedSvgCleaned: '{name}を読み込みました。安全でない内容や未対応の内容は取り除きました。',
	importSvgFailed: 'SVGを読み込めませんでした: {error}',
	svgErrorEmpty: 'SVGを読み込めませんでした: ファイルが空です。',
	svgErrorTooLarge: 'SVGを読み込めませんでした: ファイルが大きすぎます。',
	svgErrorTooComplex: 'SVGを読み込めませんでした: 内容が複雑すぎます。',
	svgErrorMalformed: 'SVGを読み込めませんでした: ファイルが壊れているか、正しいXMLではありません。',
	svgErrorNotSvg: 'SVGを読み込めませんでした: SVGファイルではありません。',
	svgErrorNoLayer: 'SVGを読み込めませんでした: このシーンには表示中でロックされていないレイヤーがありません。',
	svgImportBusy: '別のSVGを読み込み中です。完了してからもう一度お試しください。',
	svgColors: 'SVGの色',
	svgColor: '色{number}（{color}）',
	resetSvgColors: '色をリセット',
	selectionNone: '要素が選択されていません',
	selectionOne: '1 個の要素を選択中: {name}',
	selectionMany: '{count} 個の要素を選択中',
	groupName: 'グループ',
	nodeTypes: Object.freeze({
		group: 'グループ',
		shape: '図形',
		path: 'パス',
		text: 'テキスト',
		image: '画像',
		svg: 'SVG',
		video: '動画',
		audio: '音声',
		model3d: '3D モデル',
		procedural: 'プロシージャル'
	}),
	playback: '再生',
	play: '再生',
	pause: '一時停止',
	seek: '再生位置',
	timecode: '{current} / {total}',
	scenes: 'シーン',
	sceneActions: 'シーンの操作',
	sceneItem: 'シーン {number}: {name}、{duration}、{transition}',
	addScene: 'シーンを追加',
	duplicateScene: '複製',
	deleteScene: '削除',
	moveSceneLeft: 'シーンを左へ移動',
	moveSceneRight: 'シーンを右へ移動',
	transitions: Object.freeze({
		cut: 'カット',
		crossfade: 'クロスフェード',
		zoom: 'ズーム',
		iris: 'アイリス',
		glitch: 'グリッチ',
		cube3d: 'キューブ',
		flip3d: 'フリップ',
		door3d: 'ドア',
		fade_color: '色を経由してフェード',
		slide: 'スライド',
		wipe: 'ワイプ'
	}),
	elementsPanel: '要素',
	insertElement: '{element}を挿入',
	insertImage: '画像',
	insertImageLabel: 'ファイルから画像を挿入',
	insertSvgLabel: 'SVGファイルを挿入',
	imageLimits: 'PNG・JPEG・GIF・WebP、25 MB まで。画像はドキュメント内に保存されます。',
	newText: 'テキスト',
	insertedElement: '{name}を挿入しました。',
	insertNoLayer: '挿入できませんでした: このシーンには表示中でロックされていないレイヤーがありません。',
	imageErrorTooLarge: '画像を挿入できませんでした: ファイルが 25 MB を超えています。',
	imageErrorUnsupported: '画像を挿入できませんでした: PNG・JPEG・GIF・WebP ファイルを使ってください。',
	imageErrorDecode: '画像を挿入できませんでした: ファイルが壊れているか読み込めません。',
	insertVideo: '動画',
	insertVideoLabel: 'ファイルから動画を挿入',
	videoLimits: 'WebM・MP4、{maxMb} MB・{maxMinutes} 分まで。',
	videoErrorTooLarge: '動画を挿入できませんでした: ファイルが {maxMb} MB を超えています。',
	videoErrorTooLong: '動画を挿入できませんでした: {maxMinutes} 分を超えています。',
	videoErrorUnsupported: '動画を挿入できませんでした: このブラウザで再生できる WebM または MP4 ファイルを使ってください。',
	videoErrorDecode: '動画を挿入できませんでした: ファイルが壊れているか読み込めません。',
	insertAudio: '音声',
	insertAudioLabel: 'ファイルから音声を挿入',
	audioLimits: 'WAV・MP3・Ogg・WebM・M4A、{maxMb} MB・{maxMinutes} 分まで。',
	audioErrorTooLarge: '音声を挿入できませんでした: ファイルが {maxMb} MB を超えています。',
	audioErrorTooLong: '音声を挿入できませんでした: {maxMinutes} 分を超えています。',
	audioLimitsSeconds: 'WAV・MP3・Ogg・WebM・M4A、{maxMb} MB・{maxSeconds} 秒まで。',
	audioErrorTooLongSeconds: '音声を挿入できませんでした: {maxSeconds} 秒を超えています。',
	audioErrorUnsupported: '音声を挿入できませんでした: このブラウザで再生できる WAV・MP3・Ogg・WebM・M4A ファイルを使ってください。',
	audioErrorDecode: '音声を挿入できませんでした: ファイルが壊れているか読み込めません。',
	insertModel3d: '3D モデル',
	insertModel3dLabel: 'ファイルから 3D モデルを挿入',
	model3dLimits: 'GLB、単一ファイルの glTF、OBJ、{maxMb} MB まで。',
	model3dErrorTooLarge: '3D モデルが {maxMb} MB を超えています。',
	model3dErrorUnsupported: 'GLB・glTF・OBJ のモデルではないか、3D が使えません。',
	model3dErrorTooComplex: '3D モデルの三角形が多すぎます (最大 500,000)。',
	model3dErrorExternal: 'glTF が外部ファイルを参照しています。.glb かデータ埋め込みの .gltf を使ってください。',
	model3dErrorDecoder: '3D モデルが圧縮 (Draco・KTX2) されていて、デコーダーが設定されていません。',
	model3dErrorDecode: '3D モデルを挿入できませんでした: ファイルが壊れているか読み込めません。',
	model3dErrorDamaged: '3D モデルのファイルが壊れているか読み込めません。',
	model3dErrorMissingAsset: '3D モデルのファイルがドキュメントにありません。',
	model3dErrorLoad: '3D モデルのファイルを読み込めませんでした。',
	model3dWarnManyTriangles: '3D モデルの三角形が 200,000 を超えているため、描画が遅くなることがあります。',
	model3dWarnTextureDownscaled: '{maxPx} px を超えるテクスチャを縮小しました。',
	model3dWarnCompressedTexture: '{maxPx} px を超える圧縮テクスチャは縮小できないため、メモリを多く使うことがあります。',
	model3dWarnClipMissing: '選んだアニメーションクリップがモデルにないため、基本の姿勢で表示しています。',
	model3dSection: '3D',
	fieldModelSource: 'モデル',
	fieldRotX: '回転 X (°)',
	fieldRotY: '回転 Y (°)',
	fieldRotZ: '回転 Z (°)',
	fieldSpinAxis: '自動回転の軸',
	fieldSpinSpeed: '自動回転 (°/秒)',
	axisX: 'X',
	axisY: 'Y',
	axisZ: 'Z',
	fieldFov: '画角 (°)',
	fieldCameraDistance: 'カメラ距離',
	fieldEnvironment: 'ライティング',
	environmentRoom: 'ルーム',
	environmentNone: 'シンプルなライト',
	fieldMaterialColorOn: '色を上書き',
	fieldMaterialColor: '色',
	fieldMetalness: 'メタリック',
	fieldRoughness: 'ラフネス',
	fieldWireframe: 'ワイヤーフレーム',
	fieldClip: 'アニメーション',
	clipFirst: '最初のクリップ',
	model3dLoading: 'モデルを読み込み中…',
	model3dFailed: 'このモデルは描画できません。{error}',
	insertFailed: '挿入できませんでした: {error}',
	layersPanel: 'レイヤー',
	layersHelp: '上下キーで項目を移動、左右キーでグループを開閉、Enter または Space で選択、Shift または Ctrl で選択に追加、F2 で名前を変更、Alt と上下キーで前面・背面へ移動、Alt と左右キーで上のグループに入れる・グループから出す、Delete で削除します。',
	layersActions: 'レイヤーの操作',
	untitledLayer: 'レイヤー {number}',
	layerType: 'レイヤー',
	guideLayerType: 'ガイドレイヤー',
	treeItem: '{name}、{type}{states}',
	stateHidden: '非表示',
	stateLocked: 'ロック中',
	stateMask: '{count} 個の要素のマスク',
	stateMasked: '{name} でマスク',
	stateMaskedInverse: '{name} の外側でマスク',
	toggleVisible: '表示: {name}',
	toggleLocked: 'ロック: {name}',
	expandItem: '{name} を展開',
	collapseItem: '{name} を折りたたむ',
	renameItem: '{name} の名前',
	rename: '名前を変更',
	showHide: '表示',
	lockUnlock: 'ロック',
	bringForward: '前面へ',
	sendBackward: '背面へ',
	removeItem: '削除する',
	groupSelection: '選択をグループ化',
	ungroupSelection: '選択のグループを解除',
	emptyScene: 'このシーンにはレイヤーがありません。',
	addLayer: 'レイヤーを追加',
	removeLockedLayer: '{name} はロックされているか、ロックされた要素を含んでいます。削除するにはロックを解除してください。',
	layersTarget: '対象: {name}',
	inspector: 'インスペクター',
	sceneSection: 'シーン',
	documentSection: 'ドキュメント',
	selectionSection: '要素',
	selectionCount: '{count} 個の要素',
	transformSection: '変形',
	appearanceSection: '外観',
	shapeSection: '図形',
	fillSection: '塗り',
	strokeSection: '線',
	textSection: 'テキストのスタイル',
	imageSection: '画像',
	videoSection: '動画',
	audioSection: '音声',
	svgSection: 'SVG',
	filtersSection: 'フィルター',
	maskSection: 'マスク',
	fieldName: '名前',
	fieldTitle: 'タイトル',
	fieldDuration: '長さ（ミリ秒）',
	fieldBackground: '背景',
	fieldCustomSize: '独自のキャンバス寸法',
	fieldWidth: '幅',
	fieldHeight: '高さ',
	fieldFps: 'フレームレート（fps）',
	fieldTransition: '開始トランジション',
	fieldTransitionDuration: 'トランジションの長さ（ミリ秒）',
	fieldTransitionColor: 'トランジションの色',
	fieldTransitionDirection: '方向',
	directionLeft: '左から',
	directionRight: '右から',
	directionUp: '上から',
	directionDown: '下から',
	directionDiagonal: '左上の角から',
	fieldTransitionEasing: 'イージング',
	easingDefault: '既定（{easing}）',
	easingLinear: 'リニア',
	easingEaseIn: 'イーズイン',
	easingEaseOut: 'イーズアウト',
	easingEaseInOut: 'イーズインアウト',
	easingCustom: 'カスタムカーブ',
	transitionWithDirection: '{transition}（{direction}）',
	transitionWithArrow: '{transition} {arrow}',
	fieldX: 'X',
	fieldY: 'Y',
	fieldScaleX: '拡大率 X',
	fieldScaleY: '拡大率 Y',
	fieldRotation: '回転（°）',
	fieldSkewX: '傾斜 X（°）',
	fieldSkewY: '傾斜 Y（°）',
	fieldAnchorX: '基準点 X',
	fieldAnchorY: '基準点 Y',
	fieldOpacity: '不透明度（%）',
	fieldBlendMode: '描画モード',
	fieldVisible: '表示する',
	fieldLocked: '編集をロック',
	fieldCornerRadius: '角の半径',
	fieldPoints: '頂点の数',
	fieldInnerRatio: '内側の半径の比率',
	fieldFillType: '塗りの種類',
	fillNone: 'なし',
	fillSolid: '単色',
	fillLinear: '線形グラデーション',
	fillRadial: '円形グラデーション',
	fieldFillColor: '塗りの色',
	fieldFillAlpha: '塗りの不透明度（%）',
	fieldAngle: 'グラデーションの角度（°）',
	fieldStopColor: '分岐点 {number} の色',
	fieldStopOffset: '分岐点 {number} の位置（%）',
	gradientMixed: '選択した要素のグラデーションが異なります。分岐点を編集するには 1 つを選択してください。',
	fieldStroke: '線を引く',
	fieldStrokeColor: '線の色',
	fieldStrokeWidth: '線の幅',
	fieldStrokeDash: '破線のパターン',
	dashHint: 'px 単位の長さをスペース区切りで入力（例: 8 4）。空欄で実線。',
	fieldStrokeCap: '線端',
	capButt: '平ら',
	capRound: '丸',
	fieldStrokeJoin: '角',
	joinMiter: 'とがった角',
	fieldFontFamily: 'フォント',
	fieldFontSize: '文字サイズ',
	fieldFontWeight: '太さ',
	fieldItalic: '斜体にする',
	fieldTextFill: '文字の塗り',
	fieldLetterSpacing: '文字間隔',
	fieldLineHeight: '行の高さ',
	fieldAlign: '配置',
	alignLeft: '左揃え',
	alignCenter: '中央揃え',
	alignRight: '右揃え',
	alignJustify: '両端揃え',
	fieldAutoHeight: 'テキストに合わせて高さを調整',
	textTarget: '選択中の文字に適用されます。',
	fieldFit: 'サイズ調整',
	fitFill: '引き伸ばす',
	fitContain: '枠内に収める',
	fitCover: '枠を埋める',
	fieldTint: '色合い',
	fieldTintOn: '色合いを付ける',
	fieldTrimIn: '開始位置 (ms)',
	fieldTrimOut: '終了位置 (ms)',
	trimOutHint: '0 にすると動画の最後まで再生します。',
	fieldPlaybackRate: '再生速度',
	fieldLoop: 'ループ',
	fieldMuted: 'ミュート',
	fieldVolume: '音量 (%)',
	fieldFadeIn: 'フェードイン (ms)',
	fieldFadeOut: 'フェードアウト (ms)',
	audioTrimOutHint: '0 にすると音声の最後まで再生します。',
	editCrop: 'トリミングを編集',
	removeCrop: 'トリミングを解除',
	fieldRenderMode: '描画方法',
	modeVector: 'ベクター',
	modeTexture: 'テクスチャ',
	addFilter: 'フィルターを追加',
	fieldFilterType: '追加するフィルターの種類',
	filterItem: 'フィルター {number}: {filter}',
	removeFilter: '{filter} を削除',
	moveFilterUp: '{filter} を前へ',
	moveFilterDown: '{filter} を後へ',
	filtersFull: '1 つの要素に付けられるフィルターは最大 {count} 個です。',
	filtersOneOnly: 'フィルターを編集するには要素を 1 つ選択してください。',
	noFilters: 'フィルターはありません。',
	fieldBlurStrength: 'ぼかしの半径',
	fieldBrightness: '明るさ',
	fieldContrast: 'コントラスト',
	fieldSaturation: '彩度',
	fieldHue: '色相の回転（°）',
	fieldMatrix: '行列（20 個の数値）',
	fieldShadowColor: '影の色',
	fieldShadowBlur: '影のぼかし',
	fieldOffsetX: 'オフセット X',
	fieldOffsetY: 'オフセット Y',
	fieldShadowAlpha: '影の不透明度（%）',
	fieldKeyColor: 'キーの色',
	fieldSimilarity: '類似度',
	fieldSmoothness: '滑らかさ',
	fieldSpill: 'スピル除去',
	maskNone: 'マスクはありません。',
	maskedBy: '{name} でマスクされています。',
	masksOthers: '{count} 個の要素のマスクです。',
	fieldInverseMask: 'マスクの外側を表示',
	maskWithTop: '最前面の図形でマスク',
	maskRemove: 'マスクを外す',
	keyframed: 'アニメーションあり: 変更すると再生位置にキーフレームを設定します。',
	keyframedField: '{label}（アニメーション）',
	invalidNumber: '{label}: 数値を入力してください。',
	invalidDash: '{label}: px 単位の長さをスペース区切りで入力するか、空欄にしてください。',
	invalidMatrix: '{label}: スペース区切りで数値をちょうど 20 個入力してください。',
	lockedNote: 'ロックされた要素はここでは編集できません。先にロックを解除してください。',
	editFailed: '変更を適用できませんでした: {error}',
	noneOption: 'なし',
	templatesPanel: 'テンプレート',
	templatesHint: '変数は、テンプレートを使うたびにテキストのプレースホルダー、画像、色を埋めます。',
	variableNameField: '新しい変数の名前',
	variableTypeField: '種類',
	addVariable: '変数を追加',
	variableDefault: '{name} の既定値',
	variableRename: '{name} の新しい名前',
	renameShort: '名前を変更',
	renameVariable: '{name} の名前を変更',
	removeShort: '削除',
	removeVariable: '{name} を削除',
	removeInlineShort: '削除して既定値を残す',
	removeVariableInline: '{name} を削除し、使われている箇所に既定値を入れる',
	cancel: 'キャンセル',
	variableInUse: '{name} は {count} か所で使われています。削除して各箇所に既定値を入れますか?',
	declareShort: '宣言',
	declareVariable: '{name} を宣言',
	undeclaredHeading: '使われているが未宣言',
	variableUses: '{count} か所で使用',
	noVariables: '変数はまだありません。ここで追加するか、テキストに {example} のようなプレースホルダーを入力してください。',
	previewToggle: '値でプレビュー',
	previewValue: '{name} のプレビュー値',
	previewUseDefault: '既定値',
	variableNameRequired: '名前を入力してください。',
	invalidVariableName: '名前は英字か「_」で始め、英数字・「_」・「.」・「-」だけを使います。',
	variableNameTaken: '{name} はすでに宣言または使用されています。',
	invalidTextValue: '20,000 文字以内で入力してください。',
	noImageOption: '画像なし',
	uploadImage: 'アップロード…',
	uploadImageLabel: '{name} の既定値として画像をアップロード',
	insertPlaceholderGroup: 'プレースホルダーを挿入',
	insertPlaceholder: 'テキストのカーソル位置に {placeholder} を挿入',
	insertPlaceholderHint: 'ステージでテキストを編集すると、カーソル位置にプレースホルダーを挿入できます。',
	variableAdded: '{name} を追加しました。',
	variableRemoved: '{name} を削除しました。',
	variableRenamed: '{from} を {to} に名前変更しました。',
	fieldFillVariable: '塗りの変数',
	fieldStrokeVariable: '線の変数',
	fieldTextFillVariable: '文字色の変数',
	fieldImageVariable: '画像の変数',
	boundToVariable: '{name} に連動しています。既定値はテンプレートで変更します。',
	noVariableOption: 'なし',
	boundInSelection: '選択中の要素にこの色を変数から取るものがあります。連動を解除するには、その要素だけを選択してください。',
	variableOpacity: '{label}：不透明度（%）',
	placeholderField: 'プレースホルダー',
	variableTypes: Object.freeze({ text: 'テキスト', image: '画像', color: '色' }),
	elementKinds: Object.freeze({ rect: '長方形', ellipse: '楕円', polygon: '多角形', star: '星', line: '線', arrow: '矢印', text: 'テキスト', chart: 'グラフ', particles: 'パーティクル', spectrum: 'スペクトラム', cube: '立方体', torus: 'トーラス', crystal: 'クリスタル', mockup: 'モックアップ', svg: 'SVG' }),
	blendModes: Object.freeze({ normal: '通常', multiply: '乗算', screen: 'スクリーン', add: '加算', overlay: 'オーバーレイ' }),
	filterNames: Object.freeze({ blur: 'ぼかし', color: '色調補正', color_matrix: 'カラーマトリクス', drop_shadow: 'ドロップシャドウ', chroma_key: 'クロマキー' }),
	timeline: 'タイムライン',
	timelineTracks: 'トラック',
	timelineActions: 'タイムラインの操作',
	timelineHelp:
		'上下キーで行を移動し、右キーと左キーで要素を開閉します。Alt+左/右で行の前後のキーフレームを選択します（Shift で追加）。選択したキーフレームがある行では、矢印キーで 1 フレーム（Shift で 10 フレーム）移動し、Home と End でシーンの先頭か末尾へ移動し、Enter でイージングを編集します。K で再生位置にキーフレームを追加、Delete で選択したものを削除します。Space で行の表示範囲を選択し、矢印キーで移動、[ と ] で開始・終了を再生位置に合わせ、Delete で解除します。オーディオトラックでは Space で次のクリップを選択し、矢印キーで移動します。Escape でドラッグを取り消し、続けて押すと選択を解除します。H で表示切り替え、L でロックします。Ctrl+C と Ctrl+V でキーフレームを再生位置にコピー＆ペーストし、+ と - で拡大・縮小します。',
	timelineZoomIn: '拡大',
	timelineZoomOut: '縮小',
	timelineZoomFit: '全体を表示',
	timelinePlayhead: 'このシーンの再生位置',
	timelinePreviousKeyframe: '前のキーフレーム',
	timelineNextKeyframe: '次のキーフレーム',
	timelineAddKeyframe: 'キーフレームを追加',
	timelineDeleteKeyframes: 'キーフレームを削除',
	timelineEditEasing: 'イージング',
	timelineCopyKeyframes: 'コピー',
	timelinePasteKeyframes: '貼り付け',
	timelineClearClip: '表示範囲を解除',
	timelineNodeRow: '{name}、{type}、{start} から {end} まで表示',
	timelinePropertyRow: '{name} の{property}',
	timelineAudioRow: '{name}、オーディオトラック、このシーンのクリップ {count} 個',
	timelineRowKeyframes: 'キーフレーム {count} 個',
	timelineRowSelected: '{count} 個選択中',
	timelineRowLocked: 'ロック中',
	timelineRowHidden: '非表示',
	timelineRowClipSelected: '表示範囲を選択中',
	timelineRowLimited: 'グループにより {start} から {end} までのみ表示',
	timelineRowHiddenByGroup: 'グループの表示範囲外のため非表示',
	timelineRowAudioClipSelected: 'クリップ {position} を選択中、開始 {time}',
	timelineEmpty: 'このシーンにはまだ要素がありません。',
	keyframeProperties: Object.freeze({
		'transform.x': 'X',
		'transform.y': 'Y',
		'transform.scaleX': '拡大率 X',
		'transform.scaleY': '拡大率 Y',
		'transform.rotation': '回転',
		'transform.skewX': '傾斜 X',
		'transform.skewY': '傾斜 Y',
		opacity: '不透明度',
		volume: '音量',
		rotX: '回転 X',
		rotY: '回転 Y',
		rotZ: '回転 Z',
		blur: 'ぼかし'
	}),
	timelineMoved: 'キーフレーム {count} 個を移動しました。先頭は {time}',
	timelineDeleted: 'キーフレーム {count} 個を削除しました',
	timelineAdded: '{time} にキーフレームを追加しました',
	timelineEasingApplied: 'キーフレーム {count} 個のイージング: {easing}',
	timelineCopied: 'キーフレーム {count} 個をコピーしました',
	timelinePasted: '{time} にキーフレーム {count} 個を貼り付けました',
	timelinePasteEmpty: '先にキーフレームをコピーしてください。',
	timelineClipSet: '{name} を {start} から {end} まで表示',
	timelineClipCleared: '{name} をシーン全体で表示',
	timelineAudioMoved: '{name}: クリップの開始は {time}',
	timelineAudioClipSelected: '{name}: クリップ {position}/{count} を選択中、開始 {time}',
	timelineAudioNoClips: '{name} にはこのシーンのクリップがありません。',
	timelineDragCancelled: 'ドラッグを取り消しました',
	timelineNoKeyframes: '先にキーフレームを選択してください。',
	timelineSelectedKeyframes: 'キーフレーム {count} 個を選択中',
	timelineLockedRow: '{name} はロックされています。',
	timelineEditFailed: 'タイムラインを変更できません: {error}',
	easingEditorTitle: 'キーフレームのイージング',
	easingEditorNote: '選択した各キーフレームから次のキーフレームまでの動きの形を決めます。',
	easingMixed: '選択したキーフレームのイージングが異なります。',
	easingCurve: 'カーブのプレビュー',
	easingHandleStart: '1 つ目のハンドル',
	easingHandleEnd: '2 つ目のハンドル',
	easingHandleValue: 'x {x}、y {y}',
	easingX1: 'x1',
	easingY1: 'y1',
	easingX2: 'x2',
	easingY2: 'y2',
	easingRangeError: '{label} は 0 から 1 の間で指定してください。',
	easingNumberError: '{label} は数値で指定してください。',
	easingApply: 'カーブを適用',
	easingClose: '閉じる',
	keyframePrevious: '{label} の前のキーフレーム',
	keyframeNext: '{label} の次のキーフレーム',
	keyframeToggle: '再生位置の {label} のキーフレーム',
	proceduralSection: 'プロシージャル',
	proceduralOneOnly: 'パラメーターを編集するにはプロシージャル要素を 1 つ選択してください。',
	fieldProceduralPreset: '種類',
	fieldSeed: 'シード',
	reseed: '再シード',
	reseedLabel: '新しいランダムなシード',
	spectrumSynthetic: 'バーはシード付きの合成アニメーションで動きます。音声には反応しません。',
	valuesHint: 'カンマ区切りの数値、またはテキスト変数の {{name}}。',
	colorsHint: '#4f6bed のような色をカンマ区切りで。',
	labelsHint: 'カンマ区切りのテキスト。',
	invalidValues: '{label} はカンマ区切りの数値にしてください。',
	invalidColors: '{label} は #4f6bed のような色をカンマ区切りで入力してください。',
	tooManyItems: '{label} の項目は最大 {count} 個です。',
	textTooLong: '{label} は最大 {count} 文字です。',
	proceduralPresets: Object.freeze({ 'bar-chart': '棒グラフ', particles: 'パーティクル', spectrum: 'スペクトラム' }),
	proceduralParams: Object.freeze({
		values: '値',
		labels: 'ラベル',
		colors: '色',
		gap: '間隔 (%)',
		radius: '角の半径',
		max: '目盛りの上限（0 = 自動）',
		growMs: '伸びる時間 (ms)',
		staggerMs: 'ずらし (ms)',
		axis: '軸',
		axisColor: '軸の色',
		labelColor: 'ラベルの色',
		labelSize: 'ラベルのサイズ',
		font: 'ラベルのフォント',
		count: '数',
		emitter: '発生源',
		direction: '方向 (°)',
		spread: '広がり (°)',
		speed: '速度',
		gravity: '重力',
		lifetimeMs: '寿命 (ms)',
		size: 'サイズ',
		sizeJitter: 'サイズのばらつき (%)',
		fade: 'フェード (%)',
		shape: '形',
		bars: 'バーの数',
		minLevel: '最小レベル (%)',
		lineWidth: '線の太さ'
	}),
	proceduralOptions: Object.freeze({
		baseline: '基準線',
		none: 'なし',
		area: '範囲全体',
		point: '中心点',
		line: '下端',
		ring: 'リング',
		circle: '円',
		square: '四角',
		bars: 'バー',
		mirror: '上下対称',
		wave: '波形'
	}),
	effectsSection: 'エフェクト',
	effectsOneOnly: 'エフェクトを編集するには要素を 1 つ選択してください。',
	noEffects: 'エフェクトはありません。',
	effectItem: 'エフェクト {number}: {phase} {effect}',
	fieldEffectPhase: 'フェーズ',
	fieldEffectPreset: 'エフェクト',
	fieldEffectDuration: '長さ (ms)',
	fieldEffectPeriod: '周期 (ms)',
	fieldEffectDelay: '遅延 (ms)',
	fieldEffectAmount: '量',
	addEffect: 'エフェクトを追加',
	removeEffect: '{effect} を削除',
	moveEffectUp: '{effect} を前へ',
	moveEffectDown: '{effect} を後へ',
	effectsFull: '1 つの要素に付けられるエフェクトは最大 {count} 個です。',
	typewriterTextOnly: 'タイプライターはテキスト要素にのみ表示されます。',
	effectPhases: Object.freeze({ in: 'イン', loop: 'ループ', out: 'アウト' }),
	effectPresets: Object.freeze({
		fade: 'フェード',
		slide_up: 'スライドアップ',
		zoom: 'ズーム',
		spin: '回転',
		typewriter: 'タイプライター',
		float: '浮遊',
		pulse: 'パルス',
		orbit: '周回',
		bounce: 'バウンド'
	}),
	timelineEffect: '{phase} {effect}: {start} から {end}',
	cameraSection: 'カメラ',
	cameraEnable: 'バーチャルカメラ',
	cameraX: 'カメラ X (%)',
	cameraY: 'カメラ Y (%)',
	cameraWidth: 'カメラの幅 (%)',
	cameraHeight: 'カメラの高さ (%)',
	cameraFrame: 'カメラ枠',
	cameraKeepAspect: 'シーンの縦横比を保つ',
	cameraStretched: '幅と高さが異なるため、出力が引き伸ばされます。',
	cameraPreset: 'カメラワーク',
	cameraPresetChoose: 'カメラワークを選択',
	cameraApplyPreset: 'カメラワークを適用',
	cameraApplyStoryboard: '絵コンテのカメラワークを適用 ({move})',
	cameraReset: 'カメラをリセット',
	cameraPresetApplied: 'カメラワークを適用しました: {preset}。',
	cameraClamped: '{label}はシーン内に収まるよう {value}% にしました。',
	cameraHint: 'ステージ上の枠をドラッグすると移動、角をドラッグするとサイズ変更します (Shift で縦横比を解除、Alt で中心から)。再生と書き出しには枠の中が映ります。',
	cameraView: 'カメラビュー',
	cameraViewNote: 'カメラビュー: ステージに出力を表示しています。編集するにはオフにしてください。',
	cameraFrameTag: 'カメラ',
	cameraFrameLabel: 'カメラ枠: 左から {x}%、上から {y}%、幅 {w}%、高さ {h}%',
	cameraFrameKeys: '矢印キーで枠を移動 (Shift で大きく)、プラスとマイナスでサイズ変更します。',
	cameraTrack: 'カメラ',
	cameraKeyframe: '{time} のカメラのキーフレーム',
	cameraPresets: Object.freeze({
		'push-in': 'プッシュイン',
		'pull-out': 'プルアウト',
		'pan-left': '左へパン',
		'pan-right': '右へパン',
		'tilt-up': 'ティルトアップ',
		'tilt-down': 'ティルトダウン'
	}),
	views: '表示',
	viewDesign: 'デザイン',
	viewBoard: 'ボード',
	viewEkonte: '絵コンテ',
	viewAnimatic: 'アニマティック',
	timingMode: '尺の表記',
	timingSeconds: '秒 (3.5s)',
	timingSecFrames: '秒＋コマ (3+12)',
	cutName: 'カット {cut}',
	cutPicture: 'カット {cut} の画面',
	pictureLoading: '描画中…',
	pictureFailed: '画面なし',
	reuseTag: '兼用',
	shotSizes: Object.freeze({ EWS: '超ロング', WS: 'ロング', MLS: 'ミディアムロング', MS: 'ミディアム', MCU: 'バスト', CU: 'アップ', ECU: '大アップ', INSERT: 'インサート' }),
	cameraAngles: Object.freeze({ eye: 'アイレベル', high: 'ハイアングル', low: 'ローアングル', birds_eye: '俯瞰', worms_eye: '仰角', dutch: 'ダッチアングル', ots: '肩越し', pov: '主観' }),
	cameraMoves: Object.freeze({
		static: 'FIX',
		pan_left: '左パン',
		pan_right: '右パン',
		tilt_up: 'ティルトアップ',
		tilt_down: 'ティルトダウン',
		dolly_in: 'ドリーイン',
		dolly_out: 'ドリーアウト',
		truck_left: '左トラック',
		truck_right: '右トラック',
		zoom_in: 'ズームイン (T.U.)',
		zoom_out: 'ズームアウト (T.B.)',
		handheld: '手持ち',
		follow: 'フォロー'
	}),
	boardTitle: 'ボード',
	boardCuts: 'カット一覧',
	boardSummary: '{count} カット · {duration}',
	boardCard: 'カット {cut}: {name}、{duration}、{transition}',
	boardKeys: '矢印キーでカット間を移動、Enter で選択、Alt と矢印キーでカットを前後に移動します。ドラッグでも並べ替えられます。',
	moveCutEarlier: 'カットを前へ',
	moveCutLater: 'カットを後ろへ',
	cutMoved: 'カット {cut} を {total} 中 {position} 番目に移動しました。',
	cutNumbering: 'カット番号',
	renumberCuts: 'カット番号を振り直す',
	keepCutNumbers: '既存の番号を保持',
	cutsRenumbered: 'カット番号を振り直しました。',
	cutsAlreadyNumbered: 'カット番号はすでに揃っています。',
	ekonteTitle: '絵コンテ',
	ekonteCaption: '絵コンテ (1 行 1 カット)',
	colCut: 'カット',
	colPicture: '画面',
	colAction: '内容・カメラ',
	colDialogue: 'セリフ・SE',
	colTime: '秒数',
	fieldAction: '内容',
	fieldDialogue: 'セリフ',
	fieldSound: '音 (SE / BGM)',
	fieldTelop: 'テロップ',
	cutDuration: '秒数',
	fieldInCut: '{field}、カット {cut}',
	durationInvalid: '3.5、3.5s、3+12 のように入力してください (0.2 秒から 10 分)。',
	cutStart: '開始 {time}',
	selectCut: 'カット {cut} を選択',
	editRefused: '変更は保存されませんでした: {error}',
	animaticTitle: 'アニマティック',
	animaticPicture: 'アニマティック、カット {cut}',
	previousCut: '前のカット',
	nextCut: '次のカット',
	captions: '字幕',
	animaticPosition: 'カット {cut} ({total} 中 {position})',
	animaticKeys: 'Space または K で再生と一時停止、左右の矢印キーで前後のカット、カンマとピリオドで 1 コマ送り、Home と End で先頭と末尾へ移動します。',
	animaticCuts: 'カット一覧',
	animaticGoToCut: 'カット {cut} へ移動、{duration}',
	layerParallax: 'パララックス',
	parallaxBgPreset: '背景',
	parallaxMgPreset: '中景',
	parallaxFgPreset: '前景',
	layerAiEdit: 'AIでレイヤーを編集',
	layerDecompose: 'レイヤーを分解',
	layerExportPng: 'レイヤーをPNG出力',
	aiProvenanceTitle: 'AI生成情報',
	aiProvenanceModel: 'モデル',
	aiProvenancePrompt: 'プロンプト',
	aiProvenanceResolution: '解像度',
	convertSvgToLayers: 'SVGを編集可能レイヤーに変換',
	convertSvgSuccess: 'SVGを編集可能レイヤーに変換しました。'
});

/** Brazilian Portuguese messages. */
export const ptBR: Messages = Object.freeze({
	untitled: 'Sem título',
	untitledScene: 'Cena {number}',
	toolbar: 'Ações do documento',
	undo: 'Desfazer',
	redo: 'Refazer',
	exportPng: 'Exportar PNG',
	exportJson: 'Exportar JSON',
	exportSvg: 'Exportar SVG',
	exportSvgWarnings: 'SVG exportado; {count} elemento(s) não puderam ser desenhados como no editor: {names}',
	exportPdf: 'Exportar PDF',
	exportPdfProgress: 'Exportando PDF: página {page} de {total}…',
	exportPdfDone: '{name} exportado ({pages, plural, one {# página} other {# páginas}})',
	exportPdfWarnings: '{name} exportado; {count} elemento(s) ficam diferentes no PDF: {names}',
	exporting: 'Exportando…',
	exportFailed: 'Falha ao exportar: {error}',
	exportHyperframes: 'Exportar HyperFrames',
	exportHyperframesProgress: 'Criando o projeto HyperFrames… {loaded} de {total} arquivos',
	exportHyperframesZipping: 'Compactando o projeto HyperFrames…',
	exportHyperframesDone: 'Projeto HyperFrames exportado: {name}',
	exportHyperframesMissingFonts: 'Falha ao exportar para HyperFrames: faltam arquivos de fonte para {families}. Adicione as fontes ao documento e tente novamente.',
	exportHyperframesMissingAssets: 'Falha ao exportar para HyperFrames: {count, plural, one {# arquivo de mídia não pôde ser lido} other {# arquivos de mídia não puderam ser lidos}}.',
	exportHyperframesTitle: 'Exportar projeto HyperFrames',
	exportHyperframesMode: 'Modo',
	exportHyperframesExact: 'Exato (canvas)',
	exportHyperframesExactNote: 'O runtime do CanvasForge desenha cada quadro em um canvas, exatamente como no editor. A cena não é editável como HTML.',
	exportHyperframesEditable: 'Editável (HTML + Web Animations)',
	exportHyperframesEditableNote: 'HTML e SVG posicionados, animados pelas Web Animations do navegador, que você pode editar no HyperFrames. Nenhum script de terceiros. Pequenas diferenças em relação ao editor são possíveis.',
	exportHyperframesChecking: 'Verificando quais elementos podem ser escritos como HTML…',
	exportHyperframesRasterized: '{count, plural, one {# elemento é desenhado} other {# elementos são desenhados}} como imagem (não editável como HTML):',
	exportHyperframesReasonModel3d: '3D',
	exportHyperframesReasonProcedural: 'procedural',
	exportHyperframesReasonChromaKey: 'chroma key',
	exportHyperframesReasonMask: 'máscara',
	exportHyperframesReasonMediaSize: 'tamanho do vídeo desconhecido',
	exportHyperframesTransitionFallback: '{count, plural, one {# transição é desenhada} other {# transições são desenhadas}} como dissolução cruzada.',
	exportHyperframesAllEditable: 'Todos os elementos são escritos como HTML.',
	exportHyperframesCancel: 'Cancelar',
	exportHyperframesStart: 'Exportar',
	exportHyperframesRasterProgress: 'Desenhando elementos como imagens… {loaded} de {total}',
	exportHyperframesBlendIsolated: '{count, plural, one {# elemento com mesclagem se combina} other {# elementos com mesclagem se combinam}} só com o próprio grupo ou camada no HTML, não com tudo o que está atrás.',
	exportHyperframesStop: 'Cancelar exportação HyperFrames',
	exportHyperframesCancelled: 'Exportação HyperFrames cancelada',
	exportVideo: 'Exportar vídeo',
	exportVideoTitle: 'Exportar vídeo',
	exportVideoNote: 'O documento inteiro com o som, {width} × {height} a {fps} fps, nivelado em −14 LUFS. Edições feitas durante a exportação não são incluídas.',
	exportVideoFormat: 'Formato',
	exportVideoMp4: 'MP4',
	exportVideoWebm: 'WebM',
	exportVideoChecking: 'Verificando quais formatos este navegador consegue codificar…',
	exportVideoUnavailable: '{format} não está disponível neste navegador.',
	exportVideoStart: 'Exportar',
	exportVideoCancel: 'Cancelar exportação',
	exportVideoClose: 'Fechar',
	exportVideoProgressLabel: 'Progresso da exportação',
	exportVideoProgress: 'Quadro {done} de {total}',
	exportVideoAudio: 'Mixando o som…',
	exportVideoFinalize: 'Finalizando o arquivo…',
	exportVideoDone: 'Vídeo exportado: {name}',
	exportVideoCancelled: 'Exportação cancelada',
	exportVideoLoadFailed: 'Não foi possível carregar a exportação de vídeo. Recarregue a página e tente de novo.',
	exportVideoTooLarge: 'Este vídeo teria cerca de {size} MB, grande demais para ser montado na memória. Use um navegador que salve arquivos diretamente (como Chrome ou Edge) ou exporte um vídeo mais curto ou menor.',
	exportVideoSaved: 'Vídeo salvo: {name}',
	loading: 'Carregando o editor…',
	loadFailed: 'Não foi possível iniciar o editor: {error}',
	replaceFailed: 'Não foi possível abrir o novo documento: {error}',
	stage: 'Prévia da tela: {scene}',
	canvasArea: 'Área de edição da tela. As setas movem a seleção; Ctrl+A ou Cmd+A seleciona tudo; Esc limpa a seleção.',
	selectionActions: 'Ações da seleção',
	group: 'Agrupar',
	ungroup: 'Desagrupar',
	useAsMask: 'Usar como máscara',
	releaseMask: 'Liberar máscara',
	deleteSelection: 'Excluir seleção',
	snapToGuides: 'Ajustar às guias',
	crop: 'Recortar',
	resetCrop: 'Remover recorte',
	cropNeedsSize: 'Para recortar, o recurso da imagem precisa informar o tamanho (largura e altura).',
	cropStart: 'Recortando {name}: arraste para mover a imagem dentro do quadro, arraste um canto para redimensioná-la, Enter ou Esc para concluir',
	cropEnd: 'Recorte de {name} concluído.',
	textToolbar: 'Formatação do texto',
	bold: 'Negrito',
	italic: 'Itálico',
	underline: 'Sublinhado',
	strikethrough: 'Tachado',
	fontSize: 'Tamanho',
	textColor: 'Cor do texto',
	backgroundColor: 'Cor do realce',
	highlight: 'Realce',
	mixed: 'Vários',
	mixedField: '{label} (vários valores)',
	noneField: '{label} (não aplicado)',
	textEditStart: 'Editando o texto de {name}: Esc ou um clique fora conclui; Ctrl ou Cmd com B, I ou U formata a seleção; Alt+F10 leva à barra de formatação.',
	textEditEnd: 'Edição do texto de {name} concluída.',
	textEditor: 'Texto',
	importSvg: 'Importar SVG',
	importedSvg: '{name} importado.',
	importedSvgCleaned: '{name} importado. Conteúdo inseguro ou não suportado foi removido.',
	importSvgFailed: 'Não foi possível importar o SVG: {error}',
	svgErrorEmpty: 'Não foi possível importar o SVG: o arquivo está vazio.',
	svgErrorTooLarge: 'Não foi possível importar o SVG: o arquivo é grande demais.',
	svgErrorTooComplex: 'Não foi possível importar o SVG: ele é complexo demais.',
	svgErrorMalformed: 'Não foi possível importar o SVG: o arquivo está danificado ou não é um XML válido.',
	svgErrorNotSvg: 'Não foi possível importar o SVG: o arquivo não é um SVG.',
	svgErrorNoLayer: 'Não foi possível importar o SVG: esta cena não tem uma camada visível e desbloqueada.',
	svgImportBusy: 'Um SVG ainda está sendo importado. Tente de novo quando terminar.',
	svgColors: 'Cores do SVG',
	svgColor: 'Cor {number} ({color})',
	resetSvgColors: 'Redefinir cores',
	selectionNone: 'Nenhum elemento selecionado',
	selectionOne: '1 elemento selecionado: {name}',
	selectionMany: '{count} elementos selecionados',
	groupName: 'Grupo',
	nodeTypes: Object.freeze({
		group: 'grupo',
		shape: 'forma',
		path: 'caminho',
		text: 'texto',
		image: 'imagem',
		svg: 'SVG',
		video: 'vídeo',
		audio: 'áudio',
		model3d: 'modelo 3D',
		procedural: 'procedural'
	}),
	playback: 'Reprodução',
	play: 'Reproduzir',
	pause: 'Pausar',
	seek: 'Posição de reprodução',
	timecode: '{current} de {total}',
	scenes: 'Cenas',
	sceneActions: 'Ações da cena',
	sceneItem: 'Cena {number}: {name}, {duration}, {transition}',
	addScene: 'Adicionar cena',
	duplicateScene: 'Duplicar',
	deleteScene: 'Excluir',
	moveSceneLeft: 'Mover cena para a esquerda',
	moveSceneRight: 'Mover cena para a direita',
	transitions: Object.freeze({
		cut: 'Corte',
		crossfade: 'Fusão',
		zoom: 'Zoom',
		iris: 'Íris',
		glitch: 'Glitch',
		cube3d: 'Cubo',
		flip3d: 'Giro',
		door3d: 'Porta',
		fade_color: 'Fade por cor',
		slide: 'Deslizar',
		wipe: 'Cortina'
	}),
	elementsPanel: 'Elementos',
	insertElement: 'Inserir {element}',
	insertImage: 'Imagem',
	insertImageLabel: 'Inserir imagem de um arquivo',
	insertSvgLabel: 'Inserir arquivo SVG',
	imageLimits: 'PNG, JPEG, GIF ou WebP, até 25 MB. A imagem fica guardada no documento.',
	newText: 'Texto',
	insertedElement: 'Inserido: {name}.',
	insertNoLayer: 'Nada foi inserido: esta cena não tem uma camada visível e desbloqueada.',
	imageErrorTooLarge: 'Não foi possível inserir a imagem: o arquivo tem mais de 25 MB.',
	imageErrorUnsupported: 'Não foi possível inserir a imagem: use um arquivo PNG, JPEG, GIF ou WebP.',
	imageErrorDecode: 'Não foi possível inserir a imagem: o arquivo está danificado ou não pode ser lido.',
	insertVideo: 'Vídeo',
	insertVideoLabel: 'Inserir vídeo de um arquivo',
	videoLimits: 'WebM ou MP4, até {maxMb} MB e {maxMinutes} minutos.',
	videoErrorTooLarge: 'Não foi possível inserir o vídeo: o arquivo tem mais de {maxMb} MB.',
	videoErrorTooLong: 'Não foi possível inserir o vídeo: ele tem mais de {maxMinutes} minutos.',
	videoErrorUnsupported: 'Não foi possível inserir o vídeo: use um arquivo WebM ou MP4 que este navegador reproduza.',
	videoErrorDecode: 'Não foi possível inserir o vídeo: o arquivo está danificado ou não pode ser lido.',
	insertAudio: 'Áudio',
	insertAudioLabel: 'Inserir áudio de um arquivo',
	audioLimits: 'WAV, MP3, Ogg, WebM ou M4A, até {maxMb} MB e {maxMinutes} minutos.',
	audioErrorTooLarge: 'Não foi possível inserir o áudio: o arquivo tem mais de {maxMb} MB.',
	audioErrorTooLong: 'Não foi possível inserir o áudio: ele tem mais de {maxMinutes} minutos.',
	audioLimitsSeconds: 'WAV, MP3, Ogg, WebM ou M4A, até {maxMb} MB e {maxSeconds} segundos.',
	audioErrorTooLongSeconds: 'Não foi possível inserir o áudio: ele tem mais de {maxSeconds} segundos.',
	audioErrorUnsupported: 'Não foi possível inserir o áudio: use um arquivo WAV, MP3, Ogg, WebM ou M4A que este navegador reproduza.',
	audioErrorDecode: 'Não foi possível inserir o áudio: o arquivo está danificado ou não pode ser lido.',
	insertModel3d: 'Modelo 3D',
	insertModel3dLabel: 'Inserir modelo 3D de um arquivo',
	model3dLimits: 'GLB, glTF de arquivo único ou OBJ, até {maxMb} MB.',
	model3dErrorTooLarge: 'O modelo 3D tem mais de {maxMb} MB.',
	model3dErrorUnsupported: 'Este arquivo não é um modelo GLB, glTF ou OBJ, ou o 3D não está disponível.',
	model3dErrorTooComplex: 'O modelo 3D tem triângulos demais (no máximo 500.000).',
	model3dErrorExternal: 'O glTF se refere a arquivos externos. Use um .glb ou um .gltf com os dados embutidos.',
	model3dErrorDecoder: 'O modelo 3D está comprimido (Draco ou KTX2) e nenhum decodificador foi configurado.',
	model3dErrorDecode: 'Não foi possível inserir o modelo 3D: o arquivo está danificado ou não pode ser lido.',
	model3dErrorDamaged: 'O arquivo do modelo 3D está danificado ou não pode ser lido.',
	model3dErrorMissingAsset: 'O arquivo do modelo 3D não está no documento.',
	model3dErrorLoad: 'Não foi possível carregar o arquivo do modelo 3D.',
	model3dWarnManyTriangles: 'O modelo 3D tem mais de 200.000 triângulos e pode ficar lento para desenhar.',
	model3dWarnTextureDownscaled: 'Texturas maiores que {maxPx} px foram reduzidas.',
	model3dWarnCompressedTexture: 'Texturas comprimidas maiores que {maxPx} px não puderam ser reduzidas e podem usar muita memória.',
	model3dWarnClipMissing: 'O clipe de animação escolhido não está no modelo; ele aparece na pose de repouso.',
	model3dSection: '3D',
	fieldModelSource: 'Modelo',
	fieldRotX: 'Rotação X (°)',
	fieldRotY: 'Rotação Y (°)',
	fieldRotZ: 'Rotação Z (°)',
	fieldSpinAxis: 'Eixo do giro',
	fieldSpinSpeed: 'Giro (°/s)',
	axisX: 'X',
	axisY: 'Y',
	axisZ: 'Z',
	fieldFov: 'Campo de visão (°)',
	fieldCameraDistance: 'Distância da câmera',
	fieldEnvironment: 'Iluminação',
	environmentRoom: 'Sala',
	environmentNone: 'Luzes simples',
	fieldMaterialColorOn: 'Substituir cor',
	fieldMaterialColor: 'Cor',
	fieldMetalness: 'Metalicidade',
	fieldRoughness: 'Rugosidade',
	fieldWireframe: 'Aramado',
	fieldClip: 'Animação',
	clipFirst: 'Primeiro clipe',
	model3dLoading: 'Carregando o modelo…',
	model3dFailed: 'Este modelo não pode ser desenhado. {error}',
	insertFailed: 'Nada foi inserido: {error}',
	layersPanel: 'Camadas',
	layersHelp: 'As setas para cima e para baixo percorrem os itens, direita e esquerda abrem ou fecham um grupo, Enter ou Espaço seleciona, Shift ou Ctrl adiciona à seleção, F2 renomeia, Alt com cima ou baixo move o item para frente ou para trás, Alt com direita ou esquerda o coloca no grupo acima ou o tira do grupo, Delete o remove.',
	layersActions: 'Ações de camadas',
	untitledLayer: 'Camada {number}',
	layerType: 'camada',
	guideLayerType: 'camada de guias',
	treeItem: '{name}, {type}{states}',
	stateHidden: 'não visível',
	stateLocked: 'com bloqueio',
	stateMask: 'máscara de {count}',
	stateMasked: 'máscara: {name}',
	stateMaskedInverse: 'máscara invertida: {name}',
	toggleVisible: 'Visível: {name}',
	toggleLocked: 'Bloqueado: {name}',
	expandItem: 'Expandir {name}',
	collapseItem: 'Recolher {name}',
	renameItem: 'Nome de {name}',
	rename: 'Renomear',
	showHide: 'Visível',
	lockUnlock: 'Bloqueio',
	bringForward: 'Trazer para frente',
	sendBackward: 'Enviar para trás',
	removeItem: 'Remover',
	groupSelection: 'Agrupar seleção',
	ungroupSelection: 'Desagrupar seleção',
	emptyScene: 'Esta cena não tem camadas.',
	addLayer: 'Adicionar camada',
	removeLockedLayer: '{name} está com bloqueio ou contém elementos bloqueados. Desbloqueie para poder remover.',
	layersTarget: 'Aplica-se a: {name}',
	inspector: 'Inspetor',
	sceneSection: 'Cena',
	documentSection: 'Documento',
	selectionSection: 'Elemento',
	selectionCount: '{count} elementos',
	transformSection: 'Transformação',
	appearanceSection: 'Aparência',
	shapeSection: 'Forma',
	fillSection: 'Preenchimento',
	strokeSection: 'Contorno',
	textSection: 'Estilo do texto',
	imageSection: 'Imagem',
	videoSection: 'Vídeo',
	audioSection: 'Áudio',
	svgSection: 'SVG',
	filtersSection: 'Filtros',
	maskSection: 'Máscara',
	fieldName: 'Nome',
	fieldTitle: 'Título',
	fieldDuration: 'Duração (ms)',
	fieldBackground: 'Fundo',
	fieldCustomSize: 'Dimensões próprias da tela',
	fieldWidth: 'Largura',
	fieldHeight: 'Altura',
	fieldFps: 'Taxa de quadros (fps)',
	fieldTransition: 'Transição de entrada',
	fieldTransitionDuration: 'Duração da transição (ms)',
	fieldTransitionColor: 'Cor da transição',
	fieldTransitionDirection: 'Direção',
	directionLeft: 'Da esquerda',
	directionRight: 'Da direita',
	directionUp: 'De cima',
	directionDown: 'De baixo',
	directionDiagonal: 'Do canto superior esquerdo',
	fieldTransitionEasing: 'Suavização',
	easingDefault: 'Padrão ({easing})',
	easingLinear: 'Linear',
	easingEaseIn: 'Entrada suave',
	easingEaseOut: 'Saída suave',
	easingEaseInOut: 'Entrada e saída suaves',
	easingCustom: 'Curva personalizada',
	transitionWithDirection: '{transition} ({direction})',
	transitionWithArrow: '{transition} {arrow}',
	fieldX: 'X',
	fieldY: 'Y',
	fieldScaleX: 'Escala X',
	fieldScaleY: 'Escala Y',
	fieldRotation: 'Rotação (°)',
	fieldSkewX: 'Inclinação X (°)',
	fieldSkewY: 'Inclinação Y (°)',
	fieldAnchorX: 'Âncora X',
	fieldAnchorY: 'Âncora Y',
	fieldOpacity: 'Opacidade (%)',
	fieldBlendMode: 'Modo de mesclagem',
	fieldVisible: 'Exibido',
	fieldLocked: 'Bloquear edição',
	fieldCornerRadius: 'Raio dos cantos',
	fieldPoints: 'Pontas',
	fieldInnerRatio: 'Proporção do raio interno',
	fieldFillType: 'Tipo de preenchimento',
	fillNone: 'Nenhum',
	fillSolid: 'Cor sólida',
	fillLinear: 'Gradiente linear',
	fillRadial: 'Gradiente radial',
	fieldFillColor: 'Cor do preenchimento',
	fieldFillAlpha: 'Opacidade do preenchimento (%)',
	fieldAngle: 'Ângulo do gradiente (°)',
	fieldStopColor: 'Cor da parada {number}',
	fieldStopOffset: 'Posição da parada {number} (%)',
	gradientMixed: 'Os elementos selecionados têm gradientes diferentes: selecione um para editar as paradas.',
	fieldStroke: 'Com contorno',
	fieldStrokeColor: 'Cor do contorno',
	fieldStrokeWidth: 'Espessura do contorno',
	fieldStrokeDash: 'Padrão de tracejado',
	dashHint: 'Comprimentos em px separados por espaços, por exemplo 8 4. Vazio para linha contínua.',
	fieldStrokeCap: 'Pontas da linha',
	capButt: 'Retas',
	capRound: 'Arredondadas',
	fieldStrokeJoin: 'Cantos',
	joinMiter: 'Vivos',
	fieldFontFamily: 'Fonte',
	fieldFontSize: 'Tamanho da fonte',
	fieldFontWeight: 'Peso',
	fieldItalic: 'Inclinado (itálico)',
	fieldTextFill: 'Preenchimento do texto',
	fieldLetterSpacing: 'Espaçamento entre letras',
	fieldLineHeight: 'Altura da linha',
	fieldAlign: 'Alinhamento',
	alignLeft: 'À esquerda',
	alignCenter: 'Centralizado',
	alignRight: 'À direita',
	alignJustify: 'Justificado',
	fieldAutoHeight: 'Ajustar à altura do texto',
	textTarget: 'Aplica-se ao texto selecionado.',
	fieldFit: 'Ajuste',
	fitFill: 'Esticar',
	fitContain: 'Caber dentro',
	fitCover: 'Preencher o quadro',
	fieldTint: 'Cor de tingimento',
	fieldTintOn: 'Tingido',
	fieldTrimIn: 'Início do corte (ms)',
	fieldTrimOut: 'Fim do corte (ms)',
	trimOutHint: '0 reproduz até o fim do vídeo.',
	fieldPlaybackRate: 'Velocidade',
	fieldLoop: 'Repetir',
	fieldMuted: 'Sem som',
	fieldVolume: 'Volume (%)',
	fieldFadeIn: 'Entrada gradual (ms)',
	fieldFadeOut: 'Saída gradual (ms)',
	audioTrimOutHint: '0 reproduz até o fim do áudio.',
	editCrop: 'Editar recorte',
	removeCrop: 'Tirar recorte',
	fieldRenderMode: 'Desenhar como',
	modeVector: 'Vetor',
	modeTexture: 'Textura',
	addFilter: 'Adicionar filtro',
	fieldFilterType: 'Tipo do novo filtro',
	filterItem: 'Filtro {number}: {filter}',
	removeFilter: 'Remover {filter}',
	moveFilterUp: 'Mover {filter} para antes',
	moveFilterDown: 'Mover {filter} para depois',
	filtersFull: 'Um elemento pode ter no máximo {count} filtros.',
	filtersOneOnly: 'Selecione um elemento para editar os filtros.',
	noFilters: 'Nenhum filtro.',
	fieldBlurStrength: 'Raio do desfoque',
	fieldBrightness: 'Brilho',
	fieldContrast: 'Contraste',
	fieldSaturation: 'Saturação',
	fieldHue: 'Rotação de matiz (°)',
	fieldMatrix: 'Matriz (20 números)',
	fieldShadowColor: 'Cor da sombra',
	fieldShadowBlur: 'Desfoque da sombra',
	fieldOffsetX: 'Deslocamento X',
	fieldOffsetY: 'Deslocamento Y',
	fieldShadowAlpha: 'Opacidade da sombra (%)',
	fieldKeyColor: 'Cor-chave',
	fieldSimilarity: 'Similaridade',
	fieldSmoothness: 'Suavidade',
	fieldSpill: 'Redução de vazamento',
	maskNone: 'Sem máscara.',
	maskedBy: 'Mascarado por {name}.',
	masksOthers: 'Máscara de {count} elemento(s).',
	fieldInverseMask: 'Mostrar fora da máscara',
	maskWithTop: 'Mascarar com a forma do topo',
	maskRemove: 'Tirar máscara',
	keyframed: 'Animado: uma alteração define um quadro-chave na posição de reprodução.',
	keyframedField: '{label} (animado)',
	invalidNumber: '{label}: digite um número.',
	invalidDash: '{label}: digite comprimentos em px separados por espaços ou deixe vazio.',
	invalidMatrix: '{label}: digite exatamente 20 números separados por espaços.',
	lockedNote: 'Elementos bloqueados não podem ser editados aqui. Desbloqueie-os primeiro.',
	editFailed: 'Não foi possível aplicar a alteração: {error}',
	noneOption: 'Nenhum',
	templatesPanel: 'Modelos',
	templatesHint: 'As variáveis preenchem marcadores de texto, imagens e cores sempre que o modelo é usado.',
	variableNameField: 'Nome da nova variável',
	variableTypeField: 'Tipo',
	addVariable: 'Adicionar variável',
	variableDefault: 'Padrão de {name}',
	variableRename: 'Novo nome para {name}',
	renameShort: 'Renomear',
	renameVariable: 'Renomear {name}',
	removeShort: 'Remover',
	removeVariable: 'Remover {name}',
	removeInlineShort: 'Remover e manter o padrão',
	removeVariableInline: 'Remover {name} e colocar o padrão em cada lugar onde é usada',
	cancel: 'Cancelar',
	variableInUse: '{name} é usada {count} vez(es). Remover e colocar o padrão em cada lugar?',
	declareShort: 'Declarar',
	declareVariable: 'Declarar {name}',
	undeclaredHeading: 'Usadas mas não declaradas',
	variableUses: 'Usada {count} vez(es)',
	noVariables: 'Ainda não há variáveis. Adicione uma aqui ou digite um marcador como {example} em um texto.',
	previewToggle: 'Pré-visualizar com valores',
	previewValue: 'Valor de pré-visualização de {name}',
	previewUseDefault: 'Padrão',
	variableNameRequired: 'Digite um nome.',
	invalidVariableName: 'Um nome começa com uma letra ou "_" e usa apenas letras, dígitos, "_", "." e "-".',
	variableNameTaken: '{name} já está declarada ou em uso.',
	invalidTextValue: 'Digite no máximo 20.000 caracteres.',
	noImageOption: 'Sem imagem',
	uploadImage: 'Enviar…',
	uploadImageLabel: 'Enviar uma imagem como padrão de {name}',
	insertPlaceholderGroup: 'Inserir marcador',
	insertPlaceholder: 'Inserir {placeholder} no cursor do texto',
	insertPlaceholderHint: 'Edite um texto no palco para inserir marcadores no cursor.',
	variableAdded: '{name} adicionada.',
	variableRemoved: '{name} removida.',
	variableRenamed: '{from} renomeada para {to}.',
	fieldFillVariable: 'Variável do preenchimento',
	fieldStrokeVariable: 'Variável do contorno',
	fieldTextFillVariable: 'Variável da cor do texto',
	fieldImageVariable: 'Variável da imagem',
	boundToVariable: 'Ligada a {name}: altere o padrão em Modelos.',
	noVariableOption: 'Nenhuma',
	boundInSelection: 'Um elemento selecionado usa esta cor de uma variável: selecione-o sozinho para desvinculá-lo.',
	variableOpacity: '{label}: opacidade (%)',
	placeholderField: 'Marcador',
	variableTypes: Object.freeze({ text: 'Texto', image: 'Imagem', color: 'Cor' }),
	elementKinds: Object.freeze({ rect: 'Retângulo', ellipse: 'Elipse', polygon: 'Polígono', star: 'Estrela', line: 'Linha', arrow: 'Seta', text: 'Texto', chart: 'Gráfico', particles: 'Partículas', spectrum: 'Espectro', cube: 'Cubo', torus: 'Toro', crystal: 'Cristal', mockup: 'Mockup', svg: 'SVG' }),
	blendModes: Object.freeze({ normal: 'Normal', multiply: 'Multiplicação', screen: 'Tela', add: 'Adição', overlay: 'Sobreposição' }),
	filterNames: Object.freeze({ blur: 'Desfoque', color: 'Ajuste de cor', color_matrix: 'Matriz de cor', drop_shadow: 'Sombra projetada', chroma_key: 'Chroma key' }),
	timeline: 'Linha do tempo',
	timelineTracks: 'Faixas',
	timelineActions: 'Ações da linha do tempo',
	timelineHelp:
		'Para cima e para baixo mudam de linha; direita e esquerda abrem ou fecham um elemento. Alt+esquerda e Alt+direita selecionam o quadro-chave anterior ou seguinte da linha (Shift o adiciona). Numa linha com quadros-chave selecionados, as setas movem a seleção um quadro (Shift: 10 quadros), Home e End até o início ou o fim da cena, e Enter edita a suavização. K adiciona um quadro-chave na posição de reprodução, Delete remove os selecionados. Espaço seleciona o intervalo visível da linha: as setas o movem, [ e ] levam o início ou o fim até a posição de reprodução, Delete o remove; numa faixa de áudio, Espaço seleciona o próximo clipe e as setas o movem. Escape cancela um arraste e depois limpa a seleção. H mostra ou oculta, L bloqueia. Ctrl+C e Ctrl+V copiam e colam quadros-chave na posição de reprodução; + e - aproximam e afastam.',
	timelineZoomIn: 'Aproximar',
	timelineZoomOut: 'Afastar',
	timelineZoomFit: 'Ajustar',
	timelinePlayhead: 'Posição de reprodução nesta cena',
	timelinePreviousKeyframe: 'Quadro-chave anterior',
	timelineNextKeyframe: 'Próximo quadro-chave',
	timelineAddKeyframe: 'Adicionar quadro-chave',
	timelineDeleteKeyframes: 'Excluir quadros-chave',
	timelineEditEasing: 'Suavização',
	timelineCopyKeyframes: 'Copiar',
	timelinePasteKeyframes: 'Colar',
	timelineClearClip: 'Remover intervalo visível',
	timelineNodeRow: '{name}, {type}, visível de {start} a {end}',
	timelinePropertyRow: '{property} de {name}',
	timelineAudioRow: '{name}, faixa de áudio, {count, plural, one {# clipe} other {# clipes}} nesta cena',
	timelineRowKeyframes: '{count, plural, one {# quadro-chave} other {# quadros-chave}}',
	timelineRowSelected: '{count, plural, one {# selecionado} other {# selecionados}}',
	timelineRowLocked: 'bloqueado',
	timelineRowHidden: 'oculto',
	timelineRowClipSelected: 'intervalo visível selecionado',
	timelineRowLimited: 'o grupo só o mostra de {start} a {end}',
	timelineRowHiddenByGroup: 'o intervalo visível do grupo o oculta',
	timelineRowAudioClipSelected: 'clipe {position} selecionado, começa em {time}',
	timelineEmpty: 'Esta cena ainda não tem elementos.',
	keyframeProperties: Object.freeze({
		'transform.x': 'X',
		'transform.y': 'Y',
		'transform.scaleX': 'Escala X',
		'transform.scaleY': 'Escala Y',
		'transform.rotation': 'Rotação',
		'transform.skewX': 'Inclinação X',
		'transform.skewY': 'Inclinação Y',
		opacity: 'Opacidade',
		volume: 'Volume',
		rotX: 'Rotação X',
		rotY: 'Rotação Y',
		rotZ: 'Rotação Z',
		blur: 'Desfoque'
	}),
	timelineMoved: '{count, plural, one {# quadro-chave movido para {time}} other {# quadros-chave movidos; o primeiro está em {time}}}',
	timelineDeleted: '{count, plural, one {# quadro-chave excluído} other {# quadros-chave excluídos}}',
	timelineAdded: 'Quadro-chave adicionado em {time}',
	timelineEasingApplied: 'Suavização de {count, plural, one {# quadro-chave} other {# quadros-chave}}: {easing}',
	timelineCopied: '{count, plural, one {# quadro-chave copiado} other {# quadros-chave copiados}}',
	timelinePasted: '{count, plural, one {# quadro-chave colado} other {# quadros-chave colados}} em {time}',
	timelinePasteEmpty: 'Copie quadros-chave primeiro.',
	timelineClipSet: '{name} visível de {start} a {end}',
	timelineClipCleared: '{name} visível na cena inteira',
	timelineAudioMoved: '{name}: o clipe começa em {time}',
	timelineAudioClipSelected: '{name}: clipe {position} de {count} selecionado, começa em {time}',
	timelineAudioNoClips: '{name} não tem clipe nesta cena.',
	timelineDragCancelled: 'Arraste cancelado',
	timelineNoKeyframes: 'Selecione quadros-chave primeiro.',
	timelineSelectedKeyframes: '{count, plural, one {# quadro-chave selecionado} other {# quadros-chave selecionados}}',
	timelineLockedRow: '{name} está bloqueado.',
	timelineEditFailed: 'Não foi possível alterar a linha do tempo: {error}',
	easingEditorTitle: 'Suavização do quadro-chave',
	easingEditorNote: 'Define a forma do movimento de cada quadro-chave selecionado até o seguinte.',
	easingMixed: 'Os quadros-chave selecionados têm suavizações diferentes.',
	easingCurve: 'Prévia da curva',
	easingHandleStart: 'Primeira alça',
	easingHandleEnd: 'Segunda alça',
	easingHandleValue: 'x {x}, y {y}',
	easingX1: 'x1',
	easingY1: 'y1',
	easingX2: 'x2',
	easingY2: 'y2',
	easingRangeError: '{label} deve estar entre 0 e 1.',
	easingNumberError: '{label} deve ser um número.',
	easingApply: 'Aplicar curva',
	easingClose: 'Fechar',
	keyframePrevious: 'Quadro-chave anterior de {label}',
	keyframeNext: 'Próximo quadro-chave de {label}',
	keyframeToggle: 'Quadro-chave de {label} na posição de reprodução',
	proceduralSection: 'Procedural',
	proceduralOneOnly: 'Selecione um elemento procedural para editar os parâmetros.',
	fieldProceduralPreset: 'Tipo',
	fieldSeed: 'Semente',
	reseed: 'Nova semente',
	reseedLabel: 'Nova semente aleatória',
	spectrumSynthetic: 'As barras seguem uma animação sintética com semente; não reagem ao áudio.',
	valuesHint: 'Números separados por vírgulas, ou {{name}} de uma variável de texto.',
	colorsHint: 'Cores como #4f6bed, separadas por vírgulas.',
	labelsHint: 'Textos separados por vírgulas.',
	invalidValues: '{label} deve ter números separados por vírgulas.',
	invalidColors: '{label} deve ter cores como #4f6bed separadas por vírgulas.',
	tooManyItems: '{label} pode ter no máximo {count} itens.',
	textTooLong: '{label} pode ter no máximo {count} caracteres.',
	proceduralPresets: Object.freeze({ 'bar-chart': 'Gráfico de barras', particles: 'Partículas', spectrum: 'Espectro' }),
	proceduralParams: Object.freeze({
		values: 'Valores',
		labels: 'Rótulos',
		colors: 'Cores',
		gap: 'Espaço (%)',
		radius: 'Raio dos cantos',
		max: 'Topo da escala (0 = automático)',
		growMs: 'Crescer (ms)',
		staggerMs: 'Defasagem (ms)',
		axis: 'Eixo',
		axisColor: 'Cor do eixo',
		labelColor: 'Cor dos rótulos',
		labelSize: 'Tamanho dos rótulos',
		font: 'Fonte dos rótulos',
		count: 'Quantidade',
		emitter: 'Emissor',
		direction: 'Direção (°)',
		spread: 'Abertura (°)',
		speed: 'Velocidade',
		gravity: 'Gravidade',
		lifetimeMs: 'Duração de vida (ms)',
		size: 'Tamanho',
		sizeJitter: 'Variação de tamanho (%)',
		fade: 'Esmaecer (%)',
		shape: 'Forma',
		bars: 'Barras',
		minLevel: 'Nível mínimo (%)',
		lineWidth: 'Espessura da linha'
	}),
	proceduralOptions: Object.freeze({
		baseline: 'Linha de base',
		none: 'Nenhum',
		area: 'Área',
		point: 'Ponto',
		line: 'Borda inferior',
		ring: 'Anel',
		circle: 'Círculo',
		square: 'Quadrado',
		bars: 'Barras',
		mirror: 'Espelhado',
		wave: 'Onda'
	}),
	effectsSection: 'Efeitos',
	effectsOneOnly: 'Selecione um elemento para editar os efeitos.',
	noEffects: 'Nenhum efeito.',
	effectItem: 'Efeito {number}: {phase} {effect}',
	fieldEffectPhase: 'Fase',
	fieldEffectPreset: 'Efeito',
	fieldEffectDuration: 'Duração (ms)',
	fieldEffectPeriod: 'Período (ms)',
	fieldEffectDelay: 'Atraso (ms)',
	fieldEffectAmount: 'Intensidade',
	addEffect: 'Adicionar efeito',
	removeEffect: 'Remover {effect}',
	moveEffectUp: 'Mover {effect} para antes',
	moveEffectDown: 'Mover {effect} para depois',
	effectsFull: 'Um elemento pode ter no máximo {count} efeitos.',
	typewriterTextOnly: 'A máquina de escrever revela apenas elementos de texto.',
	effectPhases: Object.freeze({ in: 'Entrada', loop: 'Repetição', out: 'Saída' }),
	effectPresets: Object.freeze({
		fade: 'Esmaecer',
		slide_up: 'Deslizar para cima',
		zoom: 'Zoom',
		spin: 'Girar',
		typewriter: 'Máquina de escrever',
		float: 'Flutuar',
		pulse: 'Pulsar',
		orbit: 'Órbita',
		bounce: 'Quicar'
	}),
	timelineEffect: '{phase} {effect}: {start} a {end}',
	cameraSection: 'Câmera',
	cameraEnable: 'Câmera virtual',
	cameraX: 'X da câmera (%)',
	cameraY: 'Y da câmera (%)',
	cameraWidth: 'Largura da câmera (%)',
	cameraHeight: 'Altura da câmera (%)',
	cameraFrame: 'quadro da câmera',
	cameraKeepAspect: 'Manter a proporção da cena',
	cameraStretched: 'Largura e altura diferentes: a saída fica esticada.',
	cameraPreset: 'Movimento de câmera',
	cameraPresetChoose: 'Escolha um movimento',
	cameraApplyPreset: 'Aplicar movimento',
	cameraApplyStoryboard: 'Aplicar movimento do storyboard ({move})',
	cameraReset: 'Redefinir câmera',
	cameraPresetApplied: 'Movimento de câmera aplicado: {preset}.',
	cameraClamped: '{label} foi mantido dentro da cena: {value} %.',
	cameraHint: 'Arraste o quadro no palco para movê-lo e um canto para redimensioná-lo (Shift libera a proporção, Alt redimensiona a partir do centro). A reprodução e as exportações mostram o que o quadro mostra.',
	cameraView: 'Visão da câmera',
	cameraViewNote: 'Visão da câmera: o palco mostra a saída. Desative para editar.',
	cameraFrameTag: 'Câmera',
	cameraFrameLabel: 'Quadro da câmera: {x}% da esquerda, {y}% do topo, {w}% de largura, {h}% de altura',
	cameraFrameKeys: 'As setas movem o quadro (Shift: passos maiores); mais e menos o redimensionam.',
	cameraTrack: 'Câmera',
	cameraKeyframe: 'Quadro-chave da câmera em {time}',
	cameraPresets: Object.freeze({
		'push-in': 'Aproximar',
		'pull-out': 'Afastar',
		'pan-left': 'Panorâmica à esquerda',
		'pan-right': 'Panorâmica à direita',
		'tilt-up': 'Inclinar para cima',
		'tilt-down': 'Inclinar para baixo'
	}),
	views: 'Visualizações',
	viewDesign: 'Design',
	viewBoard: 'Quadro',
	viewEkonte: 'Ekonte',
	viewAnimatic: 'Animatic',
	timingMode: 'Tempo',
	timingSeconds: 'Segundos (3.5s)',
	timingSecFrames: 'Segundos + quadros (3+12)',
	cutName: 'Corte {cut}',
	cutPicture: 'Imagem do corte {cut}',
	pictureLoading: 'Desenhando…',
	pictureFailed: 'Sem imagem',
	reuseTag: 'Reuso',
	shotSizes: Object.freeze({ EWS: 'Plano geral extremo', WS: 'Plano geral', MLS: 'Plano americano', MS: 'Plano médio', MCU: 'Meio primeiro plano', CU: 'Primeiro plano', ECU: 'Primeiríssimo plano', INSERT: 'Inserto' }),
	cameraAngles: Object.freeze({ eye: 'Altura dos olhos', high: 'Plongée', low: 'Contra-plongée', birds_eye: 'Vista aérea', worms_eye: 'Vista de baixo', dutch: 'Ângulo holandês', ots: 'Sobre o ombro', pov: 'Ponto de vista' }),
	cameraMoves: Object.freeze({
		static: 'Fixa',
		pan_left: 'Pan para a esquerda',
		pan_right: 'Pan para a direita',
		tilt_up: 'Tilt para cima',
		tilt_down: 'Tilt para baixo',
		dolly_in: 'Dolly in',
		dolly_out: 'Dolly out',
		truck_left: 'Travelling para a esquerda',
		truck_right: 'Travelling para a direita',
		zoom_in: 'Zoom in',
		zoom_out: 'Zoom out',
		handheld: 'Câmera na mão',
		follow: 'Acompanhamento'
	}),
	boardTitle: 'Quadro',
	boardCuts: 'Cortes',
	boardSummary: '{count, plural, one {# corte} other {# cortes}} · {duration}',
	boardCard: 'Corte {cut}: {name}, {duration}, {transition}',
	boardKeys: 'As setas passam de um corte a outro, Enter seleciona, Alt com uma seta move o corte para antes ou depois. Também é possível arrastar os cortes.',
	moveCutEarlier: 'Mover corte para antes',
	moveCutLater: 'Mover corte para depois',
	cutMoved: 'Corte {cut} movido para a posição {position} de {total}.',
	cutNumbering: 'Números dos cortes',
	renumberCuts: 'Renumerar cortes',
	keepCutNumbers: 'Manter números definidos',
	cutsRenumbered: 'Cortes renumerados.',
	cutsAlreadyNumbered: 'Os números dos cortes já estão em ordem.',
	ekonteTitle: 'Ekonte',
	ekonteCaption: 'Folha de ekonte, uma linha por corte',
	colCut: 'Corte',
	colPicture: 'Imagem',
	colAction: 'Ação / câmera',
	colDialogue: 'Diálogo / som',
	colTime: 'Tempo',
	fieldAction: 'Ação',
	fieldDialogue: 'Diálogo',
	fieldSound: 'Som (SE / BGM)',
	fieldTelop: 'Letreiro',
	cutDuration: 'Duração',
	fieldInCut: '{field}, corte {cut}',
	durationInvalid: 'Digite uma duração como 3,5, 3.5s ou 3+12 (de 0,2 s a 10 min).',
	cutStart: 'Começa em {time}',
	selectCut: 'Selecionar corte {cut}',
	editRefused: 'A alteração não foi salva: {error}',
	animaticTitle: 'Animatic',
	animaticPicture: 'Animatic, corte {cut}',
	previousCut: 'Corte anterior',
	nextCut: 'Próximo corte',
	captions: 'Legendas',
	animaticPosition: 'Corte {cut} ({position} de {total})',
	animaticKeys: 'Espaço ou K reproduz e pausa, as setas para a esquerda e a direita vão ao corte anterior ou ao próximo, vírgula e ponto avançam um quadro, Home e End vão ao início e ao fim.',
	animaticCuts: 'Cortes',
	animaticGoToCut: 'Ir para o corte {cut}, {duration}',
	layerParallax: 'Paralaxe',
	parallaxBgPreset: 'Fundo',
	parallaxMgPreset: 'Meio',
	parallaxFgPreset: 'Frente',
	layerAiEdit: 'Editar camada com IA',
	layerDecompose: 'Decompor camada',
	layerExportPng: 'Exportar camada PNG',
	aiProvenanceTitle: 'Origem IA',
	aiProvenanceModel: 'Modelo',
	aiProvenancePrompt: 'Prompt',
	aiProvenanceResolution: 'Resolução',
	convertSvgToLayers: 'Converter SVG em camadas editáveis',
	convertSvgSuccess: 'SVG convertido em camadas editáveis.'
});

/** The shipped dictionaries by BCP 47 tag. */
export const locales: Readonly<Record<'en' | 'ja' | 'pt-BR', Messages>> = Object.freeze({ en, ja, 'pt-BR': ptBR });

/**
 * Merge overrides onto a base dictionary (default {@link en}). The records
 * (`transitions`, `nodeTypes`, `elementKinds`, `blendModes`, `filterNames`, `variableTypes`, `keyframeProperties`, `proceduralPresets`, `proceduralParams`, `proceduralOptions`, `effectPhases`, `effectPresets`, `cameraPresets`, `shotSizes`, `cameraAngles`, `cameraMoves`) are merged key by key; `undefined` values are ignored.
 */
export function resolveMessages(overrides?: MessageOverrides, base: Messages = en): Messages {
	if (!overrides) return base;
	const merged: Record<string, unknown> = { ...base };
	for (const [key, value] of Object.entries(overrides)) {
		if (!(NESTED as readonly string[]).includes(key) && typeof value === 'string') merged[key] = value;
	}
	const nested = (from: Readonly<Record<string, string>>, over: Readonly<Record<string, string | undefined>> | undefined): Record<string, string> => {
		const out: Record<string, string> = { ...from };
		for (const [key, label] of Object.entries(over ?? {})) {
			if (typeof label === 'string') out[key] = label;
		}
		return out;
	};
	for (const key of NESTED) merged[key] = nested(base[key], overrides[key]);
	return merged as unknown as Messages;
}

/** `{name, plural, one {...} other {...}}`; a branch may hold `#` (the number) and `{placeholders}`. */
const PLURAL = /\{(\w+), plural, one \{((?:[^{}]|\{\w+\})*)\} other \{((?:[^{}]|\{\w+\})*)\}\}/g;

/**
 * Fill `{name}` placeholders of `template` from `values`. A count can pick
 * between a singular and a plural form with
 * `{count, plural, one {# item} other {# items}}` (`one` when the value is 1;
 * `#` is the number; a branch may hold other placeholders). Unknown
 * placeholders are left as written, so a missing value is visible rather than
 * silently empty.
 */
export function formatMessage(template: string, values: Readonly<Record<string, string | number>>): string {
	return template
		.replace(PLURAL, (match, name: string, one: string, other: string) => (Object.hasOwn(values, name) ? (Number(values[name]) === 1 ? one : other).replace(/#/g, String(values[name])) : match))
		.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : match));
}
