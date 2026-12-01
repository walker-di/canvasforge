/**
 * Reference geometry of the 3D scene transitions (CF-302, plan 2.3):
 * `cube3d`, `flip3d` and `door3d`.
 *
 * Every renderer (the Pixi `TransitionMesh3d` in GLSL and WGSL, and future
 * exporters) draws exactly this; the renderer tests compare its pixels with
 * {@link transition3dPixel}. Like the 2D kinds (see `transition.ts`), the
 * model works on two frames that are already drawn, **A** (the outgoing
 * scene) and **B** (the incoming scene at local time 0), both premultiplied
 * RGBA.
 *
 * ## Space and camera
 *
 * Positions are in output px (the renderer's CSS px, never device px) with
 * the origin at the centre of the frame: `x` to the right, `y` down, `z` away
 * from the viewer. The frame plane is `z = 0`. A pinhole camera sits at
 * `(0, 0, -D)` looking along `+z`, with
 * `D = TRANSITION_3D_CAMERA_DISTANCE * max(width, height)`: the camera
 * distance is a fixed multiple of the frame's larger side, so the larger side
 * always spans the same field of view (2 * atan(1 / 3), about 36.9 degrees)
 * and the look is the same at every size, resolution and export scale (only
 * the aspect ratio changes it). A point `(x, y, z)` projects to output px
 * `(x / w, y / w)` with `w = (D + z) / D`, so anything in the frame plane
 * (`w = 1`) lands exactly where it is: at progress 0 and 1 the frame shows A
 * and B exactly, full frame, without any perspective distortion.
 *
 * ## Faces
 *
 * Each scene is drawn on flat rectangular faces (cards). A face shows a
 * rectangle of its frame (`u0..u1` x `v0..v1` in frame UV; the whole frame,
 * or one half for a door) and is described by its four corners in that order:
 * `(u0, v0)`, `(u1, v0)`, `(u1, v1)`, `(u0, v1)`. For each corner the
 * geometry gives its camera-space position in output px and its projection:
 * output UV `x`, `y` (0..1 over the frame, `y` from the top) and the
 * perspective divisor `w`. A renderer draws the corner at clip position
 * `(clip(x, y) * w, 0, w)`, which makes the GPU interpolate the frame UV
 * perspective-correctly (the same result as {@link transition3dPixel}).
 *
 * Faces are listed in draw order (back to front). A face whose front side
 * looks away from the camera is culled (`visible = false`). Faces are opaque
 * cards: a face's pixel **replaces** what is behind it, also where its scene
 * is transparent, so progress 0 is A exactly even where A is transparent.
 * Where no face covers a pixel, the output is **transparent** (premultiplied
 * `0, 0, 0, 0`), like a slide's uncovered corner. Each face has a
 * `shade`: its colour (premultiplied RGB, never alpha) is multiplied by
 * `1 - TRANSITION_3D_SHADE * (1 - cos(tilt))`, `tilt` being the angle the
 * face has turned away from facing the viewer; a face facing the viewer is
 * not darkened (shade exactly 1), an edge-on face is darkened by
 * {@link TRANSITION_3D_SHADE}.
 *
 * ## Looks (`p` is the eased progress, default easing `ease_in_out`)
 *
 * - **cube3d**: A and B are adjacent faces of a box as wide and as deep as
 *   the frame (and as high), with A's face in the frame plane and B's on the
 *   box's right side. The box turns 90 degrees (`90 * p`) about its vertical
 *   axis (through the frame's centre line, `width / 2` behind the frame
 *   plane), always the same way: A swings away to the left while B comes in
 *   from the right. The schema has no direction for this kind, so it is
 *   fixed. Half-way, both faces are 45 degrees from the viewer; the front
 *   edge (their shared edge) comes towards the viewer and the box's outer
 *   edges recede, leaving transparent wedges at the left and right edges of
 *   the frame.
 * - **flip3d**: one card in the frame plane, A on the front and B on the
 *   back, turns 180 degrees (`180 * p`) about the frame's vertical centre
 *   line, its right edge coming towards the viewer and moving left. A shows
 *   while `p < 0.5`, B (not mirrored) while `p > 0.5`; at exactly 0.5 the card
 *   is edge-on and covers no pixel. The parts of the frame the card does not
 *   cover are transparent.
 * - **door3d**: B lies still in the frame plane, full frame, behind A. A
 *   splits down the middle into two doors: the left half hinged on the
 *   frame's left edge, the right half on the right edge. Both swing open
 *   towards the viewer by `90 * p` degrees, so they grow as their free edges
 *   come closer and leave the frame entirely at `p = 1`, revealing B. Nothing
 *   is transparent but what is transparent in A or B.
 */
import type { Transition } from './types.js';

/** The kinds drawn as a perspective-projected mesh, rather than by the 2D transition shader. */
export const TRANSITION_3D_KINDS = ['cube3d', 'flip3d', 'door3d'] as const;
export type Transition3dKind = (typeof TRANSITION_3D_KINDS)[number];
/** A transition drawn as a perspective-projected mesh. */
export type Transition3d = Exclude<Transition, { kind: 'cut' }> & { kind: Transition3dKind };

/** Camera distance from the frame plane, in units of the frame's larger side (see the module comment). */
export const TRANSITION_3D_CAMERA_DISTANCE = 1.5;
/** How much a face turned edge-on is darkened (see the module comment); 0 would disable shading. */
export const TRANSITION_3D_SHADE = 0.3;
/** Most faces any 3D kind draws (door3d: B and two doors). */
export const TRANSITION_3D_MAX_FACES = 3;

/** Whether `transition` is one of the 3D kinds. */
export function isTransition3d(transition: Transition): transition is Transition3d {
	return (TRANSITION_3D_KINDS as readonly string[]).includes(transition.kind);
}

/** One face of a 3D transition (see the module comment). */
export interface Transition3dFace {
	/** Which frame the face shows: 0 = A (outgoing), 1 = B (incoming). */
	frame: 0 | 1;
	/** Whether the face is drawn (its front side faces the camera and it has an area). */
	visible: boolean;
	/** Rectangle of the frame the face shows, in frame UV. */
	u0: number;
	v0: number;
	u1: number;
	v1: number;
	/** Camera-space corners in output px, `x, y, z` per corner, in the order `(u0, v0)`, `(u1, v0)`, `(u1, v1)`, `(u0, v1)`. */
	points: number[];
	/** Projected corners, `x, y, w` per corner in the same order: output UV (0..1, `y` from the top) and the perspective divisor. */
	corners: number[];
	/** Multiplier of the face's premultiplied RGB (1 = not darkened). */
	shade: number;
}

/** The faces of a 3D transition at one progress, from {@link transition3dGeometry}. */
export interface Transition3dGeometry {
	kind: Transition3dKind;
	/** Eased progress, clamped to `0..1`. */
	progress: number;
	/** Output size in output px. */
	widthPx: number;
	heightPx: number;
	/** Camera distance from the frame plane, in output px. */
	cameraPx: number;
	/** Number of faces of the kind (2 for cube3d and flip3d, 3 for door3d); `faces` beyond it are unused and invisible. */
	faceCount: number;
	/** Faces in draw order, back to front. */
	faces: [Transition3dFace, Transition3dFace, Transition3dFace];
}

function emptyFace(): Transition3dFace {
	return { frame: 0, visible: false, u0: 0, v0: 0, u1: 1, v1: 1, points: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], corners: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], shade: 1 };
}

/** Darkening of a face turned `tilt` radians away from the viewer. */
function shadeOf(tilt: number): number {
	return tilt === 0 ? 1 : 1 - TRANSITION_3D_SHADE * (1 - Math.cos(tilt));
}

/**
 * Set `face` from its origin corner `(ox, oy, oz)` relative to `(cx, 0, cz)`,
 * its edge vectors along `u` and `v` (also relative, before rotation), all
 * turned by `angle` about the vertical axis through `(cx, 0, cz)`; then
 * project it with camera distance `d`. The rotation takes `+x` towards `-z`
 * (towards the viewer) for a positive angle: `x' = x cos + z sin`,
 * `z' = -x sin + z cos`.
 */
function placeFace(
	face: Transition3dFace,
	geometry: Transition3dGeometry,
	cx: number,
	cz: number,
	angle: number,
	ox: number,
	oy: number,
	oz: number,
	ux: number,
	uz: number,
	vy: number
): void {
	const cos = angle === 0 ? 1 : Math.cos(angle);
	const sin = angle === 0 ? 0 : Math.sin(angle);
	const rx = (x: number, z: number): number => cx + x * cos + z * sin;
	const rz = (x: number, z: number): number => cz - x * sin + z * cos;
	const points = face.points;
	// Corners (0,0), (1,0), (1,1), (0,1) in face units; only `u` moves in x/z, only `v` in y.
	for (let corner = 0; corner < 4; corner++) {
		const s = corner === 1 || corner === 2 ? 1 : 0;
		const t = corner >= 2 ? 1 : 0;
		const x = ox + s * ux;
		const z = oz + s * uz;
		points[corner * 3] = rx(x, z);
		points[corner * 3 + 1] = oy + t * vy;
		points[corner * 3 + 2] = rz(x, z);
	}
	const d = geometry.cameraPx;
	const width = geometry.widthPx;
	const height = geometry.heightPx;
	const corners = face.corners;
	for (let corner = 0; corner < 4; corner++) {
		const w = (d + (points[corner * 3 + 2] as number)) / d;
		corners[corner * 3] = (points[corner * 3] as number) / w / width + 0.5;
		corners[corner * 3 + 1] = (points[corner * 3 + 1] as number) / w / height + 0.5;
		corners[corner * 3 + 2] = w;
	}
	// Culling: the face's front side (u x v points away from the viewer for an unturned face) must face the camera.
	const ex = (points[3] as number) - (points[0] as number);
	const ey = (points[4] as number) - (points[1] as number);
	const ez = (points[5] as number) - (points[2] as number);
	const fx = (points[9] as number) - (points[0] as number);
	const fy = (points[10] as number) - (points[1] as number);
	const fz = (points[11] as number) - (points[2] as number);
	const nx = ey * fz - ez * fy;
	const ny = ez * fx - ex * fz;
	const nz = ex * fy - ey * fx;
	const px = points[0] as number;
	const py = points[1] as number;
	const pz = (points[2] as number) + d;
	const dot = nx * px + ny * py + nz * pz;
	const scale = Math.hypot(nx, ny, nz) * Math.hypot(px, py, pz);
	// Relative threshold, so an edge-on face (flip3d at 0.5, a door at 90 degrees) is never drawn.
	face.visible = dot > 1e-9 * scale;
}

function setFace(face: Transition3dFace, frame: 0 | 1, u0: number, u1: number, shade: number): void {
	face.frame = frame;
	face.u0 = u0;
	face.u1 = u1;
	face.v0 = 0;
	face.v1 = 1;
	face.shade = shade;
}

/**
 * The faces of `kind` at eased `progress` for an output of `widthPx` x
 * `heightPx` output px (see the module comment for the looks). Writes into
 * `out` when given and returns it; with `out`, nothing is allocated.
 *
 * At progress 0 (and below) the first face is A, full frame (`w = 1`, shade
 * 1) and any other face is invisible; at progress 1 (and above) only B is
 * visible, full frame. So both ends are exact for every kind.
 */
export function transition3dGeometry(
	kind: Transition3dKind,
	progress: number,
	widthPx: number,
	heightPx: number,
	out?: Transition3dGeometry
): Transition3dGeometry {
	const p = progress <= 0 ? 0 : progress >= 1 ? 1 : progress;
	const width = Math.max(1, widthPx);
	const height = Math.max(1, heightPx);
	const g = out ?? { kind, progress: 0, widthPx: 1, heightPx: 1, cameraPx: 1, faceCount: 2, faces: [emptyFace(), emptyFace(), emptyFace()] };
	g.kind = kind;
	g.progress = p;
	g.widthPx = width;
	g.heightPx = height;
	g.cameraPx = TRANSITION_3D_CAMERA_DISTANCE * Math.max(width, height);
	g.faceCount = kind === 'door3d' ? 3 : 2;
	const [first, second, third] = g.faces;
	const hw = width / 2;
	const hh = height / 2;
	third.visible = false;
	if (p === 0 || p === 1) {
		// Exact ends: the frame itself, in the frame plane.
		const frame = p === 0 ? 0 : 1;
		setFace(first, frame, 0, 1, 1);
		placeFace(first, g, 0, 0, 0, -hw, -hh, 0, width, 0, height);
		second.visible = false;
		setFace(second, frame === 0 ? 1 : 0, 0, 1, 1);
		return g;
	}
	switch (kind) {
		case 'cube3d': {
			const angle = (Math.PI / 2) * p;
			// The box's vertical axis is `hw` behind the frame plane; A in front, B on the right side.
			setFace(first, 0, 0, 1, shadeOf(angle));
			placeFace(first, g, 0, hw, angle, -hw, -hh, -hw, width, 0, height);
			setFace(second, 1, 0, 1, shadeOf(Math.PI / 2 - angle));
			placeFace(second, g, 0, hw, angle, hw, -hh, -hw, 0, width, height);
			break;
		}
		case 'flip3d': {
			const angle = Math.PI * p;
			setFace(first, 0, 0, 1, shadeOf(angle));
			placeFace(first, g, 0, 0, angle, -hw, -hh, 0, width, 0, height);
			// The back: B's left edge starts at the card's right edge, so B is the right way round after half a turn.
			setFace(second, 1, 0, 1, shadeOf(Math.PI - angle));
			placeFace(second, g, 0, 0, angle, hw, -hh, 0, -width, 0, height);
			break;
		}
		case 'door3d': {
			const angle = (Math.PI / 2) * p;
			const shade = shadeOf(angle);
			setFace(first, 1, 0, 1, 1);
			placeFace(first, g, 0, 0, 0, -hw, -hh, 0, width, 0, height);
			// Left door: hinged at x = -hw, its free edge (the frame's centre line) swings towards the viewer.
			setFace(second, 0, 0, 0.5, shade);
			placeFace(second, g, -hw, 0, angle, 0, -hh, 0, hw, 0, height);
			// Right door: hinged at x = hw, turned the other way.
			setFace(third, 0, 0.5, 1, shade);
			placeFace(third, g, hw, 0, -angle, -hw, -hh, 0, hw, 0, height);
			break;
		}
	}
	return g;
}

/** Determinant of the 3x3 matrix with columns `a`, `b`, `q`: `a . (b x q)`. */
function det3(ax: number, ay: number, az: number, bx: number, by: number, bz: number, qx: number, qy: number, qz: number): number {
	return ax * (by * qz - bz * qy) - bx * (ay * qz - az * qy) + qx * (ay * bz - az * by);
}

/** Which face covers one output pixel, from {@link transition3dPixel}. */
export interface Transition3dSample {
	/** Index of the covering face in {@link Transition3dGeometry.faces}, or -1 where none does (transparent). */
	face: number;
	/** The face's frame: 0 = A, 1 = B (meaningless when `face` is -1). */
	frame: 0 | 1;
	/** Sample position in that frame (frame UV). */
	x: number;
	y: number;
	/** Multiplier of the sample's premultiplied RGB. */
	shade: number;
}

/**
 * Inverse mapping: which face covers the output pixel at output UV
 * `(u, v)` and where in its frame it is sampled, by casting the camera ray
 * through the pixel onto each visible face's plane, front face first (the
 * last in draw order that is hit wins). A face covers face coordinates
 * `[0, 1)` on both axes. Writes into `out` when given and returns it.
 */
export function transition3dPixel(geometry: Transition3dGeometry, u: number, v: number, out?: Transition3dSample): Transition3dSample {
	const s = out ?? { face: -1, frame: 0, x: 0, y: 0, shade: 1 };
	s.face = -1;
	s.frame = 0;
	s.x = u;
	s.y = v;
	s.shade = 1;
	const d = geometry.cameraPx;
	// Ray from the camera (0, 0, -d) through the pixel on the frame plane.
	const rx = (u - 0.5) * geometry.widthPx;
	const ry = (v - 0.5) * geometry.heightPx;
	const rz = d;
	for (let index = geometry.faceCount - 1; index >= 0; index--) {
		const face = geometry.faces[index] as Transition3dFace;
		if (!face.visible) continue;
		const pts = face.points;
		const ox = pts[0] as number;
		const oy = pts[1] as number;
		const oz = pts[2] as number;
		const ex = (pts[3] as number) - ox;
		const ey = (pts[4] as number) - oy;
		const ez = (pts[5] as number) - oz;
		const fx = (pts[9] as number) - ox;
		const fy = (pts[10] as number) - oy;
		const fz = (pts[11] as number) - oz;
		// Solve o + s*e + t*f = camera + lambda*r, i.e. s*e + t*f - lambda*r = camera - o (Cramer's rule).
		const cx = -ox;
		const cy = -oy;
		const cz = -d - oz;
		const det = det3(ex, ey, ez, fx, fy, fz, -rx, -ry, -rz);
		if (det === 0) continue;
		const fs = det3(cx, cy, cz, fx, fy, fz, -rx, -ry, -rz) / det;
		const ft = det3(ex, ey, ez, cx, cy, cz, -rx, -ry, -rz) / det;
		const lambda = det3(ex, ey, ez, fx, fy, fz, cx, cy, cz) / det;
		if (!(fs >= 0 && fs < 1 && ft >= 0 && ft < 1 && lambda > 0)) continue;
		s.face = index;
		s.frame = face.frame;
		s.x = face.u0 + fs * (face.u1 - face.u0);
		s.y = face.v0 + ft * (face.v1 - face.v0);
		s.shade = face.shade;
		return s;
	}
	return s;
}

/**
 * The premultiplied output colour of one pixel from a {@link transition3dPixel}
 * sample: the covering face's frame read at the sample position, RGB times
 * the shade; transparent where no face covers the pixel.
 */
export function mixTransition3dPixel(
	sample: Transition3dSample,
	a: (u: number, v: number) => readonly [number, number, number, number],
	b: (u: number, v: number) => readonly [number, number, number, number]
): [number, number, number, number] {
	if (sample.face < 0) return [0, 0, 0, 0];
	const pixel = (sample.frame === 0 ? a : b)(sample.x, sample.y);
	return [pixel[0] * sample.shade, pixel[1] * sample.shade, pixel[2] * sample.shade, pixel[3]];
}
