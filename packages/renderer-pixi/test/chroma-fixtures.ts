import { chromaKeyPixel, type Filter, type ImageNode } from '@canvasforge/core';
import type { PixelData } from '../src/index.js';
import { identity, px, type RGBA } from './helpers.js';

/** Chroma key test fixtures shared by the WebGL and WebGPU tests (CF-205). */

export type ChromaKey = Extract<Filter, { type: 'chroma_key' }>;

/** An image node of the `photo` asset at the origin, drawn with `fit: 'fill'`. */
export function imageNode(id: string, width: number, height: number, extra: Partial<ImageNode> = {}): ImageNode {
	return { visible: true, locked: false, transform: { ...identity }, opacity: 1, id, type: 'image', assetId: 'photo', width, height, fit: 'fill', ...extra };
}

/** The asset table entry of the `photo` asset. */
export const photoAsset = { photo: { id: 'photo', kind: 'image' as const, src: 'asset:photo', mime: 'image/png' } };

/**
 * Green-screen fixture drawn with a 2D canvas: pure green (#00ff00) with an
 * anti-aliased red disc, a yellow-green fringe ring around it (spill) and a
 * blue square. Returns the PNG and its straight RGBA (opaque everywhere, so
 * the PNG round trip is exact).
 */
export async function greenScreen(): Promise<{ png: Uint8Array; source: PixelData }> {
	const width = 48;
	const height = 32;
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	context.fillStyle = '#00ff00';
	context.fillRect(0, 0, width, height);
	context.fillStyle = '#7fd040';
	context.beginPath();
	context.arc(16, 16, 12, 0, Math.PI * 2);
	context.fill();
	context.fillStyle = '#e03020';
	context.beginPath();
	context.arc(16, 16, 9.5, 0, Math.PI * 2);
	context.fill();
	context.fillStyle = '#2040e0';
	context.fillRect(34, 6, 10, 20);
	const pixels = context.getImageData(0, 0, width, height).data;
	const blob = await canvas.convertToBlob({ type: 'image/png' });
	return { png: new Uint8Array(await blob.arrayBuffer()), source: { width, height, pixels } };
}

/** A green (#00ff00) chroma key. */
export const key = (similarity: number, smoothness: number, spill: number): ChromaKey => ({
	type: 'chroma_key',
	color: '#00ff00',
	similarity,
	smoothness,
	spill
});

/** Expected straight RGBA (0..255) of the keyed source pixel (core `chromaKeyPixel`). */
export function expected(source: PixelData, x: number, y: number, filter: ChromaKey): RGBA {
	const [r, g, b, a] = px(source, x, y).map((value) => value / 255) as [number, number, number, number];
	const out = chromaKeyPixel([r, g, b, a], { key: [0, 1, 0], similarity: filter.similarity, smoothness: filter.smoothness, spill: filter.spill });
	return out.map((value) => Math.round(value * 255)) as RGBA;
}
