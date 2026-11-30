import type { CFDocument } from '@canvasforge/editor';

/**
 * Whether `a` is `b` or a wrapper of it (internal to `<Studio>`). A host that
 * stores the `onchange` document in deep `$state` gets back a proxy of that
 * deeply frozen document, whose properties are the frozen originals: equal
 * top-level values mean the same immutable document, so it is not a
 * replacement (no history reset). Plain TypeScript on purpose: in a component,
 * Svelte's dev build warns about `===` between a proxy and its target.
 * @param a The incoming document (possibly a `$state` proxy).
 * @param b The document to compare with.
 * @returns `true` when `a` stands for the same document as `b`.
 */
export function sameDocument(a: CFDocument, b: CFDocument | undefined): boolean {
	if (a === b) return true;
	if (b === undefined) return false;
	const keys = Object.keys(a) as (keyof CFDocument)[];
	return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}
