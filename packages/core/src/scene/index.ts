// Barrel for the scene module: per-node evaluated state, preset effects, 2D geometry and SVG path data.
export {
	EFFECT_AMOUNT_RANGES,
	EFFECT_DEFAULT_AMOUNTS,
	EFFECT_DEFAULT_LOOP_PERIOD_MS,
	EFFECT_DEFAULT_TRANSITION_MS,
	EFFECT_PHASE_PRESETS,
	effectAmount,
	effectDuration,
	effectSpans,
	evalEffects,
	typewriterCount,
	type EffectDelta,
	type EffectSpan
} from './effects.js';
export { isInsideClipWindow, resolveNodeState, type NodeState } from './node-state.js';
export {
	IDENTITY_MATRIX,
	applyMatrix,
	invertMatrix,
	localMatrix,
	multiplyMatrix,
	nodeBounds,
	nodeIntrinsicSize,
	transformRectBounds,
	unionRects,
	type Matrix
} from './geometry.js';
export { placeImage, type ImagePlacement } from './image.js';
export {
	DEFAULT_POLYGON_POINTS,
	DEFAULT_STAR_INNER_RATIO,
	DEFAULT_STAR_POINTS,
	cameraTransform,
	clampCornerRadius,
	linearGradientLine,
	shapeVertices
} from './shapes.js';
export { parseHexColor, type ParsedColor } from './color.js';
export {
	CHROMA_CB_709,
	CHROMA_CR_709,
	IDENTITY_COLOR_MATRIX,
	LUMA_709,
	applyColorMatrix,
	chromaDistance,
	chromaKeyPixel,
	chromaRamp,
	colorAdjustmentMatrix,
	isIdentityColorMatrix,
	isNeutralFilter,
	multiplyColorMatrix,
	type ChromaKeyParams,
	type ColorAdjustments,
	type ColorMatrix
} from './filters.js';
export { sceneMasks, type SceneMasks } from './masks.js';
export { PathDataError, parsePathData, pathBounds, type PathCommand, type Rect } from './path.js';
