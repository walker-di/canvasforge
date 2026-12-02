// CF-401: editor.export.hyperframes wiring over fake renderers: the lazily loaded exporter (real and
// fake), the zipped project as a Blob, template values, progress, and the export turned off.
import type { CFDocument } from '@canvasforge/core';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, loadHyperFramesModule, type Editor, type EditorOptions, type HyperFramesExportProgress, type HyperFramesModule } from '../src/index.js';
import { doc, fakeRendererFactory, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

function template(): CFDocument {
	return doc([scene('s1', 1000, [rect('box', { colorVars: { fill: 'accent' } })]), scene('s2', 500, [rect('plain')])], {
		title: 'Promo: Spring/Summer',
		assets: { a: { id: 'a', kind: 'image', src: 'asset:a.png', mime: 'image/png' } },
		variables: { accent: { type: 'color', default: '#ff0000' } }
	});
}

async function setup(hyperframes: EditorOptions['hyperframes'], document = template()) {
	const { factory } = fakeRendererFactory();
	const loads: string[] = [];
	const editor = await createEditor({
		document,
		assets: {
			loadBytes: async (asset) => {
				loads.push(asset.id);
				return new Uint8Array([1, 2, 3]);
			}
		},
		fonts: { ensure: async () => {} },
		renderer: factory,
		scheduler: manualScheduler(),
		media: false,
		...(hyperframes !== undefined ? { hyperframes } : {})
	});
	editors.push(editor);
	return { editor, loads };
}

describe('editor.export.hyperframes (CF-401)', () => {
	it('loads the exporter on first use and resolves the zipped project', async () => {
		const loader = vi.fn(loadHyperFramesModule);
		const { editor, loads } = await setup(loader);
		expect(editor.export.hyperframesAvailable).toBe(true);
		expect(loader).not.toHaveBeenCalled();
		const progress: HyperFramesExportProgress[] = [];
		const blob = await editor.export.hyperframes({ onProgress: (event) => progress.push(event) });
		expect(loader).toHaveBeenCalledTimes(1);
		expect(blob.type).toBe('application/zip');
		const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
		expect(Object.keys(files)).toEqual(['document.json', 'index.html', 'runtime/LICENSES.txt', 'runtime/canvasforge-runtime.js']);
		expect(strFromU8(files['index.html']!)).toContain('data-composition-id="cf-doc"');
		// The unused image asset is neither read nor written.
		expect(loads).toEqual([]);
		expect(progress.map((event) => event.phase)).toEqual(['assets', 'zip', 'done']);
		// The same document gives the same bytes.
		const again = new Uint8Array(await (await editor.export.hyperframes()).arrayBuffer());
		expect(again).toEqual(new Uint8Array(await blob.arrayBuffer()));
	});

	it('bakes in preview or explicit template values, and keeps the template with null', async () => {
		const seen: CFDocument[] = [];
		const fake: HyperFramesModule = {
			exportFrameSourceProject: vi.fn(async (document: CFDocument) => {
				seen.push(document);
				return new Map([['index.html', '<html></html>']]);
			}) as never,
			toZip: () => new Uint8Array([0x50, 0x4b])
		};
		const { editor } = await setup(async () => fake);
		await editor.export.hyperframes({ variables: null });
		editor.setTemplatePreview({ accent: '#0000ff' });
		await editor.export.hyperframes();
		await editor.export.hyperframes({ variables: { accent: '#00ff00' } });
		expect(seen[0]).toBe(editor.store.get());
		const fills = seen.map((document) => (document.scenes[0]!.layers[0]!.children[0] as { fill: string }).fill);
		expect(fills.slice(1)).toEqual(['#0000ff', '#00ff00']);
		await expect(editor.export.hyperframes({ variables: { accent: 'nope' } })).rejects.toMatchObject({ name: 'TemplateError', code: 'bad_value' });
	});

	it('reports asset progress against the files the project needs, ending at the total', async () => {
		const document = template();
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';
		const node = { visible: true, locked: false, transform: { ...rect('x').transform }, opacity: 1, width: 10, height: 10 };
		(document.scenes[1]!.layers[0]!.children as unknown[]).push(
			{ ...node, id: 'pic', type: 'image', assetId: 'a', fit: 'cover' },
			{ ...node, id: 'icon', type: 'svg', assetId: 'icon', mode: 'texture' }
		);
		// An inline data: source (decoded by the exporter, never loaded) and a font face nothing draws (left out).
		document.assets.icon = { id: 'icon', kind: 'svg', src: `data:image/svg+xml,${encodeURIComponent(svg)}`, mime: 'image/svg+xml' };
		document.assets['unused-font'] = { id: 'unused-font', kind: 'font', src: 'asset:unused.woff2', mime: 'font/woff2' };
		document.fonts.push({ family: 'Unused', weight: 400, style: 'normal', assetId: 'unused-font' });
		const progress: HyperFramesExportProgress[] = [];
		const { editor, loads } = await setup(undefined, document);
		const blob = await editor.export.hyperframes({ onProgress: (event) => progress.push(event) });
		expect(loads).toEqual(['a']);
		expect(progress.filter((event) => event.phase === 'assets').map((event) => event.total)).toEqual([2, 2, 2]);
		expect(progress.at(-3)).toEqual({ phase: 'assets', loaded: 2, total: 2 });
		expect(progress.slice(-2)).toEqual([
			{ phase: 'zip', loaded: 2, total: 2 },
			{ phase: 'done', loaded: 2, total: 2 }
		]);
		expect(Object.keys(unzipSync(new Uint8Array(await blob.arrayBuffer()))).some((path) => /^assets\/[0-9a-f]{64}\.png$/u.test(path))).toBe(true);
	});

	it('passes the exporter warnings through (sped-up video audio keeps its pitch in HyperFrames)', async () => {
		const warnings: unknown[] = [];
		const fake: HyperFramesModule = {
			exportFrameSourceProject: vi.fn(async (_document: CFDocument, options: { onWarning?: (warning: unknown) => void }) => {
				options.onWarning?.({ code: 'pitch_preserved', message: 'x', eventIds: ['clip'] });
				return new Map([['index.html', '<html></html>']]);
			}) as never,
			toZip: () => new Uint8Array([0x50, 0x4b])
		};
		const { editor } = await setup(async () => fake);
		await editor.export.hyperframes({ onWarning: (warning) => warnings.push(warning) });
		expect(warnings).toEqual([{ code: 'pitch_preserved', message: 'x', eventIds: ['clip'] }]);
	});

	it('passes the exporter errors through and honours an abort', async () => {
		const document = template();
		(document.scenes[0]!.layers[0]!.children as unknown[]).push({
			id: 't',
			type: 'text',
			visible: true,
			locked: false,
			transform: { ...rect('x').transform },
			opacity: 1,
			text: 'Hi',
			width: 40,
			autoHeight: true,
			runs: [],
			paragraph: { align: 'left', lineHeight: 1.2 },
			base: { fontFamily: 'Nope Sans', fontSize: 16, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
		});
		const { editor } = await setup(undefined, document);
		await expect(editor.export.hyperframes()).rejects.toMatchObject({ name: 'HyperFramesExportError', code: 'missing_fonts', families: ['Nope Sans'] });
		await expect(editor.export.hyperframes({ fonts: 'fallback', fps: 60 })).resolves.toBeInstanceOf(Blob);
		const controller = new AbortController();
		controller.abort();
		await expect(editor.export.hyperframes({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('is unsupported when turned off or when the exporter cannot be loaded', async () => {
		const off = await setup(false);
		expect(off.editor.export.hyperframesAvailable).toBe(false);
		await expect(off.editor.export.hyperframes()).rejects.toMatchObject({ code: 'unsupported' });
		const broken = await setup(() => Promise.reject(new Error('chunk failed')));
		await expect(broken.editor.export.hyperframes()).rejects.toMatchObject({ code: 'unsupported', message: expect.stringContaining('chunk failed') });
	});
});
