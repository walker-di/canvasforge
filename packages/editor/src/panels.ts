// Framework-free logic of the Elements and Layers panels (CF-208). The Svelte (and later React)
// panels render these rows and plans; every edit goes through one store transaction.
import { findNode, type CFDocument, type GroupNode, type Layer, type Node, type NodeParent, type Scene } from '@canvasforge/core';
import { isLockedInDocument, planUseAsMask, releasableMasks } from '@canvasforge/interaction';

/**
 * One row of the layers tree of a scene. Rows are listed **front to back**
 * (top-most first, as in design tools): the first row of a layer is its last
 * child in document order (`children[length - 1]` is drawn last, on top).
 * `docIndex` is the index in the document's children array (back to front),
 * `position` the 1-based position among its siblings in the panel.
 */
export interface LayerTreeRow {
	/** Layer or node id (the key of the row). */
	readonly id: string;
	readonly kind: 'layer' | 'node';
	/** Tree depth for `aria-level`: 1 for a layer, 2 for its children, and so on. */
	readonly level: number;
	/** Layer the row belongs to (its own id for a layer row). */
	readonly layerId: string;
	/** Id of the parent (layer or group), `null` for a layer row. */
	readonly parentId: string | null;
	/** The layer (layer rows). */
	readonly layer: Layer | undefined;
	/** The node (node rows). */
	readonly node: Node | undefined;
	/** Index in the document's children (or layers) array. */
	readonly docIndex: number;
	/** 1-based position among siblings, front to back (`aria-posinset`). */
	readonly position: number;
	/** Number of siblings (`aria-setsize`). */
	readonly setSize: number;
	/** Whether the row has children (a layer or a group). */
	readonly expandable: boolean;
	/** Whether its children are listed (only meaningful when `expandable`). */
	readonly expanded: boolean;
	/** Whether the row is in (or is) a guide-role layer. */
	readonly guide: boolean;
	/** Mask target id of the node, or `null`. */
	readonly maskedBy: string | null;
	/** Whether the node's mask is inverse. */
	readonly maskInverse: boolean;
	/** How many nodes of the scene this node masks (it is a mask source when > 0). */
	readonly masks: number;
	/** Hidden by a hidden layer or group above it (its own flag aside). */
	readonly hiddenByParent: boolean;
	/** Locked by a locked layer or group above it (its own flag aside). */
	readonly lockedByParent: boolean;
}

function sameRow(a: LayerTreeRow, b: LayerTreeRow): boolean {
	return (
		a.kind === b.kind &&
		a.level === b.level &&
		a.layerId === b.layerId &&
		a.parentId === b.parentId &&
		a.layer === b.layer &&
		a.node === b.node &&
		a.docIndex === b.docIndex &&
		a.position === b.position &&
		a.setSize === b.setSize &&
		a.expandable === b.expandable &&
		a.expanded === b.expanded &&
		a.guide === b.guide &&
		a.maskedBy === b.maskedBy &&
		a.maskInverse === b.maskInverse &&
		a.masks === b.masks &&
		a.hiddenByParent === b.hiddenByParent &&
		a.lockedByParent === b.lockedByParent
	);
}

/**
 * The visible rows of the layers tree of `scene`, front to back: each layer
 * (top-most layer first), then its children unless the layer is in
 * `collapsed`, groups likewise. Pure. Pass the previous result as `previous`
 * to get the very same row objects back for rows that did not change (the
 * document shares unchanged nodes between edits), so a keyed list re-renders
 * only the rows an edit touched: a drag on the stage changes one row per
 * frame, not the whole tree.
 */
export function layerTreeRows(scene: Scene, collapsed: ReadonlySet<string> = new Set(), previous?: readonly LayerTreeRow[]): LayerTreeRow[] {
	const reuse = new Map<string, LayerTreeRow>();
	if (previous) for (const row of previous) reuse.set(row.id, row);
	const masks = new Map<string, number>();
	const visit = (nodes: readonly Node[]): void => {
		for (const node of nodes) {
			if (node.mask) masks.set(node.mask.nodeId, (masks.get(node.mask.nodeId) ?? 0) + 1);
			if (node.type === 'group') visit(node.children);
		}
	};
	for (const layer of scene.layers) visit(layer.children);
	const out: LayerTreeRow[] = [];
	const push = (row: LayerTreeRow): void => {
		const old = reuse.get(row.id);
		out.push(old !== undefined && sameRow(old, row) ? old : Object.freeze(row));
	};
	const nodes = (children: readonly Node[], level: number, layer: Layer, parentId: string, hidden: boolean, locked: boolean): void => {
		for (let i = children.length - 1; i >= 0; i--) {
			const node = children[i]!;
			const expandable = node.type === 'group';
			const expanded = expandable && !collapsed.has(node.id);
			push({
				id: node.id,
				kind: 'node',
				level,
				layerId: layer.id,
				parentId,
				layer: undefined,
				node,
				docIndex: i,
				position: children.length - i,
				setSize: children.length,
				expandable,
				expanded,
				guide: layer.role === 'guide',
				maskedBy: node.mask?.nodeId ?? null,
				maskInverse: node.mask?.inverse === true,
				masks: masks.get(node.id) ?? 0,
				hiddenByParent: hidden,
				lockedByParent: locked
			});
			if (expanded) nodes((node as GroupNode).children, level + 1, layer, node.id, hidden || !node.visible, locked || node.locked);
		}
	};
	for (let i = scene.layers.length - 1; i >= 0; i--) {
		const layer = scene.layers[i]!;
		const expanded = !collapsed.has(layer.id);
		push({
			id: layer.id,
			kind: 'layer',
			level: 1,
			layerId: layer.id,
			parentId: null,
			layer,
			node: undefined,
			docIndex: i,
			position: scene.layers.length - i,
			setSize: scene.layers.length,
			expandable: true,
			expanded,
			guide: layer.role === 'guide',
			maskedBy: null,
			maskInverse: false,
			masks: 0,
			hiddenByParent: false,
			lockedByParent: false
		});
		if (expanded) nodes(layer.children, 2, layer, layer.id, !layer.visible, layer.locked);
	}
	return out;
}

/** Ids of the groups and the layer that contain node `id` (outermost first), e.g. to expand them so the node shows. */
export function treeAncestors(doc: CFDocument, id: string): string[] {
	const location = findNode(doc, id);
	if (!location) return [];
	const layer = doc.scenes[location.sceneIndex]!.layers[location.layerIndex]!;
	return [layer.id, ...location.groupPath];
}

/** A reorder planned by {@link planTreeDrop} or {@link planTreeNudge}, run by `EditorCommands.moveInTree`. */
export type TreeMove =
	/** Core `moveNode(id, parent, index)`: `index` is the document index in the new parent after the node left its old place. */
	| { readonly kind: 'node'; readonly id: string; readonly parent: NodeParent; readonly index: number }
	/** Core `moveLayer(id, index)`: the layer's document index in the resulting order. */
	| { readonly kind: 'layer'; readonly id: string; readonly index: number };

/**
 * Where a dragged row lands relative to the row under the pointer: `before`
 * is above it in the panel (in front of it on the stage), `after` below it
 * (behind it), `inside` into a group or layer (on top of its children).
 */
export type TreeDropPosition = 'before' | 'after' | 'inside';

interface ParentInfo {
	parent: NodeParent;
	children: readonly Node[];
	locked: boolean;
}

function sceneOf(doc: CFDocument, sceneId: string): { scene: Scene; index: number } | undefined {
	const index = doc.scenes.findIndex((scene) => scene.id === sceneId);
	return index < 0 ? undefined : { scene: doc.scenes[index]!, index };
}

/** Parent (layer or group) of node `id` in the scene, with its children; `undefined` outside the scene. */
function parentOf(doc: CFDocument, sceneId: string, id: string): (ParentInfo & { index: number }) | undefined {
	const location = findNode(doc, id);
	const found = sceneOf(doc, sceneId);
	if (!location || !found || location.sceneIndex !== found.index) return undefined;
	const layer = found.scene.layers[location.layerIndex]!;
	const groupId = location.groupPath[location.groupPath.length - 1];
	if (groupId === undefined) return { parent: { sceneId, layerId: layer.id }, children: layer.children, locked: layer.locked, index: location.index };
	const group = findNode(doc, groupId)!.node as GroupNode;
	return { parent: { sceneId, layerId: layer.id, groupId }, children: group.children, locked: isLockedInDocument(doc, groupId), index: location.index };
}

/** Children container (layer or group) of `id` itself, for drops `inside` it. */
function containerOf(doc: CFDocument, sceneId: string, id: string): ParentInfo | undefined {
	const found = sceneOf(doc, sceneId);
	if (!found) return undefined;
	const layer = found.scene.layers.find((item) => item.id === id);
	if (layer) return { parent: { sceneId, layerId: layer.id }, children: layer.children, locked: layer.locked };
	const location = findNode(doc, id);
	if (!location || location.sceneIndex !== found.index || location.node.type !== 'group') return undefined;
	return {
		parent: { sceneId, layerId: found.scene.layers[location.layerIndex]!.id, groupId: id },
		children: location.node.children,
		locked: isLockedInDocument(doc, id)
	};
}

function sameParent(a: NodeParent, b: NodeParent): boolean {
	return a.layerId === b.layerId && (a.groupId ?? '') === (b.groupId ?? '');
}

/**
 * Turn "insert at `before` (pre-removal index) in `target`" into a node move,
 * or `null` when it would change nothing.
 */
function nodeMove(doc: CFDocument, sceneId: string, id: string, target: ParentInfo, before: number): TreeMove | null {
	const from = parentOf(doc, sceneId, id);
	if (!from || target.locked || isLockedInDocument(doc, id)) return null;
	if (target.parent.groupId !== undefined) {
		// Never into itself or one of its descendants.
		if (target.parent.groupId === id || (findNode(doc, target.parent.groupId)?.groupPath ?? []).includes(id)) return null;
	}
	let index = before;
	if (sameParent(from.parent, target.parent)) {
		if (from.index < before) index -= 1;
		if (index === from.index) return null;
	}
	return { kind: 'node', id, parent: target.parent, index };
}

/**
 * Plan a drag-and-drop in the layers tree of scene `sceneId`: row `dragId`
 * dropped `position` row `targetId` (see {@link TreeDropPosition}). Nodes
 * move between siblings, into groups and layers and out of them; layers
 * reorder among layers (a node dropped on a layer row goes on top of that
 * layer). Returns `null` when the drop is not allowed or changes nothing:
 * locked nodes, locked targets (layer or group, own flag or inherited), a
 * group into itself or its descendants, another scene, a layer onto a node.
 */
export function planTreeDrop(doc: CFDocument, sceneId: string, dragId: string, targetId: string, position: TreeDropPosition): TreeMove | null {
	if (dragId === targetId) return null;
	const found = sceneOf(doc, sceneId);
	if (!found) return null;
	const layers = found.scene.layers;
	const dragLayer = layers.findIndex((layer) => layer.id === dragId);
	const targetLayer = layers.findIndex((layer) => layer.id === targetId);
	if (dragLayer >= 0) {
		if (targetLayer < 0) return null;
		const before = position === 'after' ? targetLayer : targetLayer + 1;
		const index = dragLayer < before ? before - 1 : before;
		return index === dragLayer ? null : { kind: 'layer', id: dragId, index };
	}
	if (targetLayer >= 0) {
		const container = containerOf(doc, sceneId, targetId)!;
		return nodeMove(doc, sceneId, dragId, container, container.children.length);
	}
	const targetNode = findNode(doc, targetId)?.node;
	if (!targetNode) return null;
	if (position === 'inside') {
		const container = containerOf(doc, sceneId, targetId);
		return container ? nodeMove(doc, sceneId, dragId, container, container.children.length) : null;
	}
	const at = parentOf(doc, sceneId, targetId);
	if (!at) return null;
	return nodeMove(doc, sceneId, dragId, at, position === 'before' ? at.index + 1 : at.index);
}

/**
 * Keyboard reorder of row `id` (Alt+Arrow keys in the panel): `up` one place
 * towards the front (up in the panel), `down` one place back, `in` into the
 * group right above it in the panel (as that group's bottom child, so the
 * paint order is kept), `out` out of its group to just above that group.
 * Layers move `up`/`down` among layers. `null` when there is nowhere to go or
 * the node is locked.
 */
export function planTreeNudge(doc: CFDocument, sceneId: string, id: string, direction: 'up' | 'down' | 'in' | 'out'): TreeMove | null {
	const found = sceneOf(doc, sceneId);
	if (!found) return null;
	const layerIndex = found.scene.layers.findIndex((layer) => layer.id === id);
	if (layerIndex >= 0) {
		if (direction === 'in' || direction === 'out') return null;
		const index = layerIndex + (direction === 'up' ? 1 : -1);
		return index < 0 || index >= found.scene.layers.length ? null : { kind: 'layer', id, index };
	}
	const at = parentOf(doc, sceneId, id);
	if (!at) return null;
	switch (direction) {
		case 'up':
			return at.index >= at.children.length - 1 ? null : nodeMove(doc, sceneId, id, at, at.index + 2);
		case 'down':
			return at.index <= 0 ? null : nodeMove(doc, sceneId, id, at, at.index - 1);
		case 'in': {
			const above = at.children[at.index + 1];
			if (above?.type !== 'group') return null;
			const container = containerOf(doc, sceneId, above.id);
			return container ? nodeMove(doc, sceneId, id, container, 0) : null;
		}
		case 'out': {
			const groupId = at.parent.groupId;
			if (groupId === undefined) return null;
			const outer = parentOf(doc, sceneId, groupId);
			return outer ? nodeMove(doc, sceneId, id, outer, outer.index + 1) : null;
		}
	}
}

/**
 * The layer an inserted element goes into: the layer of the first selected
 * node when it is a visible, unlocked content layer of the scene, otherwise
 * the top-most visible, unlocked content layer; `undefined` when there is none.
 */
export function insertionLayer(doc: CFDocument, sceneId: string, selection: readonly string[] = []): Layer | undefined {
	const found = sceneOf(doc, sceneId);
	if (!found) return undefined;
	const usable = (layer: Layer): boolean => layer.visible && !layer.locked && layer.role !== 'guide';
	for (const id of selection) {
		const location = findNode(doc, id);
		if (location?.sceneIndex !== found.index) continue;
		const layer = found.scene.layers[location.layerIndex]!;
		if (usable(layer)) return layer;
		break;
	}
	return [...found.scene.layers].reverse().find(usable);
}

/**
 * Whether removing `layer` would delete locked content: the layer is locked,
 * or a node in it (at any depth) is. The layers panel and
 * `EditorCommands.removeLayer` refuse such a layer, as the stage keeps
 * locked nodes when it deletes.
 */
export function layerHasLocks(layer: Layer): boolean {
	if (layer.locked) return true;
	const visit = (nodes: readonly Node[]): boolean => nodes.some((node) => node.locked || (node.type === 'group' && visit(node.children)));
	return visit(layer.children);
}

/** Whether "Use as mask" and "Release mask" apply to a selection (see {@link maskActionState}). */
export interface MaskActionState {
	/** interaction `planUseAsMask` is not `null`. */
	readonly canUseAsMask: boolean;
	/** interaction `releasableMasks` is not empty. */
	readonly canReleaseMask: boolean;
}

const maskStateCache = new WeakMap<CFDocument, { key: string; state: MaskActionState }>();

/**
 * Whether Use as mask / Release mask apply to `ids` in `doc` (the CF-205
 * rules: interaction `planUseAsMask` and `releasableMasks`). The last answer
 * per document is cached, so the Studio header and the Inspector, which
 * both show these actions, compute it once per document and selection
 * (both rules walk the document per selected node).
 */
export function maskActionState(doc: CFDocument, ids: readonly string[]): MaskActionState {
	const key = ids.join('\n');
	const cached = maskStateCache.get(doc);
	if (cached && cached.key === key) return cached.state;
	const state: MaskActionState = { canUseAsMask: planUseAsMask(doc, ids) !== null, canReleaseMask: releasableMasks(doc, ids).length > 0 };
	maskStateCache.set(doc, { key, state });
	return state;
}
