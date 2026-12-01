// CF-304: audio in the editor with the real media module: insertAudio (one undo step, limits, error
// codes, as a node or a track), lazy loading, and the Web Audio player following play and pause.
import { resolveAudioSchedule } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal, wavBytes } from '../../video/test/audio-media.js';
import { createEditor, createMemoryAssetLoader, loadMediaModule, type Editor, type EditorOptions } from '../src/index.js';
import { doc, manualScheduler, rect, scene } from './helpers.js';

const editors: Editor[] = [];

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

async function make(options: Partial<EditorOptions> = {}): Promise<Editor> {
	const editor = await createEditor({
		document: doc([scene('s', 3000, [])]),
		assets: createMemoryAssetLoader({}),
		fonts: { ensure: async () => {} },
		resolution: 1,
		scheduler: manualScheduler(),
		interactive: false,
		...options
	});
	editors.push(editor);
	return editor;
}

function wavFile(seconds = 1, name = 'tone.wav', type = 'audio/wav'): File {
	return new File([wavBytes([signal(seconds, 8000, (t) => 0.3 * Math.sin(2 * Math.PI * 220 * t))], 8000) as Uint8Array<ArrayBuffer>], name, { type });
}

describe('editor audio (CF-304)', () => {
	it('does not load the media module for a document without audio or video', async () => {
		const media = vi.fn(loadMediaModule);
		const editor = await make({ document: doc([scene('s', 1000, [rect('r')])]), media });
		editor.play();
		await editor.whenIdle();
		editor.pause();
		expect(media).not.toHaveBeenCalled();
		expect(editor.audio.player).toBeNull();
	});

	it('inserts an audio file as one undo step: an asset and a node that sounds in its scene', async () => {
		const media = vi.fn(loadMediaModule);
		const editor = await make({ media });
		const { nodeId, assetId, trackId } = await editor.insertAudio(wavFile());
		expect(media).toHaveBeenCalledTimes(1);
		expect(trackId).toBeNull();
		const document = editor.store.get();
		expect(document.assets[assetId]).toMatchObject({ kind: 'audio', mime: 'audio/wav', durationMs: 1000 });
		expect(document.assets[assetId]?.src).toMatch(/^blob:/u);
		expect(assetId).toMatch(/^aud-[0-9a-f]{16}$/u);
		const node = document.scenes[0]?.layers[0]?.children.find((child) => child.id === nodeId);
		expect(node).toMatchObject({ type: 'audio', name: 'tone', trimInMs: 0, volume: 1 });
		expect(resolveAudioSchedule(document).map((event) => [event.id, event.startMs, event.endMs])).toEqual([[nodeId, 0, 1000]]);
		expect(editor.store.history().at(-1)?.label).toBe('add-audio');
		expect(editor.audio.player).not.toBeNull();
		expect(editor.undo()).toBe(true);
		expect(editor.store.get().assets[assetId]).toBeUndefined();
		expect(editor.store.get().scenes[0]?.layers[0]?.children).toEqual([]);
		expect(editor.redo()).toBe(true);
		expect(editor.store.get().assets[assetId]).toBeDefined();
	});

	it('inserts an audio file as a document track cut at the document end', async () => {
		const editor = await make();
		const { trackId, nodeId, assetId } = await editor.insertAudio(wavFile(4, 'bed.wav'), { as: 'track', startMs: 500 });
		expect(nodeId).toBeNull();
		expect(editor.store.get().audioTracks).toEqual([{ id: trackId, name: 'bed', clips: [{ assetId, startMs: 500, trimInMs: 0, durationMs: 2500, volume: 1 }] }]);
		expect(editor.undo()).toBe(true);
		expect(editor.store.get().audioTracks).toEqual([]);
		expect(editor.store.get().assets[assetId]).toBeUndefined();
	});

	it('rejects files over the limits, other types, damaged files and audio when media is off', async () => {
		const editor = await make();
		await expect(editor.insertAudio(new File(['x'], 'a.mid', { type: 'audio/midi' }))).rejects.toMatchObject({ code: 'unsupported' });
		await expect(editor.insertAudio(wavFile(), { maxBytes: 100 })).rejects.toMatchObject({ code: 'too_large' });
		await expect(editor.insertAudio(wavFile(), { maxDurationMs: 500 })).rejects.toMatchObject({ code: 'too_long' });
		await expect(editor.insertAudio(new File([new Uint8Array(256).fill(3)], 'junk.wav', { type: 'audio/wav' }))).rejects.toMatchObject({ code: 'unsupported' });
		const limited = await make({ audioLimits: { maxDurationMs: 100 } });
		await expect(limited.insertAudio(wavFile())).rejects.toMatchObject({ code: 'too_long' });
		const off = await make({ media: false });
		await expect(off.insertAudio(wavFile())).rejects.toMatchObject({ code: 'unsupported' });
		expect(editor.store.get().assets).toEqual({});
	});

	it('plays through a Web Audio context on play and stops on pause', async () => {
		const editor = await make();
		await editor.insertAudio(wavFile(2));
		const player = editor.audio.player;
		expect(player?.context).toBeNull();
		editor.play();
		// The context is created by the play call (a user gesture in a real page).
		expect(player?.context).not.toBeNull();
		expect(player?.stats().events).toBe(1);
		editor.pause();
		expect(player?.stats().activeSources).toBe(0);
		const context = player?.context;
		editor.destroy();
		await vi.waitFor(() => expect(context?.state).toBe('closed'));
	});
});
