// CF-305: editor.export.video with the real renderer and @canvasforge/video: a WebM of the whole
// document, decoded with mediabunny; an edit made during the export does not reach the file.
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { colorDistance, testCodec, type Rgb } from '../../video/test/media.js';
import { createEditor, createMemoryAssetLoader, type Editor } from '../src/index.js';
import { doc, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];

beforeAll(async () => {
	expect(await testCodec(), 'VP9 or VP8 encode + decode in this browser').not.toBeNull();
});

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

/** Centre colour of every decoded frame. */
async function frameCentres(blob: Blob): Promise<Rgb[]> {
	const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error('no video track');
		const canvas = new OffscreenCanvas(track.displayWidth, track.displayHeight);
		const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
		const out: Rgb[] = [];
		for await (const sample of new VideoSampleSink(track).samples()) {
			sample.draw(context, 0, 0);
			sample.close();
			const data = context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
			out.push([data[0] as number, data[1] as number, data[2] as number]);
		}
		return out;
	} finally {
		input.dispose();
	}
}

describe('editor.export.video (CF-305, browser)', () => {
	it('exports the document as it was when the export started, while the stage keeps editing', async () => {
		const document = doc([scene('a', 500, [rect('r', { width: 96, height: 64, fill: '#d02020' })]), scene('b', 500, [rect('r2', { width: 96, height: 64, fill: '#2040d0' })])], {
			width: 96,
			height: 64,
			fps: 25
		});
		const editor = await createEditor({ document, assets: createMemoryAssetLoader({}), fonts: { ensure: async () => {} }, resolution: 1, scheduler: manualScheduler(), interactive: false });
		editors.push(editor);
		const capability = await editor.export.canVideo('webm');
		expect(capability.supported, capability.reasons.join('; ')).toBe(true);
		let edited = false;
		const blob = await editor.export.video({
			format: 'webm',
			fps: 10,
			onProgress: (progress) => {
				if (!edited && progress.stage === 'video' && progress.framesDone === 2) {
					edited = true;
					editor.store.transact('recolour', (draft) => {
						const node = draft.scenes[1]?.layers[0]?.children[0];
						if (node?.type === 'shape') node.fill = '#20d040';
					});
				}
			}
		});
		expect(edited).toBe(true);
		expect(blob?.type).toMatch(/^video\/webm/u);
		const centres = await frameCentres(blob as Blob);
		expect(centres).toHaveLength(10);
		centres.forEach((rgb, k) => {
			const expected: Rgb = k < 5 ? [0xd0, 0x20, 0x20] : [0x20, 0x40, 0xd0];
			expect(colorDistance(rgb, expected), `frame ${k}: ${rgb.join(',')}`).toBeLessThanOrEqual(16);
		});
		// The edit itself landed in the editor, and playback works again.
		expect(editor.store.get().scenes[1]?.layers[0]?.children[0]).toMatchObject({ fill: '#20d040' });
		expect(editor.getState().exportingVideo).toBe(false);
		editor.play();
		expect(editor.getState().playing).toBe(true);
	});
});
