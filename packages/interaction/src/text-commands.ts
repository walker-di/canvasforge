import {
	MAX_TEXT_LENGTH,
	MIXED,
	StoreError,
	TEXT_STYLE_KEYS,
	findNode,
	graphemeFloor,
	normalizeRuns,
	sanitizeTextStylePatch,
	textStyleState,
	togglePatch,
	type CFDocument,
	type DocumentStore,
	type HistoryEntry,
	type TextNode,
	type TextRun,
	type TextStyle,
	type TextStylePatch,
	type TextStyleState,
	type TextToggle
} from '@canvasforge/core';
import { isLockedInDocument } from './commands.js';

/** History label of a committed inline text editing session (CF-204). */
export const TEXT_LABEL = 'text';
/** History label of a toolbar style change applied to whole text nodes. */
export const TEXT_STYLE_LABEL = 'text-style';

/** Store target of text edits of node `id` (`text:<id>`). */
export function textHistoryTarget(id: string): string {
	return `${TEXT_LABEL}:${id}`;
}

/** The text node `id` of `doc`, or `undefined`. */
export function textNodeOf(doc: CFDocument, id: string): TextNode | undefined {
	const node = findNode(doc, id)?.node;
	return node?.type === 'text' ? node : undefined;
}

/**
 * Run `recipe` as one history entry that never merges with its neighbours
 * (a store gesture with a single update, committed at once). Returns the
 * entry, or `null` when nothing changed. `null` too when another gesture
 * owns the store (a drag): the edit is dropped rather than interleaved.
 */
function oneEntry(store: DocumentStore, label: string, target: string, recipe: (draft: CFDocument) => void): HistoryEntry | null {
	let gesture;
	try {
		gesture = store.beginGesture(label, { target });
	} catch (error) {
		if (error instanceof StoreError && error.code === 'gesture_active') return null;
		throw error;
	}
	try {
		gesture.update((draft) => recipe(draft as CFDocument));
	} catch (error) {
		gesture.cancel();
		throw error;
	}
	return gesture.commit();
}

/**
 * Write an inline editing session's result into text node `id` (`text` and
 * normalised `runs`; nothing else) as ONE history entry labelled
 * {@link TEXT_LABEL}, target {@link textHistoryTarget}, which never merges
 * with another session. An unchanged node records nothing (`null`).
 * `autoHeight` boxes follow the new text through the layout; fixed boxes
 * keep their `height`. Text past {@link MAX_TEXT_LENGTH} UTF-16 units (the
 * schema's limit) is cut at a grapheme boundary.
 */
export function commitTextEdit(store: DocumentStore, id: string, value: { text: string; runs: readonly TextRun[] }): HistoryEntry | null {
	const node = textNodeOf(store.get(), id);
	if (!node) return null;
	const text = value.text.length > MAX_TEXT_LENGTH ? value.text.slice(0, graphemeFloor(value.text, MAX_TEXT_LENGTH)) : value.text;
	const runs = normalizeRuns({ text, base: node.base, runs: value.runs });
	if (node.text === text && JSON.stringify(node.runs) === JSON.stringify(runs)) return null;
	return oneEntry(store, TEXT_LABEL, textHistoryTarget(id), (draft) => {
		const target = textNodeOf(draft, id);
		if (!target) return;
		target.text = text;
		target.runs = runs.map((run) => ({ start: run.start, end: run.end, style: { ...run.style } }));
	});
}

/** The unlocked text nodes among `ids` (in order, without duplicates). */
export function editableTextNodes(doc: CFDocument, ids: readonly string[]): string[] {
	return [...new Set(ids)].filter((id) => textNodeOf(doc, id) !== undefined && !isLockedInDocument(doc, id));
}

/**
 * Effective style of whole text nodes for a toolbar: each property's value
 * when every drawn character of every node has the same one, else `mixed`.
 * `null` when `ids` names no text node.
 */
export function textNodesStyleState(doc: CFDocument, ids: readonly string[]): TextStyleState | null {
	let out: Record<string, unknown> | null = null;
	for (const id of new Set(ids)) {
		const node = textNodeOf(doc, id);
		if (!node) continue;
		const state = textStyleState(node, 0, node.text.length) as unknown as Record<string, unknown>;
		if (out === null) out = { ...state };
		else for (const key of Object.keys(out)) if (out[key] !== MIXED && out[key] !== state[key]) out[key] = MIXED;
	}
	return out as TextStyleState | null;
}

/**
 * Apply a style patch to the whole of each text node in `ids` (locked and
 * non-text nodes are skipped) as ONE history entry labelled
 * {@link TEXT_STYLE_LABEL}: each set key goes to the node's `base` and is
 * removed from its runs (so the whole node shows it); a `null` key is
 * removed from the runs and, for the optional `background`, `underline` and
 * `strike`, from the base. Values are made schema-valid first (see core
 * `sanitizeTextStylePatch`). Returns the entry, or `null` when nothing changed.
 */
export function styleTextNodes(store: DocumentStore, ids: readonly string[], input: TextStylePatch): HistoryEntry | null {
	const targets = editableTextNodes(store.get(), ids);
	if (targets.length === 0) return null;
	const patch = sanitizeTextStylePatch(input);
	const keys = TEXT_STYLE_KEYS.filter((key) => patch[key] !== undefined);
	if (keys.length === 0) return null;
	return oneEntry(store, TEXT_STYLE_LABEL, `${TEXT_STYLE_LABEL}:${[...targets].sort().join(',')}`, (draft) => {
		for (const id of targets) {
			const node = textNodeOf(draft, id);
			if (!node) continue;
			const nextBase: Record<string, unknown> = { ...node.base };
			for (const key of keys) {
				const value = patch[key];
				if (value === null) {
					if (key === 'background' || key === 'underline' || key === 'strike') delete nextBase[key];
				} else nextBase[key] = value;
			}
			const base = nextBase as unknown as TextStyle;
			const runs = node.runs.map((run) => {
				const style: Record<string, unknown> = { ...run.style };
				for (const key of keys) delete style[key];
				return { start: run.start, end: run.end, style: style as Partial<TextStyle> };
			});
			const normalised = normalizeRuns({ text: node.text, base, runs });
			if (JSON.stringify(node.base) !== JSON.stringify(base)) node.base = base;
			if (JSON.stringify(node.runs) !== JSON.stringify(normalised)) node.runs = normalised;
		}
	});
}

/**
 * Toggle bold, italic, underline or strike on whole text nodes (one history
 * entry): off when every node already has it everywhere, otherwise on.
 */
export function toggleTextNodes(store: DocumentStore, ids: readonly string[], toggle: TextToggle): HistoryEntry | null {
	const doc = store.get();
	const state = textNodesStyleState(doc, editableTextNodes(doc, ids));
	if (state === null) return null;
	return styleTextNodes(store, ids, togglePatch(toggle, state[toggle] !== true));
}
