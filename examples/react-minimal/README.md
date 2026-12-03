# React minimal example

A working CanvasForge editor in React (plan section 2.11 KPI, CF-502): the stage with selection handles, Add text, Add image (PNG, JPEG, WebP or GIF), Delete selected, Export PNG and Export MP4 with progress and Cancel, in under 80 lines of app code (`src/App.tsx` and `src/main.tsx`; `scripts/test/tooling-config.test.ts` counts every line and fails at 80).

It uses only [`@canvasforge/react`](../../packages/react/README.md). The editor and Pixi load in their own chunk when the stage mounts, so the first chunk is React and the bindings.

```sh
bun run build                                  # repository root: packages, then this example (build:examples)
bun run --cwd examples/react-minimal dev       # or: preview, after a build
```

The example is a private workspace package and is not published. It installs the editor's peers as a host app would: `pixi.js`, `mediabunny` (video export) and `three` (3D nodes, loaded only when a document has one). MP4 export uses H.264, else HEVC, VP9 or AV1 (the first the browser can encode), with AAC or else Opus for sound (see `@canvasforge/video`).
