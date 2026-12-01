/**
 * CF-301 / CF-302: the transition quad's and the 3D mesh's WGSL on a real WebGPU device (Dawn's
 * SwiftShader adapter, see webgpu.test.ts for the launch arguments and the
 * skip rule). Kept in its own file (its own page), like the chroma key's
 * WebGPU test, so no WebGL renderer shares Pixi's global resources with it.
 */
import type { Transition2d } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { GPU_DEVICE_ERROR_ID, TRANSITION_3D_WGSL, TRANSITION_WGSL } from '../src/index.js';
import { cleanup, makeRenderer } from './helpers.js';
import { HEIGHT, WIDTH, allTransitions3d, compareWithReference, hashPixels, label, transitionDocument } from './transition-fixtures.js';

declare const __CF_PLATFORM__: string;

interface GPUDeviceLike {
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

/** Skip on a Linux runner, fail anywhere else. */
function unavailable(context: { skip(note?: string): never }, why: string): never {
	if (__CF_PLATFORM__ === 'linux') context.skip(`${why} (Linux runner)`);
	return expect.fail(why);
}

describe('2D transitions on WebGPU', () => {
	afterEach(cleanup);

	it('crossfade, wipe and glitch match the core reference on Pixi WebGPU', async (context) => {
		if (!gpu || !(await gpu.requestAdapter())) unavailable(context, `no WebGPU adapter (navigator.gpu ${gpu ? 'present' : 'missing'}); check the renderer-pixi launch args`);
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT, preference: 'webgpu' });
		const deviceLost = () => {
			const error = renderer.getErrors().find((item) => item.assetId === GPU_DEVICE_ERROR_ID);
			return error?.message ?? (renderer.contextLost ? 'the WebGPU device was lost' : undefined);
		};
		const transitions: Transition2d[] = [
			{ kind: 'crossfade', durationMs: 200, easing: 'linear' },
			{ kind: 'wipe', direction: 'diagonal', durationMs: 200, easing: 'linear' },
			{ kind: 'glitch', durationMs: 200 }
		];
		const results: { name: string; ms: number; bad: string[]; compared: number; hash: string }[] = [];
		for (const transition of transitions) {
			const document = transitionDocument(transition);
			renderer.setDocument(document);
			for (const ms of [800, 850, 900]) {
				await renderer.renderAt(ms);
				const data = await renderer.readPixels().catch((error: unknown) => {
					const why = deviceLost();
					if (why) return unavailable(context, why);
					throw error;
				});
				results.push({ name: label(transition), ms, ...compareWithReference(document, ms, data), hash: hashPixels(data) });
			}
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
		const why = deviceLost();
		if (why) unavailable(context, why);
		expect(renderer.getErrors()).toEqual([]);
		for (const { name, ms, bad, compared } of results) {
			expect(compared, `${name} at ${ms} ms: pixels compared`).toBeGreaterThan(WIDTH * HEIGHT * 0.5);
			expect(bad.slice(0, 5), `${name} at ${ms} ms: ${bad.length} pixels differ on WebGPU`).toEqual([]);
		}
		// Determinism on WebGPU too: the glitch frame drawn again after others is identical.
		renderer.setDocument(transitionDocument(transitions[2] as Transition2d));
		await renderer.renderAt(900);
		expect(hashPixels(await renderer.readPixels())).toBe(results.find((item) => item.name === 'glitch' && item.ms === 900)?.hash);
	});

	it('compiles the WGSL with a WebGPU device', async (context) => {
		const adapter = gpu ? await gpu.requestAdapter() : null;
		if (!adapter) return unavailable(context, `no WebGPU adapter (navigator.gpu ${gpu ? 'present' : 'missing'}); check the renderer-pixi launch args`);
		const device = await adapter.requestDevice();
		const errors = async (code: string) =>
			(await device.createShaderModule({ code }).getCompilationInfo()).messages.filter((message) => message.type === 'error').map((message) => message.message);
		try {
			expect(await errors(TRANSITION_WGSL)).toEqual([]);
			expect(await errors(TRANSITION_3D_WGSL)).toEqual([]);
			// The compiler really checks: implicit-derivative sampling in non-uniform control flow is refused.
			expect((await errors(TRANSITION_WGSL.replace('return vec4<f32>(0.0);\n  }\n  return textureSampleLevel(uATexture, uASampler, vec2<f32>(x, p.y), 0.0);', 'return vec4<f32>(0.0);\n  }\n  return textureSampleLevel(uATexture, uASampler, vec2<f32>(x, p.y));'))).length).toBeGreaterThan(0);
		} finally {
			device.destroy();
		}
	});
});

describe('3D transitions on WebGPU', () => {
	afterEach(cleanup);

	it('cube3d, flip3d and door3d match the core reference on Pixi WebGPU', async (context) => {
		if (!gpu || !(await gpu.requestAdapter())) unavailable(context, `no WebGPU adapter (navigator.gpu ${gpu ? 'present' : 'missing'}); check the renderer-pixi launch args`);
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT, preference: 'webgpu' });
		const deviceLost = () => {
			const error = renderer.getErrors().find((item) => item.assetId === GPU_DEVICE_ERROR_ID);
			return error?.message ?? (renderer.contextLost ? 'the WebGPU device was lost' : undefined);
		};
		const results: { name: string; ms: number; bad: string[]; compared: number; hash: string }[] = [];
		for (const transition of allTransitions3d()) {
			const document = transitionDocument(transition);
			renderer.setDocument(document);
			for (const ms of [800, 850, 900, 1000]) {
				await renderer.renderAt(ms);
				const data = await renderer.readPixels().catch((error: unknown) => {
					const why = deviceLost();
					if (why) return unavailable(context, why);
					throw error;
				});
				results.push({ name: label(transition), ms, ...compareWithReference(document, ms, data), hash: hashPixels(data) });
			}
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
		const why = deviceLost();
		if (why) unavailable(context, why);
		expect(renderer.getErrors()).toEqual([]);
		for (const { name, ms, bad, compared } of results) {
			expect(compared, `${name} at ${ms} ms: pixels compared`).toBeGreaterThan(WIDTH * HEIGHT * 0.4);
			expect(bad.slice(0, 5), `${name} at ${ms} ms: ${bad.length} pixels differ on WebGPU`).toEqual([]);
		}
		// Determinism on WebGPU too: a cube frame drawn again after the others is identical.
		renderer.setDocument(transitionDocument(allTransitions3d()[0]!));
		await renderer.renderAt(850);
		expect(hashPixels(await renderer.readPixels())).toBe(results.find((item) => item.name === 'cube3d' && item.ms === 850)?.hash);
	});
});
