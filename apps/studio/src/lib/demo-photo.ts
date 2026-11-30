/**
 * A small landscape picture for the crop demo (CF-203), drawn and PNG-encoded
 * here at start-up, so the demo ships no third-party image and no binary file.
 * Deterministic: the same bytes on every run.
 */

/** Pixel size of {@link demoPhotoPng}. */
export const DEMO_PHOTO_WIDTH = 480;
export const DEMO_PHOTO_HEIGHT = 300;

type Rgb = [number, number, number];

function mix(a: Rgb, b: Rgb, t: number): Rgb {
	return [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as Rgb;
}

/** Colour of pixel (x, y): sky gradient, sun, two mountain ranges, a lake with the sun's reflection. */
function pixel(x: number, y: number): Rgb {
	const W = DEMO_PHOTO_WIDTH;
	const H = DEMO_PHOTO_HEIGHT;
	const horizon = 0.68 * H;
	// Far range: a soft sine ridge; near range: two peaks.
	const far = horizon - 70 - 28 * Math.sin((x / W) * Math.PI * 3 + 0.6) - 12 * Math.sin((x / W) * Math.PI * 7);
	const near = horizon - Math.max(0, 95 - Math.abs(x - 0.28 * W) * 0.9, 70 - Math.abs(x - 0.8 * W) * 0.75);
	const sun = { x: 0.62 * W, y: horizon - 92, r: 34 };
	if (y >= horizon) {
		// Lake: darker sky colours, with a shimmering column under the sun.
		const depth = (y - horizon) / (H - horizon);
		let water = mix([52, 74, 128], [18, 28, 58], depth);
		const band = Math.abs(x - sun.x) < sun.r * (1 - depth * 0.5) && Math.floor(y / 4) % 2 === 0;
		if (band) water = mix(water, [253, 224, 140], 0.55 * (1 - depth));
		return water;
	}
	if (y >= near) return mix([46, 64, 52], [28, 40, 34], (y - near) / Math.max(1, horizon - near));
	if (y >= far) return mix([92, 98, 140], [70, 78, 120], (y - far) / Math.max(1, horizon - far));
	if (Math.hypot(x - sun.x, y - sun.y) <= sun.r) return [253, 230, 150];
	const t = y / horizon;
	return t < 0.6 ? mix([30, 58, 138], [190, 110, 150], t / 0.6) : mix([190, 110, 150], [250, 170, 90], (t - 0.6) / 0.4);
}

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

/** The demo picture as PNG bytes (8-bit RGB, {@link DEMO_PHOTO_WIDTH} × {@link DEMO_PHOTO_HEIGHT}). */
export function demoPhotoPng(): Uint8Array {
	const W = DEMO_PHOTO_WIDTH;
	const H = DEMO_PHOTO_HEIGHT;
	const raw = new Uint8Array(H * (1 + W * 3));
	for (let y = 0; y < H; y++) {
		const row = y * (1 + W * 3);
		raw[row] = 0; // filter: none
		for (let x = 0; x < W; x++) raw.set(pixel(x, y), row + 1 + x * 3);
	}
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, W);
	view.setUint32(4, H);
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
