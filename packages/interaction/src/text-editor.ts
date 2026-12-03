import {
	MAX_TEXT_LENGTH,
	NO_BACKGROUND,
	applyTextStyle,
	graphemeCeil,
	graphemeFloor,
	nextGrapheme,
	normalizeNewlines,
	normalizeRuns,
	previousGrapheme,
	replaceTextRange,
	sanitizeTextStylePatch,
	styleAt,
	textStyleState,
	togglePatch,
	type Matrix,
	type ParagraphStyle,
	type RichTextInput,
	type TextNode,
	type TextRun,
	type TextStyle,
	type TextStylePatch,
	type TextStyleState,
	type TextToggle
} from '@canvasforge/core';
import { applyCss, domToOffset, offsetToDom, paragraphCss, readDomText, renderRichText, textStyleCss } from './text-dom.js';

/** Why an inline text editor asks to finish (see {@link TextEditorOptions.onFinish}). */
export type TextEditorFinish = 'escape' | 'enter' | 'blur';

/** A model range `[start, end)` of the edited text (UTF-16 offsets, `start <= end`). */
export interface TextRange {
	start: number;
	end: number;
}

/** Options of {@link createTextEditor}. */
export interface TextEditorOptions {
	/** Element the editable box is appended to (the interaction viewport, laid over the canvas). */
	host: HTMLElement;
	/** The text node as editing starts (text, runs, base, paragraph, box size). */
	node: TextNode;
	/** Accessible name (`aria-label`) of the editable box. */
	label: string;
	/**
	 * Whether focus moving to `element` keeps the session open (a host
	 * toolbar's controls), in addition to elements inside an element with
	 * `data-cf-text-toolbar` ({@link TEXT_TOOLBAR_ATTR}), which always do.
	 */
	keepsSession?: ((element: Element) => boolean) | undefined;
	/**
	 * The toolbar Alt+F10 moves focus into (its first enabled control).
	 * Default: the first element with `data-cf-text-toolbar` inside {@link toolbarRoot} (or the document).
	 */
	toolbar?: (() => Element | null) | undefined;
	/**
	 * Root element scoping `[data-cf-text-toolbar]` lookup and keep-session
	 * matching so multiple editor instances on the same page do not collide.
	 */
	toolbarRoot?: (() => Element | null) | undefined;
	/**
	 * The user asked to finish: Escape or Ctrl/Cmd+Enter (outside an IME
	 * composition), or focus left the box for something that does not keep
	 * the session. The owner commits and destroys the editor.
	 */
	onFinish: (reason: TextEditorFinish) => void;
	/** Text, runs, selection or typing style changed (publish state). */
	onChange?: (() => void) | undefined;
	/** Colour of the box outline (with a halo). */
	outline?: { stroke: string; halo: string } | undefined;
}

/** An inline rich-text editor over one text node. See {@link createTextEditor}. */
export interface TextEditor {
	/** The editable element (`contenteditable`, `role="textbox"`). */
	readonly element: HTMLDivElement;
	/** Current text. */
	readonly text: string;
	/** Current runs (normalised). */
	readonly runs: readonly TextRun[];
	/** Whether an edit was applied since editing started (an IME composition counts once it ends). */
	readonly dirty: boolean;
	/** Whether an IME composition is in progress. */
	readonly composing: boolean;
	/** The model selection (kept while focus is on a toolbar). */
	getSelection(): TextRange;
	/** Select `[start, end)`; the DOM selection follows when the box has focus (or `focus` is true). */
	setSelection(start: number, end: number, focus?: boolean): void;
	/** Put the caret at the text position under a client point (falls back to selecting everything). */
	caretAtPoint(clientX: number, clientY: number): void;
	/** Lay the box over the node: its world matrix (node px to scene px) and CSS px per scene px. */
	place(node: TextNode, worldMatrix: Matrix, displayScale: number): void;
	/** Effective style of the selection, or the typing style at a collapsed caret. */
	styleState(): TextStyleState;
	/** Apply a style patch to the selection (or the typing style at a collapsed caret). Refused during a composition. */
	setTextStyle(patch: TextStylePatch): boolean;
	/** Toggle bold, italic, underline or strike on the selection (or the typing style). Refused during a composition. */
	toggle(toggle: TextToggle): boolean;
	/**
	 * Replace the selection with plain `value` (CRLF normalised) as one edit,
	 * like a paste, and put the caret after it (CF-209 placeholders). Refused
	 * during a composition and for an empty value.
	 */
	insertText(value: string): boolean;
	/** Step back through this session's edits. */
	undo(): boolean;
	/** Step forward again. */
	redo(): boolean;
	/** Pick up text the browser put in the DOM that the model has not seen yet (a composition still running). */
	syncFromDom(): boolean;
	/** Focus the box, restoring the model selection. */
	focus(): void;
	/** Remove the box and every listener. Idempotent. */
	destroy(): void;
}

/** Elements inside an element with this attribute keep a session open (see {@link TextEditorOptions.keepsSession}). */
export const TEXT_TOOLBAR_ATTR = 'data-cf-text-toolbar';
/** Data attribute of the editable box. */
export const TEXT_EDITOR_ATTR = 'data-cf-text-editor';

interface Snapshot {
	text: string;
	runs: TextRun[];
	selection: TextRange;
}

type EditKind = 'typing' | 'delete' | 'other';

const defaultKeepsSession = (element: Element, root: Element | null): boolean => {
	const bar = element.closest(`[${TEXT_TOOLBAR_ATTR}]`);
	return bar !== null && (root === null || root.contains(bar));
};

/**
 * Create the inline rich-text editor of plan decision D8 (CF-204): a
 * visible `contenteditable` box laid over the text node (its world matrix as
 * the CSS transform, width = node width, fonts and paragraph metrics from
 * the node), whose DOM holds one span per styled span of the text (see
 * `renderRichText`). The model (text and runs) is the source of truth:
 *
 * - Typing, Enter / Shift+Enter (a `\n`), deletions, paste and drop
 *   (plain text only, CRLF normalised) are taken from `beforeinput`
 *   (cancelled) and applied with core `replaceTextRange`, then the DOM is
 *   re-rendered from the model and the caret restored. Backspace and Delete
 *   remove whole grapheme clusters; inserted text takes the style of the run
 *   it extends, or the typing style set at the caret.
 * - IME: between `compositionstart` and `compositionend` the browser owns the
 *   DOM; nothing is re-rendered, committed or rewritten, and keys (Enter,
 *   Escape; `isComposing` or keyCode 229) belong to the IME. At
 *   `compositionend` the composed text is read back from the DOM, diffed
 *   against the model and applied as one edit.
 * - Ctrl/Cmd+B, I, U toggle bold, italic, underline (on the selection, or as
 *   the typing style at a collapsed caret); Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z and
 *   Ctrl+Y step through this session's own history (the browser's native
 *   contenteditable undo cannot follow DOM re-renders, so it is replaced;
 *   typing coalesces until the caret moves or another kind of edit happens).
 * - Escape and Ctrl/Cmd+Enter call `onFinish`; so does focus leaving the box,
 *   unless it goes to an element `keepsSession` accepts (a toolbar), or the
 *   window itself lost focus. Every key event stops propagating at the box,
 *   so no host or canvas shortcut sees keys typed into it.
 * - Toolbars: Alt+F10 moves focus to the toolbar's first enabled control
 *   (the session and the text selection stay); Escape there brings focus
 *   back to the box with the selection. A mouse press on a toolbar's
 *   non-focusable parts (label text, gaps) does not move focus, so it never
 *   ends the session; a press on a label still reaches its field.
 */
export function createTextEditor(options: TextEditorOptions): TextEditor {
	const { host } = options;
	const doc = host.ownerDocument;
	const hostKeepsSession = options.keepsSession;
	const keepsSession = (target: Element): boolean => defaultKeepsSession(target, options.toolbarRoot?.() ?? null) || (hostKeepsSession?.(target) ?? false);
	let base: TextStyle = options.node.base;
	let paragraph: ParagraphStyle = options.node.paragraph;
	let text = options.node.text;
	let runs: TextRun[] = normalizeRuns({ text, base, runs: options.node.runs });
	let selection: TextRange = { start: 0, end: 0 };
	/** Style of the next typed text at `typing.at` (set by a toggle or patch at a collapsed caret). */
	let typing: { at: number; style: TextStyle } | null = null;
	let composing = false;
	/** The model selection when the running IME composition started (the composition replaces it). */
	let compositionAnchor: TextRange | null = null;
	let dirty = false;
	let destroyed = false;
	/** A press inside the box is placing the caret: do not restore the saved selection on focus. */
	let pointerFocus = false;
	const undoStack: Snapshot[] = [];
	const redoStack: Snapshot[] = [];
	let lastKind: EditKind | null = null;
	let placedKey = '';

	const element = doc.createElement('div');
	element.setAttribute('contenteditable', 'true');
	element.setAttribute('role', 'textbox');
	element.setAttribute('aria-multiline', 'true');
	element.setAttribute('aria-label', options.label);
	element.setAttribute('spellcheck', 'false');
	element.setAttribute('autocapitalize', 'off');
	element.setAttribute('autocorrect', 'off');
	element.setAttribute('translate', 'no');
	element.setAttribute(TEXT_EDITOR_ATTR, '');
	element.style.cssText =
		'position:absolute;left:0;top:0;margin:0;padding:0;border:0;box-sizing:content-box;transform-origin:0 0;' +
		'background:transparent;cursor:text;user-select:text;-webkit-user-select:text;touch-action:auto;pointer-events:auto;overflow:visible;';
	host.append(element);

	function model(): RichTextInput {
		return { text, base, runs };
	}

	function changed(): void {
		options.onChange?.();
	}

	function hasFocus(): boolean {
		return doc.activeElement === element;
	}

	// ------------------------------------------------------------ DOM sync

	function render(): void {
		// Never touch the DOM mid-composition; compositionend re-renders.
		if (composing) return;
		renderRichText(element, model());
		if (hasFocus()) writeDomSelection();
	}

	function writeDomSelection(): void {
		const sel = doc.getSelection();
		if (!sel) return;
		const start = offsetToDom(element, selection.start);
		const end = selection.end === selection.start ? start : offsetToDom(element, selection.end);
		const range = doc.createRange();
		range.setStart(start.node, start.offset);
		range.setEnd(end.node, end.offset);
		sel.removeAllRanges();
		sel.addRange(range);
	}

	/** The DOM selection as model offsets, or `null` when it is not inside the box. */
	function readDomSelection(): TextRange | null {
		const sel = doc.getSelection();
		if (!sel || sel.rangeCount === 0) return null;
		const range = sel.getRangeAt(0);
		if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return null;
		const a = domToOffset(element, range.startContainer, range.startOffset);
		const b = domToOffset(element, range.endContainer, range.endOffset);
		return { start: Math.min(a, b), end: Math.max(a, b) };
	}

	function setSelectionModel(next: TextRange): void {
		const clamp = (value: number): number => Math.max(0, Math.min(text.length, value));
		const range = { start: clamp(Math.min(next.start, next.end)), end: clamp(Math.max(next.start, next.end)) };
		if (range.start === selection.start && range.end === selection.end) return;
		selection = range;
		if (typing !== null && !(range.start === range.end && range.start === typing.at)) typing = null;
		lastKind = null;
		changed();
	}

	// --------------------------------------------------------------- edits

	function snapshot(): Snapshot {
		return { text, runs, selection: { ...selection } };
	}

	function record(kind: EditKind): void {
		if (!(kind === 'typing' && lastKind === 'typing')) undoStack.push(snapshot());
		redoStack.length = 0;
		lastKind = kind;
	}

	/** Replace `[start, end)` with `insert` as one edit of `kind`; the caret goes after the insertion. */
	function edit(start: number, end: number, insert: string, kind: EditKind): void {
		const low = Math.min(start, end);
		const high = Math.max(start, end);
		let value = insert;
		const room = MAX_TEXT_LENGTH - (text.length - (high - low));
		if (value.length > room) value = room > 0 ? value.slice(0, graphemeFloor(value, room)) : '';
		if (value.length === 0 && low === high) return;
		const style = value.length > 0 && typing !== null && low === high && low === typing.at ? typing.style : undefined;
		record(kind);
		const result = replaceTextRange(model(), low, high, value, style);
		text = result.text;
		runs = result.runs;
		typing = null;
		dirty = true;
		selection = { start: result.end, end: result.end };
		render();
		lastKind = kind;
		changed();
	}

	function restore(state: Snapshot): void {
		text = state.text;
		runs = state.runs;
		selection = { ...state.selection };
		typing = null;
		dirty = true;
		lastKind = null;
		render();
		changed();
	}

	function undo(): boolean {
		if (composing) return false;
		const previous = undoStack.pop();
		if (!previous) return false;
		redoStack.push(snapshot());
		restore(previous);
		return true;
	}

	function redo(): boolean {
		if (composing) return false;
		const next = redoStack.pop();
		if (!next) return false;
		undoStack.push(snapshot());
		restore(next);
		return true;
	}

	/** The style state at the selection (typing style at a collapsed caret). */
	function styleState(): TextStyleState {
		if (selection.start === selection.end && typing !== null && typing.at === selection.start) {
			return textStyleState({ text: '', base: typing.style, runs: [] }, 0, 0);
		}
		return textStyleState(model(), selection.start, selection.end);
	}

	function setTextStyle(input: TextStylePatch): boolean {
		if (composing || destroyed) return false;
		const patch = sanitizeTextStylePatch(input);
		if (Object.keys(patch).length === 0) return false;
		if (selection.start === selection.end) {
			const current: Record<string, unknown> = { ...(typing !== null && typing.at === selection.start ? typing.style : styleAt(model(), selection.start)) };
			for (const [key, value] of Object.entries(patch)) {
				if (value === null) {
					// No highlight is transparent over a base background (as applyTextStyle writes it).
					const fallback = key === 'background' ? (textStyleState({ text: '', base, runs: [] }, 0, 0).background === null ? undefined : NO_BACKGROUND) : (base as unknown as Record<string, unknown>)[key];
					if (fallback === undefined) delete current[key];
					else current[key] = fallback;
				} else current[key] = value;
			}
			typing = { at: selection.start, style: current as unknown as TextStyle };
			changed();
			return true;
		}
		const next = applyTextStyle(model(), selection.start, selection.end, patch);
		if (JSON.stringify(next) === JSON.stringify(runs)) return true;
		record('other');
		runs = next;
		dirty = true;
		lastKind = null;
		render();
		changed();
		return true;
	}

	function insertText(value: string): boolean {
		if (composing || destroyed) return false;
		const plain = normalizeNewlines(value);
		if (plain.length === 0) return false;
		edit(selection.start, selection.end, plain, 'other');
		return true;
	}

	function toggle(which: TextToggle): boolean {
		const state = styleState();
		return setTextStyle(togglePatch(which, state[which] !== true));
	}

	/**
	 * Diff the DOM text against the model and apply the difference as one
	 * edit (after a composition). The changed range is anchored on the
	 * selection the composition started on (so composed text equal to its
	 * neighbour lands at the caret) and widened to whole graphemes of the
	 * model, so a changed half of a surrogate pair or a new combining mark
	 * never loses text. The text stays within {@link MAX_TEXT_LENGTH}.
	 */
	function syncFromDom(): boolean {
		const domText = normalizeNewlines(readDomText(element));
		if (domText === text) return false;
		const max = Math.min(domText.length, text.length);
		let prefix = 0;
		while (prefix < max && domText.charCodeAt(prefix) === text.charCodeAt(prefix)) prefix++;
		if (compositionAnchor !== null) prefix = Math.min(prefix, compositionAnchor.start);
		prefix = graphemeFloor(text, prefix);
		let suffix = 0;
		while (suffix < max - prefix && domText.charCodeAt(domText.length - 1 - suffix) === text.charCodeAt(text.length - 1 - suffix)) suffix++;
		if (compositionAnchor !== null) suffix = Math.min(suffix, Math.max(0, text.length - compositionAnchor.end));
		const end = Math.max(prefix, graphemeCeil(text, text.length - suffix));
		suffix = text.length - end;
		const caret = readDomSelection();
		let inserted = domText.slice(prefix, domText.length - suffix);
		const room = MAX_TEXT_LENGTH - (text.length - (end - prefix));
		if (inserted.length > room) inserted = room > 0 ? inserted.slice(0, graphemeFloor(inserted, room)) : '';
		const style = typing !== null && typing.at === prefix ? typing.style : undefined;
		record('other');
		const result = replaceTextRange(model(), prefix, end, inserted, style);
		text = result.text;
		runs = result.runs;
		typing = null;
		dirty = true;
		lastKind = null;
		// The DOM already shows the new text: keep the browser's caret when it is inside the box.
		selection = caret !== null && result.text === domText ? caret : { start: result.end, end: result.end };
		changed();
		return true;
	}

	// -------------------------------------------------------------- events

	function targetRange(event: InputEvent): TextRange | null {
		const ranges = typeof event.getTargetRanges === 'function' ? event.getTargetRanges() : [];
		const first = ranges[0];
		if (!first) return null;
		const a = domToOffset(element, first.startContainer, first.startOffset);
		const b = domToOffset(element, first.endContainer, first.endOffset);
		return { start: Math.min(a, b), end: Math.max(a, b) };
	}

	function onBeforeInput(event: InputEvent): void {
		if (destroyed) return;
		// IME composition: the browser owns the DOM until compositionend.
		if (composing || event.isComposing || event.inputType === 'insertCompositionText' || event.inputType === 'deleteCompositionText' || event.inputType === 'insertFromComposition') return;
		event.preventDefault();
		const current = readDomSelection() ?? selection;
		if (current.start !== selection.start || current.end !== selection.end) setSelectionModel(current);
		const { start, end } = selection;
		const collapsed = start === end;
		const plain = (): string => normalizeNewlines(event.dataTransfer?.getData('text/plain') ?? event.data ?? '');
		switch (event.inputType) {
			case 'insertText':
			case 'insertReplacementText': {
				const range = event.inputType === 'insertReplacementText' ? (targetRange(event) ?? selection) : selection;
				edit(range.start, range.end, plain(), collapsed && event.inputType === 'insertText' ? 'typing' : 'other');
				return;
			}
			case 'insertLineBreak':
			case 'insertParagraph':
				edit(start, end, '\n', 'other');
				return;
			case 'insertFromPaste':
			case 'insertFromPasteAsQuotation':
			case 'insertFromDrop':
			case 'insertFromYank':
				edit(start, end, plain(), 'other');
				return;
			case 'deleteContentBackward':
				if (collapsed) edit(previousGrapheme(text, start), start, '', 'delete');
				else edit(start, end, '', 'delete');
				return;
			case 'deleteContentForward':
				if (collapsed) edit(start, nextGrapheme(text, start), '', 'delete');
				else edit(start, end, '', 'delete');
				return;
			case 'historyUndo':
				undo();
				return;
			case 'historyRedo':
				redo();
				return;
			case 'formatBold':
				toggle('bold');
				return;
			case 'formatItalic':
				toggle('italic');
				return;
			case 'formatUnderline':
				toggle('underline');
				return;
			case 'formatStrikeThrough':
				toggle('strike');
				return;
			default:
				if (event.inputType.startsWith('delete')) {
					// Word / line deletions: the browser's target range, widened to whole graphemes.
					const range = collapsed ? targetRange(event) : selection;
					if (range && range.end > range.start) edit(graphemeFloor(text, range.start), graphemeCeil(text, range.end), '', 'delete');
				}
			// Other formatting commands (font name, justify, lists…) are not part of the model.
		}
	}

	function onInput(): void {
		if (destroyed || composing) return;
		// Something the browser applied without a cancellable beforeinput: take it into the model.
		if (syncFromDom()) render();
	}

	function onPaste(event: ClipboardEvent): void {
		event.preventDefault();
		if (destroyed || composing) return;
		const current = readDomSelection() ?? selection;
		setSelectionModel(current);
		edit(selection.start, selection.end, normalizeNewlines(event.clipboardData?.getData('text/plain') ?? ''), 'other');
	}

	function onDrop(event: DragEvent): void {
		// Drops would move DOM nodes around; only plain text is taken, at the current selection.
		event.preventDefault();
		if (destroyed || composing) return;
		edit(selection.start, selection.end, normalizeNewlines(event.dataTransfer?.getData('text/plain') ?? ''), 'other');
	}

	function onCompositionStart(): void {
		if (destroyed) return;
		const current = readDomSelection();
		if (current !== null) setSelectionModel(current);
		compositionAnchor = { ...selection };
		composing = true;
		lastKind = null;
		changed();
	}

	function onCompositionEnd(): void {
		if (destroyed) return;
		composing = false;
		syncFromDom();
		compositionAnchor = null;
		render();
		changed();
	}

	function onKeydown(event: KeyboardEvent): void {
		// No key typed into the box reaches the canvas or host shortcuts.
		event.stopPropagation();
		if (destroyed) return;
		// The IME owns keys during a composition (Enter confirms it, Escape cancels it).
		if (composing || event.isComposing || event.keyCode === 229) return;
		const mod = event.ctrlKey || event.metaKey;
		if (event.key === 'Escape' && !mod && !event.altKey) {
			event.preventDefault();
			options.onFinish('escape');
			return;
		}
		if (event.key === 'Enter' && mod) {
			event.preventDefault();
			options.onFinish('enter');
			return;
		}
		if (event.key === 'F10' && event.altKey && !mod) {
			if (focusToolbar()) event.preventDefault();
			return;
		}
		if (!mod || event.altKey) return;
		const key = event.key.toLowerCase();
		const handled =
			key === 'b' && !event.shiftKey
				? (toggle('bold'), true)
				: key === 'i' && !event.shiftKey
					? (toggle('italic'), true)
					: key === 'u' && !event.shiftKey
						? (toggle('underline'), true)
						: key === 'z'
							? (event.shiftKey ? redo() : undo(), true)
							: key === 'y' && event.ctrlKey && !event.shiftKey
								? (redo(), true)
								: false;
		if (handled) event.preventDefault();
	}

	const stop = (event: Event): void => event.stopPropagation();

	/** Focus the toolbar's first enabled control (Alt+F10). Returns whether one took focus. */
	function focusToolbar(): boolean {
		const scope = options.toolbarRoot?.() ?? doc;
		const toolbar = options.toolbar ? options.toolbar() : scope.querySelector(`[${TEXT_TOOLBAR_ATTR}]`);
		if (!toolbar) return false;
		for (const control of toolbar.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex]')) {
			if (control.matches(':disabled') || control.tabIndex < 0 || !keepsSession(control)) continue;
			control.focus();
			if (doc.activeElement === control) return true;
		}
		return false;
	}

	/** Escape on a toolbar control: back to the box, with the selection the toolbar was editing. */
	function onDocumentKeydown(event: KeyboardEvent): void {
		if (destroyed || event.key !== 'Escape' || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
		const target = event.target;
		if (!(target instanceof Element) || element.contains(target) || !keepsSession(target)) return;
		event.preventDefault();
		event.stopPropagation();
		api.focus();
	}

	/**
	 * A press on a toolbar's label text or the gaps between its controls would
	 * move focus to the page body and end the session: keep focus where it is.
	 * Fields still take focus, and a label click still reaches its field.
	 */
	function onDocumentMouseDown(event: MouseEvent): void {
		if (destroyed || event.button !== 0) return;
		const target = event.target;
		if (!(target instanceof Element) || element.contains(target) || !keepsSession(target)) return;
		if (target.closest('input, select, textarea, [contenteditable]:not([contenteditable="false"])') !== null) return;
		event.preventDefault();
		// With the press prevented the browser no longer focuses a label's field: do it here.
		const control = target.closest('label')?.control;
		if (control instanceof HTMLElement && !control.matches(':disabled') && keepsSession(control)) control.focus();
	}

	function onSelectionChange(): void {
		// During a composition the browser moves the caret through the composed text: the model
		// selection (and a typing style set at it) stays where the composition started.
		if (destroyed || composing || !hasFocus()) return;
		const current = readDomSelection();
		if (current !== null) setSelectionModel(current);
	}

	function onFocus(): void {
		if (destroyed) return;
		const fromPointer = pointerFocus;
		pointerFocus = false;
		// Back from a toolbar: show the selection the toolbar was editing.
		if (!fromPointer) writeDomSelection();
	}

	function onFocusOut(event: FocusEvent): void {
		if (destroyed) return;
		const next = event.relatedTarget;
		if (next instanceof Node && element.contains(next)) return;
		if (next instanceof Element && keepsSession(next)) return;
		// The window lost focus (another app or tab): the box gets it back when the user returns.
		if (next === null && !doc.hasFocus()) return;
		options.onFinish('blur');
	}

	/** Focus moved from a toolbar to anything that does not keep the session. */
	function onDocumentFocusIn(event: FocusEvent): void {
		if (destroyed) return;
		const target = event.target;
		if (!(target instanceof Node) || element.contains(target)) return;
		if (target instanceof Element && keepsSession(target)) return;
		options.onFinish('blur');
	}

	/** Focus left a toolbar for nothing (the page body). */
	function onDocumentFocusOut(event: FocusEvent): void {
		if (destroyed) return;
		const target = event.target;
		if (!(target instanceof Element) || element.contains(target) || !keepsSession(target)) return;
		if (event.relatedTarget === null && doc.hasFocus()) options.onFinish('blur');
	}

	function onPointerDown(event: PointerEvent): void {
		if (!hasFocus()) pointerFocus = true;
		event.stopPropagation();
	}

	element.addEventListener('beforeinput', onBeforeInput);
	element.addEventListener('input', onInput);
	element.addEventListener('paste', onPaste);
	element.addEventListener('drop', onDrop);
	element.addEventListener('compositionstart', onCompositionStart);
	element.addEventListener('compositionend', onCompositionEnd);
	element.addEventListener('keydown', onKeydown);
	element.addEventListener('keyup', stop);
	element.addEventListener('keypress', stop);
	element.addEventListener('focus', onFocus);
	element.addEventListener('focusout', onFocusOut);
	element.addEventListener('pointerdown', onPointerDown);
	element.addEventListener('dblclick', stop);
	doc.addEventListener('selectionchange', onSelectionChange);
	doc.addEventListener('focusin', onDocumentFocusIn, true);
	doc.addEventListener('focusout', onDocumentFocusOut, true);
	doc.addEventListener('keydown', onDocumentKeydown, true);
	doc.addEventListener('mousedown', onDocumentMouseDown, true);

	applyCss(element, paragraphCss(paragraph));
	render();

	const api: TextEditor = {
		element,
		get text() {
			return text;
		},
		get runs() {
			return runs;
		},
		get dirty() {
			return dirty;
		},
		get composing() {
			return composing;
		},
		getSelection: () => ({ ...selection }),
		setSelection(start, end, focus = false) {
			if (destroyed) return;
			setSelectionModel({ start, end });
			if (focus && !hasFocus()) {
				pointerFocus = false;
				element.focus({ preventScroll: true });
			}
			if (hasFocus()) writeDomSelection();
		},
		caretAtPoint(clientX, clientY) {
			if (destroyed) return;
			const position = (doc as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }).caretPositionFromPoint?.(clientX, clientY);
			const range = position ? null : doc.caretRangeFromPoint?.(clientX, clientY);
			const node = position?.offsetNode ?? range?.startContainer;
			const offset = position?.offset ?? range?.startOffset ?? 0;
			if (node && element.contains(node)) {
				const at = domToOffset(element, node, offset);
				api.setSelection(at, at, true);
			} else api.setSelection(0, text.length, true);
		},
		place(node, matrix, displayScale) {
			if (destroyed) return;
			const styleChanged = node.base !== base || node.paragraph !== paragraph;
			base = node.base;
			paragraph = node.paragraph;
			const [a, b, c, d, tx, ty] = matrix;
			const s = displayScale;
			const height = node.autoHeight || node.height === undefined ? 'auto' : `${node.height}px`;
			// Outline 1.5 CSS px wide whatever the zoom and scale (the box is scaled by its transform).
			const unit = Math.hypot(a, b) * s || 1;
			const key = [a, b, c, d, tx, ty, s, node.width, height].join('|');
			if (key !== placedKey) {
				placedKey = key;
				element.style.transform = `matrix(${a * s}, ${b * s}, ${c * s}, ${d * s}, ${tx * s}, ${ty * s})`;
				element.style.width = `${Math.max(0, node.width)}px`;
				element.style.height = height;
				element.style.minHeight = height === 'auto' ? '' : height;
				const outline = options.outline ?? { stroke: '#1d3a9e', halo: '#ffffff' };
				element.style.outline = `${1.5 / unit}px solid ${outline.stroke}`;
				element.style.boxShadow = `0 0 0 ${3 / unit}px ${outline.halo}`;
			}
			if (styleChanged) {
				applyCss(element, paragraphCss(paragraph));
				// The box's own font gives the empty last line its height; decorations and backgrounds stay on the spans.
				const css = textStyleCss(base);
				delete css['background-color'];
				delete css['text-decoration-line'];
				applyCss(element, css);
				runs = normalizeRuns({ text, base, runs });
				render();
			}
		},
		styleState,
		setTextStyle,
		toggle,
		insertText,
		undo,
		redo,
		syncFromDom,
		focus() {
			if (destroyed) return;
			pointerFocus = false;
			element.focus({ preventScroll: true });
		},
		destroy() {
			if (destroyed) return;
			destroyed = true;
			element.removeEventListener('beforeinput', onBeforeInput);
			element.removeEventListener('input', onInput);
			element.removeEventListener('paste', onPaste);
			element.removeEventListener('drop', onDrop);
			element.removeEventListener('compositionstart', onCompositionStart);
			element.removeEventListener('compositionend', onCompositionEnd);
			element.removeEventListener('keydown', onKeydown);
			element.removeEventListener('keyup', stop);
			element.removeEventListener('keypress', stop);
			element.removeEventListener('focus', onFocus);
			element.removeEventListener('focusout', onFocusOut);
			element.removeEventListener('pointerdown', onPointerDown);
			element.removeEventListener('dblclick', stop);
			doc.removeEventListener('selectionchange', onSelectionChange);
			doc.removeEventListener('focusin', onDocumentFocusIn, true);
			doc.removeEventListener('focusout', onDocumentFocusOut, true);
			doc.removeEventListener('keydown', onDocumentKeydown, true);
			doc.removeEventListener('mousedown', onDocumentMouseDown, true);
			element.remove();
		}
	};
	// The base style on the box (first place() call re-applies it with the geometry).
	{
		const css = textStyleCss(base);
		delete css['background-color'];
		delete css['text-decoration-line'];
		applyCss(element, css);
	}
	return api;
}
