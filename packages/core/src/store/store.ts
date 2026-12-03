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

/**
 * Why subscribers were notified. `gesture`: a {@link Gesture} update (live
 * preview) or a gesture cancel (the patches then restore the start document).
 */
export type PatchSource = 'transact' | 'undo' | 'redo' | 'replace' | 'gesture';

/** Machine-readable reasons of a {@link StoreError}. */
export type StoreErrorCode =
	/** `transact`, `undo`, `redo`, `replace` or `clearHistory` (or `beginGesture` / a gesture update) called from inside a recipe. */
	| 'in_recipe'
	/** `beginGesture`, `transact`, `undo`, `redo` or `clearHistory` called while a gesture is active. */
	| 'gesture_active'
	/** `update` called on a gesture that was already committed or cancelled. */
	| 'gesture_ended';

/** Thrown by the store on misuse. State and history are never changed when it is thrown. */
export class StoreError extends Error {
	/** Machine-readable reason, one of {@link StoreErrorCode}. */
	readonly code: StoreErrorCode;

	/**
	 * @param code Machine-readable reason.
	 * @param message Human explanation.
	 */
	constructor(code: StoreErrorCode, message: string) {
		super(message);
		this.name = 'StoreError';
		this.code = code;
	}
}

/** Options of {@link DocumentStore.beginGesture}. */
export interface GestureOptions {
	/** What the gesture touches (for example a selection key). Copied to the history entry; gestures never coalesce. */
	target?: string;
}

/**
 * A live, cancellable edit (a drag): every {@link Gesture.update} applies to
 * the document and notifies subscribers at once (source `gesture`), but
 * history receives exactly one entry, on {@link Gesture.commit}.
 */
export interface Gesture {
	/** `true` from {@link DocumentStore.beginGesture} until `commit` or `cancel` (or a `replace`). */
	readonly active: boolean;
	/** Label the gesture was started with; the history entry uses it. */
	readonly label: string;
	/**
	 * Apply `recipe` to the current document (which already holds the earlier
	 * updates of this gesture) and notify subscribers with source `gesture`.
	 * Returns the forward patches (deeply frozen), or `[]` when nothing changed
	 * (nobody is notified). A throwing recipe leaves the state untouched, the
	 * gesture stays active and the error is rethrown.
	 * @throws StoreError `gesture_ended` after commit/cancel, `in_recipe` when called from inside a recipe.
	 */
	update(recipe: (draft: CFDraft<CFDocument>) => void): CFPatch[];
	/**
	 * End the gesture and record one history entry whose patches turn the start
	 * document into the current one (and whose inverse turns it back): a
	 * minimal diff, so values that ended where they started produce no patch.
	 * Returns the entry, or `null` when there is no net change (nothing is
	 * recorded). Subscribers are not notified (the document does not change).
	 * The entry is returned with external history too, so hosts can record it.
	 * Clears the redo stack when an entry is recorded. Never merges with a
	 * neighbouring entry (and a later `transact` never merges into it).
	 * A no-op returning `null` once the gesture has ended.
	 */
	commit(): HistoryEntry | null;
	/**
	 * End the gesture and restore the exact start document (the same frozen
	 * object `get()` returned before {@link DocumentStore.beginGesture}).
	 * Subscribers are notified with source `gesture` and patches that turn the
	 * current document back into the start one, unless no update changed
	 * anything. No history is recorded. A no-op once the gesture has ended.
	 */
	cancel(): void;
}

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
	 * Start a {@link Gesture}. Only one gesture can be active at a time.
	 *
	 * While it is active, `transact`, `undo`, `redo` and `clearHistory` throw
	 * {@link StoreError} `gesture_active` (the host cancels or commits the
	 * gesture first, for example Escape cancels a drag), while `replace`
	 * ends it: the gesture becomes inactive without its own notification (the
	 * replace notification supersedes it) and records nothing.
	 * @throws StoreError `gesture_active` when a gesture is already active, `in_recipe` inside a recipe.
	 */
	beginGesture(label: string, opts?: GestureOptions): Gesture;
	/** The active gesture, or `null`. */
	activeGesture(): Gesture | null;
	/**
	 * Run `recipe` against a draft and commit the result as one step.
	 * Returns the forward patches (deeply frozen), or `[]` when the recipe
	 * changed nothing (then nothing is recorded and nobody is notified). A
	 * throwing recipe leaves state and history untouched and the error is
	 * rethrown. Clears the redo stack.
	 * @throws StoreError `in_recipe` when called from inside another recipe, `gesture_active` during a gesture.
	 */
	transact(label: string, recipe: (draft: CFDraft<CFDocument>) => void, opts?: TransactOptions): CFPatch[];
	/**
	 * Swap the whole document, reset history and notify with `[{ op: 'replace', path: [], value: doc }]`.
	 * Ends an active gesture first (see {@link DocumentStore.beginGesture}).
	 * @throws StoreError `in_recipe` when called from inside a recipe.
	 */
	replace(doc: CFDocument): void;
	/**
	 * Revert the latest entry. Returns `false` when there is nothing to undo (always in external mode).
	 * @throws StoreError `in_recipe` inside a recipe, `gesture_active` during a gesture.
	 */
	undo(): boolean;
	/**
	 * Re-apply the latest undone entry. Returns `false` when there is nothing to redo (always in external mode).
	 * @throws StoreError `in_recipe` inside a recipe, `gesture_active` during a gesture.
	 */
	redo(): boolean;
	/** Whether {@link DocumentStore.undo} would do something. */
	canUndo(): boolean;
	/** Whether {@link DocumentStore.redo} would do something. */
	canRedo(): boolean;
	/**
	 * Drop undo and redo history. The document is unchanged and nobody is notified.
	 * @throws StoreError `in_recipe` inside a recipe, `gesture_active` during a gesture.
	 */
	clearHistory(): void;
	/** Undo entries, oldest first (a copy; entries, their patch arrays and patches are deeply frozen). */
	history(): readonly HistoryEntry[];
}

type Listener = (doc: CFDocument, patches: CFPatch[], source: PatchSource) => void;

/** Internal state of one gesture. */
interface GestureRecord {
	/** Document when the gesture began (restored by cancel). */
	start: CFDocument;
	/** Forward patches of every update, in order. */
	patches: CFPatch[];
	active: boolean;
	handle: Gesture;
}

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
 * `transact`, `undo`, `redo`, `replace` and `clearHistory` throw a
 * {@link StoreError} (`in_recipe`) when called from inside a recipe, leaving
 * state and history untouched.
 *
 * Gestures ({@link DocumentStore.beginGesture}): updates notify with source
 * `gesture`; the single history entry of a committed gesture is a diff from
 * the start document (immer patches of applying every update to the start
 * document), is never merged with a neighbouring entry and never absorbs a
 * later transact, even with the same label and target.
 */
export function createStore(doc: CFDocument, options: StoreOptions = {}): DocumentStore {
	const external = options.history === 'external';
	const historyLimit = normalizeLimit(options.historyLimit ?? 200);
	const coalesceMs = options.coalesceMs ?? 500;
	const now = options.now ?? (() => Date.now());

	let state: CFDocument = freeze(doc, true);
	let undoStack: HistoryEntry[] = [];
	let redoStack: HistoryEntry[] = [];
	/** Start snapshot for the top non-gesture entry so long coalesce chains can squash to a minimal diff. */
	let coalesceOrigin: { entry: HistoryEntry; doc: CFDocument } | null = null;
	let inRecipe = false;
	/** Entries recorded by gestures: never merged with a neighbour. */
	const gestureEntries = new WeakSet<HistoryEntry>();
	let gesture: GestureRecord | null = null;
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
		if (inRecipe) throw new StoreError('in_recipe', `${what} was called from inside a recipe`);
	};

	const guardGesture = (what: string): void => {
		if (gesture !== null) {
			throw new StoreError('gesture_active', `${what} was called while the gesture "${gesture.handle.label}" is active`);
		}
	};

	const record = (
		label: string,
		target: string | undefined,
		patches: CFPatch[],
		inverse: CFPatch[],
		beforeDoc: CFDocument
	): void => {
		redoStack = [];
		if (historyLimit === 0) {
			coalesceOrigin = null;
			return;
		}
		const at = now();
		const previous = undoStack[undoStack.length - 1];
		if (
			previous !== undefined &&
			!gestureEntries.has(previous) &&
			target !== undefined &&
			previous.label === label &&
			previous.target === target &&
			at - previous.at <= coalesceMs
		) {
			const combinedPatches = previous.patches.concat(patches);
			const combinedInverse = inverse.concat(previous.inverse);
			if (combinedPatches.length > 8 && coalesceOrigin?.entry === previous) {
				const [, squashedPatches, squashedInverse] = produceWithPatches(
					coalesceOrigin.doc,
					(draft: CFDraft<CFDocument>) => {
						applyPatches(draft, combinedPatches);
					}
				);
				if (squashedPatches.length === 0) {
					undoStack.pop();
					coalesceOrigin = null;
					return;
				}
				const entry = makeEntry(label, target, squashedPatches, squashedInverse, at);
				undoStack[undoStack.length - 1] = entry;
				coalesceOrigin = { entry, doc: coalesceOrigin.doc };
			} else {
				const entry = makeEntry(label, target, combinedPatches, combinedInverse, at);
				undoStack[undoStack.length - 1] = entry;
				if (coalesceOrigin?.entry === previous) {
					coalesceOrigin = { entry, doc: coalesceOrigin.doc };
				}
			}
		} else {
			const entry = makeEntry(label, target, patches, inverse, at);
			undoStack.push(entry);
			if (undoStack.length > historyLimit) undoStack.splice(0, undoStack.length - historyLimit);
			coalesceOrigin = { entry, doc: beforeDoc };
		}
	};

	/** Minimal diff from the gesture's start document to the current one (forward and inverse). */
	const gestureDiff = (run: GestureRecord): { patches: CFPatch[]; inverse: CFPatch[] } => {
		const [, patches, inverse] = produceWithPatches(run.start, (draft: CFDraft<CFDocument>) => {
			applyPatches(draft, run.patches);
		});
		return { patches, inverse };
	};

	const endGesture = (run: GestureRecord): void => {
		run.active = false;
		if (gesture === run) gesture = null;
	};

	const beginGesture = (label: string, opts: GestureOptions = {}): Gesture => {
		guard(`beginGesture("${label}")`);
		guardGesture(`beginGesture("${label}")`);
		const target = opts.target;
		const run: GestureRecord = {
			start: state,
			patches: [],
			active: true,
			handle: {
				get active() {
					return run.active;
				},
				label,
				update(recipe) {
					if (!run.active) throw new StoreError('gesture_ended', `gesture "${label}" has already ended`);
					guard(`gesture("${label}").update()`);
					inRecipe = true;
					let result: readonly [CFDocument, CFPatch[], CFPatch[]];
					try {
						result = produceWithPatches(state, (draft: CFDraft<CFDocument>) => {
							recipe(draft);
						});
					} finally {
						inRecipe = false;
					}
					const [next, rawPatches] = result;
					if (rawPatches.length === 0) return [];
					const patches = freezePatches(rawPatches);
					state = next;
					run.patches.push(...patches);
					notify(patches, 'gesture');
					return patches;
				},
				commit() {
					if (!run.active) return null;
					guard(`gesture("${label}").commit()`);
					endGesture(run);
					coalesceOrigin = null;
					if (run.patches.length === 0) return null;
					const diff = gestureDiff(run);
					if (diff.patches.length === 0) return null;
					const entry = makeEntry(label, target, diff.patches, diff.inverse, now());
					if (!external) {
						redoStack = [];
						if (historyLimit > 0) {
							gestureEntries.add(entry);
							undoStack.push(entry);
							if (undoStack.length > historyLimit) undoStack.splice(0, undoStack.length - historyLimit);
						}
					}
					return entry;
				},
				cancel() {
					if (!run.active) return;
					guard(`gesture("${label}").cancel()`);
					endGesture(run);
					if (run.patches.length === 0) return;
					const { inverse } = gestureDiff(run);
					if (inverse.length === 0) return;
					state = run.start;
					notify(freezePatches(inverse), 'gesture');
				}
			}
		};
		gesture = run;
		return run.handle;
	};

	return {
		get: () => state,
		beginGesture,
		activeGesture: () => gesture?.handle ?? null,
		subscribe(fn) {
			const listener = { fn };
			listeners = [...listeners, listener];
			return () => {
				listeners = listeners.filter((item) => item !== listener);
			};
		},
		transact(label, recipe, opts = {}) {
			if (inRecipe) throw new StoreError('in_recipe', `transact("${label}") was called from inside another recipe`);
			guardGesture(`transact("${label}")`);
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
			const beforeDoc = state;
			state = next;
			if (!external) record(label, opts.target, patches, inverse, beforeDoc);
			notify(patches, 'transact');
			return patches;
		},
		replace(next) {
			guard('replace()');
			if (gesture !== null) endGesture(gesture);
			state = freeze(next, true);
			undoStack = [];
			redoStack = [];
			coalesceOrigin = null;
			notify(freezePatches([{ op: 'replace', path: [], value: state }]), 'replace');
		},
		undo() {
			guard('undo()');
			guardGesture('undo()');
			if (external) return false;
			const entry = undoStack.pop();
			if (entry === undefined) return false;
			coalesceOrigin = null;
			state = applyPatches(state, entry.inverse);
			redoStack.push(entry);
			notify(entry.inverse, 'undo');
			return true;
		},
		redo() {
			guard('redo()');
			guardGesture('redo()');
			if (external) return false;
			const entry = redoStack.pop();
			if (entry === undefined) return false;
			coalesceOrigin = null;
			state = applyPatches(state, entry.patches);
			undoStack.push(entry);
			notify(entry.patches, 'redo');
			return true;
		},
		canUndo: () => !external && undoStack.length > 0,
		canRedo: () => !external && redoStack.length > 0,
		clearHistory() {
			guard('clearHistory()');
			guardGesture('clearHistory()');
			undoStack = [];
			redoStack = [];
			coalesceOrigin = null;
		},
		history: () => undoStack.slice()
	};
}
