import {
	findNode,
	iterateNodes,
	localMatrix,
	multiplyMatrix,
	sampleNumber,
	textBoxHeight,
	type Animatable,
	type CFDocument,
	type Keyframe,
	type Matrix,
	type Node,
	type NodeTransform,
	type TextMeasurer
} from '@canvasforge/core';
import { applyLinear, mapPoint, placeSceneById, solveLinear, unmapPoint, type PlacedNode, type Point } from './geometry.js';
import { boxOfBoxes, handleDirection, isCorner, nodeBox, type OrientedBox, type ResizeHandle } from './selection-box.js';

/** What a drag grabs: the selection body (`move`), a resize handle, or the rotate handle. */
export type TransformHandle = 'move' | 'rotate' | ResizeHandle;

/** Modifier keys held during a drag. `ctrl` means Ctrl or Cmd (Meta). */
export interface Modifiers {
	shift?: boolean | undefined;
	alt?: boolean | undefined;
	ctrl?: boolean | undefined;
}

/** The operation a drag performs (see {@link transformKind}). */
export type TransformKind = 'move' | 'resize' | 'rotate' | 'skew';

/** Animatable transform fields that direct manipulation writes. */
export type TransformKey = 'x' | 'y' | 'scaleX' | 'scaleY' | 'rotation' | 'skewX' | 'skewY';

/** Every {@link TransformKey}, in document order. */
export const TRANSFORM_KEYS: readonly TransformKey[] = Object.freeze(['x', 'y', 'scaleX', 'scaleY', 'rotation', 'skewX', 'skewY']);

/** Rotation snaps magnetically to multiples of this many degrees. */
export const ROTATE_SNAP_STEP_DEG = 15;
/** The magnetic rotation snap engages within this many degrees of a multiple of {@link ROTATE_SNAP_STEP_DEG}. */
export const ROTATE_MAGNET_DEG = 2;
/** With Shift, rotation snaps hard to multiples of this many degrees. */
export const ROTATE_SHIFT_STEP_DEG = 45;
/** Skew is clamped to `[-MAX_SKEW_DEG, MAX_SKEW_DEG]` degrees. */
export const MAX_SKEW_DEG = 80;
/** Smallest width / height (px, local units) a resize writes. */
export const MIN_SIZE_PX = 1;

/**
 * New values for one node, all at the scene-local time of the drag. Transform
 * fields are the node's own (pre-effect) values: the value to store when the
 * field is static, or the keyframe value to upsert at that time when it is
 * animated (see {@link applyTransformEdits}). Fields that are absent keep
 * their value from the start document.
 */
export interface NodeEdit {
	/** Node id. */
	readonly id: string;
	/** Changed transform fields (px, scale factors, degrees). */
	readonly transform: Readonly<Partial<Record<TransformKey, number>>>;
	/** New intrinsic width, px (sized node types only). */
	readonly width?: number;
	/** New intrinsic height, px (sized node types with a stored height only). */
	readonly height?: number;
}

/**
 * What a {@link SnapHook} receives for a move or resize, and returns
 * adjusted. Only `delta` is read back.
 */
export interface SnapProposal {
	/** `move` for the body, `resize` for a resize handle. */
	readonly kind: 'move' | 'resize';
	/** The grabbed handle (`move` for the body). */
	readonly handle: 'move' | ResizeHandle;
	/** Nodes being transformed (top-level of the selection, locked members left out: they do not move). */
	readonly ids: readonly string[];
	/**
	 * Box of the nodes that move at the start of the drag, scene px: the
	 * selection box without its locked members. A resize of a selection with
	 * a locked member is not offered to the hook (the resized box is not the
	 * box of the nodes that change).
	 */
	readonly box: OrientedBox;
	/**
	 * Resize of one `autoHeight` text node: its height follows the text
	 * layout, never the delta (and Shift keeps no aspect ratio), so the local
	 * y component of the delta changes nothing.
	 */
	readonly lockHeight?: boolean | undefined;
	/** Pointer delta in scene px since the start, after the Shift axis lock of a move. */
	readonly delta: Point;
	/** Modifiers held. */
	readonly modifiers: Readonly<Modifiers>;
}

/** Adjusts a move or resize before it is applied (CF-202 smart guides plug in here). Return the proposal with a new `delta`. */
export type SnapHook = (proposal: SnapProposal) => SnapProposal;

/** Input of {@link computeTransform}. */
export interface TransformInput {
	/** The document as it was when the drag started. */
	doc: CFDocument;
	/** Scene being edited. */
	sceneId: string;
	/** Scene-local time of the drag, ms. Keyframes of animated fields are written at `round(localMs)`. */
	localMs: number;
	/** Selected node ids. Missing ids and ids whose ancestor is also selected are ignored; locked nodes are never edited. */
	ids: readonly string[];
	/** What is dragged. */
	handle: TransformHandle;
	/** Pointer at the start of the drag, scene px. */
	start: Point;
	/** Pointer now, scene px. */
	current: Point;
	/** Modifiers held now. */
	modifiers?: Modifiers | undefined;
	/** Measures text so `autoHeight` text gets its laid-out height. */
	measurer?: TextMeasurer | undefined;
	/** Snap hook for move and resize. Default none. */
	snap?: SnapHook | undefined;
}

/** Result of {@link computeTransform}. */
export interface TransformResult {
	/** The operation performed. */
	readonly kind: TransformKind;
	/** One edit per transformed node (unchanged nodes may be absent). */
	readonly edits: readonly NodeEdit[];
	/** Pointer delta used (scene px), after the axis lock and the snap hook; `{0, 0}` for rotate and skew. */
	readonly delta: Point;
	/** Rotate: the applied rotation, degrees (clockwise). Skew: the new skew angle, degrees. Otherwise 0. */
	readonly angle: number;
}

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

/** Node types whose box size is stored as `width` / `height` (resize writes them); the rest are resized through scale. */
const SIZED_TYPES: ReadonlySet<Node['type']> = new Set(['shape', 'image', 'svg', 'video', 'text', 'model3d', 'procedural']);

/** Whether a resize of this node writes `width`/`height` (`true`) or `scaleX`/`scaleY` (`false`: path, group, audio). */
export function isSized(node: Node): boolean {
	return SIZED_TYPES.has(node.type);
}

/**
 * The operation for a handle: `move` and `rotate` as named; a resize handle
 * resizes, except that an edge handle (`n`, `s`, `e`, `w`) with `ctrl` skews
 * when exactly one node is transformed.
 */
export function transformKind(handle: TransformHandle, modifiers: Modifiers = {}, count = 1): TransformKind {
	if (handle === 'move' || handle === 'rotate') return handle;
	return modifiers.ctrl === true && !isCorner(handle) && count === 1 ? 'skew' : 'resize';
}

/**
 * The selected ids that are in the document, without duplicates and without
 * any id whose ancestor group is also selected (moving both would apply the
 * delta twice). Order follows `ids`.
 */
export function topLevelSelection(doc: CFDocument, ids: readonly string[]): string[] {
	const unique = [...new Set(ids)];
	const set = new Set(unique);
	if (unique.length <= 1) {
		const location = unique[0] === undefined ? undefined : findNode(doc, unique[0]);
		return location ? [unique[0]!] : [];
	}
	// One walk of the document for any selection size (findNode per id would walk it once per id).
	const paths = new Map<string, readonly string[]>();
	for (const location of iterateNodes(doc)) {
		if (set.has(location.node.id) && !paths.has(location.node.id)) paths.set(location.node.id, location.groupPath);
	}
	return unique.filter((id) => {
		const path = paths.get(id);
		return path !== undefined && !path.some((ancestor) => set.has(ancestor));
	});
}

/** Normalise an angle in degrees to `(-180, 180]`. */
export function normalizeDeg(deg: number): number {
	let out = deg % 360;
	if (out <= -180) out += 360;
	else if (out > 180) out -= 360;
	return out;
}

/**
 * Snap an absolute rotation (degrees): with Shift to the nearest multiple of
 * 45; otherwise to the nearest multiple of 15 when within 2 degrees of it.
 */
export function snapRotation(deg: number, shift: boolean): number {
	if (shift) return Math.round(deg / ROTATE_SHIFT_STEP_DEG) * ROTATE_SHIFT_STEP_DEG;
	const nearest = Math.round(deg / ROTATE_SNAP_STEP_DEG) * ROTATE_SNAP_STEP_DEG;
	return Math.abs(deg - nearest) <= ROTATE_MAGNET_DEG ? nearest : deg;
}

function sign(value: number): 1 | -1 {
	return value < 0 ? -1 : 1;
}

function base(node: Node, key: TransformKey, localMs: number): number {
	return sampleNumber(node.transform[key], localMs);
}

/** Whether a matrix mirrors (negative determinant of its linear part). */
function isMirrored(m: Matrix): boolean {
	return m[0] * m[3] - m[1] * m[2] < 0;
}

function linearOf(state: PlacedNode['state'], width: number, height: number): Matrix {
	const m = localMatrix(state, width, height);
	return [m[0], m[1], m[2], m[3], 0, 0];
}

function sub(a: Point, b: Point): Point {
	return { x: a.x - b.x, y: a.y - b.y };
}

/** Mutable edit under construction. */
interface Draft {
	id: string;
	transform: Partial<Record<TransformKey, number>>;
	width?: number;
	height?: number;
}

function finish(edit: Draft): NodeEdit {
	return Object.freeze({ ...edit, transform: Object.freeze({ ...edit.transform }) });
}

/** Add a parent-space translation to an edit (absent when zero). */
function translate(edit: Draft, placed: PlacedNode, delta: Point, localMs: number): void {
	if (delta.x !== 0) edit.transform.x = base(placed.node, 'x', localMs) + delta.x;
	if (delta.y !== 0) edit.transform.y = base(placed.node, 'y', localMs) + delta.y;
}

/**
 * Resize one node by factors `fx`, `fy` along its local axes, keeping the
 * local point `fixed` (in its local box coordinates) in place, then translate
 * it by `extra` (parent space). Sized nodes write `width`/`height` (at least
 * {@link MIN_SIZE_PX}, so a crossed handle clamps instead of flipping);
 * `autoHeight` text writes only `width`, re-lays its height out with the
 * measurer (when given) and keeps its top edge fixed, or its vertical centre
 * when `keepCentreY` (Alt, or a member of a multi-selection); path, group and audio
 * nodes write `scaleX`/`scaleY` (a negative factor flips them; a factor that
 * would collapse the box below {@link MIN_SIZE_PX} is clamped to it).
 */
function resizeNode(
	placed: PlacedNode,
	fx: number,
	fy: number,
	fixed: Point,
	extra: Point,
	localMs: number,
	measurer: TextMeasurer | undefined,
	keepCentreY: boolean
): NodeEdit | null {
	const r = placed.localRect;
	if (r === null) return null;
	const { node, state, size } = placed;
	const edit: Draft = { id: node.id, transform: {} };
	const a = linearOf(state, size.width, size.height);
	const pivot = { x: state.anchorX * size.width, y: state.anchorY * size.height };
	let shift: Point;
	if (isSized(node)) {
		const autoText = node.type === 'text' && node.autoHeight;
		const width = r.width === 0 ? r.width : Math.max(MIN_SIZE_PX, fx * r.width);
		let height: number;
		if (autoText) height = measurer !== undefined ? textBoxHeight({ ...node, width }, measurer) : r.height;
		else height = r.height === 0 ? r.height : Math.max(MIN_SIZE_PX, fy * r.height);
		const sx = r.width === 0 ? 1 : width / r.width;
		const sy = r.height === 0 ? 1 : height / r.height;
		// Laid-out text grows downwards from its top edge, unless the resize is about the centre.
		const q = autoText ? { x: fixed.x, y: keepCentreY ? r.y + r.height / 2 : r.y } : fixed;
		const qNew = { x: r.x + (q.x - r.x) * sx, y: r.y + (q.y - r.y) * sy };
		const pivotNew = { x: state.anchorX * width, y: state.anchorY * height };
		shift = applyLinear(a, sub(sub(q, pivot), sub(qNew, pivotNew)));
		if (width !== r.width) edit.width = width;
		const storesHeight = node.type === 'text' ? !node.autoHeight && node.height !== undefined : true;
		if (storesHeight && height !== r.height) edit.height = height;
	} else {
		const clampFactor = (f: number, extent: number): number => (extent > 0 && Math.abs(f * extent) < MIN_SIZE_PX ? (sign(f) * MIN_SIZE_PX) / extent : f);
		const gx = r.width === 0 ? 1 : clampFactor(fx, r.width);
		const gy = r.height === 0 ? 1 : clampFactor(fy, r.height);
		const v = sub(fixed, pivot);
		const scaled: Matrix = [a[0] * gx, a[1] * gx, a[2] * gy, a[3] * gy, 0, 0];
		shift = sub(applyLinear(a, v), applyLinear(scaled, v));
		if (gx !== 1) edit.transform.scaleX = base(node, 'scaleX', localMs) * gx;
		if (gy !== 1) edit.transform.scaleY = base(node, 'scaleY', localMs) * gy;
	}
	translate(edit, placed, { x: shift.x + extra.x, y: shift.y + extra.y }, localMs);
	return finish(edit);
}

/** Factors for a box of `width` x `height` when its `handle` moves by `local` (box units). */
function resizeFactors(handle: ResizeHandle, local: Point, width: number, height: number, modifiers: Modifiers, lockHeight: boolean): { fx: number; fy: number } {
	const dir = handleDirection(handle);
	const k = modifiers.alt === true ? 2 : 1;
	let fx = dir.x === 0 || width === 0 ? 1 : (width + k * dir.x * local.x) / width;
	let fy = dir.y === 0 || height === 0 || lockHeight ? 1 : (height + k * dir.y * local.y) / height;
	if (modifiers.shift === true && isCorner(handle) && !lockHeight && width !== 0 && height !== 0) {
		// One signed factor for both axes, so a handle dragged across one opposite edge only
		// still keeps the ratio (both axes flip or clamp together).
		const factor = Math.abs(fx) >= Math.abs(fy) ? fx : fy;
		fx = factor;
		fy = factor;
	}
	return { fx, fy };
}

/** The point that stays fixed for `handle` on `rect`: the opposite edge/corner, or the centre with Alt. */
function fixedPoint(handle: ResizeHandle, rect: { x: number; y: number; width: number; height: number }, modifiers: Modifiers): Point {
	const dir = handleDirection(handle);
	const pick = (d: number, start: number, extent: number): number =>
		modifiers.alt === true || d === 0 ? start + extent / 2 : d === 1 ? start : start + extent;
	return { x: pick(dir.x, rect.x, rect.width), y: pick(dir.y, rect.y, rect.height) };
}

/**
 * Compute the edits of one drag frame, from the start document (pure;
 * deterministic). Call it on every pointer move with the same `doc` and the
 * new `current`, then write the result with {@link applyTransformEdits}.
 *
 * - **move**: the pointer delta, converted into each node's parent space.
 *   Shift keeps only the dominant axis (scene px). The snap hook may adjust
 *   the delta.
 * - **resize** (8 handles): one node resizes in its own (rotated, skewed)
 *   frame with the opposite edge or corner fixed in scene space (positions
 *   are corrected for the anchor and the rotation); Shift on a corner keeps
 *   the aspect ratio (the factor of larger magnitude, with its sign, applies
 *   to both axes); Alt resizes about the centre;
 *   dragging across the opposite side flips path/group nodes (negative scale)
 *   and clamps sized nodes to {@link MIN_SIZE_PX}. Several nodes: the
 *   axis-aligned selection box is resized and every node's centre is scaled
 *   relative to it, and each node is resized by the same factors along its
 *   own axes (swapped when its x axis is closer to vertical). That is exact
 *   for unrotated nodes in unrotated parents; rotated or skewed members get
 *   their box scaled along their own axes, so the union only approximates the
 *   dragged box. The snap hook may adjust the delta.
 * - **rotate**: about the selection centre (one node: its box centre;
 *   several: the axis-aligned box centre), clockwise degrees. One node: its
 *   resulting stored rotation snaps magnetically to multiples of 15 within 2
 *   degrees, Shift snaps hard to multiples of 45 (under a mirrored parent the
 *   stored rotation turns the other way, and it is that value which snaps).
 *   Several: the same rules on the rotation delta. The delta is added to each
 *   rotation (negated under a mirrored parent) and each node is translated so
 *   that its box centre rotates exactly about the selection centre, whatever
 *   its parents. The shape itself turns by exactly the delta when its parents
 *   are similarities (rotation + uniform scale); under a non-uniform parent
 *   scale a local rotation also shears it on screen.
 * - **skew** (Ctrl/Cmd on an edge handle, one node): `n`/`s` change `skewX`,
 *   `e`/`w` change `skewY`, following the pointer's angle about the opposite
 *   edge's midpoint, which stays fixed; clamped to +-{@link MAX_SKEW_DEG}.
 *
 * Effects (preset `effects`) are respected: geometry uses the evaluated
 * state, and the edits change the node's own values by the same amount
 * (additive for position and rotation, multiplicative for scale).
 */
export function computeTransform(input: TransformInput): TransformResult {
	const modifiers = input.modifiers ?? {};
	const placedById = placeSceneById(input.doc, input.sceneId, input.localMs, { measurer: input.measurer });
	const members: PlacedNode[] = [];
	for (const id of topLevelSelection(input.doc, input.ids)) {
		const placed = placedById.get(id);
		if (placed) members.push(placed);
	}
	const editable = members.filter((placed) => !placed.locked);
	const rawKind = transformKind(input.handle, modifiers, editable.length);
	const kind = rawKind === 'skew' && editable[0]?.localRect === null ? 'resize' : rawKind;
	const none: TransformResult = Object.freeze({ kind, edits: Object.freeze([]), delta: Object.freeze({ x: 0, y: 0 }), angle: 0 });
	const boxes = members.map(nodeBox).filter((box): box is OrientedBox => box !== null);
	const box = members.length === 1 ? boxes[0] ?? null : boxOfBoxes(boxes);
	if (editable.length === 0 || box === null) return none;
	const raw = sub(input.current, input.start);
	const localMs = input.localMs;
	// The snap sees only what moves: locked members stay put, so they must not drive it.
	const hasLocked = editable.length !== members.length;
	const movingBoxes = hasLocked ? editable.map(nodeBox).filter((b): b is OrientedBox => b !== null) : boxes;
	const movingBox = !hasLocked ? box : editable.length === 1 ? movingBoxes[0] ?? null : boxOfBoxes(movingBoxes);
	const snap = (proposalKind: 'move' | 'resize', delta: Point): Point => {
		if (!input.snap || movingBox === null || (proposalKind === 'resize' && hasLocked)) return delta;
		const handle = input.handle as 'move' | ResizeHandle;
		const only = members.length === 1 ? members[0]!.node : null;
		const lockHeight = proposalKind === 'resize' && only !== null && only.type === 'text' && only.autoHeight;
		const out = input.snap(
			Object.freeze({ kind: proposalKind, handle, ids: Object.freeze(editable.map((m) => m.node.id)), box: movingBox, delta, modifiers, ...(lockHeight ? { lockHeight: true } : {}) })
		);
		return { x: out.delta.x, y: out.delta.y };
	};

	if (kind === 'move') {
		let delta = raw;
		if (modifiers.shift === true) delta = Math.abs(raw.x) >= Math.abs(raw.y) ? { x: raw.x, y: 0 } : { x: 0, y: raw.y };
		delta = snap('move', delta);
		const edits: NodeEdit[] = [];
		for (const placed of editable) {
			const local = solveLinear(placed.parentMatrix, delta);
			if (local === null) continue;
			const edit: Draft = { id: placed.node.id, transform: {} };
			translate(edit, placed, local, localMs);
			edits.push(finish(edit));
		}
		return Object.freeze({ kind, edits: Object.freeze(edits), delta: Object.freeze(delta), angle: 0 });
	}

	if (kind === 'rotate') {
		const center = box.center;
		const from = Math.atan2(input.start.y - center.y, input.start.x - center.x);
		const to = Math.atan2(input.current.y - center.y, input.current.x - center.x);
		const turn = normalizeDeg((to - from) * DEG);
		const shift = modifiers.shift === true;
		// `delta` is the on-screen (clockwise) turn; a node under a mirrored parent stores the opposite.
		let delta: number;
		if (members.length === 1) {
			const only = members[0]!;
			const flip = isMirrored(only.parentMatrix) ? -1 : 1;
			const start = only.state.rotation;
			delta = flip * (snapRotation(start + flip * turn, shift) - start);
		} else {
			delta = snapRotation(turn, shift);
		}
		const cos = Math.cos(delta * RAD);
		const sin = Math.sin(delta * RAD);
		const edits: NodeEdit[] = [];
		for (const placed of editable) {
			const { state, size } = placed;
			const p = placed.parentMatrix;
			const localDelta = isMirrored(p) ? -delta : delta;
			// The box centre (the pivot point without a box) rotates about the selection centre.
			const r = placed.localRect;
			const ref = r === null ? { x: state.anchorX * size.width, y: state.anchorY * size.height } : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
			const before = sub(mapPoint(placed.worldMatrix, ref), center);
			const target = { x: center.x + before.x * cos - before.y * sin, y: center.y + before.x * sin + before.y * cos };
			const turned = multiplyMatrix(p, localMatrix({ ...state, rotation: state.rotation + localDelta }, size.width, size.height));
			const local = solveLinear(p, sub(target, mapPoint(turned, ref)));
			if (local === null) continue;
			const edit: Draft = { id: placed.node.id, transform: {} };
			translate(edit, placed, local, localMs);
			if (localDelta !== 0) edit.transform.rotation = base(placed.node, 'rotation', localMs) + localDelta;
			edits.push(finish(edit));
		}
		return Object.freeze({ kind, edits: Object.freeze(edits), delta: Object.freeze({ x: 0, y: 0 }), angle: delta });
	}

	const handle = input.handle as ResizeHandle;

	if (kind === 'skew') {
		const placed = editable[0]!;
		const r = placed.localRect;
		if (r === null) return none;
		const { state, size, node } = placed;
		const dir = handleDirection(handle);
		const fixed = fixedPoint(handle, r, {});
		const a = linearOf(state, size.width, size.height);
		const pivot = { x: state.anchorX * size.width, y: state.anchorY * size.height };
		const anchor = { x: state.x + applyLinear(a, sub(fixed, pivot)).x, y: state.y + applyLinear(a, sub(fixed, pivot)).y };
		const s0 = unmapPoint(placed.parentMatrix, input.start);
		const s1 = unmapPoint(placed.parentMatrix, input.current);
		if (s0 === null || s1 === null) return none;
		const turn = normalizeDeg((Math.atan2(s1.y - anchor.y, s1.x - anchor.x) - Math.atan2(s0.y - anchor.y, s0.x - anchor.x)) * DEG);
		const clamp = (deg: number): number => Math.max(-MAX_SKEW_DEG, Math.min(MAX_SKEW_DEG, deg));
		const vertical = dir.y !== 0;
		const next = vertical ? clamp(state.skewX - turn) : clamp(state.skewY + turn);
		const skewed = { ...state, ...(vertical ? { skewX: next } : { skewY: next }) };
		const v = sub(fixed, pivot);
		const shift = sub(applyLinear(a, v), applyLinear(linearOf(skewed, size.width, size.height), v));
		const edit: Draft = { id: node.id, transform: {} };
		translate(edit, placed, shift, localMs);
		const key = vertical ? 'skewX' : 'skewY';
		const current = vertical ? state.skewX : state.skewY;
		if (next !== current) edit.transform[key] = base(node, key, localMs) + (next - current);
		return Object.freeze({ kind, edits: Object.freeze([finish(edit)]), delta: Object.freeze({ x: 0, y: 0 }), angle: next });
	}

	// resize
	const delta = snap('resize', raw);
	if (members.length === 1) {
		const placed = editable[0]!;
		const r = placed.localRect!;
		const local = solveLinear(placed.worldMatrix, delta);
		if (local === null) return none;
		const autoText = placed.node.type === 'text' && placed.node.autoHeight;
		const { fx, fy } = resizeFactors(handle, local, r.width, r.height, modifiers, autoText);
		const edit = resizeNode(placed, fx, fy, fixedPoint(handle, r, modifiers), { x: 0, y: 0 }, localMs, input.measurer, modifiers.alt === true);
		return Object.freeze({ kind, edits: Object.freeze(edit ? [edit] : []), delta: Object.freeze(delta), angle: 0 });
	}
	const bounds = box.rect;
	const { fx, fy } = resizeFactors(handle, delta, bounds.width, bounds.height, modifiers, false);
	const fixed = fixedPoint(handle, bounds, modifiers);
	const edits: NodeEdit[] = [];
	for (const placed of editable) {
		const own = nodeBox(placed);
		if (own === null) continue;
		const c = own.center;
		const target = { x: fixed.x + fx * (c.x - fixed.x), y: fixed.y + fy * (c.y - fixed.y) };
		const extra = solveLinear(placed.parentMatrix, sub(target, c));
		if (extra === null) continue;
		const m = placed.worldMatrix;
		const swapped = Math.abs(m[0]) < Math.abs(m[1]);
		const r = placed.localRect!;
		const centre = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
		const edit = resizeNode(placed, swapped ? fy : fx, swapped ? fx : fy, centre, extra, localMs, input.measurer, true);
		if (edit) edits.push(edit);
	}
	return Object.freeze({ kind, edits: Object.freeze(edits), delta: Object.freeze(delta), angle: 0 });
}

/**
 * Upsert `value` into an animatable number at `atMs`: a static number is
 * replaced; for keyframes, the keyframe at `atMs` gets the new value (keeping
 * its easing) or a new keyframe is inserted in time order with the easing of
 * the keyframe before it (or after it, when it is the first). When `value`
 * already equals the sampled value at `localMs`, `start` itself is returned,
 * so an unchanged field keeps its identity (and produces no patch).
 *
 * When `localMs` is not `atMs` (a fractional playhead time; keyframe times
 * are whole ms), the keyframe value is chosen so that the field sampled at
 * `localMs` equals `value`: what the drag computed at the playhead is what is
 * drawn there. The sampled value is affine in the keyframe value, so it is
 * solved from two samples; when the keyframe does not affect the playhead
 * value (a hold easing before it) `value` is written as given. `round` is
 * applied to the written keyframe value (tidy rounding).
 */
export function upsertAnimatable(
	start: Animatable<number>,
	value: number,
	atMs: number,
	localMs: number,
	round: (value: number) => number = (v) => v
): Animatable<number> {
	if (typeof start === 'number') return value;
	if (sampleNumber(start, localMs) === value) return start;
	const frames = start.keyframes;
	const same = frames.findIndex((frame) => frame.atMs === atMs);
	const withValue = (v: number): { keyframes: Keyframe<number>[] } => {
		const out = frames.slice();
		if (same >= 0) {
			out[same] = { ...frames[same]!, value: v };
			return { keyframes: out };
		}
		const after = frames.findIndex((frame) => frame.atMs > atMs);
		const at = after < 0 ? frames.length : after;
		const neighbour = frames[at - 1] ?? frames[at];
		out.splice(at, 0, neighbour?.easing === undefined ? { atMs, value: v } : { atMs, value: v, easing: neighbour.easing });
		return { keyframes: out };
	};
	let keyValue = value;
	if (atMs !== localMs) {
		const s0 = sampleNumber(withValue(0), localMs);
		const slope = sampleNumber(withValue(1), localMs) - s0;
		if (Math.abs(slope) > 1e-9) keyValue = (value - s0) / slope;
	}
	return withValue(round(keyValue));
}

/** Decimal places kept when a drag writes a value: pointer maths at fractional zoom gives values like 59.99913 px. */
export const TIDY_DECIMALS: Readonly<Record<string, number>> = Object.freeze({ x: 2, y: 2, width: 2, height: 2, rotation: 3, skewX: 3, skewY: 3, scaleX: 4, scaleY: 4 });

/**
 * Round a value a drag writes to {@link TIDY_DECIMALS} places (keys not listed are kept as they are),
 * so documents do not fill with sub-pixel noise. Negative zero becomes zero.
 */
export function tidyValue(key: string, value: number): number {
	const places = TIDY_DECIMALS[key];
	if (places === undefined || !Number.isFinite(value)) return value;
	const f = 10 ** places;
	return Math.round(value * f) / f + 0;
}

/**
 * Write edits into `draft` (an immer draft, or a mutable copy) relative to
 * the `start` document: every transform field of an edited node is reset to
 * its start value and then the edit is applied, so calling this on every
 * frame of a drag with absolute edits never accumulates. Animated fields get
 * a keyframe at `round(localMs)` whose value makes the field sampled at
 * `localMs` equal the edit (see {@link upsertAnimatable}); `width`,
 * `height` and the anchor are always static. Nodes missing from either
 * document are skipped. With `opts.tidy` (the interaction passes it) written values are rounded with
 * {@link tidyValue}; the drift this adds to a fixed corner stays under 0.01 px for nodes up to 1000 px.
 */
export function applyTransformEdits(
	draft: CFDocument,
	start: CFDocument,
	edits: readonly NodeEdit[],
	localMs: number,
	opts: { tidy?: boolean } = {}
): void {
	const tidy = opts.tidy ? tidyValue : (_key: string, v: number) => v;
	const atMs = Math.max(0, Math.round(localMs));
	for (const edit of edits) {
		const from = findNode(start, edit.id);
		const to = findNode(draft, edit.id);
		if (!from || !to) continue;
		const startNode = from.node;
		const transform = to.node.transform as NodeTransform;
		for (const key of TRANSFORM_KEYS) {
			const raw = edit.transform[key];
			const value = raw === undefined ? undefined : tidy(key, raw);
			const startValue = startNode.transform[key];
			const next = value === undefined ? startValue : upsertAnimatable(startValue, value, atMs, localMs, (v) => tidy(key, v));
			if (transform[key] !== next) transform[key] = next;
		}
		const target = to.node as unknown as Record<string, unknown>;
		const source = startNode as unknown as Record<string, unknown>;
		if (typeof source['width'] === 'number') target['width'] = edit.width === undefined ? source['width'] : tidy('width', edit.width);
		if (typeof source['height'] === 'number') target['height'] = edit.height === undefined ? source['height'] : tidy('height', edit.height);
	}
}
