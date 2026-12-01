// Public API of @canvasforge/video (plan section 2.6): video frames (CF-303) and audio (CF-304). exportVideo is CF-305.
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
