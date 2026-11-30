import { parse } from 'opentype.js';
import { describe, expect, it } from 'vitest';
import { createGposPairKerning } from '../src/gpos.js';
import { readFontTable } from '../src/sfnt.js';
import { findFontFiles, readBytes } from './fonts.js';

/** Big-endian byte writer with forward-patched offsets, for synthetic GPOS tables. */
class Bytes {
	readonly data: number[] = [];
	u16(value: number): this {
		this.data.push((value >> 8) & 0xff, value & 0xff);
		return this;
	}
	i16(value: number): this {
		return this.u16(value & 0xffff);
	}
	u32(value: number): this {
		return this.u16((value >>> 16) & 0xffff).u16(value & 0xffff);
	}
	tag(value: string): this {
		for (let i = 0; i < 4; i++) this.data.push(value.charCodeAt(i));
		return this;
	}
	append(other: Bytes): this {
		this.data.push(...other.data);
		return this;
	}
	get length(): number {
		return this.data.length;
	}
}

/** Coverage format 1 for sorted glyph ids. */
const coverage1 = (glyphs: number[]): Bytes => {
	const out = new Bytes().u16(1).u16(glyphs.length);
	for (const glyph of glyphs) out.u16(glyph);
	return out;
};

/** PairPos format 1, value formats `vf1`/`vf2` = XAdvance only (0x4) or none (0). */
function pairPos1(left: number, pairs: [second: number, x1: number, x2?: number][], vf2 = 0): Bytes {
	const headerSize = 12;
	const pairSet = new Bytes().u16(pairs.length);
	for (const [second, x1, x2] of pairs) {
		pairSet.u16(second).i16(x1);
		if (vf2) pairSet.i16(x2 ?? 0);
	}
	const coverage = coverage1([left]);
	return new Bytes()
		.u16(1)
		.u16(headerSize + pairSet.length)
		.u16(0x4)
		.u16(vf2)
		.u16(1)
		.u16(headerSize)
		.append(pairSet)
		.append(coverage);
}

/** PairPos format 2: classDef1 (format 2 ranges) and classDef2 (format 1), XAdvance on value1 and value2. */
function pairPos2(options: {
	covered: [start: number, end: number];
	class1: [start: number, end: number, cls: number][];
	class2Start: number;
	class2: number[];
	class1Count: number;
	class2Count: number;
	values: [x1: number, x2: number][];
}): Bytes {
	const records = new Bytes();
	for (const [x1, x2] of options.values) records.i16(x1).i16(x2);
	const headerSize = 16;
	const classDef1 = new Bytes().u16(2).u16(options.class1.length);
	for (const [start, end, cls] of options.class1) classDef1.u16(start).u16(end).u16(cls);
	const classDef2 = new Bytes().u16(1).u16(options.class2Start).u16(options.class2.length);
	for (const cls of options.class2) classDef2.u16(cls);
	const coverage = new Bytes().u16(2).u16(1).u16(options.covered[0]).u16(options.covered[1]).u16(0);
	const coverageOffset = headerSize + records.length;
	const classDef1Offset = coverageOffset + coverage.length;
	const classDef2Offset = classDef1Offset + classDef1.length;
	return new Bytes()
		.u16(2)
		.u16(coverageOffset)
		.u16(0x4)
		.u16(0x4)
		.u16(classDef1Offset)
		.u16(classDef2Offset)
		.u16(options.class1Count)
		.u16(options.class2Count)
		.append(records)
		.append(coverage)
		.append(classDef1)
		.append(classDef2);
}

/** Wrap a subtable in an ExtensionPos (type 9) subtable. */
function extension(subtable: Bytes, extensionType = 2): Bytes {
	return new Bytes().u16(1).u16(extensionType).u32(8).append(subtable);
}

interface LookupSpec {
	type: number;
	subtables: Bytes[];
}

/** A complete GPOS table with one script, one LangSys and one feature (`featureTag`) using `featureLookups`. */
function gposTable(lookups: LookupSpec[], featureLookups: number[], options: { scriptTag?: string; featureTag?: string; defaultLangSys?: boolean } = {}): Uint8Array {
	const langSys = new Bytes().u16(0).u16(0xffff).u16(1).u16(0);
	const script = new Bytes();
	if (options.defaultLangSys === false) script.u16(0).u16(1).tag('ENG ').u16(10).append(langSys);
	else script.u16(4).u16(0).append(langSys);
	const scriptList = new Bytes()
		.u16(1)
		.tag(options.scriptTag ?? 'DFLT')
		.u16(8)
		.append(script);
	const feature = new Bytes().u16(0).u16(featureLookups.length);
	for (const index of featureLookups) feature.u16(index);
	const featureList = new Bytes()
		.u16(1)
		.tag(options.featureTag ?? 'kern')
		.u16(8)
		.append(feature);
	const lookupBodies = lookups.map((lookup) => {
		const header = 6 + lookup.subtables.length * 2;
		const body = new Bytes().u16(lookup.type).u16(0).u16(lookup.subtables.length);
		let offset = header;
		for (const subtable of lookup.subtables) {
			body.u16(offset);
			offset += subtable.length;
		}
		for (const subtable of lookup.subtables) body.append(subtable);
		return body;
	});
	const lookupList = new Bytes().u16(lookups.length);
	let offset = 2 + lookups.length * 2;
	for (const body of lookupBodies) {
		lookupList.u16(offset);
		offset += body.length;
	}
	for (const body of lookupBodies) lookupList.append(body);
	const header = 10;
	const table = new Bytes()
		.u16(1)
		.u16(0)
		.u16(header)
		.u16(header + scriptList.length)
		.u16(header + scriptList.length + featureList.length)
		.append(scriptList)
		.append(featureList)
		.append(lookupList);
	return new Uint8Array(table.data);
}

describe('createGposPairKerning (synthetic tables)', () => {
	it('reads PairPos format 1 (direct lookup)', () => {
		const kern = createGposPairKerning(gposTable([{ type: 2, subtables: [pairPos1(10, [[20, -50], [30, 25]])] }], [0]));
		expect(kern).toBeDefined();
		expect(kern?.(10, 20)).toBe(-50);
		expect(kern?.(10, 30)).toBe(25);
		expect(kern?.(10, 21)).toBe(0);
		expect(kern?.(11, 20)).toBe(0);
	});

	it('adds value2 xAdvance in format 1', () => {
		const kern = createGposPairKerning(gposTable([{ type: 2, subtables: [pairPos1(10, [[20, -50, -7]], 0x4)] }], [0]));
		expect(kern?.(10, 20)).toBe(-57);
	});

	it('reads PairPos format 2 with class 0 and range class definitions', () => {
		const table = gposTable(
			[
				{
					type: 2,
					subtables: [
						pairPos2({
							covered: [5, 9],
							class1: [[5, 6, 1]], // 5..6 -> class 1, 7..9 -> class 0
							class2Start: 20,
							class2: [1, 1, 0], // 20, 21 -> class 1; 22 and others -> class 0
							class1Count: 2,
							class2Count: 2,
							values: [
								[-1, 0], // class1 0 x class2 0
								[-2, -3], // 0 x 1
								[-10, 0], // 1 x 0
								[-20, 4] // 1 x 1
							]
						})
					]
				}
			],
			[0]
		);
		const kern = createGposPairKerning(table);
		expect(kern?.(5, 20)).toBe(-16);
		expect(kern?.(6, 21)).toBe(-16);
		expect(kern?.(5, 22)).toBe(-10);
		expect(kern?.(5, 99)).toBe(-10);
		expect(kern?.(7, 20)).toBe(-5);
		expect(kern?.(9, 99)).toBe(-1);
		expect(kern?.(4, 20)).toBe(0);
		expect(kern?.(10, 20)).toBe(0);
	});

	it('follows extension (type 9) lookups that opentype.js skips', () => {
		const kern = createGposPairKerning(gposTable([{ type: 9, subtables: [extension(pairPos1(3, [[4, -140]]))] }], [0]));
		expect(kern?.(3, 4)).toBe(-140);
	});

	it('uses the first matching subtable of a lookup and sums across lookups', () => {
		const table = gposTable(
			[
				{ type: 2, subtables: [pairPos1(1, [[2, -10]]), pairPos1(1, [[2, -99], [3, -30]])] },
				{ type: 9, subtables: [extension(pairPos1(1, [[2, -5]]))] }
			],
			[1, 0]
		);
		const kern = createGposPairKerning(table);
		expect(kern?.(1, 2)).toBe(-15);
		// Not listed in the first subtable: falls through to the second.
		expect(kern?.(1, 3)).toBe(-30);
	});

	it('ignores non-pair lookups and extensions of other types', () => {
		const single = new Bytes().u16(1).u16(2).u16(0x4).i16(-500).append(coverage1([1]));
		const table = gposTable(
			[
				{ type: 1, subtables: [single] },
				{ type: 9, subtables: [extension(pairPos1(1, [[2, -77]]), 1)] }
			],
			[0, 1]
		);
		expect(createGposPairKerning(table)).toBeUndefined();
	});

	it('returns undefined without a kern feature', () => {
		expect(createGposPairKerning(gposTable([{ type: 2, subtables: [pairPos1(1, [[2, -10]])] }], [0], { featureTag: 'mark' }))).toBeUndefined();
		expect(createGposPairKerning(gposTable([], []))).toBeUndefined();
	});

	it('uses another script and a non-default LangSys when DFLT has none', () => {
		const table = gposTable([{ type: 2, subtables: [pairPos1(1, [[2, -12]])] }], [0], { scriptTag: 'cyrl', defaultLangSys: false });
		expect(createGposPairKerning(table)?.(1, 2)).toBe(-12);
	});

	it('rejects truncated tables and unknown versions', () => {
		const table = gposTable([{ type: 2, subtables: [pairPos1(1, [[2, -10]])] }], [0]);
		expect(() => createGposPairKerning(table.subarray(0, 30))).toThrow('GPOS: table is truncated');
		const version = table.slice();
		version[1] = 2;
		expect(() => createGposPairKerning(version)).toThrow('unsupported major version 2');
		const badCoverage = table.slice();
		// Corrupt the coverage format (last 6 bytes are the coverage table: format, count, glyph).
		badCoverage[badCoverage.length - 5] = 7;
		expect(() => createGposPairKerning(badCoverage)).toThrow('unknown coverage format 7');
	});

	it('rejects subtables whose coverage, pair sets or class data lie outside the table at creation', () => {
		// Patch a 16-bit field of the table.
		const patch = (table: Uint8Array, at: number, value: number): Uint8Array => {
			const copy = table.slice();
			copy[at] = (value >> 8) & 0xff;
			copy[at + 1] = value & 0xff;
			return copy;
		};
		const f1Sub = pairPos1(1, [[2, -10]]);
		const f1 = gposTable([{ type: 2, subtables: [f1Sub] }], [0]);
		const f1Start = f1.length - f1Sub.length;
		// Coverage offset outside the table.
		expect(() => createGposPairKerning(patch(f1, f1Start + 2, 0x7000))).toThrow('GPOS: table is truncated');
		// PairSet offset outside the table.
		expect(() => createGposPairKerning(patch(f1, f1Start + 10, 0x7000))).toThrow('GPOS: table is truncated');
		// PairSet record count larger than the data.
		expect(() => createGposPairKerning(patch(f1, f1Start + 12, 50))).toThrow('GPOS: table is truncated');
		// Coverage glyph count larger than the data.
		expect(() => createGposPairKerning(patch(f1, f1.length - 4, 40))).toThrow('GPOS: table is truncated');
		const f2Sub = pairPos2({
			covered: [5, 6],
			class1: [[5, 6, 1]],
			class2Start: 20,
			class2: [1],
			class1Count: 2,
			class2Count: 2,
			values: [
				[0, 0],
				[0, 0],
				[0, 0],
				[-20, 4]
			]
		});
		const f2 = gposTable([{ type: 2, subtables: [f2Sub] }], [0]);
		const f2Start = f2.length - f2Sub.length;
		expect(createGposPairKerning(f2)?.(5, 20)).toBe(-16);
		expect(() => createGposPairKerning(patch(f2, f2Start + 2, 0x7000))).toThrow('GPOS: table is truncated');
		expect(() => createGposPairKerning(patch(f2, f2Start + 8, 0x7000))).toThrow('GPOS: table is truncated');
		expect(() => createGposPairKerning(patch(f2, f2Start + 10, 0x7000))).toThrow('GPOS: table is truncated');
		// class1Count * class2Count records beyond the table.
		expect(() => createGposPairKerning(patch(f2, f2Start + 12, 400))).toThrow('GPOS: table is truncated');
		// Unknown ClassDef format.
		const classDef1 = f2Start + ((f2[f2Start + 8] as number) << 8) + (f2[f2Start + 9] as number);
		expect(() => createGposPairKerning(patch(f2, classDef1, 9))).toThrow('unknown class definition format 9');
	});
});

describe('createGposPairKerning (real fonts)', () => {
	const load = (pkg: string, glob: string): { bytes: Uint8Array; font: ReturnType<typeof parse> } => {
		const bytes = readBytes(findFontFiles(pkg, glob)[0] as string);
		return { bytes, font: parse(bytes.slice().buffer) };
	};

	it('reads Inter kerning from extension lookups (HarfBuzz reference values)', () => {
		const { bytes, font } = load('inter', 'inter-latin-400-normal.woff');
		const kern = createGposPairKerning(readFontTable(bytes, 'GPOS') as Uint8Array);
		const id = (char: string): number => font.charToGlyphIndex(char);
		// hb-shape (kern on, liga/calt off) on the same file: AV 2686 vs 2826 without kern; To 1162+1228 vs 1322+1228.
		expect(kern?.(id('A'), id('V'))).toBe(-140);
		expect(kern?.(id('T'), id('o'))).toBe(-160);
		// opentype.js cannot see these pairs.
		expect(font.getKerningValue(id('A'), id('V'))).toBe(0);
	});

	it('agrees with opentype.js on fonts whose kerning it can read (Noto Sans JP latin)', () => {
		const { bytes, font } = load('noto-sans-jp', 'noto-sans-jp-latin-400-normal.woff');
		const kern = createGposPairKerning(readFontTable(bytes, 'GPOS') as Uint8Array);
		for (const pair of ['AV', 'To', 'Te', 'LT', 'VA', 'Wa', 'Yo', 'AT', 'He', 'r.', 'ff']) {
			const left = font.charToGlyphIndex(pair[0] as string);
			const right = font.charToGlyphIndex(pair[1] as string);
			expect(kern?.(left, right), pair).toBe(font.getKerningValue(left, right));
		}
		expect(kern?.(font.charToGlyphIndex('A'), font.charToGlyphIndex('V'))).toBe(-18);
	});
});
