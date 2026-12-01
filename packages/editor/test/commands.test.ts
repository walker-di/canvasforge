import { CommandError, type CFDocument } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { NEW_SCENE_DURATION_MS, type Editor } from '../src/editor.js';
import { doc, makeEditor, rect, scene, threeScenes, type Harness } from './helpers.js';

const live: Harness[] = [];

async function setup(document: CFDocument = threeScenes()): Promise<Editor> {
	const harness = await makeEditor(document);
	live.push(harness);
	return harness.editor;
}

afterEach(() => {
	for (const { editor } of live.splice(0)) editor.destroy();
});

/** Plain copy of the current document (snapshots are frozen; this compares by value). */
const snapshot = (editor: Editor): CFDocument => structuredClone(editor.store.get());

/** Run `command`, then check undo restores the previous document and redo the new one, both by value. */
function expectUndoRedo(editor: Editor, command: () => void, label: string, applied: () => void = () => {}): CFDocument {
	const before = snapshot(editor);
	command();
	applied();
	const after = snapshot(editor);
	expect(after).not.toEqual(before);
	expect(editor.store.history().at(-1)?.label).toBe(label);
	expect(editor.undo()).toBe(true);
	expect(snapshot(editor)).toEqual(before);
	expect(editor.redo()).toBe(true);
	expect(snapshot(editor)).toEqual(after);
	return after;
}

describe('scene commands: apply, undo, redo', () => {
	it('addScene inserts after the active scene with document size, 3000 ms and one empty content layer, and selects it', async () => {
		const editor = await setup();
		editor.selectScene('s2');
		let id = '';
		const after = expectUndoRedo(
			editor,
			() => (id = editor.commands.addScene()),
			'add-scene',
			() => expect(editor.getState()).toMatchObject({ activeSceneId: id, activeSceneIndex: 2, timeMs: 3000, durationMs: 6500 })
		);
		const added = after.scenes[2]!;
		expect(added.id).toBe(id);
		expect(added).toMatchObject({ name: 'Scene 4', durationMs: NEW_SCENE_DURATION_MS });
		expect(added.width).toBeUndefined();
		expect(added.height).toBeUndefined();
		expect(added.layers).toHaveLength(1);
		expect(added.layers[0]).toMatchObject({ visible: true, locked: false, opacity: 1, children: [] });
		expect(added.layers[0]?.role ?? 'content').toBe('content');
		// Redo restores the scene but not the selection: the active scene stayed where undo left it.
		expect(editor.getState()).toMatchObject({ activeSceneId: 's2', durationMs: 6500 });
	});

	it('undoing addScene returns to the scene that was active', async () => {
		const editor = await setup();
		editor.selectScene('s2');
		editor.commands.addScene();
		editor.undo();
		expect(editor.getState()).toMatchObject({ activeSceneId: 's2', activeSceneIndex: 1, sceneLocalMs: 0 });
	});

	it('duplicateScene copies after the source and selects the copy', async () => {
		const editor = await setup();
		let id = '';
		const after = expectUndoRedo(
			editor,
			() => (id = editor.commands.duplicateScene('s1')),
			'duplicate-scene',
			() => expect(editor.getState()).toMatchObject({ activeSceneId: id, activeSceneIndex: 1 })
		);
		expect(after.scenes.map((scene) => scene.name)).toEqual(['s1', 's1 copy', 's2', 's3']);
		expect(after.scenes[1]?.id).toBe(id);
		expect(editor.commands.duplicateScene()).not.toBe(id);
		expect(() => editor.commands.duplicateScene('nope')).toThrow(CommandError);
	});

	it('removeScene removes, selects the previous scene, and refuses the last scene with false', async () => {
		const editor = await setup();
		editor.selectScene('s2');
		const after = expectUndoRedo(editor, () => expect(editor.commands.removeScene()).toBe(true), 'remove-scene');
		expect(after.scenes.map((scene) => scene.id)).toEqual(['s1', 's3']);
		expect(editor.getState()).toMatchObject({ activeSceneId: 's1', activeSceneIndex: 0, timeMs: 0 });
		expect(editor.commands.removeScene('s1')).toBe(true);
		expect(editor.getState().activeSceneId).toBe('s3');
		const lastBefore = editor.store.history().length;
		expect(editor.commands.removeScene('s3')).toBe(false);
		expect(editor.store.get().scenes).toHaveLength(1);
		expect(editor.store.history()).toHaveLength(lastBefore);
		expect(() => editor.commands.removeScene('nope')).toThrow(CommandError);
	});

	it('removing the first active scene selects the new first scene', async () => {
		const editor = await setup();
		editor.commands.removeScene('s1');
		expect(editor.getState()).toMatchObject({ activeSceneId: 's2', activeSceneIndex: 0, timeMs: 0 });
	});

	it('moveScene reorders and keeps the active scene by id', async () => {
		const editor = await setup();
		editor.selectScene('s1');
		const after = expectUndoRedo(editor, () => editor.commands.moveScene('s1', 2), 'move-scene');
		expect(after.scenes.map((scene) => scene.id)).toEqual(['s2', 's3', 's1']);
		expect(editor.getState()).toMatchObject({ activeSceneId: 's1', activeSceneIndex: 2, timeMs: 2500 });
		expect(() => editor.commands.moveScene('s1', 3)).toThrow(CommandError);
		expect(() => editor.commands.moveScene('s1', 0.5)).toThrow(CommandError);
	});

	it('renameScene updates the name; typing coalesces into one undo step', async () => {
		const editor = await setup();
		const after = expectUndoRedo(editor, () => editor.commands.renameScene('s2', 'Middle'), 'update-scene');
		expect(after.scenes[1]?.name).toBe('Middle');
		editor.commands.renameScene('s3', 'E');
		editor.commands.renameScene('s3', 'En');
		editor.commands.renameScene('s3', 'End');
		editor.undo();
		expect(editor.store.get().scenes[2]?.name).toBe('s3');
		expect(() => editor.commands.renameScene('s3', 4 as never)).toThrow(CommandError);
		expect(() => editor.commands.renameScene('nope', 'x')).toThrow(CommandError);
	});

	it('setSceneDuration updates the duration and validates the schema range', async () => {
		const editor = await setup();
		const after = expectUndoRedo(editor, () => editor.commands.setSceneDuration('s3', 1500), 'update-scene');
		expect(after.scenes[2]?.durationMs).toBe(1500);
		expect(editor.getState().durationMs).toBe(4500);
		editor.undo();
		expect(editor.getState().durationMs).toBe(3500);
		expect(editor.clock.durationMs).toBe(3500);
		for (const bad of [0, 199, 1.5, Number.NaN, 600_001]) {
			expect(() => editor.commands.setSceneDuration('s3', bad)).toThrow(CommandError);
		}
	});

	it('commands.undo / commands.redo are the editor undo / redo', async () => {
		const editor = await setup();
		editor.commands.renameScene('s1', 'X');
		expect(editor.commands.undo()).toBe(true);
		expect(editor.commands.undo()).toBe(false);
		expect(editor.commands.redo()).toBe(true);
		expect(editor.commands.redo()).toBe(false);
	});
});

describe('filter and mask commands (CF-205): apply, undo, redo', () => {
	const filtersDoc = (): CFDocument =>
		doc([scene('s1', 3000, [rect('a'), rect('b', { mask: { nodeId: 'm' } }), rect('m'), rect('plain')])]);

	it('setFilters, addFilter, updateFilter and removeFilter are one entry each', async () => {
		const editor = await setup(filtersDoc());
		expectUndoRedo(editor, () => editor.commands.setFilters('a', [{ type: 'blur', strength: 4 }]), 'set-filters');
		let index = -1;
		expectUndoRedo(editor, () => (index = editor.commands.addFilter('a', { type: 'color', hue: 90 })), 'add-filter');
		expect(index).toBe(1);
		expectUndoRedo(editor, () => editor.commands.updateFilter('a', 1, { hue: 45 }), 'update-filter');
		expectUndoRedo(editor, () => editor.commands.removeFilter('a', 0), 'remove-filter');
		expect(editor.store.get().scenes[0]!.layers[0]!.children[0]!.filters).toEqual([{ type: 'color', hue: 45 }]);
		const entries = editor.store.history().length;
		expect(() => editor.commands.addFilter('a', { type: 'blur', strength: -1 })).toThrow(CommandError);
		expect(() => editor.commands.removeFilter('a', 5)).toThrow(CommandError);
		expect(editor.store.history()).toHaveLength(entries);
	});

	it('setMask, clearMask, useAsMask and releaseMask are one entry each', async () => {
		const editor = await setup(filtersDoc());
		expectUndoRedo(editor, () => editor.commands.setMask('a', 'm', { inverse: true }), 'set-mask');
		expectUndoRedo(editor, () => editor.commands.clearMask(['a', 'b']), 'clear-mask');
		expect(() => editor.commands.setMask('a', 'a')).toThrow(CommandError);
		expectUndoRedo(editor, () => expect(editor.commands.useAsMask(['a', 'plain'])).toEqual({ targetId: 'plain', maskedIds: ['a'] }), 'use-as-mask');
		expectUndoRedo(editor, () => expect(editor.commands.releaseMask(['plain'])).toEqual(['a']), 'release-mask');
		const entries = editor.store.history().length;
		expect(editor.commands.useAsMask(['a'])).toBeNull();
		expect(editor.commands.releaseMask(['plain'])).toBeNull();
		expect(editor.store.history()).toHaveLength(entries);
	});
});
