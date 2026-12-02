/**
 * Template variable commands (RF-10, CF-209). Like the other editing commands
 * each one validates against the current snapshot first (throwing
 * {@link CommandError} without touching state) and then performs exactly one
 * `store.transact`, so it is one undo step.
 *
 * Rules:
 * - Names match `VARIABLE_NAME_PATTERN` (`[A-Za-z_][A-Za-z0-9_.-]*`, at most
 *   80 characters), the names `{{ name }}` placeholders can carry.
 * - Defaults fit the type (`variableValueIssue`): text at most 20,000
 *   characters, image the id of a document asset or `""` (no image yet; not
 *   for an image variable a node uses), colour `#rrggbb`/`#rrggbbaa`.
 * - A variable's type must match its uses: placeholders need `text`, image
 *   refs `image`, colour bindings `color`. Defining, retyping or binding
 *   against that throws `in_use`.
 * - Bound colour slots keep a literal equal to the variable's default: binding,
 *   changing a colour default and unbinding write it (see `ColorVars`).
 * - `removeVariable` refuses a used variable (`in_use`) unless called with
 *   `{ inline: true }`, which writes the default into every use first.
 */
import { MAX_VARIABLE_NAME_LENGTH, VARIABLE_NAME_PATTERN, isColor } from '../schema.js';
import { proceduralParamIssues } from '../procedural/params.js';
import { replaceParamPlaceholders, replacePlaceholders, templatePlaceholder, templateVariableUses, variableValueIssue, type VariableUses } from '../templates/templates.js';
import type { AssetRef, CFDocument, ColorVarSlot, ColorVars, Node, VariableDef, VariableType } from '../types.js';
import { VARIABLE_TYPES } from '../types.js';
import { CommandError } from './commands.js';
import { findNode, iterateNodes, type NodeLocation } from './find.js';
import type { DocumentStore } from './store.js';

const MAX_TEXT_LENGTH = 20_000;

function fail(code: ConstructorParameters<typeof CommandError>[0], message: string): never {
	throw new CommandError(code, message);
}

function getAt(root: unknown, path: readonly (string | number)[]): unknown {
	let current = root;
	for (const key of path) current = (current as Record<string, unknown>)[key as string];
	return current;
}

/** Why `name` is not a valid variable name, or `undefined`. */
export function variableNameIssue(name: unknown): string | undefined {
	if (typeof name !== 'string' || name.length === 0) return 'a name is required';
	if (name.length > MAX_VARIABLE_NAME_LENGTH) return `a name has at most ${MAX_VARIABLE_NAME_LENGTH} characters`;
	if (name === '__proto__') return 'this name is reserved';
	if (!VARIABLE_NAME_PATTERN.test(name)) return 'a name starts with a letter or "_" and contains only letters, digits, "_", "." and "-"';
	return undefined;
}

function checkName(name: unknown): asserts name is string {
	const issue = variableNameIssue(name);
	if (issue !== undefined) fail('invalid', `variable name ${JSON.stringify(name)}: ${issue}`);
}

function checkType(type: unknown): asserts type is VariableType {
	if (!(VARIABLE_TYPES as readonly unknown[]).includes(type)) fail('invalid', `variable type ${JSON.stringify(type)} must be one of ${VARIABLE_TYPES.join(', ')}`);
}

function isDeclared(doc: CFDocument, name: string): boolean {
	return Object.hasOwn(doc.variables, name);
}

function requireVariable(doc: CFDocument, name: string): VariableDef {
	if (!isDeclared(doc, name)) fail('not_found', `variable "${name}" is not declared`);
	return doc.variables[name]!;
}

function usesOf(doc: CFDocument, name: string): VariableUses {
	return templateVariableUses(doc).get(name) ?? { text: 0, image: 0, color: 0 };
}

/** The uses of `uses` that a variable of `type` cannot serve. */
export function conflictingUses(uses: VariableUses, type: VariableType): number {
	return (type === 'text' ? 0 : uses.text) + (type === 'image' ? 0 : uses.image) + (type === 'color' ? 0 : uses.color);
}

function checkDefault(doc: CFDocument, type: VariableType, value: unknown, name: string): asserts value is string {
	const issue = variableValueIssue(doc, type, value, { isDefault: true });
	if (issue !== undefined) fail('invalid', `default of "${name}" ${issue}`);
}

/** Write `color` into every slot bound to `name` (draft). */
function writeBoundColor(draft: CFDocument, name: string, color: string): void {
	for (const { node } of iterateNodes(draft)) writeSlotsOf(node, name, color);
}

function writeSlotsOf(node: Node, name: string, color: string): void {
	if (node.type === 'text') {
		if (node.colorVars?.fill === name) node.base.fill = color;
	} else if (node.type === 'shape' || node.type === 'path') {
		if (node.colorVars?.fill === name) node.fill = color;
		if (node.colorVars?.stroke === name && node.stroke) node.stroke.color = color;
	}
}

/** A copy of `record` with key `from` renamed to `to` in place (key order kept). */
function renameKey<T>(record: Record<string, T>, from: string, to: string): Record<string, T> {
	const out: Record<string, T> = {};
	for (const [key, value] of Object.entries(record)) {
		Object.defineProperty(out, key === from ? to : key, { value, enumerable: true, writable: true, configurable: true });
	}
	return out;
}

/**
 * Declare a variable. `def.type` must suit the name's existing uses (an
 * undeclared name used by placeholders is declared as `text`).
 * Label `define-variable`.
 * @throws CommandError `invalid` (bad name, already declared, bad type or
 *   default) or `in_use` (the uses need another type).
 */
export function defineVariable(store: DocumentStore, name: string, def: VariableDef): void {
	const doc = store.get();
	checkName(name);
	if (isDeclared(doc, name)) fail('invalid', `variable "${name}" is already declared`);
	checkType(def?.type);
	checkDefault(doc, def.type, def.default, name);
	if (conflictingUses(usesOf(doc, name), def.type) > 0) fail('in_use', `"${name}" is used in a way a ${def.type} variable cannot serve`);
	const value: VariableDef = { type: def.type, default: def.default };
	store.transact('define-variable', (draft) => {
		(draft as unknown as CFDocument).variables[name] = value;
	});
}

/**
 * Change a variable's type and/or default. A type change is refused with
 * `in_use` while the document uses the variable in a way the new type cannot
 * serve; the default (the patched one, else the current one) must fit the
 * resulting type. Changing a colour default also rewrites the literal of every
 * bound slot in the same step. An image variable that a node uses cannot go
 * back to the `""` default (`invalid`). Label `update-variable`, target
 * `variable:<name>`, so typing a default or dragging a colour coalesces.
 * @throws CommandError `not_found`, `invalid` or `in_use`.
 */
export function updateVariable(store: DocumentStore, name: string, patch: Partial<VariableDef>): void {
	const doc = store.get();
	const current = requireVariable(doc, name);
	for (const key of Object.keys(patch)) if (key !== 'type' && key !== 'default') fail('invalid', `variable field "${key}" cannot be changed`);
	const type = patch.type ?? current.type;
	checkType(type);
	const value = patch.default ?? current.default;
	checkDefault(doc, type, value, name);
	const uses = usesOf(doc, name);
	if (type !== current.type && conflictingUses(uses, type) > 0) {
		fail('in_use', `"${name}" is used as a ${current.type} variable; remove those uses before making it ${type}`);
	}
	// "" (no image yet) only while no node shows the variable: a bound image would draw as missing,
	// and unbinding or removing with { inline } would have no image to keep.
	if (type === 'image' && value === '' && current.default !== '' && uses.image > 0) {
		fail('invalid', `image variable "${name}" is used, so its default must be an image`);
	}
	store.transact(
		'update-variable',
		(draft) => {
			const root = draft as unknown as CFDocument;
			const def = root.variables[name]!;
			def.type = type;
			def.default = value;
			if (type === 'color' && isColor(value)) writeBoundColor(root, name, value);
		},
		{ target: `variable:${name}` }
	);
}

/**
 * Rename a variable and rewrite every use in ONE step: `{{ from }}`
 * placeholders in all text nodes of all scenes (spacing inside the braces is
 * kept, runs are remapped), image `{ var }` refs and colour bindings. `from`
 * may also be a used but undeclared name (only its uses are rewritten).
 * Label `rename-variable`.
 * @throws CommandError `not_found` (neither declared nor used), `invalid`
 *   (bad new name, the new name is already declared or used, a text would
 *   get too long).
 */
export function renameVariable(store: DocumentStore, from: string, to: string): void {
	const doc = store.get();
	const all = templateVariableUses(doc);
	if (!all.has(from)) fail('not_found', `variable "${from}" is not declared or used`);
	checkName(to);
	if (to === from) return;
	if (all.has(to)) fail('invalid', `"${to}" is already declared or used`);
	const texts: { location: NodeLocation; text: string; runs: unknown }[] = [];
	for (const location of iterateNodes(doc)) {
		const node = location.node;
		if (node.type !== 'text') continue;
		const replaced = replacePlaceholders(node, (name, raw) => (name === from ? raw.replace(from, to) : undefined));
		if (!replaced) continue;
		if (replaced.text.length > MAX_TEXT_LENGTH) fail('invalid', `text of node "${node.id}" would be longer than ${MAX_TEXT_LENGTH} characters`);
		texts.push({ location, text: replaced.text, runs: replaced.runs });
	}
	const params = proceduralParamEdits(doc, (name, raw) => (name === from ? raw.replace(from, to) : undefined));
	store.transact('rename-variable', (draft) => {
		const root = draft as unknown as CFDocument;
		if (isDeclared(root, from)) root.variables = renameKey(JSON.parse(JSON.stringify(root.variables)) as CFDocument['variables'], from, to);
		for (const { location, text, runs } of texts) {
			const node = getAt(root, location.path) as Record<string, unknown>;
			node['text'] = text;
			node['runs'] = runs;
		}
		writeParams(root, params);
		for (const { node } of iterateNodes(root)) {
			if (node.type === 'image' && typeof node.assetId !== 'string' && node.assetId.var === from) node.assetId = { var: to };
			if ((node.type === 'shape' || node.type === 'path' || node.type === 'text') && node.colorVars) {
				const vars = node.colorVars as ColorVars;
				if (vars.fill === from) vars.fill = to;
				if (vars.stroke === from) vars.stroke = to;
			}
		}
	});
}

/**
 * Remove a declared variable. A variable the document uses is refused with
 * `in_use`, unless `options.inline` is `true`: then every use is replaced by
 * the default first, in the same step: placeholders become the default text
 * (runs remapped), image refs the default asset id (refused with `invalid`
 * when the default is not an asset), colour bindings are dropped (their
 * literals already hold the default). Label `remove-variable`.
 * @throws CommandError `not_found`, `in_use` or `invalid`.
 */
export function removeVariable(store: DocumentStore, name: string, options: { inline?: boolean } = {}): void {
	const doc = store.get();
	const def = requireVariable(doc, name);
	const uses = usesOf(doc, name);
	const used = uses.text + uses.image + uses.color > 0;
	if (used && !options.inline) fail('in_use', `"${name}" is used ${uses.text + uses.image + uses.color} time(s); pass { inline: true } to replace the uses with its default`);
	const texts: { location: NodeLocation; text: string; runs: unknown }[] = [];
	if (uses.text > 0) {
		for (const location of iterateNodes(doc)) {
			if (location.node.type !== 'text') continue;
			const replaced = replacePlaceholders(location.node, (found) => (found === name ? def.default : undefined));
			if (!replaced) continue;
			if (replaced.text.length > MAX_TEXT_LENGTH) fail('invalid', `text of node "${location.node.id}" would be longer than ${MAX_TEXT_LENGTH} characters`);
			texts.push({ location, text: replaced.text, runs: replaced.runs });
		}
	}
	const params = uses.text > 0 ? proceduralParamEdits(doc, (found) => (found === name ? def.default : undefined)) : [];
	if (uses.image > 0 && !Object.hasOwn(doc.assets, def.default)) fail('invalid', `image variable "${name}" has no default image to put in its place`);
	if (uses.color > 0 && !isColor(def.default)) fail('invalid', `color variable "${name}" has no valid default to put in its place`);
	store.transact('remove-variable', (draft) => {
		const root = draft as unknown as CFDocument;
		delete root.variables[name];
		for (const { location, text, runs } of texts) {
			const node = getAt(root, location.path) as Record<string, unknown>;
			node['text'] = text;
			node['runs'] = runs;
		}
		writeParams(root, params);
		for (const { node } of iterateNodes(root)) {
			if (node.type === 'image' && typeof node.assetId !== 'string' && node.assetId.var === name) node.assetId = def.default;
			if ((node.type === 'shape' || node.type === 'path' || node.type === 'text') && node.colorVars) {
				writeSlotsOf(node, name, def.default);
				const vars = node.colorVars as ColorVars;
				if (vars.fill === name) delete vars.fill;
				if (vars.stroke === name) delete vars.stroke;
				if (Object.keys(vars).length === 0) delete node.colorVars;
			}
		}
	});
}

/**
 * New `params` of every procedural node whose string parameters hold a
 * placeholder `replace` rewrites (CF-307), each rewritten parameter checked
 * with `proceduralParamIssues` (`invalid` when one would get too long or stop parsing, e.g. a
 * bar chart's values inlined from a default that is not a number list).
 */
function proceduralParamEdits(doc: CFDocument, replace: (name: string, raw: string) => string | undefined): { location: NodeLocation; params: Record<string, number | string> }[] {
	const out: { location: NodeLocation; params: Record<string, number | string> }[] = [];
	for (const location of iterateNodes(doc)) {
		const node = location.node;
		if (node.type !== 'procedural') continue;
		const params = replaceParamPlaceholders(node.params, replace);
		if (!params) continue;
		// Only the rewritten params are checked: another param loaded leniently stays as it is.
		const changed = Object.fromEntries(Object.entries(params).filter(([key, value]) => value !== node.params[key]));
		const issue = proceduralParamIssues(node.preset, changed)[0];
		if (issue) fail('invalid', `parameter "${issue.key}" of node "${node.id}" would be invalid: ${issue.message}`);
		out.push({ location, params });
	}
	return out;
}

function writeParams(root: CFDocument, edits: readonly { location: NodeLocation; params: Record<string, number | string> }[]): void {
	for (const { location, params } of edits) {
		const node = getAt(root, location.path) as Record<string, unknown>;
		node['params'] = { ...params };
	}
}

function requireNodeOf(doc: CFDocument, nodeId: string): NodeLocation {
	return findNode(doc, nodeId) ?? fail('not_found', `node "${nodeId}" not found`);
}

/**
 * Bind an image node to an image variable (`assetId = { var: name }`), or
 * unbind it with `name = null`, which writes the variable's default asset id
 * back as a literal (`invalid` when the default is not an asset). Binding a
 * variable whose default is `""` makes the node's current asset the default
 * in the same step, so the stage keeps showing it. Label `bind-variable`.
 * @throws CommandError `not_found` (node or variable) or `invalid` (not an
 *   image node, not an image variable).
 */
export function bindImageVariable(store: DocumentStore, nodeId: string, name: string | null): void {
	const doc = store.get();
	const location = requireNodeOf(doc, nodeId);
	const node = location.node;
	if (node.type !== 'image') fail('invalid', `node "${nodeId}" is not an image`);
	if (name === null) {
		if (typeof node.assetId === 'string') return;
		const def = isDeclared(doc, node.assetId.var) ? doc.variables[node.assetId.var]! : undefined;
		const assetId = def?.default ?? '';
		if (!Object.hasOwn(doc.assets, assetId)) fail('invalid', `image variable "${node.assetId.var}" has no default image to keep`);
		store.transact('bind-variable', (draft) => {
			(getAt(draft, location.path) as { assetId: unknown }).assetId = assetId;
		});
		return;
	}
	const def = requireVariable(doc, name);
	if (def.type !== 'image') fail('invalid', `variable "${name}" is not an image variable`);
	const current = typeof node.assetId === 'string' ? node.assetId : undefined;
	store.transact('bind-variable', (draft) => {
		const root = draft as unknown as CFDocument;
		(getAt(root, location.path) as { assetId: unknown }).assetId = { var: name };
		if (root.variables[name]!.default === '' && current !== undefined) root.variables[name]!.default = current;
	});
}

/**
 * Make `asset` (an image) the default of image variable `name` in ONE step
 * (label `update-variable`, target `variable:<name>`): the asset is added, or
 * reused when an asset with that id holds the same content (equal `sha256`,
 * else equal `src`). The templates panel's upload.
 * @throws CommandError `not_found` (variable) or `invalid` (not an image
 *   variable or asset, the id holds other content).
 */
export function setVariableImage(store: DocumentStore, name: string, asset: AssetRef): void {
	const doc = store.get();
	const def = requireVariable(doc, name);
	if (def.type !== 'image') fail('invalid', `variable "${name}" is not an image variable`);
	if (asset?.kind !== 'image' || typeof asset.id !== 'string' || asset.id.length === 0 || typeof asset.src !== 'string' || asset.src.length === 0) {
		fail('invalid', 'setVariableImage needs an image asset with an id and a src');
	}
	const existing = Object.hasOwn(doc.assets, asset.id) ? doc.assets[asset.id] : undefined;
	if (existing !== undefined) {
		const same = existing.kind === 'image' && (existing.sha256 !== undefined && asset.sha256 !== undefined ? existing.sha256 === asset.sha256 : existing.src === asset.src);
		if (!same) fail('invalid', `asset id "${asset.id}" is already used by other content`);
	}
	const value: AssetRef = JSON.parse(JSON.stringify(asset)) as AssetRef;
	store.transact(
		'update-variable',
		(draft) => {
			const root = draft as unknown as CFDocument;
			if (existing === undefined) root.assets[value.id] = value;
			root.variables[name]!.default = value.id;
		},
		{ target: `variable:${name}` }
	);
}

/** The colour slots a node supports: shapes and paths `fill` and `stroke` (stroke only with a stroke), text `fill`. */
export function colorVarSlots(node: Node): ColorVarSlot[] {
	if (node.type === 'text') return ['fill'];
	if (node.type === 'shape' || node.type === 'path') return node.stroke ? ['fill', 'stroke'] : ['fill'];
	return [];
}

/**
 * Bind a colour slot of a node to a colour variable, or unbind it with
 * `name = null`. Binding writes the variable's default into the slot's literal
 * (a shape's gradient fill becomes that solid colour); unbinding keeps the
 * literal, which already equals the current default, so the node looks the
 * same afterwards. Slots: shape/path `fill` and `stroke` (`stroke` needs a
 * stroke), text `fill` (`base.fill`). Label `bind-variable`.
 * @throws CommandError `not_found` (node or variable) or `invalid` (slot not
 *   supported, not a colour variable, no valid colour default).
 */
export function bindColorVariable(store: DocumentStore, nodeId: string, slot: ColorVarSlot, name: string | null): void {
	const doc = store.get();
	const location = requireNodeOf(doc, nodeId);
	const node = location.node;
	if (!colorVarSlots(node).includes(slot)) fail('invalid', `node "${nodeId}" has no "${slot}" colour slot`);
	if (name === null) {
		const vars = (node as { colorVars?: ColorVars }).colorVars;
		const bound = vars?.[slot];
		if (bound === undefined) return;
		const def = isDeclared(doc, bound) ? doc.variables[bound] : undefined;
		store.transact('bind-variable', (draft) => {
			const target = getAt(draft, location.path) as Node & { colorVars?: ColorVars };
			if (def && def.type === 'color' && isColor(def.default)) writeSlotsOf(target, bound, def.default);
			delete target.colorVars![slot];
			if (Object.keys(target.colorVars!).length === 0) delete target.colorVars;
		});
		return;
	}
	const def = requireVariable(doc, name);
	if (def.type !== 'color') fail('invalid', `variable "${name}" is not a color variable`);
	if (!isColor(def.default)) fail('invalid', `color variable "${name}" needs a #rrggbb or #rrggbbaa default`);
	store.transact('bind-variable', (draft) => {
		const target = getAt(draft, location.path) as Node & { colorVars?: ColorVars };
		target.colorVars = { ...(target.colorVars ?? {}), [slot]: name };
		writeSlotsOf(target, name, def.default);
	});
}

/**
 * Insert a `{{name}}` placeholder into a text node at UTF-16 offset `at`
 * (default: the end), as a command (the editor inserts at the caret through
 * the inline editor instead). Like typing, the placeholder takes the style of
 * the character before `at`. Label `insert-placeholder`.
 * @throws CommandError `not_found`, `invalid` (not a text node, bad name or
 *   offset, too long).
 */
export function insertPlaceholder(store: DocumentStore, nodeId: string, name: string, at?: number): void {
	checkName(name);
	const doc = store.get();
	const location = requireNodeOf(doc, nodeId);
	const node = location.node;
	if (node.type !== 'text') fail('invalid', `node "${nodeId}" is not a text`);
	const offset = at ?? node.text.length;
	if (!Number.isInteger(offset) || offset < 0 || offset > node.text.length) fail('invalid', `offset ${offset} is outside the text`);
	const insert = templatePlaceholder(name);
	if (node.text.length + insert.length > MAX_TEXT_LENGTH) fail('invalid', `text of node "${nodeId}" would be longer than ${MAX_TEXT_LENGTH} characters`);
	const grow = insert.length;
	// Like typing: the run holding the character before the caret takes the placeholder; later runs shift.
	const runs = node.runs.map((run) =>
		run.end < offset ? run : run.start < offset ? { ...run, end: run.end + grow } : { ...run, start: run.start + grow, end: run.end + grow }
	);
	store.transact('insert-placeholder', (draft) => {
		const target = getAt(draft, location.path) as Record<string, unknown>;
		target['text'] = node.text.slice(0, offset) + insert + node.text.slice(offset);
		target['runs'] = runs;
	});
}
