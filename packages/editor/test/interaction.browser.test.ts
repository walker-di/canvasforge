import { findNode, type CFDocument, type GroupNode, type HistoryEntry, type Node, type ShapeNode } from '@canvasforge/core';
import type { PixelData } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, createMemoryAssetLoader, type Editor, type EditorOptions } from '../src/index.js';
import { doc, identity, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];
const mounts: HTMLElement[] = [];

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
	for (const mount of mounts.splice(0)) mount.remove();
});

function shape(id: string, x: number, y: number, extra: Partial<ShapeNode> = {}): ShapeNode {
	return rect(id, { transform: { ...identity, x, y }, width: 40, height: 20, ...extra });
}

function groupNode(id: string, children: Node[], x = 0, y = 0): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity, x, y }, opacity: 1, children };
}

/**
 * 200×100 scenes on a white background. s1: rect `a` (20,20 40×20, red), ellipse `e`
 * (120,40 40×40, green), group `g` holding rect `c` (20,60 40×20, blue). s2: rect `z`.
 */
function stageDocument(): CFDocument {
	return doc(
		[
			scene('s1', 1000, [
				shape('a', 20, 20, { fill: '#ff0000' }),
				shape('e', 120, 40, { shape: 'ellipse', height: 40, fill: '#00ff00' }),
				groupNode('g', [shape('c', 0, 0, { fill: '#0000ff' })], 20, 60)
			]),
			scene('s2', 1000, [shape('z', 10, 10)])
		],
		{ width: 200, height: 100, background: '#ffffff' }
	);
}

function makeMount(width = 400, height = 200): HTMLElement {
	const mount = document.createElement('div');
	mount.style.cssText = `width:${width}px;height:${height}px;display:flex;`;
	document.body.appendChild(mount);
	mounts.push(mount);
	return mount;
}

async function setup(options: Partial<EditorOptions> = {}, mount: HTMLElement | null = makeMount()) {
	const scheduler = manualScheduler();
	const editor = await createEditor({
		document: stageDocument(),
		...(mount ? { mount } : {}),
		assets: createMemoryAssetLoader({}),
		fonts: { ensure: async () => {} },
		resolution: 1,
		scheduler,
		...options
	});
	editors.push(editor);
	await editor.whenIdle();
	return { editor, scheduler, mount };
}

/** Client point of a scene point, through the overlay's box. */
function client(editor: Editor, x: number, y: number): { x: number; y: number } {
	const box = editor.overlay!.getBoundingClientRect();
	const scale = editor.getState().displayScale;
	return { x: box.left + x * scale, y: box.top + y * scale };
}

function fire(editor: Editor, type: string, x: number, y: number, init: PointerEventInit = {}): void {
	const c = client(editor, x, y);
	const target = type === 'pointerdown' ? (document.elementFromPoint(c.x, c.y) ?? editor.overlay!) : editor.overlay!;
	target.dispatchEvent(
		new PointerEvent(type, {
			bubbles: true,
			cancelable: true,
			composed: true,
			clientX: c.x,
			clientY: c.y,
			pointerId: 3,
			pointerType: 'mouse',
			isPrimary: true,
			button: type === 'pointermove' ? -1 : 0,
			buttons: type === 'pointerup' ? 0 : 1,
			...init
		})
	);
}

function click(editor: Editor, x: number, y: number, init: PointerEventInit = {}): void {
	fire(editor, 'pointerdown', x, y, init);
	fire(editor, 'pointerup', x, y, init);
}

function x(editor: Editor, id: string): number {
	return findNode(editor.store.get(), id)!.node.transform.x;
}

function sameBox(a: DOMRect, b: DOMRect): void {
	expect([a.left, a.top, a.width, a.height].map((v) => Math.round(v * 100) / 100)).toEqual([b.left, b.top, b.width, b.height].map((v) => Math.round(v * 100) / 100));
}

function pixelsEqual(a: PixelData, b: PixelData): boolean {
	return a.width === b.width && a.height === b.height && a.pixels.every((value, index) => value === b.pixels[index]);
}

describe('editor stage interaction (CF-201)', () => {
	it('lays the overlay over the canvas at fit, zoom 2 and after a resize, and keeps the selection', async () => {
		const { editor, mount } = await setup();
		expect(editor.interaction).not.toBeNull();
		const overlay = editor.overlay!;
		expect(overlay.parentElement).toBe(mount);
		expect(overlay.previousElementSibling).toBe(editor.canvas);
		expect(overlay.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		// A static mount is made relative so the overlay shares the canvas's offset parent.
		expect(mount!.style.position).toBe('relative');
		// Fit: min(400 / 200, 200 / 100) = 2.
		expect(editor.getState().displayScale).toBe(2);
		sameBox(overlay.getBoundingClientRect(), editor.canvas.getBoundingClientRect());

		click(editor, 30, 25);
		expect(editor.getState().selection).toEqual(['a']);
		const outline = () => overlay.querySelector('[data-cf-outline="a"]')!.getAttribute('points');
		expect(outline()).toBe('40,40 120,40 120,80 40,80');

		editor.setZoom(0.5);
		sameBox(overlay.getBoundingClientRect(), editor.canvas.getBoundingClientRect());
		expect(editor.getState().selection).toEqual(['a']);
		expect(outline()).toBe('10,10 30,10 30,20 10,20');

		editor.setZoom(3);
		sameBox(overlay.getBoundingClientRect(), editor.canvas.getBoundingClientRect());
		expect(outline()).toBe('60,60 180,60 180,120 60,120');

		editor.setZoom('fit');
		mount!.style.width = '800px';
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		// Fit: min(800 / 200, 200 / 100) = 2 again; the overlay still matches the canvas.
		expect(editor.getState().displayScale).toBe(2);
		sameBox(overlay.getBoundingClientRect(), editor.canvas.getBoundingClientRect());
		expect(editor.getState().selection).toEqual(['a']);

		editor.unmount();
		expect(overlay.isConnected).toBe(false);
		expect(mount!.style.position).toBe('');
	});

	it('follows a centred canvas in a host layout (margin: auto)', async () => {
		const mount = makeMount(500, 300);
		const style = document.createElement('style');
		style.textContent = '.centred > canvas { margin: auto; flex: none; }';
		document.head.append(style);
		mount.className = 'centred';
		try {
			const { editor } = await setup({}, mount);
			editor.setZoom(1);
			const canvasBox = editor.canvas.getBoundingClientRect();
			expect(canvasBox.left - mount.getBoundingClientRect().left).toBe(150);
			sameBox(editor.overlay!.getBoundingClientRect(), canvasBox);
		} finally {
			style.remove();
		}
	});

	it('a drag is one history entry: live preview, one commit event, one undo restores', async () => {
		const { editor } = await setup();
		const changes: string[] = [];
		const commits: HistoryEntry[] = [];
		editor.on('change', (_doc, _patches, source) => changes.push(source));
		editor.on('commit', (_doc, entry) => commits.push(entry));
		fire(editor, 'pointerdown', 30, 25);
		fire(editor, 'pointermove', 35, 25);
		fire(editor, 'pointermove', 40, 30);
		expect(x(editor, 'a')).toBe(30);
		expect(editor.getState().canUndo).toBe(false);
		fire(editor, 'pointermove', 50, 35);
		fire(editor, 'pointerup', 50, 35);
		expect(findNode(editor.store.get(), 'a')!.node.transform).toMatchObject({ x: 40, y: 30 });
		expect(changes.every((source) => source === 'gesture')).toBe(true);
		expect(changes.length).toBe(3);
		expect(commits).toHaveLength(1);
		expect(commits[0]!.label).toBe('transform');
		expect(editor.getState().canUndo).toBe(true);
		expect(editor.store.history()).toHaveLength(1);
		expect(editor.undo()).toBe(true);
		expect(findNode(editor.store.get(), 'a')!.node.transform).toMatchObject({ x: 20, y: 20 });
		expect(editor.redo()).toBe(true);
		expect(x(editor, 'a')).toBe(40);
	});

	it('undo during a drag cancels the drag and nothing else; scene commands cancel it too', async () => {
		const { editor } = await setup();
		const start = editor.store.get();
		fire(editor, 'pointerdown', 30, 25);
		fire(editor, 'pointermove', 60, 25);
		expect(x(editor, 'a')).toBe(50);
		expect(editor.undo()).toBe(true);
		expect(editor.store.get()).toBe(start);
		expect(editor.store.history()).toEqual([]);
		fire(editor, 'pointerup', 60, 25);
		expect(editor.store.get()).toBe(start);

		fire(editor, 'pointerdown', 30, 25);
		fire(editor, 'pointermove', 60, 25);
		const id = editor.commands.addScene();
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['add-scene']);
		expect(findNode(editor.store.get(), 'a')!.node.transform.x).toBe(20);
		expect(editor.getState().activeSceneId).toBe(id);
	});

	it('undo during a marquee or a press below the drag threshold cancels it and still undoes', async () => {
		const { editor } = await setup();
		const key = (k: string, init: KeyboardEventInit = {}) => editor.handleKeydown(new KeyboardEvent('keydown', { key: k, cancelable: true, ...init }));
		click(editor, 30, 25);
		expect(key('ArrowRight')).toBe(true);
		expect(x(editor, 'a')).toBe(21);
		// Marquee from empty space.
		fire(editor, 'pointerdown', 190, 95);
		fire(editor, 'pointermove', 150, 60);
		expect(editor.interaction!.getState().gesture).toBe('marquee');
		expect(editor.undo()).toBe(true);
		expect(x(editor, 'a')).toBe(20);
		expect(editor.interaction!.getState().gesture).toBeNull();
		fire(editor, 'pointerup', 150, 60);
		// A press on a node that has not moved yet.
		fire(editor, 'pointerdown', 30, 25);
		expect(editor.redo()).toBe(true);
		expect(x(editor, 'a')).toBe(21);
		fire(editor, 'pointerup', 30, 25);
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['nudge']);
	});

	it('a published state never selects nodes missing from its document (delete, undo of an add)', async () => {
		const { editor } = await setup();
		const key = (k: string, init: KeyboardEventInit = {}) => editor.handleKeydown(new KeyboardEvent('keydown', { key: k, cancelable: true, ...init }));
		const states: { selection: readonly string[]; document: CFDocument }[] = [];
		editor.subscribe((state) => states.push(state));
		click(editor, 30, 25);
		expect(key('Delete')).toBe(true);
		click(editor, 130, 60);
		expect(key('d', { ctrlKey: true })).toBe(true);
		expect(editor.getState().selection).toHaveLength(1);
		expect(editor.undo()).toBe(true);
		expect(editor.getState().selection).toEqual([]);
		expect(states.length).toBeGreaterThan(4);
		for (const state of states) for (const id of state.selection) expect(findNode(state.document, id), `${id} in revision`).toBeDefined();
	});

	it('keyboard commands go through handleKeydown and EditorState follows the selection', async () => {
		const { editor } = await setup();
		const key = (k: string, init: KeyboardEventInit = {}) => editor.handleKeydown(new KeyboardEvent('keydown', { key: k, cancelable: true, ...init }));
		expect(key('a', { ctrlKey: true })).toBe(true);
		expect(editor.getState().selection).toEqual(['a', 'e', 'g']);
		expect(key('g', { ctrlKey: true })).toBe(true);
		const [groupId] = editor.getState().selection;
		expect(findNode(editor.store.get(), groupId!)!.node.type).toBe('group');
		expect(key('g', { ctrlKey: true, shiftKey: true })).toBe(true);
		expect(editor.getState().selection).toEqual(['a', 'e', 'g']);
		expect(key('ArrowRight', { shiftKey: true })).toBe(true);
		expect(x(editor, 'a')).toBe(30);
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['group-nodes', 'ungroup', 'nudge']);
		expect(key('z', { ctrlKey: true })).toBe(false);
		expect(key('Escape')).toBe(true);
		expect(editor.getState().selection).toEqual([]);
		expect(key('Escape')).toBe(false);
	});

	it('playing disables the overlay and keys; a scene change clears the selection', async () => {
		const { editor, scheduler } = await setup();
		click(editor, 30, 25);
		expect(editor.getState().selection).toEqual(['a']);
		const svg = editor.overlay!.querySelector('svg')!;
		editor.play();
		scheduler.frame(0);
		expect(svg.style.display).toBe('none');
		expect(editor.handleKeydown(new KeyboardEvent('keydown', { key: 'Delete' }))).toBe(false);
		editor.pause();
		expect(svg.style.display).toBe('');
		expect(editor.getState().selection).toEqual(['a']);
		editor.selectScene('s2');
		expect(editor.getState().selection).toEqual([]);
		click(editor, 15, 15);
		expect(editor.getState().selection).toEqual(['z']);
		// Undo of a removal brings the node back; the selection was pruned when it disappeared.
		expect(editor.handleKeydown(new KeyboardEvent('keydown', { key: 'Delete' }))).toBe(true);
		expect(editor.getState().selection).toEqual([]);
	});

	it('PNG export and the canvas never contain overlay pixels', async () => {
		const { editor } = await setup();
		const before = await editor.export.png();
		const pixelsBefore = await editor.renderer.readPixels();
		click(editor, 30, 25);
		fire(editor, 'pointermove', 30, 25, { buttons: 0 });
		expect(editor.overlay!.querySelectorAll('[data-cf-handle]').length).toBe(9);
		await editor.whenIdle();
		const after = await editor.export.png();
		await editor.whenIdle();
		const pixelsAfter = await editor.renderer.readPixels();
		expect(pixelsEqual(pixelsBefore, pixelsAfter)).toBe(true);
		const decode = async (blob: Blob): Promise<Uint8ClampedArray> => {
			const bitmap = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const context = canvas.getContext('2d')!;
			context.drawImage(bitmap, 0, 0);
			bitmap.close();
			return context.getImageData(0, 0, canvas.width, canvas.height).data;
		};
		const a = await decode(before);
		const b = await decode(after);
		expect(a.length).toBe(200 * 100 * 4);
		expect(a.every((value, index) => value === b[index])).toBe(true);
		// The overlay stroke colour (OVERLAY_STROKE, #1d3a9e) appears nowhere in the export.
		let blue = 0;
		for (let i = 0; i < b.length; i += 4) if (b[i] === 0x1d && b[i + 1] === 0x3a && b[i + 2] === 0x9e) blue++;
		expect(blue).toBe(0);
	});

	it('external history: drags are reported through `commit`, undo passes through', async () => {
		const { editor } = await setup({ history: 'external' });
		const commits: HistoryEntry[] = [];
		editor.on('commit', (_doc, entry) => commits.push(entry));
		fire(editor, 'pointerdown', 30, 25);
		fire(editor, 'pointermove', 50, 25);
		expect(editor.undo()).toBe(false);
		expect(x(editor, 'a')).toBe(20);
		fire(editor, 'pointerup', 50, 25);
		fire(editor, 'pointerdown', 30, 25);
		fire(editor, 'pointermove', 50, 25);
		fire(editor, 'pointerup', 50, 25);
		expect(commits).toHaveLength(1);
		expect(commits[0]!.patches.length).toBeGreaterThan(0);
		expect(x(editor, 'a')).toBe(40);
		expect(editor.undo()).toBe(false);
	});

	it('interactive: false and unmounted editors have no interaction; destroy removes the overlay', async () => {
		const off = await setup({ interactive: false });
		expect(off.editor.interaction).toBeNull();
		expect(off.editor.overlay).toBeNull();
		expect(off.editor.handleKeydown(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }))).toBe(false);
		expect(off.mount!.childElementCount).toBe(1);

		const late = await setup({}, null);
		expect(late.editor.interaction).toBeNull();
		const mount = makeMount();
		late.editor.mount(mount);
		expect(late.editor.interaction).not.toBeNull();
		const overlay = late.editor.overlay!;
		late.editor.destroy();
		expect(overlay.isConnected).toBe(false);
		expect(late.editor.interaction).toBeNull();
		expect(mount.childElementCount).toBe(0);
	});
});

describe('editor smart guides (CF-202)', () => {
	it('forwards snapping to the interaction: drags snap by default, setSnapping(false) stops it, snapping: false starts off', async () => {
		const { editor } = await setup();
		expect(editor.interaction!.snapping).toBe(true);
		// Fit scale 2: threshold 3 scene px. `a` (20, 20) 40 x 20 dragged right by 98: right edge 158 is 2 from e's right edge 160.
		fire(editor, 'pointerdown', 30, 25);
		fire(editor, 'pointermove', 80, 25);
		fire(editor, 'pointermove', 128, 25);
		expect(x(editor, 'a')).toBe(120);
		expect(editor.overlay!.querySelector('[data-cf-guide="x"]')).not.toBeNull();
		fire(editor, 'pointerup', 128, 25);
		expect(editor.overlay!.querySelector('[data-cf-guide]')).toBeNull();
		expect(editor.store.history()).toHaveLength(1);

		editor.setSnapping(false);
		expect(editor.getState().snapping).toBe(false);
		expect(editor.interaction!.snapping).toBe(false);
		fire(editor, 'pointerdown', 130, 25);
		fire(editor, 'pointermove', 120, 25);
		fire(editor, 'pointermove', 112, 25);
		expect(x(editor, 'a')).toBe(102);
		fire(editor, 'pointerup', 112, 25);
		// The interaction's own toggle reaches the editor state too.
		editor.interaction!.setSnapping(true);
		expect(editor.getState().snapping).toBe(true);

		const off = await setup({ snapping: false });
		expect(off.editor.interaction!.snapping).toBe(false);
		expect(off.editor.getState().snapping).toBe(false);
	});
});

describe('editor stage: crop (CF-203)', () => {
	/** A 160 x 80 PNG: left half red, right half blue. */
	async function halvesPng(): Promise<Blob> {
		const canvas = new OffscreenCanvas(160, 80);
		const context = canvas.getContext('2d')!;
		context.fillStyle = '#ff0000';
		context.fillRect(0, 0, 80, 80);
		context.fillStyle = '#0000ff';
		context.fillRect(80, 0, 80, 80);
		return canvas.convertToBlob({ type: 'image/png' });
	}

	/** s1 holds `img` (100, 10) 80 x 80, fit cover over the 160 x 80 PNG: it shows source x 40..120. */
	async function setupPhoto(width = 160) {
		const document = stageDocument();
		const image = {
			id: 'img',
			type: 'image' as const,
			name: 'Photo',
			visible: true,
			locked: false,
			transform: { ...identity, x: 100, y: 10 },
			opacity: 1,
			assetId: 'photo',
			width: 80,
			height: 80,
			fit: 'cover' as const
		};
		const withImage: CFDocument = {
			...document,
			assets: { photo: { id: 'photo', kind: 'image', src: 'asset:photo.png', mime: 'image/png', width, height: 80 } },
			scenes: [{ ...document.scenes[0]!, layers: [{ ...document.scenes[0]!.layers[0]!, children: [image] }] }, document.scenes[1]!]
		};
		const result = await setup({ document: withImage, assets: createMemoryAssetLoader({ photo: await halvesPng() }) });
		const editor = result.editor;
		// The image decodes asynchronously: wait until the renderer drew it.
		await expect.poll(async () => {
			await editor.whenIdle();
			const pixels = await editor.renderer.readPixels();
			return pixelAt(pixels, 150, 50);
		}).toEqual([0, 0, 255, 255]);
		return result;
	}

	function pixelAt(pixels: PixelData, x: number, y: number): number[] {
		const i = (y * pixels.width + x) * 4;
		return [...pixels.pixels.slice(i, i + 4)];
	}

	const cropOf = (editor: Editor): unknown => (findNode(editor.store.get(), 'img')!.node as { crop?: unknown }).crop;

	it('forwards crop mode, commits one "crop" entry per drag, and the renderer draws the new region (never the overlay)', async () => {
		const { editor } = await setupPhoto();
		const commits: HistoryEntry[] = [];
		editor.on('commit', (_doc, entry) => commits.push(entry));
		click(editor, 140, 50);
		expect(editor.beginCrop()).toBe(true);
		expect(editor.getState()).toMatchObject({ tool: 'crop', cropTarget: 'img', selection: ['img'] });
		expect(editor.overlay!.querySelectorAll('[data-cf-crop-handle]')).toHaveLength(4);
		// Drag the image 40 px right: the frame now shows source x 0..80, all red.
		fire(editor, 'pointerdown', 140, 50);
		fire(editor, 'pointermove', 160, 50);
		fire(editor, 'pointermove', 180, 50);
		fire(editor, 'pointerup', 180, 50);
		expect(cropOf(editor)).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
		expect(commits.map((entry) => entry.label)).toEqual(['crop']);
		expect(editor.getState().canUndo).toBe(true);
		const node = findNode(editor.store.get(), 'img')!.node as Node & { width: number; height: number };
		expect([node.transform.x, node.transform.y, node.width, node.height]).toEqual([100, 10, 80, 80]);
		await editor.whenIdle();
		expect(pixelAt(await editor.renderer.readPixels(), 150, 50)).toEqual([255, 0, 0, 255]);
		// The export has the image and none of the overlay's colours (stroke, hatch).
		const png = await editor.export.png();
		const bitmap = await createImageBitmap(png);
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
		const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
		const colours = new Set<string>();
		for (let i = 0; i < data.length; i += 4) colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
		expect([...colours].sort()).toEqual(['255,0,0', '255,255,255']);
		// Undo keeps crop mode; redo too.
		expect(editor.undo()).toBe(true);
		expect(cropOf(editor)).toBeUndefined();
		expect(editor.getState().cropTarget).toBe('img');
		expect(editor.redo()).toBe(true);
		expect(editor.getState().cropTarget).toBe('img');
		expect(editor.endCrop()).toBe(true);
		expect(editor.getState()).toMatchObject({ tool: 'select', cropTarget: null });
	});

	it('undo during a crop drag cancels it; resetCrop removes the crop; a scene change leaves crop mode', async () => {
		const { editor } = await setupPhoto();
		click(editor, 140, 50);
		editor.beginCrop('img');
		const start = editor.store.get();
		fire(editor, 'pointerdown', 140, 50);
		fire(editor, 'pointermove', 170, 50);
		expect(cropOf(editor)).toBeDefined();
		expect(editor.undo()).toBe(true);
		expect(editor.store.get()).toBe(start);
		expect(editor.getState().cropTarget).toBe('img');
		fire(editor, 'pointerup', 170, 50);
		expect(editor.handleKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }))).toBe(true);
		expect(cropOf(editor)).toEqual({ x: 0.24375, y: 0, w: 0.5, h: 1 });
		expect(editor.resetCrop()).toBe(true);
		expect(cropOf(editor)).toBeUndefined();
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['crop', 'crop']);
		expect(editor.resetCrop()).toBe(false);
		editor.selectScene('s2');
		expect(editor.getState()).toMatchObject({ tool: 'select', cropTarget: null, selection: [] });
	});

	it('refuses an asset without a declared size and a playing editor', async () => {
		const { editor } = await setupPhoto();
		click(editor, 140, 50);
		editor.play();
		expect(editor.beginCrop('img')).toBe(false);
		editor.pause();
		expect(editor.beginCrop('img')).toBe(true);
		editor.play();
		expect(editor.getState().cropTarget).toBeNull();
		editor.pause();
		editor.store.transact('drop-size', (draft) => {
			delete (draft as CFDocument).assets.photo!.width;
		});
		expect(editor.beginCrop('img')).toBe(false);
	});
});
