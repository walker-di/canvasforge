// CF-208: the commands behind the editor panels (Inspector multi-edit, document fields, image
// insert) and the stricter validation of scene and layer updates.
import { describe, expect, it } from 'vitest';
import {
	CommandError,
	addImage,
	createStore,
	maskBlocker,
	maskBlockers,
	parseDocument,
	planNodesProps,
	setNodesProps,
	updateDocument,
	updateLayer,
	updateScene,
	type AssetRef,
	type CFDocument,
	type CommandErrorCode,
	type DocumentStore,
	type GroupNode,
	type ImageNode,
	type ShapeNode
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function fixture(): CFDocument {
	return doc([scene('s1', 4000, [rect('a'), rect('b'), rect('c', { locked: true })])]);
}

function makeStore(value: CFDocument = fixture(), step = 10_000): DocumentStore {
	let t = 0;
	return createStore(value, { now: () => (t += step) });
}

function node(store: DocumentStore, id: string): ShapeNode {
	return store.get().scenes[0]!.layers[0]!.children.find((item) => item.id === id) as ShapeNode;
}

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
	expect(store.get()).toBe(before);
	expect(store.history().length).toBe(entries);
}

function expectValid(value: CFDocument): void {
	expect(parseDocument(structuredClone(value))).toEqual({ ok: true, value });
}

describe('setNodesProps (CF-208)', () => {
	it('edits several nodes in one transaction, one undo step', () => {
		const store = makeStore();
		setNodesProps(store, [
			{ id: 'a', patch: { opacity: 0.5, transform: { x: 10 } } },
			{ id: 'b', patch: { opacity: 0.5, fill: '#00ff00' } }
		]);
		expect(store.history()).toHaveLength(1);
		expect(store.history()[0]!.label).toBe('set-props');
		expect(node(store, 'a').opacity).toBe(0.5);
		expect(node(store, 'a').transform).toEqual({ ...identity, x: 10 });
		expect(node(store, 'b').fill).toBe('#00ff00');
		expectValid(store.get());
		store.undo();
		expect(node(store, 'a').opacity).toBe(1);
		expect(node(store, 'b').fill).toBe('#ff0000');
	});

	it('refuses the whole edit when one node would become invalid', () => {
		const store = makeStore();
		expectFailure(store, () => setNodesProps(store, [{ id: 'a', patch: { opacity: 0.2 } }, { id: 'b', patch: { opacity: 2 } }]), 'invalid');
		expectFailure(store, () => setNodesProps(store, [{ id: 'a', patch: { width: -1 } }]), 'invalid');
		expectFailure(store, () => setNodesProps(store, [{ id: 'a', patch: { fill: 'red' } }]), 'invalid');
		expectFailure(store, () => setNodesProps(store, [{ id: 'zz', patch: { opacity: 0.2 } }]), 'not_found');
		expectFailure(store, () => setNodesProps(store, [{ id: 'a', patch: { id: 'x' } as never }]), 'invalid');
	});

	it('removes keys set to undefined; an empty list or an edit that changes nothing records nothing', () => {
		const store = makeStore();
		setNodesProps(store, [{ id: 'a', patch: { name: 'Box' } }]);
		setNodesProps(store, [{ id: 'a', patch: { name: undefined } }]);
		expect('name' in node(store, 'a')).toBe(false);
		const before = store.get();
		const entries = store.history().length;
		setNodesProps(store, []);
		setNodesProps(store, [{ id: 'a', patch: { opacity: 1 } }]);
		expect(store.get()).toBe(before);
		expect(store.history()).toHaveLength(entries);
	});

	it('coalesces with the same label and target; a different target is a new step', () => {
		const store = makeStore(fixture(), 100);
		for (const opacity of [0.9, 0.8, 0.7]) setNodesProps(store, [{ id: 'a', patch: { opacity } }], { label: 'inspector-opacity', target: 'inspector:opacity:a' });
		expect(store.history()).toHaveLength(1);
		setNodesProps(store, [{ id: 'a', patch: { opacity: 0.6 } }], { label: 'inspector-opacity', target: 'inspector:opacity:a,b' });
		expect(store.history()).toHaveLength(2);
		store.undo();
		store.undo();
		expect(node(store, 'a').opacity).toBe(1);
	});
});

describe('updateDocument (CF-208)', () => {
	it('changes title, size, fps and background with validation, coalescing', () => {
		const store = makeStore(fixture(), 100);
		updateDocument(store, { title: 'Promo' });
		updateDocument(store, { title: 'Promo 2' });
		expect(store.history()).toHaveLength(1);
		expect(store.history()[0]!.label).toBe('update-document');
		updateDocument(store, { width: 1920, height: 1080, fps: 60, background: '#ffffff' });
		expect(store.get()).toMatchObject({ title: 'Promo 2', width: 1920, height: 1080, fps: 60, background: '#ffffff' });
		expectValid(store.get());
		for (const patch of [{ width: 0 }, { height: 1.5 }, { fps: 29 }, { background: 'blue' }, { scenes: [] }, { title: 'x'.repeat(201) }]) {
			expectFailure(store, () => updateDocument(store, patch as never), 'invalid');
		}
	});
});

describe('updateScene / updateLayer validation (CF-208)', () => {
	it('refuses scene fields the schema rejects', () => {
		const store = makeStore();
		expectFailure(store, () => updateScene(store, 's1', { background: 'red' }), 'invalid');
		expectFailure(store, () => updateScene(store, 's1', { width: 0 }), 'invalid');
		expectFailure(store, () => updateScene(store, 's1', { transitionIn: { kind: 'slide', direction: 'nowhere', durationMs: 100 } as never }), 'invalid');
		updateScene(store, 's1', { width: 640, height: 360, transitionIn: { kind: 'crossfade', durationMs: 300 } });
		expectValid(store.get());
	});

	it('updateLayer validates, and opts set the label or drop the target', () => {
		const store = makeStore(fixture(), 100);
		expectFailure(store, () => updateLayer(store, 's1-layer', { opacity: 3 }), 'invalid');
		expectFailure(store, () => updateLayer(store, 's1-layer', { name: 'x'.repeat(201) }), 'invalid');
		updateLayer(store, 's1-layer', { visible: false }, { label: 'layer-visibility', target: undefined });
		updateLayer(store, 's1-layer', { visible: true }, { label: 'layer-visibility', target: undefined });
		expect(store.history().map((entry) => entry.label)).toEqual(['layer-visibility', 'layer-visibility']);
		updateLayer(store, 's1-layer', { name: 'B' });
		updateLayer(store, 's1-layer', { name: 'Bg' });
		expect(store.history()).toHaveLength(3);
		expect(store.history().at(-1)!.target).toBe('s1-layer');
	});
});

describe('addImage (CF-208)', () => {
	const asset: AssetRef = { id: 'img-1', kind: 'image', src: 'data:image/png;base64,AAAA', mime: 'image/png', width: 4, height: 2, sha256: 'a'.repeat(64) };
	const image = (id: string, assetId = 'img-1'): ImageNode => ({
		id,
		type: 'image',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		assetId,
		width: 40,
		height: 20,
		fit: 'cover'
	});

	it('adds the asset and the node in one step, reusing the same asset', () => {
		const store = makeStore();
		addImage(store, { sceneId: 's1', layerId: 's1-layer' }, { asset, node: image('i1') });
		expect(store.history()).toHaveLength(1);
		expect(store.history()[0]!.label).toBe('add-image');
		expect(store.get().assets['img-1']).toEqual(asset);
		addImage(store, { sceneId: 's1', layerId: 's1-layer' }, { asset, node: image('i2') });
		expect(Object.keys(store.get().assets)).toEqual(['img-1']);
		expect(store.get().scenes[0]!.layers[0]!.children.map((item) => item.id)).toEqual(['a', 'b', 'c', 'i1', 'i2']);
		expectValid(store.get());
		store.undo();
		store.undo();
		expect(store.get().assets).toEqual({});
	});

	it('refuses mismatched, conflicting or invalid input', () => {
		const store = makeStore();
		addImage(store, { sceneId: 's1', layerId: 's1-layer' }, { asset, node: image('i1') });
		expectFailure(store, () => addImage(store, { sceneId: 's1', layerId: 's1-layer' }, { asset, node: image('i2', 'other') }), 'invalid');
		expectFailure(store, () => addImage(store, { sceneId: 's1', layerId: 's1-layer' }, { asset: { ...asset, sha256: 'b'.repeat(64) }, node: image('i2') }), 'invalid');
		expectFailure(store, () => addImage(store, { sceneId: 's1', layerId: 's1-layer' }, { asset, node: { ...image('i2'), width: 0 } }), 'invalid');
		expectFailure(store, () => addImage(store, { sceneId: 's1', layerId: 's1-layer' }, { asset, node: image('a') }), 'invalid');
		expectFailure(store, () => addImage(store, { sceneId: 's1', layerId: 'nope' }, { asset, node: image('i2') }), 'not_found');
	});
});

describe('maskBlockers (CF-208)', () => {
	it('answers like maskBlocker for every node, in one walk', () => {
		const group: GroupNode = { id: 'g', type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children: [rect('g1'), rect('g2')] };
		const document = doc([
			scene('s1', 1000, [rect('a'), rect('b', { mask: { nodeId: 'c' } }), rect('c'), group, rect('t'), rect('masked', { mask: { nodeId: 'x' } })]),
			scene('s2', 1000, [rect('other')])
		]);
		const ids = ['a', 'b', 'c', 'g', 'g1', 't', 'masked', 'other', 'missing'];
		for (const target of ['t', 'c', 'g1', 'g', 'b', 'missing']) {
			const all = maskBlockers(document, ids, target);
			expect([...all.keys()]).toEqual(ids);
			for (const id of ids) expect(all.get(id), `${id} -> ${target}`).toBe(maskBlocker(document, id, target));
		}
	});
});

describe('planNodesProps (CF-306)', () => {
	it('validates like setNodesProps and returns a recipe without touching the store', () => {
		const store = makeStore();
		const before = store.get();
		const recipe = planNodesProps(before, [{ id: 'a', patch: { opacity: 0.25 } }]);
		expect(recipe).toBeTypeOf('function');
		expect(store.get()).toBe(before);
		expect(store.history()).toHaveLength(0);
		store.transact('plan', recipe!);
		expect(node(store, 'a').opacity).toBe(0.25);
		expect(store.history()).toHaveLength(1);
	});

	it('returns null for no edits and throws on invalid or locked ones', () => {
		const document = fixture();
		expect(planNodesProps(document, [])).toBeNull();
		expect(() => planNodesProps(document, [{ id: 'a', patch: { opacity: 2 } }])).toThrow(CommandError);
		expect(() => planNodesProps(document, [{ id: 'missing', patch: { opacity: 0.5 } }])).toThrow(CommandError);
	});
});
