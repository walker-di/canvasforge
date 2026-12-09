import type { CFDocument } from '@canvasforge/core';
import { createEditor, createMemoryAssetLoader, type Editor, type EditorAiProvider } from '@canvasforge/editor';
import type { Renderer, RendererOptions } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebMcpToolset, type WebMcpToolResult } from '../src/index.js';

const TINY_PNG_BYTES = new Uint8Array([
	137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
	0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 167, 53, 129, 132, 0, 0, 0, 0, 73, 69,
	78, 68, 174, 66, 96, 130
]);

function makeDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc-webmcp-nb3',
		title: 'WebMCP NB3',
		width: 1280,
		height: 720,
		fps: 30,
		background: '#111111',
		fonts: [],
		assets: {},
		scenes: [
			{
				id: 's1',
				name: 'Scene 1',
				durationMs: 3000,
				layers: [{ id: 'l1', name: 'Layer 1', visible: true, locked: false, opacity: 1, children: [] }]
			}
		],
		audioTracks: []
	};
}

async function makeFakeRenderer(_opts: RendererOptions): Promise<Renderer> {
	return {
		canvas: { style: {}, width: 1280, height: 720, parentElement: null, remove: () => undefined } as unknown as HTMLCanvasElement,
		maxTextureSize: 4096,
		contextLost: false,
		setDocument: () => undefined,
		setTemplateValues: () => undefined,
		templateValues: () => null,
		applyPatches: () => undefined,
		renderAt: async () => undefined,
		renderScene: async () => undefined,
		extract: async () => new Blob([TINY_PNG_BYTES], { type: 'image/png' }),
		readPixels: async () => ({ width: 1, height: 1, pixels: new Uint8ClampedArray([0, 0, 0, 255]) }),
		nodeDisplay: () => undefined,
		setHiddenNodes: () => undefined,
		hiddenNodes: () => [],
		whenReady: async () => undefined,
		setVideoProvider: () => undefined,
		videoProvider: () => null,
		setModel3dBridge: () => undefined,
		model3dBridge: () => null,
		resize: () => undefined,
		setParallaxOffset: () => undefined,
		parallaxOffset: () => ({ x: 0, y: 0 }),
		getErrors: () => [],
		stats: () => ({ scenesRetained: 1, texturesLive: 0, managedTextures: 0, videoTextures: 0, model3dTextures: 0, model3dPrepared: 0 }),
		destroy: () => undefined
	};
}

describe('Phase 1C WebMCP tools (insert_image, parallax, decompose, conditional ai category)', () => {
	const editors: Editor[] = [];

	afterEach(() => {
		for (const ed of editors.splice(0)) ed.destroy();
	});

	it('supports insert_image (external asset), import_svg decompose, and layer parallax', async () => {
		const editor = await createEditor({
			document: makeDoc(),
			assets: createMemoryAssetLoader({}),
			renderer: makeFakeRenderer,
			audio: false,
			media: false,
			model3d: false
		});
		editors.push(editor);

		const tools = createWebMcpToolset(editor, { prefix: '' });
		const byName = new Map(tools.map((t) => [t.name, t]));

		// Without editor.ai configured, AI tools must NOT be registered.
		expect(byName.has('generate_image')).toBe(false);
		expect(byName.has('insert_image')).toBe(true);

		// Insert external asset image
		const insertRes = (await byName.get('insert_image')!.execute({
			asset: { id: 'a_ext', src: 'https://cdn.example.com/a.png', mime: 'image/png', width: 1024, height: 1024 },
			fit: 'full-scene'
		})) as WebMcpToolResult;
		expect(insertRes.ok).toBe(true);

		// Add layer with parallax and update parallax
		const addLayerRes = (await byName.get('add_layer')!.execute({ name: 'BG', parallax: 0.3 })) as WebMcpToolResult;
		expect(addLayerRes.ok).toBe(true);
		if (addLayerRes.ok) {
			expect(addLayerRes['parallax']).toBe(0.3);
			const updRes = (await byName.get('update_layer')!.execute({ layerId: addLayerRes['layerId'], parallax: 1.1 })) as WebMcpToolResult;
			expect(updRes.ok).toBe(true);
			if (updRes.ok) expect(updRes['parallax']).toBe(1.1);
		}

		// Import SVG with decompose: true
		const svgRes = (await byName.get('import_svg')!.execute({
			svg: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><g id="g1"><rect width="200" height="100" fill="#ff0000"/></g></svg>',
			decompose: true
		})) as WebMcpToolResult;
		expect(svgRes.ok).toBe(true);
		if (svgRes.ok) {
			expect(Array.isArray(svgRes['layerIds'])).toBe(true);
		}
	});

	it('registers all 10 ai category tools when editor.ai is configured', async () => {
		const mockAi: EditorAiProvider = {
			generate: async () => ({
				interactionId: 'int_ai_1',
				assets: [{ bytes: TINY_PNG_BYTES, mimeType: 'image/png', width: 1024, height: 1024 }]
			}),
			edit: async () => ({
				interactionId: 'int_ai_2',
				assets: [{ bytes: TINY_PNG_BYTES, mimeType: 'image/png', width: 1024, height: 1024 }]
			})
		};
		const editor = await createEditor({
			document: makeDoc(),
			assets: createMemoryAssetLoader({}),
			renderer: makeFakeRenderer,
			ai: mockAi,
			audio: false,
			media: false,
			model3d: false
		});
		editors.push(editor);

		const aiTools = createWebMcpToolset(editor, { prefix: '', categories: ['ai'] });
		const names = aiTools.map((t) => t.name);
		expect(names).toEqual([
			'generate_image',
			'edit_image',
			'edit_layer',
			'decompose_layers',
			'generate_layered_svg',
			'remove_background',
			'inpaint_mask',
			'upscale_image',
			'generate_perception_map',
			'export_layer_png'
		]);

		const genTool = aiTools.find((t) => t.name === 'generate_image')!;
		const res = (await genTool.execute({ prompt: 'neon mountain' })) as WebMcpToolResult;
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res['interactionId']).toBe('int_ai_1');
		}
	});
});
