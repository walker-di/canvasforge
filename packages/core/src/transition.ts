/**
 * Reference maths of the 2D scene transitions (CF-301, plan 2.3).
 *
 * Every renderer (the Pixi `TransitionQuad` in GLSL and WGSL, and future
 * exporters) computes exactly this; the renderer tests compare its pixels
 * with these functions. The model works on two frames that are already drawn:
 *
 * - **A**: the outgoing scene at its local time, with its own camera;
 * - **B**: the incoming scene at local time 0, with its own camera.
 *
 * Both frames, the fade colour and the result are **premultiplied** RGBA in
 * `0..1`, so transparent scene backgrounds blend correctly. Coordinates are
 * output UVs: `u` from the left edge, `v` from the top edge, `0..1` over the
 * frame. For one output pixel, {@link transitionPixel} says where A and B are
 * sampled and how they are weighted, and {@link mixTransitionPixel} turns that
 * into a colour:
 *
 * ```
 * out = wa * A(ax, ay) + wb * B(bx, by) + wc * colour
 * ```
 *
 * A sample outside `[0, 1)` on either axis is transparent, except for glitch
 * samples, which wrap horizontally. A glitch sample also has an RGB split: red
 * is read `split` to the right, blue `split` to the left, green and the
 * position itself in between, and the alpha is the largest of the three
 * channel samples' alphas (so the colour stays a valid premultiplied colour).
 *
 * Lengths that must look the same at every render resolution and export scale
 * (soft edges, RGB split, glitch slice height) are in **output px**: the
 * renderer's CSS px (`width` x `height`), never device px. A 2x export
 * therefore shows the same edge at twice the device px.
 *
 * Progress is the eased progress of `resolveFrame` (see
 * {@link transitionEasing} for each kind's default). For every kind, progress
 * 0 gives A exactly (`wa = 1`, A sampled at the pixel itself) and progress 1
 * gives B exactly.
 */
import type { Easing, Transition } from './types.js';
import { mulberry32 } from './random.js';
import { parseHexColor } from './scene/color.js';

/** The kinds drawn by the 2D transition shader, in the order of their {@link TransitionUniforms.kindCode}. */
export const TRANSITION_2D_KINDS = ['crossfade', 'fade_color', 'slide', 'wipe', 'zoom', 'iris', 'glitch'] as const;
export type Transition2dKind = (typeof TRANSITION_2D_KINDS)[number];
/** A transition the 2D shader draws. */
export type Transition2d = Exclude<Transition, { kind: 'cut' }> & { kind: Transition2dKind };

/** Directions of slide and wipe, in the order of their {@link TransitionUniforms.directionCode}. */
export const TRANSITION_DIRECTION_CODES = ['left', 'right', 'up', 'down', 'diagonal'] as const;

/** Width of the soft edge of `wipe` and `iris`, in output px. */
export const TRANSITION_SOFT_EDGE_PX = 3;
/** Scale `zoom` takes A to at the end, and B starts from. */
export const ZOOM_TRANSITION_SCALE = 1.5;
/** Seed of the glitch pattern. Fixed, so every render of a frame is identical. */
export const GLITCH_SEED = 0x2f6b1d3a;
/** The glitch pattern changes this many times over a transition (quantised progress). */
export const GLITCH_STEPS = 12;
/** Height of one glitch slice, in output px. */
export const GLITCH_SLICE_PX = 12;
/** Largest horizontal slice displacement, as a fraction of the frame width, at full intensity. */
export const GLITCH_MAX_SHIFT = 0.12;
/** Share of slices displaced at full intensity. */
export const GLITCH_SLICE_CHANCE = 0.6;
/** RGB split (red right, blue left) at full intensity, in output px. */
export const GLITCH_SPLIT_PX = 6;
/** How far before or after the middle (progress 0.5) a slice may switch from A to B, at full intensity. */
export const GLITCH_SWITCH_SPREAD = 0.15;

const DEFAULT_EASING: Readonly<Record<Exclude<Transition['kind'], 'cut'>, Easing>> = Object.freeze({
	crossfade: 'linear',
	fade_color: 'linear',
	glitch: 'linear',
	slide: 'ease_in_out',
	wipe: 'ease_in_out',
	zoom: 'ease_in_out',
	iris: 'ease_in_out',
	cube3d: 'ease_in_out',
	flip3d: 'ease_in_out',
	door3d: 'ease_in_out'
});

/**
 * Easing applied to a transition's progress: its own `easing`, else the
 * kind's default. Defaults: `linear` for `crossfade`, `fade_color` (which has
 * no `easing` field), and `glitch` (its pattern is already stepped);
 * `ease_in_out` for the kinds that move something (`slide`, `wipe`, `zoom`,
 * `iris`) and the 3D kinds.
 */
export function transitionEasing(transition: Exclude<Transition, { kind: 'cut' }>): Easing {
	return ('easing' in transition ? transition.easing : undefined) ?? DEFAULT_EASING[transition.kind];
}

/** Whether the 2D transition shader draws `kind` (the 3D kinds are drawn as a mesh, see `transition3d.ts`). */
export function isTransition2d(transition: Transition): transition is Transition2d {
	return (TRANSITION_2D_KINDS as readonly string[]).includes(transition.kind);
}

/**
 * Per-frame values of a transition (the shader's uniforms). Build them with
 * {@link transitionUniforms}; every field is a plain number so the renderer
 * uploads them as they are.
 */
export interface TransitionUniforms {
	kind: Transition2dKind;
	/** Index of `kind` in {@link TRANSITION_2D_KINDS}. */
	kindCode: number;
	/** Index of the direction in {@link TRANSITION_DIRECTION_CODES} (slide, wipe), else 0. */
	directionCode: number;
	/** Eased progress `0..1`. */
	progress: number;
	/** Output size in output px (the renderer's CSS px). */
	widthPx: number;
	heightPx: number;
	/** Soft edge width in output px (wipe, iris). */
	softnessPx: number;
	/** Premultiplied fade colour `0..1` (fade_color), else transparent. */
	color: [number, number, number, number];
	/** Quantised glitch step `0..GLITCH_STEPS` (glitch), else 0. */
	glitchStep: number;
	/** Glitch intensity `0..1`, a triangle over the quantised progress: 0 at both ends, 1 in the middle. */
	glitchIntensity: number;
}

/** Last fade colour parsed by {@link transitionUniforms}, so a playing fade_color parses its colour once. */
let fadeColorText: string | undefined;
let fadeColorRgb = 0;
let fadeColorAlpha = 1;

/**
 * The per-frame values of `transition` at eased `progress` for an output of
 * `widthPx` x `heightPx` output px. Writes into `out` when given and returns
 * it; with `out` nothing is allocated per frame (a fade colour is parsed
 * only when it differs from the last one).
 *
 * `cube3d`, `flip3d` and `door3d` get the values of a `crossfade` at the
 * same progress: renderers draw them with `transition3dGeometry`
 * (`transition3d.ts`) and use these values only where they cannot draw the
 * mesh (the Pixi renderer's WebGL 1 fallback crossfades).
 */
export function transitionUniforms(
	transition: Exclude<Transition, { kind: 'cut' }>,
	progress: number,
	widthPx: number,
	heightPx: number,
	out?: TransitionUniforms
): TransitionUniforms {
	const p = progress <= 0 ? 0 : progress >= 1 ? 1 : progress;
	const target = out ?? {
		kind: 'crossfade',
		kindCode: 0,
		directionCode: 0,
		progress: 0,
		widthPx: 1,
		heightPx: 1,
		softnessPx: 0,
		color: [0, 0, 0, 0],
		glitchStep: 0,
		glitchIntensity: 0
	};
	// The 3D kinds (drawn as a mesh, see transition3d.ts) get a crossfade's values for fallbacks.
	const kindCode = TRANSITION_2D_KINDS.indexOf(transition.kind as Transition2dKind);
	target.kind = kindCode < 0 ? 'crossfade' : (transition.kind as Transition2dKind);
	target.kindCode = kindCode < 0 ? 0 : kindCode;
	target.directionCode = 'direction' in transition ? TRANSITION_DIRECTION_CODES.indexOf(transition.direction) : 0;
	target.progress = p;
	target.widthPx = Math.max(1, widthPx);
	target.heightPx = Math.max(1, heightPx);
	target.softnessPx = transition.kind === 'wipe' || transition.kind === 'iris' ? TRANSITION_SOFT_EDGE_PX : 0;
	if (transition.kind === 'fade_color') {
		if (transition.color !== fadeColorText) {
			const parsed = parseHexColor(transition.color);
			fadeColorText = transition.color;
			fadeColorRgb = parsed.rgb;
			fadeColorAlpha = parsed.alpha;
		}
		const rgb = fadeColorRgb;
		const alpha = fadeColorAlpha;
		target.color[0] = (((rgb >> 16) & 0xff) / 255) * alpha;
		target.color[1] = (((rgb >> 8) & 0xff) / 255) * alpha;
		target.color[2] = ((rgb & 0xff) / 255) * alpha;
		target.color[3] = alpha;
	} else {
		target.color[0] = target.color[1] = target.color[2] = target.color[3] = 0;
	}
	if (transition.kind === 'glitch') {
		const step = Math.min(GLITCH_STEPS, Math.floor(p * GLITCH_STEPS));
		target.glitchStep = step;
		target.glitchIntensity = 1 - Math.abs((2 * step) / GLITCH_STEPS - 1);
	} else {
		target.glitchStep = 0;
		target.glitchIntensity = 0;
	}
	return target;
}

/** How one output pixel is formed (see the module comment). */
export interface TransitionSample {
	/** Sample position in A (output UV). */
	ax: number;
	ay: number;
	/** Weight of A. */
	wa: number;
	/** Sample position in B (output UV). */
	bx: number;
	by: number;
	/** Weight of B. */
	wb: number;
	/** Weight of the fade colour. */
	wc: number;
	/** RGB split in UV (red at `x + split`, blue at `x - split`); 0 = none. */
	split: number;
	/** Samples wrap horizontally (glitch) instead of being transparent outside `[0, 1)`. */
	wrap: boolean;
}

/** `smoothstep(edge0, edge1, x)`, or a hard step at `edge1` when the edges are equal. */
export function transitionRamp(edge0: number, edge1: number, x: number): number {
	if (edge1 <= edge0) return x < edge1 ? 0 : 1;
	const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
	return t * t * (3 - 2 * t);
}

/**
 * Uniform pseudo-random number in `[0, 1)` with 24-bit resolution for the
 * glitch pattern: the first output of core `mulberry32` seeded from
 * {@link GLITCH_SEED}, the step, the slice and a salt, cut to its top 24 bits
 * (so a 32-bit float shader gets exactly the same value).
 */
export function glitchRandom(step: number, slice: number, salt: number): number {
	const seed =
		(GLITCH_SEED ^ Math.imul(step + 1, 0x9e3779b1) ^ Math.imul(slice + 1, 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35)) >>> 0;
	return Math.floor(mulberry32(seed)() * 16777216) / 16777216;
}

function emptySample(): TransitionSample {
	return { ax: 0, ay: 0, wa: 1, bx: 0, by: 0, wb: 0, wc: 0, split: 0, wrap: false };
}

/**
 * How the output pixel at `(u, v)` is formed at the frame described by
 * `uniforms`. The looks, with `p` the eased progress:
 *
 * - **crossfade**: `wa = 1 - p`, `wb = p`, both sampled at the pixel.
 * - **fade_color**: A to the colour over the first half (`wa = 1 - 2p`,
 *   `wc = 2p`), the colour to B over the second half (`wc = 2 - 2p`,
 *   `wb = 2p - 1`); exactly the colour at `p = 0.5`.
 * - **slide**: B pushes in from the named side (`left` = B enters from the
 *   left edge and moves right, `up` = from the top edge, `down` = from the
 *   bottom edge) while A moves out the opposite side, both at
 *   the same speed, so the two frames touch along one moving seam. A pixel
 *   shows B where B covers it, else A. `diagonal`: B slides in from the
 *   top-left corner, over A, which stays still (a diagonal push would uncover
 *   an empty corner).
 * - **wipe**: a straight edge starts at the named side (same naming as
 *   slide) and sweeps across,
 *   revealing B behind it; neither frame moves. `diagonal` sweeps from the
 *   top-left corner to the bottom-right one, the edge at 45 degrees in output
 *   px. The edge is a smoothstep {@link TRANSITION_SOFT_EDGE_PX} output px
 *   wide that starts fully off the frame and ends fully past it.
 * - **zoom**: A grows about the centre from 1 to {@link ZOOM_TRANSITION_SCALE}
 *   while fading out (`wa = 1 - p`); B starts at that scale and settles to 1
 *   while fading in (`wb = p`). Both always cover the frame.
 * - **iris**: a circle centred on the frame, round in output px whatever the
 *   aspect ratio, reveals B; its radius grows from 0 to the centre-to-corner
 *   distance (plus the soft edge, so `p = 1` shows B everywhere).
 * - **glitch**: the frame is cut into horizontal slices
 *   {@link GLITCH_SLICE_PX} output px high. At each of {@link GLITCH_STEPS}
 *   quantised steps, a seeded random choice (see {@link glitchRandom}) shifts
 *   some slices sideways (wrapping), splits red and blue apart and switches
 *   each slice from A to B at its own point near the middle. All of it scales
 *   with an intensity that is 0 at both ends, so `p = 0` is A and `p = 1` is
 *   B, exactly.
 *
 * Writes into `out` when given and returns it.
 */
export function transitionPixel(uniforms: TransitionUniforms, u: number, v: number, out?: TransitionSample): TransitionSample {
	const s = out ?? emptySample();
	const p = uniforms.progress;
	const width = uniforms.widthPx;
	const height = uniforms.heightPx;
	s.ax = s.bx = u;
	s.ay = s.by = v;
	s.wa = 1;
	s.wb = 0;
	s.wc = 0;
	s.split = 0;
	s.wrap = false;
	// The ends are exact for every kind: A itself at 0, B itself at 1.
	if (p <= 0) return s;
	if (p >= 1) {
		s.wa = 0;
		s.wb = 1;
		return s;
	}
	switch (uniforms.kind) {
		case 'crossfade':
			s.wa = 1 - p;
			s.wb = p;
			break;
		case 'fade_color':
			if (p < 0.5) {
				s.wa = 1 - 2 * p;
				s.wc = 2 * p;
			} else {
				s.wa = 0;
				s.wc = 2 - 2 * p;
				s.wb = 2 * p - 1;
			}
			break;
		case 'slide': {
			let dx = 0;
			let dy = 0;
			switch (uniforms.directionCode) {
				case 0: dx = 1; break; // from the left: B moves right
				case 1: dx = -1; break;
				case 2: dy = 1; break; // from the top: B moves down
				case 3: dy = -1; break;
				default: dx = dy = 1; // from the top-left corner
			}
			// B's top-left sits at (dx, dy) * (p - 1); A's at (dx, dy) * p (A stays for diagonal).
			s.bx = u - dx * (p - 1);
			s.by = v - dy * (p - 1);
			const diagonal = uniforms.directionCode === 4;
			s.ax = diagonal ? u : u - dx * p;
			s.ay = diagonal ? v : v - dy * p;
			const inB = s.bx >= 0 && s.bx < 1 && s.by >= 0 && s.by < 1;
			s.wb = inB ? 1 : 0;
			s.wa = 1 - s.wb;
			break;
		}
		case 'wipe': {
			let t: number;
			let lengthPx: number;
			switch (uniforms.directionCode) {
				case 0: t = u; lengthPx = width; break;
				case 1: t = 1 - u; lengthPx = width; break;
				case 2: t = v; lengthPx = height; break;
				case 3: t = 1 - v; lengthPx = height; break;
				default: t = (u * width + v * height) / (width + height); lengthPx = (width + height) / Math.SQRT2;
			}
			const soft = uniforms.softnessPx / lengthPx;
			const edge = p * (1 + soft);
			s.wb = 1 - transitionRamp(edge - soft, edge, t);
			s.wa = 1 - s.wb;
			break;
		}
		case 'zoom': {
			const scaleA = 1 + (ZOOM_TRANSITION_SCALE - 1) * p;
			const scaleB = ZOOM_TRANSITION_SCALE - (ZOOM_TRANSITION_SCALE - 1) * p;
			s.ax = 0.5 + (u - 0.5) / scaleA;
			s.ay = 0.5 + (v - 0.5) / scaleA;
			s.bx = 0.5 + (u - 0.5) / scaleB;
			s.by = 0.5 + (v - 0.5) / scaleB;
			s.wa = 1 - p;
			s.wb = p;
			break;
		}
		case 'iris': {
			const x = (u - 0.5) * width;
			const y = (v - 0.5) * height;
			const distance = Math.sqrt(x * x + y * y);
			const soft = uniforms.softnessPx;
			const radius = p * (0.5 * Math.sqrt(width * width + height * height) + soft);
			s.wb = 1 - transitionRamp(radius - soft, radius, distance);
			s.wa = 1 - s.wb;
			break;
		}
		case 'glitch': {
			const step = uniforms.glitchStep;
			const intensity = uniforms.glitchIntensity;
			const slice = Math.floor((v * height) / GLITCH_SLICE_PX);
			const shifted = glitchRandom(step, slice, 0) < intensity * GLITCH_SLICE_CHANCE;
			const shift = shifted ? (glitchRandom(step, slice, 1) * 2 - 1) * GLITCH_MAX_SHIFT * intensity : 0;
			const switchAt = 0.5 + (glitchRandom(step, slice, 2) * 2 - 1) * GLITCH_SWITCH_SPREAD * intensity;
			const x = u + shift;
			s.ax = s.bx = x;
			s.wb = p >= switchAt ? 1 : 0;
			s.wa = 1 - s.wb;
			s.split = (GLITCH_SPLIT_PX * intensity) / width;
			s.wrap = true;
			break;
		}
	}
	return s;
}

/** Premultiplied RGBA `0..1`. */
export type PremultipliedRgba = readonly [number, number, number, number];

/** Reads a frame at an output UV inside `[0, 1)`; returns premultiplied RGBA `0..1`. */
export type TransitionFrameReader = (u: number, v: number) => PremultipliedRgba;

const TRANSPARENT: PremultipliedRgba = [0, 0, 0, 0];

function fract(x: number): number {
	return x - Math.floor(x);
}

function readAt(frame: TransitionFrameReader, x: number, y: number, wrap: boolean): PremultipliedRgba {
	const u = wrap ? fract(x) : x;
	if (u < 0 || u >= 1 || y < 0 || y >= 1) return TRANSPARENT;
	return frame(u, y);
}

function readSplit(frame: TransitionFrameReader, x: number, y: number, sample: TransitionSample): PremultipliedRgba {
	if (sample.split === 0) return readAt(frame, x, y, sample.wrap);
	const red = readAt(frame, x + sample.split, y, sample.wrap);
	const mid = readAt(frame, x, y, sample.wrap);
	const blue = readAt(frame, x - sample.split, y, sample.wrap);
	return [red[0], mid[1], blue[2], Math.max(red[3], mid[3], blue[3])];
}

/**
 * The premultiplied output colour of one pixel: `sample` applied to frames
 * `a` and `b` and the premultiplied fade `color` (see the module comment).
 * Frames are only read where their weight is above 0.
 */
export function mixTransitionPixel(
	sample: TransitionSample,
	a: TransitionFrameReader,
	b: TransitionFrameReader,
	color: PremultipliedRgba = TRANSPARENT
): [number, number, number, number] {
	const out: [number, number, number, number] = [0, 0, 0, 0];
	if (sample.wa > 0) {
		const pixel = readSplit(a, sample.ax, sample.ay, sample);
		for (let c = 0; c < 4; c++) out[c] = (out[c] as number) + sample.wa * (pixel[c] as number);
	}
	if (sample.wb > 0) {
		const pixel = readSplit(b, sample.bx, sample.by, sample);
		for (let c = 0; c < 4; c++) out[c] = (out[c] as number) + sample.wb * (pixel[c] as number);
	}
	if (sample.wc > 0) for (let c = 0; c < 4; c++) out[c] = (out[c] as number) + sample.wc * (color[c] as number);
	return out;
}
