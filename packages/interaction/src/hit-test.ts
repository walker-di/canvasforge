import { sceneMasks, type CFDocument, type NodeMask, type Rect, type TextMeasurer } from '@canvasforge/core';
import { mapPoint, placeScene, sceneInfo, unmapPoint, type PlacedNode, type Point } from './geometry.js';

/** Options of {@link hitTest} and {@link marqueeHits}. */
export interface HitTestOptions {
	/** Measures text so `autoHeight` text gets its laid-out height. Without it, `node.height ?? 0` is used. */
	measurer?: TextMeasurer | undefined;
	/**
	 * A group the user has entered (double-click): nodes inside it resolve to
	 * its direct children instead of the outermost group. Nodes outside it
	 * still resolve to their top-level node.
	 */
	enteredGroupId?: string | null | undefined;
	/** `hitTest` only: pick the deepest (leaf) node directly, ignoring groups (Ctrl/Cmd-click). */
	deep?: boolean | undefined;
}

/** Whether a node can be picked at all: drawn (layer, ancestors and node visible, inside clip windows) and not locked. */
export function isSelectable(placed: PlacedNode): boolean {
	return placed.visible && !placed.locked;
}

/**
 * The id a hit on `placed` resolves to under the level rules: the node
 * itself when `deep`; the direct child of `enteredGroupId` on its ancestor
 * chain when it is inside that group; otherwise its outermost group (the
 * top-level child of the layer), or the node itself at the top level.
 */
export function resolvePick(placed: PlacedNode, enteredGroupId: string | null | undefined, deep: boolean): string {
	if (deep) return placed.node.id;
	const path = placed.groupPath;
	if (enteredGroupId) {
		const at = path.indexOf(enteredGroupId);
		if (at >= 0) return path[at + 1] ?? placed.node.id;
	}
	return path[0] ?? placed.node.id;
}

/**
 * Masks of a scene at an instant, for picking what is drawn (core
 * `sceneMasks`): mask targets are never drawn, masked nodes only where their
 * target covers (inverse: where it does not).
 */
interface MaskView {
	readonly targets: ReadonlySet<string>;
	readonly links: ReadonlyMap<string, NodeMask>;
	readonly byId: ReadonlyMap<string, PlacedNode>;
}

/** The {@link MaskView} of a placed scene, or `null` when it has no masks (the common case costs nothing more). */
function maskView(doc: CFDocument, sceneId: string, placed: readonly PlacedNode[]): MaskView | null {
	const info = sceneInfo(doc, sceneId);
	if (!info) return null;
	const { links, targets } = sceneMasks(info.scene);
	if (links.size === 0 && targets.size === 0) return null;
	const byId = new Map<string, PlacedNode>();
	for (const item of placed) if (!byId.has(item.node.id)) byId.set(item.node.id, item);
	return { targets, links, byId };
}

/**
 * Whether a mask target masks at this instant: its own `visible` flag and
 * clip window and those of its groups count, its layer's visibility does not
 * (core `NodeMask`).
 */
function targetShown(target: PlacedNode, byId: ReadonlyMap<string, PlacedNode>): boolean {
	return target.state.visible && target.groupPath.every((id) => byId.get(id)?.state.visible !== false);
}

/** The masks that clip `placed`: its own and those of its ancestor groups. */
function masksOf(placed: PlacedNode, view: MaskView): { mask: NodeMask; target: PlacedNode | undefined }[] {
	const out: { mask: NodeMask; target: PlacedNode | undefined }[] = [];
	for (const id of [...placed.groupPath, placed.node.id]) {
		const mask = view.links.get(id);
		if (mask !== undefined) out.push({ mask, target: view.byId.get(mask.nodeId) });
	}
	return out;
}

/**
 * Whether `point` is inside the area the masks of `placed` let through. A
 * target covers its hit area ({@link containsPoint}: ellipses exactly, other
 * shapes and paths by their box) while it is shown; a target that is not
 * shown covers nothing.
 */
function maskLetsThrough(placed: PlacedNode, point: Point, view: MaskView): boolean {
	for (const { mask, target } of masksOf(placed, view)) {
		const covered = target !== undefined && targetShown(target, view.byId) && containsPoint(target, point);
		if (covered === (mask.inverse === true)) return false;
	}
	return true;
}

/**
 * Whether scene point `point` is inside the drawn area of a leaf node:
 * ellipse shapes exactly (the ellipse inscribed in the box), every other leaf
 * by its oriented box (closed: edges count). A stroked path's box is grown by
 * half the stroke width on every side, so a straight horizontal or vertical
 * line (a box of zero height or width) is hit along its stroke. Groups and
 * other zero-size boxes never contain a point.
 */
export function containsPoint(placed: PlacedNode, point: Point): boolean {
	const { node } = placed;
	let localRect = placed.localRect;
	if (node.type === 'group' || localRect === null) return false;
	if (node.type === 'path' && node.stroke !== undefined && node.stroke.width > 0) {
		const half = node.stroke.width / 2;
		localRect = { x: localRect.x - half, y: localRect.y - half, width: localRect.width + 2 * half, height: localRect.height + 2 * half };
	}
	if (localRect.width <= 0 || localRect.height <= 0) return false;
	const local = unmapPoint(placed.worldMatrix, point);
	if (local === null) return false;
	if (node.type === 'shape' && node.shape === 'ellipse') {
		const rx = localRect.width / 2;
		const ry = localRect.height / 2;
		const dx = (local.x - (localRect.x + rx)) / rx;
		const dy = (local.y - (localRect.y + ry)) / ry;
		return dx * dx + dy * dy <= 1;
	}
	return (
		local.x >= localRect.x &&
		local.x <= localRect.x + localRect.width &&
		local.y >= localRect.y &&
		local.y <= localRect.y + localRect.height
	);
}

/**
 * Topmost selectable node under scene point `point` (scene px, the scene's
 * own coordinates) at scene-local `localMs`, or `null`.
 *
 * Masks (core `NodeMask`) count as drawn: a mask target is never hit (it is
 * not drawn as content), and a masked node, or a node inside a masked group,
 * is hit only where its mask target covers the point (inverse mask: where it
 * does not). Target coverage uses the same geometry as {@link containsPoint}.
 *
 * Geometry comes from core (`resolveNodeState`, `localMatrix`, the node's
 * intrinsic size), never from renderer display objects. Leaves are tested
 * from the top of the paint order down (later layers above earlier ones, a
 * layer's last child on top); a group is hit through its descendants.
 * Excluded: hidden layers, locked layers, invisible nodes (their own
 * `visible`, an invisible ancestor group, or outside a clip window at
 * `localMs`) and locked nodes (or inside a locked group). Audio nodes have no
 * box and are never hit.
 *
 * The hit leaf resolves to an id with {@link resolvePick}: by default the
 * outermost group, inside `enteredGroupId` its direct child, with `deep` the
 * leaf itself.
 */
export function hitTest(doc: CFDocument, sceneId: string, localMs: number, point: Point, options: HitTestOptions = {}): string | null {
	const placed = [...placeScene(doc, sceneId, localMs, { measurer: options.measurer })];
	const masks = maskView(doc, sceneId, placed);
	for (let index = placed.length - 1; index >= 0; index--) {
		const item = placed[index]!;
		if (!isSelectable(item) || !containsPoint(item, point)) continue;
		if (masks !== null && (masks.targets.has(item.node.id) || !maskLetsThrough(item, point, masks))) continue;
		return resolvePick(item, options.enteredGroupId, options.deep === true);
	}
	return null;
}

/** The four corners of a node's local box mapped to scene px (nw, ne, se, sw of the local box), or `null` without a box. */
export function worldCorners(placed: PlacedNode): [Point, Point, Point, Point] | null {
	const r = placed.localRect;
	if (r === null) return null;
	const m = placed.worldMatrix;
	return [
		mapPoint(m, { x: r.x, y: r.y }),
		mapPoint(m, { x: r.x + r.width, y: r.y }),
		mapPoint(m, { x: r.x + r.width, y: r.y + r.height }),
		mapPoint(m, { x: r.x, y: r.y + r.height })
	];
}

/** Separating-axis test: does the convex quad `quad` intersect the axis-aligned `rect` (touching counts)? */
export function quadIntersectsRect(quad: readonly Point[], rect: Rect): boolean {
	const box = [
		{ x: rect.x, y: rect.y },
		{ x: rect.x + rect.width, y: rect.y },
		{ x: rect.x + rect.width, y: rect.y + rect.height },
		{ x: rect.x, y: rect.y + rect.height }
	];
	const axes: Point[] = [
		{ x: 1, y: 0 },
		{ x: 0, y: 1 }
	];
	for (let i = 0; i < quad.length; i++) {
		const a = quad[i]!;
		const b = quad[(i + 1) % quad.length]!;
		const edge = { x: b.x - a.x, y: b.y - a.y };
		if (edge.x !== 0 || edge.y !== 0) axes.push({ x: -edge.y, y: edge.x });
	}
	for (const axis of axes) {
		let minA = Infinity;
		let maxA = -Infinity;
		for (const p of quad) {
			const v = p.x * axis.x + p.y * axis.y;
			minA = Math.min(minA, v);
			maxA = Math.max(maxA, v);
		}
		let minB = Infinity;
		let maxB = -Infinity;
		for (const p of box) {
			const v = p.x * axis.x + p.y * axis.y;
			minB = Math.min(minB, v);
			maxB = Math.max(maxB, v);
		}
		if (maxA < minB || maxB < minA) return false;
	}
	return true;
}

/**
 * Whether `placed` is a candidate at the current selection level: a direct
 * child of `enteredGroupId` when set, otherwise a top-level child of its layer.
 */
export function isAtLevel(placed: PlacedNode, enteredGroupId: string | null | undefined): boolean {
	if (enteredGroupId) return placed.groupPath[placed.groupPath.length - 1] === enteredGroupId;
	return placed.groupPath.length === 0;
}

/**
 * Ids of the selectable nodes at the current level (see {@link isAtLevel};
 * same exclusions as {@link hitTest}) whose oriented box, in scene px,
 * intersects the axis-aligned `rect` (scene px; touching counts). Paint
 * order (bottom first). Groups use the box of their children's bounds;
 * nodes without a box (empty groups) never match. A zero-size `rect` is a
 * point test against the boxes.
 *
 * Masks: mask targets never match (they are not drawn). A node clipped by a
 * normal mask (its own or an ancestor group's) matches only when `rect` also
 * meets the box of each shown mask target; a target that is not shown hides
 * the node, so it never matches. Inverse masks do not narrow the box.
 */
export function marqueeHits(doc: CFDocument, sceneId: string, localMs: number, rect: Rect, options: HitTestOptions = {}): string[] {
	const ids: string[] = [];
	const normalized = normalizeRect(rect);
	const placed = [...placeScene(doc, sceneId, localMs, { measurer: options.measurer })];
	const masks = maskView(doc, sceneId, placed);
	const meets = (item: PlacedNode): boolean => {
		const corners = worldCorners(item);
		return corners !== null && quadIntersectsRect(corners, normalized);
	};
	for (const item of placed) {
		if (!isAtLevel(item, options.enteredGroupId) || !isSelectable(item) || !meets(item)) continue;
		if (masks !== null) {
			if (masks.targets.has(item.node.id)) continue;
			const clipped = masksOf(item, masks).some(
				({ mask, target }) => mask.inverse !== true && (target === undefined || !targetShown(target, masks.byId) || !meets(target))
			);
			if (clipped) continue;
		}
		ids.push(item.node.id);
	}
	return ids;
}

/** `rect` with a non-negative width and height (a rect dragged up or left has negative ones). */
export function normalizeRect(rect: Rect): Rect {
	const x = rect.width < 0 ? rect.x + rect.width : rect.x;
	const y = rect.height < 0 ? rect.y + rect.height : rect.y;
	return { x, y, width: Math.abs(rect.width), height: Math.abs(rect.height) };
}

/**
 * Ids of every selectable node at the current level (see {@link isAtLevel}),
 * in paint order: what Ctrl/Cmd-A selects. Mask targets are included (unlike
 * {@link hitTest} and {@link marqueeHits}), so moving everything keeps each
 * mask aligned with the content it clips.
 */
export function selectableAtLevel(doc: CFDocument, sceneId: string, localMs: number, options: HitTestOptions = {}): string[] {
	const ids: string[] = [];
	for (const placed of placeScene(doc, sceneId, localMs, { measurer: options.measurer })) {
		if (isAtLevel(placed, options.enteredGroupId) && isSelectable(placed)) ids.push(placed.node.id);
	}
	return ids;
}
