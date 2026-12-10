/**
 * A small, strict, DOM-free XML reader and writer for SVG (CF-206).
 *
 * It exists so the SVG sanitiser behaves the same in Node, Workers and
 * browsers (no `DOMParser`, whose error handling and entity support differ
 * between engines). It reads the subset of XML 1.0 that SVG files use:
 *
 * - elements, attributes (single or double quoted, never unquoted), text,
 *   `<![CDATA[...]]>` sections (read as text), comments (dropped) and
 *   processing instructions including the XML declaration (dropped);
 * - a `<!DOCTYPE ...>` declaration, internal subset included, is skipped and
 *   never interpreted: entities it declares are not defined, so a document
 *   that uses them is rejected (no XXE, no "billion laughs");
 * - character references (`&#38;`, `&#x26;`) and the five predefined entities
 *   (`&amp; &lt; &gt; &quot; &apos;`); any other `&name;` is an error.
 *
 * Anything else that is not well-formed (a mismatched or unclosed tag, a
 * duplicate attribute, `<` in an attribute value, a stray `&`, text or a
 * second element after the root) throws {@link SvgSanitizeError} with code
 * `malformed`. The input is never partially accepted.
 */

/** Why an SVG was rejected. */
export type SvgErrorCode =
	/** The input is empty or only whitespace / comments. */
	| 'empty'
	/** The input is larger than `SvgLimits.maxBytes` (UTF-8). */
	| 'too_large'
	/** More elements than `SvgLimits.maxElements`, or a drawn tree (references expanded) larger than `SvgLimits.maxExpandedElements`. */
	| 'too_many_elements'
	/** Elements nested deeper than `SvgLimits.maxDepth`, or references (`<use>`, `url(#id)`) chained deeper than 16 times that. */
	| 'too_deep'
	/** An attribute value or text run longer than `SvgLimits.maxAttributeLength` characters. */
	| 'attribute_too_long'
	/** Not well-formed XML (see the module notes). */
	| 'malformed'
	/** Well-formed, but the root element is not an SVG `<svg>`. */
	| 'not_svg';

/** Thrown for SVG markup that is rejected; nothing is ever partially accepted. */
export class SvgSanitizeError extends Error {
	/** Machine-readable reason. */
	readonly code: SvgErrorCode;

	constructor(code: SvgErrorCode, message: string) {
		super(message);
		this.name = 'SvgSanitizeError';
		this.code = code;
	}
}

/** Size limits applied while reading SVG markup. */
export interface SvgLimits {
	/** Largest input in UTF-8 bytes. Default 5 MiB. */
	maxBytes: number;
	/** Most elements (dropped ones included). Default 50,000. */
	maxElements: number;
	/** Deepest element nesting (the root is depth 1). Default 64. */
	maxDepth: number;
	/** Longest attribute value or text run, in characters after entity decoding. Default 1 MiB. */
	maxAttributeLength: number;
	/**
	 * Most elements drawn once every reference is expanded: each `<use>`, paint
	 * server, marker, clip path, mask or filter reference counts the referenced
	 * subtree again (see `checkSvgExpansion`). Default 250,000.
	 */
	maxExpandedElements: number;
}

/** Default {@link SvgLimits}. */
export const SVG_LIMITS: Readonly<SvgLimits> = Object.freeze({
	maxBytes: 5 * 1024 * 1024,
	maxElements: 50_000,
	maxDepth: 64,
	maxAttributeLength: 1024 * 1024,
	maxExpandedElements: 250_000
});

/**
 * Raised {@link SvgLimits} for layered SVGs that embed high-resolution raster
 * `<image>` data URIs (up to 32 MiB total, 16 MiB per attribute).
 */
export const SVG_LAYERED_LIMITS: Readonly<SvgLimits> = Object.freeze({
	...SVG_LIMITS,
	maxBytes: 32 * 1024 * 1024,
	maxAttributeLength: 16 * 1024 * 1024
});

/** An attribute as written: `name` is the qualified name (`xlink:href`). */
export interface XmlAttribute {
	name: string;
	value: string;
}

/** An element; `name` is the qualified name as written (`svg:rect`). */
export interface XmlElement {
	kind: 'element';
	name: string;
	attributes: XmlAttribute[];
	children: XmlChild[];
}

/** Character data (CDATA sections included), entity references decoded. */
export interface XmlText {
	kind: 'text';
	value: string;
}

export type XmlChild = XmlElement | XmlText;

/** UTF-8 byte length of a string without allocating (lone surrogates count as 3, like `TextEncoder`). */
export function utf8Length(text: string): number {
	let bytes = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 0x80) bytes += 1;
		else if (code < 0x800) bytes += 2;
		else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
			const next = text.charCodeAt(i + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4;
				i++;
			} else bytes += 3;
		} else bytes += 3;
	}
	return bytes;
}

const NAME = /[A-Za-z_:\u00C0-\uD7FF\uE000-\uFFFD][-A-Za-z0-9._:\u00B7\u00C0-\uD7FF\uE000-\uFFFD]*/y;
const WHITESPACE = /[ \t\r\n]*/y;
const PREDEFINED: Readonly<Record<string, string>> = Object.assign(Object.create(null) as Record<string, string>, {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'"
});

function malformed(message: string): never {
	throw new SvgSanitizeError('malformed', `malformed XML: ${message}`);
}

/** Decode character and predefined entity references; anything else is malformed. */
function decodeEntities(raw: string, where: string): string {
	if (!raw.includes('&')) return raw;
	return raw.replace(/&([^;&<\s]*);?/gu, (match, body: string) => {
		if (!match.endsWith(';')) malformed(`unterminated "&" in ${where}`);
		if (body.startsWith('#')) {
			const hex = body[1] === 'x';
			const digits = body.slice(hex ? 2 : 1);
			if (!(hex ? /^[0-9a-fA-F]{1,6}$/u : /^[0-9]{1,7}$/u).test(digits)) malformed(`bad character reference "${match}" in ${where}`);
			const code = Number.parseInt(digits, hex ? 16 : 10);
			const legal =
				code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
			if (!legal) malformed(`character reference "${match}" is not an XML character`);
			return String.fromCodePoint(code);
		}
		const value = Object.hasOwn(PREDEFINED, body) ? PREDEFINED[body] : undefined;
		if (value === undefined) malformed(`undefined entity "${match}" in ${where} (DOCTYPE entities are never expanded)`);
		return value;
	});
}

/**
 * Parse XML markup into its root element.
 * @throws SvgSanitizeError `empty`, `too_large`, `too_many_elements`, `too_deep`, `attribute_too_long` or `malformed`.
 */
export function parseXml(input: string, limits?: Partial<SvgLimits>): XmlElement {
	const resolved: SvgLimits = limits ? { ...SVG_LIMITS, ...limits } : SVG_LIMITS;
	if (input.length > resolved.maxBytes || utf8Length(input) > resolved.maxBytes) {
		throw new SvgSanitizeError('too_large', `SVG is larger than ${resolved.maxBytes} bytes`);
	}
	const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
	let pos = 0;
	let root: XmlElement | undefined;
	let elements = 0;
	const stack: XmlElement[] = [];

	const checkLength = (value: string, what: string): void => {
		if (value.length > resolved.maxAttributeLength) {
			throw new SvgSanitizeError('attribute_too_long', `${what} is longer than ${resolved.maxAttributeLength} characters`);
		}
	};
	const skipWhitespace = (): void => {
		WHITESPACE.lastIndex = pos;
		WHITESPACE.exec(text);
		pos = WHITESPACE.lastIndex;
	};
	const readName = (what: string): string => {
		NAME.lastIndex = pos;
		const match = NAME.exec(text);
		if (!match) malformed(`expected ${what} name at offset ${pos}`);
		pos = NAME.lastIndex;
		return match[0];
	};
	const addText = (value: string): void => {
		const parent = stack[stack.length - 1];
		if (!parent) {
			if (/[^ \t\r\n]/u.test(value)) malformed('text outside the root element');
			return;
		}
		checkLength(value, 'a text run');
		const last = parent.children[parent.children.length - 1];
		if (last?.kind === 'text') {
			last.value += value;
			checkLength(last.value, 'a text run');
		} else if (value.length > 0) parent.children.push({ kind: 'text', value });
	};

	while (pos < text.length) {
		const lt = text.indexOf('<', pos);
		if (lt < 0) {
			addText(decodeEntities(text.slice(pos), 'text'));
			pos = text.length;
			break;
		}
		if (lt > pos) addText(decodeEntities(text.slice(pos, lt), 'text'));
		pos = lt;
		if (text.startsWith('<!--', pos)) {
			const end = text.indexOf('-->', pos + 4);
			if (end < 0) malformed('unterminated comment');
			pos = end + 3;
		} else if (text.startsWith('<![CDATA[', pos)) {
			const end = text.indexOf(']]>', pos + 9);
			if (end < 0) malformed('unterminated CDATA section');
			if (stack.length === 0) malformed('CDATA outside the root element');
			addText(text.slice(pos + 9, end));
			pos = end + 3;
		} else if (text.startsWith('<?', pos)) {
			const end = text.indexOf('?>', pos + 2);
			if (end < 0) malformed('unterminated processing instruction');
			pos = end + 2;
		} else if (text.startsWith('<!', pos)) {
			if (!/^<!DOCTYPE[ \t\r\n]/u.test(text.slice(pos, pos + 10)) || root !== undefined || stack.length > 0) malformed(`unexpected "<!" at offset ${pos}`);
			// Skip the whole declaration, internal subset included, without interpreting it.
			let i = pos + 9;
			let depth = 0;
			let quote = '';
			for (; i < text.length; i++) {
				const ch = text[i]!;
				if (quote) {
					if (ch === quote) quote = '';
				} else if (ch === '"' || ch === "'") quote = ch;
				else if (ch === '[') depth++;
				else if (ch === ']') depth--;
				else if (ch === '>' && depth <= 0) break;
			}
			if (i >= text.length) malformed('unterminated DOCTYPE');
			pos = i + 1;
		} else if (text.startsWith('</', pos)) {
			pos += 2;
			const name = readName('closing tag');
			skipWhitespace();
			if (text[pos] !== '>') malformed(`expected ">" after "</${name}"`);
			pos++;
			const open = stack.pop();
			if (!open || open.name !== name) malformed(`closing tag "</${name}>" does not match ${open ? `"<${open.name}>"` : 'any open element'}`);
		} else {
			pos++;
			const name = readName('element');
			if (stack.length === 0 && root !== undefined) malformed('more than one root element');
			elements++;
			if (elements > resolved.maxElements) throw new SvgSanitizeError('too_many_elements', `SVG has more than ${resolved.maxElements} elements`);
			if (stack.length + 1 > resolved.maxDepth) throw new SvgSanitizeError('too_deep', `SVG elements nest deeper than ${resolved.maxDepth} levels`);
			const element: XmlElement = { kind: 'element', name, attributes: [], children: [] };
			const seen = new Set<string>();
			for (;;) {
				const before = pos;
				skipWhitespace();
				const ch = text[pos];
				if (ch === undefined) malformed(`unterminated tag "<${name}"`);
				if (ch === '>' || (ch === '/' && text[pos + 1] === '>')) break;
				if (pos === before) malformed(`expected whitespace before an attribute of "<${name}>"`);
				const attrName = readName('attribute');
				skipWhitespace();
				if (text[pos] !== '=') malformed(`attribute "${attrName}" has no value`);
				pos++;
				skipWhitespace();
				const quote = text[pos];
				if (quote !== '"' && quote !== "'") malformed(`attribute "${attrName}" is not quoted`);
				const end = text.indexOf(quote, pos + 1);
				if (end < 0) malformed(`unterminated value of attribute "${attrName}"`);
				const raw = text.slice(pos + 1, end);
				if (raw.includes('<')) malformed(`"<" in the value of attribute "${attrName}"`);
				checkLength(raw, `attribute "${attrName}"`);
				if (seen.has(attrName)) malformed(`duplicate attribute "${attrName}" on "<${name}>"`);
				seen.add(attrName);
				// Attribute-value normalisation: literal tabs and line breaks read as spaces.
				const value = decodeEntities(raw.replace(/\r\n|[\t\n\r]/gu, ' '), `attribute "${attrName}"`);
				checkLength(value, `attribute "${attrName}"`);
				element.attributes.push({ name: attrName, value });
				pos = end + 1;
			}
			const parent = stack[stack.length - 1];
			if (parent) parent.children.push(element);
			else root = element;
			if (text[pos] === '/') pos += 2;
			else {
				pos++;
				stack.push(element);
			}
		}
	}
	if (stack.length > 0) malformed(`unclosed element "<${stack[stack.length - 1]!.name}>"`);
	if (!root) throw new SvgSanitizeError('empty', 'the SVG is empty');
	return root;
}

/**
 * Parse SVG XML markup into its root {@link XmlElement} using optional {@link SvgLimits}
 * (defaults to {@link SVG_LIMITS}; pass {@link SVG_LAYERED_LIMITS} for large embedded-image SVGs).
 * Alias for {@link parseXml}.
 * @throws SvgSanitizeError `empty`, `too_large`, `too_many_elements`, `too_deep`, `attribute_too_long` or `malformed`.
 */
export function parseSvgXml(input: string, limits?: Partial<SvgLimits>): XmlElement {
	return parseXml(input, limits);
}

/** Escape text for an attribute value in double quotes. */
export function escapeXmlAttribute(value: string): string {
	return value.replace(/[&<>"\t\n\r]/gu, (ch) => {
		switch (ch) {
			case '&':
				return '&amp;';
			case '<':
				return '&lt;';
			case '>':
				return '&gt;';
			case '"':
				return '&quot;';
			default:
				return `&#${ch.charCodeAt(0)};`;
		}
	});
}

/** Escape character data. */
export function escapeXmlText(value: string): string {
	return value.replace(/[&<>]/gu, (ch) => (ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : '&gt;'));
}

/**
 * Serialise an element tree: double-quoted attributes in their order,
 * `<name/>` for an element without children, no added whitespace.
 * Deterministic: the same tree always gives the same string.
 */
export function serializeXml(element: XmlElement): string {
	let out = `<${element.name}`;
	for (const attribute of element.attributes) out += ` ${attribute.name}="${escapeXmlAttribute(attribute.value)}"`;
	if (element.children.length === 0) return `${out}/>`;
	out += '>';
	for (const child of element.children) out += child.kind === 'text' ? escapeXmlText(child.value) : serializeXml(child);
	return `${out}</${element.name}>`;
}

/** Value of attribute `name` (exact qualified name), or `undefined`. */
export function getAttribute(element: XmlElement, name: string): string | undefined {
	for (const attribute of element.attributes) if (attribute.name === name) return attribute.value;
	return undefined;
}

/** Set (or append) attribute `name`. */
export function setAttribute(element: XmlElement, name: string, value: string): void {
	const existing = element.attributes.find((attribute) => attribute.name === name);
	if (existing) existing.value = value;
	else element.attributes.push({ name, value });
}

/** Every element of the tree in document order (the root first). */
export function* walkElements(element: XmlElement): Generator<XmlElement> {
	yield element;
	for (const child of element.children) if (child.kind === 'element') yield* walkElements(child);
}
