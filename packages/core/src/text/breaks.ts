import { splitGraphemes } from './measure.js';

const wordSegmenter: Intl.Segmenter = new Intl.Segmenter('und', { granularity: 'word' });

/** Non-breaking spaces: whitespace that must neither allow a break nor hang. */
const NON_BREAKING_SPACES = new Set([' ', ' ', ' ', '﻿']);
const WHITESPACE = /^\s+$/u;

/**
 * Whether a grapheme is breaking whitespace (spaces, tabs, ideographic space,
 * newlines...). No-break spaces (U+00A0, U+2007, U+202F, U+FEFF) are not.
 * Internal helper shared with the layout (trailing whitespace hangs).
 */
export function isBreakingSpace(grapheme: string): boolean {
	return grapheme.length > 0 && !NON_BREAKING_SPACES.has(grapheme) && WHITESPACE.test(grapheme);
}

/**
 * Whether a grapheme is CJK for line breaking: CJK radicals, symbols and
 * punctuation (U+3000-303F), Hiragana, Katakana (incl. the prolonged sound
 * mark), Bopomofo, Han ideographs (all planes) and halfwidth/fullwidth forms
 * (U+FF00-FFEF). Hangul is not included: Korean breaks at spaces.
 * Internal helper.
 */
export function isCjkGrapheme(grapheme: string): boolean {
	const cp = grapheme.codePointAt(0);
	if (cp === undefined) return false;
	return (
		(cp >= 0x2e80 && cp <= 0x2fdf) ||
		(cp >= 0x3000 && cp <= 0x30ff) ||
		(cp >= 0x3100 && cp <= 0x312f) ||
		(cp >= 0x31f0 && cp <= 0x31ff) ||
		(cp >= 0x3400 && cp <= 0x4dbf) ||
		(cp >= 0x4e00 && cp <= 0x9fff) ||
		(cp >= 0xf900 && cp <= 0xfaff) ||
		(cp >= 0xff00 && cp <= 0xffef) ||
		(cp >= 0x20000 && cp <= 0x3ffff)
	);
}

/** Japanese kinsoku: graphemes that may not start a line. */
const NO_LINE_START: ReadonlySet<string> = new Set([
	...'、。，．・：；？！ゝゞヽヾ々ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ」』）］｝〕〉》】〙〗»”',
	...')]},.!?:;'
]);

/** Japanese kinsoku: graphemes that may not end a line. */
const NO_LINE_END: ReadonlySet<string> = new Set([...'「『（［｛〔〈《【〘〖«“', ...'([{']);

const LETTER_OR_NUMBER = /^[\p{L}\p{N}]/u;
const DIGIT = /^\p{Nd}/u;

/**
 * Line break opportunities of `text` (a subset of UAX #14): sorted, unique
 * UTF-16 offsets `p` with `0 < p < text.length` such that a line may end
 * after `text[p - 1]` and the next line start at `text[p]`.
 *
 * A boundary between two `Intl.Segmenter('und', { granularity: 'word' })`
 * segments is an opportunity when the previous segment ends with, or the next
 * starts with, breaking whitespace (see {@link isBreakingSpace}). Between any
 * two graphemes where either side is CJK there is an opportunity too. After a
 * hyphen-minus `-` that is followed by another grapheme there is one
 * ("well-|known", "(a)-|(b)"), except for a numeric sign: a `-` directly
 * followed by a digit and not preceded by a letter or digit ("-5", "x -5",
 * "(-5)") is kept with its number.
 *
 * Japanese kinsoku then removes opportunities: a break is rejected when the
 * first non-whitespace grapheme at or after it is a no-line-start grapheme
 * (closing brackets, small kana, `ー`, `。`, ASCII `) ] } , . ! ? : ;`...), or
 * when the last non-whitespace grapheme before it is a no-line-end grapheme
 * (opening brackets, ASCII `( [ {`). Breaking whitespace is skipped in both
 * directions because the layout hangs it, so "Bonjour !" and "「 ab" have no
 * opportunity. Offsets are always grapheme cluster boundaries, so emoji
 * sequences and combining marks are never split. Empty text returns `[]`.
 */
export function breakOpportunities(text: string): number[] {
	if (text.length === 0) return [];
	const graphemes = splitGraphemes(text);
	const count = graphemes.length;
	// starts[i] is the offset of graphemes[i]; starts[count] === text.length.
	const starts: number[] = [];
	let offset = 0;
	for (const grapheme of graphemes) {
		starts.push(offset);
		offset += grapheme.length;
	}
	starts.push(offset);
	const indexOf = new Map<number, number>();
	starts.forEach((start, index) => indexOf.set(start, index));

	const candidates = new Set<number>();
	let previous: string | undefined;
	for (const segment of wordSegmenter.segment(text)) {
		if (previous !== undefined) {
			const lastOfPrevious = previous.slice(previous.length - 1);
			const firstOfNext = segment.segment.slice(0, 1);
			if (isBreakingSpace(lastOfPrevious) || isBreakingSpace(firstOfNext)) candidates.add(segment.index);
		}
		previous = segment.segment;
	}
	for (let i = 1; i < count; i++) {
		const before = graphemes[i - 1] as string;
		const after = graphemes[i] as string;
		if (isCjkGrapheme(before) || isCjkGrapheme(after)) candidates.add(starts[i] as number);
		if (before === '-') {
			const numericSign = DIGIT.test(after) && (i < 2 || !LETTER_OR_NUMBER.test(graphemes[i - 2] as string));
			if (!numericSign) candidates.add(starts[i] as number);
		}
	}

	// nextVisible[i]: first grapheme index >= i that is not breaking whitespace (count if none).
	// prevVisible[i]: last grapheme index < i that is not breaking whitespace (-1 if none).
	const nextVisible = new Int32Array(count + 1);
	nextVisible[count] = count;
	for (let i = count - 1; i >= 0; i--) {
		nextVisible[i] = isBreakingSpace(graphemes[i] as string) ? (nextVisible[i + 1] as number) : i;
	}
	const prevVisible = new Int32Array(count + 1);
	prevVisible[0] = -1;
	for (let i = 1; i <= count; i++) {
		prevVisible[i] = isBreakingSpace(graphemes[i - 1] as string) ? (prevVisible[i - 1] as number) : i - 1;
	}

	const out: number[] = [];
	for (const position of candidates) {
		const index = indexOf.get(position);
		if (index === undefined || index <= 0 || index >= count) continue;
		const nextIndex = nextVisible[index] as number;
		if (nextIndex < count && NO_LINE_START.has(graphemes[nextIndex] as string)) continue;
		const prevIndex = prevVisible[index] as number;
		if (prevIndex >= 0 && NO_LINE_END.has(graphemes[prevIndex] as string)) continue;
		out.push(position);
	}
	return out.sort((a, b) => a - b);
}
