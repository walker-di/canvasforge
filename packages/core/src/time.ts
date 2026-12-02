import { clamp01, ease, sampleNormRect } from './animate.js';
import { transitionEasing } from './transition.js';
import type { CFDocument, Fps, Ms, NormRect, Scene, Transition } from './types.js';

/** The whole canvas as a normalised rectangle (the camera rectangle of a scene without a camera). */
export const FULL_NORM_RECT: Readonly<NormRect> = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

/** A scene placed on the document timeline: its index and its document start, end and duration. */
export interface TimelineSegment {
	scene: Scene;
	index: number;
	startMs: Ms;
	endMs: Ms;
	durationMs: Ms;
}

/** A transition in progress at a resolved frame. */
export interface ActiveTransition {
	transition: Exclude<Transition, { kind: 'cut' }>;
	/** Scene being revealed. It is drawn at its own local time 0 while the transition runs. */
	toSceneIndex: number;
	/** Progress `0..1` eased by the transition's easing, or its kind's default (core `transitionEasing`). */
	progress: number;
}

/** What is on screen at a document time: the scene, its local time, its camera and any running transition ({@link resolveFrame}). */
export interface ResolvedFrame {
	/** Scene on screen. During a transition this is the outgoing scene. */
	sceneIndex: number;
	/** Time inside that scene. */
	localMs: Ms;
	/** Virtual camera crop for that scene at `localMs`. */
	cameraRect: NormRect;
	transition?: ActiveTransition;
}

/** Scenes laid end to end. Transitions never change the total duration. */
export function resolveTimeline(doc: CFDocument): TimelineSegment[] {
	const segments: TimelineSegment[] = [];
	let cursor = 0;
	for (const [index, scene] of doc.scenes.entries()) {
		segments.push({ scene, index, startMs: cursor, endMs: cursor + scene.durationMs, durationMs: scene.durationMs });
		cursor += scene.durationMs;
	}
	return segments;
}

/** Duration of the whole document: the plain sum of scene durations (D6). */
export function totalDurationMs(doc: CFDocument): Ms {
	let total = 0;
	for (const scene of doc.scenes) total += scene.durationMs;
	return total;
}

/**
 * What to draw at document time `elapsedMs`.
 *
 * A scene's `transitionIn` plays over the tail of the previous scene: for the
 * last `min(transition.durationMs, previous.durationMs)` milliseconds of the
 * previous scene, both scenes are drawn and blended by `progress`.
 */
export function resolveFrame(doc: CFDocument, elapsedMs: Ms): ResolvedFrame {
	const segments = resolveTimeline(doc);
	const last = segments[segments.length - 1];
	if (last === undefined) throw new Error('a document needs at least one scene');

	const clamped = Math.min(Math.max(elapsedMs, 0), last.endMs);
	// The final instant belongs to the last scene; every other boundary belongs to the scene that starts there.
	const active = segments.find((segment) => clamped < segment.endMs) ?? last;
	const localMs = clamped - active.startMs;
	const camera = active.scene.camera;
	const frame: ResolvedFrame = {
		sceneIndex: active.index,
		localMs,
		cameraRect: camera ? sampleNormRect(camera.rect, localMs) : { ...FULL_NORM_RECT }
	};

	const next = segments[active.index + 1];
	const incoming = next?.scene.transitionIn;
	if (next && incoming && incoming.kind !== 'cut' && incoming.durationMs > 0) {
		const windowMs = Math.min(incoming.durationMs, active.durationMs);
		const windowStart = active.endMs - windowMs;
		if (clamped >= windowStart) {
			const linear = clamp01((clamped - windowStart) / windowMs);
			frame.transition = { transition: incoming, toSceneIndex: next.index, progress: ease(transitionEasing(incoming), linear) };
		}
	}
	return frame;
}

/** Exact document time of a frame. Rendering must derive time only from this. */
export function frameToMs(frame: number, fps: Fps): Ms {
	return Math.round((Math.floor(frame) * 1000) / fps);
}

/** Number of frames in a duration at a frame rate (at least 1). */
export function frameCount(durationMs: Ms, fps: Fps): number {
	return Math.max(1, Math.round((durationMs * fps) / 1000));
}

/** `MM:SS.d`, or `S+FF` (seconds plus frames) for animation timing sheets. A non-finite or negative time formats as zero. */
export function formatTimecode(ms: Ms, mode: 'clock' | 'sec_frames' = 'clock', fps: Fps = 24): string {
	const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
	if (mode === 'sec_frames') {
		const frames = Math.round((safe * fps) / 1000);
		return `${Math.floor(frames / fps)}+${String(frames % fps).padStart(2, '0')}`;
	}
	const tenths = Math.floor(safe / 100);
	const minutes = Math.floor(tenths / 600);
	const seconds = Math.floor((tenths % 600) / 10);
	return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths % 10}`;
}
