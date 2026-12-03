// CF-401: editor.export.hyperframes wiring over fake renderers: the lazily loaded exporter (real and
// fake), the zipped project as a Blob, template values, progress, and the export turned off.
import { findNode, type CFDocument, type Node, type ProceduralNode } from '@canvasforge/core';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MASKED_RASTER_GROUP_ID, createEditor, loadHyperFramesModule, maskedRasterDocument, type Editor, type EditorOptions, type HyperFramesExportProgress, type HyperFramesExportWarning, type HyperFramesModule } from '../src/index.js';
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

function chart(id: string): ProceduralNode {
	return {
		id,
		type: 'procedural',
		visible: true,
		locked: false,
		transform: { x: 10, y: 20, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width: 200,
		height: 100,
		preset: 'bar-chart',
		seed: 1,
		params: { values: '1, 2, 3', growMs: 200 }
	} as ProceduralNode;
}

describe('editor.export.hyperframes mode editable (CF-402)', () => {
	it('exports the editable composition (no runtime) and keeps mode 1 the default', async () => {
		const { editor } = await setup(loadHyperFramesModule);
		const progress: HyperFramesExportProgress[] = [];
		const blob = await editor.export.hyperframes({ mode: 'editable', onProgress: (event) => progress.push(event) });
		const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
		expect(Object.keys(files)).toEqual(['index.html']);
		const html = strFromU8(files['index.html']!);
		// Web Animations created by one inline script; no third-party script, no timeline registration.
		expect(html).toContain("element.animate(keyframes, { delay: startMs, duration: durationMs, fill: 'both', iterations: 1 }).pause();");
		expect(html).toMatch(/<div id="cf-root" data-composition-id="cf-doc" [^>]* data-no-timeline>/u);
		expect(html).not.toMatch(/<script [^>]*src=|gsap|__timelines/iu);
		expect(progress.map((event) => event.phase)).toEqual(['assets', 'zip', 'done']);
		// 'gsap' is the deprecated name of the same mode: the same project.
		const legacy = unzipSync(new Uint8Array(await (await editor.export.hyperframes({ mode: 'gsap' })).arrayBuffer()));
		expect(strFromU8(legacy['index.html']!)).toBe(html);
		const exact = unzipSync(new Uint8Array(await (await editor.export.hyperframes()).arrayBuffer()));
		expect(Object.keys(exact)).toContain('runtime/canvasforge-runtime.js');
		await expect(editor.export.hyperframes({ mode: 'nope' as never })).rejects.toMatchObject({ code: 'invalid' });
	});

	it('plans and rasterizes unsupported nodes with its node rasterizer', async () => {
		const document = doc([scene('s1', 400, [rect('box'), chart('bars')])], { fps: 25 });
		const { factory, instances: renderers } = fakeRendererFactory();
		const editor = await createEditor({
			document,
			assets: { loadBytes: async () => new Uint8Array([1]) },
			fonts: { ensure: async () => {} },
			renderer: factory,
			scheduler: manualScheduler(),
			media: false,
			hyperframes: loadHyperFramesModule
		});
		editors.push(editor);
		const plan = await editor.export.planHyperframes();
		expect(plan).toEqual({ unsupported: [{ nodeId: 'bars', sceneId: 's1', type: 'procedural', reasons: ['procedural'], animated: true }], transitionFallbacks: [], blendIsolated: [] });
		const warnings: HyperFramesExportWarning[] = [];
		const progress: HyperFramesExportProgress[] = [];
		const blob = await editor.export.hyperframes({ mode: 'editable', onWarning: (warning) => warnings.push(warning), onProgress: (event) => progress.push(event) });
		const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
		// The fake renderer extracts the same bytes for every frame: one content-addressed PNG.
		expect(Object.keys(files).filter((path) => path.endsWith('.png'))).toHaveLength(1);
		const html = strFromU8(files['index.html']!);
		// 400 ms at 25 fps: ten frames, each a timed raster clip.
		expect(html.match(/class="cf-media clip"/gu)).toHaveLength(10);
		expect(warnings.map((warning) => warning.code)).toEqual(['rasterized']);
		expect(progress.filter((event) => event.phase === 'rasters').at(-1)).toEqual({ phase: 'rasters', loaded: 10, total: 10 });
		// The rasterizer had a renderer of its own (the stage's is the first), destroyed after the export.
		const rasterRenderer = renderers[renderers.length - 1]!;
		expect(rasterRenderer).not.toBe(renderers[0]);
		expect(rasterRenderer.destroyed).toBe(true);
		expect(rasterRenderer.calls.filter((call) => call.kind === 'renderScene').map((call) => (call as { localMs: number }).localMs)).toEqual([0, 40, 80, 120, 160, 200, 240, 280, 320, 360]);
	});

	it('draws a masked node with its target in node px for the rasterizer', () => {
		const target = rect('mask', { transform: { x: 5, y: 6, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } });
		const node = { ...chart('bars'), mask: { nodeId: 'mask' }, blendMode: 'multiply', effects: [{ phase: 'in', preset: 'fade' }] } as Node;
		const document = doc([scene('s1', 400, [node, rect('other')])]);
		const { doc: reduced, nodeId } = maskedRasterDocument(document, 's1', 'bars', { target, inverse: true });
		expect(nodeId).toBe(MASKED_RASTER_GROUP_ID);
		const group = findNode(reduced, MASKED_RASTER_GROUP_ID)!.node as Extract<Node, { type: 'group' }>;
		expect(reduced.scenes[0]!.layers).toHaveLength(1);
		expect(group.children.map((child) => child.id)).toEqual(['bars', 'mask']);
		expect(group.children[0]).toMatchObject({ mask: { nodeId: 'mask', inverse: true }, transform: { x: 0, y: 0, anchorX: 0 }, opacity: 1 });
		expect(group.children[0]!.blendMode).toBeUndefined();
		expect(group.children[0]!.effects).toBeUndefined();
		expect(group.children[1]).toBe(target);
	});

	it('is unsupported with a module that has no mode 2', async () => {
		const fake: HyperFramesModule = { exportFrameSourceProject: (async () => new Map()) as never, toZip: () => new Uint8Array() };
		const { editor } = await setup(async () => fake);
		await expect(editor.export.hyperframes({ mode: 'editable' })).rejects.toMatchObject({ code: 'unsupported' });
		await expect(editor.export.planHyperframes()).rejects.toMatchObject({ code: 'unsupported' });
	});

	it('rasterizes from its own document (asset sources as the stage has them), whatever the module passes', async () => {
		const fontAsset = { id: 'font', kind: 'font', src: 'https://example.test/inter.woff2', mime: 'font/woff2' } as const;
		const document = doc([scene('s1', 400, [chart('bars')])], { assets: { font: fontAsset }, fonts: [{ family: 'Inter', weight: 700, style: 'normal', assetId: 'font' }] });
		const { factory, instances: renderers } = fakeRendererFactory();
		// A module that hands rasterize a document whose sources were rewritten to project paths.
		const fake: HyperFramesModule = {
			exportFrameSourceProject: (async () => new Map()) as never,
			toZip: () => new Uint8Array(),
			exportEditableProject: (async (input: CFDocument, options: { rasterize: (request: object) => Promise<Uint8Array> }) => {
				const rewritten = { ...input, assets: { font: { ...fontAsset, src: 'asset:assets/0000.woff2', sha256: '0000' } } };
				await options.rasterize({ sceneId: 's1', nodeId: 'bars', localMs: 0, box: { x: 0, y: 0, width: 10, height: 10 }, mask: null, reasons: ['procedural'], doc: rewritten });
				return new Map([['index.html', '']]);
			}) as never
		};
		const editor = await createEditor({ document, assets: { loadBytes: async () => new Uint8Array([1]) }, fonts: { ensure: async () => {} }, renderer: factory, scheduler: manualScheduler(), media: false, hyperframes: async () => fake });
		editors.push(editor);
		await editor.export.hyperframes({ mode: 'editable' });
		const raster = renderers[renderers.length - 1]!;
		const set = raster.calls.filter((call) => call.kind === 'setDocument') as { doc: CFDocument }[];
		expect(set.length).toBeGreaterThan(0);
		for (const call of set) expect(call.doc.assets).toEqual(document.assets);
	});

	it('aborts a running editable export when the caller aborts or the editor is destroyed', async () => {
		let started!: () => void;
		const running = new Promise<void>((resolve) => (started = resolve));
		const fake: HyperFramesModule = {
			exportFrameSourceProject: (async () => new Map()) as never,
			toZip: () => new Uint8Array(),
			// A module of the deprecated shape (mode 2 under its former name) still works.
			exportGsapProject: (async (_doc: CFDocument, options: { signal: AbortSignal }) => {
				started();
				// Stands in for a long raster phase: ends only when aborted.
				await new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'aborted' })), { once: true }));
				return new Map();
			}) as never
		};
		const { editor } = await setup(async () => fake);
		const controller = new AbortController();
		const first = editor.export.hyperframes({ mode: 'editable', signal: controller.signal });
		await running;
		controller.abort();
		await expect(first).rejects.toMatchObject({ code: 'aborted' });

		const { editor: other } = await setup(async () => fake);
		const second = other.export.hyperframes({ mode: 'gsap' });
		await new Promise((resolve) => setTimeout(resolve, 0));
		other.destroy();
		await expect(second).rejects.toMatchObject({ code: 'aborted' });
	});
});
