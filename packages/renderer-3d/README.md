# @canvasforge/renderer-3d

The 3D bridge of CanvasForge (CF-308, plan section 2.4 and D18 phase 1): it draws the document's `model3d` nodes for a [`@canvasforge/renderer-pixi`](../renderer-pixi/README.md) renderer with [three.js](https://threejs.org) (MIT). One `THREE.WebGLRenderer` on an `OffscreenCanvas` serves every 3D node of one Pixi renderer; each frame is handed over as an `ImageBitmap` (`transferToImageBitmap`, no read-back to the CPU), which the Pixi renderer draws as a sprite over the node box. So a 3D node takes part in the 2D scene like any other node: z-order with 2D nodes and video, opacity, blend mode, filters, masks, clip windows and effects all apply.

## Install

```sh
npm install @canvasforge/renderer-3d@next three
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Peer dependencies: `three` (`>=0.185.0 <0.190.0`); optional peer: `@types/three` (same range), which TypeScript projects that type-check libraries (`skipLibCheck: false`) install, since three ships no declarations and this package's declarations use its types. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

three is a **peer dependency** (`>=0.185.0 <0.190.0`): the host installs it (`bun add three`). The editor loads this package and three with dynamic `import()`s only when a document has a 3D node or asset (or on a 3D insert), so a host whose documents have no 3D never downloads three.

```ts
import { createRenderer } from '@canvasforge/renderer-pixi';
import { createModel3dBridge, loadThree } from '@canvasforge/renderer-3d';

const three = await loadThree(); // import('three'): a chunk of its own
const model3d = createModel3dBridge({ three }); // { three, dracoPath?, basisPath?, limits?, canvas?, canvasSizing?, onWarning?, onContextRestored? }
const renderer = await createRenderer({ width: 1280, height: 720, assets, model3d });
await renderer.renderAt(1234); // models are loaded and drawn before the frame is shown
renderer.destroy(); // releases the bridge's models
model3d.destroy(); // releases the WebGL context (one bridge per renderer)
```

## `createModel3dBridge(options): Model3dBridgeApi`

| Option | Default | |
|---|---|---|
| `three` | required | The `three` module namespace. It must be the copy `three/addons/*` resolves to (the bridge imports `GLTFLoader`, `OBJLoader`, `RoomEnvironment` and the meshopt decoder from there on first use). |
| `dracoPath` | none | Folder of the Draco decoder (`draco_decoder.js` / `.wasm`). Without it a Draco-compressed glTF is refused with `decoder_missing`. |
| `basisPath` | none | Folder of the Basis transcoder (`basis_transcoder.js` / `.wasm`) for KTX2 textures. Without it KTX2 textures are refused with `decoder_missing`. |
| `limits` | `DEFAULT_MODEL3D_LIMITS` | `maxBytes` (30 MiB), `maxTriangles` (500,000), `warnTriangles` (200,000), `maxTextureSide` (2048 px). |
| `canvas` | `new OffscreenCanvas(1, 1)` | Canvas of the shared renderer. |
| `canvasSizing` | `'auto'` | How the one canvas serves nodes of different sizes (`Model3dCanvasSizing`). `'shared'`: the canvas keeps the largest size among the held nodes' last draws, each node is drawn into its top-left corner (viewport and scissor) and copied into a 2D `OffscreenCanvas` of the node's own size, so the WebGL canvas is not resized per node (resizing waits for the GPU). `'fit'`: the canvas is resized to each node and handed over directly, cheaper on a software rasteriser. `'auto'` picks `'fit'` on a software rasteriser (SwiftShader, llvmpipe, WARP) and `'shared'` otherwise. |
| `onWarning` | none | `({ nodeId, code, message })`, once per node and code: `many_triangles`, `texture_downscaled`, `clip_missing`, `compressed_texture`. |
| `onContextRestored` | none | Called after the WebGL context comes back from a loss, so the host draws again (frames drawn meanwhile were placeholders). |

The result implements renderer-pixi's `Model3dBridge` (`prepare`, `draw`, `dispose`, `destroy`) and adds:

- `probe(bytes, { mime?, name? })` parses a model file as `prepare` would and resolves with `{ format, triangles, clips, warnings }`, or rejects with a `Model3dError`; the editor checks imports with it.
- `info(nodeId)`: `{ state: 'loading' | 'ready' | 'error', clips, triangles, warnings, error? }` (clip names for a clip picker).
- `errors()`: the nodes that cannot be drawn and their `Model3dError`.
- `stats()`: `{ nodes, geometries, textures, environment, contextLost }` (`renderer.info.memory` of the shared renderer).
- `canvas`, `renderer` (the `THREE.WebGLRenderer`), `canvasSizing` (the sizing in force, `'auto'` resolved) and `limits`.

## Sources

- **Primitives** (`source: { kind: 'primitive', shape }`): `cube` (1.2 units), `torus` (radius 0.72, tube 0.28), `crystal` (flat-shaded octahedron) and `mockup` (a rounded phone slab with a screen face). Their materials are core `MODEL3D_PRIMITIVE_MATERIALS` (`MeshStandardMaterial`).
- **Files** (`source: { kind: 'asset', assetId }`, a `model3d` asset read through the renderer's asset loader): GLB, single-file glTF (buffers and images as `data:` URIs) and OBJ (its materials become `MeshStandardMaterial`s; no MTL). `GLTFLoader` always has the meshopt decoder; Draco and KTX2 only with their paths. Nothing outside the file is ever fetched: a glTF whose `buffers` or `images` name another file is refused (`external_resource`), and the loader's URL modifier resolves anything but `data:` / `blob:` URLs to nothing.
- Every model is centred and scaled into a unit sphere, so `camera.distance` means the same for every source.

Errors are `Model3dError`s with a `code`: `too_large`, `too_complex`, `unsupported`, `external_resource`, `decoder_missing`, `parse` (also a model with vertex positions that are not numbers, such as an OBJ face naming a vertex the file does not have), `missing_asset` (the node's asset is not a model3d asset of the document) and `load` (the bytes could not be read). A node that cannot be drawn draws nothing (`draw` returns `undefined`) and the Pixi renderer shows its placeholder.

## Drawing

- **Camera**: perspective, `camera.fov` degrees, `camera.distance` units from the origin on +Z, the aspect of the node box. The frame size is what the Pixi renderer asks for: the node box times its world scale times the target resolution, rounded up to 8 px and at most 2048 px per side (renderer-pixi `model3dDrawSize`).
- **Environment**: `'room'` lights the model with a `PMREMGenerator.fromScene(new RoomEnvironment())` map made once and shared by every node of the bridge; `'none'` uses an ambient and a directional light.
- **Material overrides** (`node.material`): `color`, `metalness` and `roughness` change a primitive's body (not the mockup's screen) and every material of a file; `wireframe` changes every material. A removed override restores the model's own values. Overrides are applied only when they change.
- **Determinism (RNF-03)**: the model's rotation is core `model3dRotation(node, localMs)`: the `rotX` / `rotY` / `rotZ` keyframes in degrees plus `autoSpin.degPerSec × localMs / 1000` on its axis. A glTF clip (`clipName`, else the first; a missing name warns once and draws the rest pose) is posed with `AnimationMixer.setTime(localMs / 1000)` (looping), starting from the stored rest pose whenever the clip changes. No clock and no randomness: a frame depends only on the node, the time and the size, in any seek order. `check:determinism` scans this package.

## Resources and context loss

- `dispose(nodeId)` releases the node's geometries, materials, textures (closing `ImageBitmap`s), skeletons and animation mixer (`stopAllAction`, `uncacheClip`, `uncacheRoot`). Preparing a node with another source releases the old model first. When the last node is released the environment map and three's DFG lookup texture are disposed too, so `renderer.info.memory` returns to zero geometries and textures.
- The Pixi renderer disposes a node when it leaves the renderer's retained scenes (or the document), and every prepared node on `destroy()` or when another bridge is set; it never destroys the bridge. `destroy()` releases everything, disposes the decoders and forces the WebGL context to be released at once (browsers cap live contexts).
- **Context loss**: while the bridge's WebGL context is lost `draw` returns `undefined` (the Pixi renderer shows the placeholder). After `webglcontextrestored` three uploads the models again, the environment map is made again on first use and the bridge calls `onContextRestored` (an option), so the host draws a new frame even when nothing else would (the editor requests a render). A context the browser never gives back keeps the placeholders. A lost Pixi context is handled by renderer-pixi as for every other node.

## Tests

`bun run test:browser` (project `renderer-3d`, headless Chromium with SwiftShader WebGL):

- `bridge.test.ts`: a golden per primitive (and the torus in the room environment), the synthetic animated glTF of `scripts/synthetic-gltf.ts` at 0, 0.5 and 1 s (the orb right, top, left) with goldens, seek-order independence (frames identical in shuffled order), clip looping and selection, a missing clip warning, single-file glTF equal to the GLB, an OBJ with material overrides and their removal, camera and rotation (auto-spin equals the keyframed angle), aspect, every limit and error code, texture downscaling, `probe`, disposal back to zero `renderer.info.memory`, context loss and restore (with `onContextRestored`), an OBJ with a bad face index refused as `parse`, `destroy`, and canvas sizing (`'auto'` picks `'fit'` on this SwiftShader page and `'shared'` on a GPU; `'shared'` draws nodes of different sizes without resizing the canvas, pixel for pixel as `'fit'` draws them).
- `pixi.test.ts`: the bridge through renderer-pixi: z-order between 2D nodes, opacity, a colour filter and a blend mode on the 3D sprite, an animated glTF identical in any seek order and released when removed, a frame budget for software GL (five 3D nodes of five sizes at 640x360 next to 2D nodes, each frame timed until its GL work is done: median at most 50 ms and p95 100 ms; not run on CI, where SwiftShader on shared runners takes 0.2-8.7 s per 3D frame; the 2D frame alone takes about 13 ms on SwiftShader), and what five 3D nodes add to a 1080p frame against the same layout in 2D (16 ms per node; not run on CI). The 60 fps budget at 1080p needs a GPU: `bun run bench:3d` (`tests/bench/gpu/frame-3d.bench.test.ts`) renders six animated 3D nodes plus 2D content at 1080p and gates p95 frame cost at 16 ms on hardware WebGL (only recording the numbers on software WebGL); it runs by hand on a GPU machine, not on CI, and measured p95 9.0-9.4 ms on an Apple M1 Max.

Goldens (`test/goldens/*.png`) are compared by SSIM (at least 0.9) against one baseline for every platform, so differences in SwiftShader's anti-aliasing and shading precision between macOS and Linux pass while a wrong pose, colour, light or camera does not. A missing golden is written (outside CI; in CI it fails and the actual render goes to `test/__actual__/`), and `VITE_CF_UPDATE_GOLDENS=1` rewrites them. Look at regenerated PNGs before committing them.

## Not yet

Shadows, several models or lights per node, PBR texture overrides, hosting the Draco / Basis decoders (the host passes their folders), and WebGPU rendering of 3D nodes (the bridge always uses WebGL 2; it works under a WebGPU Pixi renderer because frames are handed over as bitmaps).
