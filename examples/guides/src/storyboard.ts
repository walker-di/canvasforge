// Samples of docs/guides/storyboard.md. They run in Node (examples/guides/test): @canvasforge/storyboard has no DOM.
// #region storyboard
import { createStore, type CFDocument } from '@canvasforge/core';
import { applyCutNumbers, formatTimecode, listCuts, parseDurationInput, toShotListMarkdown, updateStoryboardMeta } from '@canvasforge/storyboard';

/** Writes the storyboard notes of the first cut and numbers every cut. */
export function annotate(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	updateStoryboardMeta(store, doc.scenes[0]!.id, {
		shotSize: 'MS',
		cameraAngle: 'eye',
		cameraMove: 'dolly_in',
		action: 'The card slides up and the title fades in.',
		dialogue: '',
		sound: 'Soft whoosh',
		telop: 'Hello, CanvasForge'
	});
	applyCutNumbers(store); // 1, 2, 3, ...; { locked: true } keeps set numbers and gives new cuts 3A-style ones
	return store.get();
}

/** The shot list as Markdown and the cut timings as text, from the same document the editor edits. */
export function shotList(doc: CFDocument): { markdown: string; timings: string[] } {
	const timings = listCuts(doc).map((cut) => `${cut.label}: ${formatTimecode(cut.durationMs, doc.fps, 'sec_frames')} ${cut.meta.action}`);
	return { markdown: toShotListMarkdown(doc, { timing: 'seconds' }), timings };
}

/** Durations typed the way storyboard artists write them: `3+12` (seconds + frames), `3.5s`, `1500ms`, `4秒`. */
export function readDuration(text: string, doc: CFDocument): number | null {
	return parseDurationInput(text, doc.fps); // integer ms clamped to 200 ms..10 min, or null when unreadable
}
// #endregion storyboard
