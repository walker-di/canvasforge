import { applyPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import { StoreError, createStore, type CFDocument, type CFPatch, type PatchSource, type ShapeNode } from '../src/index.js';
import { doc, rect, scene } from './helpers.js';

function sample(): CFDocument {
	return doc([scene('s1', 4000, [rect('a'), rect('b')])]);
}

function nodeA(document: CFDocument): ShapeNode {
	return document.scenes[0]!.layers[0]!.children[0] as ShapeNode;
}

/** Clock that returns the queued values in order, then repeats the last one. */
function clock(...values: number[]): () => number {
	let index = 0;
	return () => values[Math.min(index++, values.length - 1)]!;
}

function moveA(x: number): (draft: CFDocument) => void {
	return (draft) => {
		draft.scenes[0]!.layers[0]!.children[0]!.transform.x = x;
	};
}

function expectStoreError(fn: () => unknown, code: StoreError['code']): void {
	let caught: unknown;
	try {
		fn();
	} catch (error) {
		caught = error;
	}
	expect(caught).toBeInstanceOf(StoreError);
	expect((caught as StoreError).code).toBe(code);
}

describe('store gestures (RF-04: one drag is one history entry)', () => {
	it('previews every update live but records exactly one entry; one undo restores the start, redo reapplies', () => {
		const store = createStore(sample(), { now: clock(100) });
		const start = store.get();
		const seen: { x: number; source: PatchSource }[] = [];
		store.subscribe((next, _patches, source) => seen.push({ x: nodeA(next).transform.x as number, source }));
		const gesture = store.beginGesture('transform', { target: 'sel:a' });
		expect(store.activeGesture()).toBe(gesture);
		expect(gesture.active).toBe(true);
		expect(gesture.label).toBe('transform');
		for (const x of [5, 10, 15, 20]) gesture.update(moveA(x));
		expect(seen).toEqual([5, 10, 15, 20].map((x) => ({ x, source: 'gesture' })));
		expect(store.history()).toEqual([]);
		const entry = gesture.commit();
		expect(gesture.active).toBe(false);
		expect(store.activeGesture()).toBeNull();
		expect(entry).toEqual({
			label: 'transform',
			target: 'sel:a',
			patches: [{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 0, 'transform', 'x'], value: 20 }],
			inverse: [{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 0, 'transform', 'x'], value: 0 }],
			at: 100
		});
		expect(store.history()).toEqual([entry]);
		expect(Object.isFrozen(entry)).toBe(true);
		expect(store.undo()).toBe(true);
		expect(store.get()).toEqual(start);
		expect(store.canUndo()).toBe(false);
		expect(store.redo()).toBe(true);
		expect(nodeA(store.get()).transform.x).toBe(20);
	});

	it('patches and inverse are exact: applying them to the start / end documents gives the other one', () => {
		const store = createStore(sample());
		const start = store.get();
		const gesture = store.beginGesture('transform');
		gesture.update((draft) => {
			const node = draft.scenes[0]!.layers[0]!.children[0] as ShapeNode;
			node.width = 300;
			node.transform.rotation = 30;
		});
		gesture.update((draft) => {
			draft.scenes[0]!.layers[0]!.children.splice(1, 1);
			draft.scenes[0]!.layers[0]!.children[0]!.transform.y = 7;
		});
		const end = store.get();
		const entry = gesture.commit()!;
		expect(applyPatches(start, entry.patches)).toEqual(end);
		expect(applyPatches(end, entry.inverse)).toEqual(start);
		expect(entry.target).toBeUndefined();
		expect('target' in entry).toBe(false);
	});

	it('commit with no net change records nothing and returns null', () => {
		const store = createStore(sample());
		const gesture = store.beginGesture('transform');
		gesture.update(moveA(50));
		gesture.update(moveA(0));
		expect(gesture.commit()).toBeNull();
		expect(store.history()).toEqual([]);
		expect(store.get()).toEqual(sample());
		const empty = store.beginGesture('transform');
		expect(empty.commit()).toBeNull();
		expect(store.canUndo()).toBe(false);
	});

	it('cancel restores the exact start document, notifies with the inverse and records nothing', () => {
		const store = createStore(sample());
		const start = store.get();
		const changes: { patches: CFPatch[]; source: PatchSource }[] = [];
		const gesture = store.beginGesture('transform');
		gesture.update(moveA(5));
		gesture.update(moveA(9));
		store.subscribe((_doc, patches, source) => changes.push({ patches, source }));
		gesture.cancel();
		expect(store.get()).toBe(start);
		expect(changes).toEqual([
			{ patches: [{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 0, 'transform', 'x'], value: 0 }], source: 'gesture' }
		]);
		expect(store.history()).toEqual([]);
		expect(gesture.active).toBe(false);
		// Ended gestures: cancel and commit are no-ops, update throws.
		gesture.cancel();
		expect(gesture.commit()).toBeNull();
		expectStoreError(() => gesture.update(moveA(1)), 'gesture_ended');
		expect(changes).toHaveLength(1);
	});

	it('cancel without any change notifies nobody', () => {
		const store = createStore(sample());
		let calls = 0;
		store.subscribe(() => calls++);
		const gesture = store.beginGesture('transform');
		expect(gesture.update(() => {})).toEqual([]);
		gesture.cancel();
		expect(calls).toBe(0);
	});

	it('allows one gesture at a time and refuses transact, undo, redo and clearHistory while active', () => {
		const store = createStore(sample());
		store.transact('rename', (draft) => void (draft.title = 'T2'));
		const before = store.get();
		const gesture = store.beginGesture('transform');
		expectStoreError(() => store.beginGesture('other'), 'gesture_active');
		expectStoreError(() => store.transact('t', (draft) => void (draft.title = 'x')), 'gesture_active');
		expectStoreError(() => store.undo(), 'gesture_active');
		expectStoreError(() => store.redo(), 'gesture_active');
		expectStoreError(() => store.clearHistory(), 'gesture_active');
		expect(store.get()).toBe(before);
		expect(store.history()).toHaveLength(1);
		gesture.cancel();
		expect(store.undo()).toBe(true);
		expect(store.beginGesture('next').active).toBe(true);
	});

	it('replace ends an active gesture without recording it', () => {
		const store = createStore(sample());
		const sources: PatchSource[] = [];
		store.subscribe((_doc, _patches, source) => sources.push(source));
		const gesture = store.beginGesture('transform');
		gesture.update(moveA(5));
		const next = doc([scene('s9', 1000)]);
		store.replace(next);
		expect(gesture.active).toBe(false);
		expect(store.activeGesture()).toBeNull();
		expect(store.get()).toBe(next);
		expect(gesture.commit()).toBeNull();
		gesture.cancel();
		expect(store.get()).toBe(next);
		expect(sources).toEqual(['gesture', 'replace']);
		expect(store.history()).toEqual([]);
	});

	it('a throwing update leaves the state untouched and the gesture active', () => {
		const store = createStore(sample());
		const gesture = store.beginGesture('transform');
		gesture.update(moveA(3));
		const before = store.get();
		const boom = new Error('boom');
		expect(() =>
			gesture.update((draft) => {
				draft.title = 'half';
				throw boom;
			})
		).toThrow(boom);
		expect(store.get()).toBe(before);
		expect(gesture.active).toBe(true);
		expect(gesture.commit()!.patches).toHaveLength(1);
	});

	it('refuses gesture calls from inside a recipe', () => {
		const store = createStore(sample());
		const gesture = store.beginGesture('transform');
		expectStoreError(() => gesture.update(() => void gesture.update(moveA(1))), 'in_recipe');
		gesture.cancel();
		expectStoreError(() => store.transact('t', () => void store.beginGesture('x')), 'in_recipe');
		expect(store.activeGesture()).toBeNull();
	});

	it('never coalesces a gesture with a neighbouring transact of the same label and target', () => {
		const store = createStore(sample(), { now: clock(100, 110, 120, 130) });
		store.transact('transform', moveA(1), { target: 'sel:a' });
		const gesture = store.beginGesture('transform', { target: 'sel:a' });
		gesture.update(moveA(2));
		gesture.commit();
		store.transact('transform', moveA(3), { target: 'sel:a' });
		store.transact('transform', moveA(4), { target: 'sel:a' });
		const history = store.history();
		expect(history.map((entry) => entry.patches.map((patch) => patch.value))).toEqual([[1], [2], [3, 4]]);
		expect(store.undo()).toBe(true);
		expect(nodeA(store.get()).transform.x).toBe(2);
		expect(store.undo()).toBe(true);
		expect(nodeA(store.get()).transform.x).toBe(1);
		// After undo + redo the gesture entry is still on top and still refuses to merge.
		expect(store.redo()).toBe(true);
		store.transact('transform', moveA(5), { target: 'sel:a' });
		expect(store.history()).toHaveLength(3);
	});

	it('commit clears the redo stack and respects the history limit', () => {
		const store = createStore(sample(), { historyLimit: 1 });
		store.transact('a', moveA(1));
		store.undo();
		expect(store.canRedo()).toBe(true);
		const gesture = store.beginGesture('transform');
		gesture.update(moveA(8));
		gesture.commit();
		expect(store.canRedo()).toBe(false);
		store.transact('b', moveA(9));
		expect(store.history().map((entry) => entry.label)).toEqual(['b']);
	});

	it('external history: commit returns the entry for the host and records nothing', () => {
		const store = createStore(sample(), { history: 'external', now: clock(42) });
		const gesture = store.beginGesture('transform', { target: 'sel:a' });
		gesture.update(moveA(6));
		const entry = gesture.commit();
		expect(entry?.label).toBe('transform');
		expect(entry?.at).toBe(42);
		expect(entry?.patches).toEqual([{ op: 'replace', path: ['scenes', 0, 'layers', 0, 'children', 0, 'transform', 'x'], value: 6 }]);
		expect(store.history()).toEqual([]);
		expect(store.canUndo()).toBe(false);
	});

	it('keeps errors typed for the existing recipe guard', () => {
		const store = createStore(sample());
		expectStoreError(() => store.transact('outer', () => void store.undo()), 'in_recipe');
	});

	it('cancel does not notify subscribers when updates cancel back to start state', () => {
		const store = createStore(sample());
		const calls: unknown[] = [];
		store.subscribe((_doc, patches, source) => calls.push({ patches, source }));
		const g = store.beginGesture('drag');
		g.update(moveA(10));
		g.update(moveA(0));
		calls.splice(0);
		g.cancel();
		expect(calls).toEqual([]);
	});
});
