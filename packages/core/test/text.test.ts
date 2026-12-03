import { describe, expect, it } from 'vitest';
import {
	breakOpportunities,
	createFixedMeasurer,
	graphemeCount,
	layoutText,
	mulberry32,
	resolveSpans,
	textBoxHeight,
	truncateLayout,
	type ParagraphStyle,
	type TextLayout,
	type TextLayoutInput,
	type TextNode,
	type TextRun,
	type TextStyle
} from '../src/index.js';
import { identity } from './helpers.js';

const measurer = createFixedMeasurer();

const base: TextStyle = {
	fontFamily: 'Inter',
	fontSize: 10,
	fontWeight: 400,
	italic: false,
	fill: '#000000',
	letterSpacing: 0
};

function lay(
	text: string,
	width: number,
	options: { align?: ParagraphStyle['align']; lineHeight?: number; runs?: TextRun[]; base?: Partial<TextStyle> } = {}
): TextLayout {
	const input: TextLayoutInput = {
		text,
		runs: options.runs ?? [],
		base: { ...base, ...options.base },
		paragraph: { align: options.align ?? 'left', lineHeight: options.lineHeight ?? 1.5 },
		width
	};
	return layoutText(input, measurer);
}

/** Compact view of the lines: [start, end, width, hardBreak]. */
function shape(layout: TextLayout): [number, number, number, boolean][] {
	return layout.lines.map((line) => [line.start, line.end, line.width, line.hardBreak]);
}

function lineTexts(text: string, layout: TextLayout): string[] {
	return layout.lines.map((line) => text.slice(line.start, line.end));
}

describe('createFixedMeasurer', () => {
	it('advances 0.5 em per narrow grapheme and 1 em per wide one, with 0.8/0.2 em ascent/descent', () => {
		expect(measurer.measure('abc', base)).toEqual({ width: 15, ascent: 8, descent: 2 });
		expect(measurer.measure('日本', base)).toEqual({ width: 20, ascent: 8, descent: 2 });
		expect(measurer.measure('aあ', base).width).toBe(15);
		expect(measurer.measure('カタカナ', base).width).toBe(40);
		expect(measurer.measure('한국', base).width).toBe(20);
		expect(measurer.measure('Ａ', base).width).toBe(10); // fullwidth A
		expect(measurer.measure('ｱ', base).width).toBe(5); // halfwidth katakana stays narrow
		expect(measurer.measure('　。「', base).width).toBe(30); // CJK space and punctuation
		expect(measurer.measure('abc', { ...base, fontSize: 20 })).toEqual({ width: 30, ascent: 16, descent: 4 });
	});

	it('measures emoji presentation clusters as one wide grapheme', () => {
		expect(measurer.measure('👍🏽', base).width).toBe(10);
		expect(measurer.measure('👨‍👩‍👧', base).width).toBe(10);
		expect(measurer.measure('🇯🇵', base).width).toBe(10);
		expect(measurer.measure('1️⃣', base).width).toBe(10); // keycap with VS16
		expect(measurer.measure('1', base).width).toBe(5);
		expect(measurer.measure('©', base).width).toBe(5); // text presentation by default
		expect(measurer.measure('é', base).width).toBe(5);
	});

	it('returns zero width for empty text but keeps the font box', () => {
		expect(measurer.measure('', base)).toEqual({ width: 0, ascent: 8, descent: 2 });
	});

	it('ignores weight, italic and family', () => {
		const styled: TextStyle = { ...base, fontWeight: 900, italic: true, fontFamily: 'Other' };
		expect(measurer.measure('Hello', styled)).toEqual(measurer.measure('Hello', base));
	});

	it('honours custom ems', () => {
		const custom = createFixedMeasurer({ charEm: 0.6, wideEm: 2, ascentEm: 0.75, descentEm: 0.25 });
		expect(custom.measure('ab', base)).toEqual({ width: 12, ascent: 7.5, descent: 2.5 });
		expect(custom.measure('日', base).width).toBe(20);
	});
});

describe('graphemeCount', () => {
	it('counts user-perceived characters', () => {
		expect(graphemeCount('')).toBe(0);
		expect(graphemeCount('abc')).toBe(3);
		expect(graphemeCount('👨‍👩‍👧')).toBe(1);
		expect(graphemeCount('👍🏽a')).toBe(2);
		expect(graphemeCount('🇯🇵🇫🇷')).toBe(2);
		expect(graphemeCount('é')).toBe(1);
		expect(graphemeCount('\r\n')).toBe(1);
		expect(graphemeCount('日本語')).toBe(3);
	});
});

describe('resolveSpans', () => {
	const red = '#ff0000';

	it('returns [] for empty text', () => {
		expect(resolveSpans('', base, [{ start: 0, end: 3, style: { fill: red } }])).toEqual([]);
	});

	it('covers the whole text with base when there are no runs', () => {
		expect(resolveSpans('hello', base, [])).toEqual([{ start: 0, end: 5, style: base }]);
	});

	it('splits around a run and merges the run style over base', () => {
		expect(resolveSpans('hello world', base, [{ start: 2, end: 4, style: { fill: red } }])).toEqual([
			{ start: 0, end: 2, style: base },
			{ start: 2, end: 4, style: { ...base, fill: red } },
			{ start: 4, end: 11, style: base }
		]);
	});

	it('handles runs at both edges', () => {
		expect(
			resolveSpans('abcdef', base, [
				{ start: 0, end: 2, style: { fontSize: 20 } },
				{ start: 4, end: 6, style: { italic: true } }
			])
		).toEqual([
			{ start: 0, end: 2, style: { ...base, fontSize: 20 } },
			{ start: 2, end: 4, style: base },
			{ start: 4, end: 6, style: { ...base, italic: true } }
		]);
	});

	it('merges adjacent spans with equal resolved styles', () => {
		expect(resolveSpans('abcdef', base, [{ start: 1, end: 3, style: { fill: base.fill } }])).toEqual([
			{ start: 0, end: 6, style: base }
		]);
		expect(
			resolveSpans('abcdef', base, [
				{ start: 1, end: 3, style: { fill: red } },
				{ start: 3, end: 5, style: { fill: red } }
			])
		).toEqual([
			{ start: 0, end: 1, style: base },
			{ start: 1, end: 5, style: { ...base, fill: red } },
			{ start: 5, end: 6, style: base }
		]);
	});

	it('is deterministic on malformed runs: clamps, sorts, ignores empty and clips overlaps', () => {
		expect(
			resolveSpans('abcdef', base, [
				{ start: 4, end: 99, style: { italic: true } },
				{ start: -3, end: 2, style: { fill: red } },
				{ start: 1, end: 3, style: { fontSize: 20 } },
				{ start: 3, end: 3, style: { fontWeight: 700 } }
			])
		).toEqual([
			{ start: 0, end: 2, style: { ...base, fill: red } },
			{ start: 2, end: 3, style: { ...base, fontSize: 20 } },
			{ start: 3, end: 4, style: base },
			{ start: 4, end: 6, style: { ...base, italic: true } }
		]);
	});
});

describe('breakOpportunities', () => {
	it('returns [] for empty text and text without opportunities', () => {
		expect(breakOpportunities('')).toEqual([]);
		expect(breakOpportunities('word')).toEqual([]);
		expect(breakOpportunities('a b')).toEqual([]); // no-break space
	});

	it('breaks before and after whitespace', () => {
		expect(breakOpportunities('hello world foo')).toEqual([5, 6, 11, 12]);
		expect(breakOpportunities(' a')).toEqual([1]);
	});

	it('breaks after a hyphen that follows a letter or digit', () => {
		expect(breakOpportunities('well-known')).toEqual([5]);
		expect(breakOpportunities('-5 x')).toEqual([2, 3]);
	});

	it('breaks between CJK graphemes and at CJK/Latin edges', () => {
		expect(breakOpportunities('ab日本cd')).toEqual([2, 3, 4]);
		expect(breakOpportunities('日本語の文章です。')).toEqual([1, 2, 3, 4, 5, 6, 7]); // never before 。
	});

	it('applies kinsoku: no break before small kana, ー or closing brackets, none after opening ones', () => {
		expect(breakOpportunities('ラーメン')).toEqual([2, 3]);
		expect(breakOpportunities('「こんにちは」と言った')).toEqual([2, 3, 4, 5, 7, 8, 10]);
		expect(breakOpportunities('日本(テスト)')).toEqual([1, 2, 4, 5]);
		expect(breakOpportunities('日本、です')).toEqual([1, 3, 4]);
	});

	it('never splits grapheme clusters', () => {
		expect(breakOpportunities('👨‍👩‍👧 x')).toEqual([8, 9]);
		expect(breakOpportunities('日👍🏽本')).toEqual([1, 5]);
	});
});

describe('layoutText (RF-06: one shared layout)', () => {
	it('lays out a single line with exact geometry', () => {
		const layout = lay('hello', 100);
		expect(layout.width).toBe(100);
		expect(layout.height).toBe(15);
		expect(layout.lines).toEqual([
			{
				start: 0,
				end: 5,
				top: 0,
				baseline: 10.5,
				height: 15,
				width: 25,
				runs: [{ start: 0, end: 5, text: 'hello', style: base, x: 0, width: 25 }],
				hardBreak: true
			}
		]);
	});

	it('gives exactly one empty line for empty text', () => {
		const layout = lay('', 100);
		expect(layout.height).toBe(15);
		expect(layout.lines).toEqual([
			{ start: 0, end: 0, top: 0, baseline: 10.5, height: 15, width: 0, runs: [], hardBreak: true }
		]);
	});

	it('wraps at spaces with exact break offsets and line widths', () => {
		const text = 'hello world foo';
		expect(shape(lay(text, 60))).toEqual([
			[0, 11, 55, false],
			[12, 15, 15, true]
		]);
		const narrow = lay(text, 40);
		expect(shape(narrow)).toEqual([
			[0, 5, 25, false],
			[6, 11, 25, false],
			[12, 15, 15, true]
		]);
		expect(narrow.lines.map((line) => line.top)).toEqual([0, 15, 30]);
		expect(narrow.lines.map((line) => line.baseline)).toEqual([10.5, 25.5, 40.5]);
		expect(narrow.height).toBe(45);
		// Content that fits exactly does not wrap.
		expect(shape(lay(text, 75))).toEqual([[0, 15, 75, true]]);
	});

	it('breaks a word that does not fit at grapheme boundaries', () => {
		expect(lineTexts('abcdefghij', lay('abcdefghij', 20))).toEqual(['abcd', 'efgh', 'ij']);
		expect(lineTexts('ab abcdefgh', lay('ab abcdefgh', 20))).toEqual(['ab', 'abcd', 'efgh']);
		// Width 0: one grapheme per line, overflowing the box.
		expect(shape(lay('abc', 0))).toEqual([
			[0, 1, 5, false],
			[1, 2, 5, false],
			[2, 3, 5, true]
		]);
		// NaN and negative widths behave like 0.
		expect(shape(lay('ab', Number.NaN))).toEqual(shape(lay('ab', 0)));
		expect(shape(lay('ab', -5))).toEqual(shape(lay('ab', 0)));
	});

	it('does not wrap with an infinite width and reports the widest line as box width', () => {
		const layout = lay('hello world\nhi', Infinity, { align: 'right' });
		expect(layout.width).toBe(55);
		expect(shape(layout)).toEqual([
			[0, 11, 55, true],
			[12, 14, 10, true]
		]);
		expect(layout.lines[1]?.runs[0]?.x).toBe(45);
	});

	it('handles hard breaks, empty lines, a trailing newline, \\r\\n and lone \\r', () => {
		const layout = lay('ab\n\ncd', 100);
		expect(shape(layout)).toEqual([
			[0, 2, 10, true],
			[3, 3, 0, true],
			[4, 6, 10, true]
		]);
		expect(layout.lines.map((line) => line.top)).toEqual([0, 15, 30]);
		expect(layout.lines[1]?.runs).toEqual([]);
		expect(layout.height).toBe(45);
		expect(shape(lay('ab\n', 100))).toEqual([
			[0, 2, 10, true],
			[3, 3, 0, true]
		]);
		const crlf = lay('ab\r\ncd', 100);
		expect(shape(crlf)).toEqual([
			[0, 2, 10, true],
			[4, 6, 10, true]
		]);
		expect(crlf.lines.flatMap((line) => line.runs.map((run) => run.text))).toEqual(['ab', 'cd']);
		expect(shape(lay('a\r\n\r\nb', 100))).toEqual([
			[0, 1, 5, true],
			[3, 3, 0, true],
			[5, 6, 5, true]
		]);
		expect(shape(lay('a\rb', 100))).toEqual([
			[0, 1, 5, true],
			[2, 3, 5, true]
		]);
	});

	it('hangs trailing whitespace: excluded from width, end and runs', () => {
		const layout = lay('ab cd', 15);
		expect(shape(layout)).toEqual([
			[0, 2, 10, false],
			[3, 5, 10, true]
		]);
		expect(layout.lines[0]?.runs.map((run) => run.text)).toEqual(['ab']);
		// Several spaces hang together; the next line starts at the word.
		expect(shape(lay('ab   cd', 15))).toEqual([
			[0, 2, 10, false],
			[5, 7, 10, true]
		]);
		// Hanging spaces do not shift centred or right-aligned text.
		expect(lay('ab cd', 15, { align: 'center' }).lines[0]?.runs[0]?.x).toBe(2.5);
		expect(lay('ab cd', 15, { align: 'right' }).lines[0]?.runs[0]?.x).toBe(5);
		// Trailing spaces before a hard break stay in the runs but not in the width.
		const hard = lay('ab  \ncd', 100, { align: 'right' });
		expect(shape(hard)).toEqual([
			[0, 4, 10, true],
			[5, 7, 10, true]
		]);
		expect(hard.lines[0]?.runs.map((run) => [run.text, run.x])).toEqual([['ab  ', 90]]);
		// Leading spaces of a paragraph are kept and measured.
		expect(shape(lay('  ab', 100))).toEqual([[0, 4, 20, true]]);
		// A whitespace-only paragraph has zero visible width.
		expect(shape(lay('   ', 100))).toEqual([[0, 3, 0, true]]);
	});

	it('positions center, right and justify runs exactly', () => {
		expect(lay('hello', 100, { align: 'center' }).lines[0]?.runs[0]?.x).toBe(37.5);
		expect(lay('hello', 100, { align: 'right' }).lines[0]?.runs[0]?.x).toBe(75);
		expect(lay('hello', 100, { align: 'left' }).lines[0]?.runs[0]?.x).toBe(0);

		const justified = lay('aa bb cc dd', 50, { align: 'justify' });
		expect(shape(justified)).toEqual([
			[0, 8, 40, false],
			[9, 11, 10, true]
		]);
		expect(justified.lines[0]?.runs.map((run) => [run.text, run.x, run.width])).toEqual([
			['aa', 0, 10],
			[' ', 10, 10],
			['bb', 20, 10],
			[' ', 30, 10],
			['cc', 40, 10]
		]);
		// The last (hard-broken) line is left aligned and not split.
		expect(justified.lines[1]?.runs.map((run) => [run.text, run.x, run.width])).toEqual([['dd', 0, 10]]);

		// A soft-broken line with a single word stays left aligned.
		const single = lay('abcdef gh', 30, { align: 'justify' });
		expect(single.lines[0]?.runs.map((run) => [run.text, run.x, run.width])).toEqual([['abcdef', 0, 30]]);
		expect(lay('abcdefgh', 20, { align: 'justify' }).lines[0]?.runs.map((run) => [run.text, run.x])).toEqual([
			['abcd', 0]
		]);
	});

	it('justifies across style changes, giving each gap the same extra space', () => {
		const layout = lay('ab cd ef gh', 40, {
			align: 'justify',
			runs: [{ start: 1, end: 4, style: { fill: '#ff0000' } }]
		});
		expect(shape(layout)).toEqual([
			[0, 8, 40, false],
			[9, 11, 10, true]
		]);
		expect(layout.lines[0]?.runs.map((run) => [run.text, run.x, run.width, run.style.fill])).toEqual([
			['a', 0, 5, '#000000'],
			['b', 5, 5, '#ff0000'],
			[' ', 10, 5, '#ff0000'],
			['c', 15, 5, '#ff0000'],
			['d', 20, 5, '#000000'],
			[' ', 25, 5, '#000000'],
			['ef', 30, 10, '#000000']
		]);
		// 5 px of slack spread over two gaps.
		const wider = lay('aa bb cc dd', 45, { align: 'justify' });
		expect(wider.lines[0]?.runs.map((run) => [run.text, run.x, run.width])).toEqual([
			['aa', 0, 10],
			[' ', 10, 7.5],
			['bb', 17.5, 10],
			[' ', 27.5, 7.5],
			['cc', 35, 10]
		]);
	});

	it('uses the largest font on the line for height and baseline', () => {
		const runs: TextRun[] = [{ start: 3, end: 5, style: { fontSize: 20 } }];
		const one = lay('ab CD', 100, { runs });
		expect(one.lines).toHaveLength(1);
		const line = one.lines[0];
		expect(line?.height).toBe(30);
		expect(line?.baseline).toBe(21); // (30 - (16 + 4)) / 2 + 16
		expect(line?.width).toBe(35);
		expect(line?.runs.map((run) => [run.text, run.x, run.width, run.style.fontSize])).toEqual([
			['ab ', 0, 15, 10],
			['CD', 15, 20, 20]
		]);

		const two = lay('ab CD', 30, { runs });
		expect(shape(two)).toEqual([
			[0, 2, 10, false],
			[3, 5, 20, true]
		]);
		expect(two.lines.map((l) => [l.top, l.height, l.baseline])).toEqual([
			[0, 15, 10.5],
			[15, 30, 36]
		]);
		expect(two.height).toBe(45);
		expect(lay('ab', 100, { lineHeight: 2 }).lines[0]?.baseline).toBe(13); // (20 - 10) / 2 + 8
	});

	it('adds letterSpacing once per grapheme', () => {
		expect(lay('abc', 100, { base: { letterSpacing: 2 } }).lines[0]?.width).toBe(21);
		const mixed = lay('ab日', 100, { runs: [{ start: 2, end: 3, style: { letterSpacing: 1 } }], base: { letterSpacing: 2 } });
		expect(mixed.lines[0]?.runs.map((run) => [run.text, run.x, run.width])).toEqual([
			['ab', 0, 14],
			['日', 14, 11]
		]);
		expect(lay('👍🏽a', 100, { base: { letterSpacing: 2 } }).lines[0]?.width).toBe(19);
		// Letter spacing participates in wrapping: "aa bb" is 35 px with spacing 2.
		expect(shape(lay('aa bb', 25, { base: { letterSpacing: 2 } }))).toEqual([
			[0, 2, 14, false],
			[3, 5, 14, true]
		]);
	});

	it('wraps Japanese text honouring kinsoku', () => {
		const sentence = '日本語の文章です。';
		const layout = lay(sentence, 80);
		expect(lineTexts(sentence, layout)).toEqual(['日本語の文章で', 'す。']);
		expect(shape(layout)).toEqual([
			[0, 7, 70, false],
			[7, 9, 20, true]
		]);
		// A line never starts with the prolonged sound mark.
		expect(lineTexts('カラー', lay('カラー', 20))).toEqual(['カ', 'ラー']);
		// A line never ends with an opening bracket.
		expect(lineTexts('あいう「えお」', lay('あいう「えお」', 40))).toEqual(['あいう', '「えお」']);
		// Small kana stay with the preceding character.
		expect(lineTexts('きゃっと', lay('きゃっと', 30))).toEqual(['きゃっ', 'と']);
		// Every soft break of a longer passage respects both kinsoku sets.
		const passage = '「吾輩は猫である。」名前はまだ無い。どこで生れたかとんと見当がつかぬ。';
		for (const width of [30, 40, 50, 60, 70]) {
			const lines = lineTexts(passage, lay(passage, width));
			expect(lines.join('')).toBe(passage);
			for (const line of lines) {
				expect('、。」ーっゃ'.includes(line[0] ?? ''), `${width}: ${line}`).toBe(false);
				expect(line.endsWith('「'), `${width}: ${line}`).toBe(false);
			}
		}
	});

	it('never splits emoji grapheme clusters, even when forced', () => {
		const family = '👨‍👩‍👧';
		const layout = lay(family + family, 10);
		expect(shape(layout)).toEqual([
			[0, 8, 10, false],
			[8, 16, 10, true]
		]);
		expect(lineTexts(family + family, lay(family + family, 5))).toEqual([family, family]);
		expect(lineTexts('🇯🇵🇯🇵', lay('🇯🇵🇯🇵', 15))).toEqual(['🇯🇵', '🇯🇵']);
	});

	it('snaps style boundaries inside a grapheme cluster to the cluster start', () => {
		const layout = lay('👍🏽ab', 100, { runs: [{ start: 2, end: 5, style: { fill: '#ff0000' } }] });
		expect(layout.lines[0]?.runs.map((run) => [run.start, run.end, run.text, run.x, run.width, run.style.fill])).toEqual([
			[0, 5, '👍🏽a', 0, 15, '#ff0000'],
			[5, 6, 'b', 15, 5, '#000000']
		]);
	});

	it('is deterministic', () => {
		const input = 'The quick brown fox — 日本語のテキスト。\n👨‍👩‍👧 jumps';
		expect(lay(input, 73, { align: 'justify' })).toEqual(lay(input, 73, { align: 'justify' }));
	});
});

describe('truncateLayout', () => {
	it('cuts run text without reflowing and never splits a surrogate pair', () => {
		const text = 'a😀b'; // a: 0, 😀: 1-2, b: 3
		const layout = lay(text, 100);
		expect(layout.lines[0]?.runs[0]?.width).toBe(20);

		const two = truncateLayout(layout, 2); // cut falls inside the surrogate pair
		expect(two.lines[0]?.runs).toEqual([{ start: 0, end: 1, text: 'a', style: base, x: 0, width: 20 / 3 }]);
		const three = truncateLayout(layout, 3);
		expect(three.lines[0]?.runs.map((run) => [run.end, run.text, run.width])).toEqual([[3, 'a😀', 40 / 3]]);
		expect(truncateLayout(layout, 4)).toEqual(layout);
		expect(truncateLayout(layout, Infinity)).toEqual(layout);
		expect(truncateLayout(layout, 0).lines[0]?.runs).toEqual([]);
		expect(truncateLayout(layout, -3).lines[0]?.runs).toEqual([]);
		expect(truncateLayout(layout, Number.NaN).lines[0]?.runs).toEqual([]);
		expect(truncateLayout(layout, 1.9).lines[0]?.runs.map((run) => run.text)).toEqual(['a']);
	});

	it('keeps every line geometry and drops runs at or after the cut', () => {
		const layout = lay('ab cd', 15, { align: 'center' });
		const cut = truncateLayout(layout, 4);
		expect(cut.width).toBe(layout.width);
		expect(cut.height).toBe(layout.height);
		expect(cut.lines.map((line) => [line.start, line.end, line.top, line.baseline, line.height, line.width])).toEqual(
			layout.lines.map((line) => [line.start, line.end, line.top, line.baseline, line.height, line.width])
		);
		expect(cut.lines.map((line) => line.runs.map((run) => [run.text, run.x, run.width]))).toEqual([
			[['ab', 2.5, 10]],
			[['c', 2.5, 5]]
		]);
		expect(truncateLayout(layout, 3).lines[1]?.runs).toEqual([]);
	});

	it('does not mutate the input layout', () => {
		const layout = lay('hello world', 30);
		const snapshot = JSON.parse(JSON.stringify(layout)) as TextLayout;
		truncateLayout(layout, 3);
		expect(layout).toEqual(snapshot);
	});

	it('keeps whole emoji sequences', () => {
		const family = '👨‍👩‍👧';
		const layout = lay(`${family}x`, 100);
		expect(truncateLayout(layout, 5).lines[0]?.runs).toEqual([]);
		expect(truncateLayout(layout, 8).lines[0]?.runs.map((run) => [run.text, run.width])).toEqual([[family, 7.5]]);
	});
});

describe('textBoxHeight', () => {
	const node = (extra: Partial<TextNode>): TextNode => ({
		id: 't1',
		type: 'text',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 40,
		autoHeight: true,
		text: 'hello world foo',
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.5 },
		base,
		...extra
	});

	it('uses the layout height when autoHeight is set', () => {
		expect(textBoxHeight(node({ height: 999 }), measurer)).toBe(45);
	});

	it('uses the fixed height otherwise, falling back to the layout height', () => {
		expect(textBoxHeight(node({ autoHeight: false, height: 99 }), measurer)).toBe(99);
		expect(textBoxHeight(node({ autoHeight: false }), measurer)).toBe(45);
	});
});

describe('layoutText property: seeded random strings', () => {
	const alphabet = ['a', 'b', 'W', 'é', ' ', '  ', '\t', '\n', '\r\n', '-', '.', '日', '本', '。', 'ー', '「', '」', 'ゃ', '👍🏽', '👨‍👩‍👧', '🇯🇵'];
	const whitespaceOnly = /^[\s]*$/u;

	it('keeps lines inside the box and loses no characters', () => {
		const random = mulberry32(0xc0ffee);
		const pick = (n: number): number => Math.floor(random() * n);
		for (let sample = 0; sample < 200; sample++) {
			let text = '';
			const parts = pick(40);
			for (let i = 0; i < parts; i++) text += alphabet[pick(alphabet.length)];
			const runs: TextRun[] = [];
			let cursor = 0;
			while (cursor < text.length && runs.length < 3) {
				const start = cursor + pick(text.length - cursor);
				const end = Math.min(text.length, start + 1 + pick(6));
				runs.push({ start, end, style: { fontSize: pick(2) === 0 ? 10 : 20, letterSpacing: pick(3) } });
				cursor = end;
			}
			const width = pick(121);
			const align = (['left', 'center', 'right', 'justify'] as const)[pick(4)] ?? 'left';
			const layout = lay(text, width, { runs, align });
			const context = `sample ${sample}: ${JSON.stringify(text)} width ${width}`;

			expect(layout.lines.length, context).toBeGreaterThan(0);
			let previousEnd = 0;
			let top = 0;
			for (const line of layout.lines) {
				const lineText = text.slice(line.start, line.end);
				// Visible content: hard-broken lines keep trailing whitespace in their runs.
				if (graphemeCount(lineText.replace(/\s+$/u, '')) > 1) expect(line.width, context).toBeLessThanOrEqual(width);
				// Gaps between lines only hold hung whitespace and newlines.
				expect(whitespaceOnly.test(text.slice(previousEnd, line.start)), context).toBe(true);
				// Runs are contiguous and reproduce the line text.
				expect(line.runs.map((run) => run.text).join(''), context).toBe(lineText);
				let at = line.start;
				for (const run of line.runs) {
					expect(run.start, context).toBe(at);
					expect(run.text, context).toBe(text.slice(run.start, run.end));
					at = run.end;
				}
				expect(line.top, context).toBe(top);
				top += line.height;
				previousEnd = line.end;
			}
			expect(whitespaceOnly.test(text.slice(previousEnd)), context).toBe(true);
			expect(layout.height, context).toBe(top);
			// One hard-broken line per paragraph.
			const paragraphs = text.split(/\r\n|\n|\r/u).length;
			expect(layout.lines.filter((line) => line.hardBreak).length, context).toBe(paragraphs);
			// Concatenating line texts and the removed whitespace reproduces the input.
			let rebuilt = '';
			let cursorEnd = 0;
			for (const line of layout.lines) {
				rebuilt += text.slice(cursorEnd, line.start) + line.runs.map((run) => run.text).join('');
				cursorEnd = line.end;
			}
			rebuilt += text.slice(cursorEnd);
			expect(rebuilt, context).toBe(text);
		}
	});
});

describe('review regressions', () => {
	it('breaks after every hyphen that has a following grapheme, except a leading numeric sign', () => {
		expect(breakOpportunities('-abc')).toEqual([1]);
		expect(breakOpportunities('x)-y')).toEqual([3]);
		expect(breakOpportunities('(a)-(b)')).toEqual([4]);
		expect(breakOpportunities('a--b')).toEqual([2, 3]);
		expect(breakOpportunities('A-5')).toEqual([2]);
		expect(breakOpportunities('abc-')).toEqual([]);
		expect(breakOpportunities('x -5')).toEqual([1, 2]);
		expect(lineTexts('(a)-(b)', lay('(a)-(b)', 20))).toEqual(['(a)-', '(b)']);
	});

	it('sums the fixed measurer width per grapheme, in order', () => {
		const custom = createFixedMeasurer({ charEm: 0.1, wideEm: 0.3 });
		expect(custom.measure('abc', base).width).toBe(10 * 0.1 + 10 * 0.1 + 10 * 0.1);
		expect(custom.measure('a日b', base).width).toBe(10 * 0.1 + 10 * 0.3 + 10 * 0.1);
	});

	it('keeps trailing whitespace in the runs and end at a hard line end, not in the width', () => {
		const hard = lay('ab  \ncd', 100);
		expect(shape(hard)).toEqual([
			[0, 4, 10, true],
			[5, 7, 10, true]
		]);
		expect(hard.lines[0]?.runs.map((run) => [run.text, run.x, run.width])).toEqual([['ab  ', 0, 20]]);
		// Right alignment uses the visible width, so the spaces sit past the edge.
		expect(lay('ab  \ncd', 100, { align: 'right' }).lines[0]?.runs.map((run) => [run.text, run.x])).toEqual([['ab  ', 90]]);
		// The last line of the text is a hard end too.
		expect(lay('ab ', 100).lines[0]?.runs.map((run) => run.text)).toEqual(['ab ']);
		// Soft ends still hang.
		expect(lay('ab cd', 15).lines[0]?.runs.map((run) => run.text)).toEqual(['ab']);
	});

	it('takes the line height of a whitespace-only line from its spans', () => {
		const line = lay('   ', 100, { runs: [{ start: 0, end: 3, style: { fontSize: 20 } }] }).lines[0];
		expect(line?.height).toBe(30);
		expect(line?.baseline).toBe(21);
		expect(line?.width).toBe(0);
		expect(line?.runs.map((run) => run.text)).toEqual(['   ']);
		// A soft-broken whitespace-only line (leading spaces before a word that does not fit).
		const soft = lay('   abcd', 10, { runs: [{ start: 0, end: 3, style: { fontSize: 20 } }] });
		expect(soft.lines[0]?.height).toBe(30);
		expect(soft.lines[0]?.runs).toEqual([]);
		// A truly empty line uses base.fontSize.
		expect(lay('a\n\nb', 100, { runs: [{ start: 0, end: 4, style: { fontSize: 20 } }] }).lines[1]?.height).toBe(15);
	});

	it('measures VS15 text-presentation emoji as narrow', () => {
		expect(measurer.measure('☔︎', base).width).toBe(5);
		expect(measurer.measure('☔', base).width).toBe(10);
		expect(measurer.measure('☔️', base).width).toBe(10);
	});

	it('lays out long paragraphs in linear time', () => {
		const cjk = '日'.repeat(20000);
		let t = process.hrtime.bigint();
		const one = lay(cjk, Infinity);
		const cjkMs = Number(process.hrtime.bigint() - t) / 1e6;
		expect(one.lines.length).toBe(1);
		expect(one.lines[0]?.width).toBe(200000);
		t = process.hrtime.bigint();
		const latin = lay('ab '.repeat(5000), 1e9);
		const latinMs = Number(process.hrtime.bigint() - t) / 1e6;
		expect(latin.lines.length).toBe(1);
		expect(latin.lines[0]?.width).toBe(5000 * 15 - 5);
		t = process.hrtime.bigint();
		const wrapped = lay('ab '.repeat(5000), 1000);
		const wrappedMs = Number(process.hrtime.bigint() - t) / 1e6;
		expect(wrapped.lines.length).toBe(75);
		t = process.hrtime.bigint();
		const word = lay('a'.repeat(20000), 1e5 - 1);
		const wordMs = Number(process.hrtime.bigint() - t) / 1e6;
		expect(word.lines.map((line) => line.end - line.start)).toEqual([19999, 1]);
		expect(cjkMs).toBeLessThan(2000);
		expect(latinMs).toBeLessThan(2000);
		expect(wrappedMs).toBeLessThan(2000);
		expect(wordMs).toBeLessThan(2000);
	});

	it('breaks a long run without break opportunities (a URL, base64) measuring O(n) characters, with the same lines', () => {
		let measured = 0;
		const counting = {
			measure: (text: string, style: TextStyle) => {
				measured += text.length;
				return measurer.measure(text, style);
			}
		};
		const layOut = (text: string, width: number, style: Partial<TextStyle> = {}): TextLayout =>
			layoutText({ text, runs: [], base: { ...base, ...style }, paragraph: { align: 'left', lineHeight: 1.5 }, width }, counting);
		// 5 px per "a": 80 per 400 px line; the word after the run still wraps normally.
		const text = 'a'.repeat(20000) + ' tail end';
		const layout = layOut(text, 400);
		expect(layout.lines.length).toBe(251);
		expect(layout.lines.slice(0, 250).every((line, i) => line.start === i * 80 && line.end === (i + 1) * 80)).toBe(true);
		expect(text.slice(layout.lines[250]!.start, layout.lines[250]!.end)).toBe('tail end');
		// Was ~n²/2 / 80 (≈ 2.5M units); now a small multiple of n.
		expect(measured).toBeLessThan(text.length * 15);
		// A style run and a CJK run inside the long word keep exact breaks.
		measured = 0;
		const mixed = layoutText(
			{ text: 'a'.repeat(3000) + '日'.repeat(10) + 'a'.repeat(3000), runs: [{ start: 100, end: 200, style: { fontSize: 20 } }], base, paragraph: { align: 'left', lineHeight: 1.5 }, width: 400 },
			counting
		);
		for (const line of mixed.lines) expect(line.width).toBeLessThanOrEqual(400 + 1e-6);
		expect(mixed.lines.reduce((sum, line) => sum + (line.end - line.start), 0)).toBe(6010);
		// Contextual shaping: a word-final "y" carries a 20 px swash that goes away when a letter follows, so the
		// 256-unit prefix (1300 px) is wider than the whole word (1285 px). A box between the two keeps the word on one
		// line, as measuring the whole word does (a prefix over the limit alone must not break it early).
		const swash = {
			measure: (text: string, style: TextStyle) => {
				const metrics = measurer.measure(text, style);
				return { ...metrics, width: [...text].length * 5 + (text.endsWith('y') ? 20 : 0) };
			}
		};
		const shaped = 'a'.repeat(255) + 'yb tail';
		for (const width of [1285, 1290, 1299]) {
			const lines = layoutText({ text: shaped, runs: [], base, paragraph: { align: 'left', lineHeight: 1.5 }, width }, swash).lines;
			expect(lines.map((line) => [line.start, line.end, line.width])).toEqual([
				[0, 257, 1285],
				[258, 262, 20]
			]);
		}
		// Negative letter spacing (widths not monotonic) keeps the exact full measurement: 4 px per "a", 100 per line.
		const tight = layOut('a'.repeat(1000), 400, { letterSpacing: -1 });
		expect(tight.lines.map((line) => line.end - line.start)).toEqual(Array(10).fill(100));
	});

	it('applies kinsoku across whitespace', () => {
		const ja = '日本語　。です';
		for (const line of lineTexts(ja, lay(ja, 35))) expect(line.startsWith('。'), line).toBe(false);
		for (const line of lineTexts('a Bonjour !', lay('a Bonjour !', 45))) expect(line.startsWith('!'), line).toBe(false);
		const open = lay('「 abcdef', 20);
		expect(lineTexts('「 abcdef', open)[0]?.endsWith('「')).toBe(false);
		expect(breakOpportunities('Bonjour !')).toEqual([]);
		expect(breakOpportunities('「 ab')).toEqual([]);
		expect(breakOpportunities('日本語　。です')).toEqual([1, 2, 5, 6]);
		expect(lineTexts(ja, lay(ja, 35))).toEqual(['日本', '語　。', 'です']);
		expect(lineTexts('a Bonjour !', lay('a Bonjour !', 45))).toEqual(['a', 'Bonjour !']);
		expect(breakOpportunities('end. Next')).toEqual([4, 5]);
	});
});
