import { isAnimated, sceneCameraRect, type Animatable, type Keyframe, type NormRect, type Scene } from '@canvasforge/core';

/**
 * Virtual camera editing helpers (CF-309), pure. The commands live on
 * `editor.camera`; core holds the rect maths (`planCameraDrag`,
 * `clampCameraRect`, presets).
 */

/**
 * What the stage draws while editing: `canvas` (default) the whole scene
 * canvas, so node coordinates map 1:1 and the camera frame is drawn over it;
 * `camera` the scene through its camera at the playhead (a preview of the
 * output; the stage is view-only meanwhile). Playback and every export always
 * draw through the camera, whatever the view.
 */
export type StageView = 'canvas' | 'camera';

/** Keyboard nudge of the camera frame: 1 % of the scene per arrow press. */
export const CAMERA_NUDGE_STEP = 0.01;
/** Shift + arrow: 10 %. */
export const CAMERA_NUDGE_STEP_LARGE = 0.1;
/** A dragged frame's centre snaps to the scene centre within this many screen px. */
export const CAMERA_SNAP_PX = 6;

/** The camera value after setting `rect` at `atMs`: a keyframe there when the camera is animated, else the static rect. */
export function cameraValueWithRect(scene: Pick<Scene, 'camera'>, atMs: number, rect: NormRect): Animatable<NormRect> {
	const current = scene.camera?.rect;
	if (current === undefined || !isAnimated(current)) return { ...rect };
	const frames: Keyframe<NormRect>[] = current.keyframes.map((frame) => ({ ...frame, value: { ...frame.value } }));
	const same = frames.findIndex((frame) => frame.atMs === atMs);
	if (same >= 0) frames[same] = { ...frames[same]!, value: { ...rect } };
	else {
		const after = frames.findIndex((frame) => frame.atMs > atMs);
		frames.splice(after < 0 ? frames.length : after, 0, { atMs, value: { ...rect } });
	}
	return { keyframes: frames };
}

/** Whether the scene's camera has a keyframe at `atMs`. */
export function cameraKeyframeAt(scene: Pick<Scene, 'camera'>, atMs: number): boolean {
	const current = scene.camera?.rect;
	return current !== undefined && isAnimated(current) && current.keyframes.some((frame) => frame.atMs === atMs);
}

/** The time of the previous (-1) or next (1) camera keyframe from `localMs`, or `null`. */
export function adjacentCameraKeyframe(scene: Pick<Scene, 'camera'>, localMs: number, direction: 1 | -1): number | null {
	const current = scene.camera?.rect;
	if (current === undefined || !isAnimated(current)) return null;
	const at = Math.round(localMs);
	const times = current.keyframes.map((frame) => frame.atMs);
	if (direction > 0) return times.find((time) => time > at) ?? null;
	for (let index = times.length - 1; index >= 0; index--) if (times[index]! < at) return times[index]!;
	return null;
}

/**
 * Snap a moved rect so its centre lands on the scene centre when it is
 * within `threshold` (normalised units, per axis).
 */
export function snapCameraCentre(rect: NormRect, thresholdX: number, thresholdY: number): { rect: NormRect; snappedX: boolean; snappedY: boolean } {
	const cx = rect.x + rect.w / 2;
	const cy = rect.y + rect.h / 2;
	const snappedX = thresholdX > 0 && Math.abs(cx - 0.5) <= thresholdX;
	const snappedY = thresholdY > 0 && Math.abs(cy - 0.5) <= thresholdY;
	const round = (value: number): number => Math.round(value * 1e6) / 1e6 + 0;
	return {
		rect: { x: snappedX ? round(0.5 - rect.w / 2) : rect.x, y: snappedY ? round(0.5 - rect.h / 2) : rect.y, w: rect.w, h: rect.h },
		snappedX,
		snappedY
	};
}

/** The rect of a scene's camera at `localMs` (the full frame without a camera); re-exported for bindings. */
export { sceneCameraRect };
