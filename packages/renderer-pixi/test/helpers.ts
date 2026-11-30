import type { AssetRef, CFDocument, Layer, Node, NodeTransform, Scene, ShapeNode, TextNode } from '@canvasforge/core';
import { expect } from 'vitest';
import { createRenderer, type PixelData, type Renderer, type RendererOptions } from '../src/index.js';

export const identity: NodeTransform = {
	x: 0,
	y: 0,
	scaleX: 1,
	scaleY: 1,
	rotation: 0,
	skewX: 0,
	skewY: 0,
	anchorX: 0,
	anchorY: 0
};

export function rect(id: string, extra: Partial<ShapeNode> = {}): ShapeNode {
	return {
		id,
		type: 'shape',
		shape: 'rect',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 32,
		height: 32,
		fill: '#ff0000',
		...extra
	};
}

export function text(id: string, value: string, extra: Partial<TextNode> = {}): TextNode {
	return {
		id,
		type: 'text',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 200,
		autoHeight: true,
		text: value,
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'sans-serif', fontSize: 24, fontWeight: 700, italic: false, fill: '#ffffff', letterSpacing: 0 },
		...extra
	};
}

export function layer(id: string, children: Node[], extra: Partial<Layer> = {}): Layer {
	return { id, name: id, visible: true, locked: false, opacity: 1, children, ...extra };
}

export function scene(id: string, children: Node[], extra: Partial<Scene> = {}): Scene {
	return { id, name: id, durationMs: 1000, layers: [layer(`${id}-layer`, children)], ...extra };
}

export function doc(scenes: Scene[], extra: Partial<CFDocument> = {}): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Test',
		width: 64,
		height: 64,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets: {},
		variables: {},
		scenes,
		audioTracks: [],
		...extra
	};
}

/** Asset loader over an in-memory table keyed by asset id. */
export function memoryAssets(table: Record<string, Uint8Array> = {}): RendererOptions['assets'] & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		async loadBytes(asset: AssetRef): Promise<Uint8Array> {
			calls.push(asset.id);
			const bytes = table[asset.id];
			if (!bytes) throw new Error(`no bytes for ${asset.id}`);
			return bytes;
		}
	};
}

const live: Renderer[] = [];

/** A WebGL renderer with no font loader (system fonts only) that the test destroys via `cleanup`. */
export async function makeRenderer(options: Partial<RendererOptions> = {}): Promise<Renderer> {
	const renderer = await createRenderer({
		width: 64,
		height: 64,
		preference: 'webgl',
		assets: memoryAssets(),
		fonts: { ensure: async () => {} },
		...options
	});
	live.push(renderer);
	return renderer;
}

export function cleanup(): void {
	for (const renderer of live.splice(0)) renderer.destroy();
}

export type RGBA = [number, number, number, number];

/** Pixel at device px `(x, y)`. */
export function px(data: PixelData, x: number, y: number): RGBA {
	const i = (Math.floor(y) * data.width + Math.floor(x)) * 4;
	return [data.pixels[i] as number, data.pixels[i + 1] as number, data.pixels[i + 2] as number, data.pixels[i + 3] as number];
}

/** Assert a pixel equals `expected` within 2/255 per channel. */
export function expectPixel(data: PixelData, x: number, y: number, expected: RGBA, tolerance = 2): void {
	const actual = px(data, x, y);
	const close = actual.every((value, index) => Math.abs(value - (expected[index] as number)) <= tolerance);
	expect(close, `pixel (${x}, ${y}) = [${actual.join(', ')}], expected [${expected.join(', ')}]`).toBe(true);
}

/** Number of pixels in `[x0, x1) x [y0, y1)` whose colour differs from `background` by more than 16 in any channel. */
export function countInk(data: PixelData, x0: number, y0: number, x1: number, y1: number, background: RGBA): number {
	let count = 0;
	for (let y = y0; y < y1; y++) {
		for (let x = x0; x < x1; x++) {
			const pixel = px(data, x, y);
			if (pixel.some((value, index) => Math.abs(value - (background[index] as number)) > 16)) count++;
		}
	}
	return count;
}

/** Encode a `width` x `height` RGBA image as PNG bytes via OffscreenCanvas. */
export async function pngBytes(width: number, height: number, rgba: number[]): Promise<Uint8Array> {
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
	const blob = await canvas.convertToBlob({ type: 'image/png' });
	return new Uint8Array(await blob.arrayBuffer());
}

export function utf8(value: string): Uint8Array {
	return new TextEncoder().encode(value);
}
