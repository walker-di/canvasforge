import type { CFDocument } from '@canvasforge/core';
import { createEditor, createMemoryAssetLoader, type Editor, type SvgExporter } from '@canvasforge/editor';
import { afterEach, describe, expect, it } from 'vitest';
import {
	registerWebMcpTools,
	type WebMcpModelContext,
	type WebMcpToolDefinition,
	type WebMcpToolResult
} from '../src/index.js';

const editors: Editor[] = [];
const mounts: HTMLElement[] = [];

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
	for (const mount of mounts.splice(0)) mount.remove();
});

function makeMount(): HTMLElement {
	const el = document.createElement('div');
	el.style.width = '320px';
	el.style.height = '180px';
	document.body.appendChild(el);
	mounts.push(el);
	return el;
}

function starterDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'browser_doc',
		title: 'Browser E2E',
		width: 640,
		height: 360,
		fps: 30,
		background: '#111827',
		fonts: [],
		assets: {},
		variables: {},
		scenes: [
			{
				id: 's1',
				name: 'Opening',
				durationMs: 2500,
				layers: [
					{
						id: 'l1',
						name: 'Content',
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

describe('@canvasforge/webmcp browser end-to-end', () => {
	it('drives a real PixiJS CanvasForge editor from inspect through export and dispose', async () => {
		const svgExporter: SvgExporter = async (input) => ({
			svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${input.document.width}" height="${input.document.height}"></svg>`,
			warnings: []
		});
		const editor = await createEditor({
			document: starterDoc(),
			mount: makeMount(),
			assets: createMemoryAssetLoader({}),
			fonts: { ensure: async () => {} },
			resolution: 1,
			svgExporter
		});
		editors.push(editor);

		const registry = new Map<string, WebMcpToolDefinition>();
		const mockModelContext: WebMcpModelContext = {
			registerTool(tool, opts) {
				registry.set(tool.name, tool);
				opts?.signal?.addEventListener('abort', () => {
					registry.delete(tool.name);
				});
			}
		};

		const registration = registerWebMcpTools(editor, {
			modelContext: mockModelContext,
			maxSnapshotSide: 320
		});
		expect(registration.supported).toBe(true);
		expect(registry.size).toBe(52);

		const call = async (rawName: string, input: unknown = {}): Promise<Record<string, unknown>> => {
			const tool = registry.get(`canvasforge_${rawName}`);
			expect(tool, `missing tool ${rawName}`).toBeDefined();
			return (await tool!.execute(input)) as WebMcpToolResult & Record<string, unknown>;
		};

		// 1. Inspect
		expect(await call('get_editor_state')).toMatchObject({ ok: true, state: { activeSceneId: 's1' } });
		expect(await call('get_document_summary')).toMatchObject({ ok: true, id: 'browser_doc', width: 640, height: 360 });
		expect(await call('get_scene_tree')).toMatchObject({ ok: true, sceneId: 's1' });

		// 2. Insert & edit
		const rectRes = await call('insert_element', { kind: 'rect', name: 'Card', fill: '#3b82f6' });
		expect(rectRes['ok']).toBe(true);
		const rectId = rectRes['nodeId'] as string;

		const textRes = await call('insert_element', { kind: 'text', text: 'Title', name: 'Heading' });
		expect(textRes['ok']).toBe(true);
		const textId = textRes['nodeId'] as string;

		expect(await call('set_text_content', { nodeId: textId, text: 'Hello {{name}}' })).toMatchObject({
			ok: true,
			text: 'Hello {{name}}'
		});
		expect(await call('update_nodes', { edits: [{ id: rectId, patch: { opacity: 0.9 } }] })).toMatchObject({
			ok: true
		});

		// 3. Animate & camera
		expect(await call('set_keyframe', { nodeId: rectId, property: 'transform.x', atMs: 0, value: 80 })).toMatchObject({
			ok: true
		});
		expect(await call('set_keyframe', { nodeId: rectId, property: 'transform.x', atMs: 1000, value: 240 })).toMatchObject({
			ok: true
		});
		expect(await call('set_camera', { action: 'enable' })).toMatchObject({ ok: true, enabled: true });
		expect(await call('set_camera', { action: 'applyPreset', preset: 'push-in' })).toMatchObject({
			ok: true,
			animated: true
		});

		// 4. Template variable & preview
		expect(await call('define_variable', { name: 'name', type: 'text', default: 'CanvasForge' })).toMatchObject({
			ok: true
		});
		expect(await call('set_template_preview', { values: { name: 'WebMCP' } })).toMatchObject({
			ok: true,
			templatePreview: { name: 'WebMCP' }
		});

		// 5. Storyboard
		expect(
			await call('update_storyboard_meta', {
				sceneId: 's1',
				cutNumber: '1A',
				shotSize: 'MS',
				action: 'Card slides across stage'
			})
		).toMatchObject({ ok: true, changed: true });
		const sbRes = await call('export_storyboard', { format: 'markdown' });
		expect(sbRes['markdown']).toContain('Card slides across stage');

		// 6. import_svg XSS stripping + palette + recolor
		const svgRes = await call('import_svg', {
			svg: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><script>window.pwned=true</script><circle cx="40" cy="40" r="30" fill="#ef4444" onload="alert(1)"/></svg>',
			name: 'Dot'
		});
		expect(svgRes['ok']).toBe(true);
		const svgId = svgRes['nodeId'] as string;
		const svgAssetId = svgRes['assetId'] as string;
		const assetSrc = editor.store.get().assets[svgAssetId]?.src ?? '';
		const decodedSvg = atob(assetSrc.split(',')[1] ?? '');
		expect(decodedSvg).not.toContain('<script');
		expect(decodedSvg).not.toContain('onload');

		expect(await call('get_svg_palette', { nodeId: svgId })).toMatchObject({ ok: true, nodeId: svgId });
		expect(await call('recolor_svg', { nodeId: svgId, from: '#ef4444', to: '#10b981' })).toMatchObject({
			ok: true,
			recolor: { '#ef4444': '#10b981' }
		});

		const inserted3d = await call('insert_model3d', { shape: 'cube', name: 'DemoCube' });
		expect(inserted3d).toMatchObject({ ok: true, shape: 'cube', model3dAvailable: true });

		// 7. Export PNG (real Pixi render capped at maxSnapshotSide=320 -> 320x180), SVG, JSON
		await editor.whenIdle();
		const snap = await call('export_snapshot', { scale: 2 });
		expect(snap).toMatchObject({ ok: true, mime: 'image/png', width: 320, height: 180 });
		const blob = await (await fetch(String(snap['dataUrl']))).blob();
		const bitmap = await createImageBitmap(blob);
		expect([bitmap.width, bitmap.height]).toEqual([320, 180]);
		bitmap.close();

		expect(await call('export_svg')).toMatchObject({ ok: true });
		const jsonRes = await call('export_json');
		expect(jsonRes['strippedDataUrls']).toBe(1);

		// 8. Undo / redo & dispose
		const beforeUndo = editor.store.get();
		expect(await call('undo')).toMatchObject({ ok: true, undone: true });
		expect(editor.store.get()).not.toBe(beforeUndo);
		expect(await call('redo')).toMatchObject({ ok: true, redone: true });

		registration.dispose();
		expect(registration.disposed).toBe(true);
		expect(registry.size).toBe(0);
	});
});
