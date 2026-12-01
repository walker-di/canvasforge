/**
 * Minimal PNG encoder for the demo pictures (8-bit RGB, stored deflate
 * blocks): enough to ship generated images with no binary file and no
 * dependency. Deterministic: the same pixels give the same bytes.
 */

export type Rgb = [number, number, number];

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

/** zlib stream of `raw` in stored (uncompressed) deflate blocks. */
function zlibStored(raw: Uint8Array): Uint8Array {
	const blocks = Math.max(1, Math.ceil(raw.length / 0xffff));
	const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
	out[0] = 0x78;
	out[1] = 0x01;
	let at = 2;
	for (let i = 0; i < blocks; i++) {
		const start = i * 0xffff;
		const length = Math.min(0xffff, raw.length - start);
		out[at++] = i === blocks - 1 ? 1 : 0;
		out[at++] = length & 0xff;
		out[at++] = length >>> 8;
		out[at++] = ~length & 0xff;
		out[at++] = (~length >>> 8) & 0xff;
		out.set(raw.subarray(start, start + length), at);
		at += length;
	}
	let a = 1;
	let b = 0;
	for (const byte of raw) {
		a = (a + byte) % 65521;
		b = (b + a) % 65521;
	}
	new DataView(out.buffer).setUint32(at, ((b << 16) | a) >>> 0);
	return out;
}

/** PNG bytes of a `width` × `height` 8-bit RGB picture whose pixel (x, y) is `pixel(x, y)`. */
export function encodeRgbPng(width: number, height: number, pixel: (x: number, y: number) => Rgb): Uint8Array {
	const raw = new Uint8Array(height * (1 + width * 3));
	for (let y = 0; y < height; y++) {
		const row = y * (1 + width * 3);
		raw[row] = 0; // filter: none
		for (let x = 0; x < width; x++) raw.set(pixel(x, y), row + 1 + x * 3);
	}
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	header.set([8, 2, 0, 0, 0], 8); // 8-bit, RGB, deflate, no filter method, no interlace
	const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlibStored(raw)), chunk('IEND', new Uint8Array())];
	const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		png.set(part, at);
		at += part.length;
	}
	return png;
}
