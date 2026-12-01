import { describe, expect, it } from 'vitest';
import { sniffImage } from '../src/index.js';
import { PICTURE_PNG } from './fixtures.js';

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);

describe('sniffImage', () => {
	it('reads PNG, GIF, JPEG and WebP sizes from their headers', () => {
		expect(sniffImage(PICTURE_PNG)).toEqual({ mime: 'image/png', width: 32, height: 24 });
		expect(sniffImage(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 10, 0, 5, 0))).toEqual({ mime: 'image/gif', width: 10, height: 5 });
		// SOI, APP0 (length 4), SOF0 with height 0x0102 and width 0x0304.
		const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x01, 0x02, 0x03, 0x04, 3, 0, 0, 0);
		expect(sniffImage(jpeg)).toEqual({ mime: 'image/jpeg', width: 0x0304, height: 0x0102 });
		const riff = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
		// VP8X: canvas width-1 and height-1 as 24-bit little endian.
		expect(sniffImage(bytes(...riff, 0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0, 0, 0, 0, 99, 0, 0, 49, 0, 0))).toEqual({ mime: 'image/webp', width: 100, height: 50 });
	});

	it('returns null for anything else or a truncated header', () => {
		expect(sniffImage(bytes())).toBeNull();
		expect(sniffImage(bytes(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24))).toBeNull();
		expect(sniffImage(PICTURE_PNG.subarray(0, 12))).toBeNull();
		expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
	});
});
