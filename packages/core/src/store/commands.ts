import {
	assetIssues,
	audioClipIssues,
	audioTrackFieldIssues,
	MAX_FILTERS,
	MAX_NODE_DEPTH,
	MAX_SCENES,
	MAX_SCENE_DURATION_MS,
	MIN_SCENE_DURATION_MS,
	documentFieldIssues,
	easingSchema,
	effectIssues,
	filterSchema,
	MAX_EFFECTS,
	isColor,
	layerFieldIssues,
	nodeIssues,
	sceneFieldIssues,
	type DocumentFields,
	type ValidationIssue
} from '../schema.js';
import { proceduralParamIssues } from '../procedural/params.js';
import { normalizeRecolorMap, normalizeSvgColor } from '../svg/colors.js';
import type { Animatable, AssetRef, AudioClip, AudioNode, AudioTrack, CFDocument, Easing, EffectRef, Filter, GroupNode, ImageNode, Keyframe, Layer, Model3dNode, Node, NodeTransform, Scene, SvgNode, VideoNode } from '../types.js';
import { findLayer, findNode, findScene, iterateNodes, type NodeLocation } from './find.js';
import { cloneJson, createId, remapNodeIds } from './ids.js';
import type { CFDraft, DocumentStore } from './store.js';

/**
 * Editing commands. Each command validates its arguments against the current
 * snapshot first (throwing {@link CommandError} without touching state), then
 * performs exactly one `store.transact` with a fixed human label. A command
 * whose effect is a no-op (e.g. moving a scene onto its own index) still calls
 * `transact`, which then records nothing and notifies nobody.
 *
 * Index arguments are strict: they must be integers in range, otherwise the
 * command throws `invalid` (they are never clamped). New ids come from
 * {@link createId} and are guaranteed not to collide with any scene, layer,
 * node or audio track id already in the document.
 */

/**
 * Error codes thrown by commands. `in_use`: a template variable cannot be
 * removed or retyped while the document uses it (CF-209).
 */
export type CommandErrorCode = 'not_found' | 'invalid' | 'last_scene' | 'mixed_parents' | 'not_ungroupable' | 'in_use';

/** Thrown by a command on misuse. State is never changed when it is thrown. */
export class CommandError extends Error {
	/** Machine-readable reason, one of {@link CommandErrorCode}. */
	readonly code: CommandErrorCode;

	/**
	 * @param code Machine-readable reason.
	 * @param message Human explanation.
	 */
	constructor(code: CommandErrorCode, message: string) {
		super(message);
		this.name = 'CommandError';
		this.code = code;
	}
}

/** Where a node goes: a layer of a scene, optionally a group inside that layer. */
export interface NodeParent {
	sceneId: string;
	layerId: string;
	/** A group node inside that layer (any depth). Omit to target the layer itself. */
	groupId?: string;
}

/** Numeric node properties that {@link setKeyframe} / {@link removeKeyframe} can animate. */
export type AnimatableProperty =
	| 'transform.x'
	| 'transform.y'
	| 'transform.scaleX'
	| 'transform.scaleY'
	| 'transform.rotation'
	| 'transform.skewX'
	| 'transform.skewY'
	| 'opacity'
	| 'rotX'
	| 'rotY'
	| 'rotZ'
	| 'volume';

// ---------------------------------------------------------------------------
// Internal helpers

type Path = (string | number)[];
type AnyRecord = Record<string, unknown>;

const DEFAULT_SCENE_DURATION_MS = 4000;
const REQUIRED_SCENE_KEYS: ReadonlySet<string> = new Set(['name', 'durationMs']);
const REQUIRED_LAYER_KEYS: ReadonlySet<string> = new Set(['name', 'visible', 'locked', 'opacity']);
const REQUIRED_NODE_KEYS: ReadonlySet<string> = new Set(['visible', 'locked', 'transform', 'opacity']);

function fail(code: CommandErrorCode, message: string): never {
	throw new CommandError(code, message);
}

function isPlainObject(value: unknown): value is AnyRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripUndefined<T extends object>(value: T): T {
	const out: AnyRecord = {};
	for (const [key, item] of Object.entries(value)) if (item !== undefined) out[key] = item;
	return out as T;
}

function getAt(root: unknown, path: Path): unknown {
	let current = root;
	for (const key of path) current = (current as AnyRecord)[key as string];
	return current;
}

function checkIndex(index: number, max: number, what: string): void {
	if (!Number.isInteger(index) || index < 0 || index > max) {
		fail('invalid', `${what} ${index} is out of range 0..${max}`);
	}
}

function* subtree(node: Node): Generator<Node> {
	yield node;
	if (node.type === 'group') for (const child of node.children) yield* subtree(child);
}

/** Height of a node tree: 1 for a leaf. */
function height(node: Node): number {
	if (node.type !== 'group') return 1;
	let deepest = 0;
	for (const child of node.children) {
		const childHeight = height(child);
		if (childHeight > deepest) deepest = childHeight;
	}
	return 1 + deepest;
}

/** Validate a scene duration (integer ms within the schema bounds), otherwise `invalid`. */
function checkDuration(durationMs: unknown): void {
	if (
		typeof durationMs !== 'number' ||
		!Number.isInteger(durationMs) ||
		durationMs < MIN_SCENE_DURATION_MS ||
		durationMs > MAX_SCENE_DURATION_MS
	) {
		fail('invalid', `scene duration ${String(durationMs)} must be an integer from ${MIN_SCENE_DURATION_MS} to ${MAX_SCENE_DURATION_MS} ms`);
	}
}

/** A static number or a `{ keyframes: [...] }` object. */
function isAnimatableNumber(value: unknown): boolean {
	return typeof value === 'number' || (isPlainObject(value) && Array.isArray(value['keyframes']));
}

/** Refuse required node fields set to `null` or a value of the wrong shape. */
function checkNodeFields(patch: AnyRecord): void {
	for (const key of ['visible', 'locked'] as const) {
		if (key in patch && typeof patch[key] !== 'boolean') fail('invalid', `node "${key}" must be a boolean`);
	}
	if ('opacity' in patch && !isAnimatableNumber(patch['opacity'])) {
		fail('invalid', 'node "opacity" must be a number or { keyframes }');
	}
	if ('transform' in patch) {
		const transform = patch['transform'];
		if (!isPlainObject(transform)) fail('invalid', 'node "transform" must be an object');
		for (const [key, value] of Object.entries(transform)) {
			if (value === undefined) fail('invalid', `transform "${key}" is required and cannot be removed`);
			if (!isAnimatableNumber(value)) fail('invalid', `transform "${key}" must be a number or { keyframes }`);
		}
	}
}

/**
 * The strict procedural param check of the editing commands (CF-307): the
 * params a patch writes must be documented for the node's preset, of their
 * type and in range (`proceduralParamIssues`). Only what the patch writes is
 * checked (every param when the preset changes), so a node loaded with an
 * older, lenient param (the schema keeps accepting those) can still be
 * moved or have its other params edited.
 */
function checkProceduralPatch(previous: AnyRecord, merged: AnyRecord, patch: AnyRecord, id: string): void {
	if (merged['type'] !== 'procedural' || !('params' in patch || 'preset' in patch)) return;
	const params = merged['params'];
	if (!isPlainObject(params)) return; // The schema reports it.
	const presetChanged = merged['preset'] !== previous['preset'];
	const written = isPlainObject(patch['params']) ? patch['params'] : {};
	const checked: AnyRecord = {};
	for (const [key, value] of Object.entries(params)) {
		if (presetChanged || !isPlainObject(patch['params'] ?? {}) || (Object.hasOwn(written, key) && written[key] !== undefined)) checked[key] = value;
	}
	const issue = proceduralParamIssues(String(merged['preset']), checked)[0];
	if (issue) fail('invalid', `node "${id}" "params${issue.key === '' ? '' : `.${issue.key}`}": ${issue.message}`);
}

/** Every scene, layer, node and audio track id in the document. */
function collectIds(doc: CFDocument): Set<string> {
	const ids = new Set<string>();
	for (const track of doc.audioTracks) ids.add(track.id);
	for (const scene of doc.scenes) {
		ids.add(scene.id);
		for (const layer of scene.layers) ids.add(layer.id);
	}
	for (const { node } of iterateNodes(doc)) ids.add(node.id);
	return ids;
}

function freshId(used: Set<string>, prefix: string): string {
	let id = createId(prefix);
	while (used.has(id)) id = createId(prefix);
	used.add(id);
	return id;
}

function claim(used: Set<string>, id: unknown, what: string): void {
	if (typeof id !== 'string' || id.length === 0) fail('invalid', `${what} needs a non-empty string id`);
	if (used.has(id)) fail('invalid', `${what} id "${id}" is already used in the document`);
	used.add(id);
}

/** Claim every id of new node trees placed at `childDepth` (1 = direct layer child). */
function claimNodes(used: Set<string>, nodes: readonly Node[], childDepth: number): void {
	for (const node of nodes) {
		for (const item of subtree(node)) claim(used, item.id, 'node');
		if (childDepth + height(node) - 1 > MAX_NODE_DEPTH) {
			fail('invalid', `node "${node.id}" would nest deeper than ${MAX_NODE_DEPTH} levels`);
		}
	}
}

function requireScene(doc: CFDocument, sceneId: string): { scene: Scene; index: number } {
	return findScene(doc, sceneId) ?? fail('not_found', `scene "${sceneId}" not found`);
}

function requireLayer(doc: CFDocument, layerId: string): { layer: Layer; sceneIndex: number; index: number } {
	return findLayer(doc, layerId) ?? fail('not_found', `layer "${layerId}" not found`);
}

function requireNode(doc: CFDocument, id: string): NodeLocation {
	return findNode(doc, id) ?? fail('not_found', `node "${id}" not found`);
}

interface ResolvedParent {
	sceneIndex: number;
	layerIndex: number;
	/** Group chain from the layer down to (and including) the target group. */
	groupChain: string[];
	/** Depth a direct child of this parent has (1 for a layer child). */
	childDepth: number;
	/** Children array of the parent in the current snapshot. */
	children: readonly Node[];
}

function resolveParent(doc: CFDocument, parent: NodeParent): ResolvedParent {
	const { index: sceneIndex } = requireScene(doc, parent.sceneId);
	const layer = requireLayer(doc, parent.layerId);
	if (layer.sceneIndex !== sceneIndex) fail('invalid', `layer "${parent.layerId}" is not in scene "${parent.sceneId}"`);
	if (parent.groupId === undefined) {
		return { sceneIndex, layerIndex: layer.index, groupChain: [], childDepth: 1, children: layer.layer.children };
	}
	const group = requireNode(doc, parent.groupId);
	if (group.node.type !== 'group') fail('invalid', `node "${parent.groupId}" is not a group`);
	if (group.sceneIndex !== sceneIndex || group.layerIndex !== layer.index) {
		fail('invalid', `group "${parent.groupId}" is not in layer "${parent.layerId}"`);
	}
	return {
		sceneIndex,
		layerIndex: layer.index,
		groupChain: [...group.groupPath, group.node.id],
		childDepth: group.groupPath.length + 2,
		children: group.node.children
	};
}

/** Children array of a resolved parent inside a draft, looked up by id so earlier splices cannot shift it. */
function draftChildren(draft: CFDocument, parent: ResolvedParent): Node[] {
	const groupId = parent.groupChain[parent.groupChain.length - 1];
	if (groupId === undefined) return draft.scenes[parent.sceneIndex]!.layers[parent.layerIndex]!.children;
	return (findNode(draft, groupId)!.node as GroupNode).children;
}

/** Children array that holds the node at `location`, inside a draft (or snapshot). */
function parentChildrenAt(root: CFDocument, location: NodeLocation): Node[] {
	return getAt(root, location.path.slice(0, -1)) as Node[];
}

function parentKey(location: NodeLocation): string {
	return `${location.sceneIndex}/${location.layerIndex}/${location.groupPath[location.groupPath.length - 1] ?? ''}`;
}

/**
 * Pure: copy of `node` without masks whose target `keep` rejects. Returns the
 * same reference when nothing changes, so untouched subtrees stay shared.
 * Used for (frozen) nodes about to be inserted into a draft, which cannot be
 * edited in place.
 */
function withoutMasks(node: Node, keep: (targetId: string) => boolean): Node {
	let out: Node = node;
	if (node.mask !== undefined && !keep(node.mask.nodeId)) {
		const { mask: _dropped, ...rest } = node;
		out = rest as Node;
	}
	if (out.type === 'group') {
		const children = out.children.map((child) => withoutMasks(child, keep));
		if (children.some((child, index) => child !== (out as GroupNode).children[index])) out = { ...out, children };
	}
	return out;
}

/** Ids of every node in a scene. */
function sceneNodeIds(scene: Scene): Set<string> {
	const ids = new Set<string>();
	for (const layer of scene.layers) for (const child of layer.children) for (const item of subtree(child)) ids.add(item.id);
	return ids;
}

/**
 * Remove masks in the given scenes whose target node is no longer in that
 * scene. Nodes inserted during the same recipe must already be clean
 * (see {@link withoutMasks}): they are plain frozen objects, not drafts.
 */
function sweepMasks(draft: CFDocument, sceneIndices: Iterable<number>): void {
	for (const sceneIndex of new Set(sceneIndices)) {
		const scene = draft.scenes[sceneIndex];
		if (scene === undefined) continue;
		const nodes: Node[] = [];
		for (const layer of scene.layers) for (const child of layer.children) nodes.push(...subtree(child));
		const ids = new Set(nodes.map((node) => node.id));
		for (const node of nodes) {
			if (node.mask !== undefined && !ids.has(node.mask.nodeId)) delete node.mask;
		}
	}
}

function pruneChildren(children: Node[], removed: ReadonlySet<string>): void {
	for (let index = children.length - 1; index >= 0; index--) {
		const child = children[index]!;
		if (removed.has(child.id)) children.splice(index, 1);
		else if (child.type === 'group') pruneChildren(child.children, removed);
	}
}

function draftDoc(draft: CFDraft<CFDocument>): CFDocument {
	return draft as unknown as CFDocument;
}

/** Validate an update patch: forbidden keys and deletion of required keys throw `invalid`. */
function checkPatch(patch: AnyRecord, forbidden: readonly string[], required: ReadonlySet<string>, what: string): void {
	for (const [key, value] of Object.entries(patch)) {
		if (forbidden.includes(key)) fail('invalid', `${what} "${key}" cannot be changed with this command`);
		if (value === undefined && required.has(key)) fail('invalid', `${what} "${key}" is required and cannot be removed`);
	}
}

/** Shallow assign; `undefined` deletes the key. Values are copied so the caller's objects are never frozen. */
function assignShallow(target: AnyRecord, patch: AnyRecord): void {
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) delete target[key];
		else target[key] = cloneJson(value);
	}
}

/** Shallow merge of `patch` into a copy of `value` (`undefined` deletes), for validating a result before writing it. */
function merged(value: object, patch: object): AnyRecord {
	const out: AnyRecord = { ...value };
	for (const [key, item] of Object.entries(patch)) {
		if (item === undefined) delete out[key];
		else out[key] = item;
	}
	return out;
}

/** `invalid` naming the first schema issue, when there is one. */
function checkIssues(issues: readonly ValidationIssue[], what: string): void {
	const issue = issues[0];
	if (issue !== undefined) fail('invalid', `${what}${issue.path ? ` "${issue.path}"` : ''}: ${issue.message}`);
}

function defaultLayer(id: string, name: string): Layer {
	return { id, name, visible: true, locked: false, opacity: 1, children: [] };
}

// ---------------------------------------------------------------------------
// Scenes

/**
 * Insert a new scene. Label `add-scene`.
 *
 * Defaults: fresh id (`s_…`), name `"Scene N"` where N is the scene count after
 * insertion, `durationMs` 4000, and one empty layer `"Layer 1"` with a fresh id.
 * Any field in `scene` overrides the default; `undefined` fields are ignored.
 * Provided ids (scene, layers, nodes) must be unused, otherwise `invalid`.
 * `durationMs` must be an integer from `MIN_SCENE_DURATION_MS` (200) to
 * `MAX_SCENE_DURATION_MS` (600000), otherwise `invalid` (e.g. `NaN`, negative).
 *
 * @param index Insert position `0..scenes.length`; default appends.
 * @returns The new scene id.
 */
export function addScene(store: DocumentStore, scene: Partial<Scene> = {}, index?: number): string {
	const doc = store.get();
	if (doc.scenes.length >= MAX_SCENES) fail('invalid', `document already has the maximum of ${MAX_SCENES} scenes`);
	const at = index ?? doc.scenes.length;
	checkIndex(at, doc.scenes.length, 'scene index');
	const used = collectIds(doc);
	const input = stripUndefined(cloneJson(scene));
	let id: string;
	if (input.id !== undefined) {
		claim(used, input.id, 'scene');
		id = input.id;
	} else id = freshId(used, 's');
	let layers: Layer[];
	if (input.layers !== undefined) {
		for (const layer of input.layers) {
			claim(used, layer.id, 'layer');
			claimNodes(used, layer.children, 1);
		}
		layers = input.layers;
	} else layers = [defaultLayer(freshId(used, 'l'), 'Layer 1')];
	const value: Scene = {
		...input,
		id,
		name: input.name ?? `Scene ${doc.scenes.length + 1}`,
		durationMs: input.durationMs ?? DEFAULT_SCENE_DURATION_MS,
		layers
	};
	checkDuration(value.durationMs);
	checkIssues(sceneFieldIssues(value), 'scene');
	if (input.layers !== undefined) {
		for (const layer of layers) {
			checkIssues(layerFieldIssues(layer), `layer "${layer.id}"`);
			for (const child of layer.children) checkIssues(nodeIssues(child), `node "${child.id}"`);
		}
	}
	store.transact('add-scene', (draft) => {
		draft.scenes.splice(at, 0, value);
	});
	return id;
}

/**
 * Copy a scene and insert the copy right after it. Label `duplicate-scene`.
 * Every id in the copy is fresh (scene `s_…`, layers `l_…`, groups `g_…`,
 * other nodes `n_…`) and mask references between nodes of the scene are
 * remapped to the copies. The copy is named `"<name> copy"`.
 *
 * @returns The new scene id.
 * @throws CommandError `not_found` when the scene does not exist.
 */
export function duplicateScene(store: DocumentStore, sceneId: string): string {
	const doc = store.get();
	if (doc.scenes.length >= MAX_SCENES) fail('invalid', `document already has the maximum of ${MAX_SCENES} scenes`);
	const { scene, index } = requireScene(doc, sceneId);
	const used = collectIds(doc);
	const copy = cloneJson(scene);
	copy.id = freshId(used, 's');
	copy.name = `${scene.name} copy`;
	for (const layer of copy.layers) layer.id = freshId(used, 'l');
	remapNodeIds(
		copy.layers.flatMap((layer) => layer.children),
		new Map(),
		(node) => freshId(used, node.type === 'group' ? 'g' : 'n')
	);
	store.transact('duplicate-scene', (draft) => {
		draft.scenes.splice(index + 1, 0, copy);
	});
	return copy.id;
}

/**
 * Remove a scene. Label `remove-scene`.
 * @throws CommandError `not_found`, or `last_scene` when it is the only scene (a document needs one).
 */
export function removeScene(store: DocumentStore, sceneId: string): void {
	const doc = store.get();
	const { index } = requireScene(doc, sceneId);
	if (doc.scenes.length <= 1) fail('last_scene', 'a document needs at least one scene');
	store.transact('remove-scene', (draft) => {
		draft.scenes.splice(index, 1);
	});
}

/**
 * Move a scene so it ends up at `toIndex` (`0..scenes.length - 1`, the index
 * in the resulting order). Label `move-scene`.
 * @throws CommandError `not_found` or `invalid` (index out of range / not an integer).
 */
export function moveScene(store: DocumentStore, sceneId: string, toIndex: number): void {
	const doc = store.get();
	const { scene, index } = requireScene(doc, sceneId);
	checkIndex(toIndex, doc.scenes.length - 1, 'scene index');
	store.transact('move-scene', (draft) => {
		draft.scenes.splice(index, 1);
		draft.scenes.splice(toIndex, 0, scene);
	});
}

/**
 * Shallow-merge `patch` into a scene. A key set to `undefined` is removed
 * (e.g. `{ background: undefined }`); the resulting scene fields are validated
 * against the schema (name length, size, colours, transition). Label `update-scene`, target the scene id,
 * so rapid edits of one scene (typing a name) coalesce.
 * @throws CommandError `not_found`, or `invalid` when the patch touches `id` / `layers`
 * or removes `name` / `durationMs`, or sets `durationMs` outside the schema range
 * (integer `MIN_SCENE_DURATION_MS`..`MAX_SCENE_DURATION_MS`).
 */
export function updateScene(store: DocumentStore, sceneId: string, patch: Partial<Omit<Scene, 'id' | 'layers'>>): void {
	const doc = store.get();
	const { index } = requireScene(doc, sceneId);
	checkPatch(patch, ['id', 'layers'], REQUIRED_SCENE_KEYS, 'scene field');
	if ('durationMs' in patch) checkDuration(patch.durationMs);
	checkIssues(sceneFieldIssues(merged(doc.scenes[index]!, patch)), 'scene');
	store.transact(
		'update-scene',
		(draft) => {
			assignShallow(draft.scenes[index] as unknown as AnyRecord, patch);
		},
		{ target: sceneId }
	);
}

// ---------------------------------------------------------------------------
// Layers

/**
 * Insert a layer into a scene. Label `add-layer`.
 * Defaults: fresh id (`l_…`), name `"Layer N"` (N = layer count after insertion),
 * visible, unlocked, opacity 1, no children. Provided ids must be unused (`invalid`).
 *
 * @param index Insert position `0..layers.length` (0 = bottom); default appends on top.
 * @returns The new layer id.
 */
export function addLayer(store: DocumentStore, sceneId: string, layer: Partial<Layer> = {}, index?: number): string {
	const doc = store.get();
	const { scene, index: sceneIndex } = requireScene(doc, sceneId);
	const at = index ?? scene.layers.length;
	checkIndex(at, scene.layers.length, 'layer index');
	const used = collectIds(doc);
	const input = stripUndefined(cloneJson(layer));
	let id: string;
	if (input.id !== undefined) {
		claim(used, input.id, 'layer');
		id = input.id;
	} else id = freshId(used, 'l');
	if (input.children !== undefined) claimNodes(used, input.children, 1);
	const value: Layer = { ...defaultLayer(id, `Layer ${scene.layers.length + 1}`), ...input, id };
	checkIssues(layerFieldIssues(value), 'layer');
	if (input.children !== undefined) {
		for (const child of value.children) checkIssues(nodeIssues(child), `node "${child.id}"`);
	}
	store.transact('add-layer', (draft) => {
		draft.scenes[sceneIndex]!.layers.splice(at, 0, value);
	});
	return id;
}

/**
 * Remove a layer and all its nodes. Masks elsewhere in the scene that
 * pointed at removed nodes are cleared. A scene may end up with no layers.
 * Label `remove-layer`.
 * @throws CommandError `not_found`.
 */
export function removeLayer(store: DocumentStore, layerId: string): void {
	const { sceneIndex, index } = requireLayer(store.get(), layerId);
	store.transact('remove-layer', (draft) => {
		draft.scenes[sceneIndex]!.layers.splice(index, 1);
		sweepMasks(draftDoc(draft), [sceneIndex]);
	});
}

/**
 * Move a layer within its scene so it ends up at `toIndex` (`0..layers.length - 1`).
 * Label `move-layer`.
 * @throws CommandError `not_found` or `invalid`.
 */
export function moveLayer(store: DocumentStore, layerId: string, toIndex: number): void {
	const doc = store.get();
	const { layer, sceneIndex, index } = requireLayer(doc, layerId);
	checkIndex(toIndex, doc.scenes[sceneIndex]!.layers.length - 1, 'layer index');
	store.transact('move-layer', (draft) => {
		const layers = draft.scenes[sceneIndex]!.layers;
		layers.splice(index, 1);
		layers.splice(toIndex, 0, layer);
	});
}

/**
 * Shallow-merge `patch` into a layer; `undefined` removes an optional key
 * (e.g. `role`). The resulting layer fields are validated against the schema.
 * Label `opts.label ?? "update-layer"`, target the layer id unless `opts`
 * names another `target` (`target: undefined` never coalesces, e.g. for
 * visibility and lock toggles that must each be one undo step).
 * @throws CommandError `not_found`, or `invalid` when the patch touches `id` / `children`,
 * removes a required field, or makes a field invalid (name over 200 characters, opacity outside 0..1).
 */
export function updateLayer(
	store: DocumentStore,
	layerId: string,
	patch: Partial<Omit<Layer, 'id' | 'children'>>,
	opts: { label?: string; target?: string | undefined } = {}
): void {
	const { layer, sceneIndex, index } = requireLayer(store.get(), layerId);
	checkPatch(patch, ['id', 'children'], REQUIRED_LAYER_KEYS, 'layer field');
	checkIssues(layerFieldIssues(merged(layer, patch)), 'layer');
	const target = 'target' in opts ? opts.target : layerId;
	store.transact(
		opts.label ?? 'update-layer',
		(draft) => {
			assignShallow(draft.scenes[sceneIndex]!.layers[index] as unknown as AnyRecord, patch);
		},
		target === undefined ? {} : { target }
	);
}

// ---------------------------------------------------------------------------
// Nodes

/**
 * Insert a node (a deep copy of `node`, so the caller's object is never frozen).
 * Label `add-node`.
 *
 * @param index Position in the parent's children `0..length` (0 = bottom); default appends on top.
 * @returns The node id.
 * @throws CommandError `not_found` (scene, layer or group missing) or `invalid`
 * (layer not in that scene, group not a group / not in that layer, id of the node
 * or any descendant already used, nesting deeper than `MAX_NODE_DEPTH`, bad index).
 */
export function addNode(store: DocumentStore, parent: NodeParent, node: Node, index?: number): string {
	const doc = store.get();
	const target = resolveParent(doc, parent);
	const at = index ?? target.children.length;
	checkIndex(at, target.children.length, 'node index');
	claimNodes(collectIds(doc), [node], target.childDepth);
	const value = cloneJson(node);
	checkIssues(nodeIssues(value), 'node');
	store.transact('add-node', (draft) => {
		draftChildren(draftDoc(draft), target).splice(at, 0, value);
	});
	return value.id;
}

/**
 * Remove nodes (with their descendants) in one transaction. Masks that
 * pointed at any removed node are cleared. Duplicate ids and ids nested in
 * another removed group are fine. An empty list is a no-op. Label `remove-nodes`.
 * @throws CommandError `not_found` when any id is missing (nothing is removed).
 */
export function removeNodes(store: DocumentStore, ids: string[]): void {
	const doc = store.get();
	const removed = new Set<string>();
	const scenes: number[] = [];
	for (const id of ids) {
		const location = requireNode(doc, id);
		scenes.push(location.sceneIndex);
		for (const item of subtree(location.node)) removed.add(item.id);
	}
	store.transact('remove-nodes', (draft) => {
		const root = draftDoc(draft);
		for (const sceneIndex of new Set(scenes)) {
			for (const layer of root.scenes[sceneIndex]!.layers) pruneChildren(layer.children, removed);
		}
		sweepMasks(root, scenes);
	});
}

/**
 * Merge `patch` into a node. Top-level keys are assigned; when both the
 * current value and the patch value are plain objects (e.g. `transform`,
 * `camera`, `material`), they are merged one level deep instead. `undefined`
 * removes a key at either level. Values are deep-copied.
 *
 * `id` and `type` may appear only with their current value (ignored);
 * `children` is refused (use {@link addNode} / {@link removeNodes} / {@link moveNode}).
 * Removing `visible`, `locked`, `transform`, `opacity` or a `transform` field is refused,
 * and so is setting them to `null` or the wrong shape: `visible` / `locked` must be
 * booleans, `opacity` and every `transform` field a number or `{ keyframes }`, and
 * `transform` a plain object. `filters` is validated like {@link setFilters}
 * (schema ranges, at most `MAX_FILTERS`), and `mask` (after the one-level merge)
 * like {@link setMask}: `{ nodeId, inverse? }` whose target passes {@link maskBlocker}.
 * Colour variable bindings (`colorVars`) are validated and a bound stroke that
 * is removed loses its binding (see `settleColorVars`).
 *
 * Label `opts.label ?? "set-props"`, target `opts.target ?? id`, so rapid
 * edits of one node (dragging a slider) coalesce into one undo step.
 * @throws CommandError `not_found` (node, or mask target) or `invalid`.
 */
export function setNodeProps(
	store: DocumentStore,
	id: string,
	patch: Record<string, unknown>,
	opts: { target?: string; label?: string } = {}
): void {
	const location = requireNode(store.get(), id);
	const current = location.node as unknown as AnyRecord;
	for (const key of ['id', 'type'] as const) {
		if (key in patch && patch[key] !== current[key]) fail('invalid', `node "${key}" cannot be changed`);
	}
	checkPatch(patch, ['children'], REQUIRED_NODE_KEYS, 'node field');
	checkNodeFields(patch);
	if (patch['filters'] !== undefined) checkFilters(patch['filters']);
	if (patch['mask'] !== undefined) checkMaskPatch(store.get(), id, current['mask'], patch['mask']);
	const mergedNode = mergeNodePatch(current, patch);
	const settled = settleColorVars(store.get(), mergedNode, patch, id);
	checkProceduralPatch(current, settled, patch, id);
	checkIssues(nodeIssues(settled), `node "${id}"`);
	store.transact(
		opts.label ?? 'set-props',
		(draft) => {
			const node = getAt(draft, location.path) as AnyRecord;
			for (const [key, value] of Object.entries(patch)) {
				if (key === 'id' || key === 'type') continue;
				const existing = node[key];
				if (value === undefined) delete node[key];
				else if (isPlainObject(value) && isPlainObject(existing)) assignShallow(existing, value);
				else node[key] = cloneJson(value);
			}
			if (settled !== mergedNode) {
				if (settled['colorVars'] === undefined) delete node['colorVars'];
				else node['colorVars'] = cloneJson(settled['colorVars']);
			}
		},
		{ target: opts.target ?? id }
	);
}

function reorderBy(store: DocumentStore, id: string, label: string, pick: (index: number, last: number) => number): void {
	const doc = store.get();
	const location = requireNode(doc, id);
	const last = parentChildrenAt(doc, location).length - 1;
	const toIndex = pick(location.index, last);
	checkIndex(toIndex, last, 'node index');
	store.transact(label, (draft) => {
		const children = parentChildrenAt(draftDoc(draft), location);
		children.splice(location.index, 1);
		children.splice(toIndex, 0, location.node);
	});
}

/**
 * Move a node within its parent so it ends up at `toIndex` (`0..length - 1`;
 * `children[0]` is drawn first, i.e. at the bottom). Label `reorder-node`.
 * @throws CommandError `not_found` or `invalid`.
 */
export function reorderNode(store: DocumentStore, id: string, toIndex: number): void {
	reorderBy(store, id, 'reorder-node', () => toIndex);
}

/** Move a node to the top of its parent (last index). No-op when already there. Label `bring-to-front`. */
export function bringToFront(store: DocumentStore, id: string): void {
	reorderBy(store, id, 'bring-to-front', (_index, last) => last);
}

/** Move a node to the bottom of its parent (index 0). No-op when already there. Label `send-to-back`. */
export function sendToBack(store: DocumentStore, id: string): void {
	reorderBy(store, id, 'send-to-back', () => 0);
}

/** Move a node one step up within its parent. No-op at the top. Label `bring-forward`. */
export function bringForward(store: DocumentStore, id: string): void {
	reorderBy(store, id, 'bring-forward', (index, last) => Math.min(index + 1, last));
}

/** Move a node one step down within its parent. No-op at the bottom. Label `send-backward`. */
export function sendBackward(store: DocumentStore, id: string): void {
	reorderBy(store, id, 'send-backward', (index) => Math.max(index - 1, 0));
}

/**
 * Move a node (with its subtree) to another parent, possibly in another
 * layer or scene. `index` is the position in the target children after the
 * node has left its old place (`0..length`); default appends on top.
 * The node keeps its transform values (they become relative to the new parent).
 * When it changes scene, masks that would point across scenes are cleared
 * (masks must reference a node of the same scene). When the move puts a mask
 * target inside a group that it masks (a target can never be a descendant of
 * its masked node, see `NodeMask`), that group's mask is cleared in the same
 * step. Label `move-node`.
 * @throws CommandError `not_found`, or `invalid` (moving into itself or a
 * descendant, too deep, bad index, parent mismatch).
 */
export function moveNode(store: DocumentStore, id: string, parent: NodeParent, index?: number): void {
	const doc = store.get();
	const location = requireNode(doc, id);
	const target = resolveParent(doc, parent);
	if (target.groupChain.includes(id)) fail('invalid', `node "${id}" cannot be moved into itself`);
	const sameParent =
		target.sceneIndex === location.sceneIndex &&
		target.layerIndex === location.layerIndex &&
		(target.groupChain[target.groupChain.length - 1] ?? '') === (location.groupPath[location.groupPath.length - 1] ?? '');
	const length = target.children.length - (sameParent ? 1 : 0);
	const at = index ?? length;
	checkIndex(at, length, 'node index');
	if (target.childDepth + height(location.node) - 1 > MAX_NODE_DEPTH) {
		fail('invalid', `node "${id}" would nest deeper than ${MAX_NODE_DEPTH} levels`);
	}
	const crossScene = target.sceneIndex !== location.sceneIndex;
	let moved = location.node;
	if (crossScene) {
		const keep = sceneNodeIds(doc.scenes[target.sceneIndex]!);
		for (const item of subtree(location.node)) keep.add(item.id);
		moved = withoutMasks(location.node, (targetId) => keep.has(targetId));
	}
	const movedIds = new Set([...subtree(location.node)].map((item) => item.id));
	const unmask = target.groupChain.filter((groupId) => {
		const mask = findNode(doc, groupId)?.node.mask;
		return mask !== undefined && movedIds.has(mask.nodeId);
	});
	store.transact('move-node', (draft) => {
		const root = draftDoc(draft);
		parentChildrenAt(root, location).splice(location.index, 1);
		draftChildren(root, target).splice(at, 0, moved);
		if (crossScene) sweepMasks(root, [location.sceneIndex]);
		for (const groupId of unmask) delete (findNode(root, groupId)!.node as unknown as AnyRecord)['mask'];
	});
}

const IDENTITY_TRANSFORM: NodeTransform = {
	x: 0,
	y: 0,
	scaleX: 1,
	scaleY: 1,
	rotation: 0,
	skewX: 0,
	skewY: 0,
	anchorX: 0,
	anchorY: 0
};

/**
 * Wrap sibling nodes in a new group. Label `group-nodes`.
 *
 * The group (fresh id `g_…`, name `name ?? "Group"`, visible, unlocked,
 * identity transform with anchor 0,0, opacity 1) takes the z-position of the
 * topmost selected node: it is inserted where that node sat once the selected
 * nodes are taken out, so unselected siblings keep their stacking relative to
 * the selection. Children keep their relative order and their transforms, so
 * the rendering is unchanged. Duplicate ids are ignored.
 *
 * @returns The new group id.
 * @throws CommandError `invalid` (empty list, too deep), `not_found`, or
 * `mixed_parents` when the nodes do not share one parent.
 */
export function groupNodes(store: DocumentStore, ids: string[], name?: string): string {
	const doc = store.get();
	const unique = [...new Set(ids)];
	if (unique.length === 0) fail('invalid', 'groupNodes needs at least one node');
	const locations = unique.map((id) => requireNode(doc, id));
	const first = locations[0]!;
	if (locations.some((location) => parentKey(location) !== parentKey(first))) {
		fail('mixed_parents', 'grouped nodes must share one parent');
	}
	locations.sort((a, b) => a.index - b.index);
	const childDepth = first.groupPath.length + 1;
	let tallest = 0;
	for (const location of locations) tallest = Math.max(tallest, height(location.node));
	if (childDepth + tallest > MAX_NODE_DEPTH) {
		fail('invalid', `grouping would nest deeper than ${MAX_NODE_DEPTH} levels`);
	}
	const maxIndex = locations[locations.length - 1]!.index;
	const insertAt = maxIndex - (locations.length - 1);
	const group: GroupNode = {
		id: freshId(collectIds(doc), 'g'),
		type: 'group',
		name: name ?? 'Group',
		visible: true,
		locked: false,
		transform: { ...IDENTITY_TRANSFORM },
		opacity: 1,
		children: locations.map((location) => location.node)
	};
	store.transact('group-nodes', (draft) => {
		const children = parentChildrenAt(draftDoc(draft), first);
		for (let i = locations.length - 1; i >= 0; i--) children.splice(locations[i]!.index, 1);
		children.splice(insertAt, 0, group);
	});
	return group.id;
}

function offset(value: Animatable<number>, delta: number): Animatable<number> {
	if (typeof value === 'number') return value + delta;
	return { keyframes: value.keyframes.map((frame) => ({ ...frame, value: frame.value + delta })) };
}

/**
 * Dissolve a group: its children replace it at its index, in order. The
 * group's static translation is added to each child's `x`/`y` (to every
 * keyframe value when the child's coordinate is animated), so the rendering
 * is unchanged. Masks that pointed at the group itself are cleared.
 * Label `ungroup`.
 *
 * Refused with `not_ungroupable` whenever the group contributes anything
 * other than a translation, because dropping it would change the render:
 * any animated transform field or opacity, rotation/skew != 0, scale != 1,
 * anchor != 0, opacity != 1, non-empty filters or effects, a mask, a clip
 * window, a non-normal blend mode, or `visible: false`.
 *
 * @returns Ids of the former children, bottom to top.
 * @throws CommandError `not_found`, `invalid` (not a group) or `not_ungroupable`.
 */
export function ungroup(store: DocumentStore, groupId: string): string[] {
	const doc = store.get();
	const location = requireNode(doc, groupId);
	const group = location.node;
	if (group.type !== 'group') fail('invalid', `node "${groupId}" is not a group`);
	const t = group.transform;
	const refuse = (why: string): never => fail('not_ungroupable', `group "${groupId}" cannot be ungrouped: ${why}`);
	const { x, y } = t;
	if (typeof x !== 'number' || typeof y !== 'number') refuse('animated position');
	for (const [key, expected] of [
		['scaleX', 1],
		['scaleY', 1],
		['rotation', 0],
		['skewX', 0],
		['skewY', 0],
		['anchorX', 0],
		['anchorY', 0]
	] as const) {
		if (t[key] !== expected) refuse(`${key} is not ${expected}`);
	}
	if (group.opacity !== 1) refuse('opacity is not 1');
	if (group.filters !== undefined && group.filters.length > 0) refuse('it has filters');
	if (group.effects !== undefined && group.effects.length > 0) refuse('it has effects');
	if (group.mask !== undefined) refuse('it has a mask');
	if (group.clip !== undefined) refuse('it has a clip window');
	if (group.blendMode !== undefined && group.blendMode !== 'normal') refuse('it has a blend mode');
	if (!group.visible) refuse('it is hidden');
	const dx = x as number;
	const dy = y as number;
	const children = group.children.map((child) => {
		const clean = withoutMasks(child, (targetId) => targetId !== groupId);
		if (dx === 0 && dy === 0) return clean;
		return {
			...clean,
			transform: { ...clean.transform, x: offset(clean.transform.x, dx), y: offset(clean.transform.y, dy) }
		} as Node;
	});
	store.transact('ungroup', (draft) => {
		const root = draftDoc(draft);
		parentChildrenAt(root, location).splice(location.index, 1, ...children);
		sweepMasks(root, [location.sceneIndex]);
	});
	return children.map((child) => child.id);
}

// ---------------------------------------------------------------------------
// Keyframes

function supports(node: Node, property: AnimatableProperty): boolean {
	if (property.startsWith('transform.') || property === 'opacity') return true;
	if (property === 'rotX' || property === 'rotY' || property === 'rotZ') return node.type === 'model3d';
	if (property === 'volume') return node.type === 'video' || node.type === 'audio';
	return false;
}

const TRANSFORM_KEYS: ReadonlySet<string> = new Set(['x', 'y', 'scaleX', 'scaleY', 'rotation', 'skewX', 'skewY']);

/** Owner object and key of an animatable property, e.g. `node.transform` + `"x"`. */
function propertySlot(node: Node, property: AnimatableProperty): [AnyRecord, string] {
	if (property.startsWith('transform.')) return [node.transform as unknown as AnyRecord, property.slice('transform.'.length)];
	return [node as unknown as AnyRecord, property];
}

function requireProperty(store: DocumentStore, nodeId: string, property: AnimatableProperty): NodeLocation {
	const location = requireNode(store.get(), nodeId);
	const valid =
		supports(location.node, property) &&
		(!property.startsWith('transform.') || TRANSFORM_KEYS.has(property.slice('transform.'.length)));
	if (!valid) fail('invalid', `node "${nodeId}" (${location.node.type}) has no animatable "${property}"`);
	return location;
}

/**
 * Set a keyframe of a numeric property at scene-local time `atMs`.
 * Label `set-keyframe`, target `"<nodeId>:<property>"` (rapid edits coalesce).
 *
 * - A static value becomes `{ keyframes: [{ atMs, value, easing }] }` (the old static value is dropped).
 * - An existing keyframe at the same `atMs` is replaced; when `easing` is omitted
 *   the replaced keyframe keeps its easing.
 * - Otherwise the keyframe is inserted so keyframes stay sorted by `atMs`.
 * `easing` is stored only when given (absent means linear).
 *
 * @param atMs Integer >= 0, ms from scene start.
 * @param value Finite number in the property's own unit (px, degrees, 0..1 opacity, volume gain).
 * @throws CommandError `not_found`, or `invalid` (property not on that node type, bad time or value).
 */
export function setKeyframe(
	store: DocumentStore,
	nodeId: string,
	property: AnimatableProperty,
	atMs: number,
	value: number,
	easing?: Easing
): void {
	const location = requireProperty(store, nodeId, property);
	if (!Number.isInteger(atMs) || atMs < 0) fail('invalid', `keyframe time ${atMs} must be an integer >= 0`);
	if (!Number.isFinite(value)) fail('invalid', `keyframe value ${value} must be a finite number`);
	if (property === 'opacity' && (value < 0 || value > 1)) fail('invalid', `opacity keyframe value ${value} must be between 0 and 1`);
	if (property === 'volume' && (value < 0 || value > 4)) fail('invalid', `volume keyframe value ${value} must be between 0 and 4`);
	if (easing !== undefined) {
		const parsed = easingSchema.safeParse(easing);
		if (!parsed.success) fail('invalid', `keyframe easing: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
		if (typeof easing === 'object' && easing !== null && Object.keys(easing).some((key) => key !== 'cubicBezier')) {
			fail('invalid', 'keyframe easing object may only contain "cubicBezier"');
		}
	}
	const ownEasing = easing === undefined ? undefined : cloneJson(easing);
	store.transact(
		'set-keyframe',
		(draft) => {
			const [owner, key] = propertySlot(getAt(draft, location.path) as Node, property);
			const current = owner[key] as Animatable<number>;
			const frame: Keyframe<number> = ownEasing === undefined ? { atMs, value } : { atMs, value, easing: ownEasing };
			if (typeof current === 'number') {
				owner[key] = { keyframes: [frame] };
				return;
			}
			const frames = current.keyframes;
			const same = frames.findIndex((item) => item.atMs === atMs);
			if (same >= 0) {
				const previous = frames[same]!;
				if (ownEasing === undefined && previous.easing !== undefined) frame.easing = previous.easing;
				frames[same] = frame;
				return;
			}
			const after = frames.findIndex((item) => item.atMs > atMs);
			frames.splice(after < 0 ? frames.length : after, 0, frame);
		},
		{ target: `${nodeId}:${property}` }
	);
}

/**
 * Remove the keyframe at `atMs`. When no keyframe or exactly one remains,
 * the property collapses to a static value: the remaining keyframe's value,
 * or the removed keyframe's value when none remains. Label `remove-keyframe`,
 * target `"<nodeId>:<property>"`.
 * @throws CommandError `not_found` (node missing, property static, or no keyframe at `atMs`)
 * or `invalid` (property not on that node type).
 */
export function removeKeyframe(store: DocumentStore, nodeId: string, property: AnimatableProperty, atMs: number): void {
	const location = requireProperty(store, nodeId, property);
	const [owner, key] = propertySlot(location.node, property);
	const current = owner[key] as Animatable<number>;
	const index = typeof current === 'number' ? -1 : current.keyframes.findIndex((item) => item.atMs === atMs);
	if (typeof current === 'number' || index < 0) fail('not_found', `"${property}" of node "${nodeId}" has no keyframe at ${atMs} ms`);
	const frames = current.keyframes;
	const remaining = frames.filter((_item, i) => i !== index);
	store.transact(
		'remove-keyframe',
		(draft) => {
			const [draftOwner] = propertySlot(getAt(draft, location.path) as Node, property);
			if (remaining.length <= 1) draftOwner[key] = (remaining[0] ?? frames[index]!).value;
			else (draftOwner[key] as { keyframes: Keyframe<number>[] }).keyframes.splice(index, 1);
		},
		{ target: `${nodeId}:${property}` }
	);
}

// ---------------------------------------------------------------------------
// Filters (CF-205)

/** Validate a filter list (schema of `NodeBase.filters`); `invalid` with the first issue otherwise. Returns a deep copy. */
function checkFilters(filters: unknown): Filter[] {
	if (!Array.isArray(filters)) fail('invalid', 'filters must be an array');
	if (filters.length > MAX_FILTERS) fail('invalid', `a node has at most ${MAX_FILTERS} filters, got ${filters.length}`);
	for (const [index, filter] of filters.entries()) {
		const result = filterSchema.safeParse(filter);
		if (!result.success) {
			const issue = result.error.issues[0]!;
			const where = issue.path.length > 0 ? `.${issue.path.join('.')}` : '';
			fail('invalid', `filter ${index}${where}: ${issue.message}`);
		}
	}
	return cloneJson(filters as Filter[]);
}

/** `target` makes consecutive edits coalesce (slider drags); discrete edits pass `undefined`. */
function writeFilters(store: DocumentStore, location: NodeLocation, filters: Filter[], label: string, target: string | undefined): void {
	store.transact(
		label,
		(draft) => {
			const node = getAt(draft, location.path) as AnyRecord;
			if (filters.length === 0) delete node['filters'];
			else node['filters'] = filters;
		},
		{ target }
	);
}

function currentFilters(location: NodeLocation): Filter[] {
	return [...(location.node.filters ?? [])];
}

function checkFilterIndex(filters: readonly Filter[], index: number, nodeId: string): void {
	if (!Number.isInteger(index) || index < 0 || index >= filters.length) {
		fail('not_found', `node "${nodeId}" has no filter at index ${index} (it has ${filters.length})`);
	}
}

/**
 * Replace the filter list of a node (`[]` removes the `filters` key). Every
 * filter is validated against the schema (ranges in `Filter`, at most
 * `MAX_FILTERS`). Label `set-filters`, target the node id, so repeated
 * edits of one node in quick succession coalesce.
 * @throws CommandError `not_found` or `invalid`.
 */
export function setFilters(store: DocumentStore, nodeId: string, filters: readonly Filter[]): void {
	const location = requireNode(store.get(), nodeId);
	writeFilters(store, location, checkFilters(filters), 'set-filters', nodeId);
}

/**
 * Insert a filter at `index` (`0..length`; default appends, i.e. applied
 * last). Label `add-filter`, no target: every call is its own undo entry.
 * @returns The index of the new filter.
 * @throws CommandError `not_found`, or `invalid` (bad filter, bad index, more than `MAX_FILTERS`).
 */
export function addFilter(store: DocumentStore, nodeId: string, filter: Filter, index?: number): number {
	const location = requireNode(store.get(), nodeId);
	const filters = currentFilters(location);
	const at = index ?? filters.length;
	checkIndex(at, filters.length, 'filter index');
	filters.splice(at, 0, filter);
	writeFilters(store, location, checkFilters(filters), 'add-filter', undefined);
	return at;
}

/**
 * Merge `patch` into the filter at `index` (`undefined` removes an optional
 * field, e.g. `{ hue: undefined }`). The filter keeps its `type`: a patch
 * naming another type is refused (replace the list with {@link setFilters}).
 * Label `update-filter`, target `"<nodeId>:filters.<index>"`, so dragging a
 * slider coalesces into one undo step.
 * @throws CommandError `not_found` (node or index) or `invalid` (type change, out-of-range value).
 */
export function updateFilter(store: DocumentStore, nodeId: string, index: number, patch: Record<string, unknown>): void {
	const location = requireNode(store.get(), nodeId);
	const filters = currentFilters(location);
	checkFilterIndex(filters, index, nodeId);
	const current = filters[index]! as unknown as AnyRecord;
	if ('type' in patch && patch['type'] !== current['type']) fail('invalid', `filter ${index} is "${String(current['type'])}"; its type cannot change`);
	const merged: AnyRecord = { ...current };
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) delete merged[key];
		else merged[key] = value;
	}
	filters[index] = merged as unknown as Filter;
	writeFilters(store, location, checkFilters(filters), 'update-filter', `${nodeId}:filters.${index}`);
}

/**
 * Remove the filter at `index`; removing the last one removes the `filters`
 * key. Label `remove-filter`, no target: every call is its own undo entry.
 * @throws CommandError `not_found` (node or index).
 */
export function removeFilter(store: DocumentStore, nodeId: string, index: number): void {
	const location = requireNode(store.get(), nodeId);
	const filters = currentFilters(location);
	checkFilterIndex(filters, index, nodeId);
	filters.splice(index, 1);
	writeFilters(store, location, cloneJson(filters), 'remove-filter', undefined);
}

// ---------------------------------------------------------------------------
// Effects (CF-307)

/**
 * Validate an effect list (at most `MAX_EFFECTS`); `invalid` with the first
 * issue otherwise. Returns a deep copy. Every effect is checked with
 * {@link effectIssues} except those `kept` says the edit leaves as they
 * were: `parseDocument` accepts effects the editing commands refuse (an
 * amount outside the preset's range, a preset its phase does not draw), and
 * one such loaded effect must not block adding, editing or reordering the
 * others. `kept(effect, index)` may also return a set of issue paths to
 * ignore (the fields of an edited effect its patch did not touch).
 */
function checkEffects(effects: unknown, kept: (effect: unknown, index: number) => boolean | ReadonlySet<string> = () => false): EffectRef[] {
	if (!Array.isArray(effects)) fail('invalid', 'effects must be an array');
	if (effects.length > MAX_EFFECTS) fail('invalid', `a node has at most ${MAX_EFFECTS} effects, got ${effects.length}`);
	for (const [index, effect] of effects.entries()) {
		const keep = kept(effect, index);
		if (keep === true) continue;
		const issue = effectIssues(effect).find((candidate) => keep === false || !keep.has(candidate.path));
		if (issue) fail('invalid', `effect ${index}${issue.path === '' ? '' : `.${issue.path}`}: ${issue.message}`);
	}
	return cloneJson(effects as EffectRef[]);
}

/** Whether `effect` is the same (JSON-equal) as one of `existing`: an effect a list edit keeps as loaded. */
function isExistingEffect(existing: readonly EffectRef[]): (effect: unknown) => boolean {
	const known = new Set(existing.map((effect) => JSON.stringify(effect)));
	return (effect) => known.has(JSON.stringify(effect));
}

function writeEffects(store: DocumentStore, location: NodeLocation, effects: EffectRef[], label: string, target: string | undefined): void {
	store.transact(
		label,
		(draft) => {
			const node = getAt(draft, location.path) as AnyRecord;
			if (effects.length === 0) delete node['effects'];
			else node['effects'] = effects;
		},
		{ target }
	);
}

function checkEffectIndex(effects: readonly EffectRef[], index: number, nodeId: string): void {
	if (!Number.isInteger(index) || index < 0 || index >= effects.length) {
		fail('not_found', `node "${nodeId}" has no effect at index ${index} (it has ${effects.length})`);
	}
}

/**
 * Replace the preset effects of a node (`[]` removes the key; the order is
 * the order `evalEffects` combines them in). Every new or changed effect is
 * checked with `effectIssues` (a preset its phase draws, whole ms up to
 * `MAX_EFFECT_MS`, the preset's amount range); an effect equal to one the
 * node already has is kept as loaded (a reorder never fails on an older,
 * leniently parsed effect). At most `MAX_EFFECTS`. Label `set-effects`,
 * target the node id, so a quick series of reorders coalesces.
 * @throws CommandError `not_found` or `invalid`.
 */
export function setEffects(store: DocumentStore, nodeId: string, effects: readonly EffectRef[]): void {
	const location = requireNode(store.get(), nodeId);
	writeEffects(store, location, checkEffects(effects, isExistingEffect(location.node.effects ?? [])), 'set-effects', `${nodeId}:effects`);
}

/**
 * Insert an effect at `index` (`0..length`; default appends). Only the new
 * effect is checked with `effectIssues`. Label `add-effect`, no target:
 * every call is its own undo entry.
 * @returns The index of the new effect.
 * @throws CommandError `not_found` or `invalid` (bad effect or index, more than `MAX_EFFECTS`).
 */
export function addEffect(store: DocumentStore, nodeId: string, effect: EffectRef, index?: number): number {
	const location = requireNode(store.get(), nodeId);
	const effects = [...(location.node.effects ?? [])];
	const at = index ?? effects.length;
	checkIndex(at, effects.length, 'effect index');
	effects.splice(at, 0, effect);
	writeEffects(store, location, checkEffects(effects, (_, i) => i !== at), 'add-effect', undefined);
	return at;
}

/**
 * Merge `patch` into the effect at `index` (`undefined` removes an optional
 * field: the default applies again). The patched fields are checked with
 * `effectIssues`; changing the phase or preset is allowed and rechecks the
 * pair and the amount. Other effects of the node are not checked. Label `update-effect`, target
 * `"<nodeId>:effects.<index>.<patch keys, sorted, comma-joined>"`, so typing
 * or stepping one field coalesces and editing another field is its own step.
 * @throws CommandError `not_found` (node or index) or `invalid`.
 */
export function updateEffect(store: DocumentStore, nodeId: string, index: number, patch: Partial<Record<keyof EffectRef, unknown>>): void {
	const location = requireNode(store.get(), nodeId);
	const effects = [...(location.node.effects ?? [])];
	checkEffectIndex(effects, index, nodeId);
	const merged: AnyRecord = { ...(effects[index] as unknown as AnyRecord) };
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) delete merged[key];
		else merged[key] = value;
	}
	effects[index] = merged as unknown as EffectRef;
	// The patched fields are checked; a field the patch leaves alone is not (a leniently loaded
	// amount stays editable around). A new phase or preset rechecks the pair and the amount.
	const touched = new Set(Object.keys(patch));
	if (touched.has('phase') || touched.has('preset')) touched.add('preset').add('amount');
	const untouched = new Set(['phase', 'preset', 'durationMs', 'delayMs', 'amount'].filter((key) => !touched.has(key)));
	writeEffects(store, location, checkEffects(effects, (_, i) => (i === index ? untouched : true)), 'update-effect', `${nodeId}:effects.${index}.${Object.keys(patch).sort().join(',')}`);
}

/**
 * Remove the effect at `index`; removing the last one removes the `effects`
 * key. Label `remove-effect`, no target.
 * @throws CommandError `not_found` (node or index).
 */
export function removeEffect(store: DocumentStore, nodeId: string, index: number): void {
	const location = requireNode(store.get(), nodeId);
	const effects = [...(location.node.effects ?? [])];
	checkEffectIndex(effects, index, nodeId);
	effects.splice(index, 1);
	writeEffects(store, location, cloneJson(effects), 'remove-effect', undefined);
}

// ---------------------------------------------------------------------------
// Masks (CF-205, RF-09)

/**
 * Why `nodeId` cannot be masked by `targetId` (see `NodeMask` for the rules):
 * - `node-not-found` / `target-not-found`: no such node;
 * - `other-scene`: the target is in another scene;
 * - `self`: the node would mask itself;
 * - `ancestor` / `descendant`: the target is an ancestor group / a descendant of the node;
 * - `target-type`: the target is not a `shape` or `path` node;
 * - `target-masked`: the target has a mask of its own (masks never chain);
 * - `node-is-mask`: the node is already another node's mask target (it is not drawn, so masking it would do nothing).
 */
export type MaskBlocker =
	| 'node-not-found'
	| 'target-not-found'
	| 'other-scene'
	| 'self'
	| 'ancestor'
	| 'descendant'
	| 'target-type'
	| 'target-masked'
	| 'node-is-mask';

/** Ids of the nodes (any scene) whose mask targets `targetId`, in paint order. */
export function nodesMaskedBy(doc: CFDocument, targetId: string): string[] {
	const ids: string[] = [];
	for (const { node } of iterateNodes(doc)) if (node.mask?.nodeId === targetId) ids.push(node.id);
	return ids;
}

/**
 * Whether `nodeId` may get `mask: { nodeId: targetId }` in `doc`: `null`
 * when it may, otherwise the first rule it breaks ({@link MaskBlocker}).
 * Locks are not checked (the commands edit locked nodes like `setNodeProps`;
 * selection commands skip them).
 */
export function maskBlocker(doc: CFDocument, nodeId: string, targetId: string): MaskBlocker | null {
	const node = findNode(doc, nodeId);
	if (!node) return 'node-not-found';
	const target = findNode(doc, targetId);
	if (!target) return 'target-not-found';
	if (node.sceneIndex !== target.sceneIndex) return 'other-scene';
	if (nodeId === targetId) return 'self';
	if (node.groupPath.includes(targetId)) return 'ancestor';
	if (target.groupPath.includes(nodeId)) return 'descendant';
	if (target.node.type !== 'shape' && target.node.type !== 'path') return 'target-type';
	if (target.node.mask !== undefined) return 'target-masked';
	if (nodesMaskedBy(doc, nodeId).length > 0) return 'node-is-mask';
	return null;
}

/**
 * {@link maskBlocker} for many nodes and one target in a single walk of the
 * document (`maskBlocker` walks it up to three times per node): the result
 * maps each of `nodeIds` to what `maskBlocker(doc, id, targetId)` returns.
 */
export function maskBlockers(doc: CFDocument, nodeIds: readonly string[], targetId: string): Map<string, MaskBlocker | null> {
	const wanted = new Set(nodeIds);
	const found = new Map<string, NodeLocation>();
	const maskTargets = new Set<string>();
	let target: NodeLocation | undefined;
	for (const location of iterateNodes(doc)) {
		const { node } = location;
		if (node.mask !== undefined) maskTargets.add(node.mask.nodeId);
		if (node.id === targetId && target === undefined) target = location;
		if (wanted.has(node.id) && !found.has(node.id)) found.set(node.id, location);
	}
	const out = new Map<string, MaskBlocker | null>();
	for (const nodeId of wanted) {
		const node = found.get(nodeId);
		let blocker: MaskBlocker | null = null;
		if (!node) blocker = 'node-not-found';
		else if (!target) blocker = 'target-not-found';
		else if (node.sceneIndex !== target.sceneIndex) blocker = 'other-scene';
		else if (nodeId === targetId) blocker = 'self';
		else if (node.groupPath.includes(targetId)) blocker = 'ancestor';
		else if (target.groupPath.includes(nodeId)) blocker = 'descendant';
		else if (target.node.type !== 'shape' && target.node.type !== 'path') blocker = 'target-type';
		else if (target.node.mask !== undefined) blocker = 'target-masked';
		else if (maskTargets.has(nodeId)) blocker = 'node-is-mask';
		out.set(nodeId, blocker);
	}
	return out;
}

const MASK_BLOCKER_TEXT: Readonly<Record<MaskBlocker, string>> = {
	'node-not-found': 'not found',
	'target-not-found': 'the mask target does not exist',
	'other-scene': 'the mask target is in another scene',
	self: 'a node cannot mask itself',
	ancestor: 'the mask target is one of its groups',
	descendant: 'the mask target is inside it',
	'target-type': 'the mask target must be a shape or path node',
	'target-masked': 'the mask target has a mask of its own',
	'node-is-mask': 'it is the mask target of another node'
};

/** Validate the shape of a `mask` patch before document-level mask rules run. */
function checkMaskShape(existing: unknown, patch: unknown): string {
	if (!isPlainObject(patch)) fail('invalid', 'node "mask" must be an object { nodeId, inverse? }');
	const merged: AnyRecord = isPlainObject(existing) ? { ...existing } : {};
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) delete merged[key];
		else merged[key] = value;
	}
	const targetId = merged['nodeId'];
	if (typeof targetId !== 'string') fail('invalid', 'mask "nodeId" must be a string');
	if (merged['inverse'] !== undefined && typeof merged['inverse'] !== 'boolean') fail('invalid', 'mask "inverse" must be a boolean');
	return targetId;
}

/** Validate a `mask` patch of {@link setNodeProps}: the merged mask must be `{ nodeId, inverse? }` passing {@link maskBlocker}. */
function checkMaskPatch(doc: CFDocument, id: string, existing: unknown, patch: unknown): void {
	const targetId = checkMaskShape(existing, patch);
	const blocker = maskBlocker(doc, id, targetId);
	if (blocker === 'target-not-found') fail('not_found', `mask target "${targetId}" not found`);
	if (blocker !== null) fail('invalid', `node "${id}" cannot be masked by "${targetId}": ${MASK_BLOCKER_TEXT[blocker]}`);
}

/** Validate post-batch masks across all edited nodes so cycles, chains and stale targets cannot pass. */
function checkBatchMasks(
	doc: CFDocument,
	results: ReadonlyMap<string, { location: NodeLocation; value: AnyRecord }>,
	index: ReadonlyMap<string, NodeLocation> | null
): void {
	let hasAnyMask = false;
	const touchedScenes = new Set<number>();
	for (const { location, value } of results.values()) {
		if (value['mask'] !== undefined) {
			hasAnyMask = true;
			touchedScenes.add(location.sceneIndex);
		}
	}
	if (!hasAnyMask) return;
	const maskTargets = new Set<string>();
	for (const loc of iterateNodes(doc)) {
		if (!touchedScenes.has(loc.sceneIndex)) continue;
		const effective = results.get(loc.node.id)?.value ?? (loc.node as unknown as AnyRecord);
		if (isPlainObject(effective['mask']) && typeof effective['mask']['nodeId'] === 'string') {
			maskTargets.add(effective['mask']['nodeId']);
		}
	}
	for (const [id, { location, value }] of results) {
		const mask = value['mask'];
		if (mask === undefined) continue;
		const targetId = (mask as { nodeId: string }).nodeId;
		const targetLoc = index ? index.get(targetId) : findNode(doc, targetId);
		if (!targetLoc) fail('not_found', `mask target "${targetId}" not found`);
		const targetValue = results.get(targetId)?.value ?? (targetLoc.node as unknown as AnyRecord);
		let blocker: MaskBlocker | null = null;
		if (location.sceneIndex !== targetLoc.sceneIndex) blocker = 'other-scene';
		else if (id === targetId) blocker = 'self';
		else if (location.groupPath.includes(targetId)) blocker = 'ancestor';
		else if (targetLoc.groupPath.includes(id)) blocker = 'descendant';
		else if (targetLoc.node.type !== 'shape' && targetLoc.node.type !== 'path') blocker = 'target-type';
		else if (targetValue['mask'] !== undefined) blocker = 'target-masked';
		else if (maskTargets.has(id)) blocker = 'node-is-mask';
		if (blocker !== null) fail('invalid', `node "${id}" cannot be masked by "${targetId}": ${MASK_BLOCKER_TEXT[blocker]}`);
	}
}

function asIdList(ids: string | readonly string[]): string[] {
	return [...new Set(typeof ids === 'string' ? [ids] : ids)];
}

/**
 * Mask every node of `nodeIds` with the shape or path `targetId`
 * (`mask: { nodeId: targetId }`, plus `inverse: true` when asked; an
 * existing mask is replaced). All in one transaction; label
 * `options.label ?? "set-mask"`. Each node is checked with
 * {@link maskBlocker} first; one failure refuses the whole command.
 * @throws CommandError `not_found` (a node or the target is missing),
 * `invalid` (any other {@link MaskBlocker}, or an empty list).
 */
export function setMask(
	store: DocumentStore,
	nodeIds: string | readonly string[],
	targetId: string,
	options: { inverse?: boolean; label?: string } = {}
): void {
	const doc = store.get();
	const ids = asIdList(nodeIds);
	if (ids.length === 0) fail('invalid', 'setMask needs at least one node');
	const locations: NodeLocation[] = [];
	for (const id of ids) {
		const blocker = maskBlocker(doc, id, targetId);
		if (blocker === 'node-not-found') fail('not_found', `node "${id}" not found`);
		if (blocker === 'target-not-found') fail('not_found', `mask target "${targetId}" not found`);
		if (blocker !== null) fail('invalid', `node "${id}" cannot be masked by "${targetId}": ${MASK_BLOCKER_TEXT[blocker]}`);
		locations.push(findNode(doc, id)!);
	}
	const mask = options.inverse === true ? { nodeId: targetId, inverse: true } : { nodeId: targetId };
	store.transact(options.label ?? 'set-mask', (draft) => {
		for (const location of locations) (getAt(draft, location.path) as AnyRecord)['mask'] = { ...mask };
	});
}

/**
 * Remove the mask of every node of `nodeIds` (nodes without one are left
 * alone). One transaction; label `options.label ?? "clear-mask"`.
 * @throws CommandError `not_found` when any id is missing (nothing changes).
 */
export function clearMask(store: DocumentStore, nodeIds: string | readonly string[], options: { label?: string } = {}): void {
	const doc = store.get();
	const locations = asIdList(nodeIds).map((id) => requireNode(doc, id));
	store.transact(options.label ?? 'clear-mask', (draft) => {
		for (const location of locations) {
			const node = getAt(draft, location.path) as AnyRecord;
			if ('mask' in node) delete node['mask'];
		}
	});
}

// ---------------------------------------------------------------------------
// SVG import and recolour (CF-206)

/** Most entries a node's `recolor` map may have. */
export const MAX_SVG_RECOLOR_ENTRIES = 256;

/**
 * Add an imported SVG (`importSvg`) to the document: its asset (when the
 * document does not hold it yet) and its node, inserted like
 * {@link addNode}, in one transaction labelled `import-svg`, so one undo
 * removes both. An asset already present under the same id is reused when
 * it is the same content (equal `sha256`, or equal `src` when either has no
 * hash); otherwise the import is refused.
 *
 * @param index Position in the parent's children (default on top).
 * @returns The node id.
 * @throws CommandError `not_found` (scene, layer, group) or `invalid` (not an
 * svg asset and node, `node.assetId` differs from `asset.id`, asset id used
 * by other content, node id in use, bad index).
 */
export function addImportedSvg(
	store: DocumentStore,
	parent: NodeParent,
	imported: { readonly asset: AssetRef; readonly node: SvgNode },
	index?: number
): string {
	const { asset, node } = imported;
	if (asset.kind !== 'svg' || node.type !== 'svg') fail('invalid', 'addImportedSvg needs an svg asset and an svg node');
	if (node.assetId !== asset.id) fail('invalid', `node asset "${node.assetId}" is not the imported asset "${asset.id}"`);
	if (typeof asset.src !== 'string' || asset.src.length === 0) fail('invalid', 'the imported asset has no src');
	const doc = store.get();
	const existing = Object.hasOwn(doc.assets, asset.id) ? doc.assets[asset.id] : undefined;
	if (existing !== undefined) {
		const same =
			existing.kind === 'svg' &&
			(existing.sha256 !== undefined && asset.sha256 !== undefined ? existing.sha256 === asset.sha256 : existing.src === asset.src);
		if (!same) fail('invalid', `asset id "${asset.id}" is already used by other content`);
	}
	const target = resolveParent(doc, parent);
	const at = index ?? target.children.length;
	checkIndex(at, target.children.length, 'node index');
	claimNodes(collectIds(doc), [node], target.childDepth);
	const value = cloneJson(node) as SvgNode;
	if (value.recolor !== undefined) {
		const recolor = checkRecolor(value.recolor);
		if (Object.keys(recolor).length === 0) delete value.recolor;
		else value.recolor = recolor;
	}
	checkIssues(nodeIssues(value), 'svg node');
	const assetValue = cloneJson(asset);
	store.transact('import-svg', (draft) => {
		const root = draftDoc(draft);
		if (existing === undefined) root.assets[asset.id] = assetValue;
		draftChildren(root, target).splice(at, 0, value);
	});
	return value.id;
}

function requireSvgNode(doc: CFDocument, nodeId: string): NodeLocation & { node: SvgNode } {
	const location = requireNode(doc, nodeId);
	if (location.node.type !== 'svg') fail('invalid', `node "${nodeId}" is not an svg node`);
	return location as NodeLocation & { node: SvgNode };
}

/** Normalised recolour map, or `invalid` for a colour that does not parse or too many entries. */
function checkRecolor(map: unknown): Record<string, string> {
	if (!isPlainObject(map)) fail('invalid', 'recolor must be an object of colour to colour');
	for (const [from, to] of Object.entries(map)) {
		if (normalizeSvgColor(from) === null) fail('invalid', `recolor key "${from}" is not a colour`);
		if (typeof to !== 'string' || normalizeSvgColor(to) === null) fail('invalid', `recolor value for "${from}" is not a colour`);
	}
	const normalized = normalizeRecolorMap(map as Record<string, string>);
	if (Object.keys(normalized).length > MAX_SVG_RECOLOR_ENTRIES) fail('invalid', `recolor has more than ${MAX_SVG_RECOLOR_ENTRIES} entries`);
	return normalized;
}

function writeRecolor(store: DocumentStore, location: NodeLocation, recolor: Record<string, string>, label: string, target: string | undefined): void {
	store.transact(
		label,
		(draft) => {
			const node = getAt(draft, location.path) as AnyRecord;
			if (Object.keys(recolor).length === 0) delete node['recolor'];
			else node['recolor'] = recolor;
		},
		{ target }
	);
}

/**
 * Replace the recolour map of an svg node (`undefined` or `{}` removes it:
 * "reset"). Keys and values may be any CSS colour `normalizeSvgColor`
 * reads; they are stored normalised (`#rrggbb` / `#rrggbbaa`, keys sorted,
 * identity entries dropped). Keys are the colours `listSvgColors` reports;
 * see `recolorSvg` for how alpha is kept. Label `set-svg-recolor`, no
 * target: every call is its own undo entry.
 * @throws CommandError `not_found`, or `invalid` (not an svg node, a value
 * that is not a colour, more than {@link MAX_SVG_RECOLOR_ENTRIES} entries).
 */
export function setSvgRecolor(store: DocumentStore, nodeId: string, recolor: Readonly<Record<string, string>> | undefined): void {
	const location = requireSvgNode(store.get(), nodeId);
	writeRecolor(store, location, checkRecolor(recolor ?? {}), 'set-svg-recolor', undefined);
}

/**
 * Recolour one colour of an svg node: `from` (a colour as `listSvgColors`
 * reports it) becomes `to`; `to` equal to `from` or `null` removes the
 * entry. Both are normalised like {@link setSvgRecolor}. Label
 * `svg-recolor`, target `"<nodeId>:recolor:<from>"`, so dragging a colour
 * picker over one swatch coalesces into one undo step, while another swatch
 * (or another node) starts a new one.
 * @throws CommandError `not_found`, or `invalid` (not an svg node, not a colour, too many entries).
 */
export function setSvgColor(store: DocumentStore, nodeId: string, from: string, to: string | null): void {
	const location = requireSvgNode(store.get(), nodeId);
	const key = normalizeSvgColor(from);
	if (key === null) fail('invalid', `"${from}" is not a colour`);
	const value = to === null ? key : normalizeSvgColor(to);
	if (value === null) fail('invalid', `"${String(to)}" is not a colour`);
	const next: Record<string, string> = { ...(location.node.recolor ?? {}) };
	delete next[key];
	if (value !== key) next[key] = value;
	writeRecolor(store, location, checkRecolor(next), 'svg-recolor', `${nodeId}:recolor:${key}`);
}

// ---------------------------------------------------------------------------
// Panels and inspector (CF-208)

/** One node edit of {@link setNodesProps}. */
export interface NodePropsEdit {
	/** Node id. */
	readonly id: string;
	/** Merged into the node like {@link setNodeProps} (top-level keys assigned, plain objects merged one level, `undefined` removes). */
	readonly patch: Readonly<Record<string, unknown>>;
}

/**
 * Keep an edited node's colour variable bindings (`colorVars`, CF-209) within
 * the rules `parseDocument` checks, for {@link setNodeProps} and
 * {@link setNodesProps}. `value` is the node after the merge. A patch that
 * sets `colorVars` is validated: only shapes, paths (`fill`, `stroke`) and
 * texts (`fill`) bind, every name must be a declared colour variable with a
 * valid default, and a `stroke` binding needs a stroke (`invalid` otherwise).
 * A patch that removes the stroke of a node whose stroke is bound drops that
 * binding instead (the inspector's Stroke checkbox on a mixed selection), so
 * the edit never leaves a document `parseDocument` rejects. Returns `value`
 * itself when nothing is dropped.
 */
function settleColorVars(doc: CFDocument, value: AnyRecord, patch: Readonly<Record<string, unknown>>, id: string): AnyRecord {
	const vars = value['colorVars'];
	if (vars === undefined) return value;
	if (!isPlainObject(vars)) fail('invalid', `node "${id}": "colorVars" must be an object`);
	const slots = value['type'] === 'shape' || value['type'] === 'path' ? ['fill', 'stroke'] : value['type'] === 'text' ? ['fill'] : [];
	if ('colorVars' in patch) {
		for (const [slot, name] of Object.entries(vars)) {
			if (name === undefined) continue;
			if (!slots.includes(slot)) fail('invalid', `node "${id}" has no "${slot}" colour slot to bind`);
			const def = typeof name === 'string' && Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
			if (!def) fail('invalid', `node "${id}": unknown variable ${JSON.stringify(name)} in colorVars.${slot}`);
			if (def.type !== 'color') fail('invalid', `node "${id}": variable "${name as string}" is not a color variable`);
			if (!isColor(def.default)) fail('invalid', `node "${id}": color variable "${name as string}" needs a #rrggbb or #rrggbbaa default`);
			if (slot === 'stroke' && value['stroke'] === undefined) fail('invalid', `node "${id}": a stroke binding needs a stroke`);
		}
		return value;
	}
	if (vars['stroke'] === undefined || value['stroke'] !== undefined) return value;
	const { stroke: _dropped, ...rest } = vars;
	const out: AnyRecord = { ...value, colorVars: rest };
	if (Object.values(rest).every((name) => name === undefined)) delete out['colorVars'];
	return out;
}

/** The node after a {@link setNodeProps}-style merge of `patch` (a plain copy; the input is untouched). */
function mergeNodePatch(node: AnyRecord, patch: Readonly<Record<string, unknown>>): AnyRecord {
	const out: AnyRecord = { ...node };
	for (const [key, value] of Object.entries(patch)) {
		if (key === 'id' || key === 'type') continue;
		const existing = out[key];
		if (value === undefined) delete out[key];
		else if (isPlainObject(value) && isPlainObject(existing)) out[key] = merged(existing, value);
		else out[key] = value;
	}
	return out;
}

/**
 * Edit several nodes in ONE transaction (the inspector's multi-selection
 * edits, CF-208). Each patch is checked like {@link setNodeProps} (`id`/`type`
 * unchanged, no `children`, required fields kept, `filters` and `mask`
 * validated), and then every resulting node is validated against the
 * document schema ({@link nodeIssues}: ranges, colours, paints, strokes, text
 * runs), so the command never writes a document `parseDocument` would reject
 * at the node level. Colour variable bindings are checked against
 * `doc.variables` and removing a bound stroke drops its binding, as in
 * {@link setNodeProps}. One failing edit refuses the whole command. Several
 * edits of the same id apply in order.
 *
 * Label `opts.label ?? "set-props"`; `opts.target` makes consecutive calls
 * with the same label and target coalesce (a colour-picker or slider drag is
 * one undo step); without a target every call is its own entry. An empty
 * list, or edits that change nothing, record nothing.
 * @throws CommandError `not_found` (a node, or a mask target) or `invalid`.
 */
export function setNodesProps(store: DocumentStore, edits: readonly NodePropsEdit[], opts: { label?: string; target?: string } = {}): void {
	const recipe = planNodesProps(store.get(), edits);
	if (recipe === null) return;
	store.transact(opts.label ?? 'set-props', recipe, opts.target === undefined ? {} : { target: opts.target });
}

/**
 * The checks and writes of {@link setNodesProps} without the transaction
 * (CF-306): validates `edits` against `doc` exactly like `setNodesProps`
 * (throwing the same `CommandError`s) and returns a recipe that writes the
 * changed keys, or `null` when the list is empty. Used for live edits inside a
 * store gesture (`gesture.update(planNodesProps(start, edits))`), where every
 * update rewrites the same node paths from the gesture's start document. The
 * recipe expects a document whose nodes sit at the same paths as in `doc`.
 * @throws CommandError `not_found` (a node, or a mask target) or `invalid`.
 */
export function planNodesProps(doc: CFDocument, edits: readonly NodePropsEdit[]): ((draft: CFDraft<CFDocument>) => void) | null {
	if (edits.length === 0) return null;
	const results = new Map<string, { location: NodeLocation; value: AnyRecord }>();
	// Many edits: index the nodes in one walk instead of one walk per edit (a timeline drag over
	// hundreds of nodes validates every update). The first node with an id wins, like findNode.
	let index: Map<string, NodeLocation> | null = null;
	if (edits.length > 4) {
		index = new Map();
		for (const location of iterateNodes(doc)) if (!index.has(location.node.id)) index.set(location.node.id, location);
	}
	for (const { id, patch } of edits) {
		const location = index ? (index.get(id) ?? fail('not_found', `node "${id}" not found`)) : requireNode(doc, id);
		const previous = results.get(id)?.value ?? (location.node as unknown as AnyRecord);
		for (const key of ['id', 'type'] as const) {
			if (key in patch && patch[key] !== previous[key]) fail('invalid', `node "${key}" cannot be changed`);
		}
		checkPatch(patch as AnyRecord, ['children'], REQUIRED_NODE_KEYS, 'node field');
		checkNodeFields(patch as AnyRecord);
		if (patch['filters'] !== undefined) checkFilters(patch['filters']);
		if (patch['mask'] !== undefined) checkMaskShape(previous['mask'], patch['mask']);
		const merged = settleColorVars(doc, mergeNodePatch(previous, patch), patch, id);
		checkProceduralPatch(previous, merged, patch, id);
		results.set(id, { location, value: merged });
	}
	checkBatchMasks(doc, results, index);
	for (const [id, { value }] of results) checkIssues(nodeIssues(value), `node "${id}"`);
	// Only changed keys are written (copied, so the caller's objects are never frozen); untouched
	// subtrees keep their identity and produce no patch.
	const writes = [...results.values()].map(({ location, value }) => {
		const original = location.node as unknown as AnyRecord;
		const set: [string, unknown][] = [];
		for (const [key, item] of Object.entries(value)) if (item !== original[key]) set.push([key, cloneJson(item)]);
		return { location, set, removed: Object.keys(original).filter((key) => !(key in value)) };
	});
	return (draft) => {
		for (const { location, set, removed } of writes) {
			const node = getAt(draft, location.path) as AnyRecord;
			for (const key of removed) delete node[key];
			for (const [key, item] of set) node[key] = cloneJson(item);
		}
	};
}

/**
 * Change the document's own fields: `title`, `width`, `height`, `fps`,
 * `background` (validated against the schema; other keys are refused).
 * Label `update-document`, target `document`, so typing a title coalesces.
 * @throws CommandError `invalid`.
 */
export function updateDocument(store: DocumentStore, patch: Partial<DocumentFields>): void {
	const clean = stripUndefined({ ...patch });
	checkIssues(documentFieldIssues(clean), 'document');
	store.transact(
		'update-document',
		(draft) => {
			assignShallow(draft as unknown as AnyRecord, clean);
		},
		{ target: 'document' }
	);
}

/**
 * Add an image asset and an image node showing it in ONE transaction
 * labelled `add-image`, so one undo removes both (the Elements panel's image
 * insert, CF-208). An asset already present under the same id is reused when
 * it is the same content (equal `sha256`, or equal `src` when either has no
 * hash); otherwise the insert is refused. The node is validated against the
 * schema.
 * @param index Position in the parent's children (default on top).
 * @returns The node id.
 * @throws CommandError `not_found` (scene, layer, group) or `invalid` (not an
 * image asset and node, `node.assetId` differs from `asset.id`, asset id used
 * by other content, node id in use, schema issues, bad index).
 */
export function addImage(store: DocumentStore, parent: NodeParent, image: { readonly asset: AssetRef; readonly node: ImageNode }, index?: number): string {
	const { asset, node } = image;
	if (asset.kind !== 'image' || node.type !== 'image') fail('invalid', 'addImage needs an image asset and an image node');
	return addMediaNode(store, parent, asset, node, 'add-image', index);
}

/**
 * Add a video asset and a video node playing it in ONE transaction labelled
 * `add-video` (the Elements panel's video insert, CF-303), with the asset
 * reuse and refusal rules of {@link addImage}.
 * @param index Position in the parent's children (default on top).
 * @returns The node id.
 * @throws CommandError `not_found` (scene, layer, group) or `invalid` (not a
 * video asset and node, `node.assetId` differs from `asset.id`, asset id used
 * by other content, node id in use, schema issues, bad index).
 */
export function addVideo(store: DocumentStore, parent: NodeParent, video: { readonly asset: AssetRef; readonly node: VideoNode }, index?: number): string {
	const { asset, node } = video;
	if (asset.kind !== 'video' || node.type !== 'video') fail('invalid', 'addVideo needs a video asset and a video node');
	return addMediaNode(store, parent, asset, node, 'add-video', index);
}

/**
 * Add an audio asset and an audio node playing it in ONE transaction
 * labelled `add-audio` (the Elements panel's audio insert, CF-304), with the
 * asset reuse and refusal rules of {@link addImage}. Audio nodes are never
 * drawn; they sound in their scene (core `resolveAudioSchedule`).
 * @param index Position in the parent's children (default on top).
 * @returns The node id.
 * @throws CommandError `not_found` (scene, layer, group) or `invalid` (not an
 * audio asset and node, `node.assetId` differs from `asset.id`, asset id used
 * by other content, node id in use, schema issues, bad index).
 */
export function addAudio(store: DocumentStore, parent: NodeParent, audio: { readonly asset: AssetRef; readonly node: AudioNode }, index?: number): string {
	const { asset, node } = audio;
	if (asset.kind !== 'audio' || node.type !== 'audio') fail('invalid', 'addAudio needs an audio asset and an audio node');
	return addMediaNode(store, parent, asset, node, 'add-audio', index);
}

/**
 * Add a 3D element (CF-308) in ONE transaction labelled `add-model3d`: a
 * primitive (`node.source.kind === 'primitive'`, no asset), or a model file
 * (`source.kind === 'asset'`) together with its `model3d` asset, with the
 * asset reuse and refusal rules of {@link addImage}.
 * @param index Position in the parent's children (default on top).
 * @returns The node id.
 * @throws CommandError `not_found` (scene, layer, group) or `invalid` (not a
 * model3d node, an asset source without its model3d asset or with another
 * asset id, an asset for a primitive, asset id used by other content, node id
 * in use, schema issues, bad index).
 */
export function addModel3d(store: DocumentStore, parent: NodeParent, model: { readonly asset?: AssetRef | undefined; readonly node: Model3dNode }, index?: number): string {
	const { asset, node } = model;
	if (node.type !== 'model3d') fail('invalid', 'addModel3d needs a model3d node');
	if (node.source.kind === 'primitive') {
		if (asset !== undefined) fail('invalid', 'a primitive 3D element takes no asset');
		const doc = store.get();
		const target = resolveParent(doc, parent);
		const at = index ?? target.children.length;
		checkIndex(at, target.children.length, 'node index');
		claimNodes(collectIds(doc), [node], target.childDepth);
		checkIssues(nodeIssues(node), 'model3d node');
		const value = cloneJson(node);
		store.transact('add-model3d', (draft) => {
			draftChildren(draftDoc(draft), target).splice(at, 0, value);
		});
		return value.id;
	}
	if (!asset || asset.kind !== 'model3d') fail('invalid', 'addModel3d needs a model3d asset for a model file');
	return addMediaNode(store, parent, asset as AssetRef, node, 'add-model3d', index);
}

function addMediaNode(
	store: DocumentStore,
	parent: NodeParent,
	asset: AssetRef,
	node: ImageNode | VideoNode | AudioNode | Model3dNode,
	label: 'add-image' | 'add-video' | 'add-audio' | 'add-model3d',
	index?: number
): string {
	const kind = asset.kind;
	const nodeAssetId = node.type === 'model3d' ? (node.source.kind === 'asset' ? node.source.assetId : undefined) : node.assetId;
	if (nodeAssetId !== asset.id) fail('invalid', `node asset "${String(nodeAssetId)}" is not the added asset "${asset.id}"`);
	if (typeof asset.src !== 'string' || asset.src.length === 0) fail('invalid', `the ${kind} asset has no src`);
	const doc = store.get();
	const existing = Object.hasOwn(doc.assets, asset.id) ? doc.assets[asset.id] : undefined;
	if (existing !== undefined) {
		const same =
			existing.kind === kind &&
			(existing.sha256 !== undefined && asset.sha256 !== undefined ? existing.sha256 === asset.sha256 : existing.src === asset.src);
		if (!same) fail('invalid', `asset id "${asset.id}" is already used by other content`);
	}
	const target = resolveParent(doc, parent);
	const at = index ?? target.children.length;
	checkIndex(at, target.children.length, 'node index');
	claimNodes(collectIds(doc), [node], target.childDepth);
	checkIssues(nodeIssues(node), `${kind} node`);
	const value = cloneJson(node);
	const assetValue = cloneJson(asset);
	store.transact(label, (draft) => {
		const root = draftDoc(draft);
		if (existing === undefined) root.assets[asset.id] = assetValue;
		draftChildren(root, target).splice(at, 0, value);
	});
	return value.id;
}

// ---------------------------------------------------------------------------
// Document audio tracks (CF-304)

function requireTrack(doc: CFDocument, trackId: string): number {
	const index = doc.audioTracks.findIndex((track) => track.id === trackId);
	if (index < 0) fail('not_found', `audio track "${trackId}" not found`);
	return index;
}

/**
 * Validate a document audio clip: schema fields (whole ms >= 0, `durationMs
 * >= 1`, `volume` 0..4, no other keys), an asset that exists and can sound
 * (`audio`, or `video` with `hasAudio: true`), and, when the asset duration
 * is known, `trimInMs + durationMs <= durationMs` of the asset.
 */
function checkClip(doc: CFDocument, clip: AudioClip): void {
	checkIssues(audioClipIssues(clip), 'audio clip');
	const asset = Object.hasOwn(doc.assets, clip.assetId) ? doc.assets[clip.assetId] : undefined;
	if (!asset) fail('not_found', `asset "${clip.assetId}" not found`);
	if (asset.kind !== 'audio' && !(asset.kind === 'video' && asset.hasAudio === true)) fail('invalid', `asset "${clip.assetId}" has no audio`);
	if (asset.durationMs !== undefined && clip.trimInMs + clip.durationMs > asset.durationMs) {
		fail('invalid', `audio clip trimInMs + durationMs (${clip.trimInMs + clip.durationMs}) is past the end of asset "${clip.assetId}" (${asset.durationMs} ms)`);
	}
}

/**
 * Add a document audio track (BGM, voice-over; CF-304), label
 * `add-audio-track`. Its clips are validated like {@link addAudioClip}.
 * @param index Position in `doc.audioTracks` (default last).
 * @returns The track id.
 * @throws CommandError `invalid` (id in use, bad name or clip, bad index) or `not_found` (a clip's asset).
 */
export function addAudioTrack(store: DocumentStore, track: Partial<AudioTrack> = {}, index?: number): string {
	const doc = store.get();
	const used = collectIds(doc);
	const input = stripUndefined(cloneJson(track));
	let id: string;
	if (input.id !== undefined) {
		claim(used, input.id, 'audio track');
		id = input.id;
	} else id = freshId(used, 'track');
	const value: AudioTrack = { id, name: input.name ?? `Audio ${doc.audioTracks.length + 1}`, clips: input.clips ?? [] };
	checkIssues(audioTrackFieldIssues(value), 'audio track');
	for (const clip of value.clips) checkClip(doc, clip);
	const at = index ?? doc.audioTracks.length;
	checkIndex(at, doc.audioTracks.length, 'audio track index');
	store.transact('add-audio-track', (draft) => {
		draftDoc(draft).audioTracks.splice(at, 0, value);
	});
	return id;
}

/**
 * Remove a document audio track and its clips, label `remove-audio-track`.
 * @throws CommandError `not_found`.
 */
export function removeAudioTrack(store: DocumentStore, trackId: string): void {
	const index = requireTrack(store.get(), trackId);
	store.transact('remove-audio-track', (draft) => {
		draftDoc(draft).audioTracks.splice(index, 1);
	});
}

/**
 * Rename a document audio track (at most 200 characters), label
 * `rename-audio-track`, target the track id (typing coalesces).
 * @throws CommandError `not_found` or `invalid`.
 */
export function renameAudioTrack(store: DocumentStore, trackId: string, name: string): void {
	const doc = store.get();
	const index = requireTrack(doc, trackId);
	checkIssues(audioTrackFieldIssues({ ...doc.audioTracks[index], name }), 'audio track');
	store.transact(
		'rename-audio-track',
		(draft) => {
			(draftDoc(draft).audioTracks[index] as AudioTrack).name = name;
		},
		{ target: trackId }
	);
}

/**
 * Add a clip to a document audio track, label `add-audio-clip`. See
 * `checkClip` for the validation (non-negative whole ms, a sounding
 * asset, inside the asset when its duration is known).
 * @param index Position in `track.clips` (default last).
 * @returns The clip index.
 * @throws CommandError `not_found` (track or asset) or `invalid`.
 */
export function addAudioClip(store: DocumentStore, trackId: string, clip: AudioClip, index?: number): number {
	const doc = store.get();
	const trackIndex = requireTrack(doc, trackId);
	const value = stripUndefined(cloneJson(clip));
	checkClip(doc, value);
	const clips = (doc.audioTracks[trackIndex] as AudioTrack).clips;
	const at = index ?? clips.length;
	checkIndex(at, clips.length, 'audio clip index');
	store.transact('add-audio-clip', (draft) => {
		(draftDoc(draft).audioTracks[trackIndex] as AudioTrack).clips.splice(at, 0, value);
	});
	return at;
}

/**
 * Change fields of a document audio clip (`undefined` removes an optional
 * one), validated like {@link addAudioClip}. Label `update-audio-clip`,
 * target `<trackId>/<index>` (repeated edits of one clip coalesce).
 * @throws CommandError `not_found` (track, clip index or asset) or `invalid`.
 */
export function updateAudioClip(store: DocumentStore, trackId: string, index: number, patch: Partial<AudioClip>): void {
	const doc = store.get();
	const trackIndex = requireTrack(doc, trackId);
	const clips = (doc.audioTracks[trackIndex] as AudioTrack).clips;
	if (!Number.isInteger(index) || index < 0 || index >= clips.length) fail('not_found', `audio clip ${index} of track "${trackId}" not found`);
	const next = merged(clips[index] as AudioClip, patch) as unknown as AudioClip;
	checkClip(doc, next);
	store.transact(
		'update-audio-clip',
		(draft) => {
			(draftDoc(draft).audioTracks[trackIndex] as AudioTrack).clips[index] = cloneJson(next);
		},
		{ target: `${trackId}/${index}` }
	);
}

/**
 * Remove a clip of a document audio track, label `remove-audio-clip`.
 * @throws CommandError `not_found` (track or clip index).
 */
export function removeAudioClip(store: DocumentStore, trackId: string, index: number): void {
	const doc = store.get();
	const trackIndex = requireTrack(doc, trackId);
	const clips = (doc.audioTracks[trackIndex] as AudioTrack).clips;
	if (!Number.isInteger(index) || index < 0 || index >= clips.length) fail('not_found', `audio clip ${index} of track "${trackId}" not found`);
	store.transact('remove-audio-clip', (draft) => {
		(draftDoc(draft).audioTracks[trackIndex] as AudioTrack).clips.splice(index, 1);
	});
}

// ---------------------------------------------------------------------------
// Batch assets/layers, asset replacement, node asset swap, and metadata

const REQUIRED_ASSET_KEYS: ReadonlySet<string> = new Set(['kind', 'src', 'mime']);

function sameAssetContent(existing: AssetRef, incoming: AssetRef): boolean {
	return (
		existing.kind === incoming.kind &&
		(existing.sha256 !== undefined && incoming.sha256 !== undefined ? existing.sha256 === incoming.sha256 : existing.src === incoming.src)
	);
}

function mergeMetaRecord(
	current: Record<string, unknown> | undefined,
	patch: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
	if (patch === undefined) return undefined;
	const next: Record<string, unknown> = { ...(current ? cloneJson(current) : {}) };
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) delete next[key];
		else next[key] = cloneJson(value);
	}
	return Object.keys(next).length > 0 ? next : undefined;
}

/** Input of {@link addAssetsAndLayers}. */
export interface AddAssetsAndLayersOptions {
	/** Standalone assets to register (array or id-keyed map). Identical existing assets are reused. */
	readonly assets?: readonly AssetRef[] | Readonly<Record<string, AssetRef>> | undefined;
	/** Layers (with optional child nodes) to append or insert into the scene. */
	readonly layers: readonly Partial<Layer>[];
	/** Insert position `0..scene.layers.length` (default appends on top). */
	readonly index?: number | undefined;
	/** Undo history label (default `'add-assets-and-layers'`). */
	readonly label?: string | undefined;
}

/** Return value of {@link addAssetsAndLayers}. */
export interface AddAssetsAndLayersResult {
	/** Asset ids registered or reused in this transaction. */
	assetIds: string[];
	/** Layer ids inserted into the scene, in order. */
	layerIds: string[];
}

/**
 * Atomically register `assets` and insert `layers` into `sceneId` in ONE
 * undoable transaction (e.g. AI layer decomposition or decomposed SVG import).
 *
 * Existing assets with the same id are reused when their content matches
 * (`kind` + `sha256`, or `src` when either lacks a hash) and refused otherwise.
 * All layers and descendant nodes are validated against the schema before
 * mutating state.
 *
 * @throws CommandError `not_found` (scene missing) or `invalid` (duplicate id,
 * conflicting asset content, schema issues, or out-of-range index).
 */
export function addAssetsAndLayers(
	store: DocumentStore,
	sceneId: string,
	options: AddAssetsAndLayersOptions
): AddAssetsAndLayersResult {
	const doc = store.get();
	const { scene, index: sceneIndex } = requireScene(doc, sceneId);
	const at = options.index ?? scene.layers.length;
	checkIndex(at, scene.layers.length, 'layer index');

	const rawAssets: AssetRef[] = options.assets
		? Array.isArray(options.assets)
			? [...options.assets]
			: Object.values(options.assets)
		: [];

	const stagedAssets = new Map<string, AssetRef>();
	const assetIds: string[] = [];
	for (const rawAsset of rawAssets) {
		const assetValue = cloneJson(rawAsset);
		checkIssues(assetIssues(assetValue), `asset "${assetValue.id}"`);
		const existing = stagedAssets.get(assetValue.id) ?? (Object.hasOwn(doc.assets, assetValue.id) ? doc.assets[assetValue.id] : undefined);
		if (existing !== undefined) {
			if (!sameAssetContent(existing, assetValue)) {
				fail('invalid', `asset id "${assetValue.id}" is already used by other content`);
			}
		} else {
			stagedAssets.set(assetValue.id, assetValue);
		}
		assetIds.push(assetValue.id);
	}

	const used = collectIds(doc);
	const preparedLayers: Layer[] = [];
	const layerIds: string[] = [];
	for (let i = 0; i < options.layers.length; i++) {
		const input = stripUndefined(cloneJson(options.layers[i]!));
		let id: string;
		if (input.id !== undefined) {
			claim(used, input.id, 'layer');
			id = input.id;
		} else {
			id = freshId(used, 'l');
		}
		if (input.children !== undefined) claimNodes(used, input.children, 1);
		const value: Layer = { ...defaultLayer(id, `Layer ${scene.layers.length + i + 1}`), ...input, id };
		checkIssues(layerFieldIssues(value), `layer "${id}"`);
		for (const child of value.children) checkIssues(nodeIssues(child), `node "${child.id}"`);
		preparedLayers.push(value);
		layerIds.push(id);
	}

	store.transact(options.label ?? 'add-assets-and-layers', (draft) => {
		const root = draftDoc(draft);
		for (const [assetId, assetValue] of stagedAssets) {
			root.assets[assetId] = assetValue;
		}
		root.scenes[sceneIndex]!.layers.splice(at, 0, ...preparedLayers);
	});

	return { assetIds, layerIds };
}

/**
 * Atomically shallow-merge `patch` into an existing asset (`undefined` removes
 * optional keys). Label `label ?? 'replace-asset'`.
 *
 * @throws CommandError `not_found` (asset missing) or `invalid` (patch touches
 * `id`, deletes a required field, or fails schema validation).
 */
export function replaceAsset(
	store: DocumentStore,
	assetId: string,
	patch: Partial<Omit<AssetRef, 'id'>>,
	label?: string
): void {
	const doc = store.get();
	if (!Object.hasOwn(doc.assets, assetId)) fail('not_found', `asset "${assetId}" not found`);
	const current = doc.assets[assetId]!;
	checkPatch(patch, ['id'], REQUIRED_ASSET_KEYS, 'asset field');
	const next = merged(current, patch);
	checkIssues(assetIssues(next), `asset "${assetId}"`);
	store.transact(label ?? 'replace-asset', (draft) => {
		assignShallow(draftDoc(draft).assets[assetId] as unknown as AnyRecord, cloneJson(patch));
	});
}

/** Input of {@link swapNodeAsset}. */
export interface SwapNodeAssetOptions {
	/** Replacement asset to register (or reuse if identical) and bind to the node. */
	readonly newAsset: AssetRef;
	/** Optional metadata shallow-merged into `node.meta` (`undefined` values delete keys). */
	readonly meta?: Record<string, unknown> | undefined;
	/** Undo history label (default `'swap-node-asset'`). */
	readonly label?: string | undefined;
}

/**
 * Atomically register `newAsset` and swap a node's asset reference in place
 * while preserving its transform, crop, filters, masks, and animations.
 * Optionally shallow-merges `meta` into `node.meta`.
 *
 * Supports `image`, `svg`, `video`, `audio`, and asset-backed `model3d` nodes.
 * Label `options.label ?? 'swap-node-asset'`.
 *
 * @returns The new asset id.
 * @throws CommandError `not_found` (scene or node missing in that scene) or
 * `invalid` (node does not hold an asset of `newAsset.kind`, conflicting asset
 * id, or schema issues).
 */
export function swapNodeAsset(
	store: DocumentStore,
	sceneId: string,
	nodeId: string,
	options: SwapNodeAssetOptions
): string {
	const doc = store.get();
	const { index: sceneIndex } = requireScene(doc, sceneId);
	const location = requireNode(doc, nodeId);
	if (location.sceneIndex !== sceneIndex) fail('not_found', `node "${nodeId}" not found in scene "${sceneId}"`);
	const node = location.node;

	const expectedKind =
		node.type === 'image' || node.type === 'svg' || node.type === 'video' || node.type === 'audio'
			? node.type
			: node.type === 'model3d' && node.source.kind === 'asset'
				? 'model3d'
				: null;
	if (expectedKind === null) {
		fail('invalid', `node "${nodeId}" of type "${node.type}" does not reference an asset`);
	}

	const assetValue = cloneJson(options.newAsset);
	checkIssues(assetIssues(assetValue), `asset "${assetValue.id}"`);
	if (assetValue.kind !== expectedKind) {
		fail('invalid', `swapNodeAsset expected a "${expectedKind}" asset for node "${nodeId}", got "${assetValue.kind}"`);
	}

	const existing = Object.hasOwn(doc.assets, assetValue.id) ? doc.assets[assetValue.id] : undefined;
	if (existing !== undefined && !sameAssetContent(existing, assetValue)) {
		fail('invalid', `asset id "${assetValue.id}" is already used by other content`);
	}

	if (options.meta !== undefined && !isPlainObject(options.meta)) {
		fail('invalid', 'node meta must be a plain object');
	}
	const nextMeta = options.meta !== undefined ? mergeMetaRecord(node.meta, options.meta) : undefined;

	store.transact(options.label ?? 'swap-node-asset', (draft) => {
		const root = draftDoc(draft);
		if (existing === undefined) root.assets[assetValue.id] = assetValue;
		const draftNode = getAt(root, location.path) as Node;
		if (draftNode.type === 'model3d' && draftNode.source.kind === 'asset') {
			draftNode.source.assetId = assetValue.id;
		} else if (draftNode.type === 'image' || draftNode.type === 'svg' || draftNode.type === 'video' || draftNode.type === 'audio') {
			draftNode.assetId = assetValue.id;
		}
		if (options.meta !== undefined) {
			if (nextMeta === undefined) delete draftNode.meta;
			else draftNode.meta = nextMeta;
		}
	});

	return assetValue.id;
}

/**
 * Atomically shallow-merge `meta` into `layer.meta` (`undefined` clears
 * `layer.meta`; key values of `undefined` remove those keys).
 * Label `label ?? 'update-layer-meta'`.
 *
 * @throws CommandError `not_found` (scene or layer missing in that scene) or
 * `invalid` (`meta` is not a plain object or `undefined`).
 */
export function updateLayerMeta(
	store: DocumentStore,
	sceneId: string,
	layerId: string,
	meta: Record<string, unknown> | undefined,
	label?: string
): void {
	const doc = store.get();
	const { index: sceneIndex } = requireScene(doc, sceneId);
	const found = requireLayer(doc, layerId);
	if (found.sceneIndex !== sceneIndex) fail('not_found', `layer "${layerId}" not found in scene "${sceneId}"`);
	if (meta !== undefined && !isPlainObject(meta)) fail('invalid', 'layer meta must be a plain object or undefined');
	const nextMeta = mergeMetaRecord(found.layer.meta, meta);
	store.transact(label ?? 'update-layer-meta', (draft) => {
		const target = draftDoc(draft).scenes[found.sceneIndex]!.layers[found.index]!;
		if (nextMeta === undefined) delete target.meta;
		else target.meta = nextMeta;
	});
}

/**
 * Atomically shallow-merge `meta` into `node.meta` (`undefined` clears
 * `node.meta`; key values of `undefined` remove those keys).
 * Label `label ?? 'update-node-meta'`.
 *
 * @throws CommandError `not_found` (scene or node missing in that scene) or
 * `invalid` (`meta` is not a plain object or `undefined`).
 */
export function updateNodeMeta(
	store: DocumentStore,
	sceneId: string,
	nodeId: string,
	meta: Record<string, unknown> | undefined,
	label?: string
): void {
	const doc = store.get();
	const { index: sceneIndex } = requireScene(doc, sceneId);
	const location = requireNode(doc, nodeId);
	if (location.sceneIndex !== sceneIndex) fail('not_found', `node "${nodeId}" not found in scene "${sceneId}"`);
	if (meta !== undefined && !isPlainObject(meta)) fail('invalid', 'node meta must be a plain object or undefined');
	const nextMeta = mergeMetaRecord(location.node.meta, meta);
	store.transact(label ?? 'update-node-meta', (draft) => {
		const target = getAt(draftDoc(draft), location.path) as Node;
		if (nextMeta === undefined) delete target.meta;
		else target.meta = nextMeta;
	});
}

/**
 * Atomically shallow-merge `patch` into `document.meta` (`undefined` clears
 * `document.meta`; key values of `undefined` remove those keys).
 * Label `label ?? 'update-document-meta'`.
 *
 * @throws CommandError `invalid` (`patch` is not a plain object or `undefined`).
 */
export function updateDocumentMeta(
	store: DocumentStore,
	patch: Record<string, unknown> | undefined,
	label?: string
): void {
	const doc = store.get();
	if (patch !== undefined && !isPlainObject(patch)) fail('invalid', 'document meta patch must be a plain object or undefined');
	const nextMeta = mergeMetaRecord(doc.meta, patch);
	store.transact(label ?? 'update-document-meta', (draft) => {
		const root = draftDoc(draft);
		if (nextMeta === undefined) delete root.meta;
		else root.meta = nextMeta;
	});
}
