import { describe, expect, it } from 'vitest';
import {
	CHROMA_CB_709,
	CHROMA_CR_709,
	COLOR_FILTER_RANGES,
	CommandError,
	IDENTITY_COLOR_MATRIX,
	MAX_FILTER_BLUR,
	MAX_FILTER_OFFSET,
	addFilter,
	applyColorMatrix,
	chromaDistance,
	chromaKeyPixel,
	chromaRamp,
	clearMask,
	colorAdjustmentMatrix,
	createStore,
	findNode,
	isIdentityColorMatrix,
	isNeutralFilter,
	maskBlocker,
	moveNode,
	multiplyColorMatrix,
	nodesMaskedBy,
	parseDocument,
	removeFilter,
	sceneMasks,
	setFilters,
	setMask,
	setNodeProps,
	updateFilter,
	type CFDocument,
	type CommandErrorCode,
	type DocumentStore,
	type Filter,
	type GroupNode,
	type Node,
	type PathNode
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function group(id: string, children: Node[], extra: Partial<GroupNode> = {}): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children, ...extra };
}

function path(id: string): PathNode {
	return { id, type: 'path', visible: true, locked: false, transform: { ...identity }, opacity: 1, d: 'M0 0 L10 0 L5 10 Z', fill: '#ffffff' };
}

function issuesOf(raw: unknown): string[] {
	const result = parseDocument(raw);
	return result.ok ? [] : result.issues.map((issue) => `${issue.path}: ${issue.message}`);
}

const close = (a: number, b: number, eps = 1e-12) => Math.abs(a - b) <= eps;

describe('colour matrices', () => {
	it('neutral adjustments give exactly the identity', () => {
		expect(colorAdjustmentMatrix({})).toEqual([...IDENTITY_COLOR_MATRIX]);
		expect(colorAdjustmentMatrix({ brightness: 1, contrast: 0, saturation: 0, hue: 0 })).toEqual([...IDENTITY_COLOR_MATRIX]);
	});

	it('composes B * C * S * H: hue first, then saturation, contrast and brightness last', () => {
		const pixel: [number, number, number, number] = [0.8, 0.2, 0.1, 1];
		const combined = applyColorMatrix(colorAdjustmentMatrix({ brightness: 0.5, contrast: 0.4, saturation: -0.5, hue: 120 }), pixel);
		let step = applyColorMatrix(colorAdjustmentMatrix({ hue: 120 }), pixel);
		step = applyColorMatrix(colorAdjustmentMatrix({ saturation: -0.5 }), step);
		step = applyColorMatrix(colorAdjustmentMatrix({ contrast: 0.4 }), step);
		step = applyColorMatrix(colorAdjustmentMatrix({ brightness: 0.5 }), step);
		combined.forEach((value, index) => expect(value).toBeCloseTo(step[index]!, 9));
		// The opposite order is measurably different, so the order is a real property.
		let reverse = applyColorMatrix(colorAdjustmentMatrix({ brightness: 0.5 }), pixel);
		reverse = applyColorMatrix(colorAdjustmentMatrix({ contrast: 0.4 }), reverse);
		expect(Math.abs(reverse[0] - combined[0])).toBeGreaterThan(0.05);
	});

	it('documents each adjustment: brightness multiplies, contrast pivots at 0.5, saturation -1 is the mean grey, hue rotates', () => {
		expect(applyColorMatrix(colorAdjustmentMatrix({ brightness: 0.5 }), [0.8, 0.4, 0.2, 1])).toEqual([0.4, 0.2, 0.1, 1]);
		const flat = applyColorMatrix(colorAdjustmentMatrix({ contrast: -1 }), [0.9, 0.1, 0.3, 1]);
		for (const value of flat.slice(0, 3)) expect(value).toBeCloseTo(0.5, 12);
		const grey = applyColorMatrix(colorAdjustmentMatrix({ saturation: -1 }), [0.9, 0.3, 0.3, 1]);
		for (const value of grey.slice(0, 3)) expect(value).toBeCloseTo(0.5, 12);
		const rotated = applyColorMatrix(colorAdjustmentMatrix({ hue: 120 }), [1, 0, 0, 1]);
		expect(rotated.map((value) => Math.round(value * 1000) / 1000)).toEqual([0, 1, 0, 1]);
		expect(isIdentityColorMatrix(colorAdjustmentMatrix({ hue: 360 }), 1e-12)).toBe(true);
	});

	it('multiplies affine matrices applying the right one first (offsets included)', () => {
		const addHalfRed = [...IDENTITY_COLOR_MATRIX];
		addHalfRed[4] = 0.5;
		const doubleRed = [...IDENTITY_COLOR_MATRIX];
		doubleRed[0] = 2;
		// double after adding: (r + 0.5) * 2
		expect(applyColorMatrix(multiplyColorMatrix(doubleRed, addHalfRed), [0.1, 0, 0, 1])[0]).toBeCloseTo(1, 12);
		expect(applyColorMatrix(multiplyColorMatrix(addHalfRed, doubleRed), [0.1, 0, 0, 1])[0]).toBeCloseTo(0.7, 12);
	});
});

describe('chroma key maths (RF-09)', () => {
	const green = [0, 1, 0] as const;
	const params = { key: green, similarity: 0.4, smoothness: 0.1, spill: 0 };

	it('uses BT.709 CbCr weights (Cb of blue and Cr of red are 0.5, grey has no chroma)', () => {
		expect(CHROMA_CB_709[2]).toBe(0.5);
		expect(CHROMA_CR_709[0]).toBe(0.5);
		expect(close(CHROMA_CB_709.reduce((a, b) => a + b), 0)).toBe(true);
		expect(close(CHROMA_CR_709.reduce((a, b) => a + b), 0)).toBe(true);
		expect(chromaDistance([0.2, 0.2, 0.2], [0.9, 0.9, 0.9])).toBeCloseTo(0, 12);
		expect(chromaDistance([0, 1, 0], [1, 0, 1])).toBeCloseTo(1.1915, 3);
	});

	it('removes the key colour and keeps far colours', () => {
		expect(chromaKeyPixel([0, 1, 0, 1], params)).toEqual([0, 1, 0, 0]);
		expect(chromaKeyPixel([0, 0.5, 0, 1], params)[3]).toBeLessThan(1);
		expect(chromaKeyPixel([1, 0, 0, 1], params)).toEqual([1, 0, 0, 1]);
		expect(chromaKeyPixel([0, 0, 0, 0], params)).toEqual([0, 0, 0, 0]);
	});

	it('alpha = a * smoothstep(similarity, similarity + smoothness, d); a hard step without smoothness', () => {
		const pixel = [0.3, 0.7, 0.2] as const;
		const d = chromaDistance(pixel, green);
		const t = (d - 0.2) / 0.3;
		const expected = Math.min(1, Math.max(0, t)) ** 2 * (3 - 2 * Math.min(1, Math.max(0, t)));
		expect(chromaKeyPixel([...pixel, 0.5], { key: green, similarity: 0.2, smoothness: 0.3, spill: 0 })[3]).toBeCloseTo(0.5 * expected, 12);
		expect(chromaKeyPixel([...pixel, 1], { key: green, similarity: d - 0.01, smoothness: 0, spill: 0 })[3]).toBe(1);
		expect(chromaKeyPixel([...pixel, 1], { key: green, similarity: d + 0.01, smoothness: 0, spill: 0 })[3]).toBe(0);
		expect(chromaRamp(0.5, 0, 0.5)).toBe(1);
		expect(chromaRamp(0.5, 0, 0.49)).toBe(0);
	});

	it('spill pulls key-tinted colours towards their luma and leaves far colours alone', () => {
		const fringe = [0.45, 0.75, 0.4, 1] as const;
		const off = chromaKeyPixel(fringe, { key: green, similarity: 0.2, smoothness: 0, spill: 0 });
		const on = chromaKeyPixel(fringe, { key: green, similarity: 0.2, smoothness: 0, spill: 0.5 });
		expect(off).toEqual([...fringe]);
		const saturation = (p: number[]) => Math.max(p[0]!, p[1]!, p[2]!) - Math.min(p[0]!, p[1]!, p[2]!);
		expect(saturation(on)).toBeLessThan(saturation(off) * 0.8);
		expect(on[3]).toBe(1);
		// Luma is preserved by the pull.
		const luma = (p: readonly number[]) => 0.2126 * p[0]! + 0.7152 * p[1]! + 0.0722 * p[2]!;
		expect(luma(on)).toBeCloseTo(luma(fringe), 12);
		expect(chromaKeyPixel([1, 0, 0, 1], { key: green, similarity: 0.2, smoothness: 0, spill: 0.5 })).toEqual([1, 0, 0, 1]);
	});

	it('an achromatic key cannot separate light from dark (documented limitation): white keys black text too', () => {
		const white = { key: [1, 1, 1] as const, similarity: 0.1, smoothness: 0.05, spill: 0 };
		for (const neutral of [[1, 1, 1], [0, 0, 0], [0.5, 0.5, 0.5], [0.2, 0.2, 0.25]] as const) {
			expect(chromaKeyPixel([...neutral, 1], white)[3], neutral.join(',')).toBe(0);
		}
		expect(chromaKeyPixel([1, 0, 0, 1], white)[3]).toBe(1);
	});

	it('all-zero parameters change nothing', () => {
		for (const pixel of [
			[0, 1, 0, 1],
			[0.3, 0.6, 0.1, 0.4]
		] as const) {
			expect(chromaKeyPixel(pixel, { key: green, similarity: 0, smoothness: 0, spill: 0 })).toEqual([...pixel]);
		}
	});
});

describe('isNeutralFilter', () => {
	it.each<[string, Filter, boolean]>([
		['zero blur', { type: 'blur', strength: 0 }, true],
		['blur', { type: 'blur', strength: 2 }, false],
		['animated zero blur', { type: 'blur', strength: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 10, value: 0 }] } }, true],
		['animated blur', { type: 'blur', strength: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 10, value: 3 }] } }, false],
		['empty colour', { type: 'color' }, true],
		['neutral colour', { type: 'color', brightness: 1, contrast: 0, saturation: 0, hue: 0 }, true],
		['brightness', { type: 'color', brightness: 1.1 }, false],
		['hue 360', { type: 'color', hue: 360 }, true],
		['identity matrix', { type: 'color_matrix', matrix: [...IDENTITY_COLOR_MATRIX] }, true],
		['matrix', { type: 'color_matrix', matrix: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0] }, false],
		['invisible shadow', { type: 'drop_shadow', color: '#000000', alpha: 0, blur: 4, offsetX: 4, offsetY: 4 }, true],
		['transparent shadow colour', { type: 'drop_shadow', color: '#00000000', alpha: 1, blur: 4, offsetX: 4, offsetY: 4 }, true],
		['shadow', { type: 'drop_shadow', color: '#000000', alpha: 0.5, blur: 4, offsetX: 4, offsetY: 4 }, false],
		['zero chroma key', { type: 'chroma_key', color: '#00ff00', similarity: 0, smoothness: 0, spill: 0 }, true],
		['chroma key', { type: 'chroma_key', color: '#00ff00', similarity: 0.4, smoothness: 0, spill: 0 }, false]
	])('%s', (_name, filter, neutral) => {
		expect(isNeutralFilter(filter)).toBe(neutral);
	});
});

describe('filter schema ranges', () => {
	const withFilters = (filters: unknown[]): unknown => doc([scene('s1', 1000, [rect('a', { filters: filters as Filter[] })])]);

	it('accepts the documented bounds', () => {
		expect(
			issuesOf(
				withFilters([
					{ type: 'blur', strength: MAX_FILTER_BLUR },
					{ type: 'color', brightness: COLOR_FILTER_RANGES.brightness[1], contrast: -1, saturation: -1, hue: -360 },
					{ type: 'drop_shadow', color: '#00000080', blur: 0, offsetX: -MAX_FILTER_OFFSET, offsetY: MAX_FILTER_OFFSET, alpha: 1 },
					{ type: 'chroma_key', color: '#00ff00', similarity: 1, smoothness: 0, spill: 1 }
				])
			)
		).toEqual([]);
	});

	it.each<[string, unknown, string]>([
		['negative blur', { type: 'blur', strength: -1 }, 'strength'],
		['huge blur', { type: 'blur', strength: MAX_FILTER_BLUR + 1 }, 'strength'],
		['huge animated blur', { type: 'blur', strength: { keyframes: [{ atMs: 0, value: 5000 }] } }, 'strength'],
		['negative brightness', { type: 'color', brightness: -0.5 }, 'brightness'],
		['contrast below -1', { type: 'color', contrast: -2 }, 'contrast'],
		['saturation below -1', { type: 'color', saturation: -1.5 }, 'saturation'],
		['hue beyond a turn', { type: 'color', hue: 400 }, 'hue'],
		['short matrix', { type: 'color_matrix', matrix: [1, 0, 0] }, 'matrix'],
		['shadow alpha', { type: 'drop_shadow', color: '#000000', blur: 0, offsetX: 0, offsetY: 0, alpha: 1.5 }, 'alpha'],
		['shadow offset', { type: 'drop_shadow', color: '#000000', blur: 0, offsetX: MAX_FILTER_OFFSET + 1, offsetY: 0, alpha: 1 }, 'offsetX'],
		['similarity', { type: 'chroma_key', color: '#00ff00', similarity: 1.2, smoothness: 0, spill: 0 }, 'similarity'],
		['smoothness', { type: 'chroma_key', color: '#00ff00', similarity: 0.2, smoothness: -0.1, spill: 0 }, 'smoothness'],
		['spill', { type: 'chroma_key', color: '#00ff00', similarity: 0.2, smoothness: 0, spill: 2 }, 'spill'],
		['key colour', { type: 'chroma_key', color: 'green', similarity: 0.2, smoothness: 0, spill: 0 }, 'color']
	])('rejects %s', (_name, filter, field) => {
		const issues = issuesOf(withFilters([filter]));
		expect(issues.length).toBeGreaterThan(0);
		expect(issues[0]).toContain(`scenes.0.layers.0.children.0.filters.0.${field}`);
	});

	it('rejects more than 8 filters', () => {
		expect(issuesOf(withFilters(Array.from({ length: 8 }, () => ({ type: 'blur', strength: 1 }))))).toEqual([]);
		// The node union reports a generic issue on the node for an over-long list.
		expect(issuesOf(withFilters(Array.from({ length: 9 }, () => ({ type: 'blur', strength: 1 }))))).toEqual(['scenes.0.layers.0.children.0: Invalid input']);
	});
});

// ---------------------------------------------------------------- commands

/** Store with a clock that jumps 10 s per call, so commands never coalesce unless a test wants it. */
function makeStore(value: CFDocument): DocumentStore {
	let t = 0;
	return createStore(value, { now: () => (t += 10_000) });
}

function roundTrip<T>(store: DocumentStore, run: () => T, label: string): T {
	const before = store.get();
	const entries = store.history().length;
	const result = run();
	const after = store.get();
	expect(after).not.toBe(before);
	expect(store.history().length).toBe(entries + 1);
	expect(store.history()[entries]!.label).toBe(label);
	expect(store.undo()).toBe(true);
	expect(store.get()).toEqual(before);
	expect(store.redo()).toBe(true);
	expect(store.get()).toEqual(after);
	expect(parseDocument(structuredClone(after)).ok).toBe(true);
	return result;
}

function expectFailure(store: DocumentStore, run: () => unknown, code: CommandErrorCode, message?: string): void {
	const before = store.get();
	const entries = store.history().length;
	let caught: unknown;
	try {
		run();
	} catch (error) {
		caught = error;
	}
	expect(caught).toBeInstanceOf(CommandError);
	expect((caught as CommandError).code).toBe(code);
	if (message !== undefined) expect((caught as CommandError).message).toContain(message);
	expect(store.get()).toBe(before);
	expect(store.history().length).toBe(entries);
}

function node(store: DocumentStore, id: string): Node {
	return findNode(store.get(), id)!.node;
}

const blur: Filter = { type: 'blur', strength: 4 };
const grade: Filter = { type: 'color', brightness: 1.2, saturation: -0.3 };
const shadow: Filter = { type: 'drop_shadow', color: '#000000', blur: 6, offsetX: 4, offsetY: 4, alpha: 0.5 };

describe('filter commands (RF-09)', () => {
	const fixture = () => doc([scene('s1', 1000, [rect('a'), rect('b', { filters: [blur, grade] })])]);

	it('setFilters replaces the list and [] removes the key', () => {
		const store = makeStore(fixture());
		roundTrip(store, () => setFilters(store, 'a', [shadow, blur]), 'set-filters');
		expect(node(store, 'a').filters).toEqual([shadow, blur]);
		expect(store.history().at(-1)!.target).toBe('a');
		roundTrip(store, () => setFilters(store, 'b', []), 'set-filters');
		expect('filters' in node(store, 'b')).toBe(false);
	});

	it('addFilter appends or inserts and returns the index', () => {
		const store = makeStore(fixture());
		expect(roundTrip(store, () => addFilter(store, 'a', blur), 'add-filter')).toBe(0);
		expect(roundTrip(store, () => addFilter(store, 'b', shadow, 0), 'add-filter')).toBe(0);
		expect(node(store, 'b').filters).toEqual([shadow, blur, grade]);
	});

	it('updateFilter merges fields, undefined removes one, and coalesces per filter', () => {
		const store = makeStore(fixture());
		roundTrip(store, () => updateFilter(store, 'b', 1, { hue: 45, saturation: undefined }), 'update-filter');
		expect(node(store, 'b').filters![1]).toEqual({ type: 'color', brightness: 1.2, hue: 45 });
		expect(store.history().at(-1)!.target).toBe('b:filters.1');
		let t = 0;
		const sliding = createStore(fixture(), { now: () => (t += 10) });
		for (const strength of [5, 6, 7]) updateFilter(sliding, 'b', 0, { strength });
		expect(sliding.history().length).toBe(1);
		expect(node(sliding, 'b').filters![0]).toEqual({ type: 'blur', strength: 7 });
		sliding.undo();
		expect(node(sliding, 'b').filters![0]).toEqual(blur);
	});

	it('removeFilter removes one, and the last one removes the key', () => {
		const store = makeStore(fixture());
		roundTrip(store, () => removeFilter(store, 'b', 0), 'remove-filter');
		expect(node(store, 'b').filters).toEqual([grade]);
		roundTrip(store, () => removeFilter(store, 'b', 0), 'remove-filter');
		expect('filters' in node(store, 'b')).toBe(false);
	});

	it('refuses bad filters, indexes and type changes without touching the document', () => {
		const store = makeStore(fixture());
		expectFailure(store, () => setFilters(store, 'zz', []), 'not_found');
		expectFailure(store, () => setFilters(store, 'a', [{ type: 'blur', strength: -1 }]), 'invalid', 'filter 0.strength');
		expectFailure(store, () => setFilters(store, 'a', [{ type: 'chroma_key', color: '#00ff00', similarity: 2, smoothness: 0, spill: 0 }]), 'invalid', 'similarity');
		expectFailure(store, () => setFilters(store, 'a', Array.from({ length: 9 }, () => blur)), 'invalid', 'at most 8');
		expectFailure(store, () => setFilters(store, 'a', [{ type: 'sepia' } as unknown as Filter]), 'invalid');
		expectFailure(store, () => addFilter(store, 'b', blur, 5), 'invalid');
		expectFailure(store, () => addFilter(store, 'b', { type: 'color', brightness: -1 }), 'invalid', 'filter 2.brightness');
		expectFailure(store, () => updateFilter(store, 'b', 0, { type: 'color' }), 'invalid', 'type cannot change');
		expectFailure(store, () => updateFilter(store, 'b', 0, { strength: 5000 }), 'invalid');
		expectFailure(store, () => updateFilter(store, 'b', 2, { strength: 1 }), 'not_found');
		expectFailure(store, () => removeFilter(store, 'a', 0), 'not_found');
		expectFailure(store, () => removeFilter(store, 'b', 1.5), 'not_found');
	});

	it('addFilter and removeFilter are one undo entry per call, even in quick succession', () => {
		let t = 0;
		const store = createStore(fixture(), { now: () => (t += 10) });
		addFilter(store, 'a', blur);
		addFilter(store, 'a', shadow);
		expect(store.history().map((entry) => [entry.label, entry.target])).toEqual([
			['add-filter', undefined],
			['add-filter', undefined]
		]);
		store.undo();
		expect(node(store, 'a').filters).toEqual([blur]);
		removeFilter(store, 'b', 0);
		removeFilter(store, 'b', 0);
		expect(store.history().length).toBe(3);
		store.undo();
		expect(node(store, 'b').filters).toEqual([grade]);
	});

	it('setNodeProps validates filters like setFilters', () => {
		const store = makeStore(fixture());
		expectFailure(store, () => setNodeProps(store, 'a', { filters: [{ type: 'blur', strength: 1e9 }] }), 'invalid', 'filter 0.strength');
		expectFailure(store, () => setNodeProps(store, 'a', { filters: [{ type: 'chroma_key', color: '#00ff00', similarity: 5, smoothness: -1, spill: 0 }] }), 'invalid', 'similarity');
		expectFailure(store, () => setNodeProps(store, 'a', { filters: 'blur' }), 'invalid');
		roundTrip(store, () => setNodeProps(store, 'a', { filters: [shadow] }), 'set-props');
		roundTrip(store, () => setNodeProps(store, 'b', { filters: undefined }), 'set-props');
		expect('filters' in node(store, 'b')).toBe(false);
	});

	it('copies the caller filter objects', () => {
		const store = makeStore(fixture());
		const mine: Filter = { type: 'blur', strength: 1 };
		setFilters(store, 'a', [mine]);
		mine.strength = 9;
		expect(node(store, 'a').filters).toEqual([{ type: 'blur', strength: 1 }]);
	});
});

describe('mask commands (RF-09)', () => {
	/** s1: photo, star, inner group (child c, pathy), masked x->star; l2: m (rect). s2: other. */
	const fixture = () => {
		const s1 = scene('s1', 1000, [
			rect('photo'),
			rect('star', { shape: 'star', points: 5 }),
			group('g', [rect('c'), path('pathy')]),
			rect('x', { mask: { nodeId: 'star' } }),
			rect('chain', { mask: { nodeId: 'c' } })
		]);
		s1.layers.push({ id: 'l2', name: 'Masks', visible: false, locked: false, opacity: 1, children: [rect('m', { shape: 'ellipse' })] });
		return doc([s1, scene('s2', 1000, [rect('other')])]);
	};

	it('maskBlocker reports each rule', () => {
		const value = fixture();
		expect(maskBlocker(value, 'photo', 'star')).toBeNull();
		expect(maskBlocker(value, 'photo', 'm')).toBeNull();
		expect(maskBlocker(value, 'photo', 'pathy')).toBeNull();
		expect(maskBlocker(value, 'g', 'm')).toBeNull();
		expect(maskBlocker(value, 'nope', 'star')).toBe('node-not-found');
		expect(maskBlocker(value, 'photo', 'nope')).toBe('target-not-found');
		expect(maskBlocker(value, 'photo', 'other')).toBe('other-scene');
		expect(maskBlocker(value, 'star', 'star')).toBe('self');
		expect(maskBlocker(value, 'c', 'g')).toBe('ancestor');
		expect(maskBlocker(value, 'g', 'pathy')).toBe('descendant');
		expect(maskBlocker(value, 'photo', 'g')).toBe('target-type');
		expect(maskBlocker(value, 'photo', 'x')).toBe('target-masked');
		expect(maskBlocker(value, 'star', 'm')).toBe('node-is-mask');
		expect(nodesMaskedBy(value, 'star')).toEqual(['x']);
	});

	it('setMask masks several nodes in one entry, inverse optional, replacing masks', () => {
		const store = makeStore(fixture());
		roundTrip(store, () => setMask(store, ['photo', 'x'], 'm'), 'set-mask');
		expect(node(store, 'photo').mask).toEqual({ nodeId: 'm' });
		expect(node(store, 'x').mask).toEqual({ nodeId: 'm' });
		roundTrip(store, () => setMask(store, 'photo', 'm', { inverse: true, label: 'use-as-mask' }), 'use-as-mask');
		expect(node(store, 'photo').mask).toEqual({ nodeId: 'm', inverse: true });
		expect(nodesMaskedBy(store.get(), 'm')).toEqual(['photo', 'x']);
	});

	it('setMask refuses every broken rule and leaves the document alone', () => {
		const store = makeStore(fixture());
		expectFailure(store, () => setMask(store, [], 'm'), 'invalid');
		expectFailure(store, () => setMask(store, ['photo', 'nope'], 'm'), 'not_found', 'node "nope"');
		expectFailure(store, () => setMask(store, 'photo', 'nope'), 'not_found', 'mask target "nope"');
		expectFailure(store, () => setMask(store, 'photo', 'other'), 'invalid', 'another scene');
		expectFailure(store, () => setMask(store, ['photo', 'm'], 'm'), 'invalid', 'cannot mask itself');
		expectFailure(store, () => setMask(store, 'g', 'c'), 'invalid', 'inside it');
		expectFailure(store, () => setMask(store, 'photo', 'g'), 'invalid', 'shape or path');
		expectFailure(store, () => setMask(store, 'photo', 'x'), 'invalid', 'mask of its own');
		expectFailure(store, () => setMask(store, 'star', 'm'), 'invalid', 'mask target of another node');
	});

	it('the commands never create chains or cycles', () => {
		const store = makeStore(fixture());
		setMask(store, 'photo', 'm');
		// photo is masked: it cannot become a target; m is a target: it cannot be masked.
		expectFailure(store, () => setMask(store, 'star', 'photo'), 'invalid');
		expectFailure(store, () => setMask(store, 'm', 'star'), 'invalid');
	});

	it('setNodeProps validates masks like setMask (after merging into the current mask)', () => {
		const store = makeStore(fixture());
		expectFailure(store, () => setNodeProps(store, 'photo', { mask: { nodeId: 'photo' } }), 'invalid', 'cannot mask itself');
		expectFailure(store, () => setNodeProps(store, 'photo', { mask: { nodeId: 'nope' } }), 'not_found', 'mask target "nope"');
		expectFailure(store, () => setNodeProps(store, 'photo', { mask: { nodeId: 'other' } }), 'invalid', 'another scene');
		expectFailure(store, () => setNodeProps(store, 'g', { mask: { nodeId: 'c' } }), 'invalid', 'inside it');
		expectFailure(store, () => setNodeProps(store, 'star', { mask: { nodeId: 'm' } }), 'invalid', 'mask target of another node');
		expectFailure(store, () => setNodeProps(store, 'photo', { mask: { nodeId: 7 } }), 'invalid', 'nodeId');
		expectFailure(store, () => setNodeProps(store, 'x', { mask: { inverse: 'yes' } }), 'invalid', 'inverse');
		expectFailure(store, () => setNodeProps(store, 'photo', { mask: 'star' }), 'invalid');
		roundTrip(store, () => setNodeProps(store, 'photo', { mask: { nodeId: 'm' } }), 'set-props');
		// A partial patch merges into the current mask.
		roundTrip(store, () => setNodeProps(store, 'x', { mask: { inverse: true } }), 'set-props');
		expect(node(store, 'x').mask).toEqual({ nodeId: 'star', inverse: true });
		roundTrip(store, () => setNodeProps(store, 'x', { mask: undefined }), 'set-props');
		expect('mask' in node(store, 'x')).toBe(false);
	});

	it('sceneMasks resolves the masks that take effect (chains, invalid targets) like the renderer', () => {
		const value = doc([
			scene('s1', 1000, [
				rect('a', { mask: { nodeId: 'b' } }),
				rect('b', { mask: { nodeId: 'c' } }),
				rect('c'),
				rect('d', { mask: { nodeId: 'g' } }),
				group('g', [rect('e', { mask: { nodeId: 'g' } })]),
				rect('f', { mask: { nodeId: 'f', inverse: true } }),
				rect('h', { mask: { nodeId: 'ghost' } })
			])
		]);
		const { links, targets } = sceneMasks(value.scenes[0]!);
		// b is a target, so its own mask is ignored (no chains), but c is still not drawn.
		expect([...links]).toEqual([['a', { nodeId: 'b' }]]);
		expect([...targets].sort()).toEqual(['b', 'c']);
	});

	it('moveNode clears the mask of a group when its target moves inside it (one entry)', () => {
		const value = doc([scene('s1', 1000, [group('g', [rect('inner')], { mask: { nodeId: 't' } }), rect('t'), rect('u', { mask: { nodeId: 't' } })])]);
		const store = makeStore(value);
		expect(maskBlocker(store.get(), 'g', 't')).toBeNull();
		roundTrip(store, () => moveNode(store, 't', { sceneId: 's1', layerId: 's1-layer', groupId: 'g' }), 'move-node');
		expect(findNode(store.get(), 't')!.groupPath).toEqual(['g']);
		expect('mask' in node(store, 'g')).toBe(false);
		// Other nodes masked by t keep their mask.
		expect(node(store, 'u').mask).toEqual({ nodeId: 't' });
		expect(sceneMasks(store.get().scenes[0]!).links.get('u')).toEqual({ nodeId: 't' });
		// A move that breaks nothing keeps every mask.
		const plain = makeStore(doc([scene('s1', 1000, [group('g', [rect('inner')], { mask: { nodeId: 't' } }), rect('t'), rect('v')])]));
		moveNode(plain, 'v', { sceneId: 's1', layerId: 's1-layer', groupId: 'g' });
		expect(node(plain, 'g').mask).toEqual({ nodeId: 't' });
	});

	it('clearMask removes masks in one entry and skips nodes without one', () => {
		const store = makeStore(fixture());
		roundTrip(store, () => clearMask(store, ['x', 'chain', 'photo']), 'clear-mask');
		expect('mask' in node(store, 'x')).toBe(false);
		expect('mask' in node(store, 'chain')).toBe(false);
		expectFailure(store, () => clearMask(store, ['x', 'nope']), 'not_found');
		const entries = store.history().length;
		clearMask(store, 'photo', { label: 'release-mask' });
		expect(store.history().length).toBe(entries);
	});
});
