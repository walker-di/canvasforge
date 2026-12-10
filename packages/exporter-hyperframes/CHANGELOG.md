# @canvasforge/exporter-hyperframes

## 0.2.0

### Minor Changes

- 5a499c6: Add native Nano Banana 3 support across CanvasForge:
  
  - **`@canvasforge/ai` (`0.1.0`):** New headless generative image/SVG provider package with direct Gemini `v1beta/interactions` (plus `generateContent` fallback) and browser-safe proxy transports, pricing/ratio tables, alpha helpers, session/style presets, and atomic `@canvasforge/core` document applicators.
  - **`@canvasforge/core`:** Add `Layer.parallax` (`0..4`), `Layer.meta`, `NodeBase.meta`, `AssetRef.meta`, `layerCameraTransform`, `SVG_LAYERED_LIMITS`, `parseSvgXml`, `decomposeSvg`, raised `BUNDLE_LIMITS` for 8K assets, and atomic undoable commands (`addAssetsAndLayers`, `replaceAsset`, `swapNodeAsset`, `updateLayerMeta`, `updateNodeMeta`, `updateDocumentMeta`).
  - **`@canvasforge/renderer-pixi`:** Add GPU `MAX_TEXTURE_SIZE` detection, clamped preview textures with LRU VRAM budget, tiled `OffscreenCanvas` 4K/8K extraction, per-layer parallax + non-mutating preview offset, transparent canvas clear, and `rasterizeLayer`.
  - **`@canvasforge/interaction`:** Add `'mask-brush'` (0/255 binary mask PNG & soft annotation overlay) and `'region'` selection tools.
  - **`@canvasforge/editor`:** Add decoupled lazy `editor.ai` controller, `insertAssetImage` / external image storage, `decompose` SVG import / `decomposeSvgNode`, `editor.export.layerPng` / `nodePng`, and `editor.parallax`.
  - **`@canvasforge/exporter-svg` & `@canvasforge/exporter-hyperframes`:** Add per-layer `layerCameraTransform` parallax support in SVG export and Mode 2 editable HyperFrames export, plus rebuilt runtime bundles.
  - **`@canvasforge/svelte` & `@canvasforge/webmcp`:** Add Studio extension snippet slots, per-layer parallax controls & AI hooks, provenance inspector, transparency checkerboard, `insert_image` / `decompose` / `parallax` WebMCP parameters, and optional `'ai'` tool category.

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/core@0.3.0

## 0.1.0

### Minor Changes

- a687847: CF-401: HyperFrames export, mode 1 (GPU fidelity).
  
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
- e4f9599: CF-402: HyperFrames export, mode 2 (editable HTML + Web Animations). The project animates with the browser's Web Animations API, which HyperFrames seeks natively: it loads no third-party script and carries no third-party licence.
  
  `@canvasforge/exporter-hyperframes`:
  
  - `exportEditableProject(doc, { assets, fps?, fonts?, measurer?, rasterize?, rasterMaxFrames?, signal?, onProgress?, onWarning? })` returns the same project map as mode 1 (works with `toZip`): `index.html` and the files it references, no CanvasForge runtime.
    - Shapes as divs or inline SVG (gradients, strokes), text as positioned spans from core `layoutText` with `@font-face` rules, images with crop and tint, recoloured SVG files, videos with HyperFrames media attributes (one element per loop pass), groups, opacity, blend modes, SVG filters with the exporter-svg calibration, masks as `clip-path`.
    - `#cf-root` has `data-no-timeline`; one inline script creates one paused animation per animated element and CSS property over the whole document (`fill: "both"`) from a plain keyframe table, and HyperFrames sets each one's `currentTime` per frame. Mounted as a HyperFrames sub-composition, the animations are delayed by the host clip's `data-start`, since HyperFrames seeks Web Animations in host time. Transforms, transition progress, the camera and animated blur strengths are registered `<number>` custom properties (`@property`) read by static CSS; a keyframed blur is a CSS `blur()` between the SVG filters before and after it.
    - Easings match core: `ease_in` / `ease_out` as exact `cubic-bezier()`s, `ease_in_out` as two exact halves, core cubic-béziers as the same `cubic-bezier()` (a segment the next one or the document end cuts short as the exact sub-curve), `bounce` and loop waves as `linear()` curves sampled from core's formulas. Effects use the `evalEffects` maths; clip windows and scenes are visibility; 2D transitions are CSS, `cube3d` / `flip3d` / `door3d` perspective + `rotateY` (`door3d` writes the outgoing scene twice, one copy per door); the scene camera is a transform. Typewriter backgrounds and underline / strike bars grow with the reveal like core `truncateLayout`; filter regions of groups whose children move cover the whole scene.
    - Nodes it cannot express (3D, procedural, chroma key, masks `clip-path` cannot follow, cropped videos of unknown size) are drawn from PNGs that `rasterize` returns, one per output frame when their content (or a mask's place) moves; `rasterize` gets the caller's own document (asset sources unchanged); without `rasterize` the export fails with code `unsupported` listing them (`HyperFramesExportError.unsupported`). Text needs a `measurer` (`measurer_required`).
  - `planEditableExport(doc)` lists the unsupported nodes, the `glitch` transitions drawn as crossfades and the blended nodes a group or layer isolates in CSS (`blendIsolated`), without exporting. Static translated groups holding blended nodes are placed with `left` / `top` so their blends reach behind them.
  - `EDITABLE_PRESET_EASINGS` (the CSS easing of each core preset), `EDITABLE_RASTER_MAX_FRAMES` and the `Editable*` types (`EditableExportOptions`, `EditableExportPlan`, `EditableRasterRequest`, …).
  - New warning codes `rasterized` (`nodeIds`), `transition_fallback` (`sceneIds`) and `blend_isolated` (`nodeIds`); `prepareDocument` takes a `load` filter.
  - Deprecated aliases, to be removed in the next minor release: `exportGsapProject`, `planGsapExport`, `GSAP_RASTER_MAX_FRAMES` and the `Gsap*` types (the names mode 2 had while it was developed) for the editable names above.
  
  `@canvasforge/editor`:
  
  - `export.hyperframes({ mode: 'frame-source' | 'editable' })`; mode 1 stays the default, and `mode: 'gsap'` is a deprecated alias of `'editable'`, to be removed in the next minor release. Mode 2 rasterizes unsupported nodes with `createNodeRasterizer` (PNG frames; video and 3D included, masks through `maskedRasterDocument`) and adds a `'rasters'` progress phase. The rasterizer draws the editor's own document, so the stage keeps its font faces; `destroy()` aborts a running export.
  - `export.planHyperframes()` returns `EditableExportPlan`; types `HyperFramesExportMode`, `EditableExportPlan` and friends (the `Gsap*` re-exports are deprecated aliases, to be removed in the next minor release).
  
  `@canvasforge/svelte`:
  
  - The Studio's Export HyperFrames button opens a dialog: "Exact (canvas)" or "Editable (HTML + Web Animations)" (mode value and `data-cf-hf-mode` `editable`), with descriptions, the list of elements Editable draws as images and of blends it isolates, and a Cancel HyperFrames export button while the export runs. Messages in en, ja and pt-BR.

### Patch Changes

- 61ac78b: Post-audit fixes: stricter bundle, signature, schema and SVG import validation, safer store commands and camera handling in core and storyboard; SVG font embedding, PDF measuring and HyperFrames editable-export fixes in the exporters.
- aa150a8: CF-504: README links to files outside the package (the S1 spike, THIRD_PARTY_NOTICES.md, the react-minimal example) are GitHub URLs, so they open as rendered pages from npm and from the API reference instead of raw copies. No code changes.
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
