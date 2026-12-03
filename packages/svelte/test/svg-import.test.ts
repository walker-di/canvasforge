import { findNode, type CFDocument, type Editor, type SvgNode } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en, ja } from '../src/index.js';
import Harness from './Harness.svelte';
import { manualScheduler, noAssets, noFonts, twoScenes } from './fixtures.js';

// CF-206: Import SVG (file picker, drop on the stage, paste) and the SVG colour group.

const ICON =
	'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8"><title>Badge</title><rect width="16" height="8" fill="#ff0000"/><circle cx="4" cy="4" r="2" fill="blue"/></svg>';

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
	host = document.createElement('div');
	host.style.height = '600px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
	vi.restoreAllMocks();
});

async function renderStudio(messages?: typeof ja, document: CFDocument = twoScenes(), panels = true): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document,
			assets: noAssets,
			fonts: noFonts,
			options: { resolution: 1, scheduler: manualScheduler() },
			panels,
			...(messages ? { messages } : {}),
			onready: (editor: Editor) => {
				box.editor = editor;
			}
		}
	});
	await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
	flushSync();
	await box.editor!.whenIdle();
	return box.editor!;
}

function statusText(): string {
	return host.querySelector('[data-cf-status="document"]')!.textContent ?? '';
}

function button(name: string): HTMLButtonElement {
	const found = [...host.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent === name);
	if (!found) throw new Error(`no button "${name}"`);
	return found;
}

function transfer(items: (File | string)[]): DataTransfer {
	const data = new DataTransfer();
	for (const item of items) {
		if (typeof item === 'string') data.setData('text/plain', item);
		else data.items.add(item);
	}
	return data;
}

/** The nodes of the first scene's layer, after the original full-canvas rectangle. */
function imported(editor: Editor): SvgNode[] {
	return editor.store.get().scenes[0]!.layers[0]!.children.filter((node): node is SvgNode => node.type === 'svg');
}

describe('<Studio> SVG import', () => {
	it('imports a picked file: centred, selected, one undo entry, reported in the status line', async () => {
		const editor = await renderStudio();
		const importButton = button(en.importSvg);
		const input = host.querySelector<HTMLInputElement>('input[data-cf-svg-input]')!;
		expect(input.accept).toBe('.svg,image/svg+xml');
		expect(input.tabIndex).toBe(-1);
		// The button is the keyboard route to the picker.
		const click = vi.spyOn(input, 'click').mockImplementation(() => {});
		importButton.focus();
		importButton.click();
		expect(click).toHaveBeenCalledOnce();

		const history = editor.store.history().length;
		input.files = transfer([new File([ICON], 'badge.svg', { type: 'image/svg+xml' })]).files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => expect(imported(editor)).toHaveLength(1));
		const node = imported(editor)[0]!;
		// A file is named after the file (the markup's <title> names pasted text).
		expect(node).toMatchObject({ name: 'badge', width: 16, height: 8, mode: 'vector' });
		// The 64 x 48 scene's centre.
		// (within 0.01: the view centre comes from the stage size at a fractional fit zoom)
		expect(node.transform.x).toBeCloseTo(24, 2);
		expect(node.transform.y).toBeCloseTo(20, 2);
		expect(editor.getState().selection).toEqual([node.id]);
		expect(editor.store.history().length).toBe(history + 1);
		await vi.waitFor(() => expect(statusText()).toBe('Imported badge.'));
		// The input is cleared, so picking the same file again imports again.
		expect(input.value).toBe('');
		editor.undo();
		expect(imported(editor)).toHaveLength(0);
	});

	it('imports a file or markup dropped on the stage, and reports a file that is not an SVG', async () => {
		const editor = await renderStudio();
		const stage = host.querySelector<HTMLElement>('.cf-studio__main')!;
		const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer([new File([ICON], 'a.svg')]) });
		stage.dispatchEvent(over);
		expect(over.defaultPrevented).toBe(true);

		stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer([new File([ICON], 'drop.svg')]) }));
		await vi.waitFor(() => expect(imported(editor)).toHaveLength(1));
		stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer([ICON.replace('Badge', 'Text drop')]) }));
		await vi.waitFor(() => expect(imported(editor).map((node) => node.name)).toEqual(['drop', 'Text drop']));

		const png = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer([new File(['x'], 'photo.png', { type: 'image/png' })]) });
		stage.dispatchEvent(png);
		expect(png.defaultPrevented).toBe(true);
		await vi.waitFor(() => expect(statusText()).toBe(en.svgErrorNotSvg));
		expect(imported(editor)).toHaveLength(2);
	});

	it('says why a dropped file fails: empty, too large, too complex', async () => {
		const editor = await renderStudio();
		const stage = host.querySelector<HTMLElement>('.cf-studio__main')!;
		const drop = (file: File): void => {
			stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer([file]) }));
		};
		drop(new File([''], 'empty.svg', { type: 'image/svg+xml' }));
		await vi.waitFor(() => expect(statusText()).toBe(en.svgErrorEmpty));
		drop(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.svg', { type: 'image/svg+xml' }));
		await vi.waitFor(() => expect(statusText()).toBe(en.svgErrorTooLarge));
		// A few KB of nested <use> that would draw billions of elements.
		let defs = '<path id="l0" d="M0 0L1 1Z"/>';
		for (let level = 1; level <= 9; level++) defs += `<g id="l${level}">${`<use href="#l${level - 1}"/>`.repeat(10)}</g>`;
		drop(new File([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><defs>${defs}</defs><use href="#l9"/></svg>`], 'bomb.svg'));
		await vi.waitFor(() => expect(statusText()).toBe(en.svgErrorTooComplex));
		// Clear the status first, so the same message showing again is a fresh result.
		drop(new File([''], 'empty.svg'));
		await vi.waitFor(() => expect(statusText()).toBe(en.svgErrorEmpty));
		drop(new File([`<svg xmlns="http://www.w3.org/2000/svg">${'<g>'.repeat(70)}${'</g>'.repeat(70)}</svg>`], 'deep.svg'));
		await vi.waitFor(() => expect(statusText()).toBe(en.svgErrorTooComplex));
		expect(imported(editor)).toHaveLength(0);
	});

	it('says a drop or paste arrived while an import is still running', async () => {
		const editor = await renderStudio();
		const stage = host.querySelector<HTMLElement>('.cf-studio__main')!;
		stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer([new File([ICON], 'first.svg')]) }));
		const second = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer([new File([ICON], 'second.svg')]) });
		stage.dispatchEvent(second);
		expect(second.defaultPrevented).toBe(true);
		flushSync();
		expect(statusText()).toBe(en.svgImportBusy);
		await vi.waitFor(() => expect(statusText()).toBe('Imported first.'));
		expect(imported(editor).map((node) => node.name)).toEqual(['first']);
	});

	it('leaves a drop on the open text editor to the text editor', async () => {
		const document = twoScenes();
		document.scenes[0]!.layers[0]!.children.push({
			id: 't',
			type: 'text',
			name: 'Headline',
			visible: true,
			locked: false,
			transform: { x: 4, y: 4, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			opacity: 1,
			width: 40,
			autoHeight: true,
			text: 'Hello',
			runs: [],
			paragraph: { align: 'left', lineHeight: 1.2 },
			base: { fontFamily: 'sans-serif', fontSize: 8, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
		});
		const editor = await renderStudio(undefined, document);
		editor.interaction!.setSelection(['t']);
		flushSync();
		expect(editor.beginTextEdit()).toBe(true);
		flushSync();
		const box = host.querySelector<HTMLElement>('[data-cf-text-editor]')!;
		expect(box.closest('.cf-studio__main')).not.toBeNull();
		const history = editor.store.history().length;
		const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer([ICON]) });
		box.dispatchEvent(drop);
		flushSync();
		await editor.whenIdle();
		// The text editor took it (as text); no svg node, and the edit session is still open.
		expect(drop.defaultPrevented).toBe(true);
		expect(imported(editor)).toHaveLength(0);
		expect(editor.getState().textEditing).toBe('t');
		expect(statusText()).not.toContain('Imported');
		expect(editor.store.history().length).toBeLessThanOrEqual(history + 1);
	});

	it('imports pasted markup, says why bad markup fails, and leaves pastes in text fields alone', async () => {
		const editor = await renderStudio();
		const target = button(en.undo);
		const paste = (text: string, on: EventTarget = target): ClipboardEvent => {
			const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer([text]) });
			on.dispatchEvent(event);
			return event;
		};
		expect(paste(`<?xml version="1.0"?>\n<!-- logo -->\n${ICON}`).defaultPrevented).toBe(true);
		await vi.waitFor(() => expect(imported(editor)).toHaveLength(1));

		paste('<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>');
		await vi.waitFor(() => expect(statusText()).toBe(en.svgErrorMalformed));
		paste('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="4" height="4"/></svg>');
		await vi.waitFor(() => expect(statusText()).toBe('Imported SVG. Unsafe or unsupported content was removed.'));
		expect(imported(editor)).toHaveLength(2);

		// Plain text is not SVG: the paste stays with the page.
		expect(paste('hello').defaultPrevented).toBe(false);
		// A pasted file that is not an SVG is reported, as a dropped one is.
		const png = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer([new File(['x'], 'photo.png', { type: 'image/png' })]) });
		target.dispatchEvent(png);
		expect(png.defaultPrevented).toBe(true);
		await vi.waitFor(() => expect(statusText()).toBe(en.svgErrorNotSvg));
		const field = host.querySelector<HTMLInputElement>('.cf-strip input, input[type="range"]')!;
		expect(paste(ICON, field).defaultPrevented).toBe(false);
		expect(imported(editor)).toHaveLength(2);
	});

	it('reports an import with no layer to take it, in the shipped translation', async () => {
		const editor = await renderStudio(ja);
		editor.store.transact('lock', (draft) => {
			draft.scenes[0]!.layers[0]!.locked = true;
		});
		button(ja.importSvg);
		const input = host.querySelector<HTMLInputElement>('input[data-cf-svg-input]')!;
		input.files = transfer([new File([ICON], 'badge.svg', { type: 'image/svg+xml' })]).files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => expect(statusText()).toBe(ja.svgErrorNoLayer));
	});
});

describe('<Studio> SVG colours', () => {
	// With panels the group is in the Inspector, without them in the header: the same component.
	it.each([
		['in the Inspector', true],
		['in the header (panels off)', false]
	])('%s: shows one labelled colour field per colour of the selected SVG; changes coalesce per field; Reset removes them', async (_where, panels) => {
		const editor = await renderStudio(undefined, twoScenes(), panels);
		expect(host.querySelector('[data-cf-panel]') === null).toBe(!panels);
		expect(host.querySelector('[data-cf-svg-colors]')).toBeNull();
		const { nodeId } = await editor.importSvg(ICON);
		flushSync();
		const group = host.querySelector<HTMLElement>('[data-cf-svg-colors]')!;
		expect(group.getAttribute('role')).toBe('group');
		expect(group.getAttribute('aria-label')).toBe(en.svgColors);
		await vi.waitFor(() => expect(group.querySelectorAll('input[type="color"]')).toHaveLength(2));
		const [red, blue] = [...group.querySelectorAll<HTMLInputElement>('input[type="color"]')];
		expect([red!.getAttribute('aria-label'), blue!.getAttribute('aria-label')]).toEqual(['Colour 1 (#ff0000)', 'Colour 2 (#0000ff)']);
		expect([red!.value, blue!.value]).toEqual(['#ff0000', '#0000ff']);
		const reset = button(en.resetSvgColors);
		expect(reset.disabled).toBe(true);

		const history = editor.store.history().length;
		const pick = (input: HTMLInputElement, value: string): void => {
			input.value = value;
			input.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
		};
		pick(red!, '#00ff00');
		pick(red!, '#00aa00');
		pick(blue!, '#ffff00');
		const node = (): SvgNode => findNode(editor.store.get(), nodeId)!.node as SvgNode;
		expect(node().recolor).toEqual({ '#0000ff': '#ffff00', '#ff0000': '#00aa00' });
		// One entry per field (the drag on red coalesced), not one per input event.
		expect(editor.store.history().length).toBe(history + 2);
		expect(red!.value).toBe('#00aa00');
		// Back to the original colour removes that entry.
		pick(blue!, '#0000ff');
		expect(node().recolor).toEqual({ '#ff0000': '#00aa00' });

		expect(reset.disabled).toBe(false);
		reset.focus();
		reset.click();
		flushSync();
		expect('recolor' in node()).toBe(false);
		await vi.waitFor(() => expect(red!.value).toBe('#ff0000'));
		// Reset disabled itself: focus moved to the stage, not the page body.
		await vi.waitFor(() => expect(document.activeElement).toBe(editor.overlay));

		editor.interaction!.setSelection([]);
		flushSync();
		expect(host.querySelector('[data-cf-svg-colors]')).toBeNull();
	});

	it('importSvg inserts into the selected node layer rather than always picking the top layer', async () => {
		const base = twoScenes();
		const r1 = { ...base.scenes[0]!.layers[0]!.children[0]!, id: 'r1' };
		base.scenes[0]!.layers = [
			{ id: 'l1', name: 'Bottom', visible: true, locked: false, opacity: 1, children: [r1] },
			{ id: 'l2', name: 'Top', visible: true, locked: false, opacity: 1, children: [] }
		];
		const editor = await renderStudio(undefined, base);
		editor.interaction!.setSelection(['r1']);
		const { nodeId } = await editor.importSvg(ICON);
		expect(editor.store.get().scenes[0]!.layers[0]!.children.some((n) => n.id === nodeId)).toBe(true);
		expect(editor.store.get().scenes[0]!.layers[1]!.children).toHaveLength(0);
	});
});
