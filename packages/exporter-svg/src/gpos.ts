/**
 * GPOS pair kerning reader (OpenType `kern` feature, lookup type 2 "pair
 * adjustment", formats 1 and 2, including lookups wrapped in type 9
 * "extension positioning").
 *
 * opentype.js 1.3.5 skips extension lookups entirely ("GPOS Lookup 9 not
 * supported"), and fonts such as Inter keep all of their kerning there, so
 * `Font.getKerningValue` returns 0 for every pair of those fonts. This reader
 * works on the raw GPOS bytes instead.
 *
 * Semantics (chosen to match shaping engines for two adjacent base glyphs):
 * - Script: `DFLT` when present, else `latn`, else the first script; its
 *   default LangSys, else its first LangSys. Every `kern` feature referenced
 *   by that LangSys (including its required feature) contributes lookups.
 * - Lookups are applied in LookupList order; each lookup contributes the
 *   value of the FIRST subtable that matches the pair (format 1: the left
 *   glyph is covered and the pair is listed; format 2: the left glyph is
 *   covered and both classes are in range, class 0 included) and the values
 *   of all lookups are summed.
 * - The value is `value1.xAdvance + value2.xAdvance` in font units.
 *   Placement and device adjustments are ignored (they do not change the
 *   advance at the layout's precision), as are lookup flags and contextual
 *   kerning (type 8).
 */

/** Kerning of the pair `(left, right)` (glyph ids) in font units. */
export type PairKerning = (left: number, right: number) => number;

interface PairSubtable {
	format: 1 | 2;
	/** Absolute offset of the subtable in the GPOS table. */
	offset: number;
	coverage: number;
	valueFormat1: number;
	valueFormat2: number;
}

function tagAt(view: DataView, offset: number): string {
	return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

function popcount8(value: number): number {
	let count = 0;
	for (let bit = 0; bit < 8; bit++) if (value & (1 << bit)) count++;
	return count;
}

/** Size in bytes of a ValueRecord with this format. */
function valueRecordSize(valueFormat: number): number {
	return 2 * popcount8(valueFormat & 0xff);
}

/** xAdvance of the ValueRecord at `offset`, 0 when the format has none. */
function valueXAdvance(view: DataView, offset: number, valueFormat: number): number {
	if ((valueFormat & 0x4) === 0) return 0;
	return view.getInt16(offset + 2 * popcount8(valueFormat & 0x3));
}

/** Coverage index of `glyph` in the Coverage table at `offset`, or -1. */
function coverageIndex(view: DataView, offset: number, glyph: number): number {
	const format = view.getUint16(offset);
	if (format === 1) {
		let low = 0;
		let high = view.getUint16(offset + 2) - 1;
		while (low <= high) {
			const mid = (low + high) >> 1;
			const value = view.getUint16(offset + 4 + mid * 2);
			if (value === glyph) return mid;
			if (value < glyph) low = mid + 1;
			else high = mid - 1;
		}
		return -1;
	}
	if (format === 2) {
		let low = 0;
		let high = view.getUint16(offset + 2) - 1;
		while (low <= high) {
			const mid = (low + high) >> 1;
			const record = offset + 4 + mid * 6;
			const start = view.getUint16(record);
			const end = view.getUint16(record + 2);
			if (glyph < start) high = mid - 1;
			else if (glyph > end) low = mid + 1;
			else return view.getUint16(record + 4) + glyph - start;
		}
		return -1;
	}
	throw new Error(`GPOS: unknown coverage format ${format}`);
}

/** Class of `glyph` in the ClassDef table at `offset` (0 when unlisted). */
function glyphClass(view: DataView, offset: number, glyph: number): number {
	const format = view.getUint16(offset);
	if (format === 1) {
		const startGlyph = view.getUint16(offset + 2);
		const count = view.getUint16(offset + 4);
		const index = glyph - startGlyph;
		return index >= 0 && index < count ? view.getUint16(offset + 6 + index * 2) : 0;
	}
	if (format === 2) {
		let low = 0;
		let high = view.getUint16(offset + 2) - 1;
		while (low <= high) {
			const mid = (low + high) >> 1;
			const record = offset + 4 + mid * 6;
			const start = view.getUint16(record);
			const end = view.getUint16(record + 2);
			if (glyph < start) high = mid - 1;
			else if (glyph > end) low = mid + 1;
			else return view.getUint16(record + 4);
		}
		return 0;
	}
	throw new Error(`GPOS: unknown class definition format ${format}`);
}

/** Value of one subtable for the pair, or `undefined` when it does not match. */
function subtableValue(view: DataView, subtable: PairSubtable, left: number, right: number): number | undefined {
	const covered = coverageIndex(view, subtable.coverage, left);
	if (covered < 0) return undefined;
	const size1 = valueRecordSize(subtable.valueFormat1);
	const size2 = valueRecordSize(subtable.valueFormat2);
	const base = subtable.offset;
	if (subtable.format === 1) {
		if (covered >= view.getUint16(base + 8)) return undefined;
		const pairSet = base + view.getUint16(base + 10 + covered * 2);
		const recordSize = 2 + size1 + size2;
		let low = 0;
		let high = view.getUint16(pairSet) - 1;
		while (low <= high) {
			const mid = (low + high) >> 1;
			const record = pairSet + 2 + mid * recordSize;
			const second = view.getUint16(record);
			if (second === right) {
				return (
					valueXAdvance(view, record + 2, subtable.valueFormat1) + valueXAdvance(view, record + 2 + size1, subtable.valueFormat2)
				);
			}
			if (second < right) low = mid + 1;
			else high = mid - 1;
		}
		return undefined;
	}
	const class1 = glyphClass(view, base + view.getUint16(base + 8), left);
	const class2 = glyphClass(view, base + view.getUint16(base + 10), right);
	const class1Count = view.getUint16(base + 12);
	const class2Count = view.getUint16(base + 14);
	if (class1 >= class1Count || class2 >= class2Count) return undefined;
	const record = base + 16 + (class1 * class2Count + class2) * (size1 + size2);
	return valueXAdvance(view, record, subtable.valueFormat1) + valueXAdvance(view, record + size1, subtable.valueFormat2);
}

function readPairSubtable(view: DataView, offset: number): PairSubtable | undefined {
	const format = view.getUint16(offset);
	if (format !== 1 && format !== 2) return undefined;
	return {
		format,
		offset,
		coverage: offset + view.getUint16(offset + 2),
		valueFormat1: view.getUint16(offset + 4),
		valueFormat2: view.getUint16(offset + 6)
	};
}

/** Throw a RangeError (reported as "table is truncated") unless `[offset, offset + length)` lies in the table. */
function requireRange(view: DataView, offset: number, length: number): void {
	if (offset < 0 || offset + length > view.byteLength) throw new RangeError('GPOS: out of bounds');
}

/** Check that the Coverage table at `offset` has a known format and lies in the table. */
function validateCoverage(view: DataView, offset: number): void {
	const format = view.getUint16(offset);
	if (format !== 1 && format !== 2) throw new Error(`GPOS: unknown coverage format ${format}`);
	requireRange(view, offset, 4 + view.getUint16(offset + 2) * (format === 1 ? 2 : 6));
}

/** Check that the ClassDef table at `offset` has a known format and lies in the table. */
function validateClassDef(view: DataView, offset: number): void {
	const format = view.getUint16(offset);
	if (format === 1) requireRange(view, offset, 6 + view.getUint16(offset + 4) * 2);
	else if (format === 2) requireRange(view, offset, 4 + view.getUint16(offset + 2) * 6);
	else throw new Error(`GPOS: unknown class definition format ${format}`);
}

/**
 * Check, once at build time, every offset and array that `subtableValue` can
 * dereference, so a malformed subtable fails at font load instead of in the
 * middle of a later lookup.
 */
function validatePairSubtable(view: DataView, subtable: PairSubtable): void {
	validateCoverage(view, subtable.coverage);
	const base = subtable.offset;
	const size1 = valueRecordSize(subtable.valueFormat1);
	const size2 = valueRecordSize(subtable.valueFormat2);
	if (subtable.format === 1) {
		const pairSetCount = view.getUint16(base + 8);
		requireRange(view, base, 10 + pairSetCount * 2);
		const recordSize = 2 + size1 + size2;
		for (let i = 0; i < pairSetCount; i++) {
			const pairSet = base + view.getUint16(base + 10 + i * 2);
			requireRange(view, pairSet, 2 + view.getUint16(pairSet) * recordSize);
		}
		return;
	}
	requireRange(view, base, 16);
	validateClassDef(view, base + view.getUint16(base + 8));
	validateClassDef(view, base + view.getUint16(base + 10));
	requireRange(view, base, 16 + view.getUint16(base + 12) * view.getUint16(base + 14) * (size1 + size2));
}

/** Lookup indices of the `kern` features of the chosen script/LangSys, ascending. */
function kernLookupIndices(view: DataView): number[] {
	const scriptList = view.getUint16(4);
	const featureList = view.getUint16(6);
	if (scriptList === 0 || featureList === 0) return [];
	const scriptCount = view.getUint16(scriptList);
	if (scriptCount === 0) return [];
	let chosen = -1;
	for (const wanted of ['DFLT', 'latn']) {
		for (let i = 0; i < scriptCount && chosen < 0; i++) {
			if (tagAt(view, scriptList + 2 + i * 6) === wanted) chosen = i;
		}
		if (chosen >= 0) break;
	}
	if (chosen < 0) chosen = 0;
	const script = scriptList + view.getUint16(scriptList + 2 + chosen * 6 + 4);
	let langSys = view.getUint16(script);
	if (langSys === 0) {
		if (view.getUint16(script + 2) === 0) return [];
		langSys = view.getUint16(script + 4 + 4);
	}
	const langSysOffset = script + langSys;
	const featureIndices: number[] = [];
	const required = view.getUint16(langSysOffset + 2);
	if (required !== 0xffff) featureIndices.push(required);
	const featureIndexCount = view.getUint16(langSysOffset + 4);
	for (let i = 0; i < featureIndexCount; i++) featureIndices.push(view.getUint16(langSysOffset + 6 + i * 2));
	const featureCount = view.getUint16(featureList);
	const lookups = new Set<number>();
	for (const index of featureIndices) {
		if (index >= featureCount) continue;
		const record = featureList + 2 + index * 6;
		if (tagAt(view, record) !== 'kern') continue;
		const feature = featureList + view.getUint16(record + 4);
		const lookupCount = view.getUint16(feature + 2);
		for (let i = 0; i < lookupCount; i++) lookups.add(view.getUint16(feature + 4 + i * 2));
	}
	return [...lookups].sort((a, b) => a - b);
}

/**
 * Build a pair-kerning function from the raw bytes of a GPOS table (see the
 * module notes for the exact semantics). The table structure is read and
 * bounds-checked eagerly (every kern subtable's coverage, PairSets, ClassDefs
 * and class records must lie inside the table), so the returned function
 * never fails on a pair; pair values are looked up on demand with binary
 * searches.
 *
 * @returns `undefined` when the table has no `kern` lookups of type 2 (also
 *   through type 9) for the chosen script, so the caller can fall back to the
 *   legacy `kern` table.
 * @throws Error when the table is truncated (including any subtable offset
 *   or array that points outside it), uses an unknown major version, or a
 *   kern subtable uses an unknown coverage or class definition format.
 */
export function createGposPairKerning(gpos: Uint8Array): PairKerning | undefined {
	const view = new DataView(gpos.buffer, gpos.byteOffset, gpos.byteLength);
	const lookupsBySubtable: PairSubtable[][] = [];
	try {
		if (view.getUint16(0) !== 1) throw new Error(`GPOS: unsupported major version ${view.getUint16(0)}`);
		const lookupList = view.getUint16(8);
		const indices = kernLookupIndices(view);
		const lookupCount = lookupList === 0 ? 0 : view.getUint16(lookupList);
		for (const index of indices) {
			if (index >= lookupCount) continue;
			const lookup = lookupList + view.getUint16(lookupList + 2 + index * 2);
			const lookupType = view.getUint16(lookup);
			const subtableCount = view.getUint16(lookup + 4);
			const subtables: PairSubtable[] = [];
			for (let i = 0; i < subtableCount; i++) {
				let offset = lookup + view.getUint16(lookup + 6 + i * 2);
				if (lookupType === 9) {
					if (view.getUint16(offset) !== 1 || view.getUint16(offset + 2) !== 2) continue;
					offset += view.getUint32(offset + 4);
				} else if (lookupType !== 2) {
					continue;
				}
				const subtable = readPairSubtable(view, offset);
				if (subtable) {
					validatePairSubtable(view, subtable);
					subtables.push(subtable);
				}
			}
			if (subtables.length > 0) lookupsBySubtable.push(subtables);
		}
	} catch (error) {
		if (error instanceof RangeError) throw new Error('GPOS: table is truncated');
		throw error;
	}
	if (lookupsBySubtable.length === 0) return undefined;
	return (left: number, right: number): number => {
		let total = 0;
		try {
			for (const subtables of lookupsBySubtable) {
				for (const subtable of subtables) {
					const value = subtableValue(view, subtable, left, right);
					if (value !== undefined) {
						total += value;
						break;
					}
				}
			}
		} catch (error) {
			if (error instanceof RangeError) throw new Error('GPOS: table is truncated');
			throw error;
		}
		return total;
	};
}
