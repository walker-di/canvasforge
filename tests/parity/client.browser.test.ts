/**
 * Parity suite, client side (CF-407): every golden scene's bundle is unpacked in Chromium (software
 * WebGL, SwiftShader) and drawn the way the editor and an exported project draw it — renderer-pixi
 * with the browser font loader, a media pipeline in exact (frame-exact decode) mode for video, the
 * shared Three.js bridge for model3d nodes, a manual clock — at each listed frame. Each frame is
 * written as an RGB PNG to `<out>/client/<scene>@<ms>.png` for the compare step.
 *
 * Not part of `bun run test:all`: run by `bun run test:parity` (tests/parity/run.ts), locally or in
 * the Docker job of `.github/workflows/parity.yml`.
 */
import { assetPathFromSrc, createTimelineClock, unpackBundle, type AssetRef, type CFDocument, type Node } from '@canvasforge/core';
import { createModel3dBridge } from '@canvasforge/renderer-3d';
import { createRenderer, type AssetLoader } from '@canvasforge/renderer-pixi';
import { createMediaPipeline } from '@canvasforge/video';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import { encodeRgbPng } from '../../apps/studio/src/lib/png.js';
import { PARITY_SCENES, frameStem } from '../../fixtures/parity/scenes.js';

/** Output folder relative to the repository root (`commands` paths resolve against it). Set by tests/parity/vitest.config.ts. */
declare const __CF_PARITY_OUT__: string;
/** `CF_PARITY_CHROME` of the run: the Chrome binary the client was pinned to, or '' (Playwright's Chromium). Set by tests/parity/vitest.config.ts. */
declare const __CF_PARITY_CHROME__: string;

function toBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
	const binary = atob(text);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

function hasNode(doc: CFDocument, type: Node['type']): boolean {
	const visit = (nodes: readonly Node[]): boolean => nodes.some((node) => node.type === type || (node.type === 'group' && visit(node.children)));
	return doc.scenes.some((scene) => scene.layers.some((layer) => visit(layer.children)));
}

/** An asset loader over the unpacked bundle files (`asset:assets/<sha256>.<ext>`). */
function bundleLoader(files: Map<string, Uint8Array>): AssetLoader {
	const bytesOf = (asset: AssetRef): Uint8Array => {
		const path = assetPathFromSrc(asset.src);
		const bytes = path === null ? undefined : files.get(path);
		if (!bytes) throw new Error(`asset ${asset.id}: ${asset.src} is not in the bundle`);
		return bytes;
	};
	return {
		loadBytes: async (asset) => bytesOf(asset),
		loadBlob: async (asset) => new Blob([bytesOf(asset).slice()], { type: asset.mime })
	};
}

describe('parity client renders', () => {
	// Which browser drew the client frames: the compare step puts it in the report next to the producer's Chrome and,
	// when the binary was pinned (CF_PARITY_CHROME, the Docker job), fails if the two builds differ.
	it('records the browser (user agent, WebGL renderer)', async () => {
		const gl = document.createElement('canvas').getContext('webgl');
		const debug = gl?.getExtension('WEBGL_debug_renderer_info');
		const webglRenderer = gl ? String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'no WebGL';
		const info = { userAgent: navigator.userAgent, webglRenderer, executable: __CF_PARITY_CHROME__ || null };
		expect(info.userAgent).toMatch(/Chrome\//u);
		await commands.writeFile(`${__CF_PARITY_OUT__}/client/browser.json`, `${JSON.stringify(info, null, '\t')}\n`);
	});

	for (const scene of PARITY_SCENES) {
		it(`${scene.name}: frames ${scene.frames.join(', ')} ms`, async () => {
			const bundle = fromBase64(await commands.readFile(`${__CF_PARITY_OUT__}/bundles/${scene.name}.cfz`, 'base64'));
			const { document: doc, files } = await unpackBundle(bundle);
			const assets = bundleLoader(files);
			const warnings: string[] = [];
			const canvas = document.createElement('canvas');
			const bridge = hasNode(doc, 'model3d') ? createModel3dBridge({ three: THREE }) : undefined;
			const renderer = await createRenderer({ canvas, width: doc.width, height: doc.height, resolution: 1, assets, ...(bridge ? { model3d: bridge } : {}) });
			const clock = createTimelineClock({ mode: 'manual', durationMs: doc.scenes.reduce((sum, s) => sum + s.durationMs, 0) });
			const pipeline = hasNode(doc, 'video') ? createMediaPipeline({ renderer, assets, clock, mode: 'exact', onWarning: (id, message) => warnings.push(`${id}: ${message}`) }) : undefined;
			try {
				renderer.setDocument(doc);
				await renderer.whenReady();
				const colours = new Set<number>();
				for (const ms of scene.frames) {
					clock.seek(ms);
					await renderer.renderAt(ms, { hideGuides: true });
					const { width, height, pixels } = await renderer.readPixels();
					expect([width, height]).toEqual([doc.width, doc.height]);
					// Every golden is opaque (scene backgrounds); composite over black anyway, as the server's PNG is RGB.
					const png = encodeRgbPng(width, height, (x, y) => {
						const o = (y * width + x) * 4;
						const a = pixels[o + 3]! / 255;
						return [Math.round(pixels[o]! * a), Math.round(pixels[o + 1]! * a), Math.round(pixels[o + 2]! * a)];
					});
					for (let o = 0; o < pixels.length; o += 4 * 97) colours.add((pixels[o]! << 16) | (pixels[o + 1]! << 8) | pixels[o + 2]!);
					await commands.writeFile(`${__CF_PARITY_OUT__}/client/${frameStem(scene.name, ms)}.png`, toBase64(png), 'base64');
				}
				// Not a blank canvas: the scene drew something.
				expect(colours.size).toBeGreaterThan(1);
				expect(warnings).toEqual([]);
			} finally {
				pipeline?.destroy();
				renderer.destroy();
				clock.destroy();
				bridge?.destroy();
			}
		});
	}
});
