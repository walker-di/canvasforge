---
'@canvasforge/exporter-hyperframes': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-402: HyperFrames export, mode 2 (editable HTML + GSAP).

`@canvasforge/exporter-hyperframes`:

- `exportGsapProject(doc, { assets, fps?, fonts?, measurer?, rasterize?, rasterMaxFrames?, signal?, onProgress?, onWarning? })` returns the same project map as mode 1 (works with `toZip`): `index.html` and the files it references, no CanvasForge runtime.
  - Shapes as divs or inline SVG (gradients, strokes), text as positioned spans from core `layoutText` with `@font-face` rules, images with crop and tint, recoloured SVG files, videos with HyperFrames media attributes (one element per loop pass), groups, opacity, blend modes, SVG filters with the exporter-svg calibration, masks as `clip-path`.
  - One paused GSAP 3.15.0 timeline (pinned CDN URL), registered as `window.__timelines["cf-<docId>"]`: keyframes as `fromTo` tweens with the same eases (`power1` for the core presets, CustomEase for cubic-bezier), effects with the `evalEffects` maths, clip windows and scenes as visibility, 2D transitions as CSS, `cube3d` / `flip3d` / `door3d` as perspective + `rotateY` (`door3d` writes the outgoing scene twice, one copy per door), the scene camera as a transform. Typewriter backgrounds and underline / strike bars grow with the reveal like core `truncateLayout`; filter regions of groups whose children move cover the whole scene.
  - Nodes it cannot express (3D, procedural, chroma key, masks `clip-path` cannot follow, cropped videos of unknown size) are drawn from PNGs that `rasterize` returns, one per output frame when their content (or a mask's place) moves; `rasterize` gets the caller's own document (asset sources unchanged); without `rasterize` the export fails with code `unsupported` listing them (`HyperFramesExportError.unsupported`). Text needs a `measurer` (`measurer_required`).
- `planGsapExport(doc)` lists the unsupported nodes, the `glitch` transitions drawn as crossfades and the blended nodes a group or layer isolates in CSS (`blendIsolated`), without exporting. Static translated groups holding blended nodes are placed with `left` / `top` so their blends reach behind them.
- New warning codes `rasterized` (`nodeIds`), `transition_fallback` (`sceneIds`) and `blend_isolated` (`nodeIds`); `prepareDocument` takes a `load` filter.
- `GSAP_VERSION`, `GSAP_CDN_URL`, `GSAP_CUSTOM_EASE_URL`, `GSAP_PRESET_EASES`, `GSAP_RASTER_MAX_FRAMES`.

`@canvasforge/editor`:

- `export.hyperframes({ mode: 'frame-source' | 'gsap' })`; mode 1 stays the default. Mode 2 rasterizes unsupported nodes with `createNodeRasterizer` (PNG frames; video and 3D included, masks through `maskedRasterDocument`) and adds a `'rasters'` progress phase. The rasterizer draws the editor's own document, so the stage keeps its font faces; `destroy()` aborts a running export.
- `export.planHyperframes()`; types `HyperFramesExportMode`, `GsapExportPlan` and friends.

`@canvasforge/svelte`:

- The Studio's Export HyperFrames button opens a dialog: "Exact (canvas)" or "Editable (HTML + GSAP)", with descriptions, the list of elements Editable draws as images and of blends it isolates, and a Cancel HyperFrames export button while the export runs. Messages in en, ja and pt-BR.
