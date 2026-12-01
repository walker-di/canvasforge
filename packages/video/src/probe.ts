import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';

/** What {@link probeVideo} found out about a video file. */
export interface VideoProbe {
	/** Display size in px (rotation metadata applied). */
	width: number;
	height: number;
	/** Duration in whole milliseconds (rounded), the end of the last sample of any track. */
	durationMs: number;
	/** Whether the file has an audio track. */
	hasAudio: boolean;
	/** mediabunny's name of the video codec (`vp8`, `vp9`, `av1`, `avc`, ...), `null` when unknown. */
	codec: string | null;
	/** MIME type of the container with its codecs (mediabunny `Input.getMimeType`). */
	mimeType: string;
	/** Whether this browser can decode the video track (WebCodecs). */
	canDecode: boolean;
}

/** Why {@link probeVideo} failed. */
export type VideoProbeErrorCode = 'unsupported' | 'no_video' | 'decode';

/** Error of {@link probeVideo}, with a machine-readable `code`. */
export class VideoProbeError extends Error {
	constructor(
		readonly code: VideoProbeErrorCode,
		message: string
	) {
		super(message);
		this.name = 'VideoProbeError';
	}
}

/**
 * Read the size, duration and tracks of a video file with mediabunny (only
 * the container metadata and the sample index are read; nothing is decoded).
 * @throws VideoProbeError `unsupported` (not a container mediabunny reads),
 * `no_video` (no video track) or `decode` (the file is damaged).
 */
export async function probeVideo(file: Blob | Uint8Array): Promise<VideoProbe> {
	const blob = file instanceof Blob ? file : new Blob([new Uint8Array(file)]);
	const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
	try {
		let supported: boolean;
		try {
			supported = (await input.getFormat()) !== null;
		} catch {
			supported = false;
		}
		if (!supported) throw new VideoProbeError('unsupported', 'probeVideo: not a video container this library reads (WebM, MP4, MOV, ...)');
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new VideoProbeError('no_video', 'probeVideo: the file has no video track');
		const width = track.displayWidth;
		const height = track.displayHeight;
		const durationMs = Math.round((await input.computeDuration()) * 1000);
		const hasAudio = (await input.getPrimaryAudioTrack()) !== null;
		const canDecode = await track.canDecode();
		const mimeType = await input.getMimeType();
		if (!(width > 0 && height > 0)) throw new VideoProbeError('decode', 'probeVideo: the video track has no size');
		return { width, height, durationMs: Math.max(0, durationMs), hasAudio, codec: track.codec, mimeType, canDecode };
	} catch (error) {
		if (error instanceof VideoProbeError) throw error;
		throw new VideoProbeError('decode', `probeVideo: the file could not be read: ${error instanceof Error ? error.message : String(error)}`);
	} finally {
		input.dispose();
	}
}
