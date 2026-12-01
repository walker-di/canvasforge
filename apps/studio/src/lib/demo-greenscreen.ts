import { encodeRgbPng, type Rgb } from './png.js';

/**
 * A green-screen shot for the chroma key demo (CF-205), drawn and
 * PNG-encoded here at start-up like `demo-photo.ts`: a studio green
 * backdrop with uneven lighting, and a round robot mascot with
 * anti-aliased edges (4 × 4 supersampling) and a green spill fringe where
 * it meets the screen. Deterministic: the same bytes on every run.
 */

/** Pixel size of {@link demoGreenScreenPng}. */
export const DEMO_GREEN_SCREEN_WIDTH = 320;
export const DEMO_GREEN_SCREEN_HEIGHT = 320;

/** The screen colour the demo keys out. */
export const DEMO_GREEN_SCREEN_KEY = '#22b24c';

const SCREEN: Rgb = [0x22, 0xb2, 0x4c];

function mix(a: Rgb, b: Rgb, t: number): Rgb {
	return [0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * t) as Rgb;
}

/** Backdrop: the key green, a little brighter in the middle and darker at the corners (studio lights). */
function screen(x: number, y: number): Rgb {
	const d = Math.hypot(x / DEMO_GREEN_SCREEN_WIDTH - 0.5, y / DEMO_GREEN_SCREEN_HEIGHT - 0.45);
	const light = 1.08 - 0.3 * d;
	return SCREEN.map((value) => value * light) as Rgb;
}

/** Subject colour at (x, y), or `null` on the screen. */
function subject(x: number, y: number): Rgb | null {
	const cx = 160;
	// Antenna: a stalk and a red bulb.
	if (Math.hypot(x - cx, y - 46) <= 13) return [232, 72, 85];
	if (Math.abs(x - cx) <= 3 && y > 56 && y < 90) return [70, 78, 96];
	// Head: a rounded square.
	const hx = Math.max(0, Math.abs(x - cx) - 70);
	const hy = Math.max(0, Math.abs(y - 150) - 50);
	if (Math.hypot(hx, hy) <= 26) {
		// Eyes and a smile.
		if (Math.hypot(x - (cx - 36), y - 140) <= 15 || Math.hypot(x - (cx + 36), y - 140) <= 15) return [32, 36, 48];
		const smile = Math.hypot(x - cx, y - 160);
		if (smile >= 30 && smile <= 38 && y > 172) return [32, 36, 48];
		return mix([235, 238, 245], [176, 186, 204], (y - 74) / 152);
	}
	// Body: a trapezoid down to the bottom edge.
	if (y >= 230 && Math.abs(x - cx) <= 62 + (y - 230) * 0.45) return mix([74, 116, 222], [44, 70, 160], (y - 230) / 90);
	return null;
}

/** One output pixel: 16 sub-samples, and a green cast on subject pixels next to the screen (spill). */
function pixel(x: number, y: number): Rgb {
	let sum: Rgb = [0, 0, 0];
	let covered = 0;
	for (let sy = 0; sy < 4; sy++) {
		for (let sx = 0; sx < 4; sx++) {
			const px = x + (sx + 0.5) / 4;
			const py = y + (sy + 0.5) / 4;
			const colour = subject(px, py);
			if (colour) covered++;
			sum = mix(sum, colour ?? screen(px, py), 1 / (sy * 4 + sx + 1));
		}
	}
	if (covered > 0 && covered < 16) sum = mix(sum, SCREEN, 0.25);
	return sum.map((value) => Math.max(0, Math.min(255, Math.round(value)))) as Rgb;
}

/** The green-screen shot as PNG bytes (8-bit RGB, {@link DEMO_GREEN_SCREEN_WIDTH} × {@link DEMO_GREEN_SCREEN_HEIGHT}). */
export function demoGreenScreenPng(): Uint8Array {
	return encodeRgbPng(DEMO_GREEN_SCREEN_WIDTH, DEMO_GREEN_SCREEN_HEIGHT, pixel);
}
