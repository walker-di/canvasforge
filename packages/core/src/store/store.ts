import { applyPatches, enablePatches, freeze, produceWithPatches, type Draft, type Patch } from 'immer';
import type { CFDocument } from '../types.js';

enablePatches();

/** An immer JSON patch (`op`, `path`, `value`). Re-exported under a unique name. */
export type CFPatch = Patch;
/** A mutable immer draft of `T`, handed to {@link DocumentStore.transact} recipes. */
export type CFDraft<T> = Draft<T>;

/** One undoable step. Entries are frozen and replaced (never mutated) when coalesced. */
export interface HistoryEntry {
	/** Human label of the edit, e.g. `"add-scene"` or `"set-props"`. */
	label: string;
	/** What the edit touched (usually an id); only entries with a target coalesce. */
	target?: string;
	/** Patches that redo the step, in application order. Deeply frozen. */
	patches: CFPatch[];
	/** Patches that undo the step, in application order. Deeply frozen. */
	inverse: CFPatch[];
	/** Clock reading (`StoreOptions.now`, ms) of the latest transact merged into this entry. */
	at: number;
}

/** Options for {@link createStore}. */
export interface StoreOptions {
	/**
	 * `internal` (default): the store keeps undo/redo history.
	 * `external`: nothing is recorded and `undo`/`redo` always return `false`;
	 * the host owns history and rebuilds it from the patches subscribers get.
	 */
	history?: 'internal' | 'external';
	/**
	 * Maximum number of undo entries; the oldest are dropped first. Default 200.
	 * `0` or a negative value records nothing, fractions are floored,
	 * `Infinity` keeps every entry, and `NaN` falls back to 200.
	 */
	historyLimit?: number;
	/** Window (ms) within which transacts with the same label and target merge into one entry. Default 500. */
	coalesceMs?: number;
	/**
	 * Clock used ONLY for coalescing, in ms. Default `() => Date.now()`, which is
	 * allowed here because history is editor-only and never read while rendering.
	 */
	now?: () => number;
}

/** Options for one {@link DocumentStore.transact} call. */
export interface TransactOptions {
	/** What the edit touches (usually an id). Consecutive edits with the same label and target coalesce. */
	target?: string;
}

/** Why subscribers were notified. */
export type PatchSource = 'transact' | 'undo' | 'redo' | 'replace';

/** Immutable document container with patch-based undo/redo. */
export interface DocumentStore {
	/** Current snapshot. Deeply frozen; never mutate it. Unchanged subtrees keep their identity across edits. */
	get(): CFDocument;
	/**
	 * Listen for changes. Called synchronously after each state change with the
	 * new snapshot, the patches that produced it from the previous one (deeply
	 * frozen), and the source. Returns an unsubscribe function (idempotent).
	 */
	subscribe(fn: (doc: CFDocument, patches: CFPatch[], source: PatchSource) => void): () => void;
	/**
	 * Run `recipe` against a draft and commit the result as one step.
	 * Returns the forward patches (deeply frozen), or `[]` when the recipe
	 * changed nothing (then nothing is recorded and nobody is notified). A
	 * throwing recipe leaves state and history untouched and the error is
	 * rethrown. Clears the redo stack.
	 * @throws Error when called from inside another recipe.
	 */
	transact(label: string, recipe: (draft: CFDraft<CFDocument>) => void, opts?: TransactOptions): CFPatch[];
	/**
	 * Swap the whole document, reset history and notify with `[{ op: 'replace', path: [], value: doc }]`.
	 * @throws Error when called from inside a recipe.
	 */
	replace(doc: CFDocument): void;
	/**
	 * Revert the latest entry. Returns `false` when there is nothing to undo (always in external mode).
	 * @throws Error when called from inside a recipe.
	 */
	undo(): boolean;
	/**
	 * Re-apply the latest undone entry. Returns `false` when there is nothing to redo (always in external mode).
	 * @throws Error when called from inside a recipe.
	 */
	redo(): boolean;
	/** Whether {@link DocumentStore.undo} would do something. */
	canUndo(): boolean;
	/** Whether {@link DocumentStore.redo} would do something. */
	canRedo(): boolean;
	/**
	 * Drop undo and redo history. The document is unchanged and nobody is notified.
	 * @throws Error when called from inside a recipe.
	 */
	clearHistory(): void;
	/** Undo entries, oldest first (a copy; entries, their patch arrays and patches are deeply frozen). */
	history(): readonly HistoryEntry[];
}

type Listener = (doc: CFDocument, patches: CFPatch[], source: PatchSource) => void;

interface PendingChange {
	doc: CFDocument;
	patches: CFPatch[];
	source: PatchSource;
}

/** Deep-freeze a patch list so callers cannot corrupt the history that shares it. */
function freezePatches(patches: CFPatch[]): CFPatch[] {
	return freeze(patches, true);
}

function makeEntry(label: string, target: string | undefined, patches: CFPatch[], inverse: CFPatch[], at: number): HistoryEntry {
	const forward = freezePatches(patches);
	const backward = freezePatches(inverse);
	const entry: HistoryEntry =
		target === undefined
			? { label, patches: forward, inverse: backward, at }
			: { label, target, patches: forward, inverse: backward, at };
	return Object.freeze(entry);
}

function normalizeLimit(limit: number): number {
	if (limit === Number.POSITIVE_INFINITY) return limit;
	if (Number.isNaN(limit)) return 200;
	return Math.max(0, Math.floor(limit));
}

/**
 * Create a document store around `doc`.
 *
 * `doc` is deep-frozen in place (immer `freeze`) so every snapshot the store
 * hands out is immutable; pass a copy if you need to keep mutating yours.
 *
 * Coalescing: a transact merges into the previous undo entry when both have
 * the same label, the same non-undefined target, and `now() - prev.at <= coalesceMs`.
 * The merged entry has `patches = prev.patches ++ new`, `inverse = new.inverse ++ prev.inverse`
 * and `at = now()`. The rule applies as written after undo and redo too: the
 * previous entry is whatever is on top of the undo stack. `replace` and
 * `clearHistory` empty the stack, so the next edit starts a new entry.
 *
 * Patches returned by `transact`, passed to subscribers and exposed through
 * `history()` are deeply frozen, so callers cannot corrupt undo/redo.
 *
 * Subscribers: called in subscription order on a snapshot of the listener
 * list, so subscribing during a notification takes effect from the next
 * change, and unsubscribing skips only the removed listener. Notification is
 * not reentrant: a change a listener makes (transact, undo, redo, replace)
 * commits immediately but is queued, and delivered to every listener after the
 * current round, so every listener sees changes in commit order and ends on
 * the latest document (the nested call returns before its own notification).
 * If a listener throws, the remaining listeners and queued changes still run
 * and the first error is rethrown afterwards by the outermost call (the state
 * changes themselves stand).
 *
 * `transact`, `undo`, `redo`, `replace` and `clearHistory` throw an `Error`
 * when called from inside a recipe, leaving state and history untouched.
 */
export function createStore(doc: CFDocument, options: StoreOptions = {}): DocumentStore {
	const external = options.history === 'external';
	const historyLimit = normalizeLimit(options.historyLimit ?? 200);
	const coalesceMs = options.coalesceMs ?? 500;
	const now = options.now ?? (() => Date.now());

	let state: CFDocument = freeze(doc, true);
	let undoStack: HistoryEntry[] = [];
	let redoStack: HistoryEntry[] = [];
	let inRecipe = false;
	let listeners: { fn: Listener }[] = [];
	const queue: PendingChange[] = [];
	let draining = false;

	const notify = (patches: CFPatch[], source: PatchSource): void => {
		queue.push({ doc: state, patches, source });
		if (draining) return;
		draining = true;
		let failed = false;
		let failure: unknown;
		try {
			for (let change = queue.shift(); change !== undefined; change = queue.shift()) {
				const snapshot = listeners;
				for (const listener of snapshot) {
					if (!listeners.includes(listener)) continue;
					try {
						listener.fn(change.doc, change.patches, change.source);
					} catch (error) {
						if (!failed) {
							failed = true;
							failure = error;
						}
					}
				}
			}
		} finally {
			draining = false;
		}
		if (failed) throw failure;
	};

	const guard = (what: string): void => {
		if (inRecipe) throw new Error(`${what} was called from inside a recipe`);
	};

	const record = (label: string, target: string | undefined, patches: CFPatch[], inverse: CFPatch[]): void => {
		redoStack = [];
		if (historyLimit === 0) return;
		const at = now();
		const previous = undoStack[undoStack.length - 1];
		if (
			previous !== undefined &&
			target !== undefined &&
			previous.label === label &&
			previous.target === target &&
			at - previous.at <= coalesceMs
		) {
			undoStack[undoStack.length - 1] = makeEntry(
				label,
				target,
				previous.patches.concat(patches),
				inverse.concat(previous.inverse),
				at
			);
		} else {
			undoStack.push(makeEntry(label, target, patches, inverse, at));
			if (undoStack.length > historyLimit) undoStack.splice(0, undoStack.length - historyLimit);
		}
	};

	return {
		get: () => state,
		subscribe(fn) {
			const listener = { fn };
			listeners = [...listeners, listener];
			return () => {
				listeners = listeners.filter((item) => item !== listener);
			};
		},
		transact(label, recipe, opts = {}) {
			if (inRecipe) throw new Error(`transact("${label}") was called from inside another recipe`);
			inRecipe = true;
			let result: readonly [CFDocument, CFPatch[], CFPatch[]];
			try {
				result = produceWithPatches(state, (draft: CFDraft<CFDocument>) => {
					recipe(draft);
				});
			} finally {
				inRecipe = false;
			}
			const [next, rawPatches, inverse] = result;
			if (rawPatches.length === 0) return [];
			const patches = freezePatches(rawPatches);
			state = next;
			if (!external) record(label, opts.target, patches, inverse);
			notify(patches, 'transact');
			return patches;
		},
		replace(next) {
			guard('replace()');
			state = freeze(next, true);
			undoStack = [];
			redoStack = [];
			notify(freezePatches([{ op: 'replace', path: [], value: state }]), 'replace');
		},
		undo() {
			guard('undo()');
			if (external) return false;
			const entry = undoStack.pop();
			if (entry === undefined) return false;
			state = applyPatches(state, entry.inverse);
			redoStack.push(entry);
			notify(entry.inverse, 'undo');
			return true;
		},
		redo() {
			guard('redo()');
			if (external) return false;
			const entry = redoStack.pop();
			if (entry === undefined) return false;
			state = applyPatches(state, entry.patches);
			undoStack.push(entry);
			notify(entry.patches, 'redo');
			return true;
		},
		canUndo: () => !external && undoStack.length > 0,
		canRedo: () => !external && redoStack.length > 0,
		clearHistory() {
			guard('clearHistory()');
			undoStack = [];
			redoStack = [];
		},
		history: () => undoStack.slice()
	};
}
