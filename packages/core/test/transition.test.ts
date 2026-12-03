import { describe, expect, it, vi } from 'vitest';
import {
	GLITCH_MAX_SHIFT,
	GLITCH_SLICE_PX,
	GLITCH_SPLIT_PX,
	TRANSITION_2D_KINDS,
	TRANSITION_DIRECTIONS,
	ease,
	glitchRandom,
	mixTransitionPixel,
	resolveFrame,
	totalDurationMs,
	transitionEasing,
	transitionPixel,
	transitionRamp,
	transitionUniforms,
	type PremultipliedRgba,
	type Transition2d,
	type TransitionFrameReader
} from '../src/index.js';
import { doc, scene } from './helpers.js';

const W = 200;
const H = 100;

function at(transition: Transition2d, progress: number, u: number, v: number, width = W, height = H) {
	return transitionPixel(transitionUniforms(transition, progress, width, height), u, v);
}

const crossfade: Transition2d = { kind: 'crossfade', durationMs: 500 };
const slide = (direction: (typeof TRANSITION_DIRECTIONS)[number]): Transition2d => ({ kind: 'slide', direction, durationMs: 500 });
const wipe = (direction: (typeof TRANSITION_DIRECTIONS)[number]): Transition2d => ({ kind: 'wipe', direction, durationMs: 500 });

function allTransitions(): Transition2d[] {
	const list: Transition2d[] = [];
	for (const kind of TRANSITION_2D_KINDS) {
		if (kind === 'fade_color') list.push({ kind, color: '#336699', durationMs: 500 });
		else if (kind === 'slide' || kind === 'wipe') for (const direction of TRANSITION_DIRECTIONS) list.push({ kind, direction, durationMs: 500 });
		else list.push({ kind, durationMs: 500 });
	}
	return list;
}

const uvs: [number, number][] = [
	[0.0025, 0.005],
	[0.25, 0.75],
	[0.5, 0.5],
	[0.9975, 0.995]
];

describe('transition easing', () => {
	it('defaults per kind and honours an explicit easing', () => {
		expect(transitionEasing({ kind: 'crossfade', durationMs: 1 })).toBe('linear');
		expect(transitionEasing({ kind: 'fade_color', color: '#000000', durationMs: 1 })).toBe('linear');
		expect(transitionEasing({ kind: 'glitch', durationMs: 1 })).toBe('linear');
		for (const kind of ['zoom', 'iris', 'cube3d', 'flip3d', 'door3d'] as const) expect(transitionEasing({ kind, durationMs: 1 })).toBe('ease_in_out');
		expect(transitionEasing(slide('left'))).toBe('ease_in_out');
		expect(transitionEasing(wipe('up'))).toBe('ease_in_out');
		expect(transitionEasing({ kind: 'wipe', direction: 'up', durationMs: 1, easing: 'ease_out' })).toBe('ease_out');
	});

	it('resolveFrame eases with the default, keeps D6 timing and the total', () => {
		const document = doc([scene('a', 2000), scene('b', 1000, [], { transitionIn: wipe('left') }), scene('c', 1000, [], { transitionIn: crossfade })]);
		expect(totalDurationMs(document)).toBe(4000);
		// The 500 ms wipe plays over 1500..2000 of scene a (its tail); a quarter in is ease_in_out(0.25) = 0.125.
		expect(resolveFrame(document, 1499).transition).toBeUndefined();
		const quarter = resolveFrame(document, 1625);
		expect(quarter.sceneIndex).toBe(0);
		expect(quarter.localMs).toBe(1625);
		expect(quarter.transition?.progress).toBe(0.125);
		expect(quarter.transition?.progress).toBe(ease('ease_in_out', 0.25));
		expect(resolveFrame(document, 2000).sceneIndex).toBe(1);
		expect(resolveFrame(document, 2000).transition).toBeUndefined();
		// Crossfade stays linear (the animatic's timing).
		expect(resolveFrame(document, 2625).transition?.progress).toBe(0.25);
	});
});

describe('transition ends are exact (RF-02)', () => {
	it('shows A itself at progress 0 and B itself at progress 1, for every kind and direction', () => {
		for (const transition of allTransitions()) {
			for (const [u, v] of uvs) {
				const start = at(transition, 0, u, v);
				expect({ kind: transition.kind, ...start }).toEqual({ kind: transition.kind, ax: u, ay: v, wa: 1, bx: u, by: v, wb: 0, wc: 0, split: 0, wrap: false });
				const end = at(transition, 1, u, v);
				expect({ kind: transition.kind, ...end }).toEqual({ kind: transition.kind, ax: u, ay: v, wa: 0, bx: u, by: v, wb: 1, wc: 0, split: 0, wrap: false });
			}
		}
	});

	it('clamps progress outside 0..1', () => {
		expect(transitionUniforms(crossfade, -2, W, H).progress).toBe(0);
		expect(transitionUniforms(crossfade, 3, W, H).progress).toBe(1);
	});
});

describe('crossfade and fade_color', () => {
	it('crossfade mixes linearly', () => {
		for (const [p, wa] of [
			[0.25, 0.75],
			[0.5, 0.5],
			[0.75, 0.25]
		] as const) {
			const sample = at(crossfade, p, 0.3, 0.6);
			expect(sample).toMatchObject({ ax: 0.3, ay: 0.6, bx: 0.3, by: 0.6, wa, wb: 1 - wa, wc: 0 });
		}
	});

	it('fade_color goes A -> colour -> B and premultiplies the colour', () => {
		const fade: Transition2d = { kind: 'fade_color', color: '#ff000080', durationMs: 500 };
		expect(at(fade, 0.25, 0.5, 0.5)).toMatchObject({ wa: 0.5, wc: 0.5, wb: 0 });
		expect(at(fade, 0.5, 0.5, 0.5)).toMatchObject({ wa: 0, wc: 1, wb: 0 });
		expect(at(fade, 0.75, 0.5, 0.5)).toMatchObject({ wa: 0, wc: 0.5, wb: 0.5 });
		const alpha = 0x80 / 255;
		expect(transitionUniforms(fade, 0.5, W, H).color).toEqual([alpha, 0, 0, alpha]);
		expect(transitionUniforms(crossfade, 0.5, W, H).color).toEqual([0, 0, 0, 0]);
	});

	it('fade_color parses its colour once while it plays, and again when it changes', () => {
		const out = transitionUniforms(crossfade, 0, W, H);
		const exec = vi.spyOn(RegExp.prototype, 'exec');
		try {
			for (let frame = 0; frame <= 60; frame++) transitionUniforms({ kind: 'fade_color', color: '#3366ff', durationMs: 500 }, frame / 60, W, H, out);
			expect(exec.mock.calls.length).toBeLessThanOrEqual(1);
			expect(out.color).toEqual([0.2, 0.4, 1, 1]);
			transitionUniforms({ kind: 'fade_color', color: '#ff000080', durationMs: 500 }, 0.5, W, H, out);
			expect(out.color).toEqual([0x80 / 255, 0, 0, 0x80 / 255]);
		} finally {
			exec.mockRestore();
		}
	});
});

describe('3D kinds (drawn as a mesh, transition3d.ts)', () => {
	it('get the values of a crossfade at the same progress (the WebGL 1 fallback)', () => {
		const out = transitionUniforms(crossfade, 0, W, H);
		for (const kind of ['cube3d', 'flip3d', 'door3d'] as const) {
			transitionUniforms({ kind: 'glitch', durationMs: 500 }, 0.5, W, H, out);
			expect(transitionUniforms({ kind, durationMs: 500 }, 0.25, W, H, out)).toEqual(transitionUniforms(crossfade, 0.25, W, H));
		}
	});
});

describe('slide', () => {
	it('pushes B in from the named side while A moves out', () => {
		// From the left, a quarter in: B covers u < 0.25 (shifted right by 0.25 - 1), A is shifted right by 0.25.
		expect(at(slide('left'), 0.25, 0.1, 0.5)).toMatchObject({ bx: 0.85, by: 0.5, wb: 1, wa: 0 });
		expect(at(slide('left'), 0.25, 0.5, 0.5)).toMatchObject({ ax: 0.25, ay: 0.5, wa: 1, wb: 0 });
		expect(at(slide('right'), 0.25, 0.9, 0.5)).toMatchObject({ bx: 0.15000000000000002, wb: 1 });
		expect(at(slide('right'), 0.25, 0.5, 0.5)).toMatchObject({ ax: 0.75, wa: 1 });
		expect(at(slide('up'), 0.5, 0.3, 0.25)).toMatchObject({ bx: 0.3, by: 0.75, wb: 1 });
		expect(at(slide('up'), 0.5, 0.3, 0.75)).toMatchObject({ ax: 0.3, ay: 0.25, wa: 1 });
		expect(at(slide('down'), 0.75, 0.3, 0.5)).toMatchObject({ by: 0.25, wb: 1 });
		expect(at(slide('down'), 0.75, 0.3, 0.2)).toMatchObject({ ay: 0.95, wa: 1 });
	});

	it('diagonal slides B in from the top-left corner over a still A', () => {
		expect(at(slide('diagonal'), 0.5, 0.25, 0.25)).toMatchObject({ bx: 0.75, by: 0.75, wb: 1, wa: 0 });
		expect(at(slide('diagonal'), 0.5, 0.25, 0.75)).toMatchObject({ ax: 0.25, ay: 0.75, wa: 1, wb: 0 });
		expect(at(slide('diagonal'), 0.5, 0.75, 0.75)).toMatchObject({ ax: 0.75, ay: 0.75, wa: 1, wb: 0 });
	});
});

describe('wipe', () => {
	it('sweeps a soft edge from the named side', () => {
		// 3 px over 200 px = 0.015; at p = 0.5 the edge band is [0.4925, 0.5075].
		expect(at(wipe('left'), 0.5, 0.25, 0.5).wb).toBe(1);
		expect(at(wipe('left'), 0.5, 0.75, 0.5).wb).toBe(0);
		expect(at(wipe('left'), 0.5, 0.5, 0.5).wb).toBeCloseTo(0.5, 12);
		expect(at(wipe('right'), 0.5, 0.75, 0.5).wb).toBe(1);
		expect(at(wipe('right'), 0.5, 0.25, 0.5).wb).toBe(0);
		expect(at(wipe('up'), 0.25, 0.5, 0.1).wb).toBe(1);
		expect(at(wipe('up'), 0.25, 0.5, 0.5).wb).toBe(0);
		expect(at(wipe('down'), 0.75, 0.5, 0.5).wb).toBe(1);
		expect(at(wipe('down'), 0.75, 0.5, 0.1).wb).toBe(0);
		const sample = at(wipe('left'), 0.5, 0.25, 0.5);
		expect(sample).toMatchObject({ ax: 0.25, bx: 0.25, wa: 0, wc: 0 });
	});

	it('the soft edge is a fixed number of output px', () => {
		const edgeWidth = (width: number) => {
			const uniforms = transitionUniforms(wipe('left'), 0.5, width, 50);
			// Output px where the weight is strictly between 0 and 1, measured in 1/100 px steps.
			let partial = 0;
			for (let x = 0; x < width * 100; x++) {
				const wb = transitionPixel(uniforms, (x + 0.5) / 100 / width, 0.5).wb;
				if (wb > 0 && wb < 1) partial++;
			}
			return partial / 100;
		};
		expect(edgeWidth(200)).toBeCloseTo(3, 1);
		expect(edgeWidth(400)).toBeCloseTo(3, 1);
	});

	it('diagonal moves a 45-degree edge from the top-left corner', () => {
		expect(at(wipe('diagonal'), 0.5, 0.5, 0.5).wb).toBeCloseTo(0.5, 12);
		expect(at(wipe('diagonal'), 0.5, 0.25, 0.25).wb).toBe(1);
		expect(at(wipe('diagonal'), 0.5, 0.75, 0.75).wb).toBe(0);
		// Points on one 45-degree line in px (x + y constant) share the weight.
		const a = at(wipe('diagonal'), 0.5, (100 + 10) / W, (50 - 10) / H).wb;
		const b = at(wipe('diagonal'), 0.5, (100 - 10) / W, (50 + 10) / H).wb;
		expect(a).toBeCloseTo(b, 12);
		expect(a).toBeCloseTo(0.5, 12);
	});
});

describe('zoom', () => {
	it('grows A from the centre and lets B settle from 1.5 to 1 while crossfading', () => {
		const half = at({ kind: 'zoom', durationMs: 500 }, 0.5, 0.9, 0.1);
		expect(half.ax).toBeCloseTo(0.5 + 0.4 / 1.25, 12);
		expect(half.ay).toBeCloseTo(0.5 - 0.4 / 1.25, 12);
		expect(half.bx).toBeCloseTo(0.82, 12);
		expect(half).toMatchObject({ wa: 0.5, wb: 0.5 });
		const quarter = at({ kind: 'zoom', durationMs: 500 }, 0.25, 0, 0.5);
		expect(quarter.ax).toBeCloseTo(0.5 - 0.5 / 1.125, 12);
		expect(quarter.bx).toBeCloseTo(0.5 - 0.5 / 1.375, 12);
		expect(quarter.ay).toBeCloseTo(0.5, 12);
		expect(quarter).toMatchObject({ wa: 0.75, wb: 0.25 });
		// The centre never moves; every sample stays inside the frame.
		expect(at({ kind: 'zoom', durationMs: 500 }, 0.75, 0.5, 0.5)).toMatchObject({ ax: 0.5, ay: 0.5, bx: 0.5, by: 0.5 });
	});
});

describe('iris', () => {
	const iris: Transition2d = { kind: 'iris', durationMs: 500 };

	it('reveals B inside a centred circle whose radius reaches the corners', () => {
		// R = 0.5 * sqrt(200^2 + 100^2) = 111.80; at p = 0.5 the radius is 0.5 * (R + 3) = 57.40, edge band [54.40, 57.40].
		expect(at(iris, 0.5, 0.5, 0.5).wb).toBe(1);
		expect(at(iris, 0.5, 0.75, 0.5).wb).toBe(1); // 50 px from the centre
		expect(at(iris, 0.5, 0.8, 0.5).wb).toBe(0); // 60 px
		expect(at(iris, 0.5, 0.78, 0.5).wb).toBeCloseTo(1 - transitionRamp(54.4017, 57.4017, 56), 4);
		expect(at(iris, 0.25, 0.5, 0.5).wb).toBe(1);
		expect(at(iris, 0.25, 0.95, 0.95).wb).toBe(0);
		expect(at(iris, 0.75, 0.95, 0.95).wb).toBe(0); // the corner opens last
		expect(at(iris, 0.75, 0.5, 0.95).wb).toBe(1);
	});

	it('is round in output px whatever the aspect ratio', () => {
		// p = 0.4: radius 45.92, band [42.92, 45.92]; 44 px to the right and 44 px down weigh the same.
		const right = at(iris, 0.4, 0.5 + 44 / W, 0.5).wb;
		const down = at(iris, 0.4, 0.5, 0.5 + 44 / H).wb;
		expect(right).toBeGreaterThan(0);
		expect(right).toBeLessThan(1);
		expect(down).toBeCloseTo(right, 12);
		// In UV the same offset is not the same distance.
		expect(at(iris, 0.4, 0.5, 0.5 + 44 / W).wb).toBe(1);
	});
});

describe('glitch', () => {
	const glitch: Transition2d = { kind: 'glitch', durationMs: 500 };

	it('draws its pattern from mulberry32 with a fixed seed (stable values)', () => {
		expect([glitchRandom(0, 0, 0), glitchRandom(6, 3, 1), glitchRandom(11, 40, 2)].map((value) => value * 16777216)).toEqual([2429517, 16312713, 425947]);
		expect(glitchRandom(6, 3, 1)).toBe(glitchRandom(6, 3, 1));
	});

	it('quantises progress into steps with a triangle intensity', () => {
		expect(transitionUniforms(glitch, 0.25, W, H)).toMatchObject({ glitchStep: 3, glitchIntensity: 0.5 });
		expect(transitionUniforms(glitch, 0.5, W, H)).toMatchObject({ glitchStep: 6, glitchIntensity: 1 });
		expect(transitionUniforms(glitch, 0.75, W, H)).toMatchObject({ glitchStep: 9, glitchIntensity: 0.5 });
		// Same step, same pattern.
		expect(at(glitch, 0.51, 0.3, 0.4)).toEqual(at(glitch, 0.53, 0.3, 0.4));
	});

	it('shifts whole slices, splits RGB and switches from A to B around the middle', () => {
		// 200 x 120 at p = 0.5 (step 6, full intensity): the first row of each 12 px slice, at u = 0.5.
		const uniforms = transitionUniforms(glitch, 0.5, 200, 120);
		const rows = [];
		for (let y = 0; y < 120; y += GLITCH_SLICE_PX) {
			const sample = transitionPixel(uniforms, 0.5, (y + 0.5) / 120);
			rows.push([Number(sample.ax.toFixed(4)), sample.wb]);
			expect(sample.split).toBe(GLITCH_SPLIT_PX / 200);
			expect(sample.wrap).toBe(true);
			expect(Math.abs(sample.ax - 0.5)).toBeLessThanOrEqual(GLITCH_MAX_SHIFT);
			expect(sample.wa + sample.wb).toBe(1);
			// Every row of a slice shares the shift.
			expect(transitionPixel(uniforms, 0.5, (y + 11.5) / 120).ax).toBe(sample.ax);
		}
		expect(rows).toEqual([
			[0.6087, 1],
			[0.45, 1],
			[0.5704, 1],
			[0.5, 1],
			[0.5, 1],
			[0.386, 0],
			[0.5, 1],
			[0.5021, 0],
			[0.5, 1],
			[0.4095, 0]
		]);
	});

	it('is still all A a quarter in and all B three quarters in', () => {
		for (let y = 0; y < H; y += 3) {
			expect(at(glitch, 0.25, 0.5, (y + 0.5) / H)).toMatchObject({ wa: 1, wb: 0 });
			expect(at(glitch, 0.75, 0.5, (y + 0.5) / H)).toMatchObject({ wa: 0, wb: 1 });
		}
	});

	it('gives the same samples whatever order frames are computed in', () => {
		const order = [0.9, 0.1, 0.5, 0.33];
		const forward = order.map((p) => at(glitch, p, 0.7, 0.2));
		const backward = [...order].reverse().map((p) => at(glitch, p, 0.7, 0.2)).reverse();
		expect(backward).toEqual(forward);
	});
});

describe('mixTransitionPixel', () => {
	const red: TransitionFrameReader = () => [1, 0, 0, 1];
	const halfBlue: TransitionFrameReader = () => [0, 0, 0.5, 0.5];
	// Left half red, right half green (premultiplied, opaque).
	const split: TransitionFrameReader = (u) => (u < 0.5 ? [1, 0, 0, 1] : [0, 1, 0, 1]);

	it('adds premultiplied weighted samples and the colour', () => {
		expect(mixTransitionPixel(at(crossfade, 0.5, 0.5, 0.5), red, halfBlue)).toEqual([0.5, 0, 0.25, 0.75]);
		const fade: Transition2d = { kind: 'fade_color', color: '#00ff00', durationMs: 500 };
		const uniforms = transitionUniforms(fade, 0.25, W, H);
		expect(mixTransitionPixel(transitionPixel(uniforms, 0.5, 0.5), red, halfBlue, uniforms.color)).toEqual([0.5, 0.5, 0, 1]);
	});

	it('reads transparent outside the frame, and wraps glitch samples', () => {
		const outside = { ax: 1.2, ay: 0.5, wa: 1, bx: 0, by: 0, wb: 0, wc: 0, split: 0, wrap: false };
		expect(mixTransitionPixel(outside, red, red)).toEqual([0, 0, 0, 0]);
		expect(mixTransitionPixel({ ...outside, wrap: true }, split, red)).toEqual([1, 0, 0, 1]);
	});

	it('splits red and blue sideways and keeps the colour premultiplied', () => {
		const sample = { ax: 0.49, ay: 0.5, wa: 1, bx: 0, by: 0, wb: 0, wc: 0, split: 0.02, wrap: true };
		// Red from 0.51 (green half: r = 0), green from 0.49 (red half: g = 0), blue from 0.47.
		expect(mixTransitionPixel(sample, split, red)).toEqual([0, 0, 0, 1]);
		const edge: TransitionFrameReader = (u) => (u < 0.5 ? [0, 0, 0, 0] : [1, 1, 1, 1]);
		const pixel = mixTransitionPixel({ ...sample, ax: 0.495 }, edge, red);
		expect(pixel[3]).toBe(1);
		for (const channel of pixel.slice(0, 3)) expect(channel).toBeLessThanOrEqual(pixel[3]);
	});

	it('only reads a frame whose weight is above 0', () => {
		const calls: string[] = [];
		const a: TransitionFrameReader = () => (calls.push('a'), [0, 0, 0, 1] as PremultipliedRgba);
		const b: TransitionFrameReader = () => (calls.push('b'), [0, 0, 0, 1] as PremultipliedRgba);
		mixTransitionPixel(at(slide('left'), 0.5, 0.75, 0.5), a, b);
		expect(calls).toEqual(['a']);
	});
});
