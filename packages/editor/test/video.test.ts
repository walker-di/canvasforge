// CF-303: pure parts of the editor's video support (node factory, inspector fields, insertVideo
// checks that run before any decoding, the lazy media module).
import { MIXED, nodeIssues, type CFDocument, type VideoNode } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VIDEO_BYTES, MAX_VIDEO_DURATION_MS, VIDEO_MIME_TYPES, createVideoElement } from '../src/elements.js';
import { NUMBER_FIELDS, numberField, numberFieldEdits, valueField, valueFieldEdits } from '../src/inspector.js';
import { createMemoryAssetLoader } from '../src/assets.js';
import { SessionVideos, documentHasVideo } from '../src/media.js';
import { withDataUrlAssets } from '../src/svg.js';
import { doc, identity, makeEditor, scene, type Harness } from './helpers.js';

function video(id: string, extra: Partial<VideoNode> = {}): VideoNode {
	return { id, type: 'video', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'v', width: 64, height: 36, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: true, ...extra };
}

function withVideos(...nodes: VideoNode[]): CFDocument {
	return doc([scene('s', 1000, nodes)], { assets: { v: { id: 'v', kind: 'video', src: 'asset:v', mime: 'video/webm', durationMs: 2000 } } });
}

const harnesses: Harness[] = [];
afterEach(() => {
	for (const harness of harnesses.splice(0)) harness.editor.destroy();
});

describe('createVideoElement', () => {
	it('fits the video like an image and starts with the whole media, muted', () => {
		const node = createVideoElement('n', 'v', { width: 1920, height: 1080 }, { maxWidth: 800, maxHeight: 800 }, { x: 500, y: 400 }, 'clip');
		expect(node).toEqual({
			id: 'n',
			name: 'clip',
			type: 'video',
			visible: true,
			locked: false,
			transform: { ...identity, x: 100, y: 175 },
			opacity: 1,
			assetId: 'v',
			width: 800,
			height: 450,
			trimInMs: 0,
			playbackRate: 1,
			loop: false,
			volume: 1,
			muted: true
		});
		expect(nodeIssues(node)).toEqual([]);
		expect(VIDEO_MIME_TYPES).toEqual(['video/webm', 'video/mp4']);
		expect([MAX_VIDEO_BYTES, MAX_VIDEO_DURATION_MS]).toEqual([200 * 1024 * 1024, 300_000]);
	});
});

describe('inspector video fields', () => {
	it('reads trims, rate, loop and muted, with MIXED across nodes', () => {
		const document = withVideos(video('a', { trimInMs: 500, trimOutMs: 1500, playbackRate: 2 }), video('b', { trimInMs: 500, loop: true }));
		const nodes = document.scenes[0]?.layers[0]?.children ?? [];
		expect(numberField(document, nodes, 'trimInMs', 0)?.value).toBe(500);
		expect(numberField(document, nodes.slice(1), 'trimOutMs', 0)?.value).toBe(0);
		expect(numberField(document, nodes, 'playbackRate', 0)?.value).toBe(MIXED);
		expect(valueField(document, nodes, 'loop')?.value).toBe(MIXED);
		expect(valueField(document, nodes, 'muted')?.value).toBe(true);
		expect(NUMBER_FIELDS.playbackRate).toMatchObject({ min: 0.1, max: 10 });
	});

	it('makes clamped edits; trim out 0 means to the end', () => {
		const document = withVideos(video('a', { trimOutMs: 1500 }));
		expect(numberFieldEdits(document, ['a'], 'playbackRate', 50, 0)).toEqual([{ id: 'a', patch: { playbackRate: 10 } }]);
		expect(numberFieldEdits(document, ['a'], 'trimInMs', 250.4, 0)).toEqual([{ id: 'a', patch: { trimInMs: 250 } }]);
		expect(numberFieldEdits(document, ['a'], 'trimOutMs', 0, 0)).toEqual([{ id: 'a', patch: { trimOutMs: undefined } }]);
		expect(valueFieldEdits(document, ['a'], 'loop', true)).toEqual([{ id: 'a', patch: { loop: true } }]);
		expect(valueFieldEdits(document, ['a'], 'muted', true)).toEqual([]);
	});

	it('each edit is one undo step', async () => {
		const harness = await makeEditor(withVideos(video('a')));
		harnesses.push(harness);
		const { editor } = harness;
		editor.commands.setNodesProps(numberFieldEdits(editor.store.get(), ['a'], 'playbackRate', 1.5, 0));
		editor.commands.setNodesProps(valueFieldEdits(editor.store.get(), ['a'], 'loop', true));
		expect(editor.store.get().scenes[0]?.layers[0]?.children[0]).toMatchObject({ playbackRate: 1.5, loop: true });
		editor.undo();
		expect(editor.store.get().scenes[0]?.layers[0]?.children[0]).toMatchObject({ playbackRate: 1.5, loop: false });
		editor.undo();
		expect(editor.store.get().scenes[0]?.layers[0]?.children[0]).toMatchObject({ playbackRate: 1, loop: false });
	});
});

describe('editor media loading', () => {
	it('loads the media module only for documents with video, and attaches its pipeline to the renderer', async () => {
		expect(documentHasVideo(doc([scene('s', 1000)]))).toBe(false);
		expect(documentHasVideo(withVideos())).toBe(true);
		const destroy = vi.fn();
		const pipeline = { mode: 'exact', setMode: vi.fn(), destroy };
		const createMediaPipeline = vi.fn(() => pipeline);
		const media = vi.fn(async () => ({ createMediaPipeline, probeVideo: vi.fn() }) as never);
		const plain = await makeEditor(doc([scene('s', 1000)]), { media });
		harnesses.push(plain);
		await plain.editor.whenIdle();
		expect(media).not.toHaveBeenCalled();
		const harness = await makeEditor(withVideos(video('a')), { media });
		harnesses.push(harness);
		await vi.waitFor(() => expect(harness.editor.media).toBe(pipeline));
		expect(media).toHaveBeenCalledTimes(1);
		expect(createMediaPipeline).toHaveBeenCalledWith(expect.objectContaining({ renderer: harness.fake, mode: 'exact' }));
		harness.editor.destroy();
		expect(destroy).toHaveBeenCalledTimes(1);
	});

	it('rejects a non-video file and an oversized one before loading anything', async () => {
		const media = vi.fn();
		const harness = await makeEditor(doc([scene('s', 1000)]), { media });
		harnesses.push(harness);
		await expect(harness.editor.insertVideo(new Blob(['x'], { type: 'image/png' }))).rejects.toMatchObject({ code: 'unsupported' });
		await expect(harness.editor.insertVideo(new Blob(['xx'], { type: 'video/mp4' }), { maxBytes: 1 })).rejects.toMatchObject({ code: 'too_large' });
		expect(media).not.toHaveBeenCalled();
		expect(harness.editor.videoLimits).toEqual({ maxBytes: MAX_VIDEO_BYTES, maxDurationMs: MAX_VIDEO_DURATION_MS });
	});
});

describe('video bytes are never copied into memory by the editor loaders', () => {
	it('serves an inserted file, a Blob table entry and loader bytes to loadBlob as is', async () => {
		const file = new File([new Uint8Array(16)], 'clip.webm', { type: 'video/webm' });
		const stored = new Blob([new Uint8Array(8)], { type: 'video/webm' });
		const host = createMemoryAssetLoader({ stored });
		const session = new SessionVideos();
		try {
			const loader = session.wrap(withDataUrlAssets(host));
			const src = session.add(file);
			const asset = (id: string, at: string) => ({ id, kind: 'video' as const, src: at, mime: 'video/webm' });
			expect(await loader.loadBlob?.(asset('inserted', src))).toBe(file);
			expect(await loader.loadBlob?.(asset('stored', 'asset:stored'))).toBe(stored);
			// Loaders without loadBlob still work through loadBytes.
			const bytesOnly = session.wrap({ loadBytes: async () => new Uint8Array([1, 2, 3]) });
			expect(new Uint8Array(await (await bytesOnly.loadBlob!(asset('other', 'asset:other'))).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
		} finally {
			session.destroy();
		}
	});

	it('insertVideo revokes its object URL when insertion fails before committing', async () => {
		const created: string[] = [];
		const revoked: string[] = [];
		const origCreate = URL.createObjectURL;
		const origRevoke = URL.revokeObjectURL;
		vi.stubGlobal('URL', {
			...URL,
			createObjectURL: vi.fn((blob: Blob) => {
				const url = origCreate ? origCreate(blob) : `blob:mock-${created.length}`;
				created.push(url);
				return url;
			}),
			revokeObjectURL: vi.fn((url: string) => {
				revoked.push(url);
				origRevoke?.(url);
			})
		});
		try {
			const media = vi.fn(async () => ({
				createMediaPipeline: vi.fn(() => ({ mode: 'exact', setMode: vi.fn(), destroy: vi.fn() })),
				probeVideo: vi.fn(async () => ({ canDecode: true, width: 320, height: 180, durationMs: 1000, hasAudio: false }))
			}) as never);
			const harness = await makeEditor(doc([scene('s', 1000)]), { media });
			harnesses.push(harness);
			await expect(harness.editor.insertVideo(new Blob([new Uint8Array(8)], { type: 'video/mp4' }), { layerId: 'missing' })).rejects.toMatchObject({ code: 'not_found' });
			expect(created.length).toBe(1);
			expect(revoked).toEqual(created);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
