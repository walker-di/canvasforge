// CF-308: 3D in the editor with a fake 3D module (no Three in Node): lazy loading only for documents
// with 3D, primitive and file inserts as one undo step, import checks and error codes, the stage
// bridge and the `model3d` event, export bridges of their own, and the Inspector's 3D fields.
import { findNode, nodeIssues, type CFDocument, type Model3dNode } from '@canvasforge/core';
import type { Model3dBridge } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, type MediaModule, type Model3dModule } from '../src/index.js';
import { numberField, numberFieldEdits, valueField, valueFieldEdits, inspectedNodes } from '../src/inspector.js';
import { createModel3dElement, model3dFileType } from '../src/model3d.js';
import { doc, fakeRendererFactory, flush, manualScheduler, rect, scene, type FakeRenderer } from './helpers.js';

interface FakeBridge extends Model3dBridge {
	destroyed: boolean;
	probe: ReturnType<typeof vi.fn>;
	info(nodeId: string): { state: 'loading' | 'ready' | 'error'; clips: string[]; triangles: number; warnings: [] } | undefined;
	states: Map<string, 'loading' | 'ready' | 'error'>;
}

function fakeModule() {
	const bridges: FakeBridge[] = [];
	let probeError: unknown;
	let probeWarnings: { code: string; message: string }[] = [];
	const createModel3dBridge = vi.fn((_options: { three: unknown; onContextRestored?: () => void }) => {
		const states = new Map<string, 'loading' | 'ready' | 'error'>();
		const bridge: FakeBridge = {
			destroyed: false,
			states,
			async prepare(node) {
				states.set(node.id, 'ready');
			},
			draw: () => undefined,
			dispose(id) {
				states.delete(id);
			},
			destroy() {
				bridge.destroyed = true;
			},
			probe: vi.fn(async () => {
				if (probeError) throw probeError;
				return { format: 'glb', triangles: 12, clips: ['Spin'], warnings: probeWarnings };
			}),
			info: (id) => (states.has(id) ? { state: states.get(id)!, clips: ['Spin'], triangles: 12, warnings: [] } : undefined)
		};
		bridges.push(bridge);
		return bridge;
	});
	const module = { createModel3dBridge, loadThree: vi.fn(async () => ({})) } as unknown as Model3dModule;
	const loader = vi.fn(async () => module);
	return {
		loader,
		bridges,
		createModel3dBridge,
		failProbe(error: unknown) {
			probeError = error;
		},
		warnOnProbe(warnings: { code: string; message: string }[]) {
			probeWarnings = warnings;
		}
	};
}

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

async function setup(model3d: false | (() => Promise<Model3dModule>), document: CFDocument = doc([scene('s', 2000, [rect('r')])], { width: 400, height: 300 }), media?: () => Promise<MediaModule>) {
	const { factory, instances } = fakeRendererFactory();
	const editor = await createEditor({ document, assets: { loadBytes: () => Promise.reject(new Error('no assets')) }, fonts: { ensure: async () => {} }, resolution: 1, renderer: factory, scheduler: manualScheduler(), model3d, ...(media ? { media } : {}) });
	editors.push(editor);
	return { editor, stage: instances[0] as FakeRenderer, instances };
}

const node3d = (editor: Editor, id: string): Model3dNode => findNode(editor.store.get(), id)!.node as Model3dNode;
const glbFile = (size = 64, name = 'gem.glb', type = ''): File => new File([new Uint8Array(size).fill(7)], name, { type });

describe('editor 3D loading (CF-308)', () => {
	it('never loads the 3D module for a document without 3D, and loads it once on the first insert', async () => {
		const fake = fakeModule();
		const { editor, stage } = await setup(fake.loader);
		await flush();
		expect(fake.loader).not.toHaveBeenCalled();
		expect(editor.model3dAvailable).toBe(true);
		const before = editor.store.history().length;
		const id = editor.insertModel3d('torus');
		expect(editor.store.history()).toHaveLength(before + 1);
		expect(editor.store.history().at(-1)?.label).toBe('add-model3d');
		expect(node3d(editor, id)).toMatchObject({ type: 'model3d', width: 150, height: 150, source: { kind: 'primitive', shape: 'torus' }, environment: 'room', camera: { fov: 35, distance: 4 } });
		expect(nodeIssues(node3d(editor, id))).toEqual([]);
		await vi.waitFor(() => expect(stage.model3dBridge()).toBe(fake.bridges[0]));
		editor.insertModel3d('cube');
		await flush();
		expect(fake.loader).toHaveBeenCalledTimes(1);
		expect(fake.createModel3dBridge).toHaveBeenCalledTimes(1);
		editor.undo();
		editor.undo();
		expect(findNode(editor.store.get(), id)).toBeUndefined();
	});

	it('loads it for a document that has 3D, fires model3d when a node is ready, and destroys the bridge after the renderer', async () => {
		const fake = fakeModule();
		const document = doc([scene('s', 1000, [createModel3dElement('m', { kind: 'primitive', shape: 'cube' }, { width: 100, height: 100 }, { x: 50, y: 50 })])]);
		const { editor, stage } = await setup(fake.loader, document);
		await vi.waitFor(() => expect(stage.model3dBridge()).toBeTruthy());
		const events: string[] = [];
		editor.on('model3d', (nodeId) => events.push(nodeId));
		expect(editor.model3dInfo('m')).toBeUndefined();
		await stage.model3dBridge()!.prepare(node3d(editor, 'm'), undefined, { assets: { loadBytes: async () => new Uint8Array() } });
		expect(events).toEqual(['m']);
		expect(editor.model3dInfo('m')).toMatchObject({ state: 'ready', clips: ['Spin'] });
		// A second prepare without a state change fires nothing.
		await stage.model3dBridge()!.prepare(node3d(editor, 'm'), undefined, { assets: { loadBytes: async () => new Uint8Array() } });
		expect(events).toEqual(['m']);
		editor.destroy();
		expect(stage.destroyed).toBe(true);
		expect(fake.bridges[0]?.destroyed).toBe(true);
	});

	it('draws the stage again when the stage bridge gets its WebGL context back', async () => {
		const fake = fakeModule();
		const scheduler = manualScheduler();
		const { factory, instances } = fakeRendererFactory();
		const document = doc([scene('s', 1000, [createModel3dElement('m', { kind: 'primitive', shape: 'cube' }, { width: 100, height: 100 }, { x: 50, y: 50 })])]);
		const editor = await createEditor({ document, assets: { loadBytes: () => Promise.reject(new Error('no assets')) }, fonts: { ensure: async () => {} }, resolution: 1, renderer: factory, scheduler, model3d: fake.loader });
		editors.push(editor);
		const stage = instances[0] as FakeRenderer;
		await vi.waitFor(() => expect(stage.model3dBridge()).toBeTruthy());
		scheduler.frame(16);
		await flush();
		expect(scheduler.pending).toBe(0);
		const before = stage.renders().length;
		const options = fake.createModel3dBridge.mock.calls[0]![0];
		expect(options.onContextRestored).toBeTypeOf('function');
		options.onContextRestored!();
		scheduler.frame(32);
		await flush();
		expect(stage.renders()).toHaveLength(before + 1);
		// Not after destroy.
		editor.destroy();
		options.onContextRestored!();
		expect(scheduler.pending).toBe(0);
	});

	it('turns 3D off with model3d: false (inserting a primitive still works, files are refused)', async () => {
		const { editor, stage } = await setup(false);
		expect(editor.model3dAvailable).toBe(false);
		editor.insertModel3d('crystal');
		await flush();
		expect(stage.model3dBridge()).toBeNull();
		await expect(editor.insertModel3dFile(glbFile())).rejects.toMatchObject({ code: 'unsupported' });
	});

	it('reports a module that fails to load and tries again next time', async () => {
		const errors: unknown[] = [];
		let fail = true;
		const fake = fakeModule();
		const loader = vi.fn(async () => {
			if (fail) throw new Error('chunk failed');
			return fake.loader();
		});
		const { editor, stage } = await setup(loader);
		editor.on('error', (error) => errors.push(error));
		await expect(editor.insertModel3dFile(glbFile())).rejects.toMatchObject({ code: 'unsupported' });
		expect(errors).toHaveLength(1);
		fail = false;
		await editor.insertModel3dFile(glbFile());
		expect(stage.model3dBridge()).toBe(fake.bridges[0]);
	});
});

describe('editor.insertModel3dFile (CF-308)', () => {
	it('stores a checked model file as a content-addressed data: asset with a node, in one undo step', async () => {
		const fake = fakeModule();
		const { editor } = await setup(fake.loader);
		const before = editor.store.history().length;
		const { nodeId, assetId } = await editor.insertModel3dFile(glbFile(64, 'Robot Arm.glb'));
		expect(assetId).toMatch(/^m3d-[0-9a-f]{16}$/u);
		expect(editor.store.history()).toHaveLength(before + 1);
		expect(editor.store.get().assets[assetId]).toMatchObject({ kind: 'model3d', mime: 'model/gltf-binary', bytes: 64 });
		expect(editor.store.get().assets[assetId]?.src.startsWith('data:model/gltf-binary;base64,')).toBe(true);
		expect(node3d(editor, nodeId)).toMatchObject({ name: 'Robot Arm', source: { kind: 'asset', assetId } });
		expect(fake.bridges[0]?.probe).toHaveBeenCalledWith(expect.any(Uint8Array), { mime: 'model/gltf-binary', name: 'Robot Arm.glb' });
		expect((await editor.insertModel3dFile(glbFile(64, 'Robot Arm.glb'))).warnings).toEqual([]);
		editor.undo();
		// The same file again reuses the asset.
		const again = await editor.insertModel3dFile(glbFile(64, 'Robot Arm.glb'));
		expect(again.assetId).toBe(assetId);
		editor.undo();
		editor.undo();
		expect(editor.store.get().assets[assetId]).toBeUndefined();
	});

	it('resolves with the import warnings of the bridge (many triangles, downscaled textures)', async () => {
		const fake = fakeModule();
		const { editor } = await setup(fake.loader);
		const warnings = [
			{ code: 'many_triangles', message: 'the model has 300000 triangles' },
			{ code: 'texture_downscaled', message: '1 texture(s) were scaled down' }
		];
		fake.warnOnProbe(warnings);
		const result = await editor.insertModel3dFile(glbFile(32, 'dense.glb'));
		expect(result.warnings).toEqual(warnings);
		expect(node3d(editor, result.nodeId).source).toEqual({ kind: 'asset', assetId: result.assetId });
	});

	it('refuses other files, files over 30 MiB and models the bridge rejects, with error codes', async () => {
		const fake = fakeModule();
		const { editor } = await setup(fake.loader);
		await expect(editor.insertModel3dFile(glbFile(10, 'photo.png', 'image/png'))).rejects.toMatchObject({ code: 'unsupported' });
		const big = { size: 30 * 1024 * 1024 + 1, type: '', name: 'big.glb', arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Blob;
		await expect(editor.insertModel3dFile(big)).rejects.toMatchObject({ code: 'too_large' });
		for (const [code, expected] of [
			['too_complex', 'too_complex'],
			['external_resource', 'external_resource'],
			['decoder_missing', 'decoder_missing'],
			['parse', 'decode']
		] as const) {
			fake.failProbe(Object.assign(new Error(code), { code }));
			await expect(editor.insertModel3dFile(glbFile(16, 'x.gltf'))).rejects.toMatchObject({ code: expected });
		}
		expect(Object.keys(editor.store.get().assets)).toEqual([]);
	});

	it('recognises model files by extension, then MIME type', () => {
		expect(model3dFileType({ type: '', name: 'a.GLB' })).toBe('.glb');
		expect(model3dFileType({ type: 'application/octet-stream', name: 'a.obj' })).toBe('.obj');
		expect(model3dFileType({ type: 'model/gltf+json' })).toBe('.gltf');
		expect(model3dFileType({ type: 'image/png', name: 'a.png' })).toBeNull();
	});
});

describe('3D exports (CF-308)', () => {
	it('gives the video export renderer a bridge of its own and destroys it afterwards', async () => {
		const fake = fakeModule();
		let finish: (blob: Blob) => void = () => undefined;
		const media = {
			createMediaPipeline: vi.fn() as never,
			probeVideo: vi.fn() as never,
			canExport: vi.fn() as never,
			exportVideo: vi.fn(() => new Promise<Blob>((resolve) => (finish = resolve))) as never
		} as MediaModule;
		const document = doc([scene('s', 1000, [createModel3dElement('m', { kind: 'primitive', shape: 'cube' }, { width: 100, height: 100 }, { x: 50, y: 50 })])]);
		const { editor, instances } = await setup(fake.loader, document, async () => media);
		const promise = editor.export.video({ format: 'webm' });
		await vi.waitFor(() => expect(instances).toHaveLength(2));
		const exportRenderer = instances[1] as FakeRenderer;
		await vi.waitFor(() => expect(fake.bridges.length).toBeGreaterThanOrEqual(2));
		const exportBridge = exportRenderer.options.model3d as FakeBridge;
		expect(exportBridge).toBeTruthy();
		expect(exportBridge).not.toBe(instances[0]?.model3dBridge());
		finish(new Blob(['v']));
		await promise;
		expect(exportRenderer.destroyed).toBe(true);
		expect(exportBridge.destroyed).toBe(true);
		expect((instances[0] as FakeRenderer).model3dBridge()).not.toBeNull();
	});

	it('gives a document without 3D no export bridge', async () => {
		const fake = fakeModule();
		let finish: (blob: Blob) => void = () => undefined;
		const media = { createMediaPipeline: vi.fn() as never, probeVideo: vi.fn() as never, canExport: vi.fn() as never, exportVideo: vi.fn(() => new Promise<Blob>((resolve) => (finish = resolve))) as never } as MediaModule;
		const { editor, instances } = await setup(fake.loader, undefined, async () => media);
		const promise = editor.export.video({ format: 'webm' });
		await vi.waitFor(() => expect(instances).toHaveLength(2));
		expect(instances[1]?.options.model3d).toBeUndefined();
		finish(new Blob(['v']));
		await promise;
		expect(fake.loader).not.toHaveBeenCalled();
	});
});

describe('Inspector 3D fields (CF-308)', () => {
	const base = (extra: Partial<Model3dNode> = {}): Model3dNode => ({ ...createModel3dElement('m', { kind: 'primitive', shape: 'torus' }, { width: 100, height: 100 }, { x: 50, y: 50 }), ...extra });
	const document = (node: Model3dNode): CFDocument => doc([scene('s', 2000, [node, rect('r')])]);

	it('shows rotation, spin, camera and material values (primitive defaults without overrides)', () => {
		const d = document(base({ rotY: 30, autoSpin: { axis: 'x', degPerSec: 90 } }));
		const nodes = inspectedNodes(d, ['m']);
		expect(numberField(d, nodes, 'rotY', 0)).toEqual({ value: 30, keyframed: false, locked: false });
		expect(numberField(d, nodes, 'spinSpeed', 0)?.value).toBe(90);
		expect(numberField(d, nodes, 'fov', 0)?.value).toBe(35);
		expect(numberField(d, nodes, 'cameraDistance', 0)?.value).toBe(4);
		expect(numberField(d, nodes, 'metalness', 0)?.value).toBe(0.3);
		expect(numberField(d, nodes, 'roughness', 0)?.value).toBe(0.35);
		expect(valueField(d, nodes, 'spinAxis')?.value).toBe('x');
		expect(valueField(d, nodes, 'environment')?.value).toBe('room');
		expect(valueField(d, nodes, 'materialColor')?.value).toBe('none');
		expect(valueField(d, nodes, 'wireframe')?.value).toBe(false);
		// Clip names only for model files.
		expect(valueField(d, nodes, 'clipName')).toBeUndefined();
		// None of them for other nodes.
		expect(numberField(d, inspectedNodes(d, ['r']), 'rotX', 0)).toBeUndefined();
	});

	it('makes schema-valid edits: keyframes at the playhead, spin on and off, camera and material merges', () => {
		const node = base({ rotX: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 90 }] } });
		const d = document(node);
		const apply = (edits: { id: string; patch: Record<string, unknown> }[]): Model3dNode => {
			let out = node as unknown as Record<string, unknown>;
			for (const [key, value] of Object.entries(edits[0]!.patch)) {
				if (value === undefined) {
					const { [key]: _gone, ...rest } = out;
					out = rest;
				} else if (typeof value === 'object' && value !== null && !Array.isArray(value) && typeof out[key] === 'object' && !('keyframes' in value)) {
					const merged: Record<string, unknown> = { ...(out[key] as object) };
					for (const [k, v] of Object.entries(value)) if (v === undefined) delete merged[k];
					else merged[k] = v;
					out = { ...out, [key]: merged };
				} else out = { ...out, [key]: value };
			}
			expect(nodeIssues(out as unknown as Model3dNode)).toEqual([]);
			return out as unknown as Model3dNode;
		};
		expect(apply(numberFieldEdits(d, ['m'], 'rotX', 60, 500)).rotX).toEqual({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 60 }, { atMs: 1000, value: 90 }] });
		expect(apply(numberFieldEdits(d, ['m'], 'spinSpeed', 120, 0)).autoSpin).toEqual({ axis: 'y', degPerSec: 120 });
		expect(apply(numberFieldEdits(d, ['m'], 'fov', 500, 0)).camera).toEqual({ fov: 170, distance: 4 });
		expect(apply(numberFieldEdits(d, ['m'], 'cameraDistance', 6.5, 0)).camera).toEqual({ fov: 35, distance: 6.5 });
		expect(apply(numberFieldEdits(d, ['m'], 'metalness', 0.9, 0)).material).toEqual({ metalness: 0.9 });
		expect(apply(valueFieldEdits(d, ['m'], 'spinAxis', 'z')).autoSpin).toEqual({ axis: 'z', degPerSec: 30 });
		expect(apply(valueFieldEdits(d, ['m'], 'environment', 'none')).environment).toBe('none');
		expect(apply(valueFieldEdits(d, ['m'], 'materialColor', '#FF0000')).material).toEqual({ color: '#ff0000' });
		expect(apply(valueFieldEdits(d, ['m'], 'wireframe', true)).material).toEqual({ wireframe: true });
		expect(valueFieldEdits(d, ['m'], 'environment', 'room')).toEqual([]);
		const spinning = document(base({ autoSpin: { axis: 'x', degPerSec: 10 }, material: { color: '#00ff00' }, clipName: 'Walk', source: { kind: 'asset', assetId: 'x' } }));
		expect(numberFieldEdits(spinning, ['m'], 'spinSpeed', 0, 0)[0]?.patch).toEqual({ autoSpin: undefined });
		expect(valueFieldEdits(spinning, ['m'], 'materialColor', 'none')[0]?.patch).toEqual({ material: { color: undefined } });
		expect(valueFieldEdits(spinning, ['m'], 'clipName', '')[0]?.patch).toEqual({ clipName: undefined });
		expect(valueFieldEdits(spinning, ['m'], 'clipName', 'Run')[0]?.patch).toEqual({ clipName: 'Run' });
		expect(numberField(spinning, inspectedNodes(spinning, ['m']), 'roughness', 0)?.value).toBe(1);
	});

	it('edits through setNodesProps as one undo step each', async () => {
		const fake = fakeModule();
		const { editor } = await setup(fake.loader);
		const id = editor.insertModel3d('cube');
		const before = editor.store.history().length;
		editor.commands.setNodesProps(numberFieldEdits(editor.store.get(), [id], 'rotY', 40, 0));
		editor.commands.setNodesProps(valueFieldEdits(editor.store.get(), [id], 'materialColor', '#123456'));
		expect(editor.store.history()).toHaveLength(before + 2);
		expect(node3d(editor, id)).toMatchObject({ rotY: 40, material: { color: '#123456' } });
		editor.undo();
		expect(node3d(editor, id).material).toBeUndefined();
	});
});
