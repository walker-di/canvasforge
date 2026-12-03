// CF-308: 3D node maths (rotation with auto-spin, clip time), document detection, the asset-kind
// check and the addModel3d command.
import { describe, expect, it } from 'vitest';
import {
	CommandError,
	MODEL3D_PRIMITIVES,
	addModel3d,
	createStore,
	documentHasModel3d,
	model3dClipSeconds,
	model3dRotation,
	parseDocument,
	type AssetRef,
	type Model3dNode
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function model(id: string, extra: Partial<Model3dNode> = {}): Model3dNode {
	return {
		id,
		type: 'model3d',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 200,
		height: 200,
		source: { kind: 'primitive', shape: 'cube' },
		rotX: 0,
		rotY: 0,
		rotZ: 0,
		camera: { fov: 35, distance: 4 },
		environment: 'room',
		...extra
	};
}

describe('model3dRotation (CF-308)', () => {
	it('samples rotX / rotY / rotZ keyframes in degrees', () => {
		const node = model('m', { rotX: 10, rotY: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 90 }] }, rotZ: -5 });
		expect(model3dRotation(node, 0)).toEqual({ x: 10, y: 0, z: -5 });
		expect(model3dRotation(node, 500)).toEqual({ x: 10, y: 45, z: -5 });
		expect(model3dRotation(node, 2000)).toEqual({ x: 10, y: 90, z: -5 });
	});

	it('adds the auto-spin on its axis from the scene time, in any seek order', () => {
		const node = model('m', { rotY: 30, autoSpin: { axis: 'y', degPerSec: 90 } });
		const late = model3dRotation(node, 2000);
		expect(model3dRotation(node, 0)).toEqual({ x: 0, y: 30, z: 0 });
		expect(model3dRotation(node, 1000)).toEqual({ x: 0, y: 120, z: 0 });
		expect(model3dRotation(node, 2000)).toEqual(late);
		expect(late.y).toBe(210);
		expect(model3dRotation(model('m', { autoSpin: { axis: 'x', degPerSec: -45 } }), 2000)).toEqual({ x: -90, y: 0, z: 0 });
		expect(model3dRotation(model('m', { autoSpin: { axis: 'z', degPerSec: 0 } }), 2000)).toEqual({ x: 0, y: 0, z: 0 });
	});

	it('writes into `out` and turns a non-finite result into 0', () => {
		const out = { x: 1, y: 1, z: 1 };
		expect(model3dRotation(model('m', { autoSpin: { axis: 'z', degPerSec: Number.MAX_VALUE } }), 1e300, out)).toBe(out);
		expect(out).toEqual({ x: 0, y: 0, z: 0 });
	});

	it('gives clip time in seconds of the scene time, never negative', () => {
		expect(model3dClipSeconds(0)).toBe(0);
		expect(model3dClipSeconds(1500)).toBe(1.5);
		expect(model3dClipSeconds(-20)).toBe(0);
		expect(model3dClipSeconds(Number.NaN)).toBe(0);
	});
});

describe('model3d documents (CF-308, RF-14)', () => {
	const asset: AssetRef = { id: 'm3d-1', kind: 'model3d', src: 'data:model/gltf-binary;base64,Z2xURg==', mime: 'model/gltf-binary', bytes: 4, sha256: 'a'.repeat(64) };

	it('detects 3D nodes in groups and model3d assets', () => {
		expect(documentHasModel3d(doc([scene('s1', 1000, [rect('a')])]))).toBe(false);
		const grouped = doc([scene('s1', 1000, [{ id: 'g', type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children: [model('m')] }])]);
		expect(documentHasModel3d(grouped)).toBe(true);
		expect(documentHasModel3d(doc([scene('s1', 1000, [])], { assets: { [asset.id]: asset } }))).toBe(true);
		expect(MODEL3D_PRIMITIVES).toEqual(['cube', 'torus', 'crystal', 'mockup']);
	});

	it('requires the source asset of a 3D node to be a model3d asset', () => {
		const image: AssetRef = { id: 'img', kind: 'image', src: 'asset:a.png', mime: 'image/png' };
		const bad = doc([scene('s1', 1000, [model('m', { source: { kind: 'asset', assetId: 'img' } })])], { assets: { img: image } });
		const result = parseDocument(bad);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.issues).toContainEqual({ path: 'scenes.0.layers.0.children.0.source.assetId', message: 'asset "img" is a image asset, not a model3d asset' });
		const good = doc([scene('s1', 1000, [model('m', { source: { kind: 'asset', assetId: asset.id } })])], { assets: { [asset.id]: asset } });
		expect(parseDocument(good).ok).toBe(true);
	});
});

describe('addModel3d (CF-308)', () => {
	const asset: AssetRef = { id: 'm3d-1', kind: 'model3d', src: 'data:model/gltf-binary;base64,Z2xURg==', mime: 'model/gltf-binary', bytes: 4, sha256: 'a'.repeat(64) };
	const parent = { sceneId: 's1', layerId: 's1-layer' };

	it('adds a primitive in one undo step', () => {
		const store = createStore(doc([scene('s1', 4000, [rect('a')])]));
		expect(addModel3d(store, parent, { node: model('m1', { source: { kind: 'primitive', shape: 'torus' } }) })).toBe('m1');
		expect(store.history().map((entry) => entry.label)).toEqual(['add-model3d']);
		expect(parseDocument(store.get()).ok).toBe(true);
		store.undo();
		expect(store.get().scenes[0]!.layers[0]!.children.map((node) => node.id)).toEqual(['a']);
	});

	it('adds a model file with its asset in one undo step, reusing the same asset', () => {
		let t = 0;
		const store = createStore(doc([scene('s1', 4000, [rect('a')])]), { now: () => (t += 10_000) });
		const node = (id: string) => model(id, { source: { kind: 'asset', assetId: asset.id } });
		addModel3d(store, parent, { asset, node: node('m1') });
		addModel3d(store, parent, { asset, node: node('m2') }, 0);
		expect(store.history().map((entry) => entry.label)).toEqual(['add-model3d', 'add-model3d']);
		expect(Object.keys(store.get().assets)).toEqual([asset.id]);
		expect(store.get().scenes[0]!.layers[0]!.children.map((item) => item.id)).toEqual(['m2', 'a', 'm1']);
		store.undo();
		store.undo();
		expect(store.get().assets).toEqual({});
	});

	it('refuses a missing or wrong asset, an asset for a primitive and invalid nodes', () => {
		const store = createStore(doc([scene('s1', 4000, [rect('a')])]));
		const fileNode = model('m1', { source: { kind: 'asset', assetId: asset.id } });
		expect(() => addModel3d(store, parent, { node: fileNode })).toThrow(CommandError);
		expect(() => addModel3d(store, parent, { asset: { ...asset, kind: 'image' }, node: fileNode })).toThrow(CommandError);
		expect(() => addModel3d(store, parent, { asset: { ...asset, id: 'other' }, node: fileNode })).toThrow(CommandError);
		expect(() => addModel3d(store, parent, { asset, node: model('m2') })).toThrow(CommandError);
		expect(() => addModel3d(store, parent, { node: model('m3', { camera: { fov: 400, distance: 4 } }) })).toThrow(CommandError);
		expect(() => addModel3d(store, parent, { node: model('a') })).toThrow(CommandError);
		expect(() => addModel3d(store, parent, { node: rect('r') as never })).toThrow(CommandError);
		expect(store.history()).toHaveLength(0);
	});
});
