# CanvasForge

An open-source engine for building Canva-style design and video editors on the web.

One JSON document describes pages, layers, text, vectors, images, video, audio and 3D objects on a timeline. The same document renders in the browser at interactive frame rates and on a server, frame for frame.

> **Used in production:** CanvasForge powers the [AI Maker Lab Storyboard](https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=readme), a storyboard, ekonte (絵コンテ) and animatic tool.

**Status: early development.** `@canvasforge/core` (document schema, timeline and animation maths) is the only package so far. Nothing is published to npm yet. The [implementation plan](docs/implementation-plan.md) lists what is coming and in what order.

## What it will do

- **Document model**: `Document > Scene > Layer > Group > Node`, validated at runtime, with a published [JSON Schema](docs/schema/canvasforge-document-1.0.json).
- **Editing**: resize, rotate, skew and crop handles, multi-select, smart guides, inline rich text with IME support.
- **Rendering**: PixiJS v8 on the GPU; Three.js for glTF/GLB/OBJ models composed with 2D layers.
- **Time**: multi-page slideshows, keyframes, scene transitions (including 3D ones), video and audio tracks.
- **Export in the browser**: PNG, JPEG, WebP, vector SVG, PDF, MP4 and WebM.
- **HyperFrames**: export a project that [HyperFrames](https://github.com/heygen-com/hyperframes) can render or that agents can edit.
- **Server rendering**: a container that renders the same document to video, with a Cloudflare reference deployment.
- **Storyboard views**: board, ekonte sheet and animatic over the same document.

## Packages

| Package | Purpose | State |
|---|---|---|
| `@canvasforge/core` | Schema, validation, timeline, keyframes, easing | In progress |
| `@canvasforge/renderer-pixi` | Draws a document with PixiJS v8 | Planned |
| `@canvasforge/renderer-3d` | Three.js nodes | Planned |
| `@canvasforge/interaction` | Selection, handles, snapping, text editing | Planned |
| `@canvasforge/video` | Media playback, browser video export | Planned |
| `@canvasforge/editor` | Framework-free editor controller | Planned |
| `@canvasforge/svelte`, `@canvasforge/react` | UI bindings | Planned |
| `@canvasforge/exporter-svg`, `-pdf`, `-hyperframes` | Exporters | Planned |
| `@canvasforge/storyboard` | Board, ekonte and animatic helpers | Planned |
| `@canvasforge/render-server` | Server rendering | Planned |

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

`bun run schema:gen` regenerates the JSON Schema after a schema change.

## Documents

- [Product requirements](docs/prd.md)
- [ADR-0001: rendering architecture](docs/adr/0001-rendering-architecture.md)
- [Implementation plan](docs/implementation-plan.md)

## Licence

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
