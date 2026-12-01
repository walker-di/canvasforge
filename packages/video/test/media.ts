// Test media for CF-303, encoded in the browser with WebCodecs + mediabunny: tiny WebM clips whose
// frames are flat colours (left and right halves may differ), so a frame is identified by the colour
// of a pixel. VP9 or VP8 only: Playwright's Chromium has no proprietary codecs (no H.264).
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat, canEncodeVideo, type VideoCodec } from 'mediabunny';

export type Rgb = readonly [number, number, number];

/** Distinct, saturated colours: frame `i` shows `PALETTE[i % PALETTE.length]` (left half). */
export const PALETTE: readonly Rgb[] = [
	[230, 30, 30],
	[30, 200, 40],
	[30, 60, 230],
	[240, 220, 30],
	[220, 40, 220],
	[30, 220, 220],
	[250, 250, 250],
	[20, 20, 20],
	[240, 130, 20],
	[120, 40, 200]
];

/** Right-half colour of frame `i` (only when `split` is on): the palette read backwards. */
export function rightColor(index: number): Rgb {
	return PALETTE[PALETTE.length - 1 - (index % PALETTE.length)] as Rgb;
}

/** Left-half (or whole) colour of frame `i`. */
export function frameColor(index: number): Rgb {
	return PALETTE[index % PALETTE.length] as Rgb;
}

let codecPromise: Promise<VideoCodec | null> | undefined;

/** VP9 when this browser can encode and decode it, else VP8, else `null`. */
export function testCodec(): Promise<VideoCodec | null> {
	codecPromise ??= (async () => {
		for (const codec of ['vp9', 'vp8'] as const) {
			if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return null;
			if (!(await canEncodeVideo(codec, { width: 64, height: 48 }))) continue;
			const decodable = await VideoDecoder.isConfigSupported({ codec: codec === 'vp9' ? 'vp09.00.10.08' : 'vp8', codedWidth: 64, codedHeight: 48 });
			if (decodable.supported) return codec;
		}
		return null;
	})();
	return codecPromise;
}

/** Options of {@link encodeTestVideo}. */
export interface TestVideoOptions {
	/** Number of frames. Default 8. */
	frames?: number;
	/** Frames per second; frame `i` starts at `i * 1000 / fps` ms. Default 10. */
	fps?: number;
	width?: number;
	height?: number;
	/** Seconds between key frames. Default 1000 (only the first frame is a key frame). */
	keyFrameInterval?: number;
	/** Paint the right half with {@link rightColor}. Default false. */
	split?: boolean;
	/** Colour offset: frame `i` uses palette entry `i + offset`. Default 0. */
	offset?: number;
	/**
	 * Container. Default `'webm'` (timestamps in whole ms). `'mp4'` stores
	 * time in units of `1 / fps` s, so at 30 fps frame `i` starts at exactly
	 * `i * 1000 / 30` ms (fractional); check {@link canMuxMp4} first.
	 */
	format?: 'webm' | 'mp4';
}

/** Whether {@link encodeTestVideo} can write `codec` into MP4 with this mediabunny. */
export function canMuxMp4(codec: VideoCodec): boolean {
	return new Mp4OutputFormat().getSupportedVideoCodecs().includes(codec);
}

/** Encode a WebM clip of flat colour frames (see the module comment). */
export async function encodeTestVideo(options: TestVideoOptions = {}): Promise<Uint8Array> {
	const codec = await testCodec();
	if (!codec) throw new Error('no VP8/VP9 encoder in this browser');
	const frames = options.frames ?? 8;
	const fps = options.fps ?? 10;
	const width = options.width ?? 64;
	const height = options.height ?? 48;
	const offset = options.offset ?? 0;
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	const target = new BufferTarget();
	const output = new Output({ format: options.format === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat(), target });
	const source = new CanvasSource(canvas, { codec, bitrate: 2_000_000, keyFrameInterval: options.keyFrameInterval ?? 1000, latencyMode: 'quality' });
	output.addVideoTrack(source, { frameRate: fps });
	await output.start();
	for (let i = 0; i < frames; i++) {
		const [r, g, b] = frameColor(i + offset);
		context.fillStyle = `rgb(${r}, ${g}, ${b})`;
		context.fillRect(0, 0, width, height);
		if (options.split) {
			const [r2, g2, b2] = rightColor(i + offset);
			context.fillStyle = `rgb(${r2}, ${g2}, ${b2})`;
			context.fillRect(width / 2, 0, width / 2, height);
		}
		await source.add(i / fps, 1 / fps);
	}
	await output.finalize();
	return new Uint8Array(target.buffer as ArrayBuffer);
}

/** RGB of pixel (x, y) of a canvas-like source, read through a 2D canvas. */
export function pixelOf(source: CanvasImageSource & { width: number; height: number }, x: number, y: number): Rgb {
	const canvas = new OffscreenCanvas(source.width, source.height);
	const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
	context.drawImage(source, 0, 0);
	const data = context.getImageData(x, y, 1, 1).data;
	return [data[0] as number, data[1] as number, data[2] as number];
}

/** Largest channel difference between two colours. */
export function colorDistance(a: Rgb, b: Rgb): number {
	return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

/** Index of the palette colour nearest to `rgb` (`offset` as in {@link TestVideoOptions}). */
export function nearestFrame(rgb: Rgb, frames: number, offset = 0): number {
	let best = -1;
	let bestDistance = Infinity;
	for (let i = 0; i < frames; i++) {
		const distance = colorDistance(rgb, frameColor(i + offset));
		if (distance < bestDistance) {
			bestDistance = distance;
			best = i;
		}
	}
	return best;
}
