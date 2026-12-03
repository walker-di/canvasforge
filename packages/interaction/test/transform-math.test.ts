import { createFixedMeasurer, createStore, findNode, sampleNumber, textBoxHeight, type CFDocument, type Node } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import {
	applyTransformEdits,
	computeTransform,
	normalizeDeg,
	selectionBox,
	snapRotation,
	topLevelSelection,
	transformKind,
	upsertAnimatable,
	type Modifiers,
	type NodeEdit,
	type SnapHook,
	type TransformHandle
} from '../src/index.js';
import { ellipse, group, path, rect, single, text } from './helpers.js';

type Expected = Record<string, Partial<Record<'x' | 'y' | 'scaleX' | 'scaleY' | 'rotation' | 'skewX' | 'skewY' | 'width' | 'height', number>>>;

function run(
	doc: CFDocument,
	ids: string[],
	handle: TransformHandle,
	start: [number, number],
	current: [number, number],
	modifiers: Modifiers = {},
	extra: { snap?: SnapHook; localMs?: number } = {}
): { kind: string; edits: readonly NodeEdit[]; angle: number } {
	return computeTransform({
		doc,
		sceneId: 's1',
		localMs: extra.localMs ?? 0,
		ids,
		handle,
		start: { x: start[0], y: start[1] },
		current: { x: current[0], y: current[1] },
		modifiers,
		snap: extra.snap
	});
}

/** Resulting static values of the edited nodes after applying the edits. */
function after(doc: CFDocument, edits: readonly NodeEdit[], localMs = 0): CFDocument {
	const store = createStore(doc);
	store.transact('edit', (draft) => applyTransformEdits(draft as CFDocument, doc, edits, localMs));
	return store.get();
}

function expectValues(doc: CFDocument, expected: Expected): void {
	for (const [id, values] of Object.entries(expected)) {
		const node = findNode(doc, id)!.node as Node & { width?: number; height?: number };
		for (const [key, value] of Object.entries(values)) {
			const actual = key === 'width' || key === 'height' ? node[key] : sampleNumber(node.transform[key as 'x'], 0);
			expect(actual, `${id}.${key}`).toBeCloseTo(value, 9);
		}
	}
}

const base = () => single([rect('r', { x: 100, y: 100 })]);
const centred = () => single([rect('r', { x: 150, y: 125, anchorX: 0.5, anchorY: 0.5 })]);
const rotated90 = () => single([rect('r', { x: 200, y: 200, rotation: 90, anchorX: 0.5, anchorY: 0.5 })]);
const square = 'M0 0 L100 0 L100 50 L0 50 Z';

interface Case {
	name: string;
	doc: () => CFDocument;
	ids?: string[];
	handle: TransformHandle;
	from: [number, number];
	to: [number, number];
	mods?: Modifiers;
	kind: string;
	expected: Expected;
}

const cases: Case[] = [
	// move
	{ name: 'move by the pointer delta', doc: base, handle: 'move', from: [0, 0], to: [30, -20], kind: 'move', expected: { r: { x: 130, y: 80 } } },
	{ name: 'move with Shift keeps the dominant axis (x)', doc: base, handle: 'move', from: [0, 0], to: [30, -20], mods: { shift: true }, kind: 'move', expected: { r: { x: 130, y: 100 } } },
	{ name: 'move with Shift keeps the dominant axis (y)', doc: base, handle: 'move', from: [0, 0], to: [5, -20], mods: { shift: true }, kind: 'move', expected: { r: { x: 100, y: 80 } } },
	{
		name: 'move inside a group scaled x2 converts into parent space',
		doc: () => single([group('g', [rect('c', { x: 10, y: 10 })], { scaleX: 2, scaleY: 2 })]),
		ids: ['c'],
		handle: 'move',
		from: [0, 0],
		to: [30, -20],
		kind: 'move',
		expected: { c: { x: 25, y: 0 } }
	},
	{
		name: 'move inside a group rotated 90 degrees',
		doc: () => single([group('g', [rect('c', { x: 10, y: 10 })], { rotation: 90 })]),
		ids: ['c'],
		handle: 'move',
		from: [0, 0],
		to: [0, 30],
		kind: 'move',
		expected: { c: { x: 40, y: 10 } }
	},
	{
		name: 'move several nodes; a child of a selected group is not moved twice',
		doc: () => single([rect('a'), group('g', [rect('c', { x: 5 })])]),
		ids: ['a', 'g', 'c'],
		handle: 'move',
		from: [0, 0],
		to: [7, 3],
		kind: 'move',
		expected: { a: { x: 7, y: 3 }, g: { x: 7, y: 3 }, c: { x: 5, y: 0 } }
	},
	// resize, single node
	{ name: 'se corner grows the box, nw fixed', doc: base, handle: 'se', from: [200, 150], to: [220, 160], kind: 'resize', expected: { r: { x: 100, y: 100, width: 120, height: 60 } } },
	{ name: 'nw corner moves the origin, se fixed', doc: base, handle: 'nw', from: [100, 100], to: [120, 110], kind: 'resize', expected: { r: { x: 120, y: 110, width: 80, height: 40 } } },
	{ name: 'e edge with a centre anchor keeps the left edge', doc: centred, handle: 'e', from: [200, 125], to: [220, 130], kind: 'resize', expected: { r: { x: 160, y: 125, width: 120, height: 50 } } },
	{ name: 'n edge with a centre anchor keeps the bottom edge', doc: centred, handle: 'n', from: [150, 100], to: [150, 90], kind: 'resize', expected: { r: { x: 150, y: 120, width: 100, height: 60 } } },
	{ name: 'e edge of a node rotated 90 degrees follows its local x (world down)', doc: rotated90, handle: 'e', from: [200, 250], to: [200, 270], kind: 'resize', expected: { r: { x: 200, y: 210, width: 120, height: 50 } } },
	{ name: 'Shift on a corner keeps the aspect ratio (larger factor wins)', doc: base, handle: 'se', from: [200, 150], to: [250, 150], mods: { shift: true }, kind: 'resize', expected: { r: { x: 100, y: 100, width: 150, height: 75 } } },
	{ name: 'Shift on an edge does not lock the ratio', doc: base, handle: 'e', from: [200, 125], to: [250, 125], mods: { shift: true }, kind: 'resize', expected: { r: { width: 150, height: 50 } } },
	{ name: 'Alt resizes about the centre', doc: base, handle: 'e', from: [200, 125], to: [210, 125], mods: { alt: true }, kind: 'resize', expected: { r: { x: 90, y: 100, width: 120, height: 50 } } },
	{ name: 'Alt+Shift on a corner: centre fixed, ratio kept', doc: base, handle: 'se', from: [200, 150], to: [210, 150], mods: { alt: true, shift: true }, kind: 'resize', expected: { r: { x: 90, y: 95, width: 120, height: 60 } } },
	{ name: 'crossing the opposite edge clamps a sized node to 1 px', doc: base, handle: 'e', from: [200, 125], to: [50, 125], kind: 'resize', expected: { r: { x: 100, width: 1 } } },
	{ name: 'clamping with a centre anchor keeps the left edge', doc: centred, handle: 'e', from: [200, 125], to: [50, 125], kind: 'resize', expected: { r: { x: 100.5, width: 1 } } },
	{
		name: 'crossing the opposite edge flips a path (negative scale)',
		doc: () => single([path('p', square, { x: 100, y: 100 })]),
		ids: ['p'],
		handle: 'e',
		from: [200, 125],
		to: [50, 125],
		kind: 'resize',
		expected: { p: { x: 100, y: 100, scaleX: -0.5, scaleY: 1 } }
	},
	{
		name: 'path w edge with a centre anchor: right edge fixed through scale',
		doc: () => single([path('p', square, { x: 150, y: 125, anchorX: 0.5, anchorY: 0.5 })]),
		ids: ['p'],
		handle: 'w',
		from: [100, 125],
		to: [50, 125],
		kind: 'resize',
		expected: { p: { x: 125, y: 125, scaleX: 1.5, scaleY: 1 } }
	},
	{
		name: 'group se corner scales the group',
		doc: () => single([group('g', [rect('c')], { x: 100, y: 100 })]),
		ids: ['g'],
		handle: 'se',
		from: [200, 150],
		to: [300, 200],
		kind: 'resize',
		expected: { g: { x: 100, y: 100, scaleX: 2, scaleY: 2 }, c: { x: 0, y: 0, width: 100, height: 50 } }
	},
	// resize, several nodes
	{
		name: 'several nodes: e edge doubles the union box, centres scale from the left edge',
		doc: () => single([rect('a', { x: 0, y: 0 }), rect('b', { x: 200, y: 0 })]),
		ids: ['a', 'b'],
		handle: 'e',
		from: [300, 25],
		to: [600, 25],
		kind: 'resize',
		expected: { a: { x: 0, y: 0, width: 200, height: 50 }, b: { x: 400, y: 0, width: 200, height: 50 } }
	},
	{
		name: 'several nodes: a member rotated 90 degrees gets the factors swapped onto its axes',
		doc: () => single([rect('a', { x: 0, y: 0 }), rect('b', { x: 250, y: 0, rotation: 90, anchorX: 0.5, anchorY: 0.5 })]),
		ids: ['a', 'b'],
		handle: 's',
		from: [137.5, 50],
		to: [137.5, 100],
		kind: 'resize',
		// Union box y -50..50 (b spans 100 px vertically once rotated): height 100 -> 150 with the top fixed.
		// a's centre 25 -> 62.5 (height 75); b's centre 0 -> 25 and its local x (now vertical) gets the 1.5 factor.
		expected: { a: { x: 0, y: 25, width: 100, height: 75 }, b: { x: 250, y: 25, width: 150, height: 50 } }
	},
	// rotate
	{ name: 'rotate 90 degrees about the centre (centre anchor)', doc: centred, handle: 'rotate', from: [150, 25], to: [250, 125], kind: 'rotate', expected: { r: { x: 150, y: 125, rotation: 90 } } },
	{ name: 'rotate 90 degrees about the box centre moves a top-left anchor', doc: base, handle: 'rotate', from: [150, 25], to: [250, 125], kind: 'rotate', expected: { r: { x: 175, y: 75, rotation: 90 } } },
	{
		name: 'several nodes rotate 180 degrees about the union centre',
		doc: () => single([rect('a', { x: 0, y: 0 }), rect('b', { x: 200, y: 0 })]),
		ids: ['a', 'b'],
		handle: 'rotate',
		from: [300, 25],
		to: [0, 25.000000001],
		kind: 'rotate',
		expected: { a: { x: 300, y: 50, rotation: 180 }, b: { x: 100, y: 50, rotation: 180 } }
	},
	// skew
	{ name: 'Ctrl on the s edge skews x, top edge fixed', doc: base, handle: 's', from: [150, 150], to: [200, 150], mods: { ctrl: true }, kind: 'skew', expected: { r: { x: 100, y: 100, skewX: 45, width: 100, height: 50 } } },
	{ name: 'Ctrl on the e edge skews y, left edge fixed', doc: base, handle: 'e', from: [200, 125], to: [200, 225], mods: { ctrl: true }, kind: 'skew', expected: { r: { x: 100, y: 100, skewY: 45 } } },
	{ name: 'skew is clamped to 80 degrees', doc: base, handle: 'e', from: [200, 125], to: [100.5, 225], mods: { ctrl: true }, kind: 'skew', expected: { r: { skewY: 80 } } },
	{
		name: 'Ctrl on the n edge with a centre anchor keeps the bottom edge midpoint',
		doc: centred,
		handle: 'n',
		from: [150, 100],
		to: [125, 125],
		mods: { ctrl: true },
		kind: 'skew',
		// The pointer swings 45 degrees about the bottom midpoint (150, 150): skewX 45.
		expected: { r: { skewX: 45, x: 150 - 25 * Math.SQRT1_2, y: 150 - 25 * Math.SQRT1_2 } }
	}
];

describe('computeTransform (RF-04: scale, rotate with snapping, skew)', () => {
	it.each(cases)('$name', (c) => {
		const doc = c.doc();
		const result = run(doc, c.ids ?? ['r'], c.handle, c.from, c.to, c.mods);
		expect(result.kind).toBe(c.kind);
		expectValues(after(doc, result.edits), c.expected);
	});

	it('the n edge with Ctrl keeps the bottom midpoint fixed in scene space', () => {
		const doc = centred();
		const result = run(doc, ['r'], 'n', [150, 100], [125, 125], { ctrl: true });
		const next = after(doc, result.edits);
		const node = findNode(next, 'r')!.node;
		const t = node.transform;
		// Bottom-mid local (50, 50) relative to the pivot (50, 25) is (0, 25): column c, d of the skewed matrix.
		const skew = ((t.skewX as number) * Math.PI) / 180;
		const bottom = { x: (t.x as number) - Math.sin(-skew) * 25, y: (t.y as number) + Math.cos(-skew) * 25 };
		expect(bottom.x).toBeCloseTo(150, 9);
		expect(bottom.y).toBeCloseTo(150, 9);
	});

	it('rotation snaps magnetically to 15 degrees within 2 degrees, and hard to 45 with Shift', () => {
		const doc = centred();
		const at = (deg: number): [number, number] => [150 + 100 * Math.cos((deg * Math.PI) / 180), 125 + 100 * Math.sin((deg * Math.PI) / 180)];
		const rotation = (deg: number, mods: Modifiers = {}): number => run(doc, ['r'], 'rotate', at(0), at(deg), mods).angle;
		expect(rotation(14)).toBeCloseTo(15, 9);
		expect(rotation(16.5)).toBeCloseTo(15, 9);
		expect(rotation(12)).toBeCloseTo(12, 9);
		expect(rotation(30, { shift: true })).toBe(45);
		expect(rotation(20, { shift: true })).toBe(0);
		expect(rotation(-50, { shift: true })).toBe(-45);
		// Snapping applies to the resulting rotation of a single node.
		const tilted = single([rect('r', { x: 150, y: 125, anchorX: 0.5, anchorY: 0.5, rotation: 10 })]);
		const result = run(tilted, ['r'], 'rotate', at(0), at(4));
		expect(result.angle).toBeCloseTo(5, 9);
		expectValues(after(tilted, result.edits), { r: { rotation: 15 } });
	});

	it('locked nodes are never edited; a locked-only selection yields no edits', () => {
		const doc = single([rect('a'), rect('b', {}, { locked: true })]);
		expect(run(doc, ['a', 'b'], 'move', [0, 0], [5, 5]).edits.map((e) => e.id)).toEqual(['a']);
		expect(run(doc, ['b'], 'move', [0, 0], [5, 5]).edits).toEqual([]);
		expect(run(doc, ['zzz'], 'move', [0, 0], [5, 5]).edits).toEqual([]);
	});

	it('calls the snap hook for move and resize and uses its delta', () => {
		const seen: string[] = [];
		const snap: SnapHook = (p) => {
			seen.push(`${p.kind}:${p.handle}:${p.delta.x},${p.delta.y}:${p.box.bounds.x}`);
			return { ...p, delta: { x: 10, y: 0 } };
		};
		const doc = base();
		expectValues(after(doc, run(doc, ['r'], 'move', [0, 0], [12, 3], {}, { snap }).edits), { r: { x: 110, y: 100 } });
		expectValues(after(doc, run(doc, ['r'], 'se', [200, 150], [212, 153], {}, { snap }).edits), { r: { width: 110, height: 50 } });
		run(doc, ['r'], 'rotate', [150, 25], [250, 125], {}, { snap });
		expect(seen).toEqual(['move:move:12,3:100', 'resize:se:12,3:100']);
	});

	it('autoHeight text resizes its width only and keeps its top edge (height re-laid out)', () => {
		const measurer = createFixedMeasurer();
		const node = text('t', { x: 100, y: 100, anchorX: 0.5, anchorY: 0.5 });
		const doc = single([node]);
		const h0 = textBoxHeight(node, measurer);
		const result = computeTransform({
			doc,
			sceneId: 's1',
			localMs: 0,
			ids: ['t'],
			handle: 'se',
			start: { x: 0, y: 0 },
			current: { x: -100, y: 400 },
			measurer
		});
		const next = findNode(after(doc, result.edits), 't')!.node as typeof node;
		expect(next.width).toBe(100);
		expect(next.height).toBeUndefined();
		const h1 = textBoxHeight(next, measurer);
		expect(h1).toBeGreaterThan(h0);
		// Top edge: y - anchorY * height stays put; left edge too (x - 0.5 * width).
		expect((next.transform.y as number) - 0.5 * h1).toBeCloseTo(100 - 0.5 * h0, 9);
		expect((next.transform.x as number) - 0.5 * 100).toBeCloseTo(100 - 0.5 * 200, 9);
	});

	it('writes keyframes for animated fields at the scene-local time with the neighbouring easing', () => {
		const animated = single([
			rect('r', {
				x: { keyframes: [{ atMs: 0, value: 0, easing: 'ease_in' }, { atMs: 1000, value: 100 }] },
				rotation: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 30, easing: 'ease_out' }] }
			})
		]);
		const x500 = sampleNumber(findNode(animated, 'r')!.node.transform.x, 500);
		const result = run(animated, ['r'], 'move', [0, 0], [10, 5], {}, { localMs: 500 });
		const moved = findNode(after(animated, result.edits, 500), 'r')!.node;
		expect(moved.transform.x).toEqual({
			keyframes: [
				{ atMs: 0, value: 0, easing: 'ease_in' },
				{ atMs: 500, value: x500 + 10, easing: 'ease_in' },
				{ atMs: 1000, value: 100 }
			]
		});
		expect(moved.transform.y).toBe(5);
		// An existing keyframe at that time keeps its easing.
		const c = selectionBox(animated, 's1', 500, ['r'])!.center;
		const turn = run(animated, ['r'], 'rotate', [c.x, c.y - 100], [c.x + 100, c.y], {}, { localMs: 500 });
		const turned = findNode(after(animated, turn.edits, 500), 'r')!.node;
		const frames = (turned.transform.rotation as { keyframes: { atMs: number; value: number; easing?: unknown }[] }).keyframes;
		expect(frames).toHaveLength(2);
		expect(frames[1]!.atMs).toBe(500);
		expect(frames[1]!.easing).toBe('ease_out');
		expect(frames[1]!.value).toBeCloseTo(120, 9);
	});

	it('applying absolute edits frame after frame never accumulates, and a return to start restores identity', () => {
		const doc = base();
		const store = createStore(doc);
		const startNode = findNode(doc, 'r')!.node;
		const gesture = store.beginGesture('transform');
		for (const x of [10, 20, 30, 0]) {
			const result = run(doc, ['r'], 'move', [0, 0], [x, 0]);
			gesture.update((draft) => applyTransformEdits(draft as CFDocument, doc, result.edits, 0));
		}
		expect(findNode(store.get(), 'r')!.node.transform).toEqual(startNode.transform);
		expect(gesture.commit()).toBeNull();
	});
});

describe('computeTransform: review regressions', () => {
	const centreOf = (d: CFDocument, id: string) => selectionBox(d, 's1', 0, [id])!.center;
	const around = (c: { x: number; y: number }, deg: number): [number, number] => [
		c.x + 100 * Math.cos((deg * Math.PI) / 180),
		c.y + 100 * Math.sin((deg * Math.PI) / 180)
	];

	it('rotating under a mirrored parent snaps the stored rotation (Shift: 45, magnet: 15)', () => {
		const doc = single([group('g', [rect('a', { x: 100, y: 100, rotation: 10, anchorX: 0.5, anchorY: 0.5 })], { x: 400, scaleX: -1 })]);
		const c = centreOf(doc, 'a');
		const shifted = run(doc, ['a'], 'rotate', around(c, 0), around(c, 30), { shift: true });
		const stored = (d: CFDocument): number => sampleNumber(findNode(d, 'a')!.node.transform.rotation, 0);
		const r1 = stored(after(doc, shifted.edits));
		expect(Math.abs(r1 / 45 - Math.round(r1 / 45))).toBeCloseTo(0, 9);
		expect(r1).toBeCloseTo(0, 9);
		// The on-screen turn is clockwise (the mirror reverses the stored direction).
		expect(shifted.angle).toBeCloseTo(10, 9);
		// Magnetic: 10 - 24 = -14 is within 2 degrees of -15.
		const magnet = run(doc, ['a'], 'rotate', around(c, 0), around(c, 24));
		expect(stored(after(doc, magnet.edits))).toBeCloseTo(-15, 9);
		// The box centre stays put.
		const moved = centreOf(after(doc, magnet.edits), 'a');
		expect(moved.x).toBeCloseTo(c.x, 9);
		expect(moved.y).toBeCloseTo(c.y, 9);
	});

	it('rotating a node under a non-uniformly scaled parent keeps its box centre on the pivot', () => {
		const doc = single([group('g', [ellipse('e', { x: 150, y: 20 })], { x: 400, y: 300, rotation: -15, scaleX: 2, anchorX: 0.5, anchorY: 0.5 })]);
		const c = centreOf(doc, 'e');
		const result = run(doc, ['e'], 'rotate', around(c, 0), around(c, 90));
		const moved = centreOf(after(doc, result.edits), 'e');
		expect(moved.x).toBeCloseTo(c.x, 6);
		expect(moved.y).toBeCloseTo(c.y, 6);
	});

	it('several nodes under a non-uniform parent: every box centre rotates about the selection centre', () => {
		const doc = single([group('g', [rect('a', { x: 0, y: 0 }), rect('b', { x: 150, y: 80 })], { x: 100, y: 100, scaleX: 2 })]);
		const pivot = selectionBox(doc, 's1', 0, ['a', 'b'])!.center;
		const ca = centreOf(doc, 'a');
		const result = run(doc, ['a', 'b'], 'rotate', around(pivot, 0), around(pivot, 90));
		const moved = centreOf(after(doc, result.edits), 'a');
		// 90 degrees clockwise (y down): (dx, dy) -> (-dy, dx).
		expect(moved.x).toBeCloseTo(pivot.x - (ca.y - pivot.y), 6);
		expect(moved.y).toBeCloseTo(pivot.y + (ca.x - pivot.x), 6);
	});

	it('autoHeight text keeps its vertical centre on an Alt resize and in a multi-selection resize', () => {
		const measurer = createFixedMeasurer();
		const doc = single([text('t', { x: 10, y: 10 }), rect('r', { x: 400, y: 10 })]);
		const c0 = selectionBox(doc, 's1', 0, ['t'], { measurer })!.center;
		const alt = computeTransform({ doc, sceneId: 's1', localMs: 0, ids: ['t'], handle: 'e', start: { x: 210, y: 30 }, current: { x: 160, y: 30 }, modifiers: { alt: true }, measurer });
		const altDoc = after(doc, alt.edits);
		expect((findNode(altDoc, 't')!.node as { width: number }).width).toBe(100);
		const c1 = selectionBox(altDoc, 's1', 0, ['t'], { measurer })!.center;
		expect(textBoxHeight(findNode(altDoc, 't')!.node as ReturnType<typeof text>, measurer)).not.toBe(textBoxHeight(findNode(doc, 't')!.node as ReturnType<typeof text>, measurer));
		expect(c1.y).toBeCloseTo(c0.y, 9);
		expect(c1.x).toBeCloseTo(c0.x, 9);
		// Multi-selection: the e edge halves the union width; t's centre goes to its scaled target.
		const box = selectionBox(doc, 's1', 0, ['t', 'r'], { measurer })!;
		const right = box.bounds.x + box.bounds.width;
		const half = box.bounds.x + box.bounds.width / 2;
		const multi = computeTransform({ doc, sceneId: 's1', localMs: 0, ids: ['t', 'r'], handle: 'e', start: { x: right, y: 30 }, current: { x: half, y: 30 }, measurer });
		const c2 = selectionBox(after(doc, multi.edits), 's1', 0, ['t'], { measurer })!.center;
		expect(c2.y).toBeCloseTo(c0.y, 9);
		expect(c2.x).toBeCloseTo(box.bounds.x + (c0.x - box.bounds.x) / 2, 9);
	});

	it('Shift on a corner keeps the ratio when the pointer crosses only one opposite edge', () => {
		const doc = single([rect('r', { x: 0, y: 0 }, { width: 280, height: 280 })]);
		const sized = after(doc, run(doc, ['r'], 'se', [280, 280], [230, -50], { shift: true }).edits);
		const node = findNode(sized, 'r')!.node as { width: number; height: number };
		expect(node.width).toBeCloseTo(node.height, 9);
		const p = single([path('p', square, { x: 0, y: 0 })]);
		const flipped = findNode(after(p, run(p, ['p'], 'se', [100, 50], [90, -100], { shift: true }).edits), 'p')!.node.transform;
		// fy = (50 - 150) / 50 = -2 wins over fx = 0.9: both axes take -2.
		expect(sampleNumber(flipped.scaleX, 0)).toBeCloseTo(-2, 9);
		expect(sampleNumber(flipped.scaleY, 0)).toBeCloseTo(-2, 9);
	});

	it('does not crash on Ctrl+edge skew when the sole editable node is unbounded', () => {
		const doc = single([rect('locked', { x: 100, y: 100 }, { locked: true }), group('empty', [])]);
		const result = run(doc, ['locked', 'empty'], 's', [150, 150], [200, 150], { ctrl: true });
		expect(result.edits).toEqual([]);
	});
});

describe('helpers', () => {
	it('transformKind', () => {
		expect(transformKind('move')).toBe('move');
		expect(transformKind('rotate', { ctrl: true })).toBe('rotate');
		expect(transformKind('n', { ctrl: true })).toBe('skew');
		expect(transformKind('ne', { ctrl: true })).toBe('resize');
		expect(transformKind('n', { ctrl: true }, 2)).toBe('resize');
		expect(transformKind('w')).toBe('resize');
	});

	it('snapRotation and normalizeDeg', () => {
		expect(snapRotation(13, false)).toBe(15);
		expect(snapRotation(12.9, false)).toBe(12.9);
		expect(snapRotation(-46, false)).toBe(-45);
		expect(snapRotation(67, true)).toBe(45);
		expect(snapRotation(68, true)).toBe(90);
		expect(normalizeDeg(270)).toBe(-90);
		expect(normalizeDeg(-180)).toBe(180);
		expect(normalizeDeg(540)).toBe(180);
	});

	it('upsertAnimatable: static, same value keeps identity, replace, insert first/last', () => {
		expect(upsertAnimatable(5, 7, 0, 0)).toBe(7);
		const frames = { keyframes: [{ atMs: 100, value: 1, easing: 'ease_out' as const }, { atMs: 200, value: 2 }] };
		expect(upsertAnimatable(frames, 1, 100, 100)).toBe(frames);
		expect(upsertAnimatable(frames, 9, 100, 100)).toEqual({ keyframes: [{ atMs: 100, value: 9, easing: 'ease_out' }, { atMs: 200, value: 2 }] });
		expect(upsertAnimatable(frames, 9, 50, 50)).toEqual({ keyframes: [{ atMs: 50, value: 9, easing: 'ease_out' }, ...frames.keyframes] });
		expect(upsertAnimatable(frames, 9, 300, 300)).toEqual({ keyframes: [...frames.keyframes, { atMs: 300, value: 9 }] });
	});

	it('topLevelSelection drops missing ids, duplicates and descendants of selected groups', () => {
		const doc = single([group('g', [rect('c'), group('h', [rect('d')])]), rect('a')]);
		expect(topLevelSelection(doc, ['d', 'g', 'a', 'a', 'zz', 'c'])).toEqual(['g', 'a']);
		expect(topLevelSelection(doc, ['d', 'h'])).toEqual(['h']);
	});
});

describe('tidyValue', () => {
	it('rounds drag-written fields and leaves others alone', async () => {
		const { tidyValue } = await import('../src/transform-math.js');
		expect(tidyValue('x', 59.999913)).toBe(60);
		expect(tidyValue('x', 12.3456)).toBe(12.35);
		expect(tidyValue('rotation', 44.99999)).toBe(45);
		expect(tidyValue('rotation', 12.34567)).toBe(12.346);
		expect(tidyValue('scaleX', 1.234567)).toBe(1.2346);
		expect(Object.is(tidyValue('y', -0.001), 0)).toBe(true);
		expect(tidyValue('anchorX', 0.123456)).toBe(0.123456);
	});
});
