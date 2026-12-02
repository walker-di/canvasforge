/**
 * A small synthetic animated glTF model (CF-308), built from code: no downloaded or third-party model.
 * Used by the Studio demo (`scripts/gen-demo-model.ts` writes `apps/studio/src/lib/demo-model.glb`)
 * and by the renderer-3d tests. Pure and deterministic (no randomness, no I/O), so it runs in Bun
 * and in the browser alike.
 *
 * The model: node "Rig" holds mesh "Gem" (a flat-shaded hexagonal bipyramid with per-face vertex
 * colours) and mesh "Orb" (a small yellow cube, 0.9 units off the gem's centre). Two clips, both 2 s
 * and linear:
 * - "Orbit": the gem turns once about Y while the orb circles it in the XY plane
 *   (right at 0 s, top at 0.5 s, left at 1 s, bottom at 1.5 s);
 * - "Pulse": the gem scales 1 → 1.35 → 1 and the orb stays put.
 */

/** Seconds every clip lasts. */
export const SYNTHETIC_CLIP_SECONDS = 2;
/** Clip names, in file order. */
export const SYNTHETIC_CLIPS = ['Orbit', 'Pulse'] as const;
/** Orb positions of clip "Orbit" (rig space) at 0, 0.5, 1, 1.5 and 2 s. */
export const SYNTHETIC_ORB_PATH: readonly (readonly [number, number, number])[] = [
	[0.9, 0, 0],
	[0, 0.9, 0],
	[-0.9, 0, 0],
	[0, -0.9, 0],
	[0.9, 0, 0]
];

type Vec3 = readonly [number, number, number];
type Rgb = readonly [number, number, number];

interface Mesh {
	positions: number[];
	normals: number[];
	colors: number[];
}

function sub(a: Vec3, b: Vec3): Vec3 {
	return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function normal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
	const u = sub(b, a);
	const v = sub(c, a);
	const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
	const length = Math.hypot(n[0], n[1], n[2]) || 1;
	return [n[0] / length, n[1] / length, n[2] / length];
}

/** Flat-shaded triangles (counter-clockwise from outside), one colour each. */
function triangles(list: readonly { a: Vec3; b: Vec3; c: Vec3; color: Rgb }[]): Mesh {
	const mesh: Mesh = { positions: [], normals: [], colors: [] };
	for (const { a, b, c, color } of list) {
		const n = normal(a, b, c);
		for (const p of [a, b, c]) {
			mesh.positions.push(...p);
			mesh.normals.push(...n);
			mesh.colors.push(...color);
		}
	}
	return mesh;
}

/** Hexagonal bipyramid: ring radius 0.6 at y = 0, apexes at y = ±0.8. */
function gem(): Mesh {
	const palette: Rgb[] = [
		[0.95, 0.35, 0.45],
		[0.3, 0.85, 0.9],
		[0.35, 0.8, 0.55],
		[0.3, 0.65, 0.98],
		[0.62, 0.45, 0.95],
		[0.95, 0.55, 0.85]
	];
	const ring: Vec3[] = [];
	for (let i = 0; i < 6; i++) {
		const angle = (i * Math.PI) / 3;
		ring.push([0.6 * Math.cos(angle), 0, -0.6 * Math.sin(angle)]);
	}
	const top: Vec3 = [0, 0.8, 0];
	const bottom: Vec3 = [0, -0.8, 0];
	const list: { a: Vec3; b: Vec3; c: Vec3; color: Rgb }[] = [];
	for (let i = 0; i < 6; i++) {
		const p = ring[i] as Vec3;
		const q = ring[(i + 1) % 6] as Vec3;
		const color = palette[i] as Rgb;
		list.push({ a: p, b: q, c: top, color });
		list.push({ a: q, b: p, c: bottom, color: [color[0] * 0.7, color[1] * 0.7, color[2] * 0.7] });
	}
	return triangles(list);
}

/** Cube of side 0.3 centred on the origin, one colour. */
function orb(): Mesh {
	const h = 0.15;
	const color: Rgb = [1, 0.9, 0.1];
	const v = (x: number, y: number, z: number): Vec3 => [x * h, y * h, z * h];
	const quads: Vec3[][] = [
		[v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1)],
		[v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1), v(-1, -1, -1)],
		[v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1)],
		[v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)],
		[v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)],
		[v(1, -1, -1), v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1)]
	];
	const list: { a: Vec3; b: Vec3; c: Vec3; color: Rgb }[] = [];
	for (const [a, b, c, d] of quads as [Vec3, Vec3, Vec3, Vec3][]) {
		list.push({ a, b, c, color }, { a, b: c, c: d, color });
	}
	return triangles(list);
}

/** Collects typed arrays into one 4-byte aligned buffer with views and accessors. */
class Builder {
	readonly chunks: Uint8Array[] = [];
	length = 0;
	readonly bufferViews: Record<string, unknown>[] = [];
	readonly accessors: Record<string, unknown>[] = [];

	add(data: Float32Array, type: 'SCALAR' | 'VEC3' | 'VEC4', minMax = false): number {
		const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		this.chunks.push(bytes);
		this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length });
		this.length += bytes.length;
		const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
		const accessor: Record<string, unknown> = { bufferView: this.bufferViews.length - 1, componentType: 5126, count: data.length / size, type };
		if (minMax) {
			const min = new Array<number>(size).fill(Infinity);
			const max = new Array<number>(size).fill(-Infinity);
			for (let i = 0; i < data.length; i++) {
				const k = i % size;
				min[k] = Math.min(min[k] as number, data[i] as number);
				max[k] = Math.max(max[k] as number, data[i] as number);
			}
			accessor['min'] = min.map((x) => Math.fround(x));
			accessor['max'] = max.map((x) => Math.fround(x));
		}
		this.accessors.push(accessor);
		return this.accessors.length - 1;
	}

	bytes(): Uint8Array {
		const out = new Uint8Array(this.length);
		let offset = 0;
		for (const chunk of this.chunks) {
			out.set(chunk, offset);
			offset += chunk.length;
		}
		return out;
	}
}

function quatY(degrees: number): [number, number, number, number] {
	const half = (degrees * Math.PI) / 360;
	return [0, Math.sin(half), 0, Math.cos(half)];
}

/** The glTF JSON (with `buffers[0]` lacking a URI) and its binary buffer. */
function build(): { json: Record<string, unknown>; bin: Uint8Array } {
	const builder = new Builder();
	const primitive = (mesh: Mesh, material: number): Record<string, unknown> => ({
		attributes: {
			POSITION: builder.add(new Float32Array(mesh.positions), 'VEC3', true),
			NORMAL: builder.add(new Float32Array(mesh.normals), 'VEC3'),
			COLOR_0: builder.add(new Float32Array(mesh.colors), 'VEC3')
		},
		material,
		mode: 4
	});
	const gemPrimitive = primitive(gem(), 0);
	const orbPrimitive = primitive(orb(), 1);
	const times = [0, 0.5, 1, 1.5, 2];
	const time = builder.add(new Float32Array(times), 'SCALAR', true);
	const gemTurn = builder.add(new Float32Array([0, 90, 180, 270, 360].flatMap(quatY)), 'VEC4');
	const orbPath = builder.add(new Float32Array(SYNTHETIC_ORB_PATH.flat()), 'VEC3');
	const pulseTime = builder.add(new Float32Array([0, 1, 2]), 'SCALAR', true);
	const pulseScale = builder.add(new Float32Array([1, 1, 1, 1.35, 1.35, 1.35, 1, 1, 1]), 'VEC3');
	const json: Record<string, unknown> = {
		asset: { version: '2.0', generator: 'canvasforge scripts/synthetic-gltf.ts' },
		scene: 0,
		scenes: [{ name: 'Synthetic', nodes: [0] }],
		nodes: [
			{ name: 'Rig', children: [1, 2] },
			{ name: 'Gem', mesh: 0 },
			{ name: 'Orb', mesh: 1, translation: [...(SYNTHETIC_ORB_PATH[0] as Vec3)] }
		],
		meshes: [
			{ name: 'Gem', primitives: [gemPrimitive] },
			{ name: 'Orb', primitives: [orbPrimitive] }
		],
		materials: [
			{ name: 'Gem', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.1, roughnessFactor: 0.45 } },
			{ name: 'Orb', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.6 }, emissiveFactor: [0.25, 0.18, 0.02] }
		],
		animations: [
			{
				name: SYNTHETIC_CLIPS[0],
				samplers: [
					{ input: time, output: gemTurn, interpolation: 'LINEAR' },
					{ input: time, output: orbPath, interpolation: 'LINEAR' }
				],
				channels: [
					{ sampler: 0, target: { node: 1, path: 'rotation' } },
					{ sampler: 1, target: { node: 2, path: 'translation' } }
				]
			},
			{
				name: SYNTHETIC_CLIPS[1],
				samplers: [{ input: pulseTime, output: pulseScale, interpolation: 'LINEAR' }],
				channels: [{ sampler: 0, target: { node: 1, path: 'scale' } }]
			}
		],
		accessors: builder.accessors,
		bufferViews: builder.bufferViews,
		buffers: [{ byteLength: builder.length }]
	};
	return { json, bin: builder.bytes() };
}

function padded(bytes: Uint8Array, fill: number): Uint8Array {
	const length = Math.ceil(bytes.length / 4) * 4;
	if (length === bytes.length) return bytes;
	const out = new Uint8Array(length).fill(fill);
	out.set(bytes);
	return out;
}

/** The model as a binary glTF (`.glb`). Same bytes on every call. */
export function buildSyntheticGlb(): Uint8Array {
	const { json, bin } = build();
	const jsonChunk = padded(new TextEncoder().encode(JSON.stringify(json)), 0x20);
	const binChunk = padded(bin, 0);
	const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
	const out = new Uint8Array(total);
	const view = new DataView(out.buffer);
	view.setUint32(0, 0x46546c67, true); // "glTF"
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, jsonChunk.length, true);
	view.setUint32(16, 0x4e4f534a, true); // "JSON"
	out.set(jsonChunk, 20);
	const binStart = 20 + jsonChunk.length;
	view.setUint32(binStart, binChunk.length, true);
	view.setUint32(binStart + 4, 0x004e4942, true); // "BIN\0"
	out.set(binChunk, binStart + 8);
	return out;
}

/** The model as a single-file glTF (JSON text, buffer embedded as a base64 `data:` URI). */
export function buildSyntheticGltfText(): string {
	const { json, bin } = build();
	let binary = '';
	for (let i = 0; i < bin.length; i += 0x8000) binary += String.fromCharCode(...bin.subarray(i, i + 0x8000));
	(json['buffers'] as Record<string, unknown>[])[0] = { byteLength: bin.length, uri: `data:application/octet-stream;base64,${btoa(binary)}` };
	return JSON.stringify(json);
}
