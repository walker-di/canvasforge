// Framework-free model of the Inspector (CF-208): which fields apply to a selection, their common
// value (or MIXED), their schema ranges, and the node edits one change makes. Every edit of a
// multi-selection is one `setNodesProps` transaction; keyframed fields get a keyframe at the playhead.
import {
	MAX_AUDIO_VOLUME,
	MAX_VIDEO_PLAYBACK_RATE,
	MIN_VIDEO_PLAYBACK_RATE,
	MIXED,
	MODEL3D_DISTANCE_RANGE,
	MODEL3D_FOV_RANGE,
	MODEL3D_PRIMITIVE_MATERIALS,
	MODEL3D_SPIN_RANGE,
	isAnimated,
	sampleNumber,
	type Animatable,
	type CFDocument,
	type Mixed,
	type Node,
	type NodePropsEdit,
	type Paint,
	type Stroke
} from '@canvasforge/core';
import { MAX_SKEW_DEG, lockedNodeIds as interactionLockedNodeIds, upsertAnimatable } from '@canvasforge/interaction';

/** Locked node ids per document (documents are immutable snapshots, so one walk serves every field). */
const lockedCache = new WeakMap<CFDocument, ReadonlySet<string>>();

/**
 * Ids of the nodes of `doc` that cannot be edited: locked themselves, or in a
 * locked layer or group (interaction `lockedNodeIds`, cached per document),
 * so an inspector over hundreds of selected nodes does not walk the document
 * once per node and field.
 */
export function lockedNodeIds(doc: CFDocument): ReadonlySet<string> {
	let out = lockedCache.get(doc);
	if (!out) {
		out = interactionLockedNodeIds(doc);
		lockedCache.set(doc, out);
	}
	return out;
}

function isLockedInDocument(doc: CFDocument, id: string): boolean {
	return lockedNodeIds(doc).has(id);
}

/**
 * `raw` with the value `value` at the playhead `localMs` (interaction
 * `upsertAnimatable`, keyframe at `round(localMs)`). Between whole
 * milliseconds the keyframe value is solved so the sample at `localMs` is
 * `value`; the solved value is clamped into `[min, max]`, so the result is
 * always within the schema's range (the sample then comes as close as it can).
 */
export function keyframeAtPlayhead(raw: Animatable<number>, value: number, localMs: number, min: number, max: number): Animatable<number> {
	return upsertAnimatable(raw, value, Math.max(0, Math.round(localMs)), localMs, (v) => Math.min(max, Math.max(min, v)));
}

/** Numeric fields of the inspector. */
export type NumberFieldKey =
	| 'x'
	| 'y'
	| 'width'
	| 'height'
	| 'scaleX'
	| 'scaleY'
	| 'rotation'
	| 'skewX'
	| 'skewY'
	| 'anchorX'
	| 'anchorY'
	| 'opacity'
	| 'cornerRadius'
	| 'points'
	| 'innerRatio'
	| 'strokeWidth'
	| 'lineHeight'
	| 'fillAlpha'
	| 'trimInMs'
	| 'trimOutMs'
	| 'playbackRate'
	| 'volume'
	| 'fadeInMs'
	| 'fadeOutMs'
	| 'rotX'
	| 'rotY'
	| 'rotZ'
	| 'spinSpeed'
	| 'fov'
	| 'cameraDistance'
	| 'metalness'
	| 'roughness';

/** Range and step of a numeric field (schema bounds; values outside are clamped by {@link clampField}). */
export interface NumberFieldSpec {
	readonly min: number;
	readonly max: number;
	/** Arrow-key step (Shift: 10 steps). */
	readonly step: number;
	/** Whole numbers only. */
	readonly integer?: boolean;
	/** Shown value = stored value × `display` (opacity and alpha as percent). Default 1. */
	readonly display?: number;
	/** Keyframes can animate it (`Animatable<number>` in the schema). */
	readonly animatable?: boolean;
}

/** Largest width/height the schema accepts (`4 × MAX_CANVAS_SIDE`). */
const MAX_SIZE = 32768;
const COORD = 1_000_000;
/** Largest trim point the inspector accepts (ms): 24 h, far beyond any importable video. */
const MAX_MEDIA_MS = 86_400_000;

/** Ranges of every numeric field, from the document schema. */
export const NUMBER_FIELDS: Readonly<Record<NumberFieldKey, NumberFieldSpec>> = Object.freeze({
	x: { min: -COORD, max: COORD, step: 1, animatable: true },
	y: { min: -COORD, max: COORD, step: 1, animatable: true },
	width: { min: 1, max: MAX_SIZE, step: 1 },
	height: { min: 1, max: MAX_SIZE, step: 1 },
	scaleX: { min: -100, max: 100, step: 0.1, animatable: true },
	scaleY: { min: -100, max: 100, step: 0.1, animatable: true },
	rotation: { min: -3600, max: 3600, step: 1, animatable: true },
	skewX: { min: -MAX_SKEW_DEG, max: MAX_SKEW_DEG, step: 1, animatable: true },
	skewY: { min: -MAX_SKEW_DEG, max: MAX_SKEW_DEG, step: 1, animatable: true },
	anchorX: { min: 0, max: 1, step: 0.05 },
	anchorY: { min: 0, max: 1, step: 0.05 },
	opacity: { min: 0, max: 1, step: 0.01, display: 100, animatable: true },
	cornerRadius: { min: 0, max: MAX_SIZE, step: 1 },
	points: { min: 3, max: 64, step: 1, integer: true },
	innerRatio: { min: 0, max: 1, step: 0.05 },
	strokeWidth: { min: 0, max: 1000, step: 1 },
	lineHeight: { min: 0.1, max: 10, step: 0.05 },
	fillAlpha: { min: 0, max: 1, step: 0.01, display: 100 },
	// Video (CF-303). `trimOutMs` 0 means "to the end of the media" (the field is then left out).
	trimInMs: { min: 0, max: MAX_MEDIA_MS, step: 100, integer: true },
	trimOutMs: { min: 0, max: MAX_MEDIA_MS, step: 100, integer: true },
	playbackRate: { min: MIN_VIDEO_PLAYBACK_RATE, max: MAX_VIDEO_PLAYBACK_RATE, step: 0.1 },
	// Audio of audio and video nodes (CF-304): volume 0..4 shown as percent (keyframable), fades in
	// whole ms (0 = none: the field is then left out).
	volume: { min: 0, max: MAX_AUDIO_VOLUME, step: 0.05, display: 100, animatable: true },
	fadeInMs: { min: 0, max: MAX_MEDIA_MS, step: 100, integer: true },
	fadeOutMs: { min: 0, max: MAX_MEDIA_MS, step: 100, integer: true },
	// 3D (CF-308): model rotation in degrees (keyframable), auto-spin speed in degrees per second
	// (0 = no spin: `autoSpin` is then left out), camera, and material overrides.
	rotX: { min: -3600, max: 3600, step: 1, animatable: true },
	rotY: { min: -3600, max: 3600, step: 1, animatable: true },
	rotZ: { min: -3600, max: 3600, step: 1, animatable: true },
	spinSpeed: { min: MODEL3D_SPIN_RANGE.min, max: MODEL3D_SPIN_RANGE.max, step: 5 },
	fov: { min: MODEL3D_FOV_RANGE.min, max: MODEL3D_FOV_RANGE.max, step: 1 },
	cameraDistance: { min: MODEL3D_DISTANCE_RANGE.min, max: MODEL3D_DISTANCE_RANGE.max, step: 0.1 },
	metalness: { min: 0, max: 1, step: 0.05 },
	roughness: { min: 0, max: 1, step: 0.05 }
});

/** Clamp `value` into the field's range (and round whole-number fields). Not finite → `null`. */
export function clampField(key: NumberFieldKey, value: number): number | null {
	if (!Number.isFinite(value)) return null;
	const spec = NUMBER_FIELDS[key];
	const clamped = Math.min(spec.max, Math.max(spec.min, value));
	return spec.integer ? Math.round(clamped) : clamped;
}

/** Node types with a `width`/`height` box (text has a width and an optional height). */
const SIZED = new Set<Node['type']>(['shape', 'image', 'svg', 'video', 'model3d', 'procedural']);

const TRANSFORM_FIELDS = new Set<NumberFieldKey>(['x', 'y', 'scaleX', 'scaleY', 'rotation', 'skewX', 'skewY', 'anchorX', 'anchorY']);

/** The stored `Animatable<number>` (or plain number) of a numeric field, `undefined` when it does not apply. */
function rawNumber(node: Node, key: NumberFieldKey): Animatable<number> | undefined {
	if (TRANSFORM_FIELDS.has(key)) return node.transform[key as keyof Node['transform']];
	switch (key) {
		case 'opacity':
			return node.opacity;
		case 'width':
			return SIZED.has(node.type) || node.type === 'text' ? (node as { width: number }).width : undefined;
		case 'height':
			if (SIZED.has(node.type)) return (node as { height: number }).height;
			if (node.type === 'text') return node.autoHeight ? undefined : (node.height ?? undefined);
			return undefined;
		case 'cornerRadius':
			return node.type === 'shape' && node.shape === 'rect' ? (node.cornerRadius ?? 0) : undefined;
		case 'points':
			return node.type === 'shape' && (node.shape === 'polygon' || node.shape === 'star') ? (node.points ?? (node.shape === 'star' ? 5 : 6)) : undefined;
		case 'innerRatio':
			return node.type === 'shape' && node.shape === 'star' ? (node.innerRatio ?? 0.5) : undefined;
		case 'strokeWidth':
			return node.type === 'shape' || node.type === 'path' ? (node.stroke?.width ?? 0) : undefined;
		case 'lineHeight':
			return node.type === 'text' ? node.paragraph.lineHeight : undefined;
		case 'fillAlpha': {
			if (node.type !== 'shape' && node.type !== 'path') return undefined;
			const fill = node.fill;
			return typeof fill === 'string' ? colorAlpha(fill) : undefined;
		}
		case 'trimInMs':
			return node.type === 'video' || node.type === 'audio' ? node.trimInMs : undefined;
		case 'trimOutMs':
			return node.type === 'video' || node.type === 'audio' ? (node.trimOutMs ?? 0) : undefined;
		case 'playbackRate':
			return node.type === 'video' ? node.playbackRate : undefined;
		case 'volume':
			return node.type === 'video' || node.type === 'audio' ? node.volume : undefined;
		case 'fadeInMs':
		case 'fadeOutMs':
			return node.type === 'video' || node.type === 'audio' ? (node[key] ?? 0) : undefined;
		case 'rotX':
		case 'rotY':
		case 'rotZ':
			return node.type === 'model3d' ? node[key] : undefined;
		case 'spinSpeed':
			return node.type === 'model3d' ? (node.autoSpin?.degPerSec ?? 0) : undefined;
		case 'fov':
			return node.type === 'model3d' ? node.camera.fov : undefined;
		case 'cameraDistance':
			return node.type === 'model3d' ? node.camera.distance : undefined;
		case 'metalness':
		case 'roughness':
			// Without an override: the primitive's own value; a model file's materials are shown as 0 metal, fully rough.
			if (node.type !== 'model3d') return undefined;
			return node.material?.[key] ?? (node.source.kind === 'primitive' ? MODEL3D_PRIMITIVE_MATERIALS[node.source.shape][key] : key === 'metalness' ? 0 : 1);
		default:
			return undefined;
	}
}

/** Alpha of `#rrggbb[aa]` in 0..1 (rounded to 3 decimals). */
export function colorAlpha(color: string): number {
	return color.length === 9 ? Math.round((Number.parseInt(color.slice(7), 16) / 255) * 1000) / 1000 : 1;
}

/** `#rrggbb` with `alpha` (0..1) appended as `aa`, or `#rrggbb` alone when opaque. */
export function withAlpha(color: string, alpha: number): string {
	const rgb = color.slice(0, 7).toLowerCase();
	const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
	return a === 255 ? rgb : `${rgb}${a.toString(16).padStart(2, '0')}`;
}

/** What the inspector shows for one field over the selection. */
export interface FieldState<T> {
	/** The shared value, {@link MIXED} when the nodes differ. */
	readonly value: T | Mixed;
	/** At least one node animates it (`{ keyframes }`): an edit sets a keyframe at the playhead. */
	readonly keyframed: boolean;
	/** Every applicable node is locked (the field is read-only). */
	readonly locked: boolean;
}

/** The inspected nodes of `ids` (unknown ids dropped). */
export function inspectedNodes(doc: CFDocument, ids: readonly string[]): Node[] {
	const out: Node[] = [];
	const index = new Map<string, Node>();
	const visit = (nodes: readonly Node[]): void => {
		for (const node of nodes) {
			index.set(node.id, node);
			if (node.type === 'group') visit(node.children);
		}
	};
	for (const scene of doc.scenes) for (const layer of scene.layers) visit(layer.children);
	for (const id of new Set(ids)) {
		const node = index.get(id);
		if (node) out.push(node);
	}
	return out;
}

/**
 * The numeric field `key` over `nodes` at scene time `localMs` (keyframed
 * values sampled there), or `undefined` when it applies to none of them.
 * Nodes it does not apply to are ignored. Values are rounded to 4 decimals.
 */
export function numberField(doc: CFDocument, nodes: readonly Node[], key: NumberFieldKey, localMs: number): FieldState<number> | undefined {
	let value: number | Mixed | undefined;
	let keyframed = false;
	let unlocked = false;
	for (const node of nodes) {
		const raw = rawNumber(node, key);
		if (raw === undefined) continue;
		if (isAnimated(raw)) keyframed = true;
		const sampled = Math.round(sampleNumber(raw, localMs) * 10_000) / 10_000;
		value = value === undefined ? sampled : value === sampled ? value : MIXED;
		if (!isLockedInDocument(doc, node.id)) unlocked = true;
	}
	return value === undefined ? undefined : { value, keyframed, locked: !unlocked };
}

/** Non-numeric fields of the inspector. */
export interface ValueFields {
	name: string;
	visible: boolean;
	locked: boolean;
	blendMode: NonNullable<Node['blendMode']>;
	/** Solid fill colour `#rrggbb` (alpha is the `fillAlpha` number field); `'gradient'` for a gradient fill, `'none'` without one. */
	fill: string;
	/** Stroke colour `#rrggbb[aa]`, `'none'` without a stroke. */
	strokeColor: string;
	/** Dash pattern as text (`"8 4"`), `''` for solid. */
	strokeDash: string;
	strokeCap: 'butt' | 'round';
	strokeJoin: 'miter' | 'round';
	fit: 'fill' | 'contain' | 'cover';
	/** Image tint `#rrggbb[aa]`, `'none'` without one. */
	tint: string;
	mode: 'vector' | 'texture';
	align: 'left' | 'center' | 'right' | 'justify';
	autoHeight: boolean;
	/** Video: play again from `trimInMs` after `trimOutMs` (CF-303). */
	loop: boolean;
	/** Video: its sound is not played (CF-304; preview `<video>` elements are always muted, the audio graph plays the sound). */
	muted: boolean;
	/** 3D: axis of the auto-spin (CF-308); kept for a speed of 0 as `'y'`. */
	spinAxis: 'x' | 'y' | 'z';
	/** 3D: `'room'` (image-based lighting) or `'none'` (two plain lights). */
	environment: 'room' | 'none';
	/** 3D: override colour `#rrggbb` of the model's materials, `'none'` for the model's own colours. */
	materialColor: string;
	/** 3D: draw the model as a wireframe. */
	wireframe: boolean;
	/** 3D: animation clip of a glTF model, `''` for its first clip. */
	clipName: string;
}

/** Keys of {@link ValueFields}. */
export type ValueFieldKey = keyof ValueFields;

function rawValue<K extends ValueFieldKey>(node: Node, key: K): ValueFields[K] | undefined {
	const out = ((): unknown => {
		switch (key) {
			case 'name':
				return node.name ?? '';
			case 'visible':
				return node.visible;
			case 'locked':
				return node.locked;
			case 'blendMode':
				return node.blendMode ?? 'normal';
			case 'fill':
				if (node.type !== 'shape' && node.type !== 'path') return undefined;
				return node.fill === undefined ? 'none' : typeof node.fill === 'string' ? node.fill.slice(0, 7).toLowerCase() : 'gradient';
			case 'strokeColor':
				if (node.type !== 'shape' && node.type !== 'path') return undefined;
				return node.stroke?.color.toLowerCase() ?? 'none';
			case 'strokeDash':
				if (node.type !== 'shape' && node.type !== 'path') return undefined;
				return (node.stroke?.dash ?? []).join(' ');
			case 'strokeCap':
				if (node.type !== 'shape' && node.type !== 'path') return undefined;
				return node.stroke?.cap ?? 'butt';
			case 'strokeJoin':
				if (node.type !== 'shape' && node.type !== 'path') return undefined;
				return node.stroke?.join ?? 'miter';
			case 'fit':
				return node.type === 'image' ? node.fit : undefined;
			case 'tint':
				return node.type === 'image' ? (node.tint?.toLowerCase() ?? 'none') : undefined;
			case 'mode':
				return node.type === 'svg' ? node.mode : undefined;
			case 'align':
				return node.type === 'text' ? node.paragraph.align : undefined;
			case 'autoHeight':
				return node.type === 'text' ? node.autoHeight : undefined;
			case 'loop':
			case 'muted':
				return node.type === 'video' ? node[key as 'loop' | 'muted'] : undefined;
			case 'spinAxis':
				return node.type === 'model3d' ? (node.autoSpin?.axis ?? 'y') : undefined;
			case 'environment':
				return node.type === 'model3d' ? node.environment : undefined;
			case 'materialColor':
				return node.type === 'model3d' ? (node.material?.color?.slice(0, 7).toLowerCase() ?? 'none') : undefined;
			case 'wireframe':
				return node.type === 'model3d' ? (node.material?.wireframe ?? false) : undefined;
			case 'clipName':
				return node.type === 'model3d' && node.source.kind === 'asset' ? (node.clipName ?? '') : undefined;
		}
		return undefined;
	})();
	return out as ValueFields[K] | undefined;
}

/** Fields an inspector may edit on locked nodes (otherwise they could never be unlocked or renamed). */
const WHILE_LOCKED = new Set<string>(['name', 'visible', 'locked']);

/** The non-numeric field `key` over `nodes` (see {@link numberField}). */
export function valueField<K extends ValueFieldKey>(doc: CFDocument, nodes: readonly Node[], key: K): FieldState<ValueFields[K]> | undefined {
	let value: ValueFields[K] | Mixed | undefined;
	let unlocked = false;
	for (const node of nodes) {
		const raw = rawValue(node, key);
		if (raw === undefined) continue;
		value = value === undefined ? raw : value === raw ? value : MIXED;
		if (WHILE_LOCKED.has(key) || !isLockedInDocument(doc, node.id)) unlocked = true;
	}
	return value === undefined ? undefined : { value, keyframed: false, locked: !unlocked };
}

/** Parse a dash pattern typed as numbers separated by spaces or commas; `null` when not valid. `''` is solid. */
export function parseDash(text: string): number[] | null {
	const trimmed = text.trim();
	if (trimmed === '') return [];
	const parts = trimmed.split(/[\s,]+/u).map(Number);
	if (parts.length > 32 || parts.some((part) => !Number.isFinite(part) || part < 0)) return null;
	return parts;
}

const DEFAULT_STROKE: Stroke = { color: '#000000', width: 1 };

function strokePatch(node: Node, change: Partial<Stroke> | null): Record<string, unknown> | null {
	if (node.type !== 'shape' && node.type !== 'path') return null;
	if (change === null) return node.stroke === undefined ? null : { stroke: undefined };
	const next: Stroke = { ...(node.stroke ?? DEFAULT_STROKE), ...change };
	for (const key of Object.keys(next) as (keyof Stroke)[]) if (next[key] === undefined) delete next[key];
	return { stroke: next };
}

/** The node patch that sets numeric field `key` to `value` (stored units) at `localMs`, or `null` when it does not apply or changes nothing. */
export function numberFieldPatch(node: Node, key: NumberFieldKey, value: number, localMs: number): Record<string, unknown> | null {
	const raw = rawNumber(node, key);
	if (raw === undefined) return null;
	const clamped = clampField(key, value);
	if (clamped === null) return null;
	const spec = NUMBER_FIELDS[key];
	const next = spec.animatable ? keyframeAtPlayhead(raw, clamped, localMs, spec.min, spec.max) : clamped;
	if (next === raw) return null;
	if (TRANSFORM_FIELDS.has(key)) return { transform: { [key]: next } };
	switch (key) {
		case 'opacity':
		case 'volume':
		case 'width':
		case 'height':
		case 'cornerRadius':
		case 'points':
		case 'innerRatio':
			return { [key]: next };
		case 'strokeWidth':
			return strokePatch(node, { width: clamped });
		case 'lineHeight':
			return node.type === 'text' ? { paragraph: { lineHeight: clamped } } : null;
		case 'fillAlpha':
			return (node.type === 'shape' || node.type === 'path') && typeof node.fill === 'string' ? { fill: withAlpha(node.fill, clamped) } : null;
		case 'trimInMs':
		case 'playbackRate':
			return { [key]: clamped };
		case 'trimOutMs':
			return { trimOutMs: clamped === 0 ? undefined : clamped };
		case 'fadeInMs':
		case 'fadeOutMs':
			return { [key]: clamped === 0 ? undefined : clamped };
		case 'rotX':
		case 'rotY':
		case 'rotZ':
			return { [key]: next };
		case 'spinSpeed':
			if (node.type !== 'model3d') return null;
			return { autoSpin: clamped === 0 ? undefined : { axis: node.autoSpin?.axis ?? 'y', degPerSec: clamped } };
		case 'fov':
			return { camera: { fov: clamped } };
		case 'cameraDistance':
			return { camera: { distance: clamped } };
		case 'metalness':
		case 'roughness':
			return { material: { [key]: clamped } };
		default:
			return null;
	}
}

const COLOR = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/iu;

/** The node patch that sets `key` to `value`, or `null` when it does not apply, is not valid or changes nothing. */
export function valueFieldPatch<K extends ValueFieldKey>(node: Node, key: K, value: ValueFields[K]): Record<string, unknown> | null {
	if (rawValue(node, key) === undefined) return null;
	switch (key) {
		case 'name': {
			const name = String(value).slice(0, 200);
			if (name === (node.name ?? '')) return null;
			return { name: name.trim() === '' ? undefined : name };
		}
		case 'visible':
		case 'locked':
			return node[key as 'visible' | 'locked'] === value ? null : { [key]: value };
		case 'loop':
		case 'muted':
			return node.type !== 'video' || typeof value !== 'boolean' || node[key as 'loop' | 'muted'] === value ? null : { [key]: value };
		case 'blendMode':
			return (node.blendMode ?? 'normal') === value ? null : { blendMode: value === 'normal' ? undefined : value };
		case 'fill': {
			if (node.type !== 'shape' && node.type !== 'path') return null;
			if (value === 'none') return node.fill === undefined ? null : { fill: undefined };
			if (typeof value !== 'string' || !COLOR.test(value)) return null;
			const alpha = typeof node.fill === 'string' ? colorAlpha(node.fill) : 1;
			const next = withAlpha(value, alpha);
			return next === node.fill ? null : { fill: next };
		}
		case 'strokeColor':
			if (value === 'none') return strokePatch(node, null);
			if (typeof value !== 'string' || !COLOR.test(value)) return null;
			return strokePatch(node, { color: value.toLowerCase() });
		case 'strokeDash': {
			const dash = parseDash(String(value));
			if (dash === null) return null;
			return strokePatch(node, { dash: dash.length === 0 ? undefined : dash });
		}
		case 'strokeCap':
			return strokePatch(node, { cap: value as Stroke['cap'] });
		case 'strokeJoin':
			return strokePatch(node, { join: value as Stroke['join'] });
		case 'fit':
		case 'mode':
			return (node as unknown as Record<string, unknown>)[key] === value ? null : { [key]: value };
		case 'tint':
			if (node.type !== 'image') return null;
			if (value === 'none') return node.tint === undefined ? null : { tint: undefined };
			return typeof value === 'string' && COLOR.test(value) && value !== node.tint ? { tint: value.toLowerCase() } : null;
		case 'align':
			return node.type === 'text' && node.paragraph.align !== value ? { paragraph: { align: value } } : null;
		case 'spinAxis':
			if (node.type !== 'model3d' || (value !== 'x' && value !== 'y' && value !== 'z') || (node.autoSpin?.axis ?? 'y') === value) return null;
			// Without a spin the axis is only the default of the next speed: it starts at 30°/s.
			return { autoSpin: { axis: value, degPerSec: node.autoSpin?.degPerSec ?? 30 } };
		case 'environment':
			return node.type === 'model3d' && (value === 'room' || value === 'none') && node.environment !== value ? { environment: value } : null;
		case 'materialColor': {
			if (node.type !== 'model3d') return null;
			const current = node.material?.color?.slice(0, 7).toLowerCase() ?? 'none';
			if (value === 'none') return current === 'none' ? null : { material: { color: undefined } };
			if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/iu.test(value) || value.toLowerCase() === current) return null;
			return { material: { color: value.toLowerCase() } };
		}
		case 'wireframe':
			return node.type === 'model3d' && typeof value === 'boolean' && (node.material?.wireframe ?? false) !== value ? { material: { wireframe: value ? true : undefined } } : null;
		case 'clipName': {
			if (node.type !== 'model3d' || typeof value !== 'string') return null;
			const name = value.slice(0, 200);
			return (node.clipName ?? '') === name ? null : { clipName: name === '' ? undefined : name };
		}
		case 'autoHeight': {
			if (node.type !== 'text' || node.autoHeight === value) return null;
			// A fixed box keeps the height it has now (at least the text's line height).
			return value ? { autoHeight: true, height: undefined } : { autoHeight: false, height: node.height ?? Math.max(1, Math.round(node.base.fontSize * node.paragraph.lineHeight)) };
		}
	}
	return null;
}

/**
 * The edits that set numeric field `key` to `value` on every node of `ids`
 * it applies to (locked nodes skipped), for `EditorCommands.setNodesProps`.
 * A keyframed field gets a keyframe at `round(localMs)` (core
 * `setKeyframe` semantics: a keyframe there is replaced, otherwise one is
 * inserted), so the field equals `value` at the playhead.
 */
export function numberFieldEdits(doc: CFDocument, ids: readonly string[], key: NumberFieldKey, value: number, localMs: number): NodePropsEdit[] {
	const out: NodePropsEdit[] = [];
	for (const node of inspectedNodes(doc, ids)) {
		if (isLockedInDocument(doc, node.id)) continue;
		const patch = numberFieldPatch(node, key, value, localMs);
		if (patch) out.push({ id: node.id, patch });
	}
	return out;
}

/** The edits that set non-numeric field `key` (see {@link numberFieldEdits}; `name`, `visible` and `locked` apply to locked nodes too). */
export function valueFieldEdits<K extends ValueFieldKey>(doc: CFDocument, ids: readonly string[], key: K, value: ValueFields[K]): NodePropsEdit[] {
	const out: NodePropsEdit[] = [];
	for (const node of inspectedNodes(doc, ids)) {
		if (!WHILE_LOCKED.has(key) && isLockedInDocument(doc, node.id)) continue;
		const patch = valueFieldPatch(node, key, value);
		if (patch) out.push({ id: node.id, patch });
	}
	return out;
}

/** A gradient paint (`Paint` that is not a solid colour). */
export type GradientPaint = Exclude<Paint, string>;

/** Default gradient made from a solid colour (that colour to a darker shade), for switching a fill to a gradient. */
export function gradientFrom(color: string, type: 'linear' | 'radial'): GradientPaint {
	const rgb = Number.parseInt(color.slice(1, 7), 16);
	const dark = [16, 8, 0].map((shift) => Math.round(((rgb >> shift) & 0xff) * 0.45));
	const end = `#${dark.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
	return type === 'linear' ? { type, stops: [{ offset: 0, color: color.slice(0, 9) }, { offset: 1, color: end }], angle: 90 } : { type, stops: [{ offset: 0, color: color.slice(0, 9) }, { offset: 1, color: end }] };
}
