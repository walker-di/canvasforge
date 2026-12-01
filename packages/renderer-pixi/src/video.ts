// The contract between the renderer and a video frame provider (CF-303). The renderer never decodes
// video itself and imports no media library: `@canvasforge/video` implements this interface and
// hands the renderer plain pixel resources (a <video> element or a canvas), which the renderer wraps
// in its own Pixi texture sources.
import type { AssetRef, CFDocument, VideoNode } from '@canvasforge/core';

/** One video node the renderer is about to draw in a frame. */
export interface VideoFrameRequest {
	/** The node id (unique in the document). */
	readonly nodeId: string;
	/** The node as drawn (template variables resolved). */
	readonly node: VideoNode;
	/** Its asset, or `undefined` when the document does not declare `node.assetId`. */
	readonly asset: AssetRef | undefined;
	/** Scene the node is drawn in, and its scene-local time. */
	readonly sceneId: string;
	readonly sceneLocalMs: number;
	/** Media time (integer ms) the frame must show: core `videoMediaTime(node, sceneLocalMs, asset.durationMs).mediaMs`. */
	readonly mediaMs: number;
	/** Playback went past the end of the trimmed span without loop (core `videoMediaTime().ended`). */
	readonly ended: boolean;
	/**
	 * The scene is drawn frozen at `sceneLocalMs` whatever the clock does: the
	 * incoming scene of a transition (drawn at local 0 until it starts). A
	 * preview provider shows a still frame (no playback) for it.
	 */
	readonly held?: boolean;
}

/** Pixels a provider offers for one node. */
export interface VideoFrame {
	/**
	 * The picture: a `<video>` element (preview) or a canvas holding a decoded
	 * frame (exact). The renderer reads it when it uploads; it never changes,
	 * plays, pauses or releases it.
	 */
	readonly resource: HTMLVideoElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
	/** Pixel size of the picture (the video's display size). */
	readonly width: number;
	readonly height: number;
	/**
	 * Changes whenever the pixels of `resource` change; the renderer uploads
	 * the resource again only when it differs from the version it uploaded last.
	 */
	readonly version: number;
}

/**
 * Supplies video frames to a renderer (see `Renderer.setVideoProvider`).
 *
 * For every frame the renderer draws, it first calls {@link prepare} with
 * every video node it will draw (nodes inside their clip window, in a visible
 * layer, in the scenes of that frame), then reads {@link frame} for each of
 * them while drawing. Nodes missing from a `prepare` call are no longer drawn
 * by this renderer: the provider may release what it holds for them (the
 * renderer has already dropped its textures over their resources).
 *
 * - `exact` mode: the renderer awaits `prepare`, so `renderAt` / `renderScene`
 *   / `extract` resolve with every video node showing exactly the sample at its
 *   `mediaMs` (RNF-03: the same pixels in any render order).
 * - `preview` mode: the renderer does not wait; it draws whatever
 *   {@link frame} returns at that moment (a playing `<video>` element kept near
 *   the clock by the provider).
 *
 * `frame` returning `undefined` (not loaded yet, failed, unsupported codec)
 * draws the renderer's placeholder rect.
 */
export interface VideoFrameProvider {
	/** Whether the renderer awaits {@link prepare} before drawing. Read on every frame. */
	readonly mode: 'preview' | 'exact';
	/**
	 * The video nodes of the next frame (possibly empty). Must not reject; in
	 * `exact` mode it resolves once every listed node's frame is ready (or has
	 * failed). Calls are made in render order, one per drawn frame.
	 */
	prepare(requests: readonly VideoFrameRequest[], doc: CFDocument): Promise<void>;
	/** Pixels to draw for `nodeId` right now, or `undefined` for the placeholder. */
	frame(nodeId: string): VideoFrame | undefined;
	/** Resolves when pending loads, decodes and seeks have settled (part of `Renderer.whenReady`). Never rejects. */
	whenReady(): Promise<void>;
}
