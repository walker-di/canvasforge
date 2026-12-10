import { createGeminiImageProvider, createNanoBanana3Provider, type ImageGenerationProvider } from '@canvasforge/ai';
import type { AssetRef, CFDocument } from '@canvasforge/core';
import type { Renderer, RendererOptions } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeAutoSwayOffset, createEditor, createMemoryAssetLoader, type Editor, type EditorAiProvider } from '../src/index.js';

const TINY_PNG_BYTES = new Uint8Array([
	137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
	0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 167, 53, 129, 132, 0, 0, 0, 0, 73, 69,
	78, 68, 174, 66, 96, 130
]);

function makeDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc-nb3',
		title: 'NB3 Test',
		width: 1024,
		height: 1024,
		fps: 30,
		background: '#00000000',
		fonts: [],
		assets: {},
		scenes: [
			{
				id: 's1',
				name: 'Scene 1',
				durationMs: 3000,
				layers: [
					{
						id: 'l1',
						name: 'Base',
						visible: true,
						locked: false,
						opacity: 1,
						parallax: 1,
						children: []
					}
				]
			}
		],
		audioTracks: []
	};
}

function makeFakeRenderer() {
	let parallax = { x: 0, y: 0 };
	const factory = async (_opts: RendererOptions): Promise<Renderer> => ({
		canvas: { style: {}, width: 1024, height: 1024, parentElement: null, remove: () => undefined } as unknown as HTMLCanvasElement,
		maxTextureSize: 4096,
		contextLost: false,
		setDocument: () => undefined,
		setTemplateValues: () => undefined,
		templateValues: () => null,
		applyPatches: () => undefined,
		renderAt: async () => undefined,
		renderScene: async () => undefined,
		extract: async () => new Blob([TINY_PNG_BYTES], { type: 'image/png' }),
		readPixels: async () => ({ width: 1, height: 1, pixels: new Uint8ClampedArray([255, 255, 255, 255]) }),
		nodeDisplay: () => undefined,
		setHiddenNodes: () => undefined,
		hiddenNodes: () => [],
		whenReady: async () => undefined,
		setVideoProvider: () => undefined,
		videoProvider: () => null,
		setModel3dBridge: () => undefined,
		model3dBridge: () => null,
		resize: () => undefined,
		setParallaxOffset: (dx: number, dy: number) => {
			parallax = { x: dx, y: dy };
		},
		parallaxOffset: () => parallax,
		getErrors: () => [],
		stats: () => ({ scenesRetained: 1, texturesLive: 0, managedTextures: 0, videoTextures: 0, model3dTextures: 0, model3dPrepared: 0 }),
		destroy: () => undefined
	});
	return { factory, getParallax: () => parallax };
}

describe('Phase 1C editor features (external assets, SVG decompose, AI, parallax)', () => {
	const editors: Editor[] = [];

	afterEach(() => {
		for (const ed of editors.splice(0)) ed.destroy();
	});

	it('inserts an external AssetRef without inline base64', async () => {
		const fake = makeFakeRenderer();
		const editor = await createEditor({
			document: makeDoc(),
			assets: createMemoryAssetLoader({}),
			renderer: fake.factory,
			audio: false,
			media: false,
			model3d: false
		});
		editors.push(editor);

		const extAsset: AssetRef = {
			id: 'ext-8k-hero',
			kind: 'image',
			src: 'https://r2.example.com/hero-8k.png',
			mime: 'image/png',
			width: 8192,
			height: 4608,
			meta: { ai: { model: 'gemini-nano-banana-3', resolution: '8K' } }
		};
		const { nodeId, assetId } = editor.insertAssetImage(extAsset, { name: 'Hero 8K', fit: 'full-scene' });
		expect(assetId).toBe('ext-8k-hero');
		const doc = editor.store.get();
		expect(doc.assets[assetId]?.src).toBe('https://r2.example.com/hero-8k.png');
		const layer = doc.scenes[0]!.layers[0]!;
		const node = layer.children.find((n) => n.id === nodeId);
		expect(node?.type).toBe('image');
		expect(node?.meta?.ai).toEqual({ model: 'gemini-nano-banana-3', resolution: '8K' });
	});

	it('decomposes an SVG into native editable layers in one atomic undoable command', async () => {
		const fake = makeFakeRenderer();
		const editor = await createEditor({
			document: makeDoc(),
			assets: createMemoryAssetLoader({}),
			renderer: fake.factory,
			audio: false,
			media: false,
			model3d: false
		});
		editors.push(editor);

		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
			<g id="bg"><rect x="0" y="0" width="800" height="600" fill="#112233"/></g>
			<g id="title"><text x="40" y="80" font-size="32" fill="#ffffff">Hello NB3</text></g>
		</svg>`;
		const result = await editor.importSvg(svg, { decompose: true });
		expect(result.layerIds?.length).toBeGreaterThanOrEqual(2);
		expect(result.nodeIds?.length).toBeGreaterThanOrEqual(2);
		const afterLayers = editor.store.get().scenes[0]!.layers.length;
		expect(afterLayers).toBeGreaterThanOrEqual(3);

		// Single atomic undo removes all decomposed layers.
		expect(editor.undo()).toBe(true);
		expect(editor.store.get().scenes[0]!.layers.length).toBe(1);
	});

	it('drives non-mutating parallax preview offsets and deterministic auto-sway', async () => {
		const fake = makeFakeRenderer();
		const editor = await createEditor({
			document: makeDoc(),
			assets: createMemoryAssetLoader({}),
			renderer: fake.factory,
			audio: false,
			media: false,
			model3d: false
		});
		editors.push(editor);

		const beforeDoc = editor.store.get();
		editor.parallax.setPreviewOffset(0.03, -0.02);
		expect(editor.parallax.getPreviewOffset()).toEqual({ x: 0.03, y: -0.02 });
		expect(fake.getParallax()).toEqual({ x: 0.03, y: -0.02 });
		expect(editor.store.get()).toBe(beforeDoc);

		editor.parallax.resetPreviewOffset();
		expect(editor.parallax.getPreviewOffset()).toEqual({ x: 0, y: 0 });

		const sway0 = computeAutoSwayOffset(0, 0.05);
		expect(sway0.x).toBeCloseTo(0, 6);
		expect(sway0.y).toBeCloseTo(0.025, 6);
		const swayHalfPi = editor.parallax.computeAutoSwayOffset(Math.PI / 2, 0.05);
		expect(swayHalfPi.x).toBeCloseTo(0.05, 6);
	});

	it('wires lazy editor.ai provider with generate, decomposeLayers, upscale, and session tracking', async () => {
		const fake = makeFakeRenderer();
		const mockProvider: EditorAiProvider = {
			generate: vi.fn(async () => ({
				interactionId: 'int_1',
				assets: [
					{
						bytes: TINY_PNG_BYTES,
						mimeType: 'image/png',
						width: 1024,
						height: 1024,
						provenance: { provider: 'nano-banana-3', model: 'gemini-nano-banana-3', operation: 'generate', prompt: 'cyberpunk city', resolution: '2K' }
					}
				]
			})),
			edit: vi.fn(async () => ({
				interactionId: 'int_2',
				assets: [{ bytes: TINY_PNG_BYTES, mimeType: 'image/png', width: 1024, height: 1024 }]
			})),
			decomposeLayers: vi.fn(async () => ({
				interactionId: 'int_3',
				assets: [
					{ bytes: TINY_PNG_BYTES, mimeType: 'image/png', width: 1024, height: 1024, label: 'BG' },
					{ bytes: TINY_PNG_BYTES, mimeType: 'image/png', width: 1024, height: 1024, label: 'MG' },
					{ bytes: TINY_PNG_BYTES, mimeType: 'image/png', width: 1024, height: 1024, label: 'FG' }
				]
			})),
			upscale: vi.fn(async () => ({
				interactionId: 'int_4',
				assets: [{ bytes: TINY_PNG_BYTES, mimeType: 'image/png', width: 4096, height: 4096 }]
			}))
		};
		const loader = vi.fn(async () => mockProvider);

		const editor = await createEditor({
			document: makeDoc(),
			assets: createMemoryAssetLoader({}),
			renderer: fake.factory,
			ai: loader,
			audio: false,
			media: false,
			model3d: false
		});
		editors.push(editor);

		expect(editor.ai.available).toBe(true);
		expect(loader).not.toHaveBeenCalled();

		const gen = await editor.ai.generate({ prompt: 'cyberpunk city', resolution: '2K' });
		expect(loader).toHaveBeenCalledTimes(1);
		expect(gen.interactionId).toBe('int_1');
		expect(gen.asset.meta?.ai).toMatchObject({ model: 'gemini-nano-banana-3', resolution: '2K' });
		expect(editor.ai.getSession().interactionId).toBe('int_1');
		expect(editor.ai.getSession().turns).toHaveLength(1);

		const decomposed = await editor.ai.decomposeLayers({ nodeId: gen.nodeId, preset: 'parallax-3' });
		expect(decomposed.layerIds).toHaveLength(3);
		const sceneLayers = editor.store.get().scenes[0]!.layers;
		const addedParallax = sceneLayers.slice(-3).map((l) => l.parallax);
		expect(addedParallax).toEqual([0.3, 0.7, 1.1]);

		const upscaled = await editor.ai.upscale({ nodeId: gen.nodeId, targetResolution: '4K' });
		expect(upscaled.asset.width).toBe(4096);

		editor.ai.resetSession();
		expect(editor.ai.getSession().interactionId).toBeNull();
		expect(editor.ai.getSession().turns).toHaveLength(0);
	});

	it('accepts createNanoBanana3Provider directly with zero adapter (compile-time + runtime parity)', async () => {
		const fake = makeFakeRenderer();
		const b64Png = Buffer.from(TINY_PNG_BYTES).toString('base64');
		const mockFetch: typeof fetch = vi.fn(async () => {
			return new Response(
				JSON.stringify({
					id: 'inter_nb3_direct',
					outputs: [{ type: 'image', mime_type: 'image/png', data: b64Png }]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		}) as unknown as typeof fetch;

		// Compile-time check: ImageGenerationProvider is directly assignable to EditorAiProvider without cast/adapter.
		const nb3Provider: ImageGenerationProvider = createNanoBanana3Provider({
			transport: 'direct',
			apiKey: 'test-key',
			fetch: mockFetch
		});
		const assignableCheck: EditorAiProvider = nb3Provider;

		const editor = await createEditor({
			document: makeDoc(),
			assets: createMemoryAssetLoader({}),
			renderer: fake.factory,
			ai: assignableCheck,
			audio: false,
			media: false,
			model3d: false
		});
		editors.push(editor);

		const generated = await editor.ai.generate({ prompt: 'sunrise over mt fuji', aspectRatio: '16:9', resolution: '1K' });
		expect(generated.interactionId).toBe('inter_nb3_direct');
		expect(generated.asset.mime).toBe('image/png');
		expect(generated.asset.meta?.ai).toMatchObject({ provider: 'nano-banana-3', model: 'gemini-nano-banana-3' });

		const edited = await editor.ai.edit({ nodeId: generated.nodeId, prompt: 'add cherry blossoms' });
		expect(edited.nodeId).toBe(generated.nodeId);

		const upscaled = await editor.ai.upscale({ nodeId: generated.nodeId, targetResolution: '2K' });
		expect(upscaled.nodeId).toBe(generated.nodeId);
		expect(mockFetch).toHaveBeenCalledTimes(3);
	});

	it('accepts createGeminiImageProvider directly with model override, compare, and atomic insertComparisonLayers', async () => {
		const fake = makeFakeRenderer();
		const b64Png = Buffer.from(TINY_PNG_BYTES).toString('base64');
		const requestedUrls: string[] = [];
		const requestedBodies: Record<string, unknown>[] = [];
		const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
			requestedUrls.push(url);
			const parsed = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
			requestedBodies.push(parsed);
			if (url.includes(':generateContent')) {
				return new Response(
					JSON.stringify({
						candidates: [
							{
								content: {
									parts: [{ inlineData: { mimeType: 'image/png', data: b64Png } }]
								}
							}
						]
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				);
			}
			return new Response(
				JSON.stringify({
					id: 'inter_gemini_direct',
					outputs: [{ type: 'image', mime_type: 'image/png', data: b64Png }]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		}) as unknown as typeof fetch;

		// Compile-time parity: createGeminiImageProvider() is directly assignable to EditorAiProvider with zero adapter.
		const geminiProvider: ImageGenerationProvider = createGeminiImageProvider({
			transport: 'direct',
			apiKey: 'test-key',
			fetch: mockFetch
		});
		const assignableCheck: EditorAiProvider = geminiProvider;

		const editor = await createEditor({
			document: makeDoc(),
			assets: createMemoryAssetLoader({}),
			renderer: fake.factory,
			ai: assignableCheck,
			audio: false,
			media: false,
			model3d: false
		});
		editors.push(editor);

		// Per-request model override + '512' resolution
		const flashGen = await editor.ai.generate({
			prompt: 'minimalist origami crane',
			model: 'gemini-3.1-flash-image',
			resolution: '512',
			aspectRatio: '1:1'
		});
		expect(flashGen.asset.mime).toBe('image/png');
		expect(flashGen.asset.meta?.ai).toMatchObject({ model: 'gemini-3.1-flash-image', resolution: '512' });
		expect(requestedBodies[0]?.['model']).toBe('gemini-3.1-flash-image');

		// Side-by-side comparison across two models
		const comparison = await editor.ai.compare({
			models: ['gemini-nano-banana-3', 'gemini-3.1-flash-image'],
			prompt: 'editorial poster of a neon ramen shop',
			aspectRatio: '16:9',
			resolution: '1K'
		});
		expect(comparison.prompt).toBe('editorial poster of a neon ramen shop');
		expect(comparison.entries).toHaveLength(2);
		expect(comparison.entries[0]?.model).toBe('gemini-nano-banana-3');
		expect(comparison.entries[1]?.model).toBe('gemini-3.1-flash-image');
		expect(comparison.entries[0]?.result?.assets.length).toBe(1);
		expect(comparison.entries[1]?.result?.assets.length).toBe(1);
		expect(comparison.totalEstimatedMicroUsd).toBeGreaterThan(0);

		const layersBefore = editor.store.get().scenes[0]!.layers.length;
		const inserted = await editor.ai.insertComparisonLayers(comparison.entries, {
			namePrefix: 'Compare',
			soloTopLayer: true
		});
		expect(inserted.layerIds).toHaveLength(2);
		expect(inserted.nodeIds).toHaveLength(2);
		expect(inserted.assetIds).toHaveLength(2);
		expect(inserted.appliedModels).toEqual(['gemini-nano-banana-3', 'gemini-3.1-flash-image']);

		const sceneLayers = editor.store.get().scenes[0]!.layers;
		expect(sceneLayers).toHaveLength(layersBefore + 2);
		const firstCompLayer = sceneLayers[layersBefore]!;
		const secondCompLayer = sceneLayers[layersBefore + 1]!;
		expect(firstCompLayer.name).toBe('Compare - gemini-nano-banana-3');
		expect(firstCompLayer.visible).toBe(false);
		expect(secondCompLayer.name).toBe('Compare - gemini-3.1-flash-image');
		expect(secondCompLayer.visible).toBe(true);
		expect(firstCompLayer.meta?.ai).toMatchObject({ model: 'gemini-nano-banana-3' });
		expect(secondCompLayer.meta?.aiCompare).toMatchObject({ model: 'gemini-3.1-flash-image' });
		expect(secondCompLayer.children[0]?.type).toBe('image');
		expect(secondCompLayer.children[0]?.meta?.aiCompare).toMatchObject({ model: 'gemini-3.1-flash-image' });

		// Atomic single-undo removes all inserted comparison layers
		expect(editor.undo()).toBe(true);
		expect(editor.store.get().scenes[0]!.layers).toHaveLength(layersBefore);
	});
});
