/**
 * CF-301 / CF-302 fixtures shared by the WebGL and WebGPU transition tests:
 * two scenes of four solid quadrants each (no text, so nothing depends on
 * font rasterisation), and a comparison of rendered pixels with core
 * `transitionPixel` + `mixTransitionPixel` (2D kinds) or `transition3dPixel` +
 * `mixTransition3dPixel` (3D kinds).
 */
import {
	isTransition3d,
	mixTransition3dPixel,
	mixTransitionPixel,
	transition3dGeometry,
	transition3dPixel,
	resolveFrame,
	transitionPixel,
	transitionUniforms,
	type CFDocument,
	type PremultipliedRgba,
	type Transition,
	type Transition2d,
	type Transition3d,
	type TransitionFrameReader
} from '@canvasforge/core';
import type { PixelData, Renderer } from '../src/index.js';
import { doc, px, rect, scene } from './helpers.js';
import type { Scene } from '@canvasforge/core';

export const WIDTH = 64;
export const HEIGHT = 48;

type Rgb = [number, number, number];
const A_COLORS: Rgb[] = [
	[255, 0, 0],
	[0, 255, 0],
	[0, 0, 255],
	[255, 255, 255]
];
const B_COLORS: Rgb[] = [
	[255, 255, 0],
	[255, 0, 255],
	[0, 255, 255],
	[64, 64, 64]
];
const hex = ([r, g, b]: Rgb): string => `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`;

function quadrants(id: string, colors: Rgb[], extra: Partial<Scene> = {}): Scene {
	const w = WIDTH / 2;
	const h = HEIGHT / 2;
	return scene(
		id,
		colors.map((color, index) =>
			rect(`${id}-${index}`, { width: w, height: h, fill: hex(color), transform: { x: (index % 2) * w, y: Math.floor(index / 2) * h, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } })
		),
		extra
	);
}

/** Scene a (1000 ms) then scene b with `transition` (200 ms, so 800 ms is progress 0 and 900 ms is the middle). */
export function transitionDocument(transition: Transition): CFDocument {
	return doc([quadrants('a', A_COLORS), quadrants('b', B_COLORS, { transitionIn: transition })], { width: WIDTH, height: HEIGHT });
}

/** Every 2D transition, linear where the kind has an easing, so 900 ms is exactly progress 0.5. */
export function allTransitions(): Transition2d[] {
	const list: Transition2d[] = [
		{ kind: 'crossfade', durationMs: 200, easing: 'linear' },
		{ kind: 'fade_color', color: '#20a040', durationMs: 200 },
		{ kind: 'zoom', durationMs: 200, easing: 'linear' },
		{ kind: 'iris', durationMs: 200, easing: 'linear' },
		{ kind: 'glitch', durationMs: 200 }
	];
	for (const direction of ['left', 'right', 'up', 'down', 'diagonal'] as const) {
		list.push({ kind: 'slide', direction, durationMs: 200, easing: 'linear' });
		list.push({ kind: 'wipe', direction, durationMs: 200, easing: 'linear' });
	}
	return list;
}

/** The 3D kinds, linear, so 850, 900 and 950 ms are progress 0.25, 0.5 and 0.75. */
export function allTransitions3d(): Transition3d[] {
	return (['cube3d', 'flip3d', 'door3d'] as const).map((kind) => ({ kind, durationMs: 200, easing: 'linear' }));
}

export function label(transition: Transition): string {
	return 'direction' in transition ? `${transition.kind} ${transition.direction}` : transition.kind;
}

function reader(colors: Rgb[], dx: number, dy: number): TransitionFrameReader {
	return (u, v) => {
		const x = u + dx;
		const y = v + dy;
		if (x < 0 || x >= 1 || y < 0 || y >= 1) return [0, 0, 0, 0];
		const color = colors[(y < 0.5 ? 0 : 2) + (x < 0.5 ? 0 : 1)] as Rgb;
		return [color[0] / 255, color[1] / 255, color[2] / 255, 1];
	};
}

/**
 * Expected straight RGBA 0..255 of device pixel `(x, y)` at document time
 * `ms`, or `undefined` where a 1.5 device px shift of the frames would change
 * it (pattern and frame edges, where bilinear sampling legitimately blends).
 * For the 3D kinds, a pixel is also skipped where a shift of the pixel itself
 * by `edgePx` device px would change it (face edges, where rasterisation and
 * multisampling legitimately differ from the exact geometry).
 */
export function expectedPixel(document: CFDocument, ms: number, data: PixelData, x: number, y: number, edgePx = 1.5): number[] | undefined {
	const frame = resolveFrame(document, ms);
	const u = (x + 0.5) / data.width;
	const v = (y + 0.5) / data.height;
	const evaluate = (dx: number, dy: number, du = 0, dv = 0): PremultipliedRgba => {
		const a = reader(A_COLORS, dx, dy);
		const b = reader(B_COLORS, dx, dy);
		if (!frame.transition) return (frame.sceneIndex === 0 ? a : b)(u, v);
		if (isTransition3d(frame.transition.transition)) {
			const geometry = transition3dGeometry(frame.transition.transition.kind, frame.transition.progress, WIDTH, HEIGHT);
			return mixTransition3dPixel(transition3dPixel(geometry, u + du, v + dv), a, b);
		}
		const transition = frame.transition.transition as Transition2d;
		const uniforms = transitionUniforms(transition, frame.transition.progress, WIDTH, HEIGHT);
		return mixTransitionPixel(transitionPixel(uniforms, u, v), a, b, uniforms.color);
	};
	const centre = evaluate(0, 0);
	const sx = 1.5 / data.width;
	const sy = 1.5 / data.height;
	for (const [dx, dy] of [
		[sx, 0],
		[-sx, 0],
		[0, sy],
		[0, -sy]
	] as const) {
		const shifted = evaluate(dx, dy);
		if (shifted.some((value, index) => Math.abs(value - (centre[index] as number)) > 1 / 255)) return undefined;
	}
	if (frame.transition && isTransition3d(frame.transition.transition)) {
		const eu = edgePx / data.width;
		const ev = edgePx / data.height;
		for (const [du, dv] of [
			[eu, 0],
			[-eu, 0],
			[0, ev],
			[0, -ev],
			[eu, ev],
			[-eu, -ev],
			[eu, -ev],
			[-eu, ev]
		] as const) {
			const shifted = evaluate(0, 0, du, dv);
			if (shifted.some((value, index) => Math.abs(value - (centre[index] as number)) > 1 / 255)) return undefined;
		}
	}
	const alpha = centre[3];
	if (alpha <= 0) return [0, 0, 0, 0];
	return [centre[0] / alpha, centre[1] / alpha, centre[2] / alpha, alpha].map((value) => value * 255);
}

/**
 * Compare every stable pixel of `data` with the core reference. Returns the
 * first few mismatches (empty when all match within `tolerance`) and how
 * many pixels were compared.
 */
export function compareWithReference(document: CFDocument, ms: number, data: PixelData, tolerance = 3): { bad: string[]; compared: number } {
	const bad: string[] = [];
	let compared = 0;
	for (let y = 0; y < data.height; y++) {
		for (let x = 0; x < data.width; x++) {
			const want = expectedPixel(document, ms, data, x, y);
			if (!want) continue;
			compared++;
			const got = px(data, x, y);
			// Colour of a fully transparent pixel is meaningless.
			const channels = (want[3] as number) < 1 ? [3] : [0, 1, 2, 3];
			if (channels.some((c) => Math.abs((got[c] as number) - (want[c] as number)) > tolerance)) {
				if (bad.length < 5) bad.push(`(${x},${y}) got ${got.join(',')} want ${want.map(Math.round).join(',')}`);
				else bad.push('');
			}
		}
	}
	return { bad, compared };
}

/** FNV-1a hash of the pixels, for determinism checks. */
export function hashPixels(data: PixelData): string {
	let hash = 0x811c9dc5;
	for (const value of data.pixels) hash = Math.imul(hash ^ value, 0x01000193) >>> 0;
	return `${data.width}x${data.height}:${hash.toString(16)}`;
}

/** Pixels of `renderer.extract({ scale })` (straight RGBA, decoded from the PNG). */
export async function extractPixels(renderer: Renderer, scale: number): Promise<PixelData> {
	const blob = await renderer.extract({ scale });
	const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
	try {
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const context = canvas.getContext('2d');
		if (!context) throw new Error('no 2D context');
		context.drawImage(bitmap, 0, 0);
		const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
		return { width: image.width, height: image.height, pixels: image.data };
	} finally {
		bitmap.close();
	}
}
