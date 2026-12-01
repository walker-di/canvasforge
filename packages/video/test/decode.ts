// Demuxes and decodes an exported video file with mediabunny (CF-305 tests of the video, editor and
// svelte packages): every frame as RGBA pixels and the whole audio track as PCM.
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input, VideoSampleSink } from 'mediabunny';

export interface DecodedFrame {
	timestamp: number;
	duration: number;
	pixels: Uint8ClampedArray;
}

export interface Decoded {
	mime: string;
	durationS: number;
	frames: DecodedFrame[];
	videoCodec: string | null;
	audioCodec: string | null;
	audio: Float32Array[] | null;
	sampleRate: number;
}

/** Demux and decode an exported file: every video frame as RGBA and the whole audio track. */
export async function decodeExport(blob: Blob): Promise<Decoded> {
	const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
	try {
		const video = await input.getPrimaryVideoTrack();
		if (!video) throw new Error('no video track');
		const canvas = new OffscreenCanvas(video.displayWidth, video.displayHeight);
		const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
		const frames: DecodedFrame[] = [];
		for await (const sample of new VideoSampleSink(video).samples()) {
			try {
				sample.draw(context, 0, 0);
				frames.push({ timestamp: sample.timestamp, duration: sample.duration, pixels: context.getImageData(0, 0, canvas.width, canvas.height).data });
			} finally {
				sample.close();
			}
		}
		const track = await input.getPrimaryAudioTrack();
		let audio: Float32Array[] | null = null;
		let sampleRate = 0;
		if (track) {
			const parts: AudioBuffer[] = [];
			for await (const { buffer } of new AudioBufferSink(track).buffers()) parts.push(buffer);
			sampleRate = parts[0]?.sampleRate ?? 0;
			const channels = parts[0]?.numberOfChannels ?? 0;
			const length = parts.reduce((sum, part) => sum + part.length, 0);
			audio = Array.from({ length: channels }, () => new Float32Array(length));
			let at = 0;
			for (const part of parts) {
				for (let c = 0; c < channels; c++) (audio[c] as Float32Array).set(part.getChannelData(c), at);
				at += part.length;
			}
		}
		return {
			mime: blob.type,
			durationS: await input.computeDuration(),
			frames,
			videoCodec: video.codec,
			audioCodec: track?.codec ?? null,
			audio,
			sampleRate
		};
	} finally {
		input.dispose();
	}
}
