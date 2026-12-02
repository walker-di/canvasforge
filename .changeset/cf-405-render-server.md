---
'@canvasforge/render-server': minor
---

CF-405: bundle security and request hardening.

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
