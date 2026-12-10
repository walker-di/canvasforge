/**
 * Canonical CanvasForge document types (schema version 1.0).
 *
 * The document is the single source of truth. Renderers, exporters and
 * editors are projections of it and never own state.
 *
 * Conventions:
 * - Time is integer milliseconds (`Ms`). Keyframe times are scene-local.
 * - Lengths are canvas pixels. Rotation and skew are degrees.
 * - Colours are `#rrggbb` or `#rrggbbaa`.
 */

/** A stable id (scene, layer, node, asset, track). Unique inside one document. */
export type Id = string;
/** A time or duration in integer milliseconds (D5). Frame time is `floor(frame) * 1000 / fps`. */
export type Ms = number;
/** A colour as `#rrggbb` or `#rrggbbaa`. */
export type Color = string;

/** Rectangle with components in `0..1`, relative to the scene canvas. */
export interface NormRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** The named easings (every `Easing` but a custom `cubicBezier`). */
export const EASING_PRESETS = ['linear', 'ease_in', 'ease_out', 'ease_in_out'] as const;

/** How a value moves between two keyframes: a named preset or a CSS-style cubic Bézier `[x1, y1, x2, y2]`. */
export type Easing = (typeof EASING_PRESETS)[number] | { cubicBezier: [number, number, number, number] };

/** One value of an animated property at a scene-local time. */
export interface Keyframe<T> {
	/** Scene-local time. */
	atMs: Ms;
	value: T;
	/** Easing applied from this keyframe to the next one. Default `linear`. */
	easing?: Easing | undefined;
}

/**
 * A property that is either a constant or animated by keyframes (sorted by `atMs`). Read it at a time with
 * {@link sampleNumber} / {@link sampleNormRect}; edit it with the store commands ({@link setKeyframe}, ...).
 */
export type Animatable<T> = T | { keyframes: Keyframe<T>[] };

/** Reference to an `image` template variable (`ImageNode.assetId`), replaced before rendering. */
export interface Var {
	var: string;
}

/** The kinds of asset a document can reference. */
export const ASSET_KINDS = ['image', 'video', 'audio', 'svg', 'model3d', 'font'] as const;
/** One of {@link ASSET_KINDS}. */
export type AssetKind = (typeof ASSET_KINDS)[number];

/**
 * A media file the document uses, listed once in `CFDocument.assets` and referenced by id from nodes, fonts and
 * audio clips. A `.cfz` bundle stores the bytes under `assets/` and rewrites `src` to `asset:<path>`.
 */
export interface AssetRef {
	id: Id;
	kind: AssetKind;
	/** `asset:<path>` (bundle-local), an https URL, or a blob/data URL (client only). */
	src: string;
	mime: string;
	bytes?: number | undefined;
	sha256?: string | undefined;
	width?: number | undefined;
	height?: number | undefined;
	durationMs?: Ms | undefined;
	hasAudio?: boolean | undefined;
	/** Host / provenance metadata. Never interpreted by the engine. */
	meta?: Record<string, unknown> | undefined;
}

/** A font face the document's text uses, loaded from a `font` asset. Exports never fall back to system fonts. */
export interface FontRef {
	family: string;
	weight: number;
	style: 'normal' | 'italic';
	assetId: Id;
}

/**
 * A template variable (RF-10, CF-209), declared in `CFDocument.variables`
 * under its name (`[A-Za-z_][A-Za-z0-9_.-]*`, at most 80 characters).
 *
 * - `text`: replaces `{{ name }}` placeholders in `TextNode.text`. `default`
 *   is any text (at most 20,000 characters).
 * - `image`: `ImageNode.assetId = { var: name }`. `default` is the id of an
 *   asset in `CFDocument.assets` (`""` means "no image yet"; the node then
 *   draws a placeholder).
 * - `color`: a colour slot bound through a node's `colorVars`
 *   (see {@link ColorVars}). `default` is `#rrggbb` or `#rrggbbaa` whenever
 *   a node binds the variable.
 */
export interface VariableDef {
	type: 'text' | 'image' | 'color';
	default: string;
}

/** Variable types, in display order. */
export const VARIABLE_TYPES = ['text', 'image', 'color'] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];

/** A colour slot a node can bind to a colour variable (see {@link ColorVars}). */
export type ColorVarSlot = 'fill' | 'stroke';

/**
 * Colour variable bindings of a node (CF-209): slot -> name of a `color`
 * variable. The variable's value (a template value, else its default)
 * replaces the slot when the document is rendered or exported:
 *
 * - `fill` of a shape or path: the solid `fill` (a gradient is replaced too);
 * - `stroke` of a shape or path: `stroke.color` (the node must have a stroke);
 * - `fill` of a text node: `base.fill` (runs with their own `fill` keep it).
 *
 * The literal colour in the slot stays in the document: the editing commands
 * keep it equal to the variable's default (binding, changing the default and
 * unbinding write it), so tools that ignore templates still see the colour
 * the template shows by default. A binding wins over a stale literal.
 * Chosen over `{ var }` inside `Paint`/`Color` so that every reader of
 * `fill`, `stroke.color` and `base.fill` keeps reading a colour.
 */
export interface ColorVars {
	fill?: string | undefined;
	stroke?: string | undefined;
}

/** The frame rates a document can declare. */
export const FPS_VALUES = [24, 25, 30, 50, 60] as const;
/** One of {@link FPS_VALUES}. */
export type Fps = (typeof FPS_VALUES)[number];

/** Shot sizes for storyboard metadata, from extreme wide shot to insert. */
export const SHOT_SIZES = ['EWS', 'WS', 'MLS', 'MS', 'MCU', 'CU', 'ECU', 'INSERT'] as const;
/** One of {@link SHOT_SIZES}. */
export type ShotSize = (typeof SHOT_SIZES)[number];

/** Camera angles for storyboard metadata. */
export const CAMERA_ANGLES = [
	'eye',
	'high',
	'low',
	'birds_eye',
	'worms_eye',
	'dutch',
	'ots',
	'pov'
] as const;
/** One of {@link CAMERA_ANGLES}. */
export type CameraAngle = (typeof CAMERA_ANGLES)[number];

/** Named camera moves for storyboard metadata (a scene `camera` can play the matching preset, core `cameraPresetForMove`). */
export const CAMERA_MOVE_TYPES = [
	'static',
	'pan_left',
	'pan_right',
	'tilt_up',
	'tilt_down',
	'dolly_in',
	'dolly_out',
	'truck_left',
	'truck_right',
	'zoom_in',
	'zoom_out',
	'handheld',
	'follow'
] as const;
/** One of {@link CAMERA_MOVE_TYPES}. */
export type CameraMoveType = (typeof CAMERA_MOVE_TYPES)[number];

/** Pre-production metadata carried by a scene (storyboard / ekonte / animatic views). */
export interface StoryboardMeta {
	cutNumber: string;
	shotSize?: ShotSize | undefined;
	cameraAngle?: CameraAngle | undefined;
	cameraMove?: CameraMoveType | undefined;
	action: string;
	dialogue: string;
	sound: string;
	telop: string;
	reuse?: boolean | undefined;
	ux?: { stage?: string | undefined; emotion?: string | undefined; touchpoint?: string | undefined } | undefined;
}

/** Transition kinds that take a duration and an optional easing. The `*3d` kinds draw on a 3D mesh. */
export const TIMED_TRANSITION_KINDS = [
	'crossfade',
	'zoom',
	'iris',
	'glitch',
	'cube3d',
	'flip3d',
	'door3d'
] as const;
/** Transition kinds that also take a direction. */
export const DIRECTIONAL_TRANSITION_KINDS = ['slide', 'wipe'] as const;
/** Directions of a slide or wipe transition. */
export const TRANSITION_DIRECTIONS = ['left', 'right', 'up', 'down', 'diagonal'] as const;

/**
 * Transition into a scene. It plays over the tail of the previous scene, so
 * the document duration is always the plain sum of scene durations.
 */
export type Transition =
	| { kind: 'cut' }
	| { kind: (typeof TIMED_TRANSITION_KINDS)[number]; durationMs: Ms; easing?: Easing | undefined }
	| { kind: 'fade_color'; color: Color; durationMs: Ms }
	| {
			kind: (typeof DIRECTIONAL_TRANSITION_KINDS)[number];
			direction: (typeof TRANSITION_DIRECTIONS)[number];
			durationMs: Ms;
			easing?: Easing | undefined;
	  };

/** A fill: a solid {@link Color} or a linear / radial gradient (`angle` in degrees for linear gradients). */
export type Paint =
	| Color
	| { type: 'linear' | 'radial'; stops: { offset: number; color: Color }[]; angle?: number | undefined };

/** An outline: colour, width in canvas pixels, optional dash pattern, caps and joins. */
export interface Stroke {
	color: Color;
	width: number;
	dash?: number[] | undefined;
	cap?: 'butt' | 'round' | undefined;
	join?: 'miter' | 'round' | undefined;
}

/**
 * A node filter (`NodeBase.filters`, at most `MAX_FILTERS`, applied in array
 * order to the node's drawn content, children included for a group).
 *
 * Lengths (`blur.strength`, `drop_shadow.blur`, `offsetX`, `offsetY`) are px
 * in the node's own coordinate space, like its `width`: they scale and rotate
 * with the node's transform, its groups, the scene camera and the output
 * resolution (as SVG and CSS filters do). Colours are straight (not
 * premultiplied) sRGB values in `0..1`.
 *
 * - `blur`: Gaussian-like blur; `strength` is the blur radius in px
 *   (`0..MAX_FILTER_BLUR`, 0 = none), sampled every frame.
 * - `color`: four adjustments composed into ONE 4x5 colour matrix
 *   (`colorAdjustmentMatrix`) applied to the unpremultiplied colour. A pixel
 *   goes through them in the order hue, saturation, contrast, brightness
 *   (matrix `B * C * S * H`), with no clamping between steps:
 *   `hue` rotates around the grey axis by that many degrees (-360..360, neutral 0);
 *   `saturation` (-1..10, neutral 0, -1 = grey as the mean of r, g, b) scales the
 *   distance from that grey by `1 + saturation`; `contrast` (-1..10, neutral 0,
 *   -1 = flat 50 % grey) scales around 0.5 by `1 + contrast`; `brightness`
 *   (0..10, neutral 1, 0 = black) multiplies r, g, b. A missing field is neutral;
 *   a filter whose fields are all neutral draws nothing different (it is skipped).
 * - `color_matrix`: 20 numbers, row-major 4x5 (rows r, g, b, a; columns r, g,
 *   b, a, offset) applied to the unpremultiplied colour in `0..1`; offsets are
 *   `0..1` units, as in SVG `feColorMatrix` (not 0..255). The identity is skipped.
 * - `drop_shadow`: the node's alpha silhouette tinted `color`, blurred by
 *   `blur` px (`0..MAX_FILTER_BLUR`), moved by `offsetX`/`offsetY` px
 *   (`|v| <= MAX_FILTER_OFFSET`) and drawn under the node at opacity
 *   `alpha * colourAlpha` (`alpha` 0..1; `#rrggbbaa` alpha multiplies it).
 * - `chroma_key`: keys out pixels near `color` (its alpha is ignored); see
 *   `chromaKeyPixel` for the exact maths. `similarity`, `smoothness` and
 *   `spill` are `0..1`; all three 0 changes nothing.
 */
export type Filter =
	| { type: 'blur'; strength: Animatable<number> }
	| {
			type: 'color';
			brightness?: number | undefined;
			contrast?: number | undefined;
			saturation?: number | undefined;
			hue?: number | undefined;
	  }
	| { type: 'color_matrix'; matrix: number[] }
	| { type: 'drop_shadow'; color: Color; blur: number; offsetX: number; offsetY: number; alpha: number }
	| { type: 'chroma_key'; color: Color; similarity: number; smoothness: number; spill: number };

/** The `type` of every {@link Filter}. */
export const FILTER_TYPES = ['blur', 'color', 'color_matrix', 'drop_shadow', 'chroma_key'] as const;

/**
 * `NodeBase.mask`: the node is drawn only where the mask target `nodeId`
 * covers (or, with `inverse`, only where it does not).
 *
 * Rules (RF-09; the renderer follows them, the editing commands enforce them):
 * - The target is a `shape` or `path` node of the same scene, in any layer,
 *   that is neither the node itself nor one of its ancestors or descendants.
 * - A mask target is never drawn as content. Its coverage is binary: its
 *   fill and stroke geometry at the frame (transform, keyframes and effects
 *   included); colours, opacity, filters, blend mode and its own mask are ignored.
 * - The target masks while it is visible at the frame: its own `visible` flag
 *   and clip window and those of its groups count; its layer's visibility,
 *   opacity and guide role do not (a hidden or guide layer is a good place to
 *   keep mask shapes). A target that is not visible covers nothing: a normal
 *   mask then hides the node, an inverse mask shows all of it.
 * - Filters of the masked node apply first; the mask clips the result (a
 *   drop shadow outside the mask area is cut off: shadow a group instead).
 * - Several nodes may share one target. A mask target cannot itself be
 *   masked, and a masked node cannot be a mask target, so masks never chain
 *   or form cycles.
 * - The schema only checks that the target exists in the same scene; a
 *   renderer draws a node whose mask breaks another rule unmasked.
 */
export interface NodeMask {
	nodeId: Id;
	inverse?: boolean | undefined;
}

/** Animation presets an {@link EffectRef} can play (entrance, loop or exit). */
export const EFFECT_PRESETS = [
	'fade',
	'slide_up',
	'zoom',
	'spin',
	'typewriter',
	'float',
	'pulse',
	'orbit',
	'bounce'
] as const;

/**
 * A preset animation on a node: `in` plays at the start of the node's visible window, `out` at its end, `loop`
 * repeats in between. Effects add to the keyframed transform and opacity (core `evalEffects`).
 */
export interface EffectRef {
	phase: 'in' | 'loop' | 'out';
	preset: (typeof EFFECT_PRESETS)[number];
	durationMs?: Ms | undefined;
	delayMs?: Ms | undefined;
	amount?: number | undefined;
}

/**
 * Where a node sits in its parent: position of the anchor in canvas pixels, scale, rotation and skew in degrees,
 * and the anchor as a fraction of the node box (`0.5, 0.5` is the centre). Every component but the anchor can
 * be keyframed.
 */
export interface NodeTransform {
	x: Animatable<number>;
	y: Animatable<number>;
	scaleX: Animatable<number>;
	scaleY: Animatable<number>;
	rotation: Animatable<number>;
	skewX: Animatable<number>;
	skewY: Animatable<number>;
	anchorX: number;
	anchorY: number;
}

/** Blend modes a node can draw with. */
export const BLEND_MODES = ['normal', 'multiply', 'screen', 'add', 'overlay'] as const;

/** Fields every node shares: id, visibility, lock, transform, opacity, blend mode, filters, mask, clip window and effects. */
export interface NodeBase {
	id: Id;
	name?: string | undefined;
	visible: boolean;
	locked: boolean;
	transform: NodeTransform;
	opacity: Animatable<number>;
	blendMode?: (typeof BLEND_MODES)[number] | undefined;
	/** See {@link Filter}. */
	filters?: Filter[] | undefined;
	/** See {@link NodeMask}. */
	mask?: NodeMask | undefined;
	/** Visibility window inside the scene. */
	clip?: { startMs: Ms; durationMs: Ms } | undefined;
	effects?: EffectRef[] | undefined;
	/** Host / provenance metadata. Never interpreted by the engine. */
	meta?: Record<string, unknown> | undefined;
}

/** Character style of a text node (`TextNode.base`) and of its style runs. */
export interface TextStyle {
	fontFamily: string;
	fontSize: number;
	fontWeight: number;
	italic: boolean;
	fill: Color;
	background?: Color | undefined;
	underline?: boolean | undefined;
	strike?: boolean | undefined;
	letterSpacing: number;
}

/** Style override for the UTF-16 range `[start, end)`. Runs are sorted and do not overlap. */
export interface TextRun {
	start: number;
	end: number;
	style: Partial<TextStyle>;
}

/** Paragraph style of a text node: alignment and line height (a multiple of the font size). */
export interface ParagraphStyle {
	align: 'left' | 'center' | 'right' | 'justify';
	lineHeight: number;
}

/** A group: its children draw in order inside its transform, opacity and clip window. */
export interface GroupNode extends NodeBase {
	type: 'group';
	children: Node[];
}

/** A rectangle, ellipse, polygon or star of `width` x `height`, with fill and stroke. */
export interface ShapeNode extends NodeBase {
	type: 'shape';
	shape: 'rect' | 'ellipse' | 'polygon' | 'star';
	width: number;
	height: number;
	cornerRadius?: number | undefined;
	points?: number | undefined;
	innerRatio?: number | undefined;
	fill?: Paint | undefined;
	stroke?: Stroke | undefined;
	/** Colour variable bindings of `fill` and `stroke` (CF-209, {@link ColorVars}). */
	colorVars?: ColorVars | undefined;
}

/** A vector path from SVG path data (`d`), with fill and stroke. */
export interface PathNode extends NodeBase {
	type: 'path';
	d: string;
	fill?: Paint | undefined;
	stroke?: Stroke | undefined;
	/** Colour variable bindings of `fill` and `stroke` (CF-209, {@link ColorVars}). */
	colorVars?: ColorVars | undefined;
}

/**
 * Rich text: a plain `text` string with a base style and style `runs` over UTF-16 ranges, laid out by the shared
 * text layout of core (D7), so the renderer, SVG and PDF break lines the same way. `{{name}}` placeholders are
 * text template variables.
 */
export interface TextNode extends NodeBase {
	type: 'text';
	width: number;
	autoHeight: boolean;
	height?: number | undefined;
	text: string;
	runs: TextRun[];
	paragraph: ParagraphStyle;
	base: TextStyle;
	/** Colour variable binding of `base.fill` (CF-209, {@link ColorVars}; only `fill`). */
	colorVars?: Pick<ColorVars, 'fill'> | undefined;
}

/** A raster image (or an `image` template variable) drawn into `width` x `height` with `fit`, an optional crop and tint. */
export interface ImageNode extends NodeBase {
	type: 'image';
	assetId: Id | Var;
	width: number;
	height: number;
	crop?: NormRect | undefined;
	fit: 'fill' | 'contain' | 'cover';
	tint?: Color | undefined;
}

/** A sanitised SVG asset drawn as vectors (`vector`, when the preflight allows it) or as a texture, with optional colour remapping. */
export interface SvgNode extends NodeBase {
	type: 'svg';
	assetId: Id;
	mode: 'vector' | 'texture';
	width: number;
	height: number;
	recolor?: Record<Color, Color> | undefined;
}

/**
 * A video clip (CF-303). The frame it shows at a scene time is core
 * `videoMediaTime`: playback starts at the node's clip window start (or the
 * scene start), advances at `playbackRate`, plays the source from `trimInMs`
 * up to `trimOutMs` (exclusive; the asset's end when absent) and then loops
 * or holds its last frame. The picture is stretched over `width` x `height`
 * (like an image with fit `fill`) after `crop`. Audio fields are used by the
 * audio graph (CF-304).
 */
export interface VideoNode extends NodeBase {
	type: 'video';
	/** A `video` asset; its `durationMs`, `width` and `height` should be declared (the editor probes them on insert). */
	assetId: Id;
	width: number;
	height: number;
	/** Source region (normalised to the video frame), drawn stretched over the node box. */
	crop?: NormRect | undefined;
	/** Media time (ms) playback starts from. */
	trimInMs: Ms;
	/** Media time (ms) playback stops before; ignored when it is not after `trimInMs`. Absent: the end of the asset. */
	trimOutMs?: Ms | undefined;
	/** Speed, `0.1..10` (`MIN_VIDEO_PLAYBACK_RATE`..`MAX_VIDEO_PLAYBACK_RATE`). */
	playbackRate: number;
	/** Restart from `trimInMs` at the end of the trimmed span instead of holding the last frame. */
	loop: boolean;
	volume: Animatable<number>;
	muted: boolean;
	fadeInMs?: Ms | undefined;
	fadeOutMs?: Ms | undefined;
}

/** A sound in a scene: an `audio` asset played from `trimInMs` with a keyframable volume and fades. It has no box on the stage. */
export interface AudioNode extends NodeBase {
	type: 'audio';
	assetId: Id;
	trimInMs: Ms;
	trimOutMs?: Ms | undefined;
	volume: Animatable<number>;
	fadeInMs?: Ms | undefined;
	fadeOutMs?: Ms | undefined;
}

/**
 * A 3D object (a primitive or a glTF / GLB / OBJ asset) drawn by `@canvasforge/renderer-3d` into its
 * `width` x `height` box, with keyframable rotation, an optional auto spin, a camera, a material override and an
 * animation clip driven by scene time.
 */
export interface Model3dNode extends NodeBase {
	type: 'model3d';
	width: number;
	height: number;
	source:
		| { kind: 'asset'; assetId: Id }
		| { kind: 'primitive'; shape: 'cube' | 'torus' | 'crystal' | 'mockup' };
	rotX: Animatable<number>;
	rotY: Animatable<number>;
	rotZ: Animatable<number>;
	autoSpin?: { axis: 'x' | 'y' | 'z'; degPerSec: number } | undefined;
	camera: { fov: number; distance: number };
	environment: 'room' | 'none';
	material?:
		| {
				color?: Color | undefined;
				wireframe?: boolean | undefined;
				metalness?: number | undefined;
				roughness?: number | undefined;
		  }
		| undefined;
	/** glTF animation clip driven by scene time. */
	clipName?: string | undefined;
}

/** A seeded procedural drawing (bar chart, particles, spectrum), deterministic for a scene time. */
export interface ProceduralNode extends NodeBase {
	type: 'procedural';
	width: number;
	height: number;
	preset: 'bar-chart' | 'particles' | 'spectrum';
	seed: number;
	params: Record<string, number | string>;
}

/** Any node of a layer or group, told apart by `type`. */
export type Node =
	| GroupNode
	| ShapeNode
	| PathNode
	| TextNode
	| ImageNode
	| SvgNode
	| VideoNode
	| AudioNode
	| Model3dNode
	| ProceduralNode;

/** The `type` of a {@link Node}. */
export type NodeType = Node['type'];

/** A layer of a scene: an ordered list of nodes (later nodes draw on top) with visibility, lock and opacity. */
export interface Layer {
	id: Id;
	name: string;
	visible: boolean;
	locked: boolean;
	opacity: number;
	/** `guide` layers are editor aids and are never exported. */
	role?: 'content' | 'guide' | undefined;
	/**
	 * Parallax depth factor (`0..4`, default `1`). `0` pins the layer against
	 * camera movement, `< 1` moves slower (background), `1` moves 1:1 with the
	 * camera, and `> 1` moves faster (foreground).
	 */
	parallax?: number | undefined;
	/** Host / provenance metadata. Never interpreted by the engine. */
	meta?: Record<string, unknown> | undefined;
	children: Node[];
}

/**
 * A page / cut of the document: its own duration, background, optional size override, the transition into it
 * (played over the tail of the previous scene, D6), an optional animated camera rectangle, layers and storyboard
 * notes.
 */
export interface Scene {
	id: Id;
	name: string;
	width?: number | undefined;
	height?: number | undefined;
	background?: Color | undefined;
	durationMs: Ms;
	transitionIn?: Transition | undefined;
	camera?: { rect: Animatable<NormRect> } | undefined;
	layers: Layer[];
	storyboard?: StoryboardMeta | undefined;
}

/** A clip on a document audio track: an `audio` asset placed at a document time, trimmed, with a volume and fades. */
export interface AudioClip {
	assetId: Id;
	startMs: Ms;
	trimInMs: Ms;
	durationMs: Ms;
	volume: number;
	fadeInMs?: Ms | undefined;
	fadeOutMs?: Ms | undefined;
}

/** A document-level audio track (music, voice-over) that plays across scenes. */
export interface AudioTrack {
	id: Id;
	name: string;
	clips: AudioClip[];
}

/** The schema version this build of core writes. Older documents are upgraded by {@link migrate}. */
export const SCHEMA_VERSION = '1.0' as const;

/**
 * The canonical CanvasForge document: canvas size, frame rate, fonts, assets, template variables, scenes and
 * document audio tracks. It is plain JSON; check it with `parseDocument` and edit it through a store
 * (`createStore`) to get undo and redo.
 */
export interface CFDocument {
	schemaVersion: typeof SCHEMA_VERSION;
	id: Id;
	title: string;
	width: number;
	height: number;
	fps: Fps;
	background: Color;
	fonts: FontRef[];
	assets: Record<Id, AssetRef>;
	variables: Record<string, VariableDef>;
	scenes: Scene[];
	audioTracks: AudioTrack[];
	/** Host data. Never interpreted by the engine. */
	meta?: Record<string, unknown> | undefined;
}
