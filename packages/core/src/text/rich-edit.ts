import type { Color, TextRun, TextStyle } from '../types.js';
import { graphemeBoundaries } from './measure.js';
import { resolveSpans } from './spans.js';

/**
 * Rich-text editing maths (CF-204): pure functions over a text node's
 * `text`, `base` style and style `runs`, used by the inline text editor and
 * by toolbar commands. No DOM. Offsets are UTF-16 offsets; every range is
 * widened to grapheme cluster boundaries (UAX #29), so a surrogate pair, an
 * emoji sequence or a base character with its combining marks is never split
 * by an edit or a style boundary. Template placeholders such as `{{name}}`
 * are plain text.
 */

/** The rich-text fields of a `TextNode` an edit reads. */
export interface RichTextInput {
	text: string;
	base: TextStyle;
	runs: readonly TextRun[];
}

/** Result of {@link replaceTextRange}: the new text and runs, and the edited range in the new text. */
export interface RichTextEdit {
	text: string;
	runs: TextRun[];
	/** Start of the inserted text (the replaced range's start, widened to a grapheme boundary). */
	start: number;
	/** End of the inserted text: the caret after the edit. */
	end: number;
}

/**
 * A style change for a range. A value sets that property; `null` removes it
 * from the runs, so the range shows the base value again, except for
 * `background`: `null` means "no highlight" there, even over a base
 * background (written as {@link NO_BACKGROUND}). Values are made
 * schema-valid first (see {@link sanitizeTextStylePatch}).
 */
export type TextStylePatch = { [K in keyof TextStyle]?: TextStyle[K] | null };

/** The on/off properties {@link toggleTextStyle} flips. `bold` is `fontWeight` 700 (on) or 400 (off). */
export type TextToggle = 'bold' | 'italic' | 'underline' | 'strike';

/** Value reported by {@link textStyleState} for a property that differs inside the range. */
export const MIXED = 'mixed';
/** See {@link MIXED}. */
export type Mixed = typeof MIXED;

/**
 * Effective style of a range for toolbars (pressed states): each property is
 * its value when the whole range has the same one, otherwise {@link MIXED}.
 * `bold` is `fontWeight >= 600`; `underline` and `strike` are `false` when
 * unset; `background` is `null` when unset.
 */
export interface TextStyleState {
	fontFamily: string | Mixed;
	fontSize: number | Mixed;
	fontWeight: number | Mixed;
	bold: boolean | Mixed;
	italic: boolean | Mixed;
	underline: boolean | Mixed;
	strike: boolean | Mixed;
	fill: Color | Mixed;
	background: Color | null | Mixed;
	letterSpacing: number | Mixed;
}

/** `fontWeight` written by bold on. */
export const BOLD_WEIGHT = 700;
/** `fontWeight` written by bold off. */
export const NORMAL_WEIGHT = 400;
/** Weights at or above this count as bold for {@link TextStyleState.bold} and {@link toggleTextStyle}. */
export const BOLD_THRESHOLD = 600;
/** Longest `TextNode.text` the schema accepts (UTF-16 units). */
export const MAX_TEXT_LENGTH = 20_000;
/** Smallest `fontSize` a style patch writes (the schema needs a positive size). */
export const MIN_FONT_SIZE = 1;
/** Largest `fontSize` the schema accepts. */
export const MAX_FONT_SIZE = 2000;
/**
 * Run `background` meaning "no highlight" over a base background (fully
 * transparent; `null` is not a valid run value). Any `#rrggbb00` colour
 * counts as no background: {@link TextStyleState.background} reports `null`.
 */
export const NO_BACKGROUND = '#00000000';

const COLOR = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u;
const TRANSPARENT = /^#[0-9a-fA-F]{6}00$/u;

/** A background value as drawn: `null` when unset or fully transparent. */
function drawnBackground(value: unknown): unknown {
	return value === undefined || value === null || (typeof value === 'string' && TRANSPARENT.test(value)) ? null : value;
}

/** Every key of `TextStyle`, in a fixed order. */
export const TEXT_STYLE_KEYS: readonly (keyof TextStyle)[] = Object.freeze([
	'fontFamily',
	'fontSize',
	'fontWeight',
	'italic',
	'fill',
	'background',
	'underline',
	'strike',
	'letterSpacing'
] as const);

const KEY_SET: ReadonlySet<string> = new Set(TEXT_STYLE_KEYS);

/**
 * `patch` with every value made schema-valid, so a toolbar or API call can
 * never write a document the schema rejects: `fontSize` clamped to
 * [{@link MIN_FONT_SIZE}, {@link MAX_FONT_SIZE}] (rounded to 0.01),
 * `fontWeight` rounded and clamped to 100-900; colours other than `#rrggbb`
 * / `#rrggbbaa`, non-boolean flags, non-finite numbers, font families that
 * are blank or longer than 120 characters, and unknown keys are dropped
 * (ignored). `null` is kept (it removes a property).
 */
export function sanitizeTextStylePatch(patch: TextStylePatch): TextStylePatch {
	const out: Record<string, unknown> = {};
	for (const key of Object.keys(patch)) {
		if (!KEY_SET.has(key)) continue;
		const value = (patch as Record<string, unknown>)[key];
		if (value === undefined) continue;
		if (value === null) {
			out[key] = null;
			continue;
		}
		switch (key as keyof TextStyle) {
			case 'fontSize':
				if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(value * 100) / 100));
				break;
			case 'fontWeight':
				if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(900, Math.max(100, Math.round(value)));
				break;
			case 'letterSpacing':
				if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
				break;
			case 'fill':
			case 'background':
				if (typeof value === 'string' && COLOR.test(value)) out[key] = value;
				break;
			case 'fontFamily':
				if (typeof value === 'string' && value.trim().length > 0 && value.length <= 120) out[key] = value;
				break;
			case 'italic':
			case 'underline':
			case 'strike':
				if (typeof value === 'boolean') out[key] = value;
				break;
		}
	}
	return out as TextStylePatch;
}

/** Value used to compare a property: unset `underline`/`strike` is `false`, unset `background` is `null`. */
function comparable(key: keyof TextStyle, value: unknown): unknown {
	if (key === 'underline' || key === 'strike') return value === true;
	if (key === 'background') return drawnBackground(value);
	return value;
}

/** Whether two values of property `key` draw the same. */
function sameValue(key: keyof TextStyle, a: unknown, b: unknown): boolean {
	return comparable(key, a) === comparable(key, b);
}

/** Field-by-field equality of two run overrides (by {@link comparable} value against an unset key). */
function sameOverride(a: Partial<TextStyle>, b: Partial<TextStyle>): boolean {
	for (const key of TEXT_STYLE_KEYS) {
		const inA = a[key] !== undefined;
		const inB = b[key] !== undefined;
		if (inA !== inB) return false;
		if (inA && !sameValue(key, a[key], b[key])) return false;
	}
	return true;
}

function sanitizeRunStyle(style: Partial<TextStyle>): Partial<TextStyle> {
	const cleaned = sanitizeTextStylePatch(style);
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(cleaned)) {
		if (value !== null) out[key] = value;
	}
	return out as Partial<TextStyle>;
}

/**
 * The override of `style` against `base`: only the known `TextStyle` keys
 * whose value is set and differs from the base (`underline: false` against
 * an unset base underline, for example, is dropped). Returns a new object.
 */
export function styleOverride(style: Partial<TextStyle>, base: TextStyle): Partial<TextStyle> {
	const out: Partial<TextStyle> = {};
	for (const key of Object.keys(style)) {
		if (!KEY_SET.has(key)) continue;
		const k = key as keyof TextStyle;
		const value = style[k];
		if (value === undefined) continue;
		if (sameValue(k, value, base[k])) continue;
		(out as Record<string, unknown>)[k] = value;
	}
	return out;
}

interface Segment {
	start: number;
	end: number;
	/** Override against the base (possibly empty). */
	style: Partial<TextStyle>;
}

/** Clamp an offset to `[0, length]`, truncating fractions; `NaN` is 0. */
function clampOffset(value: number, length: number): number {
	if (Number.isNaN(value)) return 0;
	if (!Number.isFinite(value)) return value > 0 ? length : 0;
	const whole = Math.trunc(value);
	return whole < 0 ? 0 : whole > length ? length : whole;
}

/** Grapheme boundary at or before `offset` (`bounds` sorted, from `graphemeBoundaries`). */
function snapDownIn(bounds: readonly number[], offset: number): number {
	let low = 0;
	let high = bounds.length - 1;
	while (low < high) {
		const mid = (low + high + 1) >> 1;
		if ((bounds[mid] as number) <= offset) low = mid;
		else high = mid - 1;
	}
	return bounds[low] as number;
}

/** Grapheme boundary at or after `offset`. */
function snapUpIn(bounds: readonly number[], offset: number): number {
	for (const bound of bounds) if (bound >= offset) return bound;
	return bounds[bounds.length - 1] as number;
}

/**
 * The grapheme boundary at or before `offset` in `text` (offset clamped to
 * the text). Use it to keep a caret or a range start off the middle of a
 * cluster.
 */
export function graphemeFloor(text: string, offset: number): number {
	return snapDownIn(graphemeBoundaries(text), clampOffset(offset, text.length));
}

/** The grapheme boundary at or after `offset` in `text` (offset clamped to the text). */
export function graphemeCeil(text: string, offset: number): number {
	return snapUpIn(graphemeBoundaries(text), clampOffset(offset, text.length));
}

/** Start of the grapheme cluster that ends at or contains `offset - 1` (Backspace target); 0 at the start. */
export function previousGrapheme(text: string, offset: number): number {
	const bounds = graphemeBoundaries(text);
	const at = snapUpIn(bounds, clampOffset(offset, text.length));
	let previous = 0;
	for (const bound of bounds) {
		if (bound >= at) break;
		previous = bound;
	}
	return previous;
}

/** End of the grapheme cluster that starts at or contains `offset` (Delete target); the text length at the end. */
export function nextGrapheme(text: string, offset: number): number {
	const bounds = graphemeBoundaries(text);
	const at = snapDownIn(bounds, clampOffset(offset, text.length));
	for (const bound of bounds) if (bound > at) return bound;
	return text.length;
}

/**
 * Segments covering `[0, text.length)` exactly with each one's override.
 * Same rules as `resolveSpans` for malformed runs: offsets truncated and
 * clamped, empty runs ignored, runs taken in ascending `start` order
 * (stable), a run overlapping an earlier one only applies after it.
 */
function toSegments(text: string, runs: readonly TextRun[]): Segment[] {
	const length = text.length;
	const ordered = runs
		.map((run, index) => ({ start: clampOffset(run.start, length), end: clampOffset(run.end, length), style: run.style ?? {}, index }))
		.filter((run) => run.end > run.start)
		.sort((a, b) => a.start - b.start || a.index - b.index);
	const out: Segment[] = [];
	let cursor = 0;
	for (const run of ordered) {
		const start = Math.max(run.start, cursor);
		if (start >= run.end) continue;
		if (start > cursor) out.push({ start: cursor, end: start, style: {} });
		out.push({ start, end: run.end, style: run.style });
		cursor = run.end;
	}
	if (cursor < length) out.push({ start: cursor, end: length, style: {} });
	return out;
}

/** Segments back to normalised runs (see {@link normalizeRuns}). */
function fromSegments(text: string, base: TextStyle, segments: readonly Segment[]): TextRun[] {
	const bounds = graphemeBoundaries(text);
	const length = text.length;
	const cleaned: Segment[] = [];
	for (const segment of segments) {
		const start = snapDownIn(bounds, clampOffset(segment.start, length));
		const end = segment.end >= length ? length : snapDownIn(bounds, clampOffset(segment.end, length));
		if (end <= start) continue;
		const style = styleOverride(segment.style, base);
		const last = cleaned[cleaned.length - 1];
		// Snapping may make a segment start inside the previous one's (snapped) range: the earlier wins.
		const from = last ? Math.max(start, last.end) : start;
		if (end <= from) continue;
		if (last && last.end === from && sameOverride(last.style, style)) last.end = end;
		else cleaned.push({ start: from, end, style });
	}
	const runs: TextRun[] = [];
	for (const segment of cleaned) {
		if (Object.keys(segment.style).length === 0) continue;
		runs.push({ start: segment.start, end: segment.end, style: segment.style });
	}
	return runs;
}

/**
 * Normalise style runs: offsets truncated and clamped to the text, boundaries
 * snapped back to grapheme cluster starts (as the layout does), overlaps
 * resolved (the earlier run wins, like `resolveSpans`), unknown keys,
 * `undefined` values and values equal to the base dropped, runs left without
 * any override dropped, and neighbours with equal overrides merged. The
 * result is sorted, non-overlapping and inside the text (schema-valid), and
 * draws exactly like the input. Returns new run objects.
 */
export function normalizeRuns(input: RichTextInput): TextRun[] {
	return fromSegments(input.text, input.base, toSegments(input.text, input.runs));
}

/** Widen `[start, end)` (clamped, ordered) to grapheme boundaries; a collapsed range inside a cluster moves to its start. */
function widenRange(text: string, start: number, end: number): { start: number; end: number } {
	const bounds = graphemeBoundaries(text);
	const a = clampOffset(start, text.length);
	const b = clampOffset(end, text.length);
	const low = Math.min(a, b);
	const high = Math.max(a, b);
	// A caret inside a cluster moves to its start; a range grows to whole clusters.
	if (low === high) {
		const at = snapDownIn(bounds, low);
		return { start: at, end: at };
	}
	return { start: snapDownIn(bounds, low), end: snapUpIn(bounds, high) };
}

/** Split `segments` so that `at` is a boundary. */
function splitAt(segments: Segment[], at: number): Segment[] {
	const out: Segment[] = [];
	for (const segment of segments) {
		if (segment.start < at && at < segment.end) {
			out.push({ start: segment.start, end: at, style: segment.style }, { start: at, end: segment.end, style: segment.style });
		} else out.push(segment);
	}
	return out;
}

/**
 * Apply `patch` (sanitised, see {@link sanitizeTextStylePatch}) to
 * `[start, end)` (widened to grapheme boundaries): each set key overrides
 * the range, each `null` key is removed from it (`background: null` writes
 * {@link NO_BACKGROUND} when the base has a background). Returns the
 * normalised runs. An empty range changes nothing.
 */
export function applyTextStyle(input: RichTextInput, start: number, end: number, patch: TextStylePatch): TextRun[] {
	const range = widenRange(input.text, start, end);
	const clean = sanitizeTextStylePatch(patch);
	const baseBackground = drawnBackground(input.base.background) !== null;
	let segments = toSegments(input.text, input.runs);
	if (range.end > range.start) {
		segments = splitAt(splitAt(segments, range.start), range.end).map((segment) => {
			if (segment.start < range.start || segment.end > range.end) return segment;
			const style: Record<string, unknown> = { ...segment.style };
			for (const [key, value] of Object.entries(clean)) {
				// No highlight over a base background needs an explicit transparent one.
				if (value === null) {
					if (key === 'background' && baseBackground) style[key] = NO_BACKGROUND;
					else delete style[key];
				} else style[key] = value;
			}
			return { start: segment.start, end: segment.end, style: style as Partial<TextStyle> };
		});
	}
	return fromSegments(input.text, input.base, segments);
}

/** The patch that turns `toggle` on or off. */
export function togglePatch(toggle: TextToggle, on: boolean): TextStylePatch {
	switch (toggle) {
		case 'bold':
			return { fontWeight: on ? BOLD_WEIGHT : NORMAL_WEIGHT };
		case 'italic':
			return { italic: on };
		case 'underline':
			return { underline: on };
		case 'strike':
			return { strike: on };
	}
}

/**
 * Toggle `toggle` on `[start, end)`: when the whole range already has it
 * ({@link TextStyleState} value `true`), remove it; otherwise (off or mixed)
 * set it on the whole range. Bold sets `fontWeight` 700 or 400. Returns the
 * normalised runs; an empty range changes nothing (editors keep a typing
 * style for a collapsed caret instead, see {@link styleAt}).
 */
export function toggleTextStyle(input: RichTextInput, start: number, end: number, toggle: TextToggle): TextRun[] {
	const state = textStyleState(input, start, end);
	return applyTextStyle(input, start, end, togglePatch(toggle, state[toggle] !== true));
}

/** Whether a character is a line break (no style is drawn for it). */
function isNewline(code: number): boolean {
	return code === 10 || code === 13;
}

/**
 * Override that text inserted at `[start, end)` takes, as editors do: the
 * style of the character before `start` (the run the insertion extends),
 * except at the start of the text or of a line, where it takes the style of
 * the character after `end`; the base when there is no neighbour.
 */
function inheritedOverride(text: string, segments: readonly Segment[], start: number, end: number): Partial<TextStyle> {
	const at = (offset: number): Partial<TextStyle> => segments.find((segment) => segment.start <= offset && offset < segment.end)?.style ?? {};
	const before = start > 0 && !isNewline(text.charCodeAt(start - 1));
	if (before) return at(start - 1);
	if (end < text.length && !isNewline(text.charCodeAt(end))) return at(end);
	if (start > 0) return at(start - 1);
	return {};
}

/** Override of the first drawn (non line break) character of `[start, end)`, or `null` when there is none. */
function firstReplacedOverride(text: string, segments: readonly Segment[], start: number, end: number): Partial<TextStyle> | null {
	for (let i = start; i < end; i++) {
		if (isNewline(text.charCodeAt(i))) continue;
		return segments.find((segment) => segment.start <= i && i < segment.end)?.style ?? {};
	}
	return null;
}

/**
 * Style text typed at a collapsed caret at `offset` gets (see
 * {@link replaceTextRange}): the style of the character before it, or of the
 * character after it at the start of the text or a line, else the base.
 */
export function styleAt(input: RichTextInput, offset: number): TextStyle {
	const text = input.text;
	const at = graphemeFloor(text, offset);
	return { ...input.base, ...styleOverride(inheritedOverride(text, toSegments(text, input.runs), at, at), input.base) };
}

/**
 * Replace `[start, end)` (widened to grapheme boundaries) with `insert`.
 * Runs before the range are kept, runs inside it removed, runs crossing it
 * cut, runs after it shifted. The inserted text takes `style` (a full style
 * or an override against the base, e.g. the typing style the editor keeps
 * after Ctrl/Cmd+B at a caret) or, without it, as editors do: over a
 * selection, the style of its first replaced character (line breaks
 * skipped); at a caret (or over only line breaks), the style of the run it
 * extends (see {@link styleAt}). Returns the new text, normalised runs and
 * the inserted range (`end` is the caret after the edit). `insert` is taken
 * as is (normalise line breaks with {@link normalizeNewlines} first).
 */
export function replaceTextRange(input: RichTextInput, start: number, end: number, insert: string, style?: Partial<TextStyle>): RichTextEdit {
	const old = input.text;
	const range = widenRange(old, start, end);
	const segments = toSegments(old, input.runs);
	const override =
		style !== undefined
			? styleOverride(sanitizeRunStyle(style), input.base)
			: (firstReplacedOverride(old, segments, range.start, range.end) ?? inheritedOverride(old, segments, range.start, range.end));
	const text = old.slice(0, range.start) + insert + old.slice(range.end);
	const delta = insert.length - (range.end - range.start);
	const next: Segment[] = [];
	for (const segment of segments) {
		if (segment.end <= range.start) next.push(segment);
		else if (segment.start < range.start) next.push({ start: segment.start, end: range.start, style: segment.style });
	}
	if (insert.length > 0) next.push({ start: range.start, end: range.start + insert.length, style: override });
	for (const segment of segments) {
		if (segment.start >= range.end) next.push({ start: segment.start + delta, end: segment.end + delta, style: segment.style });
		else if (segment.end > range.end) next.push({ start: range.end + delta, end: segment.end + delta, style: segment.style });
	}
	return { text, runs: fromSegments(text, input.base, next), start: range.start, end: range.start + insert.length };
}

/** `\r\n` and a lone `\r` become `\n` (pasted text, DOM text). */
export function normalizeNewlines(text: string): string {
	return text.replace(/\r\n?/g, '\n');
}

function stateOf(style: TextStyle): TextStyleState {
	return {
		fontFamily: style.fontFamily,
		fontSize: style.fontSize,
		fontWeight: style.fontWeight,
		bold: style.fontWeight >= BOLD_THRESHOLD,
		italic: style.italic,
		underline: style.underline === true,
		strike: style.strike === true,
		fill: style.fill,
		background: drawnBackground(style.background) as Color | null,
		letterSpacing: style.letterSpacing
	};
}

/**
 * Effective style of `[start, end)` (widened to grapheme boundaries) for a
 * toolbar: properties equal over every drawn character of the range keep
 * their value, the others are {@link MIXED}. Line breaks are not drawn, so
 * they are ignored; a range of only line breaks, and an empty range, report
 * the style typed text would get there ({@link styleAt}).
 */
export function textStyleState(input: RichTextInput, start: number, end: number): TextStyleState {
	const range = widenRange(input.text, start, end);
	const styles: TextStyle[] = [];
	if (range.end > range.start) {
		for (const span of resolveSpans(input.text, input.base, input.runs)) {
			const from = Math.max(span.start, range.start);
			const to = Math.min(span.end, range.end);
			if (to <= from) continue;
			let drawn = false;
			for (let i = from; i < to && !drawn; i++) drawn = !isNewline(input.text.charCodeAt(i));
			if (drawn) styles.push(span.style);
		}
	}
	if (styles.length === 0) return stateOf(styleAt(input, range.start));
	const first = stateOf(styles[0] as TextStyle);
	const out: Record<string, unknown> = { ...first };
	for (let i = 1; i < styles.length; i++) {
		const other = stateOf(styles[i] as TextStyle) as unknown as Record<string, unknown>;
		for (const key of Object.keys(out)) if (out[key] !== MIXED && out[key] !== other[key]) out[key] = MIXED;
	}
	return out as unknown as TextStyleState;
}

/** Whether two {@link TextStyleState} values are equal (for change detection). */
export function sameTextStyleState(a: TextStyleState | null, b: TextStyleState | null): boolean {
	if (a === b) return true;
	if (a === null || b === null) return false;
	for (const key of Object.keys(a) as (keyof TextStyleState)[]) if (a[key] !== b[key]) return false;
	return true;
}
