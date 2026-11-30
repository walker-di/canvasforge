// Barrel for the scene module: per-node evaluated state, preset effects, 2D geometry and SVG path data.
export {
	EFFECT_DEFAULT_LOOP_PERIOD_MS,
	EFFECT_DEFAULT_TRANSITION_MS,
	evalEffects,
	typewriterCount,
	type EffectDelta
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
export { PathDataError, parsePathData, pathBounds, type PathCommand, type Rect } from './path.js';
