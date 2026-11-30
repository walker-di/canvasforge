import { IDENTITY_MATRIX, transformRectBounds, unionRects, type CFDocument, type Matrix, type Rect, type TextMeasurer } from '@canvasforge/core';
import { mapPoint, placeSceneById, type PlacedNode, type Point } from './geometry.js';

/** The eight resize handles, by compass direction (`n` = top edge of the box, `se` = bottom-right corner). */
export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** Every resize handle, corners first. */
export const RESIZE_HANDLES: readonly ResizeHandle[] = Object.freeze(['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w']);

/**
 * Direction of a handle in box-local terms: `x` is -1 (left edge), 0 (centre)
 * or 1 (right edge), `y` is -1 (top), 0 or 1 (bottom).
 */
export function handleDirection(handle: ResizeHandle): { x: -1 | 0 | 1; y: -1 | 0 | 1 } {
	const x = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0;
	const y = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0;
	return { x, y };
}

/** Whether a handle is a corner (moves two edges). */
export function isCorner(handle: ResizeHandle): boolean {
	return handle.length === 2;
}

/**
 * A box in scene px: a rectangle in its own local space mapped through an
 * affine matrix, so it can be rotated, skewed or flipped.
 */
export interface OrientedBox {
	/** Box-local space to scene px. Identity for an axis-aligned box. */
	readonly matrix: Matrix;
	/** The box in its local space. */
	readonly rect: Rect;
	/** Corners in scene px: local top-left, top-right, bottom-right, bottom-left (in that order, whatever the flips). */
	readonly corners: readonly [Point, Point, Point, Point];
	/** Centre in scene px. */
	readonly center: Point;
	/** Axis-aligned bounds in scene px. */
	readonly bounds: Rect;
}

/** Build an {@link OrientedBox} from a local rect and its matrix. */
export function orientedBox(matrix: Matrix, rect: Rect): OrientedBox {
	const corners: [Point, Point, Point, Point] = [
		mapPoint(matrix, { x: rect.x, y: rect.y }),
		mapPoint(matrix, { x: rect.x + rect.width, y: rect.y }),
		mapPoint(matrix, { x: rect.x + rect.width, y: rect.y + rect.height }),
		mapPoint(matrix, { x: rect.x, y: rect.y + rect.height })
	];
	return Object.freeze({
		matrix,
		rect,
		corners: Object.freeze(corners),
		center: mapPoint(matrix, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }),
		bounds: transformRectBounds(matrix, rect)
	});
}

/** Scene px position of a handle (or of the top-centre for `'rotate'`, before any offset) on a box. */
export function handlePoint(box: OrientedBox, handle: ResizeHandle): Point {
	const { x, y } = handleDirection(handle);
	const r = box.rect;
	return mapPoint(box.matrix, { x: r.x + ((x + 1) / 2) * r.width, y: r.y + ((y + 1) / 2) * r.height });
}

/** Oriented box of one placed node (its local box through its world matrix), or `null` for a node without a box. */
export function nodeBox(placed: PlacedNode): OrientedBox | null {
	return placed.localRect === null ? null : orientedBox(placed.worldMatrix, placed.localRect);
}

/** Options of {@link selectionBox}. */
export interface SelectionBoxOptions {
	/** Measures text so `autoHeight` text gets its laid-out height. Without it, `node.height ?? 0` is used. */
	measurer?: TextMeasurer | undefined;
}

/**
 * The selection box in scene px at scene-local `localMs`.
 *
 * - One node: its oriented box (rotation, skew and flips of the node and its
 *   ancestors; size from core `nodeIntrinsicSize`, with the laid-out text
 *   height when a measurer is given; a path's box is its path bounds; a
 *   group's box is the union of its children's bounds in group space).
 * - Several nodes: the axis-aligned union of their oriented boxes' bounds
 *   (identity matrix).
 *
 * Ids that are not in the scene, and nodes without a box (empty groups), are
 * ignored. Returns `null` when nothing is left.
 */
export function selectionBox(
	doc: CFDocument,
	sceneId: string,
	localMs: number,
	ids: readonly string[],
	options: SelectionBoxOptions = {}
): OrientedBox | null {
	const placed = placeSceneById(doc, sceneId, localMs, { measurer: options.measurer });
	const boxes: OrientedBox[] = [];
	for (const id of new Set(ids)) {
		const item = placed.get(id);
		const box = item ? nodeBox(item) : null;
		if (box) boxes.push(box);
	}
	return boxOfBoxes(boxes);
}

/** One box unchanged, several boxes as the axis-aligned union of their bounds, none as `null`. */
export function boxOfBoxes(boxes: readonly OrientedBox[]): OrientedBox | null {
	if (boxes.length === 0) return null;
	if (boxes.length === 1) return boxes[0]!;
	return orientedBox(IDENTITY_MATRIX, unionRects(boxes.map((box) => box.bounds))!);
}
