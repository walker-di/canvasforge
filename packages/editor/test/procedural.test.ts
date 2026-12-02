// CF-307: procedural elements (chart, particles, spectrum), the procedural and effect commands of the
// editor, and the effect spans on timeline rows (node environment, fake renderer).
import { CommandError, findNode, nodeIssues, proceduralPrimitives, type ProceduralNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '../src/editor.js';
import { PROCEDURAL_ELEMENT_PRESETS, createElement } from '../src/elements.js';
import { timelineRows, type TimelineNodeRow } from '../src/timeline.js';
import { doc, makeEditor, rect, scene, type Harness } from './helpers.js';

describe('procedural elements', () => {
	const target = { width: 1280, height: 720, background: '#101522', fonts: [] };

	it('creates a valid, drawable node of each kind with default params', () => {
		for (const kind of ['chart', 'particles', 'spectrum'] as const) {
			const node = createElement(kind, `n-${kind}`, target, { x: 640, y: 360 }) as ProceduralNode;
			expect(node).toMatchObject({ type: 'procedural', preset: PROCEDURAL_ELEMENT_PRESETS[kind] });
			expect(nodeIssues(node), kind).toEqual([]);
			expect(Number.isInteger(node.seed)).toBe(true);
			expect(node.width).toBeGreaterThan(0);
			expect(node.height).toBeGreaterThan(0);
			expect(proceduralPrimitives(node, 2000).primitives.length, kind).toBeGreaterThan(0);
		}
		// Different ids get different seeds; the same id the same seed.
		const a = createElement('particles', 'a', target, { x: 0, y: 0 }) as ProceduralNode;
		expect((createElement('particles', 'b', target, { x: 0, y: 0 }) as ProceduralNode).seed).not.toBe(a.seed);
		expect((createElement('particles', 'a', target, { x: 0, y: 0 }) as ProceduralNode).seed).toBe(a.seed);
	});

	it('themes chart labels and particles for light backgrounds', () => {
		const light = { ...target, background: '#ffffff' };
		const dark = createElement('chart', 'c', target, { x: 0, y: 0 }) as ProceduralNode;
		const onLight = createElement('chart', 'c', light, { x: 0, y: 0 }) as ProceduralNode;
		expect(onLight.params.labelColor).not.toBe(dark.params.labelColor);
		const particles = createElement('particles', 'p', light, { x: 0, y: 0 }) as ProceduralNode;
		expect(String(particles.params.colors)).not.toContain('#ffffff');
	});
});

describe('editor procedural and effect commands', () => {
	const live: Harness[] = [];
	afterEach(() => {
		for (const { editor } of live.splice(0)) editor.destroy();
	});

	async function setup(): Promise<Editor> {
		const harness = await makeEditor(doc([scene('s1', 3000, [rect('a')])]));
		live.push(harness);
		return harness.editor;
	}

	const proc = (editor: Editor, id: string) => findNode(editor.store.get(), id)!.node as ProceduralNode;

	it('inserts each procedural kind as one undoable step (selection: svelte tests, needs a mounted stage)', async () => {
		const editor = await setup();
		for (const kind of ['chart', 'particles', 'spectrum'] as const) {
			const before = editor.store.history().length;
			const id = editor.insertElement(kind);
			expect(editor.store.history()).toHaveLength(before + 1);
			expect(proc(editor, id)).toMatchObject({ type: 'procedural', preset: PROCEDURAL_ELEMENT_PRESETS[kind] });
			editor.undo();
			expect(findNode(editor.store.get(), id)).toBeUndefined();
		}
	});

	it('edits params, preset and seed, validated, one undo step per edit', async () => {
		const editor = await setup();
		const id = editor.insertElement('particles');
		const before = editor.store.history().length;
		editor.commands.setProceduralParams(id, { count: 50 });
		editor.commands.setProceduralParams(id, { count: 60 });
		expect(editor.store.history()).toHaveLength(before + 1);
		expect(proc(editor, id).params.count).toBe(60);
		editor.commands.setProceduralParams(id, { speed: 10 });
		expect(editor.store.history()).toHaveLength(before + 2);
		editor.commands.setProceduralParams(id, { speed: undefined });
		expect(proc(editor, id).params).not.toHaveProperty('speed');
		expect(() => editor.commands.setProceduralParams(id, { count: -1 })).toThrow(CommandError);
		expect(() => editor.commands.setProceduralParams(id, { nope: 1 })).toThrow(CommandError);
		expect(() => editor.commands.setProceduralParams('a', { count: 1 })).toThrow(CommandError);
		const seed = proc(editor, id).seed;
		editor.commands.setProceduralSeed(id, seed + 1);
		expect(proc(editor, id).seed).toBe(seed + 1);
		expect(() => editor.commands.setProceduralSeed(id, 1.5)).toThrow(CommandError);
		editor.commands.setProceduralPreset(id, 'spectrum');
		expect(proc(editor, id)).toMatchObject({ preset: 'spectrum' });
		expect(Object.keys(proc(editor, id).params)).toEqual([]);
		editor.undo();
		expect(proc(editor, id)).toMatchObject({ preset: 'particles', params: { count: 60 } });
	});

	it('adds, edits, reorders and removes effects, one undo step each', async () => {
		const editor = await setup();
		const start = editor.store.history().length;
		editor.commands.addEffect('a', { phase: 'in', preset: 'fade', durationMs: 500 });
		editor.commands.addEffect('a', { phase: 'loop', preset: 'pulse' });
		editor.commands.updateEffect('a', 1, { durationMs: 800 });
		editor.commands.updateEffect('a', 1, { durationMs: 900 });
		expect(editor.store.history()).toHaveLength(start + 3);
		const effects = () => findNode(editor.store.get(), 'a')!.node.effects;
		editor.commands.setEffects('a', [...effects()!].reverse());
		expect(effects()!.map((effect) => effect.phase)).toEqual(['loop', 'in']);
		editor.commands.removeEffect('a', 0);
		expect(effects()).toEqual([{ phase: 'in', preset: 'fade', durationMs: 500 }]);
		expect(() => editor.commands.updateEffect('a', 0, { amount: 5 })).toThrow(CommandError);
		editor.undo();
		editor.undo();
		expect(effects()!.map((effect) => effect.phase)).toEqual(['in', 'loop']);
	});
});

describe('timeline effect spans', () => {
	it('gives each node row its effect spans, stable between rebuilds', () => {
		const document = doc([
			scene('s1', 3000, [
				rect('a', { effects: [{ phase: 'in', preset: 'fade', durationMs: 400 }, { phase: 'out', preset: 'zoom', durationMs: 600, delayMs: 100 }] }),
				rect('b')
			])
		]);
		const rows = timelineRows(document, 's1', new Set());
		const row = (id: string) => rows.find((item) => item.id === id) as TimelineNodeRow;
		expect(row('a').effects.map((span) => [span.phase, span.preset, span.startMs, span.endMs])).toEqual([
			['in', 'fade', 0, 400],
			['out', 'zoom', 2300, 2900]
		]);
		expect(row('b').effects).toEqual([]);
		const again = timelineRows(document, 's1', new Set(), rows);
		expect((again.find((item) => item.id === 'a') as TimelineNodeRow).effects).toBe(row('a').effects);
	});
});
