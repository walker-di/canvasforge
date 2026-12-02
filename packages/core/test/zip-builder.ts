/**
 * A raw zip writer for the bundle security tests (CF-405): every header field can be set or made to
 * lie, so malicious archives are generated in the tests instead of being checked in as binary blobs.
 * Defaults write a plain, valid archive like `packBundle` does (stored, no extras, no comments).
 */
import { deflateSync, strToU8 } from 'fflate';
import { sha256Hex } from '../src/index.js';

/** One entry of {@link buildZip}. Every override applies to both headers unless a `local*` variant is given. */
export interface RawEntry {
	name: string | Uint8Array;
	data?: Uint8Array | string;
	/** 0 stored (default), 8 deflate (the data is deflated), anything else is written as is with the raw data. */
	method?: number;
	/** Bytes written as the entry's data instead of the stored or deflated `data` (CRC-32 and size still describe `data`). */
	compressed?: Uint8Array;
	flags?: number;
	/** Flags of the local header only. */
	localFlags?: number;
	/** Method of the local header only. */
	localMethod?: number;
	/** Name of the local header only. */
	localName?: string | Uint8Array;
	crc?: number;
	size?: number;
	compressedSize?: number;
	/** Local header CRC / sizes (default: the central values, or 0 with a data descriptor). */
	localCrc?: number;
	localSize?: number;
	localCompressedSize?: number;
	/** Write a data descriptor after the data (sets flag 3): `signed` with its signature, `unsigned` without. */
	descriptor?: 'signed' | 'unsigned';
	/** Values written into the descriptor (default the real ones). */
	descriptorValues?: { crc?: number; compressedSize?: number; size?: number };
	extra?: Uint8Array;
	localExtra?: Uint8Array;
	comment?: string;
	/** "Version made by" (high byte = host system, 3 = Unix). */
	madeBy?: number;
	externalAttributes?: number;
	diskStart?: number;
	/** Point the central record at another entry's local header (by index) instead of its own. */
	localOffsetOf?: number;
	/** Add this many bytes to the central record's local header offset. */
	localOffsetDelta?: number;
}

/** Archive-level options of {@link buildZip}. */
export interface RawZipOptions {
	/** Bytes written before the first entry. */
	prepend?: Uint8Array;
	/** Whether offsets account for `prepend` (a self-extractor style polyglot) or not. */
	adjustOffsets?: boolean;
	/** Bytes between the entries and the central directory. */
	gap?: Uint8Array;
	/** Bytes after the last central record, counted in the directory size (hidden inside the central directory). */
	directoryPadding?: Uint8Array;
	/** Bytes after the end record (not counted as a comment). */
	append?: Uint8Array;
	comment?: Uint8Array | string;
	/** Override the end record's entry counts / sizes / disk numbers. */
	count?: number;
	diskEntries?: number;
	directorySize?: number;
	directoryOffsetDelta?: number;
	disk?: number;
	/** Write a zip64 end-of-central-directory locator before the end record. */
	zip64Locator?: boolean;
}

const bytesOf = (value: string | Uint8Array): Uint8Array => (typeof value === 'string' ? strToU8(value) : value);

let table: Uint32Array | undefined;
/** CRC-32 as zip uses it. */
export function crc32(bytes: Uint8Array): number {
	if (!table) {
		table = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			table[n] = c >>> 0;
		}
	}
	let crc = 0xffffffff;
	for (const byte of bytes) crc = table[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

class Writer {
	private chunks: Uint8Array[] = [];
	length = 0;
	bytes(data: Uint8Array): void {
		this.chunks.push(data);
		this.length += data.length;
	}
	u16(value: number): void {
		this.bytes(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff));
	}
	u32(value: number): void {
		this.bytes(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff));
	}
	concat(): Uint8Array {
		const out = new Uint8Array(this.length);
		let offset = 0;
		for (const chunk of this.chunks) {
			out.set(chunk, offset);
			offset += chunk.length;
		}
		return out;
	}
}

/** Build a zip archive from raw entries. */
export function buildZip(entries: readonly RawEntry[], options: RawZipOptions = {}): Uint8Array {
	const out = new Writer();
	const prepend = options.prepend ?? new Uint8Array(0);
	out.bytes(prepend);
	const base = options.adjustOffsets === false ? prepend.length : 0;
	const localOffsets: number[] = [];
	const prepared = entries.map((entry) => {
		const raw = bytesOf(entry.data ?? new Uint8Array(0));
		const method = entry.method ?? 0;
		const stored = entry.compressed ?? (method === 8 ? deflateSync(raw, { level: 9 }) : raw);
		const flags = (entry.flags ?? (typeof entry.name !== 'string' || /^[\x20-\x7e]*$/u.test(entry.name) ? 0 : 0x0800)) | (entry.descriptor ? 0x0008 : 0);
		return {
			entry,
			raw,
			stored,
			method,
			flags,
			name: bytesOf(entry.name),
			crc: entry.crc ?? crc32(raw),
			size: entry.size ?? raw.length,
			compressedSize: entry.compressedSize ?? stored.length
		};
	});
	for (const item of prepared) {
		const { entry } = item;
		localOffsets.push(out.length - base);
		const localName = entry.localName !== undefined ? bytesOf(entry.localName) : item.name;
		const localExtra = entry.localExtra ?? new Uint8Array(0);
		out.u32(0x04034b50);
		out.u16(20);
		out.u16(entry.localFlags ?? item.flags);
		out.u16(entry.localMethod ?? item.method);
		out.u16(0); // time
		out.u16(((2026 - 1980) << 9) | (1 << 5) | 1);
		out.u32(entry.localCrc ?? (entry.descriptor ? 0 : item.crc));
		out.u32(entry.localCompressedSize ?? (entry.descriptor ? 0 : item.compressedSize));
		out.u32(entry.localSize ?? (entry.descriptor ? 0 : item.size));
		out.u16(localName.length);
		out.u16(localExtra.length);
		out.bytes(localName);
		out.bytes(localExtra);
		out.bytes(item.stored);
		if (entry.descriptor) {
			if (entry.descriptor === 'signed') out.u32(0x08074b50);
			out.u32(entry.descriptorValues?.crc ?? item.crc);
			out.u32(entry.descriptorValues?.compressedSize ?? item.compressedSize);
			out.u32(entry.descriptorValues?.size ?? item.size);
		}
	}
	if (options.gap) out.bytes(options.gap);
	const directoryOffset = out.length - base;
	prepared.forEach((item, index) => {
		const { entry } = item;
		const extra = entry.extra ?? new Uint8Array(0);
		const comment = bytesOf(entry.comment ?? '');
		out.u32(0x02014b50);
		out.u16(entry.madeBy ?? 20);
		out.u16(20);
		out.u16(item.flags);
		out.u16(item.method);
		out.u16(0);
		out.u16(((2026 - 1980) << 9) | (1 << 5) | 1);
		out.u32(item.crc);
		out.u32(item.compressedSize);
		out.u32(item.size);
		out.u16(item.name.length);
		out.u16(extra.length);
		out.u16(comment.length);
		out.u16(entry.diskStart ?? 0);
		out.u16(0);
		out.u32(entry.externalAttributes ?? 0);
		out.u32((entry.localOffsetOf !== undefined ? localOffsets[entry.localOffsetOf]! : localOffsets[index]!) + (entry.localOffsetDelta ?? 0));
		out.bytes(item.name);
		out.bytes(extra);
		out.bytes(comment);
	});
	if (options.directoryPadding) out.bytes(options.directoryPadding);
	const directorySize = out.length - base - directoryOffset;
	if (options.zip64Locator) {
		out.u32(0x07064b50);
		out.u32(0);
		out.u32(0);
		out.u32(0);
		out.u32(1);
	}
	const comment = bytesOf(options.comment ?? '');
	out.u32(0x06054b50);
	out.u16(options.disk ?? 0);
	out.u16(options.disk ?? 0);
	out.u16(options.diskEntries ?? options.count ?? entries.length);
	out.u16(options.count ?? entries.length);
	out.u32(options.directorySize ?? directorySize);
	out.u32(directoryOffset + (options.directoryOffsetDelta ?? 0));
	out.u16(comment.length);
	out.bytes(comment);
	if (options.append) out.bytes(options.append);
	return out.concat();
}

/** `assets/<sha256>.<ext>` of `bytes`, the name bundles use. */
export async function assetName(bytes: Uint8Array, ext: string): Promise<string> {
	return `assets/${await sha256Hex(bytes)}.${ext}`;
}

/** A PNG header (signature + IHDR of `width` x `height`) followed by `tag`: enough for every header check, never decoded. */
export function fakePng(tag = '', width = 1, height = 1): Uint8Array {
	const head = new Uint8Array(33);
	head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	const view = new DataView(head.buffer);
	view.setUint32(16, width);
	view.setUint32(20, height);
	head.set([8, 6, 0, 0, 0], 24);
	const tail = strToU8(tag);
	const out = new Uint8Array(head.length + tail.length);
	out.set(head);
	out.set(tail, head.length);
	return out;
}

/** Concatenate byte arrays. */
export function concat(...parts: (Uint8Array | string)[]): Uint8Array {
	const arrays = parts.map(bytesOf);
	const out = new Uint8Array(arrays.reduce((sum, part) => sum + part.length, 0));
	let offset = 0;
	for (const part of arrays) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}
