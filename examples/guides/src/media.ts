// Samples of docs/guides/video-and-audio.md. `addMusicBed` and `soundSchedule` run in Node (examples/guides/test);
// the editor ones are browser code, type-checked by `bun run check:docs`.
import { addAudioClip, addAudioTrack, createStore, resolveAudioSchedule, type AssetRef, type CFDocument } from '@canvasforge/core';
import type { Editor } from '@canvasforge/editor';

// #region insert-media
/** Inserts a video clip and a music bed from files the user picked. */
export async function insertMedia(editor: Editor, video: File, music: File): Promise<void> {
	// WebM or MP4, probed with mediabunny; the media module (and mediabunny) loads only now.
	const clip = await editor.insertVideo(video, { maxDurationMs: 60_000 });
	editor.commands.setNodesProps([{ id: clip.nodeId, patch: { loop: true, muted: false, trimInMs: 500, playbackRate: 1.5 } }]);
	// `as: 'track'`: a document audio track that plays across scenes, instead of a node in this scene.
	await editor.insertAudio(music, { as: 'track', startMs: 0 });
	editor.audio.setVolume(0.8); // preview volume only; the document is not changed
}
// #endregion insert-media

// #region music-track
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
// #endregion music-track
