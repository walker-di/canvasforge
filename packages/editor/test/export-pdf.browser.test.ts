// CF-403 in Chromium with the PixiJS renderer: editor.export.pdf with the real exporter
// (`@canvasforge/exporter-pdf`, loaded by the injected loader): one page per scene, text as outlines
// of the document's WOFF font, a filtered node drawn by the editor's node rasterizer at the dpi.
// Inter (OFL) from renderer-pixi's @fontsource/inter devDependency (the editor package does not declare it).
import interRegularUrl from '../../renderer-pixi/node_modules/@fontsource/inter/files/inter-latin-400-normal.woff?url';
import type { CFDocument, Node, TextNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, createMemoryAssetLoader, type Editor, type PdfModule } from '../src/index.js';
import { openPdf, pageDrawing } from '../../exporter-pdf/test/pdf-harness.js';
import { doc, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

function pdfDocument(): CFDocument {
	const title: TextNode = {
		id: 'title',
		type: 'text',
		visible: true,
		locked: false,
		transform: { x: 10, y: 10, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width: 300,
		autoHeight: true,
		text: 'Storyboard page',
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: 28, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
	};
	const glow = rect('glow', { width: 40, height: 20, fill: '#22d3ee', filters: [{ type: 'color', brightness: 1.2 }], transform: { x: 20, y: 80, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } }) as Node;
	// Drawn twice its size: its raster has twice the px to print at the dpi.
	const zoomed = rect('zoomed', { width: 30, height: 10, fill: '#a3e635', filters: [{ type: 'color', brightness: 1.2 }], transform: { x: 120, y: 80, scaleX: 2, scaleY: 2, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } }) as Node;
	// 400 px wide: at 1200 dpi it asks for 5000 px, above the rasterizer's 4096 px cap.
	const long = rect('long', { width: 400, height: 10, fill: '#f97316', filters: [{ type: 'color', brightness: 1.2 }] }) as Node;
	return doc([scene('s1', 1000, [title, glow, zoomed]), scene('s2', 1000, [rect('box')], { width: 200, height: 300 }), scene('s3', 1000, [long])], {
		width: 320,
		height: 180,
		title: 'Board',
		fonts: [{ family: 'Inter', weight: 400, style: 'normal', assetId: 'inter' }],
		assets: { inter: { id: 'inter', kind: 'font', src: interRegularUrl, mime: 'font/woff' } }
	});
}

describe('editor.export.pdf with the real exporter', () => {
	it('writes a page per scene with vector text and the filtered node as an image at the dpi', async () => {
		const editor = await createEditor({
			document: pdfDocument(),
			assets: createMemoryAssetLoader({ inter: interRegularUrl }),
			resolution: 1,
			scheduler: manualScheduler(),
			interactive: false,
			media: false,
			pdf: () => import('@canvasforge/exporter-pdf') as Promise<PdfModule>
		});
		editors.push(editor);
		await editor.whenIdle();
		const result = await editor.export.pdf({ dpi: 192, sceneIds: ['s1', 's2'] });
		expect(result.blob.type).toBe('application/pdf');
		expect(result.skippedFonts).toEqual([]);
		expect(result.warnings.map((warning) => [warning.nodeId, warning.reason, warning.dpi])).toEqual([
			['glow', 'rasterized', 192],
			['zoomed', 'rasterized', 192]
		]);
		expect(result.pages.map((page) => [page.sceneId, page.widthPt, page.heightPt])).toEqual([
			['s1', 240, 135],
			['s2', 150, 225]
		]);
		const open = await openPdf(new Uint8Array(await result.blob.arrayBuffer()));
		try {
			expect(open.pdf.numPages).toBe(2);
			const drawing = await pageDrawing(open.pdf, 1);
			expect(drawing.textOps).toBe(0);
			// 40 x 20 node px at 192 dpi = 2 raster px per node px; the node drawn at x2, 4.
			expect(drawing.images).toEqual([
				[80, 40],
				[120, 40]
			]);
		} finally {
			await open.close();
		}
		// Capped at <= 4096 px: the warning gives the dpi it prints at (<= 4096 / 400 px * 96 = 983, floored to whole CSS px so 327 * 12.5 = 4088 px -> 981 dpi).
		const capped = await editor.export.pdf({ dpi: 1200, sceneIds: ['s3'] });
		expect(capped.warnings.map((warning) => warning.nodeId)).toEqual(['long']);
		expect(capped.warnings[0]?.dpi).toBeGreaterThanOrEqual(980);
		expect(capped.warnings[0]?.dpi).toBeLessThan(990);
		expect(capped.warnings[0]?.message).toMatch(/below the requested 1200 dpi/);
	});
});
