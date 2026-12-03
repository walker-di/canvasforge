import { createEditor, findNode, type CFDocument, type Editor, type ImageNode, type Node, type ShapeNode, type TextNode } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ja, ptBR } from '../src/index.js';
import Harness from './Harness.svelte';
import TemplatesHarness from './TemplatesHarness.svelte';
import { manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-209: the Templates panel inside <Studio> and on its own, and the Inspector's variable bindings.

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const identity = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

function base(id: string, x: number, y: number) {
	return { id, visible: true, locked: false, transform: { ...identity, x, y }, opacity: 1 };
}

function template(): CFDocument {
	const title: TextNode = {
		...base('title', 4, 4),
		type: 'text',
		name: 'Title',
		width: 120,
		autoHeight: true,
		text: '{{headline}} for {{who}}',
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'sans-serif', fontSize: 12, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
	};
	const badge: ShapeNode = { ...base('badge', 10, 60), type: 'shape', shape: 'rect', name: 'Badge', width: 30, height: 20, fill: '#ff0000', colorVars: { fill: 'accent' } };
	const plain: ShapeNode = { ...base('plain', 60, 60), type: 'shape', shape: 'rect', name: 'Plain', width: 30, height: 20, fill: '#00ff00' };
	const photo: ImageNode = { ...base('photo', 100, 60), type: 'image', name: 'Photo', assetId: { var: 'photo' }, width: 20, height: 20, fit: 'cover' };
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Template',
		width: 160,
		height: 100,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets: { pic: { id: 'pic', kind: 'image', src: PNG, mime: 'image/png', width: 1, height: 1 } },
		variables: {
			headline: { type: 'text', default: 'Hello' },
			accent: { type: 'color', default: '#ff0000' },
			photo: { type: 'image', default: 'pic' },
			spare: { type: 'text', default: '' }
		},
		scenes: [{ id: 's1', name: 'Cover', durationMs: 1000, layers: [{ id: 'l1', name: 'Content', visible: true, locked: false, opacity: 1, children: [title, badge, plain, photo] }] }],
		audioTracks: []
	};
}

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
	host = document.createElement('div');
	host.style.height = '1100px';
	host.style.width = '1280px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
	vi.restoreAllMocks();
});

async function renderStudio(extra: Record<string, unknown> = {}): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document: template(),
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
const panel = (): HTMLElement => host.querySelector<HTMLElement>('[data-cf-templates]')!;
const item = (name: string): HTMLElement => panel().querySelector<HTMLElement>(`[data-cf-variable="${name}"]`)!;

describe('Templates panel (CF-209)', () => {
	it('sits in the Studio left column and lists declared and undeclared variables', async () => {
		await renderStudio();
		expect(host.querySelector('[data-cf-panel="left"] [data-cf-templates]')).not.toBeNull();
		expect(page.getByRole('heading', { name: 'Templates' }).element()).toBeTruthy();
		const declared = [...panel().querySelectorAll<HTMLElement>('[data-cf-variable]')].map((element) => [element.dataset.cfVariable, element.dataset.cfVariableType]);
		expect(declared).toEqual([
			['headline', 'text'],
			['accent', 'color'],
			['photo', 'image'],
			['spare', 'text']
		]);
		expect(item('headline').textContent).toContain('Used 1 time(s)');
		expect([...panel().querySelectorAll<HTMLElement>('[data-cf-undeclared]')].map((element) => element.dataset.cfUndeclared)).toEqual(['who']);
		// Each default has a labelled editor of its type.
		expect((page.getByLabelText('Default of headline', { exact: true }).element() as HTMLInputElement).value).toBe('Hello');
		expect((page.getByLabelText('Default of accent', { exact: true }).element() as HTMLInputElement).type).toBe('color');
		expect((page.getByLabelText('Default of photo', { exact: true }).element() as HTMLSelectElement).value).toBe('pic');
	});

	it('declares an undeclared name in one click, one undo step', async () => {
		const editor = await renderStudio();
		await userEvent.click(page.getByRole('button', { name: 'Declare who' }));
		expect(editor.getState().document.variables['who']).toEqual({ type: 'text', default: 'who' });
		expect(labels(editor)).toEqual(['define-variable']);
		expect(panel().querySelector('[data-cf-undeclared]')).toBeNull();
		await vi.waitFor(() => expect(document.activeElement).toBe(item('who').querySelector('[data-cf-variable-default]')));
	});

	it('adds variables with validated names and keeps focus in the name field', async () => {
		const editor = await renderStudio();
		const name = page.getByLabelText('New variable name', { exact: true }).element() as HTMLInputElement;
		await userEvent.fill(name, '1x');
		flushSync();
		expect(name.getAttribute('aria-invalid')).toBe('true');
		const error = host.querySelector(`#${CSS.escape(name.getAttribute('aria-errormessage')!)}`)!;
		expect(error.textContent).toContain('starts with a letter');
		await userEvent.keyboard('{Enter}');
		expect(Object.keys(editor.getState().document.variables)).not.toContain('1x');
		await userEvent.fill(name, 'headline');
		flushSync();
		expect(host.querySelector(`#${CSS.escape(name.getAttribute('aria-errormessage')!)}`)!.textContent).toBe('headline is already declared or used.');
		await userEvent.fill(name, 'brand');
		await userEvent.selectOptions(page.getByLabelText('Type', { exact: true }), 'color');
		await userEvent.click(page.getByRole('button', { name: 'Add variable' }));
		expect(editor.getState().document.variables['brand']).toEqual({ type: 'color', default: '#808080' });
		expect(name.value).toBe('');
		expect(name.hasAttribute('aria-invalid')).toBe(false);
		expect(document.activeElement).toBe(name);
		await vi.waitFor(() => expect(panel().querySelector('[role="status"]')!.textContent).toBe('Added brand.'));
	});

	it('renames a variable and every use in one step, with validation', async () => {
		const editor = await renderStudio();
		await userEvent.click(page.getByRole('button', { name: 'Rename headline' }));
		const input = page.getByLabelText('New name for headline', { exact: true }).element() as HTMLInputElement;
		await vi.waitFor(() => expect(document.activeElement).toBe(input));
		await userEvent.fill(input, 'accent');
		flushSync();
		expect(input.getAttribute('aria-invalid')).toBe('true');
		await userEvent.fill(input, 'title_text');
		await userEvent.keyboard('{Enter}');
		expect((node(editor, 'title') as TextNode).text).toBe('{{title_text}} for {{who}}');
		expect(Object.keys(editor.getState().document.variables)).toEqual(['title_text', 'accent', 'photo', 'spare']);
		expect(labels(editor)).toEqual(['rename-variable']);
		await vi.waitFor(() => expect(document.activeElement).toBe(page.getByRole('button', { name: 'Rename title_text' }).element()));
	});

	it('removes an unused variable at once and asks before inlining a used one; focus stays in the list', async () => {
		const editor = await renderStudio();
		await userEvent.click(page.getByRole('button', { name: 'Remove spare' }));
		expect(editor.getState().document.variables['spare']).toBeUndefined();
		await vi.waitFor(() => expect(document.activeElement).toBe(page.getByRole('button', { name: 'Remove photo' }).element()));
		await userEvent.click(page.getByRole('button', { name: 'Remove headline' }));
		expect(editor.getState().document.variables['headline']).toBeDefined();
		expect(item('headline').textContent).toContain('headline is used 1 time(s).');
		await vi.waitFor(() => expect(document.activeElement).toBe(page.getByRole('button', { name: 'Remove headline and put its default in each place it is used' }).element()));
		await userEvent.click(page.getByRole('button', { name: 'Remove headline and put its default in each place it is used' }));
		expect((node(editor, 'title') as TextNode).text).toBe('Hello for {{who}}');
		expect(labels(editor)).toEqual(['remove-variable', 'remove-variable']);
		editor.undo();
		expect((node(editor, 'title') as TextNode).text).toBe('{{headline}} for {{who}}');
	});

	it('edits defaults: text on change, colour rewrites the bound literal', async () => {
		const editor = await renderStudio();
		const text = page.getByLabelText('Default of headline', { exact: true }).element() as HTMLInputElement;
		await userEvent.fill(text, 'Big news');
		await userEvent.keyboard('{Enter}');
		expect(editor.getState().document.variables['headline']!.default).toBe('Big news');
		const color = page.getByLabelText('Default of accent', { exact: true }).element() as HTMLInputElement;
		color.value = '#0000ff';
		color.dispatchEvent(new Event('input', { bubbles: true }));
		expect(editor.getState().document.variables['accent']!.default).toBe('#0000ff');
		expect((node(editor, 'badge') as ShapeNode).fill).toBe('#0000ff');
		expect(labels(editor)).toEqual(['update-variable', 'update-variable']);
	});

	it('preview toggle draws values on the stage without touching the document', async () => {
		const editor = await renderStudio();
		const before = editor.getState().document;
		await userEvent.click(page.getByLabelText('Preview with values', { exact: true }));
		expect(editor.getState().templatePreview).toEqual({});
		const value = page.getByLabelText('Preview value of headline', { exact: true }).element() as HTMLInputElement;
		expect(value.value).toBe('Hello');
		await userEvent.fill(value, 'Sale');
		// A preview text value applies while typing (no blur or Enter needed): it never enters the history.
		expect(editor.getState().templatePreview).toEqual({ headline: 'Sale' });
		await userEvent.keyboard('{Enter}');
		const color = page.getByLabelText('Preview value of accent', { exact: true }).element() as HTMLInputElement;
		color.value = '#00ffff';
		color.dispatchEvent(new Event('input', { bubbles: true }));
		expect(editor.getState().templatePreview).toEqual({ headline: 'Sale', accent: '#00ffff' });
		expect(editor.renderer.templateValues()).toEqual({ headline: 'Sale', accent: '#00ffff' });
		expect(editor.getState().document).toBe(before);
		expect(editor.store.history()).toEqual([]);
		// The stage draws the preview colour.
		await editor.whenIdle();
		await editor.renderer.whenReady();
		const pixels = await editor.renderer.readPixels();
		const scale = pixels.width / 160;
		const i = (Math.round(70 * scale) * pixels.width + Math.round(25 * scale)) * 4;
		expect([...pixels.pixels.slice(i, i + 4)]).toEqual([0, 255, 255, 255]);
		await userEvent.click(page.getByLabelText('Preview with values', { exact: true }));
		expect(editor.getState().templatePreview).toBeNull();
		expect(page.getByLabelText('Preview value of headline', { exact: true }).query()).toBeNull();
	});

	it('inserts a placeholder at the caret while editing text, keeping the session', async () => {
		const editor = await renderStudio();
		const insert = page.getByRole('button', { name: 'Insert {{spare}} at the text caret' }).element() as HTMLButtonElement;
		expect(insert.disabled).toBe(true);
		expect(insert.getAttribute('aria-describedby')).toBeTruthy();
		editor.select(['title']);
		flushSync();
		expect(editor.beginTextEdit('title')).toBe(true);
		flushSync();
		await vi.waitFor(() => expect(document.activeElement?.hasAttribute('data-cf-text-editor')).toBe(true));
		await userEvent.keyboard('{ArrowRight} ');
		await userEvent.click(insert);
		expect(editor.getState().textEditing).toBe('title');
		editor.endTextEdit();
		expect((node(editor, 'title') as TextNode).text).toBe('{{headline}} for {{who}} {{spare}}');
		expect(labels(editor)).toEqual(['text']);
		// Without an inline session, with one text selected, it appends.
		editor.select(['title']);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Insert {{headline}} at the text caret' }));
		expect((node(editor, 'title') as TextNode).text).toBe('{{headline}} for {{who}} {{spare}}{{headline}}');
	});
	it('inserts at the caret from the keyboard: Alt+F10 reaches the text toolbar Insert placeholder', async () => {
		const editor = await renderStudio();
		editor.select(['title']);
		flushSync();
		expect(editor.beginTextEdit('title')).toBe(true);
		flushSync();
		await vi.waitFor(() => expect(document.activeElement?.hasAttribute('data-cf-text-editor')).toBe(true));
		await userEvent.keyboard('{ArrowRight} ');
		await userEvent.keyboard('{Alt>}{F10}{/Alt}');
		const choice = host.querySelector<HTMLSelectElement>('[data-cf-placeholder-choice]')!;
		const button = host.querySelector<HTMLButtonElement>('[data-cf-toolbar-insert-placeholder]')!;
		expect(choice.closest('[data-cf-text-toolbar]')).not.toBeNull();
		expect([...choice.options].map((option) => option.textContent)).toEqual(['{{headline}}', '{{spare}}', '{{who}}']);
		for (let step = 0; step < 20 && document.activeElement !== choice; step++) {
			expect(editor.getState().textEditing).toBe('title');
			await userEvent.keyboard('{Tab}');
		}
		expect(document.activeElement).toBe(choice);
		await userEvent.keyboard('{Tab}');
		expect(document.activeElement).toBe(button);
		expect(button.textContent).toBe('Insert placeholder');
		await userEvent.keyboard('{Enter}');
		expect(editor.getState().textEditing).toBe('title');
		await vi.waitFor(() => expect(document.activeElement?.hasAttribute('data-cf-text-editor')).toBe(true));
		editor.endTextEdit();
		expect((node(editor, 'title') as TextNode).text).toBe('{{headline}} for {{who}} {{headline}}');
		expect(labels(editor)).toEqual(['text']);
	});

	it('colour values keep and set their alpha; a used image variable offers no "No image" default', async () => {
		const editor = await renderStudio();
		editor.commands.updateVariable('accent', { default: '#ff000080' });
		flushSync();
		const color = page.getByLabelText('Default of accent', { exact: true }).element() as HTMLInputElement;
		expect(color.value).toBe('#ff0000');
		const opacity = page.getByLabelText('Default of accent: opacity (%)', { exact: true }).element() as HTMLInputElement;
		expect(Number(opacity.value)).toBeCloseTo(50.2, 1);
		color.value = '#0000ff';
		color.dispatchEvent(new Event('input', { bubbles: true }));
		expect(editor.getState().document.variables['accent']!.default).toBe('#0000ff80');
		expect((node(editor, 'badge') as ShapeNode).fill).toBe('#0000ff80');
		await userEvent.fill(opacity, '100');
		await userEvent.keyboard('{Enter}');
		expect(editor.getState().document.variables['accent']!.default).toBe('#0000ff');
		await userEvent.fill(opacity, '25');
		await userEvent.keyboard('{Enter}');
		expect(editor.getState().document.variables['accent']!.default).toBe('#0000ff40');
		// photo is shown by the Photo element: its default must stay an image.
		const photo = page.getByLabelText('Default of photo', { exact: true }).element() as HTMLSelectElement;
		expect([...photo.options].map((option) => option.value)).toEqual(['pic']);
		editor.commands.defineVariable('spareImage', { type: 'image', default: 'pic' });
		flushSync();
		const spare = page.getByLabelText('Default of spareImage', { exact: true }).element() as HTMLSelectElement;
		expect([...spare.options].map((option) => option.value)).toEqual(['', 'pic']);
	});
});

describe('Inspector variable bindings (CF-209)', () => {
	it('binds and unbinds a shape fill to a colour variable; the bound field is read-only', async () => {
		const editor = await renderStudio();
		editor.select(['plain']);
		flushSync();
		const select = page.getByLabelText('Fill variable', { exact: true }).element() as HTMLSelectElement;
		expect(select.value).toBe('');
		await userEvent.selectOptions(select, 'accent');
		expect((node(editor, 'plain') as ShapeNode).colorVars).toEqual({ fill: 'accent' });
		expect((node(editor, 'plain') as ShapeNode).fill).toBe('#ff0000');
		flushSync();
		expect((page.getByLabelText('Fill colour', { exact: true }).element() as HTMLInputElement).disabled).toBe(true);
		expect(host.querySelector(`#${CSS.escape(select.getAttribute('aria-describedby')!)}`)!.textContent).toContain('Bound to accent');
		await userEvent.selectOptions(select, '');
		expect((node(editor, 'plain') as ShapeNode).colorVars).toBeUndefined();
		expect(labels(editor)).toEqual(['bind-variable', 'bind-variable']);
	});

	it('binds an image element to an image variable and unbinds it to the default asset', async () => {
		const editor = await renderStudio();
		editor.select(['photo']);
		flushSync();
		const select = page.getByLabelText('Image variable', { exact: true }).element() as HTMLSelectElement;
		expect(select.value).toBe('photo');
		await userEvent.selectOptions(select, '');
		expect((node(editor, 'photo') as ImageNode).assetId).toBe('pic');
		await userEvent.selectOptions(select, 'photo');
		expect((node(editor, 'photo') as ImageNode).assetId).toEqual({ var: 'photo' });
	});

	it('locks colour controls of a bound slot for one element and for a mixed selection', async () => {
		const editor = await renderStudio();
		const disabled = (label: string) =>
			label === 'Fill colour'
				? host.querySelector<HTMLInputElement>('[data-cf-section="fill"] input[type="color"]')!.disabled
				: (page.getByLabelText(label, { exact: true }).element() as HTMLInputElement).disabled;
		editor.select(['badge']);
		flushSync();
		expect(disabled('Fill colour')).toBe(true);
		expect(disabled('Fill opacity (%)')).toBe(true);
		// Stroke bound on one of two selected shapes.
		editor.commands.setNodesProps([{ id: 'badge', patch: { stroke: { color: '#ff0000', width: 2 } } }]);
		editor.commands.bindColorVariable('badge', 'stroke', 'accent');
		editor.select(['badge', 'plain']);
		flushSync();
		expect(disabled('Fill colour')).toBe(true);
		expect(disabled('Fill opacity (%)')).toBe(true);
		const strokeBox = host.querySelector<HTMLInputElement>('[data-cf-section="stroke"] input[type="checkbox"]')!;
		expect(strokeBox.indeterminate).toBe(true);
		expect(strokeBox.disabled).toBe(true);
		expect(host.querySelector('[data-cf-bound-in-selection="fill"]')?.textContent).toContain('takes this colour from a variable');
		expect(host.querySelector('[data-cf-bound-in-selection="stroke"]')).not.toBeNull();
		editor.select(['plain']);
		flushSync();
		expect(disabled('Fill colour')).toBe(false);
		expect(disabled('Fill opacity (%)')).toBe(false);
	});

	it('locks the toolbar Text colour of a text whose fill is bound (outside inline editing)', async () => {
		const editor = await renderStudio();
		const textColor = () => host.querySelector<HTMLInputElement>('.cf-studio__text-tools input[type="color"]')!;
		editor.select(['title']);
		flushSync();
		expect(textColor().disabled).toBe(false);
		editor.commands.bindColorVariable('title', 'fill', 'accent');
		flushSync();
		expect(textColor().disabled).toBe(true);
		expect((page.getByLabelText('Text fill', { exact: true }).element() as HTMLInputElement).disabled).toBe(true);
	});

	it('pt-BR: the variable selects offer "Nenhuma" (feminine, for variável)', async () => {
		const editor = await renderStudio({ messages: ptBR });
		editor.select(['plain']);
		flushSync();
		const select = page.getByLabelText('Variável do preenchimento', { exact: true }).element() as HTMLSelectElement;
		expect(select.options[0]!.textContent).toBe('Nenhuma');
	});
});

describe('Templates panel standalone and localised (CF-209)', () => {
	it('works under <EditorProvider> without <Studio>', async () => {
		const mountPoint = document.createElement('div');
		mountPoint.style.cssText = 'width:320px;height:200px;';
		host.appendChild(mountPoint);
		const editor = await createEditor({ document: template(), mount: mountPoint, assets: noAssets, fonts: noFonts, resolution: 1, scheduler: manualScheduler() });
		try {
			component = mount(TemplatesHarness, { target: host, props: { editor } });
			flushSync();
			await userEvent.click(page.getByRole('button', { name: 'Declare who' }));
			expect(editor.getState().document.variables['who']).toBeDefined();
		} finally {
			if (component) unmount(component);
			component = undefined;
			editor.destroy();
		}
	});

	for (const [locale, messages, title, add, preview] of [
		['ja', ja, 'テンプレート', '変数を追加', '値でプレビュー'],
		['pt-BR', ptBR, 'Modelos', 'Adicionar variável', 'Pré-visualizar com valores']
	] as const) {
		it(`shows ${locale} strings`, async () => {
			const editor = await renderStudio({ messages });
			expect(page.getByRole('heading', { name: title }).element()).toBeTruthy();
			expect(page.getByRole('button', { name: add }).element()).toBeTruthy();
			await userEvent.click(page.getByLabelText(preview, { exact: true }));
			expect(editor.getState().templatePreview).toEqual({});
			const name = page.getByLabelText(messages.variableNameField, { exact: true }).element() as HTMLInputElement;
			await userEvent.fill(name, 'a b');
			flushSync();
			expect(host.querySelector(`#${CSS.escape(name.getAttribute('aria-errormessage')!)}`)!.textContent).toBe(messages.invalidVariableName);
		});
	}

	it('removing a variable does not leak invalid text drafts onto the next variable row', async () => {
		const editor = await renderStudio();
		const firstInput = page.getByLabelText('Default of headline', { exact: true }).element() as HTMLInputElement;
		await userEvent.fill(firstInput, 'x'.repeat(20_001));
		firstInput.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect(firstInput.getAttribute('aria-invalid')).toBe('true');

		const removeBtn = host.querySelector<HTMLButtonElement>('[data-cf-variable="headline"] [data-cf-variable-remove]')!;
		await userEvent.click(removeBtn);
		const confirmBtn = host.querySelector<HTMLButtonElement>('[data-cf-variable="headline"] [data-cf-variable-remove-inline]')!;
		await userEvent.click(confirmBtn);
		flushSync();
		expect(editor.getState().document.variables['headline']).toBeUndefined();
		const nextInput = page.getByLabelText('Default of spare', { exact: true }).element() as HTMLInputElement;
		expect(nextInput.getAttribute('aria-invalid')).toBeNull();
	});
});
