---
title: Exporting
---

# Exporting

Every export is a projection of the same document, sampled with the same core functions as the stage, so a frame looks the same in the editor, in a file and on a server.

| Format | Where | How |
|---|---|---|
| PNG / JPEG | browser | `editor.export.png` draws one scene with the editor's own renderer |
| SVG | browser, Node, Workers | `@canvasforge/exporter-svg` `toSVG` / `toSVGDetailed`; pure and deterministic |
| PDF | browser, Node | `@canvasforge/exporter-pdf` `toPDF`: one vector page per scene at its poster time |
| MP4 / WebM | browser | `editor.export.video` through `@canvasforge/video` (WebCodecs and mediabunny), frame-exact, sound mixed in |
| HyperFrames | browser, Node | `@canvasforge/exporter-hyperframes`: mode 1 (exact, a canvas frame source) or mode 2 (editable HTML + Web Animations) |
| `.cfz` | anywhere | core `packBundle` / `unpackBundle`: the document and every asset in one zip |
| Video, stills, SVG, PDF on a server | Node 22, Docker | `@canvasforge/render-server` ([Self-hosting the render server](./self-hosting-render-server.md)) |

## From the editor

SVG and PDF are opt-in options of `createEditor`, so an app that never exports them never downloads them (plan D17). The video and HyperFrames exporters are on by default and load on first use:

<!-- snippet: examples/guides/src/exporting.ts#editor-options -->
```ts
/** An editor with every export on: SVG through exporter-svg, PDF loaded on the first PDF export (D17). */
export function createExportingEditor(doc: CFDocument, element: HTMLElement): Promise<Editor> {
	return createEditor({
		document: doc,
		assets: createMemoryAssetLoader({}),
		mount: element,
		svgExporter: (input) => toSVGDetailed(input.document, input.sceneId, input),
		pdf: () => import('@canvasforge/exporter-pdf')
		// HyperFrames (`hyperframes`) and video (`media`) are on by default and load on first use.
	});
}
```

<!-- snippet: examples/guides/src/exporting.ts#editor-exports -->
```ts
/** One file of each kind from the editor. */
export async function exportAll(editor: Editor): Promise<Record<string, Blob | string | null>> {
	const png = await editor.export.png({ scale: 2, format: 'png' }); // the active scene at the playhead
	const { svg, warnings } = await editor.export.svg(); // `warnings`: nodes drawn as rasters or placeholders
	const pdf = await editor.export.pdf({ dpi: 150 }); // one page per scene at its poster time
	const webm = await editor.export.video({ format: 'webm', fps: 30 }); // frame-exact, sound mixed to -14 LUFS
	const hyperframes = await editor.export.hyperframes(); // a HyperFrames project as a zip
	const json = editor.export.json(); // the document itself
	console.log(warnings, pdf.skippedFonts);
	return { png, svg, pdf: pdf.blob, webm, hyperframes, json };
}
```

- **PNG** draws the active scene at the playhead (or `sceneId` / `atMs`), with `scale` and `format: 'jpeg'` options. Template values: see [Templates in exports](#templates-in-exports).
- **SVG** keeps shapes, paths, text (as glyph outlines or `<text>`) and gradients as vectors. What SVG cannot express (filters, video frames, 3D, procedural nodes) is drawn by a node rasterizer or replaced by a labelled placeholder; `warnings` lists each one.
- **PDF** pages are vector where SVG is; filters and other raster parts are drawn as images at `dpi`. Fonts without outlines (WOFF2) are listed in `skippedFonts`.
- **Video** renders every frame at `round(k * 1000 / fps)` through the exact media mode and encodes it with WebCodecs. Sound is the whole document mixed at 48 kHz and brought to -14 LUFS (`loudness: false` keeps the mix level). The guide layers are never drawn.
- **HyperFrames** `mode: 'frame-source'` (default) exports a project whose canvas is drawn by the CanvasForge runtime, so it matches the editor exactly; `mode: 'editable'` exports positioned HTML and SVG animated by paused Web Animations (one keyframe table, which HyperFrames seeks natively; no third-party script) that can be edited by hand, with PNG rasters for what HTML cannot express. `'gsap'` is a deprecated alias of `'editable'` for one release, as are `exportGsapProject` / `planGsapExport` of `exportEditableProject` / `planEditableExport`.

## Templates in exports

Every export takes `variables`. Left out, PNG and SVG draw what the stage shows: the preview values set with `editor.setTemplatePreview`, or the template view when there is no preview. Pass `{}` for the variables' defaults, values of your own (checked strictly), or `null` for the template view (text placeholders as written):

<!-- snippet: examples/guides/src/exporting.ts#template-exports -->
```ts
/**
 * Template values of an export. Left out, PNG and SVG draw what the stage shows: its preview values
 * (`setTemplatePreview`), or the template view (placeholders as written) when no preview is set.
 */
export async function exportTemplate(editor: Editor): Promise<Record<string, string>> {
	editor.setTemplatePreview({ headline: 'Sale' });
	const asOnStage = await editor.export.svg(); // "Sale", like the stage
	const defaults = await editor.export.svg({ variables: {} }); // every variable at its default
	const filled = await editor.export.svg({ variables: { headline: 'Launch day' } }); // checked strictly
	const template = await editor.export.svg({ variables: null }); // the template view: "{{headline}}" as written
	return { asOnStage: asOnStage.svg, defaults: defaults.svg, filled: filled.svg, template: template.svg };
}
```

## Long exports

Video exports can take a while. Plan first (nothing is allocated), show progress and let the user cancel:

<!-- snippet: examples/guides/src/exporting.ts#abort -->
```ts
/** A long export with progress and a cancel button. */
export async function exportWithCancel(editor: Editor, cancel: HTMLButtonElement): Promise<Blob | null> {
	const controller = new AbortController();
	cancel.onclick = () => controller.abort();
	const plan = await editor.export.planVideo({ format: 'mp4' }); // size, frames and estimated bytes, nothing allocated
	console.log(plan.framesTotal, plan.estimatedBytes);
	try {
		return await editor.export.video({ format: 'mp4', signal: controller.signal, onProgress: (p) => console.log(p.fraction) });
	} catch (error) {
		if ((error as Error).name === 'AbortError') return null;
		throw error; // VideoExportError with a `code`, e.g. unsupported or too_large
	}
}
```

MP4 takes the first video codec this browser encodes, in the order H.264, HEVC, VP9, AV1, and AAC or else Opus for sound; WebM takes VP9, VP8 or AV1 with Opus. `editor.export.canVideo('mp4')` returns `supported` and the `videoCodec` / `audioCodec` an export would use. Chromium builds without proprietary codecs (Linux Chromium, for example) have no H.264 encoder and report MP4 as supported with VP9 + Opus, which current browsers play but some older players and editors do not; check `videoCodec === 'avc'` when you need H.264 (the `videoFormat` sample in [Getting started](./getting-started.md#export-png-and-mp4)).

## SVG without a browser

`toSVG` and `toSVGDetailed` run in Node, Bun and Workers:

<!-- snippet: examples/guides/src/exporting.ts#svg-node -->
```ts
/**
 * SVG without a browser: pure and deterministic. On a server, measure text with exporter-svg's
 * `createOpenTypeMeasurer` over the document's font files so lines break as in the editor; the fixed
 * measurer here is only for a quick preview.
 */
export async function sceneToSvg(doc: CFDocument): Promise<string> {
	const { svg, warnings } = await toSVGDetailed(doc, doc.scenes[0]!.id, { localMs: 0, measurer: createFixedMeasurer() });
	if (warnings.length > 0) console.warn(warnings.map((warning) => `${warning.nodeId}: ${warning.reason}`));
	return svg;
}
```

SVG assets are sanitised with core's `sanitizeSvgDetailed` before they are inlined, so an exported SVG never refers to anything outside itself.

## Bundles

A `.cfz` is the self-contained form of a document: `document.json` plus every asset, named by the SHA-256 of its bytes. It is what the render server accepts and what the Studio saves:

<!-- snippet: examples/guides/src/exporting.ts#bundle -->
```ts
/**
 * A `.cfz` bundle: `document.json` plus every asset under `assets/<sha256>.<ext>`. Packing reads each asset
 * once through `loadAsset`; unpacking treats the bytes as hostile and checks everything (see SECURITY.md).
 */
export async function bundleRoundTrip(doc: CFDocument, loadAsset: (asset: AssetRef) => Promise<Uint8Array>): Promise<CFDocument> {
	const bytes = await packBundle(doc, loadAsset);
	const { document } = await unpackBundle(bytes); // rejects with a BundleError and its `code` (bad_zip, too_large, hash_mismatch, ...)
	return document;
}
```

`unpackBundle` treats the bytes as hostile: a strict zip reader, size and ratio checks before and while inflating, CRC-32, hashes, magic bytes against the declared MIME type, and `BUNDLE_LIMITS`. See [Security model](./security.md).

## Next

- [Self-hosting the render server](./self-hosting-render-server.md): MP4, WebM, PNG, SVG and PDF from a `.cfz` on your own server.
- The API reference of `@canvasforge/exporter-svg`, `@canvasforge/exporter-pdf`, `@canvasforge/exporter-hyperframes` and `@canvasforge/video` for every option.
