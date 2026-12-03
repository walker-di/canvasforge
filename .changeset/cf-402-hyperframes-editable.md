---
'@canvasforge/exporter-hyperframes': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-402: HyperFrames export, mode 2 (editable HTML + Web Animations). The project animates with the browser's Web Animations API, which HyperFrames seeks natively: it loads no third-party script and carries no third-party licence.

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
