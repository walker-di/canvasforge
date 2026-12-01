// Test audio for CF-304, made by code: PCM WAV written byte by byte (exact samples, so mixes can be
// checked sample by sample) and Opus in WebM encoded with WebCodecs + mediabunny (lossy; checked by
// RMS). Playwright's Chromium on Linux has no proprietary codecs, so nothing here uses AAC.
import { AudioBufferSource, BufferTarget, CanvasSource, Output, WebMOutputFormat, canEncodeAudio } from 'mediabunny';
import { testCodec } from './media.js';

/** 16-bit PCM WAV of `channels` (each a `Float32Array` of the same length, values in -1..1). */
export function wavBytes(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
	const count = channels.length;
	const frames = channels[0]?.length ?? 0;
	const dataBytes = frames * count * 2;
	const bytes = new Uint8Array(44 + dataBytes);
	const view = new DataView(bytes.buffer);
	const ascii = (offset: number, text: string) => {
		for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
	};
	ascii(0, 'RIFF');
	view.setUint32(4, 36 + dataBytes, true);
	ascii(8, 'WAVE');
	ascii(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, count, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * count * 2, true);
	view.setUint16(32, count * 2, true);
	view.setUint16(34, 16, true);
	ascii(36, 'data');
	view.setUint32(40, dataBytes, true);
	let at = 44;
	for (let i = 0; i < frames; i++) {
		for (let c = 0; c < count; c++) {
			const value = Math.max(-1, Math.min(1, (channels[c] as Float32Array)[i] as number));
			view.setInt16(at, Math.round(value * 32767), true);
			at += 2;
		}
	}
	return bytes;
}

/** A mono signal of `seconds` at `sampleRate`, sample `i` = `fn(i / sampleRate)`. */
export function signal(seconds: number, sampleRate: number, fn: (t: number) => number): Float32Array {
	const out = new Float32Array(Math.round(seconds * sampleRate));
	for (let i = 0; i < out.length; i++) out[i] = fn(i / sampleRate);
	return out;
}

/** The ramp the trim and rate tests use: `0.1 + 0.8 × t / seconds` (amplitude tells the media time). */
export function ramp(seconds: number): (t: number) => number {
	return (t) => 0.1 + (0.8 * t) / seconds;
}

/** Whether this browser encodes and decodes Opus (WebCodecs). */
export async function opusSupported(): Promise<boolean> {
	if (typeof AudioEncoder === 'undefined' || typeof AudioDecoder === 'undefined') return false;
	if (!(await canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: 48_000 }))) return false;
	return (await AudioDecoder.isConfigSupported({ codec: 'opus', numberOfChannels: 2, sampleRate: 48_000 })).supported === true;
}

function audioBuffer(channels: readonly Float32Array[], sampleRate: number): AudioBuffer {
	const buffer = new AudioBuffer({ length: (channels[0] as Float32Array).length, numberOfChannels: channels.length, sampleRate });
	channels.forEach((data, c) => buffer.copyToChannel(data as Float32Array<ArrayBuffer>, c));
	return buffer;
}

/** Opus in WebM (48 kHz) of `channels`. */
export async function opusWebm(channels: readonly Float32Array[]): Promise<Uint8Array> {
	const target = new BufferTarget();
	const output = new Output({ format: new WebMOutputFormat(), target });
	const source = new AudioBufferSource({ codec: 'opus', bitrate: 128_000 });
	output.addAudioTrack(source);
	await output.start();
	await source.add(audioBuffer(channels, 48_000));
	source.close();
	await output.finalize();
	return new Uint8Array(target.buffer as ArrayBuffer);
}

/** A WebM with a VP9/VP8 video track (flat grey frames at 10 fps) and an Opus audio track of `audio` (48 kHz). */
export async function videoWithAudio(audio: Float32Array, seconds: number): Promise<Uint8Array> {
	const codec = await testCodec();
	if (!codec) throw new Error('no VP8/VP9 encoder in this browser');
	const canvas = new OffscreenCanvas(32, 32);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	const target = new BufferTarget();
	const output = new Output({ format: new WebMOutputFormat(), target });
	const video = new CanvasSource(canvas, { codec, bitrate: 200_000, keyFrameInterval: 1000 });
	const sound = new AudioBufferSource({ codec: 'opus', bitrate: 96_000 });
	output.addVideoTrack(video, { frameRate: 10 });
	output.addAudioTrack(sound);
	await output.start();
	await sound.add(audioBuffer([audio], 48_000));
	sound.close();
	for (let i = 0; i < seconds * 10; i++) {
		context.fillStyle = '#808080';
		context.fillRect(0, 0, 32, 32);
		await video.add(i / 10, 1 / 10);
	}
	video.close();
	await output.finalize();
	return new Uint8Array(target.buffer as ArrayBuffer);
}

/** Root mean square of `data[from, to)`. */
export function rms(data: Float32Array, from = 0, to = data.length): number {
	let sum = 0;
	for (let i = from; i < to; i++) sum += (data[i] as number) ** 2;
	return Math.sqrt(sum / Math.max(1, to - from));
}
