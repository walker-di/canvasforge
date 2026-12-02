# @canvasforge/exporter-hyperframes

Exports a CanvasForge document as a [HyperFrames](https://www.npmjs.com/package/hyperframes) project (plan section 2.9). The project format targets HyperFrames **0.9.107**, and this package's tests and lint use that exact version.

Mode 1 (GPU fidelity, CF-401) is implemented. HyperFrames captures a `<canvas>` that the CanvasForge renderer draws, frame by frame, through a **frame source**, so anything the editor can draw exports, including procedural elements, masks, filters, chroma key, frame-exact video and 3D. Mode 2 (an editable GSAP composition, CF-402) is not implemented yet.

```ts
import { exportFrameSourceProject, toZip } from '@canvasforge/exporter-hyperframes';

const project = await exportFrameSourceProject(doc, {
  assets: { loadBytes: (asset) => myLoader.loadBytes(asset) }
});
const zip = toZip(project); // deterministic bytes
```

In an app built on `@canvasforge/editor`, use `editor.export.hyperframes()`. It loads this package lazily and resolves the zip as a `Blob`. The Studio's **Export HyperFrames** button downloads it as `<title>.zip`.

The package has no DOM and reads no clock. It runs in a browser, in Bun or Node and in a Worker.

## `exportFrameSourceProject(doc, options)`

Resolves a `Map<path, string | Uint8Array>`, the project folder. Its entries come in this order:

| Path | Content |
|---|---|
| `index.html` | The composition (see below). |
| `document.json` | The document (validated, indented 2 spaces). Every asset `src` is rewritten to `asset:assets/<file>`, with `sha256` and `bytes` filled in. Assets and font faces the document does not use are left out. |
| `runtime/canvasforge-runtime.js` | The CanvasForge runtime: one ES module with no imports (see [Runtime](#runtime)). |
| `runtime/LICENSES.txt` | The licences of everything in the runtime bundle: CanvasForge and each third-party package (see [Licence](#licence)). Left out when `runtime` is passed as bare text. |
| `assets/<sha256>.<ext>` | Each asset and font file used, named by its content (identical files are stored once). `<ext>` comes from the MIME type (`.png`, `.webm`, `.weba` for `audio/webm`, `.woff2`, `.glb`, …). |

| Option | Default | |
|---|---|---|
| `assets` | required | `{ loadBytes(asset) }`: the bytes of an asset whose `src` is not a `data:` URL (`data:` sources are decoded directly). Called once per used asset. |
| `fps` | `doc.fps` | `data-fps`. Must be one of core `FPS_VALUES`. |
| `fonts` | `'require'` | `'require'` refuses a text family (text runs, procedural labels) that has no `doc.fonts` face, because HyperFrames renders on machines without the editor's system fonts. CSS generic families (`sans-serif`, `serif`, `monospace`, `system-ui`, …: `GENERIC_FONT_FAMILIES`) never need a face; they draw in the render machine's generic font. `'fallback'` exports anyway, and that text then draws in the browser's fallback font. |
| `runtime` | packaged | A `HyperFramesRuntime` (`loadRuntime('2d' \| '3d')`) or the bundle text. By default the 3D variant is used when the document has `model3d` nodes, otherwise the 2D variant. |
| `signal` | none | An `AbortSignal` (or anything with `aborted` and `throwIfAborted`). |
| `onProgress` | none | `({ loaded, total })`: once with `loaded: 0` when the needed asset and font files are known, then after each file is read or decoded (`data:` sources count), so `loaded` ends at `total`. |
| `onWarning` | none | `({ code, message, eventIds })` for what the project cannot reproduce exactly; the export still resolves. The only code is `pitch_preserved` (see Audio below). |

Errors reject with `HyperFramesExportError`. Its `code` is one of:

- `invalid`: the document fails core `parseDocument`, a bad `fps` or `fonts` option was passed, or an asset referenced by a node is not in `doc.assets`.
- `missing_fonts`: the families are listed in `families`.
- `missing_asset`: assets that could not be read are listed in `assetIds`.
- `no_runtime`: the runtime bundle was not built (`bun run build`).
- `too_large`: `index.html` is over 16 MiB, which is HyperFrames' limit. Assets are always separate files.
- `aborted`.

## The composition

```html
<div id="cf-root" data-composition-id="cf-<docId>" data-start="0" data-duration="<s>"
     data-width="<w>" data-height="<h>" data-fps="<fps>" data-no-timeline>
  <canvas id="cf-canvas" class="clip" width="<w>" height="<h>" data-start="0" data-duration="<s>"></canvas>
  <audio id="cf-audio-1" src="assets/…" data-start="…" data-duration="…" data-media-start="…"
         data-volume="…" data-fade-in="…" data-fade-out="…" data-cf-event="…" preload="auto"></audio>
</div>
<script type="module">
  import { installDeterminismGuard, loadProject } from './runtime/canvasforge-runtime.js';
  installDeterminismGuard();
  // loadProject(#cf-canvas, document.json) → window.__hyperframes.registerFrameSource({ element, ready, render, dispose })
</script>
```

- `data-duration` is core `totalDurationMs` in seconds. Transitions overlap scenes, as in the editor.
- `data-no-timeline` marks a composition without GSAP. Without it, `hyperframes lint` asks for `window.__timelines`.
- `dispose()` destroys the renderer, media pipeline, clock and 3D bridge. HyperFrames may call it before `ready` resolves (the element was removed, or its adapter reverted); the project is then destroyed as soon as it finishes loading, and `render` rejects from then on.
- `render(sourceTime)` draws document time `Math.round(sourceTime * 1000)` ms. This is the same rounding as core `frameToMs`, so frame *n* shows the same picture as frame *n* of the editor and of a CF-305 video export. Each frame depends only on that time, so frames can be drawn in any order.
- **Audio.** There is one `<audio>` per event of core `resolveAudioSchedule`, which is the CF-304 audio model:
  - audio nodes;
  - unmuted video nodes whose asset has `hasAudio: true`;
  - document audio track clips;
  - each pass of a looping video gets its own element.

  HyperFrames mixes these elements with FFmpeg.
  - A constant volume, with fades that start and end with the element, is written as `data-volume`, `data-fade-in` and `data-fade-out`. These are linear and in seconds.
  - Anything else becomes a volume lane in `data-automation`, using the same breakpoints as the editor's Web Audio graph (core `audioGainPoints`). This covers keyframed volume, and the later passes of a looping video whose fade spans the passes. A lane has at most 512 points. A denser curve is reduced by dropping, one at a time, the point whose removal changes the curve least (`reduceGainPoints`), so steps, fade ends and other breakpoints stay where they are.
  - Gains above 3.98 (+12 dB, HyperFrames' maximum) are capped.
  - HyperFrames applies no loudness normalisation in this mode. The −14 LUFS target applies only to CF-305 browser exports.

  - **Speed changes keep their pitch in HyperFrames.** A video node with `playbackRate` other than 1 gets `data-playback-rate`. HyperFrames 0.9.107 then keeps the pitch (an FFmpeg `atempo` chain when it renders, `preservesPitch` in its preview), while CanvasForge (the editor's Web Audio preview and the CF-305 mix) plays such audio varispeed: at rate 2 it sounds an octave higher in CanvasForge and at the original pitch in HyperFrames. HyperFrames has no varispeed attribute, so the export reports these events through `onWarning` (`pitch_preserved`) and does not pre-render them.

  HyperFrames mixes only `audio[id][src]`, so every element gets an id.

## `toZip(project)`

Zips a project. Entries are sorted by path and every entry has the same fixed timestamp, so the same project always gives the same bytes. Text files (`html`, `json`, `js`, `css`, `svg`, `obj`, `gltf`) are deflated; media files are stored uncompressed. The zip writer is core's `writeZip`.

## Runtime

`bun run build` (or `bun run build:runtime` after `tsc -b`) builds two single-file ES modules from `runtime/` with `scripts/build-hyperframes-runtime.ts`. They are written to `dist/runtime/` and loaded by `loadRuntime` through the package's `#runtime-2d` / `#runtime-3d` imports:

| Variant | Contents | Minified size |
|---|---|---|
| `2d` | core, renderer-pixi (pixi.js, pixi-filters), video (mediabunny), the boot code and the guard | about 1.3 MB |
| `3d` | the same plus renderer-3d and three (GLTF/OBJ loaders, meshopt decoder) | about 2.2 MB |

Draco and KTX2 decoders are not shipped. A model that needs them is refused with renderer-3d's `decoder_missing`, as it is in the editor without decoders.

When the page loads, `loadProject` does the following:

1. Reads `document.json`.
2. Creates the renderer on `#cf-canvas` at resolution 1, with fonts and assets fetched from `assets/`. Only `asset:assets/…` sources are accepted, so a project never reaches outside its folder.
3. Creates a timeline clock in manual mode, plus a media pipeline in exact mode when the document has video (frames are decoded with mediabunny, no `<video>` elements).
4. Waits until everything is loaded.

Nothing in the runtime schedules frames of its own. `window.__canvasforge` exposes read-only diagnostics: `project`, `guard`, `shimCalls` and `probe(api)`.

### Determinism guard

Frames must depend only on the document and the frame time (RNF-03). Two mechanisms enforce this.

**1. The build rewrites third-party code.** In every bundled file under `node_modules/` (pixi.js, three, mediabunny, zod, …), the TypeScript parser finds references to these APIs and replaces each with a member of `__cfShim` (`runtime/shim.ts`):

| Reference | Replaced by |
|---|---|
| `performance.now` | the frame time in ms |
| `Date.now` | a fixed epoch (2026-01-01 UTC) plus the frame time |
| `Math.random` | mulberry32, reseeded at every frame from the frame time |
| `requestAnimationFrame` | returns an id and never calls back |
| `cancelAnimationFrame` | no-op |

The references are found whether called bare or through `globalThis`, `window` or `self`, including element access and shorthand properties. Comments, strings, other receivers and polyfill assignments are left alone. A CommonJS file that uses one of these APIs fails the build. This is how PixiJS's ticker, its texture GC and mediabunny's timers keep working without reading the wall clock.

**2. The runtime guard covers CanvasForge's own code.** `installDeterminismGuard()` (render mode, called first by `index.html`) wraps `Date.now`, `performance.now`, `Math.random` and `requestAnimationFrame` on the page. A wrapper finds its caller with V8's `Error.captureStackTrace`, skipping builtin frames (`Array.map`, `String.replace`, … have no script URL), so a guarded function handed to a builtin (`[0].map(Date.now)`) is charged to the code that handed it over:

- If the caller is the runtime bundle itself (its own `import.meta.url`), the call **throws** `DeterminismError` (the API is named in the message) and is recorded in `guard.violations`. After step 1, only CanvasForge code (core, renderer-pixi, video, renderer-3d, the boot code) can still reach these globals.
- If the caller is anything else (the HyperFrames runtime, the page, the browser), it gets the real API.

`installDeterminismGuard({ mode: 'record' })` records violations without throwing, for diagnostics.

The two mechanisms have limits:

- The guard relies on V8 stack traces. HyperFrames renders in Chrome; in other engines the guard records nothing and lets every call through.
- Two calls in the bundle still reach the real APIs:
  - `WebGLAnimation` in three uses `context.requestAnimationFrame`, and only through `setAnimationLoop`, which CanvasForge never calls.
  - core's realtime clock scheduler is used only by realtime clocks; the runtime's clock is manual.

The source is also checked before it is built: `scripts/check-determinism.ts` scans `src/` and `runtime/` (except `guard.ts`, which has to touch these globals).

## Verification

- `bunx vitest run --project core packages/exporter-hyperframes/test` checks the project files, the composition attributes, durations and audio against `resolveAudioSchedule`, asset naming, lane reduction against core `audioGainAt`, progress counts, the `pitch_preserved` warning, the bundled licences, the errors, byte-identical zips, and `validateHyperframeHtmlContract` of `@hyperframes/core@0.9.107` on the 2D, media and Studio demo fixtures.
- `bunx vitest run --project exporter-hyperframes` runs in headless Chromium. Exported projects are served by a test service worker and opened in an iframe, with a stand-in for `registerFrameSource`. Frames 0, 37 and 90 drawn in order and in reverse give identical pixel hashes for the 2D, media (frame-exact video and three `<audio>`) and 3D fixtures. The guard throws for every guarded API called from library code, directly or handed to `Array.map`, and a source disposed before it is ready releases its project.
- `bun run lint:hyperframes` exports the same fixtures and runs the pinned `hyperframes lint` (a devDependency, never downloaded at run time). It fails on any error.
- The S1 spike ([`docs/spikes/s1-hyperframes-frame-source.md`](../../docs/spikes/s1-hyperframes-frame-source.md)) captured frames with the real HyperFrames runtime (`hyperframes snapshot`). A full `hyperframes render` to MP4 is left to CF-404 (render pipeline and Docker image).

## Licence

MIT. Each exported project contains the runtime bundle, which includes third-party code: pixi.js, pixi-filters, zod, colord, eventemitter3, ismobilejs and parse-svg-path (MIT), earcut (ISC), tiny-lru (BSD-3-Clause), mediabunny (MPL-2.0, unmodified) and, in the 3D variant, three (MIT, with meshoptimizer's MIT decoder). The build reads that list from its metafile (packages that are tree-shaken away, such as fflate and immer, are not included) and writes their licence texts with CanvasForge's own into `runtime/LICENSES.txt` of every project; minifying drops most licence comments, so the bundle starts with a comment that points to that file. HyperFrames is Apache-2.0 and none of its code is bundled; see the repository's [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
