import { createStore, findNode, type CFDocument } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import { RELEASE_MASK_LABEL, USE_AS_MASK_LABEL, planUseAsMask, releasableMasks, releaseSelectionMask, useSelectionAsMask } from '../src/index.js';
import { doc, ellipse, group, layer, path, rect, scene, single, text } from './helpers.js';

function maskOf(document: CFDocument, id: string) {
	return findNode(document, id)?.node.mask;
}

describe('use as mask / release mask (CF-205)', () => {
	it('uses the top-most selected shape as the mask of the others: one entry, undo and redo', () => {
		const store = createStore(single([rect('a'), text('t'), ellipse('m'), rect('top-unselected')]));
		const before = store.get();
		expect(useSelectionAsMask(store, ['m', 'a', 't'])).toEqual({ targetId: 'm', maskedIds: ['a', 't'] });
		expect(store.history().map((entry) => entry.label)).toEqual([USE_AS_MASK_LABEL]);
		expect([maskOf(store.get(), 'a'), maskOf(store.get(), 't'), maskOf(store.get(), 'm')]).toEqual([{ nodeId: 'm' }, { nodeId: 'm' }, undefined]);
		const after = store.get();
		store.undo();
		expect(store.get()).toEqual(before);
		store.redo();
		expect(store.get()).toEqual(after);
	});

	it('picks the top-most shape or path across layers, skipping a higher non-shape', () => {
		const document = doc([scene('s1', [layer('l1', [path('p', 'M0 0 L10 0 L10 10 Z'), rect('a')]), layer('l2', [text('t')])])]);
		expect(planUseAsMask(document, ['p', 't'])).toEqual({ targetId: 'p', maskedIds: ['t'] });
		expect(planUseAsMask(document, ['a', 'p', 't'])).toEqual({ targetId: 'a', maskedIds: ['p', 't'] });
	});

	it('refuses (no entry) what the rules block', () => {
		const document = single([
			rect('a'),
			rect('b'),
			text('t'),
			rect('locked', {}, { locked: true }),
			rect('masked-target', {}, { mask: { nodeId: 'a' } }),
			group('g', [rect('inner')])
		]);
		for (const ids of [
			[],
			['a'],
			['t', 'g'], // no shape or path
			['t', 'locked'], // locked target
			['b', 'masked-target'], // the target has a mask itself
			['locked', 'a'] // no other unlocked node
		]) {
			expect(planUseAsMask(document, ids), ids.join(',')).toBeNull();
		}
		// A node that is already another node's mask target cannot be masked (masks never chain).
		expect(planUseAsMask(document, ['a', 'b'])).toBeNull();
		// Already masked by that target: nothing to do.
		expect(planUseAsMask(single([rect('x', {}, { mask: { nodeId: 'y' } }), rect('y')]), ['x', 'y'])).toBeNull();
		expect(planUseAsMask(single([rect('x', {}, { mask: { nodeId: 'y', inverse: true } }), rect('y')]), ['x', 'y'])).toEqual({ targetId: 'y', maskedIds: ['x'] });
		// Across scenes.
		const two = doc([scene('s1', [layer('l1', [rect('x')])]), scene('s2', [layer('l2', [rect('y')])])]);
		expect(planUseAsMask(two, ['x', 'y'])).toBeNull();
		const store = createStore(document);
		expect(useSelectionAsMask(store, ['t', 'g'])).toBeNull();
		expect(store.history()).toEqual([]);
	});

	it('leaves locked selected nodes unmasked and reduces the selection to top-level nodes', () => {
		const document = single([rect('a', {}, { locked: true }), group('g', [rect('inner')]), rect('m')]);
		expect(planUseAsMask(document, ['a', 'g', 'inner', 'm'])).toEqual({ targetId: 'm', maskedIds: ['g'] });
	});

	it('releases from the masked node or from its target: one entry, undo and redo', () => {
		const document = single([
			rect('a', {}, { mask: { nodeId: 'm' } }),
			rect('b', {}, { mask: { nodeId: 'm', inverse: true } }),
			rect('c', {}, { mask: { nodeId: 'm' }, locked: true }),
			rect('m'),
			rect('plain')
		]);
		expect(releasableMasks(document, ['m'])).toEqual(['a', 'b']);
		expect(releasableMasks(document, ['b', 'plain'])).toEqual(['b']);
		expect(releasableMasks(document, ['plain'])).toEqual([]);
		const store = createStore(document);
		expect(releaseSelectionMask(store, ['plain'])).toBeNull();
		expect(releaseSelectionMask(store, ['m'])).toEqual(['a', 'b']);
		expect(store.history().map((entry) => entry.label)).toEqual([RELEASE_MASK_LABEL]);
		expect([maskOf(store.get(), 'a'), maskOf(store.get(), 'b'), maskOf(store.get(), 'c')]).toEqual([undefined, undefined, { nodeId: 'm' }]);
		const after = store.get();
		store.undo();
		expect(store.get()).toEqual(document);
		store.redo();
		expect(store.get()).toEqual(after);
	});
});
