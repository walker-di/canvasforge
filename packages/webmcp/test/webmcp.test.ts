import { CommandError, SvgSanitizeError, TemplateError, parseDocument, type CFDocument, type CFPatch, type FrameScheduler, type NodeTransform } from '@canvasforge/core';
import { createEditor, createMemoryAssetLoader, type Editor, type EditorOptions } from '@canvasforge/editor';
import type { Renderer, RendererOptions } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	WEBMCP_CATEGORIES,
	WebMcpInputError,
	asRecord,
	createWebMcpToolset,
	fail,
	formatError,
	isWebMcpSupported,
	ok,
	optBoolean,
	optEnum,
	optInt,
	optNumber,
	optString,
	optStringArray,
	registerWebMcpTools,
	reqNumber,
	reqString,
	resolveModelContext,
	type WebMcpModelContext,
	type WebMcpToolDefinition,
	type WebMcpToolResult
} from '../src/index.js';

const IDENTITY: NodeTransform = {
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

function makeDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc_1',
		title: 'Demo Project',
		width: 1920,
		height: 1080,
		fps: 30,
		background: '#10141c',
		fonts: [],
		assets: {
			img_inline: {
				id: 'img_inline',
				kind: 'image',
				src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z0AAAAASUVORK5CYII=',
				mime: 'image/png',
				width: 1,
				height: 1
			}
		},
		variables: {},
		scenes: [
			{
				id: 'scene_1',
				name: 'Intro',
				durationMs: 3000,
				layers: [
					{
						id: 'layer_1',
						name: 'Main',
						visible: true,
						locked: false,
						opacity: 1,
						children: [
							{
								id: 'rect_1',
								name: 'Hero Box',
								type: 'shape',
								shape: 'rect',
								visible: true,
								locked: false,
								transform: { ...IDENTITY, x: 100, y: 100 },
								opacity: 1,
								width: 200,
								height: 120,
								fill: '#4f6bed'
							},
							{
								id: 'text_1',
								name: 'Headline',
								type: 'text',
								visible: true,
								locked: true,
								transform: { ...IDENTITY, x: 100, y: 260 },
								opacity: 1,
								width: 400,
								autoHeight: true,
								text: 'Hello World',
								runs: [{ start: 0, end: 5, style: { fontWeight: 700 } }],
								paragraph: { align: 'left', lineHeight: 1.2 },
								base: {
									fontFamily: 'sans-serif',
									fontSize: 32,
									fontWeight: 400,
									italic: false,
									fill: '#ffffff',
									letterSpacing: 0
								}
							}
						]
					}
				]
			},
			{
				id: 'scene_2',
				name: 'Outro',
				durationMs: 2000,
				layers: [
					{
						id: 'layer_2',
						name: 'Layer 1',
						visible: true,
						locked: false,
						opacity: 1,
						children: []
					}
				]
			}
		],
		audioTracks: []
	};
}

function manualScheduler(): FrameScheduler {
	let next = 1;
	const callbacks = new Map<number, (now: number) => void>();
	return {
		request(cb) {
			const id = next++;
			callbacks.set(id, cb);
			return id;
		},
		cancel(handle) {
			callbacks.delete(handle);
		}
	};
}

function fakeRendererFactory(): (options: RendererOptions) => Promise<Renderer> {
	return async (options) => {
		let hidden: string[] = [];
		let templateValues: Readonly<Record<string, string>> | null = null;
		let model3d = options.model3d ?? null;
		let videoProvider = null as ReturnType<Renderer['videoProvider']>;
		return {
			canvas: { style: {}, remove() {} } as unknown as HTMLCanvasElement,
			contextLost: false,
			setDocument(_doc: CFDocument) {},
			applyPatches(_doc: CFDocument, _patches: readonly CFPatch[]) {},
			renderAt: async () => {},
			renderScene: async () => {},
			async extract(opts = {}) {
				const format = opts.format ?? 'png';
				return new Blob([new Uint8Array([137, 80, 78, 71])], { type: `image/${format}` });
			},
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

const editors: Editor[] = [];

async function makeTestEditor(overrides: Partial<EditorOptions> = {}): Promise<Editor> {
	const editor = await createEditor({
		document: makeDoc(),
		assets: createMemoryAssetLoader({}),
		fonts: { ensure: async () => {} },
		resolution: 1,
		renderer: fakeRendererFactory(),
		scheduler: manualScheduler(),
		...overrides
	});
	editors.push(editor);
	return editor;
}

function byName(tools: readonly WebMcpToolDefinition[], name: string): WebMcpToolDefinition {
	const found = tools.find((t) => t.name === name || t.name === `canvasforge_${name}`);
	if (!found) throw new Error(`Tool "${name}" not found`);
	return found;
}

async function exec(tool: WebMcpToolDefinition, input: unknown = {}): Promise<Record<string, unknown>> {
	const res = (await tool.execute(input)) as WebMcpToolResult & Record<string, unknown>;
	return res;
}

afterEach(() => {
	for (const ed of editors.splice(0)) ed.destroy();
	vi.restoreAllMocks();
	const g = globalThis as Record<string, unknown>;
	delete g['document'];
	delete g['navigator'];
});

describe('context resolution & SSR safety', () => {
	it('returns null safely in Node when no global modelContext exists', () => {
		expect(resolveModelContext()).toBeNull();
		expect(isWebMcpSupported()).toBe(false);
	});

	it('prefers document.modelContext over navigator.modelContext and validates registerTool', () => {
		const docCtx: WebMcpModelContext = { registerTool: vi.fn() };
		const navCtx: WebMcpModelContext = { registerTool: vi.fn() };
		const g = globalThis as Record<string, unknown>;
		g['navigator'] = { modelContext: navCtx };
		expect(resolveModelContext()).toBe(navCtx);
		expect(isWebMcpSupported()).toBe(true);

		g['document'] = { modelContext: docCtx };
		expect(resolveModelContext()).toBe(docCtx);

		g['document'] = { modelContext: {} };
		expect(resolveModelContext()).toBe(navCtx);

		expect(resolveModelContext(null)).toBeNull();
		expect(isWebMcpSupported({} as WebMcpModelContext)).toBe(false);
	});
});

describe('validation & error formatting', () => {
	it('validates primitive and array inputs strictly', () => {
		expect(() => asRecord([])).toThrow(WebMcpInputError);
		expect(() => asRecord('str')).toThrow(WebMcpInputError);
		const obj = { s: 'abc', n: 5, i: 2, b: true, e: 'a', arr: ['x', 'y'] };
		expect(reqString(obj, 's')).toBe('abc');
		expect(optString(obj, 'missing')).toBeUndefined();
		expect(() => reqString(obj, 'missing')).toThrow(WebMcpInputError);
		expect(() => reqString({ s: '' }, 's')).toThrow(WebMcpInputError);
		expect(reqNumber(obj, 'n', { min: 1, max: 10 })).toBe(5);
		expect(() => optNumber({ n: Number.NaN }, 'n')).toThrow(WebMcpInputError);
		expect(optInt(obj, 'i', { min: 0 })).toBe(2);
		expect(() => optInt({ i: 1.5 }, 'i')).toThrow(WebMcpInputError);
		expect(optBoolean(obj, 'b')).toBe(true);
		expect(() => optBoolean({ b: 'true' }, 'b')).toThrow(WebMcpInputError);
		expect(optEnum(obj, 'e', ['a', 'b'] as const)).toBe('a');
		expect(() => optEnum({ e: 'z' }, 'e', ['a', 'b'] as const)).toThrow(WebMcpInputError);
		expect(optStringArray(obj, 'arr')).toEqual(['x', 'y']);
		expect(() => optStringArray({ arr: [''] }, 'arr')).toThrow(WebMcpInputError);
	});

	it('maps CanvasForge and standard errors without throwing', () => {
		expect(ok({ count: 3 })).toEqual({ ok: true, count: 3 });
		expect(fail('bad', 'nope', { k: 1 })).toEqual({ ok: false, code: 'bad', message: 'nope', details: { k: 1 } });
		expect(formatError(new WebMcpInputError('bad arg', { field: 'x' }))).toEqual({
			ok: false,
			code: 'invalid_input',
			message: 'bad arg',
			details: { field: 'x' }
		});
		expect(formatError(new CommandError('not_found', 'missing'))).toEqual({
			ok: false,
			code: 'not_found',
			message: 'missing'
		});
		expect(formatError(new TemplateError('bad_value', 'bad var'))).toEqual({
			ok: false,
			code: 'bad_value',
			message: 'bad var'
		});
		expect(formatError(new SvgSanitizeError('malformed', 'bad xml'))).toEqual({
			ok: false,
			code: 'malformed',
			message: 'bad xml'
		});
		expect(formatError(new RangeError('out'))).toEqual({
			ok: false,
			code: 'out_of_range',
			message: 'out'
		});
		expect(formatError(Object.assign(new Error('nope'), { code: 'unsupported' }))).toEqual({
			ok: false,
			code: 'unsupported',
			message: 'nope'
		});
		expect(formatError(new Error('boom'))).toEqual({
			ok: false,
			code: 'error',
			message: 'boom'
		});
	});
});

describe('toolset creation, filtering, confirmation & lifecycle', () => {
	it('builds all 53 default tools across 9 categories with valid schemas', async () => {
		const editor = await makeTestEditor();
		const tools = createWebMcpToolset(editor);
		expect(WEBMCP_CATEGORIES).toHaveLength(9);
		expect(tools).toHaveLength(53);
		for (const tool of tools) {
			expect(tool.name.startsWith('canvasforge_')).toBe(true);
			expect(tool.description.length).toBeGreaterThan(5);
			expect(tool.inputSchema['type']).toBe('object');
		}
	});

	it('supports prefix, categories, readOnly, include/exclude, extraTools, and rejects duplicates', async () => {
		const editor = await makeTestEditor();
		const roTools = createWebMcpToolset(editor, { readOnly: true, prefix: 'cf_' });
		expect(roTools.length).toBeGreaterThan(0);
		expect(roTools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
		expect(roTools.every((t) => t.name.startsWith('cf_'))).toBe(true);

		const filtered = createWebMcpToolset(editor, {
			categories: ['inspect', 'storyboard'],
			include: ['get_node', 'canvasforge_list_cuts', 'custom_ping'],
			exclude: ['get_node'],
			extraTools: [
				{
					name: 'custom_ping',
					description: 'Custom ping tool.',
					inputSchema: { type: 'object', properties: {} },
					execute: () => ok({ pong: true })
				}
			]
		});
		expect(filtered.map((t) => t.name)).toEqual(['canvasforge_list_cuts', 'custom_ping']);

		expect(() =>
			createWebMcpToolset(editor, {
				extraTools: [
					{
						name: 'canvasforge_get_node',
						description: 'Duplicate.',
						inputSchema: { type: 'object', properties: {} },
						execute: () => ok({})
					}
				]
			})
		).toThrow(/Duplicate WebMCP tool name/u);

		expect(() => createWebMcpToolset(editor, { maxSnapshotSide: 0 })).toThrow(RangeError);
	});

	it('gates destructive tools via confirm inside requestUserInteraction', async () => {
		const editor = await makeTestEditor();
		const calls: string[] = [];
		const tools = createWebMcpToolset(editor, {
			confirm: async (req) => {
				calls.push(req.rawName);
				return req.rawName !== 'remove_scene';
			}
		});
		const removeScene = byName(tools, 'remove_scene');
		const requestUserInteraction = vi.fn(async <T>(cb: () => Promise<T> | T) => cb());
		const cancelled = (await removeScene.execute({ sceneId: 'scene_2' }, { requestUserInteraction })) as Record<
			string,
			unknown
		>;
		expect(requestUserInteraction).toHaveBeenCalledTimes(1);
		expect(calls).toEqual(['remove_scene']);
		expect(cancelled).toMatchObject({ ok: false, code: 'cancelled' });
		expect(editor.store.get().scenes).toHaveLength(2);

		const removeNodes = byName(tools, 'remove_nodes');
		const confirmed = (await removeNodes.execute({ nodeIds: ['rect_1'] }, { requestUserInteraction })) as Record<
			string,
			unknown
		>;
		expect(confirmed).toMatchObject({ ok: true, removedIds: ['rect_1'] });
	});

	it('registers with AbortSignal, suppresses AbortError on dispose, forwards other errors, and calls unregisterTool', async () => {
		const editor = await makeTestEditor();
		const unregistered: string[] = [];
		const onError = vi.fn();
		const signals: AbortSignal[] = [];

		const mockCtx: WebMcpModelContext = {
			registerTool(tool, opts) {
				if (opts?.signal) signals.push(opts.signal);
				if (tool.name === 'canvasforge_get_node') {
					return new Promise<void>((_resolve, reject) => {
						opts?.signal?.addEventListener('abort', () => {
							reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
						});
					});
				}
				if (tool.name === 'canvasforge_undo') {
					return Promise.reject(new Error('host boom'));
				}
			},
			unregisterTool(name) {
				unregistered.push(name);
			}
		};

		const reg = registerWebMcpTools(editor, { modelContext: mockCtx, onError });
		expect(reg.supported).toBe(true);
		expect(reg.disposed).toBe(false);
		expect(reg.toolNames).toHaveLength(53);
		expect(signals).toHaveLength(53);
		await Promise.resolve();
		expect(onError).toHaveBeenCalledTimes(1);
		expect(onError.mock.calls[0]?.[1]).toBe('canvasforge_undo');

		reg.dispose();
		reg.dispose();
		await Promise.resolve();
		expect(reg.disposed).toBe(true);
		expect(signals.every((s) => s.aborted)).toBe(true);
		expect(unregistered).toHaveLength(53);
		// AbortError was suppressed, so onError still only saw the single real failure.
		expect(onError).toHaveBeenCalledTimes(1);

		const unsupported = registerWebMcpTools(editor, { modelContext: null });
		expect(unsupported.supported).toBe(false);
		unsupported.dispose();
		expect(unsupported.disposed).toBe(true);

		const preAborted = new AbortController();
		preAborted.abort();
		const registerSpy = vi.fn();
		const abortedReg = registerWebMcpTools(editor, {
			modelContext: { registerTool: registerSpy },
			signal: preAborted.signal
		});
		expect(abortedReg.disposed).toBe(true);
		expect(registerSpy).not.toHaveBeenCalled();
	});
});

describe('all 8 tool categories', () => {
	it('executes inspect, navigate, scenes, elements, timeline, templates, storyboard, and export tools cleanly', async () => {
		const svgExporter = vi.fn(async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', warnings: [] }));
		const editor = await makeTestEditor({ svgExporter, hyperframes: false, media: false, model3d: false });
		const tools = createWebMcpToolset(editor, { maxSnapshotSide: 640 });

		// Inspect
		const stateRes = await exec(byName(tools, 'get_editor_state'));
		expect(stateRes).toMatchObject({ ok: true, state: { activeSceneId: 'scene_1', durationMs: 5000 } });

		const summaryRes = await exec(byName(tools, 'get_document_summary'));
		expect(summaryRes['ok']).toBe(true);
		expect((summaryRes['assets'] as Array<Record<string, unknown>>)[0]?.['src']).toContain('[stripped');
		expect((summaryRes['nodeCounts'] as { total: number }).total).toBe(2);

		const treeRes = await exec(byName(tools, 'get_scene_tree'), { sceneId: 'scene_1' });
		expect(treeRes).toMatchObject({ ok: true, sceneId: 'scene_1' });

		const nodeRes = await exec(byName(tools, 'get_node'), { nodeId: 'rect_1' });
		expect(nodeRes).toMatchObject({ ok: true, sceneId: 'scene_1', colorVarSlots: ['fill'] });

		const findRes = await exec(byName(tools, 'find_nodes'), { text: 'hello' });
		expect(findRes['count']).toBe(1);

		// Navigate
		expect(await exec(byName(tools, 'select_nodes'), { nodeIds: ['rect_1'] })).toMatchObject({
			ok: true,
			interactive: false
		});
		expect(await exec(byName(tools, 'select_scene'), { sceneId: 'scene_2' })).toMatchObject({
			ok: true,
			activeSceneId: 'scene_2'
		});
		expect(await exec(byName(tools, 'seek'), { localMs: 500, sceneId: 'scene_1' })).toMatchObject({
			ok: true,
			activeSceneId: 'scene_1',
			sceneLocalMs: 500
		});
		expect(await exec(byName(tools, 'seek'), { ms: 100, localMs: 100 })).toMatchObject({
			ok: false,
			code: 'invalid_input'
		});
		expect(await exec(byName(tools, 'set_playback'), { action: 'toggle' })).toMatchObject({
			ok: true,
			playing: true
		});
		expect(await exec(byName(tools, 'set_playback'), { action: 'pause' })).toMatchObject({
			ok: true,
			playing: false
		});
		expect(await exec(byName(tools, 'set_zoom'), { zoom: 2 })).toMatchObject({ ok: true, zoom: 2 });
		expect(await exec(byName(tools, 'set_zoom'), { zoom: -1 })).toMatchObject({
			ok: false,
			code: 'out_of_range'
		});

		// Scenes
		expect(await exec(byName(tools, 'update_document'), { title: 'Updated Title' })).toMatchObject({
			ok: true,
			title: 'Updated Title'
		});
		const addedScene = await exec(byName(tools, 'add_scene'), { name: 'Middle', durationMs: 1500 });
		expect(addedScene).toMatchObject({ ok: true, name: 'Middle', durationMs: 1500 });
		const newSceneId = addedScene['sceneId'] as string;

		const dupScene = await exec(byName(tools, 'duplicate_scene'), { sceneId: newSceneId });
		expect(dupScene['ok']).toBe(true);
		const dupId = dupScene['sceneId'] as string;

		expect(await exec(byName(tools, 'update_scene'), { sceneId: dupId, background: '#223344' })).toMatchObject({
			ok: true,
			background: '#223344'
		});
		expect(await exec(byName(tools, 'move_scene'), { sceneId: dupId, toIndex: 0 })).toMatchObject({
			ok: true,
			index: 0
		});
		expect(await exec(byName(tools, 'remove_scene'), { sceneId: dupId })).toMatchObject({
			ok: true,
			removed: true
		});
		expect(await exec(byName(tools, 'remove_scene'), { sceneId: newSceneId })).toMatchObject({
			ok: true,
			removed: true
		});

		const addedLayer = await exec(byName(tools, 'add_layer'), { sceneId: 'scene_1', name: 'Overlay' });
		const layerId = addedLayer['layerId'] as string;
		expect(await exec(byName(tools, 'update_layer'), { layerId, opacity: 0.5 })).toMatchObject({
			ok: true,
			opacity: 0.5
		});
		expect(await exec(byName(tools, 'remove_layer'), { layerId })).toMatchObject({ ok: true, removed: true });

		// Elements
		await exec(byName(tools, 'select_scene'), { sceneId: 'scene_1' });
		const insertedChart = await exec(byName(tools, 'insert_element'), {
			kind: 'chart',
			name: 'Sales Chart'
		});
		const chartId = insertedChart['nodeId'] as string;
		expect(await exec(byName(tools, 'set_procedural_params'), {
			nodeId: chartId,
			params: { values: '10, 25, 40' },
			seed: 42
		})).toMatchObject({ ok: true, seed: 42 });

		const inserted3d = await exec(byName(tools, 'insert_model3d'), { shape: 'cube', name: 'Box3D' });
		expect(inserted3d).toMatchObject({ ok: true, shape: 'cube' });

		const svgRes = await exec(byName(tools, 'import_svg'), {
			svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>alert(1)</script><rect width="40" height="40" fill="#ff0000"/></svg>',
			name: 'Badge'
		});
		expect(svgRes['ok']).toBe(true);
		const svgNodeId = svgRes['nodeId'] as string;
		expect(await exec(byName(tools, 'get_svg_palette'), { nodeId: svgNodeId })).toMatchObject({
			ok: true,
			nodeId: svgNodeId
		});
		expect(await exec(byName(tools, 'recolor_svg'), {
			nodeId: svgNodeId,
			from: '#ff0000',
			to: '#00ff00'
		})).toMatchObject({
			ok: true,
			recolor: { '#ff0000': '#00ff00' }
		});
		expect(await exec(byName(tools, 'import_svg'), { svg: 'not xml' })).toMatchObject({
			ok: false,
			code: 'malformed'
		});

		expect(await exec(byName(tools, 'update_nodes'), {
			edits: [{ id: 'rect_1', patch: { opacity: 0.8 } }]
		})).toMatchObject({ ok: true, updatedIds: ['rect_1'] });

		// Shortening text on a node with existing runs must succeed cleanly
		expect(await exec(byName(tools, 'set_text_content'), {
			nodeId: 'text_1',
			text: 'Hi',
			paragraph: { align: 'center' }
		})).toMatchObject({ ok: true, text: 'Hi' });

		expect(await exec(byName(tools, 'set_mask'), { nodeIds: [chartId], targetId: 'rect_1' })).toMatchObject({
			ok: true,
			targetId: 'rect_1'
		});
		expect(await exec(byName(tools, 'clear_mask'), { nodeIds: [chartId] })).toMatchObject({
			ok: true,
			nodeIds: [chartId]
		});
		expect(await exec(byName(tools, 'set_filters'), {
			nodeId: 'rect_1',
			filters: [{ type: 'blur', strength: 4 }]
		})).toMatchObject({ ok: true });
		expect(await exec(byName(tools, 'set_effects'), {
			nodeId: 'rect_1',
			effects: [{ phase: 'in', preset: 'fade', durationMs: 400 }]
		})).toMatchObject({ ok: true });

		// Timeline
		expect(await exec(byName(tools, 'set_clip_window'), {
			nodeId: 'rect_1',
			clip: { startMs: 100, durationMs: 2000 }
		})).toMatchObject({ ok: true, clip: { startMs: 100, durationMs: 2000 } });
		expect(await exec(byName(tools, 'set_keyframe'), {
			nodeId: 'rect_1',
			property: 'transform.x',
			atMs: 0,
			value: 50,
			easing: 'ease_in_out'
		})).toMatchObject({ ok: true, atMs: 0, value: 50 });
		expect(await exec(byName(tools, 'set_keyframe'), {
			nodeId: 'rect_1',
			property: 'transform.x',
			atMs: 1000,
			value: 300
		})).toMatchObject({ ok: true, atMs: 1000, value: 300 });
		expect(await exec(byName(tools, 'delete_keyframes'), {
			refs: [{ nodeId: 'rect_1', property: 'transform.x', atMs: 1000 }]
		})).toMatchObject({ ok: true, changedProperties: 1 });
		expect(await exec(byName(tools, 'set_camera'), { action: 'enable' })).toMatchObject({
			ok: true,
			enabled: true
		});
		expect(await exec(byName(tools, 'set_camera'), {
			action: 'applyPreset',
			preset: 'push-in'
		})).toMatchObject({ ok: true, animated: true, appliedPreset: 'push-in' });

		// Templates
		expect(await exec(byName(tools, 'define_variable'), {
			name: 'brandColor',
			type: 'color',
			default: '#ff3366'
		})).toMatchObject({ ok: true });
		expect(await exec(byName(tools, 'update_variable'), {
			name: 'brandColor',
			default: '#112233'
		})).toMatchObject({ ok: true });
		expect(await exec(byName(tools, 'bind_variable'), {
			kind: 'color',
			nodeId: 'rect_1',
			slot: 'fill',
			name: 'brandColor'
		})).toMatchObject({ ok: true });
		expect(await exec(byName(tools, 'set_template_preview'), {
			values: { brandColor: '#00aaff' }
		})).toMatchObject({ ok: true, templatePreview: { brandColor: '#00aaff' } });
		// In-use removal without inline fails cleanly
		expect(await exec(byName(tools, 'remove_variable'), { name: 'brandColor' })).toMatchObject({
			ok: false,
			code: 'in_use'
		});
		expect(await exec(byName(tools, 'remove_variable'), { name: 'brandColor', inline: true })).toMatchObject({
			ok: true,
			inline: true
		});

		// Storyboard
		expect(await exec(byName(tools, 'update_storyboard_meta'), {
			sceneId: 'scene_1',
			shotSize: 'MCU',
			cameraMove: 'zoom_in',
			action: 'Logo reveals'
		})).toMatchObject({ ok: true, changed: true });
		expect(await exec(byName(tools, 'set_camera'), { action: 'applyStoryboardMove' })).toMatchObject({
			ok: true,
			appliedPreset: 'push-in'
		});
		expect(await exec(byName(tools, 'renumber_cuts'), { locked: false })).toMatchObject({
			ok: true,
			changed: true
		});
		expect(await exec(byName(tools, 'list_cuts'))).toMatchObject({ ok: true, count: 2 });
		const mdRes = await exec(byName(tools, 'export_storyboard'), { format: 'markdown' });
		expect(mdRes['markdown']).toContain('Logo reveals');
		const beatRes = await exec(byName(tools, 'export_storyboard'), { format: 'beat-sheet' });
		expect(beatRes['ok']).toBe(true);

		// Export (snapshot capped to 640px longest side on 1920x1080 scene -> 640x360)
		const snapRes = await exec(byName(tools, 'export_snapshot'), { scale: 2 });
		expect(snapRes).toMatchObject({ ok: true, mime: 'image/png', width: 640, height: 360 });
		expect(String(snapRes['dataUrl']).startsWith('data:image/png;base64,')).toBe(true);

		const svgOut = await exec(byName(tools, 'export_svg'));
		expect(svgOut).toMatchObject({ ok: true, svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' });

		const jsonStripped = await exec(byName(tools, 'export_json'));
		expect(jsonStripped['strippedDataUrls']).toBe(2);
		expect(String(jsonStripped['json'])).toContain('[stripped');

		const jsonFull = await exec(byName(tools, 'export_json'), { includeDataUrls: true });
		expect(jsonFull['strippedDataUrls']).toBe(0);
		expect(parseDocument(JSON.parse(String(jsonFull['json']))).ok).toBe(true);

		expect(await exec(byName(tools, 'plan_export'), { target: 'hyperframes' })).toMatchObject({
			ok: false,
			code: 'unsupported'
		});
		expect(await exec(byName(tools, 'plan_export'), { target: 'all' })).toMatchObject({
			ok: true,
			hyperframesAvailable: false,
			videoAvailable: false
		});

		// Undo/redo & replace_document
		expect(await exec(byName(tools, 'undo'))).toMatchObject({ ok: true, undone: true });
		expect(await exec(byName(tools, 'redo'))).toMatchObject({ ok: true, redone: true });

		expect(await exec(byName(tools, 'replace_document'), { document: { bad: true } })).toMatchObject({
			ok: false,
			code: 'invalid_document'
		});
		const replacement = makeDoc();
		replacement.title = 'Replaced';
		expect(await exec(byName(tools, 'replace_document'), { document: replacement })).toMatchObject({
			ok: true,
			title: 'Replaced'
		});

		// Remove nodes skips locked text_1
		const rmRes = await exec(byName(tools, 'remove_nodes'), { nodeIds: ['rect_1', 'text_1'] });
		expect(rmRes).toMatchObject({ ok: true, removedIds: ['rect_1'], skippedCount: 1 });
	});
});
