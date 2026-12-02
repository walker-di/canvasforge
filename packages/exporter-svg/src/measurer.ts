import type { TextMeasurer, TextMetrics, TextStyle } from '@canvasforge/core';
// The ES build: the package `main` is a UMD bundle whose named exports Node's ESM loader cannot see
// (`import { parse } from 'opentype.js'` throws under plain Node; only bundlers read `module`).
import { parse } from 'opentype.js/dist/opentype.mjs';
import type { Font } from 'opentype.js';
import { createGposPairKerning, type PairKerning } from './gpos.js';
import { num } from './format.js';
import { detectFontFormat, readFontTable } from './sfnt.js';

/** One font file handed to {@link createOpenTypeMeasurer}. */
export interface FontFileInput {
	/** CSS family name, matched case-insensitively (after trimming). Must not be empty. */
	family: string;
	/** CSS weight, a finite number in `[1, 1000]` (e.g. 400 regular, 700 bold). */
	weight: number;
	style: 'normal' | 'italic';
	/**
	 * TrueType, OpenType (CFF) or WOFF 1.0 bytes. WOFF2 and font collections
	 * are rejected with an `Error` naming the family. The bytes are copied
	 * (only the view's own `byteOffset`/`byteLength` range, also for Node
	 * Buffers), so the caller may reuse or overwrite the buffer afterwards.
	 */
	bytes: Uint8Array | ArrayBuffer;
}

/** Options of {@link createOpenTypeMeasurer}. */
export interface OpenTypeMeasurerOptions {
	/**
	 * Families tried in order for code points missing from the primary family
	 * (e.g. a Japanese family behind a Latin one). Each must be present in the
	 * font list, otherwise creation throws. Faces are chosen with the same
	 * weight/style rules as the primary family.
	 */
	fallbackFamilies?: string[];
}

/** The measurer returned by {@link createOpenTypeMeasurer}. */
export interface OpenTypeMeasurer extends TextMeasurer {
	/**
	 * Whether every code point of `char` (any string) has a real glyph in the
	 * primary face or one of the fallback faces, i.e. would not draw `.notdef`.
	 * Default-ignorable code points (ZWJ, variation selectors...) are hidden and
	 * never count as missing; `''` is `true`.
	 *
	 * @throws Error like `measure` when the family is unknown and no fallback exists.
	 */
	hasGlyph(char: string, style: TextStyle): boolean;
	/**
	 * Key of the face used for `style` as `"<family> <weight> <style>"` with
	 * the family spelled as in the first font file of that family, e.g.
	 * `"Inter 700 normal"`. When the family is unknown this is the first
	 * fallback face.
	 *
	 * @throws Error like `measure` when the family is unknown and no fallback exists.
	 */
	fontFor(style: TextStyle): string;
	/**
	 * Glyph outlines of `text` in `style` as SVG path data (canvas px, y
	 * down), with the pen starting at `(x, baseline)`: the same glyphs,
	 * fallback faces, `.notdef` and pair kerning as {@link TextMeasurer.measure},
	 * plus `style.letterSpacing` after every grapheme cluster (as `layoutText`
	 * counts it), so the pen ends at `x + measure(text).width +
	 * letterSpacing * graphemes`. Default-ignorable code points draw nothing.
	 * Numbers are written with at most 3 decimals. `''` (or only blank
	 * glyphs) gives `''`. Tabs and other ASCII whitespace are spaces (as
	 * canvas text draws them). Italic is synthesised as Chromium does when the
	 * chosen face is upright: glyphs slanted by `skewX(-14.04deg)` (x moves by
	 * a quarter of the height above the baseline); synthetic bold is not
	 * drawn here (see {@link OpenTypeMeasurer.outlineParts}).
	 *
	 * @throws Error like `measure` when the family is unknown and no fallback exists.
	 */
	outline(text: string, style: TextStyle, x: number, baseline: number): string;
	/**
	 * {@link OpenTypeMeasurer.outline} split into runs of glyphs that need the
	 * same synthetic emboldening: `embolden` is the stroke width (px) Chromium
	 * (Skia) adds around the outline when the style asks for weight 600 or
	 * more and the chosen face is lighter than 600: `fontSize / 24` up to
	 * 9 px, `fontSize / 32` from 36 px, linear in between; 0 for real faces.
	 * Draw each part filled, and stroked with that width in the same colour.
	 */
	outlineParts(text: string, style: TextStyle, x: number, baseline: number): { d: string; embolden: number }[];
}

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });

/** SVG path data of opentype.js path commands. */
function pathData(commands: readonly { type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }[]): string {
	let out = '';
	const n = (value: number | undefined): string => num(value ?? 0, 3);
	for (const command of commands) {
		switch (command.type) {
			case 'M':
			case 'L':
				out += `${command.type}${n(command.x)} ${n(command.y)}`;
				break;
			case 'C':
				out += `C${n(command.x1)} ${n(command.y1)} ${n(command.x2)} ${n(command.y2)} ${n(command.x)} ${n(command.y)}`;
				break;
			case 'Q':
				out += `Q${n(command.x1)} ${n(command.y1)} ${n(command.x)} ${n(command.y)}`;
				break;
			case 'Z':
				out += 'Z';
				break;
		}
	}
	return out;
}

interface ParsedFile {
	font: Font;
	unitsPerEm: number;
	kerning: PairKerning;
	/** Advance per glyph id, filled on demand. */
	advances: Map<number, number>;
	/** Glyph id per code point (0 = missing), filled on demand. */
	glyphIds: Map<number, number>;
}

interface Face {
	key: string;
	family: string;
	weight: number;
	style: 'normal' | 'italic';
	/** Subset files, in input order; a code point is looked up in each until found. */
	files: ParsedFile[];
}

interface Family {
	name: string;
	faces: Face[];
}

interface ResolvedGlyph {
	file: ParsedFile;
	glyph: number;
	face: Face;
}

/** ASCII whitespace other than the space: canvas text draws it as a space (HTML "text preparation"). */
const ASCII_WHITESPACE = /[\t\n\f\r]/gu;

function asCanvasText(text: string): string {
	return text.replace(ASCII_WHITESPACE, ' ');
}

/** Chromium's synthetic italic: Skia's `setSkewX(-1/4)`. */
const SYNTHETIC_ITALIC_SKEW = 0.25;
/** CSS weight from which Chromium emboldens a lighter face. */
const BOLD_THRESHOLD = 600;

/** Skia's fake-bold stroke width (`kStdFakeBoldInterpKeys` 9, 36 px -> 1/24, 1/32 of the size). */
function fakeBoldWidth(size: number): number {
	const ratio = size <= 9 ? 1 / 24 : size >= 36 ? 1 / 32 : 1 / 24 + ((size - 9) / 27) * (1 / 32 - 1 / 24);
	return size * ratio;
}

type OutlineCommand = { type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number };

/** Slant path commands about `baseline` (synthetic italic). */
function slant(commands: readonly OutlineCommand[], baseline: number): OutlineCommand[] {
	const shift = (x: number | undefined, y: number | undefined): number | undefined => (x === undefined ? x : x + SYNTHETIC_ITALIC_SKEW * (baseline - (y ?? baseline)));
	return commands.map((command) => ({ ...command, x: shift(command.x, command.y), x1: shift(command.x1, command.y1), x2: shift(command.x2, command.y2) }));
}

interface Chain {
	key: string;
	faces: Face[];
	/** |hhea ascender| and |hhea descender| (font units) and unitsPerEm of the metrics file. */
	ascender: number;
	descender: number;
	unitsPerEm: number;
	/** Code point -> glyph in the first face of the chain that has it, `null` when none has. */
	glyphs: Map<number, ResolvedGlyph | null>;
}

/** Width of a text in font units, grouped by unitsPerEm (in first-use order). */
type UnitGroups = readonly (readonly [unitsPerEm: number, units: number])[];

const DEFAULT_IGNORABLE = /^\p{Default_Ignorable_Code_Point}$/u;
const MAX_CACHED_TEXTS = 20000;

function familyKey(family: string): string {
	return family.trim().toLowerCase();
}

function styleName(style: TextStyle): 'normal' | 'italic' {
	return style.italic ? 'italic' : 'normal';
}

/** CSS weight of a style: clamped to [1, 1000]; non-finite values become 400. */
function requestedWeight(style: TextStyle): number {
	const weight = style.fontWeight;
	if (!Number.isFinite(weight)) return 400;
	return Math.min(1000, Math.max(1, weight));
}

/**
 * Pick the weight among `available` (distinct values) with the CSS Fonts
 * level 4 font-weight matching rules: exact match; for a desired weight in
 * [400, 500] the weights in (desired, 500] ascending, then below desired
 * descending, then above 500 ascending; below 400 lighter-then-heavier;
 * above 500 heavier-then-lighter.
 */
export function matchFontWeight(desired: number, available: readonly number[]): number | undefined {
	if (available.length === 0) return undefined;
	if (available.includes(desired)) return desired;
	const lighter = available.filter((w) => w < desired).sort((a, b) => b - a);
	const heavier = available.filter((w) => w > desired).sort((a, b) => a - b);
	if (desired >= 400 && desired <= 500) {
		const upTo500 = heavier.filter((w) => w <= 500);
		const above500 = heavier.filter((w) => w > 500);
		return upTo500[0] ?? lighter[0] ?? above500[0];
	}
	if (desired < 400) return lighter[0] ?? heavier[0];
	return heavier[0] ?? lighter[0];
}

/**
 * Copy the input into a fresh, exactly sized ArrayBuffer (byteOffset 0).
 * Works for any Uint8Array subclass, including Node Buffers, whose `slice`
 * shares memory, and for views that start inside a larger buffer.
 */
function toArrayBufferCopy(bytes: Uint8Array | ArrayBuffer): Uint8Array {
	const source = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
	const copy = new Uint8Array(source.byteLength);
	copy.set(source);
	return copy;
}

function describe(input: FontFileInput): string {
	return `font family "${input.family}" (weight ${input.weight}, ${input.style})`;
}

function parseFile(input: FontFileInput): ParsedFile {
	if (!(input.bytes instanceof ArrayBuffer) && !(input.bytes instanceof Uint8Array)) {
		throw new Error(`${describe(input)}: bytes must be a Uint8Array or ArrayBuffer`);
	}
	const bytes = toArrayBufferCopy(input.bytes);
	const format = detectFontFormat(bytes);
	if (format === 'woff2') {
		throw new Error(`${describe(input)}: WOFF2 is not supported; provide the TTF, OTF or WOFF (1.0) file instead`);
	}
	if (format === 'collection') throw new Error(`${describe(input)}: font collections (TTC) are not supported; provide a single TTF or OTF`);
	if (format === 'unknown') throw new Error(`${describe(input)}: not a TrueType, OpenType or WOFF file`);
	let font: Font;
	try {
		font = parse(bytes.buffer);
	} catch (error) {
		throw new Error(`${describe(input)}: could not be parsed: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!font.supported || !(font.unitsPerEm > 0)) throw new Error(`${describe(input)}: unsupported font (no usable cmap or head table)`);
	let gposKerning: PairKerning | undefined;
	try {
		const gpos = readFontTable(bytes, 'GPOS');
		gposKerning = gpos ? createGposPairKerning(gpos) : undefined;
	} catch (error) {
		throw new Error(`${describe(input)}: could not read kerning: ${error instanceof Error ? error.message : String(error)}`);
	}
	const legacy = font.kerningPairs;
	const kerning: PairKerning = gposKerning ?? ((left, right) => legacy[`${left},${right}`] ?? 0);
	return { font, unitsPerEm: font.unitsPerEm, kerning, advances: new Map(), glyphIds: new Map() };
}

function glyphIdOf(file: ParsedFile, codePoint: number): number {
	let id = file.glyphIds.get(codePoint);
	if (id === undefined) {
		id = file.font.charToGlyphIndex(String.fromCodePoint(codePoint)) || 0;
		file.glyphIds.set(codePoint, id);
	}
	return id;
}

function advanceOf(file: ParsedFile, glyph: number): number {
	let advance = file.advances.get(glyph);
	if (advance === undefined) {
		advance = file.font.glyphs.get(glyph).advanceWidth ?? 0;
		file.advances.set(glyph, advance);
	}
	return advance;
}

function findInFace(face: Face, codePoint: number): ResolvedGlyph | null {
	for (const file of face.files) {
		const glyph = glyphIdOf(file, codePoint);
		if (glyph !== 0) return { file, glyph, face };
	}
	return null;
}

function validateInput(input: FontFileInput, index: number): void {
	if (typeof input !== 'object' || input === null) throw new Error(`font file ${index}: expected an object`);
	if (typeof input.family !== 'string' || familyKey(input.family) === '') throw new Error(`font file ${index}: family must be a non-empty string`);
	if (typeof input.weight !== 'number' || !Number.isFinite(input.weight) || input.weight < 1 || input.weight > 1000) {
		throw new Error(`${describe(input)}: weight must be a number in [1, 1000]`);
	}
	if (input.style !== 'normal' && input.style !== 'italic') throw new Error(`${describe(input)}: style must be "normal" or "italic"`);
}

/**
 * Create a {@link TextMeasurer} backed by real font files, for hosts without a
 * browser (server rendering, SVG/PDF exporters). Pure and deterministic: no
 * DOM, no clock, no randomness; the same fonts and `(text, style)` always give
 * the same numbers, on any machine.
 *
 * Every file is parsed once, at creation (invalid files throw immediately).
 * Files with the same family (case-insensitive), weight and style form one
 * face (e.g. unicode-range subsets); a code point is looked up in each file
 * of the face, in input order, until found.
 *
 * Face selection for a `TextStyle`: the family by exact name
 * (case-insensitive, trimmed), then the weight by CSS font-weight matching
 * (see {@link matchFontWeight}) over all weights of the family, then the style
 * (`italic` when `style.italic`), preferring the requested style, else the
 * other. Weight is matched before style, per the CanvasForge spec (CSS
 * matches style first). Non-finite `fontWeight` is treated as 400 and other
 * values are clamped to `[1, 1000]`.
 *
 * Width (px, WITHOUT `letterSpacing`: `layoutText` adds it): for every code
 * point of `text`, the advance of its glyph in the first face of the chain
 * [primary, ...fallbackFamilies] that maps it; a code point mapped by no face
 * uses the `.notdef` (glyph 0) advance of the first file of the primary face.
 * Default-ignorable code points (ZWJ, ZWSP, variation selectors, soft hyphen
 * ...) are always hidden, as shaping engines do: zero width, mapped or not,
 * and the glyphs around them still form a kerning pair. Between two adjacent
 * glyphs of the same file, the pair kerning of that file is added: GPOS `kern` pair
 * adjustments (including extension lookups, which opentype.js ignores), else
 * the legacy `kern` table. A `.notdef` or a change of file breaks the pair.
 * No other shaping is applied (no ligatures, no contextual alternates).
 * Units are summed per unitsPerEm and each sum is scaled by
 * `fontSize / unitsPerEm` (a one-file text is `totalUnits * fontSize / upm`).
 *
 * Ascent and descent: the `hhea` ascender and |descender| of the first file of
 * the primary face, times `fontSize / unitsPerEm` (both positive or zero).
 * When the family is unknown, the first fallback face acts as the primary.
 *
 * Results are cached per (face chain, text), at most 20000 texts per
 * measurer (oldest evicted first; eviction never changes results).
 *
 * @throws Error at creation for invalid inputs, WOFF2 files, unparsable
 *   files, or a fallback family that has no font file.
 * @throws Error from `measure`/`hasGlyph`/`fontFor` when the style's family
 *   is unknown and no fallback family is configured: export must fail on a
 *   missing font (plan section 2.2, fonts manifest).
 */
export function createOpenTypeMeasurer(fonts: readonly FontFileInput[], options: OpenTypeMeasurerOptions = {}): OpenTypeMeasurer {
	const families = new Map<string, Family>();
	fonts.forEach((input, index) => {
		validateInput(input, index);
		const parsed = parseFile(input);
		const key = familyKey(input.family);
		let family = families.get(key);
		if (!family) {
			family = { name: input.family.trim(), faces: [] };
			families.set(key, family);
		}
		let face = family.faces.find((f) => f.weight === input.weight && f.style === input.style);
		if (!face) {
			face = { key: `${family.name} ${input.weight} ${input.style}`, family: family.name, weight: input.weight, style: input.style, files: [] };
			family.faces.push(face);
		}
		face.files.push(parsed);
	});

	const fallbackFamilies: Family[] = [];
	for (const name of options.fallbackFamilies ?? []) {
		const family = families.get(familyKey(name));
		if (!family) throw new Error(`fallback font family "${name}" has no font file`);
		if (!fallbackFamilies.includes(family)) fallbackFamilies.push(family);
	}

	function selectFace(family: Family, weight: number, style: 'normal' | 'italic'): Face {
		const weights = [...new Set(family.faces.map((f) => f.weight))];
		const chosen = matchFontWeight(weight, weights);
		const sameWeight = family.faces.filter((f) => f.weight === chosen);
		return (sameWeight.find((f) => f.style === style) ?? sameWeight[0]) as Face;
	}

	const chains = new Map<string, Chain>();
	function chainFor(style: TextStyle): Chain {
		const weight = requestedWeight(style);
		const italic = styleName(style);
		const requestKey = `${familyKey(style.fontFamily)}\u0000${weight}\u0000${italic}`;
		const cached = chains.get(requestKey);
		if (cached) return cached;
		const primary = families.get(familyKey(style.fontFamily));
		const faces: Face[] = [];
		if (primary) faces.push(selectFace(primary, weight, italic));
		for (const family of fallbackFamilies) {
			const face = selectFace(family, weight, italic);
			if (!faces.includes(face)) faces.push(face);
		}
		const first = faces[0];
		if (!first) throw new Error(`font family "${style.fontFamily}" is not available (no font file and no fallback family)`);
		const metricsFile = first.files[0] as ParsedFile;
		const hhea = metricsFile.font.tables['hhea'] as { ascender?: number; descender?: number } | undefined;
		const ascender = hhea?.ascender ?? metricsFile.font.ascender;
		const descender = hhea?.descender ?? metricsFile.font.descender;
		const chain: Chain = {
			key: faces.map((f) => f.key).join('\u0000'),
			faces,
			ascender: Math.abs(ascender),
			descender: Math.abs(descender),
			unitsPerEm: metricsFile.unitsPerEm,
			glyphs: new Map()
		};
		chains.set(requestKey, chain);
		return chain;
	}

	function resolve(chain: Chain, codePoint: number): ResolvedGlyph | null {
		let resolved = chain.glyphs.get(codePoint);
		if (resolved === undefined) {
			resolved = null;
			for (const face of chain.faces) {
				resolved = findInFace(face, codePoint);
				if (resolved) break;
			}
			chain.glyphs.set(codePoint, resolved);
		}
		return resolved;
	}

	const widths = new Map<string, UnitGroups>();
	function unitGroups(chain: Chain, text: string): UnitGroups {
		const cacheKey = `${chain.key}\u0001${text}`;
		const cached = widths.get(cacheKey);
		if (cached) return cached;
		const notdefFile = (chain.faces[0] as Face).files[0] as ParsedFile;
		const groups: [number, number][] = [];
		const add = (unitsPerEm: number, units: number): void => {
			const group = groups.find((g) => g[0] === unitsPerEm);
			if (group) group[1] += units;
			else groups.push([unitsPerEm, units]);
		};
		let previous: ResolvedGlyph | null = null;
		for (const char of text) {
			// Hidden like shaping engines do: zero width, and the neighbours still kern.
			if (DEFAULT_IGNORABLE.test(char)) continue;
			const glyph = resolve(chain, char.codePointAt(0) as number);
			if (!glyph) {
				add(notdefFile.unitsPerEm, advanceOf(notdefFile, 0));
				previous = null;
				continue;
			}
			let units = advanceOf(glyph.file, glyph.glyph);
			if (previous && previous.file === glyph.file) units += glyph.file.kerning(previous.glyph, glyph.glyph);
			add(glyph.file.unitsPerEm, units);
			previous = glyph;
		}
		if (widths.size >= MAX_CACHED_TEXTS) widths.delete(widths.keys().next().value as string);
		widths.set(cacheKey, groups);
		return groups;
	}

	return {
		measure(text: string, style: TextStyle): TextMetrics {
			const chain = chainFor(style);
			const size = style.fontSize;
			let width = 0;
			for (const [unitsPerEm, units] of unitGroups(chain, asCanvasText(text))) width += (units * size) / unitsPerEm;
			return { width, ascent: (chain.ascender * size) / chain.unitsPerEm, descent: (chain.descender * size) / chain.unitsPerEm };
		},
		hasGlyph(char: string, style: TextStyle): boolean {
			const chain = chainFor(style);
			for (const c of asCanvasText(char)) {
				if (!DEFAULT_IGNORABLE.test(c) && !resolve(chain, c.codePointAt(0) as number)) return false;
			}
			return true;
		},
		fontFor(style: TextStyle): string {
			return (chainFor(style).faces[0] as Face).key;
		},
		outline(text: string, style: TextStyle, x: number, baseline: number): string {
			return outlineParts(text, style, x, baseline)
				.map((part) => part.d)
				.join('');
		},
		outlineParts
	};

	function outlineParts(text: string, style: TextStyle, x: number, baseline: number): { d: string; embolden: number }[] {
		const chain = chainFor(style);
		const size = style.fontSize;
		const primary = chain.faces[0] as Face;
		const notdefFile = primary.files[0] as ParsedFile;
		const spacing = Number.isFinite(style.letterSpacing) ? style.letterSpacing : 0;
		const italic = style.italic === true;
		const bold = requestedWeight(style) >= BOLD_THRESHOLD ? fakeBoldWidth(size) : 0;
		const parts: { d: string; embolden: number }[] = [];
		let pen = x;
		let previous: ResolvedGlyph | null = null;
		for (const { segment } of graphemes.segment(asCanvasText(text))) {
			for (const char of segment) {
				if (DEFAULT_IGNORABLE.test(char)) continue;
				const glyph = resolve(chain, char.codePointAt(0) as number);
				const face = glyph ? glyph.face : primary;
				const file = glyph ? glyph.file : notdefFile;
				const id = glyph ? glyph.glyph : 0;
				const scale = size / file.unitsPerEm;
				if (glyph && previous && previous.file === glyph.file) pen += glyph.file.kerning(previous.glyph, glyph.glyph) * scale;
				let commands: readonly OutlineCommand[] = file.font.glyphs.get(id).getPath(pen, baseline, size).commands;
				// Chromium synthesises what the chosen face lacks: an oblique slant and a fake-bold stroke.
				if (italic && face.style !== 'italic') commands = slant(commands, baseline);
				const embolden = bold > 0 && face.weight < BOLD_THRESHOLD ? bold : 0;
				const d = pathData(commands);
				const last = parts[parts.length - 1];
				if (d !== '') {
					if (last && last.embolden === embolden) last.d += d;
					else parts.push({ d, embolden });
				}
				pen += advanceOf(file, id) * scale;
				previous = glyph;
			}
			pen += spacing;
		}
		return parts;
	}
}
