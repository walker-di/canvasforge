---
'@canvasforge/renderer-3d': minor
---

CF-308 1080p frame budget: on a GPU the 3D bridge no longer resizes its shared WebGL canvas for every node of another size (each resize waited for the GPU, about 2 ms on an M1 Max, so six 3D nodes of six sizes cost about 11 ms of a 16 ms frame). The canvas keeps the largest node's size, each node draws into its corner and is copied into a 2D `OffscreenCanvas` of its own size; the bitmaps handed over keep the requested size and the same pixels. On a software rasteriser (SwiftShader, llvmpipe, WARP) it still resizes per node, which is cheaper there. New option `canvasSizing: 'auto' | 'shared' | 'fit'` (default `'auto'`), the resolved mode on `bridge.canvasSizing`, and the type `Model3dCanvasSizing`.
