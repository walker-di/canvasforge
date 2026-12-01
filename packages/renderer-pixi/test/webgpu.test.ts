/**
 * CF-205: the chroma key's WGSL program on a real WebGPU device. Kept in its
 * own file (its own page) so no WebGL renderer of another test shares Pixi's
 * global resources with the WebGPU renderer.
 *
 * The renderer-pixi project launches Chromium with `--enable-unsafe-webgpu`
 * and Dawn's SwiftShader adapter (vitest.config.ts). That gives an adapter on
 * macOS (checked); if a Linux runner has none, the test is reported as
 * skipped rather than passing silently.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CHROMA_KEY_WGSL } from '../src/index.js';
import { expected, greenScreen, imageNode, key, photoAsset } from './chroma-fixtures.js';
import { cleanup, doc, makeRenderer, memoryAssets, px, scene } from './helpers.js';

afterEach(cleanup);

declare const __CF_PLATFORM__: string;

interface GPUAdapterLike {
	requestDevice(): Promise<{
		createShaderModule(d: { code: string }): { getCompilationInfo(): Promise<{ messages: { type: string; message: string }[] }> };
		destroy(): void;
	}>;
}

describe('chroma key on WebGPU', () => {
	it('compiles the WGSL with a WebGPU device, and keys pixels on Pixi WebGPU like the reference maths', async (context) => {
		const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<GPUAdapterLike | null> } }).gpu;
		const adapter = gpu ? await gpu.requestAdapter() : null;
		if (!adapter) {
			if (__CF_PLATFORM__ === 'linux') context.skip('no WebGPU adapter on this Linux runner');
			expect.fail(`no WebGPU adapter (navigator.gpu ${gpu ? 'present' : 'missing'}); check the renderer-pixi launch args`);
		}
		const device = await adapter.requestDevice();
		const errors = async (code: string) =>
			(await device.createShaderModule({ code }).getCompilationInfo()).messages.filter((message) => message.type === 'error').map((message) => message.message);
		expect(await errors(CHROMA_KEY_WGSL)).toEqual([]);
		// The compiler really checks types: a vec3/f32 mix that every text check accepts is refused.
		expect((await errors(CHROMA_KEY_WGSL.replace('vec3<f32>(dot(rgb, LUMA))', 'dot(rgb, LUMA)'))).length).toBeGreaterThan(0);
		device.destroy();

		// Through Pixi's WebGPU renderer: the bind group layout and uniform packing must match the WGSL.
		// Drawn over opaque black, so every output pixel is the premultiplied keyed colour (read-back of
		// semi-transparent pixels is not compared: WebGPU canvases read back differently).
		const { png, source } = await greenScreen();
		const { width, height } = source;
		const renderer = await makeRenderer({ width, height, preference: 'webgpu', assets: memoryAssets({ photo: png }) });
		for (const filter of [key(0.3, 0.15, 0.4), key(0.4, 0, 0)]) {
			renderer.setDocument(doc([scene('s', [imageNode('i', width, height, { filters: [filter] })], { background: '#000000' })], { width, height, assets: photoAsset }));
			await renderer.renderAt(0);
			await renderer.whenReady();
			expect(renderer.getErrors()).toEqual([]);
			const out = await renderer.readPixels();
			const bad: string[] = [];
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const want = expected(source, x, y, filter);
					const got = px(out, x, y);
					const over = [0, 1, 2].map((c) => ((want[c] as number) * want[3]) / 255);
					if (got[3] !== 255 || over.some((value, c) => Math.abs(value - (got[c] as number)) > 3)) bad.push(`(${x},${y}) got ${got.join(',')} want ${over.map(Math.round).join(',')}`);
				}
			}
			expect(bad.slice(0, 5), `${bad.length} pixels differ from chromaKeyPixel on WebGPU`).toEqual([]);
		}
	});
});
