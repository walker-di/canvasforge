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

export type Easing =
	| 'linear'
	| 'ease_in'
	| 'ease_out'
	| 'ease_in_out'
	| { cubicBezier: [number, number, number, number] };

export interface Keyframe<T> {
	/** Scene-local time. */
	atMs: Ms;
	value: T;
	/** Easing applied from this keyframe to the next one. Default `linear`. */
	easing?: Easing | undefined;
}

export type Animatable<T> = T | { keyframes: Keyframe<T>[] };

/** Reference to a template variable, replaced before rendering. */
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

export interface VariableDef {
	type: 'text' | 'image' | 'color';
	default: string;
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
	filters?: Filter[] | undefined;
	mask?: { nodeId: Id; inverse?: boolean | undefined } | undefined;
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
}

export interface PathNode extends NodeBase {
	type: 'path';
	d: string;
	fill?: Paint | undefined;
	stroke?: Stroke | undefined;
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

export interface VideoNode extends NodeBase {
	type: 'video';
	assetId: Id;
	width: number;
	height: number;
	crop?: NormRect | undefined;
	trimInMs: Ms;
	trimOutMs?: Ms | undefined;
	playbackRate: number;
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
