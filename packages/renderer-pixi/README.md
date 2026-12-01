# @canvasforge/renderer-pixi

Draws a CanvasForge document with PixiJS v8 (WebGL, WebGPU when available) and exports PNG, JPEG or WebP. `createRenderer(options)` returns a `Renderer` with `setDocument`, `applyPatches`, `renderAt`, `renderScene`, `extract`, `readPixels`, `setHiddenNodes` and `stats`; see the JSDoc in `src/renderer.ts`.

## Templates (CF-209)

The renderer draws a template with its variables resolved (core `createTemplateResolver`): image references and colour bindings (`colorVars`) use their defaults, and text keeps its `{{name}}` placeholders. A change to a variable's default re-renders what uses it. `setTemplateValues(values | null)` draws preview values instead, leniently, so a bad value falls back to the default; `templateValues()` returns the current ones. `applyPatches` resolves through the same memoised resolver as `setDocument`, so patch sync draws exactly what a full sync draws (tested for text, colour and image edits, with and without values).

## Filters (CF-205)

A node's `filters` run in list order on the node and its children, after its transform and before its blend mode: a filtered node is drawn into a texture with its children blending normally, and its own (or inherited) blend mode then blends the filter output with the scene, through a last pass (a pass-through `AlphaFilter` drawn with the blend mode, or PixiJS's `OverlayBlend` filter for `overlay`). Before CF-207 the blend ran inside that texture, over a transparent backdrop: `multiply` and `overlay` drew black and `screen` and `add` drew as `normal`. Lengths are node-local px, like SVG and CSS: a blur of 4 on a node scaled 2 blurs 8 output px, and a drop shadow offset turns and scales with the node, its groups and the camera. Render resolution and export scale do not change the look. Filters that can never change a pixel (blur 0, an all-neutral colour filter, an identity matrix, a shadow with zero opacity, a chroma key with every parameter 0) are skipped, so they cost nothing and keep anti-aliased edges identical.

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

## SVG export helpers (CF-207)

`@canvasforge/exporter-svg`'s `toSVG` draws a scene as SVG markup with the renderer's own maths. The geometry and colour helpers (`shapeVertices`, `clampCornerRadius`, `linearGradientLine`, `cameraTransform`, `parseHexColor`, `sanitizeFontFamily`) now live in `@canvasforge/core` and are re-exported here under their old names. In a browser, two pieces of this package complete the exporter:

- `createCanvasMeasurer()` is the text measurer to pass as `toSVG`'s `measurer`. It is the renderer's default measurer, so lines break as on the stage. Pass the same instance the renderer uses.
- `createNodeRasterizer({ assets, fonts?, measurer?, resolution? })` is the `rasterize` callback for nodes SVG cannot express (video, 3D and procedural nodes, any chroma key). `rasterize(doc, sceneId, nodeId, localMs, box)` draws the node alone over a transparent background, without its transform, opacity, blend mode, mask, clip window and effects (the SVG applies those) but with its filters, so that the node-local `box` fills the image. It resolves with a PNG `data:` URL at `resolution` (default 2) device px per node px, capped at 4096 px per side. One renderer is created on the first call and reused, resized per node. Between calls it holds no texture, and `stats()` shows its counters. `destroy()` releases it, and later calls reject. Calls are serialised.

```ts
const rasterizer = createNodeRasterizer({ assets, measurer });
try {
	const svg = await toSVG(doc, sceneId, {
		measurer,
		rasterize: (nodeId, { sceneId, localMs, box }) => rasterizer.rasterize(doc, sceneId, nodeId, localMs, box)
	});
} finally {
	rasterizer.destroy();
}
```

`Renderer.destroy()` releases its own GL context and textures only, never PixiJS's process-wide pools, so other renderers on the page (an editor stage while an export's rasterizer is destroyed) keep drawing.
