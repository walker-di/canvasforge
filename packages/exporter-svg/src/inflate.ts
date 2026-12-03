/**
 * Synchronous zlib (RFC 1950) decoding of compressed WOFF 1.0 tables.
 * opentype.js decompresses WOFF internally but does not expose the raw table
 * bytes, and the GPOS reader of this package needs them (see `gpos.ts`).
 * Decoding is done by fflate (no `node:` modules, synchronous); this module
 * adds the checks a font reader needs: an exact output size, decoding into a
 * buffer of that size (so a hostile table cannot expand past it), and the
 * Adler-32 trailer, which fflate does not verify.
 */
import { unzlibSync } from 'fflate';

/** Hard upper bound on a single decompressed WOFF 1.0 font table (32 MiB). */
export const MAX_FONT_TABLE_BYTES = 32 * 1024 * 1024;

/** Adler-32 checksum (RFC 1950 §8). */
export function adler32(data: Uint8Array): number {
	let a = 1;
	let b = 0;
	for (let i = 0; i < data.length; ) {
		// 5552 is the largest block for which the sums cannot overflow (zlib's NMAX).
		const end = Math.min(i + 5552, data.length);
		for (; i < end; i++) {
			a += data[i] as number;
			b += a;
		}
		a %= 65521;
		b %= 65521;
	}
	return ((b << 16) | a) >>> 0;
}

/**
 * Decodes one zlib stream whose decoded size is known (`expectedLength`, the
 * WOFF table's `origLength`). Throws an `Error` on a malformed stream, a size
 * mismatch or a bad checksum; never returns more than `expectedLength` bytes.
 */
export function inflateZlib(data: Uint8Array, expectedLength: number): Uint8Array {
	if (!Number.isInteger(expectedLength) || expectedLength < 0) throw new Error('inflate: expected length must be a non-negative integer');
	if (expectedLength > MAX_FONT_TABLE_BYTES) throw new Error(`inflate: expected length ${expectedLength} exceeds ${MAX_FONT_TABLE_BYTES} byte limit`);
	if (data.length < 6) throw new Error('inflate: zlib stream too short');
	let output: Uint8Array;
	try {
		output = unzlibSync(data, { out: new Uint8Array(expectedLength) });
	} catch (error) {
		throw new Error(`inflate: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (output.length !== expectedLength) throw new Error(`inflate: expected ${expectedLength} bytes, got ${output.length}`);
	const end = data.length - 4;
	const stored = (((data[end] as number) << 24) | ((data[end + 1] as number) << 16) | ((data[end + 2] as number) << 8) | (data[end + 3] as number)) >>> 0;
	// A stream that decodes to more than expectedLength is cut at the buffer's end, so its checksum fails here.
	if (stored !== adler32(output)) throw new Error('inflate: Adler-32 mismatch (corrupt data or wrong expected length)');
	return output;
}
