/**
 * Framework-free model of the templates panel and the inspector's variable
 * bindings (CF-209). Pure functions over a document; the bindings render them.
 */
import {
	colorVarSlots,
	findNode,
	templateVariableUses,
	type AssetRef,
	type CFDocument,
	type ColorVarSlot,
	type ColorVars,
	type VariableDef,
	type VariableType,
	type VariableUses
} from '@canvasforge/core';

/** One row of the templates panel. */
export interface TemplateVariableRow {
	name: string;
	/** The declaration, or `undefined` for a name used but not declared. */
	def: VariableDef | undefined;
	uses: VariableUses;
	/** Total number of uses. */
	useCount: number;
	/** The type a Declare action should use: from the uses (image refs, colour bindings), else `text`. */
	suggestedType: VariableType;
}

/**
 * Rows of the templates panel: declared variables first (in declaration
 * order), then names used but not declared (sorted), each with its uses.
 */
export function templateVariableRows(doc: CFDocument): TemplateVariableRow[] {
	const uses = templateVariableUses(doc);
	const row = (name: string): TemplateVariableRow => {
		const found = uses.get(name) ?? { text: 0, image: 0, color: 0 };
		const def = Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
		return {
			name,
			def,
			uses: found,
			useCount: found.text + found.image + found.color,
			suggestedType: found.image > 0 ? 'image' : found.color > 0 ? 'color' : 'text'
		};
	};
	const declared = Object.keys(doc.variables).map(row);
	const undeclared = [...uses.keys()].filter((name) => !Object.hasOwn(doc.variables, name)).map(row);
	return [...declared, ...undeclared];
}

/**
 * Names a `{{name}}` placeholder can take (the insert-placeholder controls):
 * declared text variables, then undeclared names whose uses suggest text, in
 * {@link templateVariableRows} order.
 */
export function placeholderVariableNames(doc: CFDocument): string[] {
	return templateVariableRows(doc)
		.filter((row) => (row.def ? row.def.type === 'text' : row.suggestedType === 'text'))
		.map((row) => row.name);
}

/**
 * Whether any of `nodeIds` binds `slot` to a colour variable. Controls that
 * would write that slot's literal (fill and stroke colours, fill opacity, the
 * Stroke checkbox, a text colour outside inline editing) are disabled then,
 * for one element or several: the binding would hide the edit.
 */
export function anyColorSlotBound(doc: CFDocument, nodeIds: readonly string[], slot: ColorVarSlot): boolean {
	return nodeIds.some((id) => {
		const node = findNode(doc, id)?.node;
		return node !== undefined && colorVarSlots(node).includes(slot) && (node as { colorVars?: ColorVars }).colorVars?.[slot] !== undefined;
	});
}

/** The default of a new variable of `type`: text the name itself, image the first image asset (or `""`), colour mid grey. */
export function defaultVariableValue(doc: CFDocument, type: VariableType, name: string): string {
	if (type === 'text') return name;
	if (type === 'color') return '#808080';
	return imageAssets(doc)[0]?.id ?? '';
}

/** Image assets of the document (the choices of an image variable), in document order. */
export function imageAssets(doc: CFDocument): AssetRef[] {
	return Object.values(doc.assets).filter((asset) => asset.kind === 'image');
}

/** Names of the declared variables of `type`, in declaration order. */
export function variablesOfType(doc: CFDocument, type: VariableType): string[] {
	return Object.entries(doc.variables)
		.filter(([, def]) => def.type === type)
		.map(([name]) => name);
}

/** A binding field of the inspector: the bound variable of every node, `'mixed'` when they differ, `null` when none is bound. */
export type BindingValue = string | null | 'mixed';

/**
 * The colour variable bound to `slot` across `nodeIds` (only nodes that have
 * the slot count), or `undefined` when none of them has the slot.
 */
export function colorBinding(doc: CFDocument, nodeIds: readonly string[], slot: ColorVarSlot): { value: BindingValue; nodeIds: string[] } | undefined {
	const ids: string[] = [];
	let value: BindingValue | undefined;
	for (const id of nodeIds) {
		const node = findNode(doc, id)?.node;
		if (!node || !colorVarSlots(node).includes(slot)) continue;
		ids.push(id);
		const bound = (node as { colorVars?: ColorVars }).colorVars?.[slot] ?? null;
		value = value === undefined || value === bound ? bound : 'mixed';
	}
	return value === undefined ? undefined : { value, nodeIds: ids };
}

/** The image variable bound across `nodeIds` (image nodes only), or `undefined` when none is an image. */
export function imageBinding(doc: CFDocument, nodeIds: readonly string[]): { value: BindingValue; nodeIds: string[] } | undefined {
	const ids: string[] = [];
	let value: BindingValue | undefined;
	for (const id of nodeIds) {
		const node = findNode(doc, id)?.node;
		if (!node || node.type !== 'image') continue;
		ids.push(id);
		const bound = typeof node.assetId === 'string' ? null : node.assetId.var;
		value = value === undefined || value === bound ? bound : 'mixed';
	}
	return value === undefined ? undefined : { value, nodeIds: ids };
}
