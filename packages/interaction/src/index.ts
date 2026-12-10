// @canvasforge/interaction: direct manipulation for CanvasForge (plan §2.5, CF-201, CF-202, CF-203, CF-204).
// Pure modules (hit testing, selection boxes, transform maths, keyboard commands) run anywhere;
// `createInteraction` is the DOM layer (overlay SVG, pointer and keyboard handling).
export {
	applyLinear,
	intrinsicSize,
	mapPoint,
	nodeLocalRect,
	placeNode,
	placeScene,
	placeSceneById,
	sceneInfo,
	solveLinear,
	textHeightFn,
	unmapPoint,
	type PlaceOptions,
	type PlacedNode,
	type Point
} from './geometry.js';
export {
	containsPoint,
	hitTest,
	isAtLevel,
	isSelectable,
	marqueeHits,
	normalizeRect,
	quadIntersectsRect,
	resolvePick,
	selectableAtLevel,
	worldCorners,
	type HitTestOptions
} from './hit-test.js';
export {
	RESIZE_HANDLES,
	boxOfBoxes,
	handleDirection,
	handlePoint,
	isCorner,
	nodeBox,
	orientedBox,
	selectionBox,
	type OrientedBox,
	type ResizeHandle,
	type SelectionBoxOptions
} from './selection-box.js';
export {
	MAX_SKEW_DEG,
	MIN_SIZE_PX,
	ROTATE_MAGNET_DEG,
	ROTATE_SHIFT_STEP_DEG,
	ROTATE_SNAP_STEP_DEG,
	TRANSFORM_KEYS,
	applyTransformEdits,
	computeTransform,
	isSized,
	normalizeDeg,
	snapRotation,
	TIDY_DECIMALS,
	tidyValue,
	topLevelSelection,
	transformKind,
	upsertAnimatable,
	type Modifiers,
	type NodeEdit,
	type SnapHook,
	type SnapProposal,
	type TransformHandle,
	type TransformInput,
	type TransformKey,
	type TransformKind,
	type TransformResult
} from './transform-math.js';
export {
	SNAP_THRESHOLD_PX,
	collectSnapTargets,
	createSnapHook,
	smartSnap,
	snapMove,
	snapResize,
	snapThreshold,
	type CollectSnapTargetsOptions,
	type SmartGuide,
	type SnapAxis,
	type SnapBox,
	type SnapFeature,
	type SnapLine,
	type SnapMoveOptions,
	type SnapResult,
	type SnapTargets,
	type SpacingHint,
	type SpacingSegment
} from './smart-guides.js';
export {
	DUPLICATE_LABEL,
	NUDGE_LABEL,
	RELEASE_MASK_LABEL,
	REORDER_LABELS,
	TRANSFORM_LABEL,
	USE_AS_MASK_LABEL,
	duplicateSelection,
	editableSelection,
	groupSelection,
	isLockedInDocument,
	lockedNodeIds,
	nudgeSelection,
	planUseAsMask,
	releasableMasks,
	releaseSelectionMask,
	removeSelection,
	reorderChildren,
	reorderSelection,
	selectionKey,
	ungroupSelection,
	useSelectionAsMask,
	type MaskPlan,
	type NudgeOptions,
	type ReorderDirection
} from './commands.js';
export {
	CROP_CORNERS,
	CROP_DECIMALS,
	CROP_LABEL,
	CROP_TIDY_PX,
	MIN_CROP_SOURCE_PX,
	cropBlocker,
	cropFit,
	cropFrameOf,
	cropFromExtent,
	cropHistoryTarget,
	cropLayout,
	cropSourceSize,
	nudgeCrop,
	panCrop,
	rectCorner,
	resetCrop,
	sameCropRect,
	scaleCrop,
	tidyCrop,
	writeCrop,
	type CropBlocker,
	type CropCorner,
	type CropFit,
	type CropFrame,
	type CropLayout,
	type NudgeCropOptions,
	type ScaleCropOptions
} from './crop.js';
export {
	TEXT_LABEL,
	TEXT_STYLE_LABEL,
	commitTextEdit,
	editableTextNodes,
	styleTextNodes,
	textHistoryTarget,
	textNodeOf,
	textNodesStyleState,
	toggleTextNodes
} from './text-commands.js';
export {
	END_ATTR,
	RUN_ATTR,
	applyCss,
	cssFontFamily,
	domToOffset,
	offsetToDom,
	paragraphCss,
	readDomText,
	renderRichText,
	textStyleCss
} from './text-dom.js';
export {
	TEXT_EDITOR_ATTR,
	TEXT_TOOLBAR_ATTR,
	createTextEditor,
	type TextEditor,
	type TextEditorFinish,
	type TextEditorOptions,
	type TextRange
} from './text-editor.js';
export { DEFAULT_BIG_NUDGE_PX, DEFAULT_NUDGE_PX, resolveKeyCommand, type KeyCommand, type KeyLike, type KeyOptions } from './keyboard.js';
export {
	defaultInteractionMessages,
	formatInteractionMessage,
	resolveInteractionMessages,
	type InteractionMessageOverrides,
	type InteractionMessages
} from './messages.js';
export {
	DEFAULT_MASK_BRUSH_RADIUS,
	renderBinaryMaskPng,
	renderSoftAnnotationOverlayPng,
	strokeToSvgPath,
	strokesHavePaint,
	type MaskBrushMode,
	type MaskBrushOptions,
	type MaskBrushStyle,
	type MaskStroke,
	type RegionRect
} from './mask-brush.js';
export {
	CROP_SHADE_OPACITY,
	GUIDE_STROKE,
	OVERLAY_HALO,
	OVERLAY_STROKE,
	createInteraction,
	resizeCursor,
	type CreateInteractionOptions,
	type Interaction,
	type InteractionGestureKind,
	type InteractionOptions,
	type InteractionState,
	type InteractionTool,
	type InteractionView
} from './interaction.js';
