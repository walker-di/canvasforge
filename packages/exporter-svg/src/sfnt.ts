import { inflateZlib, MAX_FONT_TABLE_BYTES } from './inflate.js';

/** Container format of a font file, from its first four bytes. */
export type FontFormat = 'truetype' | 'opentype-cff' | 'woff' | 'woff2' | 'collection' | 'unknown';

/**
 * Detect the container format from the file signature: `0x00010000` or
 * `'true'` = TrueType, `'OTTO'` = OpenType/CFF, `'wOFF'` = WOFF 1.0,
 * `'wOF2'` = WOFF 2.0, `'ttcf'` = TrueType collection. Fewer than four bytes
 * or any other signature is `'unknown'`.
 */
export function detectFontFormat(bytes: Uint8Array): FontFormat {
	if (bytes.length < 4) return 'unknown';
	const tag = String.fromCharCode(bytes[0] as number, bytes[1] as number, bytes[2] as number, bytes[3] as number);
	if (tag === '\u0000\u0001\u0000\u0000' || tag === 'true') return 'truetype';
	if (tag === 'OTTO') return 'opentype-cff';
	if (tag === 'wOFF') return 'woff';
	if (tag === 'wOF2') return 'woff2';
	if (tag === 'ttcf') return 'collection';
	return 'unknown';
}

/**
 * Raw bytes of the named table (4-character tag, e.g. `'GPOS'`) of an sfnt
 * (TrueType / OpenType) or WOFF 1.0 file, decompressed when the WOFF entry is
 * compressed. The returned array is a view into `bytes` for uncompressed
 * tables and a new array otherwise.
 *
 * @returns `undefined` when the file has no such table.
 * @throws Error for other formats (WOFF2, collections, unknown) and when the
 *   table directory or a table lies outside the file or fails to decompress.
 */
export function readFontTable(bytes: Uint8Array, tag: string): Uint8Array | undefined {
	const format = detectFontFormat(bytes);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const woff = format === 'woff';
	if (!woff && format !== 'truetype' && format !== 'opentype-cff') throw new Error(`font table reader: unsupported font format '${format}'`);
	const headerSize = woff ? 44 : 12;
	const recordSize = woff ? 20 : 16;
	if (bytes.length < headerSize) throw new Error('font table reader: truncated header');
	const numTables = view.getUint16(woff ? 12 : 4);
	if (headerSize + numTables * recordSize > bytes.length) throw new Error('font table reader: truncated table directory');
	for (let i = 0; i < numTables; i++) {
		const record = headerSize + i * recordSize;
		const recordTag = String.fromCharCode(
			bytes[record] as number,
			bytes[record + 1] as number,
			bytes[record + 2] as number,
			bytes[record + 3] as number
		);
		if (recordTag !== tag) continue;
		const offset = view.getUint32(record + (woff ? 4 : 8));
		const length = view.getUint32(record + (woff ? 8 : 12));
		if (offset + length > bytes.length) throw new Error(`font table reader: table '${tag}' lies outside the file`);
		const stored = bytes.subarray(offset, offset + length);
		if (!woff) return stored;
		const originalLength = view.getUint32(record + 12);
		if (originalLength > MAX_FONT_TABLE_BYTES) throw new Error(`font table reader: table '${tag}' exceeds ${MAX_FONT_TABLE_BYTES} byte limit`);
		if (length === originalLength) return stored;
		if (length > originalLength) throw new Error(`font table reader: table '${tag}' is larger compressed than uncompressed`);
		return inflateZlib(stored, originalLength);
	}
	return undefined;
}
