import { applyPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import {
	cloneNodeWithNewIds,
	createId,
	createStore,
	findLayer,
	findNode,
	findScene,
	iterateNodes,
	type CFDocument,
	type CFPatch,
	type GroupNode,
	type Node,
	type PatchSource
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function group(id: string, children: Node[], extra: Partial<GroupNode> = {}): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children, ...extra };
}

function sample(): CFDocument {
	return doc([scene('s1', 4000, [rect('a'), rect('b')]), scene('s2', 2000)]);
}

/** Clock that returns the queued values in order, then repeats the last one. */
function clock(...values: number[]): () => number {
	let index = 0;
	return () => values[Math.min(index++, values.length - 1)]!;
}

describe('createStore basics', () => {
	it('returns the initial document, deep-frozen', () => {
		const input = sample();
		const store = createStore(input);
		expect(store.get()).toBe(input);
		expect(Object.isFrozen(store.get())).toBe(true);
		expect(Object.isFrozen(store.get().scenes[0]!.layers[0]!.children[0]!.transform)).toBe(true);
		expect(store.canUndo()).toBe(false);
		expect(store.canRedo()).toBe(false);
		expect(store.history()).toEqual([]);
	});

	it('transact applies the recipe, returns patches, records an entry and freezes the result', () => {
		const store = createStore(sample(), { now: clock(100) });
		const patches = store.transact('rename', (draft) => {
			draft.title = 'Renamed';
		});
		expect(patches).toEqual([{ op: 'replace', path: ['title'], value: 'Renamed' }]);
		expect(store.get().title).toBe('Renamed');
		expect(Object.isFrozen(store.get())).toBe(true);
		expect(store.history()).toEqual([
			{
				label: 'rename',
				patches: [{ op: 'replace', path: ['title'], value: 'Renamed' }],
				inverse: [{ op: 'replace', path: ['title'], value: 'Test' }],
				at: 100
			}
		]);
		expect('target' in store.history()[0]!).toBe(false);
	});

	it('keeps unchanged subtrees by identity', () => {
		const store = createStore(sample());
		const before = store.get();
		store.transact('rename', (draft) => {
			draft.scenes[0]!.name = 'x';
		});
		expect(store.get().scenes[1]).toBe(before.scenes[1]);
		expect(store.get().scenes[0]).not.toBe(before.scenes[0]);
	});

	it('records the target when given', () => {
		const store = createStore(sample(), { now: clock(5) });
		store.transact('t', (draft) => void (draft.width = 10), { target: 'doc' });
		expect(store.history()[0]!.target).toBe('doc');
	});

	it('undo and redo walk the history and report availability', () => {
		const original = sample();
		const store = createStore(original, { now: clock(0, 1000) });
		store.transact('one', (draft) => void (draft.title = 'One'));
		store.transact('two', (draft) => void (draft.title = 'Two'));
		expect(store.canUndo()).toBe(true);
		expect(store.undo()).toBe(true);
		expect(store.get().title).toBe('One');
		expect(store.canRedo()).toBe(true);
		expect(store.undo()).toBe(true);
		expect(store.get()).toEqual(original);
		expect(store.undo()).toBe(false);
		expect(store.canUndo()).toBe(false);
		expect(store.redo()).toBe(true);
		expect(store.redo()).toBe(true);
		expect(store.get().title).toBe('Two');
		expect(store.redo()).toBe(false);
		expect(store.canRedo()).toBe(false);
		expect(Object.isFrozen(store.get())).toBe(true);
	});

	it('a new transact clears the redo stack', () => {
		const store = createStore(sample(), { now: clock(0, 1000, 2000) });
		store.transact('one', (draft) => void (draft.title = 'One'));
		store.undo();
		expect(store.canRedo()).toBe(true);
		store.transact('two', (draft) => void (draft.title = 'Two'));
		expect(store.canRedo()).toBe(false);
		expect(store.redo()).toBe(false);
		expect(store.history().map((entry) => entry.label)).toEqual(['two']);
	});

	it('a recipe that changes nothing records nothing, notifies nobody and returns []', () => {
		const store = createStore(sample());
		const calls: string[] = [];
		store.subscribe((_doc, _patches, source) => calls.push(source));
		const before = store.get();
		expect(store.transact('noop', () => {})).toEqual([]);
		expect(store.transact('same', (draft) => void (draft.title = 'Test'))).toEqual([]);
		expect(store.get()).toBe(before);
		expect(store.history()).toEqual([]);
		expect(calls).toEqual([]);
	});

	it('a throwing recipe leaves state and history untouched and rethrows', () => {
		const store = createStore(sample(), { now: clock(0) });
		store.transact('one', (draft) => void (draft.title = 'One'));
		store.undo();
		const before = store.get();
		const calls: PatchSource[] = [];
		store.subscribe((_doc, _patches, source) => calls.push(source));
		const boom = new Error('boom');
		expect(() =>
			store.transact('bad', (draft) => {
				draft.title = 'half-done';
				throw boom;
			})
		).toThrow(boom);
		expect(store.get()).toBe(before);
		expect(store.get().title).toBe('Test');
		expect(store.canRedo()).toBe(true);
		expect(store.canUndo()).toBe(false);
		expect(calls).toEqual([]);
	});

	it('refuses a transact nested inside a recipe and stays usable', () => {
		const store = createStore(sample());
		expect(() =>
			store.transact('outer', (draft) => {
				draft.title = 'outer';
				store.transact('inner', (inner) => void (inner.title = 'inner'));
			})
		).toThrow('transact("inner") was called from inside another recipe');
		expect(store.get().title).toBe('Test');
		store.transact('after', (draft) => void (draft.title = 'after'));
		expect(store.get().title).toBe('after');
	});

	it('clearHistory drops undo and redo without changing the document or notifying', () => {
		const store = createStore(sample(), { now: clock(0, 1000) });
		let calls = 0;
		store.transact('one', (draft) => void (draft.title = 'One'));
		store.transact('two', (draft) => void (draft.title = 'Two'));
		store.undo();
		store.subscribe(() => calls++);
		const before = store.get();
		store.clearHistory();
		expect(store.get()).toBe(before);
		expect(store.canUndo()).toBe(false);
		expect(store.canRedo()).toBe(false);
		expect(store.history()).toEqual([]);
		expect(calls).toBe(0);
	});

	it('history() returns a copy of frozen entries', () => {
		const store = createStore(sample(), { now: clock(0) });
		store.transact('one', (draft) => void (draft.title = 'One'));
		const list = store.history();
		expect(Object.isFrozen(list[0])).toBe(true);
		(list as unknown[]).length = 0;
		expect(store.history().length).toBe(1);
	});
});

describe('coalescing', () => {
	it('merges same label + same target within coalesceMs, and undo reverts both at once', () => {
		const original = sample();
		const store = createStore(original, { now: clock(1000, 1500) });
		store.transact('move', (draft) => void (draft.width = 10), { target: 'n1' });
		store.transact('move', (draft) => void (draft.width = 20), { target: 'n1' });
		expect(store.history()).toEqual([
			{
				label: 'move',
				target: 'n1',
				patches: [
					{ op: 'replace', path: ['width'], value: 10 },
					{ op: 'replace', path: ['width'], value: 20 }
				],
				inverse: [
					{ op: 'replace', path: ['width'], value: 10 },
					{ op: 'replace', path: ['width'], value: 1280 }
				],
				at: 1500
			}
		]);
		expect(store.undo()).toBe(true);
		expect(store.get()).toEqual(original);
		expect(store.canUndo()).toBe(false);
		expect(store.redo()).toBe(true);
		expect(store.get().width).toBe(20);
	});

	it('chains merges while each step stays inside the window measured from the latest merge', () => {
		const store = createStore(sample(), { now: clock(0, 400, 800, 1200) });
		for (const width of [1, 2, 3, 4]) store.transact('move', (draft) => void (draft.width = width), { target: 'n1' });
		expect(store.history().length).toBe(1);
		expect(store.history()[0]!.at).toBe(1200);
	});

	it('does not merge outside the window (boundary inclusive)', () => {
		const store = createStore(sample(), { now: clock(0, 500, 1001) });
		store.transact('move', (draft) => void (draft.width = 1), { target: 'n1' });
		store.transact('move', (draft) => void (draft.width = 2), { target: 'n1' });
		store.transact('move', (draft) => void (draft.width = 3), { target: 'n1' });
		expect(store.history().map((entry) => entry.at)).toEqual([500, 1001]);
	});

	it('does not merge different labels, different targets or undefined targets', () => {
		const store = createStore(sample(), { now: clock(0) });
		store.transact('a', (draft) => void (draft.width = 1), { target: 'n1' });
		store.transact('b', (draft) => void (draft.width = 2), { target: 'n1' });
		store.transact('b', (draft) => void (draft.width = 3), { target: 'n2' });
		store.transact('c', (draft) => void (draft.width = 4));
		store.transact('c', (draft) => void (draft.width = 5));
		expect(store.history().map((entry) => `${entry.label}:${entry.target ?? '-'}`)).toEqual([
			'a:n1',
			'b:n1',
			'b:n2',
			'c:-',
			'c:-'
		]);
	});

	it('respects a custom coalesceMs', () => {
		const store = createStore(sample(), { coalesceMs: 50, now: clock(0, 60) });
		store.transact('m', (draft) => void (draft.width = 1), { target: 't' });
		store.transact('m', (draft) => void (draft.width = 2), { target: 't' });
		expect(store.history().length).toBe(2);
	});

	it('applies the rule as written after undo and redo (the entry on top of the undo stack is "previous")', () => {
		const original = sample();
		const store = createStore(original, { now: clock(0) });
		store.transact('m', (draft) => void (draft.width = 1), { target: 't' });
		store.transact('other', (draft) => void (draft.title = 'x'), { target: 't' });
		store.undo();
		store.transact('m', (draft) => void (draft.width = 2), { target: 't' });
		expect(store.history().map((entry) => entry.label)).toEqual(['m']);
		expect(store.canRedo()).toBe(false);
		store.undo();
		expect(store.get()).toEqual(original);
		store.redo();
		store.transact('m', (draft) => void (draft.width = 3), { target: 't' });
		expect(store.history().length).toBe(1);
		store.undo();
		expect(store.get()).toEqual(original);
	});

	it('regression: undo then redo does not stop coalescing (spec rule only)', () => {
		let t = 0;
		const store = createStore(sample(), { now: () => t });
		store.transact('set-props', (draft) => void (draft.title = 'a'), { target: 'n' });
		store.undo();
		store.redo();
		t = 100;
		store.transact('set-props', (draft) => void (draft.title = 'b'), { target: 'n' });
		expect(store.history().length).toBe(1);
		expect(store.history()[0]!.at).toBe(100);
	});

	it('clearHistory and replace start a new entry', () => {
		const store = createStore(sample(), { now: clock(0) });
		store.transact('m', (draft) => void (draft.width = 1), { target: 't' });
		store.clearHistory();
		store.transact('m', (draft) => void (draft.width = 4), { target: 't' });
		store.transact('m', (draft) => void (draft.width = 5), { target: 't' });
		expect(store.history().length).toBe(1);
		store.replace(sample());
		store.transact('m', (draft) => void (draft.width = 6), { target: 't' });
		expect(store.history().length).toBe(1);
		expect(store.history()[0]!.patches).toEqual([{ op: 'replace', path: ['width'], value: 6 }]);
	});

	it('uses Date.now by default (merges two immediate edits)', () => {
		const store = createStore(sample());
		store.transact('m', (draft) => void (draft.width = 1), { target: 't' });
		store.transact('m', (draft) => void (draft.width = 2), { target: 't' });
		expect(store.history().length).toBe(1);
	});

	it('squashes long coalesced transact chains so undo/redo patches stay bounded', () => {
		const original = sample();
		let t = 0;
		const store = createStore(original, { now: () => (t += 10) });
		for (let i = 1; i <= 200; i++) {
			store.transact(
				'move-x',
				(draft) => {
					draft.scenes[0]!.layers[0]!.children[0]!.transform.x = i;
				},
				{ target: 'a' }
			);
		}
		const finalDoc = store.get();
		expect(store.history().length).toBe(1);
		expect(finalDoc.scenes[0]!.layers[0]!.children[0]!.transform.x).toBe(200);

		const seen: { patches: CFPatch[]; source: PatchSource }[] = [];
		store.subscribe((_doc, patches, source) => seen.push({ patches, source }));

		expect(store.undo()).toBe(true);
		expect(store.get()).toEqual(original);
		expect(seen[0]!.source).toBe('undo');
		expect(seen[0]!.patches.length).toBeLessThanOrEqual(8);

		expect(store.redo()).toBe(true);
		expect(store.get()).toEqual(finalDoc);
		expect(seen[1]!.source).toBe('redo');
		expect(seen[1]!.patches.length).toBeLessThanOrEqual(8);
	});

	it('pops the coalesced entry when >8 updates return to the initial value', () => {
		const original = sample();
		let t = 0;
		const store = createStore(original, { now: () => (t += 10) });
		for (let i = 1; i <= 8; i++) {
			store.transact(
				'move-x',
				(draft) => {
					draft.scenes[0]!.layers[0]!.children[0]!.transform.x = i;
				},
				{ target: 'a' }
			);
		}
		expect(store.history().length).toBe(1);
		store.transact(
			'move-x',
			(draft) => {
				draft.scenes[0]!.layers[0]!.children[0]!.transform.x = 0;
			},
			{ target: 'a' }
		);
		expect(store.get()).toEqual(original);
		expect(store.history()).toEqual([]);
		expect(store.canUndo()).toBe(false);

		store.transact(
			'move-x',
			(draft) => {
				draft.scenes[0]!.layers[0]!.children[0]!.transform.x = 42;
			},
			{ target: 'a' }
		);
		expect(store.history().length).toBe(1);
		expect(store.undo()).toBe(true);
		expect(store.get()).toEqual(original);
	});

	it('handles squashed coalescing with historyLimit 1', () => {
		const original = sample();
		let t = 0;
		const store = createStore(original, { historyLimit: 1, now: () => (t += 10) });
		for (let i = 1; i <= 20; i++) {
			store.transact(
				'move-x',
				(draft) => {
					draft.scenes[0]!.layers[0]!.children[0]!.transform.x = i;
				},
				{ target: 'a' }
			);
		}
		expect(store.history().length).toBe(1);
		expect(store.history()[0]!.patches.length).toBeLessThanOrEqual(8);
		expect(store.undo()).toBe(true);
		expect(store.get()).toEqual(original);
		expect(store.redo()).toBe(true);
		expect(store.get().scenes[0]!.layers[0]!.children[0]!.transform.x).toBe(20);
	});
});

describe('history limit', () => {
	it('drops the oldest entries beyond historyLimit', () => {
		const store = createStore(sample(), { historyLimit: 3, now: clock(0) });
		for (const title of ['1', '2', '3', '4', '5']) store.transact(`t${title}`, (draft) => void (draft.title = title));
		expect(store.history().map((entry) => entry.label)).toEqual(['t3', 't4', 't5']);
		expect(store.undo()).toBe(true);
		expect(store.undo()).toBe(true);
		expect(store.undo()).toBe(true);
		expect(store.undo()).toBe(false);
		expect(store.get().title).toBe('2');
	});

	it('defaults to 200 entries', () => {
		const store = createStore(sample(), { now: clock(0) });
		for (let i = 1; i <= 205; i++) store.transact(`t${i}`, (draft) => void (draft.width = i));
		expect(store.history().length).toBe(200);
		expect(store.history()[0]!.label).toBe('t6');
	});

	it('historyLimit 0 records nothing but still applies and notifies', () => {
		const store = createStore(sample(), { historyLimit: 0 });
		let calls = 0;
		store.subscribe(() => calls++);
		store.transact('t', (draft) => void (draft.title = 'x'));
		expect(store.get().title).toBe('x');
		expect(store.canUndo()).toBe(false);
		expect(calls).toBe(1);
	});

	it('regression: historyLimit Infinity keeps every entry; NaN falls back to 200', () => {
		const unlimited = createStore(sample(), { historyLimit: Number.POSITIVE_INFINITY, now: clock(0) });
		for (let i = 1; i <= 250; i++) unlimited.transact(`t${i}`, (draft) => void (draft.width = i));
		expect(unlimited.history().length).toBe(250);
		expect(unlimited.history()[0]!.label).toBe('t1');
		const nan = createStore(sample(), { historyLimit: Number.NaN, now: clock(0) });
		for (let i = 1; i <= 205; i++) nan.transact(`t${i}`, (draft) => void (draft.width = i));
		expect(nan.history().length).toBe(200);
	});

	it('normalizes fractional and negative limits', () => {
		const fractional = createStore(sample(), { historyLimit: 2.7, now: clock(0) });
		for (const title of ['1', '2', '3']) fractional.transact(title, (draft) => void (draft.title = title));
		expect(fractional.history().length).toBe(2);
		const negative = createStore(sample(), { historyLimit: -4 });
		negative.transact('t', (draft) => void (draft.title = 'x'));
		expect(negative.history().length).toBe(0);
	});
});

describe('external history mode', () => {
	it('records nothing, undo/redo return false, subscribers still get patches', () => {
		const store = createStore(sample(), { history: 'external' });
		const seen: [CFPatch[], PatchSource][] = [];
		store.subscribe((_doc, patches, source) => seen.push([patches, source]));
		const patches = store.transact('t', (draft) => void (draft.title = 'x'), { target: 'doc' });
		expect(patches).toEqual([{ op: 'replace', path: ['title'], value: 'x' }]);
		expect(seen).toEqual([[[{ op: 'replace', path: ['title'], value: 'x' }], 'transact']]);
		expect(store.history()).toEqual([]);
		expect(store.canUndo()).toBe(false);
		expect(store.canRedo()).toBe(false);
		expect(store.undo()).toBe(false);
		expect(store.redo()).toBe(false);
		expect(store.get().title).toBe('x');
	});
});

describe('replace', () => {
	it('swaps the document, resets history and notifies with a root replace patch', () => {
		const store = createStore(sample(), { now: clock(0) });
		store.transact('t', (draft) => void (draft.title = 'x'));
		store.transact('u', (draft) => void (draft.title = 'y'));
		store.undo();
		const seen: [CFDocument, CFPatch[], PatchSource][] = [];
		store.subscribe((value, patches, source) => seen.push([value, patches, source]));
		const next = doc([scene('z', 1000)], { id: 'doc-2' });
		store.replace(next);
		expect(store.get()).toBe(next);
		expect(Object.isFrozen(next.scenes[0])).toBe(true);
		expect(store.canUndo()).toBe(false);
		expect(store.canRedo()).toBe(false);
		expect(seen).toEqual([[next, [{ op: 'replace', path: [], value: next }], 'replace']]);
	});
});

describe('subscribers', () => {
	it('are called synchronously, in order, with doc, patches and source', () => {
		const store = createStore(sample(), { now: clock(0, 1000) });
		const log: string[] = [];
		store.subscribe((value, patches, source) => log.push(`A:${source}:${value.title}:${patches.length}`));
		store.subscribe((value, _patches, source) => log.push(`B:${source}:${value.title}`));
		store.transact('t', (draft) => void (draft.title = 'x'));
		log.push('after-transact');
		store.undo();
		store.redo();
		expect(log).toEqual([
			'A:transact:x:1',
			'B:transact:x',
			'after-transact',
			'A:undo:Test:1',
			'B:undo:Test',
			'A:redo:x:1',
			'B:redo:x'
		]);
	});

	it('undo/redo deliver the inverse and forward patches', () => {
		const store = createStore(sample());
		const seen: CFPatch[][] = [];
		store.transact('t', (draft) => void (draft.title = 'x'));
		store.subscribe((_doc, patches) => seen.push(patches));
		store.undo();
		store.redo();
		expect(seen).toEqual([
			[{ op: 'replace', path: ['title'], value: 'Test' }],
			[{ op: 'replace', path: ['title'], value: 'x' }]
		]);
	});

	it('unsubscribe stops notifications and is idempotent', () => {
		const store = createStore(sample());
		let calls = 0;
		const off = store.subscribe(() => calls++);
		store.transact('t', (draft) => void (draft.title = 'x'));
		off();
		off();
		store.transact('u', (draft) => void (draft.title = 'y'));
		expect(calls).toBe(1);
	});

	it('unsubscribing during notification does not skip other subscribers', () => {
		const store = createStore(sample());
		const log: string[] = [];
		const offs: (() => void)[] = [];
		offs.push(
			store.subscribe(() => {
				log.push('A');
				offs[0]!();
			})
		);
		offs.push(store.subscribe(() => log.push('B')));
		offs.push(store.subscribe(() => log.push('C')));
		store.transact('t', (draft) => void (draft.title = 'x'));
		store.transact('u', (draft) => void (draft.title = 'y'));
		expect(log).toEqual(['A', 'B', 'C', 'B', 'C']);
	});

	it('a listener removed by an earlier listener in the same round is not called', () => {
		const store = createStore(sample());
		const log: string[] = [];
		let offB = (): void => {};
		store.subscribe(() => {
			log.push('A');
			offB();
		});
		offB = store.subscribe(() => log.push('B'));
		store.subscribe(() => log.push('C'));
		store.transact('t', (draft) => void (draft.title = 'x'));
		expect(log).toEqual(['A', 'C']);
	});

	it('a listener added during notification starts with the next change', () => {
		const store = createStore(sample());
		const log: string[] = [];
		let added = false;
		store.subscribe(() => {
			log.push('A');
			if (!added) {
				added = true;
				store.subscribe(() => log.push('late'));
			}
		});
		store.transact('t', (draft) => void (draft.title = 'x'));
		store.transact('u', (draft) => void (draft.title = 'y'));
		expect(log).toEqual(['A', 'A', 'late']);
	});

	it('the same function subscribed twice is called twice and unsubscribed independently', () => {
		const store = createStore(sample());
		let calls = 0;
		const fn = (): void => void calls++;
		const off1 = store.subscribe(fn);
		store.subscribe(fn);
		store.transact('t', (draft) => void (draft.title = 'x'));
		off1();
		store.transact('u', (draft) => void (draft.title = 'y'));
		expect(calls).toBe(3);
	});

	it('a throwing listener does not stop the others; the first error is rethrown after the change', () => {
		const store = createStore(sample());
		const log: string[] = [];
		store.subscribe(() => {
			throw new Error('first');
		});
		store.subscribe(() => {
			log.push('B');
			throw new Error('second');
		});
		store.subscribe(() => log.push('C'));
		expect(() => store.transact('t', (draft) => void (draft.title = 'x'))).toThrow('first');
		expect(log).toEqual(['B', 'C']);
		expect(store.get().title).toBe('x');
		expect(store.canUndo()).toBe(true);
	});

	it('a listener may transact (reentrant change after commit)', () => {
		const store = createStore(sample(), { now: clock(0, 1000) });
		const titles: string[] = [];
		store.subscribe((value) => {
			titles.push(value.title);
			if (value.title === 'x') store.transact('follow', (draft) => void (draft.title = 'x2'));
		});
		store.transact('t', (draft) => void (draft.title = 'x'));
		expect(titles).toEqual(['x', 'x2']);
		expect(store.history().map((entry) => entry.label)).toEqual(['t', 'follow']);
	});

	it('regression: a reentrant transact is delivered after the current round, in commit order', () => {
		const store = createStore(sample(), { now: clock(0, 1000) });
		const log: string[] = [];
		store.subscribe((value, _patches, source) => {
			log.push(`A:${source}:${value.title}`);
			if (value.title === 'x') {
				expect(store.transact('follow', (draft) => void (draft.title = 'x2'))).toEqual([
					{ op: 'replace', path: ['title'], value: 'x2' }
				]);
				log.push('A:nested-returned');
			}
		});
		store.subscribe((value, _patches, source) => log.push(`B:${source}:${value.title}`));
		store.transact('t', (draft) => void (draft.title = 'x'));
		expect(log).toEqual(['A:transact:x', 'A:nested-returned', 'B:transact:x', 'A:transact:x2', 'B:transact:x2']);
		expect(store.get().title).toBe('x2');
	});

	it('regression: an external-history replica that applies patches in arrival order matches the store', () => {
		const store = createStore(sample(), { history: 'external' });
		store.subscribe((value) => {
			if (value.title === 'x') store.transact('follow', (draft) => void (draft.title = 'x2'));
		});
		let replica: CFDocument = structuredClone(store.get());
		store.subscribe((_value, patches) => {
			replica = applyPatches(replica, patches);
		});
		store.transact('t', (draft) => void (draft.title = 'x'));
		expect(replica.title).toBe('x2');
		expect(replica).toEqual(store.get());
	});

	it('regression: a throwing listener during a queued round still lets every change through', () => {
		const store = createStore(sample(), { now: clock(0, 1000) });
		const seen: string[] = [];
		store.subscribe((value) => {
			if (value.title === 'x') {
				store.transact('follow', (draft) => void (draft.title = 'x2'));
				throw new Error('outer listener');
			}
		});
		store.subscribe((value) => seen.push(value.title));
		expect(() => store.transact('t', (draft) => void (draft.title = 'x'))).toThrow('outer listener');
		expect(seen).toEqual(['x', 'x2']);
		store.transact('u', (draft) => void (draft.title = 'y'));
		expect(seen).toEqual(['x', 'x2', 'y']);
	});
});

describe('recipe reentrancy guard', () => {
	it('regression: undo, redo, replace and clearHistory inside a recipe throw and change nothing', () => {
		const store = createStore(sample(), { now: clock(0, 1000, 2000) });
		store.transact('a', (draft) => void (draft.title = 'A'));
		store.transact('z', (draft) => void (draft.width = 5));
		store.undo();
		const notified: string[] = [];
		store.subscribe((value, _patches, source) => notified.push(`${source}:${value.title}`));
		const before = store.get();
		const calls: [string, () => unknown][] = [
			['undo()', () => store.undo()],
			['redo()', () => store.redo()],
			['replace()', () => store.replace(sample())],
			['clearHistory()', () => store.clearHistory()]
		];
		for (const [name, call] of calls) {
			expect(() =>
				store.transact('b', (draft) => {
					draft.width = 1;
					call();
				})
			).toThrow(`${name} was called from inside a recipe`);
		}
		expect(store.get()).toBe(before);
		expect(store.history().map((entry) => entry.label)).toEqual(['a']);
		expect(store.canRedo()).toBe(true);
		expect(notified).toEqual([]);
		expect(store.undo()).toBe(true);
		expect(store.get().title).toBe('Test');
	});
});

describe('patch immutability (RF-10: history by immutable patches)', () => {
	it('regression: returned, notified and stored patches are deeply frozen so undo cannot be corrupted', () => {
		const store = createStore(sample(), { now: clock(0, 1000) });
		const notified: CFPatch[][] = [];
		store.subscribe((_doc, patches) => notified.push(patches));
		const returned = store.transact('t', (draft) => void (draft.title = 'changed'));
		expect(Object.isFrozen(returned)).toBe(true);
		expect(Object.isFrozen(returned[0])).toBe(true);
		expect(Object.isFrozen(returned[0]!.path)).toBe(true);
		expect(notified[0]).toBe(returned);
		const entry = store.history()[0]!;
		expect(Object.isFrozen(entry.patches)).toBe(true);
		expect(Object.isFrozen(entry.inverse)).toBe(true);
		expect(Object.isFrozen(entry.inverse[0])).toBe(true);
		expect(() => {
			returned.length = 0;
		}).toThrow(TypeError);
		expect(() => {
			entry.inverse.length = 0;
		}).toThrow(TypeError);
		expect(store.undo()).toBe(true);
		expect(store.get().title).toBe('Test');
		expect(Object.isFrozen(notified[1])).toBe(true);
		expect(store.redo()).toBe(true);
		expect(store.get().title).toBe('changed');
	});

	it('coalesced entries and the replace patch are frozen too', () => {
		const store = createStore(sample(), { now: clock(0, 10) });
		store.transact('m', (draft) => void (draft.width = 1), { target: 't' });
		store.transact('m', (draft) => void (draft.width = 2), { target: 't' });
		const entry = store.history()[0]!;
		expect(Object.isFrozen(entry.patches)).toBe(true);
		expect(Object.isFrozen(entry.inverse)).toBe(true);
		let replacePatches: CFPatch[] = [];
		store.subscribe((_doc, patches) => (replacePatches = patches));
		store.replace(sample());
		expect(Object.isFrozen(replacePatches)).toBe(true);
		expect(Object.isFrozen(replacePatches[0])).toBe(true);
	});
});

describe('createId', () => {
	it('uses prefix "n" by default and 12 base36 chars', () => {
		expect(createId()).toMatch(/^n_[0-9a-z]{12}$/u);
	});

	it('uses the given prefix, including an empty one', () => {
		expect(createId('scene')).toMatch(/^scene_[0-9a-z]{12}$/u);
		expect(createId('')).toMatch(/^_[0-9a-z]{12}$/u);
	});

	it('produces distinct ids', () => {
		const ids = new Set(Array.from({ length: 2000 }, () => createId()));
		expect(ids.size).toBe(2000);
	});

	it('throws when Web Crypto is missing', () => {
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
		Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
		try {
			expect(() => createId()).toThrow('createId needs globalThis.crypto.getRandomValues (Web Crypto)');
		} finally {
			Object.defineProperty(globalThis, 'crypto', descriptor);
		}
	});
});

describe('cloneNodeWithNewIds', () => {
	it('gives a leaf a new id and copies everything else', () => {
		const source = rect('a', { name: 'box', transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 1 }] } } });
		const copy = cloneNodeWithNewIds(source);
		expect(copy.id).toMatch(/^n_[0-9a-z]{12}$/u);
		expect({ ...copy, id: 'a' }).toEqual(source);
		expect(copy.transform).not.toBe(source.transform);
	});

	it('renews every nested id and remaps internal mask references, keeping external ones', () => {
		const source = group('g', [
			rect('m'),
			rect('masked', { mask: { nodeId: 'm', inverse: true } }),
			group('inner', [rect('deep', { mask: { nodeId: 'masked' } }), rect('outside', { mask: { nodeId: 'elsewhere' } })])
		]);
		Object.freeze(source);
		const copy = cloneNodeWithNewIds(source) as GroupNode;
		const [m, masked, inner] = copy.children as [Node, Node, GroupNode];
		const [deep, outside] = inner.children as [Node, Node];
		expect(copy.id).toMatch(/^g_/u);
		expect(inner.id).toMatch(/^g_/u);
		const ids = [copy.id, m.id, masked.id, inner.id, deep.id, outside.id];
		expect(new Set(ids).size).toBe(6);
		for (const id of ids) expect(['g', 'm', 'masked', 'inner', 'deep', 'outside']).not.toContain(id);
		expect(masked.mask).toEqual({ nodeId: m.id, inverse: true });
		expect(deep.mask).toEqual({ nodeId: masked.id });
		expect(outside.mask).toEqual({ nodeId: 'elsewhere' });
		expect(source.children[1]!.mask).toEqual({ nodeId: 'm', inverse: true });
		expect(source.id).toBe('g');
		expect(Object.isFrozen(copy)).toBe(false);
	});
});

describe('find helpers', () => {
	const tree = doc([
		scene('s1', 4000, [rect('a'), group('g1', [rect('b'), group('g2', [rect('c')])])]),
		scene('s2', 2000, [], {
			layers: [
				{ id: 'l-bottom', name: 'bottom', visible: true, locked: false, opacity: 1, children: [] },
				{ id: 'l-top', name: 'top', visible: true, locked: false, opacity: 1, children: [rect('d')] }
			]
		})
	]);

	it('iterateNodes walks in paint order with locations', () => {
		const rows = [...iterateNodes(tree)].map((location) => ({
			id: location.node.id,
			sceneIndex: location.sceneIndex,
			layerIndex: location.layerIndex,
			groupPath: location.groupPath,
			index: location.index,
			path: location.path
		}));
		expect(rows).toEqual([
			{ id: 'a', sceneIndex: 0, layerIndex: 0, groupPath: [], index: 0, path: ['scenes', 0, 'layers', 0, 'children', 0] },
			{ id: 'g1', sceneIndex: 0, layerIndex: 0, groupPath: [], index: 1, path: ['scenes', 0, 'layers', 0, 'children', 1] },
			{
				id: 'b',
				sceneIndex: 0,
				layerIndex: 0,
				groupPath: ['g1'],
				index: 0,
				path: ['scenes', 0, 'layers', 0, 'children', 1, 'children', 0]
			},
			{
				id: 'g2',
				sceneIndex: 0,
				layerIndex: 0,
				groupPath: ['g1'],
				index: 1,
				path: ['scenes', 0, 'layers', 0, 'children', 1, 'children', 1]
			},
			{
				id: 'c',
				sceneIndex: 0,
				layerIndex: 0,
				groupPath: ['g1', 'g2'],
				index: 0,
				path: ['scenes', 0, 'layers', 0, 'children', 1, 'children', 1, 'children', 0]
			},
			{ id: 'd', sceneIndex: 1, layerIndex: 1, groupPath: [], index: 0, path: ['scenes', 1, 'layers', 1, 'children', 0] }
		]);
	});

	it('iterateNodes yields nothing for a document without nodes', () => {
		expect([...iterateNodes(doc([scene('s', 1000)]))]).toEqual([]);
	});

	it('findNode locates nested nodes and returns undefined for unknown ids', () => {
		const location = findNode(tree, 'c')!;
		const g1 = tree.scenes[0]!.layers[0]!.children[1] as GroupNode;
		expect(location.node).toBe((g1.children[1] as GroupNode).children[0]);
		expect(location.path).toEqual(['scenes', 0, 'layers', 0, 'children', 1, 'children', 1, 'children', 0]);
		expect(location.groupPath).toEqual(['g1', 'g2']);
		expect(findNode(tree, 'nope')).toBe(undefined);
		expect(findNode(tree, 's1')).toBe(undefined);
	});

	it('findScene returns scene and index', () => {
		expect(findScene(tree, 's2')).toEqual({ scene: tree.scenes[1], index: 1 });
		expect(findScene(tree, 's2')!.scene).toBe(tree.scenes[1]);
		expect(findScene(tree, 'zzz')).toBe(undefined);
	});

	it('findLayer returns layer, scene index and layer index', () => {
		const found = findLayer(tree, 'l-top')!;
		expect(found.layer).toBe(tree.scenes[1]!.layers[1]);
		expect(found.sceneIndex).toBe(1);
		expect(found.index).toBe(1);
		expect(findLayer(tree, 's1-layer')).toEqual({ layer: tree.scenes[0]!.layers[0], sceneIndex: 0, index: 0 });
		expect(findLayer(tree, 'zzz')).toBe(undefined);
	});
});
