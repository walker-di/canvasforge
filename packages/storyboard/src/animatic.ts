import { resolveFrame, totalDurationMs, type CFDocument, type Ms } from '@canvasforge/core';
import { cutLabel } from './cuts.js';

/** One caption on screen (see {@link animaticCaptions}). */
export interface AnimaticCaption {
	readonly sceneId: string;
	readonly sceneIndex: number;
	/** The cut label (cut number, or the 1-based position). */
	readonly cut: string;
	/** On-screen text (telop / super), trimmed; may be empty when only dialogue is set. */
	readonly telop: string;
	/** Dialogue (subtitle), trimmed; may be empty when only a telop is set. */
	readonly dialogue: string;
	/**
	 * `0 < opacity <= 1`. 1 outside transitions; during a transition the
	 * outgoing cut's caption fades out (`1 - progress`) while the incoming
	 * cut's fades in (`progress`), with the transition's eased progress.
	 */
	readonly opacity: number;
}

/** What the animatic shows at a document time (see {@link animaticCaptions}). */
export interface AnimaticCaptionFrame {
	/** The time used: finite, clamped to `0..total` (NaN counts as 0). */
	readonly timeMs: Ms;
	readonly totalMs: Ms;
	/** Scene on screen (the outgoing one during a transition), as core `resolveFrame`; -1 without scenes. */
	readonly sceneIndex: number;
	/** Its cut label ('' without scenes). */
	readonly cut: string;
	/** Time inside that scene. */
	readonly localMs: Ms;
	/** The running transition (scene being revealed and eased progress `0..1`), or `null`. */
	readonly transition: { readonly toSceneIndex: number; readonly progress: number } | null;
	/** Captions to draw, the outgoing cut's first. Cuts with neither telop nor dialogue have none. */
	readonly captions: readonly AnimaticCaption[];
}

function captionOf(doc: CFDocument, index: number, opacity: number): AnimaticCaption | null {
	const scene = doc.scenes[index];
	if (!scene || opacity <= 0) return null;
	const telop = scene.storyboard?.telop.trim() ?? '';
	const dialogue = scene.storyboard?.dialogue.trim() ?? '';
	if (telop === '' && dialogue === '') return null;
	return { sceneId: scene.id, sceneIndex: index, cut: cutLabel(scene, index), telop, dialogue, opacity: Math.min(1, opacity) };
}

/**
 * The captions of an animatic at document time `ms`: the telop and dialogue
 * of the cut on screen, timed exactly like the picture (core `resolveFrame`,
 * D5/D6). A boundary belongs to the cut that starts there and the last
 * instant to the last cut. While a scene's `transitionIn` plays over the tail
 * of the previous scene, both cuts' captions are listed and cross-fade with
 * the transition's eased progress; a `cut` switches at the boundary. Pure.
 */
export function animaticCaptions(doc: CFDocument, ms: Ms): AnimaticCaptionFrame {
	const totalMs = totalDurationMs(doc);
	const timeMs = Number.isNaN(ms) ? 0 : Math.min(Math.max(ms, 0), totalMs);
	if (doc.scenes.length === 0) return { timeMs: 0, totalMs: 0, sceneIndex: -1, cut: '', localMs: 0, transition: null, captions: [] };
	const frame = resolveFrame(doc, timeMs);
	const rawProgress = frame.transition?.progress ?? 0;
	const progress = Number.isFinite(rawProgress) ? Math.min(1, Math.max(0, rawProgress)) : 0;
	const captions: AnimaticCaption[] = [];
	const outgoing = captionOf(doc, frame.sceneIndex, frame.transition ? 1 - progress : 1);
	if (outgoing) captions.push(outgoing);
	if (frame.transition) {
		const incoming = captionOf(doc, frame.transition.toSceneIndex, progress);
		if (incoming) captions.push(incoming);
	}
	return {
		timeMs,
		totalMs,
		sceneIndex: frame.sceneIndex,
		cut: cutLabel(doc.scenes[frame.sceneIndex]!, frame.sceneIndex),
		localMs: frame.localMs,
		transition: frame.transition ? { toSceneIndex: frame.transition.toSceneIndex, progress } : null,
		captions
	};
}
