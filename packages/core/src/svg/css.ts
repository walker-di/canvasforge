/**
 * The small CSS subset kept in sanitised SVG (CF-206): declaration lists
 * (`style="..."`) and style sheets (`<style>`) made only of plain rules.
 * Everything is re-serialised from what was understood, so the output never
 * contains anything the reader skipped. Every reader here is linear in the
 * input length (no rescans per rule), so a sheet at the size limits cannot
 * stall the thread.
 */
import { SVG_ELEMENTS } from './elements.js';

/** One `property: value` pair; `property` is lower-case. */
export interface CssDeclaration {
	property: string;
	value: string;
}

/** One rule: a selector list and its declarations. */
export interface CssRule {
	selector: string;
	declarations: CssDeclaration[];
}

/**
 * CSS properties kept in `style` attributes and `<style>` rules: SVG
 * presentation properties plus the few CSS ones SVG renderers honour. Any
 * other property is dropped.
 */
export const SVG_CSS_PROPERTIES: ReadonlySet<string> = new Set([
	'alignment-baseline',
	'baseline-shift',
	'clip-path',
	'clip-rule',
	'color',
	'color-interpolation',
	'color-interpolation-filters',
	'direction',
	'display',
	'dominant-baseline',
	'fill',
	'fill-opacity',
	'fill-rule',
	'filter',
	'flood-color',
	'flood-opacity',
	'font',
	'font-family',
	'font-kerning',
	'font-size',
	'font-size-adjust',
	'font-stretch',
	'font-style',
	'font-variant',
	'font-weight',
	'image-rendering',
	'isolation',
	'letter-spacing',
	'lighting-color',
	'marker',
	'marker-end',
	'marker-mid',
	'marker-start',
	'mask',
	'mask-type',
	'mix-blend-mode',
	'opacity',
	'overflow',
	'paint-order',
	'shape-rendering',
	'stop-color',
	'stop-opacity',
	'stroke',
	'stroke-dasharray',
	'stroke-dashoffset',
	'stroke-linecap',
	'stroke-linejoin',
	'stroke-miterlimit',
	'stroke-opacity',
	'stroke-width',
	'text-anchor',
	'text-decoration',
	'text-rendering',
	'transform',
	'transform-box',
	'transform-origin',
	'unicode-bidi',
	'vector-effect',
	'visibility',
	'white-space',
	'word-spacing',
	'writing-mode'
]);

/**
 * Whether every `url(...)` in `value` is a same-document reference
 * (`url(#id)`, optionally quoted). A value without `url(` passes.
 */
export function onlyFragmentUrls(value: string): boolean {
	const lower = value.toLowerCase();
	let from = 0;
	for (;;) {
		const at = lower.indexOf('url(', from);
		if (at < 0) return true;
		const end = value.indexOf(')', at);
		if (end < 0) return false;
		const inner = value
			.slice(at + 4, end)
			.trim()
			.replace(/^(["'])(.*)\1$/u, '$2')
			.trim();
		if (!/^#[^\s"'()\\]+$/u.test(inner)) return false;
		from = end + 1;
	}
}

/** Text no kept CSS value may contain (escapes, comments, at-keywords, markup, script URLs, IE expressions). */
const UNSAFE_CSS_VALUE = /[\\<>@{}]|\/\*|expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:|-moz-binding|behaviou?r\s*:/iu;

/**
 * CSS functions other than `url()` that load a resource from a URL string:
 * `image()`, `image-set()`, `cross-fade()`, `element()`, `paint()`, `src()`,
 * with or without a vendor prefix (`-webkit-image-set()`).
 */
const RESOURCE_FUNCTION = /(?<![\w-])(?:-[a-z]+-)?(?:image-set|image|cross-fade|element|paint|src)\s*\(/iu;

/**
 * Whether a declaration value is safe to keep: no backslash escapes, no
 * comments, no `@`, `<`, `>`, `{`, `}`, no `expression(`, no `javascript:`,
 * `vbscript:` or `data:` text, no `-moz-binding`/`behavior`, no resource
 * function (`image-set()`, `image()`, `cross-fade()`, ... in any vendor
 * form), and every `url()` a `#fragment`.
 */
export function isSafeCssValue(value: string): boolean {
	return !UNSAFE_CSS_VALUE.test(value) && !RESOURCE_FUNCTION.test(value) && onlyFragmentUrls(value);
}

/**
 * Whether a (non-`style`, non-`href`) attribute value is safe to keep.
 * Presentation attributes are read as CSS, so the same resource rules apply:
 * no backslash (a CSS escape could spell `url(`), no resource function, and
 * every `url()` a `#fragment`.
 */
export function isSafeAttributeValue(value: string): boolean {
	return !value.includes('\\') && !RESOURCE_FUNCTION.test(value) && onlyFragmentUrls(value);
}

/** Ids of every `url(#id)` reference in `value` (quotes removed), in order. */
export function fragmentUrlIds(value: string): string[] {
	const ids: string[] = [];
	for (const match of value.matchAll(/url\(\s*(["']?)#([^\s"'()\\]+)\1\s*\)/giu)) ids.push(match[2]!);
	return ids;
}

/**
 * Read a declaration list (`a: b; c: d`). Declarations whose property is not
 * in `SVG_CSS_PROPERTIES`, whose value is empty or unsafe
 * ({@link isSafeCssValue}), or that do not parse, are dropped. Values keep
 * `!important` and are trimmed; whitespace runs collapse to one space.
 */
export function parseCssDeclarations(text: string): { declarations: CssDeclaration[]; dropped: number } {
	const declarations: CssDeclaration[] = [];
	let dropped = 0;
	for (const part of splitTopLevel(text, ';')) {
		if (part.trim().length === 0) continue;
		const colon = part.indexOf(':');
		const property = colon < 0 ? '' : part.slice(0, colon).trim().toLowerCase();
		const value = colon < 0 ? '' : part.slice(colon + 1).trim().replace(/\s+/gu, ' ');
		if (!SVG_CSS_PROPERTIES.has(property) || value.length === 0 || !isSafeCssValue(value)) {
			dropped++;
			continue;
		}
		declarations.push({ property, value });
	}
	return { declarations, dropped };
}

/** `a:b;c:d` (no trailing semicolon). */
export function serializeCssDeclarations(declarations: readonly CssDeclaration[]): string {
	return declarations.map((declaration) => `${declaration.property}:${declaration.value}`).join(';');
}

/** Split on `separator` outside quotes and parentheses. */
function splitTopLevel(text: string, separator: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let quote = '';
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (quote) {
			if (ch === quote) quote = '';
		} else if (ch === '"' || ch === "'") quote = ch;
		else if (ch === '(') depth++;
		else if (ch === ')') depth = Math.max(0, depth - 1);
		else if (ch === separator && depth === 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

/** One compound selector: optional type, then classes, ids and attribute selectors (`[a]`, `[a="v"]`, `[a~=v]`, ...). */
const COMPOUND = /^([A-Za-z][\w-]*)?((?:[.#][A-Za-z_-][\w-]*|\[[A-Za-z_-][\w-]*(?:[~|^$*]?=(?:"[^"\\<>]*"|'[^'\\<>]*'|[\w-]+))?\])*)$/u;

/** What a selector's last compound (its subject) requires of an element. */
export interface CssSubject {
	type?: string;
	classes: string[];
	ids: string[];
}

/**
 * Parse a selector list into the subject of each selector, or `null` when
 * any selector is outside the kept subset. Kept: compounds of an optional
 * type selector, classes, ids and attribute selectors, joined by
 * descendant, `>`, `+` or `~` combinators. Each compound needs a type,
 * class or id; a type must be an SVG element kept by the sanitiser other
 * than `svg`. So `*`, `html`, `body`, `:root`, pseudo-classes (`:not()`,
 * which matches every host element) and pseudo-elements are never kept:
 * once the SVG is inlined in an HTML page, its rules can then reach only
 * SVG content of the kinds it draws itself, not the page.
 */
export function selectorSubjects(selector: string): CssSubject[] | null {
	const subjects: CssSubject[] = [];
	// Attribute selectors may hold commas, spaces and combinator characters: set them aside first.
	const attributes: string[] = [];
	const masked = selector.replace(/\[[^\]]*\]/gu, (text) => `[${attributes.push(text) - 1}]`);
	for (const raw of masked.split(',')) {
		const part = raw.trim();
		// Combinators must sit between compounds, never at either end or back-to-back.
		if (part.length === 0 || /^[>+~]|[>+~]$/u.test(part) || /[>+~]\s*[>+~]/u.test(part)) return null;
		const compounds = part.split(/\s*[>+~]\s*|\s+/u);
		if (compounds.some((compound) => compound.length === 0)) return null;
		let subject: CssSubject | undefined;
		for (const maskedCompound of compounds) {
			const compound = maskedCompound.replace(/\[(\d+)\]/gu, (_text, index: string) => attributes[Number(index)]!);
			const match = COMPOUND.exec(compound);
			if (!match) return null;
			const type = match[1];
			const rest = match[2] ?? '';
			const outside = rest.replace(/\[[^\]]*\]/gu, '');
			const classes = [...outside.matchAll(/\.([\w-]+)/gu)].map((m) => m[1]!);
			const ids = [...outside.matchAll(/#([\w-]+)/gu)].map((m) => m[1]!);
			if (type !== undefined && (type === 'svg' || !SVG_ELEMENTS.has(type))) return null;
			if (type === undefined && classes.length === 0 && ids.length === 0) return null;
			subject = type === undefined ? { classes, ids } : { type, classes, ids };
		}
		subjects.push(subject!);
	}
	return subjects;
}

/**
 * Read a style sheet. Comments are removed; every at-rule (`@import`,
 * `@font-face`, `@media`, ...) is dropped with its block; rules with a
 * selector outside the kept subset ({@link selectorSubjects}) are
 * dropped; declarations are read with {@link parseCssDeclarations}; rules
 * left without declarations are dropped; unbalanced braces drop the rest of
 * the sheet.
 */
export function parseCssStylesheet(text: string): { rules: CssRule[]; dropped: number } {
	const source = text.replace(/\/\*[\s\S]*?(?:\*\/|$)/gu, ' ');
	const rules: CssRule[] = [];
	let dropped = 0;
	let pos = 0;
	while (pos < source.length) {
		while (pos < source.length && /\s|;/u.test(source[pos]!)) pos++;
		if (pos >= source.length) break;
		if (source[pos] === '@') {
			// Skip the at-rule: up to ";" before any "{", else its whole (nested) block. One forward
			// scan to the first ";" or "{": searching the rest of the sheet for each (indexOf) made a
			// sheet of many at-rules quadratic.
			dropped++;
			let stop = pos;
			while (stop < source.length && source[stop] !== ';' && source[stop] !== '{') stop++;
			if (stop >= source.length || source[stop] === ';') {
				pos = stop + 1;
				continue;
			}
			const brace = stop;
			const end = matchingBrace(source, brace);
			pos = end < 0 ? source.length : end + 1;
			continue;
		}
		const open = source.indexOf('{', pos);
		if (open < 0) {
			dropped++;
			break;
		}
		const close = source.indexOf('}', open);
		const nested = source.indexOf('{', open + 1);
		if (close < 0 || (nested >= 0 && nested < close)) {
			dropped++;
			break;
		}
		const selector = source.slice(pos, open).trim().replace(/\s+/gu, ' ');
		const body = source.slice(open + 1, close);
		pos = close + 1;
		if (selector.length === 0 || selectorSubjects(selector) === null) {
			dropped++;
			continue;
		}
		const parsed = parseCssDeclarations(body);
		dropped += parsed.dropped;
		if (parsed.declarations.length === 0) {
			dropped++;
			continue;
		}
		rules.push({ selector, declarations: parsed.declarations });
	}
	return { rules, dropped };
}

function matchingBrace(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		if (text[i] === '{') depth++;
		else if (text[i] === '}') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

/** `sel{a:b;c:d}` per rule, one rule per line. */
export function serializeCssStylesheet(rules: readonly CssRule[]): string {
	return rules.map((rule) => `${rule.selector}{${serializeCssDeclarations(rule.declarations)}}`).join('\n');
}
