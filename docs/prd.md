# CanvasForge — Product Requirements

Functional and technical requirements for CanvasForge, an open-source engine for multi-page design and video editing with rendering parity between the browser and the server.

## 1. Document metadata

| Field | Value |
|---|---|
| Product | CanvasForge — open-source design and video editor engine, published as `@canvasforge/*` |
| Revision | English edition of draft v1.3 (HyperFrames + 3D + Storyboard/Ekonte), revised 2026-11-29 to match the approved implementation plan |
| Licence | MIT |
| Release stage | Beta at launch |
| Related documents | [ADR-0001 — Rendering architecture](./adr/0001-rendering-architecture.md), [Implementation plan](./implementation-plan.md) |

Where this document and the implementation plan disagree, the implementation plan wins.

---

## 2. Product vision and problem

### 2.1 Goal

Build a reusable, Canva-style visual editing library that produces both static multi-page designs (slideshows, presentations, carousels) and dynamic video compositions with imported clips, rich text, SVG vector elements, 3D models and visual effects.

The engine must run at a steady **60 FPS** in the browser on GPU-accelerated rendering with [PixiJS v8](https://pixijs.com/8.x/guides/getting-started/intro), and must keep rendering parity on the server for headless batch export of images (PNG/JPEG), vectors (SVG), PDF files and video (MP4/WebM).

Parity is structural: the server renders video and raster stills by running the same PixiJS renderer inside headless Chrome, driven frame by frame. It is not a second implementation of the renderer.

CanvasForge powers the [AI Maker Lab Storyboard](https://ai-maker-lab.com/storyboard).

### 2.2 Market gap

Engineering teams face an architectural dilemma when building a modern visual editor for the web:

1. **Konva.js** offers a clean layered model, a tidy scene abstraction and working declarative bindings, plus a light [Node.js setup](https://konvajs.org/docs/nodejs/nodejs-setup). It has no built-in inline rich text editing and no vector SVG export.
2. **Fabric.js** offers excellent on-canvas controls (transform gizmos), mature rich text and two-way SVG import/export. It has no official declarative bindings for modern UI frameworks, depends on the heavy jsdom for server-side use, and degrades sharply in scenes with many animations or several simultaneous videos.
3. **No unified engine.** Neither library provides a multi-track video timeline, multi-page/slideshow management, deterministic history through patches, or a dedicated headless pipeline for server-side video export.

CanvasForge closes that gap by combining the interactive editing experience of Fabric.js and the reactive state model of Konva.js on top of the high-performance GPU rendering of PixiJS v8.

---

## 3. Inheritance principles (Konva.js + Fabric.js on PixiJS v8)

| Origin | Inherited characteristic | How CanvasForge implements it |
|---|---|---|
| [Konva.js](https://konvajs.org/docs/index.html) | Hierarchical scene graph with clean separation of concerns. One-way declarative state. Architecture that suits fast headless execution. | The scene tree is strictly `CFDocument > Scene > Layer > Group > Node`. A framework-free controller (`@canvasforge/editor`) is wrapped by thin bindings for Svelte (`@canvasforge/svelte`, full Studio UI) and React (`@canvasforge/react`, stage and hooks); UI code never mutates render objects directly. `@canvasforge/core` has no DOM, PixiJS or Three.js dependency. |
| [Fabric.js](https://www.fabricjs.com/) | Ready-made interactive transform gizmos. Inline rich text editing. Two-way SVG serialisation. | Interactive overlays for scale, rotation, skew, non-destructive crop, magnetic snapping and marquee multi-selection. Inline text editing on the canvas with per-character and per-paragraph styles. SVG import plus a canonical `toSVG()` exporter that works from the JSON document, never from pixels. |
| [PixiJS v8](https://pixijs.com/8.x/guides/components/renderers) | High-performance 2D WebGL/WebGPU rendering. Managed media textures. | `pixi.js` `^8.23.0`. WebGL is the default renderer; WebGPU is an opt-in preference. Video frames reach the GPU through Pixi texture sources. Server rendering runs the same renderer in headless Chrome; there is no Node canvas or Pixi `CanvasRenderer` path. |

---

## 4. Personas and main use cases

### Persona A — SaaS developer / SDK integrator

- **Profile:** full-stack or front-end engineer who has to add editing and media generation to a web application (React, Svelte, or any other framework through the framework-free controller).
- **Use cases:**
  - Embed a complete visual editor in the client application with a customisable interface.
  - Server-side automation: receive a JSON payload with dynamic data (name, profile photo, product price) and trigger headless batch renders, for example 500 static banners (PNG/JPEG) or promotional MP4 videos.

### Persona B — content creator / end designer

- **Profile:** end user of the host application who builds visual pieces without programming knowledge.
- **Use cases:**
  - Create multi-page corporate presentations (slideshows) or carousels for social networks.
  - Compose short videos from imported clips (MP4/WebM), audio tracks, recolourable SVG graphics and animated titles with custom fonts.
  - Work with a real-time 60 FPS preview, precise on-canvas manipulation and fast export in the browser.

---

## 5. Functional requirements (RF)

### 5.1 Multi-page document and slideshow model

#### RF-01: Multi-page / scene structure

- **Description:** the root document (`CFDocument`) holds an ordered array of scenes (`scenes: Scene[]`).
- **Acceptance criteria:**
  - Each scene may have its own canvas size (for example 1080x1080 or 1920x1080) or inherit the document default (`width`, `height`).
  - Scenes can be reordered by drag and drop, duplicated and deleted.
  - Each scene has a duration, `durationMs`, used for slideshows and the video timeline. All time in the document is an **integer number of milliseconds**; a scene lasts between 200 ms and 600,000 ms. Frame time is `t = floor(frame) * 1000 / fps`.
  - The document frame rate is one of 24, 25, 30, 50 or 60 fps.

#### RF-02: Scene transitions

- **Description:** transition effects between consecutive scenes.
- **Acceptance criteria:**
  - Supported kinds: `cut`, `crossfade`, `fade_color` (any colour), `slide` and `wipe` (left, right, up, down, diagonal), `zoom`, `iris`, `glitch`, and the 3D transitions `cube3d`, `flip3d` and `door3d`.
  - A transition belongs to the incoming scene (`Scene.transitionIn`) and plays over the **tail of the outgoing scene**. Transitions never add time: the total duration of a document is the plain sum of its scene durations.
  - Transitions are computed deterministically from the timeline position, both during client playback and during frame-by-frame rendering on the server.

### 5.2 Scene graph, layers and transformation

#### RF-03: Hierarchical node tree

- **Description:** canvas content is organised as a strict scene graph.
- **Acceptance criteria:**
  - Mandatory hierarchy: `CFDocument > Scene > Layer > Group > Node`.
  - Built-in node types: `group`, `shape` (rect, ellipse, polygon, star), `path`, `text`, `image`, `svg`, `video`, `audio`, `model3d` and `procedural` (seeded generative presets such as bar chart, particles and spectrum).
  - Every layer and node supports visibility (`visible`), selection lock (`locked`) and reordering (z-order is the order of the `children` arrays).
  - A layer may be marked `role: 'guide'`; guide layers are shown in the editor and never exported.

#### RF-04: Transform gizmos and advanced interactivity

- **Description:** direct manipulation controls on selected objects, with behaviour that matches [Fabric.js](https://www.fabricjs.com/).
- **Acceptance criteria:**
  - Interactive handles for scale (proportional or free), rotation with configurable snapping (for example every 15 or 45 degrees), skew, and non-destructive crop for images and videos.
  - Multi-selection with a marquee (rubber-band selection) and dynamic grouping (`group` nodes).
  - Smart alignment guides that snap to the canvas centre and edges and to the centres and edges of other objects in the scene.
  - One drag is one history entry.

### 5.3 Two-way SVG support

#### RF-05: Vector import and export

- **Description:** import and export vector graphics with fidelity and editable properties.
- **Acceptance criteria:**
  - **Dual-mode import**, decided by a preflight check of the SVG:
    1. *Vector mode* (`mode: 'vector'`): drawn as PixiJS geometry, with recolouring of fills and strokes. Used **only** when the file stays inside the subset the PixiJS SVG parser supports. An SVG that uses `transform`, `<style>`, `<text>`, clip paths, masks, filters, patterns, embedded images, `gradientTransform`, dashed strokes, or more than 2,000 path commands is not eligible.
    2. *Texture mode* (`mode: 'texture'`): everything else is rasterised to a high-resolution texture (up to 4096 x 4096).
  - The original SVG XML is always kept as an asset, in both modes.
  - Imported SVG is sanitised (scripts, event handler attributes, `<foreignObject>` and external references are removed).
  - **Faithful export (`toSVG()`):** the output SVG is generated from the canonical JSON document, not captured from the GPU framebuffer, so vector output scales without loss. Node types that SVG cannot express (video, 3D, procedural, chroma key) are embedded as rasters when the caller supplies a rasteriser, and reported as warnings otherwise.

### 5.4 Inline rich text

#### RF-06: Advanced text editing and formatting

- **Description:** text boxes with complex styles and direct editing on the canvas.
- **Acceptance criteria:**
  - Inline editing through a visible `contenteditable` overlay aligned to the node's transform and font metrics; the GPU text node is hidden while editing, and the result is applied to the document on commit.
  - Per-character and per-range formatting (style runs): size, weight, italic, fill colour, background colour, underline and strikethrough.
  - Paragraph alignment (left, centre, right, justified), letter spacing, line height and automatic line wrapping from the box width.
  - Line breaking comes from **one shared layout module** in `@canvasforge/core`. The PixiJS renderer, the SVG exporter and the PDF exporter all draw from that layout, so line breaks are the same on every target.
  - Full Input Method Editor (IME) support for accents and CJK characters; composition never commits half-way.
  - Unified font registration through a font manifest in the document (`fonts`). The same font files are used in the browser and on the server. Export fails if a used family is missing; there is no silent fallback to system fonts.

### 5.5 Video, audio and timeline

#### RF-07: Video and audio processing

- **Description:** import, trim and apply effects to time-based media.
- **Acceptance criteria:**
  - Import of MP4 (H.264/AAC) and WebM files.
  - Trimming with precise in and out points (`trimInMs`, `trimOutMs`).
  - Playback rate, volume (animatable) and audio fades (`fadeInMs`, `fadeOutMs`).
  - Video is drawn on the canvas as a PixiJS texture, so real-time filters, masks and spatial transforms apply to it.
  - Frame-accurate decoding in the browser through WebCodecs (via the `mediabunny` library) for export and for scrubbing while paused. Real-time preview uses a media element kept in sync with the timeline clock.
  - Document-level audio tracks (`audioTracks`) carry music and voice-over across scenes.

#### RF-08: Timeline and keyframe system

- **Description:** control how elements and their properties change over time.
- **Acceptance criteria:**
  - Integrated multi-track timeline showing video, audio, text and image tracks, with a visibility window per node (`clip`).
  - Keyframe interpolation for transform properties (position, scale, rotation, skew) and opacity, and for other animatable values such as blur strength, volume, 3D rotation and the scene camera rectangle. Keyframe times are scene-local integer milliseconds.
  - Easing: linear, ease in, ease out, ease in-out, or a cubic Bezier.
  - Preset effects for entrance, loop and exit (fade, slide up, zoom, spin, typewriter, float, pulse, orbit, bounce).
  - The global playhead stays strictly in sync with audio and video playback.

### 5.6 Filters, masks and effects

#### RF-09: Graphics processing pipeline

- **Description:** GPU-accelerated masks and filters on any node of the scene graph.
- **Acceptance criteria:**
  - Filters: blur, brightness/contrast, saturation/hue, colour matrix, drop shadow, and chroma key (background removal for video and images).
  - Masking: any `shape` or `path` node of the same scene can be the mask of an image, a video or a group, optionally inverted.

### 5.7 Serialisation, templates and history

#### RF-10: JSON schema, variables and undo/redo

- **Description:** persistent state, dynamic parameters and history management.
- **Acceptance criteria:**
  - **Versioned canonical schema:** the whole document serialises to strictly typed JSON with a `schemaVersion` field (`'1.0'`). The schema is defined once, validated at parse time, and published as a JSON Schema file. An unknown version is an error; migrations are pure functions keyed by version.
  - **Templates:** placeholders in text nodes (`{{user_name}}`) and variable references in image nodes (`{ "var": "product_image" }`), declared in `CFDocument.variables` with a type (text, image, colour) and a default. The server replaces the values before rendering.
  - **History by immutability:** undo/redo is a stack of immutable patches (Immer), which keeps memory low and makes actions auditable. Hosts that own their own history can switch the internal stack off.

### 5.8 Client-side export and server rendering

#### RF-11: Direct-to-client export

- **Description:** produce the final result inside the browser.
- **Acceptance criteria:**
  - Images: local render to a blob in PNG, JPEG or WebP.
  - Vectors: a clean vector `.svg` string.
  - Documents: a multi-page `.pdf`, one page per scene, with vector text and shapes; content that cannot be vector is rasterised.
  - Video: MP4 or WebM encoded in the browser with WebCodecs through `mediabunny`. Export is deterministic and frame by frame, with offline-mixed audio. `MediaRecorder` is **not** used, because it drops frames. When the browser cannot encode, the host offers server rendering.
  - Interchange: a HyperFrames project (RF-13) and a self-contained CanvasForge bundle (`.cfz`).

#### RF-12: Server render SDK (Node.js)

- **Description:** a server-side module for scalable, deterministic headless rendering.
- **Acceptance criteria:**
  - Runs on Node.js through the `@canvasforge/render-server` package, which also ships a small HTTP server and a container image.
  - Input is a self-contained `.cfz` bundle (`document.json` plus `assets/`) and optional template variables.
  - **Video (MP4/WebM) and raster stills (PNG/JPEG):** the bundle is exported as a HyperFrames project and rendered by `@hyperframes/producer` (headless Chrome driven frame by frame, FFmpeg for encoding and audio mixing) inside a container.
  - **SVG:** a pure Node.js fast path straight from the canonical JSON, with no browser. This is the only output with a no-browser path.
  - **PDF:** produced from the per-scene SVG.
  - Strict visual parity with what was edited on the client (RNF-02).

#### RF-13: HyperFrames interoperability

- **Description:** export to, and integrate with, [HyperFrames](https://github.com/heygen-com/hyperframes) for flexible rendering and playback.
- **Acceptance criteria:**
  - **Mode 1 — GPU fidelity:** export a project that contains the canonical JSON, a prebuilt CanvasForge runtime and the assets as files. The page registers the PixiJS canvas with `window.__hyperframes.registerFrameSource({ element, ready, render(sourceTime), dispose })` on a host element marked `data-no-timeline`. It does not implement a custom `FrameAdapter`. The project renders deterministically with `npx hyperframes render` or with the HyperFrames cloud renderers.
  - **Mode 2 — editable:** compile the supported subset (text, shapes, SVG, images, media and their animations) to HTML + CSS animated by paused Web Animations that HyperFrames seeks natively, with the root marked `data-no-timeline` (no GSAP, nothing in `window.__timelines`; superseded 2026-12-03, CF-402: the criterion first named one paused GSAP timeline in `window.__timelines[id]`, and the owner chose a licence-free runtime), so it opens in HyperFrames Studio and plays through the HyperFrames player. Nodes outside the subset (3D, procedural, chroma key, complex masks) are replaced by pre-rendered clips when a rasteriser is supplied; otherwise the export fails and lists the offending nodes.
  - Both modes follow the HyperFrames composition contract (`data-composition-id`, `data-start`, `data-duration`, `data-width`, `data-height`, `data-fps`); clips carry `class="clip"`, and paint order is set with CSS `z-index`.
  - Exported projects pass `hyperframes lint` with zero errors.

### 5.9 3D objects and models

#### RF-14: 3D import and composition (glTF/GLB, OBJ and primitives)

- **Description:** import 3D models in glTF 2.0 / GLB (meshopt always; Draco and KTX2 when the host supplies decoder paths) and Wavefront `.obj`, plus built-in primitives and mockups, rendered with Three.js (peer dependency `three` `>=0.185.0 <0.190.0`) and freely layered with 2D elements, text, SVG and video.
- **Acceptance criteria:**
  - Required controls on a `model3d` node: rotation on three axes (`rotX`, `rotY`, `rotZ`), camera field of view and distance, environment lighting, PBR colour/material and wireframe mode.
  - Deterministic animation on the timeline: glTF clips are driven by scene time, and rotation keyframes and auto-spin are pure functions of time. No clocks.
  - PixiJS filters, masks and transform gizmos apply to 3D nodes like any other node.
  - Export: faithful capture of 3D frames in PNG/JPEG, MP4/WebM and HyperFrames projects, on the client and on the server.
  - Import limits protect memory: file size, texture size and triangle count are capped.

### 5.10 Storyboard, Ekonte and Animatic views

#### RF-15: Multi-view projections (Editor, Board, Ekonte and Animatic)

- **Description:** every `Scene` may carry optional audiovisual production metadata (`Scene.storyboard`): `cutNumber`, `shotSize` (EWS/WS/MLS/MS/MCU/CU/ECU/Insert), `cameraAngle`, `cameraMove`, `action`, `dialogue`, `sound` (SE/BGM) and `telop`. The workflow is inspired by the [AI Maker Lab Storyboard](https://ai-maker-lab.com/storyboard). Four synchronised views read the same document, with no duplicated data:
  - **Editor (canvas):** interactive layered editing (2D, SVG, video, animation and 3D).
  - **Board (grid of cuts):** cards with adjustable density (compact / medium / large), filters for visible fields, timecode in seconds or in anime seconds+frames notation, live canvas thumbnails and direct access to the editor.
  - **Ekonte:** the traditional vertical Japanese production sheet as a table (CUT, PICTURE, ACTION/CAMERA, DIALOGUE/SE/BGM, TIME), ready for print and PDF export.
  - **Animatic:** sequential playback of the cuts at their exact durations, showing camera metadata, dialogue/voice-over captions, SE/BGM notes and telop over the rendered frame.
- **Acceptance criteria:**
  - Editing a field in one view is visible in the other three without a conversion step.
  - Headless helpers (cut list, timecode formatting, renumbering, shot list and beat sheet text, Ekonte rows, animatic captions) are available without any UI package.

---

## 6. Non-functional requirements (RNF)

```
  CLIENT APPLICATION                              SERVER / CONTAINER
  +------------------------------------+          +-------------------------------------+
  | @canvasforge/svelte  (Studio UI)   |          | @canvasforge/render-server (Node)   |
  | @canvasforge/react   (stage+hooks) |          |   .cfz bundle in, file out          |
  +------------------------------------+          +-------------------------------------+
                   |                                       |                   |
                   v                                       v                   v
  +------------------------------------+          +--------------------+  +--------------+
  | @canvasforge/editor                |          | HyperFrames project|  | SVG fast path|
  | (framework-free controller)        |          | @hyperframes/      |  | (pure Node,  |
  +------------------------------------+          | producer:          |  |  no browser) |
                   |                              | headless Chrome    |  +--------------+
                   v                              | + FFmpeg           |         |
  +------------------------------------+          +--------------------+         |
  | renderer-pixi, renderer-3d,        |                   |                     |
  | interaction, video, exporters      | <-- same runtime -+                     |
  +------------------------------------+                                         |
                   |                                                             |
                   v                                                             v
  +-------------------------------------------------------------------------------------+
  |                               @canvasforge/core                                     |
  |   pure TypeScript: CFDocument schema, store and patches, timeline, keyframes,       |
  |   text layout, templates, .cfz bundles                                              |
  +-------------------------------------------------------------------------------------+
```

### RNF-01: Interactive performance

The browser editor must hold a **stable 60 FPS** on high-density displays (Retina/4K), with complex scene graphs of up to 500 active nodes or two simultaneous 1080p video streams, on mid-range hardware.

### RNF-02: Client vs. server visual parity

The largest tolerated difference between the frame rendered in the editor and the frame produced by the server renderer is **SSIM >= 0.99** (Structural Similarity Index) for image scenes, or a perceptual pixel difference below **1%**, given the same fonts and source media. Encoded video frames are held to SSIM >= 0.98 to allow for codec loss.

### RNF-03: Temporal determinism in video rendering

Video rendering must never depend on the real-time system clock (`performance.now()`) or on `requestAnimationFrame`. The time engine advances only by programmed virtual time (a deterministic seek per frame, `t = floor(frame) * 1000 / fps` in integer milliseconds), so a video exported at 30 or 60 fps has frames perfectly in sync with audio, whatever the wall-clock time the render takes.

It must also follow the [HyperFrames determinism contract](https://hyperframes.heygen.com/concepts/determinism): in export mode `requestAnimationFrame`, `Date.now()` and unseeded `Math.random()` are forbidden (the exported runtime throws if library code calls them), all assets and fonts are loaded before frame 0, and any frame can be requested in any order with an identical result.

### RNF-04: Framework-agnostic core

The central package (`@canvasforge/core`) is pure TypeScript with no coupling to UI libraries (React, Vue or Svelte), no DOM, no PixiJS and no Three.js. It is fully tree-shakeable and shipped as ESM. The editor controller (`@canvasforge/editor`) is also framework-free. Framework bindings (`@canvasforge/svelte`, `@canvasforge/react`) live in separate packages of the monorepo, and the allowed dependency directions between packages are enforced in CI.

### RNF-05: Server security and isolation

- **SSRF protection:** the server never fetches assets by URL. A render job is a self-contained `.cfz` bundle (`document.json` plus `assets/`); any document that references a URL outside the bundle is rejected before a browser starts, and the render container runs with outbound network access disabled. This removes the attack surface instead of filtering addresses.
- **Bundle hardening:** entry count and expanded size are capped; path traversal, zip64 and encrypted archives are rejected.
- **Resource limits:** a wall-clock timeout per render job, and maximum resolution, frame rate and duration. Defaults are 1920x1080 for video, 3840x2160 for images, 30 fps, 180 seconds and 15 minutes of wall-clock time.
- **Process isolation:** the server pipeline runs in an isolated container, one job at a time per process, with temporary files always deleted and child processes killed on abort.

---

## 7. Out of scope for v1 (non-goals)

The following are explicitly **not** part of version 1.0:

- **Real-time multiplayer collaboration.** Simultaneous cursors and concurrent editing over WebSockets / CRDT are not provided in v1. The immutable patch model is the foundation for a later version.
- **Advanced 3D modelling or node compositing.** Complex 3D creation and sculpting tools (Blender style) and node-based compositing (After Effects / Nuke style) stay out. v1 is limited to import, layered composition, basic lighting and deterministic animation of 3D models (glTF/GLB/OBJ).
- **Media hosting or a built-in asset library.** The library provides no storage and no asset manager. Hosts supply asset bytes or bundle-local assets.

---

## 8. Success metrics (KPIs)

| Metric | Target | How it is measured |
|---|---|---|
| Render speed (image) | **< 500 ms** for a 1080p still on the server, warm. The SVG fast path must stay **< 50 ms** per page; that is the hard gate if a warm browser cannot meet 500 ms, in which case the measured number is reported. | Automated benchmark from JSON parse to final buffer, recorded in CI. |
| Render speed (video) | Factor **< 1.5x real time** for 1080p at 30 fps on GPU instances, or **< 4x** on CPU. | Total render time of a 10-second clip divided by the clip duration, recorded in CI for the reference container size. |
| Visual parity (client vs. server) | **>= 99%** of the automated regression scenes pass. | SSIM between golden frames and server renders of the golden scene set. Baselines are generated in the container only, because local GPU output differs. |
| Developer ergonomics (DX) | A working editor (selection, text, image and PNG/MP4 export) in **under 80 lines of code**. | The minimal example kept in the repository for `@canvasforge/react`. |
