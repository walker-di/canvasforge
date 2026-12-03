---
'@canvasforge/render-server': minor
---

Faster stills: the HyperFrames engine compiles projects on the calling thread instead of a new worker per render, and can keep a chrome-headless-shell warm between stills of one size (`hyperframesEngine({ warmBrowserMs })`, released after the idle time and by the new `engine.close()`); the server keeps one engine with a 30 s warm browser (`WARM_BROWSER_MS`). New `onPerf` callback and `LOG_RENDER_PERF=1` log line with the producer's stage times, and a `workers` option (`RENDER_WORKERS`) for capture workers per video.
