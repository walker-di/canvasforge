/**
 * Deterministic text output for the SVG exporter: number formatting, XML
 * escaping and generated ids. Everything the exporter writes goes through
 * these helpers, so the same input always gives the same bytes.
 */

/** Largest magnitude written; larger (or non-finite) values are clamped (no exponent notation ever). */
export const MAX_WRITTEN_NUMBER = 1e9;

/**
 * Format a number for SVG: at most `digits` decimals (default 4), trailing
 * zeros and a trailing dot trimmed, never exponent notation, `-0` written as
 * `0`, non-finite values as `0`, magnitudes clamped to
 * {@link MAX_WRITTEN_NUMBER}.
 */
export function num(value: number, digits = 4): string {
	if (!Number.isFinite(value)) return '0';
	const clamped = Math.max(-MAX_WRITTEN_NUMBER, Math.min(MAX_WRITTEN_NUMBER, value));
	let text = clamped.toFixed(digits);
	if (text.includes('.')) text = text.replace(/0+$/u, '').replace(/\.$/u, '');
	return text === '-0' ? '0' : text;
}

/** Characters XML 1.0 cannot carry at all (C0 controls other than tab, LF, CR; lone surrogates; U+FFFE/U+FFFF). */
const XML_INVALID = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/gu;

/** Drop the characters XML 1.0 cannot represent (they would make the output malformed). */
export function xmlSafe(value: string): string {
	return value.replace(XML_INVALID, '');
}

/** Escape a value for a double-quoted XML attribute (also tabs and newlines, so they survive attribute normalisation). */
export function attr(value: string): string {
	return xmlSafe(value).replace(/[&<>"\t\n\r]/gu, (character) => {
		switch (character) {
			case '&':
				return '&amp;';
			case '<':
				return '&lt;';
			case '>':
				return '&gt;';
			case '"':
				return '&quot;';
			case '\t':
				return '&#9;';
			case '\n':
				return '&#10;';
			default:
				return '&#13;';
		}
	});
}

/** Escape XML character data. */
export function text(value: string): string {
	return xmlSafe(value).replace(/[&<>]/gu, (character) => (character === '&' ? '&amp;' : character === '<' ? '&lt;' : '&gt;'));
}

/** 32-bit FNV-1a of the UTF-16 code units of `value`, as 8 lower-case hex digits. */
export function hash32(value: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < value.length; i++) {
		hash ^= value.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, '0');
}

/**
 * Generated ids for the output document. A node's ids derive from its id
 * only (`cf-<safe part>-<hash>-<role>`), so they do not move when other nodes
 * change; a collision (two different ids with the same safe part and hash)
 * gets a counter suffix in visiting order.
 */
export class IdAllocator {
	private readonly used = new Set<string>();
	private readonly byKey = new Map<string, string>();

	/** The id of `role` for the node (or asset) `owner`; the same pair always gives the same id. */
	id(owner: string, role: string): string {
		const key = `${owner}\u0000${role}`;
		const existing = this.byKey.get(key);
		if (existing !== undefined) return existing;
		const safe = owner.replace(/[^A-Za-z0-9_-]+/gu, '_').slice(0, 32);
		let candidate = `cf-${safe}-${hash32(owner)}-${role}`;
		for (let n = 2; this.used.has(candidate); n++) candidate = `cf-${safe}-${hash32(owner)}-${role}-${n}`;
		this.used.add(candidate);
		this.byKey.set(key, candidate);
		return candidate;
	}

	/** Reserve an id chosen elsewhere (so generated ids never repeat it). */
	reserve(id: string): void {
		this.used.add(id);
	}

	/** Whether `id` was generated or reserved. */
	has(id: string): boolean {
		return this.used.has(id);
	}
}

/**
 * Write an element: `<name a="v" ...>` with attributes in the given order
 * (callers list them in a fixed order), skipping `undefined` values. With
 * `children === undefined` the element is self-closing.
 */
export function element(name: string, attributes: readonly (readonly [string, string | undefined])[], children?: string): string {
	let out = `<${name}`;
	for (const [key, value] of attributes) if (value !== undefined) out += ` ${key}="${attr(value)}"`;
	return children === undefined ? `${out}/>` : `${out}>${children}</${name}>`;
}

/** `matrix(a b c d e f)` with 6 decimals for the linear part and 4 for the translation. */
export function matrixAttr(m: readonly [number, number, number, number, number, number]): string {
	return `matrix(${num(m[0], 6)} ${num(m[1], 6)} ${num(m[2], 6)} ${num(m[3], 6)} ${num(m[4])} ${num(m[5])})`;
}

/** Whether a matrix is exactly the identity once formatted (then no `transform` is written). */
export function isIdentityAttr(m: readonly [number, number, number, number, number, number]): boolean {
	return matrixAttr(m) === 'matrix(1 0 0 1 0 0)';
}
