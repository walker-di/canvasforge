// CF-209: colour variables, image variables and template preview values in the Pixi renderer.
import { applyTemplateVariables, bindColorVariable, createStore, resolveTemplate, setNodeProps, updateVariable, type CFDocument, type CFPatch, type ImageNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, countInk, doc, expectPixel, identity, makeRenderer, memoryAssets, pngBytes, rect, scene, text } from './helpers.js';

afterEach(cleanup);

function solid(rgba: [number, number, number, number]): Promise<Uint8Array> {
	return pngBytes(2, 2, [...rgba, ...rgba, ...rgba, ...rgba]);
}

function image(id: string, assetId: ImageNode['assetId'], x: number): ImageNode {
	return { id, type: 'image', visible: true, locked: false, transform: { ...identity, x }, opacity: 1, assetId, width: 16, height: 16, fit: 'fill' };
}

function fixture(): CFDocument {
	return doc(
		[
			scene('s1', [
				// The literal is stale on purpose: the binding wins.
				rect('box', { width: 16, height: 16, fill: '#ff0000', colorVars: { fill: 'accent' } }),
				image('pic', { var: 'photo' }, 24),
				text('label', '{{who}}', { transform: { ...identity, y: 32 }, width: 64 })
			])
		],
		{
			assets: {
				red: { id: 'red', kind: 'image', src: 'asset:red.png', mime: 'image/png' },
				blue: { id: 'blue', kind: 'image', src: 'asset:blue.png', mime: 'image/png' }
			},
			variables: {
				accent: { type: 'color', default: '#00ff00' },
				photo: { type: 'image', default: 'red' },
				who: { type: 'text', default: 'Guest' }
			}
		}
	);
}

async function renderer() {
	return makeRenderer({ assets: memoryAssets({ red: await solid([255, 0, 0, 255]), blue: await solid([0, 0, 255, 255]) }) });
}

const BLACK: [number, number, number, number] = [0, 0, 0, 255];

describe('template variables (CF-209)', () => {
	it('draws colour and image variables with their defaults and text as written', async () => {
		const r = await renderer();
		r.setDocument(fixture());
		await r.renderAt(0);
		const frame = await r.readPixels();
		expectPixel(frame, 8, 8, [0, 255, 0, 255]);
		expectPixel(frame, 32, 8, [255, 0, 0, 255]);
		expect(countInk(frame, 0, 32, 64, 64, BLACK)).toBeGreaterThan(20);
		expect(r.templateValues()).toBeNull();
	});

	it('preview values swap colours, images and text, and null returns to the template view', async () => {
		const r = await renderer();
		r.setDocument(fixture());
		await r.renderAt(0);
		const template = await r.readPixels();
		r.setTemplateValues({ accent: '#0000ff', photo: 'blue', who: '' });
		await r.renderAt(0);
		const preview = await r.readPixels();
		expectPixel(preview, 8, 8, [0, 0, 255, 255]);
		expectPixel(preview, 32, 8, [0, 0, 255, 255]);
		expect(countInk(preview, 0, 32, 64, 64, BLACK)).toBe(0);
		// Values that do not fit fall back to the defaults.
		r.setTemplateValues({ accent: 'blue', photo: 'missing' });
		await r.renderAt(0);
		const lenient = await r.readPixels();
		expectPixel(lenient, 8, 8, [0, 255, 0, 255]);
		expectPixel(lenient, 32, 8, [255, 0, 0, 255]);
		r.setTemplateValues(null);
		await r.renderAt(0);
		expect((await r.readPixels()).pixels).toEqual(template.pixels);
	});

	const edits: [string, (store: ReturnType<typeof createStore>) => void][] = [
		['colour default', (store) => updateVariable(store, 'accent', { default: '#ffffff' })],
		['image default', (store) => updateVariable(store, 'photo', { default: 'blue' })],
		['bind a colour slot', (store) => bindColorVariable(store, 'box', 'fill', null)],
		['text edit', (store) => setNodeProps(store, 'label', { text: 'Hi {{who}}' })]
	];
	for (const values of [null, { who: 'Ann', accent: '#ff00ff' }] as const) {
		for (const [label, edit] of edits) {
			it(`patch sync equals full sync after: ${label} (${values ? 'preview' : 'template view'})`, async () => {
				const store = createStore(fixture());
				const incremental = await renderer();
				incremental.setTemplateValues(values);
				incremental.setDocument(store.get());
				await incremental.renderAt(0);
				const patches: CFPatch[] = [];
				store.subscribe((_doc, batch) => patches.push(...batch));
				edit(store);
				incremental.applyPatches(store.get(), patches);
				await incremental.renderAt(0);
				const patched = await incremental.readPixels();
				const fresh = await renderer();
				fresh.setTemplateValues(values);
				fresh.setDocument(store.get());
				await fresh.renderAt(0);
				expect(patched.pixels).toEqual((await fresh.readPixels()).pixels);
			});
		}
	}

	it('a document with values already applied draws those colours, not the defaults', async () => {
		// The render-server path (applyTemplateVariables, then draw) and the editor's SVG fallback
		// rasterizer (preview resolved, then drawn by a renderer without values).
		for (const applied of [applyTemplateVariables(fixture(), { accent: '#0000ff' }), resolveTemplate(fixture(), { accent: '#0000ff' })]) {
			const r = await renderer();
			r.setDocument(applied);
			await r.renderAt(0);
			expectPixel(await r.readPixels(), 8, 8, [0, 0, 255, 255]);
		}
	});

	it('changing a colour default re-renders through patches', async () => {
		const store = createStore(fixture());
		const r = await renderer();
		r.setDocument(store.get());
		store.subscribe((next, patches) => r.applyPatches(next, patches));
		await r.renderAt(0);
		updateVariable(store, 'accent', { default: '#0000ff' });
		await r.renderAt(0);
		expectPixel(await r.readPixels(), 8, 8, [0, 0, 255, 255]);
	});
});
