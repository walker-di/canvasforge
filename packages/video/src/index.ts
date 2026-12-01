// Public API of @canvasforge/video (plan section 2.6, CF-303). Audio (CF-304) and exportVideo (CF-305) come later.
export {
	MAX_LIVE_DECODERS,
	PREVIEW_MAX_DRIFT_MS,
	createMediaPipeline,
	type MediaClock,
	type MediaError,
	type MediaMode,
	type MediaPipeline,
	type MediaPipelineOptions,
	type MediaPipelineStats
} from './pipeline.js';
export { TIMESTAMP_EPSILON_S, VideoDecodeSession, type DecodeCounters } from './decoder.js';
export { VideoProbeError, probeVideo, type VideoProbe, type VideoProbeErrorCode } from './probe.js';
