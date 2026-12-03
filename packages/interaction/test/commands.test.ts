import { createStore, findNode, type CFDocument, type GroupNode } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import {
	duplicateSelection,
	editableSelection,
	groupSelection,
	nudgeSelection,
	removeSelection,
	reorderChildren,
	reorderSelection,
	resolveKeyCommand,
	selectionKey,
	ungroupSelection,
	type KeyLike
} from '../src/index.js';
import { group, rect, single } from './helpers.js';

function ids(doc: CFDocument): string[] {
	return doc.scenes[0]!.layers[0]!.children.map((node) => node.id);
}

function clock(...values: number[]): () => number {
	let index = 0;
	return () => values[Math.min(index++, values.length - 1)]!;
}

describe('resolveKeyCommand', () => {
	const key = (k: string, extra: Partial<KeyLike> = {}): KeyLike => ({ key: k, ...extra });
	it.each([
		[key('Escape'), { type: 'escape' }],
		[key('Enter'), { type: 'enter' }],
		[key('Enter', { shiftKey: true }), null],
		[key('Enter', { ctrlKey: true }), null],
		[key('Enter', { altKey: true }), null],
		[key('Delete'), { type: 'delete' }],
		[key('Backspace'), { type: 'delete' }],
		[key('ArrowLeft'), { type: 'nudge', dx: -1, dy: 0 }],
		[key('ArrowRight', { shiftKey: true }), { type: 'nudge', dx: 10, dy: 0 }],
		[key('ArrowUp'), { type: 'nudge', dx: 0, dy: -1 }],
		[key('ArrowDown', { shiftKey: true }), { type: 'nudge', dx: 0, dy: 10 }],
		[key('a', { ctrlKey: true }), { type: 'select-all' }],
		[key('a', { metaKey: true }), { type: 'select-all' }],
		[key('g', { ctrlKey: true }), { type: 'group' }],
		[key('G', { metaKey: true, shiftKey: true }), { type: 'ungroup' }],
		[key('d', { ctrlKey: true }), { type: 'duplicate' }],
		[key(']', { ctrlKey: true, code: 'BracketRight' }), { type: 'reorder', direction: 'forward' }],
		[key('[', { ctrlKey: true, code: 'BracketLeft' }), { type: 'reorder', direction: 'backward' }],
		[key('}', { metaKey: true, shiftKey: true, code: 'BracketRight' }), { type: 'reorder', direction: 'front' }],
		[key('{', { metaKey: true, shiftKey: true, code: 'BracketLeft' }), { type: 'reorder', direction: 'back' }],
		[key('a'), null],
		[key('z', { ctrlKey: true }), null],
		[key('ArrowLeft', { ctrlKey: true }), null],
		[key('ArrowLeft', { altKey: true }), null],
		[key('Delete', { ctrlKey: true }), null],
		[key('g', { ctrlKey: true, altKey: true }), null],
		[key('m', { ctrlKey: true, altKey: true, code: 'KeyM' }), { type: 'toggle-mask' }],
		[key('M', { ctrlKey: true, altKey: true, code: 'KeyM' }), { type: 'toggle-mask' }],
		[key('µ', { metaKey: true, altKey: true, code: 'KeyM' }), { type: 'toggle-mask' }],
		[key('µ', { ctrlKey: true, altKey: true, code: 'KeyM' }), null],
		[key('m', { ctrlKey: true, altKey: true, shiftKey: true, code: 'KeyM' }), null],
		[key('m', { altKey: true, code: 'KeyM' }), null],
		[key('m', { ctrlKey: true, code: 'KeyM' }), null],
		[key('Escape', { isComposing: true }), null]
	])('%o -> %o', (event, expected) => {
		expect(resolveKeyCommand(event)).toEqual(expected);
	});

	it('uses the configured nudge steps', () => {
		expect(resolveKeyCommand({ key: 'ArrowLeft' }, { nudge: 2, bigNudge: 20 })).toEqual({ type: 'nudge', dx: -2, dy: 0 });
		expect(resolveKeyCommand({ key: 'ArrowLeft', shiftKey: true }, { nudge: 2, bigNudge: 20 })).toEqual({ type: 'nudge', dx: -20, dy: 0 });
	});
});

describe('selection commands', () => {
	it('nudge: one entry per press, repeated presses on the same selection coalesce, another selection does not', () => {
		const store = createStore(single([rect('a'), rect('b', { x: 50 })]), { now: clock(0, 100, 200, 300) });
		expect(nudgeSelection(store, 's1', 0, ['a', 'b'], { x: 1, y: 0 })).toBe(true);
		expect(nudgeSelection(store, 's1', 0, ['b', 'a'], { x: 0, y: 10 })).toBe(true);
		expect(nudgeSelection(store, 's1', 0, ['a'], { x: 1, y: 0 })).toBe(true);
		const history = store.history();
		expect(history.map((entry) => [entry.label, entry.target])).toEqual([
			['nudge', `nudge:${selectionKey(['a', 'b'])}`],
			['nudge', 'nudge:sel:a']
		]);
		expect(findNode(store.get(), 'a')!.node.transform).toMatchObject({ x: 2, y: 10 });
		expect(findNode(store.get(), 'b')!.node.transform).toMatchObject({ x: 51, y: 10 });
		store.undo();
		store.undo();
		expect(findNode(store.get(), 'a')!.node.transform).toMatchObject({ x: 0, y: 0 });
	});

	it('nudge converts into parent space and skips locked nodes', () => {
		const store = createStore(single([group('g', [rect('c')], { scaleX: 2, scaleY: 2 }), rect('l', {}, { locked: true })]));
		expect(nudgeSelection(store, 's1', 0, ['c', 'l'], { x: 10, y: 0 })).toBe(true);
		expect(findNode(store.get(), 'c')!.node.transform.x).toBe(5);
		expect(findNode(store.get(), 'l')!.node.transform.x).toBe(0);
		expect(nudgeSelection(store, 's1', 0, ['l'], { x: 10, y: 0 })).toBe(false);
		expect(nudgeSelection(store, 's1', 0, ['c'], { x: 0, y: 0 })).toBe(false);
	});

	it('remove: one entry, locked nodes stay', () => {
		const store = createStore(single([rect('a'), rect('b'), rect('l', {}, { locked: true })]));
		expect(removeSelection(store, ['a', 'l'])).toEqual(['a']);
		expect(ids(store.get())).toEqual(['b', 'l']);
		expect(store.history().map((entry) => entry.label)).toEqual(['remove-nodes']);
		expect(removeSelection(store, ['l'])).toEqual([]);
		expect(editableSelection(store.get(), ['b', 'l', 'missing'])).toEqual(['b']);
	});

	it('duplicate: fresh ids, offset +10/+10 (parent space), inserted above each original, one entry', () => {
		const store = createStore(single([rect('a', { x: 5, y: 5 }), group('g', [rect('c')], { scaleX: 2, scaleY: 2 }), rect('b')]));
		const copies = duplicateSelection(store, 's1', 0, ['g', 'a']);
		expect(copies).toHaveLength(2);
		const order = ids(store.get());
		expect(order).toEqual(['a', copies[0], 'g', copies[1], 'b']);
		const copyA = findNode(store.get(), copies[0]!)!.node;
		expect(copyA.transform).toMatchObject({ x: 15, y: 15 });
		const copyG = findNode(store.get(), copies[1]!)!.node as GroupNode;
		expect(copyG.transform).toMatchObject({ x: 10, y: 10 });
		expect(copyG.children[0]!.id).not.toBe('c');
		expect(store.history().map((entry) => entry.label)).toEqual(['duplicate-nodes']);
		expect(duplicateSelection(store, 's1', 0, [])).toEqual([]);
	});

	it('group then ungroup round-trips the selection', () => {
		const store = createStore(single([rect('a'), rect('b'), rect('c')]));
		const groupId = groupSelection(store, ['a', 'c'])!;
		expect(ids(store.get())).toEqual(['b', groupId]);
		expect(ungroupSelection(store, [groupId])).toEqual(['a', 'c']);
		expect(ids(store.get())).toEqual(['b', 'a', 'c']);
		expect(store.history().map((entry) => entry.label)).toEqual(['group-nodes', 'ungroup']);
	});

	it('group refuses mixed parents without throwing; ungroup skips non-groups and refused groups', () => {
		const store = createStore(single([group('g', [rect('c')]), rect('a'), group('r', [rect('d')], { rotation: 10 })]));
		expect(groupSelection(store, ['c', 'a'])).toBeNull();
		expect(groupSelection(store, [])).toBeNull();
		expect(ungroupSelection(store, ['a', 'r'])).toBeNull();
		expect(ungroupSelection(store, ['a', 'g', 'r'])).toEqual(['a', 'c', 'r']);
		expect(store.history()).toHaveLength(1);
	});

	it('reorderChildren moves selected blocks past their unselected neighbour', () => {
		const list = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
		const order = (selected: string[], direction: 'forward' | 'backward' | 'front' | 'back') =>
			reorderChildren(list, new Set(selected), direction).map((item) => item.id).join('');
		expect(order(['b', 'c'], 'forward')).toBe('adbce');
		expect(order(['b', 'd'], 'forward')).toBe('acbed');
		expect(order(['e'], 'forward')).toBe('abcde');
		expect(order(['b', 'd'], 'backward')).toBe('badce');
		expect(order(['a'], 'backward')).toBe('abcde');
		expect(order(['b', 'd'], 'front')).toBe('acebd');
		expect(order(['b', 'd'], 'back')).toBe('bdace');
	});

	it('reorderSelection: one entry with the core label, no-op returns false', () => {
		const store = createStore(single([rect('a'), rect('b'), rect('c')]));
		expect(reorderSelection(store, ['a', 'b'], 'front')).toBe(true);
		expect(ids(store.get())).toEqual(['c', 'a', 'b']);
		expect(reorderSelection(store, ['b'], 'forward')).toBe(false);
		expect(reorderSelection(store, ['b'], 'back')).toBe(true);
		expect(ids(store.get())).toEqual(['b', 'c', 'a']);
		expect(reorderSelection(store, ['c'], 'backward')).toBe(true);
		expect(store.history().map((entry) => entry.label)).toEqual(['bring-to-front', 'send-to-back', 'send-backward']);
		expect(reorderSelection(store, [], 'front')).toBe(false);
	});

	it('reorderSelection ignores locked nodes and nodes in locked groups or layers', () => {
		const lockedDoc = single([rect('a', {}, { locked: true }), rect('b'), group('g', [rect('c'), rect('d')], {}, { locked: true })]);
		const store = createStore(lockedDoc);
		expect(reorderSelection(store, ['a', 'c'], 'front')).toBe(false);
		expect(ids(store.get())).toEqual(['a', 'b', 'g']);
		expect(reorderSelection(store, ['a', 'b'], 'front')).toBe(true);
		expect(ids(store.get())).toEqual(['a', 'g', 'b']);

		const lockedLayerDoc: CFDocument = {
			...single([]),
			scenes: [
				{
					id: 's1',
					name: 'Scene 1',
					background: '#ffffff',
					durationMs: 3000,
					layers: [{ id: 'l1', name: 'Locked layer', visible: true, locked: true, opacity: 1, children: [rect('x'), rect('y')] }]
				}
			]
		};
		const layerStore = createStore(lockedLayerDoc);
		expect(reorderSelection(layerStore, ['x'], 'front')).toBe(false);
		expect(ids(layerStore.get())).toEqual(['x', 'y']);
	});
});
