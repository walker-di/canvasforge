import { encodeRgbPng, type Rgb } from './png.js';

/**
 * A small landscape picture for the crop demo (CF-203), drawn and PNG-encoded
 * here at start-up, so the demo ships no third-party image and no binary file.
 * Deterministic: the same bytes on every run.
 */

/** Pixel size of {@link demoPhotoPng}. */
export const DEMO_PHOTO_WIDTH = 480;
export const DEMO_PHOTO_HEIGHT = 300;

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

/** The demo picture as PNG bytes (8-bit RGB, {@link DEMO_PHOTO_WIDTH} × {@link DEMO_PHOTO_HEIGHT}). */
export function demoPhotoPng(): Uint8Array {
	return encodeRgbPng(DEMO_PHOTO_WIDTH, DEMO_PHOTO_HEIGHT, pixel);
}
