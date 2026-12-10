# @canvasforge/ai

## 0.2.1

### Patch Changes

- 0939973: Support `text/event-stream` SSE proxy responses in `compare()` and republish `@canvasforge/webmcp` with a verified tarball.

## 0.2.0

### Minor Changes

- c86608d: Add native multi-model Gemini Image support (all 6 live models: Nano Banana 3, Nano Banana 2.1, Gemini 3 Pro Image, Gemini 3.1 Flash Image with 512px support, Gemini 3.1 Flash Lite Image, and Gemini 2.5 Flash Image), automatic per-model request adaptation, per-model pricing estimation, and side-by-side `compare()` + `insertComparisonLayers()` across `@canvasforge/ai`, `@canvasforge/editor`, and `@canvasforge/webmcp`.

## 0.1.1

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/core@0.3.0

## 0.1.0

### Minor Changes

- Initial release of `@canvasforge/ai`: provider-agnostic `ImageGenerationProvider` interface, native Google Nano Banana 3 (`gemini-nano-banana-3`) direct and proxy transports, pricing and dimension tables, structured prompt builders, RGBA alpha utilities, serializable session helpers and `@canvasforge/core` document applicators.
