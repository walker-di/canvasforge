/**
 * A lost WebGPU device is handled like a lost WebGL context (lifecycle.test.ts):
 * reads reject with "context lost" and drawing is suspended until Pixi has
 * replaced the device, then the document is rebuilt and the last requested
 * time drawn again. A replacement that fails (no adapter) keeps the renderer
 * lost and is reported by `getErrors()`.
 *
 * The loss is simulated by destroying the renderer's device (Pixi restores on
 * any loss). `navigator.gpu.requestAdapter` is held back while the test works
 * on the lost renderer, so Pixi cannot replace the device before the test lets
 * it. Kept in its own file (its own page): WebGPU tests do not share Pixi's
 * global resources with WebGL renderers. No adapter is a skip on a Linux
 * runner and a failure anywhere else (as in webgpu.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GPU_DEVICE_ERROR_ID, type Renderer } from '../src/index.js';
import { cleanup, doc, expectPixel, identity, makeRenderer, memoryAssets, pngBytes, rect, scene, type RGBA } from './helpers.js';

declare const __CF_PLATFORM__: string;

interface GPUDeviceLike {
	readonly lost: Promise<unknown>;
	destroy(): void;
}
interface GPUAdapterLike {
	requestDevice(descriptor?: unknown): Promise<GPUDeviceLike>;
}
interface GPULike {
	requestAdapter(options?: unknown): Promise<GPUAdapterLike | null>;
}

const gpu = (navigator as Navigator & { gpu?: GPULike }).gpu;
const adapterProto = (globalThis as { GPUAdapter?: { prototype: GPUAdapterLike } }).GPUAdapter?.prototype;
const gpuProto = (globalThis as { GPU?: { prototype: GPULike } }).GPU?.prototype;

/** Devices requested since `beforeEach` (Pixi's included), newest last. */
let devices: GPUDeviceLike[] = [];
/** While set, `requestAdapter` waits for it (`'fail'`: then answers `null`). */
let hold: { released: Promise<'restore' | 'fail'>; release(outcome: 'restore' | 'fail'): void } | undefined;
const restores: (() => void)[] = [];

beforeEach(() => {
	devices = [];
	hold = undefined;
	if (!adapterProto || !gpuProto) return;
	const requestDevice = adapterProto.requestDevice;
	const requestAdapter = gpuProto.requestAdapter;
	adapterProto.requestDevice = async function (this: GPUAdapterLike, descriptor?: unknown) {
		const device = await requestDevice.call(this, descriptor);
		devices.push(device);
		return device;
	};
	gpuProto.requestAdapter = async function (this: GPULike, options?: unknown) {
		const gate = hold;
		if (gate && (await gate.released) === 'fail') return null;
		return requestAdapter.call(this, options);
	};
	restores.push(() => {
		adapterProto.requestDevice = requestDevice;
		gpuProto.requestAdapter = requestAdapter;
	});
});

afterEach(() => {
	hold?.release('restore');
	cleanup();
	for (const restore of restores.splice(0)) restore();
});

/** Skip on a Linux runner, fail anywhere else. */
function unavailable(context: { skip(note?: string): never }, why: string): never {
	if (__CF_PLATFORM__ === 'linux') context.skip(`${why} (Linux runner)`);
	return expect.fail(why);
}

async function webgpuRenderer(context: { skip(note?: string): never }, options: Parameters<typeof makeRenderer>[0] = {}): Promise<Renderer> {
	if (!gpu || !(await gpu.requestAdapter())) unavailable(context, `no WebGPU adapter (navigator.gpu ${gpu ? 'present' : 'missing'}); check the renderer-pixi launch args`);
	const renderer = await makeRenderer({ preference: 'webgpu', ...options });
	if (devices.length === 0) expect.fail('Pixi did not request a WebGPU device (fell back to WebGL?)');
	// Probe frame: on a Linux runner Dawn may lose the SwiftShader device on its own (and offer no
	// adapter to replace it); the renderer reports that, and the test cannot simulate a loss then.
	renderer.setDocument(doc([scene('probe', [rect('p', { width: 64, height: 64 })])]));
	await renderer.renderAt(0);
	await renderer.whenReady();
	await new Promise((resolve) => setTimeout(resolve, 100));
	assertDeviceAlive(context, renderer);
	const probe = await renderer.readPixels();
	if (probe.pixels[(32 * probe.width + 32) * 4 + 3] === 0) {
		// A blank frame from a device Dawn has lost but not yet reported: wait for the report.
		await vi.waitFor(() => expect(renderer.contextLost).toBe(true), { timeout: 5000, interval: 100 }).catch(() => undefined);
		assertDeviceAlive(context, renderer);
	}
	expectPixel(probe, 32, 32, [255, 0, 0, 255]);
	return renderer;
}

/** Skip (Linux) or fail when the device was lost without the test destroying it. */
function assertDeviceAlive(context: { skip(note?: string): never }, renderer: Renderer): void {
	const error = renderer.getErrors().find((item) => item.assetId === GPU_DEVICE_ERROR_ID);
	if (error) unavailable(context, error.message);
	if (renderer.contextLost) unavailable(context, 'the WebGPU device was lost on its own');
}

/**
 * Losing and replacing a device goes through Dawn's SwiftShader adapter, which takes well over
 * `vi.waitFor`'s default second when the whole suite runs in parallel.
 */
const SLOW = { timeout: 6000, interval: 50 };

/** Destroy the renderer's device and wait until the renderer reports the loss; Pixi's replacement waits for `restore`. */
async function loseDevice(context: { skip(note?: string): never }, renderer: Renderer): Promise<{ restore(): Promise<void>; fail(): Promise<void> }> {
	assertDeviceAlive(context, renderer);
	let release!: (outcome: 'restore' | 'fail') => void;
	const released = new Promise<'restore' | 'fail'>((resolve) => (release = resolve));
	const gate = { released, release };
	hold = gate;
	const device = devices.at(-1) as GPUDeviceLike;
	const count = devices.length;
	device.destroy();
	await device.lost;
	await vi.waitFor(() => expect(renderer.contextLost).toBe(true), SLOW);
	const finish = (outcome: 'restore' | 'fail') => {
		if (hold === gate) hold = undefined;
		release(outcome);
	};
	return {
		async restore() {
			finish('restore');
			// The real adapter may still be missing (Linux runner): Pixi's replacement then fails.
			await vi.waitFor(() => expect(devices.length > count || renderer.getErrors().some((item) => item.assetId === GPU_DEVICE_ERROR_ID)).toBe(true), SLOW);
			assertDeviceAlive(context, renderer);
			await vi.waitFor(() => expect(renderer.contextLost).toBe(false), SLOW);
			await renderer.whenReady();
		},
		async fail() {
			finish('fail');
			await vi.waitFor(() => expect(renderer.getErrors().map((error) => error.assetId)).toContain(GPU_DEVICE_ERROR_ID), SLOW);
		}
	};
}

const BLUE: RGBA = [0, 0, 255, 255];

describe('WebGPU device loss', () => {
	it('suspends drawing while lost and restores identical pixels', async (context) => {
		const png = await pngBytes(2, 2, Array.from({ length: 4 }, () => BLUE).flat());
		const assets = memoryAssets({ img: png });
		const renderer = await webgpuRenderer(context, { assets });
		renderer.setDocument(
			doc(
				[
					scene(
						's',
						[
							rect('r', { width: 32, height: 32, fill: '#ff0000' }),
							{ visible: true, locked: false, transform: { ...identity, x: 32 }, opacity: 1, id: 'i', type: 'image', assetId: 'img', width: 32, height: 32, fit: 'fill' }
						],
						{ background: '#000000' }
					)
				],
				{ assets: { img: { id: 'img', kind: 'image', src: 'asset:img', mime: 'image/png' } } }
			)
		);
		expect(renderer.contextLost).toBe(false);
		await renderer.renderAt(0);
		expect(renderer.getErrors()).toEqual([]);
		const before = await renderer.readPixels();
		expectPixel(before, 8, 8, [255, 0, 0, 255]);
		expectPixel(before, 40, 8, BLUE);

		const lost = await loseDevice(context, renderer);
		await expect(renderer.renderAt(500)).resolves.toBeUndefined();
		await expect(renderer.readPixels()).rejects.toThrow('context lost');
		await expect(renderer.extract()).rejects.toThrow('context lost');
		await expect(renderer.extract({ scale: 2 })).rejects.toThrow('context lost');
		// Validation still runs while lost.
		await expect(renderer.renderScene('missing', 0)).rejects.toThrow('unknown scene "missing"');
		await renderer.renderAt(0);
		expect(renderer.contextLost).toBe(true);

		await lost.restore();
		expect(renderer.getErrors()).toEqual([]);
		const after = await renderer.readPixels();
		expect(after.pixels).toEqual(before.pixels);
		// Textures were rebuilt from the document, so the image was decoded again.
		expect(assets.calls).toEqual(['img', 'img']);
	});

	it('re-renders the last time requested while lost', async (context) => {
		const renderer = await webgpuRenderer(context);
		const mover = rect('r', { width: 16, height: 16, transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 48 }] } } });
		renderer.setDocument(doc([scene('s', [mover], { background: '#000000' })]));
		await renderer.renderAt(0);
		const lost = await loseDevice(context, renderer);
		await renderer.renderAt(1000);
		await lost.restore();
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 56, 8, [255, 0, 0, 255]);
		expectPixel(pixels, 8, 8, [0, 0, 0, 255]);
	});

	it('shows document changes made while lost and survives a second loss', async (context) => {
		const renderer = await webgpuRenderer(context);
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64 })])]));
		await renderer.renderAt(0);
		const first = await loseDevice(context, renderer);
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64, fill: '#ffff00' })])]));
		await renderer.renderAt(0);
		await first.restore();
		expectPixel(await renderer.readPixels(), 32, 32, [255, 255, 0, 255]);

		const second = await loseDevice(context, renderer);
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64, fill: '#00ffff' })])]));
		await renderer.renderAt(0);
		await second.restore();
		expectPixel(await renderer.readPixels(), 32, 32, [0, 255, 255, 255]);
	});

	it('stays lost and reports the error when the device cannot be replaced', async (context) => {
		const renderer = await webgpuRenderer(context);
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64 })])]));
		await renderer.renderAt(0);
		const lost = await loseDevice(context, renderer);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			await lost.fail();
		} finally {
			warn.mockRestore();
		}
		expect(renderer.contextLost).toBe(true);
		const error = renderer.getErrors().find((item) => item.assetId === GPU_DEVICE_ERROR_ID);
		expect(error?.message).toMatch(/^WebGPU device lost and could not be restored: .*No GPU adapter/);
		await expect(renderer.renderAt(0)).resolves.toBeUndefined();
		await expect(renderer.readPixels()).rejects.toThrow('context lost');
		await expect(renderer.extract()).rejects.toThrow('context lost');
		// setDocument clears asset errors only: the renderer is still lost.
		renderer.setDocument(doc([scene('s', [rect('r', { width: 64, height: 64 })])]));
		expect(renderer.getErrors().map((item) => item.assetId)).toEqual([GPU_DEVICE_ERROR_ID]);
	});

	it('destroys cleanly while lost', async (context) => {
		const renderer = await webgpuRenderer(context);
		renderer.setDocument(doc([scene('s', [rect('r')])]));
		await renderer.renderAt(0);
		await loseDevice(context, renderer);
		expect(() => renderer.destroy()).not.toThrow();
		expect(renderer.contextLost).toBe(true);
		expect(() => renderer.stats()).toThrow('renderer destroyed');
	});
});
