// The contract between the renderer and a 3D bridge (CF-308, plan section 2.4 and D18). The renderer
// never imports Three: `@canvasforge/renderer-3d` implements this interface with one shared
// THREE.WebGLRenderer on an OffscreenCanvas and hands the renderer one ImageBitmap per drawn node,
// which the renderer wraps in a Pixi `ImageSource` and draws as a sprite over the node box.
import type { AssetRef, Model3dNode } from '@canvasforge/core';
import type { AssetLoader } from './fonts.js';

/** What the renderer gives {@link Model3dBridge.prepare} besides the node. */
export interface Model3dPrepareContext {
	/** The renderer's asset loader (model files are read through it). */
	readonly assets: AssetLoader;
}

/** Device-pixel size the renderer wants a 3D frame at. */
export interface Model3dDrawSize {
	readonly width: number;
	readonly height: number;
}

/**
 * Draws model3d nodes for a renderer (see `RendererOptions.model3d` and
 * `Renderer.setModel3dBridge`). One bridge serves one renderer.
 *
 * For every frame the renderer first awaits {@link prepare} for each model3d
 * node it will draw (in a shown layer, inside its clip window, not hidden),
 * then, while drawing, calls {@link draw} for each node whose time, node
 * object or pixel size changed since its last draw. Nodes that leave the
 * renderer's retained scenes (or the document) are released with
 * {@link dispose}; the host destroys the bridge with {@link destroy} after the
 * renderer is done with it.
 */
export interface Model3dBridge {
	/**
	 * Get `node` ready to draw: load and parse its model file (a `model3d`
	 * asset, read through `context.assets`) or build its primitive, and keep
	 * the node's current fields for the next {@link draw}. Cheap when nothing
	 * changed. Never rejects: a model that cannot be loaded draws nothing
	 * (`draw` returns `undefined`, the renderer shows its placeholder) and the
	 * failure is reported by the bridge. `asset` is `undefined` for primitives
	 * and for an asset the document does not declare.
	 */
	prepare(node: Model3dNode, asset: AssetRef | undefined, context: Model3dPrepareContext): Promise<void>;
	/**
	 * Render node `nodeId` (as last prepared) at scene-local `localMs` into a
	 * `size` px frame and return it as an `ImageBitmap` the caller owns (and
	 * closes), or `undefined` when there is nothing to draw (not prepared,
	 * failed, GPU context lost). Synchronous and deterministic: the same node,
	 * time and size give the same pixels whatever was drawn before.
	 */
	draw(nodeId: string, localMs: number, size: Model3dDrawSize): ImageBitmap | undefined;
	/** Release everything held for `nodeId` (geometry, materials, textures, animation state). Idempotent. */
	dispose(nodeId: string): void;
	/** Release every node and the GPU context. The bridge is unusable afterwards. */
	destroy(): void;
}

/** Largest side, device px, of a 3D frame the renderer asks for (bigger nodes are drawn at this size and stretched). */
export const MODEL3D_MAX_DRAW_SIDE = 2048;
/** 3D frame sizes are rounded up to a multiple of this (px), so an animated scale does not resize the 3D canvas every frame. */
export const MODEL3D_DRAW_STEP = 8;

/**
 * Device-px size of a 3D frame for a `width` x `height` node box drawn at
 * `scaleX` x `scaleY` output px per node px and `resolution` device px per
 * output px: rounded up to {@link MODEL3D_DRAW_STEP}, scaled down to at most
 * {@link MODEL3D_MAX_DRAW_SIDE} on the longer side (aspect kept), at least
 * one step. Pure.
 */
export function model3dDrawSize(width: number, height: number, scaleX: number, scaleY: number, resolution: number): Model3dDrawSize {
	let w = Math.abs(width * scaleX * resolution);
	let h = Math.abs(height * scaleY * resolution);
	if (!Number.isFinite(w) || !Number.isFinite(h)) w = h = MODEL3D_DRAW_STEP;
	const fit = Math.min(1, MODEL3D_MAX_DRAW_SIDE / Math.max(w, h, 1));
	w *= fit;
	h *= fit;
	const step = (value: number): number => Math.min(MODEL3D_MAX_DRAW_SIDE, Math.max(MODEL3D_DRAW_STEP, Math.ceil(value / MODEL3D_DRAW_STEP) * MODEL3D_DRAW_STEP));
	return { width: step(w), height: step(h) };
}
