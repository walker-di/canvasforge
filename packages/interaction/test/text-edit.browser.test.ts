import { MAX_TEXT_LENGTH, NO_BACKGROUND, createFixedMeasurer, createStore, findNode, parseDocument, removeNodes, setNodeProps, type CFDocument, type DocumentStore, type HistoryEntry, type Node, type TextNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
	OVERLAY_STROKE,
	TEXT_TOOLBAR_ATTR,
	createInteraction,
	domToOffset,
	offsetToDom,
	paragraphCss,
	placeSceneById,
	readDomText,
	renderRichText,
	textStyleCss,
	worldCorners,
	type Interaction,
	type InteractionState,
	type InteractionView
} from '../src/index.js';
import { doc, group, layer, rect, scene, text } from './helpers.js';

// CF-204 inline rich text editing on the DOM layer. The text `t` is 200 px wide at (100, 100),
// font size 20, line height 1.2, measured by core's fixed measurer (0.5 em per Latin grapheme).

const SCALE = 0.5;
/** The platform's select-all modifier for real key presses (the box itself accepts Ctrl or Cmd for its own shortcuts). */
const MOD = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
const measurer = createFixedMeasurer();

function makeDoc(children: Node[]): CFDocument {
	return doc([scene('s1', [layer('l1', children)]), scene('s2', [layer('l2', [rect('other2')])])]);
}

function defaultChildren(extra: Partial<TextNode> = {}): Node[] {
	return [
		text('t', { x: 100, y: 100 }, { name: 'Headline', text: 'Hello world', runs: [{ start: 0, end: 5, style: { fontWeight: 700 } }], ...extra }),
		rect('r', { x: 600, y: 400 }),
		group('g', [text('inner', { x: 0, y: 0 }, { text: 'Inside' })], { x: 800, y: 100 })
	];
}

interface Harness {
	host: HTMLElement;
	outside: HTMLButtonElement;
	toolbar: HTMLElement;
	store: DocumentStore;
	interaction: Interaction;
	states: InteractionState[];
	commits: HistoryEntry[];
	leaked: string[];
	setView(patch: Partial<InteractionView>): void;
	fire(type: string, x: number, y: number, init?: PointerEventInit): void;
	box(): HTMLDivElement | null;
	live(): string;
	node(id?: string): TextNode;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const fn of cleanups.splice(0)) fn();
});

function setup(
	document: CFDocument = makeDoc(defaultChildren()),
	options: { keepsTextSession?: (element: Element) => boolean; textToolbarRoot?: () => Element | null } = {}
): Harness {
	const host = window.document.createElement('div');
	host.style.cssText = `position:absolute;left:20px;top:30px;width:${1280 * SCALE}px;height:${720 * SCALE}px;background:#eee;`;
	const outside = window.document.createElement('button');
	outside.textContent = 'Outside';
	outside.style.cssText = 'position:absolute;left:700px;top:500px;';
	const toolbar = window.document.createElement('div');
	toolbar.setAttribute(TEXT_TOOLBAR_ATTR, '');
	// Shaped like the Studio's: toggles, a disabled one, a labelled field, gaps and padding.
	toolbar.innerHTML = '<button type="button" disabled>S</button><button type="button">B</button><label><span>Size</span><input type="number" value="20"></label>';
	toolbar.style.cssText = 'position:absolute;left:20px;top:400px;display:flex;gap:16px;padding:12px;background:#ddd;';
	window.document.body.append(host, outside, toolbar);
	const store = createStore(document);
	let view: InteractionView = { sceneId: 's1', localMs: 0, displayScale: SCALE, enabled: true };
	const commits: HistoryEntry[] = [];
	const interaction = createInteraction({ store, viewport: host, getView: () => view, measurer, onCommit: (entry) => commits.push(entry), options: { smartGuides: false, ...options } });
	const states: InteractionState[] = [];
	interaction.subscribe((state) => states.push(state));
	const leaked: string[] = [];
	const onWindowKey = (event: KeyboardEvent): void => {
		leaked.push(event.key);
		// A host routing keys to the interaction, like the Studio does.
		interaction.handleKeydown(event);
	};
	window.addEventListener('keydown', onWindowKey);
	cleanups.push(() => {
		window.removeEventListener('keydown', onWindowKey);
		interaction.destroy();
		host.remove();
		outside.remove();
		toolbar.remove();
	});
	const client = (x: number, y: number) => {
		const r = host.getBoundingClientRect();
		return { x: r.left + x * SCALE, y: r.top + y * SCALE };
	};
	const fire = (type: string, x: number, y: number, init: PointerEventInit = {}) => {
		const c = client(x, y);
		const on = type === 'pointerdown' ? (window.document.elementFromPoint(c.x, c.y) ?? host) : host;
		on.dispatchEvent(
			new PointerEvent(type, {
				bubbles: true,
				cancelable: true,
				composed: true,
				clientX: c.x,
				clientY: c.y,
				pointerId: 7,
				pointerType: 'mouse',
				isPrimary: true,
				button: type === 'pointermove' ? -1 : 0,
				buttons: type === 'pointerup' ? 0 : 1,
				...init
			})
		);
	};
	return {
		host,
		outside,
		toolbar,
		store,
		interaction,
		states,
		commits,
		leaked,
		setView(patch) {
			view = { ...view, ...patch };
			interaction.refresh();
		},
		fire,
		box: () => host.querySelector<HTMLDivElement>('[data-cf-text-editor]'),
		live: () => host.querySelector('[data-cf-live]')!.textContent ?? '',
		node: (id = 't') => findNode(store.get(), id)!.node as TextNode
	};
}

function click(h: Harness, x: number, y: number): void {
	h.fire('pointerdown', x, y);
	h.fire('pointerup', x, y);
}

/** Begin editing `t` with Enter and put the caret at `offset` (end of text by default). */
function edit(h: Harness, offset?: number): HTMLDivElement {
	h.interaction.setSelection(['t']);
	expect(h.interaction.handleKeydown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))).toBe(true);
	const box = h.box()!;
	expect(box).not.toBeNull();
	if (offset !== undefined) placeCaret(box, offset, offset);
	return box;
}

/** Select model offsets `[start, end)` in the box (DOM text equals the model text). */
function placeCaret(box: HTMLElement, start: number, end: number): void {
	const find = (offset: number): [Node, number] => {
		const walker = window.document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
		let remaining = offset;
		let last: Text | null = null;
		for (let current = walker.nextNode() as Text | null; current; current = walker.nextNode() as Text | null) {
			if (remaining <= current.data.length) return [current, remaining];
			remaining -= current.data.length;
			last = current;
		}
		return last ? [last, last.data.length] : [box, 0];
	};
	const [a, ao] = find(start);
	const [b, bo] = find(end);
	const range = window.document.createRange();
	range.setStart(a, ao);
	range.setEnd(b, bo);
	const sel = window.getSelection()!;
	sel.removeAllRanges();
	sel.addRange(range);
	box.dispatchEvent(new Event('selectionchange'));
	window.document.dispatchEvent(new Event('selectionchange'));
}

function beforeInput(box: HTMLElement, inputType: string, init: InputEventInit = {}): InputEvent {
	const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true, composed: true, ...init });
	box.dispatchEvent(event);
	return event;
}

function textLabels(h: Harness): string[] {
	return h.store.history().map((entry) => entry.label);
}

describe('inline text editing (CF-204): entering and leaving', () => {
	it('Enter on one selected text node opens a labelled textbox with all the text selected; handles hide; announced', () => {
		const h = setup();
		const box = edit(h);
		expect(h.interaction.getState().textEditing).toBe('t');
		expect(h.interaction.textEditing).toBe('t');
		expect(box.getAttribute('role')).toBe('textbox');
		expect(box.getAttribute('aria-multiline')).toBe('true');
		expect(box.getAttribute('aria-label')).toBe('Headline');
		expect(box.isContentEditable).toBe(true);
		expect(window.document.activeElement).toBe(box);
		expect(window.getSelection()!.toString()).toBe('Hello world');
		expect(h.interaction.overlay.querySelectorAll('[data-cf-handle]').length).toBe(0);
		expect(h.interaction.overlay.querySelector('[data-cf-outline="t"]')).toBeNull();
		expect(h.live()).toBe('Editing text Headline. Ctrl or Cmd with B, I or U for bold, italic or underline; Alt+F10 for the formatting toolbar; Escape to finish.');
		// The textbox is not inside the aria-hidden overlay.
		expect(box.closest('[aria-hidden="true"]')).toBeNull();
		// Runs become styled spans.
		expect([...box.querySelectorAll('[data-cf-run]')].map((span) => [span.textContent, (span as HTMLElement).style.fontWeight])).toEqual([
			['Hello', '700'],
			[' world', '400']
		]);
	});

	it('a node without a name is named "Text"; non-text, locked and unknown nodes are refused', () => {
		const h = setup(makeDoc([text('t', { x: 100, y: 100 }), rect('r'), text('locked', { x: 300, y: 300 }, { locked: true })]));
		expect(h.interaction.beginTextEdit('r')).toBe(false);
		expect(h.interaction.beginTextEdit('locked')).toBe(false);
		expect(h.interaction.beginTextEdit('nope')).toBe(false);
		expect(h.box()).toBeNull();
		expect(h.interaction.beginTextEdit('t')).toBe(true);
		expect(h.box()!.getAttribute('aria-label')).toBe('Text');
		expect(h.interaction.selection).toEqual(['t']);
	});

	it('double-click on a selected text edits it with the caret at the pointer; inside a group it enters the group first', async () => {
		const h = setup();
		await userEvent.dblClick(h.host, { position: { x: 120 * SCALE, y: 110 * SCALE } });
		expect(h.interaction.textEditing).toBe('t');
		const sel = window.getSelection()!;
		expect(sel.isCollapsed).toBe(true);
		expect(h.interaction.endTextEdit()).toBe(true);
		expect(h.box()).toBeNull();
		// Group rule first: the first double-click enters the group and selects the text, the next one edits it.
		await userEvent.dblClick(h.host, { position: { x: 810 * SCALE, y: 110 * SCALE } });
		expect(h.interaction.enteredGroupId).toBe('g');
		expect(h.interaction.selection).toEqual(['inner']);
		expect(h.interaction.textEditing).toBeNull();
		await userEvent.dblClick(h.host, { position: { x: 810 * SCALE, y: 110 * SCALE } });
		expect(h.interaction.textEditing).toBe('inner');
	});

	it('Escape commits and leaves with focus back on the stage; an unchanged session records nothing', async () => {
		const h = setup();
		edit(h);
		await userEvent.keyboard('{Escape}');
		expect(h.interaction.textEditing).toBeNull();
		expect(h.box()).toBeNull();
		expect(window.document.activeElement).toBe(h.host);
		expect(h.commits).toEqual([]);
		expect(h.store.canUndo()).toBe(false);
		expect(h.live()).toBe('Finished editing text Headline.');
		// The selection stays on the node.
		expect(h.interaction.selection).toEqual(['t']);
	});

	it('typing is one undo entry labelled text; one undo restores the start', async () => {
		const h = setup();
		const before = h.store.get();
		edit(h, 11);
		await userEvent.keyboard('!! ok');
		expect(h.box()!.textContent).toBe('Hello world!! ok');
		// Nothing reaches the store until the session ends.
		expect(h.store.get()).toBe(before);
		await userEvent.keyboard('{Escape}');
		expect(h.node().text).toBe('Hello world!! ok');
		expect(h.node().runs).toEqual([{ start: 0, end: 5, style: { fontWeight: 700 } }]);
		expect(textLabels(h)).toEqual(['text']);
		expect(h.commits.length).toBe(1);
		expect(h.commits[0]!.target).toBe('text:t');
		h.store.undo();
		expect(h.store.get()).toEqual(before);
	});

	it('two sessions in quick succession are two undo entries', async () => {
		const h = setup();
		edit(h, 11);
		await userEvent.keyboard('A{Escape}');
		edit(h, 12);
		await userEvent.keyboard('B{Escape}');
		expect(textLabels(h)).toEqual(['text', 'text']);
	});

	it('blur (focus moving to another control) and Ctrl/Cmd+Enter commit', async () => {
		const h = setup();
		edit(h, 11);
		await userEvent.keyboard('1');
		h.outside.focus();
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().text).toBe('Hello world1');
		expect(window.document.activeElement).toBe(h.outside);
		edit(h, 12);
		await userEvent.keyboard('2{Control>}{Enter}{/Control}');
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().text).toBe('Hello world12');
		edit(h, 13);
		await userEvent.keyboard('3{Meta>}{Enter}{/Meta}');
		expect(h.node().text).toBe('Hello world123');
		expect(textLabels(h)).toEqual(['text', 'text', 'text']);
	});

	it('a press on the stage outside the box commits and selects what it hits; a press inside places the caret', async () => {
		const h = setup();
		const box = edit(h, 11);
		await userEvent.keyboard('?');
		box.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 7 }));
		expect(h.interaction.textEditing).toBe('t');
		click(h, 650, 420);
		expect(h.interaction.textEditing).toBeNull();
		expect(h.interaction.selection).toEqual(['r']);
		expect(h.node().text).toBe('Hello world?');
	});

	it('Enter and Shift+Enter insert line breaks; autoHeight text grows, fixed-height text keeps its box', async () => {
		const h = setup(makeDoc(defaultChildren({ text: 'One' })));
		const box = edit(h, 3);
		const one = box.getBoundingClientRect().height;
		await userEvent.keyboard('{Enter}two{Shift>}{Enter}{/Shift}three');
		expect(box.getBoundingClientRect().height).toBeGreaterThan(one * 2.5);
		await userEvent.keyboard('{Escape}');
		expect(h.node().text).toBe('One\ntwo\nthree');
		const fixed = setup(makeDoc([text('t', { x: 100, y: 100 }, { text: 'One', autoHeight: false, height: 30 })]));
		const fixedBox = edit(fixed, 3);
		await userEvent.keyboard('{Enter}two{Enter}three');
		expect(fixedBox.getBoundingClientRect().height).toBeCloseTo(30 * SCALE, 1);
		await userEvent.keyboard('{Escape}');
		expect(fixed.node().height).toBe(30);
		expect(fixed.node().autoHeight).toBe(false);
	});

	it('selection change, scene change, playing, tool change and destroy commit; removing the node discards', async () => {
		const h = setup();
		edit(h, 11);
		await userEvent.keyboard('a');
		h.interaction.setSelection(['r']);
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().text).toBe('Hello worlda');

		edit(h, 12);
		await userEvent.keyboard('b');
		h.setView({ sceneId: 's2' });
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().text).toBe('Hello worldab');
		h.setView({ sceneId: 's1' });

		edit(h, 13);
		await userEvent.keyboard('c');
		h.setView({ enabled: false });
		expect(h.interaction.textEditing).toBeNull();
		expect(h.box()).toBeNull();
		expect(h.node().text).toBe('Hello worldabc');
		h.setView({ enabled: true });

		edit(h, 14);
		await userEvent.keyboard('d');
		h.interaction.setTool('pan');
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().text).toBe('Hello worldabcd');
		h.interaction.setTool('select');

		edit(h, 15);
		await userEvent.keyboard('e');
		removeNodes(h.store, ['t']);
		expect(h.interaction.textEditing).toBeNull();
		expect(h.box()).toBeNull();
		h.store.undo();
		expect(h.node().text).toBe('Hello worldabcd');

		edit(h, 15);
		await userEvent.keyboard('f');
		h.interaction.destroy();
		expect(h.box()).toBeNull();
		expect(h.node().text).toBe('Hello worldabcdf');
	});

	it('locking the node commits the session', async () => {
		const h = setup();
		edit(h, 11);
		await userEvent.keyboard('L');
		setNodeProps(h.store, 't', { locked: true });
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().text).toBe('Hello worldL');
	});
});

describe('inline text editing: input handling', () => {
	it('paste inserts plain text only, with CRLF normalised', () => {
		const h = setup();
		const box = edit(h, 5);
		const data = new DataTransfer();
		data.setData('text/html', '<b style="color:red">X</b>');
		data.setData('text/plain', ',\r\nnew\rline');
		const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
		box.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
		expect(box.querySelector('b')).toBeNull();
		h.interaction.endTextEdit();
		expect(h.node().text).toBe('Hello,\nnew\nline world');
		// Pasted after "Hello", so it extends the bold run.
		expect(h.node().runs).toEqual([{ start: 0, end: 15, style: { fontWeight: 700 } }]);
	});

	it('Backspace and Delete remove whole grapheme clusters (emoji, combining marks)', async () => {
		const h = setup(makeDoc(defaultChildren({ text: 'a👨‍👩‍👧éz', runs: [] })));
		const box = edit(h, 11);
		await userEvent.keyboard('{Backspace}');
		expect(box.textContent).toBe('a👨‍👩‍👧z');
		await userEvent.keyboard('{Backspace}');
		expect(box.textContent).toBe('az');
		placeCaret(box, 0, 0);
		await userEvent.keyboard('{Delete}');
		expect(box.textContent).toBe('z');
		await userEvent.keyboard('{Escape}');
		expect(h.node().text).toBe('z');
	});

	it('IME (Japanese): composition never commits, re-renders or rewrites the DOM; Enter during it belongs to the IME', () => {
		const h = setup(makeDoc(defaultChildren({ text: 'Hi ', runs: [] })));
		const box = edit(h, 3);
		const before = h.store.get();
		const span = box.querySelector('[data-cf-run]')!;
		const textNode = span.firstChild as Text;
		box.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
		// The browser writes the composition into the DOM itself.
		const steps = ['n', 'に', 'にほ', 'にほん', '日本'];
		for (const step of steps) {
			const event = beforeInput(box, 'insertCompositionText', { data: step, isComposing: true, cancelable: false });
			expect(event.defaultPrevented).toBe(false);
			textNode.data = `Hi ${step}`;
			box.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', data: step, isComposing: true, bubbles: true }));
			box.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: step }));
		}
		// Enter and Escape confirm / cancel the conversion: never a commit, never the stage's keys.
		const enter = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
		box.dispatchEvent(enter);
		const enter229 = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true } as KeyboardEventInit);
		box.dispatchEvent(enter229);
		box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }));
		expect(enter.defaultPrevented).toBe(false);
		expect(h.interaction.textEditing).toBe('t');
		// The DOM the browser composed into is untouched (same nodes), the store unchanged.
		expect(box.querySelector('[data-cf-run]')).toBe(span);
		expect(span.firstChild).toBe(textNode);
		expect(textNode.data).toBe('Hi 日本');
		expect(h.store.get()).toBe(before);
		// A style command is refused mid-composition.
		expect(h.interaction.toggleTextStyle('bold')).toBe(false);
		box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本' }));
		expect(h.interaction.textEditing).toBe('t');
		expect(h.store.get()).toBe(before);
		box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().text).toBe('Hi 日本');
		expect(textLabels(h)).toEqual(['text']);
	});

	it('real typing through beforeinput: insertText is applied from the model (cancelled event)', () => {
		const h = setup();
		const box = edit(h, 11);
		const event = beforeInput(box, 'insertText', { data: 'X' });
		expect(event.defaultPrevented).toBe(true);
		expect(box.textContent).toBe('Hello worldX');
		beforeInput(box, 'insertParagraph');
		beforeInput(box, 'insertText', { data: 'Y' });
		beforeInput(box, 'deleteContentBackward');
		beforeInput(box, 'deleteContentBackward');
		h.interaction.endTextEdit();
		expect(h.node().text).toBe('Hello worldX');
	});

	it('Ctrl/Cmd+B, I, U toggle on the selection and set the typing style at a caret', async () => {
		const h = setup();
		const box = edit(h);
		placeCaret(box, 6, 11);
		await userEvent.keyboard('{Control>}b{/Control}');
		expect(h.interaction.getState().textStyle!.bold).toBe(true);
		await userEvent.keyboard('{Meta>}i{/Meta}{Control>}u{/Control}');
		// The selection is kept across the re-render.
		expect(window.getSelection()!.toString()).toBe('world');
		// B again on an all-bold selection removes it.
		await userEvent.keyboard('{Control>}b{/Control}');
		expect(h.interaction.getState().textStyle!.bold).toBe(false);
		// At a caret: the next typed text gets the typing style.
		placeCaret(box, 5, 5);
		await userEvent.keyboard('{Control>}i{/Control}');
		expect(h.interaction.getState().textStyle!.italic).toBe(true);
		await userEvent.keyboard('Z');
		h.interaction.endTextEdit();
		expect(h.node().text).toBe('HelloZ world');
		expect(h.node().runs).toEqual([
			{ start: 0, end: 5, style: { fontWeight: 700 } },
			{ start: 5, end: 6, style: { fontWeight: 700, italic: true } },
			{ start: 7, end: 12, style: { italic: true, underline: true } }
		]);
		expect(textLabels(h)).toEqual(['text']);
	});

	it('keys do not leak to canvas shortcuts: Delete, arrows, Ctrl/Cmd+A, Ctrl/Cmd+Z stay in the box', async () => {
		const h = setup();
		edit(h, 11);
		await userEvent.keyboard(`{ArrowLeft}{ArrowLeft}{Delete}{Backspace}{${MOD}>}a{/${MOD}}`);
		expect(h.leaked).toEqual([]);
		// Ctrl/Cmd+A selected the text, not the nodes.
		expect(window.getSelection()!.toString()).toBe('Hello wod');
		expect(h.interaction.selection).toEqual(['t']);
		// The interaction ignores keys routed to it while editing.
		expect(h.interaction.handleKeydown(new KeyboardEvent('keydown', { key: 'Delete' }))).toBe(false);
		expect(findNode(h.store.get(), 't')).toBeDefined();
		// Undo inside the box is the session's own: it steps back without touching the store history.
		await userEvent.keyboard('{Control>}z{/Control}');
		expect(h.box()!.textContent).toBe('Hello word');
		await userEvent.keyboard('{Control>}z{/Control}');
		expect(h.box()!.textContent).toBe('Hello world');
		await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
		expect(h.box()!.textContent).toBe('Hello word');
		expect(h.store.canUndo()).toBe(false);
		await userEvent.keyboard('{Escape}');
		expect(h.leaked).toEqual([]);
		expect(h.node().text).toBe('Hello word');
	});
});

describe('inline text editing: geometry', () => {
	it('the box carries the node world matrix times the zoom, and follows zoom changes and rotation', () => {
		const h = setup(makeDoc([text('t', { x: 300, y: 200, rotation: 30, scaleX: 1.5 }, { text: 'Rotated text' })]));
		const box = edit(h);
		const check = (scale: number): void => {
			const item = placeSceneById(h.store.get(), 's1', 0, { measurer }).get('t')!;
			const corners = worldCorners(item)!;
			const host = h.host.getBoundingClientRect();
			// The top-left corner of the box is the node's top-left corner on screen.
			const m = new DOMMatrix(getComputedStyle(box).transform);
			expect(m.a).toBeCloseTo(item.worldMatrix[0] * scale, 4);
			expect(m.b).toBeCloseTo(item.worldMatrix[1] * scale, 4);
			expect(m.e).toBeCloseTo(item.worldMatrix[4] * scale, 4);
			expect(m.f).toBeCloseTo(item.worldMatrix[5] * scale, 4);
			const origin = m.transformPoint(new DOMPoint(0, 0));
			expect(host.left + origin.x).toBeCloseTo(host.left + corners[0]!.x * scale, 3);
			expect(host.top + origin.y).toBeCloseTo(host.top + corners[0]!.y * scale, 3);
			expect(box.style.width).toBe('200px');
		};
		check(SCALE);
		h.setView({ displayScale: 1 });
		check(1);
		expect(box.style.outline).toContain('solid');
		expect(box.style.outlineColor || box.style.outline).toContain(OVERLAY_STROKE === '#1d3a9e' ? 'rgb(29, 58, 158)' : OVERLAY_STROKE);
	});

	it('DOM spans carry fonts, size, colour, background, decorations and letter spacing from base and runs', () => {
		const h = setup(
			makeDoc([
				text('t', { x: 100, y: 100 }, {
					text: 'abcdef',
					paragraph: { align: 'center', lineHeight: 1.5 },
					base: { fontFamily: 'Inter', fontSize: 24, fontWeight: 400, italic: false, fill: '#112233', letterSpacing: 2 },
					runs: [{ start: 2, end: 4, style: { italic: true, underline: true, strike: true, background: '#ffff00', fontSize: 30 } }]
				})
			])
		);
		const box = edit(h);
		const spans = [...box.querySelectorAll<HTMLElement>('[data-cf-run]')];
		expect(spans.map((span) => span.textContent)).toEqual(['ab', 'cd', 'ef']);
		const styled = getComputedStyle(spans[1]!);
		expect(styled.fontStyle).toBe('italic');
		expect(styled.fontSize).toBe('30px');
		expect(styled.textDecorationLine).toBe('underline line-through');
		expect(styled.backgroundColor).toBe('rgb(255, 255, 0)');
		expect(getComputedStyle(spans[0]!).color).toBe('rgb(17, 34, 51)');
		expect(getComputedStyle(spans[0]!).letterSpacing).toBe('2px');
		expect(getComputedStyle(box).textAlign).toBe('center');
		expect(getComputedStyle(box).whiteSpace).toBe('pre-wrap');
		expect(getComputedStyle(box).lineHeight).toBe(`${24 * 1.5}px`);
	});
});

describe('inline text editing: toolbar commands and state', () => {
	it('setTextStyle while editing applies to the selection and keeps it; focus on a toolbar keeps the session', async () => {
		const h = setup();
		const box = edit(h);
		placeCaret(box, 6, 11);
		// Focus moves to a toolbar input: the session stays open.
		const input = h.toolbar.querySelector('input')!;
		input.focus();
		expect(h.interaction.textEditing).toBe('t');
		expect(h.interaction.setTextStyle({ fontSize: 40 })).toBe(true);
		expect(h.interaction.setTextStyle({ fill: '#ff0000', background: '#00ff00' })).toBe(true);
		expect(window.document.activeElement).toBe(input);
		expect(h.interaction.getState().textStyle).toMatchObject({ fontSize: 40, fill: '#ff0000', background: '#00ff00' });
		// Back in the box: the selection is restored.
		box.focus();
		expect(window.getSelection()!.toString()).toBe('world');
		expect(h.interaction.setTextStyle({ background: null })).toBe(true);
		// Leaving the toolbar for something else ends the session.
		input.focus();
		h.outside.focus();
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().runs).toEqual([
			{ start: 0, end: 5, style: { fontWeight: 700 } },
			{ start: 6, end: 11, style: { fontSize: 40, fill: '#ff0000' } }
		]);
		expect(textLabels(h)).toEqual(['text']);
	});

	it('reports mixed values for a mixed selection and whole-node state when selected but not editing', () => {
		const h = setup();
		h.interaction.setSelection(['t']);
		expect(h.interaction.getState().textStyle).toMatchObject({ bold: 'mixed', italic: false, fontSize: 20 });
		h.interaction.setSelection(['t', 'r']);
		expect(h.interaction.getState().textStyle).toBeNull();
		const box = edit(h);
		placeCaret(box, 0, 5);
		expect(h.interaction.getState().textStyle!.bold).toBe(true);
		placeCaret(box, 3, 8);
		expect(h.interaction.getState().textStyle!.bold).toBe('mixed');
	});

	it('setTextStyle and toggleTextStyle on a selected node (not editing) change the whole node as one entry', () => {
		const h = setup();
		h.interaction.setSelection(['t']);
		expect(h.interaction.toggleTextStyle('bold')).toBe(true);
		expect(h.node().base.fontWeight).toBe(700);
		expect(h.node().runs).toEqual([]);
		expect(h.interaction.getState().textStyle!.bold).toBe(true);
		expect(h.interaction.setTextStyle({ fontSize: 32, underline: true })).toBe(true);
		expect(h.node().base).toMatchObject({ fontSize: 32, underline: true });
		expect(textLabels(h)).toEqual(['text-style', 'text-style']);
		expect(h.commits.length).toBe(2);
		h.store.undo();
		h.store.undo();
		expect(h.node().base.fontWeight).toBe(400);
		expect(h.node().runs).toEqual([{ start: 0, end: 5, style: { fontWeight: 700 } }]);
	});
});

describe('text <-> DOM model mapping', () => {
	it('renders one span per styled span, line breaks as \\n plus an end marker; offsets round-trip', () => {
		const root = window.document.createElement('div');
		window.document.body.append(root);
		cleanups.push(() => root.remove());
		const base = text('x').base;
		const input = { text: 'ab\ncd😀\n', base, runs: [{ start: 1, end: 4, style: { italic: true } }] };
		renderRichText(root, input);
		expect([...root.querySelectorAll('[data-cf-run]')].map((span) => span.textContent)).toEqual(['a', 'b\nc', 'd😀\n']);
		expect(root.lastElementChild!.hasAttribute('data-cf-end')).toBe(true);
		expect(readDomText(root)).toBe(input.text);
		for (let offset = 0; offset <= input.text.length; offset++) {
			const position = offsetToDom(root, offset);
			expect(domToOffset(root, position.node, position.offset), `offset ${offset}`).toBe(offset);
		}
		// After a line break the caret goes to the start of the next span; at the very end, before the marker.
		expect(offsetToDom(root, 3).node.textContent).toBe('b\nc');
		const end = offsetToDom(root, input.text.length);
		expect(end.node).toBe(root);
		expect(root.childNodes[end.offset]).toBe(root.lastElementChild);
		// Browser-inserted blocks and <br>s read as line breaks.
		root.innerHTML = 'one<div>two</div><div><br></div>x';
		expect(readDomText(root)).toBe('one\ntwo\n\nx');
		renderRichText(root, { text: '', base, runs: [] });
		expect(readDomText(root)).toBe('');
		expect(offsetToDom(root, 0)).toEqual({ node: root, offset: 0 });
	});

	it('textStyleCss and paragraphCss map the model to CSS', () => {
		expect(textStyleCss({ fontFamily: 'Noto "Sans" JP', fontSize: 12, fontWeight: 700, italic: true, fill: '#ff0000', background: '#00ff0080', underline: true, strike: true, letterSpacing: 1.5 })).toEqual({
			'font-family': '"Noto Sans JP", sans-serif',
			'font-size': '12px',
			'font-weight': '700',
			'font-style': 'italic',
			color: '#ff0000',
			'background-color': '#00ff0080',
			'text-decoration-line': 'underline line-through',
			'text-decoration-color': '#ff0000',
			'letter-spacing': '1.5px'
		});
		expect(paragraphCss({ align: 'justify', lineHeight: 1.25 })).toMatchObject({ 'text-align': 'justify', 'text-align-last': 'left', 'line-height': '1.25', 'white-space': 'pre-wrap' });
	});
});

describe('inline text editing: IME and DOM sync edge cases', () => {
	/** The first text node in the box (single-span texts). */
	const firstText = (box: HTMLElement): Text => window.document.createTreeWalker(box, NodeFilter.SHOW_TEXT).nextNode() as Text;

	/** An IME composition: `write` changes the DOM as the browser would, then compositionend. */
	function compose(box: HTMLElement, write: () => void): void {
		box.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
		write();
		box.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', isComposing: true, bubbles: true }));
		box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
	}

	it('a composition or DOM change that changes half of a surrogate pair or a combining mark keeps whole characters', () => {
		const cases: [string, number, number, string][] = [
			// 𠮷 converted to 𠮟 (same high surrogate).
			['\u{20BB7}', 0, 2, '\u{20B9F}'],
			// 😀 replaced by 😃 (same high surrogate) between two letters.
			['a😀b', 1, 3, 'a😃b'],
			// Decomposed é replaced by decomposed è (same base letter).
			['e\u0301', 0, 2, 'e\u0300'],
			// The same mark on another letter, and the same low surrogate under another high one.
			['e\u0301', 0, 2, 'a\u0301'],
			['\u{10000}', 0, 2, '\u{1F400}']
		];
		for (const [before, start, end, after] of cases) {
			// The IME converts the selected character, or reconverts the one before the caret.
			for (const [from, to] of [
				[start, end],
				[end, end]
			] as const) {
				const h = setup(makeDoc(defaultChildren({ text: before, runs: [] })));
				const box = edit(h);
				placeCaret(box, from, to);
				compose(box, () => {
					firstText(box).data = after;
				});
				expect(box.textContent).toBe(after);
				h.interaction.endTextEdit();
				expect(h.node().text).toBe(after);
			}
			// A change the browser made without a cancellable beforeinput (input event only).
			const h = setup(makeDoc(defaultChildren({ text: before, runs: [] })));
			const box = edit(h, end);
			firstText(box).data = after;
			box.dispatchEvent(new InputEvent('input', { inputType: 'insertReplacementText', bubbles: true }));
			expect(box.textContent).toBe(after);
			h.interaction.endTextEdit();
			expect(h.node().text).toBe(after);
		}
	});

	it('composed text equal to its neighbour lands at the caret the composition started on', () => {
		const h = setup(makeDoc(defaultChildren({ text: 'ab', runs: [{ start: 1, end: 2, style: { fontWeight: 700 } }] })));
		const box = edit(h, 1);
		// The IME writes a plain "b" after the plain "a" (DOM "abb").
		compose(box, () => {
			firstText(box).data = 'ab';
		});
		h.interaction.endTextEdit();
		expect(h.node().text).toBe('abb');
		expect(h.node().runs).toEqual([{ start: 2, end: 3, style: { fontWeight: 700 } }]);
	});

	it('a typing style set at a caret applies to IME text in the middle of the text, and stays pressed during the composition', () => {
		const h = setup(makeDoc(defaultChildren({ text: 'Hi there', runs: [] })));
		const box = edit(h, 3);
		expect(h.interaction.toggleTextStyle('bold')).toBe(true);
		expect(h.interaction.getState().textStyle!.bold).toBe(true);
		let boldDuring: unknown;
		compose(box, () => {
			firstText(box).data = 'Hi にほんthere';
			// The browser moves the caret through the composed text (selectionchange).
			placeCaret(box, 6, 6);
			boldDuring = h.interaction.getState().textStyle!.bold;
		});
		expect(boldDuring).toBe(true);
		h.interaction.endTextEdit();
		expect(h.node().text).toBe('Hi にほんthere');
		expect(h.node().runs).toEqual([{ start: 3, end: 6, style: { fontWeight: 700 } }]);
	});

	it('the text never grows past MAX_TEXT_LENGTH: paste and IME are cut at a grapheme boundary', () => {
		const h = setup(makeDoc(defaultChildren({ text: 'x'.repeat(MAX_TEXT_LENGTH - 3), runs: [] })));
		const box = edit(h, MAX_TEXT_LENGTH - 3);
		const data = new DataTransfer();
		data.setData('text/plain', 'ab😀cd');
		box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
		// Room for 3 units: "ab" and not half of the emoji.
		expect(box.textContent!.length).toBe(MAX_TEXT_LENGTH - 1);
		expect(box.textContent!.endsWith('xab')).toBe(true);
		placeCaret(box, MAX_TEXT_LENGTH - 1, MAX_TEXT_LENGTH - 1);
		compose(box, () => {
			firstText(box).data += 'にほん';
		});
		expect(box.textContent!.length).toBe(MAX_TEXT_LENGTH);
		expect(box.textContent!.endsWith('abに')).toBe(true);
		h.interaction.endTextEdit();
		expect(h.node().text.length).toBe(MAX_TEXT_LENGTH);
		expect(parseDocument(h.store.get()).ok).toBe(true);
	});

	it('word deletes use the browser target range; drops take plain text; Edit-menu undo and redo step the session', () => {
		const h = setup();
		const box = edit(h, 11);
		// Alt/Ctrl+Backspace: the browser reports the word as the target range.
		const word = new InputEvent('beforeinput', { inputType: 'deleteWordBackward', bubbles: true, cancelable: true });
		const spanText = box.querySelectorAll('[data-cf-run]')[1]!.firstChild as Text;
		Object.defineProperty(word, 'getTargetRanges', { value: () => [new StaticRange({ startContainer: spanText, startOffset: 1, endContainer: spanText, endOffset: 6 })] });
		box.dispatchEvent(word);
		expect(word.defaultPrevented).toBe(true);
		expect(box.textContent).toBe('Hello ');
		// A drop: plain text only, CRLF normalised, at the selection.
		const dropped = new DataTransfer();
		dropped.setData('text/html', '<b>bold</b>');
		dropped.setData('text/plain', 'a\r\nb');
		const drop = new DragEvent('drop', { dataTransfer: dropped, bubbles: true, cancelable: true });
		box.dispatchEvent(drop);
		expect(drop.defaultPrevented).toBe(true);
		expect(box.querySelector('b')).toBeNull();
		expect(box.textContent).toBe('Hello a\nb');
		const fromDrop = new DataTransfer();
		fromDrop.setData('text/plain', '!\r');
		beforeInput(box, 'insertFromDrop', { dataTransfer: fromDrop });
		expect(box.textContent).toBe('Hello a\nb!\n');
		// Edit > Undo / Redo arrive as beforeinput history events.
		expect(beforeInput(box, 'historyUndo').defaultPrevented).toBe(true);
		expect(box.textContent).toBe('Hello a\nb');
		beforeInput(box, 'historyUndo');
		expect(box.textContent).toBe('Hello ');
		beforeInput(box, 'historyRedo');
		expect(box.textContent).toBe('Hello a\nb');
		h.interaction.endTextEdit();
		expect(h.node().text).toBe('Hello a\nb');
		expect(textLabels(h)).toEqual(['text']);
	});
});

describe('inline text editing: toolbars and focus', () => {
	it('a window blur keeps the session; focus cleared inside the window ends it', () => {
		const h = setup();
		const box = edit(h);
		const doc = window.document as Document & { hasFocus: () => boolean };
		doc.hasFocus = () => false;
		try {
			box.dispatchEvent(new FocusEvent('focusout', { relatedTarget: null, bubbles: true }));
		} finally {
			delete (doc as { hasFocus?: unknown }).hasFocus;
		}
		expect(h.interaction.textEditing).toBe('t');
		box.dispatchEvent(new FocusEvent('focusout', { relatedTarget: null, bubbles: true }));
		expect(h.interaction.textEditing).toBeNull();
	});

	it('options.keepsTextSession adds host elements that keep the session; the toolbar attribute still does', () => {
		const h = setup(undefined, { keepsTextSession: (element) => element.hasAttribute('data-keep') });
		const kept = window.document.createElement('button');
		kept.setAttribute('data-keep', '');
		window.document.body.append(kept);
		cleanups.push(() => kept.remove());
		edit(h);
		kept.focus();
		expect(h.interaction.textEditing).toBe('t');
		h.toolbar.querySelector('input')!.focus();
		expect(h.interaction.textEditing).toBe('t');
		h.outside.focus();
		expect(h.interaction.textEditing).toBeNull();
	});

	it('a press on a toolbar label text or its padding keeps the session and the selection; the label still reaches its field', async () => {
		const h = setup();
		const box = edit(h);
		placeCaret(box, 6, 11);
		const input = h.toolbar.querySelector('input')!;
		await userEvent.click(h.toolbar.querySelector('span')!);
		expect(h.interaction.textEditing).toBe('t');
		expect(window.document.activeElement).toBe(input);
		expect(h.interaction.setTextStyle({ fontSize: 30 })).toBe(true);
		// The padding, with focus on the field: focus stays there.
		await userEvent.click(h.toolbar, { position: { x: 3, y: 3 } });
		expect(h.interaction.textEditing).toBe('t');
		expect(window.document.activeElement).toBe(input);
		// And with focus in the box: it stays in the box, with the selection.
		box.focus();
		await userEvent.click(h.toolbar, { position: { x: 3, y: 3 } });
		expect(h.interaction.textEditing).toBe('t');
		expect(window.document.activeElement).toBe(box);
		expect(window.getSelection()!.toString()).toBe('world');
		h.interaction.endTextEdit();
		expect(h.node().runs).toEqual([
			{ start: 0, end: 5, style: { fontWeight: 700 } },
			{ start: 6, end: 11, style: { fontSize: 30 } }
		]);
	});

	it('Alt+F10 moves focus to the toolbar keeping the session and selection; Escape there returns to the box', async () => {
		const h = setup();
		const box = edit(h);
		placeCaret(box, 6, 11);
		await userEvent.keyboard('{Alt>}{F10}{/Alt}');
		// The first enabled control (the disabled one is skipped).
		expect(window.document.activeElement).toBe(h.toolbar.querySelectorAll('button')[1]);
		expect(h.interaction.textEditing).toBe('t');
		await userEvent.keyboard('{Tab}');
		expect(window.document.activeElement).toBe(h.toolbar.querySelector('input'));
		expect(h.interaction.textEditing).toBe('t');
		expect(h.interaction.setTextStyle({ strike: true })).toBe(true);
		const leaked = h.leaked.length;
		await userEvent.keyboard('{Escape}');
		expect(h.leaked.length).toBe(leaked);
		expect(window.document.activeElement).toBe(box);
		expect(h.interaction.textEditing).toBe('t');
		expect(window.getSelection()!.toString()).toBe('world');
		await userEvent.keyboard('{Escape}');
		expect(h.interaction.textEditing).toBeNull();
		expect(h.node().runs).toEqual([
			{ start: 0, end: 5, style: { fontWeight: 700 } },
			{ start: 6, end: 11, style: { strike: true } }
		]);
	});

	it('no highlight works over a base highlight, on a selection and at a caret; invalid style values are made valid or refused', async () => {
		const h = setup(makeDoc(defaultChildren({ text: 'Hello world', runs: [], base: { fontFamily: 'Inter', fontSize: 20, fontWeight: 400, italic: false, fill: '#000000', background: '#ff0000', letterSpacing: 0 } })));
		const box = edit(h);
		placeCaret(box, 0, 5);
		expect(h.interaction.getState().textStyle!.background).toBe('#ff0000');
		expect(h.interaction.setTextStyle({ background: null })).toBe(true);
		expect(h.interaction.getState().textStyle!.background).toBeNull();
		// At a caret after "world": the typing style has no highlight.
		placeCaret(box, 11, 11);
		expect(h.interaction.setTextStyle({ background: null })).toBe(true);
		expect(h.interaction.getState().textStyle!.background).toBeNull();
		await userEvent.keyboard('!');
		// Sizes are clamped, invalid values refused.
		placeCaret(box, 6, 11);
		expect(h.interaction.setTextStyle({ fontSize: 0 })).toBe(true);
		expect(h.interaction.getState().textStyle!.fontSize).toBe(1);
		expect(h.interaction.setTextStyle({ fill: 'red' })).toBe(false);
		h.interaction.endTextEdit();
		expect(h.node().runs).toEqual([
			{ start: 0, end: 5, style: { background: NO_BACKGROUND } },
			{ start: 6, end: 11, style: { fontSize: 1 } },
			{ start: 11, end: 12, style: { background: NO_BACKGROUND } }
		]);
		expect(parseDocument(h.store.get()).ok).toBe(true);
	});

	it('locked text nodes take no style commands, so they give no toolbar state', () => {
		const bold = { fontFamily: 'Inter', fontSize: 20, fontWeight: 700, italic: false, fill: '#000000', letterSpacing: 0 };
		const h = setup(makeDoc([text('t', { x: 100, y: 100 }, { runs: [] }), text('locked', { x: 300, y: 300 }, { locked: true, base: bold })]));
		h.interaction.setSelection(['locked']);
		expect(h.interaction.getState().textStyle).toBeNull();
		expect(h.interaction.toggleTextStyle('bold')).toBe(false);
		// With an unlocked one: its state only (the locked bold one does not make it mixed).
		h.interaction.setSelection(['t', 'locked']);
		expect(h.interaction.getState().textStyle!.bold).toBe(false);
	});

	it('prevents native HTML paste during IME composition and widens word-delete to grapheme boundaries', () => {
		const h = setup(makeDoc([text('t', { x: 100, y: 100 }, { text: 'a 👋🏽 b', runs: [] })]));
		const box = edit(h);
		box.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }));
		const pasteData = new DataTransfer();
		pasteData.setData('text/html', '<b>injected</b>');
		pasteData.setData('text/plain', 'injected');
		const paste = new ClipboardEvent('paste', { clipboardData: pasteData, cancelable: true });
		box.dispatchEvent(paste);
		expect(paste.defaultPrevented).toBe(true);
		expect(box.querySelector('b')).toBeNull();
		box.dispatchEvent(new CompositionEvent('compositionend', { data: '' }));

		// Position caret mid-emoji (index 4 inside the skin-tone emoji cluster [2..6]) and deleteWordBackward [1..4].
		placeCaret(box, 4, 4);
		const textNode = box.querySelector('span')?.firstChild;
		expect(textNode).toBeTruthy();
		const target = new StaticRange({ startContainer: textNode!, startOffset: 1, endContainer: textNode!, endOffset: 4 });
		box.dispatchEvent(
			new InputEvent('beforeinput', {
				inputType: 'deleteWordBackward',
				cancelable: true,
				targetRanges: [target]
			})
		);
		h.interaction.endTextEdit();
		// Grapheme widening deletes the space and entire 👋🏽 cluster, leaving valid UTF-16 without orphan surrogates.
		expect(h.node().text).toBe('a b');
	});

	it('textToolbarRoot scopes Alt+F10 and keep-session matching to one studio instance', async () => {
		const rootA = window.document.createElement('div');
		const barA = window.document.createElement('div');
		barA.setAttribute(TEXT_TOOLBAR_ATTR, '');
		const btnA = window.document.createElement('button');
		btnA.type = 'button';
		btnA.textContent = 'Bold A';
		barA.append(btnA);
		rootA.append(barA);

		const rootB = window.document.createElement('div');
		const barB = window.document.createElement('div');
		barB.setAttribute(TEXT_TOOLBAR_ATTR, '');
		const btnB = window.document.createElement('button');
		btnB.type = 'button';
		btnB.textContent = 'Bold B';
		barB.append(btnB);
		rootB.append(barB);

		window.document.body.prepend(rootA);
		window.document.body.append(rootB);
		cleanups.push(() => {
			rootA.remove();
			rootB.remove();
		});

		const h = setup(undefined, { textToolbarRoot: () => rootB });
		// Move h's toolbar out of scope too so Alt+F10 only sees barB (barA precedes it in DOM).
		h.toolbar.removeAttribute(TEXT_TOOLBAR_ATTR);
		const box = edit(h);
		placeCaret(box, 0, 5);
		await userEvent.keyboard('{Alt>}{F10}{/Alt}');
		expect(window.document.activeElement).toBe(btnB);
		expect(h.interaction.textEditing).toBe('t');
		// Moving focus to Studio A's toolbar must NOT keep Studio B's session open.
		btnA.focus();
		expect(h.interaction.textEditing).toBeNull();
	});
});
