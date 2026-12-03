// Mode 2 (CF-402): node geometry the composition needs (content bounds for rasters, world matrices
// for mask clip paths). Pure; mirrors exporter-svg's maths so rasters cover what the renderer draws.
import {
	isNeutralFilter,
	localMatrix,
	multiplyMatrix,
	nodeBounds,
	nodeIntrinsicSize,
	parsePathData,
	pathBounds,
	PathDataError,
	resolveNodeState,
	sampleNumber,
	unionRects,
	type Filter,
	type Matrix,
	type Node,
	type Rect,
	type TextNode
} from '@canvasforge/core';

/**
 * Gaussian standard deviation per unit of a `blur` filter's strength (node
 * px): PixiJS 8.23's `BlurFilter` spreads an edge like a Gaussian of about
 * 1.39 x strength. Same calibration as exporter-svg's
 * `BLUR_SIGMA_PER_STRENGTH` (measured there against the renderer).
 */
export const EDITABLE_BLUR_SIGMA_PER_STRENGTH = 1.39;
/** Drop shadow spread per unit of `blur` (pixi-filters' Kawase blur), as exporter-svg's `DROP_SHADOW_SIGMA_PER_BLUR`. */
export const EDITABLE_DROP_SHADOW_SIGMA_PER_BLUR = 1.33;
/** Constant part of a blurred drop shadow's spread, px (exporter-svg's `DROP_SHADOW_SIGMA_BASE_PX`). */
export const EDITABLE_DROP_SHADOW_SIGMA_BASE_PX = 1;

/** Text box height of a text node (its layout height when `autoHeight`). */
export type TextHeight = (node: TextNode) => number;

/** A box with non-negative size covering `0..width` x `0..height` (sizes may be negative). */
export function normalizedBox(width: number, height: number): Rect {
	return { x: Math.min(0, width), y: Math.min(0, height), width: Math.abs(width), height: Math.abs(height) };
}

/** Node-local bounds of what a node draws before filters (exporter-svg `contentBounds`). */
export function contentBounds(node: Node, localMs: number, sceneDurationMs: number, textHeight: TextHeight, textExtent?: (node: TextNode) => Rect): Rect {
	switch (node.type) {
		case 'group': {
			const rects: Rect[] = [];
			for (const child of node.children) {
				const rect = nodeBounds(child, localMs, sceneDurationMs, textHeight);
				if (rect) rects.push(rect);
			}
			return unionRects(rects) ?? { x: 0, y: 0, width: 0, height: 0 };
		}
		case 'path': {
			let box: Rect = { x: 0, y: 0, width: 0, height: 0 };
			try {
				const commands = parsePathData(node.d);
				if (commands.length > 0) box = pathBounds(commands);
			} catch (error) {
				if (!(error instanceof PathDataError)) throw error;
			}
			const half = node.stroke && node.stroke.width > 0 ? node.stroke.width : 0;
			return { x: box.x - half, y: box.y - half, width: box.width + 2 * half, height: box.height + 2 * half };
		}
		case 'text':
			return textExtent ? textExtent(node) : { x: 0, y: 0, width: Math.max(0, node.width), height: textHeight(node) };
		case 'shape': {
			const box = normalizedBox(node.width, node.height);
			const half = node.stroke && node.stroke.width > 0 ? node.stroke.width : 0;
			return { x: box.x - half, y: box.y - half, width: box.width + 2 * half, height: box.height + 2 * half };
		}
		case 'audio':
			return { x: 0, y: 0, width: 0, height: 0 };
		default:
			return normalizedBox(node.width, node.height);
	}
}

/** What a node's blur and drop-shadow filters draw outside its content, node px (0 when none does). */
export function filterPad(filters: readonly Filter[], localMs: number): number {
	let pad = 0;
	for (const filter of filters) {
		if (isNeutralFilter(filter)) continue;
		if (filter.type === 'blur') pad += 3 * Math.max(0, sampleNumber(filter.strength, localMs)) * EDITABLE_BLUR_SIGMA_PER_STRENGTH;
		else if (filter.type === 'drop_shadow') {
			pad += 3 * Math.max(0, filter.blur) * EDITABLE_DROP_SHADOW_SIGMA_PER_BLUR + EDITABLE_DROP_SHADOW_SIGMA_BASE_PX * 3 + Math.max(Math.abs(filter.offsetX), Math.abs(filter.offsetY));
		}
	}
	return pad > 0 ? pad + 2 : 0;
}

/** The raster box of a node at `localMs`: its content bounds grown by its filters' reach (exporter-svg `rasterized`). */
export function rasterBox(node: Node, localMs: number, sceneDurationMs: number, textHeight: TextHeight, textExtent?: (node: TextNode) => Rect): Rect {
	const content = contentBounds(node, localMs, sceneDurationMs, textHeight, textExtent);
	const pad = content.width > 0 && content.height > 0 ? filterPad(node.filters ?? [], localMs) : 0;
	return { x: content.x - pad, y: content.y - pad, width: content.width + 2 * pad, height: content.height + 2 * pad };
}

/** Local matrix of a node at `localMs` (core `localMatrix`, pivot from its intrinsic size). */
export function nodeLocalMatrix(node: Node, localMs: number, sceneDurationMs: number, textHeight: TextHeight): Matrix {
	const size = nodeIntrinsicSize(node, textHeight);
	return localMatrix(resolveNodeState(node, localMs, sceneDurationMs), size.width, size.height);
}

/** Node px to layer px: the node's matrix times those of its groups (`parents` maps a node id to its group). */
export function worldMatrix(node: Node, parents: ReadonlyMap<string, Node | undefined>, localMs: number, sceneDurationMs: number, textHeight: TextHeight): Matrix {
	const own = nodeLocalMatrix(node, localMs, sceneDurationMs, textHeight);
	const parent = parents.get(node.id);
	return parent ? multiplyMatrix(worldMatrix(parent, parents, localMs, sceneDurationMs, textHeight), own) : own;
}
