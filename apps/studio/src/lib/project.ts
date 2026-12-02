/**
 * The Studio's project files (CF-503): asset bytes by id, `.cfz` bundles
 * (core `packBundle` / `unpackBundle`, plan D14) and readable messages for
 * the typed errors of a bundle that cannot be opened or written.
 */
import { BUNDLE_LIMITS, BundleError, assetPathFromSrc, packBundle, unpackBundle, type BundleErrorCode } from '@canvasforge/core';
import type { AssetRef, CFDocument, MemoryAssetSource } from '@canvasforge/editor';

/** Asset sources by asset id: bytes, a `Blob`, or a URL fetched on demand (as `createMemoryAssetLoader` takes them). */
export type AssetSources = Readonly<Record<string, MemoryAssetSource>>;

/** File extension of a project bundle. */
export const BUNDLE_EXTENSION = '.cfz';
/** MIME type the Studio gives downloaded bundles (a zip). */
export const BUNDLE_MIME = 'application/zip';

/**
 * Largest file the Studio reads as a bundle: the most a bundle can expand to
 * plus room for the zip headers of the most entries with the longest names.
 * Bigger files are refused (`too_large`) before they are read into memory.
 */
export const MAX_BUNDLE_FILE_BYTES = BUNDLE_LIMITS.maxExpandedBytes + BUNDLE_LIMITS.maxEntries * (76 + 2 * BUNDLE_LIMITS.maxPathLength) + 22;

function toBlob(bytes: Uint8Array, mime: string): Blob {
	return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
}

/**
 * The bytes of `asset` as a `Blob`: from `sources` by asset id when it has an
 * entry, else from the asset's own `data:` or `blob:` src (pictures and SVG
 * inserted in the editor are `data:` URLs, video, audio and model files of
 * this session `blob:` URLs).
 * @throws (rejects) Error when there is neither, or a fetch fails.
 */
export async function assetBlob(asset: AssetRef, sources: AssetSources): Promise<Blob> {
	const source = sources[asset.id];
	if (source instanceof Uint8Array) return toBlob(source, asset.mime);
	if (source instanceof Blob) return source;
	const url = source ?? (asset.src.startsWith('data:') || asset.src.startsWith('blob:') ? asset.src : undefined);
	if (url === undefined) throw new Error(`no bytes for asset "${asset.id}"`);
	const response = await fetch(url);
	if (!response.ok) throw new Error(`asset "${asset.id}" could not be read (HTTP ${response.status})`);
	return response.blob();
}

/**
 * Pack `document` and every asset it lists into a deterministic `.cfz`
 * bundle (core `packBundle`): asset bytes come from {@link assetBlob}.
 * @throws (rejects) BundleError (`invalid_document`, `too_complex`, `too_large`, `invalid_asset`, …) or an Error from reading an asset.
 */
export async function exportBundle(document: CFDocument, sources: AssetSources): Promise<Uint8Array> {
	return packBundle(document, async (asset) => new Uint8Array(await (await assetBlob(asset, sources)).arrayBuffer()));
}

/** A bundle opened by {@link importBundle}: its document and the bytes of each asset by id. */
export interface ImportedBundle {
	document: CFDocument;
	/** One `Blob` per asset id of `document` (typed with the asset's MIME type). */
	sources: Record<string, Blob>;
}

/**
 * Open a `.cfz` file with core's strict reader (`unpackBundle`: zip
 * structure, limits, document schema, hashes and asset content are all
 * checked). A file larger than {@link MAX_BUNDLE_FILE_BYTES} is refused
 * before it is read.
 * @throws (rejects) BundleError with the reader's code, `too_large` for an oversized file.
 */
export async function importBundle(file: Blob): Promise<ImportedBundle> {
	if (file.size > MAX_BUNDLE_FILE_BYTES) throw new BundleError('too_large', `the file is ${file.size} bytes, more than a bundle can be (${MAX_BUNDLE_FILE_BYTES})`, undefined, 'maxExpandedBytes');
	const { document, files } = await unpackBundle(new Uint8Array(await file.arrayBuffer()));
	const sources: Record<string, Blob> = {};
	for (const [id, asset] of Object.entries(document.assets)) {
		// unpackBundle has checked that every asset's file is in the bundle.
		const path = assetPathFromSrc(asset.src);
		const bytes = path === null ? undefined : files.get(path);
		if (bytes === undefined) throw new BundleError('missing_asset', `asset "${id}" has no file in the bundle`, [{ path: `assets.${id}.src`, message: 'no file in the bundle' }]);
		sources[id] = toBlob(bytes, asset.mime);
	}
	return { document, sources };
}

/** What each bundle error code means, for people. */
export const BUNDLE_ERROR_MESSAGES: Readonly<Record<BundleErrorCode, string>> = {
	bad_zip: 'The file is not a valid .cfz bundle: the zip archive is damaged or uses features bundles do not allow.',
	too_many_entries: 'The bundle holds more files than a bundle may.',
	too_large: 'The bundle, or a file in it, is larger than the limits allow.',
	too_complex: 'The project is too complex: too many elements, keyframes, scenes, assets or audio clips, or too much text.',
	bad_path: 'The bundle holds a file with an unsafe name.',
	unexpected_entry: 'The bundle holds files that are not part of the project.',
	missing_document: 'The bundle has no document.json.',
	invalid_document: 'The project document is not valid.',
	missing_asset: 'A file the project needs is missing from the bundle.',
	hash_mismatch: 'A file in the bundle does not match its checksum.',
	invalid_asset: 'A file in the bundle is not of the type it claims to be, or is unsafe.',
	not_self_contained: 'The project refers to files outside the bundle.'
};

/** How many issues {@link describeBundleError} lists before summing up the rest. */
export const MAX_LISTED_ISSUES = 5;

/** A bundle error for people: a sentence, the stable code, and the first issues. */
export interface BundleErrorReport {
	/** The bundle error code, or `null` for any other error. */
	code: BundleErrorCode | null;
	/** One sentence. */
	message: string;
	/** `path: message` per issue (at most {@link MAX_LISTED_ISSUES}, then "…and N more"). */
	details: string[];
}

/** Describe an error of {@link importBundle} or {@link exportBundle}. */
export function describeBundleError(error: unknown): BundleErrorReport {
	if (error instanceof BundleError) {
		const issues = error.issues ?? [];
		const details = issues.slice(0, MAX_LISTED_ISSUES).map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message));
		if (issues.length > MAX_LISTED_ISSUES) details.push(`…and ${issues.length - MAX_LISTED_ISSUES} more`);
		return { code: error.code, message: BUNDLE_ERROR_MESSAGES[error.code] ?? error.message, details };
	}
	const message = error instanceof Error && error.message !== '' ? error.message : String(error);
	return { code: null, message: `Something went wrong: ${message.replace(/\.$/u, '')}.`, details: [] };
}

/** A file name stem from a document title: letters (with their marks), digits, `-` and `_`, at most 80 characters, `project` when nothing is left. */
export function fileStem(title: string): string {
	const stem = title
		.normalize('NFC')
		.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-')
		.replace(/^-+|-+$/gu, '')
		.slice(0, 80);
	return stem === '' ? 'project' : stem;
}
