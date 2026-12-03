/**
 * CF-503: the Studio keeps the project in this browser's IndexedDB. A save
 * writes the document and the non-built-in asset bytes in one transaction; a
 * load gives them back (schema-checked); stale assets are deleted; autosave
 * debounces, reads each asset once and reports quota problems; the page's
 * keeper resets without an in-flight save writing the old project back, keeps
 * a record it cannot open until the person acts, and never loses autosave.
 */
import type { AssetRef, CFDocument } from '@canvasforge/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectLoadError, STUDIO_DB_NAME, createAutosave, createProjectKeeper, openProjectStore, transactionDone, type AutosaveStatus, type ProjectStore } from './persistence.js';
import { showcaseDocument } from './showcase.js';

const names: string[] = [];
const stores: ProjectStore[] = [];

/** A fresh database of its own per test. */
async function freshStore(): Promise<{ store: ProjectStore; name: string }> {
	const name = `cf-studio-test-${names.length}-${Math.random().toString(36).slice(2)}`;
	names.push(name);
	const store = await openProjectStore(name);
	stores.push(store);
	return { store, name };
}

afterEach(async () => {
	for (const store of stores.splice(0)) store.close();
	await Promise.all(
		names.splice(0).map(
			(name) =>
				new Promise<void>((resolve) => {
					const request = indexedDB.deleteDatabase(name);
					request.onsuccess = request.onerror = request.onblocked = () => resolve();
				})
		)
	);
	vi.useRealTimers();
});

const showcase = (): CFDocument => showcaseDocument({ regular: '/inter-400.woff', bold: '/inter-700.woff' });

/** The showcase with an extra (user) video asset. */
function withUserVideo(doc: CFDocument): CFDocument {
	return { ...doc, assets: { ...doc.assets, 'vid-user': { id: 'vid-user', kind: 'video', src: 'blob:http://x/1', mime: 'video/webm', width: 16, height: 16, durationMs: 1000, hasAudio: false } } };
}

/** The page's rule: the showcase's own assets (every one but the user video) are supplied, not stored. */
const supplied = (asset: AssetRef): boolean => asset.id !== 'vid-user';

/** A promise and its resolver. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => (resolve = done));
	return { promise, resolve };
}

const bytesOf = async (blob: Blob): Promise<number[]> => [...new Uint8Array(await blob.arrayBuffer())];

/** Raw rows of the asset store. */
async function assetRows(name: string): Promise<string[]> {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(name);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
		const request = db.transaction('assets').objectStore('assets').getAllKeys();
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	db.close();
	return (keys as string[]).sort();
}

describe('Studio project store (IndexedDB)', () => {
	it('uses the canvasforge-studio database and has nothing saved at first', async () => {
		expect(STUDIO_DB_NAME).toBe('canvasforge-studio');
		const { store } = await freshStore();
		expect(await store.load(supplied)).toBeNull();
	});

	it('saves the document and asset bytes and loads them back in a new connection, as after a reload', async () => {
		const { store, name } = await freshStore();
		const doc = withUserVideo(showcase());
		await store.save(doc, new Map([['vid-user', new Blob([new Uint8Array([1, 2, 3])], { type: 'video/webm' })]]));
		store.close();
		const reopened = await openProjectStore(name);
		stores.push(reopened);
		const saved = await reopened.load(supplied);
		expect(saved?.document).toEqual(doc);
		expect([...saved!.assets.keys()]).toEqual(['vid-user']);
		expect(await bytesOf(saved!.assets.get('vid-user')!)).toEqual([1, 2, 3]);
		expect(saved!.assets.get('vid-user')!.type).toBe('video/webm');
		expect(saved!.savedAt).toBeGreaterThan(0);
	});

	it('deletes assets the next save does not list, and clear() forgets everything', async () => {
		const { store, name } = await freshStore();
		const doc = withUserVideo(showcase());
		await store.save(doc, new Map([['vid-user', new Blob([new Uint8Array([1])])], ['img-old', new Blob([new Uint8Array([2])])]]));
		expect(await assetRows(name)).toEqual(['img-old', 'vid-user']);
		await store.save(doc, new Map([['vid-user', new Blob([new Uint8Array([1])])]]));
		expect(await assetRows(name)).toEqual(['vid-user']);
		await store.clear();
		expect(await store.load(supplied)).toBeNull();
		expect(await assetRows(name)).toEqual([]);
	});

	it('refuses a saved record that is not a valid document instead of opening it', async () => {
		const { store } = await freshStore();
		const broken = { ...showcase(), scenes: [] } as CFDocument;
		await store.save(broken, new Map());
		const error = await store.load(supplied).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ProjectLoadError);
		expect((error as Error).message).toContain('scenes');
	});

	it('migrates a project saved by an older Studio instead of refusing it', async () => {
		const name = `cf-studio-test-migrate-${Math.random().toString(36).slice(2)}`;
		names.push(name);
		const registry = { '0.9': { to: '1.0', migrate: (raw: Record<string, unknown>) => ({ ...raw, title: `${String(raw.title)} (migrated)` }) } };
		const store = await openProjectStore(name, indexedDB, registry);
		stores.push(store);
		await store.save({ ...showcase(), schemaVersion: '0.9' } as unknown as CFDocument, new Map());
		const saved = await store.load(supplied);
		expect(saved?.document.schemaVersion).toBe('1.0');
		expect(saved?.document.title).toBe('CanvasForge showcase (migrated)');
	});

	it('refuses a saved project whose stored asset is missing, naming it', async () => {
		const { store } = await freshStore();
		await store.save(withUserVideo(showcase()), new Map());
		const error = await store.load(supplied).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ProjectLoadError);
		expect((error as Error).message).toBe('the saved project is missing the file of asset "vid-user"');
	});

	it('rejects a failed transaction with the error of the request that failed it, not a generic one', async () => {
		const { name } = await freshStore();
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open(name);
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const tx = db.transaction('assets', 'readwrite');
		const finished = transactionDone(tx);
		tx.objectStore('assets').add({ id: 'same', blob: new Blob([]) });
		tx.objectStore('assets').add({ id: 'same', blob: new Blob([]) });
		const error = await finished.catch((caught: unknown) => caught);
		db.close();
		// The same path carries a put's QuotaExceededError, which the autosave reports as "storage is full".
		expect(error).toBeInstanceOf(DOMException);
		expect((error as DOMException).name).toBe('ConstraintError');
	});
});

describe('Studio autosave', () => {
	const builtin = (asset: AssetRef): boolean => asset.id !== 'vid-user';

	it('saves once after the last of several quick changes, reading each user asset once, and reports saving then saved', async () => {
		const { store } = await freshStore();
		const statuses: AutosaveStatus['state'][] = [];
		const blob = vi.fn(async () => new Blob([new Uint8Array([9])], { type: 'video/webm' }));
		const save = vi.spyOn(store, 'save');
		const autosave = createAutosave({ store, isBuiltin: builtin, blob, delayMs: 30, estimate: async () => ({ usage: 10, quota: 100 }), onstatus: (status) => statuses.push(status.state) });
		const base = withUserVideo(showcase());
		for (const title of ['a', 'b', 'c']) autosave.schedule({ ...base, title });
		await vi.waitFor(() => expect(statuses).toEqual(['saving', 'saved']));
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0]![0].title).toBe('c');
		expect([...save.mock.calls[0]![1].keys()]).toEqual(['vid-user']);
		autosave.schedule({ ...base, title: 'd' });
		await autosave.flush();
		expect(save).toHaveBeenCalledTimes(2);
		expect(blob).toHaveBeenCalledTimes(1);
		expect((await store.load(supplied))?.document.title).toBe('d');
		autosave.dispose();
	});

	it('warns when storage is over 80 % full and says why a save failed (quota, unreadable asset)', async () => {
		const { store } = await freshStore();
		const statuses: AutosaveStatus[] = [];
		const near = createAutosave({ store, isBuiltin: builtin, blob: async () => new Blob([]), estimate: async () => ({ usage: 81, quota: 100 }), onstatus: (status) => statuses.push(status) });
		near.schedule(showcase());
		await near.flush();
		expect(statuses.at(-1)).toMatchObject({ state: 'saved', nearQuota: true });

		vi.spyOn(store, 'save').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'));
		near.schedule(showcase());
		await near.flush();
		expect(statuses.at(-1)).toMatchObject({ state: 'error', reason: 'quota' });

		const unreadable = createAutosave({ store, isBuiltin: builtin, blob: async () => Promise.reject(new Error('blob: URL revoked')), onstatus: (status) => statuses.push(status) });
		unreadable.schedule(withUserVideo(showcase()));
		await unreadable.flush();
		expect(statuses.at(-1)).toEqual({ state: 'error', reason: 'asset', message: 'blob: URL revoked' });
		near.dispose();
		unreadable.dispose();
	});

	it('writes a change made during a save right after it, and nothing after dispose()', async () => {
		const { store } = await freshStore();
		let release: (() => void) | undefined;
		const realSave = store.save.bind(store);
		const save = vi.spyOn(store, 'save').mockImplementation(async (doc, assets) => {
			if (save.mock.calls.length === 1) await new Promise<void>((resolve) => (release = resolve));
			return realSave(doc, assets);
		});
		const autosave = createAutosave({ store, isBuiltin: () => true, blob: async () => new Blob([]), delayMs: 10_000 });
		autosave.schedule({ ...showcase(), title: 'first' });
		const first = autosave.flush();
		await vi.waitFor(() => expect(release).toBeDefined());
		autosave.schedule({ ...showcase(), title: 'second' });
		const second = autosave.flush();
		release!();
		await Promise.all([first, second]);
		expect(save.mock.calls.map((call) => call[0].title)).toEqual(['first', 'second']);
		expect((await store.load(supplied))?.document.title).toBe('second');
		autosave.schedule({ ...showcase(), title: 'third' });
		await autosave.dispose();
		await autosave.flush();
		expect(save).toHaveBeenCalledTimes(2);
	});

	it('writes nothing when disposed while reading asset bytes, and dispose() waits for that save', async () => {
		const { store } = await freshStore();
		const bytes = deferred<Blob>();
		const blob = vi.fn(() => bytes.promise);
		const save = vi.spyOn(store, 'save');
		const autosave = createAutosave({ store, isBuiltin: builtin, blob, delayMs: 10_000 });
		autosave.schedule(withUserVideo(showcase()));
		void autosave.flush();
		await vi.waitFor(() => expect(blob).toHaveBeenCalledTimes(1));
		let stopped = false;
		const disposing = autosave.dispose().then(() => (stopped = true));
		await Promise.resolve();
		expect(stopped).toBe(false);
		bytes.resolve(new Blob([new Uint8Array([1])]));
		await disposing;
		expect(save).not.toHaveBeenCalled();
		expect(await store.load(supplied)).toBeNull();
	});
});

describe('Studio project keeper (the page’s persistence rules)', () => {
	const keeperFor = (name: string, blob: (asset: AssetRef) => Promise<Blob>, statuses: AutosaveStatus[] = []) =>
		createProjectKeeper({
			open: async () => {
				const store = await openProjectStore(name);
				stores.push(store);
				return store;
			},
			supplied,
			autosave: (store) => createAutosave({ store, isBuiltin: supplied, blob, delayMs: 10_000, onstatus: (status) => statuses.push(status) })
		});

	async function savedTitle(name: string): Promise<string | null> {
		const store = await openProjectStore(name);
		stores.push(store);
		const saved = await store.load(supplied).catch((error: unknown) => `refused: ${(error as Error).message}`);
		return typeof saved === 'string' ? saved : (saved?.document.title ?? null);
	}

	it('Reset to showcase is not undone by a save still reading a user video: a reload finds nothing saved', async () => {
		const { name } = await freshStore();
		const bytes = deferred<Blob>();
		const blob = vi.fn(() => bytes.promise);
		const keeper = keeperFor(name, blob);
		expect(await keeper.open()).toEqual({ state: 'none' });
		keeper.schedule({ ...withUserVideo(showcase()), title: 'old project' });
		void keeper.flush();
		await vi.waitFor(() => expect(blob).toHaveBeenCalledTimes(1));
		const resetting = keeper.reset();
		bytes.resolve(new Blob([new Uint8Array([1])]));
		await resetting;
		expect(keeper.saving).toBe(true);
		expect(await savedTitle(name)).toBeNull();
		keeper.dispose();
	});

	it('keeps a saved record it cannot open (edits are not saved) until a bundle is imported', async () => {
		const { store, name } = await freshStore();
		await store.save({ ...showcase(), title: 'from a newer Studio', schemaVersion: '9.0' } as unknown as CFDocument, new Map());
		const keeper = keeperFor(name, async () => new Blob([new Uint8Array([1])]));
		const opening = await keeper.open();
		expect(opening.state).toBe('refused');
		expect(keeper.saving).toBe(false);
		keeper.schedule({ ...showcase(), title: 'an edit of the showcase' });
		await keeper.flush();
		expect(await savedTitle(name)).toContain('refused: ');
		await keeper.replace({ ...showcase(), title: 'imported' });
		expect(keeper.saving).toBe(true);
		expect(await savedTitle(name)).toBe('imported');
		keeper.dispose();
	});

	it('keeps autosave on when the deletion of a reset fails, so later edits are still saved', async () => {
		const { name } = await freshStore();
		let opened: ProjectStore | undefined;
		const keeper = createProjectKeeper({
			open: async () => {
				opened = await openProjectStore(name);
				stores.push(opened);
				vi.spyOn(opened, 'clear').mockRejectedValueOnce(new DOMException('closed', 'InvalidStateError'));
				return opened;
			},
			supplied,
			autosave: (store) => createAutosave({ store, isBuiltin: supplied, blob: async () => new Blob([]), delayMs: 10_000 })
		});
		await keeper.open();
		await expect(keeper.reset()).rejects.toThrow('closed');
		expect(keeper.saving).toBe(true);
		keeper.schedule({ ...showcase(), title: 'after a failed reset' });
		await keeper.flush();
		expect(await savedTitle(name)).toBe('after a failed reset');
		keeper.dispose();
	});

	it('replace() waits for and disposes the prior autosave before beforeStart runs, avoiding stale asset source reads', async () => {
		const { name } = await freshStore();
		const oldBytes = deferred<Blob>();
		let sessionSources: Record<string, string> = { 'vid-user': 'old-source' };
		const reads: string[] = [];
		const keeper = createProjectKeeper({
			open: async () => {
				const store = await openProjectStore(name);
				stores.push(store);
				return store;
			},
			supplied,
			autosave: (store) =>
				createAutosave({
					store,
					isBuiltin: supplied,
					blob: (asset) => {
						const src = sessionSources[asset.id];
						if (!src) return Promise.reject(new Error(`missing source for ${asset.id}`));
						reads.push(`${asset.id}:${src}`);
						return src === 'old-source' ? oldBytes.promise : Promise.resolve(new Blob([new Uint8Array([2])]));
					},
					delayMs: 10_000
				})
		});
		await keeper.open();
		keeper.schedule({ ...withUserVideo(showcase()), title: 'old' });
		void keeper.flush();
		await vi.waitFor(() => expect(reads).toEqual(['vid-user:old-source']));

		let swappedBeforeOldFinished = false;
		const replacing = keeper.replace({ ...withUserVideo(showcase()), title: 'new' }, () => {
			if (reads.length !== 1) swappedBeforeOldFinished = true;
			sessionSources = { 'vid-user': 'new-source' };
		});
		// Release the in-flight old read; beforeStart must run only after dispose() finishes.
		oldBytes.resolve(new Blob([new Uint8Array([1])]));
		await replacing;
		expect(swappedBeforeOldFinished).toBe(false);
		expect(reads).toEqual(['vid-user:old-source', 'vid-user:new-source']);
		expect(await savedTitle(name)).toBe('new');
		keeper.dispose();
	});
});
