---
'@canvasforge/render-server': minor
---

CF-404: server rendering.

New package `@canvasforge/render-server` (Node 22; unreleased, in the changesets `ignore` list with exporter-svg and exporter-pdf, which it depends on; no published package changes):

- `renderBundle({ bundle, output, variables?, limits?, workDir, outputPath?, signal?, onProgress?, ffmpeg?, engine? })` renders a self-contained `.cfz` bundle to a video (`mp4` H.264 + AAC, `webm` VP9 + Opus, through the HyperFrames 0.9.107 producer), a still (`png` / `jpeg`, one frame through the same producer, at the scene's poster time by default, `scale` by FFmpeg), an `svg` (exporter-svg in Node, text outlined from the bundle's fonts) or a `pdf` (exporter-pdf in Node with linkedom). Video assets are transcoded to VP9/Opus WebM at a constant frame rate with a 1 s GOP first. Limits default to 1920 x 1080 video, 3840 x 2160 images (the drawn document size and the scaled output), 30 fps, 180 s, 150 MiB bundles and 15 min wall clock; failures reject with `RenderError` (`invalid_options`, `bundle_rejected`, `invalid_variables`, `limit_exceeded`, `unknown_scene`, `missing_fonts`, `transcode_failed`, `render_failed`, `timeout`, `aborted`). The temp folder is always deleted and child processes are killed on abort.
- `createServer({ token, workDir?, limits? })`: a Hono app with `POST /render`, `GET /render/:id`, `GET /render/:id/output`, `DELETE /render/:id` and `GET /health`, a bearer token compared in constant time, one job per process (429 otherwise); malformed output options get 400 before a job is accepted. `dist/server.js` serves it with `TOKEN` and `PORT`.
- `packages/render-server/Dockerfile` (built from the repository root): `node:22-bookworm-slim`, FFmpeg, the Chromium libraries, the HyperFrames headless shell, Inter (OFL) as the only system font, a non-root user, `tini` as PID 1, linux/amd64.
