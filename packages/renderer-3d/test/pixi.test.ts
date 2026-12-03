// CF-308: the real 3D bridge drawing model3d nodes through renderer-pixi: z-order between 2D nodes,
// opacity and filters on the 3D sprite, deterministic frames in any seek order, releasing models on
// removal and destroy, the frame time of five 3D nodes of different sizes at 640x360 against the
// software-GL budget, and what 3D nodes add to a 1080p frame.
import type { AssetRef, CFDocument, Model3dNode, Node, ShapeNode } from '@canvasforge/core';
import { createRenderer, type PixelData, type Renderer, type RendererOptions } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSyntheticGlb } from '../../../scripts/synthetic-gltf.js';
import type { Model3dBridgeApi } from '../src/index.js';
import { cleanupBridges, identity, makeBridge, maxDifference, model } from './helpers.js';

const renderers: Renderer[] = [];
afterEach(() => {
	for (const renderer of renderers.splice(0)) renderer.destroy();
	cleanupBridges();
});

const glb = buildSyntheticGlb();

function rect(id: string, extra: Partial<ShapeNode> = {}): ShapeNode {
	return { id, type: 'shape', visible: true, locked: false, transform: { ...identity }, opacity: 1, shape: 'rect', width: 20, height: 20, fill: '#ff0000', ...extra };
}

function documentOf(nodes: Node[], size = 96, assets: Record<string, AssetRef> = {}): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Test',
		width: size,
		height: size,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets,
		variables: {},
		scenes: [{ id: 's', name: 's', durationMs: 4000, layers: [{ id: 'l', name: 'l', visible: true, locked: false, opacity: 1, children: nodes }] }],
		audioTracks: []
	} as CFDocument;
}

async function renderer(bridge: Model3dBridgeApi, options: Partial<RendererOptions> = {}): Promise<Renderer> {
	const made = await createRenderer({
		width: 96,
		height: 96,
		preference: 'webgl',
		assets: {
			async loadBytes(asset: AssetRef) {
				if (asset.id === 'gem') return glb;
				throw new Error(`no ${asset.id}`);
			}
		},
		fonts: { ensure: async () => {} },
		model3d: bridge,
		...options
	});
	renderers.push(made);
	return made;
}

function pixel(data: PixelData, x: number, y: number): number[] {
	const i = (y * data.width + x) * 4;
	return [...data.pixels.subarray(i, i + 4)];
}

const cube = (extra: Partial<Model3dNode> = {}): Model3dNode => model('m', { width: 96, height: 96, rotX: 25, rotY: 35, ...extra });
const gemAsset: AssetRef = { id: 'gem', kind: 'model3d', src: 'asset:gem.glb', mime: 'model/gltf-binary' };

describe('model3d through renderer-pixi (CF-308)', () => {
	it('stacks the 3D frame between 2D nodes by z-order', async () => {
		const bridge = makeBridge();
		const r = await renderer(bridge);
		r.setDocument(documentOf([rect('back', { width: 96, height: 96, fill: '#00ff00' }), cube(), rect('front', { width: 16, height: 16, fill: '#ff0000', transform: { ...identity, x: 40, y: 40 } })]));
		await r.renderAt(0);
		const frame = await r.readPixels();
		// Corner: the green back rect shows through the transparent 3D background.
		expect(pixel(frame, 2, 2)).toEqual([0, 255, 0, 255]);
		// Centre: the red rect is over the cube.
		expect(pixel(frame, 48, 48)).toEqual([255, 0, 0, 255]);
		// Next to it the cube (blue-ish) covers the back rect.
		const cubePixel = pixel(frame, 34, 48);
		expect(cubePixel[2]).toBeGreaterThan(cubePixel[1]!);
		// Reorder: the cube in front of the red rect.
		r.setDocument(documentOf([rect('back', { width: 96, height: 96, fill: '#00ff00' }), rect('front', { width: 16, height: 16, fill: '#ff0000', transform: { ...identity, x: 40, y: 40 } }), cube()]));
		await r.renderAt(0);
		const reordered = pixel(await r.readPixels(), 48, 48);
		expect(reordered[2]).toBeGreaterThan(reordered[0]!);
		expect(r.stats().model3dTextures).toBe(1);
	});

	it('applies opacity, filters and blend modes to the 3D sprite', async () => {
		const bridge = makeBridge();
		const r = await renderer(bridge);
		const base = [rect('back', { width: 96, height: 96, fill: '#ffffff' })];
		r.setDocument(documentOf([...base, cube()]));
		await r.renderAt(0);
		const solid = pixel(await r.readPixels(), 34, 48);
		r.setDocument(documentOf([...base, cube({ opacity: 0.5 })]));
		await r.renderAt(0);
		const half = pixel(await r.readPixels(), 34, 48);
		for (let c = 0; c < 3; c++) expect(Math.abs(half[c]! - (solid[c]! + 255) / 2)).toBeLessThanOrEqual(3);
		r.setDocument(documentOf([...base, cube({ filters: [{ type: 'color', saturation: -1 }] })]));
		await r.renderAt(0);
		const grey = pixel(await r.readPixels(), 34, 48);
		expect(Math.max(...grey.slice(0, 3)) - Math.min(...grey.slice(0, 3))).toBeLessThanOrEqual(4);
		r.setDocument(documentOf([rect('back', { width: 96, height: 96, fill: '#000000' }), cube({ blendMode: 'multiply' })]));
		await r.renderAt(0);
		expect(pixel(await r.readPixels(), 34, 48).slice(0, 3)).toEqual([0, 0, 0]);
	});

	it('renders the animated glTF the same in any seek order and releases it when removed', async () => {
		const bridge = makeBridge();
		const r = await renderer(bridge);
		const node = model('g', { width: 96, height: 96, source: { kind: 'asset', assetId: 'gem' }, autoSpin: { axis: 'y', degPerSec: 60 } });
		r.setDocument(documentOf([node], 96, { gem: gemAsset }));
		const times = [0, 400, 900, 1700];
		const forward = new Map<number, PixelData>();
		for (const ms of times) {
			await r.renderAt(ms);
			forward.set(ms, await r.readPixels());
		}
		expect(maxDifference(forward.get(0)!, forward.get(900)!)).toBeGreaterThan(50);
		for (const ms of [1700, 0, 900, 400, 0]) {
			await r.renderAt(ms);
			expect(maxDifference(await r.readPixels(), forward.get(ms)!), `frame at ${ms} ms`).toBe(0);
		}
		expect(bridge.stats().nodes).toBe(1);
		r.setDocument(documentOf([rect('only')]));
		await r.renderAt(0);
		expect(bridge.stats()).toMatchObject({ nodes: 0, geometries: 0, textures: 0 });
		expect(r.stats().model3dTextures).toBe(0);
	});

	// Not on CI: SwiftShader on the shared 2-core runners takes 0.2-8.7 s per 3D frame there, too noisy to
	// bound and slow enough to time out other test files running beside it.
	it.skipIf(__CF_CI__)('draws five 3D nodes of different sizes at 640x360 within the software-GL frame budget (median and p95, GPU work included)', async () => {
		// Five nodes of five sizes (the shared renderer resizes its multisampled canvas between nodes every
		// frame, as in the Depth demo scene), every one animated, next to 2D nodes. On SwiftShader the 2D
		// frame alone takes about 13 ms here and the five 3D nodes add about 14 ms, so the bound is the
		// software-GL budget (one 30 fps frame); the 16 ms budget of a GPU is not reachable on software GL.
		const sizes = [150, 120, 96, 136, 110];
		const shapes = ['cube', 'torus', 'crystal', 'mockup'] as const;
		const nodes: Node[] = [rect('bg', { width: 640, height: 360, fill: '#202030' })];
		for (const [index, side] of sizes.entries()) {
			const transform = { ...identity, x: 10 + index * 125, y: 40 + (index % 2) * 150 };
			nodes.push(
				index === 4
					? model('gem', { width: side, height: side, source: { kind: 'asset', assetId: 'gem' }, transform })
					: model(`p${index}`, { width: side, height: side, source: { kind: 'primitive', shape: shapes[index]! }, environment: index % 2 ? 'room' : 'none', autoSpin: { axis: 'y', degPerSec: 90 }, transform })
			);
			nodes.push(rect(`r${index}`, { width: 40, height: 20, fill: '#ffcc00', transform: { ...identity, x: 20 + index * 125, y: 30 + (index % 2) * 150 } }));
		}
		const bridge = makeBridge();
		const r = await renderer(bridge, { width: 640, height: 360 });
		r.setDocument({ ...documentOf(nodes, 96, { gem: gemAsset }), width: 640, height: 360 });
		await r.renderAt(0);
		await r.readPixels();
		let draws = 0;
		const draw = bridge.draw.bind(bridge);
		bridge.draw = (...args) => {
			draws++;
			return draw(...args);
		};
		// Up to three rounds of 30 frames (as the CF-307 budget): a round passes when its median and p95 are
		// within budget. Each frame is timed until its pixels are done (a 1 px read-back waits for the GL
		// work queued by the 3D draws and the Pixi frame), so queued GPU work cannot hide in the next frame.
		let result = { median: Number.POSITIVE_INFINITY, p95: Number.POSITIVE_INFINITY };
		for (let round = 0; round < 3; round++) {
			const times: number[] = [];
			for (let frame = 1; frame <= 35; frame++) {
				const start = performance.now();
				await r.renderAt(round * 1500 + (frame * 1000) / 30);
				finishGl(r);
				if (frame > 5) times.push(performance.now() - start);
			}
			const sorted = [...times].sort((a, b) => a - b);
			result = { median: sorted[Math.floor(sorted.length / 2)]!, p95: sorted[Math.floor(sorted.length * 0.95)]! };
			console.info(`[cf-308 perf] round ${round + 1}, 640x360 with five 3D nodes (96-150 px): median ${result.median.toFixed(2)} ms, p95 ${result.p95.toFixed(2)} ms`);
			if (result.median <= SOFTWARE_FRAME_BUDGET_MS && result.p95 <= SOFTWARE_FRAME_P95_MS) break;
		}
		expect(draws).toBeGreaterThanOrEqual(5 * 35);
		expect(result.median).toBeLessThanOrEqual(SOFTWARE_FRAME_BUDGET_MS);
		expect(result.p95).toBeLessThanOrEqual(SOFTWARE_FRAME_P95_MS);
	});

	// Not on CI: SwiftShader on the shared 2-core runners takes 0.2-8.7 s per 3D frame there, too noisy to
	// bound and slow enough to time out other test files running beside it.
	it.skipIf(__CF_CI__)('adds under 16 ms per 3D node to a 1080p frame on software GL (five 420 px nodes against the same 2D layout)', async () => {
		// Software GL (SwiftShader) is slow at 1080p whatever is drawn, so the 3D cost is measured against
		// the same layout with plain 2D boxes in place of the 3D nodes, both animated every frame.
		const layout = (three: boolean): Node[] => {
			const nodes: Node[] = [rect('bg', { width: 1920, height: 1080, fill: '#202030' })];
			const shapes = ['cube', 'torus', 'crystal', 'mockup'] as const;
			const at = (index: number) => ({ ...identity, x: 60 + (index % 4) * 460, y: index < 4 ? 120 : 600 });
			for (const [index, shape] of shapes.entries()) {
				nodes.push(
					three
						? model(`p${index}`, { width: 420, height: 420, source: { kind: 'primitive', shape }, environment: index % 2 ? 'room' : 'none', autoSpin: { axis: 'y', degPerSec: 90 }, transform: at(index) })
						: rect(`p${index}`, { width: 420, height: 420, fill: '#4f6bed', transform: { ...at(index), rotation: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 4000, value: 360 }] } } })
				);
			}
			nodes.push(three ? model('gem', { width: 420, height: 420, source: { kind: 'asset', assetId: 'gem' }, transform: at(5) }) : rect('gem', { width: 420, height: 420, transform: { ...at(5), x: { keyframes: [{ atMs: 0, value: 520 }, { atMs: 4000, value: 900 }] } } }));
			return nodes;
		};
		const frames = 20;
		const measure = async (three: boolean): Promise<number> => {
			const bridge = makeBridge();
			const r = await renderer(bridge, { width: 1920, height: 1080 });
			r.setDocument({ ...documentOf(layout(three), 96, { gem: gemAsset }), width: 1920, height: 1080 });
			await r.renderAt(0);
			await r.readPixels();
			let draws = 0;
			const draw = bridge.draw.bind(bridge);
			bridge.draw = (...args) => {
				draws++;
				return draw(...args);
			};
			const start = performance.now();
			for (let i = 1; i <= frames; i++) await r.renderAt((i * 1000) / 30);
			// GL work is queued: reading the last frame back waits for every queued frame to finish.
			await r.readPixels();
			const perFrame = (performance.now() - start) / frames;
			expect(draws).toBe(three ? frames * 5 : 0);
			return perFrame;
		};
		const flat = await measure(false);
		const deep = await measure(true);
		console.info(`[perf] 1920x1080, five 420 px nodes: 2D ${flat.toFixed(1)} ms, 3D ${deep.toFixed(1)} ms per frame (SwiftShader)`);
		// SwiftShader rasterises on the CPU (the 2D frame alone is far over 33 ms here), so the bound is on
		// what the 3D nodes add: 16 ms each (measured 9-12.5 ms on a shared machine) for a 424 px multisampled frame and its upload into Pixi
		// (not run on CI, see above). A GPU draws these in well under a millisecond each.
		expect((deep - flat) / 5).toBeLessThan(16);
	});
});

declare const __CF_CI__: boolean;
/**
 * Median frame budget on software GL (SwiftShader, which every browser test uses): one 30 fps frame,
 * with headroom for a machine shared with other work (measured 27-41 ms locally), and the p95 bound.
 * Both 3D perf tests are skipped on CI (see there). The 60 fps budget (16 ms) of several 3D nodes at 1080p needs a GPU:
 * `bun run bench:3d` (tests/bench/gpu/frame-3d.bench.test.ts) gates it on hardware WebGL.
 */
const SOFTWARE_FRAME_BUDGET_MS = 50;
const SOFTWARE_FRAME_P95_MS = 100;

/** Wait until the GL work of renderer `r`'s last frame is done: a 1 px read-back of its canvas (a pipeline sync). */
function finishGl(r: Renderer): void {
	const gl = (r.canvas as HTMLCanvasElement).getContext('webgl2') ?? (r.canvas as HTMLCanvasElement).getContext('webgl');
	if (!gl) throw new Error('no WebGL context on the renderer canvas');
	gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
}
