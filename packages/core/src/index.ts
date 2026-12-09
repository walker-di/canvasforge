export * from './types.js';
export {
	assetIssues,
	audioClipIssues,
	audioTrackFieldIssues,
	COLOR_FILTER_RANGES,
	documentFieldIssues,
	documentJsonSchema,
	layerFieldIssues,
	nodeIssues,
	sceneFieldIssues,
	type DocumentFields,
	documentSchema,
	effectIssues,
	filterSchema,
	isColor,
	parseDocument,
	MAX_VARIABLE_NAME_LENGTH,
	VARIABLE_NAME_PATTERN,
	MAX_CANVAS_SIDE,
	MAX_EFFECTS,
	MAX_EFFECT_MS,
	MAX_FILTERS,
	MAX_FILTER_BLUR,
	MAX_FILTER_OFFSET,
	MAX_NODE_DEPTH,
	MAX_SCENES,
	MAX_SCENE_DURATION_MS,
	MIN_SCENE_DURATION_MS,
	type ParseResult,
	type ValidationIssue
} from './schema.js';
export {
	clamp01,
	cubicBezier,
	ease,
	isAnimated,
	lerpNormRect,
	lerpNumber,
	sample,
	sampleNormRect,
	sampleNumber,
	type Lerp
} from './animate.js';
export {
	FULL_NORM_RECT,
	formatTimecode,
	frameCount,
	frameToMs,
	resolveFrame,
	resolveTimeline,
	totalDurationMs,
	type ActiveTransition,
	type ResolvedFrame,
	type TimelineSegment
} from './time.js';
export { mulberry32 } from './random.js';
export {
	GLITCH_MAX_SHIFT,
	GLITCH_SEED,
	GLITCH_SLICE_CHANCE,
	GLITCH_SLICE_PX,
	GLITCH_SPLIT_PX,
	GLITCH_STEPS,
	GLITCH_SWITCH_SPREAD,
	TRANSITION_2D_KINDS,
	TRANSITION_DIRECTION_CODES,
	TRANSITION_SOFT_EDGE_PX,
	ZOOM_TRANSITION_SCALE,
	glitchRandom,
	isTransition2d,
	mixTransitionPixel,
	transitionEasing,
	transitionPixel,
	transitionRamp,
	transitionUniforms,
	type PremultipliedRgba,
	type Transition2d,
	type Transition2dKind,
	type TransitionFrameReader,
	type TransitionSample,
	type TransitionUniforms
} from './transition.js';
export {
	TRANSITION_3D_CAMERA_DISTANCE,
	TRANSITION_3D_KINDS,
	TRANSITION_3D_MAX_FACES,
	TRANSITION_3D_SHADE,
	isTransition3d,
	mixTransition3dPixel,
	transition3dGeometry,
	transition3dPixel,
	type Transition3d,
	type Transition3dFace,
	type Transition3dGeometry,
	type Transition3dKind,
	type Transition3dSample
} from './transition3d.js';
export {
	MAX_VIDEO_PLAYBACK_RATE,
	MIN_VIDEO_PLAYBACK_RATE,
	VIDEO_FRAME_TOLERANCE_MS,
	videoMediaTime,
	type VideoMediaTime,
	type VideoTiming
} from './video.js';
export {
	DEFAULT_MODEL3D_CAMERA,
	MODEL3D_DISTANCE_RANGE,
	MODEL3D_FOV_RANGE,
	MODEL3D_PRIMITIVES,
	MODEL3D_PRIMITIVE_MATERIALS,
	MODEL3D_SPIN_RANGE,
	documentHasModel3d,
	model3dClipSeconds,
	model3dRotation,
	type Model3dPrimitive,
	type Model3dRotation
} from './model3d.js';
export {
	AUDIO_GAIN_STEP_MS,
	AUDIO_GAIN_TOLERANCE,
	MAX_AUDIO_VOLUME,
	assetHasAudio,
	audioAssetIds,
	audioFadeAt,
	audioGainAt,
	audioGainPoints,
	resolveAudioSchedule,
	type AudioAssetDurations,
	type AudioEvent,
	type AudioEventSource,
	type AudioGain,
	type AudioGainPoint
} from './audio.js';
export {
	MAX_MIGRATION_STEPS,
	MIGRATIONS,
	migrate,
	parseAnyVersion,
	type Migration,
	type MigrationStep
} from './migrate.js';
export {
	CAMERA_EPSILON,
	CAMERA_PRESETS,
	CAMERA_PRESET_EASING,
	CAMERA_PRESET_SCALE,
	MAX_LAYER_PARALLAX,
	MIN_CAMERA_SIZE,
	cameraKeyframes,
	cameraPresetForMove,
	cameraPresetKeyframes,
	cameraPresetRects,
	cameraRectIssue,
	cameraValueIssue,
	clampCameraRect,
	isCameraPreset,
	layerCameraTransform,
	planCameraDrag,
	roundCameraRect,
	sameCameraRect,
	sceneCameraRect,
	type CameraDragOptions,
	type CameraHandle,
	type CameraPreset
} from './camera.js';
export {
	createTimelineClock,
	type ClockMode,
	type FrameScheduler,
	type TimelineClock,
	type TimelineClockOptions
} from './clock.js';
export * from './store/index.js';
export * from './scene/index.js';
export * from './text/index.js';
export * from './bundle/index.js';
export * from './templates/index.js';
export * from './svg/index.js';
export * from './procedural/index.js';
export { POSTER_KEYFRAME_SHARE, scenePosterMs } from './poster.js';
