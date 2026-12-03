import {
	CommandError,
	clearMask,
	cloneNodeWithNewIds,
	findNode,
	groupNodes,
	iterateNodes,
	maskBlockers,
	removeNodes,
	setMask,
	sampleNumber,
	ungroup,
	type Animatable,
	type CFDocument,
	type DocumentStore,
	type Node,
	type TextMeasurer
} from '@canvasforge/core';
import { placeSceneById, solveLinear, type Point } from './geometry.js';
import { applyTransformEdits, topLevelSelection, type NodeEdit } from './transform-math.js';

/**
 * Selection-level editing commands behind the keyboard shortcuts. Each runs
 * at most one store transaction with a fixed label (listed per command), so
 * one key press is one undo step, except {@link ungroupSelection} with
 * several groups selected (one core `ungroup` per group).
 */

/** Label of {@link nudgeSelection}. */
export const NUDGE_LABEL = 'nudge';
/** Label of {@link duplicateSelection}. */
export const DUPLICATE_LABEL = 'duplicate-nodes';
/** Label of the drag gestures started by the DOM layer. */
export const TRANSFORM_LABEL = 'transform';

/** Stable key of a selection, used as transaction / gesture target (`"sel:" + ids sorted and joined by commas`). */
export function selectionKey(ids: readonly string[]): string {
	return `sel:${[...new Set(ids)].sort().join(',')}`;
}

/** The ids of the selection that are in the document, top-level (see `topLevelSelection`) and not locked (own flag, ancestor or layer). */
export function editableSelection(doc: CFDocument, ids: readonly string[]): string[] {
	return topLevelSelection(doc, ids).filter((id) => !isLockedInDocument(doc, id));
}

/** Whether a node is locked by itself, an ancestor group or its layer. `false` for an unknown id. */
export function isLockedInDocument(doc: CFDocument, id: string): boolean {
	const location = findNode(doc, id);
	if (!location) return false;
	const layer = doc.scenes[location.sceneIndex]!.layers[location.layerIndex]!;
	if (layer.locked || location.node.locked) return true;
	return location.groupPath.some((groupId) => findNode(doc, groupId)?.node.locked === true);
}

/**
 * Ids of every node of `doc` that is locked by itself, an ancestor group or
 * its layer ({@link isLockedInDocument} for all nodes in one walk).
 */
export function lockedNodeIds(doc: CFDocument): Set<string> {
	const out = new Set<string>();
	const visit = (nodes: readonly Node[], locked: boolean): void => {
		for (const node of nodes) {
			const own = locked || node.locked;
			if (own) out.add(node.id);
			if (node.type === 'group') visit(node.children, own);
		}
	};
	for (const scene of doc.scenes) for (const layer of scene.layers) visit(layer.children, layer.locked);
	return out;
}

/** Options of {@link nudgeSelection}. */
export interface NudgeOptions {
	/** Text measurer (positions only, rarely needed). */
	measurer?: TextMeasurer | undefined;
}

/**
 * Move the editable selection by `delta` scene px (converted into each
 * node's parent space; animated positions get a keyframe at `localMs`).
 * Label `nudge`, target {@link selectionKey} prefixed with `nudge:`, so
 * repeated presses on the same selection coalesce in the store's window.
 * @returns Whether anything moved.
 */
export function nudgeSelection(
	store: DocumentStore,
	sceneId: string,
	localMs: number,
	ids: readonly string[],
	delta: Point,
	options: NudgeOptions = {}
): boolean {
	const doc = store.get();
	const editable = editableSelection(doc, ids);
	if (editable.length === 0 || (delta.x === 0 && delta.y === 0)) return false;
	const placed = placeSceneById(doc, sceneId, localMs, { measurer: options.measurer });
	const edits: NodeEdit[] = [];
	for (const id of editable) {
		const item = placed.get(id);
		const local = item ? solveLinear(item.parentMatrix, delta) : null;
		if (!item || local === null) continue;
		const transform: { x?: number; y?: number } = {};
		if (local.x !== 0) transform.x = sampleNumber(item.node.transform.x, localMs) + local.x;
		if (local.y !== 0) transform.y = sampleNumber(item.node.transform.y, localMs) + local.y;
		edits.push({ id, transform });
	}
	if (edits.length === 0) return false;
	const patches = store.transact(NUDGE_LABEL, (draft) => applyTransformEdits(draft as CFDocument, doc, edits, localMs), {
		target: `nudge:${selectionKey(editable)}`
	});
	return patches.length > 0;
}

/**
 * Remove the editable selection (locked nodes stay). Core `removeNodes`,
 * label `remove-nodes`.
 * @returns The removed ids (empty when nothing was removable).
 */
export function removeSelection(store: DocumentStore, ids: readonly string[]): string[] {
	const editable = editableSelection(store.get(), ids);
	if (editable.length === 0) return [];
	removeNodes(store, editable);
	return editable;
}

function offsetAnimatable(value: Animatable<number>, delta: number): Animatable<number> {
	if (delta === 0) return value;
	if (typeof value === 'number') return value + delta;
	return { keyframes: value.keyframes.map((frame) => ({ ...frame, value: frame.value + delta })) };
}

function getAt(root: unknown, path: readonly (string | number)[]): unknown {
	let current = root;
	for (const key of path) current = (current as Record<string | number, unknown>)[key];
	return current;
}

function collectIds(doc: CFDocument): Set<string> {
	const ids = new Set<string>();
	for (const track of doc.audioTracks) ids.add(track.id);
	for (const scene of doc.scenes) {
		ids.add(scene.id);
		for (const layer of scene.layers) ids.add(layer.id);
	}
	const visit = (nodes: readonly Node[]): void => {
		for (const node of nodes) {
			ids.add(node.id);
			if (node.type === 'group') visit(node.children);
		}
	};
	for (const scene of doc.scenes) for (const layer of scene.layers) visit(layer.children);
	return ids;
}

function* subtree(node: Node): Generator<Node> {
	yield node;
	if (node.type === 'group') for (const child of node.children) yield* subtree(child);
}

/**
 * Duplicate the selection (top-level ids, locked ones included; copies keep
 * every flag of their original, `locked` too). Each copy gets fresh ids (core
 * `cloneNodeWithNewIds`, never colliding with an id of the document), is
 * offset by `offset` scene px (converted into its parent space; every
 * keyframe of an animated position moves too) and is inserted right above
 * its original. One transaction, label `duplicate-nodes`.
 * @param offset Default `{ x: 10, y: 10 }`.
 * @returns The ids of the copies, in the order of the originals' paint order.
 */
export function duplicateSelection(
	store: DocumentStore,
	sceneId: string,
	localMs: number,
	ids: readonly string[],
	offset: Point = { x: 10, y: 10 }
): string[] {
	const doc = store.get();
	const top = topLevelSelection(doc, ids);
	if (top.length === 0) return [];
	const placed = placeSceneById(doc, sceneId, localMs);
	const used = collectIds(doc);
	const copies: { originalId: string; copy: Node; order: number }[] = [];
	const order = [...placed.keys()];
	for (const id of top) {
		const item = placed.get(id);
		if (!item) continue;
		let copy = cloneNodeWithNewIds(item.node);
		while ([...subtree(copy)].some((node) => used.has(node.id))) copy = cloneNodeWithNewIds(item.node);
		for (const node of subtree(copy)) used.add(node.id);
		const local = solveLinear(item.parentMatrix, offset) ?? { x: 0, y: 0 };
		copy = { ...copy, transform: { ...copy.transform, x: offsetAnimatable(copy.transform.x, local.x), y: offsetAnimatable(copy.transform.y, local.y) } } as Node;
		copies.push({ originalId: id, copy, order: order.indexOf(id) });
	}
	if (copies.length === 0) return [];
	copies.sort((a, b) => a.order - b.order);
	store.transact(DUPLICATE_LABEL, (draft) => {
		for (const { originalId, copy } of copies) {
			const location = findNode(draft as CFDocument, originalId)!;
			const siblings = getAt(draft, location.path.slice(0, -1)) as Node[];
			siblings.splice(location.index + 1, 0, copy);
		}
	});
	return copies.map((item) => item.copy.id);
}

/**
 * Group the selection (core `groupNodes`, label `group-nodes`).
 * @param name Name of the new group (core default `"Group"`), for example a localised one.
 * @returns The new group id, or `null` when the nodes cannot be grouped
 * (empty selection, different parents, too deep): nothing changes then.
 */
export function groupSelection(store: DocumentStore, ids: readonly string[], name?: string): string | null {
	const top = topLevelSelection(store.get(), ids);
	if (top.length === 0) return null;
	try {
		return groupNodes(store, top, name);
	} catch (error) {
		if (error instanceof CommandError) return null;
		throw error;
	}
}

/**
 * Ungroup every selected group (core `ungroup`, label `ungroup`, one entry
 * per group). Groups core refuses (`not_ungroupable`: rotated, scaled,
 * filtered, …) and locked groups are left as they are.
 * @returns The new selection: the former children of the ungrouped groups
 * in place of each group, other selected ids unchanged, or `null` when
 * nothing was ungrouped.
 */
export function ungroupSelection(store: DocumentStore, ids: readonly string[]): string[] | null {
	const doc = store.get();
	const top = topLevelSelection(doc, ids);
	const next: string[] = [];
	let changed = false;
	for (const id of top) {
		const location = findNode(store.get(), id);
		if (location?.node.type === 'group' && !isLockedInDocument(store.get(), id)) {
			try {
				next.push(...ungroup(store, id));
				changed = true;
				continue;
			} catch (error) {
				if (!(error instanceof CommandError)) throw error;
			}
		}
		next.push(id);
	}
	return changed ? next : null;
}

/** Z-order moves of {@link reorderSelection}. */
export type ReorderDirection = 'forward' | 'backward' | 'front' | 'back';

/** Transaction label of each {@link ReorderDirection} (the same as the single-node core commands). */
export const REORDER_LABELS: Readonly<Record<ReorderDirection, string>> = Object.freeze({
	forward: 'bring-forward',
	backward: 'send-backward',
	front: 'bring-to-front',
	back: 'send-to-back'
});

/** New order of `children` for a z-order move of the `selected` ones (pure). */
export function reorderChildren<T extends { id: string }>(children: readonly T[], selected: ReadonlySet<string>, direction: ReorderDirection): T[] {
	const out = children.slice();
	if (direction === 'front') return [...out.filter((c) => !selected.has(c.id)), ...out.filter((c) => selected.has(c.id))];
	if (direction === 'back') return [...out.filter((c) => selected.has(c.id)), ...out.filter((c) => !selected.has(c.id))];
	if (direction === 'forward') {
		for (let i = out.length - 2; i >= 0; i--) {
			if (selected.has(out[i]!.id) && !selected.has(out[i + 1]!.id)) [out[i], out[i + 1]] = [out[i + 1]!, out[i]!];
		}
	} else {
		for (let i = 1; i < out.length; i++) {
			if (selected.has(out[i]!.id) && !selected.has(out[i - 1]!.id)) [out[i], out[i - 1]] = [out[i - 1]!, out[i]!];
		}
	}
	return out;
}

/**
 * Move the editable selection one step up or down (or to the top / bottom) within
 * each parent, keeping the selected nodes' relative order (a selected block
 * moves past the next unselected sibling). Locked nodes and nodes inside locked
 * groups or layers are left in place. One transaction labelled from
 * {@link REORDER_LABELS}.
 * @returns Whether the order changed.
 */
export function reorderSelection(store: DocumentStore, ids: readonly string[], direction: ReorderDirection): boolean {
	const doc = store.get();
	const top = editableSelection(doc, ids);
	if (top.length === 0) return false;
	const selected = new Set(top);
	const parents = new Map<string, { path: (string | number)[]; children: readonly Node[] }>();
	for (const id of top) {
		const location = findNode(doc, id)!;
		const path = location.path.slice(0, -1);
		const key = path.join('/');
		if (!parents.has(key)) parents.set(key, { path, children: getAt(doc, path) as Node[] });
	}
	const changes: { path: (string | number)[]; order: Node[] }[] = [];
	for (const { path, children } of parents.values()) {
		const order = reorderChildren(children, selected, direction);
		if (order.some((node, index) => node !== children[index])) changes.push({ path, order });
	}
	if (changes.length === 0) return false;
	store.transact(REORDER_LABELS[direction], (draft) => {
		for (const { path, order } of changes) {
			const siblings = getAt(draft, path) as Node[];
			siblings.splice(0, siblings.length, ...order);
		}
	});
	return true;
}

/** Label of {@link useSelectionAsMask}. */
export const USE_AS_MASK_LABEL = 'use-as-mask';
/** Label of {@link releaseSelectionMask}. */
export const RELEASE_MASK_LABEL = 'release-mask';

/** What {@link useSelectionAsMask} would do: the node that becomes the mask and the nodes it masks. */
export interface MaskPlan {
	/** The top-most selected shape or path (paint order): the mask target. */
	readonly targetId: string;
	/** The other unlocked top-level selected nodes, in paint order. */
	readonly maskedIds: readonly string[];
}

/**
 * Plan "Use as mask" for a selection (pure). The selection is reduced to its
 * top-level nodes (see `topLevelSelection`); like Illustrator's clipping
 * mask, the top-most selected shape or path in paint order becomes the mask
 * target and every other unlocked selected node gets `mask: { nodeId: target }`
 * (an existing mask is replaced). `null` when nothing would happen or a rule
 * is broken: fewer than two nodes, no shape or path, the selection spans
 * scenes, the target is locked or masked itself, no other unlocked node, the
 * nodes are already masked by that target (not inverted), or one of them cannot take this mask (core `maskBlocker`, for example a node
 * that is already some node's mask target, since masks never chain).
 */
export function planUseAsMask(doc: CFDocument, ids: readonly string[]): MaskPlan | null {
	const top = new Set(topLevelSelection(doc, ids));
	if (top.size < 2) return null;
	const ordered: Node[] = [];
	let sceneIndex: number | undefined;
	for (const location of iterateNodes(doc)) {
		if (!top.has(location.node.id)) continue;
		if (sceneIndex !== undefined && sceneIndex !== location.sceneIndex) return null;
		sceneIndex = location.sceneIndex;
		ordered.push(location.node);
	}
	let target: Node | undefined;
	for (const node of ordered) if (node.type === 'shape' || node.type === 'path') target = node;
	// Lock state and mask rules for the whole selection in single walks (large selections stay linear).
	const locked = lockedNodeIds(doc);
	if (!target || locked.has(target.id) || target.mask !== undefined) return null;
	const maskedIds = ordered.filter((node) => node !== target && !locked.has(node.id)).map((node) => node.id);
	if (maskedIds.length === 0) return null;
	for (const blocker of maskBlockers(doc, maskedIds, target.id).values()) if (blocker !== null) return null;
	// Already masked exactly so: nothing to do.
	const same = (node: Node) => node.mask?.nodeId === target.id && node.mask.inverse !== true;
	if (ordered.every((node) => node === target || !maskedIds.includes(node.id) || same(node))) return null;
	return { targetId: target.id, maskedIds };
}

/**
 * Use the top-most selected shape or path as the mask of the other selected
 * nodes (see {@link planUseAsMask}): one transaction labelled
 * {@link USE_AS_MASK_LABEL}.
 * @returns The plan that was applied, or `null` when nothing changed.
 */
export function useSelectionAsMask(store: DocumentStore, ids: readonly string[]): MaskPlan | null {
	const plan = planUseAsMask(store.get(), ids);
	if (!plan) return null;
	setMask(store, plan.maskedIds, plan.targetId, { label: USE_AS_MASK_LABEL });
	return plan;
}

/**
 * Ids "Release mask" would unmask (pure): the selected top-level unlocked
 * nodes that have a mask, plus the unlocked nodes masked by a selected node
 * (so selecting either the masked node or its mask releases it). Paint
 * order, no duplicates; empty when there is nothing to release.
 */
export function releasableMasks(doc: CFDocument, ids: readonly string[]): string[] {
	const selected = new Set(ids);
	if (selected.size === 0) return [];
	const top = new Set(topLevelSelection(doc, ids));
	const locked = lockedNodeIds(doc);
	const existing = new Set<string>();
	for (const { node } of iterateNodes(doc)) existing.add(node.id);
	// One walk: a node is released when it is a selected top-level masked node, or masked by a selected node.
	const order: string[] = [];
	const seen = new Set<string>();
	for (const { node } of iterateNodes(doc)) {
		if (seen.has(node.id)) continue;
		seen.add(node.id);
		if (node.mask === undefined || locked.has(node.id)) continue;
		if (top.has(node.id) || (selected.has(node.mask.nodeId) && existing.has(node.mask.nodeId))) order.push(node.id);
	}
	return order;
}

/**
 * Release the masks of the selection (see {@link releasableMasks}): one
 * transaction labelled {@link RELEASE_MASK_LABEL}. The former mask targets
 * stay in the document and are drawn again.
 * @returns The unmasked ids, or `null` when nothing changed.
 */
export function releaseSelectionMask(store: DocumentStore, ids: readonly string[]): string[] | null {
	const released = releasableMasks(store.get(), ids);
	if (released.length === 0) return null;
	clearMask(store, released, { label: RELEASE_MASK_LABEL });
	return released;
}
