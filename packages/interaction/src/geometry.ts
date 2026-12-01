import {
	IDENTITY_MATRIX,
	applyMatrix,
	findScene,
	invertMatrix,
	localMatrix,
	multiplyMatrix,
	nodeBounds,
	nodeIntrinsicSize,
	pathBounds,
	resolveNodeState,
	textBoxHeight,
	unionRects,
	type CFDocument,
	type Layer,
	type Matrix,
	type Node,
	type NodeState,
	type Rect,
	type Scene,
	type TextMeasurer,
	type TextNode
} from '@canvasforge/core';

/** A point in scene px (or any 2D space named by the caller). */
export interface Point {
	x: number;
	y: number;
}

/**
 * A node of the scene with everything direct manipulation needs, evaluated at
 * one scene-local instant. Produced by {@link placeScene} / {@link placeNode}.
 */
export interface PlacedNode {
	/** The node (a frozen snapshot of the document). */
	readonly node: Node;
	/** The layer holding it (at any group depth). */
	readonly layer: Layer;
	/** Index of the layer in `scene.layers`. */
	readonly layerIndex: number;
	/** Ids of the ancestor groups, outermost first. Empty for a direct layer child. */
	readonly groupPath: readonly string[];
	/** Evaluated state at the instant (keyframes and effects applied), core `resolveNodeState`. */
	readonly state: NodeState;
	/** Intrinsic size in px that positions the pivot (core `nodeIntrinsicSize`; text height from the measurer when given). */
	readonly size: { readonly width: number; readonly height: number };
	/**
	 * The node's box in its own local coordinates: `{0, 0, width, height}` for
	 * sized nodes, the path bounds for paths, the union of the children's
	 * bounds for groups (`null` for a group with no bounded descendant).
	 */
	readonly localRect: Rect | null;
	/** Parent space to scene px (the product of the ancestor groups' local matrices; identity for a layer child). */
	readonly parentMatrix: Matrix;
	/** Node-local space to scene px (`parentMatrix × localMatrix`). */
	readonly worldMatrix: Matrix;
	/** Whether it is drawn: the layer, every ancestor and the node are visible and inside their clip windows. */
	readonly visible: boolean;
	/** Whether the layer, an ancestor group or the node is locked. */
	readonly locked: boolean;
}

/** Shared options of the scene walkers. */
export interface PlaceOptions {
	/** Measures text so `autoHeight` text gets its laid-out height. Without it, `node.height ?? 0` is used. */
	measurer?: TextMeasurer | undefined;
}

/** Text height function for core geometry helpers, or `undefined` without a measurer. */
export function textHeightFn(measurer: TextMeasurer | undefined): ((node: TextNode) => number) | undefined {
	return measurer === undefined ? undefined : (node) => textBoxHeight(node, measurer);
}

/** Path bounds that treat malformed path data as empty, like core `nodeBounds`. */
function safePathBounds(d: string): Rect {
	try {
		return pathBounds(d);
	} catch {
		return { x: 0, y: 0, width: 0, height: 0 };
	}
}

/**
 * Local box of a node (see {@link PlacedNode.localRect}).
 * @param localMs Scene-local time, ms.
 * @param sceneDurationMs Duration of the scene, ms (effects need it).
 */
export function nodeLocalRect(
	node: Node,
	size: { width: number; height: number },
	localMs: number,
	sceneDurationMs: number,
	measurer?: TextMeasurer
): Rect | null {
	// Audio nodes are never drawn (CF-304): no box, so no outline, handles, snapping or hit area.
	if (node.type === 'audio') return null;
	if (node.type === 'path') return safePathBounds(node.d);
	if (node.type === 'group') {
		const textHeight = textHeightFn(measurer);
		const rects: Rect[] = [];
		for (const child of node.children) {
			const rect = nodeBounds(child, localMs, sceneDurationMs, textHeight);
			if (rect) rects.push(rect);
		}
		return unionRects(rects);
	}
	return { x: 0, y: 0, width: size.width, height: size.height };
}

/** Intrinsic size of a node, with the laid-out height for text when a measurer is given. */
export function intrinsicSize(node: Node, measurer?: TextMeasurer): { width: number; height: number } {
	return nodeIntrinsicSize(node, textHeightFn(measurer));
}

/** The scene and its size (`scene.width ?? doc.width` by `scene.height ?? doc.height`), or `undefined`. */
export function sceneInfo(doc: CFDocument, sceneId: string): { scene: Scene; index: number; width: number; height: number } | undefined {
	const found = findScene(doc, sceneId);
	if (!found) return undefined;
	return { ...found, width: found.scene.width ?? doc.width, height: found.scene.height ?? doc.height };
}

function* placeChildren(
	children: readonly Node[],
	layer: Layer,
	layerIndex: number,
	groupPath: readonly string[],
	parentMatrix: Matrix,
	parentVisible: boolean,
	parentLocked: boolean,
	localMs: number,
	durationMs: number,
	measurer: TextMeasurer | undefined
): Generator<PlacedNode> {
	for (const node of children) {
		const state = resolveNodeState(node, localMs, durationMs);
		const size = intrinsicSize(node, measurer);
		const worldMatrix = multiplyMatrix(parentMatrix, localMatrix(state, size.width, size.height));
		const visible = parentVisible && state.visible;
		const locked = parentLocked || node.locked;
		yield {
			node,
			layer,
			layerIndex,
			groupPath,
			state,
			size,
			localRect: nodeLocalRect(node, size, localMs, durationMs, measurer),
			parentMatrix,
			worldMatrix,
			visible,
			locked
		};
		if (node.type === 'group') {
			yield* placeChildren(node.children, layer, layerIndex, [...groupPath, node.id], worldMatrix, visible, locked, localMs, durationMs, measurer);
		}
	}
}

/**
 * Every node of a scene in paint order (layers in order, each layer's
 * children bottom to top, a group's descendants right after the group),
 * evaluated at scene-local `localMs`. Yields nothing for an unknown scene.
 */
export function* placeScene(doc: CFDocument, sceneId: string, localMs: number, options: PlaceOptions = {}): Generator<PlacedNode> {
	const info = sceneInfo(doc, sceneId);
	if (!info) return;
	const { scene } = info;
	for (let layerIndex = 0; layerIndex < scene.layers.length; layerIndex++) {
		const layer = scene.layers[layerIndex]!;
		yield* placeChildren(layer.children, layer, layerIndex, [], IDENTITY_MATRIX, layer.visible, layer.locked, localMs, scene.durationMs, options.measurer);
	}
}

/** One node of a scene placed at `localMs` (see {@link PlacedNode}), or `undefined` when it is not in that scene. */
export function placeNode(doc: CFDocument, sceneId: string, localMs: number, id: string, options: PlaceOptions = {}): PlacedNode | undefined {
	for (const placed of placeScene(doc, sceneId, localMs, options)) if (placed.node.id === id) return placed;
	return undefined;
}

/** Map of every placed node of a scene by id (see {@link placeScene}). */
export function placeSceneById(doc: CFDocument, sceneId: string, localMs: number, options: PlaceOptions = {}): Map<string, PlacedNode> {
	const map = new Map<string, PlacedNode>();
	for (const placed of placeScene(doc, sceneId, localMs, options)) if (!map.has(placed.node.id)) map.set(placed.node.id, placed);
	return map;
}

/** Linear part of `m` applied to the vector `v` (no translation). */
export function applyLinear(m: Matrix, v: Point): Point {
	return { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y };
}

/** Inverse of the linear part of `m` applied to `v`, or `null` when singular. */
export function solveLinear(m: Matrix, v: Point): Point | null {
	const inverse = invertMatrix([m[0], m[1], m[2], m[3], 0, 0]);
	return inverse === null ? null : applyLinear(inverse, v);
}

/** `m` mapped over a point, as a {@link Point}. */
export function mapPoint(m: Matrix, p: Point): Point {
	return applyMatrix(m, p.x, p.y);
}

/** The inverse of `m` applied to `p`, or `null` when `m` is singular. */
export function unmapPoint(m: Matrix, p: Point): Point | null {
	const inverse = invertMatrix(m);
	return inverse === null ? null : applyMatrix(inverse, p.x, p.y);
}
