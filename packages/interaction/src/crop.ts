import { findNode, placeImage, type CFDocument, type DocumentStore, type ImageNode, type NormRect, type Rect, type TextMeasurer, type VideoNode } from '@canvasforge/core';
import { isLockedInDocument } from './commands.js';
import { placeNode, solveLinear, type Point } from './geometry.js';

/**
 * Non-destructive crop maths (plan §2.5, CF-203). Pure and deterministic: no
 * DOM, no textures.
 *
 * Crop is "adjust the image inside its frame": the node box never changes and
 * the source is never altered; only `node.crop` (normalised to the source) is
 * edited. Everything here works in node-local px, where the node box is
 * `{0, 0, width, height}`; callers map pointers through the node's world
 * matrix, so rotated, skewed, scaled or mirrored nodes and parents need no
 * special case.
 *
 * Two rects describe a crop (both node-local):
 * - the **window**: where the cropped region is drawn (`placeImage`'s
 *   `dest`): the whole box for `fill` and `cover`, the letterboxed rect for
 *   `contain`;
 * - the **extent**: where the whole source image would be drawn at the same
 *   placement (it always contains the window, since a crop never leaves the
 *   source).
 *
 * Edits move or scale the extent and keep the window fixed; the new crop is
 * the window expressed in source coordinates ({@link cropFromExtent}), so it
 * round-trips through `placeImage`. For `cover`, the written crop is the
 * visible region (box aspect ratio), so the renderer's centring and narrowing
 * of the frame is a no-op afterwards and the picture does not jump.
 */

/** How an image is fitted into its box. Video nodes have no `fit` and are treated as `fill`. */
export type CropFit = 'fill' | 'contain' | 'cover';

/** Corner of the source extent a scale handle sits on. */
export type CropCorner = 'nw' | 'ne' | 'se' | 'sw';

/** The four scale handles, clockwise from the top-left corner of the extent. */
export const CROP_CORNERS: readonly CropCorner[] = Object.freeze(['nw', 'ne', 'se', 'sw']);

/** Label (and target prefix `crop:`) of every crop edit: drags, arrow keys and reset. */
export const CROP_LABEL = 'crop';

/** Smallest crop region, source px per axis (zooming in stops when one source pixel fills the window). */
export const MIN_CROP_SOURCE_PX = 1;

/**
 * Fewest decimal places of the normalised crop values the interaction writes.
 * More are kept when the source extent is so large (deep zoom) that one step
 * of the last place would exceed {@link CROP_TIDY_PX} node px.
 */
export const CROP_DECIMALS = 6;

/** Largest move, node px, that rounding a written crop may cause (see {@link tidyCrop}). */
export const CROP_TIDY_PX = 1e-3;

/** Everything the crop maths needs about one node, at the node's own size. */
export interface CropFrame {
	/** Node box width, px (> 0). */
	readonly width: number;
	/** Node box height, px (> 0). */
	readonly height: number;
	/** Source size in px (the asset's declared `width` / `height`, > 0). */
	readonly source: { readonly width: number; readonly height: number };
	/** Fit of the node (`fill` for video). */
	readonly fit: CropFit;
	/** Current crop, or `undefined` for the whole source. */
	readonly crop?: NormRect | undefined;
}

/** Window and extent of a crop in node-local px (see the module comment). */
export interface CropLayout {
	/** Where the cropped region is drawn (`placeImage` `dest`). */
	readonly window: Rect;
	/** Where the whole source would be drawn. */
	readonly extent: Rect;
}

/** Why a node cannot be cropped (see {@link cropBlocker}). */
export type CropBlocker =
	/** No node with that id (or not in the requested scene). */
	| 'not-found'
	/** Not an image or video node. */
	| 'not-media'
	/** The node, an ancestor group or its layer is locked. */
	| 'locked'
	/** The asset (or the variable default of an image `assetId`) is missing, or does not declare a positive `width` and `height`. */
	| 'no-source-size'
	/** The node box has no area. */
	| 'empty-box';

/** The image or video node of `id`, or `undefined`. */
function mediaNode(doc: CFDocument, id: string): ImageNode | VideoNode | undefined {
	const node = findNode(doc, id)?.node;
	return node?.type === 'image' || node?.type === 'video' ? node : undefined;
}

/**
 * Source size of an image or video node from `doc.assets` (an image `assetId`
 * variable resolves to its default, as in the renderer), or `null` when the
 * asset is missing or does not declare a positive `width` and `height`. The
 * interaction has no decoded textures, so crop needs the declared size.
 */
export function cropSourceSize(doc: CFDocument, node: ImageNode | VideoNode): { width: number; height: number } | null {
	const assetId = typeof node.assetId === 'string' ? node.assetId : doc.variables[node.assetId.var]?.default;
	if (assetId === undefined) return null;
	const asset = doc.assets[assetId];
	const width = asset?.width;
	const height = asset?.height;
	if (!(typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return null;
	return { width, height };
}

/** Fit used by the crop maths: the node's `fit` for an image, `fill` for a video (which has none). */
export function cropFit(node: ImageNode | VideoNode): CropFit {
	return node.type === 'image' ? node.fit : 'fill';
}

/**
 * Why node `id` cannot be cropped, or `null` when it can: it must be an image
 * or video node, unlocked (own flag, ancestor groups, layer), with a positive
 * box and an asset that declares its pixel `width` and `height`.
 */
export function cropBlocker(doc: CFDocument, id: string): CropBlocker | null {
	if (!findNode(doc, id)) return 'not-found';
	const node = mediaNode(doc, id);
	if (!node) return 'not-media';
	if (isLockedInDocument(doc, id)) return 'locked';
	if (!(node.width > 0 && node.height > 0)) return 'empty-box';
	if (cropSourceSize(doc, node) === null) return 'no-source-size';
	return null;
}

/** The {@link CropFrame} of node `id`, or `null` when it cannot be cropped (see {@link cropBlocker}). */
export function cropFrameOf(doc: CFDocument, id: string): CropFrame | null {
	if (cropBlocker(doc, id) !== null) return null;
	const node = mediaNode(doc, id)!;
	return { width: node.width, height: node.height, source: cropSourceSize(doc, node)!, fit: cropFit(node), crop: node.crop };
}

/**
 * Window and extent of a crop, consistent with `placeImage` for every fit
 * (including `cover`'s centring and `contain`'s letterboxing): the source
 * region `placeImage` selects is drawn over its `dest`, so the whole source
 * lands at `dest - frame.origin × scale` with size `source × scale`.
 * Degenerate inputs give empty rects.
 */
export function cropLayout(frame: CropFrame): CropLayout {
	const placement = placeImage(frame.source.width, frame.source.height, frame.width, frame.height, frame.fit, frame.crop);
	const { dest, frame: region } = placement;
	if (!(dest.width > 0 && dest.height > 0 && region.width > 0 && region.height > 0)) {
		const empty = { x: 0, y: 0, width: 0, height: 0 };
		return { window: empty, extent: empty };
	}
	const sx = dest.width / region.width;
	const sy = dest.height / region.height;
	return {
		window: { ...dest },
		extent: { x: dest.x - region.x * sx, y: dest.y - region.y * sy, width: frame.source.width * sx, height: frame.source.height * sy }
	};
}

/**
 * The crop that shows `window` of a source drawn over `extent` (both node-local):
 * the window in normalised source coordinates. The inverse of {@link cropLayout}
 * for an extent that contains the window.
 */
export function cropFromExtent(window: Rect, extent: Rect): NormRect {
	return {
		x: (window.x - extent.x) / extent.width,
		y: (window.y - extent.y) / extent.height,
		w: window.width / extent.width,
		h: window.height / extent.height
	};
}

/** Keep `extent` around `window` on both axes by translating it (no scaling). */
function clampExtentPosition(extent: Rect, window: Rect): Rect {
	const axis = (pos: number, size: number, lo: number, len: number): number => {
		const min = lo + len - size;
		const max = lo;
		return min > max ? (min + max) / 2 : Math.min(max, Math.max(min, pos));
	};
	return { ...extent, x: axis(extent.x, extent.width, window.x, window.width), y: axis(extent.y, extent.height, window.y, window.height) };
}

/**
 * Pan: move the image under the frame by `delta` node-local px. The extent
 * is clamped so it always covers the window (the frame never shows outside
 * the source). Returns the new crop and extent.
 */
export function panCrop(frame: CropFrame, delta: Point): { crop: NormRect; extent: Rect } {
	const { window, extent } = cropLayout(frame);
	const moved = clampExtentPosition({ ...extent, x: extent.x + delta.x, y: extent.y + delta.y }, window);
	return { crop: cropFromExtent(window, moved), extent: moved };
}

/** Corner `corner` of `rect`. */
export function rectCorner(rect: Rect, corner: CropCorner): Point {
	return {
		x: corner === 'nw' || corner === 'sw' ? rect.x : rect.x + rect.width,
		y: corner === 'nw' || corner === 'ne' ? rect.y : rect.y + rect.height
	};
}

const OPPOSITE: Readonly<Record<CropCorner, CropCorner>> = Object.freeze({ nw: 'se', ne: 'sw', se: 'nw', sw: 'ne' });

/** Options of {@link scaleCrop}. */
export interface ScaleCropOptions {
	/** Scale about the extent's centre instead of the opposite corner (Alt). */
	fromCenter?: boolean | undefined;
}

/**
 * Scale the extent from corner `corner`, which follows `pointer` (node-local
 * px), about the opposite corner (or the centre with `fromCenter`). The scale
 * is uniform, so the extent keeps its aspect ratio (the source's, for
 * `contain` and `cover`); the factor is the projection of the pointer on the
 * anchor–corner diagonal. Limits: the extent always covers the window (the
 * crop region is never larger than the source, and for `fill` / `cover` the
 * frame stays covered), and the crop region is at least
 * {@link MIN_CROP_SOURCE_PX} source px on each axis. When the anchor itself
 * would leave the window uncovered at the smallest scale (possible with
 * `fromCenter` near an edge), the extent is then translated back over it.
 * Returns the new crop and extent.
 */
export function scaleCrop(frame: CropFrame, corner: CropCorner, pointer: Point, options: ScaleCropOptions = {}): { crop: NormRect; extent: Rect } {
	const { window, extent } = cropLayout(frame);
	if (!(extent.width > 0 && extent.height > 0)) return { crop: cropFromExtent(window, extent), extent };
	const handle = rectCorner(extent, corner);
	const anchor = options.fromCenter ? { x: extent.x + extent.width / 2, y: extent.y + extent.height / 2 } : rectCorner(extent, OPPOSITE[corner]);
	const diagonal = { x: handle.x - anchor.x, y: handle.y - anchor.y };
	const length2 = diagonal.x * diagonal.x + diagonal.y * diagonal.y;
	let k = length2 > 0 ? ((pointer.x - anchor.x) * diagonal.x + (pointer.y - anchor.y) * diagonal.y) / length2 : 1;
	if (!Number.isFinite(k)) k = 1;
	// Lower bound: each new edge stays outside the window's matching edge.
	let kMin = 0;
	const lower = (a: number, e0: number, e1: number, w0: number, w1: number): void => {
		if (a - e0 > 0) kMin = Math.max(kMin, (a - w0) / (a - e0));
		if (e1 - a > 0) kMin = Math.max(kMin, (w1 - a) / (e1 - a));
	};
	lower(anchor.x, extent.x, extent.x + extent.width, window.x, window.x + window.width);
	lower(anchor.y, extent.y, extent.y + extent.height, window.y, window.y + window.height);
	// Upper bound: the crop region keeps at least MIN_CROP_SOURCE_PX source px per axis.
	const kMax = Math.min(
		(window.width * frame.source.width) / (MIN_CROP_SOURCE_PX * extent.width),
		(window.height * frame.source.height) / (MIN_CROP_SOURCE_PX * extent.height)
	);
	k = Math.min(Math.max(k, kMin), Math.max(kMin, kMax));
	const scaled = clampExtentPosition(
		{ x: anchor.x + (extent.x - anchor.x) * k, y: anchor.y + (extent.y - anchor.y) * k, width: extent.width * k, height: extent.height * k },
		window
	);
	return { crop: cropFromExtent(window, scaled), extent: scaled };
}

/** Whether two rects are equal to float tolerance (relative 1e-9). */
export function sameCropRect(a: Rect, b: Rect): boolean {
	return (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(a[key] - b[key]) <= 1e-9 * Math.max(1, Math.abs(a[key]), Math.abs(b[key])));
}

/** Decimal places that keep one rounding step of a normalised value under {@link CROP_TIDY_PX} for an extent of `size` node px. */
function cropDecimals(size: number | undefined): number {
	if (!(size !== undefined && Number.isFinite(size) && size > 0)) return CROP_DECIMALS;
	return Math.min(15, Math.max(CROP_DECIMALS, Math.ceil(Math.log10(size / CROP_TIDY_PX))));
}

/**
 * Round a crop and keep it inside the source (`w`, `h` at most 1; `x + w` and
 * `y + h` at most 1; nothing negative). Values get {@link CROP_DECIMALS}
 * places, or more per axis when `extent` (the source extent in node px, see
 * {@link cropLayout}) is so large that one step would move the picture by
 * more than {@link CROP_TIDY_PX} node px: deep zooms keep panning smoothly
 * and still round-trip.
 */
export function tidyCrop(crop: NormRect, extent?: { readonly width: number; readonly height: number }): NormRect {
	const rounder = (decimals: number) => {
		const factor = 10 ** decimals;
		return (v: number): number => Math.round(v * factor) / factor || 0;
	};
	const rx = rounder(cropDecimals(extent?.width));
	const ry = rounder(cropDecimals(extent?.height));
	const w = Math.min(1, Math.max(0, rx(crop.w)));
	const h = Math.min(1, Math.max(0, ry(crop.h)));
	const x = Math.min(1 - w, Math.max(0, rx(crop.x)));
	const y = Math.min(1 - h, Math.max(0, ry(crop.y)));
	return { x: rx(x), y: ry(y), w, h };
}

/**
 * Set (or with `undefined`, remove) the crop of node `id` inside a store
 * recipe, rounded by {@link tidyCrop} (at the precision the node's source
 * extent needs) unless `tidy` is `false` (used to put back a crop exactly as
 * it was).
 */
export function writeCrop(draft: CFDocument, id: string, crop: NormRect | undefined, tidy = true): void {
	const node = findNode(draft, id)?.node;
	if (node?.type !== 'image' && node?.type !== 'video') return;
	if (crop === undefined) {
		delete node.crop;
		return;
	}
	if (!tidy) {
		node.crop = { ...crop };
		return;
	}
	const source = cropSourceSize(draft, node);
	const extent = source ? cropLayout({ width: node.width, height: node.height, source, fit: cropFit(node), crop }).extent : undefined;
	node.crop = tidyCrop(crop, extent);
}

/** Store target of crop edits of node `id` (`crop:<id>`): repeated arrow-key pans coalesce in the store's window. */
export function cropHistoryTarget(id: string): string {
	return `${CROP_LABEL}:${id}`;
}

/**
 * Remove the crop of node `id` (the whole source shows again; the box is
 * unchanged). One transaction labelled {@link CROP_LABEL}, target
 * `crop:<id>:reset`, so it never merges into the arrow-key pans before it.
 * @returns Whether anything changed (`false` for a node without a crop, or one {@link cropBlocker} refuses).
 */
export function resetCrop(store: DocumentStore, id: string): boolean {
	const doc = store.get();
	const frame = cropFrameOf(doc, id);
	if (frame === null || frame.crop === undefined) return false;
	return store.transact(CROP_LABEL, (draft) => writeCrop(draft as CFDocument, id, undefined), { target: `${cropHistoryTarget(id)}:reset` }).length > 0;
}

/** Options of {@link nudgeCrop}. */
export interface NudgeCropOptions {
	/** Text measurer (only needed for nodes inside groups whose bounds depend on text). */
	measurer?: TextMeasurer | undefined;
}

/**
 * Pan the crop of node `id` so the image moves by `delta` scene px on screen
 * (converted into node-local px through the node's world matrix at
 * `localMs`, so it follows rotated and mirrored nodes and parents), clamped
 * like {@link panCrop}. One transaction labelled {@link CROP_LABEL}, target
 * {@link cropHistoryTarget}, so repeated presses coalesce like nudges.
 * @returns Whether the picture moved (`false`, with nothing recorded, when the clamp leaves it in place).
 */
export function nudgeCrop(store: DocumentStore, sceneId: string, localMs: number, id: string, delta: Point, options: NudgeCropOptions = {}): boolean {
	const doc = store.get();
	const frame = cropFrameOf(doc, id);
	const placed = placeNode(doc, sceneId, localMs, id, { measurer: options.measurer });
	if (frame === null || !placed) return false;
	const local = solveLinear(placed.worldMatrix, delta);
	if (local === null) return false;
	const result = panCrop(frame, local);
	// A press against the clamp (or with no room to pan) leaves the picture where it is: record nothing,
	// not even an implicit or out-of-range crop made explicit (the same rule as a drag).
	if (sameCropRect(result.extent, cropLayout(frame).extent)) return false;
	const next = result.crop;
	return store.transact(CROP_LABEL, (draft) => writeCrop(draft as CFDocument, id, next), { target: cropHistoryTarget(id) }).length > 0;
}
