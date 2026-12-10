# @canvasforge/storyboard

## 0.1.1

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/core@0.3.0

## 0.1.0

### Minor Changes

- 79480be: CF-501: storyboard helpers and the Board, Ekonte and Animatic views.
  
  New package `@canvasforge/storyboard` (depends on `@canvasforge/core` only; no DOM, no renderer, no clock; in the dependency graph with core's deny-list of renderers and UI frameworks, and in the determinism guard's scope):
  
  - Timing: `formatTimecode(ms, fps, mode)` writes `3.5s` (`seconds`) or `3+12` (`sec_frames`); `parseDurationInput(raw, fps)` reads `3+12`, `3.5`, `3.5s`, `3,5`, `1500ms`, `1:05.2` and more, clamped to the scene range however many digits are typed, `null` when unreadable; every formatted string reads back. `clampSceneDuration`, `TIMING_MODES`.
  - Cuts: `listCuts(doc)` (label, timing, the transition that plays into the cut, normalised notes), `cutLabel`, `storyboardMeta`, `emptyStoryboardMeta`, `incomingTransition`; `cutNumberAssignments` / `renumberCuts(doc, { locked })` number cuts `1, 2, 3…` or keep set numbers and fill blanks with letter suffixes (`3A`, …, `3AA`).
  - Store commands (one undo step each): `applyCutNumbers(store, { locked })` (`renumber-cuts`) and `updateStoryboardMeta(store, sceneId, patch)` (`update-storyboard`, validated, coalescing per scene and field; a patch that changes nothing, also on a scene without notes, adds no history).
  - Text exports: `toShotListMarkdown(doc, { timing, labels })` (escaped Markdown table, translatable column titles) and `toBeatSheet(doc)` (JSON-ready beats with transition windows per D6).
  - `ekonteRows(doc)`: CUT, PICTURE (poster time and scene size), ACTION / CAMERA, DIALOGUE / SE / BGM, TIME.
  - `animaticCaptions(doc, ms)`: telop and dialogue of the cut on screen, timed by core `resolveFrame` and cross-faded during transitions.
  
  `@canvasforge/svelte`: `BoardView` (grid of cut cards with pictures, selection, reordering by drag, by Alt+arrow and by buttons, renumbering), `EkonteView` (ekonte table with inline edits of action, dialogue, sound, telop and duration), `AnimaticPlayer` (the stage in the camera view with captions, transport, keyboard and a cut strip), `createScenePictures` (scene pictures drawn once per change through the editor's PNG export), `STUDIO_VIEWS` / `StudioView`. `<Studio>` gains a view switcher (tabs Design, Board, Ekonte, Animatic; `bind:view`, `views`, `bind:timing`); any view change, from the tabs or through `bind:view`, pauses playback, and Space plays only in Design and Animatic; Design-only header groups and the stage's plain-key shortcuts apply in Design only. `<Stage>` takes `cameraNote` and `label`. New messages (view names, timing, cut, board, ekonte and animatic strings, `shotSizes`, `cameraAngles`, `cameraMoves`) in en, ja and pt-BR. The package now depends on `@canvasforge/storyboard`.
  
  `@canvasforge/editor`: `export.png({ atMs })` draws a scene at a given scene-local time (clamped to its duration; storyboard pictures use the poster time).

### Patch Changes

- 61ac78b: Post-audit fixes: stricter bundle, signature, schema and SVG import validation, safer store commands and camera handling in core and storyboard; SVG font embedding, PDF measuring and HyperFrames editable-export fixes in the exporters.
- 8bdd3ef: CF-506: ready to publish. Every package ships its MIT `LICENSE`, its README, its `CHANGELOG.md`, `dist/` and the `src/` its source maps and declaration maps point to (no tests); declares `homepage`, `bugs`, `keywords`, `engines.node` (`>=22`) and `publishConfig` (`access: public`, `provenance: true`); and depends on other CanvasForge packages with a caret range of the version it was released with (it was an exact pin). `@canvasforge/exporter-hyperframes` leaves out the bare runtime bundles nothing imports and ships the licence texts of the code its runtime modules bundle as `dist/runtime/LICENSES-2d.txt` and `LICENSES-3d.txt`. `@canvasforge/svelte` no longer runs `svelte-package` on `prepack`; the release builds it first. `@canvasforge/exporter-svg`, `@canvasforge/exporter-pdf` and `@canvasforge/render-server` are no longer held back from releases.
- Updated dependencies [61ac78b]
- Updated dependencies [da75844]
- Updated dependencies [402d5a8]
- Updated dependencies [63a9c9c]
- Updated dependencies [0aeec69]
- Updated dependencies [45b2a9c]
- Updated dependencies [1a87dd8]
- Updated dependencies [83822c8]
- Updated dependencies [94e5f04]
- Updated dependencies [d3c0cb0]
- Updated dependencies [203bc1f]
- Updated dependencies [2a541b4]
- Updated dependencies [0c9a6c4]
- Updated dependencies [8ee110c]
- Updated dependencies [2d85869]
- Updated dependencies [3f4a030]
- Updated dependencies [7ea6c91]
- Updated dependencies [a687847]
- Updated dependencies [eb67077]
- Updated dependencies [d690a96]
- Updated dependencies [909cbf4]
- Updated dependencies [aa150a8]
- Updated dependencies [8bdd3ef]
- Updated dependencies [3a4fe7b]
  - @canvasforge/core@0.2.0
