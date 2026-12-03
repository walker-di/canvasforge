// Framework-free model of the Timeline (CF-306): the rows of the tracks view (nodes in layer order
// with their clip windows, the keyframes of every animated property, document audio tracks), and the
// planners behind every timeline edit (clip windows, keyframe add / move / delete / easing / paste,
// audio clip moves). Planners are pure: they read a document and return node edits for core
// `setNodesProps` / `planNodesProps`, so a command is one transaction and a drag one store gesture.
import {
	CommandError,
	EASING_PRESETS,
	MAX_FILTER_BLUR,
	effectSpans,
	isAnimated,
	sampleNumber,
	type AnimatableProperty,
	type Animatable,
	type AudioClip,
	type AudioTrack,
	type CFDocument,
	type Easing,
	type EffectSpan,
	type Filter,
	type Keyframe,
	type Node,
	type NodePropsEdit,
	type Scene
} from '@canvasforge/core';
import { MAX_SKEW_DEG } from '@canvasforge/interaction';
import { lockedNodeIds } from './inspector.js';

/**
 * A keyframable numeric property of a node: core's `AnimatableProperty`
 * (`transform.*`, `opacity`, `volume`, `rotX`/`rotY`/`rotZ`) or the strength
 * of the blur filter at index `n` (`filters.<n>.strength`).
 */
export type KeyframeProperty = AnimatableProperty | `filters.${number}.strength`;

/** Order of the property rows under a node (filters follow, by index). */
export const KEYFRAME_PROPERTIES: readonly AnimatableProperty[] = Object.freeze([
	'transform.x',
	'transform.y',
	'transform.scaleX',
	'transform.scaleY',
	'transform.rotation',
	'transform.skewX',
	'transform.skewY',
	'opacity',
	'volume',
	'rotX',
	'rotY',
	'rotZ'
] as const);

/** Snap distance of timeline drags in screen px (converted to ms at the current zoom). */
export const TIMELINE_SNAP_PX = 6;

/** One keyframe of one property of one node. `atMs` identifies it (keyframes of a property have distinct times). */
export interface KeyframeRef {
	readonly nodeId: string;
	readonly property: KeyframeProperty;
	readonly atMs: number;
}

/** Stable string key of a {@link KeyframeRef} (`nodeId`, property and time). */
export function keyframeKey(ref: KeyframeRef): string {
	return `${ref.nodeId}\u0000${ref.property}\u0000${ref.atMs}`;
}

/** Visible window of a node inside its scene (scene ms, end exclusive). */
export interface ClipWindow {
	readonly startMs: number;
	readonly durationMs: number;
}

/** A node row of the tracks view. */
export interface TimelineNodeRow {
	readonly kind: 'node';
	/** The node id (key of the row). */
	readonly id: string;
	readonly node: Node;
	/** Depth: 1 for a layer's child, 2 inside a group, and so on (`aria-level`). */
	readonly level: number;
	readonly layerId: string;
	/** The group above it, or `null` for a layer's child. */
	readonly groupId: string | null;
	/** The node's own `clip`, or `null` (visible for the whole scene). */
	readonly clip: ClipWindow | null;
	/** The window drawn: `clip` clamped into the scene, else the whole scene. */
	readonly windowStartMs: number;
	readonly windowEndMs: number;
	/**
	 * Where the node can actually show: its window intersected with the clip
	 * windows of the groups above it (a group outside its window hides its
	 * children). Equal to the window unless a group limits it; an empty
	 * intersection has `visibleStartMs === visibleEndMs`.
	 */
	readonly visibleStartMs: number;
	readonly visibleEndMs: number;
	/** Animated properties, in {@link KEYFRAME_PROPERTIES} order then filters by index. */
	readonly properties: readonly KeyframeProperty[];
	/** Every keyframe time of the node (all properties), sorted, unique. */
	readonly keyframeTimes: readonly number[];
	/** Whether the property rows are listed (only meaningful with `properties`). */
	readonly expanded: boolean;
	/**
	 * Where the node's preset effects act (CF-307, core `effectSpans`): one
	 * span per effect, scene-local ms inside the window, for the thin bands
	 * the timeline draws under a clip bar. Empty without effects; the same
	 * array for the same node and scene duration.
	 */
	readonly effects: readonly EffectSpan[];
	/** Locked itself or by its layer or a group above it: not editable. */
	readonly locked: boolean;
	/** Hidden itself or by its layer or a group above it. */
	readonly hidden: boolean;
	/** In a guide layer. */
	readonly guide: boolean;
	/** 1-based position among the listed rows of its parent, front to back (`aria-posinset`). */
	readonly position: number;
	readonly setSize: number;
}

/** A property row under an expanded node row. */
export interface TimelinePropertyRow {
	readonly kind: 'property';
	/** `<nodeId>\u0000<property>` (key of the row). */
	readonly id: string;
	readonly nodeId: string;
	readonly node: Node;
	readonly property: KeyframeProperty;
	readonly level: number;
	readonly keyframes: readonly Keyframe<number>[];
	readonly locked: boolean;
	readonly position: number;
	readonly setSize: number;
}

/** One clip of a document audio track, placed on the active scene's time axis. */
export interface TimelineAudioClip {
	/** Index in `track.clips`. */
	readonly index: number;
	readonly clip: AudioClip;
	/** Clip start and end in scene-local ms (may lie outside `[0, scene duration]`). */
	readonly startMs: number;
	readonly endMs: number;
}

/** A document audio track row (CF-304 tracks), with the clips that overlap the active scene. */
export interface TimelineAudioRow {
	readonly kind: 'audio';
	/** `audio\u0000<trackId>` (key of the row). */
	readonly id: string;
	readonly track: AudioTrack;
	readonly level: 1;
	readonly clips: readonly TimelineAudioClip[];
	readonly position: number;
	readonly setSize: number;
}

export type TimelineRow = TimelineNodeRow | TimelinePropertyRow | TimelineAudioRow;

/** The id of a property row. */
export function propertyRowId(nodeId: string, property: KeyframeProperty): string {
	return `${nodeId}\u0000${property}`;
}

/** The id of an audio row. */
export function audioRowId(trackId: string): string {
	return `audio\u0000${trackId}`;
}

// ---------------------------------------------------------------------------
// Properties

const TRANSFORM_KEYS = new Set(['x', 'y', 'scaleX', 'scaleY', 'rotation', 'skewX', 'skewY']);

function filterIndexOf(property: KeyframeProperty): number | null {
	const match = /^filters\.(\d+)\.strength$/u.exec(property);
	return match ? Number(match[1]) : null;
}

/** Whether `value` names a {@link KeyframeProperty} (any node type). */
export function isKeyframeProperty(value: unknown): value is KeyframeProperty {
	return typeof value === 'string' && ((KEYFRAME_PROPERTIES as readonly string[]).includes(value) || filterIndexOf(value as KeyframeProperty) !== null);
}

/** The stored value of `property` on `node`, or `undefined` when the node has no such property. */
export function animatableAt(node: Node, property: KeyframeProperty): Animatable<number> | undefined {
	if (property.startsWith('transform.')) {
		const key = property.slice('transform.'.length);
		return TRANSFORM_KEYS.has(key) ? (node.transform as unknown as Record<string, Animatable<number>>)[key] : undefined;
	}
	if (property === 'opacity') return node.opacity;
	if (property === 'volume') return node.type === 'video' || node.type === 'audio' ? node.volume : undefined;
	if (property === 'rotX' || property === 'rotY' || property === 'rotZ') return node.type === 'model3d' ? node[property] : undefined;
	const index = filterIndexOf(property);
	if (index === null) return undefined;
	const filter = node.filters?.[index];
	return filter?.type === 'blur' ? filter.strength : undefined;
}

/** Value range of a property (the schema's; transforms as the inspector's fields). */
export function keyframeValueRange(property: KeyframeProperty): { readonly min: number; readonly max: number } {
	switch (property) {
		case 'transform.x':
		case 'transform.y':
			return { min: -1_000_000, max: 1_000_000 };
		case 'transform.scaleX':
		case 'transform.scaleY':
			return { min: -100, max: 100 };
		case 'transform.rotation':
		case 'rotX':
		case 'rotY':
		case 'rotZ':
			return { min: -3600, max: 3600 };
		case 'transform.skewX':
		case 'transform.skewY':
			return { min: -MAX_SKEW_DEG, max: MAX_SKEW_DEG };
		case 'opacity':
			return { min: 0, max: 1 };
		case 'volume':
			return { min: 0, max: 4 };
		default:
			return { min: 0, max: MAX_FILTER_BLUR };
	}
}

/** Per-node cache of the animated properties and keyframe times (nodes are immutable snapshots). */
const nodeInfoCache = new WeakMap<Node, { properties: readonly KeyframeProperty[]; times: readonly number[] }>();

function nodeInfo(node: Node): { properties: readonly KeyframeProperty[]; times: readonly number[] } {
	let info = nodeInfoCache.get(node);
	if (info) return info;
	const properties: KeyframeProperty[] = [];
	const times = new Set<number>();
	const visit = (property: KeyframeProperty): void => {
		const value = animatableAt(node, property);
		if (value === undefined || !isAnimated(value)) return;
		properties.push(property);
		for (const frame of value.keyframes) times.add(frame.atMs);
	};
	for (const property of KEYFRAME_PROPERTIES) visit(property);
	for (const [index, filter] of (node.filters ?? []).entries()) if (filter.type === 'blur') visit(`filters.${index}.strength`);
	info = { properties: Object.freeze(properties), times: Object.freeze([...times].sort((a, b) => a - b)) };
	nodeInfoCache.set(node, info);
	return info;
}

/** The animated properties of a node (keyframed, `{ keyframes }`), in row order. */
export function animatedProperties(node: Node): readonly KeyframeProperty[] {
	return nodeInfo(node).properties;
}

/** The keyframes of `property` on `node` (empty when static or absent). */
export function keyframesOf(node: Node, property: KeyframeProperty): readonly Keyframe<number>[] {
	const value = animatableAt(node, property);
	return value !== undefined && isAnimated(value) ? value.keyframes : [];
}

// ---------------------------------------------------------------------------
// Rows

function sameRow(a: TimelineRow, b: TimelineRow): boolean {
	const left = a as unknown as Record<string, unknown>;
	const right = b as unknown as Record<string, unknown>;
	for (const key of Object.keys(left)) if (left[key] !== right[key]) return false;
	return true;
}

const NO_EFFECTS: readonly EffectSpan[] = Object.freeze([]);
const spanCache = new WeakMap<Node, { duration: number; spans: readonly EffectSpan[] }>();

/** core `effectSpans`, memoised per node and scene duration (so unchanged rows keep their identity). */
function effectSpansOf(node: Node, duration: number): readonly EffectSpan[] {
	if (!node.effects || node.effects.length === 0) return NO_EFFECTS;
	const hit = spanCache.get(node);
	if (hit && hit.duration === duration) return hit.spans;
	const spans = Object.freeze(effectSpans(node, duration));
	spanCache.set(node, { duration, spans });
	return spans;
}

/**
 * The rows of the tracks view for scene `sceneId`, top to bottom: every node
 * in layer order (the top-most layer first, each layer's and group's
 * children front to back, as the Layers panel lists them; group children one
 * level deeper), each node followed by one property row per animated property
 * when its id is in `expanded`; then one row per document audio track with
 * the clips that overlap the scene. Pure. Pass the previous result as
 * `previous` to get the same row objects back for rows that did not change, so
 * a keyed list re-renders only what an edit touched.
 */
export function timelineRows(doc: CFDocument, sceneId: string, expanded: ReadonlySet<string>, previous: readonly TimelineRow[] = []): TimelineRow[] {
	const scene = doc.scenes.find((item) => item.id === sceneId);
	if (!scene) return [];
	const prior = new Map<string, TimelineRow>();
	for (const row of previous) prior.set(row.id, row);
	const out: TimelineRow[] = [];
	const push = (row: TimelineRow): void => {
		const old = prior.get(row.id);
		out.push(old !== undefined && old.kind === row.kind && sameRow(old, row) ? old : row);
	};
	const duration = scene.durationMs;
	const visit = (
		nodes: readonly Node[],
		level: number,
		layerId: string,
		groupId: string | null,
		locked: boolean,
		hidden: boolean,
		guide: boolean,
		parentStart: number,
		parentEnd: number
	): void => {
		const count = nodes.length;
		for (let i = count - 1; i >= 0; i--) {
			const node = nodes[i]!;
			const info = nodeInfo(node);
			const clip = node.clip ? { startMs: node.clip.startMs, durationMs: node.clip.durationMs } : null;
			const nodeLocked = locked || node.locked;
			const nodeHidden = hidden || !node.visible;
			const open = info.properties.length > 0 && expanded.has(node.id);
			const start = clip ? Math.min(clip.startMs, duration) : 0;
			const end = clip ? Math.min(clip.startMs + clip.durationMs, duration) : duration;
			const visibleStart = Math.min(Math.max(start, parentStart), parentEnd);
			const visibleEnd = Math.max(visibleStart, Math.min(end, parentEnd));
			push({
				kind: 'node',
				id: node.id,
				node,
				level,
				layerId,
				groupId,
				clip: clip === null ? null : (node.clip as ClipWindow),
				windowStartMs: start,
				windowEndMs: end,
				visibleStartMs: visibleStart,
				visibleEndMs: visibleEnd,
				properties: info.properties,
				keyframeTimes: info.times,
				expanded: open,
				effects: effectSpansOf(node, duration),
				locked: nodeLocked,
				hidden: nodeHidden,
				guide,
				position: count - i,
				setSize: count
			});
			if (open) {
				const properties = info.properties;
				for (const [index, property] of properties.entries()) {
					push({
						kind: 'property',
						id: propertyRowId(node.id, property),
						nodeId: node.id,
						node,
						property,
						level: level + 1,
						keyframes: keyframesOf(node, property),
						locked: nodeLocked,
						position: index + 1,
						setSize: properties.length + (node.type === 'group' ? node.children.length : 0)
					});
				}
			}
			if (node.type === 'group') visit(node.children, level + 1, layerId, node.id, nodeLocked, nodeHidden, guide, visibleStart, visibleEnd);
		}
	};
	for (let index = scene.layers.length - 1; index >= 0; index--) {
		const layer = scene.layers[index]!;
		visit(layer.children, 1, layer.id, null, layer.locked, !layer.visible, layer.role === 'guide', 0, duration);
	}
	const start = sceneStart(doc, scene.id);
	for (const [position, track] of doc.audioTracks.entries()) {
		const clips: TimelineAudioClip[] = [];
		for (const [index, clip] of track.clips.entries()) {
			const local = clip.startMs - start;
			if (local < duration && local + clip.durationMs > 0) clips.push({ index, clip, startMs: local, endMs: local + clip.durationMs });
		}
		const old = prior.get(audioRowId(track.id));
		const sameClips = old?.kind === 'audio' && old.track === track && old.clips.length === clips.length && old.clips.every((item, i) => item.startMs === clips[i]!.startMs);
		push({ kind: 'audio', id: audioRowId(track.id), track, level: 1, clips: sameClips ? old.clips : clips, position: position + 1, setSize: doc.audioTracks.length });
	}
	return out;
}

/** Start of scene `sceneId` in document time (ms). */
export function sceneStart(doc: CFDocument, sceneId: string): number {
	let start = 0;
	for (const scene of doc.scenes) {
		if (scene.id === sceneId) return start;
		start += scene.durationMs;
	}
	return start;
}

/**
 * The last scene-local ms the playhead can show in scene `sceneId`: its
 * duration on the last scene; elsewhere one ms before (the end belongs to the
 * next scene). Keyframe edits never place a keyframe after it, so every
 * keyframe can be reached, shown and toggled at the playhead.
 */
export function lastPlayheadMs(doc: CFDocument, sceneId: string): number {
	const index = doc.scenes.findIndex((item) => item.id === sceneId);
	if (index < 0) return 0;
	const duration = doc.scenes[index]!.durationMs;
	return index === doc.scenes.length - 1 ? duration : Math.max(0, duration - 1);
}

function requireScene(doc: CFDocument, sceneId: string): Scene {
	const scene = doc.scenes.find((item) => item.id === sceneId);
	if (!scene) throw new CommandError('not_found', `scene "${sceneId}" not found`);
	return scene;
}

/** Every node of a scene with its locked state (own, layer or group). */
function sceneNodes(scene: Scene): Map<string, Node> {
	const out = new Map<string, Node>();
	const visit = (nodes: readonly Node[]): void => {
		for (const node of nodes) {
			out.set(node.id, node);
			if (node.type === 'group') visit(node.children);
		}
	};
	for (const layer of scene.layers) visit(layer.children);
	return out;
}

function requireEditable(doc: CFDocument, nodes: Map<string, Node>, nodeId: string): Node {
	const node = nodes.get(nodeId);
	if (!node) throw new CommandError('not_found', `node "${nodeId}" not found in the scene`);
	if (lockedNodeIds(doc).has(nodeId)) throw new CommandError('invalid', `node "${nodeId}" is locked`);
	return node;
}

// ---------------------------------------------------------------------------
// Snapping and frames

/** Snapping of a drag: the zoom (screen px per ms) and the distance in px (default {@link TIMELINE_SNAP_PX}). `false` or absent: no snapping. */
export type TimelineSnap = { readonly pxPerMs: number; readonly thresholdPx?: number } | false | undefined;

/** What a drag may snap to, besides the playhead (passed separately). */
export interface SnapExclusions {
	/** Nodes whose clip edges are not targets (the clip being dragged). */
	readonly clipsOf?: readonly string[];
	/** `nodeId\u0000property` pairs whose keyframes are not targets (the properties being moved). */
	readonly keyframesOf?: readonly string[];
}

/**
 * Snap targets of a drag in scene `sceneId` (scene ms, sorted, unique): the
 * playhead `localMs`, the scene edges, the clip edges of every other node and
 * every keyframe time of the scene, minus `exclude`.
 */
export function timelineSnapTargets(doc: CFDocument, sceneId: string, localMs: number, exclude: SnapExclusions = {}): number[] {
	const scene = requireScene(doc, sceneId);
	const clips = new Set(exclude.clipsOf ?? []);
	const pairs = new Set(exclude.keyframesOf ?? []);
	const out = new Set<number>([0, scene.durationMs, Math.round(localMs)]);
	for (const node of sceneNodes(scene).values()) {
		if (node.clip && !clips.has(node.id)) {
			out.add(node.clip.startMs);
			out.add(node.clip.startMs + node.clip.durationMs);
		}
		const info = nodeInfo(node);
		for (const property of info.properties) {
			if (pairs.has(propertyRowId(node.id, property))) continue;
			for (const frame of keyframesOf(node, property)) out.add(frame.atMs);
		}
	}
	return [...out].sort((a, b) => a - b);
}

/** The nearest target within `thresholdMs` of `ms` (ties: the earlier), or `null`. */
export function nearestSnap(ms: number, targets: readonly number[], thresholdMs: number): number | null {
	let best: number | null = null;
	let distance = Number.POSITIVE_INFINITY;
	for (const target of targets) {
		const d = Math.abs(target - ms);
		if (d <= thresholdMs && d < distance) {
			best = target;
			distance = d;
		}
	}
	return best;
}

function snapThreshold(snap: TimelineSnap): number {
	if (!snap || !(snap.pxPerMs > 0)) return -1;
	return (snap.thresholdPx ?? TIMELINE_SNAP_PX) / snap.pxPerMs;
}

/**
 * The shift (ms) that moves `atMs` by `frames` whole frames at `fps`, landing
 * on the frame grid (`round(frame × 1000 / fps)`, integer ms). A time between
 * two frames counts the next grid frame in the direction of travel as the
 * first step (so +1 from 500 ms at 25 fps goes to 520).
 */
export function frameStepMs(atMs: number, frames: number, fps: number): number {
	const exact = (atMs * fps) / 1000;
	const nearest = Math.round(exact);
	const onGrid = Math.round((nearest * 1000) / fps) === atMs;
	const frame = onGrid ? nearest : frames > 0 ? Math.floor(exact) : Math.ceil(exact);
	return Math.round(((frame + frames) * 1000) / fps) - atMs;
}

/** Shortest clip window (ms) at `fps`: one frame. */
export function minClipMs(fps: number): number {
	return Math.max(1, Math.round(1000 / fps));
}

// ---------------------------------------------------------------------------
// Node edits

/** One property's new value, as {@link animatableEdits} takes it. */
export interface PropertyChange {
	readonly nodeId: string;
	readonly property: KeyframeProperty;
	readonly value: Animatable<number>;
}

/** Turn property changes into one node edit per node (transforms merged, the filter list rebuilt once). */
export function animatableEdits(nodes: ReadonlyMap<string, Node>, changes: readonly PropertyChange[]): NodePropsEdit[] {
	const byNode = new Map<string, Map<KeyframeProperty, Animatable<number>>>();
	for (const change of changes) {
		let map = byNode.get(change.nodeId);
		if (!map) byNode.set(change.nodeId, (map = new Map()));
		map.set(change.property, change.value);
	}
	const out: NodePropsEdit[] = [];
	for (const [nodeId, map] of byNode) {
		const node = nodes.get(nodeId);
		if (!node) throw new CommandError('not_found', `node "${nodeId}" not found`);
		const patch: Record<string, unknown> = {};
		let filters: Filter[] | undefined;
		for (const [property, value] of map) {
			if (property.startsWith('transform.')) {
				const transform = (patch['transform'] ??= {}) as Record<string, unknown>;
				transform[property.slice('transform.'.length)] = value;
				continue;
			}
			const index = filterIndexOf(property);
			if (index !== null) {
				filters ??= [...(node.filters ?? [])];
				const filter = filters[index];
				if (filter?.type !== 'blur') throw new CommandError('invalid', `node "${nodeId}" has no blur filter at index ${index}`);
				filters[index] = { ...filter, strength: value };
				continue;
			}
			if (animatableAt(node, property) === undefined) throw new CommandError('invalid', `node "${nodeId}" (${node.type}) has no animatable "${property}"`);
			patch[property] = value;
		}
		if (filters) patch['filters'] = filters;
		out.push({ id: nodeId, patch });
	}
	return out;
}

/** A keyframe list as a stored value: `{ keyframes }`, or the static value when none remain. */
function asAnimatable(frames: readonly Keyframe<number>[], fallback: number): Animatable<number> {
	return frames.length === 0 ? fallback : { keyframes: frames.map((frame) => ({ ...frame })) };
}

function groupRefs(refs: readonly KeyframeRef[]): Map<string, { nodeId: string; property: KeyframeProperty; times: Set<number> }> {
	const out = new Map<string, { nodeId: string; property: KeyframeProperty; times: Set<number> }>();
	for (const ref of refs) {
		const key = propertyRowId(ref.nodeId, ref.property);
		let entry = out.get(key);
		if (!entry) out.set(key, (entry = { nodeId: ref.nodeId, property: ref.property, times: new Set() }));
		entry.times.add(ref.atMs);
	}
	return out;
}

// ---------------------------------------------------------------------------
// Clip windows

/** Which part of a clip window a drag or nudge moves. */
export type ClipEdge = 'move' | 'start' | 'end';

/** Result of {@link planClipWindow}. */
export interface ClipWindowPlan {
	/** The window after the change (scene ms, whole). */
	readonly clip: ClipWindow;
	/** Node edits (`clip`), empty when nothing changes. */
	readonly edits: NodePropsEdit[];
	/** The target the edge snapped to, or `null`. */
	readonly snappedTo: number | null;
}

/**
 * Move a node's clip window (`move`) or one of its edges by `deltaMs` from
 * `from` (default the node's clip, or the whole scene without one): integer
 * ms, clamped to the scene (`[0, duration]`) with at least one frame
 * ({@link minClipMs}) of duration. With `snap`, the moved edge (for `move`,
 * whichever edge lands closer) snaps to `targets` within
 * {@link TIMELINE_SNAP_PX} at the zoom. A node without a clip whose window
 * ends up covering the whole scene stays without one.
 * @throws CommandError `not_found` (scene or node), `invalid` (locked).
 */
export function planClipWindow(
	doc: CFDocument,
	sceneId: string,
	nodeId: string,
	edge: ClipEdge,
	deltaMs: number,
	options: { snap?: TimelineSnap; targets?: readonly number[]; from?: ClipWindow | null } = {}
): ClipWindowPlan {
	const scene = requireScene(doc, sceneId);
	const nodes = sceneNodes(scene);
	const node = requireEditable(doc, nodes, nodeId);
	const duration = scene.durationMs;
	const base = options.from === undefined ? (node.clip ?? null) : options.from;
	const minMs = Math.min(minClipMs(doc.fps), duration);
	let start = Math.min(base?.startMs ?? 0, Math.max(0, duration - minMs));
	let end = Math.max(start + minMs, Math.min(base ? base.startMs + base.durationMs : duration, duration));
	const length = end - start;
	const threshold = snapThreshold(options.snap);
	const targets = options.targets ?? (threshold >= 0 ? timelineSnapTargets(doc, sceneId, 0, { clipsOf: [nodeId] }) : []);
	const delta = Number.isFinite(deltaMs) ? Math.round(deltaMs) : 0;
	let snappedTo: number | null = null;
	if (edge === 'move') {
		let next = start + delta;
		if (threshold >= 0) {
			const a = nearestSnap(next, targets, threshold);
			const b = nearestSnap(next + length, targets, threshold);
			if (a !== null && (b === null || Math.abs(a - next) <= Math.abs(b - next - length))) {
				next = a;
				snappedTo = a;
			} else if (b !== null) {
				next = b - length;
				snappedTo = b;
			}
		}
		start = Math.min(Math.max(0, next), duration - length);
		end = start + length;
	} else if (edge === 'start') {
		let next = start + delta;
		if (threshold >= 0) {
			const target = nearestSnap(next, targets, threshold);
			if (target !== null) next = snappedTo = target;
		}
		start = Math.min(Math.max(0, next), end - minMs);
	} else {
		let next = end + delta;
		if (threshold >= 0) {
			const target = nearestSnap(next, targets, threshold);
			if (target !== null) next = snappedTo = target;
		}
		end = Math.max(Math.min(duration, next), start + minMs);
	}
	if (snappedTo !== null && snappedTo !== start && snappedTo !== end) snappedTo = null;
	const clip: ClipWindow = { startMs: start, durationMs: end - start };
	const whole = start === 0 && end === duration;
	const current = node.clip;
	const unchanged = current ? current.startMs === clip.startMs && current.durationMs === clip.durationMs : whole;
	const edits: NodePropsEdit[] = unchanged ? [] : [{ id: nodeId, patch: { clip: !current && whole ? undefined : clip } }];
	return { clip, edits, snappedTo };
}

/**
 * Set (or with `null` clear) a node's clip window: integer ms, clamped into
 * the scene, at least one frame long.
 * @throws CommandError `not_found`, `invalid` (locked, or not finite numbers).
 */
export function planSetClipWindow(doc: CFDocument, sceneId: string, nodeId: string, clip: ClipWindow | null): NodePropsEdit[] {
	const scene = requireScene(doc, sceneId);
	const node = requireEditable(doc, sceneNodes(scene), nodeId);
	if (clip === null) return node.clip === undefined ? [] : [{ id: nodeId, patch: { clip: undefined } }];
	if (!Number.isFinite(clip.startMs) || !Number.isFinite(clip.durationMs)) throw new CommandError('invalid', 'clip window times must be finite numbers');
	const duration = scene.durationMs;
	const minMs = Math.min(minClipMs(doc.fps), duration);
	const start = Math.min(Math.max(0, Math.round(clip.startMs)), duration - minMs);
	const end = Math.min(duration, Math.max(start + minMs, Math.round(clip.startMs + clip.durationMs)));
	const next = { startMs: start, durationMs: end - start };
	if (node.clip && node.clip.startMs === next.startMs && node.clip.durationMs === next.durationMs) return [];
	return [{ id: nodeId, patch: { clip: next } }];
}

// ---------------------------------------------------------------------------
// Keyframes

/** Result of {@link planKeyframeMove}. */
export interface KeyframeMovePlan {
	/** The shift applied (ms): the requested one, snapped, then clamped. */
	readonly deltaMs: number;
	/** The moved keyframes at their new times (same order as the input, locked or missing ones left out). */
	readonly refs: KeyframeRef[];
	readonly edits: NodePropsEdit[];
	readonly snappedTo: number | null;
}

/**
 * Move keyframes by one shared `deltaMs` (integer ms). Every moved keyframe
 * stays where the playhead can reach it (`0..lastPlayheadMs`: the scene, minus
 * its last ms unless it is the last scene) and keyframes never pass or land on
 * a keyframe of the same property that is not moved (the shift is clamped
 * to the largest one allowed), so their order is kept and no two keyframes of
 * a property share a time. With `snap`, `anchor` (default the first ref)
 * snaps to `targets` (default: playhead `localMs`, scene edges, clip edges and
 * the keyframes of the properties not being moved). Refs on locked nodes or
 * to keyframes that do not exist are ignored.
 * @throws CommandError `not_found` for an unknown scene.
 */
export function planKeyframeMove(
	doc: CFDocument,
	sceneId: string,
	refs: readonly KeyframeRef[],
	deltaMs: number,
	options: { snap?: TimelineSnap; anchor?: KeyframeRef; localMs?: number; targets?: readonly number[] } = {}
): KeyframeMovePlan {
	const scene = requireScene(doc, sceneId);
	const nodes = sceneNodes(scene);
	const locked = lockedNodeIds(doc);
	const limit = lastPlayheadMs(doc, scene.id);
	const live = refs.filter((ref) => {
		const node = nodes.get(ref.nodeId);
		return node !== undefined && !locked.has(ref.nodeId) && keyframesOf(node, ref.property).some((frame) => frame.atMs === ref.atMs);
	});
	if (live.length === 0) return { deltaMs: 0, refs: [], edits: [], snappedTo: null };
	const groups = groupRefs(live);
	let delta = Number.isFinite(deltaMs) ? Math.round(deltaMs) : 0;
	let snappedTo: number | null = null;
	const threshold = snapThreshold(options.snap);
	if (threshold >= 0) {
		const anchor = options.anchor && live.some((ref) => keyframeKey(ref) === keyframeKey(options.anchor!)) ? options.anchor : live[0]!;
		const targets = options.targets ?? timelineSnapTargets(doc, sceneId, options.localMs ?? 0, { keyframesOf: [...groups.keys()] });
		const target = nearestSnap(anchor.atMs + delta, targets, threshold);
		if (target !== null) {
			delta = target - anchor.atMs;
			snappedTo = target;
		}
	}
	let low = Number.NEGATIVE_INFINITY;
	let high = Number.POSITIVE_INFINITY;
	for (const group of groups.values()) {
		const frames = keyframesOf(nodes.get(group.nodeId)!, group.property);
		const fixed = frames.filter((frame) => !group.times.has(frame.atMs)).map((frame) => frame.atMs);
		for (const time of group.times) {
			low = Math.max(low, -time);
			high = Math.min(high, limit - time);
			let below = Number.NEGATIVE_INFINITY;
			let above = Number.POSITIVE_INFINITY;
			for (const other of fixed) {
				if (other < time && other > below) below = other;
				if (other > time && other < above) above = other;
			}
			if (below !== Number.NEGATIVE_INFINITY) low = Math.max(low, below - time + 1);
			if (above !== Number.POSITIVE_INFINITY) high = Math.min(high, above - time - 1);
		}
	}
	// A keyframe outside the scene (a scene made shorter) may not leave room either way: never move it further out.
	low = Math.min(low, 0);
	high = Math.max(high, 0);
	const applied = Math.min(high, Math.max(low, delta));
	if (snappedTo !== null && applied !== delta) snappedTo = null;
	const moved = live.map((ref) => ({ nodeId: ref.nodeId, property: ref.property, atMs: ref.atMs + applied }));
	if (applied === 0) return { deltaMs: 0, refs: moved, edits: [], snappedTo };
	const changes: PropertyChange[] = [];
	for (const group of groups.values()) {
		const frames = keyframesOf(nodes.get(group.nodeId)!, group.property)
			.map((frame) => (group.times.has(frame.atMs) ? { ...frame, atMs: frame.atMs + applied } : frame))
			.sort((a, b) => a.atMs - b.atMs);
		changes.push({ nodeId: group.nodeId, property: group.property, value: asAnimatable(frames, 0) });
	}
	return { deltaMs: applied, refs: moved, edits: animatableEdits(nodes, changes), snappedTo };
}

/**
 * Delete keyframes. A property whose every keyframe is deleted becomes static
 * at the value it had at the playhead `localMs` (so the stage does not jump);
 * a property with keyframes left stays animated (also with one). Refs on
 * locked nodes or to missing keyframes are ignored.
 */
export function planKeyframeDelete(doc: CFDocument, sceneId: string, refs: readonly KeyframeRef[], localMs: number): NodePropsEdit[] {
	const scene = requireScene(doc, sceneId);
	const nodes = sceneNodes(scene);
	const locked = lockedNodeIds(doc);
	const changes: PropertyChange[] = [];
	for (const group of groupRefs(refs).values()) {
		const node = nodes.get(group.nodeId);
		if (!node || locked.has(group.nodeId)) continue;
		const value = animatableAt(node, group.property);
		if (value === undefined || !isAnimated(value)) continue;
		const kept = value.keyframes.filter((frame) => !group.times.has(frame.atMs));
		if (kept.length === value.keyframes.length) continue;
		const range = keyframeValueRange(group.property);
		const still = Math.min(range.max, Math.max(range.min, sampleNumber(value, localMs)));
		changes.push({ nodeId: group.nodeId, property: group.property, value: asAnimatable(kept, still) });
	}
	return changes.length === 0 ? [] : animatableEdits(nodes, changes);
}

/**
 * Why an easing is not valid, or `null`: one of the presets, or
 * `{ cubicBezier: [x1, y1, x2, y2] }` with four finite numbers and `x1`, `x2`
 * in `[0, 1]` (so the curve is a function of time).
 */
export function easingIssue(easing: unknown): string | null {
	if (typeof easing === 'string') return (EASING_PRESETS as readonly string[]).includes(easing) ? null : `unknown easing "${easing}"`;
	if (typeof easing !== 'object' || easing === null) return 'an easing is a preset name or { cubicBezier: [x1, y1, x2, y2] }';
	const points = (easing as { cubicBezier?: unknown }).cubicBezier;
	if (!Array.isArray(points) || points.length !== 4) return 'cubicBezier needs four numbers';
	if (!points.every((value) => typeof value === 'number' && Number.isFinite(value))) return 'cubicBezier values must be finite numbers';
	const [x1, , x2] = points as number[];
	if (x1! < 0 || x1! > 1 || x2! < 0 || x2! > 1) return 'cubicBezier x1 and x2 must be between 0 and 1';
	return null;
}

/** Whether two easings are the same (`undefined` and `'linear'` are equal). */
export function sameEasing(a: Easing | undefined, b: Easing | undefined): boolean {
	const left = a ?? 'linear';
	const right = b ?? 'linear';
	if (typeof left === 'string' || typeof right === 'string') return left === right;
	return left.cubicBezier.every((value, index) => value === right.cubicBezier[index]);
}

/**
 * Set the easing of keyframes (it shapes the curve from each keyframe to the
 * next). `'linear'` or `undefined` removes the field (linear). Refs on locked
 * nodes or missing keyframes are ignored.
 * @throws CommandError `invalid` for an invalid easing ({@link easingIssue}).
 */
export function planKeyframeEasing(doc: CFDocument, sceneId: string, refs: readonly KeyframeRef[], easing: Easing | undefined): NodePropsEdit[] {
	if (easing !== undefined) {
		const issue = easingIssue(easing);
		if (issue !== null) throw new CommandError('invalid', issue);
	}
	const own: Easing | undefined = easing === undefined || easing === 'linear' ? undefined : typeof easing === 'string' ? easing : { cubicBezier: [...easing.cubicBezier] as [number, number, number, number] };
	const scene = requireScene(doc, sceneId);
	const nodes = sceneNodes(scene);
	const locked = lockedNodeIds(doc);
	const changes: PropertyChange[] = [];
	for (const group of groupRefs(refs).values()) {
		const node = nodes.get(group.nodeId);
		if (!node || locked.has(group.nodeId)) continue;
		const frames = keyframesOf(node, group.property);
		let changed = false;
		const next = frames.map((frame) => {
			if (!group.times.has(frame.atMs) || sameEasing(frame.easing, own)) return frame;
			changed = true;
			const { easing: _old, ...rest } = frame;
			return own === undefined ? rest : { ...rest, easing: own };
		});
		if (changed) changes.push({ nodeId: group.nodeId, property: group.property, value: asAnimatable(next, 0) });
	}
	return changes.length === 0 ? [] : animatableEdits(nodes, changes);
}

/** The easing shared by every keyframe of `refs` (`undefined` = linear), or `'mixed'`; `null` when no ref exists. */
export function keyframesEasing(doc: CFDocument, refs: readonly KeyframeRef[]): Easing | undefined | 'mixed' | null {
	let found = false;
	let shared: Easing | undefined;
	for (const ref of refs) {
		const node = findSceneNode(doc, ref.nodeId);
		const frame = node ? keyframesOf(node, ref.property).find((item) => item.atMs === ref.atMs) : undefined;
		if (!frame) continue;
		if (!found) {
			found = true;
			shared = frame.easing;
		} else if (!sameEasing(shared, frame.easing)) return 'mixed';
	}
	return found ? shared : null;
}

function findSceneNode(doc: CFDocument, nodeId: string): Node | undefined {
	for (const scene of doc.scenes) {
		const node = sceneNodes(scene).get(nodeId);
		if (node) return node;
	}
	return undefined;
}

/** Result of {@link planAddKeyframe}. */
export interface AddKeyframePlan {
	readonly ref: KeyframeRef;
	/** Empty when a keyframe is already there. */
	readonly edits: NodePropsEdit[];
}

/**
 * Add a keyframe of `property` at the playhead (`round(localMs)`, clamped to
 * `0..lastPlayheadMs`) holding the property's current value there, so nothing moves on
 * the stage. A static property becomes animated with this one keyframe; the
 * new keyframe takes the easing of the keyframe before it (or after it), so
 * the curve keeps its character. Nothing changes when a keyframe is already
 * at that time.
 * @throws CommandError `not_found` (scene, node), `invalid` (locked, or no such property on the node).
 */
export function planAddKeyframe(doc: CFDocument, sceneId: string, nodeId: string, property: KeyframeProperty, localMs: number): AddKeyframePlan {
	const scene = requireScene(doc, sceneId);
	const nodes = sceneNodes(scene);
	const node = requireEditable(doc, nodes, nodeId);
	const value = animatableAt(node, property);
	if (value === undefined) throw new CommandError('invalid', `node "${nodeId}" (${node.type}) has no animatable "${property}"`);
	const atMs = Math.min(lastPlayheadMs(doc, scene.id), Math.max(0, Math.round(Number.isFinite(localMs) ? localMs : 0)));
	const ref: KeyframeRef = { nodeId, property, atMs };
	if (!isAnimated(value)) return { ref, edits: animatableEdits(nodes, [{ nodeId, property, value: { keyframes: [{ atMs, value }] } }]) };
	const frames = value.keyframes;
	if (frames.some((frame) => frame.atMs === atMs)) return { ref, edits: [] };
	const sampled = sampleNumber(value, atMs);
	const after = frames.findIndex((frame) => frame.atMs > atMs);
	const at = after < 0 ? frames.length : after;
	const neighbour = frames[at - 1] ?? frames[at];
	const frame: Keyframe<number> = neighbour?.easing === undefined ? { atMs, value: sampled } : { atMs, value: sampled, easing: neighbour.easing };
	const next = [...frames.slice(0, at), frame, ...frames.slice(at)];
	return { ref, edits: animatableEdits(nodes, [{ nodeId, property, value: { keyframes: next } }]) };
}

/** Keyframes copied with {@link copyKeyframes}: times relative to the earliest one. */
export interface KeyframeClipboard {
	readonly sourceNodeId: string;
	readonly items: readonly { readonly property: KeyframeProperty; readonly offsetMs: number; readonly value: number; readonly easing?: Easing }[];
}

/** Copy keyframes (missing ones ignored); `null` when none exists. Times become offsets from the earliest copied keyframe. */
export function copyKeyframes(doc: CFDocument, refs: readonly KeyframeRef[]): KeyframeClipboard | null {
	const found: { nodeId: string; property: KeyframeProperty; frame: Keyframe<number> }[] = [];
	for (const ref of refs) {
		const node = findSceneNode(doc, ref.nodeId);
		const frame = node ? keyframesOf(node, ref.property).find((item) => item.atMs === ref.atMs) : undefined;
		if (frame) found.push({ nodeId: ref.nodeId, property: ref.property, frame });
	}
	if (found.length === 0) return null;
	const first = Math.min(...found.map((item) => item.frame.atMs));
	return Object.freeze({
		sourceNodeId: found[0]!.nodeId,
		items: Object.freeze(
			found.map(({ property, frame }) =>
				Object.freeze(frame.easing === undefined ? { property, offsetMs: frame.atMs - first, value: frame.value } : { property, offsetMs: frame.atMs - first, value: frame.value, easing: structuredClone(frame.easing) })
			)
		)
	});
}

/** Result of {@link planKeyframePaste}. */
export interface KeyframePastePlan {
	/** The pasted keyframes. */
	readonly refs: KeyframeRef[];
	readonly edits: NodePropsEdit[];
	/** Copied keyframes not pasted: a property the node does not have, or a time past the last playhead ms ({@link lastPlayheadMs}). */
	readonly skipped: number;
}

/**
 * Paste copied keyframes onto node `nodeId` from the playhead
 * (`round(localMs)` + each offset), property by property (a keyframe already
 * at that time is replaced; values are clamped into the property's range).
 * When every copied keyframe belongs to one property and `property` is given
 * (a property row), they go to that property instead.
 * @throws CommandError `not_found`, `invalid` (locked).
 */
export function planKeyframePaste(doc: CFDocument, sceneId: string, clipboard: KeyframeClipboard, nodeId: string, localMs: number, property?: KeyframeProperty): KeyframePastePlan {
	const scene = requireScene(doc, sceneId);
	const nodes = sceneNodes(scene);
	const node = requireEditable(doc, nodes, nodeId);
	const base = Math.max(0, Math.round(Number.isFinite(localMs) ? localMs : 0));
	const limit = lastPlayheadMs(doc, scene.id);
	const single = new Set(clipboard.items.map((item) => item.property)).size === 1;
	const lists = new Map<KeyframeProperty, Keyframe<number>[]>();
	const refs: KeyframeRef[] = [];
	let skipped = 0;
	for (const item of clipboard.items) {
		const target = single && property !== undefined ? property : item.property;
		const current = animatableAt(node, target);
		const atMs = base + item.offsetMs;
		if (current === undefined || atMs > limit) {
			skipped++;
			continue;
		}
		let frames = lists.get(target);
		if (!frames) lists.set(target, (frames = isAnimated(current) ? current.keyframes.map((frame) => ({ ...frame })) : []));
		const range = keyframeValueRange(target);
		const value = Math.min(range.max, Math.max(range.min, item.value));
		const frame: Keyframe<number> = item.easing === undefined ? { atMs, value } : { atMs, value, easing: structuredClone(item.easing) };
		const same = frames.findIndex((existing) => existing.atMs === atMs);
		if (same >= 0) frames[same] = frame;
		else frames.push(frame);
		refs.push({ nodeId, property: target, atMs });
	}
	const changes: PropertyChange[] = [...lists].map(([target, frames]) => ({ nodeId, property: target, value: { keyframes: frames.sort((a, b) => a.atMs - b.atMs) } }));
	return { refs, edits: changes.length === 0 ? [] : animatableEdits(nodes, changes), skipped };
}

/**
 * The keyframe time after (`direction` 1) or before (-1) the playhead
 * `localMs` among `nodeIds` (every animated property, or only `property`),
 * or `null`. Times are compared with the playhead rounded to whole ms; at the
 * last ms the playhead can reach in a scene that is not the last
 * ({@link lastPlayheadMs}), nothing lies ahead (a keyframe left on the scene
 * end itself counts as there, see {@link playheadKeyframes}).
 */
export function adjacentKeyframeTime(doc: CFDocument, sceneId: string, nodeIds: readonly string[], localMs: number, direction: 1 | -1, property?: KeyframeProperty): number | null {
	const scene = doc.scenes.find((item) => item.id === sceneId);
	if (!scene) return null;
	const nodes = sceneNodes(scene);
	const rounded = Math.round(localMs);
	const now = direction > 0 && rounded >= lastPlayheadMs(doc, sceneId) ? Math.max(rounded, scene.durationMs) : rounded;
	let best: number | null = null;
	for (const id of nodeIds) {
		const node = nodes.get(id);
		if (!node) continue;
		const properties = property === undefined ? nodeInfo(node).properties : [property];
		for (const item of properties) {
			for (const frame of keyframesOf(node, item)) {
				if (direction > 0 ? frame.atMs > now && (best === null || frame.atMs < best) : frame.atMs < now && (best === null || frame.atMs > best)) best = frame.atMs;
			}
		}
	}
	return best;
}

/** The keyframes of `nodeIds` (every animated property, or only `property`) at time `atMs`. */
export function keyframesAt(doc: CFDocument, sceneId: string, nodeIds: readonly string[], atMs: number, property?: KeyframeProperty): KeyframeRef[] {
	const scene = doc.scenes.find((item) => item.id === sceneId);
	if (!scene) return [];
	const nodes = sceneNodes(scene);
	const out: KeyframeRef[] = [];
	for (const id of nodeIds) {
		const node = nodes.get(id);
		if (!node) continue;
		for (const item of property === undefined ? nodeInfo(node).properties : [property]) {
			if (keyframesOf(node, item).some((frame) => frame.atMs === atMs)) out.push({ nodeId: id, property: item, atMs });
		}
	}
	return out;
}

/**
 * The keyframes at the playhead `localMs` (rounded to whole ms), one per node
 * and property: those at that time and, when the playhead stands on the last
 * ms of a scene that is not the last ({@link lastPlayheadMs}), a keyframe on
 * the scene end itself (which the playhead can never reach).
 */
export function playheadKeyframes(doc: CFDocument, sceneId: string, nodeIds: readonly string[], localMs: number, property?: KeyframeProperty): KeyframeRef[] {
	const scene = doc.scenes.find((item) => item.id === sceneId);
	if (!scene) return [];
	const now = Math.round(localMs);
	const atEnd = scene.durationMs > now && now >= lastPlayheadMs(doc, sceneId);
	const nodes = sceneNodes(scene);
	const out: KeyframeRef[] = [];
	for (const id of nodeIds) {
		const node = nodes.get(id);
		if (!node) continue;
		for (const item of property === undefined ? nodeInfo(node).properties : [property]) {
			const frames = keyframesOf(node, item);
			const frame = frames.find((entry) => entry.atMs === now) ?? (atEnd ? frames.find((entry) => entry.atMs === scene.durationMs) : undefined);
			if (frame) out.push({ nodeId: id, property: item, atMs: frame.atMs });
		}
	}
	return out;
}

/** Drop refs whose keyframe no longer exists in `doc` (after undo, or an edit elsewhere). Returns `refs` itself when all exist. */
export function existingKeyframes(doc: CFDocument, sceneId: string, refs: readonly KeyframeRef[]): readonly KeyframeRef[] {
	if (refs.length === 0) return refs;
	const scene = doc.scenes.find((item) => item.id === sceneId);
	if (!scene) return [];
	const nodes = sceneNodes(scene);
	const kept = refs.filter((ref) => {
		const node = nodes.get(ref.nodeId);
		return node !== undefined && keyframesOf(node, ref.property).some((frame) => frame.atMs === ref.atMs);
	});
	return kept.length === refs.length ? refs : kept;
}

// ---------------------------------------------------------------------------
// Audio track clips

/** Result of {@link planAudioClipMove}. */
export interface AudioClipMovePlan {
	/** New start (document ms). */
	readonly startMs: number;
	readonly snappedTo: number | null;
}

/**
 * Move a document audio clip's start by `deltaMs` (whole ms, never before
 * the document start). With `snap`, its start or end snaps to `targets`
 * (document ms).
 * @throws CommandError `not_found`.
 */
export function planAudioClipMove(doc: CFDocument, trackId: string, index: number, deltaMs: number, options: { snap?: TimelineSnap; targets?: readonly number[] } = {}): AudioClipMovePlan {
	const track = doc.audioTracks.find((item) => item.id === trackId);
	const clip = track?.clips[index];
	if (!track || !clip) throw new CommandError('not_found', `audio clip ${index} of track "${trackId}" not found`);
	let next = clip.startMs + (Number.isFinite(deltaMs) ? Math.round(deltaMs) : 0);
	let snappedTo: number | null = null;
	const threshold = snapThreshold(options.snap);
	if (threshold >= 0 && options.targets) {
		const a = nearestSnap(next, options.targets, threshold);
		const b = nearestSnap(next + clip.durationMs, options.targets, threshold);
		if (a !== null && (b === null || Math.abs(a - next) <= Math.abs(b - next - clip.durationMs))) next = snappedTo = a;
		else if (b !== null) {
			next = b - clip.durationMs;
			snappedTo = b;
		}
	}
	const start = Math.max(0, next);
	if (snappedTo !== null && start !== next) snappedTo = null;
	return { startMs: start, snappedTo };
}
