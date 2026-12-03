// CF-402 in Chromium with the PixiJS renderer and the browser font loader: the editable HyperFrames
// export rasterizes a procedural node (which draws Inter) with the editor's node rasterizer, and the
// stage keeps its Inter faces in document.fonts (text measured during and after the export keeps
// Inter's metrics).
// Inter (OFL) from renderer-pixi's @fontsource/inter devDependency (the editor package does not declare it).
import interBoldUrl from '../../renderer-pixi/node_modules/@fontsource/inter/files/inter-latin-700-normal.woff2?url';
import type { CFDocument, Node, TextNode } from '@canvasforge/core';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, createMemoryAssetLoader, loadHyperFramesModule, type Editor } from '../src/index.js';
import { doc, manualScheduler, scene } from './helpers.js';

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

const interFaces = (): FontFace[] => [...document.fonts].filter((face) => face.family.replace(/["']/gu, '') === 'Inter' && face.status === 'loaded');

function textWidth(): number {
	const context = new OffscreenCanvas(8, 8).getContext('2d') as OffscreenCanvasRenderingContext2D;
	context.font = 'bold 36px Inter';
	return context.measureText('open-source engine').width;
}

function fontDocument(): CFDocument {
	const title: TextNode = {
		id: 'title',
		type: 'text',
		visible: true,
		locked: false,
		transform: { x: 10, y: 10, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width: 300,
		autoHeight: true,
		text: 'open-source engine',
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: 36, fontWeight: 700, italic: false, fill: '#ffffff', letterSpacing: 0 }
	};
	const chart = {
		id: 'chart',
		type: 'procedural',
		visible: true,
		locked: false,
		transform: { x: 10, y: 80, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width: 200,
		height: 90,
		preset: 'bar-chart',
		seed: 1,
		params: { values: '1, 3, 2', labels: 'A, B, C', growMs: 200, font: 'Inter', labelSize: 14 }
	} as Node;
	return doc([scene('s1', 200, [title, chart])], {
		width: 320,
		height: 180,
		fps: 25,
		fonts: [{ family: 'Inter', weight: 700, style: 'normal', assetId: 'inter' }],
		assets: { inter: { id: 'inter', kind: 'font', src: interBoldUrl, mime: 'font/woff2' } }
	});
}

describe('editor.export.hyperframes mode editable with real fonts', () => {
	it('keeps the stage font faces through the node rasterizer', async () => {
		const editor = await createEditor({
			document: fontDocument(),
			assets: createMemoryAssetLoader({ inter: interBoldUrl }),
			resolution: 1,
			scheduler: manualScheduler(),
			interactive: false,
			media: false,
			hyperframes: loadHyperFramesModule
		});
		editors.push(editor);
		await editor.whenIdle();
		await document.fonts.ready;
		const before = interFaces();
		expect(before.length).toBeGreaterThan(0);
		const width = textWidth();

		const blob = await editor.export.hyperframes({ mode: 'editable' });
		const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
		expect(files['index.html']).toBeDefined();
		// The chart was drawn from rasters (one per frame of its 200 ms at 25 fps).
		expect(strFromU8(files['index.html']!).match(/class="cf-media clip"/gu)).toHaveLength(5);

		// The stage's faces are still registered (the rasterizer shared them), so Inter still measures as Inter.
		expect(interFaces()).toEqual(before);
		expect(textWidth()).toBeCloseTo(width, 3);
	});
});
