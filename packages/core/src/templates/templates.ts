/**
 * Template variables (plan RF-10).
 *
 * Two kinds of substitution exist in v1:
 * - text: `{{ name }}` placeholders inside `TextNode.text`;
 * - image: `ImageNode.assetId = { var: name }`, resolved to an asset id.
 *
 * Variables of type `color` are declared in `doc.variables` (so hosts can list
 * them) but are not substituted anywhere yet.
 */
import type { CFDocument, Node, TextNode, TextRun } from '../types.js';

/**
 * Deep copy of JSON-like document data (plain objects, arrays, primitives).
 * Other object types (never present in a valid document) are shared, not copied.
 */
function clonePlain<T>(value: T): T {
	if (Array.isArray(value)) return value.map((item: unknown) => clonePlain(item)) as T;
	if (value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
		const copy: Record<string, unknown> = {};
		for (const [key, item] of Object.entries(value)) {
			// defineProperty, not assignment, so an own "__proto__" key stays data.
			Object.defineProperty(copy, key, { value: clonePlain(item), enumerable: true, writable: true, configurable: true });
		}
		return copy as T;
	}
	return value;
}

/** Maximum `TextNode.text` length accepted by the schema (UTF-16 code units). */
const MAX_TEXT_LENGTH = 20_000;

/** Machine-readable reason `applyTemplateVariables` failed. */
export type TemplateErrorCode = 'unknown_asset' | 'bad_value';

/**
 * Error thrown by `applyTemplateVariables`.
 * - `unknown_asset`: an image variable resolved to an id that is not in
 *   `doc.assets` (or did not resolve at all);
 * - `bad_value`: a supplied value is not a string (`undefined` and `null`
 *   are allowed and mean "use the default"), or a substitution would
 *   make a text longer than the schema allows.
 */
export class TemplateError extends Error {
	readonly code: TemplateErrorCode;

	constructor(code: TemplateErrorCode, message: string) {
		super(message);
		this.name = 'TemplateError';
		this.code = code;
	}
}

/**
 * `{{ name }}` with optional spaces or tabs inside the braces;
 * name = `[A-Za-z_][A-Za-z0-9_.-]*`.
 */
const PLACEHOLDER = /\{\{[ \t]*([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*\}\}/gu;

function* walk(nodes: readonly Node[]): Generator<Node> {
	for (const node of nodes) {
		yield node;
		if (node.type === 'group') yield* walk(node.children);
	}
}

function* allNodes(doc: CFDocument): Generator<Node> {
	for (const scene of doc.scenes) {
		for (const layer of scene.layers) yield* walk(layer.children);
	}
}

/**
 * Every variable name a document uses or declares, sorted (UTF-16 code unit
 * order) and unique: keys of `doc.variables`, names in `{{ name }}`
 * placeholders of text nodes (all scenes, layers and nested groups), and
 * `{ var }` refs of image nodes. Names used but not declared are included, so
 * hosts can warn about them.
 */
export function listTemplateVariables(doc: CFDocument): string[] {
	const names = new Set<string>(Object.keys(doc.variables));
	for (const node of allNodes(doc)) {
		if (node.type === 'text') {
			for (const match of node.text.matchAll(PLACEHOLDER)) names.add(match[1]!);
		} else if (node.type === 'image' && typeof node.assetId !== 'string') {
			names.add(node.assetId.var);
		}
	}
	return [...names].sort();
}

/** A placeholder that is being replaced, in original and new offsets. */
interface Replacement {
	start: number;
	end: number;
	newStart: number;
	newEnd: number;
}

/**
 * `values[name] ?? doc.variables[name]?.default`, own properties only.
 * `undefined` and `null` values count as absent.
 */
function resolveValue(name: string, values: Record<string, string>, doc: CFDocument): string | undefined {
	const value: unknown = Object.hasOwn(values, name) ? values[name] : undefined;
	if (value !== undefined && value !== null) return value as string;
	return Object.hasOwn(doc.variables, name) ? doc.variables[name]!.default : undefined;
}

/**
 * Map an original run offset to the new text. Offsets outside replaced
 * placeholders shift by the length deltas before them. Offsets strictly inside
 * a placeholder snap to its edge: a run start to the replacement start, a run
 * end to the replacement end. Offsets on a placeholder edge keep that edge,
 * so a run covering the whole placeholder covers the whole replacement.
 */
function mapOffset(offset: number, replacements: readonly Replacement[], side: 'start' | 'end'): number {
	let shift = 0;
	for (const r of replacements) {
		if (offset <= r.start) break;
		if (offset < r.end) return side === 'start' ? r.newStart : r.newEnd;
		shift = r.newEnd - r.end;
	}
	return offset + shift;
}

function substituteText(node: TextNode, values: Record<string, string>, doc: CFDocument): void {
	const replacements: Replacement[] = [];
	let text = '';
	let cursor = 0;
	for (const match of node.text.matchAll(PLACEHOLDER)) {
		const value = resolveValue(match[1]!, values, doc);
		if (value === undefined) continue;
		const start = match.index;
		const end = start + match[0].length;
		text += node.text.slice(cursor, start);
		const newStart = text.length;
		text += value;
		replacements.push({ start, end, newStart, newEnd: text.length });
		cursor = end;
	}
	if (replacements.length === 0) return;
	text += node.text.slice(cursor);
	if (text.length > MAX_TEXT_LENGTH) {
		throw new TemplateError('bad_value', `text of node "${node.id}" would be ${text.length} characters (max ${MAX_TEXT_LENGTH})`);
	}

	const runs: TextRun[] = [];
	let previousEnd = 0;
	for (const run of node.runs) {
		// Two runs that both touched one placeholder snap to the same range;
		// clamping to the previous end keeps runs sorted and non-overlapping
		// (the earlier run wins).
		const start = Math.max(mapOffset(run.start, replacements, 'start'), previousEnd);
		const end = mapOffset(run.end, replacements, 'end');
		if (end <= start) continue;
		runs.push({ ...run, start, end });
		previousEnd = end;
	}
	node.text = text;
	node.runs = runs;
}

/**
 * Return a NEW document with template variables substituted; the input is
 * never mutated.
 *
 * Text: each `{{ name }}` becomes `values[name]`, else
 * `doc.variables[name].default`; placeholders with neither stay verbatim.
 * A value of `undefined` or `null` counts as absent (falls back to the
 * default), matching `values[name] ?? default`.
 * Only own properties are consulted (`"constructor"` is never inherited).
 * Replacement values are inserted literally and never re-scanned. Runs
 * (UTF-16 offsets) are remapped: offsets after a replacement shift by its
 * length delta, a run covering a whole placeholder grows or shrinks with it,
 * a run boundary strictly inside a placeholder moves to the placeholder edge
 * (start → replacement start, end → replacement end), overlaps produced by
 * that move are resolved in favour of the earlier run, and runs that become
 * empty are removed.
 *
 * Images: `assetId: { var }` becomes `values[var]`, else the variable's
 * default, which must be the id of an asset in `doc.assets`
 * (`TemplateError` `unknown_asset` otherwise).
 *
 * `doc.variables` is kept unchanged so the result stays re-templatable
 * by id. A value that is neither a string nor `undefined`/`null`, or a text longer than 20,000 code units throws
 * `TemplateError` `bad_value`. The result passes `parseDocument` whenever the
 * input did.
 */
export function applyTemplateVariables(doc: CFDocument, values: Record<string, string>): CFDocument {
	for (const [name, value] of Object.entries(values) as [string, unknown][]) {
		if (value !== undefined && value !== null && typeof value !== 'string') throw new TemplateError('bad_value', `value of "${name}" must be a string`);
	}
	const out = clonePlain(doc);
	for (const node of allNodes(out)) {
		if (node.type === 'text') {
			substituteText(node, values, out);
		} else if (node.type === 'image' && typeof node.assetId !== 'string') {
			const name = node.assetId.var;
			const assetId = resolveValue(name, values, out);
			if (assetId === undefined || !Object.hasOwn(out.assets, assetId)) {
				throw new TemplateError(
					'unknown_asset',
					assetId === undefined
						? `image node "${node.id}": variable "${name}" has no value and no default`
						: `image node "${node.id}": variable "${name}" resolved to unknown asset "${assetId}"`
				);
			}
			node.assetId = assetId;
		}
	}
	return out;
}
