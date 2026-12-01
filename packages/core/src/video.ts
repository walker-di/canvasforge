// Media time of a video node (CF-303): which source frame a video node shows at a scene-local time.
// Pure and DOM-free, so the renderer's video pipeline, the exporters and the server all agree.
import { isInsideClipWindow } from './scene/node-state.js';
import type { Ms, Node, VideoNode } from './types.js';

/** Slowest `VideoNode.playbackRate` the schema accepts. */
export const MIN_VIDEO_PLAYBACK_RATE = 0.1;
/** Fastest `VideoNode.playbackRate` the schema accepts. */
export const MAX_VIDEO_PLAYBACK_RATE = 10;
/**
 * Tolerance (ms) of the frame rule: the frame shown at `mediaMs` is the source
 * sample with the largest timestamp `<= mediaMs + VIDEO_FRAME_TOLERANCE_MS`.
 * Document times are whole ms (`frameToMs` rounds `k * 1000 / fps`), so a
 * frame instant can be up to 0.5 ms after the ms that stands for it: a 30 fps
 * MP4 (time scale 30) has its second sample at 33.333 ms, which document frame
 * 1 (33 ms) must show. WebM timestamps are whole ms and need no tolerance.
 */
export const VIDEO_FRAME_TOLERANCE_MS = 0.5;

/** The fields of a video node that decide its media time. */
export type VideoTiming = Pick<VideoNode, 'clip' | 'trimInMs' | 'trimOutMs' | 'playbackRate' | 'loop'>;

/** Result of {@link videoMediaTime}. */
export interface VideoMediaTime {
	/**
	 * Whether the node is inside its clip window (core `isInsideClipWindow`;
	 * `true` without a clip). Outside it the node draws nothing; `mediaMs` is
	 * still given (the frame it would show), so a pipeline can prefetch it.
	 */
	readonly visible: boolean;
	/**
	 * Integer ms into the source media. The frame shown is the source sample
	 * with the largest timestamp `<= mediaMs + VIDEO_FRAME_TOLERANCE_MS` (the
	 * first sample when every sample starts later).
	 */
	readonly mediaMs: Ms;
	/** Playback went past the end of the trimmed span without `loop`: the last frame is held. */
	readonly ended: boolean;
	/** Clip-local time (scene time minus `clip.startMs`, rounded to the nearest ms, at least 0), before `playbackRate`. */
	readonly elapsedMs: Ms;
	/** End of the trimmed span in media ms (exclusive), or `Infinity` when neither `trimOutMs` nor the asset duration is known. */
	readonly endMs: number;
}

function wholeMs(value: number | undefined): number | undefined {
	return value === undefined || !Number.isFinite(value) ? undefined : Math.max(0, Math.floor(value));
}

/**
 * Which source frame video node `node` shows at scene-local `sceneLocalMs`.
 *
 * Rules (all times integer milliseconds, D5):
 *
 * 1. Clip window: playback starts at `clip.startMs` (0 without a clip), so
 *    `elapsed = max(0, round(sceneLocalMs - clip.startMs))`; `visible` follows
 *    core `isInsideClipWindow` (pass `sceneDurationMs` for its last-frame
 *    rule). Rounding (not flooring) matches core `frameToMs`: a playhead on
 *    project frame 2 at 30 fps (66.667 ms) is media 67 ms, where a 30 fps
 *    WebM stores its third frame, not 66 ms (the second frame).
 * 2. Rate: `advance = floor(elapsed * playbackRate)` (a tiny epsilon absorbs
 *    binary rounding, so `1000 * 0.29` is 290, not 289). A rate that is not
 *    finite and > 0 counts as 1; the schema keeps it in
 *    `[MIN_VIDEO_PLAYBACK_RATE, MAX_VIDEO_PLAYBACK_RATE]`.
 * 3. Trim: the span is `[trimInMs, end)` where `end` is `trimOutMs` when it is
 *    after `trimInMs`, else the asset duration, else unbounded; a known asset
 *    duration also caps `end`. `trimOutMs <= trimInMs` is treated as absent
 *    (old documents are never rejected for it).
 * 4. Loop: with `loop` and a finite, non-empty span, `mediaMs = trimInMs +
 *    advance mod span`. Without loop, past the span the last frame is held:
 *    `mediaMs = end - 1` and `ended` is `true`.
 * 5. Clamp: with a known `assetDurationMs`, `mediaMs <= assetDurationMs - 1`
 *    (the last frame), and never below 0. A `trimInMs` past the end of the
 *    asset therefore shows the last frame.
 *
 * A pipeline shows the sample whose timestamp is the largest one `<=
 * mediaMs + VIDEO_FRAME_TOLERANCE_MS` (source timestamps that are not whole
 * ms, such as MP4 at time scale 30, land on the document ms nearest to
 * them), so the same `(node, sceneLocalMs)` always shows the same frame, in
 * whatever order times are asked for (RNF-03).
 * @param assetDurationMs `AssetRef.durationMs` of the node's asset, when known.
 * @param sceneDurationMs The scene duration, for the clip window's last-frame rule; without it the window end is exclusive.
 */
export function videoMediaTime(node: VideoTiming, sceneLocalMs: Ms, assetDurationMs?: Ms, sceneDurationMs?: Ms): VideoMediaTime {
	const local = Number.isFinite(sceneLocalMs) ? sceneLocalMs : 0;
	const clip = node.clip;
	const start = clip?.startMs ?? 0;
	const visible = isInsideClipWindow(node as Node, local, sceneDurationMs ?? Infinity);
	const elapsedMs = Math.max(0, Math.round(local - start));
	const rate = Number.isFinite(node.playbackRate) && node.playbackRate > 0 ? node.playbackRate : 1;
	const advance = Math.floor(elapsedMs * rate + 1e-6);
	const duration = wholeMs(assetDurationMs);
	const trimIn = wholeMs(node.trimInMs) ?? 0;
	const trimOut = wholeMs(node.trimOutMs);
	let endMs: number = trimOut !== undefined && trimOut > trimIn ? trimOut : (duration ?? Infinity);
	if (duration !== undefined) endMs = Math.min(endMs, duration);
	const span = endMs - trimIn;
	let mediaMs: number;
	let ended = false;
	if (!(span > 0)) {
		// Nothing left after the trim (trimInMs at or past the end): hold the trim-in frame.
		mediaMs = trimIn;
		ended = Number.isFinite(span);
	} else if (node.loop && Number.isFinite(span)) {
		mediaMs = trimIn + (advance % span);
	} else if (advance >= span) {
		mediaMs = endMs - 1;
		ended = true;
	} else {
		mediaMs = trimIn + advance;
	}
	if (duration !== undefined) mediaMs = Math.min(mediaMs, Math.max(0, duration - 1));
	return { visible, mediaMs: Math.max(0, mediaMs), ended, elapsedMs, endMs };
}
