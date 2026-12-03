# @canvasforge/exporter-pdf

PDF export for CanvasForge documents (plan section 2.8, CF-403). Each scene becomes one page of its own size. The page is the scene's [exporter-svg](../exporter-svg/README.md) SVG, with text as glyph outlines, drawn by [svg2pdf.js](https://github.com/yWorks/svg2pdf.js) on a [jsPDF](https://github.com/parallax/jsPDF) page. Shapes, paths, gradients, images, masks and text stay vector. What svg2pdf.js cannot draw comes from raster images at the export's `dpi`.

## Install

```sh
npm install @canvasforge/exporter-pdf@next
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

```ts
import { createCanvasMeasurer, createNodeRasterizer } from '@canvasforge/renderer-pixi';
import { documentOutlineMeasurer, toPDF } from '@canvasforge/exporter-pdf';

const fonts = await documentOutlineMeasurer(doc, { layout: createCanvasMeasurer() });
const rasterizer = createNodeRasterizer({ assets, resolution: 300 / 96 });
try {
  const bytes = await toPDF(doc, {
    measurer: fonts.measurer,
    // `request.scale`: the node's size on the page over its own px (its scale, the camera zoom).
    rasterize: (nodeId, request) => rasterizer.rasterize(doc, request.sceneId, nodeId, request.localMs, request.box, request.scale),
    dpi: 300
  });
  download(new Blob([bytes], { type: 'application/pdf' }), 'board.pdf');
} finally {
  rasterizer.destroy();
}
```

In an app built on `@canvasforge/editor`, pass `pdf: () => import('@canvasforge/exporter-pdf')` in the editor options and call `editor.export.pdf({ sceneIds?, dpi?, atMs?, variables? })`. The editor makes the outline measurer and the rasterizer for you (see the [editor README](../editor/README.md)). The Studio's **Export PDF** button downloads `<title>.pdf`. jsPDF and svg2pdf.js are loaded with a dynamic `import()` on the first export, so bundlers put them in their own chunk.

## `toPDF(doc, options)` / `toPDFDetailed(doc, options)`

`toPDF` resolves with the PDF bytes (`Uint8Array`). `toPDFDetailed` resolves with `{ bytes, pages, warnings }`:

- `pages`: one `{ sceneId, atMs, widthPt, heightPt }` per page, in page order.
- `warnings`: one `{ sceneId, nodeId, type?, reason, message }` per node drawn differently from the document, page by page.

| Option | Default | |
|---|---|---|
| `sceneIds` | every scene | Scenes to export, one page each, in this order. |
| `atMs` | `0` | Scene-local time of each page, in ms. Pass one number for every scene, or `{ [sceneId]: ms }` (scenes left out use 0). See [Page time](#page-time). |
| `measurer` | none | Required when an exported scene has text. It must draw glyph outlines: `documentOutlineMeasurer(doc)` or exporter-svg `createOpenTypeMeasurer(files)`. |
| `rasterize(nodeId, request)` | none | Resolves with a raster `data:` URL of one node covering `request.box` (node-local px). `request` is exporter-svg's `{ sceneId, localMs, box, scale }` (`scale`: page px per node px, from the node's and its groups' scale and the camera zoom) plus `pixelRatio` (`dpi / 96 * scale`, raster px per node px) and `cause` (`'svg'`: exporter-svg cannot express the node; `'pdf'`: svg2pdf.js cannot draw it). In a browser use renderer-pixi `createNodeRasterizer({ resolution: dpi / 96 })` and pass `request.scale` to its `rasterize`. |
| `dpi` | `300` | Density of the rasters, in dots per inch of the page, from 36 to 1200. |
| `loadAsset(asset)` | none | Bytes of image, SVG and font assets whose `src` is not a `data:` URL. Nothing is fetched. |
| `variables` | none | Template values, as for exporter-svg (strict). Without them the template view is drawn. |
| `camera` | `true` | Draw each scene through its camera at the page time, as the video and PNG exports do. `false` draws the whole scene canvas. |
| `includeGuides` | `false` | Export `guide` layers too. |
| `title` | document title | PDF `/Title`. |
| `creationDate` | 2000-01-01 UTC | PDF `/CreationDate` (years 1970 to 2037). The fixed default keeps the output deterministic. |
| `compress` | `true` | Deflate the page streams. |
| `dom` | none | A DOM for Node (see [Node and browsers](#node-and-browsers)). Not needed in a browser. |
| `signal` | none | Aborts the export, which rejects with `aborted`. It is checked between pages and before each raster. |
| `onProgress({ done, total, sceneId? })` | none | Called before each page and once at the end. |

### Page size: px to pt

A scene px is a CSS px: 1/96 inch. A PDF point is 1/72 inch, so **1 px = 0.75 pt** (`PT_PER_PX`). A 1280 x 720 scene gives a 960 x 540 pt page (13.33 x 7.5 inches), and the page prints at the size the scene has on a 96 dpi screen. Pages are portrait or landscape to match the scene. A page side above 14,400 pt (19,200 px, the 200-inch limit Acrobat enforces, `MAX_PAGE_PT`) rejects with `too_large`.

### Page time

A PDF page is a still, so each scene is drawn at one time. The default is the scene's **poster time**, core `scenePosterMs(doc, sceneId)`: the first frame at which its entrances have settled (in effects done, nodes with a later clip window drawn, a bar chart's bars grown, keyframed entrances done up to the scene's midpoint, mask targets included), before any node leaves (an out effect, a clip window that ends, a keyframed exit) or the transition into the next scene starts, and 0 for a scene where nothing enters. So a data scene shows its grown chart, its particles and its spectrum, not the empty first frame. The rule is deterministic and the same for every export of a document; `PdfPage.atMs` reports the time each page was drawn at. It is taken on the document as drawn: the template view, or `variables` applied, so a chart bound to a variable waits for every bar of the value. Pass `atMs` to choose another time, for all scenes (one number) or per scene id (scenes left out keep their poster time). `editor.export.pdf()` uses the same default for every scene, whatever the playhead. PNG and SVG exports (exporter-svg `toSVG`, `editor.export.png` / `svg`) keep their own times: `localMs` (default 0) and the playhead.

### Rasters

A node is drawn from a raster (warning `rasterized`) when:

- exporter-svg cannot express it: video, 3D and chroma-keyed nodes (`cause: 'svg'`);
- svg2pdf.js cannot draw it (`cause: 'pdf'`): a non-neutral filter (blur, colour, drop shadow), an image tint, an SVG asset with filters, masks, text, `foreignObject` or `mix-blend-mode`, an SVG asset drawn as a texture with an opacity below 1 at the page time (its own, a group's or the layer's; keyframes and fade effects included), or text in a font the measurer cannot outline (see [`documentOutlineMeasurer`](#documentoutlinemeasurerdoc--loadasset-layout-)).

The raster covers the node box plus what its blur or drop shadow draws outside it, at `dpi / 96 * scale` raster px per node px, where `scale` is the size the node has on the page over its own px (its scale and its groups', the camera zoom). A 100 x 50 px node at 300 dpi is an image of about 313 x 156 px; drawn at twice its size, about 625 x 313 px. Either prints at 300 dpi. The raster is drawn with the node's transform, opacity and mask, so a skewed, blurred node blurs along its own axes.

The `rasterized` warning's `dpi` is the density the raster prints at, read from the image it got. A rasterizer may return less than it was asked for: renderer-pixi's `createNodeRasterizer` caps each side at 4096 px (`MAX_RASTER_SIDE`), so at 300 dpi a node wider than about 1310 page px (13.6 inches) prints below 300 dpi. A 1920 px wide full-bleed photo with a filter prints at about 205 dpi. The warning then says so, and a video, 3D or chroma-key raster below the dpi gets a `rasterized` warning too.

Without `rasterize`, nodes of the first kind are labelled placeholders (exporter-svg `not_expressible`), filters are left out (`filter_dropped`), SVG assets are drawn without what svg2pdf.js cannot draw (`svg_feature_dropped`: their text, `foreignObject`, filters, masks and blend modes, and in Node their `<style>` sheets), and text in a font without outlines rejects the export with `missing_fonts`.

### What is vector, and what changes

- **Vector:** backgrounds, shapes, paths, strokes (cap, join, dash), linear and radial gradients, opacity, images (embedded at their source pixels, with crop), SVG assets as vectors, groups and transforms, the scene camera.
- **Text** is glyph outlines (`<path>`), so the PDF embeds no font and has no selectable text (a text-only page has no image XObject and no text operators). Line breaks come from the measurer: `documentOutlineMeasurer(doc, { layout })` lays text out with the preview's measurer and takes only the glyph shapes from the font files (plan D7).
- **Masks** are clips: CanvasForge masks are stencils (the mask's shape, not its pixels), so a mask becomes a `clipPath`, an inverse mask becomes an even-odd clip (the target cut out of the mask's region), and masks chained through groups become nested clips. The clip is what the target covers: for a stroked rect, ellipse or circle, its outline grown by half the stroke width, and without a fill the ring between that and the outline shrunk by half the stroke width (for an ellipse the offset outlines are drawn as ellipses: exact for a circle, close otherwise). A stroked path or polygon target clips to its fill area only, and a stroke-only one cannot be a clip, so the mask is left out and the node drawn whole (`mask_approximated` in both cases).
- **Blend modes** are drawn as `normal` (`blend_dropped`): svg2pdf.js does not write PDF blend modes.
- **Images** are not smoothed when a viewer scales them up: jsPDF does not write `/Interpolate`, so pdf.js draws an image shown larger than its pixels with visible pixels. Use images at least as large as they are drawn.

### Warnings and errors

Warning reasons are exporter-svg's (`not_expressible`, `rasterize_failed`, `asset_*`, `glyph_missing`, `path_invalid`, ...) plus `rasterized`, `filter_dropped`, `blend_dropped`, `mask_approximated` and `svg_feature_dropped`. A warning never fails the export.

Errors reject with `PdfExportError`, whose `code` is one of:

- `invalid`: an option is out of range (`dpi`, `atMs`, an empty or repeated `sceneIds` entry, `creationDate`).
- `unknown_scene`.
- `measurer_required`: a scene has text and there is no `measurer`.
- `outlines_required`: the measurer cannot draw glyph outlines.
- `missing_fonts`: text uses families the measurer cannot outline and there is no `rasterize`. `error.families` lists them.
- `unsupported_env`: no DOM (Node without `dom`).
- `too_large`: a page side above `MAX_PAGE_PT`.
- `aborted`.
- `failed`: svg2pdf.js or jsPDF failed on a page.

## `documentOutlineMeasurer(doc, { loadAsset?, layout? })`

Builds a measurer from the document's own font files (`doc.fonts`, read from `data:` sources or `loadAsset`). It resolves `{ measurer, families, skipped }`. `measurer.canOutline(family, weight = 400, italic = false)` says whether text in that font can be outlined: the face the document's fonts give for that weight and style (CSS weight matching over every font of the family, as exporter-svg's measurer does) has a usable file. `skipped` lists the fonts that could not be used, with `reason` one of `missing_asset`, `load_failed`, `woff2` or `unreadable`.

**WOFF2 fonts cannot be outlined:** opentype.js has no Brotli decoder. Ship TrueType, OpenType or WOFF 1.0 files for PDF export. (The Studio demo uses WOFF for this reason.) Text in a skipped font is drawn from a raster when `rasterize` is given. This holds per face: in a family with a WOFF regular and a WOFF2 bold, regular text is outlined and bold text is drawn from a raster (not as a synthetic bold of the regular).

## Determinism

The same document and options give byte-identical files. The creation date is fixed (2000-01-01 UTC, written in UTC, never in the machine's time zone), the file `/ID` is a hash of the document id, title, pages, dpi and the drawn SVG of each page (so an edited document, or other template values, gets another `/ID`, and PDF readers that remember a file by its `/ID` do not mistake it for the earlier export), and `putOnlyUsedFonts` keeps unused standard fonts out. Pass `creationDate` for a real date. `packages/exporter-pdf/src` is in the determinism guard's scope.

## Node and browsers

**Finding (CF-403):** svg2pdf.js 2.9 runs in Node with [linkedom](https://github.com/WebReflection/linkedom) 0.18, with shims. In a browser it uses the page's DOM and nothing is needed.

- svg2pdf.js's package `main` is a UMD build that fails to load in Node. This package imports its ES build (`svg2pdf.js/dist/svg2pdf.es.min.js`).
- svg2pdf.js reads the globals `document`, `DOMParser`, `Image` and `CSSStyleSheet`. Pass `dom` (for example linkedom's `parseHTML('<!doctype html><html><head></head><body></body></html>')`). For the length of one export, `toPDF` installs it as those globals and adds what linkedom lacks:
  - `document.implementation.createHTMLDocument`;
  - an `Image` that reads the pixel size from the header of a `data:` URL, without decoding it;
  - empty `CSSStyleSheet` and `CSSStyleRule` classes.

  It then restores the previous globals. Exports that install globals run one at a time. Without a DOM, `toPDF` rejects with `unsupported_env`.
- In Node, `<style>` sheets inside SVG assets are not applied (there is no CSS engine), and svg2pdf.js cannot draw `<text>` (it needs `getBBox`). Such assets are rasterised when `rasterize` is given, otherwise drawn without their styles and text (`svg_feature_dropped`), never failing the export.
- Rasters need a renderer. In Node there is no PixiJS, so filtered, tinted, video and 3D nodes are dropped or drawn as placeholders unless the caller supplies its own `rasterize` (for example a headless browser). Vector scenes and text from font files need nothing more. The render server (CF-404) can use either path.

## Licences

MIT. jsPDF and svg2pdf.js are MIT (see the repository's `THIRD_PARTY_NOTICES.md`). The tests use pdfjs-dist (Apache-2.0, dev only) and linkedom (ISC, dev only).
