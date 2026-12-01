import { findNode, type CFDocument, type HistoryEntry, type TextNode } from '@canvasforge/core';
import type { PixelData } from '@canvasforge/renderer-pixi';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { createEditor, createMemoryAssetLoader, type Editor } from '../src/index.js';
import { doc, identity, manualScheduler, rect, scene } from './helpers.js';

// CF-204 through the editor with the real PixiJS renderer: the edited node is hidden on the stage
// (its DOM box shows the text) and drawn again when editing ends; undo, scene commands and play
// end the session first.

const editors: Editor[] = [];
const mounts: HTMLElement[] = [];

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
	for (const mount of mounts.splice(0)) mount.remove();
});

function textNode(extra: Partial<TextNode> = {}): TextNode {
	return {
		id: 't',
		type: 'text',
		name: 'Title',
		visible: true,
		locked: false,
		transform: { ...identity, x: 20, y: 20 },
		opacity: 1,
		width: 120,
		autoHeight: true,
		text: 'Hi there',
		runs: [{ start: 0, end: 2, style: { fontWeight: 700 } }],
		paragraph: { align: 'left', lineHeight: 1.2 },
		// A red background behind the whole text makes "drawn or not" a pixel check.
		base: { fontFamily: 'sans-serif', fontSize: 20, fontWeight: 400, italic: false, fill: '#000000', background: '#ff0000', letterSpacing: 0 },
		...extra
	};
}

function stageDocument(): CFDocument {
	return doc([scene('s1', 1000, [textNode(), rect('r', { transform: { ...identity, x: 160, y: 60 } })]), scene('s2', 1000, [])], {
		width: 200,
		height: 100,
		background: '#ffffff'
	});
}

async function setup() {
	const mount = document.createElement('div');
	mount.style.cssText = 'width:400px;height:200px;display:flex;';
	document.body.appendChild(mount);
	mounts.push(mount);
	const editor = await createEditor({
		document: stageDocument(),
		mount,
		assets: createMemoryAssetLoader({}),
		fonts: { ensure: async () => {} },
		resolution: 1,
		scheduler: manualScheduler()
	});
	editors.push(editor);
	const commits: HistoryEntry[] = [];
	editor.on('commit', (_doc, entry) => commits.push(entry));
	await editor.whenIdle();
	return { editor, mount, commits };
}

function pixelAt(pixels: PixelData, x: number, y: number): number[] {
	const i = (y * pixels.width + x) * 4;
	return [...pixels.pixels.slice(i, i + 4)];
}

async function textPixel(editor: Editor): Promise<number[]> {
	await editor.whenIdle();
	await editor.renderer.whenReady();
	// Inside the first line's background, left of any glyph ink.
	return pixelAt(await editor.renderer.readPixels(), 21, 22);
}

const nodeText = (editor: Editor): string => (findNode(editor.store.get(), 't')!.node as TextNode).text;

describe('editor inline text editing (CF-204)', () => {
	it('hides the node in the renderer while editing and draws it again after; state carries textEditing and textStyle', async () => {
		const { editor, commits } = await setup();
		expect(await textPixel(editor)).toEqual([255, 0, 0, 255]);
		editor.interaction!.setSelection(['t']);
		expect(editor.getState().textStyle).toMatchObject({ bold: 'mixed', background: '#ff0000' });
		expect(editor.beginTextEdit()).toBe(true);
		expect(editor.getState().textEditing).toBe('t');
		expect(editor.renderer.hiddenNodes()).toEqual(['t']);
		// The node is gone from the canvas; the document is unchanged.
		expect(await textPixel(editor)).toEqual([255, 255, 255, 255]);
		expect(nodeText(editor)).toBe('Hi there');
		const box = editor.overlay!.querySelector<HTMLElement>('[data-cf-text-editor]')!;
		expect(box).not.toBeNull();
		// The box sits over the node: node (20, 20) at display scale 2 in the overlay.
		const overlay = editor.overlay!.getBoundingClientRect();
		const rect = box.getBoundingClientRect();
		expect(rect.left - overlay.left).toBeCloseTo(40, 0);
		expect(rect.top - overlay.top).toBeCloseTo(40, 0);
		expect(rect.width).toBeCloseTo(240, 0);
		await userEvent.keyboard('{End}!');
		expect(editor.endTextEdit()).toBe(true);
		expect(editor.getState().textEditing).toBeNull();
		expect(editor.renderer.hiddenNodes()).toEqual([]);
		expect(await textPixel(editor)).toEqual([255, 0, 0, 255]);
		expect(nodeText(editor)).toBe('Hi there!');
		expect(commits.map((entry) => entry.label)).toEqual(['text']);
		expect(editor.getState().canUndo).toBe(true);
	});

	it('undo while editing commits the session first, then undoes it; redo brings it back', async () => {
		const { editor } = await setup();
		editor.beginTextEdit('t');
		await userEvent.keyboard('New');
		expect(editor.undo()).toBe(true);
		expect(editor.getState().textEditing).toBeNull();
		expect(editor.renderer.hiddenNodes()).toEqual([]);
		expect(nodeText(editor)).toBe('Hi there');
		expect(editor.redo()).toBe(true);
		expect(nodeText(editor)).toBe('New');
	});

	it('scene commands, scene changes and play end editing (committing) and never leave the node hidden', async () => {
		const { editor } = await setup();
		editor.beginTextEdit('t');
		await userEvent.keyboard('A');
		editor.commands.addScene();
		expect(editor.getState().textEditing).toBeNull();
		expect(editor.renderer.hiddenNodes()).toEqual([]);
		expect(nodeText(editor)).toBe('A');

		editor.selectScene('s1');
		editor.beginTextEdit('t');
		await userEvent.keyboard('B');
		editor.nextScene();
		expect(editor.getState().textEditing).toBeNull();
		expect(editor.renderer.hiddenNodes()).toEqual([]);
		expect(nodeText(editor)).toBe('B');

		editor.selectScene('s1');
		editor.beginTextEdit('t');
		await userEvent.keyboard('C');
		editor.play();
		expect(editor.getState().textEditing).toBeNull();
		expect(editor.renderer.hiddenNodes()).toEqual([]);
		expect(nodeText(editor)).toBe('C');
		editor.pause();
		// While playing nothing can start editing.
		editor.play();
		expect(editor.beginTextEdit('t')).toBe(false);
	});

	it('exports draw the node being edited; the stage keeps it hidden', async () => {
		const { editor } = await setup();
		editor.beginTextEdit('t');
		const calls: string[][] = [];
		const original = editor.renderer.setHiddenNodes.bind(editor.renderer);
		editor.renderer.setHiddenNodes = (ids) => {
			calls.push([...ids]);
			original(ids);
		};
		await editor.export.png();
		expect(calls).toEqual([[], ['t']]);
		expect(editor.renderer.hiddenNodes()).toEqual(['t']);
		expect(editor.getState().textEditing).toBe('t');
		// PNG encoding is slow on a loaded machine.
	}, 60_000);

	it('editing that ends or starts while an export waits: the stage ends with the current hidden set and the export draws the node', async () => {
		const { editor } = await setup();
		const original = editor.renderer.renderScene.bind(editor.renderer);
		let during: (() => void) | null = null;
		let hiddenWhileExporting: string[] | null = null;
		editor.renderer.renderScene = async (sceneId, localMs, opts) => {
			if (opts?.hideGuides && during) {
				const act = during;
				during = null;
				// The export is now awaiting (fonts, textures): editing changes meanwhile.
				await Promise.resolve();
				act();
				hiddenWhileExporting = editor.renderer.hiddenNodes();
			}
			return original(sceneId, localMs, opts);
		};
		// (a) The session ends mid-export: the node is shown again on the stage afterwards.
		editor.beginTextEdit('t');
		await editor.whenIdle();
		during = () => editor.endTextEdit();
		await editor.export.png();
		await editor.whenIdle();
		expect(editor.getState().textEditing).toBeNull();
		expect(hiddenWhileExporting).toEqual([]);
		expect(editor.renderer.hiddenNodes()).toEqual([]);
		expect(await textPixel(editor)).toEqual([255, 0, 0, 255]);
		// (b) A session starts mid-export: the export still draws the node, the stage hides it after.
		hiddenWhileExporting = null;
		during = () => editor.beginTextEdit('t');
		await editor.export.png();
		await editor.whenIdle();
		expect(hiddenWhileExporting).toEqual([]);
		expect(editor.getState().textEditing).toBe('t');
		expect(editor.renderer.hiddenNodes()).toEqual(['t']);
	}, 60_000);

	it('setTextStyle and toggleTextStyle: whole node when selected, the text selection while editing; destroy cleans up', async () => {
		const { editor, commits, mount } = await setup();
		editor.interaction!.setSelection(['t']);
		expect(editor.toggleTextStyle('italic')).toBe(true);
		expect((findNode(editor.store.get(), 't')!.node as TextNode).base.italic).toBe(true);
		expect(editor.setTextStyle({ fill: '#0000ff' })).toBe(true);
		expect(commits.map((entry) => entry.label)).toEqual(['text-style', 'text-style']);
		editor.beginTextEdit('t');
		expect(editor.setTextStyle({ fontSize: 30 })).toBe(true);
		expect(editor.getState().textStyle!.fontSize).toBe(30);
		editor.endTextEdit();
		expect((findNode(editor.store.get(), 't')!.node as TextNode).runs).toEqual([
			{ start: 0, end: 2, style: { fontWeight: 700, fontSize: 30 } },
			{ start: 2, end: 8, style: { fontSize: 30 } }
		]);
		editor.beginTextEdit('t');
		editor.destroy();
		expect(mount.querySelector('[data-cf-text-editor]')).toBeNull();
	});
});
