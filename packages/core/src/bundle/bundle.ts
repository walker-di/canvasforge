/**
 * Self-contained render bundles (`.cfz`, plan decision D14).
 *
 * A bundle is a stored (uncompressed) zip with exactly this layout:
 *
 * ```
 * document.json              the CFDocument, every asset src = "asset:assets/<file>"
 * assets/<sha256>.<ext>      one file per unique asset content, named by its SHA-256
 * ```
 *
 * `unpackBundle` is a security boundary: the render server calls it on
 * untrusted uploads (CF-405). It reads the zip with its own strict reader
 * (no third-party zip parser decides what an entry is): the archive must be
 * one contiguous run of local entries followed by the central directory and
 * the end record, with nothing before, between or after them, every local
 * header must agree with its central directory record, and zip64,
 * encryption, symbolic links and other special files, comments and unknown
 * flags or compression methods are refused. Limits on entries, sizes and the compression ratio are
 * checked on the declared sizes before anything is allocated or inflated;
 * deflated entries are inflated in small chunks and abandoned as soon as
 * their output passes the declared size, and refused when their stream
 * ends before the entry does; sizes and CRC-32 are re-verified afterwards. Then the document, its limits, every file's hash and the
 * content of every asset (magic bytes, image headers, SVG sanitiser, glTF
 * references) are checked.
 */
import { Inflate, strToU8, zipSync, type ZipOptions, type Zippable } from 'fflate';
import { MAX_NODE_DEPTH, MAX_SCENES, parseDocument, type ValidationIssue } from '../schema.js';
import type { AssetRef, CFDocument, Node } from '../types.js';
import { assetContentIssues, decodeUtf8Strict, sniffFormat, type AssetContentIssue } from './content.js';
import { extensionForMime } from './mime.js';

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

/**
 * Maximum JSON nesting (objects and arrays) accepted before `parseDocument`
 * runs. A valid document nests about 2 levels per group level plus a fixed
 * amount for the document, scene, layer and node fields, so this is far above
 * anything `MAX_NODE_DEPTH` allows while keeping the recursive schema parse
 * well inside the JS stack.
 */
const MAX_JSON_DEPTH = MAX_NODE_DEPTH * 4 + 32;

/**
 * Why untrusted JSON-like `value` cannot be handed to the schema: it nests
 * objects/arrays deeper than `limit` (the root object is depth 1), or an
 * object has an own `__proto__` key (`JSON.parse` creates one as data, and a
 * record parser that assigns keys would turn it into the prototype of the
 * result, hiding an entry from every check while lookups by other names
 * still reach it). `null` when neither. Iterative, so arbitrarily deep or
 * cyclic input never overflows the stack: a cycle simply exceeds the limit.
 */
function structureProblem(value: unknown, limit: number): string | null {
	const stack: Array<[unknown, number]> = [[value, 1]];
	while (stack.length > 0) {
		const [item, depth] = stack.pop()!;
		if (item === null || typeof item !== 'object') continue;
		if (depth > limit) return `document nests deeper than ${limit} levels`;
		if (!Array.isArray(item) && Object.prototype.hasOwnProperty.call(item, '__proto__')) return 'document uses the reserved key "__proto__"';
		for (const child of Object.values(item)) {
			if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
		}
	}
	return null;
}

/**
 * `parseDocument` hardened for untrusted input: too-deep nesting, own
 * `__proto__` keys and any unexpected exception (stack overflow, throwing getters) become
 * `BundleError` `invalid_document` instead of escaping as another error type.
 */
function parseDocumentSafely(value: unknown, message: string): CFDocument {
	const detail = structureProblem(value, MAX_JSON_DEPTH);
	if (detail !== null) {
		throw new BundleError('invalid_document', `${message}: ${detail}`, [{ path: '', message: detail }]);
	}
	let parsed: ReturnType<typeof parseDocument>;
	try {
		parsed = parseDocument(value);
	} catch (error) {
		const detail = `document could not be validated: ${error instanceof Error ? error.message : String(error)}`;
		throw new BundleError('invalid_document', `${message}: ${detail}`, [{ path: '', message: detail }]);
	}
	if (!parsed.ok) throw new BundleError('invalid_document', message, parsed.issues);
	return parsed.value;
}

/**
 * Hard limits applied by `unpackBundle` (and respected by `packBundle`).
 * Sizes are bytes, counts are whole numbers.
 */
export const BUNDLE_LIMITS = {
	/** Maximum number of zip entries, directories included. */
	maxEntries: 2000,
	/** Maximum sum of uncompressed entry sizes (512 MiB). */
	maxExpandedBytes: 512 * 1024 * 1024,
	/** Maximum entry name length, in UTF-16 code units. */
	maxPathLength: 512,
	/** Largest single asset file (100 MiB). */
	maxEntryBytes: 100 * 1024 * 1024,
	/** Largest `document.json` (16 MiB). */
	maxDocumentBytes: 16 * 1024 * 1024,
	/**
	 * Highest uncompressed : compressed ratio of a deflated entry, and of the
	 * whole archive (declared sizes against the archive length). Only applied
	 * once the uncompressed size passes 1 MiB, so small files compress freely.
	 */
	maxCompressionRatio: 100,
	/** Most nodes in the document (groups and their children, every scene and layer). */
	maxNodes: 10_000,
	/** Most keyframes in the document (every animatable value and scene camera). */
	maxKeyframes: 100_000,
	/** Most characters of text over all text nodes. */
	maxTextLength: 1_000_000,
	/** Most entries in `document.assets`. */
	maxAssets: 2000,
	/** Most scenes (the schema's own maximum by default). */
	maxScenes: MAX_SCENES,
	/** Most clips over all audio tracks (each one is a sound source of its own in the render). */
	maxAudioClips: 5000,
	/** Longest side of an image asset, px, read from its header before any decode. */
	maxAssetSide: 24_576,
	/** Most pixels of an image asset (70 MP: 8K ratios up to 67.11 MP fit), read from its header. */
	maxAssetPixels: 70_000_000,
	/** Largest font file (32 MiB; CJK fonts are big). */
	maxFontBytes: 32 * 1024 * 1024
} as const;

/** Limits for `unpackBundle`; see `BUNDLE_LIMITS` for units and defaults. */
export type BundleLimits = { -readonly [K in keyof typeof BUNDLE_LIMITS]: number };

/** Machine-readable reason a bundle was rejected. */
export type BundleErrorCode =
	| 'bad_zip'
	| 'too_many_entries'
	| 'too_large'
	| 'too_complex'
	| 'bad_path'
	| 'unexpected_entry'
	| 'missing_document'
	| 'invalid_document'
	| 'missing_asset'
	| 'hash_mismatch'
	| 'invalid_asset'
	| 'not_self_contained';

/**
 * Error thrown by `packBundle`, `unpackBundle` and `assertDocumentLimits`.
 * `code` is stable and safe to show to API clients; `issues` carries
 * per-field details for the document-level codes (`invalid_document`,
 * `not_self_contained`, `missing_asset`, `hash_mismatch`, `invalid_asset`,
 * `too_complex`, and `too_large` / `unexpected_entry` when they concern
 * assets); `limit` names the `BundleLimits` key that was passed
 * (`too_many_entries`, `too_large`, `too_complex`).
 */
export class BundleError extends Error {
	readonly code: BundleErrorCode;
	declare readonly issues?: ValidationIssue[];
	declare readonly limit?: keyof BundleLimits;

	constructor(code: BundleErrorCode, message: string, issues?: ValidationIssue[], limit?: keyof BundleLimits) {
		super(message);
		this.name = 'BundleError';
		this.code = code;
		if (issues !== undefined) this.issues = issues;
		if (limit !== undefined) this.limit = limit;
	}
}

/** Name of the document entry inside a bundle. */
export const BUNDLE_DOCUMENT_ENTRY = 'document.json' as const;

const ASSET_SRC_PREFIX = 'asset:';
/** `assets/<name>` with a plain file name: letters, digits, `.`, `_`, `-` (no URL syntax, no subfolders). */
const ASSET_ENTRY = /^assets\/[A-Za-z0-9_][A-Za-z0-9._-]*$/u;
/** The file names `packBundle` writes and `unpackBundle` accepts: `assets/<sha256>.<ext>`. */
const ASSET_FILE = /^assets\/([0-9a-f]{64})\.[a-z0-9]{1,16}$/u;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;

interface SubtleDigest {
	digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
}

/**
 * Lowercase hex SHA-256 of `bytes` (64 characters), via
 * `globalThis.crypto.subtle` (browsers, Node >= 19, Bun, Workers).
 * Throws an `Error` when WebCrypto is unavailable.
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const subtle = (globalThis as { crypto?: { subtle?: SubtleDigest } }).crypto?.subtle;
	if (!subtle) throw new Error('sha256Hex: globalThis.crypto.subtle is not available');
	const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
	let hex = '';
	for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
	return hex;
}

/**
 * Why `name` is not a safe relative bundle path, or `null` when it is safe.
 * Rejected: empty, longer than `maxPathLength`, absolute (`/x`, `C:x`),
 * containing `..`, `\`, `//`, a NUL or other control character (C0, DEL,
 * C1), a leading `./`, or a `.` segment.
 */
function unsafePathReason(name: string, maxPathLength: number): string | null {
	if (name.length === 0) return 'empty name';
	if (name.length > maxPathLength) return `name longer than ${maxPathLength}`;
	if (name.startsWith('/') || /^[A-Za-z]:/u.test(name)) return 'absolute path';
	if (name.includes('..')) return 'contains ".."';
	if (name.includes('\\')) return 'contains a backslash';
	if (CONTROL_CHARS.test(name)) return 'contains a control character';
	if (name.includes('//')) return 'contains "//"';
	if (name.startsWith('./')) return 'starts with "./"';
	if (name.split('/').includes('.')) return 'contains a "." segment';
	return null;
}

/**
 * Bundle-local path of an asset src: `"asset:assets/x.png"` → `"assets/x.png"`.
 *
 * Returns `null` for anything that is not `asset:` followed by a safe path of
 * the form `assets/<name>`, where the name has only letters, digits, `.`,
 * `_` and `-` and does not start with `.` or `-` (no subdirectories, no
 * `..`, no URL syntax such as `%`, `?` or `#`, no backslashes or control
 * characters, at most `BUNDLE_LIMITS.maxPathLength` long), so https, blob,
 * data and `javascript:` URLs all yield `null`.
 */
export function assetPathFromSrc(src: string): string | null {
	if (!src.startsWith(ASSET_SRC_PREFIX)) return null;
	const path = src.slice(ASSET_SRC_PREFIX.length);
	if (unsafePathReason(path, BUNDLE_LIMITS.maxPathLength) !== null) return null;
	return ASSET_ENTRY.test(path) ? path : null;
}

/**
 * One issue per asset whose src does not point inside the bundle (see
 * `assetPathFromSrc`), in sorted asset-id order. Path is
 * `assets.<id>.src`. An empty array means the document is self-contained.
 */
export function selfContainedIssues(doc: CFDocument): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	for (const id of Object.keys(doc.assets).sort()) {
		const asset = doc.assets[id]!;
		if (assetPathFromSrc(asset.src) === null) {
			issues.push({
				path: `assets.${id}.src`,
				message: `asset src ${JSON.stringify(asset.src.slice(0, 200))} is not a bundle-local "asset:assets/<name>" path`
			});
		}
	}
	return issues;
}

/**
 * Throw unless every asset of `doc` lives inside the bundle.
 *
 * Throws `BundleError` with code `not_self_contained` and `issues` equal to
 * `selfContainedIssues(doc)` (sorted asset-id order) when that list is not
 * empty; returns normally otherwise, including for a document with no
 * assets. The document is not validated or mutated. Asset `src` is the only
 * field of a valid document that is ever fetched (fonts name assets by id;
 * text, names and `meta` are never loaded), so this is the whole document
 * side of D14; glTF files that refer to other files are refused by the
 * content checks of `unpackBundle`.
 */
export function assertSelfContained(doc: CFDocument): void {
	const issues = selfContainedIssues(doc);
	if (issues.length > 0) throw new BundleError('not_self_contained', 'bundle references assets outside itself', issues);
}

function resolveLimits(limits: Partial<BundleLimits> | undefined, caller: string): BundleLimits {
	const resolved = { ...BUNDLE_LIMITS } as BundleLimits;
	if (limits !== undefined) {
		for (const key of Object.keys(BUNDLE_LIMITS) as (keyof BundleLimits)[]) {
			const value = limits[key];
			if (value !== undefined) resolved[key] = value;
		}
	}
	for (const [key, value] of Object.entries(resolved)) {
		if (!Number.isInteger(value) || value < 0) throw new RangeError(`${caller}: limits.${key} must be a non-negative integer`);
	}
	return resolved;
}

/** Counts of the document that {@link documentLimitIssues} checks. */
export interface DocumentCounts {
	nodes: number;
	keyframes: number;
	textLength: number;
	assets: number;
	scenes: number;
	audioClips: number;
}

/**
 * Count the nodes (every scene, layer and group level, guide layers too),
 * keyframes (every `{ keyframes: [...] }` value anywhere in the document,
 * scene cameras included), text characters (all text nodes), assets,
 * scenes and audio-track clips of `doc`. Iterative: deep or wide documents never overflow the stack.
 */
export function documentCounts(doc: CFDocument): DocumentCounts {
	let nodes = 0;
	let textLength = 0;
	const pending: Node[] = [];
	for (const scene of doc.scenes) for (const layer of scene.layers) pending.push(...layer.children);
	while (pending.length > 0) {
		const node = pending.pop()!;
		nodes += 1;
		if (node.type === 'text') textLength += node.text.length;
		if (node.type === 'group') pending.push(...node.children);
	}
	let keyframes = 0;
	const stack: unknown[] = [doc.scenes, doc.audioTracks];
	while (stack.length > 0) {
		const item = stack.pop();
		if (item === null || typeof item !== 'object') continue;
		if (!Array.isArray(item)) {
			const list = (item as { keyframes?: unknown }).keyframes;
			if (Array.isArray(list)) keyframes += list.length;
		}
		for (const child of Object.values(item)) if (child !== null && typeof child === 'object') stack.push(child);
	}
	let audioClips = 0;
	for (const track of doc.audioTracks) audioClips += track.clips.length;
	return { nodes, keyframes, textLength, assets: Object.keys(doc.assets).length, scenes: doc.scenes.length, audioClips };
}

const COUNT_LIMITS = [
	['nodes', 'maxNodes', 'nodes'],
	['keyframes', 'maxKeyframes', 'keyframes'],
	['textLength', 'maxTextLength', 'characters of text'],
	['assets', 'maxAssets', 'assets'],
	['scenes', 'maxScenes', 'scenes'],
	['audioClips', 'maxAudioClips', 'audio clips']
] as const;

/**
 * The document limits of `limits` (defaults `BUNDLE_LIMITS`: `maxNodes`,
 * `maxKeyframes`, `maxTextLength`, `maxAssets`, `maxScenes`,
 * `maxAudioClips`) that `doc` passes, one issue each (path `''`), in that order.
 */
export function documentLimitIssues(doc: CFDocument, limits?: Partial<BundleLimits>): (ValidationIssue & { limit: keyof BundleLimits })[] {
	const resolved = resolveLimits(limits, 'documentLimitIssues');
	const counts = documentCounts(doc);
	const issues: (ValidationIssue & { limit: keyof BundleLimits })[] = [];
	for (const [count, limit, label] of COUNT_LIMITS) {
		if (counts[count] > resolved[limit]) issues.push({ path: '', limit, message: `the document has ${counts[count]} ${label} (max ${resolved[limit]})` });
	}
	return issues;
}

/**
 * Throw `BundleError` `too_complex` (with `issues` and `limit`, the first
 * limit passed) when `doc` passes a document limit (see
 * {@link documentLimitIssues}). Servers call it again after applying
 * template variables, which can lengthen text.
 */
export function assertDocumentLimits(doc: CFDocument, limits?: Partial<BundleLimits>): void {
	const issues = documentLimitIssues(doc, limits);
	if (issues.length > 0) {
		throw new BundleError('too_complex', issues.map((issue) => issue.message).join('; '), issues.map(({ path, message }) => ({ path, message })), issues[0]!.limit);
	}
}

/** The MIME type matching the sniffed bytes of an asset, when it differs from the declared one and the kind allows it. */
function correctedMime(asset: AssetRef, bytes: Uint8Array): string | undefined {
	const format = sniffFormat(bytes);
	const byKind: Partial<Record<AssetRef['kind'], Partial<Record<string, string>>>> = {
		image: { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' },
		video: { mp4: 'video/mp4', ebml: 'video/webm' },
		audio: { mp4: 'audio/mp4', ebml: 'audio/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' },
		font: { woff: 'font/woff', woff2: 'font/woff2' },
		model3d: { glb: 'model/gltf-binary' }
	};
	const mime = format === null ? undefined : byKind[asset.kind]?.[format];
	if (mime === undefined) return undefined;
	const declared = (asset.mime.split(';', 1)[0] ?? '').trim().toLowerCase();
	if (asset.kind === 'font' && format === 'sfnt') return undefined;
	return declared === mime ? undefined : mime;
}

/** Throw the first category of content issues (glTF references, then limits, then mismatches), sorted by asset id. */
function throwContentIssues(issues: readonly AssetContentIssue[]): void {
	for (const code of ['not_self_contained', 'too_large', 'invalid_asset'] as const) {
		const matching = issues.filter((issue) => issue.code === code);
		if (matching.length === 0) continue;
		const message =
			code === 'not_self_contained' ? 'bundle assets refer to files outside the bundle' : code === 'too_large' ? 'bundle assets are too large' : 'bundle assets do not match their type';
		throw new BundleError(
			code,
			message,
			matching.map(({ path, message: text }) => ({ path, message: text })),
			matching[0]!.limit
		);
	}
}

/**
 * Pack a document and its assets into a deterministic `.cfz` zip.
 *
 * - The document is validated with `parseDocument` first (`invalid_document`,
 *   also for objects nested deeper than the schema could ever accept) and
 *   must fit the document limits of `BUNDLE_LIMITS` (`too_complex`).
 * - `loadAsset` is called once per asset, sequentially in sorted asset-id
 *   order, with a copy of the original `AssetRef`. The returned bytes are
 *   copied immediately, so a loader may reuse (pool) one buffer.
 * - A raster image, video, audio, WOFF font or GLB whose bytes are another
 *   supported type of the same kind than its `mime` says (browsers guess
 *   MIME types from file names) gets the MIME type of its bytes. Then every
 *   asset must pass the content checks `unpackBundle` applies
 *   (`invalid_asset`, `too_large`, `not_self_contained`), so a packed bundle
 *   is never refused by an unpacker with the default limits.
 * - Each unique content (by SHA-256) is written once as
 *   `assets/<sha256>.<ext>`; the extension comes from the first asset (in
 *   sorted id order) with that content (`extensionForMime`, `bin` if unknown).
 * - Every asset's `src` becomes `asset:assets/<sha256>.<ext>`, and `sha256`
 *   and `bytes` are set from the loaded content. The input is not mutated.
 * - `document.json` is `JSON.stringify` of the rewritten document with keys
 *   in schema field order (as `parseDocument` returns them), so packing the
 *   result of `unpackBundle` again yields the same bytes.
 * - Entries are stored (level 0); `document.json` first, then assets sorted by
 *   name. Every entry carries the DOS timestamp 2026-01-01 00:00:00 (built
 *   from local-time fields, because fflate encodes local time), so the same
 *   input yields byte-identical output on any machine and time zone.
 * - Throws `too_many_entries` / `too_large` if the result would exceed
 *   the limits (entries, total, per-asset and document sizes).
 *
 * `options.limits` override `BUNDLE_LIMITS` key by key (a non-integer or
 * negative value throws a `RangeError`), so callers can pack for an
 * unpacker with lower limits than the defaults.
 */
export async function packBundle(
	doc: CFDocument,
	loadAsset: (asset: AssetRef) => Promise<Uint8Array>,
	options: { limits?: Partial<BundleLimits> } = {}
): Promise<Uint8Array> {
	const limits = resolveLimits(options.limits, 'packBundle');
	const out = clonePlain(parseDocumentSafely(doc, 'document failed validation'));
	assertDocumentLimits(out, limits);

	const pathByHash = new Map<string, string>();
	const entries = new Map<string, Uint8Array>();
	const contentIssues: AssetContentIssue[] = [];
	for (const id of Object.keys(out.assets).sort()) {
		const asset = out.assets[id]!;
		const loaded = await loadAsset({ ...asset });
		if (!(loaded instanceof Uint8Array)) throw new TypeError(`packBundle: loadAsset("${id}") did not return a Uint8Array`);
		// Snapshot now: the hash and the stored entry must describe the same bytes
		// even if the loader reuses its buffer for the next asset.
		const bytes = loaded.slice();
		if (bytes.length > limits.maxEntryBytes) {
			throw new BundleError('too_large', `asset ${JSON.stringify(id)} is ${bytes.length} bytes (max ${limits.maxEntryBytes})`, undefined, 'maxEntryBytes');
		}
		const corrected = correctedMime(asset, bytes);
		if (corrected !== undefined) asset.mime = corrected;
		contentIssues.push(...assetContentIssues(asset, bytes, limits));
		const hash = await sha256Hex(bytes);
		let path = pathByHash.get(hash);
		if (path === undefined) {
			path = `assets/${hash}.${extensionForMime(asset.mime)}`;
			pathByHash.set(hash, path);
			entries.set(path, bytes);
		}
		asset.src = `${ASSET_SRC_PREFIX}${path}`;
		asset.sha256 = hash;
		asset.bytes = bytes.length;
	}
	throwContentIssues(contentIssues);

	// Re-parse to normalise key order to the schema's field order: added
	// `sha256`/`bytes` keys would otherwise land in input-dependent positions
	// and re-packing an unpacked bundle would not be byte-identical.
	const normalised = parseDocumentSafely(out, 'rewritten document failed validation');
	const documentBytes = strToU8(JSON.stringify(normalised));
	if (entries.size + 1 > limits.maxEntries) {
		throw new BundleError('too_many_entries', `bundle would have ${entries.size + 1} entries (max ${limits.maxEntries})`, undefined, 'maxEntries');
	}
	if (documentBytes.length > limits.maxDocumentBytes) {
		throw new BundleError('too_large', `document.json would be ${documentBytes.length} bytes (max ${limits.maxDocumentBytes})`, undefined, 'maxDocumentBytes');
	}
	let total = documentBytes.length;
	for (const bytes of entries.values()) total += bytes.length;
	if (total > limits.maxExpandedBytes) {
		throw new BundleError('too_large', `bundle would hold ${total} bytes (max ${limits.maxExpandedBytes})`, undefined, 'maxExpandedBytes');
	}

	const ordered: ZipEntry[] = [{ path: BUNDLE_DOCUMENT_ENTRY, data: documentBytes }];
	for (const name of [...entries.keys()].sort()) ordered.push({ path: name, data: entries.get(name)! });
	return writeZip(ordered);
}

/** One entry of {@link writeZip}. */
export interface ZipEntry {
	/** Entry name: a safe relative path (forward slashes, no `..`, no leading `/` or `./`). */
	readonly path: string;
	/** Entry content; a string is written as UTF-8. */
	readonly data: Uint8Array | string;
	/** Deflate level 0 (stored, the default) to 9. */
	readonly level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
}

/**
 * Write a deterministic zip: entries in the given order, every one stamped
 * with the DOS date 2026-01-01 00:00:00 (the same fixed time as bundles),
 * no extra fields or comments, so the same entries give the same bytes on
 * any machine and in any time zone. Stored unless an entry asks for a
 * deflate `level` (fflate's deflate output depends only on the input and
 * the level). Used by `packBundle` and by the HyperFrames exporter (CF-401).
 * @throws BundleError `bad_path` for an unsafe or duplicate entry name.
 */
export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
	const zippable: Zippable = {};
	for (const entry of entries) {
		const reason = unsafePathReason(entry.path, BUNDLE_LIMITS.maxPathLength);
		if (reason !== null) throw new BundleError('bad_path', `zip entry ${JSON.stringify(entry.path)}: ${reason}`);
		if (Object.prototype.hasOwnProperty.call(zippable, entry.path)) throw new BundleError('bad_path', `zip entry ${JSON.stringify(entry.path)} appears twice`);
		const options: ZipOptions = { level: entry.level ?? 0, mtime: ZIP_MTIME };
		Object.defineProperty(zippable, entry.path, {
			value: [typeof entry.data === 'string' ? strToU8(entry.data) : entry.data, options],
			enumerable: true,
			writable: true,
			configurable: true
		});
	}
	return zipSync(zippable);
}

/**
 * Fixed zip entry time. fflate writes DOS date/time fields from the
 * local-time getters, so the local-time constructor round-trips to the same
 * bytes in every time zone.
 */
const ZIP_MTIME = new Date(2026, 0, 1, 0, 0, 0);

/** One entry of the central directory, cross-checked against its local header. */
interface ZipRecord {
	index: number;
	name: string;
	flags: number;
	/** 0 = stored, 8 = deflate. */
	method: number;
	crc: number;
	/** Declared uncompressed size in bytes. */
	size: number;
	compressedSize: number;
	localOffset: number;
	/** Offset of the entry's (compressed) data in the archive. */
	dataStart: number;
	/** End of the entry (data plus data descriptor), exclusive. */
	end: number;
}

/** Compressed bytes fed to the inflater per step; bounds output per step to ~1 MiB. */
const INFLATE_CHUNK = 1024;

/** Ratio checks start above this uncompressed size, so small files compress freely. */
const RATIO_FLOOR_BYTES = 1024 * 1024;

/**
 * Inflate one deflated entry incrementally into a buffer of its declared
 * size. Decoding stops (`bad_zip`) as soon as the output would pass the
 * declared size, so the CPU and memory spent are bounded by the declared size
 * (already checked against the limits) plus one chunk's expansion, never by
 * what the stream would really expand to. A truncated or corrupt stream, or
 * one that ends short of the declared size, is also `bad_zip`.
 */
function inflateEntry(archive: Uint8Array, entry: ZipRecord): Uint8Array {
	const name = entry.name;
	if (entry.compressedSize === 0) throw badZip(`entry ${JSON.stringify(name)} is not a valid deflate stream: it is empty`);
	const out = new Uint8Array(entry.size);
	let written = 0;
	const end = entry.dataStart + entry.compressedSize;
	try {
		inflateRange(archive, entry.dataStart, end, (chunk) => {
			if (written + chunk.length > entry.size) {
				throw badZip(`entry ${JSON.stringify(name)} expands past its declared size of ${entry.size} bytes`);
			}
			out.set(chunk, written);
			written += chunk.length;
		});
	} catch (error) {
		if (error instanceof BundleError) throw error;
		throw badZip(`entry ${JSON.stringify(name)} is not a valid deflate stream: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (written !== entry.size) throw badZip(`entry ${JSON.stringify(name)} does not match its header (size or CRC-32)`);
	// The stream must end in its last byte: fflate ignores bytes after the final block, so check that the stream
	// cannot be completed without that byte (a truncated stream is an error). Its output is bounded by the run above.
	let complete = true;
	try {
		inflateRange(archive, entry.dataStart, end - 1, () => undefined);
	} catch {
		complete = false;
	}
	if (complete) throw badZip(`entry ${JSON.stringify(name)} has data after the end of its deflate stream`);
	return out;
}

/** Inflate `archive[start, end)` as one complete deflate stream in {@link INFLATE_CHUNK} steps; throws on a truncated or corrupt stream. */
function inflateRange(archive: Uint8Array, start: number, end: number, onChunk: (chunk: Uint8Array) => void): void {
	const inflater = new Inflate(onChunk);
	let offset = start;
	do {
		const next = Math.min(offset + INFLATE_CHUNK, end);
		inflater.push(archive.subarray(offset, next), next === end);
		offset = next;
	} while (offset < end);
}

const u16 = (bytes: Uint8Array, offset: number): number => bytes[offset]! | (bytes[offset + 1]! << 8);
const u32 = (bytes: Uint8Array, offset: number): number =>
	(bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24)) >>> 0;

const badZip = (message: string): BundleError => new BundleError('bad_zip', message);

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_DESCRIPTOR = 0x08074b50;
/** General purpose flags a bundle entry may carry: deflate options (1, 2), data descriptor (3), UTF-8 names (11). */
const ALLOWED_FLAGS = 0x0002 | 0x0004 | 0x0008 | 0x0800;
/** Traditional (0), strong (6) and central directory (13) encryption. */
const ENCRYPTION_FLAGS = 0x0001 | 0x0040 | 0x2000;

/** Whether an extra field block holds a zip64 (0x0001) record. Malformed blocks are refused. */
function hasZip64Extra(bytes: Uint8Array, start: number, length: number, index: number): boolean {
	let offset = start;
	const end = start + length;
	while (offset < end) {
		if (offset + 4 > end) throw badZip(`entry ${index} has a malformed extra field`);
		const id = u16(bytes, offset);
		const size = u16(bytes, offset + 2);
		if (offset + 4 + size > end) throw badZip(`entry ${index} has a malformed extra field`);
		if (id === 0x0001) return true;
		offset += 4 + size;
	}
	return false;
}

/** The entry name: UTF-8 when flag 11 is set (strictly valid), otherwise ASCII only. */
function decodeName(raw: Uint8Array, flags: number, index: number): string {
	if (flags & 0x0800) {
		const name = decodeUtf8Strict(raw);
		if (name === null) throw new BundleError('bad_path', `entry ${index} has a name that is not valid UTF-8`);
		return name;
	}
	let name = '';
	for (const byte of raw) {
		if (byte >= 0x80) throw new BundleError('bad_path', `entry ${index} has a non-ASCII name without the UTF-8 flag`);
		name += String.fromCharCode(byte);
	}
	return name;
}

const sameBytes = (bytes: Uint8Array, a: number, b: number, length: number): boolean => {
	for (let index = 0; index < length; index++) if (bytes[a + index] !== bytes[b + index]) return false;
	return true;
};

/**
 * Read and cross-check the whole zip structure without inflating anything.
 *
 * - End record: exactly at the end of the input (no trailing data, no
 *   archive comment), single disk, no zip64 locator or markers, at most
 *   `maxEntries` entries (`too_many_entries`).
 * - Central directory: ends exactly at the end record and holds exactly the
 *   announced records; each record: no encryption (`entry N is encrypted`),
 *   only the flags in `ALLOWED_FLAGS`, stored or deflate, no zip64 sizes or
 *   extra records, no entry comment, disk 0, no Unix file type other than a
 *   regular file or a directory (symbolic links, devices, FIFOs; whatever
 *   the host system), stored sizes equal, names ASCII or flagged UTF-8.
 * - Local headers: the same flags, method and name bytes as the central
 *   record; without a data descriptor also the same CRC-32 and sizes; with
 *   one, the descriptor after the data must repeat the central values.
 * - Layout: the entries, sorted by offset, start at byte 0 and follow each
 *   other with no gap or overlap (no prepended data, no hidden data, no
 *   overlapping-entry bombs or quines), and the central directory starts
 *   right after the last one.
 */
function readZip(bytes: Uint8Array, limits: BundleLimits): ZipRecord[] {
	const length = bytes.length;
	if (length < 22) throw badZip('not a zip archive (too short)');
	const eocd = length - 22;
	if (u32(bytes, eocd) !== SIG_END) {
		for (let offset = eocd - 1; offset >= 0 && eocd - offset <= 65535; offset--) {
			if (u32(bytes, offset) === SIG_END) throw badZip('the archive has a comment or data after its end record');
		}
		throw badZip('not a zip archive (no end of central directory)');
	}
	if (u16(bytes, eocd + 20) !== 0) throw badZip('the archive has a comment or data after its end record');
	if (eocd >= 20 && u32(bytes, eocd - 20) === SIG_ZIP64_LOCATOR) throw badZip('zip64 archives are not supported');
	const diskEntries = u16(bytes, eocd + 8);
	const count = u16(bytes, eocd + 10);
	const directorySize = u32(bytes, eocd + 12);
	const directoryOffset = u32(bytes, eocd + 16);
	if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
		throw badZip('zip64 archives are not supported');
	}
	if (u16(bytes, eocd + 4) !== 0 || u16(bytes, eocd + 6) !== 0 || diskEntries !== count) {
		throw badZip('multi-disk archives are not supported');
	}
	if (count > limits.maxEntries) {
		throw new BundleError('too_many_entries', `archive has ${count} entries (max ${limits.maxEntries})`, undefined, 'maxEntries');
	}
	if (directoryOffset + directorySize !== eocd) throw badZip('central directory does not end at the end record');

	const records: ZipRecord[] = [];
	let offset = directoryOffset;
	for (let index = 0; index < count; index++) {
		if (offset + 46 > eocd || u32(bytes, offset) !== SIG_CENTRAL) throw badZip(`corrupt central directory at entry ${index}`);
		const flags = u16(bytes, offset + 8);
		const method = u16(bytes, offset + 10);
		const crc = u32(bytes, offset + 16);
		const compressedSize = u32(bytes, offset + 20);
		const size = u32(bytes, offset + 24);
		const nameLength = u16(bytes, offset + 28);
		const extraLength = u16(bytes, offset + 30);
		const commentLength = u16(bytes, offset + 32);
		const diskStart = u16(bytes, offset + 34);
		const externalAttributes = u32(bytes, offset + 38);
		const localOffset = u32(bytes, offset + 42);
		const nameStart = offset + 46;
		const next = nameStart + nameLength + extraLength + commentLength;
		if (next > eocd) throw badZip(`corrupt central directory at entry ${index}`);
		if (flags & ENCRYPTION_FLAGS) throw badZip(`entry ${index} is encrypted`);
		if (method !== 0 && method !== 8) throw badZip(`entry ${index} uses unsupported compression method ${method}`);
		if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff || diskStart === 0xffff) {
			throw badZip('zip64 archives are not supported');
		}
		if (hasZip64Extra(bytes, nameStart + nameLength, extraLength, index)) throw badZip('zip64 archives are not supported');
		if ((flags & ~ALLOWED_FLAGS) !== 0) throw badZip(`entry ${index} uses unsupported flags 0x${flags.toString(16)}`);
		if (commentLength !== 0) throw badZip(`entry ${index} has a comment`);
		if (diskStart !== 0) throw badZip('multi-disk archives are not supported');
		// The Unix file type in the high 16 bits (written by Unix and macOS hosts, read by many extractors whatever the
		// host): only regular files and directories, or no type at all.
		const fileType = (externalAttributes >>> 16) & 0xf000;
		if (fileType === 0xa000) throw badZip(`entry ${index} is a symbolic link`);
		if (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000) throw badZip(`entry ${index} is not a regular file or directory`);
		if (method === 0 && compressedSize !== size) throw badZip(`stored entry ${index} has inconsistent sizes`);
		const name = decodeName(bytes.subarray(nameStart, nameStart + nameLength), flags, index);

		// The local header must describe the same entry.
		if (localOffset + 30 > directoryOffset || u32(bytes, localOffset) !== SIG_LOCAL) throw badZip(`entry ${index} has no local header`);
		const localFlags = u16(bytes, localOffset + 6);
		const localMethod = u16(bytes, localOffset + 8);
		const localNameLength = u16(bytes, localOffset + 26);
		const localExtraLength = u16(bytes, localOffset + 28);
		const dataStart = localOffset + 30 + localNameLength + localExtraLength;
		if (dataStart > directoryOffset) throw badZip(`entry ${index} has no local header`);
		const mismatch = (): BundleError => badZip(`the local header of entry ${index} does not match the central directory`);
		if (localFlags !== flags || localMethod !== method || localNameLength !== nameLength || !sameBytes(bytes, localOffset + 30, nameStart, nameLength)) throw mismatch();
		if (hasZip64Extra(bytes, localOffset + 30 + localNameLength, localExtraLength, index)) throw badZip('zip64 archives are not supported');
		const localCrc = u32(bytes, localOffset + 14);
		const localCompressed = u32(bytes, localOffset + 18);
		const localSize = u32(bytes, localOffset + 22);
		let end = dataStart + compressedSize;
		if (end > directoryOffset) throw badZip(`entry ${index} data lies outside the archive`);
		if (flags & 0x0008) {
			// Data descriptor: the local fields are zero (or already right); the descriptor repeats the central values.
			const zeroOrSame = (local: number, central: number): boolean => local === 0 || local === central;
			if (!zeroOrSame(localCrc, crc) || !zeroOrSame(localCompressed, compressedSize) || !zeroOrSame(localSize, size)) throw mismatch();
			const signed = end + 4 <= directoryOffset && u32(bytes, end) === SIG_DESCRIPTOR;
			const at = signed ? end + 4 : end;
			if (at + 12 > directoryOffset) throw badZip(`entry ${index} data descriptor lies outside the archive`);
			if (u32(bytes, at) !== crc || u32(bytes, at + 4) !== compressedSize || u32(bytes, at + 8) !== size) {
				throw badZip(`the data descriptor of entry ${index} does not match the central directory`);
			}
			end = at + 12;
		} else if (localCrc !== crc || localCompressed !== compressedSize || localSize !== size) {
			throw mismatch();
		}
		records.push({ index, name, flags, method, crc, size, compressedSize, localOffset, dataStart, end });
		offset = next;
	}
	if (offset !== eocd) throw badZip('central directory size does not match its records');

	// Layout: contiguous entries from byte 0, then the central directory.
	const byOffset = [...records].sort((a, b) => a.localOffset - b.localOffset);
	let cursor = 0;
	for (const record of byOffset) {
		if (record.localOffset < cursor) throw badZip(`entry ${record.index} overlaps another entry`);
		if (record.localOffset > cursor) throw badZip(cursor === 0 ? 'the archive has data before its first entry' : `the archive has data between entries (before entry ${record.index})`);
		cursor = record.end;
	}
	if (cursor !== directoryOffset) throw badZip('the archive has data between its entries and the central directory');
	return records;
}

let crcTable: Uint32Array | undefined;

/** CRC-32 (IEEE 802.3, as used by zip) of `bytes`, as an unsigned 32-bit integer. */
function crc32(bytes: Uint8Array): number {
	if (!crcTable) {
		crcTable = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			crcTable[n] = c >>> 0;
		}
	}
	let crc = 0xffffffff;
	for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

/** Key under which two names collide on case-insensitive or normalising file systems. */
const collisionKey = (name: string): string => name.normalize('NFKC').toLowerCase();

/**
 * Unpack and fully validate an untrusted `.cfz` bundle.
 *
 * Checks, in order (the first failure throws a `BundleError`; `limits`
 * override `BUNDLE_LIMITS` key by key):
 * 1. Zip structure, without inflating (see the module comment): not a zip,
 *    trailing or prepended data, comments, multi-disk, zip64, encryption,
 *    unknown flags or compression, symbolic links and other special files,
 *    local headers or data
 *    descriptors that disagree with the central directory, gaps or
 *    overlapping entries → `bad_zip`; more than `maxEntries` entries →
 *    `too_many_entries`.
 * 2. Names of all entries first, then per entry in directory order, before
 *    inflating: unsafe names
 *    (absolute, `..`, `\`, control characters, `//`, leading `./`, `.`
 *    segments, longer than `maxPathLength`, invalid UTF-8) or duplicates
 *    (compared after NFKC normalisation and lowercasing, so they cannot
 *    collide on case-insensitive or normalising file systems) → `bad_path`;
 *    directories other than an empty `assets/` (no data, size or CRC-32)
 *    and files other than
 *    `document.json` and `assets/<sha256>.<ext>` → `unexpected_entry`;
 *    `document.json` above `maxDocumentBytes`, an asset above
 *    `maxEntryBytes`, a running total above `maxExpandedBytes`, or a deflated
 *    entry (or the whole archive) expanding more than `maxCompressionRatio`
 *    times past 1 MiB → `too_large` (with `limit`). Memory is therefore
 *    bounded by the declared sizes, never by what a stream would expand to.
 * 3. Stored entries are copied; deflated entries are inflated in 1 KiB input
 *    chunks and abandoned as soon as the output passes the declared size.
 *    Output longer or shorter than declared, a corrupt stream, bytes after
 *    the end of the stream or a CRC-32 differing from the header →
 *    `bad_zip`.
 * 4. `document.json` missing → `missing_document`; not UTF-8 JSON, nested
 *    deeper than any valid document, or failing `parseDocument` →
 *    `invalid_document` (with `issues`).
 * 5. `selfContainedIssues` not empty → `not_self_contained`; more nodes,
 *    keyframes, text, assets, scenes or audio clips than the limits →
 *    `too_complex`.
 * 6. Files: an asset file absent → `missing_asset`; a file whose SHA-256 is
 *    not its name, or an asset `sha256` / `bytes` differing from its file →
 *    `hash_mismatch`; a file no asset refers to → `unexpected_entry` (all
 *    with `issues`, sorted).
 * 7. Content (`assetContentIssues`): a glTF referring to other files →
 *    `not_self_contained`; an image header above `maxAssetSide` /
 *    `maxAssetPixels` or a font above `maxFontBytes` → `too_large`; a MIME
 *    type the kind does not support, bytes of another type, or an SVG the
 *    sanitiser refuses → `invalid_asset`.
 *
 * A non-integer or negative limit throws a `RangeError`; nothing else
 * escapes as another error type. The returned `files` map holds every asset
 * file keyed by its path (`assets/...`), sorted by name; `document.json` is
 * not in it.
 *
 * Security note: `unpackBundle` verifies SVG sanitisability and size limits
 * while returning the raw `sha256`-verified bytes in `files`. Callers that
 * serve or render SVG assets directly must run `sanitizeSvg` /
 * `sanitizeSvgDetailed` first.
 */
export async function unpackBundle(
	bytes: Uint8Array,
	limits?: Partial<BundleLimits>
): Promise<{ document: CFDocument; files: Map<string, Uint8Array> }> {
	const resolved = resolveLimits(limits, 'unpackBundle');
	if (!(bytes instanceof Uint8Array)) throw new TypeError('unpackBundle: bytes must be a Uint8Array');
	const records = readZip(bytes, resolved);

	const seen = new Set<string>();
	for (const record of records) {
		const name = record.name;
		const reason = unsafePathReason(name, resolved.maxPathLength);
		if (reason !== null) throw new BundleError('bad_path', `unsafe entry name ${JSON.stringify(name)}: ${reason}`);
		const key = collisionKey(name);
		if (seen.has(key)) throw new BundleError('bad_path', `duplicate entry name ${JSON.stringify(name)}`);
		seen.add(key);
	}
	const wanted: ZipRecord[] = [];
	let declaredTotal = 0;
	for (const record of records) {
		const name = record.name;
		if (name.endsWith('/')) {
			if (name !== 'assets/') throw new BundleError('unexpected_entry', `unexpected entry ${JSON.stringify(name)}`);
			if (record.size !== 0 || record.compressedSize !== 0 || record.crc !== 0) throw badZip(`directory entry ${JSON.stringify(name)} has content`);
			continue;
		}
		const isDocument = name === BUNDLE_DOCUMENT_ENTRY;
		if (!isDocument && !ASSET_FILE.test(name)) {
			throw new BundleError('unexpected_entry', `unexpected entry ${JSON.stringify(name)} (bundles hold document.json and assets/<sha256>.<ext>)`);
		}
		const entryLimit = isDocument ? 'maxDocumentBytes' : 'maxEntryBytes';
		if (record.size > resolved[entryLimit]) {
			throw new BundleError('too_large', `entry ${JSON.stringify(name)} expands to ${record.size} bytes (max ${resolved[entryLimit]})`, undefined, entryLimit);
		}
		declaredTotal += record.size;
		if (declaredTotal > resolved.maxExpandedBytes) {
			throw new BundleError('too_large', `archive expands to more than ${resolved.maxExpandedBytes} bytes`, undefined, 'maxExpandedBytes');
		}
		if (record.method === 8 && record.size > RATIO_FLOOR_BYTES && record.size > resolved.maxCompressionRatio * Math.max(1, record.compressedSize)) {
			throw new BundleError('too_large', `entry ${JSON.stringify(name)} expands more than ${resolved.maxCompressionRatio} times`, undefined, 'maxCompressionRatio');
		}
		wanted.push(record);
	}
	if (declaredTotal > RATIO_FLOOR_BYTES && declaredTotal > resolved.maxCompressionRatio * bytes.length) {
		throw new BundleError('too_large', `archive expands more than ${resolved.maxCompressionRatio} times`, undefined, 'maxCompressionRatio');
	}

	const files = new Map<string, Uint8Array>();
	let documentBytes: Uint8Array | undefined;
	for (const record of [...wanted].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
		const data = record.method === 8 ? inflateEntry(bytes, record) : bytes.slice(record.dataStart, record.dataStart + record.size);
		if (data.length !== record.size || crc32(data) !== record.crc) {
			throw badZip(`entry ${JSON.stringify(record.name)} does not match its header (size or CRC-32)`);
		}
		if (record.name === BUNDLE_DOCUMENT_ENTRY) documentBytes = data;
		else files.set(record.name, data);
	}

	if (documentBytes === undefined) throw new BundleError('missing_document', `bundle has no ${BUNDLE_DOCUMENT_ENTRY}`);
	const text = decodeUtf8Strict(documentBytes);
	let json: unknown;
	try {
		if (text === null) throw new SyntaxError('not valid UTF-8');
		json = JSON.parse(text);
	} catch (error) {
		const message = `${BUNDLE_DOCUMENT_ENTRY} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`;
		throw new BundleError('invalid_document', message, [{ path: '', message }]);
	}
	const document = parseDocumentSafely(json, `${BUNDLE_DOCUMENT_ENTRY} failed validation`);

	assertSelfContained(document);
	assertDocumentLimits(document, resolved);

	const missing: ValidationIssue[] = [];
	const mismatched: ValidationIssue[] = [];
	const referenced = new Set<string>();
	for (const [path, file] of files) {
		const actual = await sha256Hex(file);
		if (ASSET_FILE.exec(path)![1] !== actual) mismatched.push({ path, message: `the file hashes to ${actual}, not to its name` });
	}
	if (mismatched.length > 0) throw new BundleError('hash_mismatch', 'bundle files are not named by their sha256', mismatched);
	for (const id of Object.keys(document.assets).sort()) {
		const asset = document.assets[id]!;
		const path = assetPathFromSrc(asset.src)!;
		const file = files.get(path);
		if (file === undefined) {
			missing.push({ path: `assets.${id}.src`, message: `bundle has no file ${JSON.stringify(path)}` });
			continue;
		}
		referenced.add(path);
		const hash = ASSET_FILE.exec(path)![1];
		if (asset.sha256 !== undefined && asset.sha256 !== hash) {
			mismatched.push({ path: `assets.${id}.sha256`, message: `expected ${asset.sha256}, file hashes to ${hash}` });
		}
		if (asset.bytes !== undefined && asset.bytes !== file.length) {
			mismatched.push({ path: `assets.${id}.bytes`, message: `expected ${asset.bytes} bytes, the file has ${file.length}` });
		}
	}
	if (missing.length > 0) throw new BundleError('missing_asset', 'bundle is missing asset files', missing);
	if (mismatched.length > 0) throw new BundleError('hash_mismatch', 'asset files do not match their sha256', mismatched);
	const unreferenced = [...files.keys()].filter((path) => !referenced.has(path));
	if (unreferenced.length > 0) {
		throw new BundleError(
			'unexpected_entry',
			'bundle holds files no asset refers to',
			unreferenced.map((path) => ({ path, message: 'no asset refers to this file' }))
		);
	}

	const contentIssues: AssetContentIssue[] = [];
	for (const id of Object.keys(document.assets).sort()) {
		const asset = document.assets[id]!;
		contentIssues.push(...assetContentIssues(asset, files.get(assetPathFromSrc(asset.src)!)!, resolved));
	}
	throwContentIssues(contentIssues);

	return { document, files };
}
