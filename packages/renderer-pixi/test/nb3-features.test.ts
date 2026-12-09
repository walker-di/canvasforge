import type { CFDocument } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createRenderer, rasterizeLayer, type AssetLoader, type Renderer } from '../src/index.js';

const EMPTY_ASSETS: AssetLoader = {
	async loadBytes(asset) {
		throw new Error(`unexpected asset load: ${asset.id}`);
	}
};

function makeParallaxDoc(background = '#00000000'): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc-nb3-render',
		title: 'NB3 Render',
		width: 400,
		height: 300,
		fps: 30,
		background,
		fonts: [],
		assets: {},
		scenes: [
			{
				id: 's1',
				name: 'Scene 1',
				durationMs: 2000,
				layers: [
					{
						id: 'l-bg',
						name: 'BG',
						visible: true,
						locked: false,
						opacity: 1,
						parallax: 0.3,
						children: [
							{
								id: 'n-bg',
								type: 'shape',
								name: 'BG Rect',
								visible: true,
								locked: false,
								opacity: 1,
								transform: { x: 50, y: 50, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
								shape: 'rect',
								width: 100,
								height: 100,
								fill: '#2255aa'
							}
						]
					},
					{
						id: 'l-fg',
						name: 'FG',
						visible: true,
						locked: false,
						opacity: 1,
						parallax: 1.5,
						children: [
							{
								id: 'n-fg',
								type: 'shape',
								name: 'FG Rect',
								visible: true,
								locked: false,
								opacity: 1,
								transform: { x: 180, y: 80, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
								shape: 'rect',
								width: 100,
								height: 100,
								fill: '#ee4433'
							}
						]
					}
				]
			}
		],
		audioTracks: []
	};
}

describe('Phase 1C renderer-pixi features', () => {
	const renderers: Renderer[] = [];

	afterEach(() => {
		for (const r of renderers.splice(0)) r.destroy();
	});

	it('detects GPU maxTextureSize and exports tiled PNG cleanly when output exceeds maxTextureSize', async () => {
		const renderer = await createRenderer({
			width: 400,
			height: 300,
			resolution: 1,
			maxTextureSize: 256,
			assets: EMPTY_ASSETS
		});
		renderers.push(renderer);
		expect(renderer.maxTextureSize).toBe(256);

		renderer.setDocument(makeParallaxDoc('#102030'));
		await renderer.renderScene('s1', 0);

		// Requested output is 800x600 (> maxTextureSize 256), triggering the tiled OffscreenCanvas compositor.
		const blob = await renderer.extract({ format: 'png', scale: 2 });
		expect(blob.type).toBe('image/png');
		const bitmap = await createImageBitmap(blob);
		expect(bitmap.width).toBe(800);
		expect(bitmap.height).toBe(600);
		bitmap.close();
	});

	it('applies per-layer parallax offset non-mutatingly and clears transparently when alpha < 1', async () => {
		const renderer = await createRenderer({
			width: 400,
			height: 300,
			resolution: 1,
			assets: EMPTY_ASSETS
		});
		renderers.push(renderer);

		renderer.setDocument(makeParallaxDoc('#00000000'));
		await renderer.renderScene('s1', 0);
		const pixels0 = await renderer.readPixels();
		// Corner pixel (0,0) has no node and transparent background -> alpha 0.
		expect(pixels0.pixels[3]).toBe(0);

		renderer.setParallaxOffset(0.1, 0);
		expect(renderer.parallaxOffset()).toEqual({ x: 0.1, y: 0 });
		await renderer.renderScene('s1', 0);
		const pixelsMoved = await renderer.readPixels();
		let diffCount = 0;
		for (let i = 0; i < pixels0.pixels.length; i += 4) {
			if (pixels0.pixels[i] !== pixelsMoved.pixels[i] || pixels0.pixels[i + 3] !== pixelsMoved.pixels[i + 3]) {
				diffCount++;
			}
		}
		expect(diffCount).toBeGreaterThan(100);
	});

	it('rasterizes a single layer in isolation over a transparent background', async () => {
		const blob = await rasterizeLayer(makeParallaxDoc('#112233'), 's1', 'l-fg', 0, {
			assets: EMPTY_ASSETS,
			format: 'png'
		});
		expect(blob.type).toBe('image/png');
		const bitmap = await createImageBitmap(blob);
		expect(bitmap.width).toBe(400);
		expect(bitmap.height).toBe(300);

		// Verify BG rect area (70, 70) is transparent and FG rect area (200, 100) is opaque red.
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(bitmap, 0, 0);
		bitmap.close();
		const bgPixel = ctx.getImageData(70, 70, 1, 1).data;
		const fgPixel = ctx.getImageData(200, 100, 1, 1).data;
		expect(bgPixel[3]).toBe(0);
		expect(fgPixel[3]).toBe(255);
		expect(fgPixel[0]).toBeGreaterThan(200);
	});
});
