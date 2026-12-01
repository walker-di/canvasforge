import { isAnimated } from '../animate.js';
import type { Filter } from '../types.js';

/**
 * Pure maths of the node filters (plan 2.2 `Filter`, CF-205), shared by the
 * Pixi renderer and the exporters so every target agrees on the numbers.
 */

/** A 4x5 colour matrix, row-major: rows r, g, b, a; columns r, g, b, a, offset (offsets in `0..1` units). */
export type ColorMatrix = number[];

/** The colour matrix that changes nothing. */
export const IDENTITY_COLOR_MATRIX: readonly number[] = Object.freeze([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);

/**
 * `a * b` as affine colour transforms: the result applies `b` first, then `a`.
 * The arithmetic (and its order) is exactly PixiJS's `ColorMatrixFilter._multiply`,
 * so a matrix composed here equals one composed by Pixi bit for bit.
 */
export function multiplyColorMatrix(a: readonly number[], b: readonly number[]): ColorMatrix {
	const out = new Array<number>(20);
	const at = (m: readonly number[], i: number): number => m[i] as number;
	for (let row = 0; row < 4; row++) {
		const r = row * 5;
		for (let col = 0; col < 4; col++) {
			out[r + col] = at(a, r) * at(b, col) + at(a, r + 1) * at(b, 5 + col) + at(a, r + 2) * at(b, 10 + col) + at(a, r + 3) * at(b, 15 + col);
		}
		out[r + 4] = at(a, r) * at(b, 4) + at(a, r + 1) * at(b, 9) + at(a, r + 2) * at(b, 14) + at(a, r + 3) * at(b, 19) + at(a, r + 4);
	}
	return out;
}

/** Brightness: multiplies r, g, b by `b` (neutral 1). */
function brightnessMatrix(b: number): ColorMatrix {
	return [b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, 1, 0];
}

/** Contrast: scales around 0.5 by `1 + amount` (neutral 0). */
function contrastMatrix(amount: number): ColorMatrix {
	const v = amount + 1;
	const o = -0.5 * (v - 1);
	return [v, 0, 0, 0, o, 0, v, 0, 0, o, 0, 0, v, 0, o, 0, 0, 0, 1, 0];
}

/** Saturation: scales the distance from the mean grey by `1 + amount` (neutral 0). */
function saturationMatrix(amount: number): ColorMatrix {
	const x = (amount * 2) / 3 + 1;
	const y = (x - 1) * -0.5;
	return [x, y, y, 0, 0, y, x, y, 0, 0, y, y, x, 0, 0, 0, 0, 0, 1, 0];
}

/** Hue: rotation by `degrees` around the grey axis (neutral 0). */
function hueMatrix(degrees: number): ColorMatrix {
	const rotation = (degrees / 180) * Math.PI;
	const cosR = Math.cos(rotation);
	const sinR = Math.sin(rotation);
	const w = 1 / 3;
	const sqrW = Math.sqrt(w);
	const a00 = cosR + (1 - cosR) * w;
	const a01 = w * (1 - cosR) - sqrW * sinR;
	const a02 = w * (1 - cosR) + sqrW * sinR;
	const a10 = w * (1 - cosR) + sqrW * sinR;
	const a11 = cosR + w * (1 - cosR);
	const a12 = w * (1 - cosR) - sqrW * sinR;
	const a20 = w * (1 - cosR) - sqrW * sinR;
	const a21 = w * (1 - cosR) + sqrW * sinR;
	const a22 = cosR + w * (1 - cosR);
	return [a00, a01, a02, 0, 0, a10, a11, a12, 0, 0, a20, a21, a22, 0, 0, 0, 0, 0, 1, 0];
}

/** The fields of a `color` filter. */
export interface ColorAdjustments {
	brightness?: number | undefined;
	contrast?: number | undefined;
	saturation?: number | undefined;
	hue?: number | undefined;
}

/**
 * The ONE colour matrix of a `color` filter: `B * C * S * H`, so a pixel is
 * adjusted in the order hue, saturation, contrast, brightness, without
 * clamping between the steps. Missing fields are neutral (brightness 1, the
 * others 0). See `Filter` for each field's meaning and range.
 */
export function colorAdjustmentMatrix(adjust: ColorAdjustments): ColorMatrix {
	let m: ColorMatrix = [...IDENTITY_COLOR_MATRIX];
	if (adjust.brightness !== undefined) m = multiplyColorMatrix(m, brightnessMatrix(adjust.brightness));
	if (adjust.contrast !== undefined) m = multiplyColorMatrix(m, contrastMatrix(adjust.contrast));
	if (adjust.saturation !== undefined) m = multiplyColorMatrix(m, saturationMatrix(adjust.saturation));
	if (adjust.hue !== undefined) m = multiplyColorMatrix(m, hueMatrix(adjust.hue));
	return m;
}

/** Whether `matrix` is the identity within `epsilon` per entry (default 1e-9). */
export function isIdentityColorMatrix(matrix: readonly number[], epsilon = 1e-9): boolean {
	return matrix.length === 20 && matrix.every((value, index) => Math.abs(value - (IDENTITY_COLOR_MATRIX[index] as number)) <= epsilon);
}

/**
 * Apply a colour matrix to one straight (unpremultiplied) RGBA colour with
 * components in `0..1`; the result is clamped to `0..1` (as a framebuffer would).
 */
export function applyColorMatrix(matrix: readonly number[], rgba: readonly [number, number, number, number]): [number, number, number, number] {
	const [r, g, b, a] = rgba;
	const out: number[] = [];
	for (let row = 0; row < 4; row++) {
		const i = row * 5;
		const value = (matrix[i] as number) * r + (matrix[i + 1] as number) * g + (matrix[i + 2] as number) * b + (matrix[i + 3] as number) * a + (matrix[i + 4] as number);
		out.push(Math.min(1, Math.max(0, value)));
	}
	return out as [number, number, number, number];
}

// ---------------------------------------------------------------- chroma key

/** BT.709 luma weights of r, g, b. */
export const LUMA_709: readonly [number, number, number] = Object.freeze([0.2126, 0.7152, 0.0722]) as readonly [number, number, number];
const KR = LUMA_709[0];
const KB = LUMA_709[2];
/** BT.709 full-range Cb weights of r, g, b: `Cb = (B - Y) / (2 * (1 - Kb))`. */
export const CHROMA_CB_709: readonly [number, number, number] = Object.freeze([-KR / (2 * (1 - KB)), -LUMA_709[1] / (2 * (1 - KB)), 0.5]) as readonly [
	number,
	number,
	number
];
/** BT.709 full-range Cr weights of r, g, b: `Cr = (R - Y) / (2 * (1 - Kr))`. */
export const CHROMA_CR_709: readonly [number, number, number] = Object.freeze([0.5, -LUMA_709[1] / (2 * (1 - KR)), -KB / (2 * (1 - KR))]) as readonly [
	number,
	number,
	number
];

/** The fields of a `chroma_key` filter, with the key colour as straight `0..1` r, g, b. */
export interface ChromaKeyParams {
	key: readonly [number, number, number];
	similarity: number;
	smoothness: number;
	spill: number;
}

function dot3(a: readonly number[], b: readonly number[]): number {
	return (a[0] as number) * (b[0] as number) + (a[1] as number) * (b[1] as number) + (a[2] as number) * (b[2] as number);
}

/**
 * `smoothstep(edge, edge + width, x)`, or a hard step (`x < edge ? 0 : 1`)
 * when `width` is 0. The chroma-key shaders use the same function.
 */
export function chromaRamp(edge: number, width: number, x: number): number {
	if (!(width > 0)) return x < edge ? 0 : 1;
	const t = Math.min(1, Math.max(0, (x - edge) / width));
	return t * t * (3 - 2 * t);
}

/** Distance in the BT.709 CbCr plane between two straight `0..1` colours (0 .. about 1.19). */
export function chromaDistance(rgb: readonly number[], key: readonly number[]): number {
	const cb = dot3(rgb, CHROMA_CB_709) - dot3(key, CHROMA_CB_709);
	const cr = dot3(rgb, CHROMA_CR_709) - dot3(key, CHROMA_CR_709);
	return Math.sqrt(cb * cb + cr * cr);
}

/**
 * Reference maths of the `chroma_key` filter for one pixel (the GLSL and WGSL
 * shaders of renderer-pixi compute exactly this, in 32-bit floats). Input and
 * output are straight (unpremultiplied) RGBA in `0..1`; the shaders
 * unpremultiply the texture sample first and premultiply the result.
 *
 * 1. `d` = distance between the pixel and the key colour in the BT.709 CbCr
 *    plane (luma is left out: a slightly darker or brighter screen still
 *    keys, a much darker one has less chroma and needs a higher similarity).
 *    So the key must be a chromatic colour: an achromatic key (white, black
 *    or any grey has Cb = Cr = 0) cannot tell white from black, and keys every
 *    neutral pixel at once (a white key removes black text on a white card
 *    too). That needs a luma key, which the schema does not have yet; the
 *    schema accepts such keys (like OBS's chroma key, it is the maths).
 * 2. `keep = smoothstep(similarity, similarity + smoothness, d)` (a hard step
 *    `d < similarity ? 0 : 1` when smoothness is 0); alpha becomes `a * keep`.
 * 3. Spill: when `spill > 0`, the colour is pulled towards its own BT.709 luma
 *    by `1 - smoothstep(similarity, similarity + spill, d)`, so key-coloured
 *    fringes lose their tint and colours farther than `similarity + spill`
 *    from the key are untouched.
 *
 * Similarity 0, smoothness 0 and spill 0 together change nothing.
 */
export function chromaKeyPixel(rgba: readonly [number, number, number, number], params: ChromaKeyParams): [number, number, number, number] {
	const [r, g, b, a] = rgba;
	if (!(a > 0)) return [0, 0, 0, 0];
	const rgb = [r, g, b];
	const d = chromaDistance(rgb, params.key);
	const keep = chromaRamp(params.similarity, params.smoothness, d);
	const desaturate = params.spill > 0 ? 1 - chromaRamp(params.similarity, params.spill, d) : 0;
	const luma = dot3(rgb, LUMA_709);
	return [r + (luma - r) * desaturate, g + (luma - g) * desaturate, b + (luma - b) * desaturate, a * keep];
}

// ---------------------------------------------------------------- neutral filters

/** Straight alpha (`0..1`) of a `#rrggbb` / `#rrggbbaa` colour (1 without an alpha byte). */
function colorAlpha(color: string): number {
	return color.length === 9 ? parseInt(color.slice(7, 9), 16) / 255 : 1;
}

/**
 * Whether a filter can never change a pixel, so renderers skip it (a filter
 * pass is not free, and rasterising a node into a filter texture can move its
 * anti-aliased edges): a blur whose strength is 0 at every keyframe, a colour
 * filter whose fields are all neutral (brightness 1, the others 0, missing
 * counts as neutral), an identity colour matrix, a drop shadow with zero
 * opacity (`alpha` or the colour's alpha), and a chroma key with similarity,
 * smoothness and spill all 0.
 */
export function isNeutralFilter(filter: Filter): boolean {
	switch (filter.type) {
		case 'blur':
			return isAnimated(filter.strength) ? filter.strength.keyframes.every((frame) => frame.value === 0) : filter.strength === 0;
		case 'color':
			return (
				(filter.brightness ?? 1) === 1 && (filter.contrast ?? 0) === 0 && (filter.saturation ?? 0) === 0 && (filter.hue ?? 0) % 360 === 0
			);
		case 'color_matrix':
			return isIdentityColorMatrix(filter.matrix, 0);
		case 'drop_shadow':
			return filter.alpha === 0 || colorAlpha(filter.color) === 0;
		case 'chroma_key':
			return filter.similarity === 0 && filter.smoothness === 0 && filter.spill === 0;
	}
}
