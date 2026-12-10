# @canvasforge/render-server

## 0.1.1

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/core@0.3.0
  - @canvasforge/exporter-svg@0.2.0
  - @canvasforge/exporter-hyperframes@0.2.0
  - @canvasforge/exporter-pdf@0.1.1

## 0.1.0

### Minor Changes

- 805fdab: CF-404: server rendering.
  
  New published package `@canvasforge/render-server` (Node 22; depends on exporter-svg and exporter-pdf):
  
  - `renderBundle({ bundle, output, variables?, limits?, workDir, outputPath?, signal?, onProgress?, ffmpeg?, engine? })` renders a self-contained `.cfz` bundle to a video (`mp4` H.264 + AAC, `webm` VP9 + Opus, through the HyperFrames 0.9.107 producer), a still (`png` / `jpeg`, one frame through the same producer, at the scene's poster time by default, `scale` by FFmpeg), an `svg` (exporter-svg in Node, text outlined from the bundle's fonts) or a `pdf` (exporter-pdf in Node with linkedom). Video assets are transcoded to VP9/Opus WebM at a constant frame rate with a 1 s GOP first. Limits default to 1920 x 1080 video, 3840 x 2160 images (the drawn document size and the scaled output), 30 fps, 180 s, 150 MiB bundles and 15 min wall clock; failures reject with `RenderError` (`invalid_options`, `bundle_rejected`, `invalid_variables`, `limit_exceeded`, `unknown_scene`, `missing_fonts`, `transcode_failed`, `render_failed`, `timeout`, `aborted`). The temp folder is always deleted and child processes are killed on abort.
  - `createServer({ token, workDir?, limits? })`: a Hono app with `POST /render`, `GET /render/:id`, `GET /render/:id/output`, `DELETE /render/:id` and `GET /health`, a bearer token compared in constant time, one job per process (429 otherwise); malformed output options get 400 before a job is accepted. `dist/server.js` serves it with `TOKEN` and `PORT`.
  - `packages/render-server/Dockerfile` (built from the repository root): `node:22-bookworm-slim`, FFmpeg, the Chromium libraries, the HyperFrames headless shell, Inter (OFL) as the only system font, a non-root user, `tini` as PID 1, linux/amd64.
- d690a96: CF-405: bundle security and request hardening.
  
  - `RenderLimits` gains document and asset limits, which default to core's `BUNDLE_LIMITS` and are passed to `unpackBundle`:
    - `maxEntries`, `maxAssetBytes`, `maxDocumentBytes`
    - `maxNodes`, `maxKeyframes`, `maxTextLength`, `maxAssets`, `maxScenes`, `maxAudioClips`
    - `maxAssetSide`, `maxAssetPixels`, `maxFontBytes`
  - It also gains source media limits: `maxSourceVideoWidth` / `maxSourceVideoHeight` (3840 x 2160), `maxSourceVideoDurationMs` and `maxSourceAudioDurationMs` (30 min each). These are checked from the document before any process starts, and from FFprobe before FFmpeg or Chrome. A video probe without a frame size and an audio probe without a duration are refused; the transcode stops a second past the duration limit and a longer output is refused.
  - Every video asset the project can load is transcoded, also one only heard through audio nodes or audio-track clips; audio assets are probed.
  - Limit failures from the bundle are reported as `limit_exceeded` with the render limit's name. New exports: `bundleLimits` and `renderLimitOf`.
  - After variables are applied, `assertSelfContained` and `assertDocumentLimits` run again.
  - SVG assets are sanitised with core's `sanitizeSvgDetailed` on the render path. A change is reported as a `svg_sanitized` warning (`source: 'bundle'`).
  - FFprobe and FFmpeg get an input guard: `-protocol_whitelist file` and a forced input format (`mov`, `matroska`, `mp3`, `wav` or `ogg`, from the asset's MIME type). New exports: `inputGuardArgs` and `inputFormatForMime`.
  - Error messages never carry engine, producer, exporter or FFmpeg text: untyped failures are `render_failed` "the render failed" and FFmpeg failures a fixed message per step, with the original error as `cause`. Typed messages replace temp, work, output and bundle paths with placeholders. New export `errorDetail` (the cause chain, for logs).
  - `createServer` hardening:
    - The body limit applies before buffering, including chunked bodies.
    - `options` may be at most `MAX_OPTIONS_BYTES` (64 KiB, else 413), and the form may hold only `bundle` and `options`.
    - The job slot is taken before the body is read, so a second upload (chunked too) gets 429 at once.
    - Job ids are compared exactly and never echoed.
    - Failure details go to the new `log` option (default `console.error`), never to clients; a route error is a bare 500.
- 54fca4d: Faster stills: the HyperFrames engine compiles projects on the calling thread instead of a new worker per render, and can keep a chrome-headless-shell warm between stills of one size (`hyperframesEngine({ warmBrowserMs })`, released after the idle time and by the new `engine.close()`); the server keeps one engine with a 30 s warm browser (`WARM_BROWSER_MS`). New `onPerf` callback and `LOG_RENDER_PERF=1` log line with the producer's stage times, and a `workers` option (`RENDER_WORKERS`) for capture workers per video.

### Patch Changes

- e643764: CF-407: the parity suite (`tests/parity`, `.github/workflows/parity.yml`) draws 20 golden scenes with `renderBundle` (PNG stills and one MP4) and with renderer-pixi in Chromium, and gates SSIM >= 0.99 for stills and >= 0.98 for frames that went through a video codec, plus a pixel guard (differing pixels, mean and 16 x 16 window colour shifts); one golden scene draws a VP9 video with alpha through the server's libvpx decode. No API change.
  
  - New Docker test `test/docker/media-guard.test.ts` (run by the `render-server-docker` CI job): the FFmpeg input guard with the image's real FFmpeg on synthetic media generated in the container from lavfi sources. It covers an MP4 video with AAC sound through the forced `mov` demuxer, MP3, WAV and Ogg Vorbis audio through `mp3`, `wav` and `ogg`, and the `-t` cut of a WebM whose header has no duration, which a 1 s `maxSourceVideoDurationMs` must refuse.
  - The README's "Verified where" section describes the parity suite and the new test.
- aa150a8: CF-504: README links to the Dockerfile and the parity suite are GitHub URLs, so they open as rendered pages from npm and from the API reference instead of raw copies. No code changes.
- 737ad97: The HyperFrames engine no longer leaks about 1 MB of JS heap per successful MP4 render in a long-running server. `@hyperframes/producer` 0.9.107 combines the caller's abort signal with its own in `AbortSignal.any` and adds an abort listener that it never removes, so Node kept that composite signal, and the render input its listener closes over, alive for as long as the caller's signal never aborted. The engine now gives the producer a private signal per render, forwards the caller's abort to it and aborts it once the render settles. Cancelling a render works as before.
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
- Updated dependencies [e4f9599]
- Updated dependencies [e6373c7]
- Updated dependencies [eb67077]
- Updated dependencies [805fdab]
- Updated dependencies [d690a96]
- Updated dependencies [909cbf4]
- Updated dependencies [aa150a8]
- Updated dependencies [aa150a8]
- Updated dependencies [a7f73a6]
- Updated dependencies [8bdd3ef]
- Updated dependencies [3a4fe7b]
  - @canvasforge/core@0.2.0
  - @canvasforge/exporter-svg@0.1.0
  - @canvasforge/exporter-pdf@0.1.0
  - @canvasforge/exporter-hyperframes@0.1.0
