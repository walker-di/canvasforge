// Text module: the single text layout shared by every renderer and exporter (plan decision D7).
export { createFixedMeasurer, graphemeCount, type FixedMeasurerOptions, type TextMeasurer, type TextMetrics } from './measure.js';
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
