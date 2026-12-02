# Third-party notices

CanvasForge is MIT licensed. It depends on, or is designed to work with, the following projects. Each keeps its own licence.

| Project | Licence | Used for |
|---|---|---|
| zod | MIT | Runtime validation of the document schema |
| immer | MIT | Immutable document store and patches |
| fflate | MIT | Zip read/write for `.cfz` bundles |
| PixiJS | MIT | 2D GPU rendering (`@canvasforge/renderer-pixi`, peer dependency) |
| pixi-filters | MIT | Drop shadow and other filters |
| three.js | MIT | 3D nodes (`@canvasforge/renderer-3d`, peer dependency, unmodified; loaded only for documents with 3D). Its addons are used as shipped: `GLTFLoader`, `OBJLoader`, `RoomEnvironment`, the optional `DRACOLoader` / `KTX2Loader`, and the meshopt decoder (`examples/jsm/libs/meshopt_decoder.module.js`, MIT, from meshoptimizer by Arseny Kapoulkine). Source: https://github.com/mrdoob/three.js |
| mediabunny | MPL-2.0 | Video probing and frame-exact decoding (`@canvasforge/video`, dependency, unmodified; loaded only for documents with video). Source: https://github.com/Vanilagy/mediabunny |
| HyperFrames | Apache-2.0 | Export target and server rendering (planned packages) |

This list is updated whenever a dependency is added.
