// CF-308: the 3D bridge on its own (Three.js on SwiftShader WebGL): primitives against goldens, the
// synthetic animated glTF (scripts/synthetic-gltf.ts) at several times, OBJ, seek-order independence,
// material / camera / environment overrides, import limits and typed errors, disposal back to zero
// GPU memory, and WebGL context loss.
import { MODEL3D_PRIMITIVES } from '@canvasforge/core';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_CLIPS, buildSyntheticGlb, buildSyntheticGltfText } from '../../../scripts/synthetic-gltf.js';
import { Model3dError, type Model3dWarning } from '../src/index.js';
import { isSoftwareRasterizer } from '../src/bridge.js';
import { centroid, cleanupBridges, context, coverage, drawPixels, expectGolden, makeBridge, maxDifference, model, modelAsset, ssim } from './helpers.js';

afterEach(cleanupBridges);

const glb = buildSyntheticGlb();
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
/** The orb of the synthetic model is yellow (high red and green, low blue). */
const isOrb = (r: number, g: number, b: number, a: number): boolean => a > 200 && r > 200 && g > 170 && b < 150;

const OBJ = `# a square pyramid
o Pyramid
v -1 -1 -1
v 1 -1 -1
v 1 -1 1
v -1 -1 1
v 0 1 0
f 1 2 3
f 1 3 4
f 1 5 2
f 2 5 3
f 3 5 4
f 4 5 1
`;

describe('primitives (CF-308)', () => {
	for (const shape of MODEL3D_PRIMITIVES) {
		it(`draws the ${shape} like its golden`, async () => {
			const bridge = makeBridge();
			await bridge.prepare(model('m', { source: { kind: 'primitive', shape }, rotX: 20, rotY: 30 }), undefined, context());
			const frame = drawPixels(bridge, 'm', 0, 96, 96);
			// Centred, inside the box, transparent around it.
			expect(coverage(frame)).toBeGreaterThan(96 * 96 * 0.08);
			expect(frame.pixels[3]).toBe(0);
			expect(frame.pixels[frame.pixels.length - 1]).toBe(0);
			await expectGolden(`primitive-${shape}`, frame);
		});
	}

	it('draws every primitive lit by the room environment', async () => {
		const bridge = makeBridge();
		await bridge.prepare(model('m', { source: { kind: 'primitive', shape: 'torus' }, rotX: 50, environment: 'room' }), undefined, context());
		const room = drawPixels(bridge, 'm', 0, 96, 96);
		expect(bridge.stats().environment).toBe(true);
		await expectGolden('primitive-torus-room', room);
		await bridge.prepare(model('m', { source: { kind: 'primitive', shape: 'torus' }, rotX: 50, environment: 'none' }), undefined, context());
		const lights = drawPixels(bridge, 'm', 0, 96, 96);
		expect(ssim(room, lights)).toBeLessThan(0.99);
	});
});

describe('the synthetic animated glTF (CF-308, RF-14)', () => {
	const asset = modelAsset('gem');

	it('plays its first clip by scene time: the orb is right at 0 s, top at 0.5 s, left at 1 s', async () => {
		const bridge = makeBridge();
		await bridge.prepare(model('m', { source: { kind: 'asset', assetId: 'gem' }, width: 96, height: 96 }), asset, context({ gem: glb }));
		expect(bridge.info('m')).toMatchObject({ state: 'ready', clips: [...SYNTHETIC_CLIPS] });
		const frames = [0, 500, 1000].map((ms) => drawPixels(bridge, 'm', ms, 96, 96));
		const [right, top, left] = frames.map((frame) => centroid(frame, isOrb));
		expect(right && top && left).toBeTruthy();
		expect(right!.x).toBeGreaterThan(56);
		expect(top!.y).toBeLessThan(40);
		expect(left!.x).toBeLessThan(40);
		for (const [index, frame] of frames.entries()) await expectGolden(`gltf-orbit-${index}`, frame);
	});

	it('draws the same frame for a time whatever was drawn before (seek-order independence)', async () => {
		const node = model('m', { source: { kind: 'asset', assetId: 'gem' }, autoSpin: { axis: 'x', degPerSec: 45 } });
		const forward = makeBridge();
		await forward.prepare(node, asset, context({ gem: glb }));
		const times = [0, 250, 700, 1300, 2600];
		const inOrder = new Map(times.map((ms) => [ms, drawPixels(forward, 'm', ms)]));
		const shuffled = makeBridge();
		await shuffled.prepare(node, asset, context({ gem: glb }));
		for (const ms of [2600, 700, 0, 1300, 250, 700, 2600]) expect(maxDifference(drawPixels(shuffled, 'm', ms), inOrder.get(ms)!), `frame at ${ms} ms`).toBe(0);
	});

	it('loops the clip, picks the clip by name and warns once about a missing one', async () => {
		const warnings: (Model3dWarning & { nodeId: string })[] = [];
		const bridge = makeBridge({ onWarning: (warning) => warnings.push(warning) });
		const node = model('m', { source: { kind: 'asset', assetId: 'gem' } });
		await bridge.prepare(node, asset, context({ gem: glb }));
		expect(maxDifference(drawPixels(bridge, 'm', 2500), drawPixels(bridge, 'm', 500))).toBeLessThanOrEqual(2);
		const orbit = drawPixels(bridge, 'm', 1000);
		await bridge.prepare({ ...node, clipName: 'Pulse' }, asset, context({ gem: glb }));
		const pulse = drawPixels(bridge, 'm', 1000);
		expect(coverage(pulse)).toBeGreaterThan(coverage(orbit));
		await bridge.prepare({ ...node, clipName: 'Nope' }, asset, context({ gem: glb }));
		const rest = drawPixels(bridge, 'm', 1000);
		drawPixels(bridge, 'm', 1200);
		expect(warnings.map((warning) => [warning.nodeId, warning.code])).toEqual([['m', 'clip_missing']]);
		// The rest pose: the orb back at the right, whatever the previous clip left.
		expect(centroid(rest, isOrb)!.x).toBeGreaterThan(40);
	});

	it('reads the single-file glTF like the GLB', async () => {
		const bridge = makeBridge();
		await bridge.prepare(model('a', { source: { kind: 'asset', assetId: 'glb' } }), modelAsset('glb'), context({ glb }));
		await bridge.prepare(model('b', { source: { kind: 'asset', assetId: 'text' } }), modelAsset('text', 'model/gltf+json', 'asset:text.gltf'), context({ text: utf8(buildSyntheticGltfText()) }));
		expect(maxDifference(drawPixels(bridge, 'a', 300), drawPixels(bridge, 'b', 300))).toBe(0);
	});
});

describe('OBJ and overrides (CF-308, RF-14)', () => {
	it('draws an OBJ with standard materials and applies the node material override', async () => {
		const bridge = makeBridge();
		const node = model('m', { source: { kind: 'asset', assetId: 'obj' }, rotX: 15, rotY: 30, width: 96, height: 96 });
		const ctx = context({ obj: utf8(OBJ) });
		await bridge.prepare(node, modelAsset('obj', 'model/obj', 'asset:pyramid.obj'), ctx);
		expect(bridge.info('m')).toMatchObject({ state: 'ready', triangles: 6, clips: [] });
		const plain = drawPixels(bridge, 'm', 0, 96, 96);
		await expectGolden('obj-pyramid', plain);
		await bridge.prepare({ ...node, material: { color: '#ff2020' } }, modelAsset('obj', 'model/obj', 'asset:pyramid.obj'), ctx);
		const red = centroid(drawPixels(bridge, 'm', 0, 96, 96), (r, g, b, a) => a > 200 && r > 120 && g < 60 && b < 60);
		expect(red?.count ?? 0).toBeGreaterThan(500);
		await bridge.prepare({ ...node, material: { wireframe: true } }, modelAsset('obj', 'model/obj', 'asset:pyramid.obj'), ctx);
		const wire = drawPixels(bridge, 'm', 0, 96, 96);
		expect(coverage(wire)).toBeLessThan(coverage(plain) / 2);
		// Removing the override restores the original material.
		await bridge.prepare(node, modelAsset('obj', 'model/obj', 'asset:pyramid.obj'), ctx);
		expect(maxDifference(drawPixels(bridge, 'm', 0, 96, 96), plain)).toBe(0);
		expect(ctx.calls).toEqual(['obj']);
	});

	it('follows camera fov and distance, rotation keyframes and auto-spin', async () => {
		const bridge = makeBridge();
		const node = model('m', { rotY: 20 });
		await bridge.prepare(node, undefined, context());
		const near = coverage(drawPixels(bridge, 'm', 0));
		await bridge.prepare({ ...node, camera: { fov: 35, distance: 8 } }, undefined, context());
		const far = coverage(drawPixels(bridge, 'm', 0));
		expect(far).toBeLessThan(near * 0.5);
		await bridge.prepare({ ...node, camera: { fov: 70, distance: 4 } }, undefined, context());
		expect(coverage(drawPixels(bridge, 'm', 0))).toBeLessThan(near);
		// Auto-spin 90 deg/s about Y for 1 s equals rotY 110 at 0 s.
		await bridge.prepare({ ...node, autoSpin: { axis: 'y', degPerSec: 90 } }, undefined, context());
		const spun = drawPixels(bridge, 'm', 1000);
		await bridge.prepare({ ...node, rotY: 110 }, undefined, context());
		expect(maxDifference(spun, drawPixels(bridge, 'm', 0))).toBeLessThanOrEqual(1);
		// Keyframed rotation.
		const keyed = { ...node, rotY: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 110 }] } };
		await bridge.prepare(keyed, undefined, context());
		expect(maxDifference(drawPixels(bridge, 'm', 1000), spun)).toBeLessThanOrEqual(1);
	});

	it('keeps the aspect of the node box', async () => {
		const bridge = makeBridge();
		await bridge.prepare(model('m', { width: 128, height: 64, source: { kind: 'primitive', shape: 'crystal' } }), undefined, context());
		const wide = drawPixels(bridge, 'm', 0, 128, 64);
		const box = centroid(wide, (_r, _g, _b, a) => a > 16)!;
		expect(box.x).toBeGreaterThan(60);
		expect(box.x).toBeLessThan(68);
		// The crystal is as wide as it is tall on screen, so it covers well under half of a 2:1 frame's width.
		let minX = Infinity;
		let maxX = -Infinity;
		for (let y = 0; y < wide.height; y++) for (let x = 0; x < wide.width; x++) if ((wide.pixels[(y * wide.width + x) * 4 + 3] as number) > 16) [minX, maxX] = [Math.min(minX, x), Math.max(maxX, x)];
		expect(maxX - minX).toBeLessThan(64);
	});
});

describe('limits and errors (CF-308)', () => {
	async function failure(bytes: Uint8Array, options: Parameters<typeof makeBridge>[0] = {}, mime = 'model/gltf-binary', src = 'asset:x.glb'): Promise<Model3dError | undefined> {
		const bridge = makeBridge(options);
		await bridge.prepare(model('m', { source: { kind: 'asset', assetId: 'x' } }), modelAsset('x', mime, src), context({ x: bytes }));
		expect(bridge.draw('m', 0, { width: 32, height: 32 })).toBeUndefined();
		const error = bridge.info('m')?.error;
		expect(bridge.errors()).toEqual(error ? [{ nodeId: 'm', error }] : []);
		return error;
	}

	function gltfWith(patch: (json: Record<string, unknown>) => void): Uint8Array {
		const json = JSON.parse(buildSyntheticGltfText()) as Record<string, unknown>;
		patch(json);
		return utf8(JSON.stringify(json));
	}

	it('refuses files over the size limit, with too many triangles, or of another format', async () => {
		expect((await failure(glb, { limits: { maxBytes: 1000 } }))?.code).toBe('too_large');
		expect((await failure(glb, { limits: { maxTriangles: 20 } }))?.code).toBe('too_complex');
		expect((await failure(utf8('hello, world'), {}, 'text/plain', 'asset:x.txt'))?.code).toBe('unsupported');
		expect((await failure(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 40, 0, 0, 0])))?.code).toBe('parse');
	});

	it('refuses an OBJ whose face names a vertex the file does not have (NaN positions), without console errors', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		try {
			const broken = utf8('v -1 -1 0\nv 1 -1 0\nv 0 1 0\nf 1 2 3\nf 1 2 99\n');
			expect((await failure(broken, {}, 'model/obj', 'asset:x.obj'))?.code).toBe('parse');
			await expect(makeBridge().probe(broken, { name: 'x.obj' })).rejects.toMatchObject({ code: 'parse' });
			// Without the bad face it draws.
			const bridge = makeBridge();
			await bridge.prepare(model('m', { source: { kind: 'asset', assetId: 'x' } }), modelAsset('x', 'model/obj', 'asset:x.obj'), context({ x: utf8('v -1 -1 0\nv 1 -1 0\nv 0 1 0\nf 1 2 3\n') }));
			expect(coverage(drawPixels(bridge, 'm', 0))).toBeGreaterThan(100);
			expect(errors).not.toHaveBeenCalled();
		} finally {
			errors.mockRestore();
		}
	});

	it('refuses glTF that refers to outside files or needs a decoder it was not given', async () => {
		const external = gltfWith((json) => {
			(json['buffers'] as { uri: string }[])[0]!.uri = 'https://example.invalid/gem.bin';
		});
		expect((await failure(external, {}, 'model/gltf+json', 'asset:x.gltf'))?.code).toBe('external_resource');
		const draco = gltfWith((json) => {
			json['extensionsUsed'] = ['KHR_draco_mesh_compression'];
		});
		expect((await failure(draco, {}, 'model/gltf+json', 'asset:x.gltf'))?.code).toBe('decoder_missing');
		const basis = gltfWith((json) => {
			json['extensionsRequired'] = ['KHR_texture_basisu'];
		});
		expect((await failure(basis, {}, 'model/gltf+json', 'asset:x.gltf'))?.message).toMatch(/basisPath/u);
	});

	it('reports a missing or unreadable asset', async () => {
		const bridge = makeBridge();
		await bridge.prepare(model('a', { source: { kind: 'asset', assetId: 'gone' } }), undefined, context());
		await bridge.prepare(model('b', { source: { kind: 'asset', assetId: 'x' } }), modelAsset('x'), context());
		expect(bridge.errors().map(({ nodeId, error }) => [nodeId, error.code])).toEqual([
			['a', 'missing_asset'],
			['b', 'load']
		]);
		expect(bridge.errors()[0]?.error).toBeInstanceOf(Model3dError);
	});

	it('warns over the triangle threshold and downscales big textures', async () => {
		const warnings: string[] = [];
		const bridge = makeBridge({ limits: { warnTriangles: 1, maxTextureSide: 16 }, onWarning: (warning) => warnings.push(warning.code) });
		await bridge.prepare(model('m', { source: { kind: 'asset', assetId: 'x' } }), modelAsset('x', 'model/gltf+json', 'asset:x.gltf'), context({ x: await texturedQuad(64) }));
		expect(bridge.info('m')?.state).toBe('ready');
		expect(warnings.sort()).toEqual(['many_triangles', 'texture_downscaled'].sort());
		expect(coverage(drawPixels(bridge, 'm', 0))).toBeGreaterThan(100);
		const probe = await bridge.probe(glb, { name: 'gem.glb' });
		expect(probe).toMatchObject({ format: 'glb', clips: [...SYNTHETIC_CLIPS], triangles: 24 });
		await expect(bridge.probe(utf8('nope'), { name: 'x.txt' })).rejects.toMatchObject({ code: 'unsupported' });
	});
});

describe('canvas sizing (CF-308 1080p frame budget)', () => {
	// Resizing the shared WebGL canvas waits for the GPU (about 2 ms each on an M1 Max), so with one resize
	// per node of another size, six 3D nodes of six sizes cost about 11 ms of a 16 ms frame. On a GPU the
	// canvas now keeps the largest node's size and each frame is copied out at the node's own size.
	const sized = [
		{ id: 'cube', side: 120, shape: 'cube' },
		{ id: 'torus', side: 72, shape: 'torus' },
		{ id: 'crystal', side: 96, shape: 'crystal' },
		{ id: 'mockup', side: 56, shape: 'mockup' }
	] as const;

	async function prepared(canvasSizing: 'shared' | 'fit') {
		const bridge = makeBridge({ canvasSizing });
		const ctx = context({ gem: glb });
		for (const { id, side, shape } of sized) await bridge.prepare(model(id, { width: side, height: side, source: { kind: 'primitive', shape }, rotX: 20, autoSpin: { axis: 'y', degPerSec: 90 }, environment: id === 'torus' ? 'room' : 'none' }), undefined, ctx);
		await bridge.prepare(model('gem', { width: 88, height: 64, source: { kind: 'asset', assetId: 'gem' }, environment: 'room' }), modelAsset('gem'), ctx);
		return bridge;
	}

	it('picks fit on a software rasteriser (this SwiftShader page) and shared on a GPU', () => {
		const bridge = makeBridge();
		expect(isSoftwareRasterizer(bridge.renderer.getContext())).toBe(true);
		expect(bridge.canvasSizing).toBe('fit');
		const fake = (renderer: string, unmasked?: string) =>
			({
				RENDERER: 0x1f01,
				getParameter: (name: number) => (name === 0x1f01 ? renderer : unmasked),
				getExtension: (name: string) => (name === 'WEBGL_debug_renderer_info' && unmasked !== undefined ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null)
			}) as unknown as WebGL2RenderingContext;
		expect(isSoftwareRasterizer(fake('WebKit WebGL', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version)'))).toBe(false);
		expect(isSoftwareRasterizer(fake('WebKit WebGL', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)'))).toBe(true);
		expect(isSoftwareRasterizer(fake('llvmpipe (LLVM 15.0.7, 256 bits)'))).toBe(true);
		expect(isSoftwareRasterizer(fake('Mesa Intel(R) UHD Graphics 620'))).toBe(false);
		expect(isSoftwareRasterizer(fake('Mozilla', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)'))).toBe(true);
		expect(isSoftwareRasterizer(fake('Mozilla', 'NVIDIA GeForce RTX 4090'))).toBe(false);
		// Masked and no debug extension: unknown counts as hardware.
		expect(isSoftwareRasterizer(fake('WebKit WebGL'))).toBe(false);
	});

	it('shared: nodes of different sizes draw without resizing the canvas, pixel for pixel as fit draws them', async () => {
		const fit = await prepared('fit');
		const shared = await prepared('shared');
		expect(shared.canvasSizing).toBe('shared');
		const nodes = [...sized.map(({ id, side }) => ({ id, width: side, height: side })), { id: 'gem', width: 88, height: 64 }];
		const setSize = vi.spyOn(shared.renderer, 'setSize');
		for (const [frame, ms] of [0, 250, 900].entries()) {
			for (const { id, width, height } of nodes) {
				const expected = drawPixels(fit, id, ms, width, height);
				const actual = drawPixels(shared, id, ms, width, height);
				expect([actual.width, actual.height], id).toEqual([width, height]);
				expect(coverage(actual), id).toBeGreaterThan(100);
				expect(maxDifference(actual, expected), `${id} at ${ms} ms`).toBeLessThanOrEqual(1);
			}
			// The canvas grows while the first frame meets bigger nodes, then never changes size again.
			if (frame === 0) setSize.mockClear();
		}
		expect(setSize).not.toHaveBeenCalled();
		expect([shared.canvas.width, shared.canvas.height]).toEqual([120, 120]);
		// The largest node gone, the canvas shrinks to the largest held one on the next draw.
		shared.dispose('cube');
		drawPixels(shared, 'torus', 0, 72, 72);
		expect([shared.canvas.width, shared.canvas.height]).toEqual([96, 96]);
		for (const { id } of nodes) shared.dispose(id);
		expect(shared.stats()).toEqual({ nodes: 0, geometries: 0, textures: 0, environment: false, contextLost: false });
	});
});

describe('resources (CF-308)', () => {
	it('returns renderer.info.memory to zero when every node is disposed, and shares one environment map', async () => {
		const bridge = makeBridge();
		const ctx = context({ gem: glb, obj: utf8(OBJ), tex: await texturedQuad(32) });
		const nodes = [
			model('cube', { environment: 'room' }),
			model('torus', { source: { kind: 'primitive', shape: 'torus' }, environment: 'room' }),
			model('mockup', { source: { kind: 'primitive', shape: 'mockup' } }),
			model('gem', { source: { kind: 'asset', assetId: 'gem' }, environment: 'room' }),
			model('obj', { source: { kind: 'asset', assetId: 'obj' } }),
			model('tex', { source: { kind: 'asset', assetId: 'tex' } })
		];
		const assets = { gem: modelAsset('gem'), obj: modelAsset('obj', 'model/obj', 'asset:a.obj'), tex: modelAsset('tex', 'model/gltf+json', 'asset:t.gltf') };
		for (const node of nodes) await bridge.prepare(node, node.source.kind === 'asset' ? assets[node.source.assetId as keyof typeof assets] : undefined, ctx);
		for (const node of nodes) drawPixels(bridge, node.id, 400);
		const busy = bridge.stats();
		expect(busy).toMatchObject({ nodes: 6, environment: true });
		expect(busy.geometries).toBeGreaterThan(6);
		expect(busy.textures).toBeGreaterThanOrEqual(2);
		// Re-preparing with a new source releases the old model first.
		await bridge.prepare({ ...nodes[0]!, source: { kind: 'primitive', shape: 'crystal' } }, undefined, ctx);
		for (const node of nodes) bridge.dispose(node.id);
		bridge.dispose('cube');
		expect(bridge.stats()).toEqual({ nodes: 0, geometries: 0, textures: 0, environment: false, contextLost: false });
		// Usable again afterwards.
		await bridge.prepare(nodes[0]!, undefined, ctx);
		expect(coverage(drawPixels(bridge, 'cube', 0))).toBeGreaterThan(100);
	});

	it('destroy() releases the models it still holds: geometries, materials, textures and their bitmaps, animation mixers', async () => {
		// three's renderer.dispose() drops its own GPU buffers and zeroes renderer.info.memory without disposing the
		// objects, so the counters cannot show this: spy on the objects' own release instead.
		const geometryDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
		const materialDispose = vi.spyOn(THREE.Material.prototype, 'dispose');
		const textureDispose = vi.spyOn(THREE.Texture.prototype, 'dispose');
		const bitmapClose = vi.spyOn(ImageBitmap.prototype, 'close');
		const uncacheRoot = vi.spyOn(THREE.AnimationMixer.prototype, 'uncacheRoot');
		try {
			const bridge = makeBridge();
			const ctx = context({ gem: glb, obj: utf8(OBJ), tex: await texturedQuad(32) });
			await bridge.prepare(model('gem', { source: { kind: 'asset', assetId: 'gem' } }), modelAsset('gem'), ctx);
			await bridge.prepare(model('obj', { source: { kind: 'asset', assetId: 'obj' } }), modelAsset('obj', 'model/obj', 'asset:a.obj'), ctx);
			await bridge.prepare(model('tex', { source: { kind: 'asset', assetId: 'tex' } }), modelAsset('tex', 'model/gltf+json', 'asset:t.gltf'), ctx);
			for (const id of ['gem', 'obj', 'tex']) drawPixels(bridge, id, 400);
			const { geometries, textures } = bridge.stats();
			expect(textures).toBeGreaterThanOrEqual(1);
			for (const spy of [geometryDispose, materialDispose, textureDispose, bitmapClose, uncacheRoot]) spy.mockClear();

			bridge.destroy();
			expect(new Set(geometryDispose.mock.contexts).size, 'geometries disposed').toBeGreaterThanOrEqual(geometries);
			expect(new Set(materialDispose.mock.contexts).size, 'materials disposed').toBeGreaterThanOrEqual(3);
			expect(new Set(textureDispose.mock.contexts).size, 'textures disposed').toBeGreaterThanOrEqual(textures);
			expect(bitmapClose, 'texture bitmaps closed').toHaveBeenCalled();
			expect(uncacheRoot, 'the GLB mixer let go of its root').toHaveBeenCalledTimes(1);
			expect(bridge.stats()).toMatchObject({ nodes: 0, environment: false });
		} finally {
			vi.restoreAllMocks();
		}
	});

	it('draws nothing while the WebGL context is lost and draws again once restored, telling the host', async () => {
		const onContextRestored = vi.fn();
		const bridge = makeBridge({ onContextRestored });
		await bridge.prepare(model('m', { environment: 'room' }), undefined, context());
		const before = drawPixels(bridge, 'm', 0);
		const lose = bridge.renderer.getContext().getExtension('WEBGL_lose_context');
		expect(lose).toBeTruthy();
		lose!.loseContext();
		await until(() => bridge.stats().contextLost);
		expect(bridge.draw('m', 0, { width: 64, height: 64 })).toBeUndefined();
		expect(onContextRestored).not.toHaveBeenCalled();
		lose!.restoreContext();
		await until(() => !bridge.stats().contextLost);
		expect(onContextRestored).toHaveBeenCalledTimes(1);
		expect(ssim(drawPixels(bridge, 'm', 0), before)).toBeGreaterThan(0.98);
	});

	it('is unusable after destroy, and dispose of unknown nodes is a no-op', async () => {
		const bridge = makeBridge();
		bridge.dispose('nothing');
		await bridge.prepare(model('m'), undefined, context());
		bridge.destroy();
		bridge.destroy();
		expect(() => bridge.draw('m', 0, { width: 8, height: 8 })).toThrow(/destroyed/u);
		await bridge.prepare(model('m'), undefined, context());
		expect(bridge.info('m')).toBeUndefined();
	});

	it('disposes parsed geometries, materials, and textures when post-parse limits reject a model', async () => {
		const geometryDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
		const materialDispose = vi.spyOn(THREE.Material.prototype, 'dispose');
		const textureDispose = vi.spyOn(THREE.Texture.prototype, 'dispose');
		try {
			const bridge = makeBridge({ limits: { maxTriangles: 1 } });
			const ctx = context({ tex: await texturedQuad(16) });
			geometryDispose.mockClear();
			materialDispose.mockClear();
			textureDispose.mockClear();
			await bridge.prepare(model('tex', { source: { kind: 'asset', assetId: 'tex' } }), modelAsset('tex', 'model/gltf+json', 'asset:t.gltf'), ctx);
			expect(bridge.info('tex')?.error?.code).toBe('too_complex');
			expect(geometryDispose).toHaveBeenCalled();
			expect(materialDispose).toHaveBeenCalled();
			expect(textureDispose).toHaveBeenCalled();
		} finally {
			vi.restoreAllMocks();
		}
	});
});

async function until(condition: () => boolean, timeoutMs = 5000): Promise<void> {
	const start = performance.now();
	while (!condition()) {
		if (performance.now() - start > timeoutMs) throw new Error('condition not met');
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

/** A single-file glTF quad (2 triangles) with an embedded `side` x `side` PNG base-colour texture. */
async function texturedQuad(side: number): Promise<Uint8Array> {
	const canvas = new OffscreenCanvas(side, side);
	const context2d = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context2d.fillStyle = '#3366ff';
	context2d.fillRect(0, 0, side, side);
	context2d.fillStyle = '#ffcc00';
	context2d.fillRect(0, 0, side / 2, side / 2);
	const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
	const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]);
	const uvs = new Float32Array([0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]);
	const bin = new Uint8Array(positions.byteLength + uvs.byteLength);
	bin.set(new Uint8Array(positions.buffer), 0);
	bin.set(new Uint8Array(uvs.buffer), positions.byteLength);
	const base64 = (bytes: Uint8Array): string => {
		let binary = '';
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return btoa(binary);
	};
	const json = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 }, doubleSided: true }],
		textures: [{ source: 0 }],
		images: [{ uri: `data:image/png;base64,${base64(png)}` }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 6, type: 'VEC3', min: [-1, -1, 0], max: [1, 1, 0] },
			{ bufferView: 1, componentType: 5126, count: 6, type: 'VEC2' }
		],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
			{ buffer: 0, byteOffset: positions.byteLength, byteLength: uvs.byteLength }
		],
		buffers: [{ byteLength: bin.length, uri: `data:application/octet-stream;base64,${base64(bin)}` }]
	};
	return new TextEncoder().encode(JSON.stringify(json));
}
