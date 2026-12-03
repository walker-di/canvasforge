import { cameraRectIssue, cameraValueIssue, roundCameraRect } from '../camera.js';
import { isAnimated } from '../animate.js';
import { easingSchema } from '../schema.js';
import type { Animatable, CFDocument, Easing, Keyframe, NormRect, Scene } from '../types.js';
import { CommandError } from './commands.js';
import { findScene } from './find.js';
import { cloneJson } from './ids.js';
import type { CFDraft, DocumentStore } from './store.js';

/**
 * Scene camera commands (CF-309). Each validates first (throwing
 * {@link CommandError} without touching state) and runs exactly one
 * `store.transact`. Rects are checked with `cameraRectIssue` (inside the
 * scene, at least `MIN_CAMERA_SIZE`) and stored rounded to 1e-6.
 */

/**
 * Options of the camera commands: the history label and the coalescing target
 * (default `"<sceneId>:camera"`; an explicit `target: undefined` never
 * coalesces, for discrete edits that must each be one undo step).
 */
export interface CameraCommandOptions {
	label?: string;
	target?: string | undefined;
}

function transactOptions(options: CameraCommandOptions, sceneId: string): { target?: string } {
	const target = 'target' in options ? options.target : `${sceneId}:camera`;
	return target === undefined ? {} : { target };
}

function requireScene(doc: CFDocument, sceneId: string): { scene: Scene; index: number } {
	const found = findScene(doc, sceneId);
	if (!found) throw new CommandError('not_found', `scene "${sceneId}" not found`);
	return found;
}

function checkRect(rect: unknown): NormRect {
	const issue = cameraRectIssue(rect);
	if (issue !== null) throw new CommandError('invalid', issue);
	return roundCameraRect(rect as NormRect);
}

function cleanValue(value: Animatable<NormRect>): Animatable<NormRect> {
	if (!isAnimated(value)) return roundCameraRect(value);
	return {
		keyframes: value.keyframes.map((frame) => {
			const out: Keyframe<NormRect> = { atMs: frame.atMs, value: roundCameraRect(frame.value) };
			if (frame.easing !== undefined && frame.easing !== 'linear') out.easing = cloneJson(frame.easing);
			return out;
		})
	};
}

function writeCamera(draft: CFDraft<CFDocument>, index: number, value: Animatable<NormRect> | null): void {
	const scene = draft.scenes[index] as unknown as Record<string, unknown>;
	if (value === null) delete scene['camera'];
	else scene['camera'] = { rect: value };
}

/**
 * Set (or with `null` remove) the camera of a scene: a static rect or
 * keyframes (`cameraValueIssue`: valid rects, integer times in strictly
 * increasing order, valid easings; `'linear'` easings are dropped). Label
 * `set-camera` (`clear-camera` for `null`), target `"<sceneId>:camera"`
 * unless `options` say otherwise (quick repeats with the same label and
 * target coalesce into one undo step).
 * @throws CommandError `not_found` (scene) or `invalid`.
 */
export function setCamera(store: DocumentStore, sceneId: string, value: Animatable<NormRect> | null, options: CameraCommandOptions = {}): void {
	const { index } = requireScene(store.get(), sceneId);
	let clean: Animatable<NormRect> | null = null;
	if (value !== null) {
		const issue = cameraValueIssue(value);
		if (issue !== null) throw new CommandError('invalid', issue);
		clean = cleanValue(value);
	}
	store.transact(options.label ?? (value === null ? 'clear-camera' : 'set-camera'), (draft) => writeCamera(draft, index, clean), transactOptions(options, sceneId));
}

/**
 * Set a camera keyframe at scene-local `atMs` (integer >= 0). A scene
 * without a camera or with a static rect gets `{ keyframes: [frame] }`; a
 * keyframe at the same time is replaced (keeping its easing when `easing` is
 * omitted); otherwise it is inserted in time order. Label
 * `set-camera-keyframe`, target `"<sceneId>:camera"`.
 * @throws CommandError `not_found` or `invalid` (time, rect or easing).
 */
export function setCameraKeyframe(store: DocumentStore, sceneId: string, atMs: number, rect: NormRect, easing?: Easing, options: CameraCommandOptions = {}): void {
	const { scene, index } = requireScene(store.get(), sceneId);
	if (!Number.isInteger(atMs) || atMs < 0) throw new CommandError('invalid', `keyframe time ${atMs} must be an integer >= 0`);
	const value = checkRect(rect);
	const current = scene.camera?.rect;
	const frames: Keyframe<NormRect>[] = current !== undefined && isAnimated(current) ? current.keyframes.map((frame) => cloneJson(frame)) : [];
	const frame: Keyframe<NormRect> = { atMs, value };
	if (easing !== undefined) frame.easing = cloneJson(easing);
	const same = frames.findIndex((item) => item.atMs === atMs);
	if (same >= 0) {
		if (easing === undefined && frames[same]!.easing !== undefined) frame.easing = frames[same]!.easing!;
		frames[same] = frame;
	} else {
		const after = frames.findIndex((item) => item.atMs > atMs);
		frames.splice(after < 0 ? frames.length : after, 0, frame);
	}
	const next: Animatable<NormRect> = { keyframes: frames };
	const issue = cameraValueIssue(next);
	if (issue !== null) throw new CommandError('invalid', issue);
	const clean = cleanValue(next);
	store.transact(options.label ?? 'set-camera-keyframe', (draft) => writeCamera(draft, index, clean), transactOptions(options, sceneId));
}

/**
 * Remove the camera keyframe at `atMs`. When at most one keyframe remains,
 * the camera becomes static: the remaining keyframe's rect, or the removed
 * one's when none remains (the camera itself stays). Label
 * `remove-camera-keyframe`, target `"<sceneId>:camera"`.
 * @throws CommandError `not_found` (scene, no camera keyframes or none at `atMs`).
 */
export function removeCameraKeyframe(store: DocumentStore, sceneId: string, atMs: number, options: CameraCommandOptions = {}): void {
	const { scene, index } = requireScene(store.get(), sceneId);
	const current = scene.camera?.rect;
	const frames = current !== undefined && isAnimated(current) ? current.keyframes : [];
	const at = frames.findIndex((frame) => frame.atMs === atMs);
	if (at < 0) throw new CommandError('not_found', `the camera of scene "${sceneId}" has no keyframe at ${atMs} ms`);
	const remaining = frames.filter((_frame, i) => i !== at);
	const next: Animatable<NormRect> = remaining.length <= 1 ? (remaining[0] ?? frames[at]!).value : { keyframes: remaining };
	const clean = cleanValue(cloneJson(next));
	store.transact(options.label ?? 'remove-camera-keyframe', (draft) => writeCamera(draft, index, clean), transactOptions(options, sceneId));
}

/**
 * Set the easing of the camera keyframes at `times` (it shapes the move from
 * each to the next); `'linear'` or `undefined` removes the field. Times with
 * no keyframe are ignored. Label `camera-easing`, target `"<sceneId>:camera"`.
 * @throws CommandError `not_found` (scene) or `invalid` (easing).
 */
function sameEasing(a: Easing | undefined, b: Easing | undefined): boolean {
	if (a === b) return true;
	if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
		return a.cubicBezier.every((value, index) => value === b.cubicBezier[index]);
	}
	return false;
}

export function setCameraEasing(store: DocumentStore, sceneId: string, times: readonly number[], easing: Easing | undefined, options: CameraCommandOptions = {}): void {
	const { scene, index } = requireScene(store.get(), sceneId);
	if (easing !== undefined) {
		const parsed = easingSchema.safeParse(easing);
		if (!parsed.success) throw new CommandError('invalid', `camera easing: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
	}
	const current = scene.camera?.rect;
	if (current === undefined || !isAnimated(current)) return;
	const normalizedEasing = easing === undefined || easing === 'linear' ? undefined : cloneJson(easing);
	const wanted = new Set(times);
	let changed = false;
	const frames = current.keyframes.map((frame) => {
		if (!wanted.has(frame.atMs)) return cloneJson(frame);
		if (sameEasing(frame.easing, normalizedEasing)) return cloneJson(frame);
		changed = true;
		const out: Keyframe<NormRect> = { atMs: frame.atMs, value: cloneJson(frame.value) };
		if (normalizedEasing !== undefined) out.easing = normalizedEasing;
		return out;
	});
	if (!changed) return;
	const next: Animatable<NormRect> = { keyframes: frames };
	const issue = cameraValueIssue(next);
	if (issue !== null) throw new CommandError('invalid', issue);
	const clean = cleanValue(next);
	store.transact(options.label ?? 'camera-easing', (draft) => writeCamera(draft, index, clean), transactOptions(options, sceneId));
}
