import { isAnimated, sampleNormRect } from './animate.js';
import { cameraTransform } from './scene/shapes.js';
import { FULL_NORM_RECT } from './time.js';
import type { Animatable, CameraMoveType, Easing, Keyframe, Ms, NormRect, Scene } from './types.js';

/**
 * Virtual camera of a scene (CF-309), pure helpers.
 *
 * `Scene.camera.rect` is a crop of the scene canvas in normalised units
 * (`0..1` of the scene width and height). Playback, `renderAt` and every
 * export draw the scene through it, stretched over the output
 * (`cameraTransform`). The schema only asks for a positive size; the editing
 * commands ({@link cameraRectIssue}) also keep the rect inside the scene and
 * at least {@link MIN_CAMERA_SIZE} on each side.
 *
 * Aspect: `cameraTransform` scales x and y independently, so a rect whose
 * normalised width and height differ stretches the picture. The editor keeps
 * `w === h` (the scene's own aspect, so the output is never distorted) unless
 * a caller frees it explicitly; the commands accept any valid rect.
 */

/** Smallest camera width or height the editing commands accept (5 % of the scene side, a 20x zoom). */
export const MIN_CAMERA_SIZE = 0.05;

/** Largest parallax factor accepted by {@link layerCameraTransform} and the document schema. */
export const MAX_LAYER_PARALLAX = 4;

/** Tolerance of the bounds checks, so rects computed in floating point (0.1 + 0.8) are accepted. */
export const CAMERA_EPSILON = 1e-9;

/** Size of the framed rect of the presets: the centred 80 % of the scene. */
export const CAMERA_PRESET_SCALE = 0.8;

/**
 * Camera move presets (Ken Burns): two keyframes over the scene, eased in and out.
 * - `push-in`: the whole scene to the centred 80 %.
 * - `pull-out`: the reverse.
 * - `pan-left` / `pan-right`: an 80 % frame (vertically centred) travelling from one side to the other.
 * - `tilt-up` / `tilt-down`: an 80 % frame (horizontally centred) travelling down to up / up to down.
 */
export const CAMERA_PRESETS = ['push-in', 'pull-out', 'pan-left', 'pan-right', 'tilt-up', 'tilt-down'] as const;
export type CameraPreset = (typeof CAMERA_PRESETS)[number];

/** Easing of the first keyframe of a preset. */
export const CAMERA_PRESET_EASING: Easing = 'ease_in_out';

/**
 * Why `rect` is not an editable camera rect, or `null`: four finite numbers,
 * `w` and `h` from {@link MIN_CAMERA_SIZE} to 1, and the rect inside the
 * scene (`x, y >= 0`, `x + w <= 1`, `y + h <= 1`, within {@link CAMERA_EPSILON}).
 */
export function cameraRectIssue(rect: unknown): string | null {
	if (typeof rect !== 'object' || rect === null) return 'a camera rect is { x, y, w, h }';
	const { x, y, w, h } = rect as Partial<Record<keyof NormRect, unknown>>;
	for (const [key, value] of [['x', x], ['y', y], ['w', w], ['h', h]] as const) {
		if (typeof value !== 'number' || !Number.isFinite(value)) return `camera ${key} must be a finite number`;
	}
	const r = rect as NormRect;
	if (r.w < MIN_CAMERA_SIZE - CAMERA_EPSILON || r.h < MIN_CAMERA_SIZE - CAMERA_EPSILON) return `camera width and height must be at least ${MIN_CAMERA_SIZE}`;
	if (r.w > 1 + CAMERA_EPSILON || r.h > 1 + CAMERA_EPSILON) return 'camera width and height must be at most 1';
	if (r.x < -CAMERA_EPSILON || r.y < -CAMERA_EPSILON || r.x + r.w > 1 + CAMERA_EPSILON || r.y + r.h > 1 + CAMERA_EPSILON) return 'the camera rect must lie inside the scene (0..1)';
	return null;
}

/**
 * Why a camera value (static rect or keyframes) is not editable, or `null`:
 * every rect passes {@link cameraRectIssue}; keyframes are at least one, at
 * integer times `>= 0` in strictly increasing order, with valid easings.
 */
export function cameraValueIssue(value: unknown): string | null {
	if (!isAnimated(value as Animatable<NormRect>)) return cameraRectIssue(value);
	const frames = (value as { keyframes: unknown[] }).keyframes;
	if (frames.length === 0) return 'an animated camera needs at least one keyframe';
	let previous = -1;
	for (const [index, frame] of frames.entries()) {
		if (typeof frame !== 'object' || frame === null) return `camera keyframe ${index} is not an object`;
		const { atMs, value: rect, easing } = frame as Partial<Keyframe<NormRect>>;
		if (typeof atMs !== 'number' || !Number.isInteger(atMs) || atMs < 0) return `camera keyframe ${index}: atMs must be an integer >= 0`;
		if (atMs <= previous) return 'camera keyframes must be sorted by strictly increasing atMs';
		previous = atMs;
		const issue = cameraRectIssue(rect);
		if (issue !== null) return `camera keyframe ${index}: ${issue}`;
		if (easing !== undefined) {
			const easingProblem = cameraEasingIssue(easing);
			if (easingProblem !== null) return `camera keyframe ${index}: ${easingProblem}`;
		}
	}
	return null;
}

const EASING_NAMES: ReadonlySet<string> = new Set(['linear', 'ease_in', 'ease_out', 'ease_in_out']);

function cameraEasingIssue(easing: unknown): string | null {
	if (typeof easing === 'string') return EASING_NAMES.has(easing) ? null : `unknown easing "${easing}"`;
	const points = (easing as { cubicBezier?: unknown } | null)?.cubicBezier;
	if (!Array.isArray(points) || points.length !== 4 || !points.every((item) => typeof item === 'number' && Number.isFinite(item))) return 'cubicBezier needs four finite numbers';
	const [x1, , x2] = points as number[];
	if (x1! < 0 || x1! > 1 || x2! < 0 || x2! > 1) return 'cubicBezier x1 and x2 must be between 0 and 1';
	return null;
}

/** Round to 1e-6 so rects built from sums (`0.1 + 0.8`) store cleanly. */
function round6(value: number): number {
	return Math.round(value * 1e6) / 1e6;
}

/** `rect` with every field rounded to 1e-6 (what the editor stores). */
export function roundCameraRect(rect: NormRect): NormRect {
	return { x: round6(rect.x) + 0, y: round6(rect.y) + 0, w: round6(rect.w), h: round6(rect.h) };
}

/**
 * The nearest editable rect: size clamped to `MIN_CAMERA_SIZE..1` (with
 * `keepAspect`, `w` and `h` both become the clamped `w`, so the scene's
 * aspect is kept), then moved inside the scene; rounded with
 * {@link roundCameraRect}. Non-finite fields fall back to the full frame's.
 */
export function clampCameraRect(rect: NormRect, options: { keepAspect?: boolean } = {}): NormRect {
	const finiteOr = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);
	const clampSize = (value: number): number => Math.min(1, Math.max(MIN_CAMERA_SIZE, finiteOr(value, 1)));
	const w = clampSize(rect.w);
	const h = options.keepAspect ? w : clampSize(rect.h);
	const x = Math.min(1 - w, Math.max(0, finiteOr(rect.x, 0)));
	const y = Math.min(1 - h, Math.max(0, finiteOr(rect.y, 0)));
	return roundCameraRect({ x, y, w, h });
}

/** Whether two rects are equal within {@link CAMERA_EPSILON}. */
export function sameCameraRect(a: NormRect, b: NormRect): boolean {
	return Math.abs(a.x - b.x) <= CAMERA_EPSILON && Math.abs(a.y - b.y) <= CAMERA_EPSILON && Math.abs(a.w - b.w) <= CAMERA_EPSILON && Math.abs(a.h - b.h) <= CAMERA_EPSILON;
}

/** The camera rect of `scene` at scene-local `localMs`: sampled from `scene.camera.rect`, or the full frame without a camera. */
export function sceneCameraRect(scene: Pick<Scene, 'camera'>, localMs: Ms): NormRect {
	return scene.camera ? sampleNormRect(scene.camera.rect, localMs) : { ...FULL_NORM_RECT };
}

/** The keyframes of a scene's camera (empty when it has none or a static rect). */
export function cameraKeyframes(scene: Pick<Scene, 'camera'>): readonly Keyframe<NormRect>[] {
	const rect = scene.camera?.rect;
	return rect !== undefined && isAnimated(rect) ? rect.keyframes : [];
}

/** Whether a value is one of {@link CAMERA_PRESETS}. */
export function isCameraPreset(value: unknown): value is CameraPreset {
	return typeof value === 'string' && (CAMERA_PRESETS as readonly string[]).includes(value);
}

/** Start and end rect of a preset. */
export function cameraPresetRects(preset: CameraPreset, scale = CAMERA_PRESET_SCALE): readonly [NormRect, NormRect] {
	const s = Math.min(1, Math.max(MIN_CAMERA_SIZE, scale));
	const margin = round6(1 - s);
	const centred = round6(margin / 2);
	const full: NormRect = { ...FULL_NORM_RECT };
	const inner: NormRect = { x: centred, y: centred, w: s, h: s };
	switch (preset) {
		case 'push-in':
			return [full, inner];
		case 'pull-out':
			return [inner, full];
		case 'pan-left':
			return [
				{ x: margin, y: centred, w: s, h: s },
				{ x: 0, y: centred, w: s, h: s }
			];
		case 'pan-right':
			return [
				{ x: 0, y: centred, w: s, h: s },
				{ x: margin, y: centred, w: s, h: s }
			];
		case 'tilt-up':
			return [
				{ x: centred, y: margin, w: s, h: s },
				{ x: centred, y: 0, w: s, h: s }
			];
		case 'tilt-down':
			return [
				{ x: centred, y: 0, w: s, h: s },
				{ x: centred, y: margin, w: s, h: s }
			];
	}
}

/**
 * The keyframes of a preset from `startMs` (default 0) to `endMs` (the last
 * ms the playhead reaches in the scene): two keyframes, the first eased with
 * `easing` (default {@link CAMERA_PRESET_EASING}; `'linear'` stores none).
 * @throws RangeError when the times are not integers with `0 <= startMs < endMs`, or for an unknown preset.
 */
export function cameraPresetKeyframes(preset: CameraPreset, endMs: Ms, options: { startMs?: Ms; easing?: Easing; scale?: number } = {}): Keyframe<NormRect>[] {
	if (!isCameraPreset(preset)) throw new RangeError(`unknown camera preset "${String(preset)}"`);
	const startMs = options.startMs ?? 0;
	if (!Number.isInteger(startMs) || !Number.isInteger(endMs) || startMs < 0 || endMs <= startMs) {
		throw new RangeError(`camera preset times must be integers with 0 <= start < end, got ${startMs}..${endMs}`);
	}
	const [from, to] = cameraPresetRects(preset, options.scale);
	const easing = options.easing ?? CAMERA_PRESET_EASING;
	const first: Keyframe<NormRect> = easing === 'linear' ? { atMs: startMs, value: { ...from } } : { atMs: startMs, value: { ...from }, easing };
	return [first, { atMs: endMs, value: { ...to } }];
}

/**
 * The preset closest to a storyboard camera move (`StoryboardMeta.cameraMove`),
 * or `null` when no preset expresses it (`static`, `handheld`, `follow`):
 * dolly and zoom in push in, out pull out; pans and trucks pan; tilts tilt.
 */
export function cameraPresetForMove(move: CameraMoveType | undefined): CameraPreset | null {
	switch (move) {
		case 'dolly_in':
		case 'zoom_in':
			return 'push-in';
		case 'dolly_out':
		case 'zoom_out':
			return 'pull-out';
		case 'pan_left':
		case 'truck_left':
			return 'pan-left';
		case 'pan_right':
		case 'truck_right':
			return 'pan-right';
		case 'tilt_up':
			return 'tilt-up';
		case 'tilt_down':
			return 'tilt-down';
		default:
			return null;
	}
}

/** Corner or body of the camera frame a drag holds. */
export type CameraHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

/** Options of {@link planCameraDrag}. */
export interface CameraDragOptions {
	/** Keep `w === h` while resizing (the scene aspect; default `true`). */
	keepAspect?: boolean;
	/** Resize around the centre instead of the opposite corner. */
	fromCentre?: boolean;
}

/**
 * The rect a drag of the camera frame produces: `start` moved (`move`) or one
 * corner dragged by `dx`, `dy` (normalised scene units, from where the drag
 * began). Moves are clamped into the scene; resizes keep the opposite corner
 * (or the centre) fixed, never go below {@link MIN_CAMERA_SIZE} or out of the
 * scene, and with `keepAspect` keep `w === h` (the larger of the two
 * proposed sizes wins, then it is limited by the room on both axes).
 */
export function planCameraDrag(start: NormRect, handle: CameraHandle, dx: number, dy: number, options: CameraDragOptions = {}): NormRect {
	const ddx = Number.isFinite(dx) ? dx : 0;
	const ddy = Number.isFinite(dy) ? dy : 0;
	if (handle === 'move') {
		return clampCameraRect({ x: start.x + ddx, y: start.y + ddy, w: start.w, h: start.h });
	}
	const keepAspect = options.keepAspect ?? true;
	const fromCentre = options.fromCentre ?? false;
	const west = handle === 'nw' || handle === 'sw';
	const north = handle === 'nw' || handle === 'ne';
	const signX = west ? -1 : 1;
	const signY = north ? -1 : 1;
	const factor = fromCentre ? 2 : 1;
	// Proposed sizes.
	let w = start.w + signX * ddx * factor;
	let h = start.h + signY * ddy * factor;
	// The fixed point: the opposite corner or the centre.
	const anchorX = fromCentre ? start.x + start.w / 2 : west ? start.x + start.w : start.x;
	const anchorY = fromCentre ? start.y + start.h / 2 : north ? start.y + start.h : start.y;
	// Room available from the anchor in the drag direction (both sides when from the centre).
	const roomX = fromCentre ? 2 * Math.min(anchorX, 1 - anchorX) : west ? anchorX : 1 - anchorX;
	const roomY = fromCentre ? 2 * Math.min(anchorY, 1 - anchorY) : north ? anchorY : 1 - anchorY;
	if (keepAspect) {
		// Follow the axis that moved further relative to the start; keep the ratio of the start rect.
		const ratio = start.h / start.w;
		const scale = Math.max(w / start.w, h / start.h);
		w = start.w * scale;
		h = w * ratio;
		const maxScale = Math.min(roomX / start.w, roomY / start.h);
		const minScale = Math.max(MIN_CAMERA_SIZE / start.w, MIN_CAMERA_SIZE / start.h);
		const limited = Math.min(Math.max(scale, minScale), Math.max(minScale, maxScale));
		w = start.w * limited;
		h = start.h * limited;
	} else {
		w = Math.min(Math.max(w, MIN_CAMERA_SIZE), Math.max(MIN_CAMERA_SIZE, roomX));
		h = Math.min(Math.max(h, MIN_CAMERA_SIZE), Math.max(MIN_CAMERA_SIZE, roomY));
	}
	const x = fromCentre ? anchorX - w / 2 : west ? anchorX - w : anchorX;
	const y = fromCentre ? anchorY - h / 2 : north ? anchorY - h : anchorY;
	return clampCameraRect({ x, y, w, h });
}

/**
 * Per-layer camera transform with parallax depth scaling and optional preview
 * offset. Shared by `renderer-pixi`, `exporter-svg`, and `exporter-hyperframes`
 * so live rendering and exports produce identical parallax framing.
 *
 * Relative to the neutral full-frame camera `{ x: 0, y: 0, w: 1, h: 1 }`:
 * - Camera pan `(cx - 0.5, cy - 0.5)` and zoom `(w - 1, h - 1)` are scaled by
 *   `parallax` (default `1`, clamped to `0..MAX_LAYER_PARALLAX` if finite, else `1`).
 * - `previewOffset` (`{ x, y }` in normalised scene units, default `0`) is
 *   added to the panned centre scaled by `parallax`, enabling interactive
 *   parallax preview / sway without mutating the document.
 * - When `parallax === 1` and `previewOffset` is absent or `{ x: 0, y: 0 }`,
 *   this returns the exact same transform as {@link cameraTransform}.
 *
 * Effective `w` and `h` are floored at `1e-4` so `parallax > 1` with deep zoom
 * never divides by zero or inverts the frame.
 */
export function layerCameraTransform(
	rect: NormRect,
	sceneSize: { readonly width: number; readonly height: number },
	outSize: { readonly width: number; readonly height: number },
	parallax = 1,
	previewOffset?: { readonly x: number; readonly y: number }
): { scaleX: number; scaleY: number; x: number; y: number } {
	const p = Number.isFinite(parallax) ? Math.max(0, Math.min(MAX_LAYER_PARALLAX, parallax)) : 1;
	const ox = previewOffset && Number.isFinite(previewOffset.x) ? previewOffset.x : 0;
	const oy = previewOffset && Number.isFinite(previewOffset.y) ? previewOffset.y : 0;
	if (p === 1 && ox === 0 && oy === 0) {
		return cameraTransform(rect, sceneSize.width, sceneSize.height, outSize.width, outSize.height);
	}
	const cx = rect.x + rect.w / 2;
	const cy = rect.y + rect.h / 2;
	const effW = Math.max(1e-4, 1 + (rect.w - 1) * p);
	const effH = Math.max(1e-4, 1 + (rect.h - 1) * p);
	const effCx = 0.5 + (cx - 0.5 + ox) * p;
	const effCy = 0.5 + (cy - 0.5 + oy) * p;
	const t = cameraTransform(
		{
			x: effCx - effW / 2,
			y: effCy - effH / 2,
			w: effW,
			h: effH
		},
		sceneSize.width,
		sceneSize.height,
		outSize.width,
		outSize.height
	);
	return { scaleX: t.scaleX, scaleY: t.scaleY, x: t.x + 0, y: t.y + 0 };
}
