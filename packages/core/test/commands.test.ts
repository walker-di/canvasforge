import { describe, expect, it } from 'vitest';
import {
	CommandError,
	addLayer,
	addNode,
	addScene,
	bringForward,
	bringToFront,
	createStore,
	duplicateScene,
	findNode,
	groupNodes,
	moveLayer,
	moveNode,
	moveScene,
	parseDocument,
	removeKeyframe,
	removeLayer,
	removeNodes,
	removeScene,
	reorderNode,
	sendBackward,
	sendToBack,
	setKeyframe,
	setNodeProps,
	setNodesProps,
	ungroup,
	updateLayer,
	updateScene,
	type AudioNode,
	type CFDocument,
	type CommandErrorCode,
	type DocumentStore,
	type GroupNode,
	type Model3dNode,
	type Node,
	type ShapeNode
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function group(id: string, children: Node[], extra: Partial<GroupNode> = {}): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children, ...extra };
}

function audio(id: string): AudioNode {
	return { id, type: 'audio', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'a1', trimInMs: 0, volume: 1 };
}

function model(id: string): Model3dNode {
	return {
		id,
		type: 'model3d',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 100,
		height: 100,
		source: { kind: 'primitive', shape: 'cube' },
		rotX: 0,
		rotY: 0,
		rotZ: 0,
		camera: { fov: 50, distance: 5 },
		environment: 'none'
	};
}

/** Two scenes; s1 has layer s1-layer with a, b, c and a second layer l2 with group g(d, e). */
function fixture(): CFDocument {
	const s1 = scene('s1', 4000, [rect('a'), rect('b'), rect('c')]);
	s1.layers.push({
		id: 'l2',
		name: 'Layer 2',
		visible: true,
		locked: false,
		opacity: 1,
		children: [group('g', [rect('d'), rect('e', { mask: { nodeId: 'd' } })])]
	});
	return doc([s1, scene('s2', 2000, [rect('x')])]);
}

/** Store with a clock that jumps 10 s per call, so commands never coalesce unless a test wants it. */
function makeStore(value: CFDocument = fixture()): DocumentStore {
	let t = 0;
	return createStore(value, { now: () => (t += 10_000) });
}

/** Run a command; assert one history entry, undo -> original, redo -> post-state. Returns the result. */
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
	return result;
}

/** Assert a command throws CommandError(code) and leaves state and history unchanged. */
function expectFailure(store: DocumentStore, run: () => unknown, code: CommandErrorCode): void {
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
	expect((caught as CommandError).name).toBe('CommandError');
	expect(store.get()).toBe(before);
	expect(store.history().length).toBe(entries);
}

function childIds(store: DocumentStore, sceneIndex: number, layerIndex = 0): string[] {
	return store.get().scenes[sceneIndex]!.layers[layerIndex]!.children.map((node) => node.id);
}

function expectValid(value: CFDocument): void {
	expect(parseDocument(structuredClone(value))).toEqual({ ok: true, value });
}

describe('CommandError', () => {
	it('carries code, message and name', () => {
		const error = new CommandError('invalid', 'nope');
		expect(error).toBeInstanceOf(Error);
		expect(error.code).toBe('invalid');
		expect(error.message).toBe('nope');
		expect(error.name).toBe('CommandError');
	});
});

describe('scene commands (RF-01: add, duplicate, delete, reorder, durations)', () => {
	it('addScene appends with defaults and fresh ids', () => {
		const store = makeStore();
		const id = roundTrip(store, () => addScene(store), 'add-scene');
		expect(id).toMatch(/^s_[0-9a-z]{12}$/u);
		const added = store.get().scenes[2]!;
		expect(added.id).toBe(id);
		expect(added.name).toBe('Scene 3');
		expect(added.durationMs).toBe(4000);
		expect(added.layers.length).toBe(1);
		expect(added.layers[0]!.id).toMatch(/^l_[0-9a-z]{12}$/u);
		expect({ ...added.layers[0]!, id: '' }).toEqual({ id: '', name: 'Layer 1', visible: true, locked: false, opacity: 1, children: [] });
		expectValid(store.get());
	});

	it('addScene honours overrides and index, ignoring undefined fields', () => {
		const store = makeStore();
		const id = roundTrip(
			store,
			() => addScene(store, { id: 'custom', name: 'Intro', durationMs: 1500, background: '#ffffff', storyboard: undefined }, 0),
			'add-scene'
		);
		expect(id).toBe('custom');
		expect(store.get().scenes.map((item) => item.id)).toEqual(['custom', 's1', 's2']);
		const added = store.get().scenes[0]!;
		expect(added.name).toBe('Intro');
		expect(added.durationMs).toBe(1500);
		expect(added.background).toBe('#ffffff');
		expect('storyboard' in added).toBe(false);
	});

	it('addScene accepts provided layers and does not freeze the caller object', () => {
		const store = makeStore();
		const layers = [{ id: 'nl', name: 'mine', visible: true, locked: false, opacity: 1, children: [rect('fresh')] }];
		addScene(store, { layers });
		expect(store.get().scenes[2]!.layers).toEqual(layers);
		expect(Object.isFrozen(layers[0])).toBe(false);
	});

	it('addScene rejects used ids and bad indexes', () => {
		const store = makeStore();
		expectFailure(store, () => addScene(store, { id: 's1' }), 'invalid');
		expectFailure(store, () => addScene(store, { id: 'a' }), 'invalid');
		expectFailure(store, () => addScene(store, { layers: [{ id: 'l2', name: 'x', visible: true, locked: false, opacity: 1, children: [] }] }), 'invalid');
		expectFailure(
			store,
			() => addScene(store, { layers: [{ id: 'q', name: 'x', visible: true, locked: false, opacity: 1, children: [rect('b')] }] }),
			'invalid'
		);
		expectFailure(store, () => addScene(store, {}, 3), 'invalid');
		expectFailure(store, () => addScene(store, {}, -1), 'invalid');
		expectFailure(store, () => addScene(store, {}, 0.5), 'invalid');
	});

	it('duplicateScene inserts a copy right after with all ids fresh and masks remapped', () => {
		const store = makeStore();
		const id = roundTrip(store, () => duplicateScene(store, 's1'), 'duplicate-scene');
		const scenes = store.get().scenes;
		expect(scenes.map((item) => item.id)).toEqual(['s1', id, 's2']);
		const original = scenes[0]!;
		const copy = scenes[1]!;
		expect(copy.name).toBe('s1 copy');
		expect(copy.durationMs).toBe(original.durationMs);
		const oldIds = new Set([original.id, ...original.layers.map((layer) => layer.id), 'a', 'b', 'c', 'g', 'd', 'e']);
		const copyGroup = copy.layers[1]!.children[0] as GroupNode;
		const newIds = [copy.id, ...copy.layers.map((layer) => layer.id), ...copy.layers[0]!.children.map((n) => n.id), copyGroup.id, ...copyGroup.children.map((n) => n.id)];
		expect(newIds.length).toBe(9);
		expect(new Set(newIds).size).toBe(9);
		for (const newId of newIds) expect(oldIds.has(newId)).toBe(false);
		expect(copyGroup.id).toMatch(/^g_/u);
		expect(copyGroup.children[1]!.mask).toEqual({ nodeId: copyGroup.children[0]!.id });
		expect(original.layers[1]!.children[0]).toEqual(fixture().scenes[0]!.layers[1]!.children[0]);
		expectValid(store.get());
	});

	it('duplicateScene fails for an unknown scene', () => {
		const store = makeStore();
		expectFailure(store, () => duplicateScene(store, 'zz'), 'not_found');
	});

	it('removeScene removes and refuses the last scene', () => {
		const store = makeStore();
		roundTrip(store, () => removeScene(store, 's1'), 'remove-scene');
		expect(store.get().scenes.map((item) => item.id)).toEqual(['s2']);
		expectFailure(store, () => removeScene(store, 's2'), 'last_scene');
		expectFailure(store, () => removeScene(store, 'zz'), 'not_found');
	});

	it('moveScene moves to the final index and is a no-op onto itself', () => {
		const store = makeStore(doc([scene('s1', 1000), scene('s2', 1000), scene('s3', 1000)]));
		roundTrip(store, () => moveScene(store, 's1', 2), 'move-scene');
		expect(store.get().scenes.map((item) => item.id)).toEqual(['s2', 's3', 's1']);
		roundTrip(store, () => moveScene(store, 's1', 0), 'move-scene');
		expect(store.get().scenes.map((item) => item.id)).toEqual(['s1', 's2', 's3']);
		const before = store.get();
		moveScene(store, 's2', 1);
		expect(store.get()).toBe(before);
		expectFailure(store, () => moveScene(store, 's1', 3), 'invalid');
		expectFailure(store, () => moveScene(store, 'zz', 0), 'not_found');
	});

	it('updateScene merges fields, deletes undefined optional ones, refuses id/layers/required deletes', () => {
		const store = makeStore();
		roundTrip(store, () => updateScene(store, 's1', { name: 'Opening', background: '#000000' }), 'update-scene');
		expect(store.get().scenes[0]!.name).toBe('Opening');
		expect(store.get().scenes[0]!.background).toBe('#000000');
		expect(store.history().at(-1)!.target).toBe('s1');
		roundTrip(store, () => updateScene(store, 's1', { background: undefined }), 'update-scene');
		expect('background' in store.get().scenes[0]!).toBe(false);
		expectFailure(store, () => updateScene(store, 's1', { id: 'x' } as never), 'invalid');
		expectFailure(store, () => updateScene(store, 's1', { layers: [] } as never), 'invalid');
		expectFailure(store, () => updateScene(store, 's1', { durationMs: undefined }), 'invalid');
		expectFailure(store, () => updateScene(store, 'zz', { name: 'x' }), 'not_found');
	});

	it('regression: addScene and updateScene refuse durations the schema rejects', () => {
		const store = makeStore();
		for (const durationMs of [Number.NaN, -5, 0, 199, 600_001, 1000.5, Number.POSITIVE_INFINITY]) {
			expectFailure(store, () => addScene(store, { durationMs }), 'invalid');
			expectFailure(store, () => updateScene(store, 's1', { durationMs }), 'invalid');
		}
		expectFailure(store, () => updateScene(store, 's1', { durationMs: '4000' as never }), 'invalid');
		roundTrip(store, () => updateScene(store, 's1', { durationMs: 200 }), 'update-scene');
		expect(store.get().scenes[0]!.durationMs).toBe(200);
		roundTrip(store, () => updateScene(store, 's1', { durationMs: 600_000 }), 'update-scene');
		const id = roundTrip(store, () => addScene(store, { durationMs: 200 }), 'add-scene');
		expect(store.get().scenes.find((item) => item.id === id)!.durationMs).toBe(200);
		expectValid(store.get());
	});

	it('rapid updateScene edits of one scene coalesce', () => {
		let t = 0;
		const store = createStore(fixture(), { now: () => (t += 100) });
		updateScene(store, 's1', { name: 'O' });
		updateScene(store, 's1', { name: 'Op' });
		updateScene(store, 's1', { name: 'Ope' });
		expect(store.history().length).toBe(1);
		store.undo();
		expect(store.get().scenes[0]!.name).toBe('s1');
	});
});

describe('layer commands', () => {
	it('addLayer appends with defaults', () => {
		const store = makeStore();
		const id = roundTrip(store, () => addLayer(store, 's2'), 'add-layer');
		expect(id).toMatch(/^l_/u);
		expect(store.get().scenes[1]!.layers[1]).toEqual({ id, name: 'Layer 2', visible: true, locked: false, opacity: 1, children: [] });
	});

	it('addLayer honours overrides and index', () => {
		const store = makeStore();
		const id = roundTrip(store, () => addLayer(store, 's1', { id: 'bg', name: 'Background', role: 'guide' }, 0), 'add-layer');
		expect(id).toBe('bg');
		expect(store.get().scenes[0]!.layers.map((layer) => layer.id)).toEqual(['bg', 's1-layer', 'l2']);
		expect(store.get().scenes[0]!.layers[0]!.role).toBe('guide');
	});

	it('addLayer rejects bad input', () => {
		const store = makeStore();
		expectFailure(store, () => addLayer(store, 'zz'), 'not_found');
		expectFailure(store, () => addLayer(store, 's1', { id: 'l2' }), 'invalid');
		expectFailure(store, () => addLayer(store, 's1', { children: [rect('a')] }), 'invalid');
		expectFailure(store, () => addLayer(store, 's1', {}, 5), 'invalid');
	});

	it('removeLayer removes it and clears masks that pointed into it', () => {
		const value = fixture();
		value.scenes[0]!.layers[0]!.children[0] = rect('a', { mask: { nodeId: 'd' } });
		value.scenes[0]!.layers[0]!.children[1] = rect('b', { mask: { nodeId: 'c' } });
		const store = makeStore(value);
		roundTrip(store, () => removeLayer(store, 'l2'), 'remove-layer');
		const children = store.get().scenes[0]!.layers[0]!.children;
		expect(store.get().scenes[0]!.layers.length).toBe(1);
		expect('mask' in children[0]!).toBe(false);
		expect(children[1]!.mask).toEqual({ nodeId: 'c' });
		expectValid(store.get());
		expectFailure(store, () => removeLayer(store, 'zz'), 'not_found');
	});

	it('moveLayer reorders within the scene', () => {
		const store = makeStore();
		roundTrip(store, () => moveLayer(store, 'l2', 0), 'move-layer');
		expect(store.get().scenes[0]!.layers.map((layer) => layer.id)).toEqual(['l2', 's1-layer']);
		expectFailure(store, () => moveLayer(store, 'l2', 2), 'invalid');
		expectFailure(store, () => moveLayer(store, 'zz', 0), 'not_found');
	});

	it('updateLayer merges fields and refuses id/children/required deletes', () => {
		const store = makeStore();
		roundTrip(store, () => updateLayer(store, 'l2', { locked: true, opacity: 0.5, role: 'guide' }), 'update-layer');
		expect(store.get().scenes[0]!.layers[1]).toEqual({ ...fixture().scenes[0]!.layers[1]!, locked: true, opacity: 0.5, role: 'guide' });
		expect(store.history().at(-1)!.target).toBe('l2');
		roundTrip(store, () => updateLayer(store, 'l2', { role: undefined }), 'update-layer');
		expect('role' in store.get().scenes[0]!.layers[1]!).toBe(false);
		expectFailure(store, () => updateLayer(store, 'l2', { children: [] } as never), 'invalid');
		expectFailure(store, () => updateLayer(store, 'l2', { id: 'q' } as never), 'invalid');
		expectFailure(store, () => updateLayer(store, 'l2', { visible: undefined }), 'invalid');
		expectFailure(store, () => updateLayer(store, 'zz', { name: 'q' }), 'not_found');
	});
});

describe('addNode', () => {
	it('appends to a layer by default and returns the id', () => {
		const store = makeStore();
		const node = rect('n1');
		const id = roundTrip(store, () => addNode(store, { sceneId: 's1', layerId: 's1-layer' }, node), 'add-node');
		expect(id).toBe('n1');
		expect(childIds(store, 0)).toEqual(['a', 'b', 'c', 'n1']);
		expect(store.get().scenes[0]!.layers[0]!.children[3]).toEqual(node);
		expect(Object.isFrozen(node)).toBe(false);
	});

	it('inserts at an index and into a group', () => {
		const store = makeStore();
		roundTrip(store, () => addNode(store, { sceneId: 's1', layerId: 's1-layer' }, rect('n1'), 0), 'add-node');
		expect(childIds(store, 0)).toEqual(['n1', 'a', 'b', 'c']);
		roundTrip(store, () => addNode(store, { sceneId: 's1', layerId: 'l2', groupId: 'g' }, rect('n2'), 1), 'add-node');
		expect((store.get().scenes[0]!.layers[1]!.children[0] as GroupNode).children.map((n) => n.id)).toEqual(['d', 'n2', 'e']);
	});

	it('rejects duplicate ids, bad parents and bad indexes', () => {
		const store = makeStore();
		const layer = { sceneId: 's1', layerId: 's1-layer' };
		expectFailure(store, () => addNode(store, layer, rect('a')), 'invalid');
		expectFailure(store, () => addNode(store, layer, rect('s2')), 'invalid');
		expectFailure(store, () => addNode(store, layer, group('fresh', [rect('dup'), rect('dup')])), 'invalid');
		expectFailure(store, () => addNode(store, layer, group('fresh', [rect('x')])), 'invalid');
		expectFailure(store, () => addNode(store, layer, rect('n'), 4), 'invalid');
		expectFailure(store, () => addNode(store, { sceneId: 'zz', layerId: 's1-layer' }, rect('n')), 'not_found');
		expectFailure(store, () => addNode(store, { sceneId: 's1', layerId: 'zz' }, rect('n')), 'not_found');
		expectFailure(store, () => addNode(store, { sceneId: 's2', layerId: 's1-layer' }, rect('n')), 'invalid');
		expectFailure(store, () => addNode(store, { sceneId: 's1', layerId: 'l2', groupId: 'zz' }, rect('n')), 'not_found');
		expectFailure(store, () => addNode(store, { sceneId: 's1', layerId: 'l2', groupId: 'd' }, rect('n')), 'invalid');
		expectFailure(store, () => addNode(store, { sceneId: 's1', layerId: 's1-layer', groupId: 'g' }, rect('n')), 'invalid');
	});

	it('rejects trees deeper than MAX_NODE_DEPTH', () => {
		const store = makeStore();
		let deep: Node = rect('leaf');
		for (let i = 0; i < 16; i++) deep = group(`deep${i}`, [deep]);
		expectFailure(store, () => addNode(store, { sceneId: 's1', layerId: 's1-layer' }, deep), 'invalid');
	});

	it('regression: handles a group with 200000 children (no spread into Math.max), then groups it', () => {
		const store = makeStore();
		const children: Node[] = [];
		for (let i = 0; i < 200_000; i++) children.push(rect(`big${i}`));
		const id = addNode(store, { sceneId: 's1', layerId: 's1-layer' }, group('big', children));
		expect(id).toBe('big');
		const added = findNode(store.get(), 'big')!.node as GroupNode;
		expect(added.children.length).toBe(200_000);
		const wrapper = groupNodes(store, ['big']);
		expect((findNode(store.get(), wrapper)!.node as GroupNode).children[0]!.id).toBe('big');
	}, 60_000);
});

describe('removeNodes', () => {
	it('removes several nodes in one transaction, including descendants, and clears masks', () => {
		const value = fixture();
		value.scenes[0]!.layers[0]!.children[0] = rect('a', { mask: { nodeId: 'e' } });
		const store = makeStore(value);
		roundTrip(store, () => removeNodes(store, ['b', 'g', 'x', 'b']), 'remove-nodes');
		expect(childIds(store, 0)).toEqual(['a', 'c']);
		expect(childIds(store, 0, 1)).toEqual([]);
		expect(childIds(store, 1)).toEqual([]);
		expect('mask' in store.get().scenes[0]!.layers[0]!.children[0]!).toBe(false);
		expectValid(store.get());
	});

	it('clears a mask pointing at a removed sibling inside a group', () => {
		const store = makeStore();
		roundTrip(store, () => removeNodes(store, ['d']), 'remove-nodes');
		expect((store.get().scenes[0]!.layers[1]!.children[0] as GroupNode).children).toEqual([rect('e')]);
	});

	it('fails without changes when any id is missing; empty list is a no-op', () => {
		const store = makeStore();
		expectFailure(store, () => removeNodes(store, ['a', 'zz']), 'not_found');
		const before = store.get();
		removeNodes(store, []);
		expect(store.get()).toBe(before);
		expect(store.history().length).toBe(0);
	});
});

describe('setNodeProps', () => {
	it('shallow merges, merges transform one level and deletes undefined keys', () => {
		const store = makeStore();
		roundTrip(
			store,
			() => setNodeProps(store, 'a', { width: 300, fill: undefined, transform: { x: 10, rotation: 45 }, name: 'Box' }),
			'set-props'
		);
		const node = store.get().scenes[0]!.layers[0]!.children[0] as ShapeNode;
		expect(node).toEqual({ ...rect('a'), width: 300, fill: undefined, name: 'Box', transform: { ...identity, x: 10, rotation: 45 } });
		expect('fill' in node).toBe(false);
		expect(store.history().at(-1)!.target).toBe('a');
	});

	it('replaces non-object values and does not freeze the caller patch', () => {
		const store = makeStore();
		const stroke = { color: '#00ff00', width: 3 };
		setNodeProps(store, 'a', { stroke, filters: [{ type: 'blur', strength: 2 }] });
		const node = store.get().scenes[0]!.layers[0]!.children[0] as ShapeNode;
		expect(node.stroke).toEqual(stroke);
		expect(node.filters).toEqual([{ type: 'blur', strength: 2 }]);
		expect(Object.isFrozen(stroke)).toBe(false);
		setNodeProps(store, 'a', { stroke: { width: 5, dash: undefined } });
		expect((store.get().scenes[0]!.layers[0]!.children[0] as ShapeNode).stroke).toEqual({ color: '#00ff00', width: 5 });
	});

	it('uses custom label and target, and coalesces rapid edits of one node', () => {
		let t = 0;
		const original = fixture();
		const store = createStore(original, { now: () => (t += 100) });
		setNodeProps(store, 'a', { transform: { x: 1 } });
		setNodeProps(store, 'a', { transform: { x: 2 } });
		setNodeProps(store, 'b', { transform: { x: 3 } });
		setNodeProps(store, 'b', { transform: { x: 4 } }, { label: 'transform', target: 'selection' });
		expect(store.history().map((entry) => `${entry.label}:${entry.target}`)).toEqual(['set-props:a', 'set-props:b', 'transform:selection']);
		store.undo();
		store.undo();
		store.undo();
		expect(store.get()).toEqual(original);
	});

	it('accepts unchanged id/type but refuses changing them, children and required deletes', () => {
		const store = makeStore();
		roundTrip(store, () => setNodeProps(store, 'a', { id: 'a', type: 'shape', width: 1 }), 'set-props');
		expectFailure(store, () => setNodeProps(store, 'a', { id: 'z' }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { type: 'path' }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'g', { children: [] }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { opacity: undefined }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { transform: { x: undefined } }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'zz', { width: 1 }), 'not_found');
	});

	it('regression: refuses null or wrongly typed required fields', () => {
		const store = makeStore();
		expectFailure(store, () => setNodeProps(store, 'a', { transform: null }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { opacity: null }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { visible: 'yes' }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { locked: null }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { transform: 5 }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { transform: [] }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { transform: { x: null } }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { transform: { x: '3' } }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { opacity: { keyframes: 'no' } }), 'invalid');
		expect((store.get().scenes[0]!.layers[0]!.children[0] as ShapeNode).transform).toEqual(identity);
		roundTrip(
			store,
			() =>
				setNodeProps(store, 'a', {
					visible: false,
					locked: true,
					opacity: { keyframes: [{ atMs: 0, value: 0 }] },
					transform: { y: { keyframes: [{ atMs: 0, value: 5 }] } }
				}),
			'set-props'
		);
		const node = store.get().scenes[0]!.layers[0]!.children[0] as ShapeNode;
		expect(node.visible).toBe(false);
		expect(node.locked).toBe(true);
		expect(node.opacity).toEqual({ keyframes: [{ atMs: 0, value: 0 }] });
		expect(node.transform).toEqual({ ...identity, y: { keyframes: [{ atMs: 0, value: 5 }] } });
	});

	it('a patch equal to the current values records nothing', () => {
		const store = makeStore();
		const before = store.get();
		setNodeProps(store, 'a', { width: 100, transform: { x: 0 } });
		expect(store.get()).toBe(before);
		expect(store.history().length).toBe(0);
	});
});

describe('z-order commands (RF-03)', () => {
	it('reorderNode moves to the final index within the parent', () => {
		const store = makeStore();
		roundTrip(store, () => reorderNode(store, 'a', 2), 'reorder-node');
		expect(childIds(store, 0)).toEqual(['b', 'c', 'a']);
		roundTrip(store, () => reorderNode(store, 'e', 0), 'reorder-node');
		expect((store.get().scenes[0]!.layers[1]!.children[0] as GroupNode).children.map((n) => n.id)).toEqual(['e', 'd']);
		expectFailure(store, () => reorderNode(store, 'a', 3), 'invalid');
		expectFailure(store, () => reorderNode(store, 'a', -1), 'invalid');
		expectFailure(store, () => reorderNode(store, 'zz', 0), 'not_found');
	});

	it('bringToFront / sendToBack / bringForward / sendBackward', () => {
		const store = makeStore();
		roundTrip(store, () => bringToFront(store, 'a'), 'bring-to-front');
		expect(childIds(store, 0)).toEqual(['b', 'c', 'a']);
		roundTrip(store, () => sendToBack(store, 'c'), 'send-to-back');
		expect(childIds(store, 0)).toEqual(['c', 'b', 'a']);
		roundTrip(store, () => bringForward(store, 'c'), 'bring-forward');
		expect(childIds(store, 0)).toEqual(['b', 'c', 'a']);
		roundTrip(store, () => sendBackward(store, 'a'), 'send-backward');
		expect(childIds(store, 0)).toEqual(['b', 'a', 'c']);
	});

	it('are no-ops at the boundaries and fail for unknown ids', () => {
		const store = makeStore();
		const before = store.get();
		bringToFront(store, 'c');
		bringForward(store, 'c');
		sendToBack(store, 'a');
		sendBackward(store, 'a');
		expect(store.get()).toBe(before);
		expect(store.history().length).toBe(0);
		for (const command of [bringToFront, sendToBack, bringForward, sendBackward]) {
			expectFailure(store, () => command(store, 'zz'), 'not_found');
		}
	});
});

describe('moveNode', () => {
	it('moves into a group of another layer at an index', () => {
		const store = makeStore();
		roundTrip(store, () => moveNode(store, 'a', { sceneId: 's1', layerId: 'l2', groupId: 'g' }, 1), 'move-node');
		expect(childIds(store, 0)).toEqual(['b', 'c']);
		expect((store.get().scenes[0]!.layers[1]!.children[0] as GroupNode).children.map((n) => n.id)).toEqual(['d', 'a', 'e']);
	});

	it('moves within the same parent using post-removal indexes, default appends', () => {
		const store = makeStore();
		roundTrip(store, () => moveNode(store, 'a', { sceneId: 's1', layerId: 's1-layer' }), 'move-node');
		expect(childIds(store, 0)).toEqual(['b', 'c', 'a']);
		expectFailure(store, () => moveNode(store, 'a', { sceneId: 's1', layerId: 's1-layer' }, 3), 'invalid');
		roundTrip(store, () => moveNode(store, 'a', { sceneId: 's1', layerId: 's1-layer' }, 0), 'move-node');
		expect(childIds(store, 0)).toEqual(['a', 'b', 'c']);
	});

	it('moves a group out to a layer whose index path shifts after removal', () => {
		const value = fixture();
		value.scenes[0]!.layers[0]!.children.push(group('g0', [rect('inner')]));
		const store = makeStore(value);
		roundTrip(store, () => moveNode(store, 'a', { sceneId: 's1', layerId: 's1-layer', groupId: 'g0' }), 'move-node');
		expect(childIds(store, 0)).toEqual(['b', 'c', 'g0']);
		expect((store.get().scenes[0]!.layers[0]!.children[2] as GroupNode).children.map((n) => n.id)).toEqual(['inner', 'a']);
	});

	it('clears masks that would cross scenes', () => {
		const store = makeStore();
		roundTrip(store, () => moveNode(store, 'e', { sceneId: 's2', layerId: 's2-layer' }), 'move-node');
		expect(childIds(store, 1)).toEqual(['x', 'e']);
		expect(store.get().scenes[1]!.layers[0]!.children[1]).toEqual(rect('e'));
		expectValid(store.get());
		const back = makeStore();
		moveNode(back, 'd', { sceneId: 's2', layerId: 's2-layer' });
		expect((back.get().scenes[0]!.layers[1]!.children[0] as GroupNode).children).toEqual([rect('e')]);
		expectValid(back.get());
	});

	it('moving a group across scenes keeps internal masks and drops external ones', () => {
		const value = fixture();
		const g = value.scenes[0]!.layers[1]!.children[0] as GroupNode;
		g.children.push(group('nested', [rect('n1', { mask: { nodeId: 'a' } }), rect('n2', { mask: { nodeId: 'd' } })]));
		value.scenes[1]!.layers[0]!.children.push(rect('y', { mask: { nodeId: 'x' } }));
		value.scenes[0]!.layers[0]!.children[0] = rect('a', { mask: { nodeId: 'e' } });
		const store = makeStore(value);
		roundTrip(store, () => moveNode(store, 'g', { sceneId: 's2', layerId: 's2-layer' }, 0), 'move-node');
		const moved = store.get().scenes[1]!.layers[0]!.children[0] as GroupNode;
		expect(childIds(store, 1)).toEqual(['g', 'x', 'y']);
		expect(moved.children[1]!.mask).toEqual({ nodeId: 'd' });
		const nested = moved.children[2] as GroupNode;
		expect('mask' in nested.children[0]!).toBe(false);
		expect(nested.children[1]!.mask).toEqual({ nodeId: 'd' });
		expect(store.get().scenes[1]!.layers[0]!.children[2]!.mask).toEqual({ nodeId: 'x' });
		expect('mask' in store.get().scenes[0]!.layers[0]!.children[0]!).toBe(false);
		expectValid(store.get());
	});

	it('keeps masks when moving within a scene', () => {
		const store = makeStore();
		moveNode(store, 'e', { sceneId: 's1', layerId: 's1-layer' });
		expect(store.get().scenes[0]!.layers[0]!.children[3]!.mask).toEqual({ nodeId: 'd' });
	});

	it('refuses moving a node into itself or a descendant', () => {
		const value = fixture();
		(value.scenes[0]!.layers[1]!.children[0] as GroupNode).children.push(group('g-inner', []));
		const store = makeStore(value);
		expectFailure(store, () => moveNode(store, 'g', { sceneId: 's1', layerId: 'l2', groupId: 'g' }), 'invalid');
		expectFailure(store, () => moveNode(store, 'g', { sceneId: 's1', layerId: 'l2', groupId: 'g-inner' }), 'invalid');
		expectFailure(store, () => moveNode(store, 'zz', { sceneId: 's1', layerId: 'l2' }), 'not_found');
		expectFailure(store, () => moveNode(store, 'a', { sceneId: 's1', layerId: 'nope' }), 'not_found');
	});

	it('refuses nesting deeper than MAX_NODE_DEPTH', () => {
		let deep: GroupNode = group('deep0', []);
		const value = fixture();
		for (let i = 1; i < 16; i++) deep = group(`deep${i}`, [deep]);
		value.scenes[1]!.layers[0]!.children.push(deep);
		const store = makeStore(value);
		expectFailure(store, () => moveNode(store, 'g', { sceneId: 's2', layerId: 's2-layer', groupId: 'deep0' }), 'invalid');
	});
});

describe('groupNodes / ungroup', () => {
	it('groups siblings at the topmost selected position, keeping order and transforms', () => {
		const value = doc([scene('s1', 4000, [rect('a'), rect('b', { transform: { ...identity, x: 5 } }), rect('c'), rect('d')])]);
		const store = makeStore(value);
		const id = roundTrip(store, () => groupNodes(store, ['c', 'a'], 'Pair'), 'group-nodes');
		expect(id).toMatch(/^g_/u);
		expect(childIds(store, 0)).toEqual(['b', id, 'd']);
		const created = store.get().scenes[0]!.layers[0]!.children[1] as GroupNode;
		expect(created).toEqual({
			id,
			type: 'group',
			name: 'Pair',
			visible: true,
			locked: false,
			transform: { ...identity },
			opacity: 1,
			children: [rect('a'), rect('c')]
		});
		expectValid(store.get());
		// Before any undo/redo the grouped children keep their identity (structural sharing).
		const fresh = makeStore(value);
		groupNodes(fresh, ['a', 'c']);
		expect((fresh.get().scenes[0]!.layers[0]!.children[1] as GroupNode).children[0]).toBe(value.scenes[0]!.layers[0]!.children[0]);
	});

	it('defaults the name to "Group" and works inside a group', () => {
		const store = makeStore();
		const id = groupNodes(store, ['e', 'd', 'e']);
		const outer = store.get().scenes[0]!.layers[1]!.children[0] as GroupNode;
		expect(outer.children.length).toBe(1);
		expect(outer.children[0]!.id).toBe(id);
		expect(outer.children[0]!.name).toBe('Group');
		expect((outer.children[0] as GroupNode).children.map((n) => n.id)).toEqual(['d', 'e']);
	});

	it('refuses mixed parents, unknown ids and empty lists', () => {
		const store = makeStore();
		expectFailure(store, () => groupNodes(store, ['a', 'd']), 'mixed_parents');
		expectFailure(store, () => groupNodes(store, ['a', 'x']), 'mixed_parents');
		expectFailure(store, () => groupNodes(store, ['a', 'g']), 'mixed_parents');
		expectFailure(store, () => groupNodes(store, ['a', 'zz']), 'not_found');
		expectFailure(store, () => groupNodes(store, []), 'invalid');
	});

	it('refuses grouping past MAX_NODE_DEPTH', () => {
		let deep: Node = rect('leaf');
		for (let i = 0; i < 15; i++) deep = group(`deep${i}`, [deep]);
		const store = makeStore(doc([scene('s1', 1000, [deep])]));
		expectFailure(store, () => groupNodes(store, ['deep14']), 'invalid');
	});

	it('group then ungroup round-trips to the original document', () => {
		const original = fixture();
		const store = makeStore(original);
		const id = groupNodes(store, ['a', 'b']);
		const ids = roundTrip(store, () => ungroup(store, id), 'ungroup');
		expect(ids).toEqual(['a', 'b']);
		expect(store.get()).toEqual(original);
	});

	it('ungroup adds the group translation to static and animated child positions', () => {
		const animated = rect('b', {
			transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 500, value: 2, easing: 'ease_in' }] }, y: 7 }
		});
		const value = doc([
			scene('s1', 4000, [rect('before'), group('g', [rect('a', { transform: { ...identity, x: 3, y: 4 } }), animated], { transform: { ...identity, x: 10, y: -2 } }), rect('after')])
		]);
		const store = makeStore(value);
		const ids = roundTrip(store, () => ungroup(store, 'g'), 'ungroup');
		expect(ids).toEqual(['a', 'b']);
		expect(childIds(store, 0)).toEqual(['before', 'a', 'b', 'after']);
		const [, a, b] = store.get().scenes[0]!.layers[0]!.children;
		expect(a!.transform).toEqual({ ...identity, x: 13, y: 2 });
		expect(b!.transform).toEqual({
			...identity,
			x: { keyframes: [{ atMs: 0, value: 11 }, { atMs: 500, value: 12, easing: 'ease_in' }] },
			y: 5
		});
	});

	it('ungroup keeps child identity at zero translation and clears masks pointing at the group', () => {
		const value = fixture();
		value.scenes[0]!.layers[0]!.children[0] = rect('a', { mask: { nodeId: 'g' } });
		const store = makeStore(value);
		expect(ungroup(store, 'g')).toEqual(['d', 'e']);
		expect(store.get().scenes[0]!.layers[1]!.children[0]).toBe((value.scenes[0]!.layers[1]!.children[0] as GroupNode).children[0]);
		expect('mask' in store.get().scenes[0]!.layers[0]!.children[0]!).toBe(false);
		expect(store.get().scenes[0]!.layers[1]!.children[1]!.mask).toEqual({ nodeId: 'd' });
	});

	it('ungroup drops masks of former children (at any depth) that pointed at the group', () => {
		const value = doc([
			scene('s1', 1000, [
				group('g', [rect('a', { mask: { nodeId: 'g' } }), group('h', [rect('b', { mask: { nodeId: 'g' } }), rect('c', { mask: { nodeId: 'b' } })])], {
					transform: { ...identity, x: 2 }
				})
			])
		]);
		const store = makeStore(value);
		expect(roundTrip(store, () => ungroup(store, 'g'), 'ungroup')).toEqual(['a', 'h']);
		const [a, h] = store.get().scenes[0]!.layers[0]!.children as [Node, GroupNode];
		expect(a).toEqual(rect('a', { transform: { ...identity, x: 2 } }));
		expect(h.transform.x).toBe(2);
		expect(h.children).toEqual([rect('b'), rect('c', { mask: { nodeId: 'b' } })]);
		expectValid(store.get());
	});

	it('ungroup of an empty group removes it', () => {
		const store = makeStore(doc([scene('s1', 1000, [rect('a'), group('empty', [])])]));
		expect(roundTrip(store, () => ungroup(store, 'empty'), 'ungroup')).toEqual([]);
		expect(childIds(store, 0)).toEqual(['a']);
	});

	it.each<[string, Partial<GroupNode>]>([
		['animated x', { transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 1 }] } } }],
		['animated scale', { transform: { ...identity, scaleX: { keyframes: [{ atMs: 0, value: 1 }] } } }],
		['rotation', { transform: { ...identity, rotation: 15 } }],
		['skewX', { transform: { ...identity, skewX: 1 } }],
		['skewY', { transform: { ...identity, skewY: 1 } }],
		['scaleX', { transform: { ...identity, scaleX: 2 } }],
		['scaleY', { transform: { ...identity, scaleY: 0.5 } }],
		['anchor', { transform: { ...identity, anchorX: 0.5 } }],
		['opacity', { opacity: 0.5 }],
		['animated opacity', { opacity: { keyframes: [{ atMs: 0, value: 1 }] } }],
		['filters', { filters: [{ type: 'blur', strength: 1 }] }],
		['mask', { mask: { nodeId: 'a' } }],
		['effects', { effects: [{ phase: 'in', preset: 'fade' }] }],
		['clip', { clip: { startMs: 0, durationMs: 100 } }],
		['blend mode', { blendMode: 'multiply' }],
		['hidden', { visible: false }]
	])('ungroup refuses a group with %s', (_name, extra) => {
		const store = makeStore(doc([scene('s1', 1000, [rect('a'), group('g', [rect('b')], extra)])]));
		expectFailure(store, () => ungroup(store, 'g'), 'not_ungroupable');
	});

	it('ungroup accepts empty filters/effects and normal blend mode', () => {
		const store = makeStore(doc([scene('s1', 1000, [group('g', [rect('b')], { filters: [], effects: [], blendMode: 'normal', locked: true })])]));
		expect(ungroup(store, 'g')).toEqual(['b']);
	});

	it('ungroup refuses non-groups and unknown ids', () => {
		const store = makeStore();
		expectFailure(store, () => ungroup(store, 'a'), 'invalid');
		expectFailure(store, () => ungroup(store, 'zz'), 'not_found');
	});
});

describe('keyframe commands', () => {
	function node(store: DocumentStore, id: string): Node {
		return findNode(store.get(), id)!.node;
	}

	it('setKeyframe turns a static value into one keyframe', () => {
		const store = makeStore();
		roundTrip(store, () => setKeyframe(store, 'a', 'transform.x', 0, 10), 'set-keyframe');
		expect(node(store, 'a').transform.x).toEqual({ keyframes: [{ atMs: 0, value: 10 }] });
		expect(store.history().at(-1)!.target).toBe('a:transform.x');
		roundTrip(store, () => setKeyframe(store, 'a', 'opacity', 100, 0.5, 'ease_out'), 'set-keyframe');
		expect(node(store, 'a').opacity).toEqual({ keyframes: [{ atMs: 100, value: 0.5, easing: 'ease_out' }] });
	});

	it('setKeyframe inserts sorted and replaces at the same time', () => {
		const store = makeStore();
		setKeyframe(store, 'a', 'transform.y', 500, 5);
		roundTrip(store, () => setKeyframe(store, 'a', 'transform.y', 1000, 10), 'set-keyframe');
		roundTrip(store, () => setKeyframe(store, 'a', 'transform.y', 0, 0, { cubicBezier: [0.1, 0.2, 0.3, 1] }), 'set-keyframe');
		roundTrip(store, () => setKeyframe(store, 'a', 'transform.y', 750, 7.5), 'set-keyframe');
		expect(node(store, 'a').transform.y).toEqual({
			keyframes: [
				{ atMs: 0, value: 0, easing: { cubicBezier: [0.1, 0.2, 0.3, 1] } },
				{ atMs: 500, value: 5 },
				{ atMs: 750, value: 7.5 },
				{ atMs: 1000, value: 10 }
			]
		});
		roundTrip(store, () => setKeyframe(store, 'a', 'transform.y', 500, 6, 'ease_in'), 'set-keyframe');
		roundTrip(store, () => setKeyframe(store, 'a', 'transform.y', 0, 1), 'set-keyframe');
		expect(node(store, 'a').transform.y).toEqual({
			keyframes: [
				{ atMs: 0, value: 1, easing: { cubicBezier: [0.1, 0.2, 0.3, 1] } },
				{ atMs: 500, value: 6, easing: 'ease_in' },
				{ atMs: 750, value: 7.5 },
				{ atMs: 1000, value: 10 }
			]
		});
		expectValid(store.get());
	});

	it('setKeyframe supports every transform property and type-specific ones', () => {
		const value = doc([scene('s1', 4000, [rect('r'), audio('snd'), model('m')])], {
			assets: { a1: { id: 'a1', kind: 'audio', src: 'asset:a.mp3', mime: 'audio/mpeg' } }
		});
		const store = makeStore(value);
		for (const property of ['transform.x', 'transform.y', 'transform.scaleX', 'transform.scaleY', 'transform.rotation', 'transform.skewX', 'transform.skewY'] as const) {
			setKeyframe(store, 'r', property, 0, 3);
		}
		expect(node(store, 'r').transform).toEqual({
			x: { keyframes: [{ atMs: 0, value: 3 }] },
			y: { keyframes: [{ atMs: 0, value: 3 }] },
			scaleX: { keyframes: [{ atMs: 0, value: 3 }] },
			scaleY: { keyframes: [{ atMs: 0, value: 3 }] },
			rotation: { keyframes: [{ atMs: 0, value: 3 }] },
			skewX: { keyframes: [{ atMs: 0, value: 3 }] },
			skewY: { keyframes: [{ atMs: 0, value: 3 }] },
			anchorX: 0,
			anchorY: 0
		});
		setKeyframe(store, 'snd', 'volume', 200, 0.25);
		expect((node(store, 'snd') as AudioNode).volume).toEqual({ keyframes: [{ atMs: 200, value: 0.25 }] });
		for (const property of ['rotX', 'rotY', 'rotZ'] as const) setKeyframe(store, 'm', property, 0, 90);
		const m = node(store, 'm') as Model3dNode;
		expect([m.rotX, m.rotY, m.rotZ]).toEqual([
			{ keyframes: [{ atMs: 0, value: 90 }] },
			{ keyframes: [{ atMs: 0, value: 90 }] },
			{ keyframes: [{ atMs: 0, value: 90 }] }
		]);
		expectValid(store.get());
	});

	it('setKeyframe rejects properties missing on the node type and bad arguments', () => {
		const store = makeStore();
		expectFailure(store, () => setKeyframe(store, 'a', 'volume', 0, 1), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'rotX', 0, 1), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'transform.anchorX' as never, 0, 1), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'width' as never, 0, 1), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'opacity', -1, 1), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'opacity', 1.5, 1), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'opacity', 0, Number.NaN), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'opacity', 0, Number.POSITIVE_INFINITY), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'opacity', 0, 1.5), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'opacity', 0, -0.1), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'transform.x', 0, 10, 'bounce' as never), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'transform.x', 0, 10, { cubicBezier: [2, 0, 0.5, 1] }), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'a', 'transform.x', 0, 10, { cubicBezier: [0.2, 0, 0.8, 1], extra: 1 } as never), 'invalid');
		expectFailure(store, () => setKeyframe(store, 'zz', 'opacity', 0, 1), 'not_found');

		const audioStore = makeStore(
			doc([scene('s1', 4000, [audio('snd')])], { assets: { a1: { id: 'a1', kind: 'audio', src: 'asset:a.mp3', mime: 'audio/mpeg' } } })
		);
		expectFailure(audioStore, () => setKeyframe(audioStore, 'snd', 'volume', 0, 4.1), 'invalid');
		expectFailure(audioStore, () => setKeyframe(audioStore, 'snd', 'volume', 0, -0.1), 'invalid');
	});

	it('setNodesProps enforces post-batch mask cycles/chains while allowing unmask+remask in one batch', () => {
		const store = makeStore();
		// Mutual cycle a -> b, b -> a must fail.
		expectFailure(
			store,
			() =>
				setNodesProps(store, [
					{ id: 'a', patch: { mask: { nodeId: 'b' } } },
					{ id: 'b', patch: { mask: { nodeId: 'a' } } }
				]),
			'invalid'
		);
		// Chain a -> b, b -> c must fail.
		expectFailure(
			store,
			() =>
				setNodesProps(store, [
					{ id: 'a', patch: { mask: { nodeId: 'b' } } },
					{ id: 'b', patch: { mask: { nodeId: 'c' } } }
				]),
			'invalid'
		);
		// Node d is masked by nothing and masks e; trying to mask a by e fails (already target-masked),
		// and masking d by a fails because e already masks by d (node-is-mask).
		expectFailure(store, () => setNodesProps(store, [{ id: 'd', patch: { mask: { nodeId: 'a' } } }]), 'invalid');
		// Clearing e's mask while masking a by e in the same batch succeeds validly.
		setNodesProps(store, [
			{ id: 'e', patch: { mask: undefined } },
			{ id: 'a', patch: { mask: { nodeId: 'e' } } }
		]);
		expect(node(store, 'a').mask).toEqual({ nodeId: 'e' });
		expect(node(store, 'e').mask).toBeUndefined();
		expectValid(store.get());
	});

	it('single-item commands enforce schema field validation consistently', () => {
		const store = makeStore();
		expectFailure(store, () => setNodeProps(store, 'a', { opacity: 2 }), 'invalid');
		expectFailure(store, () => setNodeProps(store, 'a', { transform: { ...identity, anchorX: 1.5 } }), 'invalid');
		expectFailure(store, () => addNode(store, { sceneId: 's1', layerId: 's1-layer' }, rect('bad', { opacity: -1 })), 'invalid');
		expectFailure(store, () => addLayer(store, 's1', { opacity: 2 }), 'invalid');
		expectFailure(store, () => addScene(store, { background: 'red' as never }), 'invalid');
	});

	it('rapid setKeyframe edits of one property coalesce', () => {
		let t = 0;
		const original = fixture();
		const store = createStore(original, { now: () => (t += 10) });
		setKeyframe(store, 'a', 'transform.x', 0, 1);
		setKeyframe(store, 'a', 'transform.x', 0, 2);
		setKeyframe(store, 'a', 'transform.x', 0, 3);
		expect(store.history().length).toBe(1);
		store.undo();
		expect(store.get()).toEqual(original);
	});

	it('removeKeyframe removes one of several', () => {
		const store = makeStore();
		for (const [at, v] of [[0, 0], [500, 0.5], [1000, 1]] as const) setKeyframe(store, 'a', 'opacity', at, v);
		roundTrip(store, () => removeKeyframe(store, 'a', 'opacity', 500), 'remove-keyframe');
		expect(node(store, 'a').opacity).toEqual({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 1 }] });
		expect(store.history().at(-1)!.target).toBe('a:opacity');
	});

	it('removeKeyframe collapses to the remaining value when one is left', () => {
		const store = makeStore();
		setKeyframe(store, 'a', 'transform.rotation', 0, 30);
		setKeyframe(store, 'a', 'transform.rotation', 400, 90);
		roundTrip(store, () => removeKeyframe(store, 'a', 'transform.rotation', 0), 'remove-keyframe');
		expect(node(store, 'a').transform.rotation).toBe(90);
	});

	it('removeKeyframe collapses to the removed value when none is left', () => {
		const store = makeStore();
		setKeyframe(store, 'a', 'transform.scaleX', 250, 2);
		roundTrip(store, () => removeKeyframe(store, 'a', 'transform.scaleX', 250), 'remove-keyframe');
		expect(node(store, 'a').transform.scaleX).toBe(2);
		expectValid(store.get());
	});

	it('removeKeyframe fails for static values, missing times, unknown nodes and unsupported properties', () => {
		const store = makeStore();
		expectFailure(store, () => removeKeyframe(store, 'a', 'opacity', 0), 'not_found');
		setKeyframe(store, 'a', 'opacity', 0, 1);
		expectFailure(store, () => removeKeyframe(store, 'a', 'opacity', 5), 'not_found');
		expectFailure(store, () => removeKeyframe(store, 'zz', 'opacity', 0), 'not_found');
		expectFailure(store, () => removeKeyframe(store, 'a', 'volume', 0), 'invalid');
	});
});
