import { findNode, type CFDocument, type TextNode } from '@canvasforge/core';
import type { PixelData } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { createEditor, createMemoryAssetLoader, type Editor } from '../src/index.js';
import { doc, identity, manualScheduler, rect, scene } from './helpers.js';

// CF-209 with the real PixiJS renderer: the stage draws preview values, text editing keeps working
// on the document (the edited text shows its raw placeholders) and placeholders insert at the caret.

const editors: Editor[] = [];
const mounts: HTMLElement[] = [];

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
	for (const mount of mounts.splice(0)) mount.remove();
});

function textNode(value: string): TextNode {
	return {
		id: 't',
		type: 'text',
		visible: true,
		locked: false,
		transform: { ...identity, x: 20, y: 20 },
		opacity: 1,
		width: 160,
		autoHeight: true,
		text: value,
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'sans-serif', fontSize: 20, fontWeight: 400, italic: false, fill: '#000000', letterSpacing: 0 }
	};
}

function template(): CFDocument {
	return doc([scene('s1', 1000, [textNode('{{who}}'), rect('box', { transform: { ...identity, x: 160, y: 60 }, colorVars: { fill: 'accent' } })])], {
		width: 200,
		height: 100,
		background: '#ffffff',
		variables: { who: { type: 'text', default: 'Guest' }, accent: { type: 'color', default: '#ff0000' } }
	});
}

async function setup() {
	const mount = document.createElement('div');
	mount.style.cssText = 'width:400px;height:200px;display:flex;';
	document.body.appendChild(mount);
	mounts.push(mount);
	const editor = await createEditor({
		document: template(),
		mount,
		assets: createMemoryAssetLoader({}),
		fonts: { ensure: async () => {} },
		resolution: 1,
		scheduler: manualScheduler()
	});
	editors.push(editor);
	await editor.whenIdle();
	return editor;
}

async function frame(editor: Editor): Promise<PixelData> {
	await editor.whenIdle();
	await editor.renderer.whenReady();
	return editor.renderer.readPixels();
}

function pixelAt(pixels: PixelData, x: number, y: number): number[] {
	const i = (y * pixels.width + x) * 4;
	return [...pixels.pixels.slice(i, i + 4)];
}

/** Dark pixels in the text's area (the box draws elsewhere). */
function textInk(pixels: PixelData): number {
	let count = 0;
	for (let y = 20; y < 50; y++) for (let x = 20; x < 150; x++) if ((pixelAt(pixels, x, y)[0] as number) < 128) count++;
	return count;
}

const nodeText = (editor: Editor): string => (findNode(editor.store.get(), 't')!.node as TextNode).text;

describe('editor template preview (CF-209)', () => {
	it('draws preview values on the stage and the template again after', async () => {
		const editor = await setup();
		const raw = await frame(editor);
		expect(pixelAt(raw, 170, 70)).toEqual([255, 0, 0, 255]);
		editor.setTemplatePreview({ accent: '#0000ff', who: '' });
		const preview = await frame(editor);
		expect(pixelAt(preview, 170, 70)).toEqual([0, 0, 255, 255]);
		expect(textInk(raw)).toBeGreaterThan(20);
		expect(textInk(preview)).toBe(0);
		editor.setTemplatePreview(null);
		expect((await frame(editor)).pixels).toEqual(raw.pixels);
	});

	it('text editing works with the preview on: the box shows raw placeholders and a placeholder inserts at the caret', async () => {
		const editor = await setup();
		editor.setTemplatePreview({ who: 'Ann' });
		editor.interaction!.setSelection(['t']);
		expect(editor.beginTextEdit()).toBe(true);
		const box = editor.overlay!.querySelector<HTMLElement>('[data-cf-text-editor]')!;
		expect(box.textContent).toBe('{{who}}');
		await userEvent.keyboard('{End} and ');
		expect(editor.insertTemplatePlaceholder('extra')).toBe(true);
		expect(editor.insertTemplatePlaceholder('bad name')).toBe(false);
		expect(document.activeElement).toBe(box);
		await userEvent.keyboard('!');
		expect(editor.endTextEdit()).toBe(true);
		expect(nodeText(editor)).toBe('{{who}} and {{extra}}!');
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['text']);
		// Still previewing; the document holds the template.
		expect(editor.getState().templatePreview).toEqual({ who: 'Ann' });
		expect(editor.export.json()).toContain('{{who}} and {{extra}}!');
	});
});
