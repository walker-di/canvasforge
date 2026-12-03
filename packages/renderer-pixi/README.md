# @canvasforge/renderer-pixi

Draws a CanvasForge document with PixiJS v8 (WebGL, WebGPU when available) and exports PNG, JPEG or WebP. `createRenderer(options)` returns a `Renderer` with `setDocument`, `applyPatches`, `renderAt`, `renderScene`, `extract`, `readPixels`, `setHiddenNodes` and `stats`; see the JSDoc in `src/renderer.ts`.

## Install

```sh
npm install @canvasforge/renderer-pixi@next pixi.js
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Peer dependencies: `pixi.js` (`^8.23.0`). Versions before 1.0.0 are published under the `next` dist-tag ([releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)).

## Transitions (CF-301, CF-302)

During a transition (`renderAt` inside the tail of the outgoing scene, plan D6) the outgoing scene is drawn at its local time and the incoming scene at local time 0, each with its own camera, into two render textures. One full-frame `TransitionQuad` (a Pixi `Mesh` with its own shader: GLSL ES 3.0 for WebGL 2 and WGSL for WebGPU, exported with `TRANSITION_GLSL`, `TRANSITION_VERTEX_GLSL` and `TRANSITION_WGSL`) composites them with a `kind` uniform, drawn straight into the frame target (no filter pass, so no intermediate texture), computing core `transitionPixel` + `mixTransitionPixel` exactly: `crossfade`, `fade_color`, `slide`, `wipe`, `zoom`, `iris` and `glitch` (see core's README for each look). `cube3d`, `flip3d` and `door3d` are drawn by a `TransitionMesh3d` instead (exported with `TRANSITION_3D_GLSL`, `TRANSITION_3D_VERTEX_GLSL` and `TRANSITION_3D_WGSL`): a perspective-projected Pixi `Mesh` of up to three textured quads (no 3D library) from core `transition3dGeometry`, also drawn straight into the frame target over a transparent clear. Each vertex carries its projected corner, the frame UV and `w`; the vertex program outputs `(clip * w, 0, w)`, so the GPU interpolates the frame UV perspective-correctly and the pixels match core `transition3dPixel` (true perspective, no subdivision). Faces are drawn back to front with blending off (a face replaces what is behind it, as core specifies), the fragment program multiplies the premultiplied RGB by the face's shade, and pixels no face covers stay transparent. `cut` never composites.

- **WebGL 1.** Pixi falls back to a WebGL 1 context when WebGL 2 is unavailable, and WebGL 1 cannot compile the GLSL ES 3.0 programs (the glitch hash needs unsigned integers; the 3D mesh's program uses the same GLSL version). On such a context the renderer never draws the quad or the mesh: it composites with additive sprites instead, exactly for `crossfade` and `fade_color` (weights that do not depend on the pixel), and as a crossfade at the kind's eased progress for `slide`, `wipe`, `zoom`, `iris`, `glitch` and the 3D kinds.

- **Premultiplied alpha.** Both textures and the result are premultiplied, so transparent scene backgrounds (`transparent: true`) blend correctly; `readPixels` un-premultiplies as for any frame.
- **Resolution.** Soft edges (wipe, iris: 3 px), the glitch slice height (12 px) and RGB split (6 px) are in output px: the shader gets the renderer's CSS size, so resolution 1, resolution 2 and `extract({ scale: 2 })` show the same frame at more device px. The 3D geometry is computed for the CSS size too (its camera distance is a multiple of the frame's larger side), so the same holds for the 3D kinds.
- **Determinism.** The progress comes from `resolveFrame` (eased in core), the glitch pattern from a fixed seed through the same integer mulberry32 hash as core `glitchRandom`; nothing reads a clock or earlier frames, so a time renders the same pixels in any order (tested by hashes, also on WebGPU).
- **Resources.** The quad and the 3D mesh (their geometry and shaders) are created once; a frame only writes uniforms, the two texture references, the mesh's 12 vertices (into the same arrays, uploaded with `Buffer.update`; the buffers are created with `COPY_DST`, which WebGPU needs to rewrite them) and the scale into reused objects (a fade colour is parsed once, not per frame), so 100 transition frames leave `stats().managedTextures` unchanged, and a transition frame uses only the scene targets: no texture is taken from Pixi's pool, at 1x or in a scaled `extract`. Every time render targets are destroyed (`resize`, the end of a scaled `extract`, a context restore, `destroy`) the quad and the mesh first unbind them, so Pixi never warns about a texture destroyed while bound; `destroy` also destroys their geometry and shaders. After a context restore (or a new WebGPU device) the mesh's buffers are uploaded again from the same arrays.
- **Tests.** Every kind and direction at progress 0, 0.5 and the incoming scene against the core reference (quadrant scenes, pixels away from pattern edges, within 3/255), resolution 1 vs 2 and a 2x extract, a transparent background, out-of-order determinism, D6 timing, texture counts (also across 2x and 3x extracts), no "still bound" warnings across resizes and scaled extracts, the WebGL 1 fallback (a canvas without WebGL 2), and on WebGPU crossfade, diagonal wipe and glitch plus a WGSL compile (skipped on a Linux runner without an adapter, like the chroma key). The 3D kinds (`transitions3d.test.ts`): each kind at progress 0, 0.25, 0.5, 0.75 and 1 against `transition3dPixel` (pixels away from face and pattern edges), resolution 1 vs 2 vs a 2x extract, transparent pixels behind the faces (and a whole transparent frame for an edge-on flip), a door over a transparent outgoing scene, out-of-order and cold-renderer hashes, 100 frames with a stable texture count and no "still bound" warnings, the same frame after a WebGL context loss and restore, the WebGL 1 crossfade; on WebGPU each kind against the reference plus a WGSL compile.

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
- `createNodeRasterizer({ assets, fonts?, measurer?, resolution? })` is the `rasterize` callback for nodes SVG cannot express (video and 3D nodes, any chroma key). `rasterize(doc, sceneId, nodeId, localMs, box, scale?)` draws the node alone over a transparent background, without its transform, opacity, blend mode, mask, clip window and effects (the SVG applies those) but with its filters, so that the node-local `box` fills the image. It resolves with a PNG `data:` URL at `resolution` (default 2) times `scale` (default 1, for this call only, e.g. a node drawn larger than its own px) device px per node px, capped at `MAX_RASTER_SIDE` (4096) px per side: a larger raster is scaled down to fit, so compare the image size with `box * resolution * scale` to detect it. One renderer is created on the first call and reused, resized per node. Between calls it holds no texture, and `stats()` shows its counters. `destroy()` releases it, and later calls reject. Calls are serialised.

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

## Procedural nodes (CF-307)

A procedural node is one `Graphics` (plus pooled label `Text`s for a bar chart), cleared and refilled from core `proceduralPrimitives(node, localMs)` whenever the node's time changes, so seeking backwards or out of order draws exactly what a cold render of that time draws. Opacity, blend mode, filters, masks, clip windows and effects apply as on any node. Particles and a labelled chart (a label can be wider than its bar) are masked to the node box (core `proceduralClipsToBox`). `createNodeRasterizer` keeps a procedural node's clip window, so a rasterised node (a chroma-keyed one in an SVG export) animates from the window start as on the stage. A chart's label font is requested from the font loader on `prepare`.

## 3D nodes (CF-308)

A `model3d` node draws as a sprite stretched over its box, showing the frame of a `Model3dBridge` (`RendererOptions.model3d`, `setModel3dBridge(bridge | null)`, `model3dBridge()`), which [`@canvasforge/renderer-3d`](../renderer-3d/README.md) implements with Three.js; this package never imports three. Per frame the renderer awaits `bridge.prepare(node, asset, { assets })` for each visible model3d node of the scene(s) it draws (so `renderAt`, `renderScene`, `extract` and `whenReady` resolve with the model loaded), then calls `bridge.draw(nodeId, localMs, model3dDrawSize(...))` only when the node, its time or its draw size changed, and wraps the returned `ImageBitmap` in an `ImageSource` (the previous one is closed). The draw size is the node box times its world scale times the resolution (or the extract scale), rounded up to `MODEL3D_DRAW_STEP` (8) px and capped at `MODEL3D_MAX_DRAW_SIDE` (2048) px per side. Opacity, blend mode, filters, masks, clip windows, effects and transitions apply as on any node, and 3D nodes keep their z-order between 2D nodes and video. Without a bridge, or while a node is loading, failed or its WebGL context is lost (`draw` returns `undefined`), the grey placeholder is drawn. The renderer calls `bridge.dispose(nodeId)` when a node leaves its retained scenes or the document, and for every prepared node on `destroy()` or when another bridge is set; it never destroys the bridge itself. `stats().model3dTextures` counts live 3D frame textures and `stats().model3dPrepared` the prepared nodes. `createNodeRasterizer({ model3d: () => createModel3dBridge({ three }) })` rasterises a 3D node for SVG export (the bridge is destroyed with the rasterizer).

## Scene camera (CF-309)

`renderAt` (playback, video export) and `extract` always draw the scene camera (`scene.camera`, core `cameraTransform`). `renderScene(sceneId, localMs, { camera: true })` draws it too (the editor's Camera view); without `camera` it draws the whole scene canvas for editing. A camera patch rebuilds no display object; the next render applies it.

## Video (CF-303)

A `video` node draws as a sprite of its current frame, sized and cropped like an image with fit `fill` (`crop` in source pixels), with its opacity, blend mode, filters, mask and clip window, inside transitions too. Frames come from a `VideoFrameProvider` (`setVideoProvider(provider | null)`, `videoProvider()`), which `@canvasforge/video` implements; this package never imports it or mediabunny. Per frame the renderer lists the visible video nodes of the scene(s) it draws (`VideoFrameRequest`, with the media time from core `videoMediaTime`; during a transition the incoming scene at local time 0, marked `held` so a preview provider shows a still frame) and calls `provider.prepare(requests, doc)`. In exact mode it awaits that before drawing, so `renderAt`, `renderScene`, `extract` and `whenReady` resolve with exact frames; in preview mode it draws what the provider has now. `provider.frame(nodeId)` returns a resource (`<video>`, canvas or `ImageBitmap`, owned by the provider) with a `version`; the renderer wraps it in an `ImageSource` and re-uploads only when the version or size changes. A node without a frame, or every video node without a provider, draws the grey placeholder. Video textures of nodes no longer drawn are released before `prepare`, and `stats().videoTextures` counts the live ones. `createNodeRasterizer({ video: (renderer) => createMediaPipeline({ renderer, assets }) })` rasterises a video node's exact frame for SVG export. An `AssetLoader` may also implement `loadBlob(asset)` to hand large media over as a `Blob` (a `File`, a fetched response) instead of bytes in memory.

`Renderer.destroy()` releases its own GL context and textures only, never PixiJS's process-wide pools, so other renderers on the page (an editor stage while an export's rasterizer is destroyed) keep drawing.
