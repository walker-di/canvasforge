# ADR-0001 — Rendering architecture

## 1. Metadata

| Key | Value |
|---|---|
| ID | ADR-0001 |
| Status | Accepted (2026-11-29) |
| Supersedes | Draft ADR-001 v1.3 (proposed, 2026-11-26) |
| Related documents | [Product requirements](../prd.md), [Implementation plan](../implementation-plan.md) |

Where this record and the implementation plan disagree, the implementation plan wins. Results of the spikes named below are recorded in `docs/spikes/` and, where they change a decision, in this file.

## 2. Context and problem

We need a Canva-style design and video editing library that supports multiple pages (slideshows), video import and composition with audio, two-way SVG, inline rich text and 3D models, holds 60 FPS in the browser, and renders the same picture on the server.

We reviewed the main 2D/WebGL rendering ecosystems in JavaScript to see whether one could be adopted directly:

- [Konva.js](https://konvajs.org/docs/index.html) has an excellent layered architecture, official declarative bindings and a light [Node.js setup](https://konvajs.org/docs/nodejs/nodejs-setup). It runs on plain Canvas 2D (no WebGL for heavy filters or video), and has no inline text editing and no native SVG export.
- [Fabric.js](https://www.fabricjs.com/) ships ready-made interactive controls, inline rich text, WebGL filters and two-way SVG (`toSVG`). It has no official bindings for modern UI frameworks, no timeline or video architecture, and depends on node-canvas + jsdom on the server.
- [PixiJS v8](https://pixijs.com/8.x/guides/getting-started/intro) is the GPU rendering engine (WebGL2/WebGPU) that suits video, filters and hundreds of simultaneous elements. It is a low-level renderer: it brings no editing gizmos, no editable inline text, no document JSON serialisation, no SVG export and no server video pipeline.

The decision therefore has to combine the graphics performance of PixiJS v8 with the structural patterns of Konva.js and the editing and vector features of Fabric.js.

## 3. Decision (nine pillars)

### 3.1 Pillar 1 — Canonical model decoupled from the renderer (single source of truth)

Every project is one **immutable, versioned JSON scene graph** defined in `@canvasforge/core`, hierarchical in the Konva.js manner: `CFDocument > Scene[] > Layer[] > Group / Node`. Node types are `group`, `shape`, `path`, `text`, `image`, `svg`, `video`, `audio`, `model3d` and `procedural`.

- The schema is written once as zod schemas; TypeScript types are inferred from it and a JSON Schema file is generated from it. `schemaVersion` is `'1.0'`.
- All time values are **integer milliseconds**. Frame time is `t = floor(frame) * 1000 / fps`, which removes floating-point drift.
- State changes go through a store built on Immer patches (`produceWithPatches`); history is a list of patches and their inverses.
- `core` has no DOM, PixiJS or Three.js dependency.

PixiJS is strictly a **projection target** (`@canvasforge/renderer-pixi`), never the source of truth.

Benefits: a framework-free editor controller (`@canvasforge/editor`) with thin Svelte and React bindings, undo/redo through immutable patches, and compilation of the same JSON to other targets (SVG, PDF, HyperFrames) without reading the GPU framebuffer.

### 3.2 Pillar 2 — Interactive graphics engine on PixiJS v8 (WebGL by default)

We adopt `pixi.js` `^8.23.0` with the WebGL renderer as the stable default and WebGPU as an opt-in preference. The Pixi `CanvasRenderer` is not used, on the client or on the server.

- Each logical `Layer` maps to a `Container` with `isRenderGroup: true`, which gives per-layer caching and isolation inside a single WebGL context and stays clear of the browser limit of 16 contexts.
- The renderer never runs a ticker. Every frame is an explicit `renderAt(ms)` call, in the editor and in export alike.
- The display tree is synchronised from store patches, touching only the nodes that changed.
- Scene transitions render the outgoing and incoming scenes to two render textures and composite them with one full-screen pass. A transition belongs to the incoming scene and plays over the tail of the outgoing scene, so the total duration is the plain sum of scene durations.

### 3.3 Pillar 3 — Server rendering: HyperFrames producer in a container, plus an SVG fast path

Server rendering lives in `@canvasforge/render-server` and has two tracks.

1. **Primary track — full parity (MP4/WebM video and raster stills).** The document is exported as a HyperFrames project (Pillar 7, mode 1) and rendered by `@hyperframes/producer`: headless Chrome driven with `beginFrame`, and FFmpeg for encoding and audio mixing. The page inside Chrome runs the same PixiJS renderer as the editor, so parity is structural rather than the result of keeping two renderers aligned. Stills are captured through the same Chrome path. The whole pipeline runs in a container.
2. **Fast path — no browser (SVG only).** SVG export runs in pure Node.js straight from the canonical JSON through `@canvasforge/exporter-svg`, with an OpenType-based text measurer (target below 50 ms per page). This is the only output with a no-browser path. There is no `skia-canvas` or Pixi `CanvasRenderer` path for thumbnails or anything else.

PDF on the server is built from the per-scene SVG.

Supporting decisions:

- **Input is a self-contained bundle.** A render job is a `.cfz` file (a stored zip with `document.json` and `assets/`). The server rejects any document that references a URL outside the bundle, and the container runs with outbound network access disabled. This is the SSRF control: the attack surface is removed, not filtered.
- **Video assets are transcoded first.** Headless Chrome builds may lack proprietary codecs, so the pipeline transcodes every video asset to VP9/Opus WebM at a constant frame rate before rendering. Spike S3 only decides whether that step can be skipped.
- **No custom capture stack.** We do not build a Playwright pool, an FFmpeg wrapper or a job queue of our own; the HyperFrames producer already does capture and encode.
- **One job per process.** The bundled HTTP server accepts one render at a time; scaling is one container per job.
- **Reference deployment.** `apps/render-worker` is a Cloudflare Worker with one Durable Object per job that starts a container through `ctx.container` (the deprecated `Container` class from `@cloudflare/containers` is not used), reads the bundle from object storage and writes the result back. Requests to it are HTTPS with an HMAC-SHA256 signature header. The library itself runs on any host with Node 22, Chromium and FFmpeg; a GPU container service is the documented fallback behind the same job API.

### 3.4 Pillar 4 — Deterministic video pipeline (preview vs. export)

- **Real-time preview in the editor:** one media element per visible video node, kept within a small tolerance of a master `TimelineClock` (play/pause, trim in/out, speed, scene transitions) and fed to PixiJS as a video texture. Audio runs through a Web Audio graph with one gain node per clip for volume and fades. Real-time mode of the clock is the only place where `requestAnimationFrame` may appear.
- **Exact mode (export, and scrubbing while paused):** `mediabunny` decodes the exact frame for a timestamp (`VideoSampleSink`), and the frame is uploaded as a GPU texture.
- **Client-side export:** `mediabunny` `Output` with `VideoSampleSource` and `AudioBufferSource` over WebCodecs. Each frame is rendered at its exact time and handed to the encoder with back-pressure. Audio is mixed offline and loudness-normalised. `MediaRecorder` is not used anywhere: it drops frames and is not deterministic. The earlier idea of separate `mp4-muxer` / `webm-muxer` packages is replaced by `mediabunny`.
- **Server-side export:** Pillar 3. The same frame source is seeked deterministically by the HyperFrames producer, and FFmpeg does the final muxing of video and audio.

### 3.5 Pillar 5 — Hybrid SVG strategy (two-way import and export)

- **Import.** A preflight classifies each file after sanitising it:
  - *Vector mode* (`mode: 'vector'`): `Graphics().svg()` for icons and simple shapes that need unlimited zoom and dynamic recolouring. It is chosen **only** when the SVG stays inside the subset the PixiJS parser supports. Files that use `transform`, `<style>`, `<text>`, clip paths, masks, filters, patterns, embedded images, `gradientTransform` or dashed strokes, or that are very large, do not qualify.
  - *Texture mode* (`mode: 'texture'`): everything else is rasterised to a high-resolution texture (within 4096 x 4096).
  - In both modes the **original SVG XML** is kept as an asset of the document.
- **Export (`toSVG`).** PixiJS does not export SVG, so `@canvasforge/exporter-svg` serialises the canonical JSON to clean SVG: the preserved original SVGs, vector primitives, gradients, masks, text positioned from the shared layout (or outlined to paths) and images. This recovers the main advantage of Fabric.js.

### 3.6 Pillar 6 — Inline rich text and interactive controls (Fabric.js inheritance)

- **Rich text.** One layout module in `core` produces positioned lines and runs for a `text` node. PixiJS draws that layout with `Text` and tagged styles, with its own wrapping switched off; the SVG and PDF exporters draw from the same layout. This is the only way to get identical line breaks on every target. `HTMLText` is not used.
- **Editing.** While a text node is being edited, a visible `contenteditable` overlay positioned with the node's transform matrix takes typing, selection, clipboard and the operating system's IME; the GPU node is hidden, and the result is applied to the document on commit.
- **Transform gizmos and interaction.** `@canvasforge/interaction` draws handles, marquee and guides as a DOM/SVG overlay positioned over the canvas, outside the PixiJS tree. The overlay can never leak into an export and stays crisp at any zoom. It provides scale, rotation, skew, crop, multi-selection and snapping guides, which is the ready-made experience of Fabric.js.

### 3.7 Pillar 7 — Native HyperFrames compatibility (server rendering and interoperability)

[HyperFrames](https://github.com/heygen-com/hyperframes) (Apache-2.0) implements deterministic rendering through headless Chrome (`HeadlessExperimental.beginFrame`) and FFmpeg. It is the server render runtime of CanvasForge (Pillar 3), so we do not maintain a capture and encode stack of our own. `hyperframes` and `@hyperframes/*` are pinned to an exact version (`0.9.107` at the start) and bumped on purpose only.

`@canvasforge/exporter-hyperframes` produces two kinds of project from the canonical JSON:

1. **Mode 1 — GPU fidelity (frame source).** The export is a project folder with `index.html`, `document.json`, a prebuilt single-file CanvasForge runtime and the assets as files (never inlined). The root element carries the composition contract (`data-composition-id`, `data-start`, `data-duration`, `data-width`, `data-height`, `data-fps`) and `data-no-timeline`. The page registers the PixiJS canvas with:

   ```js
   window.__hyperframes.registerFrameSource({
     element,                       // the canvas
     ready,                         // resolves when renderer, fonts and assets are loaded
     render: async (sourceTime) => { await renderer.renderAt(Math.round(sourceTime * 1000)); },
     dispose: () => renderer.destroy(),
   });
   ```

   We do **not** implement a custom `FrameAdapter` (`init` / `seekFrame` / `destroy`): that interface is experimental and a page has no way to register one, while frame sources are the documented hook. Audio clips and unmuted video nodes are emitted as media elements with HyperFrames timing attributes so that FFmpeg mixes them. Elements carry `class="clip"`; `data-track-index` is display-only, and paint order is set with CSS `z-index`.
2. **Mode 2 — editable (HTML + CSS + Web Animations).** The supported subset is compiled to DOM animated by paused Web Animations (one `element.animate()` per element and property, created paused by an inline script, `fill: 'both'`), which HyperFrames seeks through its Web Animations adapter; the root carries `data-no-timeline`, nothing registers in `window.__timelines` and no third-party script is loaded. The result can be edited in HyperFrames Studio, handled by agents and embedded with the HyperFrames player. (Amended 2026-12-03, CF-402: this record first chose one paused GSAP timeline registered in `window.__timelines[id]`; the owner chose a licence-free runtime instead.) Nodes outside the subset (3D, procedural, chroma key, masks other than rectangle or ellipse) become pre-rendered clips when the caller supplies a rasteriser; otherwise the export fails and lists the offending node ids.

**Determinism contract for the runtime:**

- No ticker and no `requestAnimationFrame` in render mode.
- No `Date.now()`, `performance.now()` or unseeded `Math.random()`; the render-mode runtime build throws if library code calls them. The only random source in render paths is a seeded generator.
- Fonts and textures are loaded before frame 0 (`ready`).
- Frames can be requested in any order and give identical output.

### 3.8 Pillar 8 — 3D integration (Three.js + PixiJS v8 + HyperFrames)

- **Engine and formats.** Three.js in `@canvasforge/renderer-3d`, as a peer dependency `three` `>=0.185.0 <0.190.0`. Primary support for glTF 2.0 / GLB through `GLTFLoader` with meshopt always available, Draco and KTX2 only when the host passes decoder paths, Wavefront `.obj` through `OBJLoader`, and built-in primitives and mockups. The package is loaded lazily, on first use of a 3D node.
- **Composition with PixiJS, phase 1 (the decision).** **One** `THREE.WebGLRenderer`, shared by all `model3d` nodes, renders on an `OffscreenCanvas`. For each 3D node and frame it is drawn and the result is **copied into a PixiJS texture** shown by an ordinary sprite, handed over as an `ImageBitmap` with `transferToImageBitmap`. Canvas sizing (CF-308): by default (`'auto'`) a software rasteriser resizes the canvas to each node (`'fit'`), and a GPU keeps it at the largest held node's size, draws each node into its corner (viewport and scissor) and copies that corner into a 2D `OffscreenCanvas` of the node's size (`'shared'`), since resizing a WebGL canvas waits for the GPU. This gives free z-ordering between 2D and 3D, PixiJS filters and masks on 3D content, and normal transform gizmos. There is no pool of renderers and no renderer per node, because of the 16-context limit.
- **Phase 2 (conditional).** A shared GL context between PixiJS and Three.js, with Three rendering to a render target wrapped by a PixiJS `ExternalSource` (zero copy), is adopted **only if spike S2 passes**: correct z-order between 2D and 3D, PixiJS filters applied to the 3D sprite, and no GL state leaks over 1,000 frames. If the spike fails, phase 1 stays.
- **Determinism.** All 3D animation (three-axis rotation, auto-spin, glTF clips) is a pure function of scene time: `mixer.setTime(localMs / 1000)` and closed-form rotation. No clocks. Rendering a time after another time equals rendering it cold.
- **Server.** 3D nodes render inside the same headless Chrome page as everything else (Pillar 3).

### 3.9 Pillar 9 — Multi-view projection: Editor, Board, Ekonte and Animatic

- **Semantic extension of the canonical schema (`Scene.storyboard`).** Instead of a separate pre-production tool, each `Scene` may carry an optional `storyboard` block (`cutNumber`, `shotSize`, `cameraAngle`, `cameraMove`, `action`, `dialogue`, `sound`, `telop`), inspired by the [AI Maker Lab Storyboard](https://ai-maker-lab.com/storyboard), which runs on this engine.
- **Four projections of the same source of truth:**
  - *Editor canvas (PixiJS + Three.js):* spatial and layer editing of the nodes of a cut.
  - *Board (grid of cuts):* cards with configurable density, filters for visible fields, time in seconds or seconds+frames notation (for example `3+12` at 24 or 30 fps) and live thumbnails extracted from the renderer.
  - *Ekonte:* the vertical Japanese table (CUT, PICTURE, ACTION/CAMERA, DIALOGUE/SE/BGM, TIME), tuned for print and PDF for script and direction review.
  - *Animatic:* deterministic playback on the `TimelineClock`, showing each cut with dialogue/voice-over captions, SE/BGM notes and telop, which connects pre-production directly to MP4 and HyperFrames export.
- Headless helpers live in `@canvasforge/storyboard`; the view components live in `@canvasforge/svelte`.

## 4. Alternatives considered

| Alternative | Pros | Cons / reason for the outcome |
|---|---|---|
| **(1) Adopted architecture.** Canonical JSON core + PixiJS v8 + HyperFrames producer (headless Chrome + FFmpeg) in a container + pure-Node SVG serialiser | Structural visual parity on the server (same renderer code), 60 FPS with WebGL2/WebGPU, rich editing, deterministic video export and clean vector SVG with no coupling to the renderer. | **Adopted.** Higher initial architectural complexity; server renders cost CPU and memory per job, and software WebGL is slow. |
| **(2) Plain Konva.js** + skia-canvas | Simple architecture, declarative bindings ready, light server rendering in pure Node.js with no headless browser. | **Rejected.** Canvas 2D performance is not enough for complex compositions; no native video with shaders; no SVG export. |
| **(3) Plain Fabric.js v7** + fabric/node | Interactive controls ready, excellent `toSVG`, rich text editing built in. | **Rejected.** No timeline or video architecture; node-canvas + jsdom on the server with rendering differences; no native bindings for modern UI frameworks. |
| **(4) PixiJS v8 in pure Node.js** (`CanvasRenderer` / skia-canvas, no browser) | Very fast server rendering with no headless Chrome to start. | **Rejected.** The canvas renderer is experimental and has no real filters; blend modes and text do not match the client, so parity is lost. Also dropped as an optional thumbnail path. |
| **(5) Custom capture stack** (Playwright browser pool + FFmpeg wrapper + job queue) | Full control over capture and encoding. | **Rejected.** The HyperFrames producer already does deterministic capture and encode; a custom stack duplicates it. Kept only as the fallback if spike S1 fails. |

Row 5 was the primary track of the original draft; it is listed here because the accepted decision replaces it.

## 5. Consequences, risks and mitigations

- **Cost of headless Chrome on the server; software WebGL is slow for filters and PBR.**
  - *Mitigation:* one job per container; default limits of 1080p, 30 fps and 180 seconds; a wall-clock timeout; simple requests go to the pure-Node SVG fast path. Spike S4 measures time and cost. A GPU container service is the documented fallback behind the same job API.
- **GPU memory pressure in long slideshows and with several videos.**
  - *Mitigation:* a reference-counted asset cache; textures of scenes more than one away from the current scene are destroyed; a hard cap of two live video decoders; context loss is handled by rebuilding from the document.
- **Font and text metric differences between client and server.**
  - *Mitigation:* a mandatory font manifest in the document; the server uses the same font files from the bundle; fonts are loaded before frame 0; falling back to a system font is an error during export; one shared layout module decides line breaks (spike S5 verified it: a conditional pass, line breaks match on all 20 fixtures).
- **WebCodecs not available or not able to encode in a given browser.**
  - *Mitigation:* a capability check (`canExport()`); when it is false, hosts offer server rendering.
- **Headless Chrome may not decode H.264.**
  - *Mitigation:* the transcode-to-WebM step is part of the server pipeline from the start.
- **HyperFrames is pre-1.0 and changes often.**
  - *Mitigation:* an exact version pin; the exporter package isolates the contract; `hyperframes lint` and a real render run in CI on every bump. If the frame-source route had failed (spike S1), frames would be captured with the HyperFrames engine directly, or with Playwright + FFmpeg; S1 passed, so this fallback is not needed.
- **Weight of 3D models and GPU memory.**
  - *Mitigation:* import limits (file size, textures downscaled to 2048 px, triangle count); explicit disposal of geometries, materials, textures, render targets and animation mixers; a single shared 3D renderer so the WebGL context limit is never approached.
- **Two renderers sharing a frame (phase 1 of Pillar 8) cost one texture copy per 3D node per frame.**
  - *Mitigation:* accepted as the known-good path; phase 2 removes the copy if spike S2 passes.
- **Bundle size for hosts.**
  - *Mitigation:* `core` does not pull PixiJS; the 3D package and the editor are designed to be loaded with dynamic `import()`.

### Spikes that can change details of this record

S1 and S5 are resolved: S1 passed (the 150-frame MP4 in GitHub Actions run 46886792788 on ce85edb; [note](../spikes/s1-hyperframes-frame-source.md)), so its fallback is not needed; S5 is a conditional pass (line breaks match on all 20 fixtures, one kerning fix is a renderer follow-up; [note](../spikes/s5-text-parity.md)), so its fallback is not needed. S2, S3, S4 and S6 are open (S6 has its method and CI bench; the reference-machine runs are open).

| Spike | Question | Fallback if it fails |
|---|---|---|
| S1 (passed) | A PixiJS canvas as a HyperFrames frame source renders with identical frames for out-of-order seeks | Capture frames with the HyperFrames engine directly, or Playwright + FFmpeg |
| S2 | Zero-copy Three.js to PixiJS through a shared GL context and `ExternalSource` | Phase 1 of Pillar 8 stays |
| S3 | Video decode inside headless Chrome for H.264 and VP9 | Transcode step stays mandatory |
| S4 | Container render end to end, with time and cost recorded | GPU container service behind the same job API |
| S5 (conditional pass) | Text line-break parity between PixiJS and SVG | PixiJS draws text from the SVG rasterisation of the same layout |
| S6 | 500 nodes and two 1080p videos at 60 FPS | Render-group caching per static layer, culling |

## 6. Changes from the original draft

The draft (ADR-001 v1.3) was written before the dependencies were checked against their current documentation. The accepted record differs in these points:

- **HyperFrames GPU mode.** The draft implemented a HyperFrames `FrameAdapter` (`init` / `seekFrame` / `destroy`). There is no way to register a custom adapter in a page. We use `registerFrameSource({ element, ready, render(sourceTime), dispose })` on a host with `data-no-timeline`.
- **Composition contract.** The draft treated `data-track-index` and `class="clip"` as contract. They are display-only or recommended; paint order is CSS `z-index`. We emit `class="clip"` and drive order with `z-index`.
- **Versions.** PixiJS 8.16 and Three.js r128 became `pixi.js` `^8.23.0` and `three` `>=0.185.0 <0.190.0` (peer).
- **SVG vector mode.** The draft assumed `GraphicsContext.svg()` gives editable vectors for any imported SVG. The parser has no `transform`, dashes, `<style>`, text, clip, mask or `gradientTransform`. Vector mode is used only when a preflight says the file is inside the supported subset; otherwise texture mode. The original XML is always kept.
- **Client video export.** WebCodecs with `mp4-muxer` / `webm-muxer` became `mediabunny`. The prototype's `MediaRecorder` WebM export is removed; export is deterministic only.
- **Server render engine.** A Playwright pool + `fluent-ffmpeg` + BullMQ render server became the exported HyperFrames project rendered by `@hyperframes/producer` in a container.
- **Server thumbnails.** `skia-canvas` + Pixi `CanvasRenderer` is dropped. Server stills go through the same Chrome path; only SVG has a no-browser fast path.
- **3D renderers.** A pool of offscreen `THREE.WebGLRenderer`s, one per 3D node, became one shared 3D renderer for all `model3d` nodes, copied into a PixiJS texture; the shared-context route is conditional on a spike.
- **Container API.** The deprecated `Container` class from `@cloudflare/containers` became a Durable Object using `ctx.container` in the reference deployment.
- **Tooling and libraries.** pnpm + Turborepo became Bun workspaces; zod + `fast-json-patch` became zod 4 (which also generates the published JSON Schema) and Immer patches.
- **Scene shape.** The prototype's flat `nodes[]` per scene is replaced by the hierarchical `Scene > Layer > Group > Node` schema; no prototype importer is needed.

Further differences that come from the body of the implementation plan rather than its corrections table:

- **Time units.** The draft used `t = floor(frame) / fps` in seconds. The document now stores integer milliseconds and uses `t = floor(frame) * 1000 / fps`.
- **Transition timing.** A transition belongs to the incoming scene and plays over the tail of the outgoing scene.
- **Bindings.** "React/Vue bindings" became a framework-free controller with Svelte and React bindings.
- **Text.** `HTMLText` is not used; one shared layout module feeds PixiJS, SVG and PDF.
- **Interaction overlay.** The draft's `OverlayLayer` inside the PixiJS tree became a DOM/SVG overlay above the canvas.
- **SSRF.** URL allow/deny filtering became self-contained `.cfz` bundles and a container without outbound network access.
- **Schema source of truth.** The plan said "zod first, types inferred". Milestone 1 keeps hand-written TypeScript types (with the JSDoc users read) and declares the zod schema as `z.ZodType<CFDocument>`, so a schema whose output drifts from the types fails to compile. The published JSON Schema is still generated from zod.
