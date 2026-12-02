/**
 * Self-contained render bundles (`.cfz`, plan decision D14).
 *
 * A bundle is a stored (uncompressed) zip with exactly this layout:
 *
 * ```
 * document.json              the CFDocument, every asset src = "asset:assets/<file>"
 * assets/<sha256>.<ext>      one file per unique asset content
 * ```
 *
 * `unpackBundle` is a security boundary: the render server calls it on
 * untrusted uploads. It rejects archives before inflating anything when the
 * central directory announces too many entries, too many bytes, unsafe names,
 * encryption or zip64. Deflated entries are inflated in small chunks and
 * abandoned as soon as their output passes the declared size, so a lying
 * header costs at most work proportional to the declared size; sizes and
 * CRC-32 are re-verified afterwards so a lying header cannot smuggle data.
 */
import { Inflate, strFromU8, strToU8, unzipSync, zipSync, type UnzipFileInfo, type ZipOptions, type Zippable } from 'fflate';
import { MAX_NODE_DEPTH, parseDocument, type ValidationIssue } from '../schema.js';
import type { AssetRef, CFDocument } from '../types.js';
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
 * Whether `value` nests objects/arrays deeper than `limit` (the root object is
 * depth 1). Iterative, so arbitrarily deep or cyclic input never overflows the
 * stack: a cycle simply exceeds the limit.
 */
function nestsDeeperThan(value: unknown, limit: number): boolean {
	const stack: Array<[unknown, number]> = [[value, 1]];
	while (stack.length > 0) {
		const [item, depth] = stack.pop()!;
		if (item === null || typeof item !== 'object') continue;
		if (depth > limit) return true;
		for (const child of Object.values(item)) {
			if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
		}
	}
	return false;
}

/**
 * `parseDocument` hardened for untrusted input: too-deep nesting and any
 * unexpected exception (stack overflow, throwing getters) become
 * `BundleError` `invalid_document` instead of escaping as another error type.
 */
function parseDocumentSafely(value: unknown, message: string): CFDocument {
	if (nestsDeeperThan(value, MAX_JSON_DEPTH)) {
		const detail = `document nests deeper than ${MAX_JSON_DEPTH} levels`;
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

/** Hard limits applied by `unpackBundle` (and respected by `packBundle`). */
export const BUNDLE_LIMITS = {
	/** Maximum number of zip entries, directories included. */
	maxEntries: 2000,
	/** Maximum sum of uncompressed entry sizes, in bytes (150 MiB). */
	maxExpandedBytes: 150 * 1024 * 1024,
	/** Maximum entry name length, in UTF-16 code units. */
	maxPathLength: 512
} as const;

/** Limits for `unpackBundle`; see `BUNDLE_LIMITS` for units and defaults. */
export type BundleLimits = { maxEntries: number; maxExpandedBytes: number; maxPathLength: number };

/** Machine-readable reason a bundle was rejected. */
export type BundleErrorCode =
	| 'bad_zip'
	| 'too_many_entries'
	| 'too_large'
	| 'bad_path'
	| 'unexpected_entry'
	| 'missing_document'
	| 'invalid_document'
	| 'missing_asset'
	| 'hash_mismatch'
	| 'not_self_contained';

/**
 * Error thrown by `packBundle` and `unpackBundle`. `code` is stable and safe
 * to show to API clients; `issues` carries per-field details for the
 * document-level codes (`invalid_document`, `not_self_contained`,
 * `missing_asset`, `hash_mismatch`).
 */
export class BundleError extends Error {
	readonly code: BundleErrorCode;
	declare readonly issues?: ValidationIssue[];

	constructor(code: BundleErrorCode, message: string, issues?: ValidationIssue[]) {
		super(message);
		this.name = 'BundleError';
		this.code = code;
		if (issues !== undefined) this.issues = issues;
	}
}

/** Name of the document entry inside a bundle. */
export const BUNDLE_DOCUMENT_ENTRY = 'document.json' as const;

const ASSET_SRC_PREFIX = 'asset:';
const ASSET_ENTRY = /^assets\/[^/]+$/u;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;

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
 * containing `..`, `\`, `//`, a NUL or other control character, a leading
 * `./`, or a `.` segment.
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
 * the form `assets/<name>` (no subdirectories, no `..`, no backslashes, no
 * control characters, at most `BUNDLE_LIMITS.maxPathLength` long), so https,
 * blob and data URLs all yield `null`.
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
				message: `asset src ${JSON.stringify(asset.src)} is not a bundle-local "asset:assets/<name>" path`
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
 * assets. The document is not validated or mutated.
 */
export function assertSelfContained(doc: CFDocument): void {
	const issues = selfContainedIssues(doc);
	if (issues.length > 0) throw new BundleError('not_self_contained', 'bundle references assets outside itself', issues);
}

/**
 * Pack a document and its assets into a deterministic `.cfz` zip.
 *
 * - The document is validated with `parseDocument` first (`invalid_document`,
 *   also for objects nested deeper than the schema could ever accept).
 * - `loadAsset` is called once per asset, sequentially in sorted asset-id
 *   order, with a copy of the original `AssetRef`. The returned bytes are
 *   copied immediately, so a loader may reuse (pool) one buffer.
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
 *   `BUNDLE_LIMITS`, so every packed bundle can be unpacked with the defaults.
 */
export async function packBundle(
	doc: CFDocument,
	loadAsset: (asset: AssetRef) => Promise<Uint8Array>
): Promise<Uint8Array> {
	const out = clonePlain(parseDocumentSafely(doc, 'document failed validation'));

	const pathByHash = new Map<string, string>();
	const entries = new Map<string, Uint8Array>();
	for (const id of Object.keys(out.assets).sort()) {
		const asset = out.assets[id]!;
		const loaded = await loadAsset({ ...asset });
		if (!(loaded instanceof Uint8Array)) throw new TypeError(`packBundle: loadAsset("${id}") did not return a Uint8Array`);
		// Snapshot now: the hash and the stored entry must describe the same bytes
		// even if the loader reuses its buffer for the next asset.
		const bytes = loaded.slice();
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

	// Re-parse to normalise key order to the schema's field order: added
	// `sha256`/`bytes` keys would otherwise land in input-dependent positions
	// and re-packing an unpacked bundle would not be byte-identical.
	const normalised = parseDocumentSafely(out, 'rewritten document failed validation');
	const documentBytes = strToU8(JSON.stringify(normalised));
	if (entries.size + 1 > BUNDLE_LIMITS.maxEntries) {
		throw new BundleError('too_many_entries', `bundle would have ${entries.size + 1} entries (max ${BUNDLE_LIMITS.maxEntries})`);
	}
	let total = documentBytes.length;
	for (const bytes of entries.values()) total += bytes.length;
	if (total > BUNDLE_LIMITS.maxExpandedBytes) {
		throw new BundleError('too_large', `bundle would hold ${total} bytes (max ${BUNDLE_LIMITS.maxExpandedBytes})`);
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

/** Central-directory facts fflate does not expose to the filter callback. */
interface CentralEntry {
	crc: number;
	/** Declared uncompressed size in bytes. */
	size: number;
	/** 0 = stored, 8 = deflate. */
	method: number;
	compressedSize: number;
	/** Offset of the entry's compressed data in the archive. */
	dataStart: number;
}

/** Compressed bytes fed to the inflater per step; bounds output per step to ~1 MiB. */
const INFLATE_CHUNK = 1024;

/**
 * Inflate one deflated entry incrementally into a buffer of its declared
 * size. Decoding stops (`bad_zip`) as soon as the output would pass the
 * declared size, so the CPU and memory spent are bounded by the declared size
 * (already checked against `maxExpandedBytes`) plus one chunk's expansion,
 * never by what the stream would really expand to. A truncated or corrupt
 * stream, or one that ends short of the declared size, is also `bad_zip`.
 */
function inflateEntry(archive: Uint8Array, entry: CentralEntry, name: string): Uint8Array {
	const out = new Uint8Array(entry.size);
	let written = 0;
	const inflater = new Inflate((chunk: Uint8Array) => {
		if (written + chunk.length > entry.size) {
			throw badZip(`entry ${JSON.stringify(name)} expands past its declared size of ${entry.size} bytes`);
		}
		out.set(chunk, written);
		written += chunk.length;
	});
	const end = entry.dataStart + entry.compressedSize;
	try {
		let offset = entry.dataStart;
		do {
			const next = Math.min(offset + INFLATE_CHUNK, end);
			inflater.push(archive.subarray(offset, next), next === end);
			offset = next;
		} while (offset < end);
	} catch (error) {
		if (error instanceof BundleError) throw error;
		throw badZip(`entry ${JSON.stringify(name)} is not a valid deflate stream: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (written !== entry.size) throw badZip(`entry ${JSON.stringify(name)} does not match its header (size or CRC-32)`);
	return out;
}

const u16 = (bytes: Uint8Array, offset: number): number => bytes[offset]! | (bytes[offset + 1]! << 8);
const u32 = (bytes: Uint8Array, offset: number): number =>
	(bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24)) >>> 0;

const badZip = (message: string): BundleError => new BundleError('bad_zip', message);

/**
 * Walk the central directory without inflating anything. Rejects
 * multi-disk, zip64, encrypted and non-stored/deflated entries, entries whose
 * headers or data lie outside the archive, and stored entries whose sizes
 * disagree. Uses the same end-of-central-directory search as fflate, so both
 * read the same directory.
 */
function scanCentralDirectory(bytes: Uint8Array, limits: BundleLimits): CentralEntry[] {
	const length = bytes.length;
	if (length < 22) throw badZip('not a zip archive (too short)');
	let eocd = -1;
	for (let offset = length - 22; offset >= 0 && length - offset <= 65557; offset--) {
		if (u32(bytes, offset) === 0x06054b50) {
			eocd = offset;
			break;
		}
	}
	if (eocd < 0) throw badZip('not a zip archive (no end of central directory)');
	if (eocd >= 20 && u32(bytes, eocd - 20) === 0x07064b50) throw badZip('zip64 archives are not supported');
	const diskEntries = u16(bytes, eocd + 8);
	const count = u16(bytes, eocd + 10);
	const directorySize = u32(bytes, eocd + 12);
	const directoryOffset = u32(bytes, eocd + 16);
	if (u16(bytes, eocd + 4) !== 0 || u16(bytes, eocd + 6) !== 0 || diskEntries !== count) {
		throw badZip('multi-disk archives are not supported');
	}
	if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
		throw badZip('zip64 archives are not supported');
	}
	if (count > limits.maxEntries) {
		throw new BundleError('too_many_entries', `archive has ${count} entries (max ${limits.maxEntries})`);
	}
	if (directoryOffset + directorySize > eocd) throw badZip('central directory lies outside the archive');

	const entries: CentralEntry[] = [];
	let offset = directoryOffset;
	for (let index = 0; index < count; index++) {
		if (offset + 46 > eocd || u32(bytes, offset) !== 0x02014b50) throw badZip(`corrupt central directory at entry ${index}`);
		const flags = u16(bytes, offset + 8);
		const method = u16(bytes, offset + 10);
		const crc = u32(bytes, offset + 16);
		const compressedSize = u32(bytes, offset + 20);
		const size = u32(bytes, offset + 24);
		const nameLength = u16(bytes, offset + 28);
		const extraLength = u16(bytes, offset + 30);
		const commentLength = u16(bytes, offset + 32);
		const localOffset = u32(bytes, offset + 42);
		if ((flags & 0x0041) !== 0) throw badZip(`entry ${index} is encrypted`);
		if (method !== 0 && method !== 8) throw badZip(`entry ${index} uses unsupported compression method ${method}`);
		if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
			throw badZip('zip64 archives are not supported');
		}
		if (method === 0 && compressedSize !== size) throw badZip(`stored entry ${index} has inconsistent sizes`);
		if (localOffset + 30 > length || u32(bytes, localOffset) !== 0x04034b50) {
			throw badZip(`entry ${index} has no local header`);
		}
		const dataStart = localOffset + 30 + u16(bytes, localOffset + 26) + u16(bytes, localOffset + 28);
		if (dataStart + compressedSize > length) throw badZip(`entry ${index} data lies outside the archive`);
		entries.push({ crc, size, method, compressedSize, dataStart });
		offset += 46 + nameLength + extraLength + commentLength;
	}
	if (offset > eocd) throw badZip('central directory overruns the archive');
	return entries;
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

function resolveLimits(limits: Partial<BundleLimits> | undefined): BundleLimits {
	const resolved: BundleLimits = {
		maxEntries: limits?.maxEntries ?? BUNDLE_LIMITS.maxEntries,
		maxExpandedBytes: limits?.maxExpandedBytes ?? BUNDLE_LIMITS.maxExpandedBytes,
		maxPathLength: limits?.maxPathLength ?? BUNDLE_LIMITS.maxPathLength
	};
	for (const [key, value] of Object.entries(resolved)) {
		if (!Number.isInteger(value) || value < 0) throw new RangeError(`unpackBundle: limits.${key} must be a non-negative integer`);
	}
	return resolved;
}

/**
 * Unpack and fully validate an untrusted `.cfz` bundle.
 *
 * Checks, in order (the first failure throws a `BundleError`):
 * 1. The central directory is read without inflating: not a zip, multi-disk,
 *    zip64, encrypted or unknown compression → `bad_zip`; more than
 *    `maxEntries` entries → `too_many_entries`.
 * 2. Per entry, in directory order, before inflating: count again
 *    (`too_many_entries`); unsafe names (absolute, `..`, `\`, NUL/control
 *    characters, `//`, leading `./`, `.` segments, longer than
 *    `maxPathLength`) or duplicates, compared case-insensitively so they
 *    cannot collide on case-insensitive file systems → `bad_path`; directory
 *    entries (ending in `/`) are skipped; anything but `document.json` and
 *    `assets/<name>` → `unexpected_entry`; running sum of declared sizes above
 *    `maxExpandedBytes` → `too_large`. Memory is therefore bounded by the
 *    declared sizes, never by what a deflate stream would expand to.
 * 3. Stored entries are sliced out; deflated entries are inflated in 1 KiB
 *    input chunks and abandoned as soon as the output passes the declared
 *    size, so CPU and memory stay bounded by the declared sizes even when a
 *    header lies. Output longer or shorter than declared, a corrupt stream
 *    or a CRC-32 differing from the header → `bad_zip`; actual total above
 *    `maxExpandedBytes` → `too_large`.
 * 4. `document.json` missing → `missing_document`; not JSON, nested deeper
 *    than any valid document, or failing `parseDocument` → `invalid_document`
 *    (with `issues`).
 * 5. `selfContainedIssues` not empty → `not_self_contained` (with `issues`).
 * 6. An asset file absent → `missing_asset`; an asset `sha256` differing from
 *    the file hash → `hash_mismatch` (both with `issues`, sorted by asset id).
 *
 * Any other fflate failure is reported as `bad_zip`. A non-integer or
 * negative limit throws a `RangeError`. The returned `files` map holds every
 * asset entry keyed by its path (`assets/...`), sorted by name, and excludes
 * `document.json`; files not referenced by any asset are kept.
 */
export async function unpackBundle(
	bytes: Uint8Array,
	limits?: Partial<BundleLimits>
): Promise<{ document: CFDocument; files: Map<string, Uint8Array> }> {
	const resolved = resolveLimits(limits);
	const central = scanCentralDirectory(bytes, resolved);

	const expected = new Map<string, CentralEntry>();
	const deflated: string[] = [];
	const seen = new Set<string>();
	let index = 0;
	let declaredTotal = 0;
	const filter = (info: UnzipFileInfo): boolean => {
		const entry = central[index];
		index += 1;
		if (index > resolved.maxEntries) {
			throw new BundleError('too_many_entries', `archive has more than ${resolved.maxEntries} entries`);
		}
		if (entry === undefined) throw badZip('central directory changed while reading');
		const name = info.name;
		const reason = unsafePathReason(name, resolved.maxPathLength);
		if (reason !== null) throw new BundleError('bad_path', `unsafe entry name ${JSON.stringify(name)}: ${reason}`);
		const key = name.toLowerCase();
		if (seen.has(key)) throw new BundleError('bad_path', `duplicate entry name ${JSON.stringify(name)}`);
		seen.add(key);
		if (name.endsWith('/')) return false;
		if (name !== BUNDLE_DOCUMENT_ENTRY && !ASSET_ENTRY.test(name)) {
			throw new BundleError('unexpected_entry', `unexpected entry ${JSON.stringify(name)}`);
		}
		declaredTotal += info.originalSize;
		if (declaredTotal > resolved.maxExpandedBytes) {
			throw new BundleError('too_large', `archive expands to more than ${resolved.maxExpandedBytes} bytes`);
		}
		expected.set(name, entry);
		// Deflated entries are inflated below with an abortable streaming
		// decoder; fflate's own inflate would decode the whole stream however
		// small the declared size.
		if (entry.method === 8) {
			deflated.push(name);
			return false;
		}
		return true;
	};

	let raw: Record<string, Uint8Array>;
	try {
		raw = unzipSync(bytes, { filter });
	} catch (error) {
		if (error instanceof BundleError) throw error;
		throw badZip(`unreadable zip: ${error instanceof Error ? error.message : String(error)}`);
	}
	for (const name of deflated) raw[name] = inflateEntry(bytes, expected.get(name)!, name);

	let actualTotal = 0;
	const files = new Map<string, Uint8Array>();
	let documentBytes: Uint8Array | undefined;
	for (const name of Object.keys(raw).sort()) {
		const data = raw[name]!;
		const entry = expected.get(name);
		if (entry === undefined || data.length !== entry.size || crc32(data) !== entry.crc) {
			throw badZip(`entry ${JSON.stringify(name)} does not match its header (size or CRC-32)`);
		}
		actualTotal += data.length;
		if (name === BUNDLE_DOCUMENT_ENTRY) documentBytes = data;
		else files.set(name, data);
	}
	if (actualTotal > resolved.maxExpandedBytes) {
		throw new BundleError('too_large', `archive expands to more than ${resolved.maxExpandedBytes} bytes`);
	}

	if (documentBytes === undefined) throw new BundleError('missing_document', `bundle has no ${BUNDLE_DOCUMENT_ENTRY}`);
	let json: unknown;
	try {
		json = JSON.parse(strFromU8(documentBytes));
	} catch (error) {
		const message = `${BUNDLE_DOCUMENT_ENTRY} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`;
		throw new BundleError('invalid_document', message, [{ path: '', message }]);
	}
	const document = parseDocumentSafely(json, `${BUNDLE_DOCUMENT_ENTRY} failed validation`);

	assertSelfContained(document);

	const missing: ValidationIssue[] = [];
	const mismatched: ValidationIssue[] = [];
	for (const id of Object.keys(document.assets).sort()) {
		const asset = document.assets[id]!;
		const path = assetPathFromSrc(asset.src)!;
		const file = files.get(path);
		if (file === undefined) {
			missing.push({ path: `assets.${id}.src`, message: `bundle has no file ${JSON.stringify(path)}` });
		} else if (asset.sha256 !== undefined) {
			const actual = await sha256Hex(file);
			if (actual !== asset.sha256) {
				mismatched.push({ path: `assets.${id}.sha256`, message: `expected ${asset.sha256}, file hashes to ${actual}` });
			}
		}
	}
	if (missing.length > 0) throw new BundleError('missing_asset', 'bundle is missing asset files', missing);
	if (mismatched.length > 0) throw new BundleError('hash_mismatch', 'asset files do not match their sha256', mismatched);

	return { document, files };
}
