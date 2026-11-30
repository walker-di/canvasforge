import { describe, expect, it } from 'vitest';
import {
	EFFECT_DEFAULT_LOOP_PERIOD_MS,
	EFFECT_DEFAULT_TRANSITION_MS,
	IDENTITY_MATRIX,
	PathDataError,
	applyMatrix,
	evalEffects,
	invertMatrix,
	isInsideClipWindow,
	localMatrix,
	multiplyMatrix,
	nodeBounds,
	nodeIntrinsicSize,
	parsePathData,
	pathBounds,
	resolveNodeState,
	sampleNumber,
	transformRectBounds,
	typewriterCount,
	unionRects,
	type EffectRef,
	type GroupNode,
	type Matrix,
	type Node,
	type NodeState,
	type PathCommand,
	type PathNode,
	type TextNode
} from '../src/index.js';
import { identity, rect } from './helpers.js';

const SCENE_MS = 2000;

/** Turn -0 into 0 so exact comparisons do not depend on the sign of zero. */
function z<T>(value: T): T {
	return JSON.parse(JSON.stringify(value, (_key, v: unknown) => (typeof v === 'number' ? v + 0 : v))) as T;
}

function withEffects(effects: EffectRef[], extra: Partial<Node> = {}): Node {
	return rect('r', { effects, ...(extra as object) });
}

function textNode(text: string, extra: Partial<TextNode> = {}): TextNode {
	return {
		id: 't',
		type: 'text',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 200,
		autoHeight: false,
		height: 40,
		text,
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: {
			fontFamily: 'Inter',
			fontSize: 16,
			fontWeight: 400,
			italic: false,
			fill: '#ffffff',
			letterSpacing: 0
		},
		...extra
	};
}

function pathNode(d: string, extra: Partial<PathNode> = {}): PathNode {
	return {
		id: 'p',
		type: 'path',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		d,
		...extra
	};
}

function group(children: Node[], extra: Partial<GroupNode> = {}): GroupNode {
	return {
		id: 'g',
		type: 'group',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		children,
		...extra
	};
}

function state(extra: Partial<NodeState> = {}): NodeState {
	return {
		x: 0,
		y: 0,
		scaleX: 1,
		scaleY: 1,
		rotation: 0,
		skewX: 0,
		skewY: 0,
		anchorX: 0,
		anchorY: 0,
		opacity: 1,
		visible: true,
		...extra
	};
}

function expectMatrixClose(actual: Matrix, expected: readonly number[], digits = 9): void {
	expect(actual.length).toBe(6);
	for (let index = 0; index < 6; index++) expect(actual[index]).toBeCloseTo(expected[index]!, digits);
}

const IDENTITY_DELTA = { dx: 0, dy: 0, scaleMul: 1, rotationAdd: 0, opacityMul: 1 };

describe('evalEffects', () => {
	it('is the identity without effects or with an empty list', () => {
		expect(evalEffects(rect('r'), 100, SCENE_MS)).toEqual(IDENTITY_DELTA);
		expect(evalEffects(withEffects([]), 100, SCENE_MS)).toEqual(IDENTITY_DELTA);
	});

	it('exposes the default timings', () => {
		expect(EFFECT_DEFAULT_TRANSITION_MS).toBe(500);
		expect(EFFECT_DEFAULT_LOOP_PERIOD_MS).toBe(2000);
	});

	it('fade in: before start, start, middle, end, after end', () => {
		const node = withEffects([{ phase: 'in', preset: 'fade' }]);
		expect(evalEffects(node, -100, SCENE_MS).opacityMul).toBe(0);
		expect(evalEffects(node, 0, SCENE_MS).opacityMul).toBe(0);
		expect(evalEffects(node, 250, SCENE_MS).opacityMul).toBe(0.75);
		expect(evalEffects(node, 500, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(node, 1500, SCENE_MS)).toEqual(IDENTITY_DELTA);
	});

	it('fade out ends at the window end', () => {
		const node = withEffects([{ phase: 'out', preset: 'fade' }]);
		expect(evalEffects(node, 1000, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(node, 1500, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(node, 1750, SCENE_MS).opacityMul).toBe(0.25);
		expect(evalEffects(node, 2000, SCENE_MS).opacityMul).toBe(0);
		expect(evalEffects(node, 2500, SCENE_MS).opacityMul).toBe(0);
	});

	it('fade loop dips by `amount` over the period', () => {
		const node = withEffects([{ phase: 'loop', preset: 'fade' }]);
		expect(evalEffects(node, 0, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(node, 500, SCENE_MS).opacityMul).toBeCloseTo(0.5, 12);
		expect(evalEffects(node, 1000, SCENE_MS).opacityMul).toBe(0);
		expect(evalEffects(node, 2000, SCENE_MS).opacityMul).toBe(1);
		const shallow = withEffects([{ phase: 'loop', preset: 'fade', amount: 0.5 }]);
		expect(evalEffects(shallow, 1000, SCENE_MS).opacityMul).toBe(0.5);
		const before = withEffects([{ phase: 'loop', preset: 'fade', delayMs: 300 }]);
		expect(evalEffects(before, 100, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(before, 1300, SCENE_MS).opacityMul).toBe(0);
	});

	it('slide_up in and out', () => {
		const into = withEffects([{ phase: 'in', preset: 'slide_up' }]);
		expect(evalEffects(into, -10, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, dy: 40, opacityMul: 0 });
		expect(evalEffects(into, 0, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, dy: 40, opacityMul: 0 });
		expect(evalEffects(into, 250, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, dy: 10, opacityMul: 0.75 });
		expect(evalEffects(into, 500, SCENE_MS)).toEqual(IDENTITY_DELTA);
		expect(evalEffects(into, 900, SCENE_MS)).toEqual(IDENTITY_DELTA);
		const out = withEffects([{ phase: 'out', preset: 'slide_up', amount: 100 }]);
		expect(evalEffects(out, 1500, SCENE_MS)).toEqual(z({ ...IDENTITY_DELTA, dy: -0, opacityMul: 1 }));
		expect(evalEffects(out, 1750, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, dy: -75, opacityMul: 0.25 });
		expect(evalEffects(out, 2000, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, dy: -100, opacityMul: 0 });
	});

	it('zoom in and out', () => {
		const into = withEffects([{ phase: 'in', preset: 'zoom' }]);
		expect(evalEffects(into, 0, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, scaleMul: 0.6, opacityMul: 0 });
		expect(evalEffects(into, 250, SCENE_MS).scaleMul).toBeCloseTo(0.9, 12);
		expect(evalEffects(into, 250, SCENE_MS).opacityMul).toBe(0.75);
		expect(evalEffects(into, 500, SCENE_MS)).toEqual(IDENTITY_DELTA);
		const out = withEffects([{ phase: 'out', preset: 'zoom', amount: 0.5 }]);
		expect(evalEffects(out, 1000, SCENE_MS)).toEqual(IDENTITY_DELTA);
		expect(evalEffects(out, 1750, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, scaleMul: 0.625, opacityMul: 0.25 });
		expect(evalEffects(out, 2000, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, scaleMul: 0.5, opacityMul: 0 });
	});

	it('spin in, out and loop (360 degrees per period by default)', () => {
		const into = withEffects([{ phase: 'in', preset: 'spin' }]);
		expect(evalEffects(into, 0, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, rotationAdd: -90, opacityMul: 0 });
		expect(evalEffects(into, 250, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, rotationAdd: -22.5, opacityMul: 0.75 });
		expect(z(evalEffects(into, 500, SCENE_MS))).toEqual(IDENTITY_DELTA);
		const out = withEffects([{ phase: 'out', preset: 'spin' }]);
		expect(evalEffects(out, 1750, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, rotationAdd: 67.5, opacityMul: 0.25 });
		expect(evalEffects(out, 2000, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, rotationAdd: 90, opacityMul: 0 });
		const loop = withEffects([{ phase: 'loop', preset: 'spin' }]);
		expect(evalEffects(loop, 0, SCENE_MS).rotationAdd).toBe(0);
		expect(evalEffects(loop, 500, SCENE_MS).rotationAdd).toBe(90);
		expect(evalEffects(loop, 1500, SCENE_MS).rotationAdd).toBe(270);
		expect(evalEffects(loop, 2000, SCENE_MS).rotationAdd).toBe(0);
		const custom = withEffects([{ phase: 'loop', preset: 'spin', amount: 180, durationMs: 1000 }]);
		expect(evalEffects(custom, 250, SCENE_MS).rotationAdd).toBe(45);
		expect(evalEffects(custom, 1500, SCENE_MS).rotationAdd).toBe(90);
	});

	it('float, pulse and orbit loops', () => {
		const float = withEffects([{ phase: 'loop', preset: 'float' }]);
		expect(evalEffects(float, 0, SCENE_MS).dy).toBe(0);
		expect(evalEffects(float, 500, SCENE_MS).dy).toBe(10);
		expect(evalEffects(float, 1000, SCENE_MS).dy).toBeCloseTo(0, 12);
		expect(evalEffects(float, 1500, SCENE_MS).dy).toBe(-10);
		const pulse = withEffects([{ phase: 'loop', preset: 'pulse' }]);
		expect(evalEffects(pulse, 0, SCENE_MS).scaleMul).toBe(1);
		expect(evalEffects(pulse, 500, SCENE_MS).scaleMul).toBe(1.05);
		expect(evalEffects(pulse, 1500, SCENE_MS).scaleMul).toBe(0.95);
		const orbit = withEffects([{ phase: 'loop', preset: 'orbit' }]);
		expect(evalEffects(orbit, 0, SCENE_MS)).toEqual(IDENTITY_DELTA);
		const quarter = evalEffects(orbit, 500, SCENE_MS);
		expect(quarter.dx).toBeCloseTo(-10, 12);
		expect(quarter.dy).toBe(10);
		const half = evalEffects(orbit, 1000, SCENE_MS);
		expect(half.dx).toBe(-20);
		expect(half.dy).toBeCloseTo(0, 12);
	});

	it('bounce in uses linear progress and leaves opacity alone', () => {
		const node = withEffects([{ phase: 'in', preset: 'bounce' }]);
		expect(evalEffects(node, 0, SCENE_MS)).toEqual({ ...IDENTITY_DELTA, dy: -60 });
		expect(evalEffects(node, -50, SCENE_MS).dy).toBe(-60);
		expect(evalEffects(node, 100, SCENE_MS).dy).toBeCloseTo(-60 * 0.64 * Math.abs(Math.cos(0.6 * Math.PI)), 12);
		expect(evalEffects(node, 100, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(node, 250, SCENE_MS).dy).toBeCloseTo(0, 12);
		expect(z(evalEffects(node, 500, SCENE_MS))).toEqual(IDENTITY_DELTA);
	});

	it('ignores unsupported preset/phase pairs', () => {
		const unsupported: EffectRef[] = [
			{ phase: 'in', preset: 'float' },
			{ phase: 'out', preset: 'pulse' },
			{ phase: 'in', preset: 'orbit' },
			{ phase: 'loop', preset: 'slide_up' },
			{ phase: 'loop', preset: 'zoom' },
			{ phase: 'out', preset: 'bounce' },
			{ phase: 'loop', preset: 'bounce' },
			{ phase: 'out', preset: 'typewriter' },
			{ phase: 'loop', preset: 'typewriter' }
		];
		for (const time of [0, 250, 1000, 1750]) {
			expect(evalEffects(withEffects(unsupported), time, SCENE_MS)).toEqual(IDENTITY_DELTA);
			expect(evalEffects(textNode('hello', { effects: unsupported }), time, SCENE_MS)).toEqual(IDENTITY_DELTA);
		}
	});

	it('combines effects: offsets add, factors multiply', () => {
		const node = withEffects([
			{ phase: 'in', preset: 'fade' },
			{ phase: 'in', preset: 'slide_up' },
			{ phase: 'loop', preset: 'float' },
			{ phase: 'in', preset: 'spin' },
			{ phase: 'loop', preset: 'spin', amount: 40 }
		]);
		const delta = evalEffects(node, 250, SCENE_MS);
		// fade, slide_up and spin in each multiply opacity by e = 0.75.
		expect(delta.opacityMul).toBe(0.421875);
		expect(delta.dy).toBeCloseTo(10 + 10 * Math.sin(Math.PI / 4), 12);
		expect(delta.rotationAdd).toBe(-22.5 + 5);
	});

	it('honours delayMs and custom durations', () => {
		const into = withEffects([{ phase: 'in', preset: 'fade', delayMs: 200, durationMs: 1000 }]);
		expect(evalEffects(into, 200, SCENE_MS).opacityMul).toBe(0);
		expect(evalEffects(into, 700, SCENE_MS).opacityMul).toBe(0.75);
		expect(evalEffects(into, 1200, SCENE_MS).opacityMul).toBe(1);
		const out = withEffects([{ phase: 'out', preset: 'fade', delayMs: 500, durationMs: 1000 }]);
		expect(evalEffects(out, 500, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(out, 1000, SCENE_MS).opacityMul).toBe(0.25);
		expect(evalEffects(out, 1500, SCENE_MS).opacityMul).toBe(0);
		expect(evalEffects(out, 1900, SCENE_MS).opacityMul).toBe(0);
	});

	it('treats zero durations as steps and zero periods as phase 0', () => {
		const into = withEffects([{ phase: 'in', preset: 'fade', durationMs: 0, delayMs: 100 }]);
		expect(evalEffects(into, 99, SCENE_MS).opacityMul).toBe(0);
		expect(evalEffects(into, 100, SCENE_MS).opacityMul).toBe(1);
		const out = withEffects([{ phase: 'out', preset: 'fade', durationMs: 0 }]);
		expect(evalEffects(out, 1999, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(out, 2000, SCENE_MS).opacityMul).toBe(0);
		const loop = withEffects([{ phase: 'loop', preset: 'float', durationMs: 0 }]);
		expect(evalEffects(loop, 777, SCENE_MS).dy).toBe(0);
	});

	it('times effects relative to the clip window', () => {
		const clip = { startMs: 1000, durationMs: 600 };
		const into = withEffects([{ phase: 'in', preset: 'fade' }], { clip });
		expect(evalEffects(into, 500, SCENE_MS).opacityMul).toBe(0);
		expect(evalEffects(into, 1250, SCENE_MS).opacityMul).toBe(0.75);
		const out = withEffects([{ phase: 'out', preset: 'fade' }], { clip });
		expect(evalEffects(out, 1100, SCENE_MS).opacityMul).toBe(1);
		expect(evalEffects(out, 1350, SCENE_MS).opacityMul).toBe(0.25);
		expect(evalEffects(out, 1600, SCENE_MS).opacityMul).toBe(0);
		const loop = withEffects([{ phase: 'loop', preset: 'float' }], { clip });
		expect(evalEffects(loop, 800, SCENE_MS).dy).toBe(0);
		expect(evalEffects(loop, 1500, SCENE_MS).dy).toBe(10);
	});
});

describe('typewriter', () => {
	it('reveals UTF-16 units linearly and never splits a surrogate pair', () => {
		// 'a', 'b', U+1F600 (two code units), 'c', 'd' -> length 6.
		const text = 'ab\u{1F600}cd';
		expect(text.length).toBe(6);
		const node = textNode(text, { effects: [{ phase: 'in', preset: 'typewriter' }] });
		expect(evalEffects(node, -10, SCENE_MS).visibleChars).toBe(0);
		expect(evalEffects(node, 0, SCENE_MS).visibleChars).toBe(0);
		expect(evalEffects(node, 100, SCENE_MS).visibleChars).toBe(1);
		expect(evalEffects(node, 200, SCENE_MS).visibleChars).toBe(2);
		expect(evalEffects(node, 250, SCENE_MS).visibleChars).toBe(2); // floor(3) would split the emoji
		expect(evalEffects(node, 300, SCENE_MS).visibleChars).toBe(2);
		expect(evalEffects(node, 350, SCENE_MS).visibleChars).toBe(4);
		expect(evalEffects(node, 500, SCENE_MS).visibleChars).toBe(6);
		expect(evalEffects(node, 1500, SCENE_MS).visibleChars).toBe(6);
		expect(evalEffects(node, 250, SCENE_MS).opacityMul).toBe(1);
	});

	it('does not touch non-text nodes and keeps the smallest count when stacked', () => {
		const shape = withEffects([{ phase: 'in', preset: 'typewriter' }]);
		expect(evalEffects(shape, 100, SCENE_MS)).toEqual(IDENTITY_DELTA);
		expect('visibleChars' in evalEffects(shape, 100, SCENE_MS)).toBe(false);
		const stacked = textNode('abcdefghij', {
			effects: [
				{ phase: 'in', preset: 'typewriter', durationMs: 1000 },
				{ phase: 'in', preset: 'typewriter', durationMs: 500 }
			]
		});
		expect(evalEffects(stacked, 250, SCENE_MS).visibleChars).toBe(2);
	});

	it('typewriterCount handles empty text, clamped progress and trailing emoji', () => {
		expect(typewriterCount('', 0.5)).toBe(0);
		expect(typewriterCount('abc', -1)).toBe(0);
		expect(typewriterCount('abc', 2)).toBe(3);
		expect(typewriterCount('a\u{1F600}', 0.67)).toBe(1);
		expect(typewriterCount('a\u{1F600}', 1)).toBe(3);
		expect(typewriterCount('\u{1F600}\u{1F600}', 0.5)).toBe(2);
		expect(typewriterCount('\u{1F600}\u{1F600}', 0.25)).toBe(0);
	});
});

describe('resolveNodeState', () => {
	it('samples every animatable field and applies effects', () => {
		const node = rect('r', {
			transform: {
				x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100 }] },
				y: 20,
				scaleX: 2,
				scaleY: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 1000, value: 3 }] },
				rotation: 10,
				skewX: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 20 }] },
				skewY: 5,
				anchorX: 0.5,
				anchorY: 0.25
			},
			opacity: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 1 }] },
			effects: [
				{ phase: 'in', preset: 'slide_up' },
				{ phase: 'in', preset: 'zoom', amount: 0.5 },
				{ phase: 'in', preset: 'spin' }
			]
		});
		expect(resolveNodeState(node, 250, SCENE_MS)).toEqual({
			x: 25,
			y: 30,
			scaleX: 2 * 0.875,
			scaleY: 1.5 * 0.875,
			rotation: 10 - 22.5,
			skewX: 5,
			skewY: 5,
			anchorX: 0.5,
			anchorY: 0.25,
			opacity: 0.25 * 0.75 * 0.75 * 0.75,
			visible: true
		});
		expect(resolveNodeState(node, 1000, SCENE_MS)).toEqual({
			x: 100,
			y: 20,
			scaleX: 2,
			scaleY: 3,
			rotation: 10,
			skewX: 20,
			skewY: 5,
			anchorX: 0.5,
			anchorY: 0.25,
			opacity: 1,
			visible: true
		});
	});

	it('clamps only the product of sampled opacity and opacityMul', () => {
		const over = rect('r', { opacity: 1.5, effects: [{ phase: 'in', preset: 'fade' }] });
		// clamp01(1.5 * 0.75) = 1 (spec formula), not clamp01(1) * 0.75.
		expect(resolveNodeState(over, 250, SCENE_MS).opacity).toBe(1);
		const half = rect('r', { opacity: 1.2, effects: [{ phase: 'in', preset: 'fade', durationMs: 1000 }] });
		// p = 0.25, e = 1 - 0.75² = 0.4375, 1.2 * 0.4375 = 0.525.
		expect(resolveNodeState(half, 250, SCENE_MS).opacity).toBe(1.2 * 0.4375);
		expect(resolveNodeState(rect('r', { opacity: -0.5 }), 0, SCENE_MS).opacity).toBe(0);
		expect(resolveNodeState(rect('r', { opacity: 2 }), 0, SCENE_MS).opacity).toBe(1);
	});

	it('regression: an overshooting opacity keyframe is not dimmed by a fade', () => {
		const opacity = {
			keyframes: [
				{ atMs: 0, value: 0, easing: { cubicBezier: [0.5, 3, 0.5, 3] as [number, number, number, number] } },
				{ atMs: 1000, value: 1 }
			]
		};
		const node = rect('r', { opacity, effects: [{ phase: 'in', preset: 'fade', durationMs: 1000 }] });
		// Sampled opacity at 500 ms is 2.375 and e = 0.75, so the spec gives clamp01(1.78125) = 1.
		expect(sampleNumber(opacity, 500)).toBe(2.375);
		expect(resolveNodeState(node, 500, SCENE_MS).opacity).toBe(1);
	});

	it('passes typewriter counts through for text only', () => {
		const text = textNode('hello world!', { effects: [{ phase: 'in', preset: 'typewriter' }] });
		expect(resolveNodeState(text, 250, SCENE_MS).visibleChars).toBe(6);
		expect('visibleChars' in resolveNodeState(textNode('plain'), 250, SCENE_MS)).toBe(false);
	});

	it('combines node.visible with the clip window (end exclusive)', () => {
		const clipped = rect('r', { clip: { startMs: 1000, durationMs: 500 } });
		expect(resolveNodeState(clipped, 999, SCENE_MS).visible).toBe(false);
		expect(resolveNodeState(clipped, 1000, SCENE_MS).visible).toBe(true);
		expect(resolveNodeState(clipped, 1499, SCENE_MS).visible).toBe(true);
		expect(resolveNodeState(clipped, 1500, SCENE_MS).visible).toBe(false);
		expect(resolveNodeState(rect('r', { visible: false }), 100, SCENE_MS).visible).toBe(false);
		expect(resolveNodeState(rect('r'), 2000, SCENE_MS).visible).toBe(true);
		const hidden = rect('r', { visible: false, clip: { startMs: 0, durationMs: 2000 } });
		expect(resolveNodeState(hidden, 100, SCENE_MS).visible).toBe(false);
	});

	it('keeps a window that reaches the scene end visible on the final instant', () => {
		const tail = rect('r', { clip: { startMs: 1500, durationMs: 500 } });
		expect(resolveNodeState(tail, 1999, SCENE_MS).visible).toBe(true);
		expect(resolveNodeState(tail, 2000, SCENE_MS).visible).toBe(true);
		expect(resolveNodeState(tail, 2001, SCENE_MS).visible).toBe(false);
		const past = rect('r', { clip: { startMs: 1500, durationMs: 900 } });
		expect(resolveNodeState(past, 2000, SCENE_MS).visible).toBe(true);
		const early = rect('r', { clip: { startMs: 1000, durationMs: 999 } });
		expect(resolveNodeState(early, 2000, SCENE_MS).visible).toBe(false);
	});

	it('isInsideClipWindow without a clip and with an empty clip', () => {
		expect(isInsideClipWindow(rect('r'), -5, SCENE_MS)).toBe(true);
		expect(isInsideClipWindow(rect('r', { clip: { startMs: 500, durationMs: 0 } }), 500, SCENE_MS)).toBe(false);
	});
});

describe('matrices', () => {
	it('IDENTITY_MATRIX maps points to themselves', () => {
		expect(IDENTITY_MATRIX).toEqual([1, 0, 0, 1, 0, 0]);
		expect(applyMatrix(IDENTITY_MATRIX, 3, -4)).toEqual({ x: 3, y: -4 });
	});

	it('applyMatrix uses (a*x + c*y + tx, b*x + d*y + ty)', () => {
		expect(applyMatrix([1, 2, 3, 4, 5, 6], 10, 100)).toEqual({ x: 1 * 10 + 3 * 100 + 5, y: 2 * 10 + 4 * 100 + 6 });
	});

	it('multiplyMatrix applies the child first, then the parent', () => {
		const translate: Matrix = [1, 0, 0, 1, 10, 0];
		const scale: Matrix = [2, 0, 0, 2, 0, 0];
		expect(applyMatrix(multiplyMatrix(translate, scale), 1, 0)).toEqual({ x: 12, y: 0 });
		expect(applyMatrix(multiplyMatrix(scale, translate), 1, 0)).toEqual({ x: 22, y: 0 });
		expect(multiplyMatrix([1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12])).toEqual([31, 46, 39, 58, 52, 76]);
		expect(multiplyMatrix(IDENTITY_MATRIX, [1, 2, 3, 4, 5, 6])).toEqual([1, 2, 3, 4, 5, 6]);
	});

	it('invertMatrix inverts and returns null for singular matrices', () => {
		expect(z(invertMatrix([2, 0, 0, 4, 10, 20]))).toEqual([0.5, 0, 0, 0.25, -5, -5]);
		expect(invertMatrix([0, 0, 0, 1, 5, 5])).toBe(null);
		expect(invertMatrix([1, 2, 2, 4, 0, 0])).toBe(null);
		expect(invertMatrix([Infinity, 0, 0, 1, 0, 0])).toBe(null);
		// regression: a subnormal determinant overflows the inverse entries.
		expect(invertMatrix([1, 0, 0, 1e-320, 0, 0])).toBe(null);
		// regression: non-finite translation with a finite determinant.
		expect(invertMatrix([1, 0, 0, 1, Infinity, 0])).toBe(null);
		const samples: Matrix[] = [
			localMatrix(state({ x: 13, y: -7, scaleX: 1.5, scaleY: 0.4, rotation: 33, skewX: 12, skewY: -8, anchorX: 0.3, anchorY: 0.9 }), 120, 80),
			localMatrix(state({ x: -500, y: 250, scaleX: -2, scaleY: 3, rotation: 271, anchorX: 1, anchorY: 0 }), 40, 10),
			[1, 2, 3, 4, 5, 6]
		];
		for (const m of samples) {
			const inverse = invertMatrix(m)!;
			expectMatrixClose(multiplyMatrix(m, inverse), IDENTITY_MATRIX);
			expectMatrixClose(multiplyMatrix(inverse, m), IDENTITY_MATRIX);
		}
	});

	it('localMatrix is the identity for an untransformed node and offsets the pivot by the anchor', () => {
		expect(z(localMatrix(state(), 100, 50))).toEqual([1, 0, 0, 1, 0, 0]);
		expect(z(localMatrix(state({ anchorX: 0.5, anchorY: 0.5 }), 100, 50))).toEqual([1, 0, 0, 1, -50, -25]);
		expect(z(localMatrix(state({ x: 50, y: 25, anchorX: 0.5, anchorY: 0.5 }), 100, 50))).toEqual([1, 0, 0, 1, 0, 0]);
		expect(z(localMatrix(state({ x: 10, y: 20, scaleX: 2, scaleY: 3, anchorX: 1, anchorY: 1 }), 100, 50))).toEqual([
			2, 0, 0, 3, -190, -130
		]);
	});

	it('localMatrix matches hand-computed rotation and skew values (Pixi v8 formula)', () => {
		const rotated = localMatrix(state({ x: 10, y: 20, scaleX: 2, scaleY: 3, rotation: 90, anchorX: 0.5, anchorY: 0.5 }), 100, 50);
		// a = cos(90°)·2 = 0, b = sin(90°)·2 = 2, c = -sin(90°)·3 = -3, d = cos(90°)·3 = 0,
		// tx = 10 - (50·0 + 25·-3) = 85, ty = 20 - (50·2 + 25·0) = -80.
		expectMatrixClose(rotated, [0, 2, -3, 0, 85, -80], 12);
		const skewed = localMatrix(state({ skewX: 30 }), 0, 0);
		// a = cos(0) = 1, b = 0, c = -sin(-30°) = 0.5, d = cos(-30°).
		expectMatrixClose(skewed, [1, 0, 0.5, Math.sqrt(3) / 2, 0, 0], 12);
		const skewY = localMatrix(state({ skewY: 45, scaleX: 2 }), 0, 0);
		expectMatrixClose(skewY, [Math.SQRT2, Math.SQRT2, 0, 1, 0, 0], 12);
		const r = (30 * Math.PI) / 180;
		const sk = (10 * Math.PI) / 180;
		const combo = localMatrix(state({ x: 5, y: 6, rotation: 30, skewX: 10, scaleX: 1.5, scaleY: 0.5, anchorX: 0.25, anchorY: 0.5 }), 40, 20);
		const a = Math.cos(r) * 1.5;
		const b = Math.sin(r) * 1.5;
		const c = -Math.sin(r - sk) * 0.5;
		const d = Math.cos(r - sk) * 0.5;
		expect(combo).toEqual([a, b, c, d, 5 - (10 * a + 10 * c), 6 - (10 * b + 10 * d)]);
	});
});

describe('rects', () => {
	it('transformRectBounds bounds the four transformed corners', () => {
		expect(transformRectBounds([1, 0, 0, 1, 5, 5], { x: 0, y: 0, width: 100, height: 50 })).toEqual({
			x: 5,
			y: 5,
			width: 100,
			height: 50
		});
		expect(z(transformRectBounds([0, 1, -1, 0, 0, 0], { x: 0, y: 0, width: 100, height: 50 }))).toEqual({
			x: -50,
			y: 0,
			width: 50,
			height: 100
		});
		expect(transformRectBounds([-2, 0, 0, 1, 0, 0], { x: 10, y: 0, width: 10, height: 10 })).toEqual({
			x: -40,
			y: 0,
			width: 20,
			height: 10
		});
		expect(transformRectBounds([2, 0, 0, 2, 3, 4], { x: 1, y: 1, width: 0, height: 0 })).toEqual({
			x: 5,
			y: 6,
			width: 0,
			height: 0
		});
	});

	it('unionRects', () => {
		expect(unionRects([])).toBe(null);
		expect(unionRects([{ x: 1, y: 2, width: 3, height: 4 }])).toEqual({ x: 1, y: 2, width: 3, height: 4 });
		expect(
			unionRects([
				{ x: 0, y: 0, width: 10, height: 10 },
				{ x: -5, y: 20, width: 5, height: 5 },
				{ x: 30, y: 30, width: 0, height: 0 }
			])
		).toEqual({ x: -5, y: 0, width: 35, height: 30 });
	});
});

describe('nodeIntrinsicSize', () => {
	const base = rect('x');
	it('uses width/height for sized leaves', () => {
		expect(nodeIntrinsicSize(base)).toEqual({ width: 100, height: 50 });
		const sized = ['image', 'svg', 'video', 'model3d', 'procedural'] as const;
		for (const type of sized) {
			expect(nodeIntrinsicSize({ ...base, type, width: 7, height: 9 } as unknown as Node)).toEqual({ width: 7, height: 9 });
		}
	});

	it('text: fixed height, auto height with and without a measurer', () => {
		expect(nodeIntrinsicSize(textNode('a'))).toEqual({ width: 200, height: 40 });
		expect(nodeIntrinsicSize(textNode('a', { height: undefined }))).toEqual({ width: 200, height: 0 });
		const auto = textNode('a', { autoHeight: true, height: 33 });
		expect(nodeIntrinsicSize(auto, () => 120)).toEqual({ width: 200, height: 120 });
		expect(nodeIntrinsicSize(auto)).toEqual({ width: 200, height: 33 });
		expect(nodeIntrinsicSize(textNode('a', { autoHeight: true, height: undefined }))).toEqual({ width: 200, height: 0 });
		expect(nodeIntrinsicSize(textNode('a', { autoHeight: false }), () => 999)).toEqual({ width: 200, height: 40 });
	});

	it('path: pathBounds size; empty or malformed data is 0 x 0', () => {
		expect(nodeIntrinsicSize(pathNode('M10 10 L 30 50'))).toEqual({ width: 20, height: 40 });
		expect(nodeIntrinsicSize(pathNode(' '))).toEqual({ width: 0, height: 0 });
		expect(nodeIntrinsicSize(pathNode('M10 nope'))).toEqual({ width: 0, height: 0 });
	});

	it('audio and group have no intrinsic box', () => {
		expect(nodeIntrinsicSize({ ...base, type: 'audio' } as unknown as Node)).toEqual({ width: 0, height: 0 });
		expect(nodeIntrinsicSize(group([rect('a')]))).toEqual({ width: 0, height: 0 });
	});
});

describe('nodeBounds', () => {
	it('leaves: intrinsic box through the local matrix', () => {
		expect(nodeBounds(rect('r', { transform: { ...identity, x: 10, y: 20 } }), 0, SCENE_MS)).toEqual({
			x: 10,
			y: 20,
			width: 100,
			height: 50
		});
		expect(
			z(nodeBounds(rect('r', { transform: { ...identity, scaleX: 2, scaleY: 2, anchorX: 0.5, anchorY: 0.5 } }), 0, SCENE_MS))
		).toEqual({ x: -100, y: -50, width: 200, height: 100 });
		const rotated = nodeBounds(rect('r', { transform: { ...identity, rotation: 90 } }), 0, SCENE_MS)!;
		expect(rotated.x).toBeCloseTo(-50, 9);
		expect(rotated.y).toBeCloseTo(0, 9);
		expect(rotated.width).toBeCloseTo(50, 9);
		expect(rotated.height).toBeCloseTo(100, 9);
	});

	it('uses the evaluated state at localMs, including effects', () => {
		const node = rect('r', {
			transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100 }] } },
			effects: [{ phase: 'in', preset: 'slide_up' }]
		});
		expect(nodeBounds(node, 250, SCENE_MS)).toEqual({ x: 25, y: 10, width: 100, height: 50 });
	});

	it('text uses the measurer for auto height', () => {
		const text = textNode('a', { autoHeight: true, transform: { ...identity, x: 5 } });
		expect(nodeBounds(text, 0, SCENE_MS, () => 64)).toEqual({ x: 5, y: 0, width: 200, height: 64 });
	});

	it('paths use their pathBounds rect, pivot measured from the path origin', () => {
		expect(nodeBounds(pathNode('M10 10 L 30 50'), 0, SCENE_MS)).toEqual({ x: 10, y: 10, width: 20, height: 40 });
		expect(
			nodeBounds(pathNode('M10 10 L 30 50', { transform: { ...identity, x: 100, scaleX: 2, scaleY: 2, anchorX: 0.5, anchorY: 0.5 } }), 0, SCENE_MS)
		).toEqual({ x: 100, y: -20, width: 40, height: 80 });
	});

	it('groups: union of children through the group matrix; empty groups and audio are null', () => {
		const g = group([rect('a'), rect('b', { transform: { ...identity, x: 200, y: 10 } })], {
			transform: { ...identity, x: 100 }
		});
		expect(nodeBounds(g, 0, SCENE_MS)).toEqual({ x: 100, y: 0, width: 300, height: 60 });
		const nested = group([group([rect('a')], { transform: { ...identity, scaleX: 2, scaleY: 2 } })], {
			transform: { ...identity, x: 10, y: 10 }
		});
		expect(nodeBounds(nested, 0, SCENE_MS)).toEqual({ x: 10, y: 10, width: 200, height: 100 });
		expect(nodeBounds(group([]), 0, SCENE_MS)).toBe(null);
		expect(nodeBounds(group([group([]), group([])]), 0, SCENE_MS)).toBe(null);
	});

	it('regression: audio leaves yield the zero-size bounds of their transformed origin', () => {
		const audio = { ...rect('s', { transform: { ...identity, x: 30, y: 40 } }), type: 'audio' } as unknown as Node;
		expect(nodeBounds(audio, 0, SCENE_MS)).toEqual({ x: 30, y: 40, width: 0, height: 0 });
		expect(nodeBounds(group([audio, group([])]), 0, SCENE_MS)).toEqual({ x: 30, y: 40, width: 0, height: 0 });
		const withAudio = group([audio, rect('a', { transform: { ...identity, x: 50, y: 60 } })], { transform: { ...identity, x: 7 } });
		// Union of the audio point (30, 40) and the rect [50, 150] x [60, 110], shifted by the group x.
		expect(nodeBounds(withAudio, 0, SCENE_MS)).toEqual({ x: 37, y: 40, width: 120, height: 70 });
	});

	it('regression: rotated groups transform the union of child bounds (box of a box)', () => {
		const child = rect('a', { transform: { ...identity, rotation: 45 } });
		const g = group([child], { transform: { ...identity, rotation: 45 } });
		const childBounds = nodeBounds(child, 0, SCENE_MS)!;
		const expected = transformRectBounds(localMatrix(resolveNodeState(g, 0, SCENE_MS), 0, 0), childBounds);
		const bounds = nodeBounds(g, 0, SCENE_MS)!;
		expect(bounds).toEqual(expected);
		// Child AABB is [-25√2, 50√2] x [0, 75√2]; rotating that box by 45° gives a 150 x 150 box.
		expect(bounds.x).toBeCloseTo(-100, 9);
		expect(bounds.y).toBeCloseTo(-25, 9);
		expect(bounds.width).toBeCloseTo(150, 9);
		expect(bounds.height).toBeCloseTo(150, 9);
	});

	it('ignores visibility and clip windows', () => {
		const hidden = rect('r', { visible: false, clip: { startMs: 1000, durationMs: 10 } });
		expect(nodeBounds(hidden, 0, SCENE_MS)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
	});
});

function close(actual: PathCommand[], expected: PathCommand[], digits = 9): void {
	expect(actual.map((command) => command.type)).toEqual(expected.map((command) => command.type));
	actual.forEach((command, index) => {
		const want = expected[index] as Record<string, number | string>;
		for (const [key, value] of Object.entries(command)) {
			if (key === 'type') continue;
			expect(value).toBeCloseTo(want[key] as number, digits);
		}
	});
}

describe('parsePathData', () => {
	const table: [string, PathCommand[]][] = [
		['', []],
		['  \n\t ', []],
		['M10 20L30 40', [{ type: 'M', x: 10, y: 20 }, { type: 'L', x: 30, y: 40 }]],
		['M 10 20 30 40 50 60', [{ type: 'M', x: 10, y: 20 }, { type: 'L', x: 30, y: 40 }, { type: 'L', x: 50, y: 60 }]],
		['m 10 20 5 5', [{ type: 'M', x: 10, y: 20 }, { type: 'L', x: 15, y: 25 }]],
		['M1,2,3,4', [{ type: 'M', x: 1, y: 2 }, { type: 'L', x: 3, y: 4 }]],
		['M.5.5L-1-2', [{ type: 'M', x: 0.5, y: 0.5 }, { type: 'L', x: -1, y: -2 }]],
		['M1e-3,2E+1l+1.5e1-.5', [{ type: 'M', x: 0.001, y: 20 }, { type: 'L', x: 15.001, y: 19.5 }]],
		['M1 2H5V7h-1v-2', [
			{ type: 'M', x: 1, y: 2 },
			{ type: 'L', x: 5, y: 2 },
			{ type: 'L', x: 5, y: 7 },
			{ type: 'L', x: 4, y: 7 },
			{ type: 'L', x: 4, y: 5 }
		]],
		['M1 2H5 6 7', [{ type: 'M', x: 1, y: 2 }, { type: 'L', x: 5, y: 2 }, { type: 'L', x: 6, y: 2 }, { type: 'L', x: 7, y: 2 }]],
		['m10 20 l5 5 h10 v-5 z l1 1', [
			{ type: 'M', x: 10, y: 20 },
			{ type: 'L', x: 15, y: 25 },
			{ type: 'L', x: 25, y: 25 },
			{ type: 'L', x: 25, y: 20 },
			{ type: 'Z' },
			{ type: 'L', x: 11, y: 21 }
		]],
		['M0 0zm5 5Z', [{ type: 'M', x: 0, y: 0 }, { type: 'Z' }, { type: 'M', x: 5, y: 5 }, { type: 'Z' }]],
		['M0 0c10 0 20 10 20 20', [{ type: 'M', x: 0, y: 0 }, { type: 'C', x1: 10, y1: 0, x2: 20, y2: 10, x: 20, y: 20 }]],
		['M0 0C10 0 20 10 20 20S30 40 40 40', [
			{ type: 'M', x: 0, y: 0 },
			{ type: 'C', x1: 10, y1: 0, x2: 20, y2: 10, x: 20, y: 20 },
			{ type: 'C', x1: 20, y1: 30, x2: 30, y2: 40, x: 40, y: 40 }
		]],
		['M0 0c10 0 20 10 20 20s10 20 20 20 10 0 20 0', [
			{ type: 'M', x: 0, y: 0 },
			{ type: 'C', x1: 10, y1: 0, x2: 20, y2: 10, x: 20, y: 20 },
			{ type: 'C', x1: 20, y1: 30, x2: 30, y2: 40, x: 40, y: 40 },
			{ type: 'C', x1: 50, y1: 40, x2: 50, y2: 40, x: 60, y: 40 }
		]],
		['M0 0S10 10 20 0', [{ type: 'M', x: 0, y: 0 }, { type: 'C', x1: 0, y1: 0, x2: 10, y2: 10, x: 20, y: 0 }]],
		['M0 0L10 0S20 20 30 30', [
			{ type: 'M', x: 0, y: 0 },
			{ type: 'L', x: 10, y: 0 },
			{ type: 'C', x1: 10, y1: 0, x2: 20, y2: 20, x: 30, y: 30 }
		]],
		['M0 0Q10 10 20 0T40 0', [
			{ type: 'M', x: 0, y: 0 },
			{ type: 'Q', x1: 10, y1: 10, x: 20, y: 0 },
			{ type: 'Q', x1: 30, y1: -10, x: 40, y: 0 }
		]],
		['M0 0q10 10 20 0t20 0 20 0', [
			{ type: 'M', x: 0, y: 0 },
			{ type: 'Q', x1: 10, y1: 10, x: 20, y: 0 },
			{ type: 'Q', x1: 30, y1: -10, x: 40, y: 0 },
			{ type: 'Q', x1: 50, y1: 10, x: 60, y: 0 }
		]],
		['M5 5T10 10', [{ type: 'M', x: 5, y: 5 }, { type: 'Q', x1: 5, y1: 5, x: 10, y: 10 }]],
		['M0 0C1 1 2 2 3 3T9 9', [
			{ type: 'M', x: 0, y: 0 },
			{ type: 'C', x1: 1, y1: 1, x2: 2, y2: 2, x: 3, y: 3 },
			{ type: 'Q', x1: 3, y1: 3, x: 9, y: 9 }
		]],
		['M0 0A0 5 0 0 1 10 10', [{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 10, y: 10 }]],
		['M5 5A10 10 0 0 1 5 5', [{ type: 'M', x: 5, y: 5 }]]
	];

	it.each(table)('parses %j', (d, expected) => {
		expect(parsePathData(d)).toEqual(expected);
	});

	const K = (4 / 3) * Math.tan(Math.PI / 8); // 0.5522847...

	it('converts a quarter-circle arc to the known cubic approximation', () => {
		const expected: PathCommand[] = [
			{ type: 'M', x: 100, y: 0 },
			{ type: 'C', x1: 100, y1: 55.228, x2: 55.228, y2: 100, x: 0, y: 100 }
		];
		close(parsePathData('M100 0A100 100 0 0 1 0 100'), expected, 3);
		close(parsePathData('M100,0a100,100,0,0,1,-100,100'), expected, 3);
		const exact = parsePathData('M100 0A100 100 0 0 1 0 100')[1]!;
		expect(exact).toEqual({ type: 'C', x1: 100, y1: expect.closeTo(100 * K, 9), x2: expect.closeTo(100 * K, 9), y2: 100, x: 0, y: 100 });
	});

	it('picks the arc by large-arc and sweep flags', () => {
		// Same endpoints, sweep 0: centre (100, 100), counter-clockwise on screen.
		close(parsePathData('M100 0A100 100 0 0 0 0 100'), [
			{ type: 'M', x: 100, y: 0 },
			{ type: 'C', x1: 44.772, y1: 0, x2: 0, y2: 44.772, x: 0, y: 100 }
		], 3);
		// Large arc: centre (100, 100), three quarter turns -> three cubics ending exactly at the endpoint.
		const large = parsePathData('M100 0A100 100 0 1 1 0 100');
		expect(large.map((c) => c.type)).toEqual(['M', 'C', 'C', 'C']);
		expect(large[3]).toMatchObject({ x: 0, y: 100 });
		close([large[1]!], [{ type: 'C', x1: 155.228, y1: 0, x2: 200, y2: 44.772, x: 200, y: 100 }], 3);
	});

	it('scales radii that are too small and handles compact flags and rotation', () => {
		// Radius 1 cannot span 10 px: it scales to 5, giving a half circle through (5, -5).
		const half = parsePathData('M0 0A1 1 0 0 1 10 0');
		expect(half.map((c) => c.type)).toEqual(['M', 'C', 'C']);
		close([half[1]!, half[2]!], [
			{ type: 'C', x1: 0, y1: -5 * K, x2: 5 - 5 * K, y2: -5, x: 5, y: -5 },
			{ type: 'C', x1: 5 + 5 * K, y1: -5, x2: 10, y2: -5 * K, x: 10, y: 0 }
		]);
		// "00" packs both flags; "a1 1 0 00 1 1" is rx=1 ry=1 rot=0 large=0 sweep=0 to (+1, +1),
		// a counter-clockwise quarter turn around (1, 0).
		const compact = parsePathData('M0 0a1 1 0 00 1 1');
		expect(compact.map((c) => c.type)).toEqual(['M', 'C']);
		close([compact[1]!], [{ type: 'C', x1: 0, y1: K, x2: 1 - K, y2: 1, x: 1, y: 1 }]);
		// Negative radii use their absolute value; rotating a circle changes nothing.
		close(parsePathData('M100 0A-100 -100 45 0 1 0 100'), parsePathData('M100 0A100 100 0 0 1 0 100'));
		// A 2:1 ellipse rotated 90° behaves like a 1:2 ellipse.
		close(parsePathData('M0 0A20 10 90 0 1 10 20'), parsePathData('M0 0A10 20 0 0 1 10 20'));
	});

	it('throws PathDataError on malformed data', () => {
		const bad = [
			'L10 10',
			'10 10',
			'M10',
			'M10 10 X',
			'M1 2 Z 3',
			'M1,',
			'M1 2,',
			'M1 2,,3 4',
			'M1e 2',
			'M--1 2',
			'M.e1 2',
			'M0 0C1 2 3',
			'M0 0A1 1 0 2 0 1 1',
			'M0 0A1 1 0 0 0 1',
			'M0 0L',
			'M0 0 L 1 2 3'
		];
		for (const d of bad) expect(() => parsePathData(d), d).toThrow(PathDataError);
		try {
			parsePathData('M10 10 X');
		} catch (error) {
			expect(error).toBeInstanceOf(PathDataError);
			expect((error as PathDataError).index).toBe(7);
			expect((error as PathDataError).name).toBe('PathDataError');
		}
	});
});

describe('parsePathData numeric range (regressions)', () => {
	it('converts arcs with tiny finite radii (scaled up) and keeps the current point', () => {
		const commands = parsePathData('M0 0 A1e-170 1e-170 0 0 1 10 10 l5 0');
		expect(commands.at(-1)).toEqual({ type: 'L', x: 15, y: 10 });
		const arc = commands.slice(1, -1);
		expect(arc.length).toBeGreaterThan(0);
		expect(arc.every((command) => command.type === 'C')).toBe(true);
		expect(arc.at(-1)).toMatchObject({ x: 10, y: 10 });
		// Scaled radii make it a half circle of radius 5√2 around (5, 5), same as radius 1 would
		// (the direct formula leaves a sqrt(roundoff) ~1e-8 centre offset for radius 1, hence 6 digits).
		close(commands, parsePathData('M0 0 A1 1 0 0 1 10 10 l5 0'), 6);
	});

	it('converts arcs with huge finite radii to a near-straight curve that reaches the endpoint', () => {
		const commands = parsePathData('M0 0 A1e160 1e160 0 0 1 10 0');
		expect(commands.length).toBe(2);
		const arc = commands[1]!;
		expect(arc.type).toBe('C');
		expect(arc).toMatchObject({ x: 10, y: 0 });
		if (arc.type !== 'C') throw new Error('expected C');
		// The sagitta (~5e-159) is below double precision, so the curve lies on the chord.
		for (const value of [arc.x1, arc.x2]) {
			expect(value).toBeGreaterThanOrEqual(0);
			expect(value).toBeLessThanOrEqual(10);
		}
		expect(Math.abs(arc.y1)).toBeLessThan(1e-9);
		expect(Math.abs(arc.y2)).toBeLessThan(1e-9);
		expect(parsePathData('M0 0 A1e160 1e160 0 0 1 10 0 l5 0').at(-1)).toEqual({ type: 'L', x: 15, y: 0 });
	});

	it('scale-invariant arcs still match the regular formula for ordinary radii', () => {
		close(parsePathData('M0 0 A5 5 0 0 1 10 0'), parsePathData('M0 0 A5e-100 5e-100 0 0 1 10 0'));
	});

	it('throws PathDataError when accumulated coordinates overflow', () => {
		expect(() => parsePathData('M0 0 L1e308 0 l1e308 0')).toThrow(PathDataError);
		expect(() => parsePathData('M1e308 0 m1e308 0')).toThrow(PathDataError);
		expect(() => parsePathData('M0 0 c1e308 0 1e308 0 1e308 0 s1e308 0 1e308 0')).toThrow(PathDataError);
		expect(() => parsePathData('M0 0 a1 1 0 0 1 1e308 0 a1 1 0 0 1 1e308 0')).toThrow(PathDataError);
		try {
			parsePathData('M0 0 L1e308 0 l1e308 0');
		} catch (error) {
			expect((error as PathDataError).index).toBe(15);
		}
	});
});

describe('pathBounds', () => {
	it('uses cubic extrema, not control points', () => {
		expect(pathBounds('M0 0C0 -100 100 -100 100 0')).toEqual({ x: 0, y: -75, width: 100, height: 75 });
		const sideways = pathBounds('M0 0C-60 0 160 100 100 100');
		// x(t) = -180t + 840t² - 560t³ has extrema inside (0, 1) on both sides of the endpoints.
		const xs = [0, 100];
		for (const t of [(840 - Math.sqrt(840 * 840 - 3 * 560 * 180)) / (3 * 560), (840 + Math.sqrt(840 * 840 - 3 * 560 * 180)) / (3 * 560)]) {
			xs.push(-180 * t + 840 * t * t - 560 * t * t * t);
		}
		expect(sideways.x).toBeCloseTo(Math.min(...xs), 9);
		expect(sideways.width).toBeCloseTo(Math.max(...xs) - Math.min(...xs), 9);
		expect(sideways.x).toBeLessThan(0);
		expect(sideways.x + sideways.width).toBeGreaterThan(100);
		expect(sideways.y).toBe(0);
		expect(sideways.height).toBe(100);
	});

	it('uses quadratic extrema', () => {
		expect(pathBounds('M0 0Q50 100 100 0')).toEqual({ x: 0, y: 0, width: 100, height: 50 });
		expect(pathBounds('M0 0Q50 0 100 0')).toEqual({ x: 0, y: 0, width: 100, height: 0 });
	});

	it('covers lines, close paths and arcs', () => {
		expect(pathBounds('M10 10 L 30 50 L -5 20 Z')).toEqual({ x: -5, y: 10, width: 35, height: 40 });
		const arc = pathBounds('M100 0A100 100 0 0 1 0 100');
		expect(arc.x).toBeCloseTo(0, 9);
		expect(arc.y).toBeCloseTo(0, 9);
		expect(arc.width).toBeCloseTo(100, 9);
		expect(arc.height).toBeCloseTo(100, 9);
	});

	it('ignores moveto points that start nothing, except for move-only paths', () => {
		expect(pathBounds('M-100 -100 M10 10 L20 20')).toEqual({ x: 10, y: 10, width: 10, height: 10 });
		expect(pathBounds('M5 5 M 10 20')).toEqual({ x: 5, y: 5, width: 5, height: 15 });
		expect(pathBounds('')).toEqual({ x: 0, y: 0, width: 0, height: 0 });
		expect(pathBounds([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
	});

	it('accepts parsed commands and throws on malformed strings', () => {
		const commands: PathCommand[] = [
			{ type: 'M', x: 1, y: 1 },
			{ type: 'L', x: 4, y: 5 }
		];
		expect(pathBounds(commands)).toEqual({ x: 1, y: 1, width: 3, height: 4 });
		expect(() => pathBounds('M1')).toThrow(PathDataError);
	});
});
