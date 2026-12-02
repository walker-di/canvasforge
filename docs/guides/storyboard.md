---
title: Storyboard
---

# Storyboard

In CanvasForge a storyboard is not a separate file: each scene is one cut, and its notes live in `scene.storyboard` (shot size, camera angle and move, action, dialogue, sound, telop, cut number). The same document drives the design canvas, the board, the ekonte sheet, the animatic and the video export.

## Headless helpers

`@canvasforge/storyboard` has no DOM, so the same code runs in a browser, on a server or in a test:

<!-- snippet: examples/guides/src/storyboard.ts#storyboard -->
```ts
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
```

- `listCuts(doc)` gives each cut's label, start, duration, transition and notes, in document order.
- `formatTimecode` writes a duration as seconds (`3.5s`) or seconds plus frames (`3+12`, the `TIMING_MODES`); `parseDurationInput` reads what storyboard artists type.
- `applyCutNumbers` numbers cuts in order. With `{ locked: true }` numbers already set stay, and new cuts get `3A`-style numbers, as on a production board.
- `toShotListMarkdown` writes the shot list and `toBeatSheet` a beat sheet; `ekonteRows` and `animaticCaptions` are the models of the ekonte sheet and the animatic captions.
- `cameraPresetForMove` (core) maps a camera move from the notes (`dolly_in`, `pan_left`, …) to a scene camera preset, so the animatic can show the move.

Every store command (`updateStoryboardMeta`, `applyCutNumbers`, …) is one undo step, like any other edit.

## Views in Svelte

`@canvasforge/svelte` has three views, switched from the `<Studio>` header (Design, Board, Ekonte, Animatic) or mounted on their own with an editor:

| Component | What it shows |
|---|---|
| `<BoardView>` | A grid of cards, one per cut: picture at the poster time, cut number, name, duration, transition, camera notes and action. Double-click goes back to the design view on that scene. |
| `<EkonteView>` | The five-column ekonte table (CUT, PICTURE, ACTION / CAMERA, DIALOGUE / SE / BGM, TIME), with editable text fields per cut. |
| `<AnimaticPlayer>` | The stage through each scene's camera, with the telop at the top and the dialogue at the bottom, timed like the picture. |

Pictures are drawn one at a time with `editor.export.png` at the scene's poster time (core `scenePosterMs`: entrances settled, nothing left yet). All strings come from the message catalogues (`en`, `ja`, `pt-BR`).

## In React

`@canvasforge/react` has no storyboard views. `useCuts()` returns `listCuts` of the current document and updates with it, so a React host can build its own board from the same helpers.

## Used in production

[AI Maker Lab Storyboard](https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=docs) is built on these packages.
