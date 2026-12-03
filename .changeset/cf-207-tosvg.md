---
'@canvasforge/core': minor
'@canvasforge/exporter-svg': minor
'@canvasforge/renderer-pixi': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-207: SVG export (`toSVG` in `@canvasforge/exporter-svg`) and its browser wiring.

`@canvasforge/core` now holds the renderer's DOM-free drawing maths, so the SVG exporter draws with the same numbers: `shapeVertices`, `clampCornerRadius`, `linearGradientLine`, `cameraTransform` and the `DEFAULT_*` shape constants (scene module), `parseHexColor` / `ParsedColor`, and `sanitizeFontFamily` (text module). Behaviour is unchanged.

`@canvasforge/renderer-pixi` re-exports those helpers from core (its own exports keep their names). New `createNodeRasterizer({ assets, fonts?, measurer?, resolution? })`: draws one node alone over a transparent background (without its transform, opacity, blend mode, mask, clip window and effects, with its filters) so a node-local box fills a PNG `data:` URL. It is the `rasterize` callback of `toSVG` for nodes SVG cannot express (video, 3D, procedural, chroma key). One renderer is reused across calls, keeps no texture between them and is released by `destroy()`. Fix: a filtered node with a blend mode (its own or inherited) now blends its filter output with the scene, through a last pass carrying the blend mode, and its children draw normally into the filter texture. Before, the blend ran inside that texture over a transparent backdrop, so `multiply` and `overlay` drew black and `screen` and `add` drew as `normal`. Fix: destroying a renderer no longer releases PixiJS's process-wide pools (`app.destroy(true)` did, which could break another live renderer, for example the editor stage after an export's rasterizer was destroyed). Fix: `createCanvasMeasurer` no longer keeps widths measured with a fallback face. Its cache is cleared when the number of faces in `document.fonts` changes, and a result taken while a face in the set is still loading is not cached. Before, text measured before the document fonts loaded kept the fallback's widths, so styled runs were placed too close together (the demo cover drew "open-sourceengine").

`@canvasforge/editor`: new `EditorOptions.svgExporter`, with `export.svg({ sceneId? })` resolving `{ svg, warnings }` and `export.svgAvailable`. The editor does not depend on an exporter (plan section 2.1). The host passes one, for example `(input) => toSVGDetailed(input.document, input.sceneId, input)`. The input carries the document, the scene, the playhead, the stage's measurer, the editor's asset loader and a node rasterizer that is created for the export and destroyed after it. The renderer, the interaction and the SVG export now share one measurer (`options.measurer` or one canvas measurer). New types: `SvgExporter`, `SvgExportInput`, `SvgExportOptions`, `SvgExportOutput`, `SvgExportWarningInfo`.

`@canvasforge/svelte`: the Studio shows an "Export SVG" button when `options.svgExporter` is set. It downloads `<title>-scene-<n>.svg` of the active scene. The status line names the elements drawn differently from the stage (a malformed path, which draws nothing on the stage either, is not named) and reports failures; the file name and the names come from the scene and document at the moment of the click. New messages `exportSvg` and `exportSvgWarnings` are in `en`/`ja`/`pt-BR`.
