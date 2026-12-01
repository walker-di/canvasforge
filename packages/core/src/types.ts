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

export type Id = string;
export type Ms = number;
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

export type Easing = (typeof EASING_PRESETS)[number] | { cubicBezier: [number, number, number, number] };

export interface Keyframe<T> {
	/** Scene-local time. */
	atMs: Ms;
	value: T;
	/** Easing applied from this keyframe to the next one. Default `linear`. */
	easing?: Easing | undefined;
}

export type Animatable<T> = T | { keyframes: Keyframe<T>[] };

/** Reference to an `image` template variable (`ImageNode.assetId`), replaced before rendering. */
export interface Var {
	var: string;
}

export const ASSET_KINDS = ['image', 'video', 'audio', 'svg', 'model3d', 'font'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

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
}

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

export const FPS_VALUES = [24, 25, 30, 50, 60] as const;
export type Fps = (typeof FPS_VALUES)[number];

export const SHOT_SIZES = ['EWS', 'WS', 'MLS', 'MS', 'MCU', 'CU', 'ECU', 'INSERT'] as const;
export type ShotSize = (typeof SHOT_SIZES)[number];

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
export type CameraAngle = (typeof CAMERA_ANGLES)[number];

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

export const TIMED_TRANSITION_KINDS = [
	'crossfade',
	'zoom',
	'iris',
	'glitch',
	'cube3d',
	'flip3d',
	'door3d'
] as const;
export const DIRECTIONAL_TRANSITION_KINDS = ['slide', 'wipe'] as const;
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

export type Paint =
	| Color
	| { type: 'linear' | 'radial'; stops: { offset: number; color: Color }[]; angle?: number | undefined };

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

export interface EffectRef {
	phase: 'in' | 'loop' | 'out';
	preset: (typeof EFFECT_PRESETS)[number];
	durationMs?: Ms | undefined;
	delayMs?: Ms | undefined;
	amount?: number | undefined;
}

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

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'add', 'overlay'] as const;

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
}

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

export interface ParagraphStyle {
	align: 'left' | 'center' | 'right' | 'justify';
	lineHeight: number;
}

export interface GroupNode extends NodeBase {
	type: 'group';
	children: Node[];
}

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

export interface PathNode extends NodeBase {
	type: 'path';
	d: string;
	fill?: Paint | undefined;
	stroke?: Stroke | undefined;
	/** Colour variable bindings of `fill` and `stroke` (CF-209, {@link ColorVars}). */
	colorVars?: ColorVars | undefined;
}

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

export interface ImageNode extends NodeBase {
	type: 'image';
	assetId: Id | Var;
	width: number;
	height: number;
	crop?: NormRect | undefined;
	fit: 'fill' | 'contain' | 'cover';
	tint?: Color | undefined;
}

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

export interface AudioNode extends NodeBase {
	type: 'audio';
	assetId: Id;
	trimInMs: Ms;
	trimOutMs?: Ms | undefined;
	volume: Animatable<number>;
	fadeInMs?: Ms | undefined;
	fadeOutMs?: Ms | undefined;
}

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

export interface ProceduralNode extends NodeBase {
	type: 'procedural';
	width: number;
	height: number;
	preset: 'bar-chart' | 'particles' | 'spectrum';
	seed: number;
	params: Record<string, number | string>;
}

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

export type NodeType = Node['type'];

export interface Layer {
	id: Id;
	name: string;
	visible: boolean;
	locked: boolean;
	opacity: number;
	/** `guide` layers are editor aids and are never exported. */
	role?: 'content' | 'guide' | undefined;
	children: Node[];
}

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

export interface AudioClip {
	assetId: Id;
	startMs: Ms;
	trimInMs: Ms;
	durationMs: Ms;
	volume: number;
	fadeInMs?: Ms | undefined;
	fadeOutMs?: Ms | undefined;
}

export interface AudioTrack {
	id: Id;
	name: string;
	clips: AudioClip[];
}

export const SCHEMA_VERSION = '1.0' as const;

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
