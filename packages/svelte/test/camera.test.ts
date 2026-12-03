import { type CFDocument, type Editor, type Node } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { en, ja, ptBR, type MessageOverrides } from '../src/index.js';
import Harness from './Harness.svelte';
import LocaleHarness from './LocaleHarness.svelte';
import { manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-309: the scene camera in the Studio: the stage frame (drag, resize, keyboard), the Inspector
// Camera section, presets, the Camera view toggle, the timeline Camera row and exports through
// the camera (real DOM, real editor, real renderer).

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

function half(id: string, x: number, color: string): Node {
	return {
		id,
		type: 'shape',
		shape: 'rect',
		visible: true,
		locked: false,
		transform: { x, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width: 200,
		height: 200,
		fill: color
	};
}

/** A 400 x 200 scene: left half red, right half blue; a second scene with a storyboard push-in. */
function cameraDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'camera-doc',
		title: 'Camera',
		width: 400,
		height: 200,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets: {},
		variables: {},
		scenes: [
			{ id: 'one', name: 'One', durationMs: 2000, layers: [{ id: 'l1', name: 'Content', visible: true, locked: false, opacity: 1, children: [half('red', 0, '#ff0000'), half('blue', 200, '#0000ff')] }] },
			{
				id: 'two',
				name: 'Two',
				durationMs: 1000,
				layers: [{ id: 'l2', name: 'Content', visible: true, locked: false, opacity: 1, children: [] }],
				storyboard: { cutNumber: '2', action: '', dialogue: '', sound: '', telop: '', cameraMove: 'dolly_in' }
			}
		],
		audioTracks: []
	};
}

async function renderStudio(document: CFDocument = cameraDoc(), extra: Record<string, unknown> = {}): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: { document, assets: noAssets, fonts: noFonts, onready: (editor: Editor) => (box.editor = editor), options: { resolution: 1, scheduler: manualScheduler() }, ...extra }
	});
	await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
	flushSync();
	await box.editor!.whenIdle();
	return box.editor!;
}

const camera = (editor: Editor, index = 0) => editor.getState().document.scenes[index]!.camera;
const labels = (editor: Editor): string[] => editor.store.history().map((entry) => entry.label);
const frame = (): HTMLElement | null => host.querySelector<HTMLElement>('[data-cf-camera-frame]');
const field = (label: string): HTMLInputElement => page.getByLabelText(label, { exact: true }).element() as HTMLInputElement;

function centre(element: Element): { x: number; y: number } {
	const r = element.getBoundingClientRect();
	return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function fire(target: Element, type: string, at: { x: number; y: number }, init: PointerEventInit = {}): void {
	target.dispatchEvent(
		new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, pointerId: 21, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, ...init })
	);
}

/** Drag a frame handle by `dx`, `dy` client px in four moves (moves go to the handle: synthetic events are not captured). */
function dragHandle(handle: Element, dx: number, dy: number, init: PointerEventInit = {}, release = true): void {
	const from = centre(handle);
	fire(handle, 'pointerdown', from, init);
	for (let i = 1; i <= 4; i++) fire(handle, 'pointermove', { x: from.x + (dx * i) / 4, y: from.y + (dy * i) / 4 }, init);
	if (release) fire(handle, 'pointerup', { x: from.x + dx, y: from.y + dy }, init);
}

/** A pointer event at a client point, pressed on whatever is topmost there (as a real press would be). */
function fireAt(editor: Editor, type: string, at: { x: number; y: number }, init: PointerEventInit = {}): void {
	const target = type === 'pointerdown' ? (document.elementFromPoint(at.x, at.y) ?? editor.overlay!) : editor.overlay!;
	fire(target, type, at, init);
}

function dragAt(editor: Editor, from: { x: number; y: number }, dx: number, dy: number): void {
	fireAt(editor, 'pointerdown', from);
	for (let i = 1; i <= 4; i++) fireAt(editor, 'pointermove', { x: from.x + (dx * i) / 4, y: from.y + (dy * i) / 4 });
	fireAt(editor, 'pointerup', { x: from.x + dx, y: from.y + dy });
}

/** The 400 x 200 camera document with one full-bleed background rect. */
function bleedDoc(): CFDocument {
	const document = cameraDoc();
	document.scenes[0]!.layers[0]!.children = [{ ...half('bg', 0, '#00ff00'), width: 400 } as Node];
	return document;
}

async function commit(input: HTMLInputElement, value: string): Promise<void> {
	await userEvent.fill(input, value);
	await userEvent.keyboard('{Enter}');
	flushSync();
}

/** RGBA at a relative position of a PNG. */
async function pixel(blob: Blob, fx: number, fy: number): Promise<[number, number, number, number]> {
	const bitmap = await createImageBitmap(blob);
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d')!;
	context.drawImage(bitmap, 0, 0);
	const data = context.getImageData(Math.floor(bitmap.width * fx), Math.floor(bitmap.height * fy), 1, 1).data;
	bitmap.close();
	return [data[0]!, data[1]!, data[2]!, data[3]!];
}

describe('Inspector Camera section', () => {
	it('enables the camera, edits the frame in percent and resets it, one undo step each', async () => {
		const editor = await renderStudio();
		expect(frame()).toBeNull();
		await userEvent.click(page.getByRole('checkbox', { name: en.cameraEnable }));
		expect(camera(editor)).toEqual({ rect: { x: 0, y: 0, w: 1, h: 1 } });
		expect(labels(editor)).toEqual(['camera-enable']);
		expect(field(en.cameraWidth).value).toBe('100');
		// Keep scene aspect (default): the height follows the width.
		await commit(field(en.cameraWidth), '50');
		expect(camera(editor)?.rect).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
		await commit(field(en.cameraX), '25');
		expect(camera(editor)?.rect).toEqual({ x: 0.25, y: 0, w: 0.5, h: 0.5 });
		// A value past the scene is clamped into it, and the status line says so (no silent snap back).
		await commit(field(en.cameraY), '90');
		expect(camera(editor)?.rect).toEqual({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 });
		const clamped = en.cameraClamped.replace('{label}', en.cameraY).replace('{value}', '50');
		await expect.element(page.getByRole('status').filter({ hasText: clamped })).toBeInTheDocument();
		// An in-range value clears it.
		await commit(field(en.cameraX), '20');
		expect(host.querySelector('.cf-inspector__status')!.textContent).toBe('');
		await commit(field(en.cameraX), '25');
		// Freed aspect: the output is stretched and the section says so.
		await userEvent.click(page.getByRole('checkbox', { name: en.cameraKeepAspect }));
		await commit(field(en.cameraHeight), '40');
		expect(camera(editor)?.rect).toEqual({ x: 0.25, y: 0.5, w: 0.5, h: 0.4 });
		await expect.element(page.getByText(en.cameraStretched)).toBeInTheDocument();
		await userEvent.click(page.getByRole('button', { name: en.cameraReset }));
		expect(camera(editor)).toEqual({ rect: { x: 0, y: 0, w: 1, h: 1 } });
		await userEvent.click(page.getByRole('checkbox', { name: en.cameraEnable }));
		expect(camera(editor)).toBeUndefined();
		expect(labels(editor).at(-1)).toBe('camera-disable');
		editor.undo();
		expect(camera(editor)).toEqual({ rect: { x: 0, y: 0, w: 1, h: 1 } });
	});

	it('applies presets and the storyboard move, and toggles the frame keyframe at the playhead', async () => {
		const editor = await renderStudio();
		const preset = host.querySelector<HTMLSelectElement>('[data-cf-camera-preset]')!;
		const apply = page.getByRole('button', { name: en.cameraApplyPreset });
		await expect.element(apply).toBeDisabled();
		await userEvent.selectOptions(preset, 'push-in');
		await userEvent.click(apply);
		expect(camera(editor)?.rect).toEqual({
			keyframes: [
				{ atMs: 0, value: { x: 0, y: 0, w: 1, h: 1 }, easing: 'ease_in_out' },
				{ atMs: 1999, value: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }
			]
		});
		await vi.waitFor(() => expect(host.querySelector('.cf-inspector')!.textContent).toContain('Camera move applied: Push in.'));
		const toggle = page.getByRole('button', { name: `Keyframe of ${en.cameraFrame} at the playhead` });
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
		// The fields show the keyframed frame at the playhead.
		await expect.element(page.getByLabelText(`${en.cameraWidth} (animated)`, { exact: true })).toBeInTheDocument();
		editor.seek(1000);
		flushSync();
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');
		await userEvent.click(toggle);
		expect(editor.camera.keyframes().map((item) => item.atMs)).toEqual([0, 1000, 1999]);
		await userEvent.click(page.getByRole('button', { name: `Next keyframe of ${en.cameraFrame}` }));
		expect(editor.getState().sceneLocalMs).toBe(1999);
		// The storyboard button shows only on a scene whose storyboard names a move a preset expresses.
		expect(host.querySelector('[data-cf-camera-storyboard]')).toBeNull();
		editor.selectScene('two');
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Apply storyboard move (Push in)' }));
		expect(camera(editor, 1)?.rect).toMatchObject({ keyframes: [{ atMs: 0 }, { atMs: 1000 }] });
		expect(labels(editor)).toEqual(['camera-preset', 'camera-add-keyframe', 'camera-preset']);
	});
});

describe('stage camera frame', () => {
	it('is drawn in the overlay only while editing in the canvas view, labelled, and never in exports', async () => {
		const editor = await renderStudio();
		editor.camera.setRect({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
		flushSync();
		const element = frame()!;
		expect(element).not.toBeNull();
		expect(editor.overlay!.contains(element)).toBe(true);
		expect(element.getAttribute('aria-label')).toBe('Camera frame: 50% from the left, 0% from the top, 50% wide, 50% high');
		expect(host.querySelector('[data-cf-camera-tag]')!.textContent!.trim()).toBe('Camera');
		// The frame covers the right top quarter of the canvas.
		const overlay = editor.overlay!.getBoundingClientRect();
		const box = element.getBoundingClientRect();
		expect(box.left - overlay.left).toBeCloseTo(overlay.width / 2, 0);
		expect(box.width).toBeCloseTo(overlay.width / 2, 0);
		// The PNG export is the camera's view (all blue), with no frame, tag or dimming in it.
		const png = await editor.export.png();
		for (const [fx, fy] of [[0.02, 0.02], [0.5, 0.5], [0.98, 0.98]] as const) expect(await pixel(png, fx, fy)).toEqual([0, 0, 255, 255]);
		// Camera view: the stage previews the output; the frame is hidden and a note says why.
		await userEvent.click(page.getByRole('button', { name: en.cameraView }));
		await expect.element(page.getByRole('button', { name: en.cameraView })).toHaveAttribute('aria-pressed', 'true');
		expect(editor.getState().stageView).toBe('camera');
		await expect.element(page.getByText(en.cameraViewNote)).toBeInTheDocument();
		expect(host.querySelector<HTMLElement>('[data-cf-camera]')!.hidden).toBe(true);
		expect(await pixel(await editor.export.png(), 0.02, 0.98)).toEqual([0, 0, 255, 255]);
		await editor.whenIdle();
		const stage = await editor.renderer.readPixels();
		// The stage canvas itself shows the cropped view (blue in the bottom-left corner).
		const at = ((stage.height - 2) * stage.width + 1) * 4;
		expect([stage.pixels[at], stage.pixels[at + 1], stage.pixels[at + 2]]).toEqual([0, 0, 255]);
		// The stage interaction is off in the camera view: a press where 'red' sits on the whole canvas
		// (the left quarter of the stage) neither selects nor moves it.
		const overlayBox = editor.overlay!.getBoundingClientRect();
		const redSpot = { x: overlayBox.left + overlayBox.width * 0.25, y: overlayBox.top + overlayBox.height * 0.5 };
		dragAt(editor, redSpot, 20, 0);
		expect(editor.getState().selection).toEqual([]);
		await userEvent.click(page.getByRole('button', { name: en.cameraView }));
		expect(host.querySelector<HTMLElement>('[data-cf-camera]')!.hidden).toBe(false);
		expect(labels(editor)).toEqual(['camera-set-rect']);
		// Back in the canvas view the same press selects it.
		fireAt(editor, 'pointerdown', redSpot);
		fireAt(editor, 'pointerup', redSpot);
		expect(editor.getState().selection).toEqual(['red']);
	});

	it('moves by its tag and edges and resizes by a corner (aspect kept, Shift frees it), one undo step per drag', async () => {
		const editor = await renderStudio();
		editor.camera.setRect({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
		flushSync();
		const scale = editor.overlay!.getBoundingClientRect().width / 400;
		const before = labels(editor).length;
		dragHandle(host.querySelector('[data-cf-camera-tag]')!, 40 * scale, 0);
		expect(camera(editor)?.rect).toEqual({ x: 0.35, y: 0.25, w: 0.5, h: 0.5 });
		expect(labels(editor)).toHaveLength(before + 1);
		expect(labels(editor).at(-1)).toBe('camera-move');
		// The stage selection was not touched by the press.
		expect(editor.getState().selection).toEqual([]);
		dragHandle(host.querySelector('[data-cf-camera-handle="se"]')!, 20 * scale, 0);
		expect(camera(editor)?.rect).toEqual({ x: 0.35, y: 0.25, w: 0.55, h: 0.55 });
		dragHandle(host.querySelector('[data-cf-camera-handle="se"]')!, 0, -20 * scale, { shiftKey: true });
		expect(camera(editor)?.rect).toEqual({ x: 0.35, y: 0.25, w: 0.55, h: 0.45 });
		expect(labels(editor).slice(before)).toEqual(['camera-move', 'camera-resize', 'camera-resize']);
		// Escape cancels a drag in progress.
		const edge = host.querySelector('.cf-camera__edge--n')!;
		dragHandle(edge, 30 * scale, 10 * scale, {}, false);
		expect(camera(editor)?.rect).not.toEqual({ x: 0.35, y: 0.25, w: 0.55, h: 0.45 });
		frame()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		expect(camera(editor)?.rect).toEqual({ x: 0.35, y: 0.25, w: 0.55, h: 0.45 });
		expect(labels(editor)).toHaveLength(before + 3);
		editor.undo();
		editor.undo();
		editor.undo();
		expect(camera(editor)?.rect).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
	});

	it('moves with the arrow keys and resizes with + and - while focused; quick repeats are one undo step', async () => {
		const editor = await renderStudio();
		editor.select(['red']);
		editor.camera.setRect({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 });
		flushSync();
		const redBefore = editor.getState().document.scenes[0]!.layers[0]!.children[0]!.transform;
		frame()!.focus();
		await userEvent.keyboard('{ArrowRight}{ArrowRight}{Shift>}{ArrowDown}{/Shift}');
		expect(camera(editor)?.rect).toEqual({ x: 0.22, y: 0.3, w: 0.5, h: 0.5 });
		await userEvent.keyboard('+');
		expect(camera(editor)?.rect).toEqual({ x: 0.21, y: 0.29, w: 0.52, h: 0.52 });
		// The selected element did not move: the keys went to the frame.
		expect(editor.getState().document.scenes[0]!.layers[0]!.children[0]!.transform).toBe(redBefore);
		expect(labels(editor)).toEqual(['camera-set-rect', 'camera-nudge']);
		// Delete, Backspace and Enter on the frame never reach the stage selection.
		await userEvent.keyboard('{Delete}{Backspace}{Enter}');
		expect(editor.getState().document.scenes[0]!.layers[0]!.children.map((child) => child.id)).toEqual(['red', 'blue']);
		expect(labels(editor)).toEqual(['camera-set-rect', 'camera-nudge']);
		// Escape returns focus to the stage and keeps the selection.
		expect(document.activeElement).toBe(frame());
		await userEvent.keyboard('{Escape}');
		expect(document.activeElement).toBe(editor.overlay);
		expect(editor.getState().selection).toEqual(['red']);
		editor.undo();
		expect(camera(editor)?.rect).toEqual({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 });
	});

	it("never takes presses meant for an element's handles or for elements at the scene edge (full-frame camera)", async () => {
		const editor = await renderStudio(bleedDoc());
		editor.camera.enable();
		editor.select(['bg']);
		flushSync();
		await editor.whenIdle();
		const handleAt = (name: string) => centre(editor.overlay!.querySelector(`[data-cf-handle="${name}"]`)!);
		// Every resize handle of the full-bleed element is topmost at its centre, over the camera frame.
		for (const name of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
			const at = handleAt(name);
			const hit = document.elementFromPoint(at.x, at.y);
			expect(hit?.closest('[data-cf-handle]')?.getAttribute('data-cf-handle'), name).toBe(name);
		}
		// Dragging the element's se handle resizes the element, not the camera.
		dragAt(editor, handleAt('se'), -40, -20);
		expect(camera(editor)?.rect).toEqual({ x: 0, y: 0, w: 1, h: 1 });
		expect(labels(editor).some((label) => label.startsWith('camera-') && label !== 'camera-enable')).toBe(false);
		expect(labels(editor)).toHaveLength(2);
		const bg = editor.getState().document.scenes[0]!.layers[0]!.children[0]!;
		// The element changed (resized), not the camera.
		expect(bg).not.toEqual(bleedDoc().scenes[0]!.layers[0]!.children[0]);
		editor.undo();
		// Points just inside the scene edges are the stage's: nothing of the frame covers the scene.
		editor.select([]);
		flushSync();
		const box = editor.overlay!.getBoundingClientRect();
		for (const at of [
			{ x: box.left + box.width / 2, y: box.top + 3 },
			{ x: box.right - 3, y: box.top + box.height / 2 },
			{ x: box.left + box.width / 2, y: box.bottom - 3 },
			{ x: box.left + 3, y: box.top + box.height / 2 },
			{ x: box.left + 3, y: box.top + 3 },
			{ x: box.right - 3, y: box.bottom - 3 }
		]) {
			expect(document.elementFromPoint(at.x, at.y)?.closest('[data-cf-camera]'), `${at.x},${at.y}`).toBeNull();
		}
		fireAt(editor, 'pointerdown', { x: box.left + 3, y: box.top + 3 });
		fireAt(editor, 'pointerup', { x: box.left + 3, y: box.top + 3 });
		expect(editor.getState().selection).toEqual(['bg']);
		// The camera's own corner, just outside the scene corner, still resizes the camera.
		const corner = centre(host.querySelector('[data-cf-camera-handle="se"]')!);
		expect(document.elementFromPoint(corner.x, corner.y)?.closest('[data-cf-camera-handle]')?.getAttribute('data-cf-camera-handle')).toBe('se');
		editor.select([]);
		flushSync();
		// (Synthetic moves are not captured: send them to the corner itself.)
		dragHandle(document.elementFromPoint(corner.x, corner.y)!, -40, -20);
		expect(camera(editor)?.rect).not.toEqual({ x: 0, y: 0, w: 1, h: 1 });
		expect(labels(editor).at(-1)).toBe('camera-resize');
	});
});

describe('timeline Camera row', () => {
	it('lists the camera keyframes; a click seeks, Delete removes, Enter edits the easing', async () => {
		const editor = await renderStudio(cameraDoc(), { timeline: true, timelineOpen: true });
		expect(host.querySelector('[data-cf-timeline-camera]')).toBeNull();
		editor.camera.applyPreset('pan-left');
		flushSync();
		const row = host.querySelector<HTMLElement>('[data-cf-timeline-camera]')!;
		expect(row.getAttribute('aria-label')).toBe(en.cameraTrack);
		const keys = [...row.querySelectorAll<HTMLButtonElement>('[data-cf-camera-keyframe]')];
		expect(keys.map((key) => key.dataset['cfCameraKeyframe'])).toEqual(['0', '1999']);
		await userEvent.click(keys[1]!);
		expect(editor.getState().sceneLocalMs).toBe(1999);
		keys[0]!.focus();
		await userEvent.keyboard('{Enter}');
		await expect.element(page.getByRole('dialog')).toBeInTheDocument();
		await userEvent.click(page.getByRole('button', { name: en.easingEaseOut, exact: true }));
		expect(editor.camera.keyframes()[0]!.easing).toBe('ease_out');
		await userEvent.keyboard('{Escape}');
		const second = host.querySelector<HTMLButtonElement>('[data-cf-camera-keyframe="1999"]')!;
		second.focus();
		await userEvent.keyboard('{Delete}');
		expect(camera(editor)?.rect).toEqual({ x: 0.2, y: 0.1, w: 0.8, h: 0.8 });
		await vi.waitFor(() => expect(host.querySelector('[data-cf-timeline-camera]')).toBeNull());
		expect(labels(editor)).toEqual(['camera-preset', 'camera-easing', 'camera-delete-keyframes']);
	});
});

describe('locales and small screens', () => {
	it('labels the camera UI in ja and pt-BR and fits 375 px', async () => {
		host.style.width = '375px';
		host.style.height = '812px';
		let setMessages: (next: MessageOverrides | undefined) => void = () => {};
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(LocaleHarness, {
			target: host,
			props: {
				document: cameraDoc(),
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (editor: Editor, set: (next: MessageOverrides | undefined) => void) => {
					box.editor = editor;
					setMessages = set;
				}
			}
		});
		await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
		box.editor!.camera.enable();
		flushSync();
		setMessages(ja);
		flushSync();
		await expect.element(page.getByRole('checkbox', { name: ja.cameraEnable })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: ja.cameraView })).toBeInTheDocument();
		expect(frame()!.getAttribute('aria-label')).toBe('カメラ枠: 左から 0%、上から 0%、幅 100%、高さ 100%');
		setMessages(ptBR);
		flushSync();
		expect(page.getByLabelText(ptBR.cameraWidth, { exact: true }).elements()).toHaveLength(1);
		expect(host.querySelector('[data-cf-camera-tag]')!.textContent!.trim()).toBe(ptBR.cameraFrameTag);
		const section = host.querySelector<HTMLElement>('[data-cf-section="camera"]')!;
		expect(section.scrollWidth).toBeLessThanOrEqual(section.clientWidth + 1);
		expect(window.document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
	});

	it('cancels an active CameraFrame drag when hidden or unmounted and recovers after external gesture end', async () => {
		const editor = await renderStudio();
		editor.camera.setRect({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 });
		flushSync();
		const scale = editor.overlay!.getBoundingClientRect().width / 400;
		const tag = host.querySelector('[data-cf-camera-tag]')!;
		dragHandle(tag, 40 * scale, 0, {}, false);
		expect(editor.store.activeGesture()).not.toBeNull();
		// Hiding CameraFrame via Camera view cancels the in-flight gesture and restores the rect.
		await userEvent.click(page.getByRole('button', { name: en.cameraView }));
		expect(editor.store.activeGesture()).toBeNull();
		expect(camera(editor)?.rect).toEqual({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 });

		// Back in canvas view: a new drag starts cleanly even if an earlier drag was ended externally.
		await userEvent.click(page.getByRole('button', { name: en.cameraView }));
		flushSync();
		dragHandle(host.querySelector('[data-cf-camera-tag]')!, 40 * scale, 0, {}, false);
		expect(editor.store.activeGesture()).not.toBeNull();
		editor.store.activeGesture()!.cancel();
		// External cancel left drag.drag.active === false; starting a new drag still succeeds.
		dragHandle(host.querySelector('[data-cf-camera-tag]')!, 40 * scale, 0, {}, true);
		expect(camera(editor)?.rect).toEqual({ x: 0.3, y: 0.2, w: 0.5, h: 0.5 });

		// Unmounting mid-drag cancels the active store gesture cleanly.
		dragHandle(host.querySelector('[data-cf-camera-tag]')!, 40 * scale, 0, {}, false);
		expect(editor.store.activeGesture()).not.toBeNull();
		unmount(component!);
		component = undefined;
		expect(editor.store.activeGesture()).toBeNull();
	});
});
