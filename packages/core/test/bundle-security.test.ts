// CF-405: the systematic malicious-bundle suite for core `unpackBundle` / `packBundle` and the content and document
// checks behind them. Every malicious archive is generated here with the raw writer in zip-builder.ts.
import { deflateSync, strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
	BUNDLE_LIMITS,
	BundleError,
	applyTemplateVariables,
	assertDocumentLimits,
	assertSelfContained,
	assetContentIssues,
	documentCounts,
	documentLimitIssues,
	gltfExternalUris,
	imageDimensions,
	packBundle,
	selfContainedIssues,
	sha256Hex,
	sniffFormat,
	unpackBundle,
	type AssetRef,
	type BundleErrorCode,
	type BundleLimits,
	type CFDocument,
	type ImageNode,
	type Node,
	type TextNode
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';
import { assetName, buildZip, concat, crc32, fakePng, type RawEntry, type RawZipOptions } from './zip-builder.js';

function image(id: string, assetId: string | { var: string }): ImageNode {
	return { id, type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, width: 10, height: 10, fit: 'cover' };
}

function text(id: string, value: string): TextNode {
	return {
		id,
		type: 'text',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 200,
		autoHeight: true,
		text: value,
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'sans-serif', fontSize: 20, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
	};
}

const PNG = fakePng('evil-test');
const PNG_NAME = await assetName(PNG, 'png');

/** A document with one image asset at `src`, drawn by one node. */
function docWith(src: string, extra: Partial<AssetRef> = {}, kind: AssetRef['kind'] = 'image', mime = 'image/png'): CFDocument {
	const ref: AssetRef = { id: 'pic', kind, src, mime, ...extra };
	return doc([scene('s1', 1000, kind === 'image' ? [image('n1', 'pic')] : [])], { assets: { pic: ref } });
}

const docJson = (src = `asset:${PNG_NAME}`, extra: Partial<AssetRef> = {}): string => JSON.stringify(docWith(src, extra));

/** The valid two-entry bundle every structural test starts from, as raw entries. */
function validEntries(overrides: Partial<RawEntry>[] = []): RawEntry[] {
	const base: RawEntry[] = [
		{ name: 'document.json', data: docJson() },
		{ name: PNG_NAME, data: PNG }
	];
	return base.map((entry, index) => ({ ...entry, ...overrides[index] }));
}

async function rejection(promise: Promise<unknown>): Promise<BundleError> {
	const error = await promise.then(
		() => undefined,
		(reason: unknown) => reason
	);
	expect(error, 'expected a BundleError').toBeInstanceOf(BundleError);
	return error as BundleError;
}

async function reject(bytes: Uint8Array, limits?: Partial<BundleLimits>): Promise<BundleError> {
	return rejection(unpackBundle(bytes, limits));
}

async function codeOf(entries: RawEntry[], options?: RawZipOptions, limits?: Partial<BundleLimits>): Promise<[BundleErrorCode, string]> {
	const error = await reject(buildZip(entries, options), limits);
	return [error.code, error.message];
}

describe('the raw zip writer', () => {
	it('builds a bundle unpackBundle accepts, stored, deflated and with data descriptors', async () => {
		for (const variant of [{}, { method: 8 }, { descriptor: 'signed' as const }, { descriptor: 'unsigned' as const, method: 8 }]) {
			const { document, files } = await unpackBundle(buildZip(validEntries([variant, variant])));
			expect(document.assets.pic!.src).toBe(`asset:${PNG_NAME}`);
			expect(files.get(PNG_NAME)).toEqual(PNG);
		}
	});

	it('matches what packBundle writes for the same entries', async () => {
		const packed = await packBundle(docWith('https://example.com/x.png'), async () => PNG);
		const { document } = await unpackBundle(packed);
		const raw = buildZip([
			{ name: 'document.json', data: JSON.stringify(document) },
			{ name: PNG_NAME, data: PNG }
		]);
		expect(raw).toEqual(packed);
	});
});

describe('zip structure (bad_zip before anything is inflated)', () => {
	it('local header disagreeing with the central directory: name, method, flags, CRC-32, sizes', async () => {
		const cases: Partial<RawEntry>[] = [
			{ localName: PNG_NAME.replace('assets/', 'assetz/') }, // same length, other name
			{ localName: `${PNG_NAME}x` }, // other length
			{ localMethod: 8 },
			{ localFlags: 0x0800 },
			{ localCrc: 1 },
			{ localSize: 1 },
			{ localCompressedSize: 1 }
		];
		for (const override of cases) {
			const [code, message] = await codeOf(validEntries([{}, override]));
			expect(code, JSON.stringify(override)).toBe('bad_zip');
			expect(message).toMatch(/local header of entry 1 does not match|has no local header/u);
		}
	});

	it('a central record pointing at another entry (overlapping entries, Fifield-style bombs and quines)', async () => {
		// Both central records name the same bytes: the classic overlap that multiplies the expansion of one stream.
		expect(await codeOf([{ name: 'document.json', data: docJson() }, { name: 'document.json', data: docJson(), localOffsetOf: 0 }])).toEqual([
			'bad_zip',
			'entry 1 overlaps another entry'
		]);
		// A local offset inside another entry's data.
		const [code] = await codeOf(validEntries([{}, { localOffsetDelta: -10 }]));
		expect(code).toBe('bad_zip');
	});

	it('data descriptors must repeat the central values', async () => {
		for (const descriptorValues of [{ crc: 0 }, { size: 1 }, { compressedSize: 2 }]) {
			const [code, message] = await codeOf(validEntries([{}, { descriptor: 'signed', descriptorValues }]));
			expect([code, message]).toEqual(['bad_zip', 'the data descriptor of entry 1 does not match the central directory']);
		}
		// Local values must be zero or right when a descriptor follows.
		expect((await codeOf(validEntries([{}, { descriptor: 'unsigned', localSize: 7 }])))[0]).toBe('bad_zip');
	});

	it('declared sizes that disagree with the data, and CRC-32 mismatches', async () => {
		expect(await codeOf(validEntries([{}, { size: PNG.length + 1 }]))).toEqual(['bad_zip', 'stored entry 1 has inconsistent sizes']);
		expect(await codeOf(validEntries([{}, { size: PNG.length + 1, compressedSize: PNG.length + 1 }]))).toEqual([
			'bad_zip',
			'entry 1 data lies outside the archive'
		]);
		expect(await codeOf(validEntries([{}, { crc: 12345 }]))).toEqual(['bad_zip', `entry "${PNG_NAME}" does not match its header (size or CRC-32)`]);
		expect((await codeOf(validEntries([{}, { method: 8, size: PNG.length - 1 }])))[0]).toBe('bad_zip');
		expect((await codeOf(validEntries([{}, { method: 8, size: PNG.length + 5 }])))[0]).toBe('bad_zip');
	});

	it('zip64: locator, size markers, count marker and extra records (central or local)', async () => {
		const zip64Extra = Uint8Array.of(0x01, 0x00, 0x08, 0x00, 0, 0, 0, 0, 0, 0, 0, 0);
		expect(await codeOf(validEntries(), { zip64Locator: true })).toEqual(['bad_zip', 'zip64 archives are not supported']);
		expect(await codeOf(validEntries([{}, { size: 0xffffffff, compressedSize: 0xffffffff }]))).toEqual(['bad_zip', 'zip64 archives are not supported']);
		expect(await codeOf(validEntries(), { count: 0xffff })).toEqual(['bad_zip', 'zip64 archives are not supported']);
		expect(await codeOf(validEntries([{}, { extra: zip64Extra }]))).toEqual(['bad_zip', 'zip64 archives are not supported']);
		expect(await codeOf(validEntries([{}, { localExtra: zip64Extra }]))).toEqual(['bad_zip', 'zip64 archives are not supported']);
		expect(await codeOf(validEntries([{}, { extra: Uint8Array.of(0x55, 0x54, 0x40, 0x00) }]))).toEqual(['bad_zip', 'entry 1 has a malformed extra field']);
	});

	it('encryption (traditional, strong, central directory) and unknown flags', async () => {
		for (const flags of [0x0001, 0x0040, 0x2000, 0x0041]) {
			expect(await codeOf(validEntries([{}, { flags }]))).toEqual(['bad_zip', 'entry 1 is encrypted']);
		}
		expect(await codeOf(validEntries([{}, { flags: 0x0020 }]))).toEqual(['bad_zip', 'entry 1 uses unsupported flags 0x20']);
	});

	it('compression methods other than stored and deflate (bzip2, LZMA, zstd, AES, deflate64)', async () => {
		for (const method of [9, 12, 14, 93, 95, 99]) {
			expect(await codeOf(validEntries([{}, { method }]))).toEqual(['bad_zip', `entry 1 uses unsupported compression method ${method}`]);
		}
	});

	it('symbolic links and other special files (Unix mode in the external attributes), whatever the host system', async () => {
		// Unix (3), MS-DOS (0), NTFS (11) and macOS (19, which Go's archive/zip and others read as Unix modes).
		for (const host of [3, 0, 11, 19]) {
			const link: Partial<RawEntry> = { madeBy: (host << 8) | 20, externalAttributes: (0o120777 << 16) >>> 0 };
			expect(await codeOf(validEntries([{}, link])), `host ${host}`).toEqual(['bad_zip', 'entry 1 is a symbolic link']);
		}
		for (const mode of [0o010644, 0o020644, 0o060644, 0o140644]) {
			const special: Partial<RawEntry> = { madeBy: (19 << 8) | 20, externalAttributes: (mode << 16) >>> 0 };
			expect(await codeOf(validEntries([{}, special])), mode.toString(8)).toEqual(['bad_zip', 'entry 1 is not a regular file or directory']);
		}
		// Regular files, also from macOS, and no Unix mode at all (MS-DOS attributes only) are fine.
		for (const [host, attributes] of [
			[3, 0o100644 << 16],
			[19, 0o100644 << 16],
			[0, 0x20]
		] as const) {
			await expect(unpackBundle(buildZip(validEntries([{}, { madeBy: (host << 8) | 20, externalAttributes: attributes >>> 0 }])))).resolves.toBeDefined();
		}
	});

	it('prepended data (with or without adjusted offsets), hidden data between entries, trailing data and comments', async () => {
		const polyglot = fakePng('a PNG that is also a zip');
		expect(await codeOf(validEntries(), { prepend: polyglot })).toEqual(['bad_zip', 'the archive has data before its first entry']);
		expect((await codeOf(validEntries(), { prepend: polyglot, adjustOffsets: false }))[0]).toBe('bad_zip');
		expect(await codeOf(validEntries(), { gap: strToU8('hidden') })).toEqual(['bad_zip', 'the archive has data between its entries and the central directory']);
		expect(await codeOf(validEntries(), { append: strToU8('trailing bytes') })).toEqual(['bad_zip', 'the archive has a comment or data after its end record']);
		expect(await codeOf(validEntries(), { comment: 'hello' })).toEqual(['bad_zip', 'the archive has a comment or data after its end record']);
		// A comment that holds a second, fake end record (EOCD confusion between readers).
		const fake = buildZip([{ name: 'document.json', data: '{}' }]).subarray(-22);
		expect((await codeOf(validEntries(), { comment: fake }))[0]).toBe('bad_zip');
		expect(await codeOf(validEntries([{}, { comment: 'x' }]))).toEqual(['bad_zip', 'entry 1 has a comment']);
	});

	it('bytes hidden inside the central directory after its last record, and an end record whose comment length lies', async () => {
		expect(await codeOf(validEntries(), { directoryPadding: strToU8('hidden in the dir') })).toEqual(['bad_zip', 'central directory size does not match its records']);
		const lying = buildZip(validEntries());
		lying[lying.length - 2] = 5; // comment length 5, but no comment bytes follow
		expect([(await reject(lying)).code, (await reject(lying)).message]).toEqual(['bad_zip', 'the archive has a comment or data after its end record']);
	});

	it('a central directory that does not end at the end record, wrong counts and multi-disk archives', async () => {
		expect((await codeOf(validEntries(), { directoryOffsetDelta: -1 }))[0]).toBe('bad_zip');
		expect((await codeOf(validEntries(), { directorySize: 10 }))[0]).toBe('bad_zip');
		expect((await codeOf(validEntries(), { count: 1 }))[0]).toBe('bad_zip');
		expect((await codeOf(validEntries(), { count: 3 }))[0]).toBe('bad_zip');
		expect(await codeOf(validEntries(), { disk: 1 })).toEqual(['bad_zip', 'multi-disk archives are not supported']);
		expect(await codeOf(validEntries(), { diskEntries: 1 })).toEqual(['bad_zip', 'multi-disk archives are not supported']);
		expect(await codeOf(validEntries([{}, { diskStart: 1 }]))).toEqual(['bad_zip', 'multi-disk archives are not supported']);
	});
});

describe('entry names (bad_path / unexpected_entry)', () => {
	const withName = (name: string | Uint8Array, flags?: number): RawEntry[] => [
		{ name: 'document.json', data: docJson() },
		{ name: PNG_NAME, data: PNG },
		{ name, data: PNG, ...(flags !== undefined ? { flags } : {}) }
	];

	it('absolute paths, "..", backslashes, NUL and other control characters (C0, DEL, C1)', async () => {
		const names = ['/etc/passwd', 'C:/evil', 'c:evil', '../evil', 'assets/../../evil', 'a\\b', 'assets\\..\\evil', 'assets/a\u0000.png', 'assets/a\u0007', 'assets/a\u007f', 'assets/a\u0085b', '//server/share', './document.json', 'assets/./x'];
		for (const name of names) expect((await codeOf(withName(name)))[0], JSON.stringify(name)).toBe('bad_path');
	});

	it('names that are not valid UTF-8, or not ASCII without the UTF-8 flag', async () => {
		expect(await codeOf(withName(Uint8Array.of(0x61, 0xff, 0x62), 0x0800))).toEqual(['bad_path', 'entry 2 has a name that is not valid UTF-8']);
		expect(await codeOf(withName(Uint8Array.of(0x61, 0xe9, 0x62), 0))).toEqual(['bad_path', 'entry 2 has a non-ASCII name without the UTF-8 flag']);
	});

	it('duplicates: exact, case-only, Unicode normalisation (NFC / NFD) and compatibility (fullwidth) forms', async () => {
		const pairs: [string, string][] = [
			['document.json', 'document.json'],
			['document.json', 'DOCUMENT.JSON'],
			['assets/caf\u00e9', 'assets/cafe\u0301'],
			['assets/abc', 'assets/\uff41bc']
		];
		for (const [first, second] of pairs) {
			const [code, message] = await codeOf([{ name: first, data: '1' }, { name: second, data: '2' }]);
			expect([code, message], `${first} / ${second}`).toEqual(['bad_path', `duplicate entry name ${JSON.stringify(second)}`]);
		}
	});

	it('directories other than assets/, and a directory entry with content', async () => {
		for (const name of ['other/', 'assets/sub/', 'document.json/']) expect((await codeOf(withName(name)))[0], name).toBe('unexpected_entry');
		const entries = validEntries();
		entries.push({ name: 'assets/', data: 'not empty' });
		expect(await codeOf(entries)).toEqual(['bad_zip', 'directory entry "assets/" has content']);
		// Deflated, size 0: the payload would never be inflated, checked or counted.
		const smuggled = [...validEntries(), { name: 'assets/', data: 'x'.repeat(5000), method: 8, size: 0 }];
		expect(await codeOf(smuggled)).toEqual(['bad_zip', 'directory entry "assets/" has content']);
		const crc = [...validEntries(), { name: 'assets/', crc: 0x1234 }];
		expect(await codeOf(crc)).toEqual(['bad_zip', 'directory entry "assets/" has content']);
		await expect(unpackBundle(buildZip([...validEntries(), { name: 'assets/' }]))).resolves.toBeDefined();
		await expect(unpackBundle(buildZip([...validEntries(), { name: 'assets/', method: 8, compressed: new Uint8Array(0), size: 0 }]))).resolves.toBeDefined();
	});

	it('files that are not assets/<sha256>.<ext>: other names, upper-case hex, subfolders, scripts', async () => {
		const hash = PNG_NAME.slice('assets/'.length, 'assets/'.length + 64);
		for (const name of ['assets/a.png', `assets/${'F'.repeat(64)}.png`, `assets/${hash}`, `assets/${'e'.repeat(64)}.PNG`, `assets/${'e'.repeat(64)}.p-g`, 'assets/sub/x.png', 'index.html', 'evil.sh', '.DS_Store', '__MACOSX/x']) {
			expect((await codeOf(withName(name)))[0], name).toBe('unexpected_entry');
		}
	});
});

describe('sizes and bombs (too_many_entries / too_large, declared sizes checked before allocating)', () => {
	it('too many entries, by the end record, before any header is read', async () => {
		const [code, message] = await codeOf(validEntries(), {}, { maxEntries: 1 });
		expect([code, message]).toEqual(['too_many_entries', 'archive has 2 entries (max 1)']);
		expect((await reject(buildZip(validEntries()), { maxEntries: 1 })).limit).toBe('maxEntries');
	});

	it('an oversize single asset, an oversize document.json and an oversize total', async () => {
		const asset = await reject(buildZip(validEntries()), { maxEntryBytes: PNG.length - 1 });
		expect([asset.code, asset.limit]).toEqual(['too_large', 'maxEntryBytes']);
		const document = await reject(buildZip(validEntries()), { maxDocumentBytes: 100 });
		expect([document.code, document.limit]).toEqual(['too_large', 'maxDocumentBytes']);
		const total = await reject(buildZip(validEntries()), { maxExpandedBytes: docJson().length + PNG.length - 1 });
		expect([total.code, total.limit]).toEqual(['too_large', 'maxExpandedBytes']);
	});

	it('a deflate bomb by ratio: 8 MiB of zeros in a few KiB, within every size limit', async () => {
		const zeros = new Uint8Array(8 << 20);
		const bomb = buildZip([{ name: 'document.json', data: docJson() }, { name: `assets/${await sha256Hex(zeros)}.bin`, data: zeros, method: 8 }]);
		expect(bomb.length).toBeLessThan(16 * 1024);
		const error = await reject(bomb);
		expect([error.code, error.limit]).toEqual(['too_large', 'maxCompressionRatio']);
	});

	it('the per-entry ratio catches one bomb that a large stored entry hides from the archive-wide ratio', async () => {
		const zeros = new Uint8Array(2 << 20);
		const stored = new Uint8Array(64 * 1024).fill(7);
		const bombName = `assets/${await sha256Hex(zeros)}.bin`;
		const archive = buildZip([{ name: 'document.json', data: docJson() }, { name: `assets/${await sha256Hex(stored)}.bin`, data: stored }, { name: bombName, data: zeros, method: 8 }]);
		expect(((2 << 20) + stored.length) / archive.length).toBeLessThan(100);
		const error = await reject(archive);
		expect([error.code, error.limit, error.message]).toEqual(['too_large', 'maxCompressionRatio', `entry ${JSON.stringify(bombName)} expands more than 100 times`]);
	});

	it('the archive-wide ratio catches many entries each below the per-entry floor', async () => {
		const entries: RawEntry[] = [{ name: 'document.json', data: docJson() }];
		for (let index = 0; index < 4; index++) {
			const data = new Uint8Array(900 * 1024).fill(index + 1);
			entries.push({ name: `assets/${await sha256Hex(data)}.bin`, data, method: 8 });
		}
		const error = await reject(buildZip(entries));
		expect([error.code, error.limit, error.message]).toEqual(['too_large', 'maxCompressionRatio', 'archive expands more than 100 times']);
	});

	it('bytes after the end of a deflate stream (data hidden inside an entry) are refused', async () => {
		const json = docJson();
		const stream = deflateSync(strToU8(json));
		const hidden = buildZip(validEntries([{ method: 8, compressed: concat(stream, 'HIDDEN-PAYLOAD-'.repeat(50)) }]));
		expect(await reject(hidden).then((error) => [error.code, error.message])).toEqual(['bad_zip', 'entry "document.json" has data after the end of its deflate stream']);
		const oneByte = buildZip(validEntries([{ method: 8, compressed: concat(stream, Uint8Array.of(0)) }]));
		expect((await reject(oneByte)).message).toBe('entry "document.json" has data after the end of its deflate stream');
		// The same stream without the trailer, at every fflate level, is fine.
		await expect(unpackBundle(buildZip(validEntries([{ method: 8, compressed: stream }])))).resolves.toBeDefined();
		for (const level of [1, 6, 9] as const) {
			await expect(unpackBundle(buildZip(validEntries([{ method: 8, compressed: deflateSync(strToU8(json), { level }) }, { method: 8 }])))).resolves.toBeDefined();
		}
		// A deflated entry with no stream at all.
		expect((await codeOf(validEntries([{ method: 8, compressed: new Uint8Array(0) }])))[0]).toBe('bad_zip');
	});

	it('a lying declared size never allocates more than the declared size: 4 GiB declared is refused up front', async () => {
		const started = performance.now();
		const error = await reject(buildZip(validEntries([{}, { size: 0xfffffff0, method: 8 }])));
		expect(error.code).toBe('too_large');
		expect(performance.now() - started).toBeLessThan(200);
	});

	it('a nested bundle (zip inside the zip) is never unpacked: it is just a file whose bytes are not the declared type', async () => {
		const inner = buildZip(validEntries());
		const innerName = await assetName(inner, 'png');
		const error = await reject(buildZip([{ name: 'document.json', data: docJson(`asset:${innerName}`) }, { name: innerName, data: inner }]));
		expect(error.code).toBe('invalid_asset');
		expect(error.issues?.[0]?.message).toBe('the file is not image/png: the content is zip');
	});
});

describe('files against the document', () => {
	it('a file whose name is not the SHA-256 of its content', async () => {
		const other = `assets/${'a'.repeat(64)}.png`;
		const error = await reject(buildZip([{ name: 'document.json', data: docJson(`asset:${other}`) }, { name: other, data: PNG }]));
		expect(error.code).toBe('hash_mismatch');
		expect(error.issues).toEqual([{ path: other, message: `the file hashes to ${await sha256Hex(PNG)}, not to its name` }]);
	});

	it('asset sha256 or bytes that disagree with the file', async () => {
		const sha = await reject(buildZip(validEntries([{ data: docJson(undefined, { sha256: 'b'.repeat(64) }) }])));
		expect([sha.code, sha.issues?.[0]?.path]).toEqual(['hash_mismatch', 'assets.pic.sha256']);
		const bytes = await reject(buildZip(validEntries([{ data: docJson(undefined, { bytes: 1 }) }])));
		expect([bytes.code, bytes.issues?.[0]?.path]).toEqual(['hash_mismatch', 'assets.pic.bytes']);
	});

	it('a file no asset refers to, and an asset whose file is missing', async () => {
		const extra = fakePng('extra');
		const extraName = await assetName(extra, 'png');
		const unreferenced = await reject(buildZip([...validEntries(), { name: extraName, data: extra }]));
		expect([unreferenced.code, unreferenced.issues]).toEqual(['unexpected_entry', [{ path: extraName, message: 'no asset refers to this file' }]]);
		const missing = await reject(buildZip([{ name: 'document.json', data: docJson() }]));
		expect(missing.code).toBe('missing_asset');
	});

	it('document.json that is not UTF-8', async () => {
		const error = await reject(buildZip(validEntries([{ data: concat(docJson().slice(0, 20), Uint8Array.of(0xff), docJson().slice(20)) }])));
		expect(error.code).toBe('invalid_document');
		expect(error.message).toBe('document.json is not valid JSON: not valid UTF-8');
	});

	it('"__proto__" and other prototype names as asset ids stay data and are checked like any other', async () => {
		const raw = `{"schemaVersion":"1.0","id":"d","title":"t","width":64,"height":64,"fps":30,"background":"#000000","fonts":[],"assets":{"__proto__":{"id":"__proto__","kind":"image","src":"https://example.com/x.png","mime":"image/png"}},"variables":{},"scenes":[{"id":"s","name":"s","durationMs":1000,"layers":[]}],"audioTracks":[]}`;
		const error = await reject(buildZip([{ name: 'document.json', data: raw }]));
		expect([error.code, error.message]).toEqual(['invalid_document', 'document.json failed validation: document uses the reserved key "__proto__"']);
		expect(({} as Record<string, unknown>).src).toBeUndefined();
		const nested = raw.replace('"meta"', '"x"').replace('"audioTracks":[]', '"audioTracks":[],"meta":{"a":{"__proto__":{"polluted":true}}}').replace('"__proto__":{"id":"__proto__"', '"constructor":{"id":"constructor"');
		expect((await reject(buildZip([{ name: 'document.json', data: nested }]))).message).toBe('document.json failed validation: document uses the reserved key "__proto__"');
		// "constructor" and "toString" are ordinary ids.
		const ordinary = docWith(`asset:${PNG_NAME}`);
		const renamed = JSON.stringify({ ...ordinary, assets: { constructor: { ...ordinary.assets.pic!, id: 'constructor' } }, scenes: [scene('s1', 1000, [image('n1', 'constructor')])] });
		const { document } = await unpackBundle(buildZip([{ name: 'document.json', data: renamed }, { name: PNG_NAME, data: PNG }]));
		expect(Object.keys(document.assets)).toEqual(['constructor']);
	});
});

describe('asset content (magic bytes, image headers, SVG, fonts, glTF)', () => {
	const limits = BUNDLE_LIMITS;
	const ref = (kind: AssetRef['kind'], mime: string): AssetRef => ({ id: 'a', kind, mime, src: 'asset:assets/x' });
	const codes = (kind: AssetRef['kind'], mime: string, bytes: Uint8Array): string[] => assetContentIssues(ref(kind, mime), bytes, limits).map((issue) => issue.code);

	const WEBM = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81);
	const MP4 = concat(Uint8Array.of(0, 0, 0, 0x18), 'ftypisom', new Uint8Array(12));
	const WOFF = concat('wOFF', new Uint8Array(40));
	const WOFF2 = concat('wOF2', new Uint8Array(40));
	const TTF = Uint8Array.of(0, 1, 0, 0, 0, 0, 0, 0);
	const HTML = strToU8('<html><script src="https://evil.example/x.js"></script></html>');

	it('accepts every supported type with matching bytes', () => {
		expect(codes('image', 'image/png', PNG)).toEqual([]);
		expect(codes('video', 'video/webm', WEBM)).toEqual([]);
		expect(codes('video', 'video/mp4', MP4)).toEqual([]);
		expect(codes('audio', 'audio/webm', WEBM)).toEqual([]);
		expect(codes('audio', 'audio/mpeg', concat('ID3', new Uint8Array(8)))).toEqual([]);
		expect(codes('audio', 'audio/wav', concat('RIFF', new Uint8Array(4), 'WAVEfmt '))).toEqual([]);
		expect(codes('audio', 'audio/ogg', concat('OggS', new Uint8Array(8)))).toEqual([]);
		expect(codes('font', 'font/woff', WOFF)).toEqual([]);
		expect(codes('font', 'font/woff2', WOFF2)).toEqual([]);
		expect(codes('font', 'font/ttf', TTF)).toEqual([]);
		expect(codes('font', 'font/otf', concat('OTTO', new Uint8Array(8)))).toEqual([]);
		expect(codes('svg', 'image/svg+xml', strToU8('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>'))).toEqual([]);
		expect(codes('model3d', 'model/obj', strToU8('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'))).toEqual([]);
		expect(codes('model3d', 'model/gltf+json', strToU8('{"asset":{"version":"2.0"},"buffers":[{"uri":"data:application/octet-stream;base64,AAAA","byteLength":3}]}'))).toEqual([]);
	});

	it('refuses bytes of another type than the MIME type says (HTML as PNG, WebM as MP4, WOFF as WOFF2, PNG as font)', () => {
		expect(codes('image', 'image/png', HTML)).toEqual(['invalid_asset']);
		expect(codes('image', 'image/jpeg', PNG)).toEqual(['invalid_asset']);
		expect(codes('video', 'video/mp4', WEBM)).toEqual(['invalid_asset']);
		expect(codes('font', 'font/woff2', WOFF)).toEqual(['invalid_asset']);
		expect(codes('font', 'font/ttf', PNG)).toEqual(['invalid_asset']);
		expect(codes('audio', 'audio/mpeg', HTML)).toEqual(['invalid_asset']);
		expect(codes('model3d', 'model/obj', Uint8Array.of(0x76, 0, 0x20))).toEqual(['invalid_asset']);
		expect(codes('video', 'video/webm', strToU8('#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\nhttp://169.254.169.254/latest\n'))).toEqual(['invalid_asset']);
	});

	it('refuses MIME types the kind does not support (text/html, image/svg+xml as a font, unknown types)', () => {
		const issue = assetContentIssues(ref('image', 'text/html'), HTML, limits)[0]!;
		expect(issue).toEqual({ code: 'invalid_asset', path: 'assets.a.mime', message: '"text/html" is not a supported type for a image asset' });
		expect(codes('font', 'image/svg+xml', strToU8('<svg/>'))).toEqual(['invalid_asset']);
		expect(codes('model3d', 'application/x-unknown', new Uint8Array(1))).toEqual(['invalid_asset']);
		expect(codes('video', 'video/quicktime', MP4)).toEqual(['invalid_asset']);
	});

	it('reads image sizes from headers only (PNG, JPEG, GIF, WebP lossy, lossless and extended) and refuses decompression bombs', () => {
		expect(imageDimensions(fakePng('', 300, 200))).toEqual({ width: 300, height: 200 });
		const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, 0x01, 0x2c, 0x02, 0x58, 1, 1, 0x11, 0);
		expect(imageDimensions(jpeg)).toEqual({ width: 600, height: 300 });
		expect(imageDimensions(concat('GIF89a', Uint8Array.of(0x10, 0, 0x20, 0)))).toEqual({ width: 16, height: 32 });
		const vp8x = concat('RIFF', new Uint8Array(4), 'WEBPVP8X', new Uint8Array(8), Uint8Array.of(0x3f, 0x1f, 0, 0x0f, 0x0f, 0));
		expect(imageDimensions(vp8x)).toEqual({ width: 8000, height: 3856 });
		const vp8l = concat('RIFF', new Uint8Array(4), 'WEBPVP8L', new Uint8Array(4), Uint8Array.of(0x2f), Uint8Array.of(0x63, 0xc0, 0x18, 0x00), new Uint8Array(4));
		expect(imageDimensions(vp8l)).toEqual({ width: 100, height: 100 });
		const vp8 = concat('RIFF', new Uint8Array(4), 'WEBPVP8 ', new Uint8Array(7), Uint8Array.of(0x9d, 0x01, 0x2a, 0x40, 0x01, 0xf0, 0x00), new Uint8Array(2));
		expect(imageDimensions(vp8)).toEqual({ width: 320, height: 240 });
		expect(imageDimensions(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9))).toBeNull();

		const wide = assetContentIssues(ref('image', 'image/png'), fakePng('', 20_000, 10), limits);
		expect(wide.map((issue) => [issue.code, issue.limit])).toEqual([['too_large', 'maxAssetSide']]);
		const many = assetContentIssues(ref('image', 'image/png'), fakePng('', 10_000, 10_000), limits);
		expect(many.map((issue) => [issue.code, issue.limit])).toEqual([['too_large', 'maxAssetPixels']]);
		expect(codes('image', 'image/png', fakePng('', 0, 10))).toEqual(['invalid_asset']);
		expect(codes('image', 'image/jpeg', Uint8Array.of(0xff, 0xd8, 0xff, 0xda, 0, 2))).toEqual(['invalid_asset']);
	});

	it('limits font files', () => {
		const issues = assetContentIssues(ref('font', 'font/woff'), WOFF, { ...limits, maxFontBytes: 10 });
		expect(issues.map((issue) => [issue.code, issue.limit])).toEqual([['too_large', 'maxFontBytes']]);
	});

	it('refuses SVG files the sanitiser cannot read (malformed, not SVG, not UTF-8, too large); unsafe parts are removed at render time', () => {
		expect(codes('svg', 'image/svg+xml', strToU8('<svg><unclosed></svg>'))).toEqual(['invalid_asset']);
		expect(codes('svg', 'image/svg+xml', strToU8('<html/>'))).toEqual(['invalid_asset']);
		expect(codes('svg', 'image/svg+xml', Uint8Array.of(0x3c, 0x73, 0xff))).toEqual(['invalid_asset']);
		expect(codes('svg', 'image/svg+xml', strToU8(`<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(6 * 1024 * 1024)}</svg>`))).toEqual(['invalid_asset']);
		const entity = '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><text>&b;</text></svg>';
		expect(codes('svg', 'image/svg+xml', strToU8(entity))).toEqual(['invalid_asset']);
		const scripted = '<svg xmlns="http://www.w3.org/2000/svg" onload="fetch(\'https://evil.example\')"><script>alert(1)</script><foreignObject><iframe src="https://evil.example"/></foreignObject><image href="https://evil.example/x.png"/></svg>';
		expect(codes('svg', 'image/svg+xml', strToU8(scripted))).toEqual([]);
	});

	it('glTF: buffers and images must be embedded (data: URIs or the GLB chunk)', () => {
		const gltf = (uri: string): Uint8Array => strToU8(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri, byteLength: 4 }], images: [{ uri: 'data:image/png;base64,AA==' }] }));
		for (const uri of ['https://evil.example/model.bin', 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd', 'model.bin', '../model.bin', '//evil.example/x', 'blob:https://x/1']) {
			const issues = assetContentIssues(ref('model3d', 'model/gltf+json'), gltf(uri), limits);
			expect(issues.map((issue) => issue.code), uri).toEqual(['not_self_contained']);
		}
		const json = strToU8(JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'https://evil.example/t.png' }] }));
		const padded = concat(json, new Uint8Array((4 - (json.length % 4)) % 4).fill(0x20));
		const glb = new Uint8Array(20 + padded.length);
		const view = new DataView(glb.buffer);
		glb.set(strToU8('glTF'), 0);
		view.setUint32(4, 2, true);
		view.setUint32(8, glb.length, true);
		view.setUint32(12, padded.length, true);
		glb.set(strToU8('JSON'), 16);
		glb.set(padded, 20);
		expect(gltfExternalUris(glb)).toEqual(['images[0]: https://evil.example/t.png']);
		expect(assetContentIssues(ref('model3d', 'model/gltf-binary'), glb, limits).map((issue) => issue.code)).toEqual(['not_self_contained']);
		expect(codes('model3d', 'model/gltf-binary', concat('glTF', new Uint8Array(4)))).toEqual(['invalid_asset']);
		expect(codes('model3d', 'model/gltf+json', strToU8('[1,2]'))).toEqual(['invalid_asset']);
	});

	it('rasters embedded in SVG files and glTF textures get the image header limits before anything decodes them', () => {
		const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
		const bomb = fakePng('', 65_535, 65_535);
		const small = fakePng('', 16, 16);
		const svg = (png: Uint8Array): Uint8Array =>
			strToU8(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8"><image xlink:href="data:image/png;base64,${base64(png)}" width="8" height="8"/></svg>`);
		const svgIssues = assetContentIssues(ref('svg', 'image/svg+xml'), svg(bomb), limits);
		expect(svgIssues.map((issue) => [issue.code, issue.limit, issue.message])).toEqual([['too_large', 'maxAssetSide', 'embedded image 0 of the SVG is 65535 x 65535 px (max side 16384)']]);
		expect(codes('svg', 'image/svg+xml', svg(small))).toEqual([]);
		expect(codes('image', 'image/svg+xml', svg(fakePng('', 8000, 8000)))).toEqual(['too_large']);
		// An embedded "PNG" whose bytes are no image at all.
		expect(codes('svg', 'image/svg+xml', svg(strToU8('<html></html>')))).toEqual(['invalid_asset']);
		// Embedded raster with multiline base64 and explicit MIME (JPEG), plus <text> containing literal href="data:..." must not false-positive.
		const wrappedBase64 = base64(bomb).replace(/(.{12})/gu, '$1\n');
		const multilineSvg = strToU8(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><image href="data:image/jpeg;base64,${wrappedBase64}" width="8" height="8"/></svg>`);
		expect(codes('svg', 'image/svg+xml', multilineSvg)).toEqual(['too_large']);
		const textMentionSvg = strToU8('<svg xmlns="http://www.w3.org/2000/svg"><text> href="data:image/png;base64,AAAA"</text></svg>');
		expect(codes('svg', 'image/svg+xml', textMentionSvg)).toEqual([]);

		const gltfJson = (value: object): Uint8Array => strToU8(JSON.stringify({ asset: { version: '2.0' }, ...value }));
		const dataTexture = (png: Uint8Array): Uint8Array => gltfJson({ images: [{ uri: `data:image/png;base64,${base64(png)}` }] });
		const gltfIssue = assetContentIssues(ref('model3d', 'model/gltf+json'), dataTexture(bomb), limits);
		expect(gltfIssue.map((issue) => [issue.code, issue.limit, issue.message])).toEqual([['too_large', 'maxAssetSide', 'the glTF texture images[0] is 65535 x 65535 px (max side 16384)']]);
		expect(codes('model3d', 'model/gltf+json', dataTexture(small))).toEqual([]);
		// A texture in a data: buffer, through a bufferView.
		const viaBuffer = (png: Uint8Array): Uint8Array =>
			gltfJson({ buffers: [{ uri: `data:application/octet-stream;base64,${base64(concat(new Uint8Array(4), png))}`, byteLength: png.length + 4 }], bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: png.length }], images: [{ bufferView: 0, mimeType: 'image/png' }] });
		expect(codes('model3d', 'model/gltf+json', viaBuffer(fakePng('', 10_000, 10_000)))).toEqual(['too_large']);
		expect(codes('model3d', 'model/gltf+json', viaBuffer(small))).toEqual([]);
		// A GLB texture in the binary chunk.
		const glb = (png: Uint8Array): Uint8Array => {
			const json = strToU8(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: png.length }], bufferViews: [{ buffer: 0, byteLength: png.length }], images: [{ bufferView: 0, mimeType: 'image/png' }] }));
			const pad = (bytes: Uint8Array, fill: number): Uint8Array => concat(bytes, new Uint8Array((4 - (bytes.length % 4)) % 4).fill(fill));
			const jsonChunk = pad(json, 0x20);
			const binChunk = pad(png, 0);
			const out = new Uint8Array(12 + 8 + jsonChunk.length + 8 + binChunk.length);
			const view = new DataView(out.buffer);
			out.set(strToU8('glTF'), 0);
			view.setUint32(4, 2, true);
			view.setUint32(8, out.length, true);
			view.setUint32(12, jsonChunk.length, true);
			out.set(strToU8('JSON'), 16);
			out.set(jsonChunk, 20);
			view.setUint32(20 + jsonChunk.length, binChunk.length, true);
			out.set(strToU8('BIN\u0000'), 24 + jsonChunk.length);
			out.set(binChunk, 28 + jsonChunk.length);
			return out;
		};
		expect(assetContentIssues(ref('model3d', 'model/gltf-binary'), glb(fakePng('', 30_000, 30_000)), limits).map((issue) => issue.message)).toEqual([
			'the glTF texture images[0] is 30000 x 30000 px (max side 16384)'
		]);
		expect(codes('model3d', 'model/gltf-binary', glb(small))).toEqual([]);
		// KTX2 (KHR_texture_basisu) textures are measured from their header as well.
		const ktx2 = (width: number, height: number): Uint8Array => {
			const out = new Uint8Array(32);
			out.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
			new DataView(out.buffer).setUint32(20, width, true);
			new DataView(out.buffer).setUint32(24, height, true);
			return out;
		};
		expect(codes('model3d', 'model/gltf-binary', glb(ktx2(65_536, 2)))).toEqual(['too_large']);
		expect(codes('model3d', 'model/gltf-binary', glb(ktx2(256, 256)))).toEqual([]);
		// References that do not resolve, and textures that are no image.
		expect(codes('model3d', 'model/gltf+json', gltfJson({ images: [{ bufferView: 3 }] }))).toEqual(['invalid_asset']);
		expect(codes('model3d', 'model/gltf+json', gltfJson({ buffers: [{ byteLength: 4 }], bufferViews: [{ buffer: 0, byteLength: 4 }], images: [{ bufferView: 0 }] }))).toEqual(['invalid_asset']);
		expect(codes('model3d', 'model/gltf+json', dataTexture(strToU8('not an image')))).toEqual(['invalid_asset']);
	});

	it('sniffFormat knows the formats a bundle may carry, and nothing for text', () => {
		expect([PNG, WEBM, MP4, WOFF, WOFF2, TTF].map(sniffFormat)).toEqual(['png', 'ebml', 'mp4', 'woff', 'woff2', 'sfnt']);
		expect(sniffFormat(HTML)).toBeNull();
		expect(sniffFormat(new Uint8Array(0))).toBeNull();
		expect(sniffFormat(zipSync({ a: new Uint8Array(1) }))).toBe('zip');
	});

	it('unpackBundle reports the content issue with the right code (glTF references before limits before mismatches)', async () => {
		const model = strToU8(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'https://evil.example/b.bin', byteLength: 4 }] }));
		const modelName = await assetName(model, 'gltf');
		const json = JSON.stringify(docWith(`asset:${modelName}`, {}, 'model3d', 'model/gltf+json'));
		const error = await reject(buildZip([{ name: 'document.json', data: json }, { name: modelName, data: model }]));
		expect(error.code).toBe('not_self_contained');
		expect(error.issues).toEqual([{ path: 'assets.pic.src', message: 'the glTF refers to a file outside the bundle (buffers[0]: https://evil.example/b.bin)' }]);
		const huge = fakePng('', 50_000, 1);
		const hugeName = await assetName(huge, 'png');
		const big = await reject(buildZip([{ name: 'document.json', data: docJson(`asset:${hugeName}`) }, { name: hugeName, data: huge }]));
		expect([big.code, big.limit]).toEqual(['too_large', 'maxAssetSide']);
	});
});

describe('document-level SSRF (D14): every fetched field must name a bundle file', () => {
	it('refuses every URL form in an asset src', () => {
		const srcs = [
			'https://evil.example/x.png',
			'http://169.254.169.254/latest/meta-data/',
			'//evil.example/x.png',
			'file:///etc/passwd',
			'data:image/png;base64,AAAA',
			'blob:https://app.example/1234',
			'javascript:alert(1)',
			'JAVASCRIPT:alert(1)',
			'ASSET:assets/x.png',
			' asset:assets/x.png',
			'asset:assets/%2e%2e',
			'asset:assets/x.png?u=https://evil.example',
			'asset:assets/x.png#https://evil.example',
			'asset:assets/x y.png',
			'asset:assets/.hidden',
			'asset:assets/-x',
			'asset:assets/\u0430.png',
			'asset:https://evil.example/x.png',
			'asset:assets/https:x'
		];
		for (const src of srcs) expect(selfContainedIssues(docWith(src)).length, src).toBe(1);
		expect(selfContainedIssues(docWith(`asset:${PNG_NAME}`))).toEqual([]);
	});

	it('font faces reference assets by id only; the font asset itself must be bundle-local', () => {
		const font: AssetRef = { id: 'f', kind: 'font', src: 'https://fonts.example/inter.woff2', mime: 'font/woff2' };
		const input = doc([scene('s1', 1000, [text('t', 'hi')])], { assets: { f: font }, fonts: [{ family: 'Inter', weight: 400, style: 'normal', assetId: 'f' }] });
		expect(() => assertSelfContained(input)).toThrow(BundleError);
	});

	it('template values cannot inject URLs: image values must be asset ids, text stays text, and assertSelfContained holds after applying', () => {
		const base = docWith(`asset:${PNG_NAME}`);
		const template: CFDocument = {
			...base,
			variables: { photo: { type: 'image', default: 'pic' }, caption: { type: 'text', default: 'hello' } },
			scenes: [scene('s1', 1000, [image('n1', { var: 'photo' }), text('t', '{{caption}}')])]
		};
		expect(() => applyTemplateVariables(template, { photo: 'https://evil.example/x.png' })).toThrow();
		expect(() => applyTemplateVariables(template, { photo: 'javascript:alert(1)' })).toThrow();
		const applied = applyTemplateVariables(template, { caption: '<img src="https://evil.example/x.png"> url(https://evil.example)' });
		expect(() => assertSelfContained(applied)).not.toThrow();
		expect(applied.assets).toEqual(template.assets);
	});
});

describe('document limits (too_complex)', () => {
	const big = (nodes: Node[]): CFDocument => doc([scene('s1', 1000, nodes)]);

	it('counts nodes (groups included), keyframes (anywhere), text characters, assets and scenes', () => {
		const keyed = rect('r', { opacity: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 1 }] } });
		const group: Node = { id: 'g', type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children: [keyed, text('t', 'abcd')] };
		const input = doc([scene('s1', 1000, [group]), scene('s2', 1000, [rect('r2')], { camera: { rect: { keyframes: [{ atMs: 0, value: { x: 0, y: 0, w: 1, h: 1 } }] } } })]);
		expect(documentCounts(input)).toEqual({ nodes: 4, keyframes: 3, textLength: 4, assets: 0, scenes: 2, audioClips: 0 });
	});

	it('refuses documents over each limit, with the limit named', () => {
		const many = big(Array.from({ length: 11 }, (_, index) => rect(`r${index}`)));
		expect(documentLimitIssues(many, { maxNodes: 10 }).map((issue) => issue.limit)).toEqual(['maxNodes']);
		const keyframes = big([rect('r', { opacity: { keyframes: Array.from({ length: 5 }, (_, index) => ({ atMs: index * 10, value: 1 })) } })]);
		expect(documentLimitIssues(keyframes, { maxKeyframes: 4 }).map((issue) => issue.limit)).toEqual(['maxKeyframes']);
		const long = big([text('a', 'x'.repeat(600)), text('b', 'y'.repeat(600))]);
		let caught: unknown;
		try {
			assertDocumentLimits(long, { maxTextLength: 1000 });
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(BundleError);
		expect([(caught as BundleError).code, (caught as BundleError).limit, (caught as BundleError).message]).toEqual([
			'too_complex',
			'maxTextLength',
			'the document has 1200 characters of text (max 1000)'
		]);
		expect(documentLimitIssues(doc([scene('a', 1000), scene('b', 1000)]), { maxScenes: 1 }).map((issue) => issue.limit)).toEqual(['maxScenes']);
		expect(documentLimitIssues(docWith('asset:assets/x.png'), { maxAssets: 0 }).map((issue) => issue.limit)).toEqual(['maxAssets']);
		// Audio-track clips are no nodes, but each one is a sound source of the render.
		const clip = { assetId: 'pic', startMs: 0, trimInMs: 0, durationMs: 10, volume: 1 };
		const tracks = { ...docWith('asset:assets/x.png', {}, 'audio', 'audio/mpeg'), audioTracks: [{ id: 't1', name: 'Music', clips: [clip, clip] }, { id: 't2', name: 'Fx', clips: [clip] }] };
		expect(documentCounts(tracks).audioClips).toBe(3);
		expect(documentLimitIssues(tracks, { maxAudioClips: 2 }).map((issue) => [issue.limit, issue.message])).toEqual([['maxAudioClips', 'the document has 3 audio clips (max 2)']]);
		expect(documentLimitIssues(tracks)).toEqual([]);
		expect(BUNDLE_LIMITS.maxAudioClips).toBe(5000);
		expect(documentLimitIssues(long)).toEqual([]);
	});

	it('unpackBundle and packBundle apply the document limits', async () => {
		const many = big(Array.from({ length: 3 }, (_, index) => rect(`r${index}`)));
		const error = await reject(buildZip([{ name: 'document.json', data: JSON.stringify(many) }]), { maxNodes: 2 });
		expect([error.code, error.limit]).toEqual(['too_complex', 'maxNodes']);
		const tooMany = big(Array.from({ length: BUNDLE_LIMITS.maxNodes + 1 }, (_, index) => rect(`r${index}`)));
		expect((await rejection(packBundle(tooMany, async () => PNG))).code).toBe('too_complex');
	});

	it('packBundle applies the size limits it is given (asset, document.json, total) before it writes', async () => {
		const input = docWith('https://example.com/x.png');
		const packed = await packBundle(input, async () => PNG);
		// packBundle writes document.json as JSON.stringify of the document unpackBundle returns.
		const documentLength = JSON.stringify((await unpackBundle(packed)).document).length;
		for (const [limits, limit] of [
			[{ maxEntryBytes: PNG.length - 1 }, 'maxEntryBytes'],
			[{ maxDocumentBytes: documentLength - 1 }, 'maxDocumentBytes'],
			[{ maxExpandedBytes: documentLength + PNG.length - 1 }, 'maxExpandedBytes']
		] as const) {
			const error = await rejection(packBundle(input, async () => PNG, { limits }));
			expect([error.code, error.limit], limit).toEqual(['too_large', limit]);
		}
		const entries = await rejection(packBundle(input, async () => PNG, { limits: { maxEntries: 1 } }));
		expect([entries.code, entries.limit]).toEqual(['too_many_entries', 'maxEntries']);
		await expect(packBundle(input, async () => PNG, { limits: { maxEntryBytes: PNG.length, maxDocumentBytes: documentLength, maxExpandedBytes: documentLength + PNG.length } })).resolves.toEqual(packed);
		await expect(packBundle(input, async () => PNG, { limits: { maxNodes: -1 } })).rejects.toThrow(RangeError);
	});
});

describe('packBundle content', () => {
	it('gives a mislabelled raster image the MIME type of its bytes (browsers guess types from file names)', async () => {
		const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0);
		const packed = await packBundle(docWith('https://example.com/photo.png'), async () => jpeg);
		const { document, files } = await unpackBundle(packed);
		expect(document.assets.pic!.mime).toBe('image/jpeg');
		expect([...files.keys()][0]!.endsWith('.jpg')).toBe(true);
	});

	it('refuses to pack what unpackBundle would refuse (HTML as an image, an external glTF)', async () => {
		const html = await rejection(packBundle(docWith('https://example.com/x.png'), async () => strToU8('<html></html>')));
		expect(html.code).toBe('invalid_asset');
		const model = strToU8(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'https://evil.example/b.bin' }] }));
		const gltf = await rejection(packBundle(docWith('https://example.com/m.gltf', {}, 'model3d', 'model/gltf+json'), async () => model));
		expect(gltf.code).toBe('not_self_contained');
	});

	it('checks maxEntryBytes before parsing SVG content and accepts audio/x-wav and audio/wave', async () => {
		let getters = 0;
		const oversizedMalformed = new Uint8Array(2048);
		oversizedMalformed.set(strToU8('<svg><unclosed></svg>'));
		const err = await rejection(
			packBundle(docWith('https://example.com/big.svg', {}, 'svg', 'image/svg+xml'), async () => {
				getters++;
				return oversizedMalformed;
			}, { limits: { maxEntryBytes: 64 } })
		);
		expect(getters).toBe(1);
		expect([err.code, err.limit]).toEqual(['too_large', 'maxEntryBytes']);

		const wavHeader = strToU8('RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x44\xac\x00\x00\x88\x58\x01\x00\x02\x00\x10\x00data\x00\x00\x00\x00');
		for (const mime of ['audio/x-wav', 'audio/wave']) {
			const packed = await packBundle(docWith('https://example.com/a.wav', {}, 'audio', mime), async () => wavHeader);
			const unpacked = await unpackBundle(packed);
			expect([...unpacked.files.keys()][0]!.endsWith('.wav')).toBe(true);
		}
	});
});

describe('crc32 helper of the test writer', () => {
	it('matches the zip CRC of a known vector', () => {
		expect(crc32(strToU8('123456789'))).toBe(0xcbf43926);
	});
});
