/**
 * Local-only persistence of the Studio (CF-503): the document and the bytes
 * of its non-built-in assets live in this browser's IndexedDB, nothing is
 * uploaded. The page saves after edits (debounced) and restores on load.
 *
 * Database `canvasforge-studio`, version 1:
 * - `project`: one record under the key `current` — `{ format: 1, document, savedAt }`;
 * - `assets`: one record per stored asset id — `{ id, blob }`.
 * A save writes the document and the assets in one transaction, so a reload
 * never sees a document without its files.
 */
import { MIGRATIONS, migrate, parseDocument, type MigrationStep } from '@canvasforge/core';
import type { AssetRef, CFDocument } from '@canvasforge/editor';

/** Name of the Studio's database. */
export const STUDIO_DB_NAME = 'canvasforge-studio';
const DB_VERSION = 1;
const PROJECT_STORE = 'project';
const ASSET_STORE = 'assets';
const PROJECT_KEY = 'current';
/** Format of the `project` record. */
const FORMAT = 1;

/** Share of the storage quota above which a save reports `nearQuota` (plan section 7: warn at 80 %). */
export const QUOTA_WARNING_RATIO = 0.8;

/** A project read back by {@link ProjectStore.load}. */
export interface SavedProject {
	document: CFDocument;
	/** Bytes of each stored asset by id. */
	assets: Map<string, Blob>;
	/** `Date.now()` of the save. */
	savedAt: number;
}

/** Why a saved project could not be used. */
export class ProjectLoadError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ProjectLoadError';
	}
}

/** The Studio's project store over one IndexedDB database. */
export interface ProjectStore {
	/**
	 * The saved project, or `null` when there is none. A document saved by an
	 * older Studio is migrated to the current schema version first (core
	 * `migrate`), then validated.
	 * @param supplied Whether the page supplies `asset` itself (it is not stored); every other asset of the document must have stored bytes.
	 * @throws (rejects) ProjectLoadError when the record is not a valid document of a known format (or cannot be migrated), or an asset it lists that is not supplied has no stored bytes.
	 */
	load(supplied: (asset: AssetRef) => boolean): Promise<SavedProject | null>;
	/**
	 * Replace the saved project: `document` and exactly the assets in `assets`
	 * (records of other ids are deleted). A `Blob` this store already wrote
	 * under the same id is not written again.
	 * @throws (rejects) the IndexedDB error (`QuotaExceededError` when storage is full).
	 */
	save(document: CFDocument, assets: ReadonlyMap<string, Blob>): Promise<void>;
	/** Delete the saved project and its assets. */
	clear(): Promise<void>;
	/** Close the database connection. */
	close(): void;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
	});
}

/**
 * Resolves when `tx` commits; rejects with the error that failed it. A failed
 * request's `error` event reaches the transaction before the abort, while
 * `tx.error` is still `null`, so the request's own error is taken (Firefox
 * reports `QuotaExceededError` on the `put` this way).
 * @internal Exported for tests.
 */
export function transactionDone(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = (event) => reject((event.target as IDBRequest | IDBTransaction | null)?.error ?? tx.error ?? new Error('IndexedDB transaction failed'));
		tx.onabort = () => reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'));
	});
}

/**
 * Open (and on first use create) the Studio's database.
 * @param name Database name (tests use their own).
 * @param factory `IDBFactory` (default `globalThis.indexedDB`).
 * @param migrations Schema migrations applied on load (default core's `MIGRATIONS`; tests pass their own).
 * @throws (rejects) when IndexedDB is unavailable or blocked (private windows of some browsers, storage turned off).
 */
export async function openProjectStore(
	name: string = STUDIO_DB_NAME,
	factory: IDBFactory | undefined = globalThis.indexedDB,
	migrations: Readonly<Record<string, MigrationStep>> = MIGRATIONS
): Promise<ProjectStore> {
	if (!factory) throw new Error('IndexedDB is not available in this browser');
	const open = factory.open(name, DB_VERSION);
	open.onupgradeneeded = () => {
		const db = open.result;
		if (!db.objectStoreNames.contains(PROJECT_STORE)) db.createObjectStore(PROJECT_STORE);
		if (!db.objectStoreNames.contains(ASSET_STORE)) db.createObjectStore(ASSET_STORE, { keyPath: 'id' });
	};
	const db = await request(open);
	// Another tab upgrading the database (a newer Studio): let it, this tab's next save reopens nothing and fails visibly.
	db.onversionchange = () => db.close();
	/** Blobs written (or read) by this store, by asset id: unchanged ones are not written again. */
	const written = new Map<string, Blob>();

	return {
		async load(supplied) {
			const tx = db.transaction([PROJECT_STORE, ASSET_STORE], 'readonly');
			const finished = transactionDone(tx);
			const record = (await request(tx.objectStore(PROJECT_STORE).get(PROJECT_KEY))) as { format?: unknown; document?: unknown; savedAt?: unknown } | undefined;
			const rows = (await request(tx.objectStore(ASSET_STORE).getAll())) as { id: string; blob: Blob }[];
			await finished;
			if (record === undefined) return null;
			if (record.format !== FORMAT) throw new ProjectLoadError(`the saved project has an unknown format (${String(record.format)})`);
			const migrated = migrate(record.document, migrations);
			const parsed = migrated.ok ? parseDocument(migrated.value) : migrated;
			if (!parsed.ok) throw new ProjectLoadError(`the saved document is not valid: ${parsed.issues.slice(0, 3).map((issue) => `${issue.path}: ${issue.message}`).join('; ')}`);
			const assets = new Map<string, Blob>();
			for (const row of rows) if (row.blob instanceof Blob && Object.hasOwn(parsed.value.assets, row.id)) assets.set(row.id, row.blob);
			const missing = Object.values(parsed.value.assets).filter((asset) => !assets.has(asset.id) && !supplied(asset));
			if (missing.length > 0) {
				const names = missing.slice(0, 3).map((asset) => `"${asset.id}"`).join(', ');
				throw new ProjectLoadError(`the saved project is missing the file of ${missing.length === 1 ? 'asset' : `${missing.length} assets:`} ${names}${missing.length > 3 ? ', …' : ''}`);
			}
			for (const [id, blob] of assets) written.set(id, blob);
			return { document: parsed.value, assets, savedAt: typeof record.savedAt === 'number' ? record.savedAt : 0 };
		},

		async save(document, assets) {
			const tx = db.transaction([PROJECT_STORE, ASSET_STORE], 'readwrite');
			const finished = transactionDone(tx);
			const projects = tx.objectStore(PROJECT_STORE);
			const files = tx.objectStore(ASSET_STORE);
			projects.put({ format: FORMAT, document, savedAt: Date.now() }, PROJECT_KEY);
			const keys = (await request(files.getAllKeys())) as string[];
			for (const key of keys) if (!assets.has(key)) files.delete(key);
			const stored = new Set(keys);
			for (const [id, blob] of assets) if (written.get(id) !== blob || !stored.has(id)) files.put({ id, blob });
			// A failed transaction writes nothing, and `written` still describes the last save.
			await finished;
			written.clear();
			for (const [id, blob] of assets) written.set(id, blob);
		},

		async clear() {
			const tx = db.transaction([PROJECT_STORE, ASSET_STORE], 'readwrite');
			const finished = transactionDone(tx);
			tx.objectStore(PROJECT_STORE).clear();
			tx.objectStore(ASSET_STORE).clear();
			await finished;
			written.clear();
		},

		close() {
			db.close();
		}
	};
}

/** What an autosave reports. */
export type AutosaveStatus =
	| { readonly state: 'saving' }
	| { readonly state: 'saved'; readonly at: number; readonly nearQuota: boolean }
	| { readonly state: 'error'; readonly reason: 'quota' | 'asset' | 'storage'; readonly message: string };

/** Options of {@link createAutosave}. */
export interface AutosaveOptions {
	store: ProjectStore;
	/** Whether the page can supply `asset` itself (it is not stored). */
	isBuiltin(asset: AssetRef): boolean;
	/** The bytes of an asset that is stored (called once per asset id and src). */
	blob(asset: AssetRef): Promise<Blob>;
	/** Debounce after the last change, ms (default 600). */
	delayMs?: number;
	/** Storage estimate (default `navigator.storage.estimate`, when the browser has it). */
	estimate?: () => Promise<{ usage?: number; quota?: number }>;
	onstatus?: (status: AutosaveStatus) => void;
}

/** A debounced saver: {@link Autosave.schedule} after each change, {@link Autosave.flush} to save now. */
export interface Autosave {
	/** Save `document` after the debounce (a later call replaces it). */
	schedule(document: CFDocument): void;
	/** Save the scheduled document now (resolves when it is written or failed; failures go to `onstatus`). */
	flush(): Promise<void>;
	/**
	 * Drop a scheduled save and stop: a save that is still reading asset bytes
	 * writes nothing. Resolves when a save already writing has finished, so a
	 * caller can delete the saved project after it without it coming back.
	 */
	dispose(): Promise<void>;
}

function isQuotaError(error: unknown): boolean {
	return error instanceof DOMException && (error.name === 'QuotaExceededError' || error.code === 22);
}

/**
 * Save the document and the bytes of its non-built-in assets to `store`
 * some time after the last change, one save at a time (a change during a
 * save is saved after it). Asset bytes are read once per asset id and src.
 */
export function createAutosave(options: AutosaveOptions): Autosave {
	const delay = options.delayMs ?? 600;
	const estimate =
		options.estimate ?? (typeof navigator !== 'undefined' && navigator.storage?.estimate ? () => navigator.storage.estimate() : undefined);
	const blobs = new Map<string, Promise<Blob>>();
	let pending: CFDocument | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let running: Promise<void> | null = null;
	let disposed = false;

	const report = (status: AutosaveStatus): void => {
		if (!disposed) options.onstatus?.(status);
	};

	async function write(document: CFDocument): Promise<void> {
		report({ state: 'saving' });
		const assets = new Map<string, Blob>();
		try {
			for (const asset of Object.values(document.assets)) {
				if (options.isBuiltin(asset)) continue;
				const key = `${asset.id}\u0000${asset.src}\u0000${asset.sha256 ?? ''}`;
				let blob = blobs.get(key);
				if (!blob) {
					blob = options.blob(asset);
					blobs.set(key, blob);
					blob.catch(() => blobs.delete(key));
				}
				assets.set(asset.id, await blob);
			}
		} catch (error) {
			report({ state: 'error', reason: 'asset', message: error instanceof Error ? error.message : String(error) });
			return;
		}
		// Disposed while the bytes were read (Reset to showcase): the project this was saving is gone.
		if (disposed) return;
		try {
			await options.store.save(document, assets);
		} catch (error) {
			report({ state: 'error', reason: isQuotaError(error) ? 'quota' : 'storage', message: error instanceof Error ? error.message : String(error) });
			return;
		}
		let nearQuota = false;
		try {
			const { usage, quota } = (await estimate?.()) ?? {};
			nearQuota = usage !== undefined && quota !== undefined && quota > 0 && usage / quota >= QUOTA_WARNING_RATIO;
		} catch {
			// No estimate: no warning.
		}
		report({ state: 'saved', at: Date.now(), nearQuota });
	}

	async function run(): Promise<void> {
		while (pending !== null && !disposed) {
			const document = pending;
			pending = null;
			await write(document);
		}
	}

	function flush(): Promise<void> {
		clearTimeout(timer);
		timer = undefined;
		if (!running) {
			running = run().finally(() => {
				running = null;
			});
			return running;
		}
		// A save is running: the pending document is written right after it.
		return running.then(() => (pending !== null ? flush() : undefined));
	}

	return {
		schedule(document) {
			if (disposed) return;
			pending = document;
			clearTimeout(timer);
			timer = setTimeout(() => void flush(), delay);
		},
		flush,
		dispose() {
			disposed = true;
			pending = null;
			clearTimeout(timer);
			const done = running
				? running.then(
						() => undefined,
						() => undefined
					)
				: Promise.resolve();
			return done.finally(() => blobs.clear());
		}
	};
}

/** What {@link ProjectKeeper.open} found. */
export type ProjectOpening =
	| { readonly state: 'saved'; readonly project: SavedProject }
	| { readonly state: 'none' }
	/** A saved record that cannot be opened: it is kept, and edits are not saved, until the person imports a bundle or resets. */
	| { readonly state: 'refused'; readonly error: unknown }
	/** No local storage (IndexedDB unavailable or blocked): nothing is saved. */
	| { readonly state: 'unavailable'; readonly error: unknown };

/** Options of {@link createProjectKeeper}. */
export interface ProjectKeeperOptions {
	/** Open the store (default {@link openProjectStore}). */
	open?: () => Promise<ProjectStore>;
	/** Whether the page supplies `asset` itself (passed to {@link ProjectStore.load}). */
	supplied(asset: AssetRef): boolean;
	/** A new autosave for `store`. */
	autosave(store: ProjectStore): Autosave;
}

/**
 * The page's local project (CF-503): the store and its autosave, with the
 * rules of when edits are saved.
 */
export interface ProjectKeeper {
	/** Open the store and read the saved project (call once). Autosave starts unless the record was refused or storage is unavailable. */
	open(): Promise<ProjectOpening>;
	/** Whether edits are being saved. */
	readonly saving: boolean;
	/** An edit: saved after the autosave's debounce (when {@link saving}). */
	schedule(document: CFDocument): void;
	/** Save a scheduled edit now. */
	flush(): Promise<void>;
	/** Make `document` the saved project now (an imported bundle); this also replaces a refused record and starts autosave. */
	replace(document: CFDocument, beforeStart?: () => void | Promise<void>): Promise<void>;
	/**
	 * Forget the saved project: stop autosave (waiting for a save it is
	 * writing), delete the record and its assets, then autosave again. Autosave
	 * is back on even when the deletion fails (the promise then rejects).
	 */
	reset(): Promise<void>;
	/** Stop autosave and close the store. */
	dispose(): void;
}

/** Create the page's {@link ProjectKeeper}. */
export function createProjectKeeper(options: ProjectKeeperOptions): ProjectKeeper {
	let store: ProjectStore | null = null;
	let autosave: Autosave | null = null;
	let disposed = false;

	const start = (target: ProjectStore): Autosave => (autosave = options.autosave(target));

	return {
		async open() {
			try {
				store = await (options.open ?? (() => openProjectStore()))();
			} catch (error) {
				return { state: 'unavailable', error };
			}
			if (disposed) {
				store.close();
				return { state: 'unavailable', error: new Error('closed') };
			}
			let project: SavedProject | null;
			try {
				project = await store.load(options.supplied);
			} catch (error) {
				// Kept as it is: the next edit must not overwrite a project a newer Studio (or the person, with a bundle) may still open.
				return { state: 'refused', error };
			}
			start(store);
			return project ? { state: 'saved', project } : { state: 'none' };
		},
		get saving() {
			return autosave !== null;
		},
		schedule(document) {
			autosave?.schedule(document);
		},
		flush() {
			return autosave?.flush() ?? Promise.resolve();
		},
		async replace(document, beforeStart) {
			const previous = autosave;
			autosave = null;
			await previous?.dispose();
			if (disposed) return;
			await beforeStart?.();
			if (!store || disposed) return;
			const target = start(store);
			target.schedule(document);
			await target.flush();
		},
		async reset() {
			const previous = autosave;
			autosave = null;
			await previous?.dispose();
			if (!store) return;
			try {
				await store.clear();
			} finally {
				if (!disposed) start(store);
			}
		},
		dispose() {
			disposed = true;
			void autosave?.dispose();
			autosave = null;
			store?.close();
		}
	};
}
