import { describe, expect, it } from 'vitest';
import { GUIDE_STROKE, OVERLAY_HALO, OVERLAY_STROKE } from '../src/index.js';

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
	const channel = (offset: number): number => {
		const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (hi + 0.05) / (lo + 0.05);
}

/** Contrast of the two-colour overlay stroke (halo + stroke) against a scene colour: the better of the two. */
function overlayContrast(background: string, stroke = OVERLAY_STROKE): number {
	return Math.max(contrast(stroke, background), contrast(OVERLAY_HALO, background));
}

const hex = (r: number, g: number, b: number): string => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

describe('overlay colours', () => {
	it.each([
		['light scene (demo Shapes)', '#f4f1ea'],
		['dark scene (demo Timeline)', '#0d3b3a'],
		['saturated blue band (demo cover)', '#3446c7'],
		['white', '#ffffff'],
		['black', '#000000'],
		['mid grey', '#a0a0a0']
	])('reach 3:1 on a %s', (_name, background) => {
		expect(overlayContrast(background)).toBeGreaterThanOrEqual(3);
	});

	it('reach 3:1 against every colour of a 52-step-per-channel sweep', () => {
		let worst = Infinity;
		for (let r = 0; r <= 255; r += 5) for (let g = 0; g <= 255; g += 5) for (let b = 0; b <= 255; b += 5) worst = Math.min(worst, overlayContrast(hex(r, g, b)));
		expect(worst).toBeGreaterThanOrEqual(3);
	});

	it('the stroke reads on its own halo', () => {
		expect(contrast(OVERLAY_STROKE, OVERLAY_HALO)).toBeGreaterThanOrEqual(4.5);
	});
});

describe('smart-guide colour (CF-202)', () => {
	it('differs from the selection stroke', () => {
		expect(GUIDE_STROKE.toLowerCase()).not.toBe(OVERLAY_STROKE.toLowerCase());
		// Not just another shade of it: the hue differs (magenta vs blue), so red dominates blue.
		expect(parseInt(GUIDE_STROKE.slice(1, 3), 16)).toBeGreaterThan(parseInt(GUIDE_STROKE.slice(5, 7), 16));
	});

	it.each([
		['light scene', '#f4f1ea'],
		['dark scene', '#0d3b3a'],
		['white', '#ffffff'],
		['black', '#000000'],
		['mid grey', '#a0a0a0'],
		['magenta', '#c0006f']
	])('reaches 3:1 over its halo on a %s', (_name, background) => {
		expect(overlayContrast(background, GUIDE_STROKE)).toBeGreaterThanOrEqual(3);
	});

	it('reaches 3:1 over its halo against every colour of a 52-step-per-channel sweep', () => {
		let worst = Infinity;
		for (let r = 0; r <= 255; r += 5) for (let g = 0; g <= 255; g += 5) for (let b = 0; b <= 255; b += 5) worst = Math.min(worst, overlayContrast(hex(r, g, b), GUIDE_STROKE));
		expect(worst).toBeGreaterThanOrEqual(3);
	});

	it('reads on its own halo', () => {
		expect(contrast(GUIDE_STROKE, OVERLAY_HALO)).toBeGreaterThanOrEqual(4.5);
	});
});
