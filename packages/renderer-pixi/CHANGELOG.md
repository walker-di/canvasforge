# @canvasforge/renderer-pixi

## 0.1.0

### Minor Changes

Milestone 1 — foundation (CF-105, CF-106). First release of the PixiJS v8 renderer (`pixi.js` is a peer dependency).

- **Renderer.** `createRenderer(options)` draws a CanvasForge document on demand: the renderer never runs a ticker, every frame is an explicit `renderAt(ms)` (timeline time, transitions included) or `renderScene(sceneId, localMs)` (one scene, for editing). `whenReady()` resolves once fonts and textures for the current frame are loaded; `nodeDisplay(id)` exposes a node's display object; `destroy()` releases textures and GPU resources. Guide layers can be hidden per render (`hideGuides`). WebGL context loss is handled by rebuilding from the document and re-rendering the last frame.
- **Sync.** `setDocument` for a full sync and `applyPatches` for incremental sync from the core store; only the nodes a patch touches are rebuilt (`planPatches`), and patch sync renders the same pixels as a full sync.
- **Nodes.** Shapes (rect with corner radius, ellipse, polygon, star), SVG paths, images (`fill` / `contain` / `cover`, crop, tint), SVG assets (sanitised, drawn as vectors or rasterised to a texture by `classifySvg`, with recolouring), text (laid out by the core `layoutText` with a canvas measurer and the browser font loader), groups and layers. Solid and linear/radial gradient fills, strokes, opacity, blend modes (normal, multiply, screen, add, overlay), masks (inverse included) and the virtual camera crop.
- **Filters.** Blur (animatable strength), colour adjustments (brightness, contrast, saturation, hue), raw colour matrix and drop shadow.
- **Transitions.** Cut, crossfade and fade-to-colour between scenes.
- **Image export (CF-106).** `extract({ format: 'png' | 'jpeg' | 'webp', quality, scale })` encodes the last rendered frame; `scale` other than 1 re-renders it at that resolution (text re-rasterised), so 2× exports stay sharp.
- **Helpers.** Pure geometry, colour and SVG utilities (`shapeVertices`, `placeImage`, `cameraTransform`, `linearGradientLine`, `parseHexColor`, `sanitizeSvg`, `classifySvg`, `recolorSvg`, …) are exported for the editor and exporters.

### Known limitations

- Dashed strokes (`stroke.dash`) are drawn solid (a one-time console warning is logged).
- The `chroma_key` filter is ignored (one-time warning).
- Timed transitions other than `crossfade` and `fade_color` (zoom, iris, glitch, slide, wipe, cube3d, flip3d, door3d) fall back to a crossfade.
- Video, 3D model and procedural nodes draw as placeholder rectangles; audio nodes draw nothing. Assets that fail to load also draw as placeholders and are reported by the renderer.
