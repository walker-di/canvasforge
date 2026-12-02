/**
 * Template variables (plan RF-10, CF-209).
 *
 * Three kinds of substitution, one per variable type:
 * - text: `{{ name }}` placeholders inside `TextNode.text`;
 * - image: `ImageNode.assetId = { var: name }`, resolved to an asset id;
 * - color: a node's `colorVars` binding (`fill`/`stroke` of shapes and
 *   paths, `base.fill` of text), resolved to a `#rrggbb[aa]` colour.
 *
 * {@link applyTemplateVariables} is the strict, copying form used by exports
 * and servers; {@link resolveTemplate} and {@link createTemplateResolver} are
 * the lenient, structure-sharing form the renderer draws with. Both resolve a
 * node through the same code, so the stage, `toSVG` and the server agree.
 */
import { isColor } from '../schema.js';
import type { CFDocument, Layer, Node, ProceduralNode, Scene, TextNode, TextRun, VariableDef } from '../types.js';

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
 *   `doc.assets` (or did not resolve at all), or a value given for a
 *   declared image variable is not an asset id;
 * - `bad_value`: a supplied value is not a string (`undefined` and `null`
 *   are allowed and mean "use the default"), a value or default of a colour
 *   variable is not `#rrggbb`/`#rrggbbaa`, or a substitution would make a
 *   text longer than the schema allows.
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
 * name = `[A-Za-z_][A-Za-z0-9_.-]*` (core `VARIABLE_NAME_PATTERN`).
 */
const PLACEHOLDER = /\{\{[ \t]*([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*\}\}/gu;

/** The `{{name}}` placeholder text for a variable name (no spaces). */
export function templatePlaceholder(name: string): string {
	return `{{${name}}}`;
}

/** Names of the `{{ name }}` placeholders in `text`, in order (repeats included). */
export function placeholderNames(text: string): string[] {
	return [...text.matchAll(PLACEHOLDER)].map((match) => match[1]!);
}

/** Longest string parameter of a procedural node (the schema's limit). */
const MAX_PARAM_LENGTH = 500;

/**
 * Replace `{{ name }}` placeholders in the string parameters of a procedural
 * node (CF-307: a bar chart's `values` or `labels` may name a text
 * variable). `replace(name, raw)` returns the new text of one placeholder or
 * `undefined` to keep it. Returns the new params, or `undefined` when nothing
 * changed; the input is not modified. Results may be longer than the schema
 * allows: callers check.
 */
export function replaceParamPlaceholders(
	params: ProceduralNode['params'],
	replace: (name: string, raw: string) => string | undefined
): Record<string, number | string> | undefined {
	let out: Record<string, number | string> | undefined;
	for (const [key, value] of Object.entries(params)) {
		if (typeof value !== 'string' || !value.includes('{{')) continue;
		let changed = false;
		const next = value.replace(PLACEHOLDER, (raw: string, name: string) => {
			const replacement = replace(name, raw);
			if (replacement === undefined) return raw;
			changed = true;
			return replacement;
		});
		if (!changed) continue;
		out ??= { ...params };
		Object.defineProperty(out, key, { value: next, enumerable: true, writable: true, configurable: true });
	}
	return out;
}

/** Names of the `{{ name }}` placeholders in the string parameters of a procedural node, in key order. */
export function paramPlaceholderNames(params: ProceduralNode['params']): string[] {
	const out: string[] = [];
	for (const value of Object.values(params)) if (typeof value === 'string') out.push(...placeholderNames(value));
	return out;
}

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

/** How often a document uses one variable name, per kind of use. */
export interface VariableUses {
	/** `{{ name }}` placeholders in text nodes and in procedural string parameters (CF-307) (each occurrence counts). */
	text: number;
	/** Image nodes whose `assetId` is `{ var: name }`. */
	image: number;
	/** Colour slots bound through `colorVars` (a node binding fill and stroke counts twice). */
	color: number;
}

/**
 * Every variable name the document declares or uses (all scenes, layers and
 * nested groups), with its uses per kind, sorted by name (UTF-16 code unit
 * order). Declared names without uses have zero counts; used names that are
 * not declared are included, so hosts can offer to declare them.
 */
export function templateVariableUses(doc: CFDocument): Map<string, VariableUses> {
	const uses = new Map<string, VariableUses>();
	const entry = (name: string): VariableUses => {
		let found = uses.get(name);
		if (!found) uses.set(name, (found = { text: 0, image: 0, color: 0 }));
		return found;
	};
	for (const name of Object.keys(doc.variables)) entry(name);
	for (const node of allNodes(doc)) {
		if (node.type === 'text') {
			for (const name of placeholderNames(node.text)) entry(name).text++;
		} else if (node.type === 'image' && typeof node.assetId !== 'string') {
			entry(node.assetId.var).image++;
		} else if (node.type === 'procedural') {
			for (const name of paramPlaceholderNames(node.params)) entry(name).text++;
		}
		if ((node.type === 'shape' || node.type === 'path' || node.type === 'text') && node.colorVars) {
			for (const name of Object.values(node.colorVars)) if (typeof name === 'string') entry(name).color++;
		}
	}
	return new Map([...uses].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Every variable name a document uses or declares, sorted (UTF-16 code unit
 * order) and unique: keys of `doc.variables`, names in `{{ name }}`
 * placeholders of text nodes (all scenes, layers and nested groups), `{ var }`
 * refs of image nodes and `colorVars` bindings. Names used but not declared
 * are included, so hosts can warn about them.
 */
export function listTemplateVariables(doc: CFDocument): string[] {
	return [...templateVariableUses(doc).keys()];
}

/** A placeholder that is being replaced, in original and new offsets. */
interface Replacement {
	start: number;
	end: number;
	newStart: number;
	newEnd: number;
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

/**
 * Replace `{{ name }}` placeholders of a text: `replace(name, raw)` returns
 * the new text of one placeholder (`raw` is the placeholder as written), or
 * `undefined` to keep it. Runs are remapped as {@link applyTemplateVariables}
 * describes. Returns `undefined` when nothing changed; the input is not
 * modified. The result may be longer than the schema allows: callers check.
 */
export function replacePlaceholders(
	node: Pick<TextNode, 'text' | 'runs'>,
	replace: (name: string, raw: string) => string | undefined
): { text: string; runs: TextRun[] } | undefined {
	const replacements: Replacement[] = [];
	let text = '';
	let cursor = 0;
	for (const match of node.text.matchAll(PLACEHOLDER)) {
		const value = replace(match[1]!, match[0]);
		if (value === undefined) continue;
		const start = match.index;
		const end = start + match[0].length;
		text += node.text.slice(cursor, start);
		const newStart = text.length;
		text += value;
		replacements.push({ start, end, newStart, newEnd: text.length });
		cursor = end;
	}
	if (replacements.length === 0) return undefined;
	text += node.text.slice(cursor);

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
	return { text, runs };
}

// ---------------------------------------------------------------------------
// Shared node resolution

type Values = Readonly<Record<string, string | null | undefined>>;

interface ResolveContext {
	readonly doc: CFDocument;
	/** `null`: the template view (text kept as written, images and colours from defaults). */
	readonly values: Values | null;
	readonly strict: boolean;
}

function declared(doc: CFDocument, name: string): VariableDef | undefined {
	return Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
}

function given(values: Values | null, name: string): string | undefined {
	if (!values || !Object.hasOwn(values, name)) return undefined;
	const value = values[name];
	return typeof value === 'string' ? value : undefined;
}

/** Text of a placeholder, or `undefined` to keep it verbatim. Only text variables (or undeclared names) substitute. */
function textValue(context: ResolveContext, name: string): string | undefined {
	if (context.values === null) return undefined;
	const def = declared(context.doc, name);
	if (def && def.type !== 'text') return undefined;
	return given(context.values, name) ?? def?.default;
}

/**
 * Text of a placeholder in a procedural parameter: like {@link textValue},
 * but the template view (`values === null`) uses the default too, since a
 * chart cannot draw a placeholder. `undefined` keeps it verbatim.
 */
function paramValue(context: ResolveContext, name: string): string | undefined {
	const def = declared(context.doc, name);
	if (def && def.type !== 'text') return undefined;
	return given(context.values, name) ?? def?.default;
}

function colorValue(context: ResolveContext, name: string, nodeId: string): string | undefined {
	const def = declared(context.doc, name);
	if (!def || def.type !== 'color') {
		if (context.strict) throw new TemplateError('bad_value', `node "${nodeId}": "${name}" is not a declared color variable`);
		return undefined;
	}
	const value = given(context.values, name);
	if (value !== undefined && isColor(value)) return value;
	if (isColor(def.default)) return def.default;
	if (context.strict) throw new TemplateError('bad_value', `color variable "${name}" has no valid default`);
	return undefined;
}

function hasAsset(doc: CFDocument, id: string | undefined): id is string {
	return id !== undefined && Object.hasOwn(doc.assets, id);
}

function imageValue(context: ResolveContext, name: string, nodeId: string): string | undefined {
	const value = given(context.values, name);
	const def = declared(context.doc, name);
	const fallback = def?.type === 'image' ? def.default : undefined;
	if (context.strict) {
		const resolved = value ?? fallback;
		if (!hasAsset(context.doc, resolved)) {
			throw new TemplateError(
				'unknown_asset',
				resolved === undefined
					? `image node "${nodeId}": variable "${name}" has no value and no default`
					: `image node "${nodeId}": variable "${name}" resolved to unknown asset "${resolved}"`
			);
		}
		return resolved;
	}
	if (hasAsset(context.doc, value)) return value;
	return hasAsset(context.doc, fallback) ? fallback : undefined;
}

/**
 * One node with its own template uses resolved (children of a group are not
 * visited). Returns the same object when nothing changes; never mutates.
 */
function resolveOwn(node: Node, context: ResolveContext): Node {
	let out: Node = node;
	if (node.type === 'text') {
		const replaced = context.values === null ? undefined : replacePlaceholders(node, (name) => textValue(context, name));
		if (replaced) {
			if (replaced.text.length > MAX_TEXT_LENGTH) {
				if (context.strict) {
					throw new TemplateError('bad_value', `text of node "${node.id}" would be ${replaced.text.length} characters (max ${MAX_TEXT_LENGTH})`);
				}
			} else out = { ...node, text: replaced.text, runs: replaced.runs };
		}
		const name = node.colorVars?.fill;
		if (name !== undefined) {
			const fill = colorValue(context, name, node.id);
			if (fill !== undefined && fill !== node.base.fill) out = { ...(out as TextNode), base: { ...node.base, fill } };
		}
	} else if (node.type === 'image' && typeof node.assetId !== 'string') {
		const assetId = imageValue(context, node.assetId.var, node.id);
		if (assetId !== undefined) out = { ...node, assetId };
	} else if (node.type === 'procedural') {
		const params = replaceParamPlaceholders(node.params, (name) => paramValue(context, name));
		if (params) {
			const long = Object.entries(params).find(([, value]) => typeof value === 'string' && value.length > MAX_PARAM_LENGTH);
			if (long) {
				if (context.strict) throw new TemplateError('bad_value', `parameter "${long[0]}" of node "${node.id}" would be ${String(long[1]).length} characters (max ${MAX_PARAM_LENGTH})`);
			} else out = { ...node, params };
		}
	} else if ((node.type === 'shape' || node.type === 'path') && node.colorVars) {
		const fillName = node.colorVars.fill;
		const strokeName = node.colorVars.stroke;
		if (fillName !== undefined) {
			const fill = colorValue(context, fillName, node.id);
			if (fill !== undefined && fill !== node.fill) out = { ...out, fill } as Node;
		}
		if (strokeName !== undefined && node.stroke) {
			const color = colorValue(context, strokeName, node.id);
			if (color !== undefined && color !== node.stroke.color) out = { ...out, stroke: { ...node.stroke, color } } as Node;
		}
	}
	// With values the colours are now literals, like substituted text and image ids: the bindings
	// are dropped so that drawing the result again (the renderer's or toSVG's template view, which
	// resolves bindings to defaults) keeps the applied colours.
	if (context.values !== null && (out.type === 'shape' || out.type === 'path' || out.type === 'text') && out.colorVars !== undefined) {
		const { colorVars: _bound, ...literal } = out;
		out = literal as Node;
	}
	return out;
}

function resolveNodes(nodes: Node[], context: ResolveContext, cache: WeakMap<Node, Node> | undefined): Node[] {
	let out: Node[] | undefined;
	for (const [index, node] of nodes.entries()) {
		const resolved = resolveNode(node, context, cache);
		if (resolved !== node) {
			out ??= nodes.slice();
			out[index] = resolved;
		}
	}
	return out ?? nodes;
}

function resolveNode(node: Node, context: ResolveContext, cache: WeakMap<Node, Node> | undefined): Node {
	const hit = cache?.get(node);
	if (hit) return hit;
	let out = resolveOwn(node, context);
	if (out.type === 'group') {
		const children = resolveNodes(out.children, context, cache);
		if (children !== out.children) out = { ...out, children };
	}
	cache?.set(node, out);
	return out;
}

function resolveDocument(doc: CFDocument, context: ResolveContext, cache: WeakMap<Node, Node> | undefined): CFDocument {
	let scenes: Scene[] | undefined;
	for (const [sceneIndex, scene] of doc.scenes.entries()) {
		let layers: Layer[] | undefined;
		for (const [layerIndex, layer] of scene.layers.entries()) {
			const children = resolveNodes(layer.children, context, cache);
			if (children !== layer.children) {
				layers ??= scene.layers.slice();
				layers[layerIndex] = { ...layer, children };
			}
		}
		if (layers) {
			scenes ??= doc.scenes.slice();
			scenes[sceneIndex] = { ...scene, layers };
		}
	}
	return scenes ? { ...doc, scenes } : doc;
}

/**
 * The document as it draws with template `values`, sharing every object that
 * does not change (the input is never mutated). Lenient: it never throws.
 *
 * - `values = null` is the template view the editor stage shows by default:
 *   text placeholders stay as written, image variables and colour bindings
 *   use their defaults.
 * - `values` given (possibly `{}`): like {@link applyTemplateVariables}
 *   (colour bindings become literals and are dropped, so resolving the
 *   result again, with `null` or other values, keeps them), but
 *   a value that does not fit its variable (an unknown asset, a malformed
 *   colour, a text that would get too long) falls back to the default, and a
 *   default that does not fit keeps the node as written (an image keeps its
 *   `{ var }`, which a renderer draws as a missing image; a text keeps its
 *   placeholders).
 *
 * Placeholders only take text variables or undeclared names; a placeholder
 * naming an image or colour variable stays verbatim.
 */
export function resolveTemplate(doc: CFDocument, values: Readonly<Record<string, string>> | null): CFDocument {
	return resolveDocument(doc, { doc, values, strict: false }, undefined);
}

/**
 * A memoised {@link resolveTemplate} for a stream of documents (the renderer
 * calls it on every store change): nodes that did not change between calls
 * (same object) resolve to the same object, so a renderer that compares
 * identities rebuilds only edited nodes. The memo is dropped when `values`,
 * `doc.variables` or `doc.assets` is a different object than last time.
 */
export function createTemplateResolver(): (doc: CFDocument, values: Readonly<Record<string, string>> | null) => CFDocument {
	let cache = new WeakMap<Node, Node>();
	let lastValues: unknown = Symbol('none');
	let lastVariables: unknown;
	let lastAssets: unknown;
	return (doc, values) => {
		if (values !== lastValues || doc.variables !== lastVariables || doc.assets !== lastAssets) {
			cache = new WeakMap();
			lastValues = values;
			lastVariables = doc.variables;
			lastAssets = doc.assets;
		}
		return resolveDocument(doc, { doc, values, strict: false }, cache);
	};
}

/**
 * Why `value` does not fit a variable of `type` in `doc`, or `undefined`
 * when it fits: a text longer than 20,000 characters, a colour that is not
 * `#rrggbb`/`#rrggbbaa`, an image value that is not the id of an asset of
 * `doc` (`""` is accepted with `isDefault`: no image yet). Shared by the
 * commands, the TemplatesPanel and {@link applyTemplateVariables}.
 */
export function variableValueIssue(doc: CFDocument, type: VariableDef['type'], value: unknown, opts: { isDefault?: boolean } = {}): string | undefined {
	if (typeof value !== 'string') return 'must be a string';
	if (type === 'text') return value.length > MAX_TEXT_LENGTH ? `must be at most ${MAX_TEXT_LENGTH} characters` : undefined;
	if (type === 'color') return isColor(value) ? undefined : 'must be a #rrggbb or #rrggbbaa color';
	if (value === '' && opts.isDefault) return undefined;
	return hasAsset(doc, value) ? undefined : `is not an asset of the document ("${value}")`;
}

/**
 * Return a NEW document with template variables substituted; the input is
 * never mutated and the result shares no objects with it.
 *
 * Text: each `{{ name }}` becomes `values[name]`, else
 * `doc.variables[name].default`; placeholders with neither stay verbatim, and
 * so do placeholders naming a declared image or colour variable.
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
 * Colours: each `colorVars` binding writes `values[name]`, else the
 * variable's default, into its slot (shape/path `fill`, `stroke.color`, text
 * `base.fill`) and the binding is dropped, so the result holds the colours as
 * plain literals (like substituted text and image ids) and draws the same in
 * a renderer or `toSVG` that resolves the template view again.
 *
 * Values of declared variables are validated against the type even when
 * unused: a colour value must be `#rrggbb`/`#rrggbbaa` and a text value at
 * most 20,000 characters (`bad_value`), an image value the id of an asset
 * (`unknown_asset`). A value that is neither a string nor `undefined`/`null`,
 * or a substituted text longer than 20,000 code units, throws `bad_value`.
 * `doc.variables` is kept unchanged so the result stays re-templatable by
 * id. The result passes `parseDocument` whenever the input did.
 */
export function applyTemplateVariables(doc: CFDocument, values: Record<string, string>): CFDocument {
	const images: [string, string][] = [];
	for (const [name, value] of Object.entries(values) as [string, unknown][]) {
		if (value === undefined || value === null) continue;
		if (typeof value !== 'string') throw new TemplateError('bad_value', `value of "${name}" must be a string`);
		const def = declared(doc, name);
		if (def?.type === 'image') images.push([name, value]);
		else if (def) {
			const issue = variableValueIssue(doc, def.type, value);
			if (issue !== undefined) throw new TemplateError('bad_value', `value of "${name}" ${issue}`);
		}
	}
	// Image nodes report unknown assets with their node id; values of unused image variables are checked after.
	const resolved = resolveDocument(doc, { doc, values, strict: true }, undefined);
	for (const [name, value] of images) {
		if (!hasAsset(doc, value)) throw new TemplateError('unknown_asset', `value of "${name}" ${variableValueIssue(doc, 'image', value)!}`);
	}
	return clonePlain(resolved);
}
