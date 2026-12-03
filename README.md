# CanvasForge

An open-source engine for building Canva-style design and video editors on the web.

One JSON document describes pages, layers, text, vectors, images, video, audio and 3D objects on a timeline. The same document renders in the browser at interactive frame rates and on a server, frame for frame.

> **Built for the [AI Maker Lab Storyboard](https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=readme)**, a storyboard, ekonte (絵コンテ) and animatic tool. The integration is in progress.

[![The CanvasForge Studio with the six-cut showcase open: the stage, Elements and Inspector panels, the timeline and the scene strip](docs/images/studio-showcase.webp)](https://walker-di.github.io/canvasforge/)

**[Open the CanvasForge Studio](https://walker-di.github.io/canvasforge/)**, the example editor in `apps/studio`: a six-cut showcase (vectors, video and filters, data and particles, 3D, kinetic type, storyboard and HyperFrames) to edit, play and export as PNG, SVG, PDF, MP4 / WebM, HyperFrames or a `.cfz` bundle, saved only in your browser. It is published to GitHub Pages by `.github/workflows/pages.yml`; until the first deploy, run it locally with `bun run dev:studio`. Used in production: **[AI Maker Lab Storyboard](https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=readme)**.

**[Documentation](https://walker-di.github.io/canvasforge/docs/)**: guides (getting started, the document model, editing, animation, 3D, video and audio, exporting, storyboards, templates, Svelte and React, WebMCP, security, migrating from Konva or Fabric.js, self-hosting the render server) and the API reference of every package. The guides are Markdown in [docs/guides](docs/guides/README.md), readable on GitHub too; the site is published with the Studio.

**Status: early development.** `@canvasforge/core` (document schema, store with undo/redo, timeline, effects, text layout, bundles, templates), `@canvasforge/renderer-pixi` (PixiJS renderer with filters, a chroma key, masks and image export), `@canvasforge/renderer-3d` (Three.js bridge for 3D primitives and glTF/GLB/OBJ models), `@canvasforge/video` (video preview sync, frame-exact decode and browser MP4/WebM export with mediabunny), `@canvasforge/exporter-svg` (`toSVG`: a scene as standalone SVG markup, drawn like the renderer, in a browser or on a server), `@canvasforge/exporter-pdf` (`toPDF`: one vector PDF page per scene), `@canvasforge/exporter-hyperframes` (a document as a HyperFrames project, mode 1 canvas frame source or mode 2 editable HTML + Web Animations), `@canvasforge/interaction` (selection, handles, marquee, grouping, smart guides, crop, masks, keyboard commands), `@canvasforge/editor` (framework-free editor controller), `@canvasforge/storyboard` (headless storyboard helpers), `@canvasforge/webmcp` (W3C WebMCP `ModelContext` toolset with 52 built-in browser AI agent tools), `@canvasforge/svelte` (Svelte 5 bindings with Board, Ekonte and Animatic views), `@canvasforge/react` (React bindings, with `examples/react-minimal`), `@canvasforge/render-server` (Node render server + Docker image), `apps/render-worker` (reference Cloudflare deployment) and `apps/studio` (example Studio app) are implemented. Nothing is published to npm yet. The [implementation plan](docs/implementation-plan.md) lists what is coming and in what order.

## What it will do

- **Document model**: `Document > Scene > Layer > Group > Node`, validated at runtime, with a published [JSON Schema](docs/schema/canvasforge-document-1.0.json).
- **Editing**: resize, rotate, skew and crop handles, multi-select, smart guides, inline rich text with IME support, and Elements, Layers and Inspector panels (multi-selection edits, keyframes at the playhead).
- **Templates**: text, image and colour variables (`{{headline}}` placeholders, image references, colour bindings) with a Templates panel that previews values on the stage without changing the document; exports and servers apply values with `applyTemplateVariables`.
- **Rendering**: PixiJS v8 on the GPU; Three.js for glTF/GLB/OBJ models composed with 2D layers.
- **Time**: multi-page slideshows, keyframes, scene transitions (including 3D ones), video and audio tracks.
- **Export in the browser**: PNG, JPEG, WebP, vector SVG, PDF, MP4 and WebM.
- **HyperFrames**: export a project that [HyperFrames](https://github.com/heygen-com/hyperframes) can render or that agents can edit.
- **Server rendering**: a container that renders the same document to video, plus a Cloudflare Worker reference implementation you can deploy to your own account (the project hosts no render service).
- **Storyboard views**: board, ekonte sheet and animatic over the same document.
- **WebMCP**: 52 built-in W3C WebMCP tools (`document.modelContext` / `navigator.modelContext`) so browser AI agents can inspect, edit, animate, storyboard and export a live editor.

## Packages

| Package | Purpose | State |
|---|---|---|
| `@canvasforge/core` | Schema, store and commands, timeline, effects, text layout, SVG sanitising, classification and recolour, `.cfz` bundles, templates and variables ([README](packages/core/README.md)) | In progress |
| `@canvasforge/renderer-pixi` | Draws a document with PixiJS v8 (blur, colour, drop shadow and chroma key filters, masks, SVG as vectors or textures with recolour); PNG/JPEG/WebP export; single-node rasters for SVG export | In progress |
| `@canvasforge/renderer-3d` | [3D bridge](packages/renderer-3d/README.md): `model3d` nodes (cube, torus, crystal, phone mockup primitives; GLB, glTF and OBJ files) drawn with Three.js for renderer-pixi, deterministic by scene time, limits and typed errors | In progress |
| `@canvasforge/interaction` | Selection, move/resize/rotate/skew handles, marquee, grouping, smart guides and snapping, non-destructive crop, use as mask / release mask, inline rich text editing with IME, and keyboard commands over a DOM overlay | In progress |
| `@canvasforge/video` | [Media pipeline](packages/video/README.md): video preview with `<video>` elements kept in sync with the clock, frame-exact decoding with mediabunny for paused frames and exports, Web Audio mixing, and browser MP4/WebM export with BS.1770-4 loudness normalisation | In progress |
| `@canvasforge/editor` | Framework-free editor controller: store, clock, renderer, scene, filter, mask and SVG recolour commands, element and image insert, layers-tree and inspector models, SVG import, PNG/JSON export, SVG export through a host-provided exporter, PDF export (lazy loaded), HyperFrames project export (lazy loaded) | In progress |
| `@canvasforge/svelte` | Svelte 5 bindings: `Studio` (with a Design / Board / Ekonte / Animatic view switcher), `Stage`, `SceneStrip`, `PlaybackBar`, `ElementsPanel`, `LayersPanel`, `Inspector`, `BoardView`, `EkonteView`, `AnimaticPlayer` | In progress |
| `@canvasforge/react` | [React 18 / 19 bindings](packages/react/README.md): `CanvasForgeStage` (controlled `document` + `onChange`, StrictMode and server-render safe, editor loaded on mount) and the `useEditor`, `useSelection`, `useTimeline`, `useExport` and `useCuts` hooks; a [minimal example](examples/react-minimal/README.md) in under 80 lines | In progress |
| `@canvasforge/exporter-svg` | [`toSVG`](packages/exporter-svg/README.md): a scene as a standalone SVG document (pure, deterministic, sanitiser-safe), `importSVG`, an OpenType text measurer for servers | In progress |
| `@canvasforge/exporter-hyperframes` | [HyperFrames export](packages/exporter-hyperframes/README.md), mode 1: a project whose canvas the CanvasForge runtime draws frame by frame (frame source), `<audio>` elements from the audio model, content-addressed assets, a deterministic zip; single-file 2D/3D runtime bundles with a determinism guard. Mode 2 (CF-402): editable HTML and SVG animated by Web Animations, with PNG rasters for what HTML cannot express | In progress |
| `@canvasforge/exporter-pdf` | [`toPDF`](packages/exporter-pdf/README.md): one PDF page per scene, vector shapes and text as glyph outlines, rasters at the export dpi for what PDF cannot draw, deterministic bytes | In progress |
| `@canvasforge/storyboard` | [Storyboard helpers](packages/storyboard/README.md): cuts and cut numbering (locked numbers get `3A`-style suffixes), duration notation (`3.5s`, `3+12`) and input parsing, a Markdown shot list, a JSON beat sheet, ekonte rows and animatic captions, plus undoable store commands; no DOM. The Board, Ekonte and Animatic views are in `@canvasforge/svelte` | In progress |
| `@canvasforge/webmcp` | [WebMCP toolset](packages/webmcp/README.md): 52 built-in W3C WebMCP (`document.modelContext` / `navigator.modelContext`) tools across 8 categories (`inspect`, `navigate`, `scenes`, `elements`, `timeline`, `templates`, `storyboard`, `export`), `createWebMcpToolset` and `registerWebMcpTools` with category/read-only filtering, destructive confirmation gating, custom `extraTools` and `AbortSignal` cleanup | In progress |
| `@canvasforge/render-server` | [Server rendering](packages/render-server/README.md) in Node: `renderBundle` turns a `.cfz` bundle into MP4/WebM, PNG/JPEG (HyperFrames producer + FFmpeg), SVG or PDF with limits and typed errors; a token-protected HTTP server and a Docker image | In progress |
| `apps/render-worker` (private) | [Reference Cloudflare deployment](apps/render-worker/README.md) of the render server: a Worker with signed requests (`X-CF-Signature`, signer in `@canvasforge/core`), one Durable Object per job driving a Container with no internet access, outputs streamed to R2 | In progress (not deployed) |

## Develop

Requires [Bun](https://bun.sh) 1.4 or later.

```bash
bun install
```

```bash
bun run check
```

```bash
bun run test
```

`bun run test:browser` runs the renderer (also on the GPU path), 3D bridge, media and video export, SVG export parity, PDF export, HyperFrames export, interaction, editor, Svelte component, React binding and Studio (local persistence, project controls) tests in headless Chromium (install it once with `bunx playwright install chromium`).

`bun run test:parity` draws the 20 golden scenes of `fixtures/parity` with the client renderer and with the render server and compares them with SSIM ([tests/parity](tests/parity/README.md)); locally it is a development check, and the gate runs in Docker in the `parity` workflow.

`bun run dev:studio` starts the example Studio app ([apps/studio](apps/studio/README.md)); `bun run build:studio` builds it as a static site.

`bun run build:examples` builds the React minimal example ([examples/react-minimal](examples/react-minimal/README.md)); `bun run --cwd examples/react-minimal dev` serves it.

`bun run dry-run:worker` bundles the render Worker and validates its `wrangler.jsonc` without an account ([apps/render-worker](apps/render-worker/README.md)).

`bun run check:pack` packs every public package as the release does and checks each tarball (no `workspace:` ranges, entry points and declarations present, only `dist/`, `src/`, README, LICENSE and CHANGELOG, every import and the `@types/` package of every untyped import declared, peers consistent), then installs them in a scratch project and type-checks (`skipLibCheck: false`) and imports every package as a consumer would; `bun test ./scripts/test` also bundles `@canvasforge/core` with Vite to check that it tree-shakes without PixiJS or Three.js.

`bun run schema:gen` regenerates the JSON Schema after a schema change.

`bun run docs:api` builds the documentation site (the guides plus the typedoc API reference, `typedoc.json`) into `docs-site/`; it needs `bun run build` first and fails on any typedoc warning. Guide code samples are quoted from the compiled files in [examples/guides](examples/guides): `bun run check:docs` type-checks them and checks the guides against them, and `bun run docs:snippets` rewrites the quoted blocks after a sample changes.

## Releases

The 14 packages under `packages/` are published to npm as `@canvasforge/*` by the release workflow (Changesets, `.github/workflows/release.yml`): versions before 1.0.0 go to the `next` dist-tag (`npm install @canvasforge/editor@next`), with npm provenance. Nothing is on npm yet: the owner enables the workflow and approves the first publish ([docs/releasing.md](docs/releasing.md)).

## Documents

- [Guides](docs/guides/README.md)
- [Releasing](docs/releasing.md)
- [Product requirements](docs/prd.md)
- [ADR-0001: rendering architecture](docs/adr/0001-rendering-architecture.md)
- [Implementation plan](docs/implementation-plan.md)

## Licence

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
