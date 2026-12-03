import { describe, expect, it } from 'vitest';
import {
	MAX_FONT_SIZE,
	MIN_FONT_SIZE,
	MIXED,
	NO_BACKGROUND,
	applyTextStyle,
	graphemeCeil,
	graphemeFloor,
	nextGrapheme,
	normalizeNewlines,
	normalizeRuns,
	parseDocument,
	previousGrapheme,
	replaceTextRange,
	resolveSpans,
	sameTextStyleState,
	sanitizeTextStylePatch,
	styleAt,
	styleOverride,
	textStyleState,
	toggleTextStyle,
	type RichTextInput,
	type TextRun,
	type TextStyle
} from '../src/index.js';

const base: TextStyle = { fontFamily: 'Inter', fontSize: 20, fontWeight: 400, italic: false, fill: '#000000', letterSpacing: 0 };

/** A one-text-node document around `fields`, for schema checks. */
function docWith(fields: { text: string; runs: TextRun[]; base: TextStyle }): unknown {
	const node = {
		id: 't',
		type: 'text',
		visible: true,
		locked: false,
		opacity: 1,
		transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		width: 100,
		autoHeight: true,
		paragraph: { align: 'left', lineHeight: 1.2 },
		...fields
	};
	const layer = { id: 'l', name: 'l', visible: true, locked: false, opacity: 1, children: [node] };
	return {
		schemaVersion: '1.0',
		id: 'd',
		title: 't',
		width: 100,
		height: 100,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {},
		variables: {},
		audioTracks: [],
		scenes: [{ id: 's', name: 's', durationMs: 1000, layers: [layer] }]
	};
}

function input(text: string, runs: TextRun[] = [], extra: Partial<TextStyle> = {}): RichTextInput {
	return { text, base: { ...base, ...extra }, runs };
}

/** The drawn style of every UTF-16 unit, for "draws the same" comparisons. */
function styleMap(i: RichTextInput): string[] {
	const out: string[] = [];
	for (const span of resolveSpans(i.text, i.base, i.runs)) for (let k = span.start; k < span.end; k++) out.push(JSON.stringify(Object.entries(span.style).filter(([k, v]) => v !== undefined && k !== 'bogus').sort()));
	return out;
}

describe('normalizeRuns', () => {
	it('merges adjacent equal styles, drops empty runs and values equal to the base', () => {
		const runs: TextRun[] = [
			{ start: 0, end: 2, style: { fontWeight: 700 } },
			{ start: 2, end: 4, style: { fontWeight: 700, italic: false } },
			{ start: 4, end: 4, style: { italic: true } },
			{ start: 5, end: 7, style: { fill: '#000000', underline: false } },
			{ start: 7, end: 9, style: { strike: true } }
		];
		expect(normalizeRuns(input('abcdefghij', runs))).toEqual([
			{ start: 0, end: 4, style: { fontWeight: 700 } },
			{ start: 7, end: 9, style: { strike: true } }
		]);
	});

	it('clamps to the text, sorts, resolves overlaps (earlier wins) and drops unknown keys; draws the same', () => {
		const runs = [
			{ start: 6, end: 99, style: { italic: true } },
			{ start: -3, end: 3.7, style: { fontSize: 30, bogus: 1 } as unknown as Partial<TextStyle> },
			{ start: 2, end: 5, style: { fontSize: 40 } }
		];
		const i = input('abcdefgh', runs);
		const out = normalizeRuns(i);
		expect(out).toEqual([
			{ start: 0, end: 3, style: { fontSize: 30 } },
			{ start: 3, end: 5, style: { fontSize: 40 } },
			{ start: 6, end: 8, style: { italic: true } }
		]);
		expect(styleMap({ ...i, runs: out })).toEqual(styleMap(i));
		// Schema-valid in a document.
		for (const [index, run] of out.entries()) {
			expect(run.start).toBeLessThan(run.end);
			if (index > 0) expect(run.start).toBeGreaterThanOrEqual(out[index - 1]!.end);
		}
	});

	it('snaps run boundaries inside a surrogate pair or combining sequence back to the cluster start', () => {
		// "a😀b": the emoji is UTF-16 1..3. A run starting at 2 (inside it) snaps to 1.
		expect(normalizeRuns(input('a😀b', [{ start: 2, end: 4, style: { italic: true } }]))).toEqual([{ start: 1, end: 4, style: { italic: true } }]);
		// "éx": the cluster é is 0..2; a run 1..3 snaps to 0..3.
		expect(normalizeRuns(input('éx', [{ start: 1, end: 3, style: { italic: true } }]))).toEqual([{ start: 0, end: 3, style: { italic: true } }]);
	});

	it('removes a style that equals a non-default base, keeps one that differs', () => {
		expect(normalizeRuns(input('abc', [{ start: 0, end: 3, style: { fontWeight: 700 } }], { fontWeight: 700 }))).toEqual([]);
		expect(normalizeRuns(input('abc', [{ start: 0, end: 3, style: { fontWeight: 400 } }], { fontWeight: 700 }))).toEqual([{ start: 0, end: 3, style: { fontWeight: 400 } }]);
	});

	it('styleOverride keeps only differing known keys', () => {
		expect(styleOverride({ ...base, fontWeight: 700, underline: false, background: undefined }, base)).toEqual({ fontWeight: 700 });
	});
});

describe('applyTextStyle and toggleTextStyle (RF-06: style runs)', () => {
	it('sets a patch on a range, splitting runs, and null removes a property', () => {
		const i = input('Hello world', [{ start: 0, end: 5, style: { fill: '#ff0000' } }]);
		const runs = applyTextStyle(i, 3, 8, { fontSize: 30 });
		expect(runs).toEqual([
			{ start: 0, end: 3, style: { fill: '#ff0000' } },
			{ start: 3, end: 5, style: { fill: '#ff0000', fontSize: 30 } },
			{ start: 5, end: 8, style: { fontSize: 30 } }
		]);
		expect(applyTextStyle({ ...i, runs }, 0, 11, { fill: null, fontSize: null })).toEqual([]);
	});

	it('background can be set and cleared inside a run', () => {
		const i = input('abcdef');
		const on = applyTextStyle(i, 1, 4, { background: '#ffff00' });
		expect(on).toEqual([{ start: 1, end: 4, style: { background: '#ffff00' } }]);
		expect(applyTextStyle({ ...i, runs: on }, 2, 3, { background: null })).toEqual([
			{ start: 1, end: 2, style: { background: '#ffff00' } },
			{ start: 3, end: 4, style: { background: '#ffff00' } }
		]);
	});

	it('background null takes the highlight away over a base background too (a transparent run); the state reports none', () => {
		const i = input('abc', [], { background: '#ff0000' });
		const runs = applyTextStyle(i, 0, 2, { background: null });
		expect(runs).toEqual([{ start: 0, end: 2, style: { background: NO_BACKGROUND } }]);
		expect(textStyleState({ ...i, runs }, 0, 2).background).toBeNull();
		expect(textStyleState({ ...i, runs }, 0, 3).background).toBe(MIXED);
		expect(textStyleState({ ...i, runs }, 2, 3).background).toBe('#ff0000');
		// Drawn as a transparent rect: the spans carry the transparent colour.
		expect(resolveSpans('abc', i.base, runs)[0]!.style.background).toBe(NO_BACKGROUND);
		// Setting a highlight again replaces it; without a base background the transparent run is dropped.
		expect(applyTextStyle({ ...i, runs }, 0, 2, { background: '#ff0000' })).toEqual([]);
		expect(normalizeRuns({ ...i, base: base, runs })).toEqual([]);
		const parsed = parseDocument(docWith({ text: 'abc', runs, base: i.base }));
		expect(parsed.ok).toBe(true);
	});

	it('patch values are made schema-valid: sizes and weights clamped, bad colours and types ignored', () => {
		expect(sanitizeTextStylePatch({ fontSize: 0 })).toEqual({ fontSize: MIN_FONT_SIZE });
		expect(sanitizeTextStylePatch({ fontSize: 0.004 })).toEqual({ fontSize: MIN_FONT_SIZE });
		expect(sanitizeTextStylePatch({ fontSize: 5000 })).toEqual({ fontSize: MAX_FONT_SIZE });
		expect(sanitizeTextStylePatch({ fontSize: 12.3456 })).toEqual({ fontSize: 12.35 });
		expect(sanitizeTextStylePatch({ fontSize: Number.NaN, letterSpacing: Infinity })).toEqual({});
		expect(sanitizeTextStylePatch({ fontWeight: 950 })).toEqual({ fontWeight: 900 });
		expect(sanitizeTextStylePatch({ fontWeight: 42.4 })).toEqual({ fontWeight: 100 });
		expect(sanitizeTextStylePatch({ fill: 'red', background: '#ff00ff80' })).toEqual({ background: '#ff00ff80' });
		expect(sanitizeTextStylePatch({ fontFamily: '  ', italic: 'yes' as unknown as boolean, underline: null })).toEqual({ underline: null });
		expect(sanitizeTextStylePatch({ nope: 1 } as never)).toEqual({});
		const runs = applyTextStyle(input('abc'), 0, 3, { fontSize: 0, fontWeight: 950, fill: 'nope' });
		expect(runs).toEqual([{ start: 0, end: 3, style: { fontSize: MIN_FONT_SIZE, fontWeight: 900 } }]);
		expect(parseDocument(docWith({ text: 'abc', runs, base })).ok).toBe(true);
	});

	it('toggle: removes when the whole range has it, sets it when off or mixed', () => {
		const i = input('Hello world', [{ start: 0, end: 5, style: { fontWeight: 700 } }]);
		// Whole range bold -> off.
		expect(toggleTextStyle(i, 0, 5, 'bold')).toEqual([]);
		// Mixed (bold + normal) -> bold everywhere.
		expect(toggleTextStyle(i, 3, 8, 'bold')).toEqual([{ start: 0, end: 8, style: { fontWeight: 700 } }]);
		// Off -> on, for each toggle.
		expect(toggleTextStyle(i, 6, 11, 'italic')).toEqual([...normalizeRuns(i), { start: 6, end: 11, style: { italic: true } }]);
		expect(toggleTextStyle(i, 6, 11, 'underline')).toEqual([...normalizeRuns(i), { start: 6, end: 11, style: { underline: true } }]);
		expect(toggleTextStyle(i, 6, 11, 'strike')).toEqual([...normalizeRuns(i), { start: 6, end: 11, style: { strike: true } }]);
		// Twice restores the original runs.
		const once = toggleTextStyle(i, 6, 11, 'underline');
		expect(toggleTextStyle({ ...i, runs: once }, 6, 11, 'underline')).toEqual(normalizeRuns(i));
	});

	it('toggle off on a bold base writes weight 400', () => {
		const i = input('abc', [], { fontWeight: 700 });
		expect(toggleTextStyle(i, 0, 1, 'bold')).toEqual([{ start: 0, end: 1, style: { fontWeight: 400 } }]);
	});

	it('an empty range changes nothing', () => {
		const i = input('abc', [{ start: 0, end: 1, style: { italic: true } }]);
		expect(toggleTextStyle(i, 2, 2, 'bold')).toEqual(i.runs);
		expect(applyTextStyle(i, 2, 2, { fontSize: 99 })).toEqual(i.runs);
	});

	it('styles never split a grapheme: a range inside an emoji or a combining sequence widens', () => {
		const family = '👨‍👩‍👧'; // 8 UTF-16 units, one cluster
		const i = input(`a${family}b`);
		expect(applyTextStyle(i, 2, 3, { italic: true })).toEqual([{ start: 1, end: 9, style: { italic: true } }]);
		const j = input('Café!');
		expect(applyTextStyle(j, 4, 5, { italic: true })).toEqual([{ start: 3, end: 5, style: { italic: true } }]);
	});
});

describe('replaceTextRange', () => {
	const styled = (): RichTextInput =>
		input('Hello brave world', [
			{ start: 0, end: 5, style: { fontWeight: 700 } },
			{ start: 6, end: 11, style: { italic: true } }
		]);

	it('typing extends the run before the caret and shifts later runs', () => {
		const edit = replaceTextRange(styled(), 5, 5, '!!');
		expect(edit.text).toBe('Hello!! brave world');
		expect(edit.end).toBe(7);
		expect(edit.runs).toEqual([
			{ start: 0, end: 7, style: { fontWeight: 700 } },
			{ start: 8, end: 13, style: { italic: true } }
		]);
	});

	it('at the start of the text or of a line the insertion takes the style after it', () => {
		expect(replaceTextRange(styled(), 0, 0, '>').runs[0]).toEqual({ start: 0, end: 6, style: { fontWeight: 700 } });
		const lines = input('ab\ncd', [{ start: 3, end: 5, style: { italic: true } }]);
		expect(replaceTextRange(lines, 3, 3, 'X').runs).toEqual([{ start: 3, end: 6, style: { italic: true } }]);
	});

	it('an explicit style (typing style) wins over inheritance', () => {
		const edit = replaceTextRange(styled(), 5, 5, 'X', { ...base, fontWeight: 700, underline: true });
		expect(edit.runs).toEqual([
			{ start: 0, end: 5, style: { fontWeight: 700 } },
			{ start: 5, end: 6, style: { fontWeight: 700, underline: true } },
			{ start: 7, end: 12, style: { italic: true } }
		]);
	});

	it('typing over a selection takes the style of its first replaced character, as editors do', () => {
		const i = input('Hello world', [{ start: 6, end: 11, style: { fontWeight: 700 } }]);
		// Overtyping the bold word keeps it bold (the character before it is plain).
		expect(replaceTextRange(i, 6, 11, 'X')).toMatchObject({ text: 'Hello X', runs: [{ start: 6, end: 7, style: { fontWeight: 700 } }] });
		const j = input('Hello world', [{ start: 0, end: 5, style: { fontWeight: 700 } }]);
		expect(replaceTextRange(j, 0, 5, 'X').runs).toEqual([{ start: 0, end: 1, style: { fontWeight: 700 } }]);
		// Starting on plain text inside a run's neighbour: plain.
		expect(replaceTextRange(i, 5, 8, 'X').runs).toEqual([{ start: 6, end: 9, style: { fontWeight: 700 } }]);
		// Line breaks are skipped: the first drawn replaced character counts.
		const k = input('ab\ncd', [{ start: 3, end: 5, style: { italic: true } }]);
		expect(replaceTextRange(k, 2, 4, 'X').runs).toEqual([{ start: 2, end: 4, style: { italic: true } }]);
		// Only line breaks replaced: the caret rule.
		expect(replaceTextRange(k, 2, 3, 'X').runs).toEqual([{ start: 3, end: 5, style: { italic: true } }]);
	});

	it('deleting across runs cuts both and shifts the rest; replacing a selection inside a run keeps its style', () => {
		const removed = replaceTextRange(styled(), 3, 8, '');
		expect(removed.text).toBe('Helave world');
		expect(removed.runs).toEqual([
			{ start: 0, end: 3, style: { fontWeight: 700 } },
			{ start: 3, end: 6, style: { italic: true } }
		]);
		const replaced = replaceTextRange(styled(), 3, 8, 'p, gr');
		expect(replaced.text).toBe('Help, grave world');
		expect(replaced.runs).toEqual([
			{ start: 0, end: 8, style: { fontWeight: 700 } },
			{ start: 8, end: 11, style: { italic: true } }
		]);
	});

	it('deleting a whole run removes it; deleting everything leaves no runs', () => {
		expect(replaceTextRange(styled(), 6, 11, '').runs).toEqual([{ start: 0, end: 5, style: { fontWeight: 700 } }]);
		const all = replaceTextRange(styled(), 0, 17, '');
		expect(all).toEqual({ text: '', runs: [], start: 0, end: 0 });
	});

	it('never splits a surrogate pair, an emoji sequence or a combining sequence', () => {
		const emoji = input('a😀b', [{ start: 1, end: 3, style: { italic: true } }]);
		// Deleting "half" the emoji deletes all of it.
		expect(replaceTextRange(emoji, 2, 3, '')).toMatchObject({ text: 'ab', runs: [], start: 1, end: 1 });
		// Inserting in the middle of it inserts before it.
		expect(replaceTextRange(emoji, 2, 2, 'X').text).toBe('aX😀b');
		const flag = input('🇯🇵🇧🇷'); // two regional-indicator pairs
		expect(replaceTextRange(flag, 1, 3, '').text).toBe('🇧🇷');
		const combining = input('Cafés');
		expect(replaceTextRange(combining, 4, 5, '').text).toBe('Cafs');
	});

	it('Japanese text and template placeholders are plain text', () => {
		const ja = input('こんにちは{{name}}さん', [{ start: 5, end: 13, style: { fill: '#ff0000' } }]);
		const edit = replaceTextRange(ja, 5, 5, '、');
		expect(edit.text).toBe('こんにちは、{{name}}さん');
		// "、" follows a base-styled character, so it is base; the placeholder keeps its run.
		expect(edit.runs).toEqual([{ start: 6, end: 14, style: { fill: '#ff0000' } }]);
		const typed = replaceTextRange(ja, 9, 9, 'X');
		expect(typed.text).toBe('こんにちは{{naXme}}さん');
		expect(typed.runs).toEqual([{ start: 5, end: 14, style: { fill: '#ff0000' } }]);
	});

	it('the result is always schema-valid', () => {
		const edit = replaceTextRange(styled(), 4, 7, 'é😀\n');
		expect(parseDocument(docWith({ text: edit.text, runs: edit.runs, base })).ok).toBe(true);
		const sanitized = replaceTextRange(styled(), 0, 0, 'X', { fontSize: -5, fill: 'not-a-color' as never, fontWeight: 700 });
		expect(sanitized.runs[0]?.style).toEqual({ fontSize: 1, fontWeight: 700 });
		expect(parseDocument(docWith({ text: sanitized.text, runs: sanitized.runs, base })).ok).toBe(true);
	});

	it('normalizeNewlines turns CRLF and CR into LF', () => {
		expect(normalizeNewlines('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
	});
});

describe('grapheme helpers', () => {
	it('floor, ceil, previous and next respect clusters', () => {
		const text = 'a😀é';
		expect(graphemeFloor(text, 2)).toBe(1);
		expect(graphemeCeil(text, 2)).toBe(3);
		expect(previousGrapheme(text, 5)).toBe(3);
		expect(previousGrapheme(text, 3)).toBe(1);
		expect(previousGrapheme(text, 0)).toBe(0);
		expect(nextGrapheme(text, 1)).toBe(3);
		expect(nextGrapheme(text, 3)).toBe(5);
		expect(nextGrapheme(text, 5)).toBe(5);
	});
});

describe('styleAt and textStyleState', () => {
	const i = input('Bold plain\nnext', [
		{ start: 0, end: 4, style: { fontWeight: 700, fill: '#ff0000' } },
		{ start: 11, end: 15, style: { underline: true } }
	]);

	it('styleAt follows the inheritance rule of typing', () => {
		expect(styleAt(i, 2).fontWeight).toBe(700);
		expect(styleAt(i, 4).fontWeight).toBe(700); // end of the bold run extends it
		expect(styleAt(i, 5).fontWeight).toBe(400);
		expect(styleAt(i, 11).underline).toBe(true); // line start takes the next char
		expect(styleAt(input(''), 0)).toEqual(base);
	});

	it('reports single values over a uniform range and mixed otherwise', () => {
		const bold = textStyleState(i, 0, 4);
		expect(bold).toMatchObject({ bold: true, fontWeight: 700, fill: '#ff0000', italic: false, underline: false, strike: false, background: null, fontSize: 20 });
		const mixed = textStyleState(i, 2, 8);
		expect(mixed).toMatchObject({ bold: MIXED, fontWeight: MIXED, fill: MIXED, italic: false, fontSize: 20 });
		// The newline at 10 is not drawn: "plain\n" is uniform.
		expect(textStyleState(i, 5, 11)).toMatchObject({ bold: false, underline: false });
		expect(textStyleState(i, 5, 15)).toMatchObject({ underline: MIXED });
		// Empty range: the typing style there.
		expect(textStyleState(i, 2, 2)).toMatchObject({ bold: true });
		expect(sameTextStyleState(textStyleState(i, 0, 4), textStyleState(i, 1, 3))).toBe(true);
		expect(sameTextStyleState(textStyleState(i, 0, 4), mixed)).toBe(false);
	});
});
