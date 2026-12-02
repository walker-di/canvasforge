# Spikes

One note per spike (S1 to S6 in the [implementation plan](../implementation-plan.md)), each ending in a clear pass or fail and the decision taken.

| Spike | Question | Status |
|---|---|---|
| S1 | PixiJS canvas as a HyperFrames frame source | [s1-hyperframes-frame-source.md](s1-hyperframes-frame-source.md): partial pass (lint, contract, snapshot and out-of-order hashes pass; the MP4 render moves to CF-404) |
| S2 | Zero-copy Three.js to PixiJS | Not run yet; needed before CF-308. Phase 1 (separate renderer, texture copy) is the default |
| S3 | Video decode in headless Chrome (H.264, VP9) | Not run yet; the render pipeline transcodes to VP9 regardless |
| S4 | Cloudflare Container render end to end | Not run yet; needs a Cloudflare account set up by the maintainer |
| S5 | Text line-break parity, PixiJS vs SVG | [s5-text-parity.md](s5-text-parity.md) |
| S6 | 500 nodes and two 1080p videos at 60 FPS | [s6-performance-floor.md](s6-performance-floor.md): method and CI bench in place (CF-505); SwiftShader numbers recorded; the reference-machine runs (M1 Air, mid-range Windows laptop) are open |
