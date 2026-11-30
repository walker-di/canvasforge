import { readdirSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { TextStyle } from '@canvasforge/core';
import type { FontFileInput } from '../src/index.js';

const FONTSOURCE = fileURLToPath(new URL('../node_modules/@fontsource/', import.meta.url));

/** Convert a simple `*`/`?` glob into an anchored RegExp. */
function globToRegExp(glob: string): RegExp {
	const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
	return new RegExp(`^${escaped}$`);
}

/** Absolute paths of the files of `@fontsource/<pkg>/files` matching `glob`, sorted by name. */
export function findFontFiles(pkg: string, glob: string): string[] {
	const dir = `${FONTSOURCE}${pkg}/files/`;
	const pattern = globToRegExp(glob);
	return readdirSync(dir)
		.filter((name) => pattern.test(name))
		.sort()
		.map((name) => dir + name);
}

/** Read one file into a fresh Uint8Array. */
export function readBytes(path: string): Uint8Array {
	return new Uint8Array(readFileSync(path));
}

/** Font inputs for every file of `pkg` matching `glob`. */
export function fontInputs(pkg: string, glob: string, family: string, weight: number, style: 'normal' | 'italic' = 'normal'): FontFileInput[] {
	const paths = findFontFiles(pkg, glob);
	if (paths.length === 0) throw new Error(`no font files for ${pkg}/${glob}`);
	return paths.map((path) => ({ family, weight, style, bytes: readBytes(path) }));
}

export const interRegular = (): FontFileInput[] => fontInputs('inter', 'inter-latin-400-normal.woff', 'Inter', 400);
export const interBold = (): FontFileInput[] => fontInputs('inter', 'inter-latin-700-normal.woff', 'Inter', 700);
/** Noto Sans JP 400: the `latin` subset first, then the `japanese` subset (one face, two files). */
export const notoJp = (): FontFileInput[] => [
	...fontInputs('noto-sans-jp', 'noto-sans-jp-latin-400-normal.woff', 'Noto Sans JP', 400),
	...fontInputs('noto-sans-jp', 'noto-sans-jp-japanese-400-normal.woff', 'Noto Sans JP', 400)
];

/** A complete TextStyle with test defaults. */
export function textStyle(overrides: Partial<TextStyle> = {}): TextStyle {
	return { fontFamily: 'Inter', fontSize: 48, fontWeight: 400, italic: false, fill: '#000000', letterSpacing: 0, ...overrides };
}

/**
 * Rebuild an uncompressed sfnt (TTF/OTF) from WOFF 1.0 bytes, using node:zlib.
 * Test-only reference for the package's own WOFF table reader.
 */
export function woffToSfnt(woff: Uint8Array): Uint8Array {
	const view = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
	const numTables = view.getUint16(12);
	const tables: { tag: Uint8Array; data: Uint8Array; checksum: number }[] = [];
	for (let i = 0; i < numTables; i++) {
		const record = 44 + i * 20;
		const offset = view.getUint32(record + 4);
		const compLength = view.getUint32(record + 8);
		const origLength = view.getUint32(record + 12);
		let data = woff.subarray(offset, offset + compLength);
		if (compLength < origLength) data = new Uint8Array(inflateSync(data));
		tables.push({ tag: woff.subarray(record, record + 4), data, checksum: view.getUint32(record + 16) });
	}
	const headerLength = 12 + numTables * 16;
	let total = headerLength;
	for (const table of tables) total += table.data.length + ((4 - (table.data.length % 4)) % 4);
	const out = new Uint8Array(total);
	const outView = new DataView(out.buffer);
	outView.setUint32(0, view.getUint32(4));
	outView.setUint16(4, numTables);
	let offset = headerLength;
	tables.forEach((table, i) => {
		const record = 12 + i * 16;
		out.set(table.tag, record);
		outView.setUint32(record + 4, table.checksum);
		outView.setUint32(record + 8, offset);
		outView.setUint32(record + 12, table.data.length);
		out.set(table.data, offset);
		offset += table.data.length + ((4 - (table.data.length % 4)) % 4);
	});
	return out;
}
