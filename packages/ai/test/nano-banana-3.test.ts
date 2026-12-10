import { describe, expect, it } from 'vitest';
import {
	AiError,
	NB3_API_REVISION,
	NB3_MODEL_ID,
	createNanoBanana3Provider,
	encodeBase64Bytes,
	type AiProgressEvent,
	type Nb3ReferenceImage
} from '../src/index.js';

const TINY_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
const TINY_PNG_B64 = encodeBase64Bytes(TINY_PNG);
const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#ff0000"/></svg>';
const SAMPLE_SVG_B64 = encodeBase64Bytes(new TextEncoder().encode(SAMPLE_SVG));

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

function sseResponse(chunks: readonly string[]): Response {
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(encoder.encode(chunk));
			}
			controller.close();
		}
	});
	return new Response(stream, {
		status: 200,
		headers: { 'Content-Type': 'text/event-stream' }
	});
}

describe('createNanoBanana3Provider (direct v1beta/interactions)', () => {
	it('sends exact v1beta/interactions headers, payload and parses grounding + assets', async () => {
		let capturedUrl = '';
		let capturedHeaders: Record<string, string> = {};
		let capturedBody: Record<string, unknown> = {};

		const provider = createNanoBanana3Provider({
			transport: 'direct',
			apiKey: 'test-key-123',
			now: () => '2026-12-09T12:00:00Z',
			fetch: async (url, init) => {
				capturedUrl = String(url);
				capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
				capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
				return jsonResponse({
					id: 'inter_abc',
					status: 'completed',
					steps: [
						{ type: 'thought', summary: [{ type: 'text', text: 'Composing hero frame' }] },
						{
							type: 'model_output',
							google_search_result: { search_suggestions: '<div>Suggestions</div>' },
							content: [
								{
									type: 'text',
									text: 'Generated image',
									annotations: [{ type: 'url_citation', url: 'https://example.com/ref', title: 'Ref' }]
								},
								{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 }
							]
						}
					],
					usage: { total_input_tokens: 100, total_output_tokens: 1120, total_thought_tokens: 200, total_tokens: 1420 }
				});
			}
		});

		const result = await provider.generate({
			prompt: 'Minimalist ceramic teapot',
			aspectRatio: '16:9',
			resolution: '2K',
			background: 'transparent',
			thinkingLevel: 'high',
			thinkingSummaries: 'auto',
			grounding: { webSearch: true, imageSearch: true },
			previousInteractionId: 'inter_prev'
		});

		expect(capturedUrl).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
		expect(capturedHeaders['api-revision']).toBe(NB3_API_REVISION);
		expect(capturedHeaders['x-goog-api-key']).toBe('test-key-123');
		expect(capturedBody.model).toBe(NB3_MODEL_ID);
		expect(capturedBody.previous_interaction_id).toBe('inter_prev');
		expect(capturedBody.response_format).toEqual({
			type: 'image',
			aspect_ratio: '16:9',
			image_size: '2K',
			background: 'transparent'
		});
		expect(capturedBody.generation_config).toEqual({
			thinking_level: 'high',
			thinking_summaries: 'auto'
		});
		expect(capturedBody.tools).toEqual([{ type: 'google_search', search_types: ['web_search', 'image_search'] }]);

		expect(result.interactionId).toBe('inter_abc');
		expect(result.thoughtSummary).toBe('Composing hero frame');
		expect(result.grounding?.citations).toEqual([{ uri: 'https://example.com/ref', title: 'Ref' }]);
		expect(result.grounding?.searchSuggestionsHtml).toBe('<div>Suggestions</div>');
		expect(result.assets).toHaveLength(1);
		expect(result.assets[0]?.bytes).toEqual(TINY_PNG);
		expect(result.assets[0]?.width).toBe(2720);
		expect(result.assets[0]?.height).toBe(1530);
		expect(result.assets[0]?.provenance?.createdAt).toBe('2026-12-09T12:00:00Z');
	});

	it('parses SSE streaming responses and emits thought progress events', async () => {
		const progress: AiProgressEvent[] = [];
		const provider = createNanoBanana3Provider({
			transport: 'direct',
			apiKey: 'k',
			stream: true,
			fetch: async () =>
				sseResponse([
					'event: content.delta\ndata: {"delta":{"type":"thought_summary","text":"Sketching composition"}}\n\n',
					`event: interaction.completed\ndata: ${JSON.stringify({
						interaction: {
							id: 'inter_sse',
							status: 'completed',
							steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 }] }]
						}
					})}\n\n`
				])
		});

		const res = await provider.generate({
			prompt: 'Mountain cabin',
			onProgress: (e) => progress.push(e)
		});

		expect(res.interactionId).toBe('inter_sse');
		expect(res.assets).toHaveLength(1);
		expect(progress.some((p) => p.thoughtSummary === 'Sketching composition')).toBe(true);
		expect(progress.at(-1)?.stage).toBe('completed');
	});

	it('auto-uploads large inline inputs via Gemini Files API when exceeding threshold', async () => {
		const urls: string[] = [];
		let interactionInput: unknown;

		const provider = createNanoBanana3Provider({
			transport: 'direct',
			apiKey: 'k',
			inlineUploadThresholdBytes: 8, // trigger upload for 12-byte TINY_PNG
			fetch: async (url, init) => {
				const urlStr = String(url);
				urls.push(urlStr);
				if (urlStr.includes('/upload/v1beta/files')) {
					return jsonResponse({ file: { uri: 'https://generativelanguage.googleapis.com/v1beta/files/f123' } });
				}
				const body = JSON.parse(String(init?.body)) as { input?: unknown };
				interactionInput = body.input;
				return jsonResponse({
					id: 'inter_upload',
					status: 'completed',
					steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 }] }]
				});
			}
		});

		const res = await provider.edit({
			image: { bytes: TINY_PNG, mimeType: 'image/png', label: 'hero.png' },
			prompt: 'Make it warmer'
		});

		expect(urls[0]).toContain('/upload/v1beta/files?uploadType=multipart');
		expect(urls[1]).toContain('/v1beta/interactions');
		expect(interactionInput).toEqual([
			{ type: 'image', mime_type: 'image/png', uri: 'https://generativelanguage.googleapis.com/v1beta/files/f123' },
			{ type: 'text', text: 'Make it warmer' }
		]);
		expect(res.assets).toHaveLength(1);
	});

	it('supports generateContent fallback preserving thoughtSignature and skipping thought parts', async () => {
		let capturedBody: Record<string, unknown> = {};
		const provider = createNanoBanana3Provider({
			transport: 'direct',
			apiKey: 'k',
			apiMode: 'generateContent',
			fetch: async (_url, init) => {
				capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
				return jsonResponse({
					candidates: [
						{
							content: {
								parts: [
									{ thought: true, text: 'Internal thought', inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } },
									{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 }, thoughtSignature: 'sig_next_99' }
								]
							}
						}
					]
				});
			}
		});

		const res = await provider.edit({
			image: { bytes: TINY_PNG, mimeType: 'image/png' },
			prompt: 'Change sky to dusk',
			thoughtSignature: 'sig_prev_42'
		});

		const contents = capturedBody.contents as { parts: Record<string, unknown>[] }[];
		expect(contents[0]?.parts[0]?.thoughtSignature).toBe('sig_prev_42');
		expect(res.thoughtSignature).toBe('sig_next_99');
		expect(res.assets).toHaveLength(1);
		expect(res.assets[0]?.thoughtSignature).toBe('sig_next_99');
	});

	it('handles decomposeLayers, editLayer, generateLayeredSvg, inpaintMask and auto 2-hop 1K->2K->8K upscale', async () => {
		const calls: Record<string, unknown>[] = [];
		const provider = createNanoBanana3Provider({
			transport: 'direct',
			apiKey: 'k',
			fetch: async (_url, init) => {
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				calls.push(body);
				const genCfg = body.generation_config as { image_config?: { task?: string } } | undefined;
				if (genCfg?.image_config?.task === 'svg_layering') {
					return jsonResponse({
						id: 'inter_svg',
						status: 'completed',
						steps: [
							{
								type: 'model_output',
								content: [
									{ type: 'image', mime_type: 'image/svg+xml', data: SAMPLE_SVG_B64 },
									{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 }
								]
							}
						]
					});
				}
				return jsonResponse({
					id: `inter_${calls.length}`,
					status: 'completed',
					steps: [
						{
							type: 'model_output',
							content: [
								{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 },
								{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 },
								{ type: 'image', mime_type: 'image/png', data: TINY_PNG_B64 }
							]
						}
					]
				});
			}
		});

		// 1. Decompose layers: background omitted, mime_type: image/png
		const dec = await provider.decomposeLayers({
			image: { bytes: TINY_PNG, mimeType: 'image/png' },
			preset: 'parallax-3',
			aspectRatio: '16:9'
		});
		expect(dec.assets).toHaveLength(3);
		expect(dec.assets[0]?.label).toBe('Background');
		expect((calls[0]?.response_format as Record<string, unknown>).background).toBeUndefined();
		expect((calls[0]?.response_format as Record<string, unknown>).mime_type).toBe('image/png');

		// 2. Edit Layer 0 (opaque) vs Layer 1 (transparent)
		await provider.editLayer({ layerImage: { bytes: TINY_PNG, mimeType: 'image/png' }, layerIndex: 0, prompt: 'Darken wall' });
		expect((calls[1]?.response_format as Record<string, unknown>).background).toBe('opaque');
		await provider.editLayer({ layerImage: { bytes: TINY_PNG, mimeType: 'image/png' }, layerIndex: 1, prompt: 'Add glow' });
		expect((calls[2]?.response_format as Record<string, unknown>).background).toBe('transparent');

		// 3. Layered SVG: single-turn, no tools, response_modalities: ['text', 'image']
		const svgRes = await provider.generateLayeredSvg({ prompt: 'Modern poster', aspectRatio: '3:4' });
		expect(svgRes.svgAsset.svgText).toBe(SAMPLE_SVG);
		expect(svgRes.previewAsset?.mimeType).toBe('image/png');
		expect(calls[3]?.response_modalities).toEqual(['text', 'image']);
		expect(calls[3]?.tools).toBeUndefined();
		expect(calls[3]?.previous_interaction_id).toBeUndefined();

		// 4. Hard binary mask inpainting annotations
		await provider.inpaintMask({
			baseImage: { bytes: TINY_PNG, mimeType: 'image/png', width: 1024, height: 1024 },
			maskImage: { bytes: TINY_PNG, mimeType: 'image/png', width: 1024, height: 1024 },
			prompt: 'Replace vase with lamp'
		});
		const maskInput = calls[4]?.input as Record<string, unknown>[];
		expect(maskInput[0]?.annotations).toEqual([{ type: 'image_metadata', reference_type: 'base_image' }]);
		expect(maskInput[1]?.annotations).toEqual([{ type: 'image_metadata', reference_type: 'mask' }]);

		// 5. Auto 2-hop 1K -> 2K -> 8K upscale (image-only, no text, no aspect_ratio)
		const hopProgress: AiProgressEvent[] = [];
		const up = await provider.upscale({
			images: [{ bytes: TINY_PNG, mimeType: 'image/png', width: 1024, height: 1024 }],
			targetResolution: '8K',
			onProgress: (e) => hopProgress.push(e)
		});
		expect(up.hops).toBe(2);
		expect(hopProgress.some((e) => e.hop === 1 && e.totalHops === 2)).toBe(true);
		expect(hopProgress.some((e) => e.hop === 2 && e.totalHops === 2)).toBe(true);
		const hop1Body = calls[5]!;
		const hop2Body = calls[6]!;
		expect((hop1Body.response_format as Record<string, unknown>).image_size).toBe('2K');
		expect((hop1Body.response_format as Record<string, unknown>).aspect_ratio).toBeUndefined();
		expect((hop1Body.input as Record<string, unknown>[]).every((b) => b.type === 'image')).toBe(true);
		expect((hop2Body.response_format as Record<string, unknown>).image_size).toBe('8K');
	});

	it('enforces strict client-side validation rules', async () => {
		const provider = createNanoBanana3Provider({
			transport: 'direct',
			apiKey: 'k',
			fetch: async () => jsonResponse({})
		});

		await expect(
			provider.generate({ prompt: 'Logo', background: 'transparent', mimeType: 'image/jpeg' })
		).rejects.toMatchObject({ code: 'TRANSPARENT_JPEG_CONFLICT' });

		await expect(
			provider.generate({ prompt: 'Logo', temperature: 0.7 } as unknown as Parameters<typeof provider.generate>[0])
		).rejects.toMatchObject({ code: 'UNSUPPORTED_PARAMETER' });

		await expect(
			provider.generate({ prompt: 'Logo', max_output_tokens: 1024 } as unknown as Parameters<typeof provider.generate>[0])
		).rejects.toMatchObject({ code: 'UNSUPPORTED_PARAMETER' });

		await expect(
			provider.generate({ prompt: 'Logo', seed: 42 } as unknown as Parameters<typeof provider.generate>[0])
		).rejects.toMatchObject({ code: 'UNSUPPORTED_PARAMETER' });

		const tooManyChars: Nb3ReferenceImage[] = Array.from({ length: 5 }, () => ({
			bytes: TINY_PNG,
			mimeType: 'image/png',
			role: 'character'
		}));
		await expect(provider.generate({ prompt: 'Group', references: tooManyChars })).rejects.toMatchObject({
			code: 'REFERENCE_LIMIT_EXCEEDED'
		});

		await expect(
			provider.inpaintMask({
				baseImage: { bytes: TINY_PNG, mimeType: 'image/png', width: 1024, height: 1024 },
				maskImage: { bytes: TINY_PNG, mimeType: 'image/jpeg', width: 1024, height: 1024 },
				prompt: 'Edit'
			})
		).rejects.toMatchObject({ code: 'MASK_NOT_PNG' });

		await expect(
			provider.upscale({
				images: [{ bytes: TINY_PNG, mimeType: 'image/png', width: 1024, height: 1024 }],
				targetResolution: '8K',
				autoTwoHopFor8K: false
			})
		).rejects.toBeInstanceOf(AiError);
	});
});

describe('createNanoBanana3Provider (proxy transport)', () => {
	it('streams SSE progress events and fetches binary asset URLs from proxy', async () => {
		const progress: AiProgressEvent[] = [];
		const provider = createNanoBanana3Provider({
			transport: 'proxy',
			endpoint: 'https://app.example.com/api/imagelab/generate',
			headers: { 'x-csrf': 'tok' },
			fetch: async (url) => {
				const urlStr = String(url);
				if (urlStr.endsWith('/api/imagelab/generate')) {
					return sseResponse([
						'event: progress\ndata: {"stage":"thinking","message":"Planning layers"}\n\n',
						'event: result\ndata: {"interactionId":"proxy_1","assets":[{"mimeType":"image/png","url":"https://app.example.com/api/assets/1.png","width":1024,"height":1024}]}\n\n'
					]);
				}
				return new Response(TINY_PNG, { status: 200, headers: { 'Content-Type': 'image/png' } });
			}
		});

		const res = await provider.generate({
			prompt: 'Cozy café',
			onProgress: (e) => progress.push(e)
		});

		expect(res.interactionId).toBe('proxy_1');
		expect(res.assets).toHaveLength(1);
		expect(res.assets[0]?.bytes).toEqual(TINY_PNG);
		expect(progress.some((p) => p.stage === 'thinking')).toBe(true);
	});

	it('streams SSE progress events and fetches compared model asset URLs in compare()', async () => {
		const progress: AiProgressEvent[] = [];
		const provider = createNanoBanana3Provider({
			transport: 'proxy',
			endpoint: 'https://app.example.com/api/imagelab/generate',
			fetch: async (url) => {
				const urlStr = String(url);
				if (urlStr.endsWith('/api/imagelab/generate')) {
					return sseResponse([
						': keepalive\n\n',
						'event: progress\ndata: {"stage":"generating","model":"gemini-nano-banana-3","message":"Generating"}\n\n',
						'event: result\ndata: {"prompt":"Sunset","totalEstimatedMicroUsd":167600,"entries":[{"model":"gemini-nano-banana-3","latencyMs":1200,"adaptations":[],"result":{"estimatedMicroUsd":33600,"assets":[{"mimeType":"image/png","url":"https://app.example.com/api/assets/nb3.png","width":1024,"height":1024}]}},{"model":"gemini-3-pro-image","latencyMs":1800,"adaptations":["8K -> 4K"],"result":{"estimatedMicroUsd":134000,"assets":[{"mimeType":"image/png","url":"https://app.example.com/api/assets/pro.png","width":1024,"height":1024}]}}]}\n\n',
						'data: [DONE]\n\n'
					]);
				}
				return new Response(TINY_PNG, { status: 200, headers: { 'Content-Type': 'image/png' } });
			}
		});

		const res = await provider.compare({
			models: ['gemini-nano-banana-3', 'gemini-3-pro-image'],
			prompt: 'Sunset',
			onProgress: (e) => progress.push(e)
		});

		expect(res.entries).toHaveLength(2);
		expect(res.entries[0]?.model).toBe('gemini-nano-banana-3');
		expect(res.entries[0]?.result?.assets[0]?.bytes).toEqual(TINY_PNG);
		expect(res.entries[1]?.model).toBe('gemini-3-pro-image');
		expect(res.entries[1]?.adaptations).toEqual(['8K -> 4K']);
		expect(res.totalEstimatedMicroUsd).toBe(167_600);
		expect(progress.some((p) => p.stage === 'generating' && p.model === 'gemini-nano-banana-3')).toBe(true);
	});

	it('throws AiError when proxy compare SSE stream emits an error event', async () => {
		const provider = createNanoBanana3Provider({
			transport: 'proxy',
			endpoint: 'https://app.example.com/api/imagelab/generate',
			fetch: async () =>
				sseResponse([
					'event: error\ndata: {"code":"PROVIDER_ERROR","message":"All models failed."}\n\n',
					'data: [DONE]\n\n'
				])
		});

		await expect(
			provider.compare({
				models: ['gemini-nano-banana-3', 'gemini-3-pro-image'],
				prompt: 'Sunset'
			})
		).rejects.toMatchObject({
			code: 'PROVIDER_ERROR',
			message: 'All models failed.'
		});
	});
});
