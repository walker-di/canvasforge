// CF-403: editor.export.pdf wiring over fake renderers and a fake exporter module: the injected,
// lazily called loader, default page times, template values, the stage's layout measurer, errors
// and abort. The real exporter runs in export-pdf.browser.test.ts.
import type { CFDocument, Node, TextMeasurer } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Editor, PdfModule } from '../src/index.js';
import { doc, makeEditor, rect, scene } from './helpers.js';

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

function template(): CFDocument {
	return doc([scene('s1', 1000, [rect('box', { colorVars: { fill: 'accent' }, effects: [{ phase: 'in', preset: 'fade', durationMs: 300 }] })]), scene('s2', 500, [rect('plain')])], {
		title: 'Spring promo',
		variables: { accent: { type: 'color', default: '#ff0000' } }
	});
}

type ToPdfCall = Parameters<PdfModule['toPDFDetailed']>;

function fakeModule() {
	const calls: ToPdfCall[] = [];
	const layouts: (TextMeasurer | undefined)[] = [];
	const outline: TextMeasurer = { measure: () => ({ width: 1, ascent: 1, descent: 0 }) };
	const module: PdfModule = {
		toPDFDetailed: vi.fn(async (...args: ToPdfCall) => {
			calls.push(args);
			args[1].onProgress?.({ done: 0, total: 1, sceneId: 's1' });
			return { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), pages: [{ sceneId: 's1', atMs: 0, widthPt: 48, heightPt: 36 }], warnings: [] };
		}),
		documentOutlineMeasurer: vi.fn(async (_doc: CFDocument, options: { layout?: TextMeasurer }) => {
			layouts.push(options.layout);
			return { measurer: outline, families: [], skipped: [{ family: 'Inter', weight: 400, style: 'normal' as const, assetId: 'f', reason: 'woff2' }] };
		})
	};
	return { module, calls, layouts, outline };
}

describe('editor.export.pdf (CF-403)', () => {
	it('is unavailable without a pdf loader', async () => {
		const { editor } = await makeEditor(template());
		editors.push(editor);
		expect(editor.export.pdfAvailable).toBe(false);
		await expect(editor.export.pdf()).rejects.toMatchObject({ code: 'unsupported' });
	});

	it('loads the exporter on first use and resolves an application/pdf Blob with pages, warnings and skipped fonts', async () => {
		const { module, calls, layouts, outline } = fakeModule();
		const loader = vi.fn(async () => module);
		const { editor } = await makeEditor(template(), { pdf: loader });
		editors.push(editor);
		expect(editor.export.pdfAvailable).toBe(true);
		expect(loader).not.toHaveBeenCalled();
		editor.seek(400);
		const progress: number[] = [];
		const result = await editor.export.pdf({ dpi: 150, sceneIds: ['s2', 's1'], onProgress: (event) => progress.push(event.done) });
		expect(loader).toHaveBeenCalledTimes(1);
		expect(result.blob.type).toBe('application/pdf');
		expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
		expect(result.pages).toEqual([{ sceneId: 's1', atMs: 0, widthPt: 48, heightPt: 36 }]);
		expect(result.skippedFonts.map((font) => font.reason)).toEqual(['woff2']);
		expect(progress).toEqual([0]);
		const options = calls[0]![1];
		// Every scene at its poster time (s1 once its fade-in has settled), not at the playhead; the outline measurer; the document title.
		expect(options.atMs).toEqual({ s1: 300, s2: 0 });
		expect(options.dpi).toBe(150);
		expect(options.sceneIds).toEqual(['s2', 's1']);
		expect(options.measurer).toBe(outline);
		expect(options.title).toBe('Spring promo');
		expect(typeof options.rasterize).toBe('function');
		// documentOutlineMeasurer got the stage's measurer as the layout (line breaks as on the stage).
		expect(layouts[0]).toBeDefined();
		await editor.export.pdf({ atMs: 250 });
		expect(calls[1]![1].atMs).toBe(250);
		// A record overrides the scenes it names; the others keep their poster time.
		await editor.export.pdf({ atMs: { s2: 100 } });
		expect(calls[2]![1].atMs).toEqual({ s1: 300, s2: 100 });
	});

	it('does not depend on the playhead: the same page times wherever it is', async () => {
		const { module, calls } = fakeModule();
		const { editor } = await makeEditor(template(), { pdf: async () => module });
		editors.push(editor);
		for (const ms of [0, 150, 900, 1200, 1499]) {
			editor.seek(ms);
			await editor.export.pdf();
		}
		expect(calls.map((call) => call[1].atMs)).toEqual(Array.from({ length: 5 }, () => ({ s1: 300, s2: 0 })));
	});

	it('bakes in preview or explicit template values, and keeps the template with null', async () => {
		const { module, calls } = fakeModule();
		const { editor } = await makeEditor(template(), { pdf: async () => module });
		editors.push(editor);
		await editor.export.pdf({ variables: null });
		editor.setTemplatePreview({ accent: '#0000ff' });
		await editor.export.pdf();
		await editor.export.pdf({ variables: { accent: '#00ff00' } });
		expect(calls[0]![0]).toBe(editor.store.get());
		const fills = calls.map(([document]) => (document.scenes[0]!.layers[0]!.children[0] as { fill: string }).fill);
		expect(fills.slice(1)).toEqual(['#0000ff', '#00ff00']);
	});

	it('takes the poster times on the template view with variables null (a chart bound to a variable)', async () => {
		const chart = {
			id: 'chart',
			type: 'procedural',
			visible: true,
			locked: false,
			transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			opacity: 1,
			width: 200,
			height: 100,
			preset: 'bar-chart',
			seed: 7,
			params: { values: '{{ sales }}', growMs: 1200, staggerMs: 120 }
		} as const;
		const document = doc([scene('s1', 4000, [chart as unknown as Node])], { variables: { sales: { type: 'text', default: '3, 5, 4, 7, 6, 9' } } });
		const { module, calls } = fakeModule();
		const { editor } = await makeEditor(document, { pdf: async () => module });
		editors.push(editor);
		await editor.export.pdf({ variables: null });
		// Six bars drawn (the default value), not the one "{{ sales }}" item of the raw template: 1200 + 5 * 120 ms.
		expect(calls[0]![1].atMs).toEqual({ s1: 1800 });
		// The template itself is still what is exported.
		expect(calls[0]![0]).toBe(editor.store.get());
	});

	it('reports a loader failure as unsupported', async () => {
		const { editor } = await makeEditor(template(), { pdf: () => Promise.reject(new Error('chunk failed')) });
		editors.push(editor);
		await expect(editor.export.pdf()).rejects.toMatchObject({ code: 'unsupported', message: expect.stringContaining('chunk failed') });
	});

	it('is aborted by the caller signal and by destroy()', async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const module: PdfModule = {
			documentOutlineMeasurer: async () => ({ measurer: { measure: () => ({ width: 1, ascent: 1, descent: 0 }) }, families: [], skipped: [] }),
			toPDFDetailed: async (_doc, options) => {
				await gate;
				options.signal?.throwIfAborted();
				return { bytes: new Uint8Array(), pages: [], warnings: [] };
			}
		};
		const { editor } = await makeEditor(template(), { pdf: async () => module });
		editors.push(editor);
		const controller = new AbortController();
		const byCaller = editor.export.pdf({ signal: controller.signal });
		controller.abort();
		release();
		await expect(byCaller).rejects.toMatchObject({ code: 'aborted' });

		const { editor: second } = await makeEditor(template(), { pdf: async () => module });
		const pending = second.export.pdf();
		second.destroy();
		await expect(pending).rejects.toMatchObject({ code: 'aborted' });
	});
});
