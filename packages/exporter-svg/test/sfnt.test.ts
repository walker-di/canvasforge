import { describe, expect, it } from 'vitest';
import { detectFontFormat, readFontTable } from '../src/sfnt.js';
import { findFontFiles, readBytes, woffToSfnt } from './fonts.js';

const interWoff = (): Uint8Array => readBytes(findFontFiles('inter', 'inter-latin-400-normal.woff')[0] as string);

function signature(tag: string, rest = 8): Uint8Array {
	const out = new Uint8Array(4 + rest);
	for (let i = 0; i < 4; i++) out[i] = tag.charCodeAt(i);
	return out;
}

describe('detectFontFormat', () => {
	it('recognises every signature', () => {
		expect(detectFontFormat(new Uint8Array([0, 1, 0, 0, 9]))).toBe('truetype');
		expect(detectFontFormat(signature('true'))).toBe('truetype');
		expect(detectFontFormat(signature('OTTO'))).toBe('opentype-cff');
		expect(detectFontFormat(signature('wOFF'))).toBe('woff');
		expect(detectFontFormat(signature('wOF2'))).toBe('woff2');
		expect(detectFontFormat(signature('ttcf'))).toBe('collection');
		expect(detectFontFormat(signature('abcd'))).toBe('unknown');
		expect(detectFontFormat(new Uint8Array([0x77, 0x4f, 0x46]))).toBe('unknown');
		expect(detectFontFormat(new Uint8Array(0))).toBe('unknown');
	});

	it('detects the real fontsource files', () => {
		expect(detectFontFormat(interWoff())).toBe('woff');
		expect(detectFontFormat(readBytes(findFontFiles('inter', 'inter-latin-400-normal.woff2')[0] as string))).toBe('woff2');
		expect(detectFontFormat(woffToSfnt(interWoff()))).toBe('truetype');
	});
});

describe('readFontTable', () => {
	it('returns the same table bytes from WOFF (decompressed) and from the equivalent TTF', () => {
		const woff = interWoff();
		const ttf = woffToSfnt(woff);
		for (const tag of ['GPOS', 'hhea', 'cmap', 'head']) {
			const fromWoff = readFontTable(woff, tag);
			const fromTtf = readFontTable(ttf, tag);
			expect(fromWoff).toBeDefined();
			expect(fromWoff).toEqual(fromTtf);
		}
		// hhea starts with version 1.0.
		expect([...(readFontTable(woff, 'hhea') as Uint8Array).subarray(0, 4)]).toEqual([0, 1, 0, 0]);
	});

	it('returns undefined for a missing table', () => {
		expect(readFontTable(interWoff(), 'XXXX')).toBeUndefined();
		expect(readFontTable(woffToSfnt(interWoff()), 'kern')).toBeUndefined();
	});

	it('rejects unsupported formats and truncated files', () => {
		expect(() => readFontTable(signature('wOF2', 60), 'GPOS')).toThrow("unsupported font format 'woff2'");
		expect(() => readFontTable(signature('ttcf', 60), 'GPOS')).toThrow("unsupported font format 'collection'");
		expect(() => readFontTable(signature('wOFF', 10), 'GPOS')).toThrow('truncated header');
		const directory = signature('OTTO', 8);
		directory[5] = 3; // numTables = 3, but no records follow
		expect(() => readFontTable(directory, 'GPOS')).toThrow('truncated table directory');
		const woff = interWoff();
		expect(() => readFontTable(woff.subarray(0, 2000), 'GPOS')).toThrow('outside the file');
	});
});
