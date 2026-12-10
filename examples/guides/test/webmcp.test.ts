// Runs the WebMCP guide samples (examples/guides/src/webmcp.ts) in Node against a headless Editor + mock ModelContext.
import type { CFDocument, CFPatch, FrameScheduler } from '@canvasforge/core';
import { createEditor, createMemoryAssetLoader, type Editor } from '@canvasforge/editor';
import type { Renderer, RendererOptions } from '@canvasforge/renderer-pixi';
import type { WebMcpModelContext, WebMcpToolClient, WebMcpToolDefinition } from '@canvasforge/webmcp';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createDocument } from '../src/document.ts';
import {
	attachEditorWebMcp,
	buildHostToolset,
	connectStudioWebMcp,
	registerGuardedAuthoring,
	registerReadOnlyInspector,
	type StudioViewName
} from '../src/webmcp.ts';

function manualScheduler(): FrameScheduler {
	let next = 1;
	return {
		request: () => next++,
		cancel: () => {}
	};
}

function fakeRendererFactory(): (options: RendererOptions) => Promise<Renderer> {
	return async (options) => {
		let hidden: string[] = [];
		let templateValues: Readonly<Record<string, string>> | null = null;
		let model3d = options.model3d ?? null;
		let videoProvider = null as ReturnType<Renderer['videoProvider']>;
		let parallax = { x: 0, y: 0 };
		return {
			canvas: { style: {}, remove() {} } as unknown as HTMLCanvasElement,
			maxTextureSize: 4096,
			contextLost: false,
			setDocument(_doc: CFDocument) {},
			applyPatches(_doc: CFDocument, _patches: readonly CFPatch[]) {},
			renderAt: async () => {},
			renderScene: async () => {},
			extract: async (opts = {}) => new Blob([new Uint8Array([137, 80, 78, 71])], { type: `image/${opts.format ?? 'png'}` }),
			readPixels: () => Promise.reject(new Error('not supported')),
			nodeDisplay: () => undefined,
			setHiddenNodes(ids) {
				hidden = [...ids];
			},
			hiddenNodes: () => [...hidden],
			setTemplateValues(values) {
				templateValues = values;
			},
			templateValues: () => templateValues,
			whenReady: async () => {},
			resize() {},
			setParallaxOffset(dx: number, dy: number) {
				parallax = { x: dx, y: dy };
			},
			parallaxOffset: () => parallax,
			getErrors: () => [],
			stats: () => ({
				scenesRetained: 1,
				texturesLive: 0,
				managedTextures: 0,
				videoTextures: 0,
				model3dTextures: 0,
				model3dPrepared: 0
			}),
			setModel3dBridge(bridge) {
				model3d = bridge;
			},
			model3dBridge: () => model3d,
			setVideoProvider(provider) {
				videoProvider = provider;
			},
			videoProvider: () => videoProvider,
			destroy() {}
		};
	};
}

function createMockContext(): { context: WebMcpModelContext; registry: Map<string, WebMcpToolDefinition> } {
	const registry = new Map<string, WebMcpToolDefinition>();
	const context: WebMcpModelContext = {
		registerTool(tool, opts) {
			registry.set(tool.name, tool);
			opts?.signal?.addEventListener('abort', () => {
				registry.delete(tool.name);
			});
		}
	};
	return { context, registry };
}

const editors: Editor[] = [];

async function makeEditor(): Promise<Editor> {
	const editor = await createEditor({
		document: createDocument(),
		assets: createMemoryAssetLoader({}),
		fonts: { ensure: async () => {} },
		resolution: 1,
		renderer: fakeRendererFactory(),
		scheduler: manualScheduler()
	});
	editors.push(editor);
	return editor;
}

afterEach(() => {
	for (const ed of editors.splice(0)) ed.destroy();
	vi.unstubAllGlobals();
});

describe('webmcp guide samples', () => {
	test('attachEditorWebMcp is safe when absent and registers/disposes all 53 tools via AbortSignal', async () => {
		const editor = await makeEditor();
		const absent = attachEditorWebMcp(editor);
		expect(absent.supported).toBe(false);
		expect(absent.toolNames).toHaveLength(53);
		absent.dispose();
		expect(absent.disposed).toBe(true);

		const { context, registry } = createMockContext();
		vi.stubGlobal('navigator', { modelContext: context });
		const controller = new AbortController();
		const active = attachEditorWebMcp(editor, controller.signal);
		expect(active.supported).toBe(true);
		expect(registry.size).toBe(53);

		controller.abort();
		expect(active.disposed).toBe(true);
		expect(registry.size).toBe(0);
	});

	test('registerReadOnlyInspector and registerGuardedAuthoring filter tools and gate destructive actions', async () => {
		const editor = await makeEditor();
		const readOnlyCtx = createMockContext();
		const roReg = registerReadOnlyInspector(editor, readOnlyCtx.context);
		expect(roReg.toolNames.every((name) => name.startsWith('cf_read_'))).toBe(true);
		expect(readOnlyCtx.registry.size).toBe(7);
		for (const tool of readOnlyCtx.registry.values()) {
			expect(tool.annotations?.readOnlyHint).toBe(true);
		}
		roReg.dispose();

		const authCtx = createMockContext();
		const prompts: string[] = [];
		let allow = false;
		const authReg = registerGuardedAuthoring(
			editor,
			(msg) => {
				prompts.push(msg);
				return allow;
			},
			authCtx.context
		);

		const removeTool = authCtx.registry.get('canvasforge_remove_nodes')!;
		const interactCalls: number[] = [];
		const client: WebMcpToolClient = {
			async requestUserInteraction(cb) {
				interactCalls.push(1);
				return cb();
			}
		};

		expect(await removeTool.execute({ nodeIds: ['card'] }, client)).toMatchObject({
			ok: false,
			code: 'cancelled'
		});
		expect(interactCalls).toHaveLength(1);
		expect(prompts[0]).toContain('canvasforge_remove_nodes');

		allow = true;
		expect(await removeTool.execute({ nodeIds: ['card'] }, client)).toMatchObject({
			ok: true,
			removedIds: ['card']
		});
		expect(interactCalls).toHaveLength(2);
		authReg.dispose();
	});

	test('buildHostToolset appends custom extraTools alongside built-in categories', async () => {
		const editor = await makeEditor();
		const tools = buildHostToolset(editor, async () => ({ id: 'proj_42' }));
		const saveTool = tools.find((tool) => tool.name === 'host_save_project');
		expect(saveTool).toBeDefined();
		expect(tools.some((tool) => tool.name === 'canvasforge_get_editor_state')).toBe(true);
		expect(tools.some((tool) => tool.name === 'canvasforge_set_keyframe')).toBe(false);

		const result = await saveTool!.execute({}, { requestUserInteraction: (cb) => Promise.resolve(cb()) });
		expect(result).toMatchObject({ ok: true, id: 'proj_42' });
	});

	test('connectStudioWebMcp lazily registers 53 built-in tools plus Studio view switcher tools', async () => {
		const editor = await makeEditor();
		let currentView: StudioViewName = 'design';
		const viewAccess = {
			getView: () => currentView,
			setView: (next: StudioViewName) => {
				currentView = next;
			}
		};

		// Zero-cost noop when neither document.modelContext nor navigator.modelContext exists.
		const noopCleanup = connectStudioWebMcp(editor, viewAccess);
		noopCleanup();

		const { context, registry } = createMockContext();
		vi.stubGlobal('document', { modelContext: context });
		const cleanup = connectStudioWebMcp(editor, viewAccess);

		await vi.waitFor(() => expect(registry.size).toBe(55));
		expect(await registry.get('canvasforge_get_studio_view')!.execute({})).toEqual({
			ok: true,
			view: 'design'
		});
		expect(await registry.get('canvasforge_set_studio_view')!.execute({ view: 'ekonte' })).toEqual({
			ok: true,
			view: 'ekonte'
		});
		expect(currentView).toBe('ekonte');

		cleanup();
		expect(registry.size).toBe(0);
	});
});
