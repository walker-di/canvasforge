import { z } from 'zod';
import {
	ASSET_KINDS,
	BLEND_MODES,
	CAMERA_ANGLES,
	CAMERA_MOVE_TYPES,
	DIRECTIONAL_TRANSITION_KINDS,
	EASING_PRESETS,
	EFFECT_PRESETS,
	SCHEMA_VERSION,
	SHOT_SIZES,
	TIMED_TRANSITION_KINDS,
	TRANSITION_DIRECTIONS,
	type CFDocument,
	type Easing,
	type EffectRef,
	type Filter,
	type Layer,
	type Node
} from './types.js';
import { EFFECT_AMOUNT_RANGES, EFFECT_PHASE_PRESETS } from './scene/effects.js';

/** Shortest scene, in ms. */
export const MIN_SCENE_DURATION_MS = 200;
/** Longest scene (10 minutes), in ms. */
export const MAX_SCENE_DURATION_MS = 600_000;
/** Largest canvas or scene side, in pixels. */
export const MAX_CANVAS_SIDE = 8192;
/** Most scenes in one document. */
export const MAX_SCENES = 2000;
/** Deepest group nesting the schema accepts. */
export const MAX_NODE_DEPTH = 16;

const id = z.string().min(1).max(160);
const ms = z.number().int().min(0);
const finite = z.number().refine(Number.isFinite, 'must be finite');
const unit = z.number().min(0).max(1);
const color = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u, 'expected #rrggbb or #rrggbbaa');
const size = z.number().positive().max(MAX_CANVAS_SIDE * 4);

const normRect = z.object({ x: finite, y: finite, w: z.number().positive(), h: z.number().positive() });

/** One easing (zod). Shared by schema validation and `setKeyframe`. */
export const easingSchema: z.ZodType<Easing> = z.union([
	z.enum(EASING_PRESETS),
	z.object({ cubicBezier: z.tuple([unit, finite, unit, finite]) })
]);

function animatable<T extends z.ZodType>(value: T) {
	return z.union([
		value,
		z.object({
			keyframes: z
				.array(z.object({ atMs: ms, value, easing: easingSchema.optional() }))
				.min(1)
				.refine(
					(frames) => frames.every((frame, index) => index === 0 || frame.atMs > frames[index - 1]!.atMs),
					'keyframes must be sorted by strictly increasing atMs'
				)
		})
	]);
}

const paint = z.union([
	color,
	z.object({
		type: z.enum(['linear', 'radial']),
		stops: z.array(z.object({ offset: unit, color })).min(2),
		angle: finite.optional()
	})
]);

const stroke = z.object({
	color,
	width: z.number().min(0),
	dash: z.array(z.number().min(0)).optional(),
	cap: z.enum(['butt', 'round']).optional(),
	join: z.enum(['miter', 'round']).optional()
});

/** Most filters one node may carry. */
export const MAX_FILTERS = 8;
/** Largest blur radius of `blur.strength` and `drop_shadow.blur`, px (node-local units). */
export const MAX_FILTER_BLUR = 1000;
/** Largest absolute `drop_shadow.offsetX` / `offsetY`, px (node-local units). */
export const MAX_FILTER_OFFSET = MAX_CANVAS_SIDE * 4;
/**
 * Accepted `[min, max]` of each `color` filter field (see `Filter` in types.ts
 * for the meaning; the neutral values are brightness 1, the others 0).
 */
export const COLOR_FILTER_RANGES: Readonly<Record<'brightness' | 'contrast' | 'saturation' | 'hue', readonly [number, number]>> = Object.freeze({
	brightness: [0, 10],
	contrast: [-1, 10],
	saturation: [-1, 10],
	hue: [-360, 360]
});

const blurRadius = z.number().min(0).max(MAX_FILTER_BLUR);
const filterOffset = z.number().min(-MAX_FILTER_OFFSET).max(MAX_FILTER_OFFSET);
const colorField = (key: keyof typeof COLOR_FILTER_RANGES) =>
	z.number().min(COLOR_FILTER_RANGES[key][0]).max(COLOR_FILTER_RANGES[key][1]).optional();

/** One node filter (zod). The editing commands validate filters with it. */
export const filterSchema: z.ZodType<Filter> = z.discriminatedUnion('type', [
	z.object({ type: z.literal('blur'), strength: animatable(blurRadius) }),
	z.object({
		type: z.literal('color'),
		brightness: colorField('brightness'),
		contrast: colorField('contrast'),
		saturation: colorField('saturation'),
		hue: colorField('hue')
	}),
	z.object({ type: z.literal('color_matrix'), matrix: z.array(finite).length(20) }),
	z.object({
		type: z.literal('drop_shadow'),
		color,
		blur: blurRadius,
		offsetX: filterOffset,
		offsetY: filterOffset,
		alpha: unit
	}),
	z.object({ type: z.literal('chroma_key'), color, similarity: unit, smoothness: unit, spill: unit })
]);

const effectSchema = z.object({
	phase: z.enum(['in', 'loop', 'out']),
	preset: z.enum(EFFECT_PRESETS),
	durationMs: ms.optional(),
	delayMs: ms.optional(),
	amount: finite.optional()
});

const nodeBase = {
	id,
	name: z.string().max(200).optional(),
	visible: z.boolean(),
	locked: z.boolean(),
	transform: z.object({
		x: animatable(finite),
		y: animatable(finite),
		scaleX: animatable(finite),
		scaleY: animatable(finite),
		rotation: animatable(finite),
		skewX: animatable(finite),
		skewY: animatable(finite),
		anchorX: unit,
		anchorY: unit
	}),
	opacity: animatable(unit),
	blendMode: z.enum(BLEND_MODES).optional(),
	filters: z.array(filterSchema).max(MAX_FILTERS).optional(),
	mask: z.object({ nodeId: id, inverse: z.boolean().optional() }).optional(),
	clip: z.object({ startMs: ms, durationMs: ms.min(1) }).optional(),
	effects: z.array(effectSchema).max(8).optional(),
	meta: z.record(z.string(), z.unknown()).optional()
};

const textStyle = z.object({
	fontFamily: z.string().min(1).max(120),
	fontSize: z.number().positive().max(2000),
	fontWeight: z.number().int().min(100).max(900),
	italic: z.boolean(),
	fill: color,
	background: color.optional(),
	underline: z.boolean().optional(),
	strike: z.boolean().optional(),
	letterSpacing: finite
});

const variableRef = z.object({ var: z.string().min(1).max(80) });

/** Longest variable name, UTF-16 code units. */
export const MAX_VARIABLE_NAME_LENGTH = 80;
/**
 * A valid template variable name: `[A-Za-z_][A-Za-z0-9_.-]*`, at most
 * {@link MAX_VARIABLE_NAME_LENGTH} characters (the names `{{ name }}`
 * placeholders can carry). The editing commands enforce it; `parseDocument`
 * enforces it for colour bindings only, so older documents stay valid.
 */
export const VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/u;
const variableName = z.string().max(MAX_VARIABLE_NAME_LENGTH).regex(VARIABLE_NAME_PATTERN, 'expected a variable name');
/** True when `value` is `#rrggbb` or `#rrggbbaa` (the schema's colour). */
export function isColor(value: unknown): value is string {
	return color.safeParse(value).success;
}
const strokeColorVars = z.object({ fill: variableName.optional(), stroke: variableName.optional() }).strict();
const textColorVars = z.object({ fill: variableName.optional() }).strict();

// The node tree is recursive through groups. `nodeSchema` is declared first
// (lazily) so that `groupNode` can refer to it.
const nodeSchema: z.ZodType<Node> = z.lazy(() => nodeUnion);

const groupNode = z.object({ ...nodeBase, type: z.literal('group'), children: z.array(nodeSchema) });

const shapeNode = z.object({
	...nodeBase,
	type: z.literal('shape'),
	shape: z.enum(['rect', 'ellipse', 'polygon', 'star']),
	width: size,
	height: size,
	cornerRadius: z.number().min(0).optional(),
	points: z.number().int().min(3).max(64).optional(),
	innerRatio: unit.optional(),
	fill: paint.optional(),
	stroke: stroke.optional(),
	colorVars: strokeColorVars.optional()
});

const pathNode = z.object({
	...nodeBase,
	type: z.literal('path'),
	d: z.string().min(1).max(200_000),
	fill: paint.optional(),
	stroke: stroke.optional(),
	colorVars: strokeColorVars.optional()
});

const textNode = z
	.object({
		...nodeBase,
		type: z.literal('text'),
		width: size,
		autoHeight: z.boolean(),
		height: size.optional(),
		text: z.string().max(20_000),
		runs: z.array(z.object({ start: ms, end: ms, style: textStyle.partial() })),
		paragraph: z.object({
			align: z.enum(['left', 'center', 'right', 'justify']),
			lineHeight: z.number().positive().max(10)
		}),
		base: textStyle,
		colorVars: textColorVars.optional()
	})
	.refine(
		(node) =>
			node.runs.every(
				(run, index) =>
					run.start < run.end &&
					run.end <= node.text.length &&
					(index === 0 || run.start >= node.runs[index - 1]!.end)
			),
		{ message: 'runs must be sorted, non-overlapping and inside the text', path: ['runs'] }
	);

const imageNode = z.object({
	...nodeBase,
	type: z.literal('image'),
	assetId: z.union([id, variableRef]),
	width: size,
	height: size,
	crop: normRect.optional(),
	fit: z.enum(['fill', 'contain', 'cover']),
	tint: color.optional()
});

const svgNode = z.object({
	...nodeBase,
	type: z.literal('svg'),
	assetId: id,
	mode: z.enum(['vector', 'texture']),
	width: size,
	height: size,
	recolor: z.record(color, color).optional()
});

const videoNode = z.object({
	...nodeBase,
	type: z.literal('video'),
	assetId: id,
	width: size,
	height: size,
	crop: normRect.optional(),
	trimInMs: ms,
	trimOutMs: ms.optional(),
	playbackRate: z.number().min(0.1).max(10),
	loop: z.boolean(),
	volume: animatable(z.number().min(0).max(4)),
	muted: z.boolean(),
	fadeInMs: ms.optional(),
	fadeOutMs: ms.optional()
});

const audioNode = z.object({
	...nodeBase,
	type: z.literal('audio'),
	assetId: id,
	trimInMs: ms,
	trimOutMs: ms.optional(),
	volume: animatable(z.number().min(0).max(4)),
	fadeInMs: ms.optional(),
	fadeOutMs: ms.optional()
});

const model3dNode = z.object({
	...nodeBase,
	type: z.literal('model3d'),
	width: size,
	height: size,
	source: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('asset'), assetId: id }),
		z.object({ kind: z.literal('primitive'), shape: z.enum(['cube', 'torus', 'crystal', 'mockup']) })
	]),
	rotX: animatable(finite),
	rotY: animatable(finite),
	rotZ: animatable(finite),
	autoSpin: z.object({ axis: z.enum(['x', 'y', 'z']), degPerSec: finite }).optional(),
	camera: z.object({ fov: z.number().min(1).max(170), distance: z.number().positive() }),
	environment: z.enum(['room', 'none']),
	material: z
		.object({
			color: color.optional(),
			wireframe: z.boolean().optional(),
			metalness: unit.optional(),
			roughness: unit.optional()
		})
		.optional(),
	clipName: z.string().max(200).optional()
});

const proceduralNode = z.object({
	...nodeBase,
	type: z.literal('procedural'),
	width: size,
	height: size,
	preset: z.enum(['bar-chart', 'particles', 'spectrum']),
	seed: z.number().int(),
	// Lenient, as before CF-307, so older documents keep loading: unknown or out-of-range params are
	// ignored or clamped when drawing (core `proceduralParam`). The editing commands check the params
	// they write with `proceduralParamIssues`.
	params: z.record(z.string(), z.union([finite, z.string().max(500)]))
});

const nodeUnion = z.union([
	groupNode,
	shapeNode,
	pathNode,
	textNode,
	imageNode,
	svgNode,
	videoNode,
	audioNode,
	model3dNode,
	proceduralNode
]);

const layerSchema: z.ZodType<Layer> = z.object({
	id,
	name: z.string().max(200),
	visible: z.boolean(),
	locked: z.boolean(),
	opacity: unit,
	role: z.enum(['content', 'guide']).optional(),
	parallax: z.number().min(0).max(4).optional(),
	meta: z.record(z.string(), z.unknown()).optional(),
	children: z.array(nodeSchema)
});

const transition = z.union([
	z.object({ kind: z.literal('cut') }),
	z.object({ kind: z.enum(TIMED_TRANSITION_KINDS), durationMs: ms, easing: easingSchema.optional() }),
	z.object({ kind: z.literal('fade_color'), color, durationMs: ms }),
	z.object({
		kind: z.enum(DIRECTIONAL_TRANSITION_KINDS),
		direction: z.enum(TRANSITION_DIRECTIONS),
		durationMs: ms,
		easing: easingSchema.optional()
	})
]);

const storyboardMeta = z.object({
	cutNumber: z.string().max(32),
	shotSize: z.enum(SHOT_SIZES).optional(),
	cameraAngle: z.enum(CAMERA_ANGLES).optional(),
	cameraMove: z.enum(CAMERA_MOVE_TYPES).optional(),
	action: z.string().max(4000),
	dialogue: z.string().max(4000),
	sound: z.string().max(2000),
	telop: z.string().max(1000),
	reuse: z.boolean().optional(),
	ux: z
		.object({
			stage: z.string().max(80).optional(),
			emotion: z.string().max(200).optional(),
			touchpoint: z.string().max(300).optional()
		})
		.optional()
});

const sceneValueSchema = z.object({
	id,
	name: z.string().max(200),
	width: z.number().int().positive().max(MAX_CANVAS_SIDE).optional(),
	height: z.number().int().positive().max(MAX_CANVAS_SIDE).optional(),
	background: color.optional(),
	durationMs: ms.min(MIN_SCENE_DURATION_MS).max(MAX_SCENE_DURATION_MS),
	transitionIn: transition.optional(),
	camera: z.object({ rect: animatable(normRect) }).optional(),
	layers: z.array(layerSchema),
	storyboard: storyboardMeta.optional()
});

const asset = z.object({
	id,
	kind: z.enum(ASSET_KINDS),
	src: z.string().min(1),
	mime: z.string().min(1).max(120),
	bytes: ms.optional(),
	sha256: z
		.string()
		.regex(/^[0-9a-f]{64}$/u)
		.optional(),
	width: z.number().positive().optional(),
	height: z.number().positive().optional(),
	durationMs: ms.optional(),
	hasAudio: z.boolean().optional(),
	meta: z.record(z.string(), z.unknown()).optional()
});

const audioClip = z.object({
	assetId: id,
	startMs: ms,
	trimInMs: ms,
	durationMs: ms.min(1),
	volume: z.number().min(0).max(4),
	fadeInMs: ms.optional(),
	fadeOutMs: ms.optional()
});

const audioTrack = z.object({
	id,
	name: z.string().max(200),
	clips: z.array(audioClip)
});

/**
 * The Zod schema of a {@link CFDocument} (schema 1.0). Prefer {@link parseDocument}, which also returns readable
 * issues; the published JSON Schema (`docs/schema/canvasforge-document-1.0.json`) is generated from it.
 */
export const documentSchema: z.ZodType<CFDocument> = z.object({
	schemaVersion: z.literal(SCHEMA_VERSION),
	id,
	title: z.string().max(200),
	width: z.number().int().positive().max(MAX_CANVAS_SIDE),
	height: z.number().int().positive().max(MAX_CANVAS_SIDE),
	fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]),
	background: color,
	fonts: z.array(
		z.object({
			family: z.string().min(1).max(120),
			weight: z.number().int().min(100).max(900),
			style: z.enum(['normal', 'italic']),
			assetId: id
		})
	),
	assets: z.record(id, asset),
	variables: z.record(
		z.string().min(1).max(80),
		z.object({ type: z.enum(['text', 'image', 'color']), default: z.string().max(20_000) })
	),
	scenes: z.array(sceneValueSchema).min(1).max(MAX_SCENES),
	audioTracks: z.array(audioTrack),
	meta: z.record(z.string(), z.unknown()).optional()
});

/** One problem found while validating a document or a value, with the path to it. */
export interface ValidationIssue {
	/** Dotted path into the document, e.g. `scenes.0.layers.1.children.2.width`. */
	path: string;
	message: string;
}

function issuesOf(result: { success: boolean; error?: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } }): ValidationIssue[] {
	if (result.success || !result.error) return [];
	return result.error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }));
}

/**
 * Field-level issues of one node (with its subtree) against the document
 * schema: types, ranges, colours, run order. Ids, asset references and
 * masks across nodes are not checked (they need the document). Empty when
 * the node is valid. Used by the editing commands that validate their
 * result before writing it (CF-208).
 */
export function nodeIssues(node: unknown): ValidationIssue[] {
	return issuesOf(nodeSchema.safeParse(node));
}

/** Most effects one node may carry (the schema's limit). */
export const MAX_EFFECTS = 8;
/** Longest `durationMs` / `delayMs` of an effect the editing commands accept (the longest scene). */
export const MAX_EFFECT_MS = MAX_SCENE_DURATION_MS;

/**
 * Issues of one effect for the editing commands (CF-307): the schema's
 * fields (phase, preset, whole ms >= 0, finite amount, no other keys), a
 * preset the phase draws (`EFFECT_PHASE_PRESETS`), `durationMs` and
 * `delayMs` at most {@link MAX_EFFECT_MS}, and `amount` inside the preset's
 * `EFFECT_AMOUNT_RANGES` (no amount for `typewriter`). Empty when valid.
 * `parseDocument` stays lenient (only the schema's fields), so older
 * documents keep loading; the commands then check only the effects (and
 * fields) an edit adds or changes.
 */
export function effectIssues(effect: unknown): ValidationIssue[] {
	const issues = issuesOf(effectSchema.strict().safeParse(effect));
	if (issues.length > 0) return issues;
	const value = effect as EffectRef;
	if (!EFFECT_PHASE_PRESETS[value.phase].includes(value.preset)) issues.push({ path: 'preset', message: `"${value.preset}" does not draw in phase "${value.phase}"` });
	for (const key of ['durationMs', 'delayMs'] as const) {
		const ms = value[key];
		if (ms !== undefined && ms > MAX_EFFECT_MS) issues.push({ path: key, message: `must be at most ${MAX_EFFECT_MS}` });
	}
	if (value.amount !== undefined) {
		const range = EFFECT_AMOUNT_RANGES[value.preset];
		if (range === null) issues.push({ path: 'amount', message: `"${value.preset}" takes no amount` });
		else if (value.amount < range[0] || value.amount > range[1]) issues.push({ path: 'amount', message: `must be between ${range[0]} and ${range[1]}` });
	}
	return issues;
}

/** Field-level issues of a scene's own fields (its layers are not checked). Empty when valid. */
export function sceneFieldIssues(scene: unknown): ValidationIssue[] {
	if (typeof scene !== 'object' || scene === null) return [{ path: '', message: 'expected an object' }];
	return issuesOf(sceneValueSchema.safeParse({ ...scene, layers: [] }));
}

/** Field-level issues of a layer's own fields (its children are not checked). Empty when valid. */
export function layerFieldIssues(layer: unknown): ValidationIssue[] {
	if (typeof layer !== 'object' || layer === null) return [{ path: '', message: 'expected an object' }];
	return issuesOf(layerSchema.safeParse({ ...layer, children: [] }));
}

/** Field-level issues of an asset reference (`AssetRef`). Empty when valid. */
export function assetIssues(value: unknown): ValidationIssue[] {
	return issuesOf(asset.safeParse(value));
}

/** The document fields `updateDocument` may change. */
export type DocumentFields = Pick<CFDocument, 'title' | 'width' | 'height' | 'fps' | 'background'>;

const documentFieldsSchema = z
	.object({
		title: z.string().max(200),
		width: z.number().int().positive().max(MAX_CANVAS_SIDE),
		height: z.number().int().positive().max(MAX_CANVAS_SIDE),
		fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]),
		background: color
	})
	.partial()
	.strict();

/** Issues of a partial patch of the document's own fields (title, size, fps, background). Empty when valid. */
export function documentFieldIssues(patch: unknown): ValidationIssue[] {
	return issuesOf(documentFieldsSchema.safeParse(patch));
}

/** Field-level issues of one document audio clip (CF-304): whole ms >= 0, `durationMs >= 1`, `volume` 0..4. Empty when valid. */
export function audioClipIssues(clip: unknown): ValidationIssue[] {
	return issuesOf(audioClip.strict().safeParse(clip));
}

/** Field-level issues of an audio track's own fields (its clips are not checked). Empty when valid. */
export function audioTrackFieldIssues(track: unknown): ValidationIssue[] {
	if (typeof track !== 'object' || track === null) return [{ path: '', message: 'expected an object' }];
	return issuesOf(audioTrack.safeParse({ ...track, clips: [] }));
}

/** The outcome of a validation: the parsed value, or the list of issues. */
export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: ValidationIssue[] };

function* walkNodes(nodes: readonly Node[], depth: number, path: string): Generator<[Node, number, string]> {
	for (const [index, node] of nodes.entries()) {
		const nodePath = `${path}.${index}`;
		yield [node, depth, nodePath];
		if (node.type === 'group') yield* walkNodes(node.children, depth + 1, `${nodePath}.children`);
	}
}

/** Checks that cannot be expressed per-field: unique ids, references, depth. */
function semanticIssues(doc: CFDocument): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	const seen = new Set<string>();
	const claim = (value: string, path: string) => {
		if (seen.has(value)) issues.push({ path, message: `duplicate id "${value}"` });
		seen.add(value);
	};
	const needAsset = (assetId: string, path: string) => {
		if (!Object.hasOwn(doc.assets, assetId)) issues.push({ path, message: `unknown asset "${assetId}"` });
	};

	for (const [key, entry] of Object.entries(doc.assets)) {
		if (entry.id !== key) issues.push({ path: `assets.${key}.id`, message: 'asset id must equal its key' });
	}
	for (const [index, font] of doc.fonts.entries()) needAsset(font.assetId, `fonts.${index}.assetId`);
	for (const [trackIndex, track] of doc.audioTracks.entries()) {
		claim(track.id, `audioTracks.${trackIndex}.id`);
		for (const [clipIndex, clip] of track.clips.entries()) {
			needAsset(clip.assetId, `audioTracks.${trackIndex}.clips.${clipIndex}.assetId`);
		}
	}

	for (const [sceneIndex, sceneValue] of doc.scenes.entries()) {
		claim(sceneValue.id, `scenes.${sceneIndex}.id`);
		const sceneNodeIds = new Set<string>();
		const masks: [string, string][] = [];
		for (const [layerIndex, layer] of sceneValue.layers.entries()) {
			const layerPath = `scenes.${sceneIndex}.layers.${layerIndex}`;
			claim(layer.id, `${layerPath}.id`);
			for (const [node, depth, nodePath] of walkNodes(layer.children, 1, `${layerPath}.children`)) {
				claim(node.id, `${nodePath}.id`);
				sceneNodeIds.add(node.id);
				if (depth > MAX_NODE_DEPTH) issues.push({ path: nodePath, message: 'node tree is too deep' });
				if (node.mask) masks.push([node.mask.nodeId, `${nodePath}.mask.nodeId`]);
				if ('assetId' in node) {
					const ref = node.assetId;
					if (typeof ref === 'string') needAsset(ref, `${nodePath}.assetId`);
					else if (!Object.hasOwn(doc.variables, ref.var)) {
						issues.push({ path: `${nodePath}.assetId.var`, message: `unknown variable "${ref.var}"` });
					} else if (doc.variables[ref.var]!.type !== 'image') {
						issues.push({ path: `${nodePath}.assetId.var`, message: `variable "${ref.var}" is not an image variable` });
					}
				}
				if ((node.type === 'shape' || node.type === 'path' || node.type === 'text') && node.colorVars) {
					for (const [slot, name] of Object.entries(node.colorVars) as [string, string | undefined][]) {
						if (name === undefined) continue;
						const path = `${nodePath}.colorVars.${slot}`;
						const def = Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
						if (!def) issues.push({ path, message: `unknown variable "${name}"` });
						else if (def.type !== 'color') issues.push({ path, message: `variable "${name}" is not a color variable` });
						else if (!isColor(def.default)) issues.push({ path, message: `color variable "${name}" needs a #rrggbb or #rrggbbaa default` });
						if (slot === 'stroke' && node.type !== 'text' && !node.stroke) issues.push({ path, message: 'a stroke binding needs a stroke' });
					}
				}
				if (node.type === 'model3d' && node.source.kind === 'asset') {
					const sourcePath = `${nodePath}.source.assetId`;
					needAsset(node.source.assetId, sourcePath);
					const sourceAsset = Object.hasOwn(doc.assets, node.source.assetId) ? doc.assets[node.source.assetId] : undefined;
					// CF-308: a 3D node draws a model3d asset (glTF / GLB / OBJ), never an image or a video.
					if (sourceAsset && sourceAsset.kind !== 'model3d') issues.push({ path: sourcePath, message: `asset "${node.source.assetId}" is a ${sourceAsset.kind} asset, not a model3d asset` });
				}
			}
		}
		for (const [maskId, path] of masks) {
			if (!sceneNodeIds.has(maskId)) issues.push({ path, message: `mask node "${maskId}" is not in this scene` });
		}
	}
	return issues;
}

const MAX_PARSE_DEPTH = MAX_NODE_DEPTH * 4 + 32;

function nestingTooDeep(root: unknown, limit: number): boolean {
	const stack: Array<[unknown, number]> = [[root, 1]];
	while (stack.length > 0) {
		const [item, depth] = stack.pop()!;
		if (item === null || typeof item !== 'object') continue;
		if (depth > limit) return true;
		if (Array.isArray(item)) {
			for (let i = 0; i < item.length; i++) {
				const child = item[i];
				if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
			}
		} else {
			for (const key of Object.keys(item)) {
				const child = (item as Record<string, unknown>)[key];
				if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
			}
		}
	}
	return false;
}

/**
 * Validate an unknown value as a CanvasForge document.
 * Never throws; returns every issue found.
 */
export function parseDocument(raw: unknown): ParseResult<CFDocument> {
	const version = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
	if (version !== SCHEMA_VERSION) {
		return {
			ok: false,
			issues: [
				{
					path: 'schemaVersion',
					message: `unsupported schemaVersion ${JSON.stringify(version)}; expected "${SCHEMA_VERSION}"`
				}
			]
		};
	}
	if (nestingTooDeep(raw, MAX_PARSE_DEPTH)) {
		return {
			ok: false,
			issues: [{ path: '', message: `document is nested deeper than ${MAX_PARSE_DEPTH} levels` }]
		};
	}
	const result = documentSchema.safeParse(raw);
	if (!result.success) {
		return {
			ok: false,
			issues: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
		};
	}
	const issues = semanticIssues(result.data);
	return issues.length > 0 ? { ok: false, issues } : { ok: true, value: result.data };
}

/** JSON Schema (draft 2020-12) of the document, for tools that do not run zod. */
export function documentJsonSchema(): Record<string, unknown> {
	return z.toJSONSchema(documentSchema, { target: 'draft-2020-12', cycles: 'ref', reused: 'ref' }) as Record<string, unknown>;
}
