// Runs the browser samples of docs/guides (CF-504) on the real editor (PixiJS on SwiftShader WebGL).
import { afterEach, expect, test } from 'vitest';
import { createEditor, createMemoryAssetLoader, type Editor, type EditorExport, type VideoExportCapability } from '@canvasforge/editor';
import { animateInEditor } from '../src/animation.ts';
import { arrange, selectNodes, styleText, toggleSnapping, undoTwice } from '../src/editing.ts';
import { createDocument } from '../src/document.ts';
import { exportTemplate } from '../src/exporting.ts';
import { addNodes, startEditor, stopEditor, videoFormat } from '../src/getting-started.ts';
import { saveAndLoad } from '../src/migrating.ts';
import { makeTemplate } from '../src/templates.ts';

let editor: Editor | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
	if (editor) stopEditor(editor);
	editor = null;
	host?.remove();
	host = null;
});

test('getting started, editing and timeline samples drive a real editor', async () => {
	host = document.createElement('div');
	host.style.cssText = 'width: 640px; height: 360px; position: relative';
	document.body.append(host);
	editor = await startEditor(host);
	expect(host.querySelector('canvas')).not.toBeNull();

	const [text, star, chart] = addNodes(editor);
	const doc = editor.getState().document;
	const ids = doc.scenes[0]!.layers[0]!.children.map((node) => node.id);
	expect(ids).toEqual(expect.arrayContaining([text!, star!, chart!]));

	const off = selectNodes(editor, [star!]);
	expect(editor.getState().selection).toEqual([star]);
	off();
	arrange(editor, [star!, chart!]);
	expect(editor.store.get().scenes[0]!.layers[0]!.children.find((node) => node.id === star)?.transform).toMatchObject({ x: 200, y: 360, rotation: 0 });
	expect(toggleSnapping(editor)).toBe(false);
	styleText(editor, text!);
	expect(editor.store.get().scenes[0]!.layers[0]!.children.find((node) => node.id === text)).toMatchObject({ base: { letterSpacing: 2 } });

	animateInEditor(editor, star!);
	const animated = editor.store.get();
	expect(animated.scenes[0]!.transitionIn).toEqual({ kind: 'iris', durationMs: 600 });
	expect(animated.scenes[0]!.camera).toBeDefined();
	expect(animated.scenes[0]!.layers[0]!.children.find((node) => node.id === star)?.opacity).toMatchObject({ keyframes: [{ atMs: 0 }, { atMs: 800, value: 0.2 }] });

	undoTwice(editor);
	expect(editor.getState().canRedo).toBe(true);
	saveAndLoad(editor);
	expect(editor.getState().canUndo).toBe(false);

	await editor.whenIdle();
	const png = await editor.export.png();
	expect(png.type).toBe('image/png');
});

test('videoFormat writes MP4 only with H.264: canVideo(mp4) is also supported with VP9, HEVC or AV1', async () => {
	const stub = (capability: Partial<VideoExportCapability>) =>
		({ export: { canVideo: async () => ({ format: 'mp4', supported: true, videoCodec: 'avc', audioCodec: 'aac', reasons: [], ...capability }) } as unknown as EditorExport });
	expect(await videoFormat(stub({}))).toBe('mp4');
	// Chromium without proprietary codecs (Linux CI): MP4 is "supported", with VP9 + Opus inside.
	expect(await videoFormat(stub({ videoCodec: 'vp9', audioCodec: 'opus' }))).toBe('webm');
	expect(await videoFormat(stub({ videoCodec: 'hevc' }))).toBe('webm');
	expect(await videoFormat(stub({ supported: false, videoCodec: null }))).toBe('webm');
});

test('template exports draw the stage preview by default, {} the defaults and null the template view', async () => {
	host = document.createElement('div');
	host.style.cssText = 'width: 320px; height: 180px; position: relative';
	document.body.append(host);
	const titleOf = (doc: { scenes: readonly { layers: readonly { children: readonly { id: string; text?: string }[] }[] }[] }) =>
		doc.scenes[0]!.layers[0]!.children.find((node) => node.id === 'title')?.text ?? '';
	editor = await createEditor({
		document: makeTemplate(createDocument()),
		assets: createMemoryAssetLoader({}),
		mount: host,
		// The exporter gets the document as it will be drawn: its title text is enough to tell the values apart.
		svgExporter: async (input) => ({ svg: titleOf(input.document), warnings: [] })
	});
	expect(await exportTemplate(editor)).toEqual({ asOnStage: 'Sale', defaults: 'Hello, CanvasForge', filled: 'Launch day', template: '{{headline}}' });
});
