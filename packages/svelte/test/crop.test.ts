import { findNode, type Editor, type NormRect } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ja, ptBR, type MessageOverrides } from '../src/index.js';
import Harness from './Harness.svelte';
import { cropScenes, manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-203 on the Studio: the "Crop" toggle and "Reset crop" buttons, and crop mode on the stage.

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
	host = document.createElement('div');
	// Tall enough that the stage keeps room for the presses below when the header wraps onto more rows
	// (narrow windows, wider CI fonts; the view tabs since CF-501 take part of the first row).
	host.style.height = '800px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
});

async function renderStudio(messages?: MessageOverrides): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document: cropScenes(),
			assets: noAssets,
			fonts: noFonts,
			messages,
			onready: (editor: Editor) => {
				box.editor = editor;
			},
			options: { resolution: 1, scheduler: manualScheduler() }
		}
	});
	await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
	flushSync();
	box.editor!.setZoom(1);
	await box.editor!.whenIdle();
	return box.editor!;
}

function client(editor: Editor, x: number, y: number): { x: number; y: number } {
	const r = editor.overlay!.getBoundingClientRect();
	return { x: r.left + x, y: r.top + y };
}

function fire(editor: Editor, type: string, x: number, y: number): void {
	const c = client(editor, x, y);
	const hit = document.elementFromPoint(c.x, c.y);
	// A press must reach the stage: anything else there (a wrapped header, the footer) would make a test check the wrong thing.
	if (type === 'pointerdown' && !(hit && editor.overlay!.parentElement!.contains(hit))) {
		throw new Error(`the press at (${x}, ${y}) does not reach the stage: ${hit?.tagName ?? 'nothing'}.${(hit as HTMLElement | null)?.className ?? ''}`);
	}
	const target = type === 'pointerdown' ? (hit ?? editor.overlay!) : editor.overlay!;
	target.dispatchEvent(
		new PointerEvent(type, {
			bubbles: true,
			cancelable: true,
			clientX: c.x,
			clientY: c.y,
			pointerId: 5,
			pointerType: 'mouse',
			isPrimary: true,
			button: type === 'pointermove' ? -1 : 0,
			buttons: type === 'pointerup' ? 0 : 1
		})
	);
}

function click(editor: Editor, x: number, y: number): void {
	fire(editor, 'pointerdown', x, y);
	fire(editor, 'pointerup', x, y);
	flushSync();
}

function cropOf(editor: Editor, id = 'p'): NormRect | undefined {
	return (findNode(editor.getState().document, id)!.node as { crop?: NormRect }).crop;
}

function status(): string {
	return host.querySelector('[data-cf-status="selection"]')?.textContent ?? '';
}

describe('<Studio> crop (CF-203)', () => {
	it('"Crop" toggles crop mode for one image, "Reset crop" removes the crop; status announces both ends', async () => {
		const editor = await renderStudio();
		const crop = page.getByRole('button', { name: 'Crop', exact: true });
		const reset = page.getByRole('button', { name: 'Reset crop', exact: true });
		await expect.element(crop).toBeDisabled();
		await expect.element(reset).toBeDisabled();
		click(editor, 120, 80);
		expect(editor.getState().selection).toEqual(['p']);
		await expect.element(crop).toBeEnabled();
		await expect.element(crop).toHaveAttribute('aria-pressed', 'false');
		await expect.element(reset).toBeDisabled();

		await userEvent.click(crop);
		await expect.element(crop).toHaveAttribute('aria-pressed', 'true');
		expect(editor.getState()).toMatchObject({ tool: 'crop', cropTarget: 'p' });
		await vi.waitFor(() => expect(status()).toMatch(/^Cropping Photo:/));
		// The cover image's extent is 320 x 80 at x -80 (node-local): drag it 20 px right.
		fire(editor, 'pointerdown', 120, 80);
		fire(editor, 'pointermove', 130, 80);
		fire(editor, 'pointermove', 140, 80);
		fire(editor, 'pointerup', 140, 80);
		flushSync();
		expect(cropOf(editor)).toEqual({ x: 0.1875, y: 0, w: 0.5, h: 1 });
		await expect.element(reset).toBeEnabled();
		await userEvent.click(reset);
		expect(cropOf(editor)).toBeUndefined();
		await expect.element(reset).toBeDisabled();
		// Still cropping after the reset; the toggle ends it.
		expect(editor.getState().cropTarget).toBe('p');
		await userEvent.click(crop);
		await expect.element(crop).toHaveAttribute('aria-pressed', 'false');
		expect(editor.getState()).toMatchObject({ tool: 'select', cropTarget: null, selection: ['p'] });
		await vi.waitFor(() => expect(status()).toBe('Finished cropping Photo.'));
	});

	it('is keyboard reachable: Enter and Space on the toggle; Enter on the stage enters and leaves crop mode', async () => {
		const editor = await renderStudio();
		click(editor, 120, 80);
		const crop = page.getByRole('button', { name: 'Crop', exact: true });
		crop.element().focus();
		await userEvent.keyboard('{Enter}');
		await expect.element(crop).toHaveAttribute('aria-pressed', 'true');
		// Entering from the toggle moves focus to the stage, so the announced keys work at once.
		expect(document.activeElement).toBe(editor.overlay);
		await userEvent.keyboard('{ArrowRight}');
		expect(cropOf(editor)?.x).toBeCloseTo(0.25 - 1 / 320, 6);
		await userEvent.keyboard('{Escape}');
		await expect.element(crop).toHaveAttribute('aria-pressed', 'false');
		await userEvent.keyboard('{Control>}z{/Control}');
		expect(cropOf(editor)).toBeUndefined();
		crop.element().focus();
		await userEvent.keyboard(' ');
		await expect.element(crop).toHaveAttribute('aria-pressed', 'true');
		expect(document.activeElement).toBe(editor.overlay);
		await userEvent.keyboard('{Escape}');
		await expect.element(crop).toHaveAttribute('aria-pressed', 'false');
		expect(editor.getState().playing).toBe(false);
		editor.overlay!.focus();
		await userEvent.keyboard('{Enter}');
		await expect.element(crop).toHaveAttribute('aria-pressed', 'true');
		await userEvent.keyboard('{ArrowRight}');
		expect(cropOf(editor)?.x).toBeCloseTo(0.25 - 1 / 320, 6);
		// Escape leaves crop mode first, keeping the selection.
		await userEvent.keyboard('{Escape}');
		await expect.element(crop).toHaveAttribute('aria-pressed', 'false');
		expect(editor.getState().selection).toEqual(['p']);
		// Ctrl/Cmd+Z undoes the pan.
		await userEvent.keyboard('{Control>}z{/Control}');
		expect(cropOf(editor)).toBeUndefined();
	});

	it('"Reset crop" moves focus to the stage when it disables itself', async () => {
		const editor = await renderStudio();
		click(editor, 120, 80);
		editor.overlay!.focus();
		await userEvent.keyboard('{Enter}');
		await userEvent.keyboard('{ArrowRight}');
		const reset = page.getByRole('button', { name: 'Reset crop', exact: true });
		await expect.element(reset).toBeEnabled();
		reset.element().focus();
		await userEvent.keyboard('{Enter}');
		expect(cropOf(editor)).toBeUndefined();
		await expect.element(reset).toBeDisabled();
		await vi.waitFor(() => expect(document.activeElement).toBe(editor.overlay));
	});

	it('announces the end of crop mode with the new selection when a press outside ends it', async () => {
		const editor = await renderStudio();
		click(editor, 120, 80);
		editor.beginCrop('p');
		flushSync();
		await vi.waitFor(() => expect(status()).toMatch(/^Cropping Photo:/));
		click(editor, 60, 160);
		expect(editor.getState()).toMatchObject({ cropTarget: null, selection: ['r'] });
		await vi.waitFor(() => expect(status()).toBe('Finished cropping Photo. 1 element selected: shape'));
	});

	it('is disabled for several nodes, a shape, a locked image, an asset without a size (with the reason), and while playing', async () => {
		const editor = await renderStudio();
		const crop = page.getByRole('button', { name: 'Crop', exact: true });
		editor.interaction!.setSelection(['p', 'r']);
		flushSync();
		await expect.element(crop).toBeDisabled();
		editor.interaction!.setSelection(['r']);
		flushSync();
		await expect.element(crop).toBeDisabled();
		editor.interaction!.setSelection(['l']);
		flushSync();
		await expect.element(crop).toBeDisabled();
		expect(crop.element().getAttribute('aria-describedby')).toBeNull();
		click(editor, 260, 60);
		expect(editor.getState().selection).toEqual(['n']);
		await expect.element(crop).toBeDisabled();
		await expect.element(crop).toHaveAccessibleDescription('Cropping needs the image size (width and height) in its asset.');
		expect(crop.element().getAttribute('title')).toBe('Cropping needs the image size (width and height) in its asset.');
		await vi.waitFor(() => expect(status()).toBe('1 element selected: No size Cropping needs the image size (width and height) in its asset.'));
		click(editor, 120, 80);
		await expect.element(crop).toBeEnabled();
		editor.play();
		flushSync();
		await expect.element(crop).toBeDisabled();
		editor.pause();
		flushSync();
		await expect.element(crop).toBeEnabled();
	});

	it('uses the translated strings (ja, pt-BR)', async () => {
		const editor = await renderStudio(ja);
		click(editor, 120, 80);
		await userEvent.click(page.getByRole('button', { name: ja.crop, exact: true }));
		expect(editor.getState().cropTarget).toBe('p');
		await vi.waitFor(() => expect(status()).toMatch(/^Photo をトリミング中/));
		await expect.element(page.getByRole('button', { name: ja.resetCrop, exact: true })).toBeDisabled();
		unmount(component!);
		component = undefined;
		const pt = await renderStudio(ptBR);
		click(pt, 120, 80);
		await expect.element(page.getByRole('button', { name: ptBR.crop, exact: true })).toBeEnabled();
		expect(ptBR.crop).toBe('Recortar');
	});
});
