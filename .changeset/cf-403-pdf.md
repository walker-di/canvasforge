---
'@canvasforge/exporter-pdf': minor
'@canvasforge/exporter-svg': minor
'@canvasforge/editor': minor
'@canvasforge/renderer-pixi': minor
'@canvasforge/svelte': minor
---

CF-403: PDF export.

New package `@canvasforge/exporter-pdf` (depends on exporter-svg): `toPDF(doc, { sceneIds?, atMs?, measurer, rasterize?, dpi = 300, loadAsset?, variables?, camera?, includeGuides?, title?, creationDate?, compress?, dom?, signal?, onProgress? })` resolves the PDF bytes, and `toPDFDetailed` resolves `{ bytes, pages, warnings }`. Each scene is one page of the scene's size (1 px = 0.75 pt), drawn at `atMs` (by default the scene's poster time, from the CF-403 poster-time follow-up in this release) from exporter-svg's SVG with text as glyph outlines, by svg2pdf.js on jsPDF. Filters, image tints, video, 3D, SVG assets svg2pdf.js cannot draw, texture-mode SVGs faded at the page time and text without font outlines are drawn from rasters at `dpi`, at the scale the node has on the page; a `rasterized` warning carries the dpi a raster prints at (lower when a rasterizer caps its size). Without `rasterize`, SVG assets are drawn without what svg2pdf.js cannot draw (`svg_feature_dropped`). Masks become clips (the ring of a stroked rect or ellipse target too); blend modes draw as normal, with a warning. The output is byte-identical for the same input (fixed creation date; the file id is hashed from the pages' content). `documentOutlineMeasurer(doc, { loadAsset?, layout? })` outlines text with the document's font files (TrueType, OpenType, WOFF; not WOFF2), per weight and style (`canOutline(family, weight?, italic?)`). In Node it needs a DOM (`dom`, for example linkedom), installed as globals for the length of one export. Errors are `PdfExportError` with codes `invalid`, `unknown_scene`, `measurer_required`, `outlines_required`, `missing_fonts`, `unsupported_env`, `too_large`, `aborted` and `failed`.

`@canvasforge/exporter-svg`: new `ToSvgOptions.rasterizeIf(node)`, which rasterises extra nodes for targets that cannot draw some SVG features, and `RasterizeRequest.scale` (output px per node px where the raster is drawn).

`@canvasforge/renderer-pixi`: `NodeRasterizer.rasterize(doc, sceneId, nodeId, localMs, box, scale?)` takes an optional per-call `scale` over the rasterizer's resolution, and `MAX_RASTER_SIDE` (4096) is exported.

`@canvasforge/editor`: new `EditorOptions.pdf` loader (for example `() => import('@canvasforge/exporter-pdf')`, called on the first PDF export only), `export.pdf({ sceneIds?, dpi?, atMs?, variables?, signal?, onProgress? })` resolving `{ blob, pages, warnings, skippedFonts }`, and `export.pdfAvailable`. Every scene is drawn at its poster time unless `atMs` says otherwise (CF-403 poster-time follow-up). Text is outlined from the document fonts and laid out by the stage's measurer, and rasters come from a renderer-pixi node rasterizer at the export dpi times the node's scale on the page. New types: `PdfModule`, `PdfModuleLoader`, `PdfExportOptions`, `PdfExportOutput`, `PdfExportProgress`, `PdfExportWarningInfo`, `PdfPageInfo`, `PdfSkippedFont`, `PdfModuleRasterRequest`.

`@canvasforge/svelte`: the Studio shows an "Export PDF" button when `options.pdf` is set. It downloads `<title>.pdf`, has `aria-busy` while running, and reports progress per page, the result and the elements drawn differently from the stage. New messages `exportPdf`, `exportPdfProgress`, `exportPdfDone` (singular and plural page counts) and `exportPdfWarnings` are in `en`/`ja`/`pt-BR`.
