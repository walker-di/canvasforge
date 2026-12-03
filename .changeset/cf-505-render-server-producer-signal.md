---
'@canvasforge/render-server': patch
---

The HyperFrames engine no longer leaks about 1 MB of JS heap per successful MP4 render in a long-running server. `@hyperframes/producer` 0.9.107 combines the caller's abort signal with its own in `AbortSignal.any` and adds an abort listener that it never removes, so Node kept that composite signal, and the render input its listener closes over, alive for as long as the caller's signal never aborted. The engine now gives the producer a private signal per render, forwards the caller's abort to it and aborts it once the render settles. Cancelling a render works as before.
