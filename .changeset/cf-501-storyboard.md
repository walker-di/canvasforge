---
'@canvasforge/storyboard': minor
'@canvasforge/svelte': minor
'@canvasforge/editor': minor
---

CF-501: storyboard helpers and the Board, Ekonte and Animatic views.

New package `@canvasforge/storyboard` (depends on `@canvasforge/core` only; no DOM, no renderer, no clock; in the dependency graph with core's deny-list of renderers and UI frameworks, and in the determinism guard's scope):

- Timing: `formatTimecode(ms, fps, mode)` writes `3.5s` (`seconds`) or `3+12` (`sec_frames`); `parseDurationInput(raw, fps)` reads `3+12`, `3.5`, `3.5s`, `3,5`, `1500ms`, `1:05.2` and more, clamped to the scene range however many digits are typed, `null` when unreadable; every formatted string reads back. `clampSceneDuration`, `TIMING_MODES`.
- Cuts: `listCuts(doc)` (label, timing, the transition that plays into the cut, normalised notes), `cutLabel`, `storyboardMeta`, `emptyStoryboardMeta`, `incomingTransition`; `cutNumberAssignments` / `renumberCuts(doc, { locked })` number cuts `1, 2, 3…` or keep set numbers and fill blanks with letter suffixes (`3A`, …, `3AA`).
- Store commands (one undo step each): `applyCutNumbers(store, { locked })` (`renumber-cuts`) and `updateStoryboardMeta(store, sceneId, patch)` (`update-storyboard`, validated, coalescing per scene and field; a patch that changes nothing, also on a scene without notes, adds no history).
- Text exports: `toShotListMarkdown(doc, { timing, labels })` (escaped Markdown table, translatable column titles) and `toBeatSheet(doc)` (JSON-ready beats with transition windows per D6).
- `ekonteRows(doc)`: CUT, PICTURE (poster time and scene size), ACTION / CAMERA, DIALOGUE / SE / BGM, TIME.
- `animaticCaptions(doc, ms)`: telop and dialogue of the cut on screen, timed by core `resolveFrame` and cross-faded during transitions.

`@canvasforge/svelte`: `BoardView` (grid of cut cards with pictures, selection, reordering by drag, by Alt+arrow and by buttons, renumbering), `EkonteView` (ekonte table with inline edits of action, dialogue, sound, telop and duration), `AnimaticPlayer` (the stage in the camera view with captions, transport, keyboard and a cut strip), `createScenePictures` (scene pictures drawn once per change through the editor's PNG export), `STUDIO_VIEWS` / `StudioView`. `<Studio>` gains a view switcher (tabs Design, Board, Ekonte, Animatic; `bind:view`, `views`, `bind:timing`); any view change, from the tabs or through `bind:view`, pauses playback, and Space plays only in Design and Animatic; Design-only header groups and the stage's plain-key shortcuts apply in Design only. `<Stage>` takes `cameraNote` and `label`. New messages (view names, timing, cut, board, ekonte and animatic strings, `shotSizes`, `cameraAngles`, `cameraMoves`) in en, ja and pt-BR. The package now depends on `@canvasforge/storyboard`.

`@canvasforge/editor`: `export.png({ atMs })` draws a scene at a given scene-local time (clamped to its duration; storyboard pictures use the poster time).
