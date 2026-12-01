import { describe, expect, it } from 'vitest';
import {
	TRANSITION_3D_CAMERA_DISTANCE,
	TRANSITION_3D_KINDS,
	TRANSITION_3D_SHADE,
	isTransition3d,
	mixTransition3dPixel,
	transition3dGeometry,
	transition3dPixel,
	transitionUniforms,
	type Transition3dFace,
	type Transition3dGeometry
} from '../src/index.js';

const SIZES: [number, number][] = [
	[160, 90],
	[100, 100]
];
const PROGRESS = [0, 0.25, 0.5, 0.75, 1];
const FULL = [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];

function visibleFaces(g: Transition3dGeometry): Transition3dFace[] {
	return g.faces.slice(0, g.faceCount).filter((face) => face.visible);
}

/** Output UV of face-local `(s, t)`, projected independently of `corners` (from the camera-space points). */
function project(g: Transition3dGeometry, face: Transition3dFace, s: number, t: number): [number, number] {
	const p = face.points;
	const point = [0, 1, 2].map((axis) => {
		const o = p[axis] as number;
		return o + s * ((p[3 + axis] as number) - o) + t * ((p[9 + axis] as number) - o);
	}) as [number, number, number];
	const w = (g.cameraPx + point[2]) / g.cameraPx;
	return [point[0] / w / g.widthPx + 0.5, point[1] / w / g.heightPx + 0.5];
}

/** Hand projection of a camera-space point for a 160 x 90 frame (camera 240 px in front of the frame plane). */
function hand(x: number, y: number, z: number): [number, number, number] {
	const w = (240 + z) / 240;
	return [x / w / 160 + 0.5, y / w / 90 + 0.5, w];
}

function expectCorners(face: Transition3dFace, expected: number[]): void {
	expect(face.corners.length).toBe(12);
	face.corners.forEach((value, index) => expect(value, `corner value ${index}`).toBeCloseTo(expected[index] as number, 10));
}

describe('3D transition geometry', () => {
	it('lists the 3D kinds and their camera', () => {
		expect([...TRANSITION_3D_KINDS]).toEqual(['cube3d', 'flip3d', 'door3d']);
		expect(isTransition3d({ kind: 'cube3d', durationMs: 1 })).toBe(true);
		expect(isTransition3d({ kind: 'crossfade', durationMs: 1 })).toBe(false);
		expect(transition3dGeometry('cube3d', 0.5, 160, 90).cameraPx).toBe(TRANSITION_3D_CAMERA_DISTANCE * 160);
		expect(transition3dGeometry('cube3d', 0.5, 90, 160).cameraPx).toBe(TRANSITION_3D_CAMERA_DISTANCE * 160);
		expect(transition3dGeometry('door3d', 0.5, 160, 90).faceCount).toBe(3);
		expect(transition3dGeometry('flip3d', 0.5, 160, 90).faceCount).toBe(2);
		// The 2D uniforms still crossfade the 3D kinds (the renderers' WebGL 1 fallback).
		expect(transitionUniforms({ kind: 'door3d', durationMs: 1 }, 0.5, 160, 90).kind).toBe('crossfade');
	});

	for (const kind of TRANSITION_3D_KINDS) {
		for (const [width, height] of SIZES) {
			it(`${kind} ${width}x${height}: progress 0 is A and 1 is B, full frame and exact`, () => {
				for (const [progress, frame] of [
					[-0.5, 0],
					[0, 0],
					[1, 1],
					[1.5, 1]
				] as const) {
					const g = transition3dGeometry(kind, progress, width, height);
					const faces = visibleFaces(g);
					expect(faces).toHaveLength(1);
					const face = faces[0] as Transition3dFace;
					expect(face.frame).toBe(frame);
					expect([face.u0, face.v0, face.u1, face.v1]).toEqual([0, 0, 1, 1]);
					expect(face.corners).toEqual(FULL);
					expect(face.shade).toBe(1);
					for (const [u, v] of [
						[0.001, 0.001],
						[0.3, 0.7],
						[0.5, 0.5],
						[0.999, 0.999]
					] as const) {
						const sample = transition3dPixel(g, u, v);
						expect(sample.frame).toBe(frame);
						expect(sample.x).toBeCloseTo(u, 12);
						expect(sample.y).toBeCloseTo(v, 12);
						expect(sample.shade).toBe(1);
					}
				}
			});

			it(`${kind} ${width}x${height}: the inverse mapping finds the face that projects to a pixel`, () => {
				for (const progress of PROGRESS) {
					const g = transition3dGeometry(kind, progress, width, height);
					const faces = g.faces.slice(0, g.faceCount);
					// Front to back, so a point is only checked against faces in front of it.
					for (let index = faces.length - 1; index >= 0; index--) {
						const face = faces[index] as Transition3dFace;
						if (!face.visible) continue;
						for (const [s, t] of [
							[0.1, 0.1],
							[0.5, 0.5],
							[0.9, 0.3],
							[0.25, 0.85]
						] as const) {
							const [u, v] = project(g, face, s, t);
							// The projected corners interpolate to the same place (planar quad, homogeneous w).
							if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
							const sample = transition3dPixel(g, u, v);
							if (sample.face !== index) {
								// Only a face drawn later (in front) may cover it.
								expect(sample.face, `${kind} at ${progress}: (${s}, ${t}) of face ${index}`).toBeGreaterThan(index);
								continue;
							}
							expect(sample.frame).toBe(face.frame);
							expect(sample.x).toBeCloseTo(face.u0 + s * (face.u1 - face.u0), 9);
							expect(sample.y).toBeCloseTo(face.v0 + t * (face.v1 - face.v0), 9);
							expect(sample.shade).toBe(face.shade);
						}
					}
				}
			});
		}

		it(`${kind}: the same in output UV at 1x and 2x size`, () => {
			for (const progress of PROGRESS) {
				for (const [width, height] of SIZES) {
					const one = transition3dGeometry(kind, progress, width, height);
					const two = transition3dGeometry(kind, progress, width * 2, height * 2);
					for (let index = 0; index < one.faceCount; index++) {
						const a = one.faces[index] as Transition3dFace;
						const b = two.faces[index] as Transition3dFace;
						expect(b.visible).toBe(a.visible);
						expect(b.shade).toBe(a.shade);
						a.corners.forEach((value, i) => expect(b.corners[i]).toBeCloseTo(value, 12));
					}
					for (const [u, v] of [
						[0.2, 0.3],
						[0.5, 0.5],
						[0.8, 0.9]
					] as const) {
						const s1 = transition3dPixel(one, u, v);
						const s2 = transition3dPixel(two, u, v);
						expect([s2.face, s2.frame]).toEqual([s1.face, s1.frame]);
						expect(s2.x).toBeCloseTo(s1.x, 12);
						expect(s2.y).toBeCloseTo(s1.y, 12);
					}
				}
			}
		});

		it(`${kind}: writes into out without allocating`, () => {
			const out = transition3dGeometry(kind, 0.3, 160, 90);
			const faces = out.faces;
			const corners = out.faces[1].corners;
			const again = transition3dGeometry(kind, 0.6, 160, 90, out);
			expect(again).toBe(out);
			expect(again.faces).toBe(faces);
			expect(again.faces[1].corners).toBe(corners);
			expect(again.progress).toBe(0.6);
			const fresh = transition3dGeometry(kind, 0.6, 160, 90);
			expect(again.faces.map((face) => [face.visible && face.corners, face.visible && face.shade])).toEqual(
				fresh.faces.map((face) => [face.visible && face.corners, face.visible && face.shade])
			);
		});
	}
});

describe('cube3d', () => {
	const c = Math.SQRT1_2;
	it('turns the box 45 degrees half-way (hand-computed corners, 16:9)', () => {
		const g = transition3dGeometry('cube3d', 0.5, 160, 90);
		const [a, b] = g.faces;
		expect(a.visible && b.visible).toBe(true);
		// Box axis 80 px behind the frame; A's left edge at (-80 c - 80 c, z = 80), the shared edge at (0, z = 80 - 160 c).
		const left = hand(-160 * c, -45, 80);
		const shared = hand(0, -45, 80 - 160 * c);
		const sharedLow = hand(0, 45, 80 - 160 * c);
		const leftLow = hand(-160 * c, 45, 80);
		expectCorners(a, [...left, ...shared, ...sharedLow, ...leftLow]);
		// B mirrors A about the centre line.
		const right = hand(160 * c, -45, 80);
		const rightLow = hand(160 * c, 45, 80);
		expectCorners(b, [...shared, ...right, ...rightLow, ...sharedLow]);
		expect(left[2]).toBeCloseTo(4 / 3, 12);
		const shade = 1 - TRANSITION_3D_SHADE * (1 - c);
		expect(a.shade).toBeCloseTo(shade, 12);
		expect(b.shade).toBeCloseTo(shade, 12);
		// A on the left half, B on the right; transparent wedges at the outer edges.
		expect(transition3dPixel(g, 0.25, 0.5).frame).toBe(0);
		expect(transition3dPixel(g, 0.75, 0.5).frame).toBe(1);
		expect(transition3dPixel(g, 0.01, 0.02).face).toBe(-1);
		expect(transition3dPixel(g, 0.99, 0.98).face).toBe(-1);
		// The shared edge comes towards the viewer: taller than the frame.
		expect(shared[1]).toBeLessThan(0);
	});

	it('turns A away to the left and brings B in from the right', () => {
		const quarter = transition3dGeometry('cube3d', 0.25, 160, 90);
		const threeQuarters = transition3dGeometry('cube3d', 0.75, 160, 90);
		// The shared edge (A's right edge) moves left.
		const edgeAt = (g: Transition3dGeometry) => g.faces[0].corners[3] as number;
		expect(edgeAt(quarter)).toBeGreaterThan(0.5);
		expect(edgeAt(threeQuarters)).toBeLessThan(0.5);
		expect(transition3dPixel(quarter, 0.3, 0.5).frame).toBe(0);
		expect(transition3dPixel(quarter, 0.88, 0.5).frame).toBe(1);
		expect(transition3dPixel(quarter, 0.97, 0.5).face).toBe(-1);
		expect(transition3dPixel(threeQuarters, 0.12, 0.5).frame).toBe(0);
		expect(transition3dPixel(threeQuarters, 0.03, 0.5).face).toBe(-1);
		expect(transition3dPixel(threeQuarters, 0.7, 0.5).frame).toBe(1);
		// Hand-computed quarter: angle 22.5 degrees.
		const cos = Math.cos(Math.PI / 8);
		const sin = Math.sin(Math.PI / 8);
		expectCorners(quarter.faces[0], [
			...hand(-80 * cos - 80 * sin, -45, 80 + 80 * sin - 80 * cos),
			...hand(80 * cos - 80 * sin, -45, 80 - 80 * sin - 80 * cos),
			...hand(80 * cos - 80 * sin, 45, 80 - 80 * sin - 80 * cos),
			...hand(-80 * cos - 80 * sin, 45, 80 + 80 * sin - 80 * cos)
		]);
	});

	it('culls the side face while the camera sees it from inside the box', () => {
		// B faces the camera once sin(angle) > (w / 2) / (w / 2 + camera).
		const g = transition3dGeometry('cube3d', 0.05, 160, 90);
		expect(g.faces[1].visible).toBe(false);
		expect(transition3dGeometry('cube3d', 0.95, 160, 90).faces[0].visible).toBe(false);
	});
});

describe('flip3d', () => {
	it('shows A before half-way, nothing at 0.5 and B after it', () => {
		for (const [width, height] of SIZES) {
			const quarter = transition3dGeometry('flip3d', 0.25, width, height);
			expect(quarter.faces.map((face) => face.visible).slice(0, 2)).toEqual([true, false]);
			const half = transition3dGeometry('flip3d', 0.5, width, height);
			expect(visibleFaces(half)).toEqual([]);
			expect(transition3dPixel(half, 0.5, 0.5).face).toBe(-1);
			const late = transition3dGeometry('flip3d', 0.75, width, height);
			expect(late.faces.map((face) => face.visible).slice(0, 2)).toEqual([false, true]);
			expect(transition3dGeometry('flip3d', 0.499, width, height).faces[0].visible).toBe(true);
			expect(transition3dGeometry('flip3d', 0.501, width, height).faces[1].visible).toBe(true);
		}
	});

	it('turns the right edge towards the viewer (hand-computed corners, 16:9)', () => {
		const g = transition3dGeometry('flip3d', 0.25, 160, 90);
		const c = Math.SQRT1_2;
		expectCorners(g.faces[0], [...hand(-80 * c, -45, 80 * c), ...hand(80 * c, -45, -80 * c), ...hand(80 * c, 45, -80 * c), ...hand(-80 * c, 45, 80 * c)]);
		// The near (right) edge is taller than the far one.
		const corners = g.faces[0].corners;
		expect((corners[7] as number) - (corners[4] as number)).toBeGreaterThan((corners[10] as number) - (corners[1] as number));
		expect(g.faces[0].shade).toBeCloseTo(1 - TRANSITION_3D_SHADE * (1 - c), 12);
	});

	it('shows B the right way round', () => {
		const g = transition3dGeometry('flip3d', 0.75, 160, 90);
		const left = transition3dPixel(g, 0.4, 0.5);
		const right = transition3dPixel(g, 0.6, 0.5);
		expect(left.frame).toBe(1);
		expect(right.frame).toBe(1);
		expect(left.x).toBeLessThan(right.x);
		// Symmetric to the quarter: the near edge is now on the left.
		const c = Math.SQRT1_2;
		expectCorners(g.faces[1], [...hand(-80 * c, -45, -80 * c), ...hand(80 * c, -45, 80 * c), ...hand(80 * c, 45, 80 * c), ...hand(-80 * c, 45, -80 * c)]);
	});
});

describe('door3d', () => {
	it('opens A as two halves hinged on the frame edges, B still behind', () => {
		for (const [width, height] of SIZES) {
			for (const progress of [0.25, 0.5, 0.75]) {
				const g = transition3dGeometry('door3d', progress, width, height);
				const [back, left, right] = g.faces;
				expect([back.frame, left.frame, right.frame]).toEqual([1, 0, 0]);
				expect([back.visible, left.visible, right.visible]).toEqual([true, true, true]);
				expect(back.corners).toEqual(FULL);
				expect([left.u0, left.u1, right.u0, right.u1]).toEqual([0, 0.5, 0.5, 1]);
				// Hinges stay on the frame edges, in the frame plane.
				expect([left.corners[0], left.corners[2], left.corners[9], left.corners[11]]).toEqual([0, 1, 0, 1]);
				expect(right.corners[3]).toBeCloseTo(1, 12);
				expect(right.corners[5]).toBe(1);
				// Each door stays in its own half and its free edge comes towards the viewer.
				for (let corner = 0; corner < 4; corner++) {
					expect(left.corners[corner * 3] as number).toBeLessThan(0.5);
					expect(right.corners[corner * 3] as number).toBeGreaterThan(0.5);
				}
				expect(left.corners[5] as number).toBeLessThan(1);
				expect(right.corners[2] as number).toBeLessThan(1);
				// B shows in the gap at the centre; the doors cover the outer columns.
				const centre = transition3dPixel(g, 0.5, 0.5);
				expect([centre.face, centre.frame]).toEqual([0, 1]);
				expect(centre.x).toBeCloseTo(0.5, 12);
				const outer = transition3dPixel(g, 0.02, 0.5);
				expect([outer.face, outer.frame]).toEqual([1, 0]);
				expect(transition3dPixel(g, 0.98, 0.5).face).toBe(2);
			}
		}
	});

	it('hand-computed free edge half-way (16:9)', () => {
		const g = transition3dGeometry('door3d', 0.5, 160, 90);
		const c = Math.SQRT1_2;
		const free = hand(-80 + 80 * c, -45, -80 * c);
		expectCorners(g.faces[1], [...hand(-80, -45, 0), ...free, ...hand(-80 + 80 * c, 45, -80 * c), ...hand(-80, 45, 0)]);
		expect(free[0]).toBeCloseTo(0.5 - (80 - 80 * c) / ((240 - 80 * c) / 240) / 160, 12);
		// The right door mirrors the left one.
		const right = g.faces[2].corners;
		expect(right[0]).toBeCloseTo(1 - (free[0] as number), 12);
		expect(right[1]).toBeCloseTo(free[1] as number, 12);
		expect(right[2]).toBeCloseTo(free[2] as number, 12);
	});
});

describe('mixTransition3dPixel', () => {
	it('reads the covering frame, darkens its premultiplied RGB and leaves the rest transparent', () => {
		const a = (): [number, number, number, number] => [0.5, 0.25, 0, 0.5];
		const b = (): [number, number, number, number] => [0, 0, 1, 1];
		expect(mixTransition3dPixel({ face: -1, frame: 0, x: 0, y: 0, shade: 1 }, a, b)).toEqual([0, 0, 0, 0]);
		expect(mixTransition3dPixel({ face: 0, frame: 0, x: 0, y: 0, shade: 0.5 }, a, b)).toEqual([0.25, 0.125, 0, 0.5]);
		expect(mixTransition3dPixel({ face: 1, frame: 1, x: 0, y: 0, shade: 1 }, a, b)).toEqual([0, 0, 1, 1]);
	});

	it('cube3d and flip3d cover one unbroken span per row (no gap along the shared edge)', () => {
		for (const [kind, progress] of [
			['cube3d', 0.3],
			['cube3d', 0.5],
			['flip3d', 0.3],
			['flip3d', 0.8]
		] as const) {
			const g = transition3dGeometry(kind, progress, 160, 90);
			const row = Array.from({ length: 160 }, (_, x) => transition3dPixel(g, (x + 0.5) / 160, 0.5).face);
			const first = row.findIndex((face) => face >= 0);
			const last = row.length - 1 - [...row].reverse().findIndex((face) => face >= 0);
			expect(first, `${kind} at ${progress}`).toBeGreaterThanOrEqual(0);
			expect(row.slice(first, last + 1).every((face) => face >= 0), `${kind} at ${progress}`).toBe(true);
		}
	});
});
