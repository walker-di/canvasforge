import { layoutText } from '@canvasforge/core';
import { parse, type Font } from 'opentype.js';
import { describe, expect, it } from 'vitest';
import { createOpenTypeMeasurer, matchFontWeight, type FontFileInput } from '../src/index.js';
import { findFontFiles, interBold, interRegular, notoJp, readBytes, textStyle, woffToSfnt } from './fonts.js';

const parseInput = (input: FontFileInput): Font => parse((input.bytes as Uint8Array).slice().buffer);

/** Sum of advances plus opentype.js kerning of `text` in one font, in font units. */
function opentypeUnits(font: Font, text: string): number {
	const glyphs = [...text].map((char) => font.charToGlyphIndex(char));
	let units = 0;
	glyphs.forEach((glyph, i) => {
		units += font.glyphs.get(glyph).advanceWidth ?? 0;
		if (i > 0) units += font.getKerningValue(glyphs[i - 1] as number, glyph);
	});
	return units;
}

const inter400 = interRegular();
const inter700 = interBold();
const noto = notoJp();
const interFont = parseInput(inter400[0] as FontFileInput);
const interBoldFont = parseInput(inter700[0] as FontFileInput);
const notoLatinFont = parseInput(noto[0] as FontFileInput);
const notoJapaneseFont = parseInput(noto[1] as FontFileInput);

const measurer = createOpenTypeMeasurer([...inter400, ...inter700, ...noto], { fallbackFamilies: ['Noto Sans JP'] });

describe('createOpenTypeMeasurer: widths', () => {
	it('measures "Hello" at 48 px as the opentype.js advance + kerning sum', () => {
		const units = opentypeUnits(interFont, 'Hello');
		expect(units).toBe(1522 + 1194 + 496 + 496 + 1228);
		expect(measurer.measure('Hello', textStyle()).width).toBe((units * 48) / 2048);
		expect(measurer.measure('Hello', textStyle()).width).toBe(115.6875);
	});

	it('matches HarfBuzz kerned advances on Inter (extension GPOS lookups), in font units', () => {
		const at = (text: string, weight: number): number => measurer.measure(text, textStyle({ fontSize: 2048, fontWeight: weight })).width;
		// hb-shape --features=-liga,-calt,... on the same files.
		expect(at('AV', 400)).toBe(2686);
		expect(at('Wave', 400)).toBe(5339);
		expect(at('Typography', 400)).toBe(11590);
		expect(at('AV', 700)).toBe(2896);
		expect(at('Wave', 700)).toBe(5572);
		expect(at('Typography', 700)).toBe(12072);
	});

	it('kerns "AV" narrower than A + V', () => {
		const style = textStyle();
		const pair = measurer.measure('AV', style).width;
		const separate = measurer.measure('A', style).width + measurer.measure('V', style).width;
		expect(pair).toBeLessThan(separate);
		expect(separate - pair).toBe((140 * 48) / 2048);
		// Noto Sans JP (kerning opentype.js can read): -18 units at 1000 upm.
		const notoStyle = textStyle({ fontFamily: 'Noto Sans JP' });
		const notoPair = measurer.measure('AV', notoStyle).width;
		expect(notoPair).toBe((opentypeUnits(notoLatinFont, 'AV') * 48) / 1000);
		expect(measurer.measure('A', notoStyle).width + measurer.measure('V', notoStyle).width - notoPair).toBeCloseTo((18 * 48) / 1000, 12);
	});

	it('makes bold wider than regular', () => {
		const regular = measurer.measure('Hello', textStyle()).width;
		const bold = measurer.measure('Hello', textStyle({ fontWeight: 700 })).width;
		expect(bold).toBeGreaterThan(regular);
		expect(bold).toBe((opentypeUnits(interBoldFont, 'Hello') * 48) / 2048);
	});

	it('scales linearly with fontSize and ignores letterSpacing', () => {
		const base = measurer.measure('Hello', textStyle()).width;
		expect(measurer.measure('Hello', textStyle({ fontSize: 24 })).width).toBe(base / 2);
		expect(measurer.measure('Hello', textStyle({ letterSpacing: 7 })).width).toBe(base);
		expect(measurer.measure('Hello', textStyle({ fontSize: 0 })).width).toBe(0);
	});

	it('returns width 0 with the face metrics for the empty string', () => {
		expect(measurer.measure('', textStyle())).toEqual({ width: 0, ascent: (1984 * 48) / 2048, descent: (494 * 48) / 2048 });
	});

	it('takes ascent and descent from the primary face hhea', () => {
		expect(measurer.measure('Hello', textStyle())).toMatchObject({ ascent: 46.5, descent: 11.578125 });
		const hhea = notoLatinFont.tables['hhea'] as unknown as { ascender: number; descender: number };
		expect(measurer.measure('日本', textStyle({ fontFamily: 'Noto Sans JP' }))).toMatchObject({
			ascent: (hhea.ascender * 48) / 1000,
			descent: (-hhea.descender * 48) / 1000
		});
		// Fallback glyphs do not change the primary metrics.
		expect(measurer.measure('日本', textStyle())).toMatchObject({ ascent: 46.5, descent: 11.578125 });
	});

	it('resolves Japanese text through the fallback list (multi-file face)', () => {
		const text = 'こんにちは世界';
		const style = textStyle();
		const glyphs = [...text].map((char) => notoJapaneseFont.charToGlyphIndex(char));
		expect(glyphs.every((glyph) => glyph > 0)).toBe(true);
		const advances = glyphs.reduce((sum, glyph) => sum + (notoJapaneseFont.glyphs.get(glyph).advanceWidth ?? 0), 0);
		const width = measurer.measure(text, style).width;
		expect(width).toBeGreaterThan(0);
		expect(width).toBe((advances * 48) / 1000);
		expect(width).toBe(7 * 48);
		expect(measurer.hasGlyph(text, style)).toBe(true);
		// Not in the latin subset file of the face, found in the second file.
		expect(notoLatinFont.charToGlyphIndex('日')).toBe(0);
		expect(measurer.hasGlyph('日', textStyle({ fontFamily: 'Noto Sans JP' }))).toBe(true);
	});

	it('mixes faces without kerning across files', () => {
		const style = textStyle();
		const expected = (opentypeUnits(interFont, 'AV') - 140) * 48 / 2048 + (2 * 1000 * 48) / 1000;
		expect(measurer.measure('AV日本', style).width).toBe(expected);
		// "V" then "日" come from different files: no pair, so splitting there is additive.
		expect(measurer.measure('AV日本', style).width).toBe(measurer.measure('AV', style).width + measurer.measure('日本', style).width);
	});

	it('uses the primary .notdef advance for unsupported characters', () => {
		const style = textStyle();
		expect(measurer.hasGlyph('😀', style)).toBe(false);
		expect(measurer.hasGlyph('A😀', style)).toBe(false);
		const notdef = interFont.glyphs.get(0).advanceWidth as number;
		expect(notdef).toBe(1344);
		expect(measurer.measure('😀', style).width).toBe((notdef * 48) / 2048);
		expect(measurer.measure('😀😀', style).width).toBe((2 * notdef * 48) / 2048);
		// Without the fallback, Japanese also falls back to .notdef.
		const latinOnly = createOpenTypeMeasurer(inter400);
		expect(latinOnly.hasGlyph('日', style)).toBe(false);
		expect(latinOnly.measure('日本', style).width).toBe((2 * notdef * 48) / 2048);
		// A Noto primary uses Noto's .notdef.
		expect(measurer.measure('😀', textStyle({ fontFamily: 'Noto Sans JP' })).width).toBe(48);
	});

	it('hides default-ignorable code points and keeps kerning across them', () => {
		const style = textStyle();
		const av = measurer.measure('AV', style).width;
		expect(measurer.measure('A‍V', style).width).toBe(av);
		expect(measurer.measure('A️V', style).width).toBe(av);
		// U+200B is mapped by Inter (glyph with advance) but still hidden.
		expect(interFont.charToGlyphIndex('​')).toBeGreaterThan(0);
		expect(measurer.measure('A​V', style).width).toBe(av);
		// U+00AD is mapped only by the fallback; hidden too.
		expect(measurer.measure('A­V', style).width).toBe(av);
		expect(measurer.hasGlyph('‍️', style)).toBe(true);
		expect(measurer.hasGlyph('', style)).toBe(true);
		expect(measurer.measure('‍', style).width).toBe(0);
	});
});

describe('createOpenTypeMeasurer: face selection', () => {
	it('matches weights by CSS rules (600 -> 700, 300 -> 400)', () => {
		expect(measurer.fontFor(textStyle({ fontWeight: 600 }))).toBe('Inter 700 normal');
		expect(measurer.fontFor(textStyle({ fontWeight: 300 }))).toBe('Inter 400 normal');
		expect(measurer.fontFor(textStyle({ fontWeight: 500 }))).toBe('Inter 400 normal');
		expect(measurer.fontFor(textStyle({ fontWeight: 900 }))).toBe('Inter 700 normal');
		expect(measurer.fontFor(textStyle({ fontWeight: 700 }))).toBe('Inter 700 normal');
		expect(measurer.measure('Hello', textStyle({ fontWeight: 600 })).width).toBe(measurer.measure('Hello', textStyle({ fontWeight: 700 })).width);
		expect(measurer.measure('Hello', textStyle({ fontWeight: 300 })).width).toBe(measurer.measure('Hello', textStyle()).width);
	});

	it('clamps weights and treats non-finite weights as 400', () => {
		expect(measurer.fontFor(textStyle({ fontWeight: Number.NaN }))).toBe('Inter 400 normal');
		expect(measurer.fontFor(textStyle({ fontWeight: Number.POSITIVE_INFINITY }))).toBe('Inter 400 normal');
		expect(measurer.fontFor(textStyle({ fontWeight: 5000 }))).toBe('Inter 700 normal');
		expect(measurer.fontFor(textStyle({ fontWeight: -10 }))).toBe('Inter 400 normal');
	});

	it('matches families case-insensitively and keeps the first spelling in the key', () => {
		expect(measurer.fontFor(textStyle({ fontFamily: 'inter' }))).toBe('Inter 400 normal');
		expect(measurer.fontFor(textStyle({ fontFamily: '  INTER ' }))).toBe('Inter 400 normal');
		expect(measurer.fontFor(textStyle({ fontFamily: 'noto sans jp' }))).toBe('Noto Sans JP 400 normal');
	});

	it('prefers the requested style, else the other one', () => {
		const regularBytes = inter400[0]?.bytes as Uint8Array;
		const boldBytes = inter700[0]?.bytes as Uint8Array;
		const mixed = createOpenTypeMeasurer([
			{ family: 'Mixed', weight: 400, style: 'normal', bytes: regularBytes },
			{ family: 'Mixed', weight: 400, style: 'italic', bytes: boldBytes }
		]);
		expect(mixed.fontFor(textStyle({ fontFamily: 'Mixed', italic: true }))).toBe('Mixed 400 italic');
		expect(mixed.fontFor(textStyle({ fontFamily: 'Mixed' }))).toBe('Mixed 400 normal');
		expect(mixed.measure('Hello', textStyle({ fontFamily: 'Mixed', italic: true })).width).toBe(
			measurer.measure('Hello', textStyle({ fontWeight: 700 })).width
		);
		// Only normal faces: italic falls back to normal.
		expect(measurer.fontFor(textStyle({ italic: true }))).toBe('Inter 400 normal');
		// Weight is matched before style.
		const split = createOpenTypeMeasurer([
			{ family: 'Split', weight: 400, style: 'italic', bytes: regularBytes },
			{ family: 'Split', weight: 700, style: 'normal', bytes: boldBytes }
		]);
		expect(split.fontFor(textStyle({ fontFamily: 'Split', fontWeight: 700, italic: true }))).toBe('Split 700 normal');
		expect(split.fontFor(textStyle({ fontFamily: 'Split', fontWeight: 400 }))).toBe('Split 400 italic');
	});

	it('throws for an unknown family without fallback, and uses the fallback otherwise', () => {
		const latinOnly = createOpenTypeMeasurer(inter400);
		const unknown = textStyle({ fontFamily: 'Roboto' });
		expect(() => latinOnly.measure('Hello', unknown)).toThrow('font family "Roboto" is not available');
		expect(() => latinOnly.hasGlyph('H', unknown)).toThrow('"Roboto"');
		expect(() => latinOnly.fontFor(unknown)).toThrow('"Roboto"');
		expect(() => createOpenTypeMeasurer([]).measure('', textStyle())).toThrow('font family "Inter" is not available');
		expect(measurer.fontFor(unknown)).toBe('Noto Sans JP 400 normal');
		expect(measurer.measure('AV', unknown).width).toBe((opentypeUnits(notoLatinFont, 'AV') * 48) / 1000);
	});

	it('tries fallback families in order', () => {
		const regularBytes = inter400[0]?.bytes as Uint8Array;
		const twoFallbacks = createOpenTypeMeasurer([...noto, { family: 'Latin', weight: 400, style: 'normal', bytes: regularBytes }], {
			fallbackFamilies: ['Latin', 'Noto Sans JP']
		});
		expect(twoFallbacks.fontFor(textStyle({ fontFamily: 'Missing' }))).toBe('Latin 400 normal');
		expect(twoFallbacks.measure('Hello日', textStyle({ fontFamily: 'Missing' })).width).toBe(115.6875 + 48);
	});

	it('matchFontWeight follows CSS Fonts 4', () => {
		expect(matchFontWeight(400, [])).toBeUndefined();
		expect(matchFontWeight(400, [400, 700])).toBe(400);
		expect(matchFontWeight(400, [300, 500, 600])).toBe(500);
		expect(matchFontWeight(450, [300, 480, 600])).toBe(480);
		expect(matchFontWeight(450, [300, 600])).toBe(300);
		expect(matchFontWeight(500, [600, 700])).toBe(600);
		expect(matchFontWeight(300, [200, 400])).toBe(200);
		expect(matchFontWeight(300, [400, 500])).toBe(400);
		expect(matchFontWeight(600, [500, 700])).toBe(700);
		expect(matchFontWeight(600, [400, 500])).toBe(500);
		expect(matchFontWeight(600, [400, 700])).toBe(700);
		expect(matchFontWeight(300, [400, 700])).toBe(400);
	});
});

describe('createOpenTypeMeasurer: inputs', () => {
	it('rejects WOFF2 bytes with a message naming the family', () => {
		const woff2 = readBytes(findFontFiles('inter', 'inter-latin-400-normal.woff2')[0] as string);
		expect(() => createOpenTypeMeasurer([{ family: 'Inter', weight: 400, style: 'normal', bytes: woff2 }])).toThrow(
			'font family "Inter" (weight 400, normal): WOFF2 is not supported; provide the TTF, OTF or WOFF (1.0) file instead'
		);
	});

	it('rejects invalid inputs', () => {
		const bytes = inter400[0]?.bytes as Uint8Array;
		const make = (input: Partial<FontFileInput>): (() => void) => () =>
			createOpenTypeMeasurer([{ family: 'Inter', weight: 400, style: 'normal', bytes, ...input } as FontFileInput]);
		expect(make({ family: '  ' })).toThrow('family must be a non-empty string');
		expect(make({ weight: 0 })).toThrow('weight must be a number in [1, 1000]');
		expect(make({ weight: Number.NaN })).toThrow('weight must be a number in [1, 1000]');
		expect(make({ style: 'oblique' as 'normal' })).toThrow('style must be "normal" or "italic"');
		expect(make({ bytes: 'abc' as unknown as Uint8Array })).toThrow('bytes must be a Uint8Array or ArrayBuffer');
		expect(make({ bytes: new Uint8Array([1, 2, 3, 4, 5]) })).toThrow('font family "Inter" (weight 400, normal): not a TrueType, OpenType or WOFF file');
		expect(make({ bytes: new Uint8Array([0x74, 0x74, 0x63, 0x66, 0, 0]) })).toThrow('font collections (TTC) are not supported');
		expect(make({ bytes: bytes.slice(0, 3000) })).toThrow('font family "Inter" (weight 400, normal): could not');
		expect(() => createOpenTypeMeasurer([null as unknown as FontFileInput])).toThrow('font file 0: expected an object');
	});

	it('rejects a fallback family without font files', () => {
		expect(() => createOpenTypeMeasurer(inter400, { fallbackFamilies: ['Noto Sans JP'] })).toThrow('fallback font family "Noto Sans JP" has no font file');
	});

	it('accepts ArrayBuffer and uncompressed TTF bytes with identical results, and copies the input', () => {
		const original = inter400[0]?.bytes as Uint8Array;
		const buffer = original.slice().buffer;
		const ttf = woffToSfnt(original);
		const fromBuffer = createOpenTypeMeasurer([{ family: 'Inter', weight: 400, style: 'normal', bytes: buffer }]);
		const fromTtf = createOpenTypeMeasurer([{ family: 'Inter', weight: 400, style: 'normal', bytes: ttf }]);
		const reference = measurer.measure('Typography AV', textStyle());
		expect(fromBuffer.measure('Typography AV', textStyle())).toEqual(reference);
		expect(fromTtf.measure('Typography AV', textStyle())).toEqual(reference);
		new Uint8Array(buffer).fill(0);
		ttf.fill(0);
		expect(fromBuffer.measure('Typography AV!', textStyle())).toEqual(measurer.measure('Typography AV!', textStyle()));
		expect(fromTtf.measure('Typography AV!', textStyle())).toEqual(measurer.measure('Typography AV!', textStyle()));
	});

	it('parses a Node Buffer view with a nonzero byteOffset from its own bytes', () => {
		const font = Buffer.from(inter400[0]?.bytes as Uint8Array);
		const view = Buffer.concat([Buffer.alloc(16), font]).subarray(16);
		expect(view.byteOffset).toBeGreaterThan(0);
		const fromView = createOpenTypeMeasurer([{ family: 'Inter', weight: 400, style: 'normal', bytes: view }]);
		expect(fromView.measure('Wave AV', textStyle())).toEqual(measurer.measure('Wave AV', textStyle()));
		// A plain Uint8Array subarray behaves the same.
		const padded = new Uint8Array(font.byteLength + 7);
		padded.set(font, 7);
		const fromSub = createOpenTypeMeasurer([{ family: 'Inter', weight: 400, style: 'normal', bytes: padded.subarray(7) }]);
		expect(fromSub.measure('Wave AV', textStyle())).toEqual(measurer.measure('Wave AV', textStyle()));
	});

	it('copies Node Buffer inputs, so mutating the source later changes nothing', () => {
		const ttf = Buffer.from(woffToSfnt(inter400[0]?.bytes as Uint8Array));
		const woff = Buffer.from(inter400[0]?.bytes as Uint8Array);
		const fromTtf = createOpenTypeMeasurer([{ family: 'Inter', weight: 400, style: 'normal', bytes: ttf }]);
		const fromWoff = createOpenTypeMeasurer([{ family: 'Inter', weight: 400, style: 'normal', bytes: woff }]);
		ttf.fill(0);
		woff.fill(0);
		const reference = measurer.measure('Wave AV', textStyle());
		expect(reference.width).toBe(201.5859375);
		expect(fromTtf.measure('Wave AV', textStyle())).toEqual(reference);
		expect(fromWoff.measure('Wave AV', textStyle())).toEqual(reference);
	});
});

describe('createOpenTypeMeasurer: layout and determinism', () => {
	it('wraps a paragraph with layoutText at the break computed from the measurer widths', () => {
		const text = 'The quick brown fox jumps over the lazy dog';
		const style = textStyle();
		const words = text.split(' ');
		// The layout adds each word with its leading space to the line width.
		const pieceWidths = words.map((word, i) => measurer.measure(i === 0 ? word : ` ${word}`, style).width);
		const firstThree = (pieceWidths[0] as number) + (pieceWidths[1] as number) + (pieceWidths[2] as number);
		const width = firstThree + (pieceWidths[3] as number) / 2;
		// Expected lines by greedy fill over the same widths.
		const expected: string[] = [];
		let line: string[] = [];
		let lineWidth = 0;
		words.forEach((word) => {
			const lead = line.length === 0 ? measurer.measure(word, style).width : measurer.measure(` ${word}`, style).width;
			if (line.length > 0 && lineWidth + lead > width) {
				expected.push(line.join(' '));
				line = [word];
				lineWidth = measurer.measure(word, style).width;
			} else {
				line.push(word);
				lineWidth += lead;
			}
		});
		expected.push(line.join(' '));
		expect(expected[0]).toBe('The quick brown');

		const layout = layoutText({ text, runs: [], base: style, paragraph: { align: 'left', lineHeight: 1.25 }, width }, measurer);
		expect(layout.lines.map((l) => text.slice(l.start, l.end))).toEqual(expected);
		const first = layout.lines[0];
		expect(first?.start).toBe(0);
		expect(first?.end).toBe('The quick brown'.length);
		expect(layout.lines[1]?.start).toBe('The quick brown '.length);
		expect(first?.width).toBe(measurer.measure('The quick brown', style).width);
		expect(first?.height).toBe(48 * 1.25);
	});

	it('is deterministic across calls and instances', () => {
		const texts = ['Hello', 'AV Wave Typography', 'こんにちは世界', 'Mixed 日本 😀 text', ''];
		const styles = [textStyle(), textStyle({ fontWeight: 700, fontSize: 13.5 }), textStyle({ fontFamily: 'Noto Sans JP', fontSize: 31 })];
		const run = (m: typeof measurer): unknown[] => styles.flatMap((style) => texts.map((text) => [m.measure(text, style), m.hasGlyph(text, style), m.fontFor(style)]));
		const first = run(measurer);
		expect(run(measurer)).toEqual(first);
		const fresh = createOpenTypeMeasurer([...interRegular(), ...interBold(), ...notoJp()], { fallbackFamilies: ['Noto Sans JP'] });
		expect(run(fresh)).toEqual(first);
	});

	it('keeps results stable when the text cache evicts', () => {
		const local = createOpenTypeMeasurer(inter400);
		const style = textStyle();
		const before = local.measure('Typography', style).width;
		for (let i = 0; i < 20005; i++) local.measure(`w${i}`, style);
		expect(local.measure('Typography', style).width).toBe(before);
	});
});

describe('createOpenTypeMeasurer: outline (toSVG textAsPaths)', () => {
	/** Bounding box of the absolute coordinates in SVG path data. */
	function extent(d: string): { minX: number; maxX: number; minY: number; maxY: number } {
		const values = [...d.matchAll(/-?\d+(?:\.\d+)?/gu)].map((match) => Number(match[0]));
		const xs = values.filter((_, i) => i % 2 === 0);
		const ys = values.filter((_, i) => i % 2 === 1);
		return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
	}

	it('draws the glyphs from x along the baseline, advancing like measure (kerning and letterSpacing)', () => {
		const style = textStyle({ fontSize: 48 });
		const d = measurer.outline('Hello', style, 10, 100);
		expect(d).toMatch(/^M/u);
		expect(d).not.toMatch(/\d[eE][+-]?\d|NaN/u);
		const box = extent(d);
		expect(box.minX).toBeGreaterThanOrEqual(10);
		expect(box.maxX).toBeLessThanOrEqual(10 + measurer.measure('Hello', style).width);
		// Round glyphs overshoot the baseline a little.
		expect(box.maxY).toBeLessThanOrEqual(101.5);
		expect(box.minY).toBeLessThan(100 - 30);
		// letterSpacing 10 moves the last of the five glyphs 4 x 10 px.
		const spaced = measurer.outline('Hello', textStyle({ fontSize: 48, letterSpacing: 10 }), 10, 100);
		expect(extent(spaced).maxX - box.maxX).toBeCloseTo(40, 0);
	});

	it('uses the fallback family for missing glyphs and draws nothing for spaces', () => {
		expect(measurer.outline('日本', textStyle({ fontSize: 32 }), 0, 40)).toMatch(/^M/u);
		expect(measurer.outline('   ', textStyle({ fontSize: 32 }), 0, 40)).toBe('');
	});

	it('measures and draws tabs and other ASCII whitespace as spaces, like canvas text', () => {
		const style = textStyle({ fontSize: 32 });
		expect(measurer.measure('A\tB\tC', style).width).toBeCloseTo(measurer.measure('A B C', style).width, 6);
		expect(measurer.hasGlyph('\t', style)).toBe(true);
		expect(measurer.outline('\t\r\f', style, 0, 40)).toBe('');
		expect(measurer.outline('A\tB', style, 0, 40)).toBe(measurer.outline('A B', style, 0, 40));
	});

	it('synthesises italic (a quarter slant about the baseline) when the face is upright, as Chromium does', () => {
		const upright = measurer.outline('I', textStyle({ fontSize: 40 }), 0, 100);
		const italic = measurer.outline('I', textStyle({ fontSize: 40, italic: true }), 0, 100);
		expect(italic).not.toBe(upright);
		const a = extent(upright);
		const b = extent(italic);
		// Same vertical extent; the top moves right by a quarter of its height above the baseline.
		expect(b.minY).toBeCloseTo(a.minY, 3);
		expect(b.maxX - a.maxX).toBeCloseTo(0.25 * (100 - a.minY), 1);
		// A real italic face is drawn as it is.
		const withItalic = createOpenTypeMeasurer([...inter400, ...inter400.map((input) => ({ ...input, style: 'italic' as const }))]);
		expect(withItalic.outline('I', textStyle({ fontSize: 40, italic: true }), 0, 100)).toBe(upright);
	});

	it('reports synthetic bold (Skia fake-bold stroke width) only for glyphs of a face lighter than 600', () => {
		// Inter has 700, Noto Sans JP only 400: the Japanese glyphs are emboldened.
		const parts = measurer.outlineParts('Ab日本', textStyle({ fontSize: 36, fontWeight: 700 }), 0, 50);
		expect(parts.map((part) => part.embolden)).toEqual([0, 36 / 32]);
		expect(parts.map((part) => part.d).join('')).toBe(measurer.outline('Ab日本', textStyle({ fontSize: 36, fontWeight: 700 }), 0, 50));
		expect(measurer.outlineParts('日', textStyle({ fontSize: 9, fontWeight: 600 }), 0, 50)[0]?.embolden).toBeCloseTo(9 / 24, 9);
		expect(measurer.outlineParts('日', textStyle({ fontSize: 22.5, fontWeight: 700 }), 0, 50)[0]?.embolden).toBeCloseTo(22.5 * (1 / 24 + 0.5 * (1 / 32 - 1 / 24)), 9);
		expect(measurer.outlineParts('日', textStyle({ fontSize: 36, fontWeight: 500 }), 0, 50)[0]?.embolden).toBe(0);
	});
});
