# @canvasforge/renderer-3d

## 0.1.1

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/core@0.3.0
  - @canvasforge/renderer-pixi@0.3.0

## 0.1.0

### Minor Changes

- 3f4a030: CF-308: 3D models. The new `@canvasforge/renderer-3d` package (three is a peer dependency) implements renderer-pixi's `Model3dBridge` with `createModel3dBridge({ three, dracoPath?, basisPath?, limits?, onWarning?, onContextRestored? })`: one shared WebGLRenderer on an OffscreenCanvas draws each `model3d` node as an ImageBitmap; primitives (cube, torus, crystal, phone mockup), GLB, single-file glTF (meshopt always, Draco and KTX2 only with decoder paths) and OBJ; a PMREM room environment made once and shared; camera and material overrides; deterministic frames (keyframed rotation plus auto-spin, clips posed with `AnimationMixer.setTime(localMs / 1000)`, no clock or randomness); limits (30 MiB, 500k triangles with a warning at 200k, textures downscaled to 2048 px) with typed `Model3dError` codes (vertex positions that are not numbers, such as an OBJ face naming a missing vertex, are a `parse` error); `probe`, `info`, `errors` and `stats`; disposal back to zero `renderer.info.memory`; WebGL context loss handled (`onContextRestored` tells the host to draw again). Core adds `src/model3d.ts` (`MODEL3D_PRIMITIVES`, `MODEL3D_PRIMITIVE_MATERIALS`, `DEFAULT_MODEL3D_CAMERA`, the field ranges, `model3dRotation`, `model3dClipSeconds`, `documentHasModel3d`) and the `addModel3d` store command (one `add-model3d` transaction). renderer-pixi draws model3d nodes as sprites from the bridge (`RendererOptions.model3d`, `setModel3dBridge`, `model3dDrawSize`, `stats().model3dTextures` / `model3dPrepared`; `createNodeRasterizer({ model3d })`) with z-order, opacity, blend modes, filters, masks and effects like any node. The editor loads the 3D module lazily (`EditorOptions.model3d`), adds `insertModel3d`, `insertModel3dFile` (resolving the bridge's import warnings), `model3dInfo`, `model3dAvailable` and the `model3d` event, Inspector fields (rotX / rotY / rotZ keyframable, spin, camera, environment, material, clip) and 3D in PNG, video and SVG exports; the stage redraws when the 3D context is restored. Svelte adds the Elements buttons (primitives and a 3D model file), the Inspector's 3D section (load errors localized by error code, import warnings shown) and their messages in en, ja and pt-BR.
- 0285f91: CF-308 1080p frame budget: on a GPU the 3D bridge no longer resizes its shared WebGL canvas for every node of another size (each resize waited for the GPU, about 2 ms on an M1 Max, so six 3D nodes of six sizes cost about 11 ms of a 16 ms frame). The canvas keeps the largest node's size, each node draws into its corner and is copied into a 2D `OffscreenCanvas` of its own size; the bitmaps handed over keep the requested size and the same pixels. On a software rasteriser (SwiftShader, llvmpipe, WARP) it still resizes per node, which is cheaper there. New option `canvasSizing: 'auto' | 'shared' | 'fit'` (default `'auto'`), the resolved mode on `bridge.canvasSizing`, and the type `Model3dCanvasSizing`.

### Patch Changes

- 8bdd3ef: CF-506: peer dependencies that match what a consumer gets. `@canvasforge/editor` now requires its `mediabunny` and `three` peers (they were marked optional, but its dependencies `@canvasforge/video` and `@canvasforge/renderer-3d` require them, so npm installed them anyway, and a bundler must resolve the editor's lazily imported video and 3D modules); both are still downloaded only when a document first has media or a 3D node. `@canvasforge/renderer-3d` declares `@types/three` and `@canvasforge/react` declares `@types/react` as optional peers: their declarations use those types, and three and React ship none, so a TypeScript consumer with `skipLibCheck: false` installs them.
- 8bdd3ef: CF-506: ready to publish. Every package ships its MIT `LICENSE`, its README, its `CHANGELOG.md`, `dist/` and the `src/` its source maps and declaration maps point to (no tests); declares `homepage`, `bugs`, `keywords`, `engines.node` (`>=22`) and `publishConfig` (`access: public`, `provenance: true`); and depends on other CanvasForge packages with a caret range of the version it was released with (it was an exact pin). `@canvasforge/exporter-hyperframes` leaves out the bare runtime bundles nothing imports and ships the licence texts of the code its runtime modules bundle as `dist/runtime/LICENSES-2d.txt` and `LICENSES-3d.txt`. `@canvasforge/svelte` no longer runs `svelte-package` on `prepack`; the release builds it first. `@canvasforge/exporter-svg`, `@canvasforge/exporter-pdf` and `@canvasforge/render-server` are no longer held back from releases.
- Updated dependencies [61ac78b]
- Updated dependencies [da75844]
- Updated dependencies [402d5a8]
- Updated dependencies [63a9c9c]
- Updated dependencies [0aeec69]
- Updated dependencies [45b2a9c]
- Updated dependencies [1a87dd8]
- Updated dependencies [83822c8]
- Updated dependencies [94e5f04]
- Updated dependencies [d3c0cb0]
- Updated dependencies [203bc1f]
- Updated dependencies [2a541b4]
- Updated dependencies [0c9a6c4]
- Updated dependencies [8ee110c]
- Updated dependencies [2d85869]
- Updated dependencies [3f4a030]
- Updated dependencies [7ea6c91]
- Updated dependencies [a687847]
- Updated dependencies [e6373c7]
- Updated dependencies [eb67077]
- Updated dependencies [d690a96]
- Updated dependencies [909cbf4]
- Updated dependencies [aa150a8]
- Updated dependencies [8bdd3ef]
- Updated dependencies [3a4fe7b]
- Updated dependencies [2a5eb08]
  - @canvasforge/core@0.2.0
  - @canvasforge/renderer-pixi@0.2.0
