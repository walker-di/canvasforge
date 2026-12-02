import { createModel3dElement, findNode, loadModel3dModule, type CFDocument, type Editor, type Model3dNode } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { buildSyntheticGlb, buildSyntheticGltfText } from '../../../scripts/synthetic-gltf.js';
import { ja, ptBR, type MessageOverrides } from '../src/index.js';
import Harness from './Harness.svelte';
import LocaleHarness from './LocaleHarness.svelte';
import { editingScenes, manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-308: 3D elements from the Elements panel (primitives and model files), the Inspector's 3D
// section (rotation keyframes, spin, camera, lighting, material, animation clip), lazy loading of the
// 3D module, and the labels in ja / pt-BR at 375 px (real DOM, real editor, real Three).

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
	host = document.createElement('div');
	host.style.height = '900px';
	host.style.width = '1280px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
	vi.restoreAllMocks();
});

async function renderStudio(document: CFDocument = editingScenes(), model3d: () => ReturnType<typeof loadModel3dModule> = loadModel3dModule): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document,
			assets: noAssets,
			fonts: noFonts,
			onready: (editor: Editor) => {
				box.editor = editor;
			},
			options: { resolution: 1, scheduler: manualScheduler(), model3d }
		}
	});
	await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
	flushSync();
	return box.editor!;
}

const node = (editor: Editor, id: string): Model3dNode => findNode(editor.getState().document, id)!.node as Model3dNode;
const section = (name: string): HTMLElement => host.querySelector<HTMLElement>(`[data-cf-section="${name}"]`)!;
/** A control by its visible label (a wrapping label's own text, without the options of a select). */
function field(label: string): HTMLInputElement {
	const out = [...host.querySelectorAll<HTMLInputElement>('input, select')].find((input) => {
		const owner = input.labels?.[0];
		return (owner?.querySelector('.cf-inspector__label') ?? owner)?.textContent?.trim() === label;
	});
	if (!out) throw new Error(`no field "${label}"`);
	return out;
}

async function commit(label: string, value: string): Promise<void> {
	await userEvent.fill(field(label), value);
	await userEvent.keyboard('{Enter}');
	flushSync();
}

function pick(input: HTMLInputElement, file: File): void {
	const transfer = new DataTransfer();
	transfer.items.add(file);
	input.files = transfer.files;
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('3D in the Svelte panels (CF-308)', () => {
	it('does not load the 3D module until a 3D element is inserted', async () => {
		const loader = vi.fn(loadModel3dModule);
		const editor = await renderStudio(editingScenes(), loader);
		expect(loader).not.toHaveBeenCalled();
		await userEvent.click(page.getByRole('button', { name: 'Insert Cube' }));
		await vi.waitFor(() => expect(editor.renderer.model3dBridge()).not.toBeNull());
		expect(loader).toHaveBeenCalledTimes(1);
	});

	it('inserts each primitive as one selected undo step and edits it in the 3D section', async () => {
		const editor = await renderStudio();
		for (const [label, shape] of [
			['Cube', 'cube'],
			['Torus', 'torus'],
			['Crystal', 'crystal'],
			['Mockup', 'mockup']
		] as const) {
			const before = editor.store.history().length;
			await userEvent.click(page.getByRole('button', { name: `Insert ${label}` }));
			expect(editor.store.history()).toHaveLength(before + 1);
			const [id] = editor.getState().selection;
			expect(node(editor, id!)).toMatchObject({ type: 'model3d', source: { kind: 'primitive', shape } });
			flushSync();
			expect(section('model3d').textContent).toContain(`Model: ${label}`);
			await expect.element(page.getByText(`1 element selected: ${label}`, { exact: true })).toBeInTheDocument();
		}
		const id = editor.getState().selection[0]!;
		const start = editor.store.history().length;
		await commit('Rotation Y (°)', '45');
		await commit('Spin (°/s)', '90');
		await commit('Field of view (°)', '50');
		await commit('Camera distance', '6');
		await commit('Metalness', '0.8');
		await userEvent.selectOptions(field('Lighting'), 'none');
		await userEvent.click(page.getByLabelText('Wireframe', { exact: true }));
		await userEvent.click(page.getByLabelText('Override colour', { exact: true }));
		flushSync();
		expect(node(editor, id)).toMatchObject({ rotY: 45, autoSpin: { axis: 'y', degPerSec: 90 }, camera: { fov: 50, distance: 6 }, environment: 'none', material: { metalness: 0.8, wireframe: true, color: '#ffffff' } });
		expect(editor.store.history()).toHaveLength(start + 8);
		await userEvent.selectOptions(field('Spin axis'), 'x');
		expect(node(editor, id).autoSpin).toEqual({ axis: 'x', degPerSec: 90 });
		// Rotation is keyframable with the CF-306 buttons.
		editor.seek(500);
		flushSync();
		await userEvent.click(host.querySelector<HTMLButtonElement>('[data-cf-keyframe-toggle="rotX"]')!);
		expect(node(editor, id).rotX).toEqual({ keyframes: [{ atMs: 500, value: 0 }] });
		editor.undo();
		expect(node(editor, id).rotX).toBe(0);
	});

	it('inserts a model file, lists its animation clips once loaded and plays the chosen one', async () => {
		const editor = await renderStudio();
		const input = host.querySelector<HTMLInputElement>('[data-cf-model3d-input]')!;
		expect(input.accept).toContain('.glb');
		pick(input, new File([new Uint8Array(buildSyntheticGlb())], 'Gem.glb'));
		await vi.waitFor(() => expect(editor.getState().selection).toHaveLength(1), { timeout: 10_000 });
		const id = editor.getState().selection[0]!;
		expect(node(editor, id)).toMatchObject({ name: 'Gem', source: { kind: 'asset' } });
		await vi.waitFor(() => expect(host.querySelector('[data-cf-section="model3d"]')?.textContent).toContain('Animation'), { timeout: 10_000 });
		const clip = field('Animation') as unknown as HTMLSelectElement;
		expect([...clip.options].map((option) => option.textContent)).toEqual(['First clip', 'Orbit', 'Pulse']);
		await userEvent.selectOptions(clip, 'Pulse');
		expect(node(editor, id).clipName).toBe('Pulse');
		// A file that is not a model is refused with a message.
		pick(input, new File(['hello'], 'notes.txt', { type: 'text/plain' }));
		await expect.element(page.getByText('This file is not a GLB, glTF or OBJ model, or 3D is not available.')).toBeInTheDocument();
	});

	it('shows the import warnings of a model file in the status and the 3D section', async () => {
		const editor = await renderStudio();
		const input = host.querySelector<HTMLInputElement>('[data-cf-model3d-input]')!;
		// A quad whose texture (4096 px) is over the 2048 px limit: inserted, with the texture scaled down.
		pick(input, new File([await bigTextureGltf(4096)], 'Poster.gltf'));
		const downscaled = 'Textures larger than 2048 px were scaled down.';
		await expect.element(page.getByText(`Inserted Poster. ${downscaled}`, { exact: true })).toBeInTheDocument();
		await vi.waitFor(() => expect(host.querySelector('[data-cf-model3d-warnings]')?.textContent?.trim()).toBe(downscaled), { timeout: 10_000 });
		expect(editor.getState().selection).toHaveLength(1);
	});

	it('says in the UI language why a model cannot be drawn (by error code, not the bridge message)', async () => {
		// A glTF that needs the Draco decoder, which the editor's bridge does not have.
		const json = JSON.parse(buildSyntheticGltfText()) as Record<string, unknown>;
		json['extensionsUsed'] = ['KHR_draco_mesh_compression'];
		const base = createModel3dElement('m', { kind: 'asset', assetId: 'draco' }, { width: 400, height: 200 }, { x: 200, y: 100 }, 'Packed');
		const document = editingScenes();
		document.assets = { draco: { id: 'draco', kind: 'model3d', src: `data:model/gltf+json;base64,${btoa(JSON.stringify(json))}`, mime: 'model/gltf+json' } };
		document.scenes[0]!.layers[0]!.children.push(base);
		let setMessages: (next: MessageOverrides | undefined) => void = () => {};
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(LocaleHarness, {
			target: host,
			props: {
				document,
				initialMessages: ja,
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (editor: Editor, set: (next: MessageOverrides | undefined) => void) => {
					box.editor = editor;
					setMessages = set;
				}
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		box.editor!.select(['m']);
		flushSync();
		await vi.waitFor(() => expect(host.querySelector('[data-cf-model3d-error]')).not.toBeNull(), { timeout: 10_000 });
		const shown = (): string => host.querySelector('[data-cf-model3d-error]')!.textContent!.trim();
		expect(box.editor!.model3dInfo('m')?.error?.code).toBe('decoder_missing');
		expect(shown()).toBe(`このモデルは描画できません。${ja.model3dErrorDecoder}`);
		setMessages(ptBR);
		flushSync();
		expect(shown()).toBe(`Este modelo não pode ser desenhado. ${ptBR.model3dErrorDecoder}`);
		expect(shown()).not.toContain('dracoPath');
	});

	it('is labelled in ja and pt-BR and the 3D section fits 375 px', async () => {
		host.style.width = '375px';
		host.style.height = '812px';
		let setMessages: (next: MessageOverrides | undefined) => void = () => {};
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(LocaleHarness, {
			target: host,
			props: {
				document: editingScenes(),
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (editor: Editor, set: (next: MessageOverrides | undefined) => void) => {
					box.editor = editor;
					setMessages = set;
				}
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		box.editor!.insertModel3d('torus');
		flushSync();
		setMessages(ja);
		flushSync();
		await expect.element(page.getByRole('button', { name: 'ファイルから 3D モデルを挿入' })).toBeInTheDocument();
		expect(page.getByRole('button', { name: 'トーラスを挿入' }).elements().length + page.getByRole('button', { name: /トーラス/u }).elements().length).toBeGreaterThan(0);
		expect(section('model3d').textContent).toContain(ja.fieldEnvironment);
		setMessages(ptBR);
		flushSync();
		expect(field(ptBR.fieldCameraDistance)).toBeTruthy();
		expect(section('model3d').textContent).toContain('Modelo: Toro');
		const box3d = section('model3d');
		expect(box3d.scrollWidth).toBeLessThanOrEqual(box3d.clientWidth + 1);
		expect(window.document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
	});
});

/** A single-file glTF quad (2 triangles) with an embedded `side` x `side` PNG base-colour texture (one colour, so the PNG stays small). */
async function bigTextureGltf(side: number): Promise<Uint8Array<ArrayBuffer>> {
	const canvas = new OffscreenCanvas(side, side);
	const context2d = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context2d.fillStyle = '#3366ff';
	context2d.fillRect(0, 0, side, side);
	const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
	const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]);
	const uvs = new Float32Array([0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]);
	const bin = new Uint8Array(positions.byteLength + uvs.byteLength);
	bin.set(new Uint8Array(positions.buffer), 0);
	bin.set(new Uint8Array(uvs.buffer), positions.byteLength);
	const base64 = (bytes: Uint8Array): string => {
		let binary = '';
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return btoa(binary);
	};
	const json = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 }, doubleSided: true }],
		textures: [{ source: 0 }],
		images: [{ uri: `data:image/png;base64,${base64(png)}` }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 6, type: 'VEC3', min: [-1, -1, 0], max: [1, 1, 0] },
			{ bufferView: 1, componentType: 5126, count: 6, type: 'VEC2' }
		],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
			{ buffer: 0, byteOffset: positions.byteLength, byteLength: uvs.byteLength }
		],
		buffers: [{ byteLength: bin.length, uri: `data:application/octet-stream;base64,${base64(bin)}` }]
	};
	return new TextEncoder().encode(JSON.stringify(json));
}
