---
title: Video and audio
---

# Video and audio

`@canvasforge/video` supplies video frames to the renderer, plays the document's sound through Web Audio and exports the document as MP4 or WebM. It decodes with [mediabunny](https://github.com/Vanilagy/mediabunny) over WebCodecs (plan D9); mediabunny is a peer dependency. The editor loads the package only when a document first has video or audio, so documents without media never download it.

## Video nodes

A `video` node plays an asset inside its scene: from its clip window start (or the scene start), at `playbackRate` (0.1 to 10), from `trimInMs` up to `trimOutMs`, then it loops or holds the last frame. `crop`, filters, masks and effects apply as for images, and a chroma key filter makes green-screen footage transparent.

The stage uses two modes: while playing, one muted `<video>` element per node kept within 80 ms of the clock (preview); while paused, scrubbing and exporting, frame-exact decoding with mediabunny (exact), so a still or an exported frame is always the frame for that time.

## Sound

Three sources sound: `audio` nodes, `video` nodes that are not `muted` and whose asset has `hasAudio: true`, and the clips of document `audioTracks`, which play across scenes. Volume (0 to 4, keyframable on nodes) and linear fades shape each one. `resolveAudioSchedule(doc)` (core, pure) lists what sounds when; the preview player, the video export's offline mix and the server render all use it, so they agree.

<!-- snippet: examples/guides/src/media.ts#music-track -->
```ts
/** A music bed on a document audio track: a 24 s asset, cut to the document and faded in and out. */
export function addMusicBed(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	const music: AssetRef = { id: 'music', kind: 'audio', src: 'https://example.com/music.ogg', mime: 'audio/ogg', durationMs: 24_000 };
	store.transact('add-music-asset', (draft) => {
		draft.assets[music.id] = music;
	});
	const track = addAudioTrack(store, { name: 'Music' });
	addAudioClip(store, track, { assetId: music.id, startMs: 0, trimInMs: 0, durationMs: 3000, volume: 0.7, fadeInMs: 300, fadeOutMs: 600 });
	return store.get();
}

/** What sounds when: the same schedule the editor plays, the video export mixes and the server renders. */
export function soundSchedule(doc: CFDocument): string[] {
	return resolveAudioSchedule(doc).map((event) => `${event.assetId} ${event.startMs}-${event.endMs} ms from ${event.mediaStartMs} ms`);
}
```

During a transition the outgoing scene's sound plays to its end while the incoming scene's sound starts at its own start.

## In the editor

<!-- snippet: examples/guides/src/media.ts#insert-media -->
```ts
/** Inserts a video clip and a music bed from files the user picked. */
export async function insertMedia(editor: Editor, video: File, music: File): Promise<void> {
	// WebM or MP4, probed with mediabunny; the media module (and mediabunny) loads only now.
	const clip = await editor.insertVideo(video, { maxDurationMs: 60_000 });
	editor.commands.setNodesProps([{ id: clip.nodeId, patch: { loop: true, muted: false, trimInMs: 500, playbackRate: 1.5 } }]);
	// `as: 'track'`: a document audio track that plays across scenes, instead of a node in this scene.
	await editor.insertAudio(music, { as: 'track', startMs: 0 });
	editor.audio.setVolume(0.8); // preview volume only; the document is not changed
}
```

- Video: WebM or MP4, up to 200 MiB and 5 minutes by default (`videoLimits`). Audio: WAV, MP3, Ogg, WebM and M4A, up to 50 MiB and 20 minutes (`audioLimits`). Errors reject with a `code` (`unsupported`, `too_large`, `too_long`, `decode`).
- Inserted files get a session `blob:` URL; the bytes are read from the `File` on demand, never copied into memory. A host that saves documents uploads the file and replaces `src`.
- No `AudioContext` exists until something is audible while playing; `createEditor({ audio: false })` never creates one, and `media: false` turns video and audio off entirely (video nodes draw a placeholder).

## Export

`editor.export.video({ format: 'mp4' | 'webm' })` renders every frame with a renderer of its own and mixes the sound offline, normalised to -14 LUFS. MP4 is H.264 + AAC where the browser has those encoders, otherwise HEVC, VP9 or AV1 with AAC or Opus; `export.canVideo('mp4')` tells you which codecs an export would use before you start. See [Exporting](./exporting.md).

## Limits

- Browsers decode what their WebCodecs support. Chromium builds without proprietary codecs (Playwright's Chromium on Linux, for example) cannot decode H.264 / AAC, so an MP4 source draws a placeholder there; WebM (VP9 / Opus) decodes everywhere.
- The render server transcodes every video asset to VP9 WebM before rendering (headless Chrome has no H.264 decoder), see [Self-hosting the render server](./self-hosting-render-server.md).
- HyperFrames keeps the pitch of audio played at a rate other than 1 (the export warns with `pitch_preserved`).
