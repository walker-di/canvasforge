import { describe, expect, it } from 'vitest';
import {
	CAMERA_PRESETS,
	CommandError,
	MIN_CAMERA_SIZE,
	cameraKeyframes,
	cameraPresetForMove,
	cameraPresetKeyframes,
	cameraPresetRects,
	cameraRectIssue,
	cameraTransform,
	cameraValueIssue,
	clampCameraRect,
	createStore,
	parseDocument,
	planCameraDrag,
	removeCameraKeyframe,
	resolveFrame,
	sceneCameraRect,
	setCamera,
	setCameraEasing,
	setCameraKeyframe,
	CAMERA_MOVE_TYPES,
	type CFDocument,
	type DocumentStore,
	type NormRect
} from '../src/index.js';
import { doc, scene } from './helpers.js';

const full: NormRect = { x: 0, y: 0, w: 1, h: 1 };

function newStore(): DocumentStore {
	return createStore(doc([scene('a', 3000), scene('b', 2000)]));
}

function expectCommandError(fn: () => void, code: string): void {
	try {
		fn();
	} catch (error) {
		expect(error).toBeInstanceOf(CommandError);
		expect((error as CommandError).code).toBe(code);
		return;
	}
	throw new Error('expected a CommandError');
}

/** apply -> undo -> redo equality, one history entry. */
function roundTrip(store: DocumentStore, run: () => void): CFDocument {
	const before = store.get();
	const entries = store.history().length;
	run();
	const after = store.get();
	expect(store.history().length).toBe(entries + 1);
	store.undo();
	expect(store.get()).toEqual(before);
	store.redo();
	expect(store.get()).toEqual(after);
	expect(parseDocument(JSON.parse(JSON.stringify(after))).ok).toBe(true);
	return after;
}

describe('camera rect validation', () => {
	it.each([
		[{ x: 0, y: 0, w: 1, h: 1 }, null],
		[{ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, null],
		[{ x: 0.95, y: 0.95, w: 0.05, h: 0.05 }, null],
		[{ x: 0.1 + 0.2, y: 0, w: 0.7, h: 0.7 }, null],
		[{ x: 0, y: 0, w: 0.04, h: 0.5 }, /at least/],
		[{ x: 0, y: 0, w: 1.1, h: 1 }, /at most 1/],
		[{ x: -0.1, y: 0, w: 0.5, h: 0.5 }, /inside/],
		[{ x: 0.6, y: 0, w: 0.5, h: 0.5 }, /inside/],
		[{ x: 0, y: 0, w: Number.NaN, h: 1 }, /finite/],
		[{ x: 0, y: 0, w: 1 }, /finite/],
		[null, /x, y, w, h/]
	])('cameraRectIssue(%j)', (rect, expected) => {
		const issue = cameraRectIssue(rect);
		if (expected === null) expect(issue).toBeNull();
		else expect(issue).toMatch(expected);
	});

	it('checks keyframes: times, order, rects and easings', () => {
		expect(cameraValueIssue({ keyframes: [{ atMs: 0, value: full }] })).toBeNull();
		expect(cameraValueIssue({ keyframes: [] })).toMatch(/at least one/);
		expect(cameraValueIssue({ keyframes: [{ atMs: 0.5, value: full }] })).toMatch(/integer/);
		expect(cameraValueIssue({ keyframes: [{ atMs: 10, value: full }, { atMs: 10, value: full }] })).toMatch(/increasing/);
		expect(cameraValueIssue({ keyframes: [{ atMs: 0, value: { x: 0, y: 0, w: 2, h: 1 } }] })).toMatch(/keyframe 0/);
		expect(cameraValueIssue({ keyframes: [{ atMs: 0, value: full, easing: 'bouncy' }] })).toMatch(/unknown easing/);
		expect(cameraValueIssue({ keyframes: [{ atMs: 0, value: full, easing: { cubicBezier: [2, 0, 0, 1] } }] })).toMatch(/x1 and x2/);
	});

	it('clamps rects into the scene, keeping the aspect when asked', () => {
		expect(clampCameraRect({ x: 0.9, y: -1, w: 0.5, h: 0.25 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.25 });
		expect(clampCameraRect({ x: 0, y: 0, w: 0.5, h: 0.25 }, { keepAspect: true })).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
		expect(clampCameraRect({ x: 0, y: 0, w: 0.001, h: 3 })).toEqual({ x: 0, y: 0, w: MIN_CAMERA_SIZE, h: 1 });
		expect(clampCameraRect({ x: Number.NaN, y: 0, w: Number.POSITIVE_INFINITY, h: 0.5 })).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
	});

	it('a square rect keeps the scene aspect in the camera transform (uniform scale)', () => {
		const camera = cameraTransform({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, 1280, 720, 1280, 720);
		expect(camera.scaleX).toBeCloseTo(camera.scaleY, 12);
		const stretched = cameraTransform({ x: 0, y: 0, w: 0.5, h: 1 }, 1280, 720, 1280, 720);
		expect(stretched.scaleX).not.toBeCloseTo(stretched.scaleY);
	});
});

describe('camera presets', () => {
	it('push-in goes from the full frame to the centred 80 % with an ease in-out', () => {
		expect(cameraPresetKeyframes('push-in', 2999)).toEqual([
			{ atMs: 0, value: full, easing: 'ease_in_out' },
			{ atMs: 2999, value: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }
		]);
	});

	it('pull-out reverses push-in; pans and tilts travel an 80 % frame', () => {
		const [pushFrom, pushTo] = cameraPresetRects('push-in');
		expect(cameraPresetRects('pull-out')).toEqual([pushTo, pushFrom]);
		expect(cameraPresetRects('pan-left')).toEqual([
			{ x: 0.2, y: 0.1, w: 0.8, h: 0.8 },
			{ x: 0, y: 0.1, w: 0.8, h: 0.8 }
		]);
		expect(cameraPresetRects('pan-right')[1]).toEqual({ x: 0.2, y: 0.1, w: 0.8, h: 0.8 });
		expect(cameraPresetRects('tilt-up')).toEqual([
			{ x: 0.1, y: 0.2, w: 0.8, h: 0.8 },
			{ x: 0.1, y: 0, w: 0.8, h: 0.8 }
		]);
		expect(cameraPresetRects('tilt-down')[1]).toEqual({ x: 0.1, y: 0.2, w: 0.8, h: 0.8 });
		for (const preset of CAMERA_PRESETS) for (const rect of cameraPresetRects(preset)) expect(cameraRectIssue(rect)).toBeNull();
	});

	it('takes a start time, a linear easing and rejects bad times', () => {
		expect(cameraPresetKeyframes('pan-left', 1000, { startMs: 200, easing: 'linear' })[0]).toEqual({ atMs: 200, value: { x: 0.2, y: 0.1, w: 0.8, h: 0.8 } });
		expect(() => cameraPresetKeyframes('push-in', 0)).toThrow(RangeError);
		expect(() => cameraPresetKeyframes('push-in', 10.5)).toThrow(RangeError);
		expect(() => cameraPresetKeyframes('zoom' as never, 100)).toThrow(RangeError);
	});

	it('maps storyboard camera moves to presets', () => {
		const mapped = Object.fromEntries(CAMERA_MOVE_TYPES.map((move) => [move, cameraPresetForMove(move)]));
		expect(mapped).toEqual({
			static: null,
			pan_left: 'pan-left',
			pan_right: 'pan-right',
			tilt_up: 'tilt-up',
			tilt_down: 'tilt-down',
			dolly_in: 'push-in',
			dolly_out: 'pull-out',
			truck_left: 'pan-left',
			truck_right: 'pan-right',
			zoom_in: 'push-in',
			zoom_out: 'pull-out',
			handheld: null,
			follow: null
		});
		expect(cameraPresetForMove(undefined)).toBeNull();
	});
});

describe('planCameraDrag', () => {
	const start: NormRect = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };

	it('moves and clamps into the scene', () => {
		expect(planCameraDrag(start, 'move', 0.1, -0.05)).toEqual({ x: 0.3, y: 0.15, w: 0.5, h: 0.5 });
		expect(planCameraDrag(start, 'move', 1, 1)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
	});

	it('resizes from a corner keeping the opposite corner and the aspect', () => {
		expect(planCameraDrag(start, 'se', 0.1, 0)).toEqual({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 });
		expect(planCameraDrag(start, 'nw', -0.1, -0.02)).toEqual({ x: 0.1, y: 0.1, w: 0.6, h: 0.6 });
		// Limited by the room on the tighter axis.
		expect(planCameraDrag(start, 'se', 1, 0)).toEqual({ x: 0.2, y: 0.2, w: 0.8, h: 0.8 });
		// Never below the minimum size.
		expect(planCameraDrag(start, 'se', -1, -1)).toEqual({ x: 0.2, y: 0.2, w: MIN_CAMERA_SIZE, h: MIN_CAMERA_SIZE });
	});

	it('frees the aspect and resizes from the centre on request', () => {
		expect(planCameraDrag(start, 'ne', 0.1, 0, { keepAspect: false })).toEqual({ x: 0.2, y: 0.2, w: 0.6, h: 0.5 });
		expect(planCameraDrag(start, 'se', 0.05, 0.05, { fromCentre: true })).toEqual({ x: 0.15, y: 0.15, w: 0.6, h: 0.6 });
	});
});

describe('camera commands', () => {
	it('setCamera sets a static rect, keyframes and clears, one undo step each', () => {
		const store = newStore();
		roundTrip(store, () => setCamera(store, 'a', { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }));
		expect(store.get().scenes[0]!.camera).toEqual({ rect: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } });
		expect(store.history().at(-1)?.label).toBe('set-camera');
		roundTrip(store, () => setCamera(store, 'a', { keyframes: cameraPresetKeyframes('push-in', 2999) }, { label: 'camera-preset', target: 'x' }));
		expect(store.history().at(-1)?.label).toBe('camera-preset');
		expect(cameraKeyframes(store.get().scenes[0]!)).toHaveLength(2);
		roundTrip(store, () => setCamera(store, 'a', null));
		expect(store.get().scenes[0]!.camera).toBeUndefined();
		expect(store.history().at(-1)?.label).toBe('clear-camera');
	});

	it('setCamera validates and rounds', () => {
		const store = newStore();
		expectCommandError(() => setCamera(store, 'nope', full), 'not_found');
		expectCommandError(() => setCamera(store, 'a', { x: 0, y: 0, w: 0.01, h: 0.01 }), 'invalid');
		expectCommandError(() => setCamera(store, 'a', { keyframes: [{ atMs: 5, value: full }, { atMs: 1, value: full }] }), 'invalid');
		setCamera(store, 'a', { x: 0.1 + 0.2, y: 0, w: 0.7, h: 0.7 });
		expect(store.get().scenes[0]!.camera?.rect).toEqual({ x: 0.3, y: 0, w: 0.7, h: 0.7 });
		setCamera(store, 'a', { keyframes: [{ atMs: 0, value: full, easing: 'linear' }] });
		expect(store.get().scenes[0]!.camera?.rect).toEqual({ keyframes: [{ atMs: 0, value: full }] });
	});

	it('setCameraKeyframe inserts in order, replaces keeping the easing, and starts animating a static camera', () => {
		const store = newStore();
		setCamera(store, 'a', full);
		roundTrip(store, () => setCameraKeyframe(store, 'a', 1000, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, 'ease_out'));
		expect(cameraKeyframes(store.get().scenes[0]!)).toEqual([{ atMs: 1000, value: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, easing: 'ease_out' }]);
		setCameraKeyframe(store, 'a', 0, full);
		setCameraKeyframe(store, 'a', 1000, { x: 0, y: 0, w: 0.5, h: 0.5 });
		expect(cameraKeyframes(store.get().scenes[0]!)).toEqual([
			{ atMs: 0, value: full },
			{ atMs: 1000, value: { x: 0, y: 0, w: 0.5, h: 0.5 }, easing: 'ease_out' }
		]);
		expectCommandError(() => setCameraKeyframe(store, 'a', -1, full), 'invalid');
		expectCommandError(() => setCameraKeyframe(store, 'a', 10, { x: 0.9, y: 0, w: 0.5, h: 0.5 }), 'invalid');
		// A scene without a camera.
		setCameraKeyframe(store, 'b', 500, full);
		expect(store.get().scenes[1]!.camera).toEqual({ rect: { keyframes: [{ atMs: 500, value: full }] } });
	});

	it('removeCameraKeyframe collapses to a static rect and keeps the camera', () => {
		const store = newStore();
		setCamera(store, 'a', { keyframes: cameraPresetKeyframes('push-in', 2999) });
		roundTrip(store, () => removeCameraKeyframe(store, 'a', 0));
		expect(store.get().scenes[0]!.camera?.rect).toEqual({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
		expectCommandError(() => removeCameraKeyframe(store, 'a', 0), 'not_found');
		setCameraKeyframe(store, 'b', 100, full);
		removeCameraKeyframe(store, 'b', 100);
		expect(store.get().scenes[1]!.camera?.rect).toEqual(full);
	});

	it('setCameraEasing sets and clears easings of the named keyframes', () => {
		const store = newStore();
		setCamera(store, 'a', { keyframes: cameraPresetKeyframes('push-in', 2999) });
		roundTrip(store, () => setCameraEasing(store, 'a', [0], { cubicBezier: [0.2, 0, 0.2, 1] }));
		expect(cameraKeyframes(store.get().scenes[0]!)[0]!.easing).toEqual({ cubicBezier: [0.2, 0, 0.2, 1] });
		setCameraEasing(store, 'a', [0], 'linear');
		expect(cameraKeyframes(store.get().scenes[0]!)[0]!.easing).toBeUndefined();
		expectCommandError(() => setCameraEasing(store, 'a', [0], { cubicBezier: [3, 0, 0, 1] }), 'invalid');
	});

	it('quick repeats coalesce on the default target; an explicit target: undefined is always its own undo step', () => {
		const store = newStore();
		setCamera(store, 'a', full);
		setCamera(store, 'a', { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
		expect(store.history().map((entry) => entry.label)).toEqual(['set-camera']);
		const discrete = createStore(doc([scene('a', 3000)]));
		setCamera(discrete, 'a', { keyframes: cameraPresetKeyframes('push-in', 2999) }, { label: 'p', target: undefined });
		setCamera(discrete, 'a', { keyframes: cameraPresetKeyframes('pan-left', 2999) }, { label: 'p', target: undefined });
		setCameraEasing(discrete, 'a', [0], 'ease_in', { label: 'e', target: undefined });
		setCameraEasing(discrete, 'a', [2999], 'ease_in', { label: 'e', target: undefined });
		removeCameraKeyframe(discrete, 'a', 0, { label: 'r', target: undefined });
		setCameraKeyframe(discrete, 'a', 1000, full, undefined, { label: 'k', target: undefined });
		setCameraKeyframe(discrete, 'a', 2000, full, undefined, { label: 'k', target: undefined });
		expect(discrete.history().map((entry) => entry.label)).toEqual(['p', 'p', 'e', 'e', 'r', 'k', 'k']);
	});

	it('the camera of a frame and sceneCameraRect agree', () => {
		const store = newStore();
		setCamera(store, 'a', { keyframes: cameraPresetKeyframes('push-in', 2000, { easing: 'linear' }) });
		const current = store.get();
		expect(resolveFrame(current, 1000).cameraRect).toEqual(sceneCameraRect(current.scenes[0]!, 1000));
		expect(sceneCameraRect(current.scenes[0]!, 1000)).toEqual({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
		expect(sceneCameraRect(current.scenes[1]!, 0)).toEqual(full);
	});

	it('setCameraEasing skips no-op transactions when no keyframe matches or easing is unchanged', () => {
		const store = newStore();
		setCamera(store, 'a', { keyframes: cameraPresetKeyframes('push-in', 2000, { easing: 'ease_in' }) });
		const before = store.history().length;
		setCameraEasing(store, 'a', [999], 'ease_out');
		expect(store.history().length).toBe(before);
		setCameraEasing(store, 'a', [0], 'ease_in');
		expect(store.history().length).toBe(before);
		expect(() => setCameraEasing(store, 'a', [999], 'invalid-preset' as never)).toThrow();
	});
});
