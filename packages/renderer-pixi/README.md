# @canvasforge/renderer-pixi

Draws a CanvasForge document with PixiJS v8 (WebGL, WebGPU when available) and exports PNG, JPEG or WebP. `createRenderer(options)` returns a `Renderer` with `setDocument`, `applyPatches`, `renderAt`, `renderScene`, `extract`, `readPixels`, `setHiddenNodes` and `stats`; see the JSDoc in `src/renderer.ts`.

## Filters (CF-205)

A node's `filters` run in list order on the node and its children, after its transform and before its blend mode. Lengths are node-local px, like SVG and CSS: a blur of 4 on a node scaled 2 blurs 8 output px, and a drop shadow offset turns and scales with the node, its groups and the camera. Render resolution and export scale do not change the look. Filters that can never change a pixel (blur 0, an all-neutral colour filter, an identity matrix, a shadow with zero opacity, a chroma key with every parameter 0) are skipped, so they cost nothing and keep anti-aliased edges identical.

| Filter | Fields and ranges | Notes |
|---|---|---|
| `blur` | `strength` 0..1000 px, animatable | Pixi `BlurFilter`. A frame where the strength is 0 draws as if there were no filter. |
| `color` | `brightness` 0..10 (1 neutral), `contrast` -1..10, `saturation` -1..10 (0 neutral), `hue` -360..360 degrees | One colour matrix, `B * C * S * H`: a pixel gets hue, then saturation, then contrast, then brightness, without clamping between steps (core `colorAdjustmentMatrix`). |
| `color_matrix` | 20 numbers, rows r, g, b, a; columns r, g, b, a, offset (offsets in 0..1) | Applied to straight colour. |
| `drop_shadow` | `color` (`#rrggbb` or `#rrggbbaa`), `alpha` 0..1, `blur` 0..1000 px, `offsetX` / `offsetY` | pixi-filters `DropShadowFilter`. The colour's alpha multiplies `alpha`. Blur 0 gives a hard edge. |
| `chroma_key` | `color`, `similarity`, `smoothness`, `spill`, each 0..1 | CanvasForge's own `ChromaKeyFilter`, below. |

Core `filterSchema` validates these ranges (at most `MAX_FILTERS` = 8 per node), and the core commands `setFilters`, `addFilter`, `updateFilter` and `removeFilter` refuse anything else.

### Chroma key

`ChromaKeyFilter` (also exported with its `CHROMA_KEY_GLSL` and `CHROMA_KEY_WGSL` sources) computes the same maths as core `chromaKeyPixel`, per pixel and with no neighbourhood, so the result is deterministic and does not depend on resolution:

1. Unpremultiply the sample (`rgb / a` when `a > 0`; fully transparent pixels stay transparent).
2. `d` = distance between the pixel and the key colour in the BT.709 full-range CbCr plane (`Y = 0.2126 R + 0.7152 G + 0.0722 B`, `Cb = (B - Y) / 1.8556`, `Cr = (R - Y) / 1.5748`). It is 0 for the key itself and about 1.19 at most. Luma is left out, so a slightly darker or brighter screen still keys; a much darker screen carries less chroma and needs a higher `similarity`. For the same reason the key must be a chromatic colour: a white, black or grey key (Cb = Cr = 0) cannot tell light from dark, so it removes every neutral pixel at once (keying a white card also removes its black text). Keying by brightness needs a luma key, which is not available yet; the schema still accepts achromatic keys.
3. `keep = smoothstep(similarity, similarity + smoothness, d)`, a hard step when `smoothness` is 0; alpha becomes `a * keep`.
4. Spill: when `spill > 0`, the colour moves towards its own luma by `1 - smoothstep(similarity, similarity + spill, d)`. Key-tinted fringes just above the similarity lose their tint; colours farther than `similarity + spill` from the key keep theirs.
5. Premultiply again.

The GLSL path is pixel-tested against `chromaKeyPixel` (hard and soft edges, spill on and off, semi-transparent input). The renderer tests launch headless Chromium with `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader` (see `vitest.config.ts`), so the WGSL program is compiled by a real WebGPU device (the test also checks that a type error is refused) and run through Pixi's WebGPU renderer, whose output over an opaque background is compared with `chromaKeyPixel`; that checks the bind group layout and uniform packing too. Where no adapter is available (possibly some Linux runners), that test is reported as skipped, and only the structural checks run (Pixi's filter bindings, entry points, the same constants and steps as the GLSL).

## Masks (CF-205)

`mask: { nodeId, inverse? }` clips a node to a shape or path of the same scene (any layer). The target is a stencil: it is never drawn as content, and only its geometry counts (binary coverage; its opacity, colours, filters, blend mode and own mask are ignored). Its own visibility flag and clip window and those of its groups count: a hidden target masks everything away, or with `inverse` nothing. Its layer's visibility, a guide role and `setHiddenNodes` do not. The masked node's filters run inside the mask, so a drop shadow outside it is cut off. Several nodes may share a target; masks never chain (a target cannot be masked and a masked node cannot be a target). Core `setMask` / `maskBlocker` refuse invalid masks; a document that has one anyway draws that node unmasked with one console warning.

## SVG (CF-206)

An `svg` node draws its asset's markup after core's `sanitizeSvg` (allow-list; scripts, handlers, external references and `foreignObject` never reach the browser). `mode: 'vector'` draws it with PixiJS `Graphics.svg()`, which handles flat paths, basic shapes, groups and gradients in `<defs>` only. So the markup is classified first (core `explainSvgClassification`, after the node's `recolor` is applied): when it needs texture mode, for example `<text>`, a filter, a transform, `<use>`, a dash, a translucent colour, or more than 2000 path commands, the node is drawn as a texture instead, with one console warning per asset naming the reasons. Vector markup reaches Pixi with its paints written as hex and without `<title>`/`<desc>`. `mode: 'texture'` rasterises the markup with the browser at node size × render resolution (crisp at resolution 2), capped at `SVG_MAX_RASTER_SIDE` (4096) px per side with the aspect kept, and re-rasterises when the size, resolution or recolour changes. `recolor` maps normalised original colours to new ones in both modes (core `recolorSvg`; a target without alpha keeps the original's alpha). The old helpers (`sanitizeSvg`, `classifySvg`, `recolorSvg`, `readSvgViewport`, `svgViewportTransform`, `withSvgPixelSize`, `countSvgPathCommands`, `SvgSanitizeError`) are re-exported from core.
