# @canvasforge/exporter-svg

SVG export for CanvasForge documents (plan section 2.7, CF-207), plus SVG import (`importSVG`, CF-206, implemented in `@canvasforge/core` and re-exported here) and an OpenType text measurer for servers. It has no DOM and no PixiJS and reads no clock, so it runs the same in a browser, in Bun or Node and in a Worker.

## Install

```sh
npm install @canvasforge/exporter-svg@next
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

```ts
import { toSVGDetailed, createOpenTypeMeasurer } from '@canvasforge/exporter-svg';

const measurer = createOpenTypeMeasurer(fontFiles); // or renderer-pixi createCanvasMeasurer() in a browser
const { svg, warnings } = await toSVGDetailed(doc, 'scene-1', { localMs: 1200, measurer });
for (const warning of warnings) console.warn(warning.nodeId, warning.reason, warning.message);
```

## `toSVG(doc, sceneId, opts?)` / `toSVGDetailed(doc, sceneId, opts?)`

`toSVG` resolves with the markup. `toSVGDetailed` resolves with `{ svg, warnings }`, where `warnings` lists the nodes drawn differently from the document, in document order. Each warning is `{ nodeId, type, reason, message }`, with `reason` one of:

- `not_expressible`: a video, 3D or chroma-keyed node without `rasterize`, drawn as a placeholder.
- `rasterize_failed`: the callback rejected or did not return a raster `data:` URL, so a placeholder was drawn.
- `asset_missing`, `asset_unavailable` or `asset_invalid`: a placeholder was drawn. `asset_invalid` also covers an SVG asset that, nested in the export, would go deeper than the 64 levels core `parseXml` reads.
- `asset_style_dropped`: an SVG asset's `<style>` selector on an id suffix or substring (`[id$=…]`, `[id*=…]`) that could match into the per-node prefix was left out.
- `glyph_missing`: with `textAsPaths`, the fonts have no glyph for some characters (emoji, symbols), which are drawn as `.notdef` boxes. The preview draws them with system fonts.
- `path_invalid`: malformed path data, so the path draws nothing, as in the renderer. The export still matches the preview (the Studio does not report it).

The Studio's status line names the elements of every warning except `path_invalid`.

A warning never fails the export. Errors reject with `SvgExportError`, whose `code` is one of:

- `unknown_scene`.
- `measurer_required`: the exported layers have text and no `measurer` was passed.
- `outlines_required`: `textAsPaths` was set, the scene has text (a text node or a bar chart's labels) and the measurer has no `outline`.
- `invalid_option`: a non-finite `localMs`, a bad `width`/`height`, or a font face that is not a valid `data:` font.

| Option | Default | |
|---|---|---|
| `localMs` | `0` | Scene-local time. Keyframes, effects (typewriter included), clip windows and the camera are sampled at it. |
| `measurer` | none | Required when the exported layers hold text. Pass the measurer the preview used so lines break the same: renderer-pixi `createCanvasMeasurer()` in a browser, `createOpenTypeMeasurer(files)` on a server. |
| `textAsPaths` | `false` | Draw text as glyph outlines (`<path>`), so the file needs no fonts. Needs a measurer with `outline` (`createOpenTypeMeasurer`). |
| `rasterize(nodeId, { sceneId, localMs, box, scale })` | none | Resolves with a raster `data:` URL of a node SVG cannot express, covering `box` (node-local px: the node box grown by what its blur and drop shadow draw outside it). `scale` is the output px per node px where the image is drawn (the larger axis scale of the node's and its groups' transforms, the camera and the `width` / `height` output size), so a raster of `box * scale` px matches the output 1:1. In a browser use renderer-pixi `createNodeRasterizer`. Without it such nodes are labelled placeholders. |
| `rasterizeIf(node)` | none | Also rasterise nodes for which it returns `true` (ignored without `rasterize`). For targets that cannot draw some SVG features: `@canvasforge/exporter-pdf` passes it for filters, image tints and SVG assets that svg2pdf.js would drop. |
| `loadAsset(asset)` | none | Bytes (or a `data:` URL) of an asset whose `src` is not a `data:` URL. The exporter never fetches anything itself: `asset:` bundle paths, `https:` and blob URLs reach it only through this callback. |
| `includeGuides` | `false` | Export `guide` layers too. |
| `camera` | `false` | Apply the scene camera at `localMs`, as `Renderer.renderAt` does. The default matches `renderScene`, which shows the whole scene. |
| `variables` | none | Template values applied first with core `applyTemplateVariables` (strict: a bad value throws `TemplateError`). Without it the template view is drawn (core `resolveTemplate(doc, null)`): colour bindings (`colorVars`) and image variables use their defaults, text keeps its placeholders. |
| `width`, `height` | scene size | Output size. The `viewBox` stays the scene, which is stretched as a renderer of that size would stretch it. |
| `background` | `true` | Paint the scene background. Pass `false` to match a transparent renderer. |
| `fontFaces` | none | `@font-face` rules with `data:` font URLs. An SVG shown as an image cannot reach the page's fonts. `documentFontFaces(doc, { sceneId, loadAsset })` builds them from `doc.fonts`, leaving out faces `toSVG` would reject (a family name with no letter or digit, such as `★`), so one odd font never fails the export. |

## What it draws

The exporter uses the renderer's own maths (core `shapeVertices`, `linearGradientLine`, `cameraTransform`, `parseHexColor`, `layoutText`, `placeImage`, `resolveNodeState`, `sceneMasks`, `colorAdjustmentMatrix`), so an export matches `Renderer.renderScene` at the same time:

- **Scene:** background, size and visible layers, with layer opacity. Guide layers are left out unless `includeGuides` is set.
- **Groups:** the full transform (position, scale, rotation, skew and anchor) as one `matrix()` per node.
- **Shapes and paths:**
  - Path data is parsed and rewritten, never copied.
  - Gradients use the renderer's angle and extent: linear in user space along `linearGradientLine`, radial over the bounding box.
  - Strokes are centred on the outline, as the renderer draws them (alignment 0.5), with their cap, join and dash and PixiJS's miter limit of 10.
- **Opacity, blend modes and masks:**
  - PixiJS multiplies a group's alpha into every primitive. The exporter does the same: each fill and stroke carries its effective opacity, and there is no group opacity.
  - Blend modes apply on the compositing units: leaves, rasterised nodes and filtered nodes or groups, whose filter output the renderer blends with the scene. Plain groups pass theirs down, as PixiJS inherits them. `add` is `plus-lighter`.
  - A PixiJS stencil mask does not isolate, while `mask` on an SVG `<g>` does. So the mask of a plain group with a blend mode inside it is pushed down to the compositing units, each intersecting it with its own mask, and the blend still reaches the scene behind.
- **Time:** clip windows, keyframes and effects, the typewriter included, are sampled at `localMs`.
- **Text:**
  - Lines come from `layoutText` with the given measurer: wrapping, alignment, justify and runs. Each run is a `<text>` with `xml:space="preserve"`.
  - Decorations are rectangles at the renderer's offsets: thickness `max(1, fontSize / 15)`.
  - Run backgrounds are drawn behind the text.
  - Tabs and other ASCII whitespace are spaces, as canvas text draws them.
  - With `textAsPaths`, each run is a `<path>` of glyph outlines instead. What the chosen face lacks is synthesised as Chromium does: italic as a quarter slant about the baseline, bold (requested 600 or more, face lighter than 600) as a fill plus a stroke of Skia's fake-bold width.
- **Images:** fit (`fill`/`contain`/`cover`), crop and tint (an `feColorMatrix`). Each raster asset is embedded once, as an `<image>` with a `data:` URL in `<defs>` at the picture's own size (read from the PNG, JPEG, GIF or WebP header, `sniffImage`); every image node draws it with a `<use>` in its own frame, so a page that repeats a picture holds its bytes once (CF-505).
- **SVG nodes:**
  - The markup is sanitised (core `sanitizeSvg`), recoloured and sanitised again, then nested as an `<svg>`.
  - Its ids and references (`href="#…"`, `url(#…)`, `#id` and `[id…]` selectors) are prefixed per node. A prefixed id that would equal an id the export already wrote gets another prefix, and every asset id is reserved, so generated ids never repeat one.
  - Its `<style>` rules are scoped under the node's root id, so two nodes of the same asset never clash and nothing styles the rest of the file. Class names stay as written, so class attribute selectors keep matching.
  - Opacity as the renderer applies it: per shape (`fill-opacity`/`stroke-opacity`) when the node is drawn as vectors, one group opacity when it is a texture.
- **Masks:**
  - A `<mask>` drawn with the target's own geometry and transform. The target itself is not drawn as content, as in the renderer.
  - An inverse mask is a white rectangle with the target drawn in black.
  - Several masks on one element (pushed down from groups) are nested: each mask's content is masked by the next.
- **Filters:**
  - `blur` is an `feGaussianBlur`.
  - `color` and `color_matrix` are an `feColorMatrix` in sRGB. PixiJS offsets are already in 0..1 units.
  - `drop_shadow` is a blurred, offset and tinted copy under the source.
  - The filter region is the content bounds padded by 3 sigma per blur plus the shadow offsets and a margin, in user space, so nothing is clipped.
  - The renderer blurs along the output axes (`strength × |(a, c)|` horizontally, `× |(b, d)|` vertically). That is the node's own px for a similarity (rotation and uniform scale). Otherwise the filter runs in scene px: the node's `<g>` undoes its groups' transforms, an inner `<g>` carries its world matrix, `stdDeviation` has one value per axis and a drop shadow's offset is turned like the renderer turns it.
- **Procedural nodes (CF-307):** drawn as vectors from core `proceduralPrimitives(node, localMs)`, the primitives the renderer draws: `<rect>` (with `rx`/`ry`), `<circle>`, `<polyline>` (round caps and joins) and centred `<text>` labels (outlined paths with `textAsPaths`, which then needs an outline measurer and reports missing glyphs as `glyph_missing`), each with its colour's alpha times the node's. Particles and chart labels are clipped to the node box with a `<clipPath>`, as the renderer masks them. `documentFontFaces({ sceneId })` includes the labels' font. Parity with the renderer is tested with SSIM.
- **Not expressible:** video and 3D nodes, and any node with a chroma key, are rasterised through `rasterize` (the editor's renderer-pixi `createNodeRasterizer`, which draws 3D nodes through a `@canvasforge/renderer-3d` bridge since CF-308), or drawn as the renderer's placeholder (`<g data-canvasforge-placeholder="…">` with a `<title>`) and reported. Audio nodes draw nothing.

### Blur sigma

SVG blurs are Gaussian; PixiJS's are not. Their spread was measured in Chromium against the renderer (`test/parity.browser.test.ts`, "blur calibration": the distance between the 15.87 % and 84.13 % crossings of a blurred edge is 2 sigma):

- `BLUR_SIGMA_PER_STRENGTH` is 1.39. PixiJS 8.23's `BlurFilter` spreads an edge like a Gaussian of about 1.39 × strength. Sigma at strength 4 / 8 / 16: renderer 5.63 / 11.09 / 22.27, SVG 5.56 / 11.11 / 22.02.
- `DROP_SHADOW_SIGMA_PER_BLUR` is 1.33 and `DROP_SHADOW_SIGMA_BASE_PX` is 1. pixi-filters' Kawase blur spreads about 1.33 × blur + 1 output px for any blur above 0, and blur 0 is a hard edge. Sigma at blur 2 / 4 / 8: renderer 3.72 / 6.31 / 11.72, SVG 3.68 / 6.41 / 11.81.

Both are node-local, so they scale with the node, its groups, the camera and the output size, as the renderer's filters do. A filtered node with a blend mode is blended after its filters, as the renderer does since CF-207.

### Differences from the renderer

- **Dashes:** a dashed stroke gets `stroke-dasharray`. The PixiJS renderer draws dashes solid for now, so the export shows what the document asks for.
- **Antialiasing:** text antialiasing and kerning in Chromium's canvas differ slightly from SVG text, so text matches less closely than vectors (see the parity numbers below).
- **Inverse mask inside a masked group:** the renderer's nested inverse stencil ignores the group's mask; the export intersects them, as the document describes.
- **`[id$=…]` / `[id*=…]` selectors in SVG assets** that could match into the per-node prefix are left out (`asset_style_dropped`).

## Output contract

- **Deterministic:**
  - The same input gives byte-identical output.
  - Ids are derived from node ids (`cf-<id>-<hash>-<role>`), so editing one node leaves the others' ids alone.
  - Numbers have fixed decimals and never an exponent, and attributes come in a fixed order.
- **Safe:**
  - Every document string is escaped.
  - There is no `<script>`, event handler, `foreignObject` or external reference: only `data:` images and fonts and same-document `#id` links.
  - The root has `xmlns` (the only namespace), `width`, `height` and a `viewBox`.
  - Ids are unique.
  - The output parses with core `parseXml`. core `sanitizeSvg` keeps everything drawn; it removes only the `data-cf-*` / `data-canvasforge-placeholder` annotations and embedded `@font-face` rules, because its CSS allow-list has no at-rules.
- **Hostile documents:** names, text, font families, colours, path data, asset sources and SVG assets with scripts, handlers, `foreignObject`, external `href`s or `@import` are covered by `test/to-svg.test.ts`.

## In a browser

```ts
import { createCanvasMeasurer, createNodeRasterizer } from '@canvasforge/renderer-pixi';
import { documentFontFaces, toSVGDetailed } from '@canvasforge/exporter-svg';

const measurer = createCanvasMeasurer(); // the one the renderer uses
const rasterizer = createNodeRasterizer({ assets, measurer });
try {
	const result = await toSVGDetailed(doc, sceneId, {
		localMs,
		measurer,
		loadAsset: (asset) => assets.loadBytes(asset),
		rasterize: (nodeId, request) => rasterizer.rasterize(doc, request.sceneId, nodeId, request.localMs, request.box),
		fontFaces: await documentFontFaces(doc, { sceneId, loadAsset: (asset) => assets.loadBytes(asset) })
	});
} finally {
	rasterizer.destroy();
}
```

`@canvasforge/editor` and `@canvasforge/svelte` may not import this package (plan section 2.1). The editor takes an `svgExporter` option instead and hands it all of the above (`export.svg()`), and the Studio shows "Export SVG" when one is passed. `apps/studio` wires it up:

```ts
const svgExporter: SvgExporter = async (input) =>
	toSVGDetailed(input.document, input.sceneId, { ...input, fontFaces: await documentFontFaces(input.document, { sceneId: input.sceneId, loadAsset: input.loadAsset }) });
```

## Text measurement on a server

`createOpenTypeMeasurer(files, { fallbackFamilies? })` measures with opentype.js: TrueType, OpenType (CFF) and WOFF 1.0 (WOFF2 is refused with a clear error); GPOS pair kerning; weight matching like CSS; fallback families per glyph. It is the measurer for `layoutText` and `toSVG` without a browser. `outline(text, style, x, baseline)` returns the glyph outlines `textAsPaths` draws, and `outlineParts` splits them by synthetic emboldening. Tabs measure and draw as spaces, like canvas text.

## Tests

- `test/to-svg.test.ts` (Node):
  - XML snapshots per node type and feature;
  - determinism;
  - hostile inputs;
  - errors, asset loading (nothing is fetched) and `documentFontFaces`.
- `test/parity.browser.test.ts` and `test/text-parity.browser.test.ts` (Vitest project `exporter-svg`, headless Chromium): every fixture drawn by the PixiJS renderer and from the exported SVG (an `Image` of a Blob URL, as a standalone file is shown). Mean SSIM of 8 × 8 windows over luma, plus the fraction of pixels differing by more than 48 levels:

  | Fixtures | SSIM (bar) | Differing |
  |---|---|---|
  | Vector: shapes, strokes, gradients, groups, opacity, blend, masks, blur, colour filters, drop shadow, images, SVG nodes, SVG node opacity (vector, texture, from a group and a layer), a masked group with blend modes inside, blend modes on filtered nodes and groups, blur and shadow on rotated non-uniform nodes, keyframes | 0.9793–1.0 (≥ 0.97) | 0–1.14 % (≤ 3 %) |
  | Text as `<text>`, Inter and Noto Sans JP embedded: left, centred runs, right with strike and spacing, justify, Japanese, rotated mixed runs, tabs with synthetic italic, synthetic bold Japanese, typewriter | 0.962–0.999 (≥ 0.93) | ≤ 3.4 % (≤ 6 %) |
  | Text with `textAsPaths` | 0.971–0.995 (≥ 0.93) | ≤ 3.5 % (≤ 6 %) |
  | Rasterised chroma key and video placeholder; chroma keys with a drop shadow and a blur | 0.990–1.0 (≥ 0.97) | ≤ 0.3 % (≤ 3 %) |
