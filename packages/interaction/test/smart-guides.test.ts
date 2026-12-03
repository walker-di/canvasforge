import { createFixedMeasurer, createStore, findNode, sampleNumber, textBoxHeight, type CFDocument, type Node } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import {
	SNAP_THRESHOLD_PX,
	applyTransformEdits,
	collectSnapTargets,
	computeTransform,
	createSnapHook,
	orientedBox,
	smartSnap,
	snapMove,
	snapResize,
	snapThreshold,
	type Modifiers,
	type SnapProposal,
	type SnapResult,
	type SnapTargets,
	type TransformHandle
} from '../src/index.js';
import { doc, group, layer, rect, scene, single, text } from './helpers.js';

const IDENTITY = [1, 0, 0, 1, 0, 0] as const;

/** Targets of a 1280 x 720 scene without the canvas lines (so tests only see the nodes they place). */
function nodesOnly(targets: SnapTargets): SnapTargets {
	return { x: targets.x.filter((l) => l.source !== null), y: targets.y.filter((l) => l.source !== null), boxes: targets.boxes };
}

function sources(targets: SnapTargets): string[] {
	return [...new Set(targets.x.map((l) => l.source ?? 'canvas'))];
}

function moveProposal(bounds: { x: number; y: number; width: number; height: number }, delta: { x: number; y: number }, modifiers: Modifiers = {}): SnapProposal {
	return { kind: 'move', handle: 'move', ids: ['m'], box: orientedBox([...IDENTITY], bounds), delta, modifiers };
}

describe('collectSnapTargets', () => {
	it('has the canvas edges and centre, then every other drawn node in paint order', () => {
		const d = single([rect('a', { x: 100, y: 100 }), rect('b', { x: 400, y: 200 })]);
		const targets = collectSnapTargets(d, 's1', 0, ['a']);
		expect(sources(targets)).toEqual(['canvas', 'b']);
		expect(targets.x.slice(0, 3).map((l) => [l.value, l.feature])).toEqual([
			[0, 'start'],
			[640, 'centre'],
			[1280, 'end']
		]);
		expect(targets.y.slice(0, 3).map((l) => l.value)).toEqual([0, 360, 720]);
		expect(targets.x.slice(3).map((l) => l.value)).toEqual([400, 450, 500]);
		expect(targets.y.slice(3).map((l) => l.value)).toEqual([200, 225, 250]);
		expect(targets.x[3]).toMatchObject({ from: 200, to: 250, source: 'b' });
		expect(targets.boxes).toEqual([{ id: 'b', rect: { x: 400, y: 200, width: 100, height: 50 } }]);
	});

	it('leaves out mask targets: they are never drawn (CF-205)', () => {
		const d = single([rect('a', { x: 100, y: 100 }, { mask: { nodeId: 'm' } }), rect('m', { x: 400, y: 200 }), rect('b', { x: 700, y: 300 })]);
		expect(sources(collectSnapTargets(d, 's1', 0, ['b']))).toEqual(['canvas', 'a']);
	});

	it('uses the scene size when the scene has its own', () => {
		const d = doc([scene('s1', [layer('l1', [])], { width: 800, height: 600 })]);
		expect(collectSnapTargets(d, 's1', 0, []).x.map((l) => l.value)).toEqual([0, 400, 800]);
		expect(collectSnapTargets(d, 'missing', 0, []).x).toEqual([]);
	});

	it('uses axis-aligned bounds for rotated nodes', () => {
		const d = single([rect('r', { x: 300, y: 300, rotation: 90, anchorX: 0.5, anchorY: 0.5 })]);
		const x = nodesOnly(collectSnapTargets(d, 's1', 0, [])).x.map((l) => l.value);
		expect(x[0]).toBeCloseTo(275, 9);
		expect(x[2]).toBeCloseTo(325, 9);
	});

	it('excludes the selection, its descendants and its ancestors, hidden, hidden-layer and inactive nodes; keeps locked nodes and guide layers', () => {
		const d = doc([
			scene('s1', [
				layer('l1', [
					group('g', [rect('child', { x: 10 }), group('inner', [rect('deep', { x: 20 })])]),
					rect('hidden', {}, { visible: false }),
					rect('clipped', {}, { clip: { startMs: 1000, durationMs: 500 } }),
					rect('locked', {}, { locked: true }),
					group('outer', [rect('sibling', { x: 30 }), rect('picked', { x: 40 })])
				]),
				layer('off', [rect('on-hidden-layer')], { visible: false }),
				layer('guides', [rect('guide-node')], { role: 'guide' }),
				layer('locked-layer', [rect('on-locked-layer')], { locked: true })
			])
		]);
		const at0 = sources(collectSnapTargets(d, 's1', 0, ['inner', 'picked']));
		// `inner` selected: `deep` (descendant) and `g` (ancestor) are out, `child` stays; `picked` selected: `outer` (ancestor) out.
		expect(at0).toEqual(['canvas', 'child', 'locked', 'sibling', 'guide-node', 'on-locked-layer']);
		// Inside its clip window the clipped node is a target.
		expect(sources(collectSnapTargets(d, 's1', 1200, ['inner', 'picked']))).toContain('clipped');
		// Nothing selected: every drawn node.
		expect(sources(collectSnapTargets(d, 's1', 0, []))).toEqual(['canvas', 'g', 'child', 'inner', 'deep', 'locked', 'outer', 'sibling', 'picked', 'guide-node', 'on-locked-layer']);
	});

	it('skips nodes without a box (empty groups) or with an empty one', () => {
		const d = single([group('empty', []), rect('zero', {}, { width: 0, height: 0 }), rect('line', { x: 50 }, { width: 0, height: 80 })]);
		expect(sources(collectSnapTargets(d, 's1', 0, []))).toEqual(['canvas', 'line']);
	});
});

describe('snapMove', () => {
	// Moving box 100 x 50 at (100, 100); target box b at (400, 300) 100 x 50.
	const targets = nodesOnly(collectSnapTargets(single([rect('m', { x: 100, y: 100 }), rect('b', { x: 400, y: 300 })]), 's1', 0, ['m']));
	const box = { x: 100, y: 100, width: 100, height: 50 };

	it('snaps each axis independently to the nearest line within the threshold, landing exactly', () => {
		// Right edge 200 + 196 = 396 → b.left 400 (x); top 100 + 197 = 297 → b.top 300 (y).
		const r = snapMove(targets, box, { x: 196, y: 197 }, { threshold: 6 });
		expect(r.delta).toEqual({ x: 200, y: 200 });
		// Only x in range: y is untouched.
		expect(snapMove(targets, box, { x: 196, y: 150 }, { threshold: 6 }).delta).toEqual({ x: 200, y: 150 });
		// Out of range on both.
		expect(snapMove(targets, box, { x: 190, y: 150 }, { threshold: 6 }).delta).toEqual({ x: 190, y: 150 });
	});

	it('reports a guide per matched line spanning the target and the moved box', () => {
		const r = snapMove(targets, box, { x: 196, y: 140 }, { threshold: 6 });
		// Moved box: right edge on 400 → x 300..400, y 240..290; b spans y 300..350.
		expect(r.guides).toEqual([{ axis: 'x', position: 400, from: 240, to: 350 }]);
		// A line already exactly aligned (bottom 300 on b.top) gets a guide too.
		expect(snapMove(targets, box, { x: 196, y: 150 }, { threshold: 6 }).guides).toContainEqual({ axis: 'y', position: 300, from: 300, to: 500 });
		expect(r.spacing).toEqual([]);
	});

	it('ties: the smaller distance wins, then edges over centres, then the lower line', () => {
		const lines = (values: [number, 'start' | 'centre' | 'end'][]): SnapTargets => ({
			x: values.map(([value, feature]) => ({ axis: 'x' as const, value, feature, source: 't', from: 0, to: 10 })),
			y: [],
			boxes: []
		});
		const b = { x: 0, y: 500, width: 100, height: 10 };
		// Left edge 10: target at 13 (3 away) beats one at 6 (4 away).
		expect(snapMove(lines([[6, 'start'], [13, 'start']]), b, { x: 10, y: 0 }, { threshold: 6 }).delta.x).toBe(13);
		// Left edge at 10 and centre at 60, both 4 from a line: edge-to-edge (14) beats centre-to-centre (64).
		expect(snapMove(lines([[64, 'centre'], [14, 'start']]), b, { x: 10, y: 0 }, { threshold: 6 }).delta.x).toBe(14);
		// Same distance and kind on both sides: the lower line (left edge to 6, not 14).
		expect(snapMove(lines([[14, 'end'], [6, 'start']]), b, { x: 10, y: 0 }, { threshold: 6 }).delta.x).toBe(6);
		// A target centre vs a target edge at the same distance: the edge.
		expect(snapMove(lines([[6, 'centre'], [14, 'end']]), b, { x: 10, y: 0 }, { threshold: 6 }).delta.x).toBe(14);
	});

	it('a locked axis (Shift) never snaps and stays exactly as given', () => {
		const r = snapMove(targets, box, { x: 196, y: 0 }, { threshold: 6, lockedAxis: 'y' });
		expect(r.delta).toEqual({ x: 200, y: 0 });
		const near = snapMove(targets, { x: 100, y: 297, width: 100, height: 50 }, { x: 0, y: 0 }, { threshold: 6, lockedAxis: 'y' });
		expect(near.delta.y).toBe(0);
		expect(near.guides.every((g) => g.axis === 'x')).toBe(true);
	});
});

describe('smartSnap (RF-04: smart guides)', () => {
	const targets = nodesOnly(collectSnapTargets(single([rect('b', { x: 400, y: 300 })]), 's1', 0, []));
	const box = { x: 100, y: 100, width: 100, height: 50 };

	it('the threshold is 6 screen px at the view scale (0.5 → 12, 1 → 6, 2 → 3 scene px)', () => {
		expect(SNAP_THRESHOLD_PX).toBe(6);
		expect([snapThreshold(0.5), snapThreshold(1), snapThreshold(2), snapThreshold(0)]).toEqual([12, 6, 3, 6]);
		// Right edge 10 scene px short of b.left: snaps at 0.5 only.
		expect(smartSnap(targets, moveProposal(box, { x: 190, y: 0 }), 0.5).delta.x).toBe(200);
		expect(smartSnap(targets, moveProposal(box, { x: 190, y: 0 }), 1).delta.x).toBe(190);
		// 5 px short: snaps at 1, not at 2.
		expect(smartSnap(targets, moveProposal(box, { x: 195, y: 0 }), 1).delta.x).toBe(200);
		expect(smartSnap(targets, moveProposal(box, { x: 195, y: 0 }), 2).delta.x).toBe(195);
		// 3 px short: snaps at 2 too.
		expect(smartSnap(targets, moveProposal(box, { x: 197, y: 0 }), 2).delta.x).toBe(200);
	});

	it('Shift: the axis the lock zeroed stays exactly 0, the free one snaps', () => {
		const shifted = { x: 100, y: 297, width: 100, height: 50 };
		const r = smartSnap(targets, moveProposal(shifted, { x: 196, y: 0 }, { shift: true }), 1);
		expect(r.delta).toEqual({ x: 200, y: 0 });
		const v = smartSnap(targets, moveProposal({ x: 297, y: 100, width: 100, height: 50 }, { x: 0, y: 197 }, { shift: true }), 1);
		expect(v.delta).toEqual({ x: 0, y: 200 });
	});

	it('Ctrl/Cmd turns snapping off for that move', () => {
		const r = smartSnap(targets, moveProposal(box, { x: 196, y: 197 }, { ctrl: true }), 1);
		expect(r).toEqual({ delta: { x: 196, y: 197 }, guides: [], spacing: [] });
		const resize: SnapProposal = { kind: 'resize', handle: 'se', ids: ['m'], box: orientedBox([...IDENTITY], box), delta: { x: 196, y: 147 }, modifiers: { ctrl: true } };
		expect(smartSnap(targets, resize, 1).delta).toEqual({ x: 196, y: 147 });
		expect(smartSnap(targets, { ...resize, modifiers: {} }, 1).delta).toEqual({ x: 200, y: 150 });
	});

	it('createSnapHook returns the snapped delta and reports the result', () => {
		const seen: SnapResult[] = [];
		const hook = createSnapHook(targets, 1, (r) => seen.push(r));
		const out = hook(moveProposal(box, { x: 196, y: 0 }));
		expect(out.delta).toEqual({ x: 200, y: 0 });
		expect(out.kind).toBe('move');
		expect(seen).toHaveLength(1);
		expect(seen[0]!.guides[0]).toMatchObject({ axis: 'x', position: 400 });
	});
});

describe('equal spacing', () => {
	// Row of 100 x 50 boxes on y 100..150: a at x 0..100, b at x 200..300 (gap 100).
	const row = (extra: Node[] = []) => nodesOnly(collectSnapTargets(single([rect('a', { x: 0, y: 100 }), rect('b', { x: 200, y: 100 }), ...extra]), 's1', 0, []));

	it('after a pair: the gap to the neighbour equals the gap between the pair', () => {
		// Moving 100 x 50 box starting at x 397 (gap 97 to b): snaps to 400 (and y 103 to a.top 100).
		const r = snapMove(row(), { x: 397, y: 100, width: 100, height: 50 }, { x: 0, y: 3 }, { threshold: 6 });
		expect(r.delta).toEqual({ x: 3, y: 0 });
		expect(r.spacing).toEqual([
			{
				axis: 'x',
				gap: 100,
				segments: [
					{ from: 100, to: 200, at: 125 },
					{ from: 300, to: 400, at: 125 }
				]
			}
		]);
	});

	it('before a pair (symmetric)', () => {
		// a at 500..600, b at 700..800 (gap 100): a box ending at 402 snaps to end at 400.
		const t = nodesOnly(collectSnapTargets(single([rect('a', { x: 500, y: 100 }), rect('b', { x: 700, y: 100 })]), 's1', 0, []));
		const r = snapMove(t, { x: 302, y: 100, width: 100, height: 50 }, { x: 0, y: 0 }, { threshold: 6 });
		expect(r.delta.x).toBe(-2);
		expect(r.spacing[0]!.segments.map((s) => [s.from, s.to])).toEqual([
			[400, 500],
			[600, 700]
		]);
	});

	it('between two neighbours: centred in the free space', () => {
		// a 0..100, b 200..300 leave 100 px; a 40 px box at 128 centres at 130 (gaps 30 and 30).
		const r = snapMove(row(), { x: 128, y: 110, width: 40, height: 20 }, { x: 0, y: 0 }, { threshold: 6 });
		expect(r.delta.x).toBe(2);
		expect(r.spacing[0]).toMatchObject({ axis: 'x', gap: 30 });
		expect(r.spacing[0]!.segments.map((s) => [s.from, s.to])).toEqual([
			[100, 130],
			[170, 200]
		]);
	});

	it('works vertically', () => {
		const t = nodesOnly(collectSnapTargets(single([rect('a', { x: 100, y: 0 }), rect('b', { x: 100, y: 100 })]), 's1', 0, []));
		// a 0..50, b 100..150 (gap 50): a box at y 196 snaps to 200.
		const r = snapMove(t, { x: 120, y: 196, width: 30, height: 50 }, { x: 0, y: 0 }, { threshold: 6 });
		expect(r.delta.y).toBe(4);
		expect(r.spacing[0]).toMatchObject({ axis: 'y', gap: 50 });
	});

	it('neighbours must overlap the moving box on the other axis', () => {
		const r = snapMove(row(), { x: 397, y: 151, width: 100, height: 50 }, { x: 0, y: 0 }, { threshold: 6 });
		expect(r.delta.x).toBe(0);
		expect(r.spacing).toEqual([]);
	});

	it('an alignment closer than (or as close as) the spacing wins', () => {
		// A third box whose left edge is 1 px from the moving box's left edge (spacing needs 3).
		const t = row([rect('c', { x: 398, y: 400 })]);
		const r = snapMove(t, { x: 397, y: 100, width: 100, height: 50 }, { x: 0, y: 0 }, { threshold: 6 });
		expect(r.delta.x).toBe(1);
		expect(r.spacing).toEqual([]);
		expect(r.guides.find((g) => g.axis === 'x')).toMatchObject({ position: 398 });
	});

	it('an alignment that lands the box exactly at equal spacing still reports the hint', () => {
		// Canvas 1280 wide: a at x 400..500, b at x 780..880. A 100 px box at 588 is 2 from centring (590, gaps 90 / 90)
		// and its centre 638 is 2 from the canvas centre 640: the alignment wins the tie, and the box is at equal spacing.
		const t = collectSnapTargets(single([rect('a', { x: 400, y: 300 }, { height: 100 }), rect('b', { x: 780, y: 300 }, { height: 100 })]), 's1', 0, []);
		const r = snapMove(t, { x: 588, y: 300, width: 100, height: 100 }, { x: 0, y: 0 }, { threshold: 6 });
		expect(r.delta.x).toBe(2);
		expect(r.guides).toContainEqual(expect.objectContaining({ axis: 'x', position: 640 }));
		expect(r.spacing).toEqual([
			{
				axis: 'x',
				gap: 90,
				segments: [
					{ from: 500, to: 590, at: 350 },
					{ from: 690, to: 780, at: 350 }
				]
			}
		]);
	});
});

describe('snapResize', () => {
	const targets = nodesOnly(collectSnapTargets(single([rect('b', { x: 400, y: 300 })]), 's1', 0, []));
	const aligned = orientedBox([...IDENTITY], { x: 100, y: 100, width: 100, height: 50 });

	it('only the edges the handle moves snap', () => {
		// e: right edge 200 + 197 = 397 → 400; the y delta is not snapped (no y edge moves).
		expect(snapResize(targets, aligned, 'e', { x: 197, y: 197 }, {}, 6).delta).toEqual({ x: 200, y: 197 });
		// w: the left edge moves; the right edge near 400 does not snap.
		expect(snapResize(targets, aligned, 'w', { x: 197, y: 0 }, {}, 6).delta).toEqual({ x: 197, y: 0 });
		// se snaps both, s only y.
		expect(snapResize(targets, aligned, 'se', { x: 197, y: 148 }, {}, 6).delta).toEqual({ x: 200, y: 150 });
		expect(snapResize(targets, aligned, 's', { x: 197, y: 148 }, {}, 6).delta).toEqual({ x: 197, y: 150 });
		const r = snapResize(targets, aligned, 'e', { x: 197, y: 0 }, {}, 6);
		expect(r.guides).toEqual([{ axis: 'x', position: 400, from: 100, to: 350 }]);
	});

	it('Alt moves both edges symmetrically, and either may snap', () => {
		// Box x 100..200, centre 150. Alt e by d: right 200 + d, left 100 - d. A target at 45: left reaches it at d = 55.
		const t = nodesOnly(collectSnapTargets(single([rect('b', { x: -55, y: 300 })]), 's1', 0, []));
		expect(snapResize(t, aligned, 'e', { x: 52, y: 0 }, { alt: true }, 6).delta.x).toBe(55);
		// Without Alt the left edge does not move, so nothing snaps.
		expect(snapResize(t, aligned, 'e', { x: 52, y: 0 }, {}, 6).delta.x).toBe(52);
	});

	it('Shift on a corner snaps one axis (the closer) and lets the ratio drive the other', () => {
		// se by (198, 1): fx 2.98 dominates, so the bottom goes to 150 + 1.98 * 50 = 249 (not 151).
		// Right 398 is 2 from 400: x snaps to factor 3, height 50 → 150, so dy = 100.
		const r = snapResize(targets, aligned, 'se', { x: 198, y: 1 }, { shift: true }, 6);
		expect(r.delta.x).toBeCloseTo(200, 9);
		expect(r.delta.y).toBeCloseTo(100, 9);
		// y closer: bottom 150 + 199 = 349 → 350, factor 5 (50 → 250), width 500 → dx 400.
		const ry = snapResize(targets, aligned, 'se', { x: 195, y: 199 }, { shift: true }, 6);
		expect(ry.delta.y).toBeCloseTo(200, 9);
		expect(ry.delta.x).toBeCloseTo(400, 9);
	});

	it('Shift on a corner matches the edges where the ratio puts them, not the raw pointer', () => {
		// (198, 196): fx 2.98, fy 4.92, so fy drives: the right edge goes to 100 + 4.92 * 100 = 592, far from 400.
		// The bottom 346 is 4 from b.bottom 350: y snaps (factor 5), x follows (dx 400).
		const r = snapResize(targets, aligned, 'se', { x: 198, y: 196 }, { shift: true }, 6);
		expect(r.delta.y).toBeCloseTo(200, 9);
		expect(r.delta.x).toBeCloseTo(400, 9);
		// A line 1 px from the raw pointer y, while the ratio puts the bottom at 250: no snap, no guide.
		const line: SnapTargets = { x: [], y: [{ axis: 'y', value: 152, feature: 'start', source: 't', from: 800, to: 900 }], boxes: [] };
		const none = snapResize(line, aligned, 'se', { x: 100, y: 1 }, { shift: true }, 6);
		expect(none.delta).toEqual({ x: 100, y: 1 });
		expect(none.guides).toEqual([]);
	});

	it('lockHeight (autoHeight text): the local y edge never snaps and Shift keeps no ratio', () => {
		// Bottom 150 + 148 = 298, 2 from b.top 300: not snapped; the right edge still snaps.
		const r = snapResize(targets, aligned, 'se', { x: 197, y: 148 }, {}, 6, { lockHeight: true });
		expect(r.delta).toEqual({ x: 200, y: 148 });
		expect(r.guides.every((g) => g.axis === 'x')).toBe(true);
		expect(snapResize(targets, aligned, 's', { x: 0, y: 148 }, {}, 6, { lockHeight: true })).toEqual({ delta: { x: 0, y: 148 }, guides: [], spacing: [] });
		// Shift: no ratio, x snaps on its own and y stays as given.
		expect(snapResize(targets, aligned, 'se', { x: 197, y: 148 }, { shift: true }, 6, { lockHeight: true }).delta).toEqual({ x: 200, y: 148 });
	});

	it('rotated or skewed boxes do not snap; a 90 degree rotation maps the axes', () => {
		const c = Math.SQRT1_2;
		const turned = orientedBox([c, c, -c, c, 300, 0], { x: 0, y: 0, width: 100, height: 50 });
		expect(snapResize(targets, turned, 'e', { x: 97, y: 297 }, {}, 6).delta).toEqual({ x: 97, y: 297 });
		const skewed = orientedBox([1, 0, 0.3, 1, 0, 0], { x: 0, y: 0, width: 100, height: 50 });
		expect(snapResize(targets, skewed, 'e', { x: 297, y: 0 }, {}, 6).delta).toEqual({ x: 297, y: 0 });
		// Rotated 90 degrees clockwise: local x runs down the scene. The local e edge is the scene bottom.
		const quarter = orientedBox([0, 1, -1, 0, 200, 100], { x: 0, y: 0, width: 100, height: 50 });
		// Bottom edge at y 200; target b.top at 300: a y delta of 97 snaps to 100; x is not snapped.
		expect(snapResize(targets, quarter, 'e', { x: 3, y: 97 }, {}, 6).delta).toEqual({ x: 3, y: 100 });
	});
});

type Expect = Partial<Record<'x' | 'y' | 'width' | 'height' | 'scaleX' | 'scaleY', number>>;

/** Run computeTransform with the built-in smart guides and apply the edits (untidied). */
function snapped(d: CFDocument, ids: string[], handle: TransformHandle, from: [number, number], to: [number, number], modifiers: Modifiers = {}, scale = 1): CFDocument {
	const targets = collectSnapTargets(d, 's1', 0, ids);
	const result = computeTransform({
		doc: d,
		sceneId: 's1',
		localMs: 0,
		ids,
		handle,
		start: { x: from[0], y: from[1] },
		current: { x: to[0], y: to[1] },
		modifiers,
		snap: createSnapHook(targets, scale)
	});
	const store = createStore(d);
	store.transact('edit', (draft) => applyTransformEdits(draft as CFDocument, d, result.edits, 0));
	return store.get();
}

function values(d: CFDocument, id: string): Expect {
	const node = findNode(d, id)!.node as Node & { width?: number; height?: number };
	return { x: node.transform.x as number, y: node.transform.y as number, scaleX: node.transform.scaleX as number, scaleY: node.transform.scaleY as number, width: node.width, height: node.height };
}

function expectClose(actual: Expect, expected: Expect): void {
	for (const [key, value] of Object.entries(expected)) expect(actual[key as keyof Expect], key).toBeCloseTo(value, 9);
}

describe('computeTransform with smart guides: the snapped edge lands exactly on the target', () => {
	const scene2 = () => single([rect('r', { x: 100, y: 100 }), rect('t', { x: 403.37, y: 300.21 })]);

	it('move', () => {
		const d = snapped(scene2(), ['r'], 'move', [150, 125], [450, 322]);
		// x delta 300 → left edge 400, 3.37 from t.left: lands on 403.37 (y likewise on 300.21).
		expectClose(values(d, 'r'), { x: 403.37, y: 300.21 });
	});

	it('move with Shift keeps the locked axis exactly', () => {
		const d = snapped(scene2(), ['r'], 'move', [150, 125], [451, 127], { shift: true });
		expect(values(d, 'r').y).toBe(100);
		expectClose(values(d, 'r'), { x: 403.37 });
	});

	it('resize: one node, its right and bottom edges', () => {
		const d = snapped(scene2(), ['r'], 'se', [200, 150], [401, 298]);
		const v = values(d, 'r');
		expect(v.x! + v.width!).toBeCloseTo(403.37, 9);
		expect(v.y! + v.height!).toBeCloseTo(300.21, 9);
	});

	it('resize with Alt: the far edge lands on the target', () => {
		const d0 = single([rect('r', { x: 100, y: 100 }), rect('t', { x: 160.5, y: 400 })]);
		// Alt e by -38: right 162, left 138. Right edge 1.5 from 160.5 → d = -39.5.
		const d = snapped(d0, ['r'], 'e', [200, 125], [162, 125], { alt: true });
		const v = values(d, 'r');
		expect(v.x! + v.width!).toBeCloseTo(160.5, 9);
		expect(v.x!).toBeCloseTo(139.5, 9);
	});

	it('resize with Shift: the closer axis lands exactly and the ratio holds', () => {
		// Delta (202, 50): fx 3.02 dominates, so the right edge (402) is 1.37 from t.left and snaps.
		const d = snapped(scene2(), ['r'], 'se', [200, 150], [402, 200], { shift: true });
		const v = values(d, 'r');
		expect(v.x! + v.width!).toBeCloseTo(403.37, 9);
		expect(v.width! / v.height!).toBeCloseTo(2, 9);
	});

	it('resize of a node rotated 90 degrees: its local width runs along the scene y', () => {
		// 100 x 50 rotated 90 about its centre (200, 200): scene box x 175..225, y 150..250. Local e is the scene bottom.
		const d0 = single([rect('r', { x: 200, y: 200, rotation: 90, anchorX: 0.5, anchorY: 0.5 }), rect('t', { x: 600, y: 303.37 })]);
		const before = values(d0, 'r');
		expect(before.width).toBe(100);
		const d = snapped(d0, ['r'], 'e', [200, 250], [200, 300]);
		const placedBottom = (() => {
			const v = values(d, 'r');
			// Anchor at the centre: bottom = y + width / 2 (rotated 90).
			return v.y! + v.width! / 2;
		})();
		expect(placedBottom).toBeCloseTo(303.37, 9);
	});

	it('resize of a multi-selection box', () => {
		const d0 = single([rect('a', { x: 100, y: 100 }), rect('b', { x: 250, y: 100 }), rect('t', { x: 452.25, y: 400 })]);
		// Selection box x 100..350; drag e from 350 to 448 → right edge 452.25.
		const d = snapped(d0, ['a', 'b'], 'e', [350, 125], [448, 125]);
		const b = values(d, 'b');
		expect(b.x! + b.width!).toBeCloseTo(452.25, 9);
		expect(values(d, 'a').x).toBeCloseTo(100, 9);
	});

	it('a node rotated 45 degrees is not snapped on resize, but still snaps on move', () => {
		const d0 = single([rect('r', { x: 200, y: 200, rotation: 45, anchorX: 0.5, anchorY: 0.5 }), rect('t', { x: 600, y: 600 })]);
		const resized = snapped(d0, ['r'], 'e', [235.36, 235.36], [237, 237]);
		const plain = computeTransform({ doc: d0, sceneId: 's1', localMs: 0, ids: ['r'], handle: 'e', start: { x: 235.36, y: 235.36 }, current: { x: 237, y: 237 } });
		const store = createStore(d0);
		store.transact('edit', (draft) => applyTransformEdits(draft as CFDocument, d0, plain.edits, 0));
		expect(values(resized, 'r')).toEqual(values(store.get(), 'r'));
	});

	it('Ctrl on a corner resize does not snap', () => {
		const d = snapped(scene2(), ['r'], 'se', [200, 150], [401, 298], { ctrl: true });
		expectClose(values(d, 'r'), { width: 301, height: 198 });
	});

	describe('Shift corner resize: the ratio-driven edge is what snaps', () => {
		it('a line near the raw pointer y does not block a mostly sideways drag', () => {
			// n's bottom is at 150, like r's: the pointer y stays near it, but the ratio moves r's bottom away.
			const d0 = single([rect('r', { x: 100, y: 100 }), rect('n', { x: 400, y: 100 })]);
			expectClose(values(snapped(d0, ['r'], 'se', [200, 150], [260, 151], { shift: true }), 'r'), { width: 160, height: 80 });
			expectClose(values(snapped(d0, ['r'], 'se', [200, 150], [300, 151], { shift: true }), 'r'), { width: 200, height: 100 });
		});

		it('a target 1 px from the raw pointer y does not collapse the box', () => {
			const d0 = single([rect('r', { x: 100, y: 100 }), rect('t', { x: 800, y: 153 }, { height: 10 })]);
			expectClose(values(snapped(d0, ['r'], 'se', [200, 150], [300, 152], { shift: true }), 'r'), { width: 200, height: 100 });
			const d1 = single([rect('r', { x: 100, y: 100 }), rect('t', { x: 900, y: 152 }, { height: 10 })]);
			expectClose(values(snapped(d1, ['r'], 'se', [200, 150], [300, 150], { shift: true }), 'r'), { width: 200, height: 100 });
		});
	});

	describe('autoHeight text (its height follows the layout)', () => {
		const measurer = createFixedMeasurer();
		const d0 = () => single([text('t', { x: 100, y: 100 }), rect('b', { x: 600, y: 151 })]);
		const run = (handle: TransformHandle, to: [number, number], modifiers: Modifiers) => {
			const d = d0();
			const bottom = 100 + textBoxHeight(findNode(d, 't')!.node as ReturnType<typeof text>, measurer);
			expect(151 - (bottom + 1)).toBeGreaterThan(0);
			expect(151 - (bottom + 1)).toBeLessThanOrEqual(6);
			const seen: SnapResult[] = [];
			const result = computeTransform({
				doc: d,
				sceneId: 's1',
				localMs: 0,
				ids: ['t'],
				handle,
				start: { x: 300, y: bottom },
				current: { x: 300 + to[0], y: bottom + to[1] },
				modifiers,
				measurer,
				snap: createSnapHook(collectSnapTargets(d, 's1', 0, ['t'], { measurer }), 1, (r) => seen.push(r))
			});
			return { result, guides: seen.flatMap((r) => r.guides) };
		};

		it('Shift on a corner: a y match does not change the width', () => {
			const { result, guides } = run('se', [0, 1], { shift: true });
			expect(result.edits.every((e) => e.width === undefined)).toBe(true);
			expect(result.delta.x).toBe(0);
			expect(guides.filter((g) => g.axis === 'y')).toEqual([]);
		});

		it('the s handle (and se without Shift) draws no y guide the height cannot reach', () => {
			for (const handle of ['s', 'se'] as const) {
				const { result, guides } = run(handle, [0, 1], {});
				expect(result.delta).toEqual({ x: 0, y: 1 });
				expect(guides.filter((g) => g.axis === 'y')).toEqual([]);
			}
		});
	});

	describe('a locked member of the selection stays put and does not drive the snap', () => {
		it('move: the unlocked member moves by the pointer when only the locked one is near a line', () => {
			// L locked at x 0..100 (on the canvas left line), U at 300..400. A +2 move must not snap back to 0.
			const d0 = single([rect('L', { x: 0, y: 200 }, { locked: true }), rect('U', { x: 300, y: 200 })]);
			for (const dx of [2, 5, -2]) expect(values(snapped(d0, ['L', 'U'], 'move', [350, 225], [350 + dx, 225]), 'U').x).toBe(300 + dx);
		});

		it("move: a target near the locked member's edge does not pull the unlocked one", () => {
			const d0 = single([rect('L', { x: 100, y: 100 }, { locked: true }), rect('B', { x: 300, y: 100 }), rect('T', { x: 108, y: 600 })]);
			const targets = collectSnapTargets(d0, 's1', 0, ['L', 'B']);
			const seen: SnapResult[] = [];
			const result = computeTransform({ doc: d0, sceneId: 's1', localMs: 0, ids: ['L', 'B'], handle: 'move', start: { x: 350, y: 125 }, current: { x: 355, y: 125 }, snap: createSnapHook(targets, 1, (r) => seen.push(r)) });
			expect(result.delta).toEqual({ x: 5, y: 0 });
			expect(seen.flatMap((r) => r.guides).some((g) => g.axis === 'x' && g.position === 108)).toBe(false);
		});

		it('the locked member stays a target, and the unlocked one snaps to it', () => {
			const d0 = single([rect('L', { x: 0, y: 200 }, { locked: true }), rect('U', { x: 300, y: 400 })]);
			expect(sources(collectSnapTargets(d0, 's1', 0, ['L', 'U']))).toContain('L');
			// U's left edge 300 - 197 = 103 is 3 from L's right edge 100.
			expect(values(snapped(d0, ['L', 'U'], 'move', [350, 425], [153, 425]), 'U').x).toBe(100);
		});

		it('resize: a selection with a locked member does not snap', () => {
			const d0 = single([rect('L', { x: 0, y: 200 }, { locked: true }), rect('U', { x: 300, y: 200 }), rect('t', { x: 500, y: 500 })]);
			// Selection box x 0..400; e to 497 (3 from t.left 500): U's right edge follows the pointer to 497.
			const u = values(snapped(d0, ['L', 'U'], 'e', [400, 225], [497, 225]), 'U');
			expect(u.x! + u.width!).toBeCloseTo(497, 9);
		});
	});

	it('keyframed position at a fractional playhead time: the edge sampled there lands on the target', () => {
		const localMs = 1033.333;
		const d0 = single([rect('m', { x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 2000, value: 1000 }] }, y: 300 }), rect('t', { x: 700, y: 500 })]);
		const startX = sampleNumber((findNode(d0, 'm')!.node.transform.x), localMs);
		// Left edge 2 px short of t.left 700.
		const dx = 700 - startX - 2;
		const targets = collectSnapTargets(d0, 's1', localMs, ['m']);
		const result = computeTransform({ doc: d0, sceneId: 's1', localMs, ids: ['m'], handle: 'move', start: { x: 50, y: 325 }, current: { x: 50 + dx, y: 325 }, snap: createSnapHook(targets, 1) });
		for (const tidy of [false, true]) {
			const store = createStore(d0);
			store.transact('edit', (draft) => applyTransformEdits(draft as CFDocument, d0, result.edits, localMs, { tidy }));
			const x = sampleNumber(findNode(store.get(), 'm')!.node.transform.x, localMs);
			if (tidy) expect(Math.abs(x - 700)).toBeLessThan(0.01);
			else expect(x).toBeCloseTo(700, 9);
		}
	});
});
