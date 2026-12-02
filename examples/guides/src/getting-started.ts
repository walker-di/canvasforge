// Samples of docs/guides/getting-started.md. Browser code: type-checked by `bun run check:docs`.
// #region create-editor
import { createEditor, createMemoryAssetLoader, type Editor } from '@canvasforge/editor';
import { createDocument } from './document.ts';

/** Creates an editor for a new document and mounts its canvas (and the selection overlay) in `element`. */
export async function startEditor(element: HTMLElement): Promise<Editor> {
	const editor = await createEditor({
		document: createDocument(),
		// Asset bytes by asset id: Uint8Array, Blob or a URL. Inserted images need no entry (they are `data:` assets).
		assets: createMemoryAssetLoader({}),
		mount: element
	});
	editor.subscribe((state) => {
		// Called now and after every change: document, selection, playhead, undo state, ...
		console.log(state.activeSceneId, state.selection, state.canUndo);
	});
	return editor;
}
// #endregion create-editor

// #region add-nodes
/** Adds elements to the active scene: each insert is one undo step and selects the new node. */
export function addNodes(editor: Editor): string[] {
	const text = editor.insertElement('text');
	const star = editor.insertElement('star', { defaults: { fill: '#ffb547' } });
	const chart = editor.insertElement('chart');
	// Plain node edits go through commands (validated, one undo step for the whole list).
	editor.commands.setNodesProps([{ id: star, patch: { opacity: 0.8 } }]);
	return [text, star, chart];
}
// #endregion add-nodes

// #region play
/** Plays the timeline from the start; playback stops by itself at the end. */
export function playFromStart(editor: Editor): void {
	editor.seek(0);
	editor.play();
	const off = editor.on('time', (timeMs) => {
		if (timeMs >= editor.getState().durationMs) off();
	});
}
// #endregion play

// #region export
/**
 * MP4 where this browser encodes H.264 into it, WebM otherwise. `canVideo('mp4')` is `supported` with HEVC, VP9
 * or AV1 too (Chromium without proprietary codecs writes VP9 into MP4), so check `videoCodec` when the file must
 * play everywhere.
 */
export async function videoFormat(editor: Pick<Editor, 'export'>): Promise<'mp4' | 'webm'> {
	const mp4 = await editor.export.canVideo('mp4');
	return mp4.supported && mp4.videoCodec === 'avc' ? 'mp4' : 'webm';
}

/** Exports the active scene as a PNG and the whole document as a video. */
export async function exportFiles(editor: Editor): Promise<{ png: Blob; video: Blob | null }> {
	const png = await editor.export.png({ scale: 2 });
	const video = await editor.export.video({
		format: await videoFormat(editor),
		onProgress: (progress) => console.log(`${Math.round(progress.fraction * 100)} %`)
	});
	return { png, video };
}
// #endregion export

// #region destroy
/** Stops the clock and frees the WebGL context, the canvas and the overlay. */
export function stopEditor(editor: Editor): void {
	editor.destroy();
}
// #endregion destroy
