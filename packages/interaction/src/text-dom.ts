import { resolveSpans, type ParagraphStyle, type RichTextInput, type TextStyle } from '@canvasforge/core';

/**
 * Text <-> DOM model of the inline text editor (CF-204). The editable element
 * holds one `<span data-cf-run>` per styled span of the text (core
 * `resolveSpans`: adjacent equal styles merged), line breaks as literal `\n`
 * characters (the element uses `white-space: pre-wrap`), and one trailing
 * `<br data-cf-end>` so an empty text or a trailing line break still gets a
 * line box. The DOM text, read back by {@link readDomText}, is exactly the
 * model text, so a DOM position maps to a UTF-16 offset by counting.
 */

/** Data attribute of a span holding one styled span of the text. */
export const RUN_ATTR = 'data-cf-run';
/** Data attribute of the trailing line-box `<br>`. */
export const END_ATTR = 'data-cf-end';

/** Characters that must not appear unquoted in a CSS `font-family` string. */
const FAMILY_UNSAFE = /["\\\n\r\f]/gu;

/** `font-family` of a style: the family quoted, with `sans-serif` as the fallback (like the renderer's canvas font). */
export function cssFontFamily(family: string): string {
	return `"${family.replace(FAMILY_UNSAFE, '')}", sans-serif`;
}

/**
 * CSS declarations (property -> value) drawing one text style: font
 * family/size/weight/style, colour, background, underline / line-through and
 * letter spacing, all in node-local px (the editor element carries the
 * node's world matrix as its CSS transform). Pure.
 */
export function textStyleCss(style: TextStyle): Record<string, string> {
	const decorations = [style.underline === true ? 'underline' : '', style.strike === true ? 'line-through' : ''].filter(Boolean);
	return {
		'font-family': cssFontFamily(style.fontFamily),
		'font-size': `${style.fontSize}px`,
		'font-weight': String(style.fontWeight),
		'font-style': style.italic ? 'italic' : 'normal',
		color: style.fill,
		'background-color': style.background ?? 'transparent',
		'text-decoration-line': decorations.length > 0 ? decorations.join(' ') : 'none',
		'text-decoration-color': style.fill,
		'letter-spacing': `${style.letterSpacing}px`
	};
}

/**
 * CSS declarations of the editable box for a paragraph style: alignment
 * (`justify` leaves the last line of each paragraph left aligned, like the
 * layout), unitless line height (each line is as tall as its largest font
 * size times `lineHeight`, as in the layout), `pre-wrap` so line breaks and
 * spaces are kept, `overflow-wrap: anywhere` so a word wider than the box
 * breaks between graphemes, and `line-break: strict` for the Japanese
 * kinsoku rules. Pure.
 */
export function paragraphCss(paragraph: ParagraphStyle): Record<string, string> {
	return {
		'text-align': paragraph.align,
		'text-align-last': paragraph.align === 'justify' ? 'left' : 'auto',
		'line-height': String(paragraph.lineHeight),
		'white-space': 'pre-wrap',
		'overflow-wrap': 'anywhere',
		'word-break': 'normal',
		'line-break': 'strict',
		'font-kerning': 'normal',
		'font-synthesis': 'weight style'
	};
}

/** Set CSS declarations on an element's inline style. */
export function applyCss(element: HTMLElement, css: Readonly<Record<string, string>>): void {
	for (const [property, value] of Object.entries(css)) element.style.setProperty(property, value);
}

/**
 * Replace the content of `root` with the DOM model of `input` (see the
 * module comment). The root's own style is not touched.
 */
export function renderRichText(root: HTMLElement, input: RichTextInput): void {
	const doc = root.ownerDocument;
	const children: Node[] = [];
	for (const span of resolveSpans(input.text, input.base, input.runs)) {
		const element = doc.createElement('span');
		element.setAttribute(RUN_ATTR, '');
		applyCss(element, textStyleCss(span.style));
		element.textContent = input.text.slice(span.start, span.end);
		children.push(element);
	}
	const end = doc.createElement('br');
	end.setAttribute(END_ATTR, '');
	children.push(end);
	root.replaceChildren(...children);
}

/** Elements whose start begins a new line when the browser inserts them (it may, outside the model, e.g. for an IME). */
function isBlock(node: Node): boolean {
	return node instanceof HTMLElement && (node.tagName === 'DIV' || node.tagName === 'P' || node.tagName === 'LI');
}

function isEndMarker(node: Node): boolean {
	return node instanceof HTMLElement && node.hasAttribute(END_ATTR);
}

/**
 * Text of the DOM model under `root`: text nodes as they are, a `<br>` other
 * than the trailing marker as `\n`, and a block element the browser may have
 * inserted (`div`, `p`) as a `\n` before its content when something precedes
 * it. Inverse of {@link renderRichText} for any text.
 */
export function readDomText(root: Node): string {
	let out = '';
	const walk = (node: Node): void => {
		for (const child of node.childNodes) {
			if (child.nodeType === 3) out += (child as Text).data;
			else if (child instanceof HTMLBRElement) {
				if (!isEndMarker(child)) out += '\n';
			} else {
				if (isBlock(child) && out.length > 0 && !out.endsWith('\n')) out += '\n';
				walk(child);
			}
		}
	};
	walk(root);
	return out;
}

/**
 * UTF-16 offset in the model text of the DOM position (`container`,
 * `offset`) under `root`, counting as {@link readDomText} does. A position
 * outside `root` clamps to 0 or to the end.
 */
export function domToOffset(root: Node, container: Node, offset: number): number {
	if (container !== root && !root.contains(container)) {
		const before = root.compareDocumentPosition(container) & 2; // DOCUMENT_POSITION_PRECEDING
		return before ? 0 : readDomText(root).length;
	}
	let text = '';
	/** Append `node`'s text up to the position; returns true once the position is reached. */
	const visit = (node: Node): boolean => {
		if (node.nodeType === 3) {
			const data = (node as Text).data;
			if (node === container) {
				text += data.slice(0, offset);
				return true;
			}
			text += data;
			return false;
		}
		if (node instanceof HTMLBRElement) {
			if (!isEndMarker(node)) text += '\n';
			return node === container;
		}
		if (node !== root && isBlock(node) && text.length > 0 && !text.endsWith('\n')) text += '\n';
		const children = node.childNodes;
		const stop = node === container ? Math.min(offset, children.length) : children.length;
		for (let index = 0; index < stop; index++) if (visit(children[index] as Node)) return true;
		return node === container;
	};
	visit(root);
	return text.length;
}

/**
 * DOM position of model offset `offset` (clamped) under a root rendered by
 * {@link renderRichText}: inside the text node holding it. At a boundary
 * between two spans it is the end of the earlier one, except right after a
 * line break, where it is the start of the next span (so the caret shows on
 * the new line). The end of a text ending in a line break, and an empty
 * text, map to just before the trailing marker.
 */
export function offsetToDom(root: HTMLElement, offset: number): { node: Node; offset: number } {
	const texts: Text[] = [];
	const collect = (node: Node): void => {
		for (const child of node.childNodes) {
			if (child.nodeType === 3) texts.push(child as Text);
			else collect(child);
		}
	};
	collect(root);
	const endIndex = (): number => {
		const marker = root.querySelector(`[${END_ATTR}]`);
		return marker && marker.parentNode === root ? Array.prototype.indexOf.call(root.childNodes, marker) : root.childNodes.length;
	};
	if (texts.length === 0) return { node: root, offset: endIndex() };
	let remaining = Math.max(0, offset);
	for (let index = 0; index < texts.length; index++) {
		const node = texts[index] as Text;
		const length = node.data.length;
		if (remaining < length) return { node, offset: remaining };
		if (remaining === length) {
			const next = texts[index + 1];
			const afterBreak = length > 0 && node.data.charCodeAt(length - 1) === 10;
			if (afterBreak) return next ? { node: next, offset: 0 } : { node: root, offset: endIndex() };
			return { node, offset: length };
		}
		remaining -= length;
	}
	const last = texts[texts.length - 1] as Text;
	if (last.data.endsWith('\n')) return { node: root, offset: endIndex() };
	return { node: last, offset: last.data.length };
}
