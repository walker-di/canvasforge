import { findNode, type CFDocument, type Editor, type Node } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ja, ptBR, type MessageOverrides } from '../src/index.js';
import Harness from './Harness.svelte';
import LocaleHarness from './LocaleHarness.svelte';
import { editingScenes, manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-201 on the Studio: real pointer input on the editor's overlay (Playwright clicks and drags,
// or PointerEvents dispatched with the client coordinates of scene points).

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;
let consoleErrors: unknown[][];
let pageErrors: unknown[];
const onError = (event: ErrorEvent): void => {
	pageErrors.push(event.error ?? event.message);
};

beforeEach(() => {
	consoleErrors = [];
	pageErrors = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
		consoleErrors.push(args);
	});
	window.addEventListener('error', onError);
	host = document.createElement('div');
	host.style.height = '600px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
	window.removeEventListener('error', onError);
	vi.restoreAllMocks();
});

/** Mount the Studio on {@link editingScenes}; zoom 1 (whole scene px per CSS px, so pointer maths is exact) unless `fit`. */
async function renderStudio(
	extra: { onchange?: (doc: CFDocument) => void; messages?: typeof ja; options?: Record<string, unknown> } = {},
	fit = false
): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document: editingScenes(),
			assets: noAssets,
			fonts: noFonts,
			onready: (editor: Editor) => {
				box.editor = editor;
			},
			...extra,
			options: { resolution: 1, scheduler: manualScheduler(), ...extra.options }
		}
	});
	// Generous timeout: under a full parallel run the editor (renderer start-up) can take seconds.
	await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
	flushSync();
	if (!fit) box.editor!.setZoom(1);
	await box.editor!.whenIdle();
	return box.editor!;
}

/** Client point of a scene point (through the overlay's box and the display scale). */
function client(editor: Editor, x: number, y: number): { x: number; y: number } {
	const box = editor.overlay!.getBoundingClientRect();
	const scale = editor.getState().displayScale;
	return { x: box.left + x * scale, y: box.top + y * scale };
}

/** Overlay-relative CSS position of a scene point (for `userEvent.click(..., { position })`). */
function position(editor: Editor, x: number, y: number): { x: number; y: number } {
	const scale = editor.getState().displayScale;
	return { x: x * scale, y: y * scale };
}

function fireAt(editor: Editor, type: string, c: { x: number; y: number }, init: PointerEventInit = {}): void {
	const target = type === 'pointerdown' ? (document.elementFromPoint(c.x, c.y) ?? editor.overlay!) : editor.overlay!;
	target.dispatchEvent(
		new PointerEvent(type, {
			bubbles: true,
			cancelable: true,
			composed: true,
			clientX: c.x,
			clientY: c.y,
			pointerId: 11,
			pointerType: 'mouse',
			isPrimary: true,
			button: type === 'pointermove' ? -1 : 0,
			buttons: type === 'pointerup' ? 0 : 1,
			...init
		})
	);
}

/** A drag in client px from `from` to `to` in four moves. */
function dragClient(editor: Editor, from: { x: number; y: number }, to: { x: number; y: number }, init: PointerEventInit = {}, release = true): void {
	fireAt(editor, 'pointerdown', from, init);
	for (let i = 1; i <= 4; i++) fireAt(editor, 'pointermove', { x: from.x + ((to.x - from.x) * i) / 4, y: from.y + ((to.y - from.y) * i) / 4 }, init);
	if (release) fireAt(editor, 'pointerup', to, init);
}

function handleCentre(editor: Editor, handle: string): { x: number; y: number } {
	const element = editor.overlay!.querySelector(`[data-cf-handle="${handle}"]`);
	expect(element, `handle ${handle}`).not.toBeNull();
	const r = element!.getBoundingClientRect();
	return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function node(editor: Editor, id: string): Node {
	return findNode(editor.getState().document, id)!.node;
}

function status(): string {
	return host.querySelector('.cf-studio__status')?.textContent ?? '';
}

function sameBox(a: DOMRect, b: DOMRect): void {
	const round = (r: DOMRect) => [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 100) / 100);
	expect(round(a)).toEqual(round(b));
}

describe('<Studio> stage editing (CF-201)', () => {
	it('click selects, Shift-click adds, the status line and header buttons follow; a click on empty space clears', async () => {
		const editor = await renderStudio();
		const overlay = page.elementLocator(editor.overlay!);
		const group = page.getByRole('button', { name: 'Group', exact: true });
		const ungroup = page.getByRole('button', { name: 'Ungroup', exact: true });
		const remove = page.getByRole('button', { name: 'Delete selected', exact: true });
		await expect.element(group).toBeDisabled();
		await expect.element(remove).toBeDisabled();

		await userEvent.click(overlay, { position: position(editor, 80, 60) });
		expect(editor.getState().selection).toEqual(['a']);
		await vi.waitFor(() => expect(status()).toBe('1 element selected: Box A'));
		await expect.element(group).toBeEnabled();
		await expect.element(ungroup).toBeDisabled();
		await expect.element(remove).toBeEnabled();

		await userEvent.click(overlay, { position: position(editor, 240, 60), modifiers: ['Shift'] });
		expect(editor.getState().selection).toEqual(['a', 'b']);
		await vi.waitFor(() => expect(status()).toBe('2 elements selected'));

		// A click on the group selects the whole group (the outermost level).
		await userEvent.click(overlay, { position: position(editor, 60, 140) });
		expect(editor.getState().selection).toEqual(['g']);
		await expect.element(ungroup).toBeEnabled();

		await userEvent.click(overlay, { position: position(editor, 180, 180) });
		expect(editor.getState().selection).toEqual([]);
		await vi.waitFor(() => expect(status()).toBe('No elements selected'));
		// The overlay's own live region stays quiet: the status line announces.
		expect(editor.overlay!.querySelector('[data-cf-live]')?.textContent).toBe('');
		expect(editor.overlay!.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		expect(editor.store.history()).toEqual([]);
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('marquee selects what it touches; a real drag moves the selection and one Undo restores it', async () => {
		const changes: CFDocument[] = [];
		const editor = await renderStudio({ onchange: (doc) => changes.push(doc) });
		dragClient(editor, client(editor, 10, 10), client(editor, 290, 90));
		expect(editor.getState().selection).toEqual(['a', 'b']);
		expect(editor.store.history()).toEqual([]);

		// Playwright drag (real mouse) from inside `a` by (+20, +10) scene px.
		const overlay = page.elementLocator(editor.overlay!);
		await userEvent.dragAndDrop(overlay, overlay, { sourcePosition: position(editor, 80, 60), targetPosition: position(editor, 100, 70) });
		expect(node(editor, 'a').transform).toMatchObject({ x: 60, y: 50 });
		expect(node(editor, 'b').transform).toMatchObject({ x: 220, y: 50 });
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['transform']);
		// onchange: once for the committed drag, not for each live update.
		expect(changes).toHaveLength(1);
		expect(findNode(changes[0]!, 'a')!.node.transform.x).toBe(60);

		await userEvent.click(page.getByRole('button', { name: 'Undo', exact: true }));
		expect(node(editor, 'a').transform).toMatchObject({ x: 40, y: 40 });
		expect(node(editor, 'b').transform).toMatchObject({ x: 200, y: 40 });
		expect(editor.getState().selection).toEqual(['a', 'b']);
		expect(changes).toHaveLength(2);
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('corner resize with Shift keeps the ratio; rotate with Shift lands on 45 degrees', async () => {
		// Unsnapped maths (smart guides would snap the bottom edge to b's bottom).
		const editor = await renderStudio({ options: { snapping: false } });
		await userEvent.click(page.elementLocator(editor.overlay!), { position: position(editor, 80, 60) });
		const se = handleCentre(editor, 'se');
		const scale = editor.getState().displayScale;
		dragClient(editor, se, { x: se.x + 60 * scale, y: se.y + 5 * scale }, { shiftKey: true });
		const resized = node(editor, 'a') as Node & { width: number; height: number };
		expect(resized.width).toBeGreaterThan(80);
		expect(resized.width / resized.height).toBeCloseTo(2, 6);
		expect(resized.transform).toMatchObject({ x: 40, y: 40 });

		// Rotate: from the handle above the top edge to 40 degrees clockwise around the centre; Shift snaps to 45.
		const centre = client(editor, 40 + resized.width / 2, 40 + resized.height / 2);
		const knob = handleCentre(editor, 'rotate');
		const radius = Math.hypot(knob.x - centre.x, knob.y - centre.y);
		const angle = (40 * Math.PI) / 180;
		dragClient(editor, knob, { x: centre.x + radius * Math.sin(angle), y: centre.y - radius * Math.cos(angle) }, { shiftKey: true });
		expect(node(editor, 'a').transform.rotation).toBe(45);
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['transform', 'transform']);
		// The handle cursors follow the rotation: the east handle now points down-right on screen.
		expect((editor.overlay!.querySelector('[data-cf-handle="e"]') as SVGElement).style.cursor).toBe('nwse-resize');
		expect(consoleErrors).toEqual([]);
	});

	it('Escape cancels a drag mid-way; Ctrl+G groups and Shift+Ctrl+G ungroups; the buttons do the same', async () => {
		const editor = await renderStudio();
		const overlay = page.elementLocator(editor.overlay!);
		await userEvent.click(overlay, { position: position(editor, 80, 60) });
		const start = editor.store.get();
		dragClient(editor, client(editor, 80, 60), client(editor, 150, 120), {}, false);
		expect(node(editor, 'a').transform.x).toBe(110);
		await userEvent.keyboard('{Escape}');
		expect(editor.store.get()).toBe(start);
		fireAt(editor, 'pointerup', client(editor, 150, 120));
		expect(editor.store.get()).toBe(start);
		expect(editor.store.history()).toEqual([]);
		expect(editor.getState().selection).toEqual(['a']);

		await userEvent.click(overlay, { position: position(editor, 240, 60), modifiers: ['Shift'] });
		await userEvent.keyboard('{Control>}g{/Control}');
		const [groupId] = editor.getState().selection;
		expect(editor.getState().selection).toHaveLength(1);
		expect(node(editor, groupId!).type).toBe('group');
		await userEvent.keyboard('{Control>}{Shift>}g{/Shift}{/Control}');
		expect(editor.getState().selection).toEqual(['a', 'b']);
		expect(findNode(editor.getState().document, groupId!)).toBeUndefined();

		await userEvent.click(page.getByRole('button', { name: 'Group', exact: true }));
		expect(node(editor, editor.getState().selection[0]!).type).toBe('group');
		await userEvent.click(page.getByRole('button', { name: 'Ungroup', exact: true }));
		expect(editor.getState().selection).toEqual(['a', 'b']);
		await userEvent.click(page.getByRole('button', { name: 'Delete selected', exact: true }));
		expect(findNode(editor.getState().document, 'a')).toBeUndefined();
		expect(editor.getState().selection).toEqual([]);
		// Ctrl+Z still goes to the Studio's undo (the interaction leaves it alone).
		await userEvent.keyboard('{Control>}z{/Control}');
		expect(findNode(editor.getState().document, 'a')).toBeDefined();
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['group-nodes', 'ungroup', 'group-nodes', 'ungroup']);
		expect(consoleErrors).toEqual([]);
	});

	it('the overlay matches the canvas at zoom fit and 2, and the selection survives zooming', async () => {
		const editor = await renderStudio({}, true);
		expect(editor.getState().zoom).toBe('fit');
		await userEvent.click(page.elementLocator(editor.overlay!), { position: position(editor, 80, 60) });
		sameBox(editor.overlay!.getBoundingClientRect(), editor.canvas.getBoundingClientRect());
		const outline = () => editor.overlay!.querySelector('[data-cf-outline="a"]')!.getBoundingClientRect();
		const fitScale = editor.getState().displayScale;
		expect(outline().width).toBeCloseTo(80 * fitScale, 3);
		editor.setZoom(2);
		flushSync();
		await new Promise((resolve) => requestAnimationFrame(resolve));
		sameBox(editor.overlay!.getBoundingClientRect(), editor.canvas.getBoundingClientRect());
		expect(editor.getState().selection).toEqual(['a']);
		expect(outline().width).toBeCloseTo(160, 3);
		expect(outline().left - editor.canvas.getBoundingClientRect().left).toBeCloseTo(80, 3);
		editor.setZoom('fit');
		sameBox(editor.overlay!.getBoundingClientRect(), editor.canvas.getBoundingClientRect());
		// At a fractional fit scale a real drag lands where the pointer went: the status text that
		// appeared on selection did not re-flow the header and move the stage under the pointer.
		const overlay = page.elementLocator(editor.overlay!);
		await userEvent.dragAndDrop(overlay, overlay, { sourcePosition: position(editor, 80, 60), targetPosition: position(editor, 100, 70) });
		expect(node(editor, 'a').transform.x).toBeCloseTo(60, 0);
		expect(node(editor, 'a').transform.y).toBeCloseTo(50, 0);
	});

	it('works from the keyboard alone: Tab into the stage, Ctrl+A, arrows, Escape', async () => {
		const editor = await renderStudio();
		// The last enabled header controls are the "Snap to guides" and "Camera view" (CF-309) toggles.
		// "Import SVG" (CF-206) ends the document group; its file input is out of the tab order.
		page.getByRole('button', { name: 'Import SVG' }).element().focus();
		await userEvent.tab();
		expect(document.activeElement).toBe(page.getByRole('button', { name: 'Snap to guides' }).element());
		await userEvent.tab();
		expect(document.activeElement).toBe(page.getByRole('button', { name: 'Camera view' }).element());
		// The Elements, Layers (CF-208) and Templates (CF-209) panels come next; the stage follows the
		// Templates panel's last control, Add variable.
		await userEvent.tab();
		expect(host.querySelector('[data-cf-panel="left"]')!.contains(document.activeElement)).toBe(true);
		host.querySelector<HTMLElement>('[data-cf-layers-tree] [tabindex="0"]')!.focus();
		await userEvent.tab();
		expect(host.querySelector('[data-cf-layer-controls]')!.contains(document.activeElement)).toBe(true);
		host.querySelector<HTMLElement>('[data-cf-parallax-preset="fg"]')!.focus();
		await userEvent.tab();
		expect(host.querySelector('[data-cf-templates]')!.contains(document.activeElement)).toBe(true);
		page.getByRole('button', { name: 'Add variable' }).element().focus();
		await userEvent.tab();
		expect(document.activeElement).toBe(editor.overlay);
		expect(editor.overlay!.getAttribute('aria-label')).toMatch(/^Canvas editing area/);
		await userEvent.keyboard('{Control>}a{/Control}');
		expect(editor.getState().selection).toEqual(['a', 'b', 'e', 'g']);
		await userEvent.keyboard('{ArrowRight}{ArrowRight}');
		expect(node(editor, 'a').transform.x).toBe(42);
		// Repeated nudges of the same selection coalesce into one entry.
		expect(editor.store.history()).toHaveLength(1);
		await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
		expect(node(editor, 'b').transform.y).toBe(50);
		await userEvent.keyboard('{Escape}');
		expect(editor.getState().selection).toEqual([]);
		await vi.waitFor(() => expect(status()).toBe('No elements selected'));
	});

	it('uses the translated strings', async () => {
		const editor = await renderStudio({ messages: ja });
		await expect.element(page.getByRole('button', { name: 'グループ化', exact: true })).toBeDisabled();
		await expect.element(page.getByRole('button', { name: 'グループ解除', exact: true })).toBeDisabled();
		await expect.element(page.getByRole('button', { name: '選択した要素を削除', exact: true })).toBeDisabled();
		expect(editor.overlay!.getAttribute('aria-label')).toBe(ja.canvasArea);
		await userEvent.click(page.elementLocator(editor.overlay!), { position: position(editor, 80, 60) });
		await vi.waitFor(() => expect(status()).toBe('1 個の要素を選択中: Box A'));
	});
});

describe('<Studio> stage editing: review regressions', () => {
	const selectionRegion = () => host.querySelector('[data-cf-status="selection"]');
	const documentRegion = () => host.querySelector('[data-cf-status="document"]');

	it('arrows, Backspace and Escape on a header button or scene thumbnail leave the stage selection alone', async () => {
		const editor = await renderStudio();
		await userEvent.click(page.elementLocator(editor.overlay!), { position: position(editor, 80, 60) });
		expect(editor.getState().selection).toEqual(['a']);
		for (const control of [page.getByRole('button', { name: 'Export JSON' }).element(), host.querySelector<HTMLElement>('.cf-strip__scene')!]) {
			control.focus();
			await userEvent.keyboard('{ArrowUp}{ArrowDown}{Backspace}{Delete}{Escape}');
			expect(editor.getState().selection).toEqual(['a']);
			expect(node(editor, 'a').transform).toMatchObject({ x: 40, y: 40 });
		}
		expect(editor.store.history()).toEqual([]);
		// Ctrl/Cmd shortcuts still work from any Studio control.
		await userEvent.keyboard('{Control>}a{/Control}');
		expect(editor.getState().selection).toEqual(['a', 'b', 'e', 'g']);
		// On the stage the plain keys edit.
		editor.overlay!.focus();
		await userEvent.keyboard('{ArrowDown}');
		expect(node(editor, 'a').transform.y).toBe(41);
	});

	it('an export error does not hide selection changes, and the end of an export does not re-announce the selection', async () => {
		const editor = await renderStudio();
		const overlay = page.elementLocator(editor.overlay!);
		await userEvent.click(overlay, { position: position(editor, 80, 60) });
		await vi.waitFor(() => expect(selectionRegion()?.textContent).toBe('1 element selected: Box A'));
		expect(selectionRegion()?.getAttribute('role')).toBe('status');
		expect(documentRegion()?.getAttribute('role')).toBe('status');
		vi.spyOn(editor.export, 'png').mockRejectedValueOnce(new Error('boom'));
		await userEvent.click(page.getByRole('button', { name: 'Export PNG' }));
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Export failed: boom'));
		await userEvent.click(overlay, { position: position(editor, 240, 60) });
		await vi.waitFor(() => expect(selectionRegion()?.textContent).toBe('1 element selected: Box B'));
		expect(documentRegion()?.textContent).toBe('Export failed: boom');

		// During an export the selection region is untouched, so nothing is re-announced when it ends.
		let finish: (error: Error) => void = () => {};
		vi.spyOn(editor.export, 'png').mockReturnValueOnce(new Promise<Blob>((_resolve, reject) => (finish = reject)));
		const mutations: MutationRecord[] = [];
		const observer = new MutationObserver((records) => mutations.push(...records));
		observer.observe(selectionRegion()!, { childList: true, characterData: true, subtree: true });
		await userEvent.click(page.getByRole('button', { name: 'Export PNG' }));
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Exporting…'));
		finish(new Error('late'));
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Export failed: late'));
		observer.disconnect();
		expect(mutations).toEqual([]);
		expect(selectionRegion()?.textContent).toBe('1 element selected: Box B');
	});

	it('Delete selected and Ungroup move focus to the stage when they disable themselves', async () => {
		const editor = await renderStudio();
		await userEvent.click(page.elementLocator(editor.overlay!), { position: position(editor, 60, 140) });
		expect(editor.getState().selection).toEqual(['g']);
		const ungroup = page.getByRole('button', { name: 'Ungroup', exact: true });
		ungroup.element().focus();
		await userEvent.keyboard('{Enter}');
		expect(editor.getState().selection).toEqual(['c1', 'c2']);
		await expect.element(ungroup).toBeDisabled();
		expect(document.activeElement).toBe(editor.overlay);
		const remove = page.getByRole('button', { name: 'Delete selected', exact: true });
		remove.element().focus();
		await userEvent.keyboard('{Enter}');
		expect(editor.getState().selection).toEqual([]);
		await expect.element(remove).toBeDisabled();
		expect(document.activeElement).toBe(editor.overlay);
		// A button that stays enabled keeps focus.
		await userEvent.keyboard('{Control>}a{/Control}');
		const group = page.getByRole('button', { name: 'Group', exact: true });
		group.element().focus();
		await userEvent.keyboard('{Enter}');
		expect(document.activeElement).toBe(group.element());
	});

	it('the selection buttons are disabled while playing', async () => {
		const editor = await renderStudio();
		await userEvent.click(page.elementLocator(editor.overlay!), { position: position(editor, 60, 140) });
		const buttons = ['Group', 'Ungroup', 'Delete selected'].map((name) => page.getByRole('button', { name, exact: true }));
		for (const button of buttons) await expect.element(button).toBeEnabled();
		editor.play();
		flushSync();
		for (const button of buttons) await expect.element(button).toBeDisabled();
		editor.pause();
		flushSync();
		for (const button of buttons) await expect.element(button).toBeEnabled();
	});

	it('switching `messages` at runtime relabels the stage; announcements use localised type names and group names', async () => {
		const box: { editor: Editor | undefined; set: ((next: MessageOverrides | undefined) => void) | undefined } = { editor: undefined, set: undefined };
		component = mount(LocaleHarness, {
			target: host,
			props: {
				document: editingScenes(),
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (editor: Editor, set: (next: MessageOverrides | undefined) => void) => {
					box.editor = editor;
					box.set = set;
				}
			}
		});
		await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
		const editor = box.editor!;
		editor.setZoom(1);
		await editor.whenIdle();
		expect(editor.overlay!.getAttribute('aria-label')).toMatch(/^Canvas editing area/);
		box.set!(ja);
		flushSync();
		await vi.waitFor(() => expect(editor.overlay!.getAttribute('aria-label')).toBe(ja.canvasArea));
		const overlay = page.elementLocator(editor.overlay!);
		// The ellipse has no name: its type is announced in Japanese.
		await userEvent.click(overlay, { position: position(editor, 330, 140) });
		await vi.waitFor(() => expect(status()).toBe('1 個の要素を選択中: 図形'));
		await userEvent.click(overlay, { position: position(editor, 240, 60), modifiers: ['Shift'] });
		await userEvent.keyboard('{Control>}g{/Control}');
		const [groupId] = editor.getState().selection;
		expect(node(editor, groupId!).name).toBe('グループ');
		await vi.waitFor(() => expect(status()).toBe('1 個の要素を選択中: グループ'));
	});

	it('the stage focus ring sits outside the canvas, on the stage backdrop, and is not clipped', async () => {
		const editor = await renderStudio({}, true);
		editor.overlay!.focus({ focusVisible: true });
		const style = getComputedStyle(editor.overlay!);
		expect(style.outlineStyle).toBe('solid');
		const offset = Number.parseFloat(style.outlineOffset);
		const width = Number.parseFloat(style.outlineWidth);
		expect(offset).toBeGreaterThanOrEqual(0);
		const mount = editor.canvas.parentElement!.getBoundingClientRect();
		const canvas = editor.canvas.getBoundingClientRect();
		for (const gap of [canvas.top - mount.top, canvas.left - mount.left, mount.bottom - canvas.bottom, mount.right - canvas.right]) {
			expect(gap).toBeGreaterThanOrEqual(offset + width);
		}
	});

	it('at zoom fit the rotate handle of a node on the top edge is on screen and rotates it', async () => {
		const editor = await renderStudio({}, true);
		await userEvent.click(page.elementLocator(editor.overlay!), { position: position(editor, 80, 60) });
		editor.overlay!.focus();
		await userEvent.keyboard('{Shift>}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{/Shift}');
		expect(node(editor, 'a').transform.y).toBe(0);
		const knob = handleCentre(editor, 'rotate');
		expect(document.elementFromPoint(knob.x, knob.y)?.getAttribute('data-cf-handle')).toBe('rotate');
		for (const handle of ['n', 'nw', 'ne']) {
			const p = handleCentre(editor, handle);
			expect(document.elementFromPoint(p.x, p.y - 3)?.getAttribute('data-cf-handle'), handle).toBe(handle);
		}
		const centre = client(editor, 80, 20);
		const radius = Math.hypot(knob.x - centre.x, knob.y - centre.y);
		dragClient(editor, knob, { x: centre.x + radius, y: centre.y });
		expect(node(editor, 'a').transform.rotation).toBe(90);
	});
});

describe('<Studio> smart guides (CF-202)', () => {
	it('"Snap to guides" is a pressed toggle by default; it turns snapping off and on, by pointer and keyboard', async () => {
		const editor = await renderStudio();
		const toggle = page.getByRole('button', { name: 'Snap to guides', exact: true });
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
		expect(editor.getState().snapping).toBe(true);
		// a (40, 40) 80 x 40 dragged right by 77: its right edge 197 is 3 px from b.left 200 and snaps.
		const from = client(editor, 80, 60);
		dragClient(editor, from, client(editor, 157, 60));
		expect(node(editor, 'a').transform.x).toBe(120);

		await userEvent.click(toggle);
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');
		expect(editor.getState().snapping).toBe(false);
		expect(editor.interaction!.snapping).toBe(false);
		dragClient(editor, client(editor, 150, 60), client(editor, 147, 60));
		dragClient(editor, client(editor, 147, 60), client(editor, 144, 60));
		expect(node(editor, 'a').transform.x).toBe(114);

		// Keyboard: Tab-reachable, Enter and Space toggle it.
		toggle.element().focus();
		expect(document.activeElement).toBe(toggle.element());
		await userEvent.keyboard('{Enter}');
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
		await userEvent.keyboard(' ');
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');
		// Space on a button toggles it and does not start playback.
		expect(editor.getState().playing).toBe(false);
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('shows the starting state from the options before the editor is ready', async () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ snapping: false }, 'false'],
			[{ interaction: { smartGuides: false } }, 'false'],
			[{}, 'true']
		];
		for (const [options, pressed] of cases) {
			let ready: Editor | undefined;
			component = mount(Harness, {
				target: host,
				props: {
					document: editingScenes(),
					assets: noAssets,
					fonts: noFonts,
					onready: (editor: Editor) => {
						ready = editor;
					},
					options: { resolution: 1, scheduler: manualScheduler(), ...options }
				}
			});
			flushSync();
			// The editor is created asynchronously (renderer start-up): nothing has published a state yet.
			expect(ready).toBeUndefined();
			const toggle = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Snap to guides')!;
			expect(toggle.disabled).toBe(true);
			expect(toggle.getAttribute('aria-pressed'), JSON.stringify(options)).toBe(pressed);
			await vi.waitFor(() => expect(ready?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
			flushSync();
			expect(toggle.getAttribute('aria-pressed')).toBe(pressed);
			unmount(component);
			component = undefined;
		}
	});

	it('is disabled while playing, starts unpressed with options.snapping false, and is localised', async () => {
		const editor = await renderStudio({ options: { snapping: false }, messages: ja });
		const toggle = page.getByRole('button', { name: ja.snapToGuides, exact: true });
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');
		await expect.element(toggle).toBeEnabled();
		editor.play();
		flushSync();
		await expect.element(toggle).toBeDisabled();
		editor.pause();
		flushSync();
		await expect.element(toggle).toBeEnabled();
	});
});

describe('<Studio> masks (CF-205)', () => {
	it('Use as mask and Release mask: disabled states, one entry each, Ctrl+Alt+M toggles, focus stays on the stage', async () => {
		const editor = await renderStudio();
		const use = page.getByRole('button', { name: 'Use as mask', exact: true });
		const release = page.getByRole('button', { name: 'Release mask', exact: true });
		await expect.element(use).toBeDisabled();
		await expect.element(release).toBeDisabled();
		expect(use.element().getAttribute('aria-keyshortcuts')).toBe('Control+Alt+M Meta+Alt+M');

		const overlay = page.elementLocator(editor.overlay!);
		await userEvent.click(overlay, { position: position(editor, 80, 60) });
		// One element: nothing to mask with.
		await expect.element(use).toBeDisabled();
		await userEvent.click(overlay, { position: position(editor, 330, 140), modifiers: ['Shift'] });
		expect(editor.getState().selection).toEqual(['a', 'e']);
		await expect.element(use).toBeEnabled();
		await expect.element(release).toBeDisabled();

		await userEvent.click(use);
		expect(findNode(editor.store.get(), 'a')!.node.mask).toEqual({ nodeId: 'e' });
		await expect.element(use).toBeDisabled();
		await expect.element(release).toBeEnabled();
		// Use as mask disabled itself: focus went to the stage, where Cmd+Option+M releases (Option may
		// change `key` on macOS, the physical KeyM counts with Cmd).
		expect(document.activeElement).toBe(editor.overlay);
		await userEvent.keyboard('{Meta>}{Alt>}m{/Alt}{/Meta}');
		expect(findNode(editor.store.get(), 'a')!.node.mask).toBeUndefined();
		await expect.element(use).toBeEnabled();
		// Ctrl+Alt+M (Windows, Linux) with the key the layout reports.
		editor.overlay!.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
		expect(findNode(editor.store.get(), 'a')!.node.mask).toEqual({ nodeId: 'e' });

		// Selecting only the mask target still releases.
		editor.interaction!.setSelection(['e']);
		await expect.element(release).toBeEnabled();
		await userEvent.click(release);
		expect(findNode(editor.store.get(), 'a')!.node.mask).toBeUndefined();
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['use-as-mask', 'release-mask', 'use-as-mask', 'release-mask']);

		// Paused only: playing disables both.
		editor.interaction!.setSelection(['a', 'e']);
		await expect.element(use).toBeEnabled();
		editor.play();
		flushSync();
		await expect.element(use).toBeDisabled();
		editor.pause();
		flushSync();

		// Picking follows what is drawn: the mask target e is never drawn and a lies outside it, so a
		// click on e's place hits nothing (it clears the selection) instead of selecting the invisible e.
		await expect.element(use).toBeEnabled();
		await userEvent.click(use);
		expect(findNode(editor.store.get(), 'a')!.node.mask).toEqual({ nodeId: 'e' });
		await userEvent.click(overlay, { position: position(editor, 330, 140) });
		expect(editor.getState().selection).toEqual([]);
		expect(consoleErrors).toEqual([]);
	});

	it('labels the mask buttons in Japanese and Brazilian Portuguese', async () => {
		await renderStudio({ messages: ja });
		await expect.element(page.getByRole('button', { name: 'マスクとして使用', exact: true })).toBeDisabled();
		await expect.element(page.getByRole('button', { name: 'マスクを解除', exact: true })).toBeDisabled();
		expect(ptBR.useAsMask).toBe('Usar como máscara');
		expect(ptBR.releaseMask).toBe('Liberar máscara');
	});
});
