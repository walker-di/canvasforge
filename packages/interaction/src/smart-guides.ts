import { sceneMasks, type CFDocument, type Rect, type TextMeasurer } from '@canvasforge/core';
import { applyLinear, mapPoint, placeScene, sceneInfo, solveLinear, type Point } from './geometry.js';
import { handleDirection, handlePoint, isCorner, nodeBox, type OrientedBox, type ResizeHandle } from './selection-box.js';
import type { Modifiers, SnapHook, SnapProposal } from './transform-math.js';

/** Snap distance in screen (CSS) px; divided by the view scale to get scene px. */
export const SNAP_THRESHOLD_PX = 6;

/** Two positions closer than this (scene px) count as the same line: a guide is drawn for every exact match. */
const SAME_EPS = 1e-6;

/** `x`: vertical lines (left / centre / right). `y`: horizontal lines (top / middle / bottom). */
export type SnapAxis = 'x' | 'y';

/** Which line of a box: its start edge (left / top), centre, or end edge (right / bottom). */
export type SnapFeature = 'start' | 'centre' | 'end';

/** One candidate line a dragged box can snap to, scene px. */
export interface SnapLine {
	/** `x`: a vertical line at `x = value`; `y`: a horizontal line at `y = value`. */
	readonly axis: SnapAxis;
	/** Position on `axis`, scene px. */
	readonly value: number;
	/** The box line it comes from. */
	readonly feature: SnapFeature;
	/** Node id it comes from, or `null` for the scene canvas. */
	readonly source: string | null;
	/** Extent of the source box on the other axis (where a guide along this line starts). */
	readonly from: number;
	/** Extent of the source box on the other axis (where a guide along this line ends). */
	readonly to: number;
}

/** A node box that takes part in equal-spacing hints. */
export interface SnapBox {
	/** Node id. */
	readonly id: string;
	/** Axis-aligned bounds, scene px. */
	readonly rect: Rect;
}

/** Everything a drag can snap to, collected once per gesture by {@link collectSnapTargets}. */
export interface SnapTargets {
	/** Vertical lines: canvas left / centre / right first, then every target node's left / centre / right, in paint order. */
	readonly x: readonly SnapLine[];
	/** Horizontal lines, in the same order. */
	readonly y: readonly SnapLine[];
	/** Target node bounds (not the canvas), in paint order, for equal spacing. */
	readonly boxes: readonly SnapBox[];
}

/** A guide line to draw, scene px. */
export interface SmartGuide {
	/** `x`: a vertical line at `x = position` from `y = from` to `y = to`; `y`: a horizontal one. */
	readonly axis: SnapAxis;
	/** Position on `axis`. */
	readonly position: number;
	/** Start on the other axis (spans the aligned targets and the dragged box). */
	readonly from: number;
	/** End on the other axis. */
	readonly to: number;
}

/** One gap of an equal-spacing hint, scene px. */
export interface SpacingSegment {
	/** Gap start on the hint's axis. */
	readonly from: number;
	/** Gap end on the hint's axis. */
	readonly to: number;
	/** Position on the other axis where the gap marker is drawn (middle of the two boxes' overlap). */
	readonly at: number;
}

/** Equal gaps found by a move (two segments of the same length). */
export interface SpacingHint {
	/** `x`: horizontal gaps; `y`: vertical gaps. */
	readonly axis: SnapAxis;
	/** The common gap, scene px. */
	readonly gap: number;
	/** The equal gaps. */
	readonly segments: readonly SpacingSegment[];
}

/** Outcome of a snap: the adjusted delta and what to draw. */
export interface SnapResult {
	/** Pointer delta (scene px) to apply. */
	readonly delta: Point;
	/** Alignment guides (exact matches after snapping). */
	readonly guides: readonly SmartGuide[];
	/** Equal-spacing hints. */
	readonly spacing: readonly SpacingHint[];
}

/** Options of {@link collectSnapTargets}. */
export interface CollectSnapTargetsOptions {
	/** Measures text so `autoHeight` text gets its laid-out height. */
	measurer?: TextMeasurer | undefined;
}

const NO_GUIDES: readonly SmartGuide[] = Object.freeze([]);
const NO_SPACING: readonly SpacingHint[] = Object.freeze([]);

function freezeResult(delta: Point, guides: readonly SmartGuide[], spacing: readonly SpacingHint[]): SnapResult {
	return Object.freeze({ delta: Object.freeze({ x: delta.x, y: delta.y }), guides: Object.freeze(guides), spacing: Object.freeze(spacing) });
}

function lo(r: Rect, axis: SnapAxis): number {
	return axis === 'x' ? r.x : r.y;
}
function size(r: Rect, axis: SnapAxis): number {
	return axis === 'x' ? r.width : r.height;
}
function hi(r: Rect, axis: SnapAxis): number {
	return lo(r, axis) + size(r, axis);
}
function other(axis: SnapAxis): SnapAxis {
	return axis === 'x' ? 'y' : 'x';
}

function linesOf(rect: Rect, axis: SnapAxis, source: string | null): SnapLine[] {
	const cross = other(axis);
	const from = lo(rect, cross);
	const to = hi(rect, cross);
	const start = lo(rect, axis);
	const extent = size(rect, axis);
	return [
		Object.freeze({ axis, value: start, feature: 'start' as const, source, from, to }),
		Object.freeze({ axis, value: start + extent / 2, feature: 'centre' as const, source, from, to }),
		Object.freeze({ axis, value: start + extent, feature: 'end' as const, source, from, to })
	];
}

/**
 * Collect the snap targets of a drag of `ids` (pure). Call it once when the
 * gesture starts, with the start document.
 *
 * - The scene canvas (`scene.width ?? doc.width` by `scene.height ?? doc.height`):
 *   left / centre / right and top / middle / bottom.
 * - The axis-aligned bounds (edges and centres) of every other node that is
 *   drawn at `localMs` (visible layer, visible ancestors and node, inside its
 *   clip window) and has a non-empty box. Excluded: the selected nodes that
 *   move (not locked), their descendants (they move with them) and their
 *   ancestor groups (their bounds follow the drag). Locked nodes are targets,
 *   selected ones included (a drag never moves them). Nodes on `guide`-role
 *   layers are targets too: the editor draws guide layers while editing
 *   (they are hidden only in exports), so what the user sees is what snaps.
 *   Groups are targets as a whole, and so are their children. Mask targets
 *   (core `sceneMasks`) are not: they are never drawn as content.
 */
export function collectSnapTargets(
	doc: CFDocument,
	sceneId: string,
	localMs: number,
	ids: readonly string[],
	options: CollectSnapTargetsOptions = {}
): SnapTargets {
	const info = sceneInfo(doc, sceneId);
	if (!info) return Object.freeze({ x: Object.freeze([]), y: Object.freeze([]), boxes: Object.freeze([]) });
	const placed = [...placeScene(doc, sceneId, localMs, { measurer: options.measurer })];
	// Only the selected nodes that move are left out: a locked member of the selection stays where it is.
	const selected = new Set(placed.filter((item) => ids.includes(item.node.id) && !item.locked).map((item) => item.node.id));
	const ancestors = new Set<string>();
	for (const item of placed) if (selected.has(item.node.id)) for (const id of item.groupPath) ancestors.add(id);
	const canvas: Rect = { x: 0, y: 0, width: info.width, height: info.height };
	const x: SnapLine[] = linesOf(canvas, 'x', null);
	const y: SnapLine[] = linesOf(canvas, 'y', null);
	const boxes: SnapBox[] = [];
	const maskTargets = sceneMasks(info.scene).targets;
	for (const item of placed) {
		const id = item.node.id;
		if (!item.visible || maskTargets.has(id) || selected.has(id) || ancestors.has(id) || item.groupPath.some((g) => selected.has(g))) continue;
		const box = nodeBox(item);
		if (box === null) continue;
		const rect = box.bounds;
		if (rect.width === 0 && rect.height === 0) continue;
		x.push(...linesOf(rect, 'x', id));
		y.push(...linesOf(rect, 'y', id));
		boxes.push(Object.freeze({ id, rect: Object.freeze({ ...rect }) }));
	}
	return Object.freeze({ x: Object.freeze(x), y: Object.freeze(y), boxes: Object.freeze(boxes) });
}

/** A line of the dragged box that can snap: its position now and how it moves per unit of delta (+1, or -1 for the far edge of an Alt resize). */
interface Moving {
	readonly position: number;
	readonly feature: SnapFeature;
	readonly sign: 1 | -1;
}

interface Match {
	/** Scene px between the moving line and the target. */
	readonly distance: number;
	/** 0 edge-to-edge, 1 one centre involved, 2 centre-to-centre. */
	readonly rank: number;
	readonly target: SnapLine;
	readonly order: number;
	/** Change to the delta component that lands the line exactly on the target. */
	readonly correction: number;
}

/** Strictly better under the tie rules: smaller distance, then fewer centres (edges first), then lower target position, then list order. */
function better(a: Match, b: Match): boolean {
	if (Math.abs(a.distance - b.distance) > SAME_EPS) return a.distance < b.distance;
	if (a.rank !== b.rank) return a.rank < b.rank;
	if (a.target.value !== b.target.value) return a.target.value < b.target.value;
	return a.order < b.order;
}

function bestMatch(lines: readonly SnapLine[], moving: readonly Moving[], threshold: number): Match | null {
	let best: Match | null = null;
	let order = 0;
	for (const line of moving) {
		for (const target of lines) {
			const gap = target.value - line.position;
			const distance = Math.abs(gap);
			const index = order++;
			if (distance > threshold) continue;
			const match: Match = {
				distance,
				rank: (line.feature === 'centre' ? 1 : 0) + (target.feature === 'centre' ? 1 : 0),
				target,
				order: index,
				correction: gap * line.sign
			};
			if (best === null || better(match, best)) best = match;
		}
	}
	return best;
}

/**
 * Guides for every exact match between `positions` (lines of the dragged box
 * after snapping) and the targets on `axis`; one guide per position, spanning
 * the matched targets and the dragged box (`span`, on the other axis).
 */
function guidesFor(lines: readonly SnapLine[], positions: readonly number[], span: [number, number], axis: SnapAxis): SmartGuide[] {
	const byPosition = new Map<number, { position: number; from: number; to: number }>();
	for (const position of positions) {
		for (const target of lines) {
			if (Math.abs(target.value - position) > SAME_EPS) continue;
			let entry: { position: number; from: number; to: number } | undefined;
			for (const [key, value] of byPosition) if (Math.abs(key - target.value) <= SAME_EPS) entry = value;
			if (!entry) {
				entry = { position: target.value, from: span[0], to: span[1] };
				byPosition.set(target.value, entry);
			}
			entry.from = Math.min(entry.from, target.from);
			entry.to = Math.max(entry.to, target.to);
		}
	}
	return [...byPosition.values()].sort((a, b) => a.position - b.position).map((g) => Object.freeze({ axis, position: g.position, from: g.from, to: g.to }));
}

function boxLines(rect: Rect, axis: SnapAxis): Moving[] {
	const start = lo(rect, axis);
	const extent = size(rect, axis);
	return [
		{ position: start, feature: 'start', sign: 1 },
		{ position: start + extent / 2, feature: 'centre', sign: 1 },
		{ position: start + extent, feature: 'end', sign: 1 }
	];
}

function translated(rect: Rect, delta: Point): Rect {
	return { x: rect.x + delta.x, y: rect.y + delta.y, width: rect.width, height: rect.height };
}

/** Length of the overlap of two rects on `axis` (negative when apart). */
function overlap(a: Rect, b: Rect, axis: SnapAxis): number {
	return Math.min(hi(a, axis), hi(b, axis)) - Math.max(lo(a, axis), lo(b, axis));
}

/** Middle of the overlap of two rects on `axis` (or of their centres when they do not overlap). */
function overlapMiddle(a: Rect, b: Rect, axis: SnapAxis): number {
	if (overlap(a, b, axis) >= 0) return (Math.max(lo(a, axis), lo(b, axis)) + Math.min(hi(a, axis), hi(b, axis))) / 2;
	return (lo(a, axis) + size(a, axis) / 2 + lo(b, axis) + size(b, axis) / 2) / 2;
}

interface SpacingCandidate {
	readonly distance: number;
	readonly correction: number;
	/** The gap segments once the moving box sits at `final`. */
	readonly hint: (final: Rect) => SpacingHint;
}

function segment(a: Rect, b: Rect, axis: SnapAxis): SpacingSegment {
	return Object.freeze({ from: hi(a, axis), to: lo(b, axis), at: overlapMiddle(a, b, other(axis)) });
}

/**
 * Equal-spacing candidate of a moving box on `axis` (see {@link snapMove}).
 * Neighbours are target boxes that overlap the moving box on the other axis
 * (by more than 0 px). The nearest neighbour before it (`before`: the one
 * whose end edge is greatest among those ending before the moving box's start
 * plus the threshold) and after it (`after`, symmetric) give three cases:
 *
 * 1. between `before` and `after`: centre the box in the free space (both gaps equal);
 * 2. after a pair `before2`, `before`: the gap to `before` equals the gap between them;
 * 3. before a pair `after`, `after2`: symmetric.
 *
 * The candidate needing the smallest move within `threshold` wins (ties in
 * that order).
 */
function spacingCandidate(boxes: readonly SnapBox[], moved: Rect, axis: SnapAxis, threshold: number): SpacingCandidate | null {
	const cross = other(axis);
	const neighbours = boxes.map((b) => b.rect).filter((r) => size(r, axis) > 0 && overlap(r, moved, cross) > 0);
	const start = lo(moved, axis);
	const end = hi(moved, axis);
	const extent = size(moved, axis);
	/** Nearest box ending at or before `limit` (greatest end, then greatest start). */
	const nearestBefore = (limit: number, among: readonly Rect[]): Rect | null => {
		let best: Rect | null = null;
		for (const r of among) {
			if (hi(r, axis) > limit) continue;
			if (best === null || hi(r, axis) > hi(best, axis) || (hi(r, axis) === hi(best, axis) && lo(r, axis) > lo(best, axis))) best = r;
		}
		return best;
	};
	/** Nearest box starting at or after `limit` (least start, then least end). */
	const nearestAfter = (limit: number, among: readonly Rect[]): Rect | null => {
		let best: Rect | null = null;
		for (const r of among) {
			if (lo(r, axis) < limit) continue;
			if (best === null || lo(r, axis) < lo(best, axis) || (lo(r, axis) === lo(best, axis) && hi(r, axis) < hi(best, axis))) best = r;
		}
		return best;
	};
	const before = nearestBefore(start + threshold, neighbours.filter((r) => lo(r, axis) < start));
	const after = nearestAfter(end - threshold, neighbours.filter((r) => hi(r, axis) > end));
	const candidates: SpacingCandidate[] = [];
	const add = (targetStart: number, hint: (final: Rect) => SpacingHint): void => {
		const correction = targetStart - start;
		if (Math.abs(correction) <= threshold) candidates.push({ distance: Math.abs(correction), correction, hint });
	};
	const make = (gap: number, segments: SpacingSegment[]): SpacingHint => Object.freeze({ axis, gap, segments: Object.freeze(segments) });
	if (before && after) {
		const free = lo(after, axis) - hi(before, axis) - extent;
		if (free >= 0) add(hi(before, axis) + free / 2, (f) => make(free / 2, [segment(before, f, axis), segment(f, after, axis)]));
	}
	if (before) {
		const before2 = nearestBefore(lo(before, axis), neighbours.filter((r) => r !== before));
		if (before2) {
			const gap = lo(before, axis) - hi(before2, axis);
			add(hi(before, axis) + gap, (f) => make(gap, [segment(before2, before, axis), segment(before, f, axis)]));
		}
	}
	if (after) {
		const after2 = nearestAfter(hi(after, axis), neighbours.filter((r) => r !== after));
		if (after2) {
			const gap = lo(after2, axis) - hi(after, axis);
			add(lo(after, axis) - gap - extent, (f) => make(gap, [segment(f, after, axis), segment(after, after2, axis)]));
		}
	}
	let best: SpacingCandidate | null = null;
	for (const c of candidates) if (best === null || c.distance < best.distance - SAME_EPS) best = c;
	return best;
}

/** Options of {@link snapMove}. */
export interface SnapMoveOptions {
	/** Snap distance, scene px. */
	threshold: number;
	/** Axis held by the Shift axis lock: it never snaps and its delta stays as given. */
	lockedAxis?: SnapAxis | null | undefined;
}

/**
 * Snap a move (pure). `bounds` is the axis-aligned bounds of the dragged
 * selection at the start of the drag, `delta` the pointer delta (after the
 * Shift axis lock). Per free axis independently, the box's start edge,
 * centre and end edge are compared with every target line; the closest
 * within `threshold` wins (ties: smaller distance, then edge-to-edge over
 * anything involving a centre, then the lower target position, then target
 * order) and the delta is corrected so that line lands exactly on it. An
 * equal-spacing candidate (see the spacing rules in the module docs)
 * replaces the alignment on that axis only when it needs a strictly smaller
 * move. Guides are reported for every exact match after snapping; spacing
 * hints for the spacing used, or, on an axis where an alignment won, for an
 * equal spacing the final position satisfies exactly.
 */
export function snapMove(targets: SnapTargets, bounds: Rect, delta: Point, options: SnapMoveOptions): SnapResult {
	const threshold = options.threshold;
	const moved = translated(bounds, delta);
	const out = { x: delta.x, y: delta.y };
	const used: { axis: SnapAxis; candidate: SpacingCandidate }[] = [];
	for (const axis of ['x', 'y'] as const) {
		if (options.lockedAxis === axis) continue;
		const align = bestMatch(targets[axis], boxLines(moved, axis), threshold);
		const spacing = spacingCandidate(targets.boxes, moved, axis, threshold);
		if (spacing && (align === null || spacing.distance < align.distance - SAME_EPS)) {
			out[axis] += spacing.correction;
			used.push({ axis, candidate: spacing });
		} else if (align) {
			out[axis] += align.correction;
		}
	}
	const final = translated(bounds, out);
	const guides: SmartGuide[] = [];
	const spacing: SpacingHint[] = [];
	for (const axis of ['x', 'y'] as const) {
		if (options.lockedAxis === axis) continue;
		const cross = other(axis);
		guides.push(...guidesFor(targets[axis], boxLines(final, axis).map((m) => m.position), [lo(final, cross), hi(final, cross)], axis));
		const usedHere = used.find((u) => u.axis === axis);
		if (usedHere) {
			spacing.push(usedHere.candidate.hint(final));
			continue;
		}
		// An alignment won, but the box may still sit exactly at equal spacing: report that too.
		const exact = spacingCandidate(targets.boxes, final, axis, threshold);
		if (exact && exact.distance <= SAME_EPS) spacing.push(exact.hint(final));
	}
	return freezeResult(out, guides, spacing);
}

/** How a local axis of an axis-aligned box maps to scene: which scene axis and with which sign. */
interface AxisMap {
	readonly scene: SnapAxis;
	readonly sign: 1 | -1;
}

/** Local x / y of `matrix` mapped onto scene axes, or `null` when the box is rotated off a multiple of 90 degrees or skewed. */
function axisAlignment(matrix: OrientedBox['matrix']): [AxisMap, AxisMap] | null {
	const [a, b, c, d] = matrix;
	const tol = 1e-9 * (Math.abs(a) + Math.abs(b) + Math.abs(c) + Math.abs(d));
	const s = (v: number): 1 | -1 => (v < 0 ? -1 : 1);
	if (Math.abs(b) <= tol && Math.abs(c) <= tol && a !== 0 && d !== 0) return [{ scene: 'x', sign: s(a) }, { scene: 'y', sign: s(d) }];
	if (Math.abs(a) <= tol && Math.abs(d) <= tol && b !== 0 && c !== 0) return [{ scene: 'y', sign: s(b) }, { scene: 'x', sign: s(c) }];
	return null;
}

/**
 * Snap a resize (pure). Only the edges the handle moves snap (with Alt both
 * edges of each moved axis, which move symmetrically), to the closest target
 * line within `threshold` (same tie rules as {@link snapMove}); the delta is
 * corrected so the edge lands exactly on the target.
 *
 * Snapping applies only when `box` is axis-aligned in the scene: a
 * multi-selection box, or one node whose box maps to the scene with a
 * rotation that is a multiple of 90 degrees and no skew (a node rotated 90
 * degrees resizes its local x along the scene's y). Otherwise the delta is
 * returned unchanged. Ctrl/Cmd disables snapping. With Shift on a corner
 * (aspect ratio kept), the edges are placed where the ratio puts them (the
 * resize factor of larger magnitude drives both axes, as in
 * `computeTransform`), not at the pointer; only the axis whose edge is then
 * closer to a target snaps, and the other axis's delta is set so both resize
 * factors are equal. With `lockHeight` (one `autoHeight` text node, whose
 * height follows its layout) the local y edges never snap and Shift keeps no
 * ratio, matching `computeTransform`. The resize itself is computed by
 * `computeTransform`, which also clamps sizes to 1 px; the snap does not know
 * about that.
 */
export function snapResize(
	targets: SnapTargets,
	box: OrientedBox,
	handle: ResizeHandle,
	delta: Point,
	modifiers: Readonly<Modifiers>,
	threshold: number,
	options: { lockHeight?: boolean | undefined } = {}
): SnapResult {
	const unchanged = freezeResult(delta, NO_GUIDES, NO_SPACING);
	if (modifiers.ctrl === true) return unchanged;
	const maps = axisAlignment(box.matrix);
	if (maps === null) return unchanged;
	const dir = handleDirection(handle);
	const alt = modifiers.alt === true;
	const lockHeight = options.lockHeight === true;
	const r = box.rect;
	const local = [
		{ d: dir.x, extent: r.width, map: maps[0] },
		{ d: dir.y, extent: r.height, map: maps[1] }
	] as const;
	/** Moving and (with Alt) mirrored edges per scene axis, at the start of the drag. */
	const edges: Partial<Record<SnapAxis, { move: number; opposite: number }>> = {};
	for (const [index, axisInfo] of local.entries()) {
		if (axisInfo.d === 0 || axisInfo.extent === 0 || (index === 1 && lockHeight)) continue;
		const moving = handlePoint(box, handle);
		const oppositeLocal = index === 0 ? { x: axisInfo.d === 1 ? r.x : r.x + r.width, y: r.y } : { x: r.x, y: axisInfo.d === 1 ? r.y : r.y + r.height };
		const opposite = mapPoint(box.matrix, oppositeLocal);
		edges[axisInfo.map.scene] = { move: moving[axisInfo.map.scene], opposite: opposite[axisInfo.map.scene] };
	}
	const movingAt = (axis: SnapAxis, d: Point): Moving[] => {
		const e = edges[axis]!;
		const list: Moving[] = [{ position: e.move + d[axis], feature: 'start', sign: 1 }];
		if (alt) list.push({ position: e.opposite - d[axis], feature: 'start', sign: -1 });
		return list;
	};
	const k = alt ? 2 : 1;
	/** Scene delta that resizes both local axes by `factor` (the ratio-locked resize). */
	const deltaForFactor = (factor: number): Point => {
		const lv = local.map((a) => ((factor - 1) * a.extent) / (k * a.d));
		return applyLinear(box.matrix, { x: lv[0]!, y: lv[1]! });
	};
	const ratio = modifiers.shift === true && isCorner(handle) && !lockHeight && r.width !== 0 && r.height !== 0;
	/** Where the moved edges really go: under the ratio, the dominant factor drives both axes. */
	let effective: Point = delta;
	if (ratio) {
		const l = solveLinear(box.matrix, delta);
		if (l !== null) {
			const lv = [l.x, l.y];
			const f = local.map((a, i) => (a.extent + k * a.d * lv[i]!) / a.extent);
			effective = deltaForFactor(Math.abs(f[0]!) >= Math.abs(f[1]!) ? f[0]! : f[1]!);
		}
	}
	const matches: Partial<Record<SnapAxis, Match>> = {};
	for (const axis of ['x', 'y'] as const) {
		if (!edges[axis]) continue;
		const match = bestMatch(targets[axis], movingAt(axis, effective), threshold);
		if (match) matches[axis] = match;
	}
	let out = { x: delta.x, y: delta.y };
	if (ratio) {
		const mx = matches.x;
		const my = matches.y;
		const pick: SnapAxis | null = mx && my ? (better(my, mx) ? 'y' : 'x') : mx ? 'x' : my ? 'y' : null;
		if (pick !== null) {
			// The snapped axis sets the factor; both local axes get the delta giving that factor.
			const corrected = { x: effective.x, y: effective.y };
			corrected[pick] += matches[pick]!.correction;
			const l = solveLinear(box.matrix, corrected);
			if (l !== null) {
				const snappedLocal = local[0].map.scene === pick ? 0 : 1;
				const s = local[snappedLocal]!;
				const factor = (s.extent + k * s.d * (snappedLocal === 0 ? l.x : l.y)) / s.extent;
				out = deltaForFactor(factor);
				effective = out;
			}
		}
	} else {
		for (const axis of ['x', 'y'] as const) {
			const match = matches[axis];
			if (match) out[axis] += match.correction;
		}
		effective = out;
	}
	// Bounds of the resized box in scene px (axis-aligned), for the guides' extent.
	const span: Record<SnapAxis, [number, number]> = { x: [box.bounds.x, box.bounds.x + box.bounds.width], y: [box.bounds.y, box.bounds.y + box.bounds.height] };
	const finalEdges: Partial<Record<SnapAxis, number[]>> = {};
	for (const axis of ['x', 'y'] as const) {
		const e = edges[axis];
		if (!e) continue;
		const a = e.move + effective[axis];
		const b = alt ? e.opposite - effective[axis] : e.opposite;
		span[axis] = [Math.min(a, b), Math.max(a, b)];
		finalEdges[axis] = alt ? [a, b] : [a];
	}
	const guides: SmartGuide[] = [];
	for (const axis of ['x', 'y'] as const) {
		const positions = finalEdges[axis];
		if (positions) guides.push(...guidesFor(targets[axis], positions, span[other(axis)], axis));
	}
	return freezeResult(out, guides, NO_SPACING);
}

/** Snap threshold in scene px for a view scale (CSS px per scene px): {@link SNAP_THRESHOLD_PX} divided by the scale. */
export function snapThreshold(scale: number): number {
	return SNAP_THRESHOLD_PX / (Number.isFinite(scale) && scale > 0 ? scale : 1);
}

/**
 * Snap a {@link SnapProposal} from `computeTransform` (pure): moves with
 * {@link snapMove} (the Shift axis lock keeps the locked axis exactly as
 * given), resizes with {@link snapResize}. The threshold is
 * {@link SNAP_THRESHOLD_PX} screen px at `scale` CSS px per scene px.
 * Ctrl/Cmd held disables snapping for that pointer move.
 */
export function smartSnap(targets: SnapTargets, proposal: SnapProposal, scale: number): SnapResult {
	if (proposal.modifiers.ctrl === true) return freezeResult(proposal.delta, NO_GUIDES, NO_SPACING);
	const threshold = snapThreshold(scale);
	if (proposal.kind === 'move' || proposal.handle === 'move') {
		const lockedAxis: SnapAxis | null = proposal.modifiers.shift === true ? (proposal.delta.y === 0 ? 'y' : 'x') : null;
		return snapMove(targets, proposal.box.bounds, proposal.delta, { threshold, lockedAxis });
	}
	return snapResize(targets, proposal.box, proposal.handle as ResizeHandle, proposal.delta, proposal.modifiers, threshold, { lockHeight: proposal.lockHeight });
}

/**
 * A {@link SnapHook} for `computeTransform` that snaps to `targets` at view
 * scale `scale`; `onResult` receives each result (the guides to draw).
 */
export function createSnapHook(targets: SnapTargets, scale: number, onResult?: (result: SnapResult) => void): SnapHook {
	return (proposal) => {
		const result = smartSnap(targets, proposal, scale);
		onResult?.(result);
		return { ...proposal, delta: result.delta };
	};
}
