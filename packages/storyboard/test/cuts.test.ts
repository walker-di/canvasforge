import { createStore, CommandError, parseDocument, type CFDocument } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import { applyCutNumbers, cutNumberAssignments, listCuts, renumberCuts, updateStoryboardMeta } from '../src/index.js';
import { documentOf, meta, sampleBoard, scene } from './fixtures.js';

function withNumbers(numbers: (string | null)[]): CFDocument {
	return documentOf(numbers.map((number, index) => scene(`s${index}`, 1000, number === null ? {} : { storyboard: meta(number) })));
}

describe('listCuts (RF-15: headless cut list)', () => {
	it('lists every scene with its timing, label and storyboard fields', () => {
		const doc = documentOf([scene('a', 1000, { storyboard: meta(' 7 ') }), scene('b', 2000, { transitionIn: { kind: 'crossfade', durationMs: 300 } }), scene('c', 500, { transitionIn: { kind: 'cut' } })]);
		const cuts = listCuts(doc);
		expect(cuts.map((cut) => [cut.sceneId, cut.label, cut.cutNumber, cut.startMs, cut.endMs, cut.hasMeta])).toEqual([
			['a', '7', '7', 0, 1000, true],
			['b', '2', '', 1000, 3000, false],
			['c', '3', '', 3000, 3500, false]
		]);
		expect(cuts[1]!.transitionIn).toEqual({ kind: 'crossfade', durationMs: 300 });
		expect(cuts[2]!.transitionIn).toBeNull();
		expect(cuts[1]!.meta).toEqual(meta(''));
	});

	it('ignores a transition into the first scene (nothing precedes it, D6)', () => {
		const doc = documentOf([scene('a', 1000, { transitionIn: { kind: 'crossfade', durationMs: 300 } }), scene('b', 1000)]);
		expect(listCuts(doc)[0]!.transitionIn).toBeNull();
	});
});

describe('renumberCuts', () => {
	it('numbers every cut in order when not locked', () => {
		expect(cutNumberAssignments(withNumbers(['9', null, '3B', '']))).toEqual(['1', '2', '3', '4']);
		const doc = withNumbers(['9', null, '3B', '']);
		const next = renumberCuts(doc);
		expect(next.scenes.map((s) => s.storyboard?.cutNumber)).toEqual(['1', '2', '3', '4']);
		expect(next.scenes[1]!.storyboard).toEqual(meta('2'));
		expect(doc.scenes[0]!.storyboard!.cutNumber).toBe('9');
		expect(parseDocument(next).ok).toBe(true);
	});

	it('keeps set numbers and fills blanks with letter suffixes when locked', () => {
		const cases: [(string | null)[], string[]][] = [
			[['1', '2', '3'], ['1', '2', '3']],
			[[null, null], ['1', '1A']],
			[['1', null, '2'], ['1', '1A', '2']],
			[['1', null, null, '2'], ['1', '1A', '1B', '2']],
			[['3', '3A', null], ['3', '3A', '3B']],
			[[null, '1'], ['1A', '1']],
			[['12B', null], ['12B', '12A']],
			[['X', null], ['X', '1A']],
			[[' 4 ', ''], ['4', '4A']]
		];
		for (const [input, expected] of cases) expect(cutNumberAssignments(withNumbers(input), { locked: true }), JSON.stringify(input)).toEqual(expected);
	});

	it('runs past Z to AA', () => {
		const numbers: (string | null)[] = ['5', ...Array.from({ length: 27 }, () => null)];
		const out = cutNumberAssignments(withNumbers(numbers), { locked: true });
		expect(out[26]).toBe('5Z');
		expect(out[27]).toBe('5AA');
		expect(new Set(out).size).toBe(out.length);

		const maxLenBase = '9'.repeat(32);
		const bounded = cutNumberAssignments(withNumbers([maxLenBase, null, null]), { locked: true });
		expect(bounded.every((n) => n.length <= 32)).toBe(true);
		expect(new Set(bounded).size).toBe(3);
	});

	it('returns the same document when nothing changes and reuses unchanged scenes', () => {
		const doc = withNumbers(['1', '2']);
		expect(renumberCuts(doc)).toBe(doc);
		const shifted = withNumbers(['1', '5']);
		const next = renumberCuts(shifted);
		expect(next.scenes[0]).toBe(shifted.scenes[0]);
		expect(next.scenes[1]).not.toBe(shifted.scenes[1]);
	});
});

describe('store commands', () => {
	it('applyCutNumbers is one undo step and a no-op when numbers are right', () => {
		const store = createStore(withNumbers([null, '9', null]));
		expect(applyCutNumbers(store, { locked: true })).toBe(true);
		expect(store.get().scenes.map((s) => s.storyboard?.cutNumber)).toEqual(['1', '9', '9A']);
		expect(store.history().map((entry) => entry.label)).toEqual(['renumber-cuts']);
		expect(applyCutNumbers(store, { locked: true })).toBe(false);
		expect(applyCutNumbers(store)).toBe(true);
		expect(store.get().scenes.map((s) => s.storyboard?.cutNumber)).toEqual(['1', '2', '3']);
		store.undo();
		expect(store.get().scenes.map((s) => s.storyboard?.cutNumber)).toEqual(['1', '9', '9A']);
		store.undo();
		expect(store.get().scenes.map((s) => s.storyboard?.cutNumber)).toEqual([undefined, '9', undefined]);
		store.redo();
		expect(store.get().scenes.map((s) => s.storyboard?.cutNumber)).toEqual(['1', '9', '9A']);
	});

	it('updateStoryboardMeta creates, merges, removes optional fields and validates', () => {
		let now = 0;
		const store = createStore(sampleBoard(), { now: () => now });
		updateStoryboardMeta(store, 'dock', { dialogue: 'Hold it.' });
		expect(store.get().scenes[1]!.storyboard).toMatchObject({ cutNumber: '2', dialogue: 'Hold it.', shotSize: 'INSERT' });
		updateStoryboardMeta(store, 'dock', { shotSize: undefined, ux: { stage: 'pain', emotion: undefined } });
		expect(store.get().scenes[1]!.storyboard!.shotSize).toBeUndefined();
		expect('shotSize' in store.get().scenes[1]!.storyboard!).toBe(false);
		expect(store.get().scenes[1]!.storyboard!.ux).toEqual({ stage: 'pain' });
		expect(() => updateStoryboardMeta(store, 'dock', { action: undefined })).toThrow(CommandError);
		expect(() => updateStoryboardMeta(store, 'dock', { shotSize: 'HUGE' as never })).toThrow(/invalid|shotSize/u);
		expect(() => updateStoryboardMeta(store, 'dock', { telop: 'x'.repeat(1001) })).toThrow(CommandError);
		expect(() => updateStoryboardMeta(store, 'dock', { colour: 'red' } as never)).toThrow(/no field/u);
		expect(() => updateStoryboardMeta(store, 'dock', { ux: { mood: 'x' } } as never)).toThrow(/no field/u);
		expect(() => updateStoryboardMeta(store, 'dock', { ux: [] } as never)).toThrow(CommandError);
		updateStoryboardMeta(store, 'dock', { ux: { stage: 's', emotion: 'e' } });
		const historyCount = store.history().length;
		expect(updateStoryboardMeta(store, 'dock', { ux: { emotion: 'e', stage: 's' } })).toBe(false);
		expect(store.history().length).toBe(historyCount);
		try {
			updateStoryboardMeta(store, 'nope', { action: 'x' });
		} catch (error) {
			expect((error as CommandError).code).toBe('not_found');
		}
		// A scene without fields gets them.
		const bare = createStore(documentOf([scene('a', 1000)]));
		expect(updateStoryboardMeta(bare, 'a', { telop: 'HELLO' })).toBe(true);
		expect(bare.get().scenes[0]!.storyboard).toEqual({ ...meta(''), telop: 'HELLO' });
		now += 10;
		expect(updateStoryboardMeta(bare, 'a', { telop: 'HELLO' })).toBe(false);
		expect(bare.history()).toHaveLength(1);
		// A patch that changes nothing on a bare scene adds nothing (no empty fields, no undo step).
		const empty = createStore(documentOf([scene('a', 1000), scene('b', 1000)]));
		expect(updateStoryboardMeta(empty, 'a', {})).toBe(false);
		expect(updateStoryboardMeta(empty, 'a', { action: '', telop: '' })).toBe(false);
		expect(empty.get().scenes[0]!.storyboard).toBeUndefined();
		expect(empty.canUndo()).toBe(false);
	});

	it('updateStoryboardMeta coalesces typing in one field, not edits of different fields', () => {
		let now = 0;
		const store = createStore(sampleBoard(), { now: () => now });
		for (const text of ['R', 'Ri', 'Rig']) {
			updateStoryboardMeta(store, 'face', { dialogue: text });
			now += 100;
		}
		updateStoryboardMeta(store, 'face', { sound: 'SE: bell' });
		now += 100;
		updateStoryboardMeta(store, 'end', { sound: 'SE: bell' });
		expect(store.history().map((entry) => entry.label)).toEqual(['update-storyboard', 'update-storyboard', 'update-storyboard']);
		store.undo();
		store.undo();
		expect(store.get().scenes[2]!.storyboard!.dialogue).toBe('Rig');
		store.undo();
		expect(store.get().scenes[2]!.storyboard!.dialogue).toBe('Right on time.');
	});
});
