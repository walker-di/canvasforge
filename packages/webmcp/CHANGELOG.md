# @canvasforge/webmcp

## 0.3.1

### Patch Changes

- 0939973: Support `text/event-stream` SSE proxy responses in `compare()` and republish `@canvasforge/webmcp` with a verified tarball.

## 0.3.0

### Minor Changes

- c86608d: Add native multi-model Gemini Image support (all 6 live models: Nano Banana 3, Nano Banana 2.1, Gemini 3 Pro Image, Gemini 3.1 Flash Image with 512px support, Gemini 3.1 Flash Lite Image, and Gemini 2.5 Flash Image), automatic per-model request adaptation, per-model pricing estimation, and side-by-side `compare()` + `insertComparisonLayers()` across `@canvasforge/ai`, `@canvasforge/editor`, and `@canvasforge/webmcp`.

### Patch Changes

- Updated dependencies [c86608d]
  - @canvasforge/editor@0.3.0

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
  - @canvasforge/editor@0.2.0
  - @canvasforge/storyboard@0.1.1

## 0.1.0

### Minor Changes

- 846136e: Initial release of `@canvasforge/webmcp`: W3C WebMCP (`document.modelContext` / `navigator.modelContext`) toolset with 52 built-in tools across 8 categories (`inspect`, `navigate`, `scenes`, `elements`, `timeline`, `templates`, `storyboard`, `export`), `AbortSignal` lifecycle unregistration, `requestUserInteraction` confirmation hooks for destructive tools, strict runtime input validation, and lazy Studio integration.
