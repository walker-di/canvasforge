// CF-308 / plan section 5 ("3D: glTF/GLB/OBJ render with 2D and video, clean disposal, deterministic
// export"): one scene with a 2D shape, a video node (the Studio's synthetic VP9 WebM,
// scripts/gen-demo-video.ts) and two model3d nodes (the synthetic animated GLB of scripts/synthetic-gltf.ts
// and an OBJ written here), drawn by the real renderer on the stage and in PNG exports, then destroyed.
import { afterEach, describe, expect, it, vi } from 'vitest';
import demoVideoUrl from '../../../apps/studio/src/lib/demo-video.webm?url';
import { buildSyntheticGlb } from '../../../scripts/synthetic-gltf.js';
import type { CFDocument, Model3dNode } from '@canvasforge/core';
import { loadThree, type Model3dBridgeApi } from '@canvasforge/renderer-3d';
import { createEditor, createMemoryAssetLoader, createModel3dElement, createVideoElement, type Editor } from '../src/index.js';
import { doc, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
	vi.restoreAllMocks();
});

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

const W = 320;
const H = 180;
/** Node boxes in document pixels. */
const RED = { x: 8, y: 8, width: 40, height: 40 };
const VIDEO = { x: 56, y: 8, width: 160, height: 90 };
const GLB = { x: 224, y: 4, width: 96, height: 96 };
const OBJ_BOX = { x: 236, y: 104, width: 72, height: 72 };

type Box = { x: number; y: number; width: number; height: number };
type Pixels = { width: number; height: number; data: Uint8ClampedArray };

function model3d(id: string, assetId: string, box: Box, extra: Partial<Model3dNode> = {}): Model3dNode {
	const node = createModel3dElement(id, { kind: 'asset', assetId }, { width: W, height: H }, { x: 0, y: 0 });
	return { ...node, width: box.width, height: box.height, transform: { ...node.transform, x: box.x, y: box.y }, environment: 'none', ...extra };
}

function document(): CFDocument {
	// The demo clip is 480 x 270: a third of it fills the 160 x 90 box.
	const video = createVideoElement('v', 'clip', { width: 480, height: 270 }, { maxWidth: VIDEO.width, maxHeight: VIDEO.height }, { x: VIDEO.x + VIDEO.width / 2, y: VIDEO.y + VIDEO.height / 2 });
	return doc(
		[
			scene('s', 2000, [
				rect('red', { width: RED.width, height: RED.height, fill: '#ff0000', transform: { x: RED.x, y: RED.y, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } }),
				video,
				// The GLB keeps its vertex colours and plays its first clip ("Orbit") by scene time.
				model3d('gem', 'gem', GLB, { rotX: 10 }),
				// The OBJ has no materials of its own: a red material override, turned so three faces show.
				model3d('pyramid', 'pyramid', OBJ_BOX, { rotX: 15, rotY: 30, material: { color: '#ff2020' } })
			])
		],
		{
			width: W,
			height: H,
			fps: 30,
			background: '#000000',
			assets: {
				clip: { id: 'clip', kind: 'video', src: 'asset:demo-video.webm', mime: 'video/webm', width: 480, height: 270, durationMs: 3000, hasAudio: false },
				gem: { id: 'gem', kind: 'model3d', src: 'asset:gem.glb', mime: 'model/gltf-binary' },
				pyramid: { id: 'pyramid', kind: 'model3d', src: 'asset:pyramid.obj', mime: 'model/obj' }
			}
		}
	);
}

function rgb(px: Pixels, x: number, y: number): [number, number, number] {
	const i = (y * px.width + x) * 4;
	return [px.data[i] as number, px.data[i + 1] as number, px.data[i + 2] as number];
}

/** Mean colour of a box. */
function mean(px: Pixels, box: Box): [number, number, number] {
	const sum = [0, 0, 0];
	for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) rgb(px, x, y).forEach((v, c) => (sum[c]! += v));
	const n = box.width * box.height;
	return sum.map((v) => Math.round(v / n)) as [number, number, number];
}

/** Pixels of a box that pass `test`. */
function count(px: Pixels, box: Box, test: (r: number, g: number, b: number) => boolean): number {
	let n = 0;
	for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) if (test(...rgb(px, x, y))) n++;
	return n;
}

/** Pixels of a box that differ by more than 40 in some channel between two images. */
function changed(a: Pixels, b: Pixels, box: Box): number {
	let n = 0;
	for (let y = box.y; y < box.y + box.height; y++) {
		for (let x = box.x; x < box.x + box.width; x++) {
			const p = rgb(a, x, y);
			const q = rgb(b, x, y);
			if (p.some((v, c) => Math.abs(v - q[c]!) > 40)) n++;
		}
	}
	return n;
}

/**
 * The checks every drawing of the scene must pass: the red 2D square, the video's own pixels (the
 * dark blue sky at the top of the clip, right of its frame counter; the grey placeholder, #64748b at
 * 35 %, is neither this blue nor this dark), the GLB's coloured faces and the red OBJ (the 3D
 * placeholder is the same unsaturated grey).
 */
function expectAllVisible(px: Pixels, label: string): void {
	expect([px.width, px.height], label).toEqual([W, H]);
	expect(rgb(px, RED.x + 20, RED.y + 20), `${label}: 2D square`).toEqual([255, 0, 0]);
	// Clip pixels x 150..240, y 6..36 (gradient #16213e at the top, faint grid lines) at a third of their size.
	const [r, g, b] = mean(px, { x: VIDEO.x + 50, y: VIDEO.y + 2, width: 30, height: 10 });
	expect(b - r, `${label}: video sky ${r},${g},${b}`).toBeGreaterThan(25);
	expect(b, `${label}: video sky ${r},${g},${b}`).toBeGreaterThan(50);
	expect(b, `${label}: video sky ${r},${g},${b}`).toBeLessThan(110);
	const saturated = (cr: number, cg: number, cb: number): boolean => Math.max(cr, cg, cb) - Math.min(cr, cg, cb) > 60;
	expect(count(px, GLB, saturated), `${label}: GLB coloured pixels`).toBeGreaterThan(200);
	expect(count(px, OBJ_BOX, (cr, cg, cb) => cr > 80 && cr > cg + 50 && cr > cb + 50), `${label}: OBJ red pixels`).toBeGreaterThan(400);
}

async function pngPixels(blob: Blob): Promise<Pixels> {
	const bitmap = await createImageBitmap(blob);
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context.drawImage(bitmap, 0, 0);
	bitmap.close();
	return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
}

describe('3D with 2D and video in one scene (CF-308, RF-14, RF-07, RF-11)', () => {
	it('draws a 2D shape, a VP9 video, a GLB and an OBJ on the stage and in PNG exports, deterministic in any order, and releases decoders and 3D models on destroy', async () => {
		const clip = new Uint8Array(await (await fetch(demoVideoUrl)).arrayBuffer());
		const editor = await createEditor({
			document: document(),
			assets: createMemoryAssetLoader({ clip, gem: buildSyntheticGlb(), pyramid: new TextEncoder().encode(OBJ) }),
			fonts: { ensure: async () => {} },
			resolution: 1,
			scheduler: manualScheduler(),
			interactive: false
		});
		editors.push(editor);
		// Both lazy modules load because the document has video and 3D (three.js can take a while on a loaded CI runner).
		await vi.waitFor(() => expect(editor.media).not.toBeNull(), { timeout: 10_000 });
		await vi.waitFor(() => expect(editor.renderer.model3dBridge()).not.toBeNull(), { timeout: 10_000 });

		// The stage.
		editor.seek(600);
		await editor.whenIdle();
		await vi.waitFor(
			async () => {
				const pixels = await editor.renderer.readPixels();
				expectAllVisible({ width: pixels.width, height: pixels.height, data: pixels.pixels }, 'stage at 600 ms');
			},
			{ timeout: 5000 }
		);

		// PNG exports: 600 ms twice, then 1500 ms (out of order, seeking the decoder and the clip forward), then 600 ms again.
		const first = await editor.export.png({ atMs: 600 });
		const second = await editor.export.png({ atMs: 600 });
		const later = await editor.export.png({ atMs: 1500 });
		const back = await editor.export.png({ atMs: 600 });
		const [a, b, c, d] = await Promise.all([first, second, later, back].map(pngPixels));
		expectAllVisible(a!, 'png 600 ms');
		expectAllVisible(c!, 'png 1500 ms');
		const bytes = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());
		expect(await bytes(second)).toEqual(await bytes(first));
		expect(await bytes(back)).toEqual(await bytes(first));
		expect(b!.data).toEqual(a!.data);
		expect(d!.data).toEqual(a!.data);
		// 1500 ms is a different picture: the clip's ball and square and the GLB's orb have moved; the 2D square has not.
		expect(changed(a!, c!, VIDEO)).toBeGreaterThan(100);
		expect(changed(a!, c!, GLB)).toBeGreaterThan(50);
		expect(changed(a!, c!, RED)).toBe(0);

		// Resources in use, then released by destroy().
		const media = editor.media!;
		const bridge = editor.renderer.model3dBridge() as Model3dBridgeApi;
		const mediaBefore = media.stats();
		expect(mediaBefore.liveDecoders).toBeGreaterThanOrEqual(1);
		expect(bridge.stats()).toMatchObject({ nodes: 2, contextLost: false });
		expect(bridge.stats().geometries).toBeGreaterThan(0);
		expect(editor.renderer.stats()).toMatchObject({ videoTextures: 1, model3dTextures: 2 });
		expect(media.getErrors()).toEqual([]);
		expect(bridge.errors()).toEqual([]);

		// The 3D models released by editor.destroy() (the renderer releases each prepared node, then destroys the
		// bridge; the bridge's own destroy() of models it still holds is tested in renderer-3d's bridge.test.ts).
		// three's renderer.dispose() alone zeroes the renderer's geometry and texture counters (it drops its GPU
		// buffers without disposing the objects), so those counters cannot show it. Instead, spy on the `three` copy
		// the bridge draws with (loadThree: the same module): every geometry the renderer held must be disposed, the
		// GLB's and the OBJ override's materials too, and the GLB's animation mixer let go of its root. (The synthetic
		// GLB and the OBJ have no textures.)
		const THREE = await loadThree();
		const geometryDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
		const materialDispose = vi.spyOn(THREE.Material.prototype, 'dispose');
		const uncacheRoot = vi.spyOn(THREE.AnimationMixer.prototype, 'uncacheRoot');
		const geometriesBefore = bridge.stats().geometries;

		editor.destroy();
		editors.splice(editors.indexOf(editor), 1);
		expect(new Set(geometryDispose.mock.contexts).size, 'geometries disposed by destroy()').toBeGreaterThanOrEqual(geometriesBefore);
		expect(new Set(materialDispose.mock.contexts).size, 'materials disposed by destroy()').toBeGreaterThanOrEqual(2);
		expect(uncacheRoot, 'the GLB mixer uncached by destroy()').toHaveBeenCalledTimes(1);
		expect(media.stats()).toMatchObject({ liveDecoders: 0, liveDecoderAssets: [], previewElements: 0, objectUrls: 0, frames: 0 });
		// The decode sessions close once their running decode stops (pipeline.destroy): the look-ahead frame goes with them.
		await vi.waitFor(() => expect(media.stats().openFrames).toBe(0), { timeout: 3000 });
		expect(media.stats().pageDecoders).toBe(mediaBefore.pageDecoders - mediaBefore.liveDecoders);
		expect(bridge.stats()).toMatchObject({ nodes: 0, environment: false });
		expect(() => bridge.draw('gem', 0, { width: 8, height: 8 })).toThrow(/destroyed/u);
		expect(() => editor.renderer.stats()).toThrow('renderer destroyed');
	});
});
