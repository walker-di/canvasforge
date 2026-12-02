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
| HyperFrames | Apache-2.0 | Export target of `@canvasforge/exporter-hyperframes` (CF-401). Exported projects follow its composition format (0.9.107); no HyperFrames code is bundled or shipped. `hyperframes` and `@hyperframes/core` 0.9.107 are development dependencies only, used unmodified for `hyperframes lint` and `validateHyperframeHtmlContract` in tests; server rendering with it is planned (CF-404). Source: https://www.npmjs.com/package/hyperframes |
| GSAP | Standard "no charge" GSAP licence | Mode 2 (CF-402) HyperFrames projects reference `gsap@3.15.0` (`gsap.min.js` and, when needed, `CustomEase.min.js`) from the jsDelivr CDN, the version HyperFrames 0.9.107 pins; no GSAP code is bundled or shipped by CanvasForge. `gsap` 3.15.0 is a development dependency of `@canvasforge/exporter-hyperframes`, used unmodified in tests (served in place of the CDN URL and used for its eases). Licence: https://gsap.com/standard-license. Open point (owner / legal decision, CF-402): the licence's Prohibited Uses (section I) include GSAP used in tools that let users build visual animations without code where this competes with Webflow, and section III requires prior written consent for them; whether CanvasForge's Editable export falls under it has not been decided. |
| Runtime bundle of exported HyperFrames projects | MIT / ISC / BSD-3-Clause / MPL-2.0 | `runtime/canvasforge-runtime.js` in each exported project bundles CanvasForge (MIT) with pixi.js, pixi-filters, zod, colord, eventemitter3, ismobilejs and parse-svg-path (MIT), earcut (ISC), tiny-lru (BSD-3-Clause), mediabunny (MPL-2.0, unmodified; source link above) and, in the 3D variant, three.js (MIT, including meshoptimizer's MIT decoder). The build takes this list from its metafile and writes the licence texts of all of them into `runtime/LICENSES.txt` next to the bundle (minifying drops most licence comments; the bundle's first comment points to that file). |

This list is updated whenever a dependency is added.
