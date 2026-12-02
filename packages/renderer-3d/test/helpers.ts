// Shared helpers of the renderer-3d browser tests (CF-308).
import type { AssetRef, Model3dNode } from '@canvasforge/core';
import type { Model3dPrepareContext, PixelData } from '@canvasforge/renderer-pixi';
import * as THREE from 'three';
import { expect } from 'vitest';
import { commands } from 'vitest/browser';
import { createModel3dBridge, type Model3dBridgeApi, type Model3dBridgeOptions } from '../src/index.js';

export const identity = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

/** A model3d node (a cube primitive at the origin, 64 x 64, no environment map) with `extra` merged in. */
export function model(id: string, extra: Partial<Model3dNode> = {}): Model3dNode {
	return {
		id,
		type: 'model3d',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 64,
		height: 64,
		source: { kind: 'primitive', shape: 'cube' },
		rotX: 0,
		rotY: 0,
		rotZ: 0,
		camera: { fov: 35, distance: 4 },
		environment: 'none',
		...extra
	};
}

/** A model3d asset entry for `id`. */
export function modelAsset(id: string, mime = 'model/gltf-binary', src = `asset:${id}.glb`): AssetRef {
	return { id, kind: 'model3d', src, mime };
}

/** A prepare context over an in-memory asset table keyed by asset id. */
export function context(table: Record<string, Uint8Array> = {}): Model3dPrepareContext & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		assets: {
			async loadBytes(asset: AssetRef): Promise<Uint8Array> {
				calls.push(asset.id);
				const bytes = table[asset.id];
				if (!bytes) throw new Error(`no bytes for ${asset.id}`);
				return bytes;
			}
		}
	};
}

const live: Model3dBridgeApi[] = [];

/** A bridge on the test's `three`; destroyed by {@link cleanupBridges}. */
export function makeBridge(options: Partial<Model3dBridgeOptions> = {}): Model3dBridgeApi {
	const bridge = createModel3dBridge({ three: THREE, ...options });
	live.push(bridge);
	return bridge;
}

export function cleanupBridges(): void {
	for (const bridge of live.splice(0)) bridge.destroy();
}

/** Straight RGBA of an ImageBitmap (closes it). */
export function bitmapPixels(bitmap: ImageBitmap): PixelData {
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context2d = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context2d.drawImage(bitmap, 0, 0);
	bitmap.close();
	return { width: canvas.width, height: canvas.height, pixels: context2d.getImageData(0, 0, canvas.width, canvas.height).data };
}

/** Draw `nodeId` and read its pixels; fails when the bridge draws nothing. */
export function drawPixels(bridge: Model3dBridgeApi, nodeId: string, localMs: number, width = 64, height = 64): PixelData {
	const bitmap = bridge.draw(nodeId, localMs, { width, height });
	if (!bitmap) throw new Error(`bridge drew nothing for ${nodeId}`);
	return bitmapPixels(bitmap);
}

/** Number of pixels with alpha over 16. */
export function coverage(data: PixelData): number {
	let count = 0;
	for (let i = 3; i < data.pixels.length; i += 4) if ((data.pixels[i] as number) > 16) count++;
	return count;
}

/** Mean position of the pixels `match` accepts, or `undefined` when there are none. */
export function centroid(data: PixelData, match: (r: number, g: number, b: number, a: number) => boolean): { x: number; y: number; count: number } | undefined {
	let sx = 0;
	let sy = 0;
	let count = 0;
	for (let y = 0; y < data.height; y++) {
		for (let x = 0; x < data.width; x++) {
			const i = (y * data.width + x) * 4;
			if (match(data.pixels[i] as number, data.pixels[i + 1] as number, data.pixels[i + 2] as number, data.pixels[i + 3] as number)) {
				sx += x;
				sy += y;
				count++;
			}
		}
	}
	return count === 0 ? undefined : { x: sx / count, y: sy / count, count };
}

/** Largest per-channel difference between two images of the same size. */
export function maxDifference(a: PixelData, b: PixelData): number {
	let max = 0;
	for (let i = 0; i < a.pixels.length; i++) max = Math.max(max, Math.abs((a.pixels[i] as number) - (b.pixels[i] as number)));
	return max;
}

function luma(data: PixelData): Float64Array {
	// Over white, so transparent pixels and the shape's silhouette both count.
	const out = new Float64Array(data.width * data.height);
	for (let i = 0; i < out.length; i++) {
		const a = (data.pixels[i * 4 + 3] as number) / 255;
		const r = (data.pixels[i * 4] as number) * a + 255 * (1 - a);
		const g = (data.pixels[i * 4 + 1] as number) * a + 255 * (1 - a);
		const b = (data.pixels[i * 4 + 2] as number) * a + 255 * (1 - a);
		out[i] = 0.299 * r + 0.587 * g + 0.114 * b;
	}
	return out;
}

/**
 * Mean SSIM of two images' luma over white (8 x 8 windows, stride 4; Wang et al. 2004 constants),
 * as in exporter-svg's parity harness. 1 means identical structure.
 */
export function ssim(a: PixelData, b: PixelData): number {
	if (a.width !== b.width || a.height !== b.height) throw new Error('ssim: size mismatch');
	const x = luma(a);
	const y = luma(b);
	const c1 = (0.01 * 255) ** 2;
	const c2 = (0.03 * 255) ** 2;
	const size = 8;
	let total = 0;
	let count = 0;
	for (let top = 0; top + size <= a.height; top += 4) {
		for (let left = 0; left + size <= a.width; left += 4) {
			let sx = 0;
			let sy = 0;
			let sxx = 0;
			let syy = 0;
			let sxy = 0;
			for (let j = 0; j < size; j++) {
				for (let i = 0; i < size; i++) {
					const index = (top + j) * a.width + left + i;
					const vx = x[index] as number;
					const vy = y[index] as number;
					sx += vx;
					sy += vy;
					sxx += vx * vx;
					syy += vy * vy;
					sxy += vx * vy;
				}
			}
			const n = size * size;
			const mx = sx / n;
			const my = sy / n;
			const vx = sxx / n - mx * mx;
			const vy = syy / n - my * my;
			const cov = sxy / n - mx * my;
			total += ((2 * mx * my + c1) * (2 * cov + c2)) / ((mx * mx + my * my + c1) * (vx + vy + c2));
			count++;
		}
	}
	return total / count;
}

// ---------------------------------------------------------------- goldens

declare const __CF_CI__: boolean;
const UPDATE = import.meta.env.VITE_CF_UPDATE_GOLDENS === '1';
/** Vitest resolves `commands.readFile` / `writeFile` against the project root. */
const GOLDEN_DIR = 'packages/renderer-3d/test/goldens';
const ACTUAL_DIR = 'packages/renderer-3d/test/__actual__';
/**
 * Lowest mean SSIM a 3D frame may have against its golden. One baseline serves every platform:
 * SwiftShader's rasterisation and Three's shader precision differ slightly between macOS and the
 * Linux CI runner (edge anti-aliasing, a level or two of shading), which SSIM tolerates while a
 * wrong pose, colour, light or camera drops it well below.
 */
export const MIN_SSIM = 0.9;

function toBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
	const binary = atob(value);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

async function encodePng(data: PixelData): Promise<Uint8Array> {
	const canvas = new OffscreenCanvas(data.width, data.height);
	(canvas.getContext('2d') as OffscreenCanvasRenderingContext2D).putImageData(new ImageData(new Uint8ClampedArray(data.pixels), data.width, data.height), 0, 0);
	return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

async function decodePng(bytes: Uint8Array): Promise<PixelData> {
	const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context2d = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context2d.drawImage(bitmap, 0, 0);
	return { width: bitmap.width, height: bitmap.height, pixels: context2d.getImageData(0, 0, bitmap.width, bitmap.height).data };
}

/**
 * Compare `actual` with `goldens/<name>.png` by SSIM ({@link MIN_SSIM}); write the golden when it is
 * missing (outside CI) or the run sets `VITE_CF_UPDATE_GOLDENS=1`. Returns the SSIM (1 when written).
 */
export async function expectGolden(name: string, actual: PixelData): Promise<number> {
	const path = `${GOLDEN_DIR}/${name}.png`;
	let stored: Uint8Array | undefined;
	if (!UPDATE) {
		try {
			stored = fromBase64(await commands.readFile(path, 'base64'));
		} catch {
			stored = undefined;
		}
	}
	if (!stored) {
		if (!UPDATE && __CF_CI__) {
			await commands.writeFile(`${ACTUAL_DIR}/${name}.png`, toBase64(await encodePng(actual)), 'base64');
			throw new Error(`missing golden ${path}; the actual render is in ${ACTUAL_DIR}/${name}.png`);
		}
		await commands.writeFile(path, toBase64(await encodePng(actual)), 'base64');
		console.info(`[golden] wrote ${path}; review it before committing`);
		expect(actual.width).toBeGreaterThan(0);
		return 1;
	}
	const golden = await decodePng(stored);
	expect([actual.width, actual.height], 'golden size').toEqual([golden.width, golden.height]);
	const score = ssim(actual, golden);
	if (score < MIN_SSIM && __CF_CI__) await commands.writeFile(`${ACTUAL_DIR}/${name}.png`, toBase64(await encodePng(actual)), 'base64');
	expect(score, `SSIM of ${name} against ${path}`).toBeGreaterThanOrEqual(MIN_SSIM);
	return score;
}
