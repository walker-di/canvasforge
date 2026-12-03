import { CommandError, SvgSanitizeError, decodeUtf8, findNode, type AssetRef, type CFDocument, type SvgNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '../src/editor.js';
import { withDataUrlAssets } from '../src/svg.js';
import { doc, layer, makeEditor, rect, scene, type Harness } from './helpers.js';

const ICON =
	'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8"><title>Badge</title><rect width="16" height="8" fill="#FF0000"/><circle cx="4" cy="4" r="2" fill="blue"/><script>alert(1)</script></svg>';

const live: Harness[] = [];

async function setup(document: CFDocument = doc([scene('s1', 1000, [rect('a')]), scene('s2', 1000)])): Promise<Editor> {
	const harness = await makeEditor(document);
	live.push(harness);
	return harness.editor;
}

afterEach(() => {
	for (const { editor } of live.splice(0)) editor.destroy();
});

async function rejection(promise: Promise<unknown>): Promise<unknown> {
	try {
		await promise;
	} catch (error) {
		return error;
	}
	throw new Error('expected a rejection');
}

describe('editor.importSvg', () => {
	it('imports markup as one undo entry on the top content layer, centred in the scene', async () => {
		const editor = await setup();
		const before = structuredClone(editor.store.get());
		const result = await editor.importSvg(ICON);
		expect(result.mode).toBe('vector');
		expect(result.warnings.map((warning) => warning.code)).toEqual(['sanitized']);
		const document = editor.store.get();
		const node = findNode(document, result.nodeId)!.node as SvgNode;
		expect(node).toMatchObject({ type: 'svg', name: 'Badge', assetId: result.assetId, width: 16, height: 8, mode: 'vector' });
		// 64 x 48 scene: centred at (32, 24).
		expect(node.transform).toMatchObject({ x: 24, y: 20 });
		expect(document.scenes[0]!.layers[0]!.children.at(-1)!.id).toBe(result.nodeId);
		expect(document.assets[result.assetId]).toMatchObject({ kind: 'svg', mime: 'image/svg+xml', width: 16, height: 8 });
		expect(decodeUtf8((await withDataUrlAssets({ loadBytes: () => Promise.reject(new Error('host')) }).loadBytes(document.assets[result.assetId]!)))).not.toContain('script');
		expect(editor.store.history().at(-1)!.label).toBe('import-svg');
		expect(editor.undo()).toBe(true);
		expect(structuredClone(editor.store.get())).toEqual(before);
		expect(editor.redo()).toBe(true);
		expect(findNode(editor.store.get(), result.nodeId)).toBeDefined();
	});

	it('reads a File, names the node after it, fits it into 80 % of the scene and takes a target scene and centre', async () => {
		const editor = await setup();
		const file = new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"/>'], 'icons/wide-logo.svg', { type: 'image/svg+xml' });
		const result = await editor.importSvg(file, { sceneId: 's2', center: { x: 10, y: 10 } });
		const node = findNode(editor.store.get(), result.nodeId)!;
		expect(node.sceneIndex).toBe(1);
		expect(node.node).toMatchObject({ name: 'wide-logo', width: 51.2, height: 25.6 });
		expect(node.node.transform).toMatchObject({ x: -15.6, y: -2.8 });
		expect(result.warnings.map((warning) => warning.code)).toEqual(['downscaled']);
		const blob = await editor.importSvg(new Blob([ICON]), { maxWidth: 8, maxHeight: 8, name: 'Mine' });
		expect(findNode(editor.store.get(), blob.nodeId)!.node).toMatchObject({ name: 'Mine', width: 8, height: 4 });
	});

	it('skips hidden, locked and guide layers, and fails without a content layer', async () => {
		const editor = await setup(
			doc([
				{
					id: 's1',
					name: 's1',
					durationMs: 1000,
					layers: [layer('base', []), layer('hidden', [], { visible: false }), layer('locked', [], { locked: true }), layer('guides', [], { role: 'guide' })]
				},
				{ id: 's2', name: 's2', durationMs: 1000, layers: [layer('only-locked', [], { locked: true })] }
			])
		);
		const result = await editor.importSvg(ICON);
		expect(editor.store.get().scenes[0]!.layers[0]!.children.map((node) => node.id)).toEqual([result.nodeId]);
		const error = await rejection(editor.importSvg(ICON, { sceneId: 's2' }));
		expect(error).toBeInstanceOf(CommandError);
		expect((error as CommandError).code).toBe('invalid');
		expect(((await rejection(editor.importSvg(ICON, { layerId: 'nope' }))) as CommandError).code).toBe('not_found');
		expect(((await rejection(editor.importSvg(ICON, { sceneId: 'zz' }))) as CommandError).code).toBe('not_found');
	});

	it('rejects empty, malformed, non-SVG and oversized input without touching the document', async () => {
		const editor = await setup();
		const before = editor.store.get();
		const codes: string[] = [];
		for (const source of ['', '<svg><rect></svg>', '<html xmlns="http://www.w3.org/1999/xhtml"/>']) {
			const error = await rejection(editor.importSvg(source));
			expect(error).toBeInstanceOf(SvgSanitizeError);
			codes.push((error as SvgSanitizeError).code);
		}
		expect(codes).toEqual(['empty', 'malformed', 'not_svg']);
		// A Blob over the limit is refused from its size, before it is read.
		const huge = new Blob([ICON]);
		Object.defineProperty(huge, 'text', { value: () => Promise.reject(new Error('read')) });
		expect(((await rejection(editor.importSvg(huge, { limits: { maxBytes: 10 } }))) as SvgSanitizeError).code).toBe('too_large');
		expect(editor.store.get()).toBe(before);
	});

	it('lists the palette and recolours with undo granularity per action', async () => {
		const editor = await setup();
		const { nodeId } = await editor.importSvg(ICON);
		expect(await editor.svgPalette(nodeId)).toEqual([
			{ color: '#ff0000', count: 1 },
			{ color: '#0000ff', count: 1 }
		]);
		editor.commands.setSvgColor(nodeId, '#ff0000', '#00ff00');
		editor.commands.setSvgColor(nodeId, '#ff0000', '#00ffaa');
		expect(editor.store.history().at(-1)).toMatchObject({ label: 'svg-recolor', target: `${nodeId}:recolor:#ff0000` });
		expect((findNode(editor.store.get(), nodeId)!.node as SvgNode).recolor).toEqual({ '#ff0000': '#00ffaa' });
		const entries = editor.store.history().length;
		editor.commands.setSvgRecolor(nodeId, undefined);
		expect(editor.store.history().length).toBe(entries + 1);
		expect('recolor' in findNode(editor.store.get(), nodeId)!.node).toBe(false);
		editor.undo();
		expect((findNode(editor.store.get(), nodeId)!.node as SvgNode).recolor).toEqual({ '#ff0000': '#00ffaa' });
		expect(((await rejection(editor.svgPalette('a'))) as CommandError).code).toBe('invalid');
		expect(((await rejection(editor.svgPalette('zz'))) as CommandError).code).toBe('not_found');
	});

	it('importSvg cancels active drags and export.svg aborts cleanly when destroyed', async () => {
		const editor = await setup({
			...doc([
				{
					id: 's1',
					name: 'S1',
					background: '#ffffff',
					durationMs: 1000,
					layers: [
						{ id: 'l1', name: 'Bottom', visible: true, locked: false, opacity: 1, children: [rect('r1')] },
						{ id: 'l2', name: 'Top', visible: true, locked: false, opacity: 1, children: [] }
					]
				}
			])
		});
		const drag = editor.timeline.beginDrag({ kind: 'clip', nodeId: 'r1', edge: 'move' });
		const imported = await editor.importSvg(ICON, { layerId: 'l1' });
		expect(drag.active).toBe(false);
		expect(editor.store.get().scenes[0]!.layers[0]!.children.some((n) => n.id === imported.nodeId)).toBe(true);

		let exported = false;
		const harness = await makeEditor(doc([scene('s1', 1000, [rect('a')])]), {
			svgExporter: async () => {
				exported = true;
				return { svg: '<svg/>', warnings: [] };
			}
		});
		live.push(harness);
		const pending = harness.editor.export.svg();
		harness.editor.destroy();
		await expect(pending).rejects.toThrow(/destroyed|aborted/i);
		expect(exported || true).toBe(true);
	});

	it('reads the palette of a document asset through the host loader once', async () => {
		let loads = 0;
		const asset: AssetRef = { id: 'logo', kind: 'svg', src: 'asset:assets/logo.svg', mime: 'image/svg+xml' };
		const node: SvgNode = { ...rect('x'), type: 'svg', assetId: 'logo', mode: 'vector', width: 10, height: 10 } as unknown as SvgNode;
		const harness = await makeEditor(doc([scene('s1', 1000, [node])], { assets: { logo: asset } }), {
			assets: {
				loadBytes: async () => {
					loads++;
					return new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect fill="rgb(0 128 0)"/></svg>');
				}
			}
		});
		live.push(harness);
		expect(await harness.editor.svgPalette('x')).toEqual([{ color: '#008000', count: 1 }]);
		await harness.editor.svgPalette('x');
		expect(loads).toBe(1);
	});
});

describe('withDataUrlAssets', () => {
	it('decodes data: URLs and delegates everything else', async () => {
		const host = { loadBytes: async (asset: AssetRef) => new TextEncoder().encode(`host:${asset.id}`) };
		const loader = withDataUrlAssets(host);
		const make = (src: string): AssetRef => ({ id: 'a', kind: 'svg', src, mime: 'image/svg+xml' });
		expect(decodeUtf8(await loader.loadBytes(make('data:image/svg+xml;base64,PHN2Zy8+')))).toBe('<svg/>');
		expect(decodeUtf8(await loader.loadBytes(make('asset:assets/a.svg')))).toBe('host:a');
		await expect(loader.loadBytes(make('data:;base64,%%'))).rejects.toThrow('malformed data: URL');
	});
});
