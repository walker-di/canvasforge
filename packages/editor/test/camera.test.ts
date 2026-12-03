import { CommandError, MIN_CAMERA_SIZE, setNodeProps, type CFDocument, type NormRect } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { adjacentCameraKeyframe, cameraKeyframeAt, cameraValueWithRect, snapCameraCentre } from '../src/camera.js';
import { doc, makeEditor, rect, scene, type Harness } from './helpers.js';

const live: Harness[] = [];
const full: NormRect = { x: 0, y: 0, w: 1, h: 1 };

async function setup(document?: CFDocument): Promise<Harness> {
	const harness = await makeEditor(document ?? doc([scene('s1', 3000, [rect('a')]), scene('s2', 2000)]));
	live.push(harness);
	return harness;
}

afterEach(() => {
	for (const { editor } of live.splice(0)) editor.destroy();
});

const cameraOf = (harness: Harness, index = 0) => harness.editor.store.get().scenes[index]!.camera;
const labels = (harness: Harness) => harness.editor.store.history().map((entry) => entry.label);

describe('camera planners', () => {
	it('cameraValueWithRect sets a static rect or the keyframe at a time', () => {
		expect(cameraValueWithRect({}, 100, full)).toEqual(full);
		expect(cameraValueWithRect({ camera: { rect: { x: 0, y: 0, w: 0.5, h: 0.5 } } }, 100, full)).toEqual(full);
		const animated = { camera: { rect: { keyframes: [{ atMs: 0, value: full, easing: 'ease_in' as const }, { atMs: 1000, value: full }] } } };
		expect(cameraValueWithRect(animated, 500, { x: 0, y: 0, w: 0.5, h: 0.5 })).toEqual({
			keyframes: [{ atMs: 0, value: full, easing: 'ease_in' }, { atMs: 500, value: { x: 0, y: 0, w: 0.5, h: 0.5 } }, { atMs: 1000, value: full }]
		});
		expect(cameraValueWithRect(animated, 0, { x: 0, y: 0, w: 0.5, h: 0.5 })).toEqual({
			keyframes: [{ atMs: 0, value: { x: 0, y: 0, w: 0.5, h: 0.5 }, easing: 'ease_in' }, { atMs: 1000, value: full }]
		});
		expect(cameraKeyframeAt(animated, 1000)).toBe(true);
		expect(cameraKeyframeAt(animated, 999)).toBe(false);
		expect(adjacentCameraKeyframe(animated, 500, 1)).toBe(1000);
		expect(adjacentCameraKeyframe(animated, 500, -1)).toBe(0);
		expect(adjacentCameraKeyframe(animated, 0, -1)).toBeNull();
		expect(adjacentCameraKeyframe({}, 0, 1)).toBeNull();
	});

	it('snaps the centre to the scene centre within the threshold', () => {
		expect(snapCameraCentre({ x: 0.11, y: 0.3, w: 0.8, h: 0.4 }, 0.02, 0.02)).toEqual({ rect: { x: 0.1, y: 0.3, w: 0.8, h: 0.4 }, snappedX: true, snappedY: true });
		expect(snapCameraCentre({ x: 0.2, y: 0.3, w: 0.5, h: 0.5 }, 0.02, 0.02).snappedX).toBe(false);
	});
});

describe('editor.camera', () => {
	it('enables, sets, resets and disables, one undo step each', async () => {
		const harness = await setup();
		const { editor } = harness;
		expect(editor.camera.enabled).toBe(false);
		expect(editor.camera.rect()).toEqual(full);
		editor.camera.enable();
		expect(cameraOf(harness)).toEqual({ rect: full });
		editor.camera.enable();
		editor.camera.setRect({ x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, { keepAspect: true });
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.1, y: 0.2, w: 0.5, h: 0.5 });
		expect(editor.camera.setRect({ x: 0.9, y: 0, w: 0.5, h: 0.01 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: MIN_CAMERA_SIZE });
		editor.camera.reset();
		expect(cameraOf(harness)).toEqual({ rect: full });
		editor.camera.disable();
		expect(cameraOf(harness)).toBeUndefined();
		// setRect twice in a row coalesces.
		expect(labels(harness)).toEqual(['camera-enable', 'camera-set-rect', 'camera-reset', 'camera-disable']);
		editor.undo();
		expect(cameraOf(harness)).toEqual({ rect: full });
		editor.undo();
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.5, y: 0, w: 0.5, h: MIN_CAMERA_SIZE });
	});

	it('setRect on an animated camera writes the keyframe at the playhead (never past the last playhead ms)', async () => {
		const harness = await setup();
		const { editor } = harness;
		editor.camera.applyPreset('push-in');
		expect(cameraOf(harness)?.rect).toEqual({
			keyframes: [{ atMs: 0, value: full, easing: 'ease_in_out' }, { atMs: 2999, value: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }]
		});
		expect(editor.camera.animated).toBe(true);
		editor.seek(1000.4);
		expect(editor.camera.keyframeAtPlayhead()).toBe(false);
		editor.camera.setRect({ x: 0, y: 0, w: 0.5, h: 0.5 });
		expect(editor.camera.keyframes().map((frame) => frame.atMs)).toEqual([0, 1000, 2999]);
		expect(editor.camera.keyframeAtPlayhead()).toBe(true);
		expect(editor.camera.keyframes()[1]!.value).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
		// The preset of the last scene ends on its very end.
		editor.selectScene('s2');
		editor.camera.applyPreset('pan-right', { easing: 'linear' });
		expect(cameraOf(harness, 1)?.rect).toEqual({ keyframes: [{ atMs: 0, value: { x: 0, y: 0.1, w: 0.8, h: 0.8 } }, { atMs: 2000, value: { x: 0.2, y: 0.1, w: 0.8, h: 0.8 } }] });
	});

	it('presets produce keyframes for every kind and replace earlier keyframes', async () => {
		const harness = await setup();
		const { editor } = harness;
		for (const preset of ['push-in', 'pull-out', 'pan-left', 'pan-right', 'tilt-up', 'tilt-down'] as const) {
			editor.camera.applyPreset(preset);
			expect(editor.camera.keyframes()).toHaveLength(2);
		}
		expect(editor.camera.keyframes()[1]!.value).toEqual({ x: 0.1, y: 0.2, w: 0.8, h: 0.8 });
		// Each preset is its own undo step: undo returns to the previous preset, not to no camera.
		expect(labels(harness)).toEqual(Array.from({ length: 6 }, () => 'camera-preset'));
		editor.undo();
		expect(editor.camera.keyframes()[1]!.value).toEqual({ x: 0.1, y: 0, w: 0.8, h: 0.8 });
	});

	it('discrete camera edits made in quick succession stay separate undo steps', async () => {
		const harness = await setup();
		const { editor } = harness;
		editor.camera.enable();
		editor.seek(1000);
		editor.camera.toggleKeyframe();
		editor.seek(2000);
		editor.camera.toggleKeyframe();
		editor.seek(2500);
		editor.camera.toggleKeyframe();
		editor.seek(500);
		editor.camera.setRect({ x: 0, y: 0, w: 0.5, h: 0.5 });
		editor.camera.setRect({ x: 0.1, y: 0, w: 0.5, h: 0.5 });
		editor.seek(1500);
		editor.camera.setRect({ x: 0.2, y: 0, w: 0.5, h: 0.5 });
		editor.camera.setEasing([1000], 'ease_in');
		editor.camera.setEasing([2000], 'ease_out');
		editor.camera.deleteKeyframes([1000]);
		editor.camera.deleteKeyframes([2000]);
		editor.seek(500);
		editor.camera.toggleKeyframe();
		editor.seek(1500);
		editor.camera.toggleKeyframe();
		editor.camera.disable();
		expect(labels(harness)).toEqual([
			'camera-enable',
			'camera-add-keyframe',
			'camera-add-keyframe',
			'camera-add-keyframe',
			// Two writes of the keyframe at 500 ms coalesce; the one at 1500 ms is a new step.
			'camera-set-rect',
			'camera-set-rect',
			'camera-easing',
			'camera-easing',
			'camera-delete-keyframes',
			'camera-delete-keyframes',
			'camera-remove-keyframe',
			'camera-remove-keyframe',
			'camera-disable'
		]);
		editor.undo();
		expect(cameraOf(harness)?.rect).toEqual(full);
		editor.undo();
		expect(cameraOf(harness)?.rect).toEqual({ keyframes: [{ atMs: 1500, value: { x: 0.2, y: 0, w: 0.5, h: 0.5 } }, { atMs: 2500, value: full }] });
	});

	it('toggles keyframes, seeks between them, deletes them and sets easings', async () => {
		const harness = await setup();
		const { editor } = harness;
		expect(editor.camera.toggleKeyframe()).toBe('added');
		expect(cameraOf(harness)?.rect).toEqual({ keyframes: [{ atMs: 0, value: full }] });
		editor.seek(1500);
		editor.camera.setRect({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
		editor.seek(2000);
		expect(editor.camera.toggleKeyframe()).toBe('added');
		expect(editor.camera.keyframes().map((frame) => frame.atMs)).toEqual([0, 1500, 2000]);
		expect(editor.camera.keyframes()[2]!.value).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
		expect(editor.camera.toggleKeyframe()).toBe('removed');
		expect(editor.camera.seekKeyframe(-1)).toBe(1500);
		expect(editor.getState().sceneLocalMs).toBe(1500);
		expect(editor.camera.seekKeyframe(1)).toBeNull();
		editor.camera.setEasing([0], 'ease_out');
		expect(editor.camera.keyframes()[0]!.easing).toBe('ease_out');
		expect(() => editor.camera.setEasing([0], { cubicBezier: [4, 0, 0, 1] })).toThrow(CommandError);
		expect(editor.camera.deleteKeyframes([0])).toBe(1);
		// One keyframe left: static at its rect, the camera stays on.
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
		expect(editor.camera.deleteKeyframes([0])).toBe(0);
		expect(labels(harness)).toEqual([
			'camera-add-keyframe',
			'camera-set-rect',
			'camera-add-keyframe',
			'camera-remove-keyframe',
			'camera-easing',
			'camera-delete-keyframes'
		]);
	});

	it('nudges and resizes by keyboard, coalescing quick repeats into one undo step', async () => {
		const harness = await setup();
		const { editor } = harness;
		editor.camera.setRect({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
		editor.camera.nudge(0.01, 0);
		editor.camera.nudge(0.01, 0);
		editor.camera.nudge(0, -0.2);
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.12, y: 0, w: 0.5, h: 0.5 });
		editor.camera.resizeBy(0.1);
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.07, y: 0, w: 0.6, h: 0.6 });
		expect(labels(harness)).toEqual(['camera-set-rect', 'camera-nudge']);
		editor.undo();
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
	});

	it('a frame drag is one undo step; a drag back to the start records nothing; undo during a drag cancels it', async () => {
		const harness = await setup();
		const { editor } = harness;
		editor.camera.setRect({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 });
		const before = labels(harness).length;
		const drag = editor.camera.beginDrag('move');
		drag.update(0.05, 0);
		drag.update(0.1, 0.1);
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.3, y: 0.3, w: 0.5, h: 0.5 });
		expect(labels(harness)).toHaveLength(before);
		expect(drag.commit()?.label).toBe('camera-move');
		expect(labels(harness)).toHaveLength(before + 1);
		const back = editor.camera.beginDrag('se');
		back.update(0.1, 0.1);
		back.update(0, 0);
		expect(back.commit()).toBeNull();
		const resize = editor.camera.beginDrag('se');
		expect(resize.update(0.1, 0, { keepAspect: true })).toEqual({ x: 0.3, y: 0.3, w: 0.6, h: 0.6 });
		expect(resize.update(0.1, 0, { keepAspect: false })).toEqual({ x: 0.3, y: 0.3, w: 0.6, h: 0.5 });
		expect(editor.undo()).toBe(true);
		expect(resize.active).toBe(false);
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.3, y: 0.3, w: 0.5, h: 0.5 });
		// Snapping the centre while moving.
		const snapped = editor.camera.beginDrag('move');
		expect(snapped.update(-0.06, -0.04, { snap: { x: 0.02, y: 0.02 } })).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
		snapped.cancel();
	});

	it('a drag enables the camera when off and keys the playhead on an animated camera', async () => {
		const harness = await setup();
		const { editor } = harness;
		const drag = editor.camera.beginDrag('nw');
		drag.update(0.2, 0.2);
		drag.commit();
		expect(cameraOf(harness)?.rect).toEqual({ x: 0.2, y: 0.2, w: 0.8, h: 0.8 });
		editor.undo();
		expect(cameraOf(harness)).toBeUndefined();
		editor.camera.applyPreset('push-in');
		editor.seek(1500);
		const keyed = editor.camera.beginDrag('move');
		keyed.update(-0.5, -0.5);
		keyed.commit();
		expect(editor.camera.keyframes().map((frame) => frame.atMs)).toEqual([0, 1500, 2999]);
		expect(editor.camera.keyframes()[1]!.value.x).toBe(0);
	});

	it('applies the storyboard camera move when a preset expresses it', async () => {
		const harness = await setup(doc([scene('s1', 1000, [], { storyboard: { cutNumber: '1', action: '', dialogue: '', sound: '', telop: '', cameraMove: 'zoom_out' } }), scene('s2', 1000, [], { storyboard: { cutNumber: '2', action: '', dialogue: '', sound: '', telop: '', cameraMove: 'handheld' } })]));
		const { editor } = harness;
		expect(editor.camera.storyboardPreset()).toBe('pull-out');
		expect(editor.camera.applyStoryboardMove()).toBe('pull-out');
		expect(editor.camera.keyframes()[0]!.value).toEqual({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
		editor.selectScene('s2');
		expect(editor.camera.applyStoryboardMove()).toBeNull();
		expect(cameraOf(harness, 1)).toBeUndefined();
	});

	it('the camera view draws through the camera, turns the stage interaction off and is not in the history', async () => {
		const harness = await setup();
		const { editor, fake } = harness;
		editor.camera.applyPreset('push-in');
		await editor.whenIdle();
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderScene', sceneId: 's1', localMs: 0, hideGuides: false });
		editor.camera.setView('camera');
		expect(editor.getState().stageView).toBe('camera');
		expect(editor.camera.view).toBe('camera');
		await editor.whenIdle();
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderScene', sceneId: 's1', localMs: 0, hideGuides: true, camera: true });
		expect(() => editor.camera.setView('nope' as never)).toThrow(RangeError);
		// Playback always uses the camera (renderAt), whatever the view.
		editor.camera.setView('canvas');
		await editor.whenIdle();
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderScene', sceneId: 's1', localMs: 0, hideGuides: false });
		expect(labels(harness)).toEqual(['camera-preset']);
	});

	it('export.png and export.svg use the camera in both views', async () => {
		const calls: unknown[] = [];
		const harness = await makeEditor(doc([scene('s1', 1000, [rect('a')])]), {
			svgExporter: async (input) => {
				calls.push({ camera: input.camera, localMs: input.localMs });
				return { svg: '<svg/>', warnings: [] };
			}
		});
		live.push(harness);
		const { editor, fake } = harness;
		editor.camera.applyPreset('push-in');
		for (const view of ['canvas', 'camera'] as const) {
			editor.camera.setView(view);
			await editor.export.png();
			const scene = fake.calls.filter((call) => call.kind === 'renderScene').at(-1);
			expect(scene).toEqual({ kind: 'renderScene', sceneId: 's1', localMs: 0, hideGuides: true, camera: true });
			await editor.export.svg();
		}
		expect(calls).toEqual([{ camera: true, localMs: 0 }, { camera: true, localMs: 0 }]);
	});

	it('camera edits cancel a running timeline drag and refuse an unknown scene state', async () => {
		const harness = await setup();
		const { editor } = harness;
		setNodeProps(editor.store, 'a', { clip: { startMs: 0, durationMs: 500 } });
		const drag = editor.timeline.beginDrag({ kind: 'clip', nodeId: 'a', edge: 'move' });
		drag.update(100);
		editor.camera.enable();
		expect(drag.active).toBe(false);
		expect(editor.store.get().scenes[0]!.layers[0]!.children[0]!.clip).toEqual({ startMs: 0, durationMs: 500 });
		editor.destroy();
		expect(() => editor.camera.enable()).toThrow();
	});

	it('deleteKeyframes keeps the camera rect at the playhead when every keyframe is deleted', async () => {
		const harness = await setup();
		const { editor } = harness;
		editor.camera.enable({ x: 0, y: 0, w: 0.5, h: 0.5 });
		expect(editor.camera.toggleKeyframe()).toBe('added');
		editor.seek(1000);
		editor.camera.setRect({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
		editor.seek(500);
		const atHalf = editor.camera.rect();
		expect(editor.camera.deleteKeyframes([0, 1000])).toBe(2);
		expect(cameraOf(harness)?.rect.x).toBeCloseTo(atHalf.x, 6);
		expect(cameraOf(harness)?.rect.y).toBeCloseTo(atHalf.y, 6);
	});
});
