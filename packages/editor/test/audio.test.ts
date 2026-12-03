// CF-304: pure parts of the editor's audio support (node factory, accepted files, inspector fields,
// lazy loading of the media module for audio documents, the audio player hooked to the clock, audio
// track commands).
import { MIXED, nodeIssues, type AudioNode, type CFDocument, type VideoNode } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_ACCEPT, MAX_AUDIO_BYTES, MAX_AUDIO_DURATION_MS, createAudioElement, createVideoElement, isAcceptedAudioFile } from '../src/elements.js';
import { NUMBER_FIELDS, numberField, numberFieldEdits } from '../src/inspector.js';
import { documentHasAudio, documentHasMedia } from '../src/media.js';
import { doc, identity, makeEditor, scene, type Harness } from './helpers.js';

function audio(id: string, extra: Partial<AudioNode> = {}): AudioNode {
	return { id, type: 'audio', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'a', trimInMs: 0, volume: 1, ...extra };
}

function video(id: string, extra: Partial<VideoNode> = {}): VideoNode {
	return { id, type: 'video', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'v', width: 64, height: 36, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: false, ...extra };
}

function withAudio(...nodes: (AudioNode | VideoNode)[]): CFDocument {
	return doc([scene('s', 4000, nodes)], {
		assets: {
			a: { id: 'a', kind: 'audio', src: 'asset:a', mime: 'audio/ogg', durationMs: 10_000 },
			v: { id: 'v', kind: 'video', src: 'asset:v', mime: 'video/webm', durationMs: 2000, hasAudio: true }
		}
	});
}

const harnesses: Harness[] = [];
afterEach(() => {
	for (const harness of harnesses.splice(0)) harness.editor.destroy();
});

describe('audio elements (CF-304)', () => {
	it('creates an audio node at a point that plays the whole file', () => {
		const node = createAudioElement('n', 'a', { x: 640.4, y: 360 }, 'Music');
		expect(node).toEqual({ id: 'n', name: 'Music', type: 'audio', visible: true, locked: false, transform: { ...identity, x: 640, y: 360 }, opacity: 1, assetId: 'a', trimInMs: 0, volume: 1 });
		expect(nodeIssues(node)).toEqual([]);
		expect(createVideoElement('v', 'v', { width: 10, height: 10 }, { maxWidth: 10, maxHeight: 10 }, { x: 5, y: 5 }, 'clip', { muted: false }).muted).toBe(false);
		expect([MAX_AUDIO_BYTES, MAX_AUDIO_DURATION_MS]).toEqual([50 * 1024 * 1024, 20 * 60 * 1000]);
	});

	it('accepts WAV, MP3, Ogg, WebM and M4A by type, or by extension without a type', () => {
		for (const type of ['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/mp4', 'audio/x-m4a', 'audio/ogg; codecs=opus']) expect(isAcceptedAudioFile({ type }), type).toBe(true);
		for (const name of ['a.wav', 'B.MP3', 'c.ogg', 'd.opus', 'e.webm', 'f.m4a']) expect(isAcceptedAudioFile({ type: '', name }), name).toBe(true);
		expect(isAcceptedAudioFile({ type: 'application/octet-stream', name: 'x.m4a' })).toBe(true);
		// Browsers type every .webm file video/webm (and some .ogg/.m4a video/*): the extension decides, the probe checks for audio.
		for (const [type, name] of [['video/webm', 'music.webm'], ['video/ogg', 'x.ogg'], ['video/mp4', 'x.m4a']]) expect(isAcceptedAudioFile({ type, name }), `${type} ${name}`).toBe(true);
		expect(isAcceptedAudioFile({ type: 'video/webm' })).toBe(false);
		expect(isAcceptedAudioFile({ type: 'video/mp4', name: 'x.mp4' })).toBe(false);
		expect(isAcceptedAudioFile({ type: 'video/quicktime', name: 'x.m4a' })).toBe(false);
		// Only the formats the docs name (AAC and FLAC are not accepted).
		for (const file of [{ type: 'audio/flac' }, { type: 'audio/aac' }, { type: '', name: 'x.flac' }, { type: '', name: 'x.aac' }]) expect(isAcceptedAudioFile(file), JSON.stringify(file)).toBe(false);
		expect(isAcceptedAudioFile({ type: '', name: 'x.txt' })).toBe(false);
		expect(AUDIO_ACCEPT).toContain('audio/mpeg');
		expect(AUDIO_ACCEPT).toContain('.m4a');
	});
});

describe('inspector audio fields (CF-304)', () => {
	it('reads trims, volume and fades of audio and video nodes', () => {
		const document = withAudio(audio('a', { trimInMs: 200, trimOutMs: 900, volume: 0.5, fadeInMs: 300 }), video('b', { volume: 0.5, fadeOutMs: 700 }));
		const nodes = document.scenes[0]?.layers[0]?.children ?? [];
		expect(numberField(document, nodes, 'volume', 0)).toEqual({ value: 0.5, keyframed: false, locked: false });
		expect(numberField(document, nodes, 'trimInMs', 0)?.value).toBe(MIXED);
		expect(numberField(document, nodes.slice(0, 1), 'trimOutMs', 0)?.value).toBe(900);
		expect(numberField(document, nodes, 'fadeInMs', 0)?.value).toBe(MIXED);
		expect(numberField(document, nodes.slice(1), 'fadeInMs', 0)?.value).toBe(0);
		expect(numberField(document, nodes.slice(0, 1), 'playbackRate', 0)).toBeUndefined();
		expect(NUMBER_FIELDS.volume).toMatchObject({ min: 0, max: 4, display: 100, animatable: true });
	});

	it('makes clamped edits; fade 0 removes the field; keyframed volume gets a keyframe at the playhead', () => {
		const document = withAudio(audio('a', { fadeInMs: 300, volume: { keyframes: [{ atMs: 0, value: 1 }] } }), video('b'));
		expect(numberFieldEdits(document, ['a', 'b'], 'fadeInMs', 0, 0)).toEqual([{ id: 'a', patch: { fadeInMs: undefined } }]);
		expect(numberFieldEdits(document, ['b'], 'fadeOutMs', 1234.4, 0)).toEqual([{ id: 'b', patch: { fadeOutMs: 1234 } }]);
		expect(numberFieldEdits(document, ['b'], 'volume', 9, 0)).toEqual([{ id: 'b', patch: { volume: 4 } }]);
		expect(numberFieldEdits(document, ['a'], 'volume', 0.25, 1500)).toEqual([{ id: 'a', patch: { volume: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 1500, value: 0.25 }] } } }]);
		expect(numberFieldEdits(document, ['a'], 'trimInMs', 100, 0)).toEqual([{ id: 'a', patch: { trimInMs: 100 } }]);
	});

	it('each edit is one undo step', async () => {
		const harness = await makeEditor(withAudio(audio('a')), { media: false });
		harnesses.push(harness);
		const { editor } = harness;
		editor.commands.setNodesProps(numberFieldEdits(editor.store.get(), ['a'], 'fadeInMs', 500, 0));
		editor.commands.setNodesProps(numberFieldEdits(editor.store.get(), ['a'], 'volume', 0.5, 0));
		expect(editor.store.get().scenes[0]?.layers[0]?.children[0]).toMatchObject({ fadeInMs: 500, volume: 0.5 });
		editor.undo();
		expect(editor.store.get().scenes[0]?.layers[0]?.children[0]).toMatchObject({ fadeInMs: 500, volume: 1 });
		editor.undo();
		expect(editor.store.get().scenes[0]?.layers[0]?.children[0]).not.toHaveProperty('fadeInMs');
	});
});

describe('editor audio (CF-304)', () => {
	function fakeMedia() {
		const player = { update: vi.fn(), setVolume: vi.fn(), setMuted: vi.fn(), destroy: vi.fn() };
		const createAudioPlayer = vi.fn(() => player);
		const createMediaPipeline = vi.fn(() => ({ mode: 'exact', setMode: vi.fn(), destroy: vi.fn() }));
		const media = vi.fn(async () => ({ createMediaPipeline, probeVideo: vi.fn(), createAudioPlayer, probeAudio: vi.fn() }) as never);
		return { player, createAudioPlayer, media };
	}

	it('loads the media module for audio documents only and hands the clock to the audio player', async () => {
		expect(documentHasAudio(doc([scene('s', 1000)]))).toBe(false);
		expect(documentHasAudio(withAudio())).toBe(true);
		const tracksOnly = doc([scene('s', 1000)], { audioTracks: [{ id: 't', name: 't', clips: [{ assetId: 'v', startMs: 0, trimInMs: 0, durationMs: 500, volume: 1 }] }] });
		expect(documentHasAudio(tracksOnly)).toBe(true);
		expect(documentHasMedia(doc([scene('s', 1000)], { audioTracks: [{ id: 't', name: 't', clips: [] }] }))).toBe(false);

		const silent = fakeMedia();
		const plain = await makeEditor(doc([scene('s', 1000)]), { media: silent.media });
		harnesses.push(plain);
		plain.editor.play();
		await plain.editor.whenIdle();
		expect(silent.media).not.toHaveBeenCalled();

		const { player, createAudioPlayer, media } = fakeMedia();
		const harness = await makeEditor(withAudio(audio('a')), { media });
		harnesses.push(harness);
		await vi.waitFor(() => expect(harness.editor.audio.player).toBe(player));
		expect(createAudioPlayer).toHaveBeenCalledWith(expect.objectContaining({ volume: 1, muted: false }));
		const { editor } = harness;
		player.update.mockClear();
		editor.play();
		expect(player.update).toHaveBeenLastCalledWith(expect.objectContaining({ playing: true, timeMs: 0, rate: 1, doc: editor.store.get() }));
		harness.scheduler.frame(1000);
		harness.scheduler.frame(1100);
		expect(player.update).toHaveBeenLastCalledWith(expect.objectContaining({ playing: true }));
		const playingTime = (player.update.mock.calls.at(-1)?.[0] as { timeMs: number }).timeMs;
		expect(playingTime).toBeGreaterThan(0);
		editor.pause();
		expect(player.update).toHaveBeenLastCalledWith(expect.objectContaining({ playing: false }));
		editor.seek(2000);
		expect(player.update).toHaveBeenLastCalledWith(expect.objectContaining({ playing: false, timeMs: 2000 }));
		editor.audio.setVolume(7);
		editor.audio.setMuted(true);
		expect(player.setVolume).toHaveBeenLastCalledWith(4);
		expect(player.setMuted).toHaveBeenLastCalledWith(true);
		expect([editor.audio.volume, editor.audio.muted, editor.audio.enabled]).toEqual([4, true, true]);
		expect(() => editor.audio.setVolume(Number.NaN)).toThrow(RangeError);
		editor.destroy();
		expect(player.destroy).toHaveBeenCalledTimes(1);
	});

	it('never loads the media module for an audio-only document with audio: false', async () => {
		const { createAudioPlayer, media } = fakeMedia();
		const audioOnly = doc([scene('s', 4000, [audio('a')])], { assets: { a: { id: 'a', kind: 'audio', src: 'asset:a', mime: 'audio/ogg', durationMs: 10_000 } } });
		const harness = await makeEditor(audioOnly, { media, audio: false });
		harnesses.push(harness);
		harness.editor.play();
		harness.editor.commands.addAudioTrack({ name: 'Music', clips: [{ assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 1000, volume: 1 }] });
		await harness.editor.whenIdle();
		await Promise.resolve();
		expect(media).not.toHaveBeenCalled();
		expect(createAudioPlayer).not.toHaveBeenCalled();
		expect(harness.editor.media).toBeNull();
	});

	it('makes and resumes the AudioContext inside the play gesture while the media module is still loading', async () => {
		const contexts: { resumes: number; closed: boolean; state: string }[] = [];
		class FakeAudioContext {
			state = 'suspended';
			resumes = 0;
			closed = false;
			constructor(readonly options: AudioContextOptions) {
				contexts.push(this);
			}
			resume() {
				this.resumes++;
				return Promise.resolve();
			}
			close() {
				this.closed = true;
				return Promise.resolve();
			}
		}
		vi.stubGlobal('AudioContext', FakeAudioContext);
		try {
			const { createAudioPlayer } = fakeMedia();
			let release: () => void = () => undefined;
			const loaded = new Promise<void>((resolve) => (release = resolve));
			const media = vi.fn(async () => {
				await loaded;
				return { createMediaPipeline: vi.fn(() => ({ mode: 'exact', setMode: vi.fn(), destroy: vi.fn() })), probeVideo: vi.fn(), createAudioPlayer, probeAudio: vi.fn() } as never;
			});
			const harness = await makeEditor(withAudio(audio('a')), { media });
			harnesses.push(harness);
			expect(contexts).toHaveLength(0);
			// The click: the player does not exist yet, so the editor makes the context now, in the gesture.
			harness.editor.play();
			expect(contexts).toHaveLength(1);
			expect(contexts[0]).toMatchObject({ resumes: 1, options: { latencyHint: 'interactive', sampleRate: 48_000 } });
			release();
			await vi.waitFor(() => expect(createAudioPlayer).toHaveBeenCalledTimes(1));
			const options = (createAudioPlayer.mock.calls[0] as unknown as [{ createContext: () => unknown }])[0];
			// The player adopts that context instead of making one outside the gesture.
			expect(options.createContext()).toBe(contexts[0]);
			expect(contexts).toHaveLength(1);
			// Later plays go through the player: no extra contexts.
			harness.editor.pause();
			harness.editor.play();
			expect(contexts).toHaveLength(1);

			// A context nobody adopted is closed on destroy; a document without audio never makes one.
			const unadopted = await makeEditor(withAudio(audio('a')), { media: vi.fn(() => new Promise<never>(() => undefined)) });
			unadopted.editor.play();
			expect(contexts).toHaveLength(2);
			unadopted.editor.destroy();
			expect(contexts[1]?.closed).toBe(true);
			const silent = await makeEditor(doc([scene('s', 1000)]), { media: vi.fn(() => new Promise<never>(() => undefined)) });
			harnesses.push(silent);
			silent.editor.play();
			expect(contexts).toHaveLength(2);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('creates no audio player with audio: false', async () => {
		const { createAudioPlayer, media } = fakeMedia();
		const harness = await makeEditor(withAudio(audio('a')), { media, audio: false });
		harnesses.push(harness);
		await vi.waitFor(() => expect(harness.editor.media).not.toBeNull());
		expect(createAudioPlayer).not.toHaveBeenCalled();
		expect(harness.editor.audio).toMatchObject({ enabled: false, player: null });
	});

	it('wraps the audio track commands, one undo step each', async () => {
		const harness = await makeEditor(withAudio(), { media: false });
		harnesses.push(harness);
		const { editor } = harness;
		const track = editor.commands.addAudioTrack({ name: 'Music' });
		editor.commands.renameAudioTrack(track, 'Bed');
		editor.commands.addAudioClip(track, { assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 4000, volume: 0.3, fadeInMs: 1000 });
		editor.commands.updateAudioClip(track, 0, { fadeOutMs: 1500 });
		expect(editor.store.get().audioTracks).toEqual([{ id: track, name: 'Bed', clips: [{ assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 4000, volume: 0.3, fadeInMs: 1000, fadeOutMs: 1500 }] }]);
		editor.commands.removeAudioClip(track, 0);
		editor.commands.removeAudioTrack(track);
		expect(editor.store.get().audioTracks).toEqual([]);
		for (let i = 0; i < 6; i++) expect(editor.undo()).toBe(true);
		expect(editor.store.get().audioTracks).toEqual([]);
		expect(() => editor.commands.addAudioClip('nope', { assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 1, volume: 1 })).toThrow(/not found/u);
	});

	it('rejects files that are not audio, or too large, before loading anything', async () => {
		const media = vi.fn();
		const harness = await makeEditor(doc([scene('s', 1000)]), { media });
		harnesses.push(harness);
		await expect(harness.editor.insertAudio(new Blob(['x'], { type: 'video/webm' }))).rejects.toMatchObject({ code: 'unsupported' });
		await expect(harness.editor.insertAudio(new Blob(['xx'], { type: 'audio/wav' }), { maxBytes: 1 })).rejects.toMatchObject({ code: 'too_large' });
		expect(media).not.toHaveBeenCalled();
		expect(harness.editor.audioLimits).toEqual({ maxBytes: MAX_AUDIO_BYTES, maxDurationMs: MAX_AUDIO_DURATION_MS });
		const limited = await makeEditor(doc([scene('s', 1000)]), { media, audioLimits: { maxBytes: 10 } });
		harnesses.push(limited);
		expect(limited.editor.audioLimits.maxBytes).toBe(10);
	});

	it('all six audio-track commands cancel an active timeline drag', async () => {
		const clip = { assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 1000, volume: 1 };
		const harness = await makeEditor(
			{ ...withAudio(), audioTracks: [{ id: 't1', name: 'Music', clips: [clip] }] },
			{ media: false }
		);
		harnesses.push(harness);
		const { editor } = harness;
		const actions: (() => void)[] = [
			() => editor.commands.addAudioTrack({ name: 'Extra' }),
			() => editor.commands.renameAudioTrack('t1', 'Bed'),
			() => editor.commands.addAudioClip('t1', { ...clip, startMs: 1000 }),
			() => editor.commands.updateAudioClip('t1', 0, { volume: 0.5 }),
			() => editor.commands.removeAudioClip('t1', 0),
			() => editor.commands.removeAudioTrack('t1')
		];
		for (const action of actions) {
			const drag = editor.timeline.beginDrag({ kind: 'audio-clip', trackId: 't1', index: 0 });
			expect(drag.active).toBe(true);
			action();
			expect(drag.active).toBe(false);
		}
	});
});
