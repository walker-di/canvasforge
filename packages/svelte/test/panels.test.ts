import { createEditor, findNode, parseDocument, type CFDocument, type Editor, type GroupNode, type Node, type ShapeNode } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { en, ja, ptBR, type MessageOverrides } from '../src/index.js';
import Harness from './Harness.svelte';
import LocaleHarness from './LocaleHarness.svelte';
import PanelsHarness from './PanelsHarness.svelte';
import { cropScenes, editingScenes, manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-208: the Elements, Layers and Inspector panels inside <Studio> (real DOM, real editor).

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

async function renderStudio(document: CFDocument = editingScenes(), extra: Record<string, unknown> = {}): Promise<Editor> {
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
			options: { resolution: 1, scheduler: manualScheduler() },
			...extra
		}
	});
	await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
	flushSync();
	return box.editor!;
}

const node = (editor: Editor, id: string): Node => findNode(editor.getState().document, id)!.node;
const labels = (editor: Editor): string[] => editor.store.history().map((entry) => entry.label);
const rows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-cf-layers-tree] [role="treeitem"]')];
const row = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-cf-row="${id}"]`)!;
const field = (label: string): HTMLInputElement => page.getByLabelText(label, { exact: true }).element() as HTMLInputElement;

async function commit(input: HTMLInputElement, value: string): Promise<void> {
	await userEvent.fill(input, value);
	await userEvent.keyboard('{Enter}');
	flushSync();
}

describe('Elements panel', () => {
	it('inserts each element as one selected undo step', async () => {
		const editor = await renderStudio();
		for (const kind of ['Rectangle', 'Ellipse', 'Polygon', 'Star', 'Line', 'Arrow'] as const) {
			const before = editor.store.history().length;
			await userEvent.click(page.getByRole('button', { name: `Insert ${kind}` }));
			expect(editor.store.history()).toHaveLength(before + 1);
			const [id] = editor.getState().selection;
			expect(id).toBeDefined();
			const inserted = node(editor, id!);
			expect(inserted.type === 'path' ? ['Line', 'Arrow'] : ['Rectangle', 'Ellipse', 'Polygon', 'Star']).toContain(kind);
			// On top of the layer.
			expect(editor.getState().document.scenes[0]!.layers[0]!.children.at(-1)!.id).toBe(id);
		}
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe('Inserted Arrow.'));
		const last = editor.getState().selection[0];
		editor.undo();
		expect(findNode(editor.getState().document, last!)).toBeUndefined();
		// The status no longer describes the document: it is cleared, not left stale.
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe(''));
	});

	it('a new text starts inline editing, and the buttons work from the keyboard', async () => {
		const editor = await renderStudio();
		const button = page.getByRole('button', { name: 'Insert Text' }).element() as HTMLButtonElement;
		button.focus();
		await userEvent.keyboard('{Enter}');
		const id = editor.getState().selection[0]!;
		expect(node(editor, id)).toMatchObject({ type: 'text', text: 'Text' });
		await vi.waitFor(() => expect(editor.getState().textEditing).toBe(id));
		editor.endTextEdit();
	});

	it('inserts an image file (one step, asset stored) and reports unsupported files', async () => {
		const editor = await renderStudio();
		const canvas = document.createElement('canvas');
		canvas.width = 8;
		canvas.height = 4;
		canvas.getContext('2d')!.fillRect(0, 0, 8, 4);
		const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), 'image/png'));
		const input = host.querySelector<HTMLInputElement>('[data-cf-image-input]')!;
		const pick = (file: File): void => {
			const transfer = new DataTransfer();
			transfer.items.add(file);
			input.files = transfer.files;
			input.dispatchEvent(new Event('change', { bubbles: true }));
		};
		pick(new File([blob], 'dot.png', { type: 'image/png' }));
		await vi.waitFor(() => expect(editor.getState().selection.length).toBe(1));
		const image = node(editor, editor.getState().selection[0]!);
		expect(image).toMatchObject({ type: 'image', width: 8, height: 4, name: 'dot' });
		expect(labels(editor)).toEqual(['add-image']);
		expect(editor.getState().document.assets[(image as { assetId: string }).assetId]).toMatchObject({ kind: 'image', width: 8, height: 4 });
		pick(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe(en.imageErrorUnsupported));
		expect(labels(editor)).toEqual(['add-image']);
	});

	it('imports an SVG file through the CF-206 import (one step, selected)', async () => {
		const editor = await renderStudio();
		const input = host.querySelector<HTMLInputElement>('[data-cf-elements-svg-input]')!;
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8"><rect width="16" height="8" fill="#ff0000"/></svg>';
		const transfer = new DataTransfer();
		transfer.items.add(new File([svg], 'badge.svg', { type: 'image/svg+xml' }));
		input.files = transfer.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => expect(editor.getState().selection).toHaveLength(1), { timeout: 5000 });
		expect(node(editor, editor.getState().selection[0]!).type).toBe('svg');
		expect(editor.store.history()).toHaveLength(1);
	});

	it('is disabled while playing', async () => {
		const editor = await renderStudio();
		editor.play();
		flushSync();
		await expect.element(page.getByRole('button', { name: 'Insert Star' })).toBeDisabled();
		editor.pause();
	});
});

describe('Layers panel', () => {
	it('is an ARIA tree listed front to back with one tab stop', async () => {
		await renderStudio();
		const tree = page.getByRole('tree', { name: 'Layers' }).element();
		expect(tree.getAttribute('aria-multiselectable')).toBe('true');
		expect(rows().map((item) => item.dataset.cfRow)).toEqual(['edit-layer', 'g', 'c2', 'c1', 'e', 'b', 'a']);
		expect(rows().map((item) => item.getAttribute('aria-level'))).toEqual(['1', '2', '3', '3', '2', '2', '2']);
		expect(row('a').getAttribute('aria-label')).toBe('Box A, rectangle');
		expect(row('g').getAttribute('aria-label')).toBe('Pair, group');
		expect(row('g').getAttribute('aria-expanded')).toBe('true');
		expect(row('b')).toMatchObject({ ariaPosInSet: '3', ariaSetSize: '4' });
		expect(rows().filter((item) => item.tabIndex === 0)).toHaveLength(1);
	});

	it('syncs the selection both ways and scrolls/expands to the stage selection', async () => {
		const editor = await renderStudio();
		await userEvent.click(row('b'));
		expect(editor.getState().selection).toEqual(['b']);
		await userEvent.click(row('a'), { modifiers: ['Shift'] });
		expect(editor.getState().selection).toEqual(['b', 'a']);
		expect(row('a').getAttribute('aria-selected')).toBe('true');
		// Collapse the group, then select inside it from the stage: it opens.
		row('g').focus();
		await userEvent.keyboard('{ArrowLeft}');
		expect(row('g').getAttribute('aria-expanded')).toBe('false');
		expect(row('c1')).toBeNull();
		editor.select(['c1']);
		flushSync();
		await vi.waitFor(() => expect(row('c1')?.getAttribute('aria-selected')).toBe('true'));
		expect(row('b').getAttribute('aria-selected')).toBe('false');
	});

	it('moves focus with the arrow keys, Home and End', async () => {
		await renderStudio();
		row('edit-layer').focus();
		await userEvent.keyboard('{ArrowDown}');
		expect(document.activeElement).toBe(row('g'));
		await userEvent.keyboard('{ArrowRight}');
		expect(document.activeElement).toBe(row('c2'));
		await userEvent.keyboard('{ArrowLeft}');
		expect(document.activeElement).toBe(row('g'));
		await userEvent.keyboard('{End}');
		expect(document.activeElement).toBe(row('a'));
		expect(row('a').tabIndex).toBe(0);
		await userEvent.keyboard('{Home}');
		expect(document.activeElement).toBe(row('edit-layer'));
	});

	it('toggles visibility and lock as one undo step each, for nodes and layers', async () => {
		const editor = await renderStudio();
		await userEvent.click(page.getByRole('button', { name: 'Visible: Box A' }));
		expect(node(editor, 'a').visible).toBe(false);
		expect(row('a').getAttribute('aria-label')).toBe('Box A, rectangle, hidden');
		await userEvent.click(page.getByRole('button', { name: 'Locked: Box B' }));
		expect(node(editor, 'b').locked).toBe(true);
		await userEvent.click(page.getByRole('button', { name: 'Locked: Content' }));
		expect(editor.getState().document.scenes[0]!.layers[0]!.locked).toBe(true);
		expect(editor.store.history()).toHaveLength(3);
		editor.undo();
		expect(editor.getState().document.scenes[0]!.layers[0]!.locked).toBe(false);
	});

	it('renames with F2: Enter commits, Escape cancels, empty goes back to the type name', async () => {
		const editor = await renderStudio();
		row('a').focus();
		await userEvent.keyboard('{F2}');
		const input = page.getByLabelText('Name of Box A').element() as HTMLInputElement;
		await userEvent.fill(input, 'Hero');
		await userEvent.keyboard('{Enter}');
		expect(node(editor, 'a').name).toBe('Hero');
		expect(document.activeElement).toBe(row('a'));
		await userEvent.keyboard('{F2}');
		await userEvent.fill(page.getByLabelText('Name of Hero').element() as HTMLInputElement, 'Nope');
		await userEvent.keyboard('{Escape}');
		expect(node(editor, 'a').name).toBe('Hero');
		await userEvent.keyboard('{F2}');
		await userEvent.fill(page.getByLabelText('Name of Hero').element() as HTMLInputElement, '');
		await userEvent.keyboard('{Enter}');
		expect(node(editor, 'a').name).toBeUndefined();
		expect(row('a').getAttribute('aria-label')).toBe('Rectangle, rectangle');
		expect(labels(editor)).toEqual(['rename', 'rename']);
	});

	it('reorders with Alt+arrows, into and out of groups, one step each', async () => {
		const editor = await renderStudio();
		const order = (): string[] => editor.getState().document.scenes[0]!.layers[0]!.children.map((item) => item.id);
		row('a').focus();
		await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
		expect(order()).toEqual(['b', 'a', 'e', 'g']);
		expect(document.activeElement).toBe(row('a'));
		row('e').focus();
		await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
		expect((node(editor, 'g') as GroupNode).children.map((item) => item.id)).toEqual(['e', 'c1', 'c2']);
		await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
		expect(order()).toEqual(['b', 'a', 'g', 'e']);
		expect(labels(editor)).toEqual(['move-node', 'move-node', 'move-node']);
		expect(editor.getState().selection).toEqual([]);
	});

	it('reorders by drag and drop (in front of, behind, inside)', async () => {
		const editor = await renderStudio();
		const drag = (from: string, to: string, at: number): void => {
			const transfer = new DataTransfer();
			const target = row(to);
			const box = target.getBoundingClientRect();
			const clientY = box.top + box.height * at;
			row(from).dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
			target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY }));
			target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY }));
			row(from)?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
			flushSync();
		};
		const order = (): string[] => editor.getState().document.scenes[0]!.layers[0]!.children.map((item) => item.id);
		drag('a', 'e', 0.1);
		expect(order()).toEqual(['b', 'e', 'a', 'g']);
		drag('a', 'b', 0.9);
		expect(order()).toEqual(['a', 'b', 'e', 'g']);
		drag('b', 'g', 0.5);
		expect((node(editor, 'g') as GroupNode).children.map((item) => item.id)).toEqual(['c1', 'c2', 'b']);
		drag('c1', 'a', 0.1);
		expect(order()).toEqual(['a', 'c1', 'e', 'g']);
		expect(labels(editor)).toEqual(['move-node', 'move-node', 'move-node', 'move-node']);
	});

	it('deletes with Delete and groups/ungroups the selection from the toolbar', async () => {
		const editor = await renderStudio();
		row('e').focus();
		await userEvent.keyboard('{Delete}');
		expect(findNode(editor.getState().document, 'e')).toBeUndefined();
		editor.select(['a', 'b']);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Group selection', exact: true }));
		const [group] = editor.getState().selection;
		expect(node(editor, group!).type).toBe('group');
		await userEvent.click(page.getByRole('button', { name: 'Ungroup selection', exact: true }));
		expect([...editor.getState().selection].sort()).toEqual(['a', 'b']);
		expect(labels(editor)).toEqual(['remove-nodes', 'group-nodes', 'ungroup']);
	});

	it('shows guide layers and masks distinctly', async () => {
		const document = editingScenes();
		const scene = document.scenes[0]!;
		(scene.layers[0]!.children[0] as ShapeNode).mask = { nodeId: 'e', inverse: true };
		scene.layers.unshift({ id: 'guide-layer', name: 'Guides', visible: true, locked: false, opacity: 1, role: 'guide', children: [] });
		await renderStudio(document);
		expect(row('guide-layer').getAttribute('aria-label')).toBe('Guides, guide layer');
		expect(row('guide-layer').classList.contains('cf-layers__row--guide')).toBe(true);
		expect(row('a').getAttribute('aria-label')).toBe('Box A, rectangle, masked outside Ellipse');
		expect(row('e').getAttribute('aria-label')).toBe('Ellipse, ellipse, mask of 1');
	});
});

describe('Inspector', () => {
	it('shows scene and document fields with nothing selected', async () => {
		const editor = await renderStudio();
		const inspector = host.querySelector('[data-cf-inspector]')!;
		expect([...inspector.querySelectorAll('[data-cf-section]')].map((item) => item.getAttribute('data-cf-section'))).toEqual(['scene', 'camera', 'document']);
		await commit(field('Duration (ms)'), '2500');
		expect(editor.getState().document.scenes[0]!.durationMs).toBe(2500);
		const title = page.getByRole('textbox', { name: 'Title', exact: true }).element() as HTMLInputElement;
		await userEvent.fill(title, 'Panels');
		await userEvent.keyboard('{Enter}');
		expect(editor.getState().document.title).toBe('Panels');
		await userEvent.selectOptions(page.getByLabelText('Frame rate (fps)'), '60');
		expect(editor.getState().document.fps).toBe(60);
		// Out of range: clamped to the schema's bounds.
		const width = [...inspector.querySelectorAll<HTMLInputElement>('[data-cf-section="document"] [data-cf-number]')][0]!;
		await commit(width, '999999');
		expect(editor.getState().document.width).toBe(8192);
		await userEvent.selectOptions(page.getByLabelText('Transition in'), 'crossfade');
		expect(editor.getState().document.scenes[0]!.transitionIn).toEqual({ kind: 'crossfade', durationMs: 500 });
		// Quick document edits coalesce (label `update-document`, target `document`).
		expect(labels(editor)).toEqual(['update-scene', 'update-document', 'update-scene']);
	});

	it('number fields: Enter and blur commit, Escape reverts, arrows step, invalid text is never written', async () => {
		const editor = await renderStudio();
		editor.select(['a']);
		flushSync();
		const x = field('X');
		expect(x.value).toBe('40');
		await commit(x, '55');
		expect(node(editor, 'a').transform.x).toBe(55);
		await userEvent.fill(x, '70');
		await userEvent.keyboard('{Escape}');
		expect(x.value).toBe('55');
		expect(node(editor, 'a').transform.x).toBe(55);
		await userEvent.keyboard('{ArrowUp}');
		expect(node(editor, 'a').transform.x).toBe(56);
		await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
		expect(node(editor, 'a').transform.x).toBe(46);
		await commit(x, 'abc');
		expect(x.getAttribute('aria-invalid')).toBe('true');
		expect(x.getAttribute('aria-errormessage')).toBeTruthy();
		expect(node(editor, 'a').transform.x).toBe(46);
		await userEvent.keyboard('{Escape}');
		expect(x.hasAttribute('aria-invalid')).toBe(false);
		await commit(field('Opacity (%)'), '500');
		expect(node(editor, 'a').opacity).toBe(1);
		await userEvent.fill(field('Y'), '12');
		(page.getByLabelText('Width', { exact: true }).element() as HTMLElement).focus();
		flushSync();
		expect(node(editor, 'a').transform.y).toBe(12);
	});

	it('a multi-selection shows mixed values and edits all in ONE transaction', async () => {
		const editor = await renderStudio();
		editor.select(['a', 'b']);
		flushSync();
		expect(page.getByText('2 elements').elements().length).toBeGreaterThan(0);
		const x = field('X');
		expect(x.value).toBe('');
		expect(x.placeholder).toBe('Mixed');
		await commit(x, '10');
		expect(node(editor, 'a').transform.x).toBe(10);
		expect(node(editor, 'b').transform.x).toBe(10);
		expect(editor.store.history()).toHaveLength(1);
		await userEvent.selectOptions(page.getByLabelText('Blend mode'), 'multiply');
		expect([node(editor, 'a').blendMode, node(editor, 'b').blendMode]).toEqual(['multiply', 'multiply']);
		expect(editor.store.history()).toHaveLength(2);
		editor.undo();
		editor.undo();
		expect(node(editor, 'b').transform.x).toBe(200);
	});

	it('a keyframed field sets a keyframe at the playhead', async () => {
		const document = editingScenes();
		const a = document.scenes[0]!.layers[0]!.children[0]!;
		a.transform.x = { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100 }] };
		const editor = await renderStudio(document);
		editor.seek(500);
		editor.select(['a']);
		flushSync();
		const x = page.getByLabelText('X (animated)').element() as HTMLInputElement;
		expect(x.value).toBe('50');
		expect(x.getAttribute('aria-describedby')).toBeTruthy();
		await commit(x, '80');
		expect(node(editor, 'a').transform.x).toEqual({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 80 }, { atMs: 1000, value: 100 }] });
	});

	it('edits fill (solid, alpha, gradient stops) and stroke', async () => {
		const editor = await renderStudio();
		editor.select(['a']);
		flushSync();
		await commit(field('Fill opacity (%)'), '50');
		expect((node(editor, 'a') as ShapeNode).fill).toBe('#ef444480');
		await userEvent.selectOptions(page.getByLabelText('Fill type'), 'linear');
		expect((node(editor, 'a') as ShapeNode).fill).toMatchObject({ type: 'linear', angle: 90 });
		await commit(field('Stop 2 position (%)'), '75');
		expect(((node(editor, 'a') as ShapeNode).fill as { stops: { offset: number }[] }).stops[1]!.offset).toBe(0.75);
		await commit(field('Gradient angle (°)'), '45');
		expect((node(editor, 'a') as ShapeNode).fill).toMatchObject({ angle: 45 });
		// Different gradients over a selection: read-only.
		editor.commands.setNodesProps([{ id: 'b', patch: { fill: { type: 'radial', stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] } } }]);
		editor.select(['a', 'b']);
		flushSync();
		await userEvent.selectOptions(page.getByLabelText('Fill type (mixed)'), 'linear');
		expect(page.getByText(en.gradientMixed).elements()).toHaveLength(1);
		editor.select(['e']);
		flushSync();
		await userEvent.click(page.getByLabelText('Stroke enabled'));
		expect((node(editor, 'e') as ShapeNode).stroke).toEqual({ color: '#000000', width: 1 });
		await commit(field('Stroke width'), '4');
		const dash = page.getByLabelText('Dash pattern').element() as HTMLInputElement;
		await userEvent.fill(dash, '8 x');
		await userEvent.keyboard('{Enter}');
		expect(dash.getAttribute('aria-invalid')).toBe('true');
		await userEvent.fill(dash, '8 4');
		await userEvent.keyboard('{Enter}');
		expect((node(editor, 'e') as ShapeNode).stroke).toEqual({ color: '#000000', width: 4, dash: [8, 4] });
	});

	// The filtered element is hidden, so the renderer does no filter work the assertions do not need
	// (each blur or shadow change would otherwise re-render it on SwiftShader).
	function hiddenA(): CFDocument {
		const document = editingScenes();
		document.scenes[0]!.layers[0]!.children[0]!.visible = false;
		return document;
	}

	it('adds filters and edits their parameters within range', async () => {
		const editor = await renderStudio(hiddenA());
		editor.select(['a']);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Add filter' }));
		await commit(field('Blur radius'), '5000');
		expect(node(editor, 'a').filters).toEqual([{ type: 'blur', strength: 1000 }]);
		await userEvent.selectOptions(page.getByLabelText('New filter type'), 'drop_shadow');
		await userEvent.click(page.getByRole('button', { name: 'Add filter' }));
		await commit(field('Shadow opacity (%)'), '25');
		expect(node(editor, 'a').filters![1]).toMatchObject({ type: 'drop_shadow', alpha: 0.25 });
		await userEvent.selectOptions(page.getByLabelText('New filter type'), 'chroma_key');
		await userEvent.click(page.getByRole('button', { name: 'Add filter' }));
		await commit(field('Similarity'), '0.9');
		expect(node(editor, 'a').filters![2]).toMatchObject({ type: 'chroma_key', similarity: 0.9 });
		expect(labels(editor)).toEqual(['add-filter', 'update-filter', 'add-filter', 'update-filter', 'add-filter', 'update-filter']);
		expect(parseDocument(editor.getState().document).ok).toBe(true);
		editor.select(['a', 'b']);
		flushSync();
		expect(page.getByText(en.filtersOneOnly).elements()).toHaveLength(1);
	});

	it('reorders and removes filters; removing the last keeps focus in the Inspector', async () => {
		const document = hiddenA();
		document.scenes[0]!.layers[0]!.children[0]!.filters = [{ type: 'blur', strength: 2 }, { type: 'drop_shadow', color: '#000000', blur: 4, offsetX: 4, offsetY: 4, alpha: 0.5 }];
		const editor = await renderStudio(document);
		editor.select(['a']);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Move Filter 2: Drop shadow earlier' }));
		expect(node(editor, 'a').filters!.map((filter) => filter.type)).toEqual(['drop_shadow', 'blur']);
		await userEvent.click(page.getByRole('button', { name: 'Remove Filter 1: Drop shadow' }));
		expect(node(editor, 'a').filters!.map((filter) => filter.type)).toEqual(['blur']);
		// The only filter's Remove button disappears with it: focus goes to the new-filter type, not the body.
		(page.getByRole('button', { name: 'Remove Filter 1: Blur' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		expect(node(editor, 'a').filters ?? []).toEqual([]);
		await vi.waitFor(() => expect(window.document.activeElement).toBe(page.getByLabelText('New filter type').element()));
		expect(labels(editor)).toEqual(['set-filters', 'remove-filter', 'remove-filter']);
	});

	it('masks with the top shape, toggles inverse and removes the mask', async () => {
		const editor = await renderStudio();
		editor.select(['a', 'e']);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Mask with top shape' }));
		expect(node(editor, 'a').mask).toEqual({ nodeId: 'e' });
		editor.select(['a']);
		flushSync();
		expect(page.getByText('Masked by Ellipse.').elements()).toHaveLength(1);
		await userEvent.click(page.getByLabelText('Show outside the mask'));
		expect(node(editor, 'a').mask).toEqual({ nodeId: 'e', inverse: true });
		await userEvent.click(page.getByRole('button', { name: 'Remove mask' }));
		expect(node(editor, 'a').mask).toBeUndefined();
	});

	it('text fields use the text styling, and keep an editing session open', async () => {
		const editor = await renderStudio();
		const id = editor.insertElement('text', { defaults: { text: 'Hello' } });
		flushSync();
		await commit(field('Font size'), '40');
		expect((node(editor, id) as { base: { fontSize: number } }).base.fontSize).toBe(40);
		await userEvent.selectOptions(page.getByLabelText('Alignment'), 'left');
		expect((node(editor, id) as { paragraph: { align: string } }).paragraph.align).toBe('left');
		editor.beginTextEdit(id);
		flushSync();
		await commit(field('Font size'), '30');
		expect(editor.getState().textEditing).toBe(id);
		editor.endTextEdit();
	});

	it('locked elements: fields are read-only except name, shown and lock', async () => {
		const editor = await renderStudio();
		editor.commands.setNodesProps([{ id: 'a', patch: { locked: true } }]);
		editor.select(['a']);
		flushSync();
		expect(page.getByText(en.lockedNote).elements()).toHaveLength(1);
		expect(field('X').disabled).toBe(true);
		await userEvent.click(page.getByLabelText('Lock editing'));
		expect(node(editor, 'a').locked).toBe(false);
		await vi.waitFor(() => expect(field('X').disabled).toBe(false));
	});
});

describe('panels: locale and labels', () => {
	it('switches locale at runtime', async () => {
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
		flushSync();
		setMessages(ja);
		flushSync();
		await expect.element(page.getByRole('tree', { name: 'レイヤー' })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: '長方形を挿入' })).toBeInTheDocument();
		expect(page.getByRole('heading', { name: 'インスペクター' }).elements()).toHaveLength(1);
		setMessages(ptBR);
		flushSync();
		await expect.element(page.getByRole('tree', { name: 'Camadas' })).toBeInTheDocument();
		box.editor!.select(['a']);
		flushSync();
		await expect.element(page.getByLabelText('Opacidade (%)', { exact: true })).toBeInTheDocument();
	});

	it('every panel control has a label', async () => {
		const editor = await renderStudio();
		const unlabelled = (): string[] => {
			const out: string[] = [];
			for (const panel of host.querySelectorAll('[data-cf-panel]')) {
				for (const control of panel.querySelectorAll<HTMLElement>('button, input, select, textarea, [role="treeitem"]')) {
					if (control.getAttribute('aria-hidden') === 'true') continue;
					const name =
						control.getAttribute('aria-label') ||
						(control.getAttribute('aria-labelledby') ?? '')
							.split(' ')
							.map((id) => document.getElementById(id)?.textContent ?? '')
							.join('') ||
						((control as HTMLInputElement).labels?.[0]?.textContent ?? '') ||
						control.closest('label')?.textContent ||
						(control.tagName === 'BUTTON' ? control.textContent : '');
					if (!name || name.trim() === '') out.push(control.outerHTML.slice(0, 120));
				}
			}
			return out;
		};
		expect(unlabelled()).toEqual([]);
		for (const selection of [['a'], ['a', 'b'], ['g'], ['e']]) {
			editor.select(selection);
			flushSync();
			expect(unlabelled(), selection.join()).toEqual([]);
		}
		editor.insertElement('text');
		flushSync();
		expect(unlabelled()).toEqual([]);
	});
});

// Review follow-ups (CF-208): each test below fails without its fix.
describe('Inspector: mixed values, drafts and errors', () => {
	it('arrow keys on a mixed field change nothing (no absolute value for every element)', async () => {
		const editor = await renderStudio();
		editor.select(['a', 'b']);
		flushSync();
		const x = field('X');
		expect(x.placeholder).toBe('Mixed');
		x.focus();
		await userEvent.keyboard('{ArrowUp}');
		await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
		expect([node(editor, 'a').transform.x, node(editor, 'b').transform.x]).toEqual([40, 200]);
		expect(editor.store.history()).toHaveLength(0);
		// A typed value is still a base for the arrows.
		await userEvent.fill(x, '10');
		await userEvent.keyboard('{ArrowUp}');
		expect([node(editor, 'a').transform.x, node(editor, 'b').transform.x]).toEqual([11, 11]);
	});

	it('another selection drops drafts and invalid entries of number and dash fields', async () => {
		const document = editingScenes();
		for (const item of document.scenes[0]!.layers[0]!.children.slice(0, 2)) (item as ShapeNode).stroke = { color: '#000000', width: 1 };
		const editor = await renderStudio(document);
		editor.select(['a']);
		flushSync();
		await commit(field('X'), 'abc');
		expect(field('X').getAttribute('aria-invalid')).toBe('true');
		const dash = page.getByRole('textbox', { name: 'Dash pattern', exact: true }).element() as HTMLInputElement;
		await userEvent.fill(dash, 'foo');
		await userEvent.keyboard('{Enter}');
		expect(dash.getAttribute('aria-invalid')).toBe('true');
		editor.select(['b']);
		flushSync();
		expect(field('X').value).toBe('200');
		expect(field('X').hasAttribute('aria-invalid')).toBe(false);
		const nextDash = page.getByRole('textbox', { name: 'Dash pattern', exact: true }).element() as HTMLInputElement;
		expect(nextDash.value).toBe('');
		expect(nextDash.hasAttribute('aria-invalid')).toBe(false);
		expect(host.querySelector('.cf-field__error, .cf-inspector__error')).toBeNull();
	});

	it('error and hint text are linked, never part of the field name', async () => {
		const document = editingScenes();
		const a = document.scenes[0]!.layers[0]!.children[0] as ShapeNode;
		a.stroke = { color: '#000000', width: 1 };
		a.visible = false;
		a.filters = [{ type: 'color_matrix', matrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0] }];
		const editor = await renderStudio(document);
		editor.select(['a']);
		flushSync();
		const errorOf = (control: HTMLElement): string => window.document.getElementById(control.getAttribute('aria-errormessage') ?? '')?.textContent ?? '';
		await commit(field('X'), 'abc');
		// Still named exactly "X" while invalid; the error is its error message.
		const x = page.getByRole('textbox', { name: 'X', exact: true }).element() as HTMLInputElement;
		expect(x.getAttribute('aria-invalid')).toBe('true');
		expect(errorOf(x)).toBe('X: enter a number.');
		const dash = page.getByRole('textbox', { name: 'Dash pattern', exact: true }).element() as HTMLInputElement;
		expect(window.document.getElementById(dash.getAttribute('aria-describedby')!)!.textContent).toBe(en.dashHint);
		await userEvent.fill(dash, '8 x');
		await userEvent.keyboard('{Enter}');
		expect(errorOf(dash)).toBe('Dash pattern: enter lengths in px separated by spaces, or leave it empty.');
		const matrix = page.getByRole('textbox', { name: 'Matrix (20 numbers)', exact: true }).element() as HTMLTextAreaElement;
		await userEvent.fill(matrix, '1 2 3');
		matrix.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect(matrix.getAttribute('aria-invalid')).toBe('true');
		expect(errorOf(matrix)).toBe('Matrix (20 numbers): enter exactly 20 numbers separated by spaces.');
		expect(editor.store.history()).toHaveLength(0);
	});
});

describe('Inspector: sections and fields', () => {
	it('edits shape, image and SVG fields, and every edit leaves a document core parse accepts', async () => {
		const document = cropScenes();
		const layer = document.scenes[0]!.layers[0]!;
		layer.children.push(
			{ id: 'st', type: 'shape', shape: 'star', visible: true, locked: false, transform: { x: 300, y: 20, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, opacity: 1, width: 40, height: 40, fill: '#000000' },
			{ id: 'sv', type: 'svg', visible: false, locked: false, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, opacity: 1, assetId: 'wide', width: 20, height: 20, mode: 'vector' } as Node
		);
		const editor = await renderStudio(document);
		const valid = (): void => expect(parseDocument(editor.getState().document).ok).toBe(true);
		editor.select(['r']);
		flushSync();
		await commit(field('Corner radius'), '6');
		expect((node(editor, 'r') as ShapeNode).cornerRadius).toBe(6);
		editor.select(['st']);
		flushSync();
		await commit(field('Points'), '7.4');
		await commit(field('Inner radius ratio'), '0.3');
		expect(node(editor, 'st')).toMatchObject({ points: 7, innerRatio: 0.3 });
		valid();
		editor.select(['p']);
		flushSync();
		await userEvent.selectOptions(page.getByLabelText('Fit'), 'contain');
		await userEvent.click(page.getByLabelText('Tinted'));
		expect(node(editor, 'p')).toMatchObject({ fit: 'contain', tint: '#ffffff' });
		const tint = page.getByLabelText('Tint colour').element() as HTMLInputElement;
		for (const color of ['#ff0000', '#ee0000', '#dd0000']) {
			tint.value = color;
			tint.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
		}
		expect(node(editor, 'p')).toMatchObject({ tint: '#dd0000' });
		// Three picker input events, one undo step (label + target coalescing).
		expect(labels(editor).filter((label) => label === 'inspector-tint')).toHaveLength(2);
		valid();
		editor.select(['sv']);
		flushSync();
		await userEvent.selectOptions(page.getByLabelText('Render as'), 'texture');
		expect(node(editor, 'sv')).toMatchObject({ mode: 'texture' });
		valid();
	});

	it('Remove crop and Remove mask keep keyboard focus in the Inspector', async () => {
		const document = cropScenes();
		(document.scenes[0]!.layers[0]!.children[0] as { crop?: unknown }).crop = { x: 0, y: 0, w: 0.5, h: 1 };
		const editor = await renderStudio(document);
		editor.select(['p']);
		flushSync();
		(page.getByRole('button', { name: 'Remove crop' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		expect((node(editor, 'p') as { crop?: unknown }).crop).toBeUndefined();
		await vi.waitFor(() => expect(window.document.activeElement).toBe(page.getByRole('button', { name: 'Edit crop' }).element()));
		editor.commands.setNodesProps([{ id: 'p', patch: { mask: { nodeId: 'r' } } }]);
		editor.select(['p']);
		flushSync();
		(page.getByRole('button', { name: 'Remove mask' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		expect(node(editor, 'p').mask).toBeUndefined();
		await vi.waitFor(() => expect([window.document.body, null]).not.toContain(window.document.activeElement));
		expect(host.contains(window.document.activeElement)).toBe(true);
	});

	it('mask buttons follow the CF-205 rules (mask source selected, already masked)', async () => {
		const editor = await renderStudio();
		editor.select(['a', 'e']);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Mask with top shape' }));
		expect(node(editor, 'a').mask).toEqual({ nodeId: 'e' });
		// Already masked exactly so: nothing to do.
		editor.select(['a', 'e']);
		flushSync();
		await expect.element(page.getByRole('button', { name: 'Mask with top shape' })).toBeDisabled();
		// Only the mask source selected: Release applies to what it masks.
		editor.select(['e']);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Remove mask' }));
		expect(node(editor, 'a').mask).toBeUndefined();
	});

	it('scene transition: every kind, its direction, colour and easing, and the strip label (CF-301)', async () => {
		const document = editingScenes();
		document.scenes[0]!.transitionIn = { kind: 'wipe', direction: 'left', durationMs: 400 };
		const editor = await renderStudio(document);
		const transition = () => editor.getState().document.scenes[0]!.transitionIn;
		const easing = () => page.getByLabelText('Easing').element() as HTMLSelectElement;
		const stripLabel = () => page.getByRole('button', { name: /^Scene 1:/ }).element().getAttribute('aria-label');
		expect(easing().value).toBe('');
		expect(easing().selectedOptions[0]?.textContent).toBe('Default (Ease in and out)');
		expect([...easing().options].map((option) => option.value)).toEqual(['', 'linear', 'ease_in', 'ease_out', 'ease_in_out']);
		expect(stripLabel()).toMatch(/, Wipe \(From the left\)$/);

		await userEvent.selectOptions(easing(), 'ease_out');
		expect(transition()).toEqual({ kind: 'wipe', direction: 'left', durationMs: 400, easing: 'ease_out' });
		await userEvent.selectOptions(page.getByLabelText('Direction'), 'diagonal');
		expect(transition()).toEqual({ kind: 'wipe', direction: 'diagonal', durationMs: 400, easing: 'ease_out' });
		await expect.poll(stripLabel).toMatch(/, Wipe \(From the top-left corner\)$/);
		// The card shows the side as an arrow (the words would be clipped) and the full name as a tooltip.
		const meta = () => host.querySelector<HTMLElement>('.cf-strip__scene .cf-strip__meta')!;
		expect(meta().textContent).toMatch(/ · Wipe ↘$/);
		expect(meta().title).toMatch(/ · Wipe \(From the top-left corner\)$/);
		expect(meta().scrollWidth).toBeLessThanOrEqual(meta().clientWidth);
		await userEvent.selectOptions(page.getByLabelText('Direction'), 'right');
		await expect.poll(() => meta().textContent).toMatch(/ · Wipe ←$/);
		expect(meta().title).toMatch(/ · Wipe \(From the right\)$/);
		await userEvent.selectOptions(page.getByLabelText('Direction'), 'diagonal');

		// Another kind keeps the duration and an explicit easing; its default is named.
		await userEvent.selectOptions(page.getByLabelText('Transition in'), 'glitch');
		expect(transition()).toEqual({ kind: 'glitch', durationMs: 400, easing: 'ease_out' });
		await userEvent.selectOptions(easing(), '');
		expect(transition()).toEqual({ kind: 'glitch', durationMs: 400 });
		expect(easing().selectedOptions[0]?.textContent).toBe('Default (Linear)');
		await expect.poll(stripLabel).toMatch(/, Glitch$/);

		// fade_color has a colour and no easing.
		await userEvent.selectOptions(page.getByLabelText('Transition in'), 'fade_color');
		expect(transition()).toEqual({ kind: 'fade_color', color: '#000000', durationMs: 400 });
		await expect.poll(() => host.querySelector('[data-cf-section="scene"]')?.textContent).not.toContain('Easing');
		expect(host.querySelector('[data-cf-section="scene"]')?.textContent).toContain('Transition colour');
		// Its alpha has an opacity field, and picking a colour keeps it.
		await commit(field('Transition colour: opacity (%)'), '50');
		expect(transition()).toEqual({ kind: 'fade_color', color: '#00000080', durationMs: 400 });
		const picker = field('Transition colour');
		picker.value = '#00ff00';
		picker.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect(transition()).toEqual({ kind: 'fade_color', color: '#00ff0080', durationMs: 400 });
		// 0x80 / 255, as the byte stores it.
		expect(field('Transition colour: opacity (%)').value).toBe('50.2');

		// Every kind of the schema is reachable from the select.
		for (const kind of ['cut', 'crossfade', 'zoom', 'iris', 'glitch', 'cube3d', 'flip3d', 'door3d', 'fade_color', 'slide', 'wipe']) {
			await userEvent.selectOptions(page.getByLabelText('Transition in'), kind);
			expect(transition()?.kind).toBe(kind);
		}
		// A cut has no duration, so the kinds after it start from the 500 ms default.
		await userEvent.selectOptions(page.getByLabelText('Direction'), 'up');
		expect(transition()).toEqual({ kind: 'wipe', direction: 'up', durationMs: 500 });
	});

	it('shows a cubic-bezier easing as a custom curve it does not overwrite', async () => {
		const document = editingScenes();
		document.scenes[0]!.transitionIn = { kind: 'iris', durationMs: 300, easing: { cubicBezier: [0.2, 0, 0.2, 1] } };
		const editor = await renderStudio(document);
		const easing = page.getByLabelText('Easing').element() as HTMLSelectElement;
		expect(easing.value).toBe('custom');
		expect(easing.selectedOptions[0]?.textContent).toBe('Custom curve');
		expect(easing.selectedOptions[0]?.disabled).toBe(true);
		await userEvent.selectOptions(easing, 'linear');
		expect(editor.getState().document.scenes[0]!.transitionIn).toEqual({ kind: 'iris', durationMs: 300, easing: 'linear' });
	});

	it('scene transition direction, text font, weight and letter spacing', async () => {
		const document = editingScenes();
		document.scenes[0]!.transitionIn = { kind: 'slide', direction: 'left', durationMs: 400 };
		const editor = await renderStudio(document);
		await userEvent.selectOptions(page.getByLabelText('Direction'), 'up');
		expect(editor.getState().document.scenes[0]!.transitionIn).toEqual({ kind: 'slide', direction: 'up', durationMs: 400 });
		const id = editor.insertElement('text', { defaults: { text: 'Hi' } });
		editor.endTextEdit();
		flushSync();
		// A <select> inside its <label>: the label's text also holds the options, so find it by the label span.
		const selectNamed = (label: string): HTMLSelectElement =>
			[...host.querySelectorAll<HTMLSelectElement>('[data-cf-inspector] select')].find((item) => item.closest('label')?.querySelector('.cf-inspector__label')?.textContent === label)!;
		await userEvent.selectOptions(selectNamed('Font'), 'serif');
		await userEvent.selectOptions(selectNamed('Weight'), '700');
		await commit(field('Letter spacing'), '2.5');
		expect((node(editor, id) as unknown as { base: Record<string, unknown> }).base).toMatchObject({ fontFamily: 'serif', fontWeight: 700, letterSpacing: 2.5 });
		expect(parseDocument(editor.getState().document).ok).toBe(true);
	});
});

describe('Layers: locks, empty scenes and toolbar target', () => {
	it('never removes a locked layer, or one holding locked elements', async () => {
		const editor = await renderStudio();
		editor.commands.updateLayer('edit-layer', { locked: true });
		flushSync();
		row('edit-layer').focus();
		await userEvent.keyboard('{Delete}');
		expect(editor.getState().document.scenes[0]!.layers).toHaveLength(1);
		expect(host.querySelector('.cf-layers__status')!.textContent).toBe('Content is locked or holds locked elements. Unlock them to remove it.');
		await expect.element(page.getByRole('button', { name: 'Remove', exact: true })).toBeDisabled();
		editor.commands.updateLayer('edit-layer', { locked: false });
		editor.commands.setNodesProps([{ id: 'c1', patch: { locked: true } }]);
		flushSync();
		row('edit-layer').focus();
		await userEvent.keyboard('{Delete}');
		expect(findNode(editor.getState().document, 'c1')).toBeDefined();
		expect(labels(editor)).toEqual(['layer-lock', 'layer-lock', 'set-props']);
	});

	it('Add layer gives an emptied scene a layer again, and inserts work', async () => {
		const editor = await renderStudio();
		row('edit-layer').focus();
		await userEvent.keyboard('{Delete}');
		expect(editor.getState().document.scenes[0]!.layers).toHaveLength(0);
		await userEvent.click(page.getByRole('button', { name: 'Add layer' }));
		const [added] = editor.getState().document.scenes[0]!.layers;
		expect(added).toMatchObject({ children: [], locked: false, visible: true });
		await vi.waitFor(() => expect(window.document.activeElement).toBe(row(added!.id)));
		await userEvent.click(page.getByRole('button', { name: 'Insert Star' }));
		expect(editor.getState().document.scenes[0]!.layers[0]!.children).toHaveLength(1);
		expect(labels(editor)).toEqual(['remove-layer', 'add-layer', 'add-node']);
	});

	it('toolbar buttons name the row they act on', async () => {
		await renderStudio();
		row('b').focus();
		flushSync();
		for (const name of ['Rename', 'Visible', 'Locked', 'Bring forward', 'Remove']) {
			const button = page.getByRole('button', { name, exact: true }).element();
			expect(window.document.getElementById(button.getAttribute('aria-describedby')!)!.textContent, name).toBe('Acts on Box B');
		}
	});

	it('ja names a mask source "mask of N elements"; pt-BR insert status is gender-neutral', () => {
		expect(ja.stateMask).toBe('{count} 個の要素のマスク');
		expect(ptBR.insertedElement).toBe('Inserido: {name}.');
		expect([ptBR.stateHidden, ptBR.stateLocked]).toEqual(['não visível', 'com bloqueio']);
	});
});

describe('Studio layout at narrow widths', () => {
	for (const [width, height] of [
		[800, 600],
		[375, 812],
		[360, 900]
	] as const) {
		it(`keeps the panels usable at ${width}×${height}`, async () => {
			host.style.width = `${width}px`;
			host.style.height = `${height}px`;
			const editor = await renderStudio();
			editor.select(['a']);
			flushSync();
			const left = host.querySelector<HTMLElement>('[data-cf-panel="left"]')!;
			const right = host.querySelector<HTMLElement>('[data-cf-panel="right"]')!;
			const tree = host.querySelector<HTMLElement>('[role="tree"]')!;
			expect(left.clientHeight).toBeGreaterThanOrEqual(240);
			expect(right.clientHeight).toBeGreaterThanOrEqual(240);
			expect(tree.clientHeight).toBeGreaterThanOrEqual(100);
		});
	}

	for (const [width, height] of [
		[557, 600],
		[375, 640]
	] as const) {
		it(`keeps the stage 240 px tall with the timeline open at ${width}×${height} (the view scrolls)`, async () => {
			host.style.width = `${width}px`;
			host.style.height = `${height}px`;
			await renderStudio(editingScenes(), { timelineOpen: true });
			const view = host.querySelector<HTMLElement>('.cf-studio__view')!;
			const stage = host.querySelector<HTMLElement>('.cf-studio__main')!;
			expect(stage.getBoundingClientRect().height).toBeGreaterThanOrEqual(240);
			expect(getComputedStyle(view).overflowY).toBe('auto');
			expect(view.scrollHeight).toBeGreaterThan(view.clientHeight);
			const footer = host.querySelector<HTMLElement>('.cf-studio__footer')!;
			expect(footer.getBoundingClientRect().top).toBeGreaterThanOrEqual(host.querySelector<HTMLElement>('.cf-studio__body')!.getBoundingClientRect().bottom - 1);
		});
	}

	it('a stage selection scrolls only the tree, never the Studio body (phone width)', async () => {
		host.style.width = '375px';
		host.style.height = '700px';
		const document = editingScenes();
		for (let i = 0; i < 12; i++) document.scenes[0]!.layers[0]!.children.unshift({ ...document.scenes[0]!.layers[0]!.children[0]!, id: `x${i}`, name: `Extra ${i}` });
		const editor = await renderStudio(document);
		const body = host.querySelector<HTMLElement>('.cf-studio__body')!;
		const stageTop = host.querySelector<HTMLElement>('.cf-studio__main')!.getBoundingClientRect().top;
		expect(body.scrollTop).toBe(0);
		editor.select(['x0']);
		flushSync();
		await vi.waitFor(() => expect(row('x0').getAttribute('aria-selected')).toBe('true'));
		await new Promise((resolve) => requestAnimationFrame(resolve));
		expect(body.scrollTop).toBe(0);
		expect(host.querySelector<HTMLElement>('.cf-studio__main')!.getBoundingClientRect().top).toBe(stageTop);
		const tree = host.querySelector<HTMLElement>('[role="tree"]')!;
		const box = tree.getBoundingClientRect();
		const target = row('x0').getBoundingClientRect();
		expect(target.top).toBeGreaterThanOrEqual(box.top - 1);
		expect(target.bottom).toBeLessThanOrEqual(box.bottom + 1);
	});
});

describe('panels standalone under <EditorProvider>', () => {
	it('render and edit without <Studio>', async () => {
		const stage = window.document.createElement('div');
		stage.style.cssText = 'width: 400px; height: 200px';
		host.appendChild(stage);
		const editor = await createEditor({ document: editingScenes(), assets: noAssets, fonts: noFonts, resolution: 1, scheduler: manualScheduler(), mount: stage });
		try {
			component = mount(PanelsHarness, { target: host, props: { editor } });
			flushSync();
			expect(rows().map((item) => item.dataset.cfRow)).toEqual(['edit-layer', 'g', 'c2', 'c1', 'e', 'b', 'a']);
			await userEvent.click(row('b'));
			expect(editor.getState().selection).toEqual(['b']);
			await commit(field('X'), '12');
			expect(node(editor, 'b').transform.x).toBe(12);
			await userEvent.click(page.getByRole('button', { name: 'Insert Ellipse' }));
			expect(labels(editor)).toEqual(['inspector-x', 'add-node']);
		} finally {
			if (component) unmount(component);
			component = undefined;
			editor.destroy();
		}
	});

	it('Inspector keyNav filters non-animatable nodes, comma NumberField steps, filter removal resets drafts, and video shows crop actions', async () => {
		const doc = cropScenes();
		const s0 = doc.scenes[0]!;
		doc.assets['v1'] = { id: 'v1', kind: 'video', src: 'asset:v1', mime: 'video/webm', width: 320, height: 180, durationMs: 1000 };
		s0.layers[0]!.children = [
			{
				id: 'box',
				name: 'Box',
				type: 'shape',
				shape: 'rect',
				visible: true,
				locked: false,
				transform: { x: { keyframes: [{ atMs: 0, value: 10 }] }, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
				opacity: 1,
				width: 40,
				height: 40,
				fill: '#ff0000',
				filters: [
					{ type: 'blur', strength: 4 },
					{ type: 'blur', strength: 9 }
				]
			},
			{
				id: 'vid',
				name: 'Clip',
				type: 'video',
				visible: true,
				locked: false,
				transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
				opacity: 1,
				assetId: 'v1',
				width: 80,
				height: 45,
				trimInMs: 0,
				playbackRate: 1,
				loop: false,
				volume: 1,
				muted: true
			},
			{
				id: 'aud',
				name: 'Audio',
				type: 'audio',
				visible: true,
				locked: false,
				transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
				opacity: 1,
				assetId: 'a1',
				trimInMs: 0,
				volume: { keyframes: [{ atMs: 0, value: 1 }] }
			}
		] as unknown as Node[];

		const editor = await renderStudio(doc);
		// Mixed selection of box (has x, not volume) + aud (has x and volume): volume keyNav only checks nodes having volume.
		editor.select(['box', 'aud']);
		flushSync();
		const volumeToggle = host.querySelector<HTMLButtonElement>('[data-cf-keyframe-toggle="volume"]');
		if (volumeToggle) expect(volumeToggle.getAttribute('aria-pressed')).toBe('true');

		// Filter removal drops stale invalid NumberField draft on index 0.
		editor.select(['box']);
		flushSync();
		const strengths = () => host.querySelectorAll<HTMLInputElement>('[data-cf-filter="blur"] input');
		await userEvent.fill(strengths()[0]!, 'not-a-number');
		strengths()[0]!.blur();
		flushSync();
		expect(strengths()[0]!.getAttribute('aria-invalid')).toBe('true');
		const removeButtons = host.querySelectorAll<HTMLButtonElement>('[data-cf-filter="blur"] button[aria-label^="Remove"]');
		await userEvent.click(removeButtons[0]!);
		flushSync();
		expect(strengths()[0]!.getAttribute('aria-invalid')).toBeNull();
		expect(strengths()[0]!.value).toBe('9');

		// Comma decimal input steps properly on ArrowUp in NumberField.
		const yField = field('Y');
		await userEvent.fill(yField, '10,5');
		await userEvent.keyboard('{ArrowUp}');
		expect(node(editor, 'box').transform.y).toBe(11.5);

		// Video node exposes Edit crop / Remove crop buttons in the Video section.
		editor.select(['vid']);
		flushSync();
		await expect.element(page.getByRole('button', { name: en.editCrop })).toBeEnabled();
		await expect.element(page.getByRole('button', { name: en.removeCrop })).toBeDisabled();

		// LayersPanel child element dragleave must not clear drop highlight.
		const transfer = new DataTransfer();
		const layerRow = row('vid');
		const targetRow = row('box');
		const targetRect = targetRow.getBoundingClientRect();
		layerRow.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
		targetRow.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY: targetRect.bottom - 1 }));
		flushSync();
		expect(targetRow.classList.contains('cf-layers__row--drop-after')).toBe(true);
		targetRow.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: targetRow.firstElementChild }));
		flushSync();
		expect(targetRow.classList.contains('cf-layers__row--drop-after')).toBe(true);
	});
});
