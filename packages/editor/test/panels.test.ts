// CF-208: framework-free logic of the Elements, Layers and Inspector panels, and the editor
// commands they use (node environment, fake renderer).
import { MIXED, findNode, nodeIssues, type CFDocument, type GroupNode, type Node, type ShapeNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '../src/editor.js';
import { ELEMENT_KINDS, createElement, createImageElement, inkFor } from '../src/elements.js';
import { clampField, gradientFrom, keyframeAtPlayhead, lockedNodeIds, numberField, numberFieldEdits, parseDash, valueField, valueFieldEdits, withAlpha, colorAlpha } from '../src/inspector.js';
import { insertionLayer, layerHasLocks, layerTreeRows, planTreeDrop, planTreeNudge, treeAncestors, type TreeMove } from '../src/panels.js';
import { doc, identity, layer, makeEditor, rect, scene, type Harness } from './helpers.js';

function group(id: string, children: Node[], extra: Partial<GroupNode> = {}): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children, ...extra };
}

/**
 * Scene s1: layer `back` (a, b, g(c1, c2), m masks b) and, on top, layer `front` (f), plus a guide
 * layer `guides` (gd) at the bottom. Document order is back to front.
 */
function tree(): CFDocument {
	const s1 = scene('s1', 1000);
	s1.layers = [
		layer('guides', [rect('gd')], { role: 'guide' }),
		layer('back', [rect('a'), rect('b', { mask: { nodeId: 'm' } }), group('g', [rect('c1'), rect('c2')]), rect('m')]),
		layer('front', [rect('f')])
	];
	return doc([s1, scene('s2', 500, [rect('x')])]);
}

const ids = (document: CFDocument, layerId: string): string[] =>
	document.scenes[0]!.layers.find((item) => item.id === layerId)!.children.map((node) => node.id);

describe('layerTreeRows', () => {
	it('lists layers and nodes front to back with levels, positions and states', () => {
		const document = tree();
		const rows = layerTreeRows(document.scenes[0]!);
		expect(rows.map((row) => `${row.level}:${row.id}`)).toEqual(['1:front', '2:f', '1:back', '2:m', '2:g', '3:c2', '3:c1', '2:b', '2:a', '1:guides', '2:gd']);
		const byId = new Map(rows.map((row) => [row.id, row]));
		expect(byId.get('m')).toMatchObject({ position: 1, setSize: 4, docIndex: 3, masks: 1, parentId: 'back' });
		expect(byId.get('b')).toMatchObject({ maskedBy: 'm', maskInverse: false, position: 3 });
		expect(byId.get('g')).toMatchObject({ expandable: true, expanded: true });
		expect(byId.get('c2')).toMatchObject({ parentId: 'g', level: 3 });
		expect(byId.get('guides')).toMatchObject({ guide: true, kind: 'layer', position: 3, setSize: 3 });
		expect(byId.get('gd')!.guide).toBe(true);
	});

	it('hides collapsed children and reuses unchanged row objects', () => {
		const document = tree();
		const first = layerTreeRows(document.scenes[0]!, new Set(['g', 'front']));
		expect(first.map((row) => row.id)).toEqual(['front', 'back', 'm', 'g', 'b', 'a', 'guides', 'gd']);
		expect(first.find((row) => row.id === 'g')!.expanded).toBe(false);
		// Change one node: every other row object is the same.
		const next = structuredClone(document);
		(next.scenes[0]!.layers[1]!.children[0] as ShapeNode).opacity = 0.5;
		for (const [index, layerValue] of document.scenes[0]!.layers.entries()) {
			if (index !== 1) next.scenes[0]!.layers[index] = layerValue;
		}
		next.scenes[0]!.layers[1]!.children.splice(1, 3, ...document.scenes[0]!.layers[1]!.children.slice(1));
		const second = layerTreeRows(next.scenes[0]!, new Set(['g', 'front']), first);
		const changed = second.filter((row, index) => row !== first[index]).map((row) => row.id);
		expect(changed).toEqual(['back', 'a']);
	});

	it('marks rows under a hidden or locked parent', () => {
		const document = tree();
		document.scenes[0]!.layers[1]!.visible = false;
		(document.scenes[0]!.layers[1]!.children[2] as GroupNode).locked = true;
		const rows = new Map(layerTreeRows(document.scenes[0]!).map((row) => [row.id, row]));
		expect(rows.get('a')!.hiddenByParent).toBe(true);
		expect(rows.get('c1')!.lockedByParent).toBe(true);
		expect(rows.get('f')!.hiddenByParent).toBe(false);
		expect(treeAncestors(document, 'c1')).toEqual(['back', 'g']);
	});
});

describe('planTreeDrop / planTreeNudge', () => {
	it('maps panel positions (front to back) to document indices', () => {
		const document = tree();
		// a dropped above m (in front of it): to the top of the layer.
		expect(planTreeDrop(document, 's1', 'a', 'm', 'before')).toEqual({ kind: 'node', id: 'a', parent: { sceneId: 's1', layerId: 'back' }, index: 3 });
		// a dropped below m: just behind m.
		expect(planTreeDrop(document, 's1', 'a', 'm', 'after')).toEqual({ kind: 'node', id: 'a', parent: { sceneId: 's1', layerId: 'back' }, index: 2 });
		// m dropped below a: to the back.
		expect(planTreeDrop(document, 's1', 'm', 'a', 'after')).toEqual({ kind: 'node', id: 'm', parent: { sceneId: 's1', layerId: 'back' }, index: 0 });
		// No-op drops.
		expect(planTreeDrop(document, 's1', 'a', 'b', 'after')).toBeNull();
		expect(planTreeDrop(document, 's1', 'a', 'a', 'before')).toBeNull();
	});

	it('moves into and out of groups and layers', () => {
		const document = tree();
		expect(planTreeDrop(document, 's1', 'a', 'g', 'inside')).toEqual({ kind: 'node', id: 'a', parent: { sceneId: 's1', layerId: 'back', groupId: 'g' }, index: 2 });
		expect(planTreeDrop(document, 's1', 'c1', 'f', 'before')).toEqual({ kind: 'node', id: 'c1', parent: { sceneId: 's1', layerId: 'front' }, index: 1 });
		expect(planTreeDrop(document, 's1', 'c1', 'front', 'inside')).toEqual({ kind: 'node', id: 'c1', parent: { sceneId: 's1', layerId: 'front' }, index: 1 });
		// A group never goes into itself.
		expect(planTreeDrop(document, 's1', 'g', 'c1', 'before')).toBeNull();
		expect(planTreeDrop(document, 's1', 'g', 'g', 'inside')).toBeNull();
		// Layers reorder among layers only.
		expect(planTreeDrop(document, 's1', 'guides', 'front', 'before')).toEqual({ kind: 'layer', id: 'guides', index: 2 });
		expect(planTreeDrop(document, 's1', 'front', 'a', 'before')).toBeNull();
		// Another scene's node is not part of this tree.
		expect(planTreeDrop(document, 's1', 'x', 'a', 'before')).toBeNull();
	});

	it('refuses locked nodes and locked targets', () => {
		const document = tree();
		(document.scenes[0]!.layers[1]!.children[0] as ShapeNode).locked = true;
		document.scenes[0]!.layers[2]!.locked = true;
		expect(planTreeDrop(document, 's1', 'a', 'm', 'before')).toBeNull();
		expect(planTreeDrop(document, 's1', 'b', 'front', 'inside')).toBeNull();
		expect(planTreeNudge(document, 's1', 'a', 'up')).toBeNull();
	});

	it('nudges one place, into the group above and out of a group', () => {
		const document = tree();
		expect(planTreeNudge(document, 's1', 'a', 'up')).toEqual({ kind: 'node', id: 'a', parent: { sceneId: 's1', layerId: 'back' }, index: 1 });
		expect(planTreeNudge(document, 's1', 'a', 'down')).toBeNull();
		expect(planTreeNudge(document, 's1', 'm', 'up')).toBeNull();
		expect(planTreeNudge(document, 's1', 'b', 'in')).toEqual({ kind: 'node', id: 'b', parent: { sceneId: 's1', layerId: 'back', groupId: 'g' }, index: 0 });
		expect(planTreeNudge(document, 's1', 'c2', 'out')).toEqual({ kind: 'node', id: 'c2', parent: { sceneId: 's1', layerId: 'back' }, index: 3 });
		expect(planTreeNudge(document, 's1', 'a', 'out')).toBeNull();
		expect(planTreeNudge(document, 's1', 'front', 'up')).toBeNull();
		expect(planTreeNudge(document, 's1', 'back', 'up')).toEqual({ kind: 'layer', id: 'back', index: 2 });
	});

	it('insertionLayer prefers the selection layer, else the top usable content layer', () => {
		const document = tree();
		expect(insertionLayer(document, 's1', ['a'])!.id).toBe('back');
		expect(insertionLayer(document, 's1')!.id).toBe('front');
		expect(insertionLayer(document, 's1', ['gd'])!.id).toBe('front');
		document.scenes[0]!.layers[2]!.locked = true;
		expect(insertionLayer(document, 's1')!.id).toBe('back');
	});
});

describe('elements', () => {
	const target = { width: 640, height: 360, background: '#ffffff', fonts: [] };

	it('creates a schema-valid, centred element of every kind', () => {
		for (const kind of ELEMENT_KINDS) {
			const node = createElement(kind, `n-${kind}`, target, { x: 320, y: 180 });
			expect(nodeIssues(node), kind).toEqual([]);
			if ('width' in node && typeof node.width === 'number') expect(Math.abs(node.transform.x + node.width / 2 - 320)).toBeLessThanOrEqual(0.5);
		}
		expect(createElement('line', 'l', target, { x: 0, y: 0 }).type).toBe('path');
		expect(createElement('arrow', 'r', target, { x: 0, y: 0 }).type).toBe('path');
		const text = createElement('text', 't', target, { x: 320, y: 180 }, { text: 'Hello' });
		expect(text).toMatchObject({ type: 'text', text: 'Hello', autoHeight: true });
	});

	it('themes ink and fill for the background', () => {
		expect(inkFor('#ffffff')).not.toBe(inkFor('#000000'));
		const line = createElement('line', 'l', { ...target, background: '#000000' }, { x: 0, y: 0 });
		expect(line.type === 'path' && line.stroke?.color).toBe(inkFor('#000000'));
		const custom = createElement('rect', 'r', target, { x: 0, y: 0 }, { fill: '#123456', name: 'Card' });
		expect(custom).toMatchObject({ fill: '#123456', name: 'Card' });
	});

	it('fits an image into the box without enlarging it', () => {
		const small = createImageElement('i', 'img', { width: 40, height: 20 }, { maxWidth: 400, maxHeight: 400 }, { x: 100, y: 100 });
		expect(small).toMatchObject({ width: 40, height: 20, fit: 'cover' });
		const big = createImageElement('i', 'img', { width: 2000, height: 1000 }, { maxWidth: 400, maxHeight: 400 }, { x: 100, y: 100 });
		expect(big).toMatchObject({ width: 400, height: 200 });
		expect(nodeIssues(big)).toEqual([]);
	});
});

describe('inspector model', () => {
	function fields(): CFDocument {
		return doc([
			scene('s1', 2000, [
				rect('a', { opacity: 0.5, transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100 }] } } }),
				rect('b', { opacity: 0.5, transform: { ...identity, x: 10 } }),
				rect('l', { opacity: 0.25, locked: true })
			])
		]);
	}

	it('reports shared values, MIXED and keyframed fields at the playhead', () => {
		const document = fields();
		const nodes = ['a', 'b'].map((id) => findNode(document, id)!.node);
		expect(numberField(document, nodes, 'opacity', 0)).toEqual({ value: 0.5, keyframed: false, locked: false });
		expect(numberField(document, nodes, 'x', 500)).toEqual({ value: MIXED, keyframed: true, locked: false });
		expect(numberField(document, [nodes[0]!], 'x', 500)!.value).toBe(50);
		expect(numberField(document, nodes, 'innerRatio', 0)).toBeUndefined();
		expect(numberField(document, [findNode(document, 'l')!.node], 'opacity', 0)!.locked).toBe(true);
		expect(valueField(document, nodes, 'blendMode')!.value).toBe('normal');
	});

	it('builds one edit per unlocked node; keyframed fields get a keyframe at the playhead', () => {
		const document = fields();
		const edits = numberFieldEdits(document, ['a', 'b', 'l'], 'x', 70, 500);
		expect(edits.map((edit) => edit.id)).toEqual(['a', 'b']);
		expect(edits[0]!.patch).toEqual({ transform: { x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 70 }, { atMs: 1000, value: 100 }] } } });
		expect(edits[1]!.patch).toEqual({ transform: { x: 70 } });
		// Name, visible and locked also apply to locked nodes (so they can be unlocked).
		expect(valueFieldEdits(document, ['a', 'l'], 'locked', true).map((edit) => edit.id)).toEqual(['a']);
		expect(valueFieldEdits(document, ['a', 'l'], 'locked', false).map((edit) => edit.id)).toEqual(['l']);
		expect(valueFieldEdits(document, ['a', 'l'], 'blendMode', 'multiply').map((edit) => edit.id)).toEqual(['a']);
		expect(valueFieldEdits(document, ['a'], 'name', '  ')[0]!.patch).toEqual({ name: undefined });
	});

	it('a keyframe solved between whole milliseconds stays within the field range', () => {
		const document = doc([scene('s1', 2000, [rect('a', { opacity: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 1000, value: 0.5 }] } })])]);
		// At 333.4 ms the exact solve for 0 % would be a keyframe value just below 0 (refused by the schema).
		const [edit] = numberFieldEdits(document, ['a'], 'opacity', 0, 333.4);
		const frames = (edit!.patch as { opacity: { keyframes: { atMs: number; value: number }[] } }).opacity.keyframes;
		expect(frames[1]).toEqual({ atMs: 333, value: 0 });
		const next = structuredClone(document);
		(next.scenes[0]!.layers[0]!.children[0] as ShapeNode).opacity = { keyframes: frames };
		expect(nodeIssues(next.scenes[0]!.layers[0]!.children[0]!)).toEqual([]);
		// Inside the range the sample at the playhead is the value asked for.
		const solved = keyframeAtPlayhead({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100 }] }, 70, 500.5, -1000, 1000);
		expect(solved).toMatchObject({ keyframes: [{ atMs: 0 }, { atMs: 501 }, { atMs: 1000 }] });
	});

	it('lock state is computed once per document, through layers and groups', () => {
		const document = tree();
		document.scenes[0]!.layers[1]!.children[2]!.locked = true;
		document.scenes[0]!.layers[2]!.locked = true;
		const locked = lockedNodeIds(document);
		expect([...locked].sort()).toEqual(['c1', 'c2', 'f', 'g']);
		expect(lockedNodeIds(document)).toBe(locked);
		expect(layerHasLocks(document.scenes[0]!.layers[1]!)).toBe(true);
		expect(layerHasLocks(document.scenes[0]!.layers[0]!)).toBe(false);
	});

	it('clamps, parses and converts values', () => {
		expect(clampField('opacity', 3)).toBe(1);
		expect(clampField('points', 5.6)).toBe(6);
		expect(clampField('width', Number.NaN)).toBeNull();
		expect(parseDash('8 4, 2')).toEqual([8, 4, 2]);
		expect(parseDash('')).toEqual([]);
		expect(parseDash('8 -1')).toBeNull();
		expect(withAlpha('#ff0000', 0.5)).toBe('#ff000080');
		expect(withAlpha('#ff0000cc', 1)).toBe('#ff0000');
		expect(colorAlpha('#ff000080')).toBeCloseTo(0.502, 3);
		expect(gradientFrom('#ff0000', 'linear')).toMatchObject({ type: 'linear', angle: 90, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1 }] });
	});
});

describe('editor panel commands', () => {
	const live: Harness[] = [];
	afterEach(() => {
		for (const { editor } of live.splice(0)) editor.destroy();
	});

	async function setup(document = tree()): Promise<Editor> {
		const harness = await makeEditor(document);
		live.push(harness);
		return harness.editor;
	}

	it('insertElement adds one undoable node on top of the target layer', async () => {
		const editor = await setup();
		const before = editor.store.history().length;
		const id = editor.insertElement('star');
		expect(editor.store.history()).toHaveLength(before + 1);
		expect(editor.store.history().at(-1)!.label).toBe('add-node');
		expect(ids(editor.store.get(), 'front')).toEqual(['f', id]);
		const node = findNode(editor.store.get(), id)!.node;
		expect(node).toMatchObject({ type: 'shape', shape: 'star' });
		editor.undo();
		expect(findNode(editor.store.get(), id)).toBeUndefined();
		expect(() => editor.insertElement('rect', { layerId: 'nope' })).toThrow();
	});

	it('moveInTree runs planned moves as one step each', async () => {
		const editor = await setup();
		const run = (move: TreeMove | null): void => editor.commands.moveInTree(move!);
		run(planTreeDrop(editor.store.get(), 's1', 'a', 'm', 'before'));
		expect(ids(editor.store.get(), 'back')).toEqual(['b', 'g', 'm', 'a']);
		run(planTreeNudge(editor.store.get(), 's1', 'b', 'in'));
		expect((findNode(editor.store.get(), 'g')!.node as GroupNode).children.map((node) => node.id)).toEqual(['b', 'c1', 'c2']);
		run(planTreeDrop(editor.store.get(), 's1', 'guides', 'front', 'before'));
		expect(editor.store.get().scenes[0]!.layers.map((item) => item.id)).toEqual(['back', 'front', 'guides']);
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['move-node', 'move-node', 'move-layer']);
	});

	it('layer toggles are one step each; setNodesProps edits a selection in one transaction', async () => {
		const editor = await setup();
		editor.commands.updateLayer('back', { visible: false });
		editor.commands.updateLayer('back', { visible: true });
		editor.commands.updateLayer('back', { locked: true });
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['layer-visibility', 'layer-visibility', 'layer-lock']);
		editor.commands.updateLayer('back', { locked: false });
		editor.commands.setNodesProps(numberFieldEdits(editor.store.get(), ['a', 'b', 'f'], 'opacity', 0.3, 0));
		expect(editor.store.history()).toHaveLength(5);
		for (const id of ['a', 'b', 'f']) expect(findNode(editor.store.get(), id)!.node.opacity).toBe(0.3);
		expect(() => editor.commands.setNodesProps([{ id: 'a', patch: { opacity: 7 } }])).toThrow();
		expect(editor.commands.removeNodes(['a', 'f'])).toEqual(['a', 'f']);
		editor.commands.removeLayer('guides');
		// Locked content is never removed with its layer; addLayer adds an empty one on top.
		editor.commands.setNodesProps([{ id: 'c1', patch: { locked: true } }]);
		const before = editor.store.history().length;
		expect(() => editor.commands.removeLayer('back')).toThrow(/locked/);
		expect(editor.store.history()).toHaveLength(before);
		const added = editor.commands.addLayer('s1');
		expect(editor.store.get().scenes[0]!.layers.at(-1)).toMatchObject({ id: added, children: [], locked: false });
		expect(editor.store.history().at(-1)!.label).toBe('add-layer');
		editor.commands.updateDocument({ title: 'Panels' });
		editor.commands.updateScene('s1', { name: 'Intro' });
		expect(editor.store.get()).toMatchObject({ title: 'Panels' });
		expect(editor.store.get().scenes[0]!.name).toBe('Intro');
	});
});
