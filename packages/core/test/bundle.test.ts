import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
	BUNDLE_DOCUMENT_ENTRY,
	BUNDLE_LIMITS,
	BundleError,
	MIME_FALLBACK_EXTENSION,
	assertSelfContained,
	assetPathFromSrc,
	extensionForMime,
	packBundle,
	parseDocument,
	selfContainedIssues,
	sha256Hex,
	unpackBundle,
	type AssetRef,
	type BundleErrorCode,
	type CFDocument,
	type ImageNode
} from '../src/index.js';
import { doc, identity, scene } from './helpers.js';

const SHA_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const SHA_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

function image(id: string, assetId: string): ImageNode {
	return { id, type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, width: 10, height: 10, fit: 'cover' };
}

function asset(id: string, src: string, mime = 'image/png', extra: Partial<AssetRef> = {}): AssetRef {
	return { id, kind: 'image', src, mime, ...extra };
}

/** Document whose assets point at arbitrary srcs, each used by one image node. */
function docWithAssets(assets: AssetRef[]): CFDocument {
	return doc([scene('s1', 1000, assets.map((entry, index) => image(`n${index}`, entry.id)))], {
		assets: Object.fromEntries(assets.map((entry) => [entry.id, entry]))
	});
}

/** A PNG header (signature + IHDR of `width` x `height`) followed by `tag`: enough for every header check, never decoded. */
function fakePng(tag: string, width = 1, height = 1): Uint8Array {
	const head = new Uint8Array(33);
	head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	new DataView(head.buffer).setUint32(16, width);
	new DataView(head.buffer).setUint32(20, height);
	head.set([8, 6, 0, 0, 0], 24);
	const out = new Uint8Array(head.length + tag.length);
	out.set(head);
	out.set(strToU8(tag), head.length);
	return out;
}

/** A JPEG header (SOI, APP0, SOF0 of `width` x `height`) followed by `tag`. */
function fakeJpeg(tag: string, width = 1, height = 1): Uint8Array {
	const head = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0];
	const out = new Uint8Array(head.length + tag.length);
	out.set(head);
	out.set(strToU8(tag), head.length);
	return out;
}

const CONTENT: Record<string, Uint8Array> = {
	'https://cdn.example.com/a.png': fakePng('png-bytes-A'),
	'https://cdn.example.com/b.jpg': fakeJpeg('jpeg-bytes-B'),
	'https://cdn.example.com/a-copy.png': fakePng('png-bytes-A'),
	'https://cdn.example.com/c.obj': strToU8('')
};

async function loadFromContent(entry: AssetRef): Promise<Uint8Array> {
	const bytes = CONTENT[entry.src];
	if (!bytes) throw new Error(`no content for ${entry.src}`);
	return bytes;
}

function sourceDoc(): CFDocument {
	return docWithAssets([
		asset('imgA', 'https://cdn.example.com/a.png'),
		asset('imgB', 'https://cdn.example.com/b.jpg', 'image/jpeg', { bytes: 999, sha256: 'f'.repeat(64) }),
		asset('imgA2', 'https://cdn.example.com/a-copy.png'),
		{ id: 'blob', kind: 'model3d', src: 'https://cdn.example.com/c.obj', mime: 'model/obj' }
	]);
}

/** Zip with stored entries, in the given key order. */
function zipOf(entries: Record<string, Uint8Array | string>, level: 0 | 9 = 0): Uint8Array {
	const zippable: Zippable = {};
	for (const [name, data] of Object.entries(entries)) {
		zippable[name] = [typeof data === 'string' ? strToU8(data) : data, { level, mtime: new Date(2026, 0, 1) }];
	}
	return zipSync(zippable);
}

const u16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number): number => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
function setU16(b: Uint8Array, o: number, v: number): void {
	b[o] = v & 0xff;
	b[o + 1] = (v >>> 8) & 0xff;
}
function setU32(b: Uint8Array, o: number, v: number): void {
	setU16(b, o, v & 0xffff);
	setU16(b, o + 2, (v >>> 16) & 0xffff);
}

/** Offsets of every central directory header, read from the end record. */
function centralOffsets(zip: Uint8Array): number[] {
	const eocd = zip.length - 22;
	expect(u32(zip, eocd)).toBe(0x06054b50);
	const offsets: number[] = [];
	let offset = u32(zip, eocd + 16);
	for (let index = 0; index < u16(zip, eocd + 10); index++) {
		offsets.push(offset);
		offset += 46 + u16(zip, offset + 28) + u16(zip, offset + 30) + u16(zip, offset + 32);
	}
	return offsets;
}

/** Patch a field of entry `index` in both its central record and its local header (they must agree). */
function setEntryField(zip: Uint8Array, index: number, field: 'crc' | 'size' | 'compressedSize', value: number): void {
	const central = centralOffsets(zip)[index]!;
	const local = u32(zip, central + 42);
	const at = { crc: [16, 14], compressedSize: [20, 18], size: [24, 22] }[field];
	setU32(zip, central + at[0]!, value);
	setU32(zip, local + at[1]!, value);
}

/** Same-length byte replacement everywhere (local and central names). */
function replaceBytes(zip: Uint8Array, from: string, to: string): Uint8Array {
	const a = strToU8(from);
	const b = strToU8(to);
	expect(a.length).toBe(b.length);
	const out = zip.slice();
	for (let i = 0; i + a.length <= out.length; i++) {
		if (a.every((byte, k) => out[i + k] === byte)) out.set(b, i);
	}
	return out;
}

async function rejection(promise: Promise<unknown>): Promise<BundleError> {
	try {
		await promise;
	} catch (error) {
		expect(error).toBeInstanceOf(BundleError);
		return error as BundleError;
	}
	throw new Error('expected a BundleError');
}

async function codeOf(bytes: Uint8Array, limits?: Parameters<typeof unpackBundle>[1]): Promise<BundleErrorCode> {
	return (await rejection(unpackBundle(bytes, limits))).code;
}

/** A valid hand-built bundle: one asset file named by its hash, document referencing it. */
const PNG = fakePng('tiny-png');
const PNG_PATH = `assets/${await sha256Hex(PNG)}.png`;
const PNG2 = fakePng('tiny-pnG');
const PNG2_PATH = `assets/${await sha256Hex(PNG2)}.png`;
/** A well-formed asset name whose content never hashes to it (tests that fail before hashing). */
const ZERO_PATH = `assets/${'0'.repeat(64)}.bin`;
function validDocJson(extra: Partial<AssetRef> = {}, src = `asset:${PNG_PATH}`): string {
	return JSON.stringify(docWithAssets([asset('img', src, 'image/png', extra)]));
}

describe('extensionForMime', () => {
	it('maps every supported type', () => {
		const table: [string, string][] = [
			['image/png', 'png'],
			['image/jpeg', 'jpg'],
			['image/webp', 'webp'],
			['image/gif', 'gif'],
			['image/svg+xml', 'svg'],
			['video/mp4', 'mp4'],
			['video/webm', 'webm'],
			['audio/mpeg', 'mp3'],
			['audio/mp4', 'm4a'],
			['audio/wav', 'wav'],
			['audio/ogg', 'ogg'],
			['audio/webm', 'weba'],
			['model/gltf-binary', 'glb'],
			['model/gltf+json', 'gltf'],
			['model/obj', 'obj'],
			['font/ttf', 'ttf'],
			['font/otf', 'otf'],
			['font/woff', 'woff'],
			['font/woff2', 'woff2']
		];
		expect(table.map(([mime]) => extensionForMime(mime))).toEqual(table.map(([, ext]) => ext));
	});

	it('ignores case, whitespace and parameters', () => {
		expect(extensionForMime(' Image/PNG ; charset=binary')).toBe('png');
		expect(extensionForMime('VIDEO/MP4')).toBe('mp4');
	});

	it('falls back to bin for unknown, empty and near-miss types', () => {
		expect(MIME_FALLBACK_EXTENSION).toBe('bin');
		expect(extensionForMime('text/plain')).toBe('bin');
		expect(extensionForMime('')).toBe('bin');
		expect(extensionForMime('image/jpg')).toBe('bin');
		expect(extensionForMime('image/png+evil')).toBe('bin');
		expect(extensionForMime('constructor')).toBe('bin');
	});
});

describe('sha256Hex', () => {
	it('hashes known vectors', async () => {
		expect(await sha256Hex(new Uint8Array(0))).toBe(SHA_EMPTY);
		expect(await sha256Hex(strToU8('abc'))).toBe(SHA_ABC);
	});

	it('hashes only the view, not the whole underlying buffer', async () => {
		const buffer = strToU8('xxabcxx');
		expect(await sha256Hex(buffer.subarray(2, 5))).toBe(SHA_ABC);
	});
});

describe('assetPathFromSrc', () => {
	it('returns the bundle path for asset: srcs under assets/', () => {
		expect(assetPathFromSrc('asset:assets/x.png')).toBe('assets/x.png');
		expect(assetPathFromSrc(`asset:assets/${SHA_ABC}.bin`)).toBe(`assets/${SHA_ABC}.bin`);
	});

	it('returns null for anything else', () => {
		const rejected = [
			'https://cdn.example.com/x.png',
			'data:image/png;base64,AAAA',
			'blob:https://app/1234',
			'assets/x.png',
			'asset:',
			'asset:assets/',
			'asset:x.png',
			'asset:document.json',
			'asset:assets/sub/x.png',
			'asset:../assets/x.png',
			'asset:assets/../x.png',
			'asset:assets/..x',
			'asset:/assets/x.png',
			'asset:assets\\x.png',
			'asset:assets/x\u0000.png',
			'asset:assets//x.png',
			'asset:./assets/x.png',
			'asset:assets/.',
			'ASSET:assets/x.png',
			`asset:assets/${'a'.repeat(BUNDLE_LIMITS.maxPathLength)}`
		];
		expect(rejected.map((src) => assetPathFromSrc(src))).toEqual(rejected.map(() => null));
	});

	it('accepts a path of exactly maxPathLength', () => {
		const name = 'a'.repeat(BUNDLE_LIMITS.maxPathLength - 'assets/'.length);
		expect(assetPathFromSrc(`asset:assets/${name}`)).toBe(`assets/${name}`);
	});
});

describe('selfContainedIssues', () => {
	it('is empty for a self-contained document and for one without assets', () => {
		expect(selfContainedIssues(docWithAssets([asset('a', 'asset:assets/a.png')]))).toEqual([]);
		expect(selfContainedIssues(doc([scene('s1', 1000)]))).toEqual([]);
	});

	it('reports one issue per non-local asset, sorted by id', () => {
		const input = docWithAssets([
			asset('z', 'https://cdn.example.com/z.png'),
			asset('ok', 'asset:assets/ok.png'),
			asset('a', 'asset:assets/sub/a.png')
		]);
		expect(selfContainedIssues(input)).toEqual([
			{ path: 'assets.a.src', message: 'asset src "asset:assets/sub/a.png" is not a bundle-local "asset:assets/<name>" path' },
			{ path: 'assets.z.src', message: 'asset src "https://cdn.example.com/z.png" is not a bundle-local "asset:assets/<name>" path' }
		]);
	});
});

describe('packBundle / unpackBundle round trip', () => {
	it('rewrites srcs, dedupes identical bytes and unpacks to the rewritten document', async () => {
		const input = sourceDoc();
		const before = structuredClone(input);
		const bytes = await packBundle(input, loadFromContent);
		expect(input).toEqual(before);

		const shaA = await sha256Hex(fakePng('png-bytes-A'));
		const shaB = await sha256Hex(fakeJpeg('jpeg-bytes-B'));
		const expected = structuredClone(input);
		expected.assets.imgA = { ...expected.assets.imgA!, src: `asset:assets/${shaA}.png`, sha256: shaA, bytes: 44 };
		expected.assets.imgA2 = { ...expected.assets.imgA2!, src: `asset:assets/${shaA}.png`, sha256: shaA, bytes: 44 };
		expected.assets.imgB = { ...expected.assets.imgB!, src: `asset:assets/${shaB}.jpg`, sha256: shaB, bytes: 33 };
		expected.assets.blob = { ...expected.assets.blob!, src: `asset:assets/${SHA_EMPTY}.obj`, sha256: SHA_EMPTY, bytes: 0 };

		const { document, files } = await unpackBundle(bytes);
		expect(document).toEqual(expected);
		expect([...files.keys()]).toEqual([`assets/${shaA}.png`, `assets/${shaB}.jpg`, `assets/${SHA_EMPTY}.obj`].sort());
		expect(files.get(`assets/${shaA}.png`)).toEqual(fakePng('png-bytes-A'));
		expect(files.get(`assets/${shaB}.jpg`)).toEqual(fakeJpeg('jpeg-bytes-B'));
		expect(files.get(`assets/${SHA_EMPTY}.obj`)).toEqual(new Uint8Array(0));
		expect(parseDocument(document).ok).toBe(true);
		expect(selfContainedIssues(document)).toEqual([]);
	});

	it('produces byte-identical output for the same input', async () => {
		const first = await packBundle(sourceDoc(), loadFromContent);
		const second = await packBundle(sourceDoc(), loadFromContent);
		expect(second).toEqual(first);
	});

	it('writes stored entries, document.json first then assets sorted, with the fixed timestamp', async () => {
		const bytes = await packBundle(sourceDoc(), loadFromContent);
		const names = Object.keys(unzipSync(bytes));
		expect(names[0]).toBe(BUNDLE_DOCUMENT_ENTRY);
		expect(names.slice(1)).toEqual([...names.slice(1)].sort());
		expect(names.length).toBe(4);
		for (const offset of centralOffsets(bytes)) {
			expect(u16(bytes, offset + 10)).toBe(0); // method: stored
			expect(u16(bytes, offset + 12)).toBe(0); // DOS time 00:00:00
			expect(u16(bytes, offset + 14)).toBe(((2026 - 1980) << 9) | (1 << 5) | 1); // DOS date 2026-01-01
		}
	});

	it('stores document.json as JSON.stringify of the rewritten document', async () => {
		const bytes = await packBundle(sourceDoc(), loadFromContent);
		const { document } = await unpackBundle(bytes);
		expect(unzipSync(bytes)[BUNDLE_DOCUMENT_ENTRY]).toEqual(strToU8(JSON.stringify(document)));
	});

	it('calls loadAsset once per asset in sorted id order with copies', async () => {
		const seen: string[] = [];
		const input = sourceDoc();
		await packBundle(input, async (entry) => {
			seen.push(entry.id);
			entry.src = 'mutated';
			return loadFromContent({ ...entry, src: input.assets[entry.id]!.src });
		});
		expect(seen).toEqual(['blob', 'imgA', 'imgA2', 'imgB']);
		expect(input.assets.imgA!.src).toBe('https://cdn.example.com/a.png');
	});

	it('packs a document without assets to a bundle holding only document.json', async () => {
		const input = doc([scene('s1', 1000)]);
		const bytes = await packBundle(input, loadFromContent);
		expect(Object.keys(unzipSync(bytes))).toEqual([BUNDLE_DOCUMENT_ENTRY]);
		const { document, files } = await unpackBundle(bytes);
		expect(document).toEqual(input);
		expect(files.size).toBe(0);
	});

	it('re-packs an unpacked bundle to identical bytes', async () => {
		const first = await packBundle(sourceDoc(), loadFromContent);
		const { document, files } = await unpackBundle(first);
		const second = await packBundle(document, async (entry) => files.get(assetPathFromSrc(entry.src)!)!);
		expect(second).toEqual(first);
	});

	it('rejects an invalid document with invalid_document and its issues', async () => {
		const input = { ...doc([scene('s1', 1000)]), width: -1 } as CFDocument;
		const error = await rejection(packBundle(input, loadFromContent));
		expect(error.code).toBe('invalid_document');
		const parsed = parseDocument(input);
		expect(parsed.ok).toBe(false);
		expect(error.issues).toEqual(parsed.ok ? [] : parsed.issues);
	});

	it('refuses to pack more entries than an unpacker accepts', async () => {
		const assets = Array.from({ length: BUNDLE_LIMITS.maxEntries }, (_, index) => asset(`a${index}`, `https://x/${index}`));
		const input = doc([scene('s1', 1000)], { assets: Object.fromEntries(assets.map((entry) => [entry.id, entry])) });
		const error = await rejection(packBundle(input, async (entry) => fakePng(entry.src)));
		expect(error.code).toBe('too_many_entries');
		expect(error.limit).toBe('maxEntries');
	});

	it('propagates loader failures unchanged', async () => {
		await expect(packBundle(sourceDoc(), async () => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
	});

	it('rejects a loader that does not return bytes', async () => {
		await expect(packBundle(sourceDoc(), async () => 'nope' as unknown as Uint8Array)).rejects.toThrow(TypeError);
	});
});

describe('unpackBundle accepts', () => {
	it('a hand-built bundle with an assets/ directory entry', async () => {
		const bytes = zipOf({ 'assets/': new Uint8Array(0), [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG });
		const { document, files } = await unpackBundle(bytes);
		expect(document.assets.img!.src).toBe(`asset:${PNG_PATH}`);
		expect([...files.keys()]).toEqual([PNG_PATH]);
		expect(files.get(PNG_PATH)).toEqual(PNG);
	});

	it('deflated entries and a matching sha256', async () => {
		const sha = await sha256Hex(PNG);
		const bytes = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson({ sha256: sha }), [PNG_PATH]: PNG }, 9);
		const { document } = await unpackBundle(bytes);
		expect(document.assets.img!.sha256).toBe(sha);
	});

	it('exactly maxEntries entries and exactly maxExpandedBytes bytes', async () => {
		const json = validDocJson();
		const bytes = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: json, [PNG_PATH]: PNG });
		const total = strToU8(json).length + PNG.length;
		const { files } = await unpackBundle(bytes, { maxEntries: 2, maxExpandedBytes: total });
		expect(files.size).toBe(1);
	});
});

describe('unpackBundle rejects', () => {
	it('bad_zip: garbage, empty and truncated input', async () => {
		expect(await codeOf(new Uint8Array(0))).toBe('bad_zip');
		expect(await codeOf(strToU8('definitely not a zip archive, just text'))).toBe('bad_zip');
		const good = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG });
		expect(await codeOf(good.subarray(0, good.length - 30))).toBe('bad_zip');
		expect(await codeOf(good.subarray(40))).toBe('bad_zip');
	});

	it('bad_zip: encrypted entries', async () => {
		const zip = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG });
		const offset = centralOffsets(zip)[1]!;
		setU16(zip, offset + 8, u16(zip, offset + 8) | 1);
		const error = await rejection(unpackBundle(zip));
		expect(error.code).toBe('bad_zip');
		expect(error.message).toBe('entry 1 is encrypted');
	});

	it('bad_zip: zip64 size markers', async () => {
		const zip = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson() });
		const offset = centralOffsets(zip)[0]!;
		setU32(zip, offset + 20, 0xffffffff);
		setU32(zip, offset + 24, 0xffffffff);
		const error = await rejection(unpackBundle(zip));
		expect(error.code).toBe('bad_zip');
		expect(error.message).toBe('zip64 archives are not supported');
	});

	it('bad_zip: unsupported compression method', async () => {
		const zip = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson() });
		setU16(zip, centralOffsets(zip)[0]! + 10, 12);
		expect(await codeOf(zip)).toBe('bad_zip');
	});

	it('bad_zip: content that does not match the CRC-32', async () => {
		const zip = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG });
		const tampered = replaceBytes(zip, 'tiny-png', 'evil-png');
		const error = await rejection(unpackBundle(tampered));
		expect(error.code).toBe('bad_zip');
		expect(error.message).toBe(`entry "${PNG_PATH}" does not match its header (size or CRC-32)`);
	});

	it('bad_zip: a deflate stream that expands past its declared size (truncated, CRC fails)', async () => {
		const zip = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [ZERO_PATH]: new Uint8Array(1 << 20) }, 9);
		setEntryField(zip, 1, 'size', 16); // claims 16 bytes, really 1 MiB
		const error = await rejection(unpackBundle(zip, { maxExpandedBytes: 64 * 1024 }));
		expect([error.code, error.message]).toEqual(['bad_zip', `entry "${ZERO_PATH}" expands past its declared size of 16 bytes`]);
	});

	it('too_many_entries: 2001 entries with the default limits', async () => {
		const entries: Record<string, string> = { [BUNDLE_DOCUMENT_ENTRY]: validDocJson() };
		for (let index = 0; index < 2000; index++) entries[`assets/f${index}.bin`] = '';
		const error = await rejection(unpackBundle(zipOf(entries)));
		expect(error.code).toBe('too_many_entries');
		expect(error.message).toBe('archive has 2001 entries (max 2000)');
	});

	it('too_many_entries: a small maxEntries override, directories included', async () => {
		const bytes = zipOf({ 'assets/': new Uint8Array(0), [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG });
		expect(await codeOf(bytes, { maxEntries: 2 })).toBe('too_many_entries');
	});

	it('too_large: declared sizes above the limit', async () => {
		const bytes = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), 'assets/a.png': new Uint8Array(1000) });
		const error = await rejection(unpackBundle(bytes, { maxExpandedBytes: 500 }));
		expect(error.code).toBe('too_large');
		expect(error.message).toBe('archive expands to more than 500 bytes');
	});

	it('too_large: zip bomb, a tiny deflated entry expanding far beyond the limit', async () => {
		const zip = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [ZERO_PATH]: new Uint8Array(8 << 20) }, 9);
		expect(zip.length).toBeLessThan(64 * 1024);
		expect(await codeOf(zip, { maxExpandedBytes: 1 << 20 })).toBe('too_large');
	});

	it('too_large: a ~4 GiB declared size is rejected before any allocation', async () => {
		const zip = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [ZERO_PATH]: new Uint8Array(4096) }, 9);
		setEntryField(zip, 1, 'size', 0xfffffff0);
		expect(await codeOf(zip)).toBe('too_large');
	});

	it('bad_path: traversal, absolute, backslash, NUL, "//", "./", drive letters and "." segments', async () => {
		const names = [
			'../evil',
			'assets/../document.json',
			'/abs',
			'/document.json',
			'a\\b',
			'assets\\a.png',
			'assets/a\u0000.png',
			'assets//a.png',
			'./document.json',
			'C:/evil',
			'assets/./a.png',
			'assets/a\n.png'
		];
		const codes = await Promise.all(names.map((name) => codeOf(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [name]: PNG }))));
		expect(codes).toEqual(names.map(() => 'bad_path'));
	});

	it('bad_path: names longer than maxPathLength', async () => {
		const long = `assets/${'a'.repeat(600)}`;
		expect(await codeOf(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [long]: PNG }))).toBe('bad_path');
		expect(await codeOf(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG }), { maxPathLength: 8 })).toBe('bad_path');
	});

	it('bad_path: duplicate names, exact and case-insensitive', async () => {
		const zip = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG, [PNG2_PATH]: PNG });
		const duplicated = replaceBytes(zip, PNG2_PATH, PNG_PATH);
		const error = await rejection(unpackBundle(duplicated));
		expect(error.code).toBe('bad_path');
		expect(error.message).toBe(`duplicate entry name "${PNG_PATH}"`);
		const cased = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG, [PNG_PATH.toUpperCase()]: PNG });
		expect(await codeOf(cased)).toBe('bad_path');
	});

	it('unexpected_entry: subdirectories, other top-level files and wrong case', async () => {
		const names = ['assets/sub/x', 'evil.sh', 'assets', 'other/a.png', 'assets/sub/y.png'];
		const codes = await Promise.all(names.map((name) => codeOf(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [name]: PNG }))));
		expect(codes).toEqual(names.map(() => 'unexpected_entry'));
		expect(await codeOf(zipOf({ 'Document.json': validDocJson(), [PNG_PATH]: PNG }))).toBe('unexpected_entry');
	});

	it('missing_document: no document.json, or an empty archive', async () => {
		expect(await codeOf(zipOf({ [PNG_PATH]: PNG }))).toBe('missing_document');
		expect(await codeOf(zipSync({}))).toBe('missing_document');
	});

	it('invalid_document: not JSON', async () => {
		const error = await rejection(unpackBundle(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: '{not json' })));
		expect(error.code).toBe('invalid_document');
		expect(error.issues?.length).toBe(1);
		expect(error.issues?.[0]?.path).toBe('');
	});

	it('invalid_document: JSON that fails parseDocument, with its issues', async () => {
		const raw = { ...JSON.parse(validDocJson()), fps: 7 };
		const error = await rejection(unpackBundle(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: JSON.stringify(raw), [PNG_PATH]: PNG })));
		expect(error.code).toBe('invalid_document');
		const parsed = parseDocument(raw);
		expect(error.issues).toEqual(parsed.ok ? [] : parsed.issues);
		expect(error.issues?.[0]?.path).toBe('fps');
	});

	it('not_self_contained: a remote https asset src', async () => {
		const json = validDocJson({}, 'https://cdn.example.com/a.png');
		const error = await rejection(unpackBundle(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: json, [PNG_PATH]: PNG })));
		expect(error.code).toBe('not_self_contained');
		expect(error.issues).toEqual([
			{ path: 'assets.img.src', message: 'asset src "https://cdn.example.com/a.png" is not a bundle-local "asset:assets/<name>" path' }
		]);
	});

	it('missing_asset: the referenced file is absent', async () => {
		const error = await rejection(unpackBundle(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG2_PATH]: PNG2 })));
		expect(error.code).toBe('missing_asset');
		expect(error.issues).toEqual([{ path: 'assets.img.src', message: `bundle has no file "${PNG_PATH}"` }]);
	});

	it('hash_mismatch: a wrong sha256', async () => {
		const wrong = '0'.repeat(64);
		const error = await rejection(unpackBundle(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson({ sha256: wrong }), [PNG_PATH]: PNG })));
		expect(error.code).toBe('hash_mismatch');
		expect(error.issues).toEqual([
			{ path: 'assets.img.sha256', message: `expected ${wrong}, file hashes to ${await sha256Hex(PNG)}` }
		]);
	});

	it('invalid limits with a RangeError', async () => {
		const bytes = zipOf({ [BUNDLE_DOCUMENT_ENTRY]: validDocJson(), [PNG_PATH]: PNG });
		await expect(unpackBundle(bytes, { maxEntries: -1 })).rejects.toThrow(RangeError);
		await expect(unpackBundle(bytes, { maxExpandedBytes: Number.NaN })).rejects.toThrow(RangeError);
	});
});

describe('review regressions', () => {
	/** Zip whose entry 1 deflates `inflated` zero bytes but whose central header claims `claimed` zero bytes. */
	function lyingDeflateZip(withDocument: boolean, inflated: number, claimed: number): Uint8Array {
		const entries: Record<string, Uint8Array | string> = withDocument ? { [BUNDLE_DOCUMENT_ENTRY]: validDocJson() } : {};
		entries[ZERO_PATH] = new Uint8Array(inflated);
		const zip = zipOf(entries, 9);
		const honest = zipOf({ [ZERO_PATH]: new Uint8Array(claimed) });
		const last = centralOffsets(zip).length - 1;
		setEntryField(zip, last, 'crc', u32(honest, centralOffsets(honest)[0]! + 16)); // CRC-32 of `claimed` zeros
		setEntryField(zip, last, 'size', claimed);
		return zip;
	}

	it('lying-header bomb: decoding stops at the declared size instead of running the whole stream', async () => {
		const zip = lyingDeflateZip(true, 64 << 20, 16);
		expect(zip.length).toBeLessThan(128 * 1024);
		const started = process.hrtime.bigint();
		const error = await rejection(unpackBundle(zip, { maxExpandedBytes: 1024 }));
		const ms = Number(process.hrtime.bigint() - started) / 1e6;
		expect(error.code).toBe('bad_zip');
		expect(error.message).toBe(`entry "${ZERO_PATH}" expands past its declared size of 16 bytes`);
		expect(ms).toBeLessThan(150);
		// Building the 64 MiB fixture (deflate in the test) takes most of the time, about 5 s on a loaded
		// CI runner; the decode itself is bounded by the 150 ms check above.
	}, 30_000);

	it('lying-header bomb: a stream whose first declared bytes match the CRC is still rejected as bad_zip', async () => {
		const zip = lyingDeflateZip(false, 16 << 20, 16);
		const error = await rejection(unpackBundle(zip));
		expect(error.code).toBe('bad_zip');
		expect(error.message).toBe(`entry "${ZERO_PATH}" expands past its declared size of 16 bytes`);
	});

	it('deflated entries: a stream shorter than declared or corrupt is bad_zip', async () => {
		const short = zipOf({ [ZERO_PATH]: new Uint8Array(100) }, 9);
		setU32(short, centralOffsets(short)[0]! + 24, 200);
		setU32(short, 22, 200); // the local header agrees with the lie
		expect((await rejection(unpackBundle(short))).message).toBe(`entry "${ZERO_PATH}" does not match its header (size or CRC-32)`);
		const corrupt = zipOf({ [ZERO_PATH]: new Uint8Array(100) }, 9);
		const dataStart = 30 + u16(corrupt, 26) + u16(corrupt, 28);
		corrupt[dataStart] = 0xff; // BTYPE 11: reserved, invalid
		const error = await rejection(unpackBundle(corrupt));
		expect(error.code).toBe('bad_zip');
		expect(error.message.startsWith(`entry "${ZERO_PATH}" is not a valid deflate stream: `)).toBe(true);
	});

	it('deflated entries larger than one inflate chunk round-trip exactly', async () => {
		const content = new Uint8Array(300_000).map((_, index) => (index * 7919) % 251);
		content.set(PNG.subarray(0, 33));
		const path = `assets/${await sha256Hex(content)}.png`;
		const json = validDocJson({ sha256: await sha256Hex(content) }, `asset:${path}`);
		const { files } = await unpackBundle(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: json, [path]: content }, 9));
		expect(files.get(path)).toEqual(content);
	}, 20_000);

	function deepGroupsJson(depth: number): string {
		const node = (id: number, inner: string): string =>
			`{"id":"g${id}","type":"group","visible":true,"locked":false,"transform":${JSON.stringify(identity)},"opacity":1,"children":[${inner}]}`;
		let tree = '';
		for (let level = depth - 1; level >= 0; level--) tree = node(level, tree);
		const base = JSON.parse(JSON.stringify(doc([scene('s1', 1000)]))) as CFDocument;
		return JSON.stringify(base).replace('"children":[]', `"children":[${tree}]`);
	}

	it('deeply nested document.json is rejected as invalid_document, not a RangeError', async () => {
		const json = deepGroupsJson(20_000);
		expect(json.length).toBeGreaterThan(3_000_000);
		const error = await rejection(unpackBundle(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: json })));
		expect(error.code).toBe('invalid_document');
		expect(error.message).toBe('document.json failed validation: document nests deeper than 96 levels');
		expect(error.issues).toEqual([{ path: '', message: 'document nests deeper than 96 levels' }]);
	});

	it('the depth guard still lets the schema report MAX_NODE_DEPTH violations itself', async () => {
		const allowed = JSON.parse(deepGroupsJson(16)) as CFDocument;
		expect(parseDocument(allowed).ok).toBe(true);
		const { document } = await unpackBundle(await packBundle(allowed, loadFromContent));
		expect(document).toEqual(allowed);
		const error = await rejection(unpackBundle(zipOf({ [BUNDLE_DOCUMENT_ENTRY]: deepGroupsJson(17) })));
		expect(error.code).toBe('invalid_document');
		expect(error.issues?.some((issue) => issue.message === 'node tree is too deep')).toBe(true);
	});

	it('packBundle rejects deeply nested and cyclic input as invalid_document', async () => {
		const deep = JSON.parse(deepGroupsJson(20_000)) as CFDocument;
		const deepError = await rejection(packBundle(deep, loadFromContent));
		expect([deepError.code, deepError.message]).toEqual(['invalid_document', 'document failed validation: document nests deeper than 96 levels']);
		const cyclic = doc([scene('s1', 1000)]) as CFDocument & { self?: unknown };
		cyclic.self = cyclic;
		expect((await rejection(packBundle(cyclic, loadFromContent))).code).toBe('invalid_document');
	});

	it('packBundle with a pooled (reused) loadAsset buffer round-trips', async () => {
		const input = docWithAssets([asset('a', 'https://x/a'), asset('b', 'https://x/b')]);
		const pool = fakePng('x');
		const zip = await packBundle(input, async (entry) => {
			pool[pool.length - 1] = entry.id === 'a' ? 1 : 2;
			return pool;
		});
		const { document, files } = await unpackBundle(zip);
		expect(files.get(assetPathFromSrc(document.assets.a!.src)!)!.at(-1)).toBe(1);
		expect(files.get(assetPathFromSrc(document.assets.b!.src)!)!.at(-1)).toBe(2);
	});
});

describe('BundleError', () => {
	it('carries code, name, message and optional issues', () => {
		const plain = new BundleError('bad_zip', 'boom');
		expect([plain.name, plain.code, plain.message, plain.issues, 'issues' in plain]).toEqual(['BundleError', 'bad_zip', 'boom', undefined, false]);
		const withIssues = new BundleError('invalid_document', 'bad', [{ path: 'a', message: 'b' }]);
		expect(withIssues.issues).toEqual([{ path: 'a', message: 'b' }]);
		expect(withIssues).toBeInstanceOf(Error);
	});
});

describe('assertSelfContained', () => {
	it('returns normally for bundle-local assets and for documents without assets', () => {
		expect(assertSelfContained(docWithAssets([asset('a', 'asset:assets/a.png')]))).toBeUndefined();
		expect(assertSelfContained(doc([scene('s1', 1000)]))).toBeUndefined();
	});

	it('throws not_self_contained with exactly the selfContainedIssues, in sorted id order', () => {
		const input = docWithAssets([
			asset('z', 'https://cdn.example.com/z.png'),
			asset('a', 'asset:assets/a.png'),
			asset('m', 'blob:abc')
		]);
		let caught: unknown;
		try {
			assertSelfContained(input);
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(BundleError);
		const error = caught as BundleError;
		expect(error.code).toBe('not_self_contained');
		expect(error.message).toBe('bundle references assets outside itself');
		expect(error.issues).toEqual(selfContainedIssues(input));
		expect(error.issues?.map((issue) => issue.path)).toEqual(['assets.m.src', 'assets.z.src']);
	});

	it('does not mutate the document', () => {
		const input = docWithAssets([asset('a', 'data:image/png;base64,AA==')]);
		const before = structuredClone(input);
		expect(() => assertSelfContained(input)).toThrow(BundleError);
		expect(input).toEqual(before);
	});
});
