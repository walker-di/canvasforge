# @canvasforge/render-server

Server rendering for CanvasForge documents (plan section 2.12, CF-404). Node 22 only. It takes a self-contained `.cfz` bundle (core `packBundle`) and writes a video, a still, an SVG or a PDF. Video and stills are drawn by the same PixiJS runtime the editor uses: the document is exported as a HyperFrames mode 1 project ([exporter-hyperframes](../exporter-hyperframes/README.md)) and rendered by the [HyperFrames](https://www.npmjs.com/package/hyperframes) 0.9.107 producer in headless Chrome, then encoded by FFmpeg (plan D10). SVG and PDF need no browser.

The package also ships a small HTTP server (`createServer`, `dist/server.js`) and a [Dockerfile](./Dockerfile). The reference deployment on Cloudflare Containers is `apps/render-worker` (CF-406).

```ts
import { renderBundle } from '@canvasforge/render-server';

const result = await renderBundle({
  bundle: cfzBytes, // or a path to a .cfz file
  output: { kind: 'video', format: 'mp4', quality: 'standard' },
  workDir: '/tmp/renders',
  signal,
  onProgress: ({ stage, fraction }) => console.log(stage, fraction)
});
// result: { path, mime: 'video/mp4', bytes, warnings }
```

## `renderBundle(input)`

| Input | Default | |
|---|---|---|
| `bundle` | required | The `.cfz` bytes (`Uint8Array`) or a file path. |
| `output` | required | See [Outputs](#outputs). |
| `variables` | none | Template values, applied with core `applyTemplateVariables` (strict). Without them the template view is drawn, as in the editor. Image values must name assets in the bundle. |
| `limits` | see [Limits](#limits) | Overrides of `DEFAULT_RENDER_LIMITS`. |
| `workDir` | required | Created if missing. Each render makes a fresh `.cf-render-*` folder in it and always deletes it. |
| `outputPath` | `<workDir>/canvasforge-<uuid>.<ext>` | The output file. A failed render deletes it. |
| `signal` | none | Aborts the render (`aborted`); FFmpeg and Chrome are killed. |
| `onProgress({ stage, fraction })` | none | Stages `unpack`, `transcode`, `export`, `render`, `convert`, `svg`, `pdf`, `done`; `fraction` 0..1 within the stage. |
| `ffmpeg` | `FFMPEG_PATH` / `FFPROBE_PATH`, else `PATH` | `{ ffmpegPath?, ffprobePath? }` for the transcode and still steps. (The HyperFrames producer finds its own FFmpeg: `PATH` or `HYPERFRAMES_FFMPEG_PATH`.) |
| `engine` | `hyperframesEngine()` | What draws exported projects (`renderVideo`, `renderFrame`). Tests pass a fake; `hyperframesEngine({ chromePath?, log? })` takes a headless shell path and a log sink. |

It resolves `{ path, mime, bytes, warnings }`. `warnings` lists what the output does not reproduce exactly (`{ source: 'svg' | 'pdf' | 'hyperframes', code, message, nodeId?, sceneId? }`), for example filters dropped from a Node PDF.

### Outputs

| `output` | Result |
|---|---|
| `{ kind: 'video', format: 'mp4' \| 'webm', fps?, quality? }` | MP4 is H.264 + AAC; WebM is VP9 (with alpha) + Opus, as the HyperFrames producer writes them. `fps` is one of 24, 25, 30, 50, 60, default the document's (or the highest allowed one when the document's is above `maxFps`). `quality` is `draft`, `standard` (default) or `high`. The document size must be even. |
| `{ kind: 'image', format: 'png' \| 'jpeg', sceneId?, atMs?, scale? }` | One frame of the scene (default the first scene) at scene-local `atMs`, default the scene's **poster time** (core `scenePosterMs`: entrances settled, nothing left yet), on the document's frame grid (the nearest frame drawn inside the scene, also when the scene starts or ends between two frames). Drawn by Chrome at the document size; `scale` (0..8, default 1) and JPEG go through FFmpeg (Lanczos). Sound is left out of a still's project, so no audio is mixed. |
| `{ kind: 'svg', sceneId?, atMs? }` | exporter-svg `toSVG` of one scene at `atMs` (default its poster time), through the scene camera, text as glyph outlines. No browser. |
| `{ kind: 'pdf', sceneIds? }` | exporter-pdf `toPDF`: one vector page per scene at its poster time, in Node with [linkedom](https://github.com/WebReflection/linkedom) as the DOM. |

### Pipeline

1. `unpackBundle` (core): the zip is checked before anything is inflated (entry names, count, declared and actual sizes, CRC, zip64, encryption), `document.json` is validated, every asset must be a bundle file (`asset:assets/<name>`, D14), and asset hashes must match. Variables are applied and self-containment is checked again. Limits are enforced.
2. SVG and PDF: text is measured and outlined with exporter-pdf's `documentOutlineMeasurer` over the bundle's own font files. System fonts are never used (spike S5): text in a family without a TrueType, OpenType or WOFF 1.0 file in the bundle rejects with `missing_fonts` (WOFF2 cannot be outlined; use it for the browser outputs only).
3. Video assets drawn by video nodes are transcoded by FFmpeg to VP9 (+ Opus when the source has sound) WebM at a constant frame rate equal to the output fps, one key frame per second, alpha kept (VP8 / VP9 alpha sources are decoded by libvpx for their codec, other alpha codecs natively; spike S3: chrome-headless-shell has no H.264 / AAC decoders). The probe of the result sets the asset's `hasAudio` (and `durationMs`, `width`, `height` when the bundle has none).
4. `exportFrameSourceProject` writes the mode 1 project (fonts required: every family drawn needs a face in the bundle) into the temp folder.
5. The engine renders: `createRenderJob` + `executeRenderJob` of `@hyperframes/producer` for video; a one-frame `png-sequence` render (`range` of one frame) for stills.
6. The temp folder is deleted in every case; on abort or timeout the producer stops Chrome and FFmpeg and the transcode's FFmpeg gets SIGTERM, then SIGKILL after 2 s.

`@hyperframes/producer`, exporter-hyperframes, exporter-svg, exporter-pdf and linkedom are loaded with dynamic `import()` on first use (D17), so an SVG render never loads the producer.

### Limits

| Limit | Default |
|---|---|
| `maxVideoWidth` x `maxVideoHeight` | 1920 x 1080 (either orientation: 1080 x 1920 fits) |
| `maxImageWidth` x `maxImageHeight` | 3840 x 2160 (either orientation), for the document size Chrome draws the frame at and for the output after `scale`: a large document scaled down is refused, not drawn |
| `maxFps` | 30 (software rendering on CPU) |
| `maxDurationMs` | 180,000 (3 min of video) |
| `maxBundleBytes` | 150 MiB, for the bundle file and for the sum of its unpacked entries |
| `maxWallClockMs` | 900,000 (15 min); past it the render is aborted with `timeout` |

### Errors

`renderBundle` rejects with `RenderError`, whose `code` is one of `invalid_options`, `bundle_rejected` (`bundleCode`: core's `BundleError` code, `issues`), `invalid_variables`, `limit_exceeded` (`limit`: the limit's name), `unknown_scene`, `missing_fonts` (`families`), `transcode_failed`, `render_failed`, `timeout` or `aborted`. `error.toJSON()` is what the HTTP server reports.

## HTTP server

```ts
import { serve } from '@hono/node-server';
import { createServer } from '@canvasforge/render-server';

const server = createServer({ token: process.env.TOKEN!, workDir: '/tmp/canvasforge-render' });
serve({ fetch: server.fetch, port: 8080 });
```

`createServer({ token, workDir?, limits? })` returns `{ app, fetch, close }`: `app` is the Hono app, `close()` aborts a running job and deletes the outputs it holds. `dist/server.js` does the above with `TOKEN` (required), `PORT` (default 8080), `HOST` (default `0.0.0.0`) and `WORK_DIR` from the environment, and shuts down on SIGTERM / SIGINT.

| Route | Auth | Result |
|---|---|---|
| `POST /render` | bearer | `multipart/form-data` with `bundle` (file) and `options` (JSON `{ output, variables? }`) → 202 `{ id }`. 400 for a bad request (including malformed `output` / `variables`, checked before the job is accepted), 413 for a bundle over `maxBundleBytes`, 429 while a job is queued or running. Limits are the server's; a request cannot change them. |
| `GET /render/:id` | bearer | `{ id, status: 'queued' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled', progress: { stage, fraction }, error?, mime?, bytes?, warnings?, seconds? }` |
| `GET /render/:id/output` | bearer | The output, streamed, with `content-type`, `content-length` and `content-disposition`. 409 until the job succeeded. |
| `DELETE /render/:id` | bearer | A queued or running job is aborted and answered with its final state (`cancelled`); a finished job and its output are deleted (`{ id, status: 'deleted' }`). |
| `GET /health` | none | `{ ok: true, busy }` |

Every route but `/health` needs `Authorization: Bearer <token>`; the token is compared in constant time (SHA-256 of both sides, then `timingSafeEqual`), and a failure is 401 with `WWW-Authenticate: Bearer`. A process runs one job at a time and keeps only the latest job: accepting a new job deletes the previous job's output.

## Docker

```sh
# from the repository root (the build needs the workspace packages)
docker build --platform linux/amd64 -f packages/render-server/Dockerfile -t canvasforge-render .
docker run --rm -p 8080:8080 -e TOKEN=dev canvasforge-render
curl -s localhost:8080/health
curl -s -H 'Authorization: Bearer dev' -F bundle=@board.cfz -F 'options={"output":{"kind":"video","format":"mp4"}}' localhost:8080/render
```

The image: `node:22-bookworm-slim` with Debian's `ffmpeg`, fontconfig and the libraries chrome-headless-shell needs (the Debian list of `hyperframes browser` 0.9.107); the headless shell itself from `npx hyperframes@0.9.107 browser ensure`, cached in the home of the non-root user `canvasforge`, which runs `CMD ["node", "dist/server.js"]` from `/app/packages/render-server` under `tini` as PID 1 (it reaps the Chrome helper processes a killed browser leaves behind and forwards SIGTERM); the headless-shell download sits before the application layer, so it stays cached when only sources change; the Inter font (OFL 1.1, from `@fontsource/inter`, licence as `OFL.txt` next to it) as the only system font, which only backs CSS generic families (`fixtures/fonts` does not exist yet; documents carry their own fonts). A build stage compiles the packages and the HyperFrames runtime bundles with Bun, and a production-only install (`bun install --production --filter @canvasforge/render-server`) is what the image ships. `linux/amd64` only. The repository-root `.dockerignore` keeps `node_modules`, builds, tests, docs and VCS data out of the context.

## Verified where

- **Locally (Node, macOS):** SVG and PDF renders for real, in vitest and through the compiled `dist/` under plain Node (`test/node-dist.test.ts`, no Vite interop; needs `tsc -b` first) (the Studio demo and the 2D fixture; the SVG page step, fonts plus `toSVG`, measured at a median of 17.6 ms warm for the 1280 x 720 demo cover, 33 ms for the whole call including unpacking, under the 50 ms page target); PNG stills through the real HyperFrames producer and the cached chrome-headless-shell (pixel colours at a keyframed time, byte-identical repeats, the poster default); the transcode, JPEG / scale and video steps with a fake engine and a fake FFmpeg (argument lists, the transcoded asset in the project, abort killing the FFmpeg child); limits, typed errors and malicious bundles (remote URL, path traversal, unexpected entries, oversize and a deflate bomb by declared size, a template value that is a URL); the temp folder gone after success, error, abort and timeout; the server routes with a fake renderer (auth, 429, lifecycle, streaming, DELETE, request validation, `close()`) and one real SVG job. The host FFmpeg of the development machine is broken and was left alone, so no real FFmpeg ran locally.
- **CI (`render-server-docker` job, ubuntu, linux/amd64):** builds the image and runs `test/docker` against the container: health and 401, the S1 check (a 5 s 30 fps mode 1 project to an MP4 of exactly 150 frames, counted by FFprobe in the container), stills of frames 90, 37 and 0 rendered out of order (a repeat byte-identical, each within SSIM 0.95 of the MP4's frame), 429 for a second job, DELETE cancelling a running render, the Studio demo (VP9 video asset transcoded, music track) to MP4 with its 24 s duration within one frame and an AAC stream, PNG / scaled JPEG / SVG / PDF stills and a VP9 WebM, and a remote-URL bundle failing before Chrome starts; after the DELETE and at the end of the suite no Chrome or FFmpeg process and no zombie is left in the container (read from `/proc`), and PID 1 is `tini`. Job polls fail fast when a job ends in another state and after 10 min.
- **Not yet:** SSIM of server frames against the client (Pixi) goldens is the parity suite (CF-407). The full malicious-bundle suite (zip64, encrypted entries, entry-count and nesting bombs over HTTP, `enableInternet: false`) is CF-405. KPI benches (warm still under 500 ms, render factor on `standard-4`) are CF-505.

## Known limits

- PDF in Node has no rasterizer: filters, image tints, video and 3D nodes are dropped or drawn as placeholders (reported in `warnings`); a Chrome-backed rasterizer is a follow-up.
- Server text is laid out in Linux headless Chromium (video, stills) or with the OpenType measurer (SVG, PDF). Linux Chromium rounds glyph advances to whole pixels, so a line can break differently from a macOS preview (spike S5); fonts always come from the bundle.
- `scale` above 1 resamples the rendered frame (Lanczos); the canvas is not redrawn at the higher resolution.
- HyperFrames keeps the pitch of audio played at a rate other than 1 (`pitch_preserved` warning, see exporter-hyperframes).

## Licences

MIT. The HyperFrames packages and Puppeteer are Apache-2.0, Hono MIT, linkedom ISC; the Docker image adds FFmpeg (GPL build from Debian), Chromium's headless shell and the Inter font (OFL). See the repository's `THIRD_PARTY_NOTICES.md`.
