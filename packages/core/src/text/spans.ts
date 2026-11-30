import type { TextRun, TextStyle } from '../types.js';

/** A contiguous UTF-16 range `[start, end)` of the text with its fully resolved style. */
export interface StyledSpan {
	start: number;
	end: number;
	style: TextStyle;
}

/**
 * Field-by-field equality of two resolved styles (`===` on every key present
 * in either object, so `{ underline: undefined }` equals a missing `underline`).
 * Internal helper.
 */
export function sameTextStyle(a: TextStyle, b: TextStyle): boolean {
	if (a === b) return true;
	const keys = new Set<string>([...Object.keys(a), ...Object.keys(b)]);
	for (const key of keys) {
		if ((a as unknown as Record<string, unknown>)[key] !== (b as unknown as Record<string, unknown>)[key]) {
			return false;
		}
	}
	return true;
}

/**
 * Resolve style runs into spans that cover `[0, text.length)` exactly, in
 * order and without gaps. Inside a run the style is `{ ...base, ...run.style }`;
 * elsewhere it is `base`. Adjacent spans whose resolved styles are equal are
 * merged, so a run that changes nothing produces no extra span.
 *
 * Runs are documented as sorted and non-overlapping; to stay deterministic on
 * malformed input, run offsets are truncated to integers and clamped to the
 * text, empty runs are ignored, runs are processed in ascending `start` order
 * (stable), and a run overlapping an earlier one only applies from where the
 * earlier one ends. Offsets are not snapped to grapheme boundaries here (the
 * layout does that). Empty text returns `[]`.
 */
export function resolveSpans(text: string, base: TextStyle, runs: readonly TextRun[]): StyledSpan[] {
	const length = text.length;
	if (length === 0) return [];
	const clampOffset = (value: number): number => {
		if (!Number.isFinite(value)) return value > 0 ? length : 0;
		const whole = Math.trunc(value);
		return whole < 0 ? 0 : whole > length ? length : whole;
	};
	const ordered = runs
		.map((run, index) => ({ start: clampOffset(run.start), end: clampOffset(run.end), style: run.style, index }))
		.filter((run) => run.end > run.start)
		.sort((a, b) => a.start - b.start || a.index - b.index);

	const raw: StyledSpan[] = [];
	let cursor = 0;
	for (const run of ordered) {
		const start = Math.max(run.start, cursor);
		if (start >= run.end) continue;
		if (start > cursor) raw.push({ start: cursor, end: start, style: base });
		raw.push({ start, end: run.end, style: { ...base, ...run.style } });
		cursor = run.end;
	}
	if (cursor < length) raw.push({ start: cursor, end: length, style: base });
	return mergeEqualSpans(raw);
}

/**
 * Merge neighbouring spans with equal styles (see {@link sameTextStyle}) and
 * drop empty ones. Returns new span objects; the input is not mutated.
 * Internal helper.
 */
export function mergeEqualSpans(spans: readonly StyledSpan[]): StyledSpan[] {
	const out: StyledSpan[] = [];
	for (const span of spans) {
		if (span.end <= span.start) continue;
		const last = out[out.length - 1];
		if (last && last.end === span.start && sameTextStyle(last.style, span.style)) {
			last.end = span.end;
		} else {
			out.push({ start: span.start, end: span.end, style: span.style });
		}
	}
	return out;
}
