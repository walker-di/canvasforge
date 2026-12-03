import { constants, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { adler32, inflateZlib, MAX_FONT_TABLE_BYTES } from '../src/inflate.js';
import { findFontFiles, readBytes } from './fonts.js';

/** Deterministic pseudo-random bytes (xorshift32), test data only. */
function noise(length: number, seed: number): Uint8Array {
	const out = new Uint8Array(length);
	let state = seed >>> 0 || 1;
	for (let i = 0; i < length; i++) {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		out[i] = state & 0xff;
	}
	return out;
}

function repetitive(length: number): Uint8Array {
	const text = 'CanvasForge text layout kerning abcabcabc 0123456789 ';
	const out = new Uint8Array(length);
	for (let i = 0; i < length; i++) out[i] = text.charCodeAt(i % text.length) ^ (i % 997 === 0 ? 1 : 0);
	return out;
}

describe('adler32', () => {
	it('matches the RFC 1950 reference values', () => {
		expect(adler32(new Uint8Array(0))).toBe(1);
		expect(adler32(new TextEncoder().encode('Wikipedia'))).toBe(0x11e60398);
	});

	it('stays exact on long inputs (block reduction)', () => {
		const data = new Uint8Array(100000).fill(0xff);
		// Reference computed with the naive per-byte modulo definition.
		let a = 1;
		let b = 0;
		for (const byte of data) {
			a = (a + byte) % 65521;
			b = (b + a) % 65521;
		}
		expect(adler32(data)).toBe((b * 65536 + a) >>> 0);
	});
});

describe('inflateZlib', () => {
	const cases: [string, Uint8Array][] = [
		['empty', new Uint8Array(0)],
		['one byte', new Uint8Array([42])],
		['noise 70000', noise(70000, 7)],
		['repetitive 200000', repetitive(200000)]
	];
	for (const [name, data] of cases) {
		for (const level of [0, 1, 6, 9]) {
			it(`round-trips ${name} at level ${level}`, () => {
				const compressed = new Uint8Array(deflateSync(data, { level }));
				expect(inflateZlib(compressed, data.length)).toEqual(data);
			});
		}
		it(`round-trips ${name} with fixed Huffman blocks`, () => {
			const compressed = new Uint8Array(deflateSync(data, { strategy: constants.Z_FIXED }));
			expect(inflateZlib(compressed, data.length)).toEqual(data);
		});
	}

	it('decodes a real compressed WOFF table (Inter GPOS)', () => {
		const woff = readBytes(findFontFiles('inter', 'inter-latin-400-normal.woff')[0] as string);
		const view = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
		const numTables = view.getUint16(12);
		let decoded = 0;
		for (let i = 0; i < numTables; i++) {
			const record = 44 + i * 20;
			const offset = view.getUint32(record + 4);
			const compLength = view.getUint32(record + 8);
			const origLength = view.getUint32(record + 12);
			if (compLength >= origLength) continue;
			const out = inflateZlib(woff.subarray(offset, offset + compLength), origLength);
			expect(out.length).toBe(origLength);
			decoded++;
		}
		expect(decoded).toBeGreaterThan(3);
	});

	it('rejects a wrong expected length', () => {
		const data = repetitive(1000);
		const compressed = new Uint8Array(deflateSync(data));
		expect(() => inflateZlib(compressed, 999)).toThrow('Adler-32 mismatch');
		expect(() => inflateZlib(compressed, 1001)).toThrow('expected 1001 bytes, got 1000');
		expect(() => inflateZlib(compressed, -1)).toThrow('non-negative integer');
		expect(() => inflateZlib(compressed, 1.5)).toThrow('non-negative integer');
	});

	it('rejects expectedLength above MAX_FONT_TABLE_BYTES before allocating', () => {
		const compressed = new Uint8Array(deflateSync(new Uint8Array([1, 2, 3])));
		expect(() => inflateZlib(compressed, MAX_FONT_TABLE_BYTES + 1)).toThrow('byte limit');
		expect(() => inflateZlib(compressed, 0xffffffff)).toThrow('byte limit');
	});

	it('never returns more than the expected length, even for a stream that expands further', () => {
		const data = new Uint8Array(1_000_000);
		const compressed = new Uint8Array(deflateSync(data, { level: 9 }));
		expect(() => inflateZlib(compressed, 100)).toThrow('inflate:');
	});

	it('rejects bad headers, preset dictionaries and checksums', () => {
		const data = repetitive(500);
		const compressed = new Uint8Array(deflateSync(data));
		expect(() => inflateZlib(compressed.subarray(0, 4), 500)).toThrow('too short');
		const badMethod = compressed.slice();
		badMethod[0] = 0x79;
		expect(() => inflateZlib(badMethod, 500)).toThrow('inflate:');
		const badCheck = compressed.slice();
		badCheck[1] = (badCheck[1] as number) ^ 1;
		expect(() => inflateZlib(badCheck, 500)).toThrow('inflate:');
		// 0x78 0xBB: FDICT set, (0x78 * 256 + 0xBB) % 31 === 0.
		const dict = new Uint8Array([0x78, 0xbb, 0, 0, 0, 1, 0x03, 0x00]);
		expect(() => inflateZlib(dict, 0)).toThrow('inflate:');
		const badAdler = compressed.slice();
		badAdler[badAdler.length - 1] = (badAdler[badAdler.length - 1] as number) ^ 0xff;
		expect(() => inflateZlib(badAdler, 500)).toThrow('Adler-32 mismatch');
	});

	it('rejects truncated data', () => {
		const data = noise(5000, 3);
		const compressed = new Uint8Array(deflateSync(data));
		expect(() => inflateZlib(compressed.subarray(0, 100), 5000)).toThrow('inflate:');
	});
});
