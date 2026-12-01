// Text module: the single text layout shared by every renderer and exporter (plan decision D7).
export { createFixedMeasurer, graphemeCount, type FixedMeasurerOptions, type TextMeasurer, type TextMetrics } from './measure.js';
export { sanitizeFontFamily } from './font-family.js';
export { resolveSpans, type StyledSpan } from './spans.js';
export { breakOpportunities } from './breaks.js';
export {
	layoutText,
	textBoxHeight,
	truncateLayout,
	type LaidOutLine,
	type LaidOutRun,
	type TextLayout,
	type TextLayoutInput
} from './layout.js';
export {
	BOLD_THRESHOLD,
	BOLD_WEIGHT,
	MAX_FONT_SIZE,
	MAX_TEXT_LENGTH,
	MIN_FONT_SIZE,
	MIXED,
	NORMAL_WEIGHT,
	NO_BACKGROUND,
	TEXT_STYLE_KEYS,
	applyTextStyle,
	graphemeCeil,
	graphemeFloor,
	nextGrapheme,
	normalizeNewlines,
	normalizeRuns,
	previousGrapheme,
	replaceTextRange,
	sameTextStyleState,
	sanitizeTextStylePatch,
	styleAt,
	styleOverride,
	textStyleState,
	togglePatch,
	toggleTextStyle,
	type Mixed,
	type RichTextEdit,
	type RichTextInput,
	type TextStylePatch,
	type TextStyleState,
	type TextToggle
} from './rich-edit.js';
