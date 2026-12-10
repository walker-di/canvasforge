# @canvasforge/exporter-svg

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

- 1a87dd8: CF-207: SVG export (`toSVG` in `@canvasforge/exporter-svg`) and its browser wiring.
  
  `@canvasforge/core` now holds the renderer's DOM-free drawing maths, so the SVG exporter draws with the same numbers: `shapeVertices`, `clampCornerRadius`, `linearGradientLine`, `cameraTransform` and the `DEFAULT_*` shape constants (scene module), `parseHexColor` / `ParsedColor`, and `sanitizeFontFamily` (text module). Behaviour is unchanged.
  
  `@canvasforge/renderer-pixi` re-exports those helpers from core (its own exports keep their names). New `createNodeRasterizer({ assets, fonts?, measurer?, resolution? })`: draws one node alone over a transparent background (without its transform, opacity, blend mode, mask, clip window and effects, with its filters) so a node-local box fills a PNG `data:` URL. It is the `rasterize` callback of `toSVG` for nodes SVG cannot express (video, 3D, procedural, chroma key). One renderer is reused across calls, keeps no texture between them and is released by `destroy()`. Fix: a filtered node with a blend mode (its own or inherited) now blends its filter output with the scene, through a last pass carrying the blend mode, and its children draw normally into the filter texture. Before, the blend ran inside that texture over a transparent backdrop, so `multiply` and `overlay` drew black and `screen` and `add` drew as `normal`. Fix: destroying a renderer no longer releases PixiJS's process-wide pools (`app.destroy(true)` did, which could break another live renderer, for example the editor stage after an export's rasterizer was destroyed). Fix: `createCanvasMeasurer` no longer keeps widths measured with a fallback face. Its cache is cleared when the number of faces in `document.fonts` changes, and a result taken while a face in the set is still loading is not cached. Before, text measured before the document fonts loaded kept the fallback's widths, so styled runs were placed too close together (the demo cover drew "open-sourceengine").
  
  `@canvasforge/editor`: new `EditorOptions.svgExporter`, with `export.svg({ sceneId? })` resolving `{ svg, warnings }` and `export.svgAvailable`. The editor does not depend on an exporter (plan section 2.1). The host passes one, for example `(input) => toSVGDetailed(input.document, input.sceneId, input)`. The input carries the document, the scene, the playhead, the stage's measurer, the editor's asset loader and a node rasterizer that is created for the export and destroyed after it. The renderer, the interaction and the SVG export now share one measurer (`options.measurer` or one canvas measurer). New types: `SvgExporter`, `SvgExportInput`, `SvgExportOptions`, `SvgExportOutput`, `SvgExportWarningInfo`.
  
  `@canvasforge/svelte`: the Studio shows an "Export SVG" button when `options.svgExporter` is set. It downloads `<title>-scene-<n>.svg` of the active scene. The status line names the elements drawn differently from the stage (a malformed path, which draws nothing on the stage either, is not named) and reports failures; the file name and the names come from the scene and document at the moment of the click. New messages `exportSvg` and `exportSvgWarnings` are in `en`/`ja`/`pt-BR`.
- 94e5f04: CF-209: templates and variables.
  
  `@canvasforge/core`: colour variables. Shapes and paths take `colorVars: { fill?, stroke? }` and text takes `colorVars: { fill? }`, each naming a declared `color` variable. The literal colour stays in its slot and the commands keep it equal to the variable's default, so readers that do not know about variables still see a colour. When a slot is bound, the binding wins over a stale literal. `parseDocument` now checks that:
  
  - every `colorVars` entry names a declared `color` variable whose default is a valid colour;
  - a stroke binding has a stroke;
  - every `{ var }` image reference names a declared `image` variable.
  
  Text placeholders may still name undeclared variables. The JSON Schema is regenerated.
  
  `applyTemplateVariables` substitutes colours and checks each value against its variable's type; a bad colour throws `TemplateError` `bad_value`. Applied colours become plain literals and their bindings are dropped (also in `resolveTemplate` with values), so a renderer or `toSVG` drawing the result keeps them. `setNodeProps` and `setNodesProps` validate `colorVars` and drop a stroke binding when the bound stroke is removed; an image variable in use cannot go back to the `""` default. Placeholders are only replaced for text variables or undeclared names, so a placeholder naming an image or colour variable stays verbatim.
  
  New core exports:
  
  - Resolution: `resolveTemplate(doc, values | null)` resolves leniently (bad values fall back to defaults, untouched objects are shared, `null` gives the template view with raw text) and `createTemplateResolver()` is its memoised form. Also `templateVariableUses`, `variableValueIssue`, `isColor`, `VARIABLE_NAME_PATTERN`, `MAX_VARIABLE_NAME_LENGTH` and `VARIABLE_TYPES`.
  - Commands, one undo entry each: `defineVariable`, `updateVariable` (a colour default rewrites every bound literal; consecutive edits of one variable coalesce; refuses a type change existing uses cannot serve), `renameVariable` (rewrites every placeholder, image reference and colour binding), `removeVariable(name, { inline? })`, `setVariableImage`, `bindImageVariable`, `bindColorVariable` and `insertPlaceholder`.
  - `removeVariable` refuses with the new `CommandError` code `in_use` while the variable is used, unless `inline` writes the default into every use. Unbinding writes the default back as a literal.
  
  `@canvasforge/renderer-pixi`: resolves colour and image variables to their defaults and re-renders when a variable changes. `setTemplateValues(values | null)` and `templateValues()` draw preview values. Patch sync resolves through the same memoised resolver, so it matches a full sync.
  
  `@canvasforge/exporter-svg`: `toSVG` honours colour variables, both with and without `options.variables`.
  
  `@canvasforge/interaction`: `insertText(value)` inserts at the caret of the open text editor.
  
  `@canvasforge/editor`:
  
  - `setTemplatePreview(values | null)` is editor state only (`EditorState.templatePreview`). It is never written to the document or the history. The stage draws the preview, while an element being edited inline shows its raw placeholders. Renaming a variable copies its preview value and removing keeps it, so undo and redo find the values again.
  - `insertTemplatePlaceholder(name)` and `setImageVariableFile(name, file)`.
  - The variable commands on `editor.commands`.
  - `export.png` and `export.svg` take `variables`: the preview by default, `null` for the template view, or explicit values checked strictly. `export.json(variables?)` never includes the preview.
  - Panel models: `templateVariableRows`, `defaultVariableValue`, `variablesOfType`, `colorBinding`, `imageBinding`, `placeholderVariableNames`, `anyColorSlotBound`, plus re-exports for bindings.
  
  `@canvasforge/svelte`:
  
  - `<TemplatesPanel>` works standalone under `<EditorProvider>`. It lists variables with an editor for each type (text, `<ColorField>`, an image picker with upload), lists undeclared names with Declare, and supports Add, Rename and Remove with validation (`aria-invalid` plus a linked error). It also has a Preview toggle with per-variable preview values and inserts a `{{name}}` placeholder at the caret. Colour values have an opacity field; "No image" is offered only for an unused image variable.
  - `<Inspector>` gains Fill, Stroke and Text colour variable bindings and an Image variable binding. A bound field is disabled and shows the variable's name; controls that would write a bound slot (including fill opacity and the Stroke checkbox) are disabled for mixed selections too.
  - `<Studio>` shows the panel under Layers. Its text toolbar has a Placeholder select and an Insert placeholder button (keyboard: Alt+F10), and its Text colour is disabled outside inline editing while a selected text's fill is bound.
  - New messages in `en`, `ja` and `pt-BR`, with the `variableTypes` record.
- 2d85869: CF-307: procedural nodes and effect editing. Core adds `src/procedural/`: `PROCEDURAL_PARAMS` (documented params, defaults and ranges of `bar-chart`, `particles` and `spectrum`), `defaultProceduralParams`, `proceduralParamIssues` / `proceduralParamIssue` (checked on the params `setNodeProps` / `setNodesProps` and variable renames write; `parseDocument` stays lenient so older documents keep loading), `proceduralClipsToBox`, `proceduralParam`, `splitProceduralList`, the seed helpers `hashSeed`, `nextSeed`, `seedFromString` (with the existing `mulberry32`), and `proceduralPrimitives(node, localMs)`: pure, deterministic rects, circles, polylines and label texts in node-local px, time relative to the clip start, shared by every backend (`chartValues`, `spectrumLevels`, `proceduralTime`, `proceduralFontFamily`). Particles are capped at `MAX_PARTICLES` (2000), charts at 64 values, spectra at 256 bars; the spectrum is a seeded synthetic animation, not an audio analysis. Effects gain `EFFECT_PHASE_PRESETS`, `EFFECT_AMOUNT_RANGES`, `EFFECT_DEFAULT_AMOUNTS`, `effectAmount`, `effectDuration`, `effectSpans`, `effectIssues`, `MAX_EFFECTS` (8), `MAX_EFFECT_MS` and the store commands `setEffects`, `addEffect`, `updateEffect` and `removeEffect` (one undo step each; each checks only the effects and fields it adds or changes, so an older out-of-range effect never blocks the others). Template placeholders in procedural string params are listed, resolved (the template view uses defaults) and rewritten by `renameVariable` / `removeVariable`. renderer-pixi draws procedural nodes as one reused Graphics per node (pooled label texts, particles and chart labels masked to the box; the node rasterizer keeps a procedural node's clip window) instead of a placeholder, redrawn only when the node time changes. exporter-svg draws them as vector SVG from the same primitives instead of a `not_expressible` placeholder. The editor inserts `chart`, `particles` and `spectrum` elements and adds `commands.setProceduralParams`, `setProceduralPreset`, `setProceduralSeed` (with `{ coalesce: false }` for a one-step reseed) and the effect commands; timeline node rows carry `effects` spans. Svelte adds the Elements buttons, the Inspector's Procedural section (kind, seed with Reseed, every param with ranges, colours, choices and validated lists) and Effects section (add, remove, reorder; phase, preset, duration, delay and amount), effect bands on timeline rows, and their messages in en, ja and pt-BR.
- e6373c7: CF-403: PDF export.
  
  New package `@canvasforge/exporter-pdf` (depends on exporter-svg): `toPDF(doc, { sceneIds?, atMs?, measurer, rasterize?, dpi = 300, loadAsset?, variables?, camera?, includeGuides?, title?, creationDate?, compress?, dom?, signal?, onProgress? })` resolves the PDF bytes, and `toPDFDetailed` resolves `{ bytes, pages, warnings }`. Each scene is one page of the scene's size (1 px = 0.75 pt), drawn at `atMs` (by default the scene's poster time, from the CF-403 poster-time follow-up in this release) from exporter-svg's SVG with text as glyph outlines, by svg2pdf.js on jsPDF. Filters, image tints, video, 3D, SVG assets svg2pdf.js cannot draw, texture-mode SVGs faded at the page time and text without font outlines are drawn from rasters at `dpi`, at the scale the node has on the page; a `rasterized` warning carries the dpi a raster prints at (lower when a rasterizer caps its size). Without `rasterize`, SVG assets are drawn without what svg2pdf.js cannot draw (`svg_feature_dropped`). Masks become clips (the ring of a stroked rect or ellipse target too); blend modes draw as normal, with a warning. The output is byte-identical for the same input (fixed creation date; the file id is hashed from the pages' content). `documentOutlineMeasurer(doc, { loadAsset?, layout? })` outlines text with the document's font files (TrueType, OpenType, WOFF; not WOFF2), per weight and style (`canOutline(family, weight?, italic?)`). In Node it needs a DOM (`dom`, for example linkedom), installed as globals for the length of one export. Errors are `PdfExportError` with codes `invalid`, `unknown_scene`, `measurer_required`, `outlines_required`, `missing_fonts`, `unsupported_env`, `too_large`, `aborted` and `failed`.
  
  `@canvasforge/exporter-svg`: new `ToSvgOptions.rasterizeIf(node)`, which rasterises extra nodes for targets that cannot draw some SVG features, and `RasterizeRequest.scale` (output px per node px where the raster is drawn).
  
  `@canvasforge/renderer-pixi`: `NodeRasterizer.rasterize(doc, sceneId, nodeId, localMs, box, scale?)` takes an optional per-call `scale` over the rasterizer's resolution, and `MAX_RASTER_SIDE` (4096) is exported.
  
  `@canvasforge/editor`: new `EditorOptions.pdf` loader (for example `() => import('@canvasforge/exporter-pdf')`, called on the first PDF export only), `export.pdf({ sceneIds?, dpi?, atMs?, variables?, signal?, onProgress? })` resolving `{ blob, pages, warnings, skippedFonts }`, and `export.pdfAvailable`. Every scene is drawn at its poster time unless `atMs` says otherwise (CF-403 poster-time follow-up). Text is outlined from the document fonts and laid out by the stage's measurer, and rasters come from a renderer-pixi node rasterizer at the export dpi times the node's scale on the page. New types: `PdfModule`, `PdfModuleLoader`, `PdfExportOptions`, `PdfExportOutput`, `PdfExportProgress`, `PdfExportWarningInfo`, `PdfPageInfo`, `PdfSkippedFont`, `PdfModuleRasterRequest`.
  
  `@canvasforge/svelte`: the Studio shows an "Export PDF" button when `options.pdf` is set. It downloads `<title>.pdf`, has `aria-busy` while running, and reports progress per page, the result and the elements drawn differently from the stage. New messages `exportPdf`, `exportPdfProgress`, `exportPdfDone` (singular and plural page counts) and `exportPdfWarnings` are in `en`/`ja`/`pt-BR`.

### Patch Changes

- 61ac78b: Post-audit fixes: stricter bundle, signature, schema and SVG import validation, safer store commands and camera handling in core and storyboard; SVG font embedding, PDF measuring and HyperFrames editable-export fixes in the exporters.
- 805fdab: CF-404: the OpenType measurer imports opentype.js from its ES build (`opentype.js/dist/opentype.mjs`), so `createOpenTypeMeasurer`, and with it `toSVG` text outlines and exporter-pdf, load under plain Node ESM (the package `main` is a UMD bundle whose named exports Node cannot see). Bundlers resolved the same file already.
- a7f73a6: CF-505: `toSVG` embeds each raster asset once. The picture is an `<image>` with its `data:` URL in `<defs>` at its own size, and every image node draws it with a `<use>` in its own frame, with its own tint filter. Before, each image node carried its own copy of the bytes: the 1080p S6 bench page, with 71 nodes showing one 480 x 300 PNG, was 41 MB and took 109 ms. It is now 0.96 MB and 37 ms, under the 50 ms SVG fast-path gate. The output draws the same pixels. Single-image pages gain a `<defs>` entry, and the image node's `<image>` becomes a `<use>`.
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
