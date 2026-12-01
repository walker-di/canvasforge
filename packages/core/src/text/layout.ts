import type { ParagraphStyle, TextNode, TextRun, TextStyle } from '../types.js';
import { breakOpportunities, isBreakingSpace } from './breaks.js';
import { graphemeBoundaries, graphemeCount, type TextMeasurer } from './measure.js';
import { mergeEqualSpans, resolveSpans, type StyledSpan } from './spans.js';

/** A styled piece of one line, positioned horizontally inside the text box. */
export interface LaidOutRun {
	/** UTF-16 offset in the source text (inclusive). */
	start: number;
	/** UTF-16 offset in the source text (exclusive). */
	end: number;
	/** `text.slice(start, end)`. */
	text: string;
	style: TextStyle;
	/** Left edge relative to the text box, px. */
	x: number;
	/** Advance width including letter spacing, px (justified gaps include their extra space). */
	width: number;
}

/** One laid-out line. Offsets are UTF-16 offsets in the source text. */
export interface LaidOutLine {
	/** First offset of the line. */
	start: number;
	/**
	 * End of the line's runs (exclusive). On a soft-broken line this is the end
	 * of the visible content: the hanging whitespace belongs to no line. On a
	 * hard-broken line it includes the trailing whitespace before the newline
	 * (or the text end); the newline itself belongs to no line. So
	 * `[end, nextLine.start)` only holds breaking whitespace and newlines.
	 */
	end: number;
	/** Top of the line box relative to the text box top, px. */
	top: number;
	/** Baseline, relative to the text box top, px. */
	baseline: number;
	/** Line box height, px. */
	height: number;
	/** Width of visible content (trailing spaces excluded), px, before justification. */
	width: number;
	runs: LaidOutRun[];
	/** True when the line ends with a hard `\n` or is the last line. */
	hardBreak: boolean;
}

/** Result of {@link layoutText}. */
export interface TextLayout {
	/** The box width, px (the widest line when the input width is `Infinity`). */
	width: number;
	/** Sum of the line heights, px. */
	height: number;
	/** Always at least one line. */
	lines: LaidOutLine[];
}

/** Input of {@link layoutText}: the text-related fields of a `TextNode`. */
export interface TextLayoutInput {
	text: string;
	runs: readonly TextRun[];
	base: TextStyle;
	paragraph: ParagraphStyle;
	/** Box width, px. `NaN` or negative is treated as `0`; `Infinity` disables wrapping. */
	width: number;
}

/**
 * Tolerance (px) when testing whether content fits the box, so that sums of
 * fractional advances such as `0.1 + 0.2` do not wrap a line that fits exactly.
 */
const FIT_EPSILON = 1e-6;
/** First prefix length (UTF-16 units) a long probe measures before doubling; see `LineMeter.probe`. */
const PREFIX_PROBE_UNITS = 256;

interface Piece {
	start: number;
	end: number;
	text: string;
	style: TextStyle;
	width: number;
}

interface PendingLine {
	start: number;
	end: number;
	hardBreak: boolean;
	pieces: Piece[];
	width: number;
	height: number;
	ascent: number;
	descent: number;
}

class LayoutContext {
	readonly bounds: number[];
	/** boundIndex[offset] = index in `bounds`, or -1 when `offset` is inside a cluster. */
	readonly boundIndex: Int32Array;
	readonly spans: StyledSpan[];
	/** No negative letter spacing, so the measurer bound (appending never takes away more than half a width) holds for span widths too. */
	readonly monotonic: boolean;

	constructor(
		readonly text: string,
		base: TextStyle,
		runs: readonly TextRun[],
		readonly measurer: TextMeasurer
	) {
		this.bounds = graphemeBoundaries(text);
		this.boundIndex = new Int32Array(text.length + 1).fill(-1);
		this.bounds.forEach((offset, index) => {
			this.boundIndex[offset] = index;
		});
		// Style boundaries inside a grapheme cluster snap back to the cluster start,
		// so the measurer never sees half a surrogate pair or a split emoji.
		const resolved = resolveSpans(text, base, runs).map((span) => ({
			start: this.snapDown(span.start),
			end: span.end === text.length ? span.end : this.snapDown(span.end),
			style: span.style
		}));
		this.spans = mergeEqualSpans(resolved);
		this.monotonic = this.spans.every((span) => span.style.letterSpacing >= 0);
	}

	snapDown(offset: number): number {
		let position = offset;
		while (position > 0 && (this.boundIndex[position] ?? -1) < 0) position--;
		return position;
	}

	previousBound(offset: number): number {
		const index = this.boundIndex[offset] ?? -1;
		return index > 0 ? (this.bounds[index - 1] as number) : 0;
	}

	nextBound(offset: number): number {
		const index = this.boundIndex[offset] ?? -1;
		return index >= 0 && index + 1 < this.bounds.length ? (this.bounds[index + 1] as number) : this.text.length;
	}

	/** Move `end` back over breaking whitespace, not before `start`. Cost: O(whitespace walked). */
	trimEnd(start: number, end: number): number {
		let position = end;
		while (position > start) {
			const previous = this.previousBound(position);
			if (!isBreakingSpace(this.text.slice(previous, position))) break;
			position = previous;
		}
		return position;
	}

	pieceWidth(text: string, style: TextStyle): number {
		return this.measurer.measure(text, style).width + style.letterSpacing * graphemeCount(text);
	}

	/** Span pieces covering `[start, end)`, left to right, with widths. */
	pieces(start: number, end: number): Piece[] {
		const out: Piece[] = [];
		if (end <= start) return out;
		let low = 0;
		let high = this.spans.length - 1;
		while (low < high) {
			const mid = (low + high) >> 1;
			if ((this.spans[mid] as StyledSpan).end <= start) low = mid + 1;
			else high = mid;
		}
		for (let i = low; i < this.spans.length; i++) {
			const span = this.spans[i] as StyledSpan;
			if (span.start >= end) break;
			const pieceStart = Math.max(span.start, start);
			const pieceEnd = Math.min(span.end, end);
			if (pieceEnd <= pieceStart) continue;
			const text = this.text.slice(pieceStart, pieceEnd);
			out.push({ start: pieceStart, end: pieceEnd, text, style: span.style, width: this.pieceWidth(text, span.style) });
		}
		return out;
	}

	rangeWidth(start: number, end: number): number {
		let width = 0;
		for (const piece of this.pieces(start, end)) width += piece.width;
		return width;
	}
}

/**
 * Incremental width of `[start, end)` without trailing whitespace, for
 * monotonically growing `end`. Each probe only measures the delta since the
 * last commit, so a greedy line fill costs O(line length) instead of
 * O(line length * opportunities). Assumes the measurer is additive across
 * break positions (true for {@link createFixedMeasurer}); the final line width
 * is re-measured from the whole range.
 */
class LineMeter {
	private lastEnd: number;
	private lastTrimmed: number;
	private width = 0;

	constructor(
		private readonly context: LayoutContext,
		start: number
	) {
		this.lastEnd = start;
		this.lastTrimmed = start;
	}

	/**
	 * Trimmed width of `[start, end)`; `end` must be >= the last committed end.
	 * With a `limit`, a long delta is first measured as growing prefixes, and the
	 * probe stops at the first prefix that proves the whole delta cannot fit (its
	 * width is then a value above `limit`, not the full width): a run with no
	 * break opportunity (a URL, base64) would otherwise be measured to its end
	 * once per line, which is quadratic. Appending text can make a measurement
	 * narrower (contextual shaping: an Arabic final form is wider than the joined
	 * form that replaces it), so a prefix wider than `limit` proves nothing on its
	 * own; by the {@link TextMeasurer} contract appending never takes more than
	 * half a width away, so a prefix whose half is still over `limit` does. That
	 * keeps the result identical to measuring the whole delta. Skipped with
	 * negative letter spacing, where the bound does not hold.
	 */
	probe(end: number, limit = Infinity): { end: number; trimmed: number; width: number } {
		let trimmed = this.context.trimEnd(this.lastEnd, end);
		// Only whitespace since the last commit: the trimmed end does not move.
		if (trimmed === this.lastEnd) trimmed = this.lastTrimmed;
		if (trimmed <= this.lastTrimmed) return { end, trimmed, width: this.width };
		if (limit !== Infinity && this.context.monotonic) {
			for (let size = PREFIX_PROBE_UNITS; this.lastTrimmed + size < trimmed; size *= 2) {
				const prefixEnd = this.context.snapDown(this.lastTrimmed + size);
				if (prefixEnd <= this.lastTrimmed) continue;
				const prefixDelta = this.context.rangeWidth(this.lastTrimmed, prefixEnd);
				if (this.width + prefixDelta / 2 > limit) return { end, trimmed, width: this.width + prefixDelta };
			}
		}
		return { end, trimmed, width: this.width + this.context.rangeWidth(this.lastTrimmed, trimmed) };
	}

	commit(probe: { end: number; trimmed: number; width: number }): void {
		this.lastEnd = probe.end;
		this.lastTrimmed = probe.trimmed;
		this.width = probe.width;
	}
}

/** Paragraph ranges `[start, end)` split on `\r\n`, `\n` and a lone `\r`. */
function splitParagraphs(text: string): { start: number; end: number }[] {
	const out: { start: number; end: number }[] = [];
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code === 10 || code === 13) {
			out.push({ start, end: i });
			if (code === 13 && text.charCodeAt(i + 1) === 10) i++;
			start = i + 1;
		}
	}
	out.push({ start, end: text.length });
	return out;
}

/**
 * Measure one line. Runs cover `[start, runEnd)`; the width covers the visible
 * content `[start, visibleEnd)`. Height, ascent and descent come from the run
 * pieces; a line without runs takes them from `[start, rawEnd)` (hung
 * whitespace of a whitespace-only line), and only a line without any
 * character falls back to `base`.
 */
function measureLine(
	context: LayoutContext,
	start: number,
	visibleEnd: number,
	runEnd: number,
	rawEnd: number,
	hardBreak: boolean,
	base: TextStyle,
	lineHeight: number
): PendingLine {
	const pieces = context.pieces(start, runEnd);
	let width = 0;
	if (visibleEnd === runEnd) for (const piece of pieces) width += piece.width;
	else width = context.rangeWidth(start, visibleEnd);
	const metricPieces = pieces.length > 0 ? pieces : context.pieces(start, rawEnd);
	let height = 0;
	let ascent = 0;
	let descent = 0;
	if (metricPieces.length === 0) {
		const metrics = context.measurer.measure('', base);
		height = base.fontSize * lineHeight;
		ascent = metrics.ascent;
		descent = metrics.descent;
	} else {
		for (const piece of metricPieces) {
			const metrics = context.measurer.measure(piece.text, piece.style);
			height = Math.max(height, piece.style.fontSize * lineHeight);
			ascent = Math.max(ascent, metrics.ascent);
			descent = Math.max(descent, metrics.descent);
		}
	}
	return { start, end: runEnd, hardBreak, pieces, width, height, ascent, descent };
}

/** Split pieces at whitespace boundaries for justification. */
function splitAtWhitespace(context: LayoutContext, pieces: readonly Piece[]): { piece: Piece; space: boolean }[] {
	const out: { piece: Piece; space: boolean }[] = [];
	for (const piece of pieces) {
		let segmentStart = piece.start;
		let segmentSpace: boolean | undefined;
		let position = piece.start;
		while (position < piece.end) {
			const next = Math.min(context.nextBound(position), piece.end);
			const space = isBreakingSpace(context.text.slice(position, next));
			if (segmentSpace !== undefined && space !== segmentSpace) {
				const text = context.text.slice(segmentStart, position);
				out.push({
					piece: { start: segmentStart, end: position, text, style: piece.style, width: context.pieceWidth(text, piece.style) },
					space: segmentSpace
				});
				segmentStart = position;
			}
			segmentSpace = space;
			position = next;
		}
		const text = context.text.slice(segmentStart, piece.end);
		out.push({
			piece: { start: segmentStart, end: piece.end, text, style: piece.style, width: context.pieceWidth(text, piece.style) },
			space: segmentSpace ?? false
		});
	}
	return out;
}

function positionRuns(context: LayoutContext, line: PendingLine, align: ParagraphStyle['align'], boxWidth: number): LaidOutRun[] {
	const toRun = (piece: Piece, x: number, width: number): LaidOutRun => ({
		start: piece.start,
		end: piece.end,
		text: piece.text,
		style: piece.style,
		x,
		width
	});
	if (align === 'justify' && !line.hardBreak) {
		const parts = splitAtWhitespace(context, line.pieces);
		const firstWord = parts.findIndex((part) => !part.space);
		let lastWord = -1;
		for (let i = parts.length - 1; i >= 0; i--) {
			if (!(parts[i] as { space: boolean }).space) {
				lastWord = i;
				break;
			}
		}
		// A gap is a maximal whitespace sequence between two words; its extra space
		// goes to the last whitespace piece of the sequence.
		const gapEnds = new Set<number>();
		for (let i = firstWord + 1; i < lastWord; i++) {
			const part = parts[i] as { space: boolean };
			if (part.space && !(parts[i + 1] as { space: boolean }).space) gapEnds.add(i);
		}
		if (firstWord >= 0 && gapEnds.size > 0) {
			let natural = 0;
			for (const part of parts) natural += part.piece.width;
			const extra = Math.max(0, boxWidth - natural) / gapEnds.size;
			const runs: LaidOutRun[] = [];
			let x = 0;
			parts.forEach((part, index) => {
				const width = gapEnds.has(index) ? part.piece.width + extra : part.piece.width;
				runs.push(toRun(part.piece, x, width));
				x += width;
			});
			return runs;
		}
	}
	let x = align === 'center' ? (boxWidth - line.width) / 2 : align === 'right' ? boxWidth - line.width : 0;
	return line.pieces.map((piece) => {
		const run = toRun(piece, x, piece.width);
		x += piece.width;
		return run;
	});
}

/**
 * Lay out rich text in a box of fixed width: the single text layout shared by
 * every renderer and exporter (plan decision D7). Pure and deterministic for a
 * deterministic measurer.
 *
 * - Spans come from {@link resolveSpans}; a style boundary inside a grapheme
 *   cluster snaps back to the cluster start. A span's width is the measurer
 *   width plus `letterSpacing * graphemeCount(spanText)`.
 * - Hard breaks on `\n`, `\r\n` (one break) and a lone `\r`; newline
 *   characters belong to no run and no line. A trailing newline produces a
 *   final empty line.
 * - Greedy fill over {@link breakOpportunities}: a line ends at the last
 *   opportunity whose content, without trailing whitespace, fits the width
 *   (with a 1e-6 px tolerance). When not even the first word fits it is broken
 *   at grapheme boundaries, at least one grapheme per line, so a single
 *   grapheme wider than the box overflows it. Widths are accumulated
 *   incrementally, so the fill is linear in the paragraph length; an
 *   `Infinity` width takes the whole paragraph as one line.
 * - Trailing whitespace is always excluded from the line width. At a soft line
 *   end it hangs: it is also excluded from `end` and from the runs, and the
 *   whitespace that follows the break hangs too, so no line starts with
 *   whitespace except the first line of a paragraph. At a hard line end (`\n`
 *   or the text end) it stays in the runs and in `end`, so renderers can draw
 *   decorations on it; alignment still uses the visible width.
 * - Line height is the max of `fontSize * paragraph.lineHeight` over the
 *   line's spans (for a whitespace-only soft line, over its hung whitespace;
 *   `base.fontSize * lineHeight` for a line without characters). Baseline = `top + (height - (maxAscent + maxDescent)) / 2 + maxAscent`.
 * - Alignment: `left` starts at x 0, `center` at `(width - lineWidth) / 2`,
 *   `right` at `width - lineWidth`. `justify` on soft-broken lines splits the
 *   runs at whitespace and spreads `width - lineWidth` equally over the gaps
 *   between words (widening the gap runs); hard-broken lines, lines with a
 *   single word and lines that overflow are left aligned.
 * - Empty text gives exactly one empty line (start 0, end 0, no runs).
 */
export function layoutText(input: TextLayoutInput, measurer: TextMeasurer): TextLayout {
	const { text, base, paragraph } = input;
	const requested = input.width;
	const maxWidth = Number.isNaN(requested) || requested < 0 ? 0 : requested;
	const context = new LayoutContext(text, base, input.runs, measurer);
	const pending: PendingLine[] = [];

	for (const { start: paragraphStart, end: paragraphEnd } of splitParagraphs(text)) {
		if (paragraphStart === paragraphEnd) {
			pending.push(measureLine(context, paragraphStart, paragraphStart, paragraphStart, paragraphStart, true, base, paragraph.lineHeight));
			continue;
		}
		const opportunities =
			maxWidth === Infinity ? [] : breakOpportunities(text.slice(paragraphStart, paragraphEnd)).map((offset) => offset + paragraphStart);
		const limitWidth = maxWidth + FIT_EPSILON;
		let lineStart = paragraphStart;
		let next = 0;
		while (lineStart < paragraphEnd) {
			while (next < opportunities.length && (opportunities[next] as number) <= lineStart) next++;
			let lineEnd = -1;
			if (maxWidth === Infinity) {
				lineEnd = paragraphEnd;
			} else {
				const meter = new LineMeter(context, lineStart);
				for (let j = next; j <= opportunities.length; j++) {
					const candidate = j < opportunities.length ? (opportunities[j] as number) : paragraphEnd;
					const probe = meter.probe(candidate, limitWidth);
					if (probe.width > limitWidth) break;
					meter.commit(probe);
					lineEnd = candidate;
				}
			}
			if (lineEnd < 0) {
				// Not even the first word fits: break it at grapheme boundaries.
				const limit = next < opportunities.length ? (opportunities[next] as number) : paragraphEnd;
				const meter = new LineMeter(context, lineStart);
				lineEnd = context.nextBound(lineStart);
				meter.commit(meter.probe(lineEnd));
				for (let position = context.nextBound(lineEnd); position < limit && lineEnd < limit; position = context.nextBound(position)) {
					const probe = meter.probe(position);
					if (probe.width > limitWidth) break;
					meter.commit(probe);
					lineEnd = position;
				}
				if (lineEnd > limit) lineEnd = limit;
			}
			// Whitespace after a soft break hangs on this line too.
			let following = lineEnd;
			while (following < paragraphEnd) {
				const after = context.nextBound(following);
				if (!isBreakingSpace(text.slice(following, after))) break;
				following = after;
			}
			const hardBreak = following >= paragraphEnd;
			const visibleEnd = context.trimEnd(lineStart, lineEnd);
			const runEnd = hardBreak ? paragraphEnd : visibleEnd;
			pending.push(measureLine(context, lineStart, visibleEnd, runEnd, lineEnd, hardBreak, base, paragraph.lineHeight));
			lineStart = following;
		}
	}

	let boxWidth = maxWidth;
	if (boxWidth === Infinity) {
		boxWidth = 0;
		for (const line of pending) boxWidth = Math.max(boxWidth, line.width);
	}
	const lines: LaidOutLine[] = [];
	let top = 0;
	for (const line of pending) {
		lines.push({
			start: line.start,
			end: line.end,
			top,
			baseline: top + (line.height - (line.ascent + line.descent)) / 2 + line.ascent,
			height: line.height,
			width: line.width,
			runs: positionRuns(context, line, paragraph.align, boxWidth),
			hardBreak: line.hardBreak
		});
		top += line.height;
	}
	return { width: boxWidth, height: top, lines };
}

/**
 * Typewriter reveal: keep the line geometry of `layout` (no reflow, so the
 * text does not jump while it types) and show only the first `visibleChars`
 * UTF-16 units of the source text. Runs that start at or after the cut are
 * dropped; the run containing the cut keeps its `x` and is cut back to the
 * nearest grapheme boundary at or before it (so a surrogate pair, an emoji
 * sequence or a combining mark is never split), with its width scaled by
 * kept graphemes / total graphemes. Every line is kept, possibly with no runs.
 * `visibleChars` is floored; `NaN` or negative shows nothing, `Infinity` all.
 * Returns a new layout; the input is not mutated.
 */
export function truncateLayout(layout: TextLayout, visibleChars: number): TextLayout {
	const limit = Number.isNaN(visibleChars) || visibleChars <= 0 ? 0 : Math.floor(visibleChars);
	return {
		width: layout.width,
		height: layout.height,
		lines: layout.lines.map((line) => {
			const runs: LaidOutRun[] = [];
			for (const run of line.runs) {
				if (run.start >= limit) continue;
				if (run.end <= limit) {
					runs.push({ ...run });
					continue;
				}
				const bounds = graphemeBoundaries(run.text);
				const cut = limit - run.start;
				let kept = 0;
				while (kept + 1 < bounds.length && (bounds[kept + 1] as number) <= cut) kept++;
				if (kept === 0) continue;
				const total = bounds.length - 1;
				const keptEnd = bounds[kept] as number;
				runs.push({
					...run,
					end: run.start + keptEnd,
					text: run.text.slice(0, keptEnd),
					width: (run.width * kept) / total
				});
			}
			return { ...line, runs };
		})
	};
}

/**
 * Height of a text node's box, px: the laid-out text height when
 * `node.autoHeight` is true, otherwise the fixed `node.height`, falling back
 * to the laid-out height when no height is set. The layout is only computed
 * when needed.
 */
export function textBoxHeight(node: TextNode, measurer: TextMeasurer): number {
	if (!node.autoHeight && node.height !== undefined) return node.height;
	return layoutText(
		{ text: node.text, runs: node.runs, base: node.base, paragraph: node.paragraph, width: node.width },
		measurer
	).height;
}
