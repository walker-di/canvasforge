<!-- The landing page of the documentation site (typedoc.json `readme`): the site prints the project name as its heading. -->

CanvasForge is an open-source engine for Canva-style design and video editors on the web. One JSON document describes pages, layers, text, vectors, images, video, audio and 3D objects on a timeline; the same document renders in the browser at interactive frame rates and on a server, frame for frame.

![The CanvasForge Studio with the six-cut showcase open: the stage, Elements and Inspector panels, the timeline and the scene strip](../images/studio-showcase.webp)

The **CanvasForge Studio** is the example editor built from these packages. It is not hosted yet: the GitHub Pages site (`https://walker-di.github.io/canvasforge/`) goes live once Pages is enabled for the repository (CF-503). Until then, run it from a checkout with `bun install`, `bun run build` and `bun run dev:studio`. Used in production: **[AI Maker Lab Storyboard](https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=docs)**.

> **Status: beta, not yet on npm.** The packages are developed in the [canvasforge repository](https://github.com/walker-di/canvasforge); install them from a checkout (`bun install`, `bun run build`) until the first release. The API reference covers every public package.

## Guides

| Guide | |
|---|---|
| [Getting started](./getting-started.md) | Create a document and an editor, mount a Svelte or React stage, add nodes, play, export PNG and MP4 |
| [Document model](./document-model.md) | `Document > Scene > Layer > Group > Node`, validation, schema versions and migrations, the store and undo |
| [Editing](./editing.md) | Selection, transforms, keyboard, crop, smart guides, inline text, undo |
| [Timeline and animation](./timeline-and-animation.md) | Keyframes, easing, transitions, scene cameras, effects |
| [3D nodes](./3d-nodes.md) | Primitives and glTF / GLB / OBJ models composed with 2D layers |
| [Video and audio](./video-and-audio.md) | Video clips, audio nodes, document audio tracks, the sound schedule |
| [Exporting](./exporting.md) | PNG, SVG, PDF, MP4 / WebM, HyperFrames and `.cfz` bundles |
| [Storyboard views](./storyboard.md) | Cuts, storyboard notes, shot lists, Board / Ekonte / Animatic |
| [Templates and variables](./templates-and-variables.md) | Text, image and colour variables, preview, strict apply |
| [Framework bindings](./framework-bindings.md) | `@canvasforge/svelte` (full Studio UI) and `@canvasforge/react` (stage and hooks) |
| [WebMCP](./webmcp.md) | W3C WebMCP (`document.modelContext` / `navigator.modelContext`) toolset (52 built-in tools), filtering, confirmation and custom tools |
| [Security model](./security.md) | What is treated as hostile and where it is checked |
| [Migrating from Konva](./migrating-from-konva.md) | Concept mapping and honest gaps |
| [Migrating from Fabric.js](./migrating-from-fabric.md) | Concept mapping and honest gaps |
| [Self-hosting the render server](./self-hosting-render-server.md) | Docker image, environment, API, limits, the Cloudflare option |

Every code sample in the guides is quoted from a compiled file under [`examples/guides`](https://github.com/walker-di/canvasforge/tree/main/examples/guides): `bun run check:docs` type-checks them and fails when a guide no longer matches its source, and the Node and browser samples also run in the test suite.

## Packages

| Package | |
|---|---|
| `@canvasforge/core` | Schema, store and commands, timeline, effects, text layout, SVG sanitising, `.cfz` bundles, templates. No DOM |
| `@canvasforge/renderer-pixi` | Draws a document with PixiJS v8; PNG / JPEG / WebP export |
| `@canvasforge/renderer-3d` | `model3d` nodes drawn with Three.js for the Pixi renderer |
| `@canvasforge/interaction` | Selection, handles, smart guides, crop, inline text, keyboard commands |
| `@canvasforge/video` | Video and audio playback, frame-exact decoding and browser video export (mediabunny) |
| `@canvasforge/editor` | The framework-free editor controller the bindings drive |
| `@canvasforge/svelte` / `@canvasforge/react` | UI bindings |
| `@canvasforge/exporter-svg` / `-pdf` / `-hyperframes` | SVG, PDF and HyperFrames export |
| `@canvasforge/storyboard` | Headless storyboard helpers |
| `@canvasforge/webmcp` | W3C WebMCP (`document.modelContext` / `navigator.modelContext`) toolset (52 tools) and registration helpers |
| `@canvasforge/render-server` | Server rendering in Node and a Docker image |

The [implementation plan](https://github.com/walker-di/canvasforge/blob/main/docs/implementation-plan.md) lists what is done and what is coming.
