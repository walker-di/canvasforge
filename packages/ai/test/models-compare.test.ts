import { createStore, type CFDocument, type ImageNode } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import {
	AiError,
	GEMINI_IMAGE_MICRO_USD,
	GEMINI_IMAGE_MODELS,
	GEMINI_IMAGE_MODEL_IDS,
	GEMINI_IMAGE_RESOLUTIONS,
	NB3_ASPECT_RATIOS,
	adaptRequestForModel,
	applyComparisonLayers,
	createAiSession,
	createGeminiImageProvider,
	createNanoBanana3Provider,
	encodeBase64Bytes,
	estimateCompareMicroUsd,
	estimateGeminiImageMicroUsd,
	estimateNanoBanana3MicroUsd,
	getGeminiImageDimensions,
	getGeminiImageModelSpec,
	isGeminiImageModelId,
	appendAiSessionTurn,
	type AiCompareModelEntry,
	type AiProgressEvent,
	type GeminiImageModelId,
	type Nb3ReferenceImage
} from '../src/index.js';

const TINY_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
const TINY_PNG_B64 = encodeBase64Bytes(TINY_PNG);

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

function makeDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc-compare',
		title: 'Compare Test Doc',
		width: 1920,
		height: 1080,
		fps: 30,
		background: '#00000000',
		scenes: [
			{
				id: 'scene-1',
				name: 'Scene 1',
				width: 1920,
				height: 1080,
				durationMs: 3000,
				background: '#00000000',
				layers: []
			}
		],
		assets: {},
		fonts: [],
		variables: {},
		audioTracks: []
	};
}

function makeCounterId(): (prefix: string) => string {
	let n = 0;
	return (prefix: string) => `${prefix}_${++n}`;
}

function makeRefs(count: number): readonly Nb3ReferenceImage[] {
	return Array.from({ length: count }, (_, i) => ({
		role: 'object' as const,
		mimeType: 'image/png',
		bytes: new Uint8Array([1, 2, 3, i])
	}));
}

describe('GEMINI_IMAGE_MODELS catalog & helpers', () => {
	it('declares all 6 verified models with exact specs and pricing', () => {
		expect(GEMINI_IMAGE_MODEL_IDS).toEqual([
			'gemini-nano-banana-3',
			'gemini-nano-banana-2.1',
			'gemini-3-pro-image',
			'gemini-3.1-flash-image',
			'gemini-3.1-flash-lite-image',
			'gemini-2.5-flash-image'
		]);
		expect(GEMINI_IMAGE_RESOLUTIONS).toEqual(['512', '1K', '2K', '4K', '8K']);

		const nb3 = getGeminiImageModelSpec('gemini-nano-banana-3');
		expect(nb3.preferredApiMode).toBe('interactions');
		expect(nb3.resolutions).toEqual(['1K', '2K', '4K', '8K']);
		expect(nb3.aspectRatios).toHaveLength(14);
		expect(nb3.transparency).toBe(true);
		expect(nb3.layerDecomposition).toBe(true);
		expect(nb3.layeredSvg).toBe(true);
		expect(nb3.hardMaskInpaint).toBe(true);
		expect(nb3.upscale).toBe(true);
		expect(nb3.densePerception).toBe(true);
		expect(nb3.pricingMicroUsd).toEqual({ '1K': 33_600, '2K': 50_400, '4K': 113_400, '8K': 340_200 });

		const nb21 = getGeminiImageModelSpec('gemini-nano-banana-2.1');
		expect(nb21.preferredApiMode).toBe('interactions');
		expect(nb21.resolutions).toEqual(['1K', '2K', '4K']);
		expect(nb21.aspectRatios).toEqual(NB3_ASPECT_RATIOS);
		expect(nb21.transparency).toBe(false);
		expect(nb21.pricingMicroUsd).toEqual({ '1K': 33_600, '2K': 50_400, '4K': 113_400 });

		const pro = getGeminiImageModelSpec('gemini-3-pro-image');
		expect(pro.preferredApiMode).toBe('interactions');
		expect(pro.resolutions).toEqual(['1K', '2K', '4K']);
		expect(pro.aspectRatios).toHaveLength(10);
		expect(pro.aspectRatios).not.toContain('4:1');
		expect(pro.thinkingLevels).toEqual([]);
		expect(pro.thinkingSummaries).toBe(true);
		expect(pro.grounding).toEqual(['web_search']);
		expect(pro.maxObjectReferences).toBe(6);
		expect(pro.maxCharacterReferences).toBe(5);
		expect(pro.maxStyleReferences).toBe(3);
		expect(pro.pricingMicroUsd).toEqual({ '1K': 134_000, '2K': 134_000, '4K': 240_000 });

		const flash31 = getGeminiImageModelSpec('gemini-3.1-flash-image');
		expect(flash31.resolutions).toEqual(['512', '1K', '2K', '4K']);
		expect(flash31.pricingMicroUsd).toEqual({ '512': 45_000, '1K': 67_000, '2K': 101_000, '4K': 151_000 });

		const lite = getGeminiImageModelSpec('gemini-3.1-flash-lite-image');
		expect(lite.preferredApiMode).toBe('generateContent');
		expect(lite.resolutions).toEqual(['1K']);
		expect(lite.thinkingLevels).toEqual(['minimal', 'high']);
		expect(lite.thinkingSummaries).toBe(false);
		expect(lite.grounding).toEqual([]);
		expect(lite.maxReferences).toBe(1);
		expect(lite.pricingMicroUsd).toEqual({ '1K': 33_600 });

		const flash25 = getGeminiImageModelSpec('gemini-2.5-flash-image');
		expect(flash25.preferredApiMode).toBe('generateContent');
		expect(flash25.resolutions).toEqual(['1K']);
		expect(flash25.omitImageSize).toBe(true);
		expect(flash25.aspectRatios).toHaveLength(10);
		expect(flash25.thinkingLevels).toEqual([]);
		expect(flash25.thinkingSummaries).toBe(false);
		expect(flash25.grounding).toEqual([]);
		expect(flash25.maxReferences).toBe(3);
		expect(flash25.pricingMicroUsd).toEqual({ '1K': 39_000 });

		expect(Object.keys(GEMINI_IMAGE_MODELS)).toHaveLength(6);
		expect(isGeminiImageModelId('gemini-3-pro-image')).toBe(true);
		expect(isGeminiImageModelId('unknown-model')).toBe(false);
		expect(() => getGeminiImageModelSpec('unknown-model' as GeminiImageModelId)).toThrow(AiError);
	});
});

describe('adaptRequestForModel', () => {
	it('clamps resolution, panoramic ratios, thinking, grounding, background, and references cleanly', () => {
		const proRes = adaptRequestForModel('gemini-3-pro-image', {
			resolution: '8K',
			aspectRatio: '8:1',
			thinkingLevel: 'high',
			thinkingSummaries: 'auto',
			grounding: { webSearch: true, imageSearch: true },
			background: 'transparent',
			references: makeRefs(2)
		});
		expect(proRes.adapted.resolution).toBe('4K');
		expect(proRes.adapted.aspectRatio).toBe('21:9');
		expect(proRes.adapted.thinkingLevel).toBeUndefined();
		expect(proRes.adapted.thinkingSummaries).toBe('auto');
		expect(proRes.adapted.grounding).toEqual({ webSearch: true });
		expect(proRes.adapted.background).toBeUndefined();
		expect(proRes.adapted.references).toHaveLength(2);
		expect(proRes.notes.length).toBeGreaterThanOrEqual(5);

		const liteRes = adaptRequestForModel('gemini-3.1-flash-lite-image', {
			resolution: '2K',
			aspectRatio: '1:8',
			thinkingLevel: 'medium',
			thinkingSummaries: 'auto',
			grounding: { webSearch: true },
			background: 'transparent',
			references: makeRefs(5)
		});
		expect(liteRes.adapted.resolution).toBe('1K');
		expect(liteRes.adapted.aspectRatio).toBe('1:8');
		expect(liteRes.adapted.thinkingLevel).toBe('minimal');
		expect(liteRes.adapted.thinkingSummaries).toBeUndefined();
		expect(liteRes.adapted.grounding).toBeUndefined();
		expect(liteRes.adapted.background).toBeUndefined();
		expect(liteRes.adapted.references).toHaveLength(1);

		const flash25Res = adaptRequestForModel('gemini-2.5-flash-image', {
			resolution: '4K',
			aspectRatio: '1:4',
			thinkingLevel: 'minimal',
			references: makeRefs(6)
		});
		expect(flash25Res.adapted.resolution).toBe('1K');
		expect(flash25Res.adapted.aspectRatio).toBe('9:16');
		expect(flash25Res.adapted.thinkingLevel).toBeUndefined();
		expect(flash25Res.adapted.references).toHaveLength(3);

		// 512 clamps up to 1K on NB3, preserved on 3.1 Flash Image
		expect(adaptRequestForModel('gemini-nano-banana-3', { resolution: '512' }).adapted.resolution).toBe('1K');
		expect(adaptRequestForModel('gemini-3.1-flash-image', { resolution: '512' }).adapted.resolution).toBe('512');
	});
});

describe('multi-model pricing', () => {
	it('computes exact per-model and compare micro-USD estimates while preserving NB3 compatibility', () => {
		expect(GEMINI_IMAGE_MICRO_USD['gemini-3-pro-image']['4K']).toBe(240_000);
		expect(GEMINI_IMAGE_MICRO_USD['gemini-3.1-flash-image']['512']).toBe(45_000);
		expect(getGeminiImageDimensions('1:1', '512')).toEqual({ width: 512, height: 512 });

		// NB3 parity
		expect(
			estimateGeminiImageMicroUsd('gemini-nano-banana-3', {
				operation: 'generate',
				resolution: '2K',
				thinkingLevel: 'high'
			})
		).toBe(
			estimateNanoBanana3MicroUsd({
				operation: 'generate',
				resolution: '2K',
				thinkingLevel: 'high'
			})
		);

		// 2.5 Flash has zero thinking headroom
		expect(
			estimateGeminiImageMicroUsd('gemini-2.5-flash-image', {
				operation: 'generate',
				resolution: '4K',
				thinkingLevel: 'high'
			})
		).toBe(39_000);

		// Compare total equals sum of individual models
		const models: readonly GeminiImageModelId[] = [
			'gemini-nano-banana-3',
			'gemini-3-pro-image',
			'gemini-3.1-flash-image',
			'gemini-2.5-flash-image'
		];
		const expectedSum = models.reduce(
			(acc, m) => acc + estimateGeminiImageMicroUsd(m, { operation: 'generate', resolution: '1K' }),
			0
		);
		expect(estimateCompareMicroUsd(models, { resolution: '1K' })).toBe(expectedSum);
	});
});

describe('createGeminiImageProvider multi-model routing & guards', () => {
	it('exports createGeminiImageProvider as an alias of createNanoBanana3Provider', () => {
		expect(createGeminiImageProvider).toBe(createNanoBanana3Provider);
	});

	it('auto-selects interactions vs generateContent per model and omits imageSize on 2.5 Flash', async () => {
		const calls: { url: string; body: Record<string, unknown> }[] = [];
		const provider = createGeminiImageProvider({
			transport: 'direct',
			apiKey: 'test-key',
			fetch: async (url, init) => {
				const urlStr = String(url);
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				calls.push({ url: urlStr, body });
				if (urlStr.includes(':generateContent')) {
					return jsonResponse({
						candidates: [
							{
								content: {
									parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }]
								}
							}
						]
					});
				}
				return jsonResponse({
					id: 'inter_1',
					status: 'completed',
					outputs: [{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 }]
				});
			}
		});

		await provider.generate({
			model: 'gemini-3-pro-image',
			prompt: 'Studio watch',
			resolution: '8K',
			aspectRatio: '4:1',
			thinkingLevel: 'high',
			grounding: { webSearch: true, imageSearch: true }
		});
		expect(calls[0]?.url).toContain('/v1beta/interactions');
		expect(calls[0]?.body.model).toBe('gemini-3-pro-image');
		expect(calls[0]?.body.response_format).toEqual({
			type: 'image',
			aspect_ratio: '21:9',
			image_size: '4K'
		});
		expect(calls[0]?.body.generation_config).toBeUndefined();
		expect(calls[0]?.body.tools).toEqual([{ type: 'google_search', search_types: ['web_search'] }]);

		await provider.generate({
			model: 'gemini-2.5-flash-image',
			prompt: 'Studio watch',
			resolution: '2K',
			aspectRatio: '1:8',
			thinkingLevel: 'medium'
		});
		expect(calls[1]?.url).toContain('/v1beta/models/gemini-2.5-flash-image:generateContent');
		const genConfig = calls[1]?.body.generationConfig as {
			imageConfig?: Record<string, unknown>;
			thinkingConfig?: unknown;
		};
		expect(genConfig.imageConfig).toEqual({ aspectRatio: '9:16' });
		expect(genConfig.thinkingConfig).toBeUndefined();

		await provider.generate({
			model: 'gemini-3.1-flash-lite-image',
			prompt: 'Studio watch',
			thinkingLevel: 'medium'
		});
		expect(calls[2]?.url).toContain('/v1beta/models/gemini-3.1-flash-lite-image:generateContent');
		const liteGenConfig = calls[2]?.body.generationConfig as {
			thinkingConfig?: { thinkingLevel?: string };
		};
		expect(liteGenConfig.thinkingConfig?.thinkingLevel).toBe('MINIMAL');
	});

	it('rejects all NB3-only operations on non-NB3 models with UNSUPPORTED_OPERATION', async () => {
		const provider = createGeminiImageProvider({
			transport: 'direct',
			apiKey: 'k',
			fetch: async () => jsonResponse({})
		});
		const img = { bytes: TINY_PNG, mimeType: 'image/png', width: 512, height: 512 };

		await expect(
			provider.decomposeLayers({ model: 'gemini-3-pro-image', image: img })
		).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
		await expect(
			provider.generateLayeredSvg({ model: 'gemini-3.1-flash-image', prompt: 'Poster' })
		).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
		await expect(
			provider.inpaintMask({
				model: 'gemini-nano-banana-2.1',
				baseImage: img,
				maskImage: img,
				mode: 'hard',
				prompt: 'Replace cup'
			})
		).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
		await expect(
			provider.upscale({ model: 'gemini-3-pro-image', images: [img], targetResolution: '4K' })
		).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
		await expect(
			provider.generatePerceptionMap({ model: 'gemini-2.5-flash-image', image: img, kind: 'depth' })
		).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
		await expect(
			provider.removeBackground({ model: 'gemini-3.1-flash-lite-image', image: img })
		).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
	});

	it('never passes previousInteractionId across mismatched session models', async () => {
		const capturedBodies: Record<string, unknown>[] = [];
		const provider = createGeminiImageProvider({
			transport: 'direct',
			apiKey: 'k',
			fetch: async (_url, init) => {
				capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
				return jsonResponse({
					id: 'inter_next',
					status: 'completed',
					outputs: [{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 }]
				});
			}
		});

		const session = appendAiSessionTurn(createAiSession({ id: 's1', model: 'gemini-nano-banana-3' }), {
			id: 't1',
			interactionId: 'inter_nb3_1',
			operation: 'generate',
			prompt: 'Base',
			createdAt: '2026-12-10T00:00:00Z',
			assetCount: 1
		});

		// Same model inherits previous_interaction_id
		await provider.generate({ model: 'gemini-nano-banana-3', prompt: 'Refine', session });
		expect(capturedBodies[0]?.previous_interaction_id).toBe('inter_nb3_1');

		// Mismatched model omits previous_interaction_id
		await provider.generate({ model: 'gemini-3-pro-image', prompt: 'Refine', session });
		expect(capturedBodies[1]?.previous_interaction_id).toBeUndefined();
	});
});

describe('provider.compare (direct & proxy)', () => {
	it('runs models in parallel with partial-failure tolerance, adaptations, latency and totals', async () => {
		const progressModels: string[] = [];
		const provider = createGeminiImageProvider({
			transport: 'direct',
			apiKey: 'k',
			fetch: async (url, init) => {
				const urlStr = String(url);
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				if (body.model === 'gemini-3-pro-image') {
					return jsonResponse({ error: { message: 'Quota exceeded' } }, 429);
				}
				if (urlStr.includes(':generateContent')) {
					return jsonResponse({
						candidates: [
							{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }] } }
						]
					});
				}
				return jsonResponse({
					id: `inter_${String(body.model)}`,
					status: 'completed',
					outputs: [{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 }]
				});
			}
		});

		const result = await provider.compare({
			models: ['gemini-nano-banana-3', 'gemini-3-pro-image', 'gemini-2.5-flash-image'],
			prompt: 'Ceramic vase on oak table',
			resolution: '2K',
			aspectRatio: '4:1',
			concurrency: 2,
			onProgress: (evt: AiProgressEvent) => {
				if (evt.model) progressModels.push(evt.model);
			}
		});

		expect(result.prompt).toBe('Ceramic vase on oak table');
		expect(result.entries).toHaveLength(3);
		expect(result.entries.map((e) => e.model)).toEqual([
			'gemini-nano-banana-3',
			'gemini-3-pro-image',
			'gemini-2.5-flash-image'
		]);

		// Entry 0 (NB3): succeeded, no adaptations
		expect(result.entries[0]?.result?.assets).toHaveLength(1);
		expect(result.entries[0]?.error).toBeUndefined();
		expect(result.entries[0]?.adaptations).toEqual([]);
		expect(result.entries[0]?.latencyMs).toBeGreaterThanOrEqual(0);

		// Entry 1 (3-pro): failed gracefully with RATE_LIMITED + ratio adaptation note
		expect(result.entries[1]?.result).toBeUndefined();
		expect(result.entries[1]?.error?.code).toBe('RATE_LIMITED');
		expect(result.entries[1]?.adaptations.some((n) => n.includes('21:9'))).toBe(true);

		// Entry 2 (2.5-flash): succeeded with clamped resolution + ratio notes
		expect(result.entries[2]?.result?.assets).toHaveLength(1);
		expect(result.entries[2]?.adaptations.some((n) => n.includes('1K'))).toBe(true);
		expect(result.entries[2]?.adaptations.some((n) => n.includes('21:9'))).toBe(true);

		const expectedTotal =
			(result.entries[0]?.result?.estimatedMicroUsd ?? 0) +
			(result.entries[2]?.result?.estimatedMicroUsd ?? 0);
		expect(result.totalEstimatedMicroUsd).toBe(expectedTotal);
		expect(progressModels).toContain('gemini-nano-banana-3');
		expect(progressModels).toContain('gemini-2.5-flash-image');
	});

	it('executes proxy compare and materializes staged asset URLs per entry', async () => {
		const fetchedUrls: string[] = [];
		const provider = createGeminiImageProvider({
			transport: 'proxy',
			endpoint: 'https://proxy.example/api/ai',
			headers: { 'x-auth': 'tok' },
			fetch: async (url, init) => {
				const urlStr = String(url);
				fetchedUrls.push(urlStr);
				if (urlStr === 'https://proxy.example/api/ai') {
					const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
					expect(body.operation).toBe('compare');
					expect(body.models).toEqual(['gemini-nano-banana-3', 'gemini-3.1-flash-image']);
					return jsonResponse({
						prompt: 'Isometric lighthouse',
						entries: [
							{
								model: 'gemini-nano-banana-3',
								latencyMs: 1200,
								adaptations: [],
								result: {
									interactionId: 'inter_p1',
									estimatedMicroUsd: 39_600,
									assets: [{ mimeType: 'image/png', url: 'https://cdn.example/nb3.png', width: 1024, height: 1024 }]
								}
							},
							{
								model: 'gemini-3.1-flash-image',
								latencyMs: 850,
								adaptations: ['Dropped background "transparent" (unsupported on gemini-3.1-flash-image).'],
								result: {
									estimatedMicroUsd: 73_000,
									assets: [{ mimeType: 'image/png', base64: TINY_PNG_B64, width: 1024, height: 1024 }]
								}
							}
						]
					});
				}
				return new Response(TINY_PNG, { status: 200, headers: { 'Content-Type': 'image/png' } });
			}
		});

		const res = await provider.compare({
			models: ['gemini-nano-banana-3', 'gemini-3.1-flash-image'],
			prompt: 'Isometric lighthouse'
		});
		expect(fetchedUrls).toEqual(['https://proxy.example/api/ai', 'https://cdn.example/nb3.png']);
		expect(res.entries).toHaveLength(2);
		expect(res.entries[0]?.result?.assets[0]?.bytes).toEqual(TINY_PNG);
		expect(res.entries[0]?.result?.assets[0]?.provenance?.model).toBe('gemini-nano-banana-3');
		expect(res.entries[1]?.result?.assets[0]?.bytes).toEqual(TINY_PNG);
		expect(res.totalEstimatedMicroUsd).toBe(112_600);
	});
});

describe('applyComparisonLayers', () => {
	it('inserts successful model outputs as named layers with provenance in one atomic undoable command', () => {
		const store = createStore(makeDoc());
		const entries: readonly AiCompareModelEntry[] = [
			{
				model: 'gemini-nano-banana-3',
				latencyMs: 900,
				adaptations: [],
				result: {
					estimatedMicroUsd: 39_600,
					assets: [
						{
							mimeType: 'image/png',
							bytes: TINY_PNG,
							width: 1024,
							height: 1024,
							provenance: {
								provider: 'nano-banana-3',
								model: 'gemini-nano-banana-3',
								operation: 'generate',
								prompt: 'Hero'
							}
						}
					]
				}
			},
			{
				model: 'gemini-3-pro-image',
				latencyMs: 400,
				adaptations: [],
				error: { code: 'RATE_LIMITED', message: '429' }
			},
			{
				model: 'gemini-3.1-flash-image',
				latencyMs: 650,
				adaptations: ['Clamped resolution from 8K to 4K for gemini-3.1-flash-image.'],
				result: {
					estimatedMicroUsd: 157_000,
					assets: [
						{
							mimeType: 'image/png',
							bytes: TINY_PNG,
							width: 4096,
							height: 4096
						}
					]
				}
			}
		];

		const applied = applyComparisonLayers(store, 'scene-1', entries, {
			createId: makeCounterId(),
			soloTopLayer: true
		});

		expect(applied.appliedModels).toEqual(['gemini-nano-banana-3', 'gemini-3.1-flash-image']);
		expect(applied.layerIds).toHaveLength(2);
		expect(applied.assetIds).toHaveLength(2);
		expect(applied.nodeIds).toHaveLength(2);

		const layers = store.get().scenes[0]!.layers;
		expect(layers.map((l) => l.name)).toEqual([
			'Nano Banana 3',
			'Gemini 3.1 Flash Image (Nano Banana 2)'
		]);
		expect(layers.map((l) => l.visible)).toEqual([false, true]);
		const topNode = layers[1]!.children[0] as ImageNode;
		expect(topNode.type).toBe('image');
		expect((layers[1]!.meta?.aiCompare as { model: string }).model).toBe('gemini-3.1-flash-image');

		// Single atomic undo removes all comparison layers
		store.undo();
		expect(store.get().scenes[0]!.layers).toHaveLength(0);
	});

	it('throws INVALID_ARGUMENT when no comparison entry succeeded', () => {
		const store = createStore(makeDoc());
		expect(() =>
			applyComparisonLayers(store, 'scene-1', [
				{
					model: 'gemini-3-pro-image',
					latencyMs: 100,
					adaptations: [],
					error: { code: 'PROVIDER_ERROR', message: 'boom' }
				}
			])
		).toThrow(AiError);
	});
});
