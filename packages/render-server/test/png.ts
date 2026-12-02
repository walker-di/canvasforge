/** A minimal PNG reader for tests: 8-bit RGB / RGBA, not interlaced (what Chrome screenshots and FFmpeg write). */
import { inflateSync } from 'node:zlib';

export interface DecodedPng {
	width: number;
	height: number;
	/** RGBA, 4 bytes per pixel. */
	rgba: Uint8Array;
}

export function decodePng(bytes: Uint8Array): DecodedPng {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const signature = [137, 80, 78, 71, 13, 10, 26, 10];
	if (!signature.every((byte, i) => bytes[i] === byte)) throw new Error('not a PNG');
	let offset = 8;
	let width = 0;
	let height = 0;
	let colorType = 0;
	const idat: Uint8Array[] = [];
	while (offset < bytes.length) {
		const length = view.getUint32(offset);
		const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
		const data = bytes.subarray(offset + 8, offset + 8 + length);
		if (type === 'IHDR') {
			width = view.getUint32(offset + 8);
			height = view.getUint32(offset + 12);
			if (data[8] !== 8 || data[12] !== 0) throw new Error('only 8-bit, non-interlaced PNGs');
			colorType = data[9]!;
		} else if (type === 'IDAT') idat.push(data);
		else if (type === 'IEND') break;
		offset += 12 + length;
	}
	const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
	if (channels === 0) throw new Error(`unsupported colour type ${colorType}`);
	const raw = inflateSync(Buffer.concat(idat));
	const stride = width * channels;
	const out = new Uint8Array(width * height * 4);
	const previous = new Uint8Array(stride);
	const line = new Uint8Array(stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)]!;
		const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		for (let x = 0; x < stride; x++) {
			const a = x >= channels ? line[x - channels]! : 0;
			const b = previous[x]!;
			const c = x >= channels ? previous[x - channels]! : 0;
			let value = src[x]!;
			if (filter === 1) value += a;
			else if (filter === 2) value += b;
			else if (filter === 3) value += (a + b) >> 1;
			else if (filter === 4) {
				const p = a + b - c;
				const pa = Math.abs(p - a);
				const pb = Math.abs(p - b);
				const pc = Math.abs(p - c);
				value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			}
			line[x] = value & 0xff;
		}
		for (let x = 0; x < width; x++) {
			const o = (y * width + x) * 4;
			out[o] = line[x * channels]!;
			out[o + 1] = line[x * channels + 1]!;
			out[o + 2] = line[x * channels + 2]!;
			out[o + 3] = channels === 4 ? line[x * channels + 3]! : 255;
		}
		previous.set(line);
	}
	return { width, height, rgba: out };
}

/** `[r, g, b, a]` at (x, y). */
export function pixel(png: DecodedPng, x: number, y: number): number[] {
	const o = (y * png.width + x) * 4;
	return [...png.rgba.subarray(o, o + 4)];
}
