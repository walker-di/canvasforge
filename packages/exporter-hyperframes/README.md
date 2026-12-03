# @canvasforge/exporter-hyperframes

Exports a CanvasForge document as a [HyperFrames](https://www.npmjs.com/package/hyperframes) project (plan section 2.9). The project format targets HyperFrames **0.9.107**, and this package's tests and lint use that exact version.

## Install

```sh
npm install @canvasforge/exporter-hyperframes@next
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

Two modes:

- **Mode 1, exact** (GPU fidelity, CF-401, `exportFrameSourceProject`). HyperFrames captures a `<canvas>` that the CanvasForge renderer draws, frame by frame, through a **frame source**, so anything the editor can draw exports, including procedural elements, masks, filters, chroma key, frame-exact video and 3D.
- **Mode 2, editable** (HTML + Web Animations, CF-402, `exportEditableProject`). The document becomes positioned HTML and SVG animated by paused Web Animations (`element.animate()`), which HyperFrames seeks natively, with no CanvasForge runtime and no third-party script, so it can be edited in HyperFrames like any hand-written composition. What HTML cannot express is drawn from PNG rasters the caller supplies. See [Mode 2](#mode-2-exporteditableprojectdoc-options).

```ts
import { exportFrameSourceProject, toZip } from '@canvasforge/exporter-hyperframes';

const project = await exportFrameSourceProject(doc, {
  assets: { loadBytes: (asset) => myLoader.loadBytes(asset) }
});
const zip = toZip(project); // deterministic bytes
```

In an app built on `@canvasforge/editor`, use `editor.export.hyperframes({ mode })` (`'frame-source'`, the default, or `'editable'`; `'gsap'` is a deprecated alias of `'editable'`, kept for one release). It loads this package lazily and resolves the zip as a `Blob`. The Studio's **Export HyperFrames** button opens a dialog with the two modes ("Exact (canvas)" and "Editable (HTML + Web Animations)") and downloads `<title>.zip`.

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
- `data-no-timeline` marks a composition without a registered GSAP timeline. Without it, `hyperframes lint` asks for `window.__timelines`.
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

## Mode 2: `exportEditableProject(doc, options)`

```ts
import { exportEditableProject, planEditableExport, toZip } from '@canvasforge/exporter-hyperframes';

planEditableExport(doc); // { unsupported: [...], transitionFallbacks: [...] }, without exporting
const project = await exportEditableProject(doc, {
  assets,
  measurer, // the editor renderer's text measurer: text is laid out by core layoutText
  rasterize: async (request) => pngBytes // only needed when planEditableExport lists unsupported nodes
});
const zip = toZip(project);
```

**Deprecated names.** While it was developed, mode 2 had GSAP names; it uses the browser's Web Animations API and no GSAP. `exportGsapProject`, `planGsapExport`, `GSAP_RASTER_MAX_FRAMES` and the `Gsap*` types (`GsapExportOptions`, `GsapExportPlan`, …) are deprecated aliases of `exportEditableProject`, `planEditableExport`, `EDITABLE_RASTER_MAX_FRAMES` and the `Editable*` types for one release, and will then be removed.

Options: `assets`, `fps?`, `fonts?` (as mode 1), `measurer?` (required when the document draws text, else `measurer_required`), `rasterize?`, `rasterMaxFrames?` (default 900 per node), `signal?`, `onProgress?` (`{ phase: 'assets' | 'rasters', loaded, total }`), `onWarning?`.

The project holds `index.html` and only the files it references (`assets/<sha256>.<ext>`: fonts, images, videos, audio, recoloured SVGs and rasters). There is no `document.json` and no runtime. The same document, assets and rasters always give the same files, and `toZip` gives the same bytes.

### The composition

- `#cf-root` carries the composition id `cf-<docId>`, `data-start="0"`, the total duration, size and fps, and `data-no-timeline`: there is no GSAP timeline. One inline script creates one Web Animations animation per animated element and CSS property, over the whole document (`duration` = `data-duration`, `fill: "both"`), from a plain table of keyframes (`[element id, property, [[document ms, value, easing index?], …]]`), and pauses each. HyperFrames 0.9.107 seeks every animation of `document.getAnimations()` to the frame time, so frames can be drawn in any order. No animation ends after the document, as HyperFrames reads a duration floor from their end times. Every animation is delayed by the composition's start in the page, the sum of the numeric `data-start`s from `#cf-root` up: 0 at the top level, and the host clip's start when the project is mounted as a HyperFrames sub-composition (`data-composition-src`), since HyperFrames seeks Web Animations in host time.
- Transforms, transition progress, camera and blur strengths are registered `<number>` custom properties (`@property --cf-x { syntax: "<number>"; inherits: false; initial-value: 0 }`, `--cf-t<n>` inheriting from the stage), animated by the keyframes and read by each element's static `transform` / `clip-path` / `filter` (for example `translate(calc(var(--cf-x) * 1px), …)`). Opacity, `visibility` and widths are animated directly. An editor can change a keyframe by editing one row of the table.
- Easings are exact where CSS has the curve: `linear`, core `ease_in` / `ease_out` as `cubic-bezier(1/3, 0, 2/3, 1/3)` / `cubic-bezier(1/3, 2/3, 2/3, 1)` (core's quadratics), `ease_in_out` as those two halves split at the midpoint, and a core `cubicBezier` as the same `cubic-bezier()` (`EDITABLE_PRESET_EASINGS`). Curves CSS has no function for (`bounce`, the sine waves of loop effects) are baked as `linear()` from core's own formulas. A segment cut short by the next one or the document end keeps its curve: a `cubic-bezier()` becomes the exact sub-curve (de Casteljau) between the values at the cut, a `linear()` keeps its own breakpoints inside the cut (as a `linear()` with stop positions).
- Scenes are sibling containers (`.cf-scene` > `.cf-scene-out` > `.cf-cam`, with the background inside the camera). They are **not** HyperFrames clips: a `<video data-start>` may not sit inside a timed element (`video_nested_in_timed_element`), so the animations show and hide scenes with `visibility`, like nodes with clip windows. Instant events sit half a millisecond before the whole ms they happen at, so seeking to any frame, forwards or backwards, gives the same state. `hyperframes lint` reports no errors on the fixtures (see Verification).

### What maps to what (supported subset)

| CanvasForge | HTML / Web Animations |
| --- | --- |
| Rect / ellipse with a solid fill and no stroke | `<div>` with `background`, `border-radius` (clamped corner radius, `50%` for an ellipse) |
| Other shapes, polygons, stars, paths, gradients, strokes, dashes | inline `<svg>` in node px; linear gradients `userSpaceOnUse` on the same gradient line as exporter-svg, radial `objectBoundingBox`; miter limit 10 |
| Text | one absolutely positioned `<span>` per laid-out run at core `layoutText` positions (top = baseline − ascent, line height = ascent + descent), `white-space: pre`; backgrounds, underline (baseline + 0.08 em) and strikethrough as divs; `@font-face` rules for the document's font files |
| Image | `<img>` with `object-fit` (no crop), or the core `placeImage` frame in a clipping box (crop); tint as an `feColorMatrix` multiply |
| SVG node | `<img>` of the asset sanitised again and recoloured (CF-206), stored as its own `.svg` file; both modes draw as vectors |
| Video | muted `<video>` elements with `data-start`, `data-duration`, `data-media-start` and `data-playback-rate`, one per loop pass, cropped like an image; all sound comes from the `<audio>` elements of mode 1 |
| Audio nodes and tracks | `<audio>` elements, exactly as mode 1 (volume, fades, automation lanes, `pitch_preserved`) |
| Groups, layers | nested containers; layer and group opacity; a static group that only translates and holds a blended node is placed with `left` / `top` (no CSS transform, so no stacking context) |
| Transform (x, y, scale, rotation, skew, anchor) | a static CSS `matrix()`; when animated, nested elements in the renderer's order (position, effect offsets, effect rotations, effect scales, rotation, skew via `--cf-kx` / `--cf-ky`, scale), each a CSS transform of animated custom properties, the content box at −pivot |
| Keyframes | one keyframe pair per segment at the scene start + keyframe time; easings as above (`ease_in_out` split into two exact halves) |
| Clip windows | `visibility` jumps at the window edges (a window starting at 0 also covers the incoming transition) |
| Effects (CF-307) | the same maths as core `evalEffects`: in / out segments with core `ease_out` (exact `cubic-bezier()`), `bounce` as a 192-point `linear()` of core's curve, loops as keyframes over each repeat (`spin` a linear sawtooth, `fade` / `pulse` / `float` / `orbit` as `linear()` samples of the core sine per monotonic quarter or half period), `typewriter` as one span per grapheme shown when core's count reaches it, run backgrounds and underline / strike bars hidden until the run's first grapheme and then `width × kept / total` graphemes wide (core `truncateLayout`) |
| Filters | `filter: url(#…)` with an SVG filter: blur (σ = 1.39 × strength, the exporter-svg calibration; a keyframed strength is a CSS `blur()` of an animated `--cf-b<i>` between the SVG filters before and after it, since Web Animations cannot animate SVG attributes), colour adjustments and colour matrices (exact `feColorMatrix`), drop shadow (`feDropShadow`, σ = 1.33 × blur + 1); the filter region covers the content, for a group whose children move the union of their bounds over the whole scene (the browser crops filter output to the region) |
| Blend modes | `mix-blend-mode` (`add` → `plus-lighter`); blends a group or layer isolates are listed (see below) |
| Masks | `clip-path: path(…)` of the target's fill outline in the masked node's parent px (`evenodd` with a large outer box for inverse masks), when the target has a fill and no stroke, no clip window and does not move relative to the masked node's parent |
| 2D transitions | CSS on the scene containers driven by `--cf-t<n>` (animated with core `transitionEasing`): crossfade and zoom opacity / scale, fade to colour via an overlay painted over both scenes, slide translate, wipe `inset()` / diagonal `polygon()` and iris `circle()` placed at the renderer's 50 % soft-edge point |
| 3D transitions | `cube3d`, `flip3d` and `door3d` as `perspective(1.5 × max(W, H))` + `rotateY` (cube faces about the frame centre; door: the outgoing scene written twice, each copy clipped to one half and hinged on its frame edge, above the still incoming scene through `z-index`) with the renderer's `1 − 0.3 (1 − cos θ)` shading as `brightness()`. The second copy has ids of its own (`cf-door-…`) and the same animations, so the outgoing scene's DOM (and its videos) is doubled for the whole scene |
| Scene camera | the core `cameraTransform` as a static matrix, or `--cf-cx/cy/cw/ch` animated between camera keyframes |

### Fallbacks

`planEditableExport(doc)` lists what the composition cannot express. Hidden nodes, hidden and guide layers, mask targets and audio nodes are never listed, and the outermost unsupported node is listed for a subtree.

| Reason | Nodes |
| --- | --- |
| `model3d` | 3D nodes |
| `procedural` | charts, particles, spectrum |
| `chroma_key` | nodes with a non-neutral chroma key filter |
| `mask` | masks `clip-path` cannot follow (stroked or unfilled targets, targets with clip windows, targets or groups that move); one PNG when the target is only stroked or unfilled and nothing moves, else one per frame |
| `media_size` | cropped videos whose asset has no width and height |

With `rasterize`, each one is drawn from PNGs. `rasterize({ sceneId, nodeId, localMs, box, mask, reasons, doc })` (`doc` is the document passed in, template resolved, with its own asset sources, not the project's `assets/…` paths) must draw the node alone like renderer-pixi `NodeRasterizer.rasterize`: without its transform, opacity, blend mode, clip window and effects, with its filters, so that the image covers `box` (node px, grown by the filters' reach). The composition still applies the node's transform, opacity, effects and visibility around the image, so a rasterized node keeps moving with its keyframes. A node whose content does not change gets one PNG. A node whose content changes (3D with motion, procedural, video, a blur with keyframes, groups holding animation, masks whose target or groups move) gets one PNG per output frame of its visible span, consecutive identical scene times merged, at most `rasterMaxFrames` (then evenly strided), each shown by HyperFrames as a timed `<img class="clip">`. For `mask`, the request carries the target placed in the node's own px, so the raster includes the mask. PNG frames were chosen over a WebM per node because CF-305 encodes opaque video and VP9 alpha through HyperFrames' FFmpeg is unverified. Assets only rasterized or 3D nodes use are not loaded or written.

Without `rasterize`, a document with unsupported nodes fails with `HyperFramesExportError` code `unsupported`; its `unsupported` field lists the nodes and reasons. `glitch` transitions are drawn as crossfades and reported in `transitionFallbacks` and as a `transition_fallback` warning; rasterized nodes are reported as a `rasterized` warning (`nodeIds`). Blended nodes inside a group or layer whose element is a CSS stacking context (a transform other than a static translation, animation, opacity below 1, a blend mode or mask `clip-path` of the group; a layer's opacity below 1) are listed in `blendIsolated` (`{ nodeId, sceneId, isolatedBy }`) and reported as a `blend_isolated` warning: CSS blends them only with that element's content, the renderer with everything behind (a rasterized image would blend the same way, so they are not rasterized; a filtered group isolates in both and is not listed).

### Differences from the editor

- CSS opacity on a group or layer isolates it (children composite first, then fade together); Pixi multiplies the alpha into each child. Overlapping children of a half-transparent group look different.
- A blend mode inside a group or layer that is a CSS stacking context blends only with that element's content (listed in `blendIsolated`).
- `door3d` doubles the outgoing scene's DOM (two copies, one per door).
- Behind the scenes the root is opaque black, as in a mode 1 render (the canvas is opaque): it shows where a 3D transition leaves the frame uncovered. The editor stage shows that area as transparent.
- Wipe and iris edges are hard (the renderer has a 3 px soft edge); the edge sits at the soft edge's midpoint.
- A video is not shown during its scene's incoming transition (the scene's time-0 frame is drawn by the renderer); it starts with its scene.
- Text is drawn by the browser's DOM text, positioned by the same layout: glyph rasterisation differs slightly from Pixi's canvas text, by platform.
- Typewriter reveals whole graphemes; drop shadows assume an output scale of 1; an SVG node in `texture` mode is drawn as a vector.
- Rasterized nodes are images: not editable as HTML, and drawn at 1 device px per node px by the editor.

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
- `bunx vitest run --project core packages/exporter-hyperframes/test/editable.test.ts` (mode 2) checks the DOM of every node type, replays the keyframe table with an independent implementation of the CSS easings and compares each animated node's composed matrix and opacity with core `resolveNodeState` / `localMatrix` (keyframes, skew, in / out / loop effects incl. clip windows, bounce), the CSS easings against core `ease` / `cubicBezier`, segments cut short by the document end (steep and overshooting cubic-béziers to a thousandth against core, a cut `bounce` equal to the uncut one), the keyframed-blur filter chain (order, regions, `@property`, sigma track), the keyframe-list format, no discrete jump on a frame time, the deprecated aliases, clip-window, scene and transition timing, the fade-colour overlay order, door3d halves and stacking, typewriter bars against `truncateLayout`, filter regions of moving groups, blend isolation, unsupported detection and the typed error, the rasterize requests (static, per frame, masked, static masks once, the request document's own sources), video passes, determinism and `validateHyperframeHtmlContract` on the mode 2 fixtures.
- `bunx vitest run --project exporter-hyperframes packages/exporter-hyperframes/test/editable.browser.test.ts` serves a mode 2 project, checks that every animation is paused and ends with the document, seeks `document.getAnimations()` as HyperFrames does, compares the browser's computed transform and opacity of every animated node with core's sampler at 78 frames in shuffled order (keyframes with every easing, bounce and elastic-like overshoot curves, loops, cubic-béziers the document end cuts short), compares a keyframed blur with the one-filter static blur of the same strength, screenshots the iframe and compares it with the Pixi render of the same document time: SSIM at least 0.95 at six times of the supported-subset fixture (wipe and cube transitions, camera, typewriter, blend, mask; above 0.99 on macOS) for the 2D fixture with its chart drawn by `createNodeRasterizer`, inside every drawn transition kind (crossfade, fade to colour past its midpoint, slide left / up / diagonal, zoom, iris, wipe down, flip3d, door3d) and for a multiply node in a translated group over a lower layer. The threshold leaves room for per-platform text rasterisation.
- `bun run lint:hyperframes` exports the same fixtures, and as mode 2 the supported-subset fixture, the media fixture and the Studio demo (with a stub `rasterize`), and runs the pinned `hyperframes lint` (a devDependency, never downloaded at run time). It fails on any error.
- The S1 spike ([`docs/spikes/s1-hyperframes-frame-source.md`](https://github.com/walker-di/canvasforge/blob/main/docs/spikes/s1-hyperframes-frame-source.md)) captured frames with the real HyperFrames runtime (`hyperframes snapshot`). Full `hyperframes render` runs to MP4 are in CF-404's `render-server-docker` CI job: `packages/render-server/test/docker/hyperframes-fixtures.test.ts` exports the six fixtures `lint:hyperframes` lints (mode 1 and mode 2) and renders each inside the render image, in a container started with `--network none`, then checks an h264 stream of the right size, frame count and duration, the AAC audio of the media fixtures, and frames that are neither blank nor frozen (first passed in run 47114069222). A local `png-sequence` render of the mode 1 2D and mode 2 editable fixtures is in `packages/render-server/test/hyperframes-render.test.ts`.

## Licence

MIT. Each exported project contains the runtime bundle, which includes third-party code: pixi.js, pixi-filters, zod, colord, eventemitter3, ismobilejs and parse-svg-path (MIT), earcut (ISC), tiny-lru (BSD-3-Clause), mediabunny (MPL-2.0, unmodified) and, in the 3D variant, three (MIT, with meshoptimizer's MIT decoder). The build reads that list from its metafile (packages that are tree-shaken away, such as fflate and immer, are not included) and writes their licence texts with CanvasForge's own into `runtime/LICENSES.txt` of every project; minifying drops most licence comments, so the bundle starts with a comment that points to that file. HyperFrames is Apache-2.0 and none of its code is bundled. Mode 2 projects contain no third-party code and load no third-party script: they animate with the browser's Web Animations API, which HyperFrames seeks natively. See the repository's [THIRD_PARTY_NOTICES.md](https://github.com/walker-di/canvasforge/blob/main/THIRD_PARTY_NOTICES.md).
