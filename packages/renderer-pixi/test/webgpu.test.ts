/**
 * CF-205: the chroma key's WGSL program on a real WebGPU device. Kept in its
 * own file (its own page) so no WebGL renderer of another test shares Pixi's
 * global resources with the WebGPU renderer.
 *
 * The renderer-pixi project launches Chromium with `--enable-unsafe-webgpu`
 * and Dawn's SwiftShader adapter (vitest.config.ts). That gives an adapter on
 * macOS (checked). On a Linux runner a missing adapter, or a WebGPU device that
 * Dawn loses, is reported as a skip with its reason rather than passing
 * silently; on any other platform both fail the test.
 *
 * The Pixi test runs first, before the compile test creates and destroys a raw
 * device of its own, so the two never share an adapter's lifetime.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CHROMA_KEY_WGSL } from '../src/index.js';
import { expected, greenScreen, imageNode, key, photoAsset } from './chroma-fixtures.js';
import { cleanup, doc, makeRenderer, memoryAssets, px, scene } from './helpers.js';

declare const __CF_PLATFORM__: string;

interface GPUDeviceLike {
	readonly lost: Promise<{ reason?: string; message: string }>;
	createShaderModule(d: { code: string }): { getCompilationInfo(): Promise<{ messages: { type: string; message: string }[] }> };
	destroy(): void;
}
interface GPUAdapterLike {
	requestDevice(descriptor?: unknown): Promise<GPUDeviceLike>;
}
interface GPULike {
	requestAdapter(options?: unknown): Promise<GPUAdapterLike | null>;
}

const gpu = (navigator as Navigator & { gpu?: GPULike }).gpu;

/** Every device-loss message of the devices requested while `run` runs (Pixi's included). */
async function watchingDeviceLoss<T>(run: () => Promise<T>): Promise<{ result: T; lost: string[] }> {
	const lost: string[] = [];
	const proto = (globalThis as { GPUAdapter?: { prototype: GPUAdapterLike } }).GPUAdapter?.prototype;
	const original = proto?.requestDevice;
	if (proto && original) {
		proto.requestDevice = async function (this: GPUAdapterLike, descriptor?: unknown) {
			const device = await original.call(this, descriptor);
			// Any loss while `run` runs counts, whatever its reason (Dawn may report one as `destroyed`):
			// the renderer is only destroyed on purpose afterwards, by `cleanup`.
			void device.lost.then((info) => lost.push(`${info.reason ?? 'unknown'}: ${info.message || 'no message'}`));
			return device;
		};
	}
	try {
		return { result: await run(), lost };
	} finally {
		if (proto && original) proto.requestDevice = original;
	}
}

/** Skip on a Linux runner, fail anywhere else. */
function unavailable(context: { skip(note?: string): never }, why: string): never {
	if (__CF_PLATFORM__ === 'linux') context.skip(`${why} (Linux runner)`);
	return expect.fail(why);
}

describe('chroma key on WebGPU', () => {
	afterEach(cleanup);

	it('keys pixels on Pixi WebGPU like the reference maths', async (context) => {
		if (!gpu || !(await gpu.requestAdapter())) unavailable(context, `no WebGPU adapter (navigator.gpu ${gpu ? 'present' : 'missing'}); check the renderer-pixi launch args`);

		// Through Pixi's WebGPU renderer: the bind group layout and uniform packing must match the WGSL.
		// Drawn over opaque black, so every output pixel is the premultiplied keyed colour (read-back of
		// semi-transparent pixels is not compared: WebGPU canvases read back differently).
		const { png, source } = await greenScreen();
		const { width, height } = source;
		const { result: outputs, lost } = await watchingDeviceLoss(async () => {
			const renderer = await makeRenderer({ width, height, preference: 'webgpu', assets: memoryAssets({ photo: png }) });
			const frames: { filter: ReturnType<typeof key>; out: Awaited<ReturnType<typeof renderer.readPixels>>; errors: unknown[] }[] = [];
			for (const filter of [key(0.3, 0.15, 0.4), key(0.4, 0, 0)]) {
				renderer.setDocument(doc([scene('s', [imageNode('i', width, height, { filters: [filter] })], { background: '#000000' })], { width, height, assets: photoAsset }));
				await renderer.renderAt(0);
				await renderer.whenReady();
				frames.push({ filter, out: await renderer.readPixels(), errors: renderer.getErrors() });
			}
			return frames;
		});
		// Let a loss reported during the last frame settle before deciding.
		await new Promise((resolve) => setTimeout(resolve, 100));
		if (lost.length > 0) unavailable(context, `the WebGPU device was lost: ${lost.join('; ')}`);

		for (const { filter, out, errors } of outputs) {
			expect(errors).toEqual([]);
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

	it('compiles the WGSL with a WebGPU device', async (context) => {
		const adapter = gpu ? await gpu.requestAdapter() : null;
		if (!adapter) return unavailable(context, `no WebGPU adapter (navigator.gpu ${gpu ? 'present' : 'missing'}); check the renderer-pixi launch args`);
		const device = await adapter.requestDevice();
		const errors = async (code: string) =>
			(await device.createShaderModule({ code }).getCompilationInfo()).messages.filter((message) => message.type === 'error').map((message) => message.message);
		try {
			expect(await errors(CHROMA_KEY_WGSL)).toEqual([]);
			// The compiler really checks types: a vec3/f32 mix that every text check accepts is refused.
			expect((await errors(CHROMA_KEY_WGSL.replace('vec3<f32>(dot(rgb, LUMA))', 'dot(rgb, LUMA)'))).length).toBeGreaterThan(0);
		} finally {
			device.destroy();
		}
	});
});
