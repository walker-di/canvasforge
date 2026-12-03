// CF-307: procedural nodes (bar chart, particles, spectrum) and node effects.
import { describe, expect, it } from 'vitest';
import {
	CommandError,
	EFFECT_AMOUNT_RANGES,
	EFFECT_PHASE_PRESETS,
	EFFECT_PRESETS,
	MAX_CHART_VALUES,
	MAX_EFFECTS,
	MAX_PARTICLES,
	MAX_SPECTRUM_BARS,
	PROCEDURAL_PARAMS,
	PROCEDURAL_PRESETS,
	SEED_RANGE,
	addEffect,
	applyTemplateVariables,
	chartValues,
	createStore,
	defaultProceduralParams,
	effectAmount,
	effectIssues,
	effectSpans,
	evalEffects,
	hashSeed,
	listTemplateVariables,
	mulberry32,
	nextSeed,
	nodeIssues,
	parseDocument,
	proceduralParam,
	proceduralParamIssue,
	proceduralParamIssues,
	proceduralClipsToBox,
	proceduralPrimitives,
	proceduralTime,
	removeEffect,
	removeVariable,
	renameVariable,
	resolveTemplate,
	seedFromString,
	setEffects,
	setNodeProps,
	setNodesProps,
	spectrumLevels,
	splitProceduralList,
	updateEffect,
	type CommandErrorCode,
	type DocumentStore,
	type EffectRef,
	type ProceduralNode,
	type ProceduralPreset
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function procedural(preset: ProceduralPreset, params: ProceduralNode['params'] = {}, extra: Partial<ProceduralNode> = {}): ProceduralNode {
	return { id: `p-${preset}`, type: 'procedural', visible: true, locked: false, transform: { ...identity }, opacity: 1, width: 400, height: 300, preset, seed: 7, params, ...extra };
}

function expectCode(fn: () => unknown, code: CommandErrorCode): void {
	try {
		fn();
	} catch (error) {
		expect(error).toBeInstanceOf(CommandError);
		expect((error as CommandError).code).toBe(code);
		return;
	}
	throw new Error('expected a CommandError');
}

describe('seeded PRNG', () => {
	it('mulberry32 repeats for a seed and stays in [0, 1)', () => {
		const a = mulberry32(42);
		const b = mulberry32(42);
		const values = Array.from({ length: 1000 }, () => a());
		expect(Array.from({ length: 1000 }, () => b())).toEqual(values);
		for (const value of values) expect(value >= 0 && value < 1).toBe(true);
		expect(mulberry32(43)()).not.toBe(values[0]);
	});

	it('hashSeed mixes every part (order, high bits, count) and is a uint32', () => {
		const h = hashSeed(1, 2, 3);
		expect(h).toBe(hashSeed(1, 2, 3));
		expect(Number.isInteger(h) && h >= 0 && h < 2 ** 32).toBe(true);
		expect(hashSeed(3, 2, 1)).not.toBe(h);
		expect(hashSeed(1, 2)).not.toBe(hashSeed(1, 2, 0));
		expect(hashSeed(2 ** 33)).not.toBe(hashSeed(0));
		expect(hashSeed(Number.NaN)).toBe(hashSeed(0));
	});

	it('nextSeed and seedFromString are stable, in range and change the seed', () => {
		for (const seed of [0, 1, 7, 999_999, -5, 2 ** 31 - 1]) {
			const next = nextSeed(seed);
			expect(next).toBe(nextSeed(seed));
			expect(next).not.toBe(seed);
			expect(Number.isInteger(next) && next >= 0 && next < SEED_RANGE).toBe(true);
		}
		expect(seedFromString('node-1')).toBe(seedFromString('node-1'));
		expect(seedFromString('node-1')).not.toBe(seedFromString('node-2'));
		expect(seedFromString('')).toBeLessThan(SEED_RANGE);
	});
});

describe('procedural params', () => {
	it('documents a default for every param that passes its own check', () => {
		for (const preset of PROCEDURAL_PRESETS) {
			const defaults = defaultProceduralParams(preset);
			expect(Object.keys(defaults).sort()).toEqual(Object.keys(PROCEDURAL_PARAMS[preset]).sort());
			expect(proceduralParamIssues(preset, defaults)).toEqual([]);
			for (const [key, spec] of Object.entries(PROCEDURAL_PARAMS[preset])) expect(proceduralParamIssue(spec, defaults[key]), `${preset}.${key}`).toBeUndefined();
		}
		expect(Object.isFrozen(PROCEDURAL_PARAMS)).toBe(true);
		expect(Object.isFrozen(PROCEDURAL_PARAMS['bar-chart'])).toBe(true);
	});

	it('reports unknown keys, wrong types, ranges, integers, colours, choices and lists', () => {
		const keys = (preset: ProceduralPreset, params: unknown): string[] => proceduralParamIssues(preset, params).map((issue) => issue.key);
		expect(keys('particles', { nope: 1 })).toEqual(['nope']);
		expect(keys('particles', { count: 'many' })).toEqual(['count']);
		expect(keys('particles', { count: MAX_PARTICLES + 1 })).toEqual(['count']);
		expect(keys('particles', { count: 1.5 })).toEqual(['count']);
		expect(keys('particles', { count: Number.NaN })).toEqual(['count']);
		expect(keys('particles', { emitter: 'cone' })).toEqual(['emitter']);
		expect(keys('bar-chart', { axisColor: 'red' })).toEqual(['axisColor']);
		expect(keys('bar-chart', { values: '1, two, 3' })).toEqual(['values']);
		expect(keys('bar-chart', { values: Array.from({ length: MAX_CHART_VALUES + 1 }, () => '1').join(',') })).toEqual(['values']);
		expect(keys('bar-chart', { colors: '#ff0000, nope' })).toEqual(['colors']);
		expect(keys('spectrum', { bars: 0 })).toEqual(['bars']);
		expect(keys('spectrum', { bars: MAX_SPECTRUM_BARS })).toEqual([]);
		// `{{name}}` items are allowed in lists (resolved by the template), as whole items.
		expect(keys('bar-chart', { values: '1, {{sales}}, 3', labels: '{{a}}, b' })).toEqual([]);
		expect(keys('bar-chart', { values: '1, {{ sales }}' })).toEqual([]);
		expect(keys('bar-chart', { values: 'abc {{x}}, 3' })).toEqual(['values']);
		expect(keys('bar-chart', { values: '5{{x}}, 3' })).toEqual(['values']);
		expect(keys('bar-chart', { colors: '{{brand}}' })).toEqual([]);
		expect(keys('particles', { colors: '#ffffff, {{brand}}' })).toEqual([]);
		expect(keys('particles', { colors: 'x{{brand}}' })).toEqual(['colors']);
		expect(keys('bar-chart', { values: '' })).toEqual([]);
		expect(proceduralParamIssues('pie', {})).not.toEqual([]);
		expect(proceduralParamIssues('particles', null)).not.toEqual([]);
	});

	it('reads params with defaults, clamping and rounding', () => {
		const node = procedural('particles', { count: 99_999, speed: 'fast', emitter: 'cone', size: 3 });
		expect(proceduralParam(node, 'count')).toBe(MAX_PARTICLES);
		expect(proceduralParam(node, 'speed')).toBe(PROCEDURAL_PARAMS.particles.speed!.default);
		expect(proceduralParam(node, 'emitter')).toBe('area');
		expect(proceduralParam(node, 'size')).toBe(3);
		expect(proceduralParam(procedural('particles', { count: 10.6 }), 'count')).toBe(11);
		expect(splitProceduralList(' a , b,,c ')).toEqual(['a', 'b', '', 'c']);
		expect(splitProceduralList('')).toEqual([]);
	});

	it('keeps loading older documents: parseDocument and nodeIssues stay lenient, drawing clamps (review)', () => {
		const legacy = procedural('particles', { count: 5000, foo: 1, emitter: 'cone' });
		expect(nodeIssues(legacy)).toEqual([]);
		const parsed = parseDocument(doc([scene('s', 1000, [legacy])]));
		expect(parsed.ok).toBe(true);
		// The params stay as stored; drawing reads them leniently (count clamped, emitter defaulted).
		const loaded = parsed.ok ? (parsed.value.scenes[0]!.layers[0]!.children[0] as ProceduralNode) : legacy;
		expect(loaded.params).toEqual({ count: 5000, foo: 1, emitter: 'cone' });
		expect(proceduralParam(loaded, 'count')).toBe(MAX_PARTICLES);
		expect(proceduralParam(loaded, 'emitter')).toBe('area');
		// The schema's own limits still hold.
		expect(parseDocument(doc([scene('s', 1000, [procedural('spectrum', { shape: 'x'.repeat(501) })])])).ok).toBe(false);
	});

	it('is enforced by the editing commands on the params they write, not on older ones (review)', () => {
		const s = createStore(doc([scene('s', 1000, [procedural('particles', { count: 5000, foo: 1 })])]));
		const node = () => s.get().scenes[0]!.layers[0]!.children[0] as ProceduralNode;
		expectCode(() => setNodeProps(s, 'p-particles', { params: { count: -1 } }), 'invalid');
		expectCode(() => setNodesProps(s, [{ id: 'p-particles', patch: { params: { bogus: 1 } } }]), 'invalid');
		expectCode(() => setNodesProps(s, [{ id: 'p-particles', patch: { params: { emitter: 'cone' } } }]), 'invalid');
		// Moving the node or writing a valid param keeps the older params as they are.
		setNodesProps(s, [{ id: 'p-particles', patch: { transform: { ...identity, x: 5 } } }]);
		setNodesProps(s, [{ id: 'p-particles', patch: { params: { size: 3 } } }]);
		setNodeProps(s, 'p-particles', { params: { speed: 10 } });
		expect(node().params).toEqual({ count: 5000, foo: 1, size: 3, speed: 10 });
		// A preset change checks every param the node keeps.
		expectCode(() => setNodesProps(s, [{ id: 'p-particles', patch: { preset: 'spectrum' } }]), 'invalid');
		setNodesProps(s, [{ id: 'p-particles', patch: { preset: 'spectrum', params: { count: undefined, foo: undefined, size: undefined, speed: 2 } } }]);
		expect(node()).toMatchObject({ preset: 'spectrum', params: { speed: 2 } });
	});
});

describe('proceduralPrimitives', () => {
	const presets: ProceduralNode[] = [
		procedural('bar-chart', { labels: 'A, B, C, D, E' }),
		procedural('particles', { count: 300 }),
		procedural('spectrum', { shape: 'bars' }),
		procedural('spectrum', { shape: 'mirror' }),
		procedural('spectrum', { shape: 'wave' })
	];

	it('is deterministic across out-of-order seeks', () => {
		const times = [0, 16, 500, 1234, 2999, 10_000, 59_999];
		for (const node of presets) {
			const forward = times.map((t) => JSON.stringify(proceduralPrimitives(node, t)));
			const shuffled = [5, 2, 6, 0, 3, 1, 4].map((index) => [index, JSON.stringify(proceduralPrimitives(node, times[index]!))] as const);
			for (const [index, frame] of shuffled) expect(frame, `${node.preset} @ ${times[index]}`).toBe(forward[index]);
			expect(JSON.stringify(proceduralPrimitives(structuredClone(node), 1234))).toBe(forward[3]);
		}
	});

	it('changes with the seed (particles, spectrum) and with time', () => {
		for (const node of presets.slice(1)) {
			const a = JSON.stringify(proceduralPrimitives(node, 700));
			expect(JSON.stringify(proceduralPrimitives({ ...node, seed: 8 }, 700))).not.toBe(a);
			expect(JSON.stringify(proceduralPrimitives(node, 900))).not.toBe(a);
		}
	});

	it('draws a bar per value with label texts, growing from the clip start', () => {
		const node = procedural('bar-chart', { values: '1, 2, 4', labels: 'a, b, c', growMs: 1000, staggerMs: 0, axis: 'none' });
		const full = proceduralPrimitives(node, 5000);
		const bars = full.primitives.filter((p) => p.kind === 'rect');
		expect(bars).toHaveLength(3);
		expect(full.primitives.filter((p) => p.kind === 'text').map((p) => p.kind === 'text' && p.text)).toEqual(['a', 'b', 'c']);
		const heights = bars.map((p) => (p.kind === 'rect' ? p.height : 0));
		expect(heights[1]! / heights[0]!).toBeCloseTo(2, 5);
		expect(heights[2]! / heights[0]!).toBeCloseTo(4, 5);
		for (const bar of bars) if (bar.kind === 'rect') expect(bar.x >= 0 && bar.x + bar.width <= node.width && bar.y >= 0 && bar.y + bar.height <= node.height).toBe(true);
		expect(proceduralPrimitives(node, 0).primitives.filter((p) => p.kind === 'rect')).toHaveLength(0);
		const half = proceduralPrimitives(node, 300).primitives.filter((p) => p.kind === 'rect');
		expect(half[2]!.kind === 'rect' && half[2]!.height).toBeLessThan(heights[2]!);
		// Time is relative to the node's clip window.
		const clipped = { ...node, clip: { startMs: 2000, durationMs: 3000 } };
		expect(proceduralTime(clipped, 2500)).toBe(500);
		expect(JSON.stringify(proceduralPrimitives(clipped, 2500))).toBe(JSON.stringify(proceduralPrimitives(node, 500)));
		expect(proceduralTime(node, Number.NaN)).toBe(0);
	});

	it('draws negative values below the baseline and unparsable items as 0', () => {
		const node = procedural('bar-chart', { values: '2, -2, {{x}}', growMs: 0, axis: 'baseline' });
		expect(chartValues(node)).toEqual([2, -2, 0]);
		const rects = proceduralPrimitives(node, 0).primitives.filter((p) => p.kind === 'rect');
		expect(rects).toHaveLength(3); // two bars and the axis
		const [up, down] = rects as [Extract<(typeof rects)[number], { kind: 'rect' }>, Extract<(typeof rects)[number], { kind: 'rect' }>];
		expect(up.y + up.height).toBeCloseTo(down.y, 5);
	});

	it('handles empty values, zero or bad sizes and huge counts', () => {
		expect(proceduralPrimitives(procedural('bar-chart', { values: '' }), 1000).primitives).toEqual([]);
		for (const preset of PROCEDURAL_PRESETS) {
			expect(proceduralPrimitives(procedural(preset, {}, { width: 0 }), 1000).primitives).toEqual([]);
			expect(proceduralPrimitives(procedural(preset, {}, { height: -5 }), 1000).primitives).toEqual([]);
			expect(proceduralPrimitives(procedural(preset, {}, { width: Number.NaN }), 1000).primitives).toEqual([]);
		}
		const huge = proceduralPrimitives(procedural('particles', { count: 1e9, fade: 0, lifetimeMs: 60_000, speed: 0, emitter: 'area' }), 0);
		expect(huge.primitives.length).toBeLessThanOrEqual(MAX_PARTICLES);
		expect(huge.primitives.length).toBeGreaterThan(MAX_PARTICLES * 0.9);
		expect(spectrumLevels(1, 1e9, 0, 1, 0)).toHaveLength(MAX_SPECTRUM_BARS);
		expect(proceduralPrimitives(procedural('particles', { count: 0 }), 500).primitives).toEqual([]);
	});

	it('keeps particles in the box (clip) with alpha in 0..1', () => {
		const frame = proceduralPrimitives(procedural('particles', { count: 300, gravity: 400 }), 1500);
		expect(frame.clip).toBe(true);
		expect(frame.primitives.length).toBeGreaterThan(50);
		for (const p of frame.primitives) {
			expect(p.alpha >= 0 && p.alpha <= 1).toBe(true);
			expect(p.color).toMatch(/^#[0-9a-f]{6}$/);
			if (p.kind === 'circle') expect(p.x + p.r >= 0 && p.x - p.r <= 400 && p.y + p.r >= 0 && p.y - p.r <= 300).toBe(true);
		}
		const squares = proceduralPrimitives(procedural('particles', { count: 50, shape: 'square' }), 1500).primitives;
		expect(squares.every((p) => p.kind === 'rect')).toBe(true);
	});

	it('keeps the wave caps inside the box and clips labelled charts (review)', () => {
		const wave = proceduralPrimitives(procedural('spectrum', { bars: 256, shape: 'wave', lineWidth: 3 }, { width: 100 }), 800);
		const line = wave.primitives[0]!;
		expect(line.kind).toBe('polyline');
		if (line.kind === 'polyline') {
			const xs = line.points.filter((_, i) => i % 2 === 0);
			expect(Math.min(...xs) - line.width / 2).toBeGreaterThanOrEqual(-1e-9);
			expect(Math.max(...xs) + line.width / 2).toBeLessThanOrEqual(100 + 1e-9);
		}
		const narrow = proceduralPrimitives(procedural('spectrum', { bars: 4, shape: 'wave', lineWidth: 20 }, { width: 10 }), 0).primitives[0]!;
		expect(narrow.kind === 'polyline' && narrow.points.filter((_, i) => i % 2 === 0).every((x) => x === 5)).toBe(true);
		const labelled = procedural('bar-chart', { values: '1, 2, 3, 4, 5, 6', labels: 'January, February, March, April, May, June' }, { width: 60 });
		expect(proceduralPrimitives(labelled, 0).clip).toBe(true);
		expect(proceduralClipsToBox(labelled)).toBe(true);
		expect(proceduralPrimitives(procedural('bar-chart', { values: '1, 2' }), 0).clip).toBe(false);
		expect(proceduralPrimitives(procedural('spectrum', { shape: 'wave' }), 0).clip).toBe(false);
	});

	it('draws spectrum bars, a mirror and a wave within the box', () => {
		const bars = proceduralPrimitives(procedural('spectrum', { bars: 16, shape: 'bars' }), 800).primitives;
		expect(bars).toHaveLength(16);
		const mirror = proceduralPrimitives(procedural('spectrum', { bars: 16, shape: 'mirror' }), 800).primitives;
		expect(mirror).toHaveLength(16);
		for (const p of [...bars, ...mirror]) if (p.kind === 'rect') expect(p.y >= -1e-9 && p.y + p.height <= 300 + 1e-9).toBe(true);
		const wave = proceduralPrimitives(procedural('spectrum', { bars: 16, shape: 'wave' }), 800).primitives;
		expect(wave.every((p) => p.kind === 'polyline')).toBe(true);
		const levels = spectrumLevels(7, 32, 800, 1, 0.05);
		for (const level of levels) expect(level >= 0.05 && level <= 1).toBe(true);
		// Speed 0 holds still.
		expect(spectrumLevels(7, 32, 0, 0, 0.05)).toEqual(spectrumLevels(7, 32, 5000, 0, 0.05));
	});
});

describe('effects', () => {
	it('validates effects per phase, ms and amount range', () => {
		expect(effectIssues({ phase: 'in', preset: 'fade', durationMs: 500 })).toEqual([]);
		expect(effectIssues({ phase: 'loop', preset: 'slide_up' }).map((issue) => issue.path)).toEqual(['preset']);
		expect(effectIssues({ phase: 'in', preset: 'zoom', amount: 99 }).map((issue) => issue.path)).toEqual(['amount']);
		expect(effectIssues({ phase: 'in', preset: 'typewriter', amount: 1 }).map((issue) => issue.path)).toEqual(['amount']);
		expect(effectIssues({ phase: 'in', preset: 'fade', durationMs: 1.5 })).not.toEqual([]);
		expect(effectIssues({ phase: 'in', preset: 'fade', extra: 1 })).not.toEqual([]);
		expect(effectIssues(null)).not.toEqual([]);
		for (const phase of ['in', 'loop', 'out'] as const) for (const preset of EFFECT_PHASE_PRESETS[phase]) expect(EFFECT_PRESETS).toContain(preset);
		for (const [preset, range] of Object.entries(EFFECT_AMOUNT_RANGES)) {
			if (!range) continue;
			const phase = (['in', 'loop', 'out'] as const).find((item) => (EFFECT_PHASE_PRESETS[item] as readonly string[]).includes(preset))!;
			const amount = effectAmount({ phase, preset: preset as EffectRef['preset'] });
			expect(amount >= range[0] && amount <= range[1], preset).toBe(true);
		}
	});

	it('places spans in the node window', () => {
		const node = rect('a', {
			effects: [
				{ phase: 'in', preset: 'fade', durationMs: 400, delayMs: 100 },
				{ phase: 'loop', preset: 'pulse', durationMs: 1000 },
				{ phase: 'out', preset: 'zoom', durationMs: 600 }
			]
		});
		expect(effectSpans(node, 3000).map((span) => [span.phase, span.startMs, span.endMs])).toEqual([
			['in', 100, 500],
			['loop', 0, 3000],
			['out', 2400, 3000]
		]);
		const clipped = { ...node, clip: { startMs: 1000, durationMs: 1000 } };
		expect(effectSpans(clipped, 3000).map((span) => [span.startMs, span.endMs])).toEqual([
			[1100, 1500],
			[1000, 2000],
			[1400, 2000]
		]);
		// Out effect whose clip ends past sceneDurationMs computes from unclamped end then clamps to scene window.
		const clippedPastEnd = rect('c', {
			clip: { startMs: 1000, durationMs: 2500 },
			effects: [{ phase: 'out', preset: 'fade', durationMs: 1000, delayMs: 200 }]
		});
		expect(effectSpans(clippedPastEnd, 3000).map((span) => [span.startMs, span.endMs])).toEqual([[2300, 3000]]);
		expect(effectSpans(rect('b'), 3000)).toEqual([]);
	});

	function store(): DocumentStore {
		return createStore(doc([scene('s', 3000, [rect('a'), procedural('particles', { count: 10 })])]));
	}

	it('adds, updates, reorders and removes effects, one undo step each, validated', () => {
		const s = store();
		const base = s.history().length;
		expect(addEffect(s, 'a', { phase: 'in', preset: 'fade', durationMs: 500 })).toBe(0);
		expect(addEffect(s, 'a', { phase: 'out', preset: 'zoom' })).toBe(1);
		expect(s.history().length).toBe(base + 2);
		updateEffect(s, 'a', 0, { durationMs: 800 });
		updateEffect(s, 'a', 0, { durationMs: 900 });
		// Edits of one field of one effect coalesce into one step.
		expect(s.history().length).toBe(base + 3);
		const node = () => s.get().scenes[0]!.layers[0]!.children[0]!;
		expect(node().effects).toEqual([
			{ phase: 'in', preset: 'fade', durationMs: 900 },
			{ phase: 'out', preset: 'zoom' }
		]);
		updateEffect(s, 'a', 0, { durationMs: undefined, delayMs: 200 });
		expect(node().effects![0]).toEqual({ phase: 'in', preset: 'fade', delayMs: 200 });
		setEffects(s, 'a', [...node().effects!].reverse());
		expect(node().effects!.map((effect) => effect.phase)).toEqual(['out', 'in']);
		removeEffect(s, 'a', 0);
		expect(node().effects).toEqual([{ phase: 'in', preset: 'fade', delayMs: 200 }]);
		expect(s.undo()).toBe(true);
		expect(node().effects!.map((effect) => effect.phase)).toEqual(['out', 'in']);
		expectCode(() => addEffect(s, 'a', { phase: 'loop', preset: 'typewriter' } as EffectRef), 'invalid');
		expectCode(() => updateEffect(s, 'a', 0, { amount: 99 }), 'invalid');
		expectCode(() => updateEffect(s, 'a', 9, { amount: 1 }), 'not_found');
		expectCode(() => removeEffect(s, 'missing', 0), 'not_found');
		expectCode(() => setEffects(s, 'a', Array.from({ length: MAX_EFFECTS + 1 }, () => ({ phase: 'in' as const, preset: 'fade' as const }))), 'invalid');
	});

	it('lets older out-of-range effects stay while other effects are added, edited and reordered (review)', () => {
		const legacy = [
			{ phase: 'in', preset: 'fade', amount: 2 },
			{ phase: 'in', preset: 'float' }
		] as EffectRef[];
		const parsed = parseDocument(doc([scene('s', 3000, [rect('r', { effects: legacy })])]));
		expect(parsed.ok).toBe(true);
		const s = createStore(parsed.ok ? parsed.value : doc([]));
		const node = () => s.get().scenes[0]!.layers[0]!.children[0]!;
		expect(addEffect(s, 'r', { phase: 'loop', preset: 'pulse' })).toBe(2);
		updateEffect(s, 'r', 2, { durationMs: 900 });
		// A field of the older effect the patch does not touch is not rechecked.
		updateEffect(s, 'r', 0, { durationMs: 700 });
		setEffects(s, 'r', [...node().effects!].reverse());
		expect(node().effects).toEqual([
			{ phase: 'loop', preset: 'pulse', durationMs: 900 },
			{ phase: 'in', preset: 'float' },
			{ phase: 'in', preset: 'fade', amount: 2, durationMs: 700 }
		]);
		// What an edit writes is still checked.
		expectCode(() => updateEffect(s, 'r', 2, { amount: 3 }), 'invalid');
		expectCode(() => updateEffect(s, 'r', 1, { phase: 'out' }), 'invalid');
		expectCode(() => addEffect(s, 'r', { phase: 'in', preset: 'fade', amount: 2 }), 'invalid');
		expectCode(() => setEffects(s, 'r', [{ phase: 'out', preset: 'pulse' }]), 'invalid');
		updateEffect(s, 'r', 1, { preset: 'bounce' });
		expect(node().effects![1]).toEqual({ phase: 'in', preset: 'bounce' });
	});

	it('applies effects to procedural nodes like any node', () => {
		const node = procedural('particles', { count: 10 }, { effects: [{ phase: 'in', preset: 'fade', durationMs: 1000 }] });
		expect(evalEffects(node, 500, 3000).opacityMul).toBeGreaterThan(0);
		expect(evalEffects(node, 500, 3000).opacityMul).toBeLessThan(1);
		expect(evalEffects(node, 1000, 3000).opacityMul).toBe(1);
	});
});

describe('procedural nodes and template variables', () => {
	const template = () =>
		doc([scene('s', 3000, [procedural('bar-chart', { values: '1, {{sales}}, 3', labels: '{{first}}, b, c' })])], {
			variables: { sales: { type: 'text', default: '5' }, first: { type: 'text', default: 'Q1' } }
		});

	it('lists, resolves and validates placeholders in params', () => {
		expect(listTemplateVariables(template())).toEqual(['first', 'sales']);
		const preview = resolveTemplate(template(), null).scenes[0]!.layers[0]!.children[0] as ProceduralNode;
		expect(preview.params).toMatchObject({ values: '1, 5, 3', labels: 'Q1, b, c' });
		const out = applyTemplateVariables(template(), { sales: '42', first: 'Jan' }).scenes[0]!.layers[0]!.children[0] as ProceduralNode;
		expect(out.params).toMatchObject({ values: '1, 42, 3', labels: 'Jan, b, c' });
		expect(chartValues(out)).toEqual([1, 42, 3]);
		expect(() => applyTemplateVariables(template(), { first: 'x'.repeat(600) })).toThrow();
	});

	it('renames and inlines variables in params', () => {
		const s = createStore(template());
		renameVariable(s, 'sales', 'revenue');
		const node = () => s.get().scenes[0]!.layers[0]!.children[0] as ProceduralNode;
		expect(node().params.values).toBe('1, {{revenue}}, 3');
		removeVariable(s, 'first', { inline: true });
		expect(node().params.labels).toBe('Q1, b, c');
	});
});
