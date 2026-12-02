---
'@canvasforge/exporter-hyperframes': minor
'@canvasforge/core': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-401: HyperFrames export, mode 1 (GPU fidelity).

New package `@canvasforge/exporter-hyperframes`:

- `exportFrameSourceProject(doc, { assets, fps?, fonts?, runtime?, signal?, onProgress?, onWarning? })` returns the project folder as a map:
  - `index.html`, a HyperFrames 0.9.107 composition:
    - a `#cf-root` with the composition id, duration, size, fps and `data-no-timeline`;
    - a `#cf-canvas` clip that registers a frame source drawing `renderAt(Math.round(t × 1000))`; disposing it before it is ready destroys the project once it loads;
    - one `<audio>` per audio event of the CF-304 schedule, with start, duration, media start, and either a static volume with fades or a volume automation lane (at most 512 points; denser curves keep their steps and breakpoints).
  - `document.json`, with asset sources rewritten to content-addressed `assets/<sha256>.<ext>` files. Unused assets and fonts are dropped.
  - `runtime/canvasforge-runtime.js`, with `runtime/LICENSES.txt` holding the licence texts of everything it bundles.
  - The asset and font files.
- `toZip(project)` writes a deterministic zip.
- CSS generic font families (`sans-serif`, `serif`, …) need no font file. `onProgress` counts the files read or decoded, ending at the total. `onWarning` reports `pitch_preserved` for audio at a rate other than 1: HyperFrames keeps its pitch, CanvasForge does not.
- Typed `HyperFramesExportError`, with the codes `invalid`, `missing_fonts`, `missing_asset`, `no_runtime`, `too_large` and `aborted`.
- `bun run build` builds two single-file runtime bundles: 2D, and 3D with three.
- Determinism: at build time, third-party references to `performance.now`, `Date.now`, `Math.random` and `requestAnimationFrame` are rewritten to frame-time stand-ins. At run time, a determinism guard throws `DeterminismError` when CanvasForge library code calls those APIs in render mode, also when it hands them to a builtin such as `Array.prototype.map`.

Core adds `writeZip(entries)`, a deterministic zip writer, which `packBundle` now uses.

The editor adds `editor.export.hyperframes({ variables?, fps?, fonts?, signal?, onProgress?, onWarning? })`, which resolves an `application/zip` Blob. The exporter is loaded lazily. `EditorOptions.hyperframes` takes a loader, or `false` to turn the export off, and `export.hyperframesAvailable` reports whether it is on.

Svelte adds the Studio header's "Export HyperFrames" button. It downloads `<title>.zip`, sets `aria-busy` while the export runs, and reports progress and errors in the status live region. Messages are in en, ja and pt-BR.
