# @canvasforge/exporter-pdf

## 0.1.1

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/core@0.3.0
  - @canvasforge/exporter-svg@0.2.0

## 0.1.0

### Minor Changes

- e6373c7: CF-403: PDF export.
  
  New package `@canvasforge/exporter-pdf` (depends on exporter-svg): `toPDF(doc, { sceneIds?, atMs?, measurer, rasterize?, dpi = 300, loadAsset?, variables?, camera?, includeGuides?, title?, creationDate?, compress?, dom?, signal?, onProgress? })` resolves the PDF bytes, and `toPDFDetailed` resolves `{ bytes, pages, warnings }`. Each scene is one page of the scene's size (1 px = 0.75 pt), drawn at `atMs` (by default the scene's poster time, from the CF-403 poster-time follow-up in this release) from exporter-svg's SVG with text as glyph outlines, by svg2pdf.js on jsPDF. Filters, image tints, video, 3D, SVG assets svg2pdf.js cannot draw, texture-mode SVGs faded at the page time and text without font outlines are drawn from rasters at `dpi`, at the scale the node has on the page; a `rasterized` warning carries the dpi a raster prints at (lower when a rasterizer caps its size). Without `rasterize`, SVG assets are drawn without what svg2pdf.js cannot draw (`svg_feature_dropped`). Masks become clips (the ring of a stroked rect or ellipse target too); blend modes draw as normal, with a warning. The output is byte-identical for the same input (fixed creation date; the file id is hashed from the pages' content). `documentOutlineMeasurer(doc, { loadAsset?, layout? })` outlines text with the document's font files (TrueType, OpenType, WOFF; not WOFF2), per weight and style (`canOutline(family, weight?, italic?)`). In Node it needs a DOM (`dom`, for example linkedom), installed as globals for the length of one export. Errors are `PdfExportError` with codes `invalid`, `unknown_scene`, `measurer_required`, `outlines_required`, `missing_fonts`, `unsupported_env`, `too_large`, `aborted` and `failed`.
  
  `@canvasforge/exporter-svg`: new `ToSvgOptions.rasterizeIf(node)`, which rasterises extra nodes for targets that cannot draw some SVG features, and `RasterizeRequest.scale` (output px per node px where the raster is drawn).
  
  `@canvasforge/renderer-pixi`: `NodeRasterizer.rasterize(doc, sceneId, nodeId, localMs, box, scale?)` takes an optional per-call `scale` over the rasterizer's resolution, and `MAX_RASTER_SIDE` (4096) is exported.
  
  `@canvasforge/editor`: new `EditorOptions.pdf` loader (for example `() => import('@canvasforge/exporter-pdf')`, called on the first PDF export only), `export.pdf({ sceneIds?, dpi?, atMs?, variables?, signal?, onProgress? })` resolving `{ blob, pages, warnings, skippedFonts }`, and `export.pdfAvailable`. Every scene is drawn at its poster time unless `atMs` says otherwise (CF-403 poster-time follow-up). Text is outlined from the document fonts and laid out by the stage's measurer, and rasters come from a renderer-pixi node rasterizer at the export dpi times the node's scale on the page. New types: `PdfModule`, `PdfModuleLoader`, `PdfExportOptions`, `PdfExportOutput`, `PdfExportProgress`, `PdfExportWarningInfo`, `PdfPageInfo`, `PdfSkippedFont`, `PdfModuleRasterRequest`.
  
  `@canvasforge/svelte`: the Studio shows an "Export PDF" button when `options.pdf` is set. It downloads `<title>.pdf`, has `aria-busy` while running, and reports progress per page, the result and the elements drawn differently from the stage. New messages `exportPdf`, `exportPdfProgress`, `exportPdfDone` (singular and plural page counts) and `exportPdfWarnings` are in `en`/`ja`/`pt-BR`.
- eb67077: CF-403 follow-up: PDF pages are drawn at a settled poster time instead of the scene start.
  
  `@canvasforge/core`: new `scenePosterMs(doc, sceneId)` (and `POSTER_KEYFRAME_SHARE`), a pure, deterministic representative still time of a scene: the first frame at which its entrances have settled (in effects including typewriter and bounce, nodes whose clip window starts later, a bar chart's staggered grow-in, keyframed entrances of transform, opacity, blur and 3D rotation up to half the scene, and the mask targets of those nodes, from hidden or guide layers too; audio is skipped), clamped to the last frame before a node leaves (an out effect, a clip window that ends inside the scene, a keyframed exit), the outgoing transition and the last frame, snapped to the frame grid; 0 when nothing enters. Particles, spectra, loops and the scene camera do not delay it, and the incoming transition does not shift it (the scene is held at local 0 while it plays).
  
  `@canvasforge/exporter-pdf`: `toPDF` / `toPDFDetailed` draw each page at its scene's poster time by default (before: 0); an explicit `atMs` still wins, and scenes left out of an `atMs` record use their poster time. The poster time is taken on the document as drawn (the template view, or `variables` applied).
  
  `@canvasforge/editor`: `export.pdf()` draws every scene at its poster time by default, so the file no longer depends on the playhead (before: the active scene at the playhead, the others at 0); `atMs` still overrides. Poster times are taken on the document as drawn (with `variables: null`, the template view). `scenePosterMs` and `POSTER_KEYFRAME_SHARE` are re-exported. The Studio's Export PDF uses this default.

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
- Updated dependencies [e6373c7]
- Updated dependencies [eb67077]
- Updated dependencies [805fdab]
- Updated dependencies [d690a96]
- Updated dependencies [909cbf4]
- Updated dependencies [aa150a8]
- Updated dependencies [a7f73a6]
- Updated dependencies [8bdd3ef]
- Updated dependencies [3a4fe7b]
  - @canvasforge/core@0.2.0
  - @canvasforge/exporter-svg@0.1.0
