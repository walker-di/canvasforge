# @canvasforge/react

## 0.1.2

### Patch Changes

- Updated dependencies [c86608d]
  - @canvasforge/editor@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/editor@0.2.0
  - @canvasforge/storyboard@0.1.1

## 0.1.0

### Minor Changes

- bfda9ce: CF-502: React bindings.
  
  New package `@canvasforge/react` (depends on `@canvasforge/editor` and `@canvasforge/storyboard`; `react` and `react-dom` `^18.2.0 || ^19.0.0` and `pixi.js` are peer dependencies):
  
  - `<CanvasForgeStage document onChange>`: creates an editor on mount (the editor module is imported then, so the entry point is server-render safe and keeps Pixi out of the first chunk), shows its canvas with a focusable, focus-ringed stage, and destroys it on unmount; StrictMode safe (the editor of a discarded mount is destroyed as soon as it resolves). `document` is read at creation and works on a copy; `onChange` reports each committed change once (each transaction, each stage drag on commit) as a frozen document that can be passed straight back; any other new `document` replaces the editor's (history reset) and is reported once as the editor's frozen copy, as the Svelte `<Studio>` does; effects that run again on a mounted stage (`<Activity>`, Fast Refresh) recreate the editor from the last committed document. Props `assets`, `fonts`, `options`, `zoom`, `messages`, `label`, `keyboard`, `onReady`, `onError`, `loadEditor`, `className`, `style`, `children` (rendered above the stage with the editor in context).
  - Hooks over `useSyncExternalStore`: `useEditor`, `useEditorState`, `useEditorSelector`, `useSelection`, `useTimeline` (playhead and transport), `useExport` (PNG, SVG, PDF, video and HyperFrames exports with `running`, `progress`, `error` and `abort`, one at a time, aborted on unmount) and `useCuts` (storyboard cuts of the current document).
  - `EditorProvider`, `EditorContext`, `downloadBlob`, `shallowEqual`; stage messages in `en`, `ja` and `ptBR`.

### Patch Changes

- aa150a8: CF-504: README links to files outside the package (the S1 spike, THIRD_PARTY_NOTICES.md, the react-minimal example) are GitHub URLs, so they open as rendered pages from npm and from the API reference instead of raw copies. No code changes.
- 8bdd3ef: CF-506: peer dependencies that match what a consumer gets. `@canvasforge/editor` now requires its `mediabunny` and `three` peers (they were marked optional, but its dependencies `@canvasforge/video` and `@canvasforge/renderer-3d` require them, so npm installed them anyway, and a bundler must resolve the editor's lazily imported video and 3D modules); both are still downloaded only when a document first has media or a 3D node. `@canvasforge/renderer-3d` declares `@types/three` and `@canvasforge/react` declares `@types/react` as optional peers: their declarations use those types, and three and React ship none, so a TypeScript consumer with `skipLibCheck: false` installs them.
- 8bdd3ef: CF-506: ready to publish. Every package ships its MIT `LICENSE`, its README, its `CHANGELOG.md`, `dist/` and the `src/` its source maps and declaration maps point to (no tests); declares `homepage`, `bugs`, `keywords`, `engines.node` (`>=22`) and `publishConfig` (`access: public`, `provenance: true`); and depends on other CanvasForge packages with a caret range of the version it was released with (it was an exact pin). `@canvasforge/exporter-hyperframes` leaves out the bare runtime bundles nothing imports and ships the licence texts of the code its runtime modules bundle as `dist/runtime/LICENSES-2d.txt` and `LICENSES-3d.txt`. `@canvasforge/svelte` no longer runs `svelte-package` on `prepack`; the release builds it first. `@canvasforge/exporter-svg`, `@canvasforge/exporter-pdf` and `@canvasforge/render-server` are no longer held back from releases.
- Updated dependencies [61ac78b]
- Updated dependencies [dc4c7a0]
- Updated dependencies [da75844]
- Updated dependencies [313813c]
- Updated dependencies [402d5a8]
- Updated dependencies [63a9c9c]
- Updated dependencies [0aeec69]
- Updated dependencies [45b2a9c]
- Updated dependencies [1a87dd8]
- Updated dependencies [83822c8]
- Updated dependencies [94e5f04]
- Updated dependencies [d3c0cb0]
- Updated dependencies [2a541b4]
- Updated dependencies [0c9a6c4]
- Updated dependencies [d3e5f34]
- Updated dependencies [8ee110c]
- Updated dependencies [2d85869]
- Updated dependencies [3f4a030]
- Updated dependencies [7ea6c91]
- Updated dependencies [a687847]
- Updated dependencies [e4f9599]
- Updated dependencies [e6373c7]
- Updated dependencies [eb67077]
- Updated dependencies [79480be]
- Updated dependencies [aa150a8]
- Updated dependencies [8bdd3ef]
- Updated dependencies [8bdd3ef]
  - @canvasforge/storyboard@0.1.0
  - @canvasforge/editor@0.1.0
