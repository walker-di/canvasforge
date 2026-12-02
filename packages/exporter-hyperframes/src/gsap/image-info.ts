// Copied from @canvasforge/exporter-svg src/image-info.ts (same licence): this package depends on core only.
/**
 * Raster image type and pixel size from the file header, without decoding
 * (no DOM, no canvas): PNG, JPEG, GIF and WebP, the formats an SVG `<image>`
 * keeps after sanitising (`data:image/(png|jpeg|gif|webp);base64`).
 */

/** What {@link sniffImage} read from a header. */
export interface ImageInfo {
	mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
	width: number;
	height: number;
}

function u16be(bytes: Uint8Array, offset: number): number {
	return ((bytes[offset] as number) << 8) | (bytes[offset + 1] as number);
}

function u16le(bytes: Uint8Array, offset: number): number {
	return (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8);
}

function u24le(bytes: Uint8Array, offset: number): number {
	return u16le(bytes, offset) | ((bytes[offset + 2] as number) << 16);
}

function u32be(bytes: Uint8Array, offset: number): number {
	return ((bytes[offset] as number) * 0x1000000 + (u16be(bytes, offset + 1) << 8) + (bytes[offset + 3] as number)) >>> 0;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
	let out = '';
	for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i] ?? 0);
	return out;
}

function sized(mime: ImageInfo['mime'], width: number, height: number): ImageInfo | null {
	return width > 0 && height > 0 ? { mime, width, height } : null;
}

function jpegSize(bytes: Uint8Array): ImageInfo | null {
	let offset = 2;
	while (offset + 9 < bytes.length) {
		if (bytes[offset] !== 0xff) return null;
		const marker = bytes[offset + 1] as number;
		if (marker === 0xff) {
			offset++;
			continue;
		}
		// Standalone markers carry no length.
		if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			offset += 2;
			continue;
		}
		const length = u16be(bytes, offset + 2);
		// Start of frame (baseline, progressive, lossless...), but not DHT (c4), JPG (c8) or DAC (cc).
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
			return sized('image/jpeg', u16be(bytes, offset + 7), u16be(bytes, offset + 5));
		}
		if (length < 2) return null;
		offset += 2 + length;
	}
	return null;
}

function webpSize(bytes: Uint8Array): ImageInfo | null {
	const chunk = ascii(bytes, 12, 4);
	if (chunk === 'VP8X' && bytes.length >= 30) return sized('image/webp', u24le(bytes, 24) + 1, u24le(bytes, 27) + 1);
	if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
		const b1 = bytes[21] as number;
		const b2 = bytes[22] as number;
		const b3 = bytes[23] as number;
		const b4 = bytes[24] as number;
		return sized('image/webp', 1 + (((b2 & 0x3f) << 8) | b1), 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6)));
	}
	if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
		return sized('image/webp', u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff);
	}
	return null;
}

/** Type and size of a PNG, JPEG, GIF or WebP file, or `null` for anything else (or a truncated header). */
export function sniffImage(bytes: Uint8Array): ImageInfo | null {
	if (bytes.length >= 24 && bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG' && ascii(bytes, 12, 4) === 'IHDR') {
		return sized('image/png', u32be(bytes, 16), u32be(bytes, 20));
	}
	if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return jpegSize(bytes);
	if (bytes.length >= 10 && (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a')) {
		return sized('image/gif', u16le(bytes, 6), u16le(bytes, 8));
	}
	if (bytes.length >= 16 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return webpSize(bytes);
	return null;
}
