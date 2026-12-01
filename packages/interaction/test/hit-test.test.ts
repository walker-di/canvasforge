import { createFixedMeasurer, textBoxHeight, type AudioNode } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import { createStore } from '@canvasforge/core';
import { RESIZE_HANDLES, handlePoint, hitTest, marqueeHits, quadIntersectsRect, selectableAtLevel, selectionBox, useSelectionAsMask } from '../src/index.js';
import { doc, ellipse, group, layer, path, rect, scene, single, t, text } from './helpers.js';

function close(points: readonly { x: number; y: number }[], expected: [number, number][]): void {
	expect(points).toHaveLength(expected.length);
	points.forEach((p, i) => {
		expect(p.x).toBeCloseTo(expected[i]![0], 9);
		expect(p.y).toBeCloseTo(expected[i]![1], 9);
	});
}

describe('hitTest', () => {
	const shapes = single([rect('r', { x: 100, y: 100 }), ellipse('e', { x: 300, y: 100 })]);

	it.each([
		['inside the rect', { x: 150, y: 125 }, 'r'],
		['on the rect edge (closed box)', { x: 100, y: 100 }, 'r'],
		['left of the rect', { x: 99, y: 125 }, null],
		['ellipse centre', { x: 350, y: 125 }, 'e'],
		['ellipse box corner, outside the ellipse', { x: 303, y: 103 }, null],
		['ellipse right extreme', { x: 400, y: 125 }, 'e'],
		['empty space', { x: 600, y: 600 }, null]
	] as const)('%s', (_name, point, expected) => {
		expect(hitTest(shapes, 's1', 0, point)).toBe(expected);
	});

	it('uses the oriented box of rotated nodes (rect rotated 45 degrees about its centre)', () => {
		const d = single([rect('r', { x: 200, y: 200, rotation: 45, anchorX: 0.5, anchorY: 0.5 })]);
		// Box corner direction of the unrotated box is outside after rotation…
		expect(hitTest(d, 's1', 0, { x: 249, y: 224 })).toBeNull();
		// …while a point along the rotated long axis is inside.
		expect(hitTest(d, 's1', 0, { x: 200 + 45 * Math.SQRT1_2, y: 200 + 45 * Math.SQRT1_2 })).toBe('r');
	});

	it('returns the topmost node: later children and later layers are on top', () => {
		const d = doc([
			scene('s1', [layer('bottom', [rect('a', { x: 0, y: 0 }), rect('b', { x: 50, y: 0 })]), layer('top', [rect('c', { x: 80, y: 0 })])])
		]);
		expect(hitTest(d, 's1', 0, { x: 60, y: 10 })).toBe('b');
		expect(hitTest(d, 's1', 0, { x: 90, y: 10 })).toBe('c');
		expect(hitTest(d, 's1', 0, { x: 10, y: 10 })).toBe('a');
	});

	it('skips hidden and locked layers, invisible and locked nodes, and nodes outside their clip window', () => {
		const under = rect('under', { x: 0, y: 0 });
		const cases = [
			doc([scene('s1', [layer('l0', [under]), layer('l1', [rect('x')], { visible: false })])]),
			doc([scene('s1', [layer('l0', [under]), layer('l1', [rect('x')], { locked: true })])]),
			single([under, rect('x', {}, { visible: false })]),
			single([under, rect('x', {}, { locked: true })]),
			single([under, rect('x', {}, { clip: { startMs: 1000, durationMs: 500 } })]),
			single([under, group('g', [rect('x')], {}, { visible: false })]),
			single([under, group('g', [rect('x')], {}, { locked: true })])
		];
		for (const d of cases) expect(hitTest(d, 's1', 0, { x: 10, y: 10 })).toBe('under');
		// Inside the clip window the clipped node is hit.
		expect(hitTest(cases[4]!, 's1', 1200, { x: 10, y: 10 })).toBe('x');
	});

	it('resolves to the outermost group, the entered group child, or the deepest node with deep', () => {
		const inner = group('inner', [rect('leaf', { x: 10, y: 10 })], { x: 5, y: 5 });
		const d = single([group('outer', [inner, rect('side', { x: 300, y: 0 })], { x: 100, y: 100 })]);
		const onLeaf = { x: 100 + 5 + 10 + 1, y: 100 + 5 + 10 + 1 };
		expect(hitTest(d, 's1', 0, onLeaf)).toBe('outer');
		expect(hitTest(d, 's1', 0, onLeaf, { enteredGroupId: 'outer' })).toBe('inner');
		expect(hitTest(d, 's1', 0, onLeaf, { enteredGroupId: 'inner' })).toBe('leaf');
		expect(hitTest(d, 's1', 0, onLeaf, { deep: true })).toBe('leaf');
		expect(hitTest(d, 's1', 0, { x: 410, y: 110 }, { enteredGroupId: 'outer' })).toBe('side');
		// Group transforms apply: the leaf is not at its local coordinates.
		expect(hitTest(d, 's1', 0, { x: 15, y: 15 })).toBeNull();
	});

	it('ignores unknown scenes and audio nodes', () => {
		const d = single([rect('r')]);
		expect(hitTest(d, 'nope', 0, { x: 1, y: 1 })).toBeNull();
	});

	it('uses the path bounds as the box of a path', () => {
		const d = single([path('p', 'M10 20 L110 20 L110 70 Z', { x: 100, y: 100 })]);
		expect(hitTest(d, 's1', 0, { x: 115, y: 125 })).toBe('p');
		expect(hitTest(d, 's1', 0, { x: 105, y: 125 })).toBeNull();
	});

	it('hits a straight stroked line along its stroke, as the marquee does', () => {
		const stroke = (width: number) => ({ stroke: { color: '#000000', width } });
		const d = single([
			path('h', 'M0 0 L100 0', { x: 0, y: 400 }, { fill: undefined, ...stroke(4) }),
			path('v', 'M0 0 L0 100', { x: 50, y: 50 }, { fill: undefined, ...stroke(6) })
		]);
		expect(hitTest(d, 's1', 0, { x: 50, y: 400 })).toBe('h');
		expect(hitTest(d, 's1', 0, { x: 50, y: 401.5 })).toBe('h');
		expect(hitTest(d, 's1', 0, { x: 50, y: 403 })).toBeNull();
		expect(marqueeHits(d, 's1', 0, { x: 40, y: 390, width: 20, height: 20 })).toEqual(['h']);
		expect(hitTest(d, 's1', 0, { x: 50, y: 100 })).toBe('v');
		expect(hitTest(d, 's1', 0, { x: 52.5, y: 100 })).toBe('v');
		expect(hitTest(d, 's1', 0, { x: 54, y: 100 })).toBeNull();
		// Without a stroke a zero-area line draws nothing and is not hit.
		const bare = single([path('b', 'M0 0 L100 0', { x: 0, y: 10 })]);
		expect(hitTest(bare, 's1', 0, { x: 50, y: 10 })).toBeNull();
	});
});

describe('marqueeHits and selectableAtLevel', () => {
	const d = single([
		rect('a', { x: 0, y: 0 }),
		rect('b', { x: 200, y: 0 }),
		group('g', [rect('c', { x: 0, y: 300 }), rect('d', { x: 200, y: 300 })]),
		rect('locked', { x: 0, y: 0 }, { locked: true }),
		rect('hidden', { x: 0, y: 0 }, { visible: false })
	]);

	it('returns top-level ids whose box intersects the rect, in paint order', () => {
		expect(marqueeHits(d, 's1', 0, { x: 50, y: 25, width: 200, height: 10 })).toEqual(['a', 'b']);
		expect(marqueeHits(d, 's1', 0, { x: 250, y: 320, width: -10, height: -10 })).toEqual(['g']);
		expect(marqueeHits(d, 's1', 0, { x: 250, y: 320, width: 1, height: 1 }, { enteredGroupId: 'g' })).toEqual(['d']);
		expect(marqueeHits(d, 's1', 0, { x: 500, y: 500, width: 5, height: 5 })).toEqual([]);
	});

	it('tests the oriented box, not its bounds', () => {
		const rotated = single([rect('r', { x: 200, y: 200, rotation: 45, anchorX: 0.5, anchorY: 0.5 })]);
		expect(marqueeHits(rotated, 's1', 0, { x: 245, y: 155, width: 7, height: 5 })).toEqual([]);
		expect(marqueeHits(rotated, 's1', 0, { x: 195, y: 195, width: 5, height: 5 })).toEqual(['r']);
	});

	it('selectableAtLevel lists visible, unlocked nodes at the level', () => {
		expect(selectableAtLevel(d, 's1', 0)).toEqual(['a', 'b', 'g']);
		expect(selectableAtLevel(d, 's1', 0, { enteredGroupId: 'g' })).toEqual(['c', 'd']);
	});

	it('quadIntersectsRect detects separation along the quad edges', () => {
		const diamond = [
			{ x: 10, y: 0 },
			{ x: 20, y: 10 },
			{ x: 10, y: 20 },
			{ x: 0, y: 10 }
		];
		expect(quadIntersectsRect(diamond, { x: 0, y: 0, width: 3, height: 3 })).toBe(false);
		expect(quadIntersectsRect(diamond, { x: 0, y: 0, width: 6, height: 6 })).toBe(true);
	});
});

describe('picking masked content (CF-205)', () => {
	// A 200x200 photo masked by a 100x100 ellipse at (50, 50), the target painted above it.
	const photo = () => rect('photo', {}, { width: 200, height: 200 });
	const star = (extra = {}) => ellipse('star', { x: 50, y: 50 }, { width: 100, height: 100, ...extra });

	it('after "Use as mask" a click on the visible content picks the content, a click where it is clipped picks nothing', () => {
		const store = createStore(single([photo(), star()]));
		expect(useSelectionAsMask(store, ['photo', 'star'])).toEqual({ targetId: 'star', maskedIds: ['photo'] });
		const d = store.get();
		expect(hitTest(d, 's1', 0, { x: 100, y: 100 })).toBe('photo');
		expect(hitTest(d, 's1', 0, { x: 10, y: 10 })).toBeNull();
		// The ellipse's box corner is outside the drawn ellipse, so clipped too.
		expect(hitTest(d, 's1', 0, { x: 55, y: 55 })).toBeNull();
		// Marquee: never the undrawn target, and not the photo where it is clipped away.
		expect(marqueeHits(d, 's1', 0, { x: 95, y: 95, width: 10, height: 10 })).toEqual(['photo']);
		expect(marqueeHits(d, 's1', 0, { x: 0, y: 0, width: 10, height: 10 })).toEqual([]);
		// Select all still takes the target, so moving everything keeps the mask aligned.
		expect(selectableAtLevel(d, 's1', 0)).toEqual(['photo', 'star']);
	});

	it('inverse masks, hidden targets, masked groups and targets in hidden layers', () => {
		const inverse = single([rect('photo', {}, { width: 200, height: 200, mask: { nodeId: 'star', inverse: true } }), star()]);
		expect(hitTest(inverse, 's1', 0, { x: 100, y: 100 })).toBeNull();
		expect(hitTest(inverse, 's1', 0, { x: 10, y: 10 })).toBe('photo');
		expect(marqueeHits(inverse, 's1', 0, { x: 0, y: 0, width: 10, height: 10 })).toEqual(['photo']);
		// A target that is not visible covers nothing: a normal mask hides everything, an inverse one nothing.
		const hidden = single([rect('photo', {}, { width: 200, height: 200, mask: { nodeId: 'star' } }), star({ visible: false })]);
		expect(hitTest(hidden, 's1', 0, { x: 100, y: 100 })).toBeNull();
		expect(marqueeHits(hidden, 's1', 0, { x: 95, y: 95, width: 10, height: 10 })).toEqual([]);
		// A masked group clips its children; the hit resolves to the group.
		const grouped = single([group('g', [rect('c', {}, { width: 200, height: 200 })], {}, { mask: { nodeId: 'star' } }), star()]);
		expect(hitTest(grouped, 's1', 0, { x: 100, y: 100 })).toBe('g');
		expect(hitTest(grouped, 's1', 0, { x: 10, y: 10 })).toBeNull();
		expect(hitTest(grouped, 's1', 0, { x: 10, y: 10 }, { deep: true })).toBeNull();
		// The target's layer visibility does not count (a hidden layer is a place for mask shapes).
		const layered = doc([scene('s1', [layer('l1', [rect('photo', {}, { width: 200, height: 200, mask: { nodeId: 'star' } })]), layer('masks', [star()], { visible: false })])]);
		expect(hitTest(layered, 's1', 0, { x: 100, y: 100 })).toBe('photo');
		expect(hitTest(layered, 's1', 0, { x: 10, y: 10 })).toBeNull();
	});

	it('a mask the renderer ignores does not clip picking either', () => {
		// Target is a group (not a shape or path): the photo is drawn unmasked and the group is drawn.
		const broken = single([rect('photo', {}, { width: 200, height: 200, mask: { nodeId: 'g' } }), group('g', [rect('c', { x: 300 })])]);
		expect(hitTest(broken, 's1', 0, { x: 10, y: 10 })).toBe('photo');
		expect(hitTest(broken, 's1', 0, { x: 310, y: 10 })).toBe('g');
	});
});

describe('selectionBox', () => {
	it('single node: oriented box with rotation, anchor and skew', () => {
		const d = single([rect('r', { x: 200, y: 200, rotation: 90, anchorX: 0.5, anchorY: 0.5 })]);
		const box = selectionBox(d, 's1', 0, ['r'])!;
		close(box.corners, [
			[225, 150],
			[225, 250],
			[175, 250],
			[175, 150]
		]);
		expect(box.center.x).toBeCloseTo(200, 9);
		expect(box.center.y).toBeCloseTo(200, 9);
		expect(box.bounds.x).toBeCloseTo(175, 9);
		expect(box.bounds.width).toBeCloseTo(50, 9);
		expect(box.bounds.height).toBeCloseTo(100, 9);
		close(
			RESIZE_HANDLES.map((h) => handlePoint(box, h)),
			[
				[225, 150],
				[225, 250],
				[175, 250],
				[175, 150],
				[225, 200],
				[200, 250],
				[175, 200],
				[200, 150]
			]
		);
		const skewed = selectionBox(single([rect('k', { x: 0, y: 0, skewX: 45 })]), 's1', 0, ['k'])!;
		close(skewed.corners, [
			[0, 0],
			[100, 0],
			[100 + 50 * Math.SQRT1_2, 50 * Math.SQRT1_2],
			[50 * Math.SQRT1_2, 50 * Math.SQRT1_2]
		]);
	});

	it('several nodes: axis-aligned union of their boxes; unknown ids ignored; empty -> null', () => {
		const d = single([rect('a', { x: 0, y: 0 }), rect('b', { x: 200, y: 100, rotation: 90 })]);
		const box = selectionBox(d, 's1', 0, ['a', 'b', 'zzz'])!;
		expect(box.matrix).toEqual([1, 0, 0, 1, 0, 0]);
		expect(box.rect.x).toBeCloseTo(0, 9);
		expect(box.rect.y).toBeCloseTo(0, 9);
		expect(box.rect.width).toBeCloseTo(200, 9);
		expect(box.rect.height).toBeCloseTo(200, 9);
		expect(selectionBox(d, 's1', 0, ['zzz'])).toBeNull();
		expect(selectionBox(d, 's1', 0, [])).toBeNull();
	});

	it('audio nodes have no box: no outline or handles of their own, and they never stretch a selection box (CF-304)', () => {
		const sound: AudioNode = { id: 'snd', type: 'audio', visible: true, locked: false, transform: t({ x: 960, y: 540 }), opacity: 1, assetId: 'a', trimInMs: 0, volume: 1 };
		const d = single([rect('r', { x: 0, y: 0 }), sound, group('g', [rect('c', { x: 10, y: 10 }), { ...sound, id: 'snd2' }])]);
		expect(selectionBox(d, 's1', 0, ['snd'])).toBeNull();
		const both = selectionBox(d, 's1', 0, ['r', 'snd'])!;
		const alone = selectionBox(d, 's1', 0, ['r'])!;
		expect(both.rect).toEqual(alone.rect);
		expect(hitTest(d, 's1', 0, { x: 960, y: 540 })).toBeNull();
	});

	it('text height comes from the measurer for autoHeight text; groups use their children', () => {
		const measurer = createFixedMeasurer();
		const node = text('t', { x: 10, y: 20 });
		const d = single([node, group('g', [rect('c', { x: 10, y: 10 })], { x: 100, y: 100, scaleX: 2 })]);
		const box = selectionBox(d, 's1', 0, ['t'], { measurer })!;
		expect(box.rect).toEqual({ x: 0, y: 0, width: 200, height: textBoxHeight(node, measurer) });
		expect(textBoxHeight(node, measurer)).toBeGreaterThan(0);
		expect(selectionBox(d, 's1', 0, ['t'])!.rect.height).toBe(0);
		const g = selectionBox(d, 's1', 0, ['g'])!;
		close(g.corners, [
			[120, 110],
			[320, 110],
			[320, 160],
			[120, 160]
		]);
	});
});
