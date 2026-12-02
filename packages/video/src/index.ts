// Public API of @canvasforge/video (plan section 2.6): video frames (CF-303), audio (CF-304) and export (CF-305).
export {
	MAX_LIVE_DECODERS,
	MAX_PIPELINE_ASSET_BYTES,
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
export {
	AudioProbeError,
	VideoProbeError,
	probeAudio,
	probeVideo,
	type AudioProbe,
	type AudioProbeErrorCode,
	type VideoProbe,
	type VideoProbeErrorCode
} from './probe.js';
export {
	AudioDecodeCache,
	DEFAULT_AUDIO_CACHE_BYTES,
	DEFAULT_AUDIO_SAMPLE_RATE,
	MAX_AUDIO_ASSET_BYTES,
	decodeAudioBlob,
	type AudioBufferProvider,
	type AudioDecodeCacheOptions,
	type AudioDecodeCacheStats
} from './audio-decode.js';
export { RESAMPLE_ROLLOFF, RESAMPLE_ZERO_CROSSINGS, resampleChannels } from './resample.js';
export {
	contextTimeOf,
	renderAudioMix,
	scheduleAudioEvent,
	type AudioBufferSourceLike,
	type AudioContextLike,
	type AudioNodeLike,
	type AudioParamLike,
	type AudioTimeline,
	type GainLike,
	type RenderAudioMixOptions,
	type ScheduleAudioOptions,
	type ScheduledAudio
} from './audio-mix.js';
export {
	AUDIO_DECLICK_S,
	AUDIO_HORIZON_MS,
	AUDIO_JUMP_MS,
	AUDIO_MAX_DRIFT_MS,
	createAudioPlayer,
	type AudioPlayer,
	type AudioPlayerOptions,
	type AudioPlayerState,
	type AudioPlayerStats,
	type PlayerAudioContext
} from './audio-player.js';
export {
	ABSOLUTE_GATE_LUFS,
	BS1770_PRE_FILTER_48K,
	BS1770_RLB_48K,
	BS1770_TABLE_RATE,
	DEFAULT_TARGET_LUFS,
	DEFAULT_TRUE_PEAK_CEILING_DB,
	LOUDNESS_BLOCK_S,
	LOUDNESS_STEP_S,
	RELATIVE_GATE_LU,
	TRUE_PEAK_OVERSAMPLING,
	analogSection,
	digitalSection,
	kWeightingFilters,
	loudnessOptionsProblem,
	measureLoudness,
	normalizeLoudness,
	type AnalogSection,
	type Biquad,
	type LoudnessMeasurement,
	type LoudnessNormalization,
	type LoudnessOptions
} from './loudness.js';
export {
	AUDIO_CODEC_PREFERENCE,
	DEFAULT_EXPORT_LIMITS,
	ESTIMATED_AUDIO_BITRATE,
	ESTIMATED_BITS_PER_PIXEL,
	EXPORT_AUDIO_CHANNELS,
	EXPORT_AUDIO_SAMPLE_RATE,
	VIDEO_CODEC_PREFERENCE,
	VideoExportError,
	canExport,
	estimateExportBytes,
	exportVideo,
	measureAudioEncoderDelay,
	planExport,
	renderExportAudio,
	type CanExportOptions,
	type ExportAudio,
	type ExportSizeInput,
	type ExportVideoOptions,
	type ModeSwitch,
	type PlanExportOptions,
	type RenderExportAudioOptions,
	type VideoExportCapability,
	type VideoExportErrorCode,
	type VideoExportFormat,
	type VideoExportLimits,
	type VideoExportPlan,
	type VideoExportProgress,
	type VideoExportStage
} from './export.js';
