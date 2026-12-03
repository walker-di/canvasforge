# Spikes

One note per spike (S1 to S6 in the [implementation plan](../implementation-plan.md)), each ending in a clear pass or fail and the decision taken.

| Spike | Question | Status |
|---|---|---|
| S1 | PixiJS canvas as a HyperFrames frame source | [s1-hyperframes-frame-source.md](s1-hyperframes-frame-source.md): pass (lint, contract, snapshot and out-of-order hashes; the 150-frame MP4 passed in CF-404's `render-server-docker` CI job, run 46886792788 on ce85edb) |
| S2 | Zero-copy Three.js to PixiJS | Not run yet; no longer gates CF-308, which shipped phase 1 (a separate Three renderer on a shared `OffscreenCanvas`, frames handed over with `transferToImageBitmap`, `canvasSizing` keeping a shared canvas size on GPUs; the 1080p 3D frame budget verified on an Apple M1 Max with `bun run bench:3d`). S2 is now only the optional zero-copy upgrade (D18) |
| S3 | Video decode in headless Chrome (H.264, VP9) | Not run yet; the render pipeline transcodes to VP9 regardless |
| S4 | Cloudflare Container render end to end | Not run yet; needs a Cloudflare account set up by the maintainer |
| S5 | Text line-break parity, PixiJS vs SVG | [s5-text-parity.md](s5-text-parity.md) |
| S6 | 500 nodes and two 1080p videos at 60 FPS | [s6-performance-floor.md](s6-performance-floor.md): method and CI bench in place (CF-505); SwiftShader numbers recorded; the reference-machine runs (M1 Air, mid-range Windows laptop) are open |
