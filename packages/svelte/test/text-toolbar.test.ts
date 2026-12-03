import { findNode, type CFDocument, type Editor } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ja, type MessageOverrides } from '../src/index.js';
import Harness from './Harness.svelte';
import { manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-204 on the Studio: the text formatting group and inline text editing.

interface TextLike {
	text: string;
	runs: { start: number; end: number; style: Record<string, unknown> }[];
	base: Record<string, unknown>;
}

function textScenes(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Text',
		width: 320,
		height: 180,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {},
		variables: {},
		audioTracks: [],
		scenes: [
			{
				id: 's1',
				name: 'One',
				durationMs: 1000,
				layers: [
					{
						id: 'l1',
						name: 'Content',
						visible: true,
						locked: false,
						opacity: 1,
						children: [
							{
								id: 't',
								type: 'text',
								name: 'Headline',
								visible: true,
								locked: false,
								transform: { x: 20, y: 20, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
								opacity: 1,
								width: 200,
								autoHeight: true,
								text: 'Hello world',
								runs: [{ start: 0, end: 5, style: { fontWeight: 700 } }],
								paragraph: { align: 'left', lineHeight: 1.2 },
								base: { fontFamily: 'sans-serif', fontSize: 24, fontWeight: 400, italic: false, fill: '#222222', letterSpacing: 0 }
							},
							{
								id: 'r',
								type: 'shape',
								shape: 'rect',
								visible: true,
								locked: false,
								transform: { x: 240, y: 120, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
								opacity: 1,
								width: 40,
								height: 40,
								fill: '#3366ff'
							}
						]
					}
				]
			}
		]
	};
}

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
});

async function renderStudio(messages?: MessageOverrides): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document: textScenes(),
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

const node = (editor: Editor): TextLike => findNode(editor.getState().document, 't')!.node as unknown as TextLike;
const toolbar = (): HTMLElement | null => host.querySelector('[data-cf-text-toolbar]');
const toggle = (name: string): HTMLButtonElement => page.getByRole('button', { name, exact: true }).element() as HTMLButtonElement;
const textBox = (): HTMLElement => host.querySelector('[data-cf-text-editor]')!;

function selectInBox(start: number, end: number): void {
	const box = textBox();
	const texts: Text[] = [];
	const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
	for (let current = walker.nextNode(); current; current = walker.nextNode()) texts.push(current as Text);
	const find = (offset: number): [Text, number] => {
		let remaining = offset;
		for (const t of texts) {
			if (remaining <= t.data.length) return [t, remaining];
			remaining -= t.data.length;
		}
		const last = texts[texts.length - 1]!;
		return [last, last.data.length];
	};
	const range = document.createRange();
	range.setStart(...find(start));
	range.setEnd(...find(end));
	const selection = window.getSelection()!;
	selection.removeAllRanges();
	selection.addRange(range);
	document.dispatchEvent(new Event('selectionchange'));
}

describe('<Studio> text formatting (CF-204)', () => {
	it('showing or hiding the text toolbar never moves or resizes the stage (a double-click must land on the same spot)', async () => {
		const editor = await renderStudio();
		const stage = (): string => {
			const r = host.querySelector('.cf-studio__main')!.getBoundingClientRect();
			return `${r.top},${r.height}`;
		};
		const before = stage();
		editor.interaction!.setSelection(['t']);
		flushSync();
		expect(toolbar()).not.toBeNull();
		expect(stage()).toBe(before);
		editor.interaction!.setSelection([]);
		flushSync();
		expect(toolbar()).toBeNull();
		expect(stage()).toBe(before);
	});

	it('shows only for text selections; Bold is aria-pressed="mixed" on mixed text, then styles the whole node as one undo step', async () => {
		const editor = await renderStudio();
		expect(toolbar()).toBeNull();
		editor.interaction!.setSelection(['r']);
		flushSync();
		expect(toolbar()).toBeNull();
		editor.interaction!.setSelection(['t']);
		flushSync();
		expect(toolbar()).not.toBeNull();
		expect(toolbar()!.getAttribute('role')).toBe('group');
		expect(toolbar()!.getAttribute('aria-label')).toBe('Text formatting');
		expect(toggle('Bold').getAttribute('aria-pressed')).toBe('mixed');
		expect(toggle('Italic').getAttribute('aria-pressed')).toBe('false');
		expect((page.getByLabelText('Size', { exact: true }).element() as HTMLInputElement).value).toBe('24');
		expect((page.getByLabelText('Text colour').element() as HTMLInputElement).value).toBe('#222222');
		toggle('Bold').click();
		flushSync();
		expect(node(editor).base.fontWeight).toBe(700);
		expect(node(editor).runs).toEqual([]);
		expect(toggle('Bold').getAttribute('aria-pressed')).toBe('true');
		toggle('Strikethrough').click();
		flushSync();
		expect(toggle('Strikethrough').getAttribute('aria-pressed')).toBe('true');
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['text-style', 'text-style']);
		// Keyboard reachable: Tab moves into the group and Space presses a toggle.
		toggle('Italic').focus();
		await userEvent.keyboard(' ');
		flushSync();
		expect(node(editor).base.italic).toBe(true);
	});

	it('while editing, a toolbar button keeps the session, the focus and the text selection; the size field keeps the session', async () => {
		const editor = await renderStudio();
		editor.interaction!.setSelection(['t']);
		flushSync();
		expect(editor.beginTextEdit()).toBe(true);
		flushSync();
		const box = textBox();
		expect(document.activeElement).toBe(box);
		// The status line announces the start of text editing.
		expect(host.querySelector('[data-cf-status="selection"]')!.textContent).toContain('Editing text in Headline');
		selectInBox(6, 11);
		flushSync();
		expect(toggle('Bold').getAttribute('aria-pressed')).toBe('false');
		await userEvent.click(toggle('Italic'));
		flushSync();
		expect(editor.getState().textEditing).toBe('t');
		expect(document.activeElement).toBe(box);
		expect(window.getSelection()!.toString()).toBe('world');
		expect(toggle('Italic').getAttribute('aria-pressed')).toBe('true');
		// A mixed selection shows mixed.
		selectInBox(3, 8);
		flushSync();
		expect(toggle('Bold').getAttribute('aria-pressed')).toBe('mixed');
		expect(toggle('Italic').getAttribute('aria-pressed')).toBe('mixed');
		selectInBox(6, 11);
		flushSync();
		const size = page.getByLabelText('Size', { exact: true }).element() as HTMLInputElement;
		await userEvent.fill(size, '40');
		size.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect(editor.getState().textEditing).toBe('t');
		expect(editor.getState().textStyle!.fontSize).toBe(40);
		// Nothing is in the store yet; ending the session commits once.
		expect(editor.store.history()).toEqual([]);
		box.focus();
		await userEvent.keyboard('{Escape}');
		flushSync();
		expect(editor.getState().textEditing).toBeNull();
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['text']);
		expect(node(editor).runs).toEqual([
			{ start: 0, end: 5, style: { fontWeight: 700 } },
			{ start: 6, end: 11, style: { italic: true, fontSize: 40 } }
		]);
		expect(host.querySelector('[data-cf-status="selection"]')!.textContent).toContain('Finished editing text in Headline');
		// Focus is back on the stage.
		expect(document.activeElement).toBe(editor.overlay);
	});

	it('the Undo header button while editing commits the session and undoes it', async () => {
		const editor = await renderStudio();
		editor.interaction!.setSelection(['t']);
		editor.beginTextEdit();
		await userEvent.keyboard('Bye');
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Undo', exact: true }));
		flushSync();
		expect(editor.getState().textEditing).toBeNull();
		expect(node(editor).text).toBe('Hello world');
		expect(editor.getState().canRedo).toBe(true);
	});

	it('the size field always shows the size in effect: clamped, and reset after an entry that was not applied', async () => {
		const editor = await renderStudio();
		editor.interaction!.setSelection(['t']);
		flushSync();
		const size = page.getByLabelText('Size', { exact: true }).element() as HTMLInputElement;
		const enter = async (value: string): Promise<void> => {
			await userEvent.fill(size, value);
			size.dispatchEvent(new Event('change', { bubbles: true }));
			flushSync();
		};
		expect(size.min).toBe('1');
		await enter('5000');
		expect(node(editor).base.fontSize).toBe(2000);
		expect(size.value).toBe('2000');
		// Already 2000: the state does not change, the field still shows what is in effect.
		await enter('9999');
		expect(size.value).toBe('2000');
		await enter('');
		expect(size.value).toBe('2000');
		await enter('0');
		expect(node(editor).base.fontSize).toBe(1);
		expect(size.value).toBe('1');
		await enter('-5');
		expect(size.value).toBe('1');
		await enter('18');
		expect(size.value).toBe('18');
		expect(node(editor).base.fontSize).toBe(18);
	});

	it('Highlight is a toggle: it applies the highlight colour (even the one shown) and removes it; the field says when none is applied', async () => {
		const editor = await renderStudio();
		editor.interaction!.setSelection(['t']);
		flushSync();
		const field = host.querySelectorAll<HTMLInputElement>('.cf-studio__color')[1]!;
		expect(toggle('Highlight').getAttribute('aria-pressed')).toBe('false');
		expect(field.value).toBe('#ffff00');
		expect(field.getAttribute('aria-label')).toBe('Highlight colour (not applied)');
		toggle('Highlight').click();
		flushSync();
		expect(node(editor).base.background).toBe('#ffff00');
		expect(toggle('Highlight').getAttribute('aria-pressed')).toBe('true');
		expect(field.getAttribute('aria-label')).toBeNull();
		// Picking a colour applies it and becomes the toggle's colour.
		field.value = '#00ff00';
		field.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect(node(editor).base.background).toBe('#00ff00');
		toggle('Highlight').click();
		flushSync();
		expect(node(editor).base.background).toBeUndefined();
		expect(toggle('Highlight').getAttribute('aria-pressed')).toBe('false');
		expect(field.value).toBe('#00ff00');
		toggle('Highlight').click();
		flushSync();
		expect(node(editor).base.background).toBe('#00ff00');
		// While editing, part of the text: mixed.
		editor.beginTextEdit();
		flushSync();
		selectInBox(0, 5);
		toggle('Highlight').click();
		flushSync();
		selectInBox(0, 11);
		flushSync();
		expect(toggle('Highlight').getAttribute('aria-pressed')).toBe('mixed');
		expect(field.getAttribute('aria-label')).toBe('Highlight colour (mixed)');
	});

	it('while editing, a click on a field label keeps the session; Alt+F10 reaches the toolbar and Escape returns to the text', async () => {
		const editor = await renderStudio();
		editor.interaction!.setSelection(['t']);
		flushSync();
		editor.beginTextEdit();
		flushSync();
		selectInBox(6, 11);
		const size = page.getByLabelText('Size', { exact: true }).element() as HTMLInputElement;
		await userEvent.click(size.previousElementSibling!);
		flushSync();
		expect(editor.getState().textEditing).toBe('t');
		expect(document.activeElement).toBe(size);
		textBox().focus();
		await userEvent.keyboard('{Alt>}{F10}{/Alt}');
		flushSync();
		expect(document.activeElement).toBe(toggle('Bold'));
		expect(editor.getState().textEditing).toBe('t');
		await userEvent.keyboard('{Tab}{Tab}{Tab} ');
		flushSync();
		expect(document.activeElement).toBe(toggle('Strikethrough'));
		expect(editor.getState().textStyle!.strike).toBe(true);
		await userEvent.keyboard('{Escape}');
		flushSync();
		expect(document.activeElement).toBe(textBox());
		expect(window.getSelection()!.toString()).toBe('world');
		await userEvent.keyboard('{Escape}');
		flushSync();
		expect(editor.getState().textEditing).toBeNull();
		expect(node(editor).runs).toEqual([
			{ start: 0, end: 5, style: { fontWeight: 700 } },
			{ start: 6, end: 11, style: { strike: true } }
		]);
	});

	it('a locked text element shows the group disabled', async () => {
		const editor = await renderStudio();
		editor.store.transact('lock', (draft) => {
			(findNode(draft as CFDocument, 't')!.node as { locked: boolean }).locked = true;
		});
		editor.interaction!.setSelection(['t']);
		flushSync();
		expect(toolbar()).not.toBeNull();
		expect(toggle('Bold').disabled).toBe(true);
		expect(toggle('Highlight').disabled).toBe(true);
		expect((page.getByLabelText('Size', { exact: true }).element() as HTMLInputElement).disabled).toBe(true);
	});

	it('is disabled while playing; strings are localised', async () => {
		const editor = await renderStudio(ja);
		editor.interaction!.setSelection(['t']);
		flushSync();
		expect(toggle('太字').disabled).toBe(false);
		editor.play();
		flushSync();
		expect(toggle('太字').disabled).toBe(true);
		expect(toggle('取り消し線').disabled).toBe(true);
		expect((page.getByLabelText('サイズ', { exact: true }).element() as HTMLInputElement).disabled).toBe(true);
		editor.pause();
		flushSync();
		expect(toggle('太字').disabled).toBe(false);
		expect(editor.beginTextEdit()).toBe(true);
		flushSync();
		expect(textBox().getAttribute('aria-label')).toBe('Headline');
		expect(host.querySelector('[data-cf-status="selection"]')!.textContent).toContain('Headline のテキストを編集中');
	});

	it('scopes Alt+F10 and keep-session matching per <Studio> when two instances are mounted', async () => {
		const secondHost = document.createElement('div');
		secondHost.style.height = '600px';
		document.body.appendChild(secondHost);
		const firstEditor = await renderStudio();
		let secondEditor: Editor | undefined;
		const second = mount(Harness, {
			target: secondHost,
			props: {
				document: textScenes(),
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (ed: Editor) => (secondEditor = ed)
			}
		});
		try {
			await vi.waitFor(() => expect(secondEditor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
			flushSync();
			// Start text editing in the second Studio, whose DOM precedes or follows the first.
			secondEditor!.interaction!.setSelection(['t']);
			flushSync();
			secondEditor!.beginTextEdit();
			flushSync();
			// Ensure first studio also renders its text toolbar by selecting text in it (without starting text edit).
			firstEditor.interaction!.setSelection(['t']);
			flushSync();
			const firstToolbarBtn = host.querySelector<HTMLButtonElement>('[data-cf-text-toolbar] button')!;
			expect(firstToolbarBtn).toBeTruthy();

			const box2 = secondHost.querySelector<HTMLElement>('[data-cf-text-editor]')!;
			box2.focus();
			await userEvent.keyboard('{Alt>}{F10}{/Alt}');
			flushSync();
			expect(secondHost.contains(document.activeElement)).toBe(true);
			expect(secondEditor!.getState().textEditing).toBe('t');

			// Focusing first Studio's text toolbar must NOT keep second Studio's text session open.
			host.querySelector<HTMLButtonElement>('[data-cf-text-toolbar] button:not(:disabled)')!.focus();
			flushSync();
			expect(secondEditor!.getState().textEditing).toBeNull();
		} finally {
			unmount(second);
			secondHost.remove();
		}
	});
});
