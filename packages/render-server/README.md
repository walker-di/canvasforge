# @canvasforge/render-server

Server rendering for CanvasForge documents (plan section 2.12, CF-404). Node 22 only. It takes a self-contained `.cfz` bundle (core `packBundle`) and writes a video, a still, an SVG or a PDF. Video and stills are drawn by the same PixiJS runtime the editor uses: the document is exported as a HyperFrames mode 1 project ([exporter-hyperframes](../exporter-hyperframes/README.md)) and rendered by the [HyperFrames](https://www.npmjs.com/package/hyperframes) 0.9.107 producer in headless Chrome, then encoded by FFmpeg (plan D10). SVG and PDF need no browser.

## Install

```sh
npm install @canvasforge/render-server@next
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

The package also ships a small HTTP server (`createServer`, `dist/server.js`) and a [Dockerfile](https://github.com/walker-di/canvasforge/blob/main/packages/render-server/Dockerfile). The reference deployment on Cloudflare Containers is `apps/render-worker` (CF-406).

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
| `engine` | `hyperframesEngine()` | What draws exported projects (`renderVideo`, `renderFrame`, optional `close`). Tests pass a fake; `hyperframesEngine({ chromePath?, log?, warmBrowserMs?, compileInWorker?, workers?, onPerf? })` takes a headless shell path, a log sink, how long to keep a browser warm between stills (default 0: off), whether the producer compiles each project on a worker thread (default `false`), the capture workers per video and a callback with each render's stage times (see [Performance](#performance)). A host that renders many stills creates one engine with `warmBrowserMs` and passes it to every call, then calls `engine.close()`. |

It resolves `{ path, mime, bytes, warnings }`. `warnings` lists what the output does not reproduce exactly (`{ source: 'bundle' | 'svg' | 'pdf' | 'hyperframes', code, message, nodeId?, sceneId? }`), for example sanitised SVG assets or filters dropped from a Node PDF.

### Outputs

| `output` | Result |
|---|---|
| `{ kind: 'video', format: 'mp4' \| 'webm', fps?, quality? }` | MP4 is H.264 + AAC; WebM is VP9 (with alpha) + Opus, as the HyperFrames producer writes them. `fps` is one of 24, 25, 30, 50, 60, default the document's (or the highest allowed one when the document's is above `maxFps`). `quality` is `draft`, `standard` (default) or `high`. The document size must be even. |
| `{ kind: 'image', format: 'png' \| 'jpeg', sceneId?, atMs?, scale? }` | One frame of the scene (default the first scene) at scene-local `atMs`, default the scene's **poster time** (core `scenePosterMs`: entrances settled, nothing left yet), on the document's frame grid (the nearest frame drawn inside the scene, also when the scene starts or ends between two frames). Drawn by Chrome at the document size; `scale` (0..8, default 1) and JPEG go through FFmpeg (Lanczos). Sound is left out of a still's project, so no audio is mixed. |
| `{ kind: 'svg', sceneId?, atMs? }` | exporter-svg `toSVG` of one scene at `atMs` (default its poster time), through the scene camera, text as glyph outlines. No browser. |
| `{ kind: 'pdf', sceneIds? }` | exporter-pdf `toPDF`: one vector page per scene at its poster time, in Node with [linkedom](https://github.com/WebReflection/linkedom) as the DOM. |

### Pipeline

1. `unpackBundle` (core, see its README for the full list): a strict zip reader (local headers against the central directory, no gaps, overlaps, prepended or trailing data, comments, zip64, encryption, symbolic links), safe and unique entry names, sizes and compression ratios checked before inflating and while inflating, CRC-32. Then `document.json` is validated, every asset must be a bundle file (`asset:assets/<sha256>.<ext>`, D14), file names must be the SHA-256 of their content, and content must match its MIME type by magic bytes, with image sizes read from headers. The document and asset limits below are passed to it. SVG assets are sanitised again with core's `sanitizeSvgDetailed`, which exporter-svg and exporter-hyperframes also use; a change is reported as a `svg_sanitized` warning. Variables are applied, then self-containment and the document limits are checked again. Video and audio assets are checked against the source limits from their declared size and duration, before any process starts.
2. SVG and PDF: text is measured and outlined with exporter-pdf's `documentOutlineMeasurer` over the bundle's own font files. System fonts are never used (spike S5): text in a family without a TrueType, OpenType or WOFF 1.0 file in the bundle rejects with `missing_fonts` (WOFF2 cannot be outlined; use it for the browser outputs only).
3. Media assets. Every video asset the project can load (drawn by video nodes, or only heard through audio nodes and audio-track clips) is probed (FFprobe with `-protocol_whitelist file` and the container format forced from the MIME type: `mov` or `matroska`) and checked against the source video limits (a probe without a frame size is refused), then transcoded by FFmpeg (same input guard, output cut at `maxSourceVideoDurationMs` plus 1 s with `-t`, and a longer output refused) to VP9 (+ Opus when the source has sound) WebM at a constant frame rate equal to the output fps, one key frame per second, alpha kept (VP8 / VP9 alpha sources are decoded by libvpx for their codec, other alpha codecs natively; spike S3: chrome-headless-shell has no H.264 / AAC decoders). So no raw upload reaches Chrome or the producer's audio mix. The probe of the result sets the asset's `hasAudio` (and `durationMs`, `width`, `height` when the bundle has none). Audio assets are probed with the same guard (`mp3`, `wav`, `ogg`, `mov` or `matroska` forced) and must report a duration within `maxSourceAudioDurationMs`.
4. `exportFrameSourceProject` writes the mode 1 project (fonts required: every family drawn needs a face in the bundle) into the temp folder.
5. The engine renders: `createRenderJob` + `executeRenderJob` of `@hyperframes/producer` for video; a one-frame `png-sequence` render (`range` of one frame) for stills, in a warm browser when the engine keeps one.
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
| `maxEntries` | 2000 zip entries |
| `maxAssetBytes` | 100 MiB per asset file |
| `maxDocumentBytes` | 16 MiB for `document.json` |
| `maxNodes` | 10,000 nodes |
| `maxKeyframes` | 100,000 keyframes |
| `maxTextLength` | 1,000,000 characters of text |
| `maxAssets` | 2000 assets |
| `maxScenes` | 2000 scenes |
| `maxAudioClips` | 5000 clips over all audio tracks |
| `maxAssetSide` | 16,384 px, the longer side of an image asset, read from its header |
| `maxAssetPixels` | 40,000,000 px per image asset |
| `maxFontBytes` | 32 MiB per font file |
| `maxSourceVideoWidth` x `maxSourceVideoHeight` | 3840 x 2160 (either orientation) for video assets, from the document and from FFprobe |
| `maxSourceVideoDurationMs` | 1,800,000 (30 min) per video asset, declared or probed; the transcode stops a second past it |
| `maxSourceAudioDurationMs` | 1,800,000 (30 min) per audio asset, declared or probed (the probe must report one) |

The document and asset limits default to core's `BUNDLE_LIMITS` and are passed to `unpackBundle` (`bundleLimits(limits)` does the mapping). A bundle over any of them rejects with `limit_exceeded` and `limit` set to the render limit's name. Every check runs before Chrome or FFmpeg starts.

### Errors

`renderBundle` rejects with `RenderError`, whose `code` is one of `invalid_options`, `bundle_rejected` (`bundleCode`: core's `BundleError` code, `issues`), `invalid_variables`, `limit_exceeded` (`limit`: the limit's name), `unknown_scene`, `missing_fonts` (`families`), `transcode_failed`, `render_failed`, `timeout` or `aborted`. `error.toJSON()` is what the HTTP server reports.

## HTTP server

```ts
import { serve } from '@hono/node-server';
import { createServer } from '@canvasforge/render-server';

const server = createServer({ token: process.env.TOKEN!, workDir: '/tmp/canvasforge-render' });
serve({ fetch: server.fetch, port: 8080 });
```

`createServer({ token, workDir?, limits?, log?, warmBrowserMs?, workers?, logPerf? })` returns `{ app, fetch, close }` (`log` receives failure details for the operator, default `console.error`): `app` is the Hono app, `close()` aborts a running job, deletes the outputs it holds and releases the warm browser. `warmBrowserMs` (default 0) keeps the default engine's browser warm that long after each still, `workers` sets its capture workers per video, and `logPerf` logs one `canvasforge render <id> perf {...}` line per finished job (milliseconds per step, and the producer's stage times, capture workers and whether the warm browser was reused). `dist/server.js` does the above with `TOKEN` (required), `PORT` (default 8080), `HOST` (default `0.0.0.0`), `WORK_DIR`, `WARM_BROWSER_MS` (default 30000; 0 turns it off), `RENDER_WORKERS` (default: the producer's sizing) and `LOG_RENDER_PERF=1` from the environment, and shuts down on SIGTERM / SIGINT.

| Route | Auth | Result |
|---|---|---|
| `POST /render` | bearer | `multipart/form-data` with `bundle` (file) and `options` (JSON `{ output, variables? }`) → 202 `{ id }`. 400 for a bad request (including malformed `output` / `variables`, checked before the job is accepted), 413 for a bundle over `maxBundleBytes`, 429 while a job is queued or running or another upload is being read. Limits are the server's; a request cannot change them. |
| `GET /render/:id` | bearer | `{ id, status: 'queued' \| 'running' \| 'succeeded' \| 'failed' \| 'cancelled', progress: { stage, fraction }, error?, mime?, bytes?, warnings?, seconds? }` |
| `GET /render/:id/output` | bearer | The output, streamed, with `content-type`, `content-length` and `content-disposition`. 409 until the job succeeded. |
| `DELETE /render/:id` | bearer | A queued or running job is aborted and answered with its final state (`cancelled`); a finished job and its output are deleted (`{ id, status: 'deleted' }`). |
| `GET /health` | none | `{ ok: true, busy }` |

Every route but `/health` needs `Authorization: Bearer <token>`; the token is compared in constant time (SHA-256 of both sides, then `timingSafeEqual`), and a failure is 401 with `WWW-Authenticate: Bearer`. A process runs one job at a time and keeps only the latest job: accepting a new job deletes the previous job's output.

Request hardening (CF-405):

- The body limit (`maxBundleBytes` plus 1 MiB of form overhead) is checked before the body is buffered: from `Content-Length` when it is sent, and while reading a chunked body otherwise. Either case gets 413.
- The job slot is taken before the body is read: a second upload while one is being read or a job runs gets 429 without its body being read, so at most one body is in memory.
- The form may hold only `bundle` and `options`. `options` may be at most `MAX_OPTIONS_BYTES` (64 KiB), or the request gets 413.
- Job ids are the server's own UUIDs, compared exactly. Any other id gets the same 404 body and is never echoed.
- Error bodies carry only typed codes and messages. Temp, work, output and bundle paths in a `RenderError` message are replaced by `<temp>`, `<workDir>`, `<output>` and `<bundle>`. `renderBundle` itself never puts the text of the engine, the producer, an exporter, the file system or FFmpeg into a message: an untyped failure is `render_failed` "the render failed", an FFmpeg failure a fixed message per step (`video asset <id> could not be transcoded`, `the still could not be converted`), with the original error as `cause`. The server writes the whole cause chain (`errorDetail`, FFmpeg stderr included) to `log` (default `console.error`), never to the client. An unexpected error in a route is a bare 500 `internal`. Stack traces are never sent.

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

- **Locally (Node, macOS):** SVG and PDF renders for real, in vitest and through the compiled `dist/` under plain Node (`test/node-dist.test.ts`, no Vite interop; needs `tsc -b` first) (the Studio demo and the 2D fixture; the SVG page step, fonts plus `toSVG`, measured at a median of 17.6 ms warm for the 1280 x 720 demo cover, 33 ms for the whole call including unpacking, under the 50 ms page target); PNG stills through the real HyperFrames producer and the cached chrome-headless-shell (pixel colours at a keyframed time, byte-identical repeats, the poster default); the transcode, JPEG / scale and video steps with a fake engine and a fake FFmpeg (argument lists, the transcoded asset in the project, abort killing the FFmpeg child); limits, typed errors and the malicious-bundle suite (`test/security.test.ts`: about 30 hostile bundles, each for video and image output, all rejected with the fake engine, FFmpeg and FFprobe never called and the work folder left empty; source video limits from the document and from the probe; the FFprobe input guard; SVG assets sanitised in the SVG output and in the engine's project; no external URL in the mode 1 project or the SVG output; media only heard through audio nodes or clips transcoded and measured like drawn video; audio durations and clip counts; probes without a duration or frame size; fixed client messages for engine and FFmpeg failures; a seeded fuzz of `renderBundle` that allows only typed refusals, never `render_failed` from a crash, and writes nothing outside its work folder); the temp folder gone after success, error, abort and timeout; the server routes with a fake renderer (auth, 429, lifecycle, streaming, DELETE, request validation, `close()`) and one real SVG job; request hardening (a chunked body over the limit stopped while streaming, `Content-Length` over the limit, `options` over 64 KiB, unknown form fields, hostile job ids, a second upload refused with 429 while a chunked one is still read, untyped failures and route errors kept out of responses and logged, a deflate bomb over HTTP rejected by the real `renderBundle` before the engine runs). The host FFmpeg of the development machine is broken and was left alone, so no real FFmpeg ran locally.
- **CI (`render-server-docker` job, ubuntu, linux/amd64):** builds the image and runs `test/docker` against the container: health and 401, the S1 check (a 5 s 30 fps mode 1 project to an MP4 of exactly 150 frames, counted by FFprobe in the container), stills of frames 90, 37 and 0 rendered out of order (a repeat byte-identical, each within SSIM 0.95 of the MP4's frame), 429 for a second job, DELETE cancelling a running render, the Studio demo (VP9 video asset transcoded, music track) to MP4 with its 24 s duration within one frame and an AAC stream, PNG / scaled JPEG / SVG / PDF stills and a VP9 WebM, and a remote-URL bundle failing before Chrome starts; after the DELETE no FFmpeg process, no zombie and no Chrome other than the server's one warm browser (`WARM_BROWSER_MS`, default 30 s) is left in the container (read from `/proc`), at the end of the suite no Chrome at all once the warm browser's idle time has passed (polled for up to 60 s), and PID 1 is `tini`. Job polls fail fast when a job ends in another state and after 10 min. `test/docker/media-guard.test.ts` runs the FFmpeg input guard with the image's real FFmpeg on synthetic media generated in the container from lavfi sources: an MP4 with AAC sound (forced `-f mov`), MP3, WAV and Ogg Vorbis audio, and a WebM written to a pipe so its header has no duration, which a 1 s `maxSourceVideoDurationMs` refuses after the `-t` cut (first passed in run 46934357848). `test/docker/hyperframes-fixtures.test.ts` exports every fixture `lint:hyperframes` lints, mode 1 and mode 2, and renders each to MP4 with `hyperframes render` in a second container of the image started with `--network none`, checking the FFprobe frame count and sampled frames for content and motion (first passed in run 47114069222).
- **Parity with the client (CF-407):** the parity suite ([`tests/parity`](https://github.com/walker-di/canvasforge/blob/main/tests/parity/README.md)) draws 20 golden scenes with this package (PNG stills, and one MP4 whose frames FFmpeg extracts) and with renderer-pixi in Chromium, and gates SSIM >= 0.99 for stills and >= 0.98 for frames that went through a video codec, plus a pixel guard (differing pixels, mean and 16 x 16 window colour shifts). The `video` scene includes a VP9 clip with alpha, so the libvpx alpha decode and the `yuva420p` transcode are compared with real pixels there. Locally (`renderBundle` in process, macOS) every scene but the FFmpeg-dependent ones reached its gate (most at SSIM 1.0, text and filters at 0.997 or more); the gate itself is the Docker job of `.github/workflows/parity.yml`, which passed 74/74 compares in run 46934357984 (06e6213); that run's renders are the committed baselines, and later runs on main pass.
- **Not yet:** A full outbound network block or CSP hook at the Chrome level (HyperFrames 0.9.107 only exposes `PRODUCER_RESTRICT_PAGE_NETWORK=true` for private/loopback IPs, not general outbound blocking); the mode 1 project references only its own files, and the reference Cloudflare deployment (`apps/render-worker`, CF-406) starts the container with `enableInternet: false`. The render factor on the real `standard-4` instance (spike S4).
- **Stress and KPI benches (CF-505):** [`tests/bench`](https://github.com/walker-di/canvasforge/blob/main/tests/bench/README.md) runs this package weekly in `.github/workflows/stress.yml`. Against the image (server job): 50 sequential jobs in one container (hard gates: no Chrome / FFmpeg child or zombie after any job, no temp folder or stale output, `/tmp` not growing, the server's JS heap after a forced GC at most 4 % higher in jobs 41-50 than in jobs 11-20 (read through a Node inspector the bench run opens on the container's loopback, never published; the image's default command has none), and container RSS window medians within a loose 25 %; external and ArrayBuffer memory recorded), and a warm 1080p still (also in process on the runner) and the 10 s 1080p30 video render factor (recorded). The SVG fast path runs `renderBundle` in process in Node on the editor job's runner, not in the image (hard gate: every Studio demo page under 50 ms; the 500-node S6 page recorded). Locally (macOS, `dist/server.js`, no working FFmpeg): 50 PNG / SVG / PDF / cancelled jobs left no children, zombies or temp folders, RSS +5 % (local mode sees the server's process tree and orphans whose command line names its private work / temp folder; only the container run reads every process); the producer signal: `@hyperframes/producer` 0.9.107 adds an abort listener it never removes to an `AbortSignal.any` of the caller's signal, which kept about 0.9 MB per successful MP4 job alive in a long-running server; the engine now passes the producer a private signal per render and aborts it once the render settles (`test/engine-signal.test.ts`; the producer should remove that listener upstream); a warm 1080p PNG still took 1.24 s in process before the warm browser and about 0.95 s after it (see [Performance](#performance)); SVG pages 18-31 ms for the Studio demo and 37 ms for a 500-node 1080p page.

## Performance

Where a PNG still and an MP4 spend their time with HyperFrames 0.9.107, and what the engine does about it. `hyperframesEngine({ onPerf })` (and `LOG_RENDER_PERF=1` in the server, one `canvasforge render <id> perf {...}` log line per job) reports the producer's stage times, the capture workers and why it chose them, and whether a still used the warm browser.

- **Compile on the calling thread.** The producer compiles each project on a new worker thread; starting that worker cost 350-470 ms per render, the compile itself about 10 ms. The engine sets `HF_COMPILE_WORKER_ENTRY` to a file that does not exist (`COMPILE_ON_CALLING_THREAD`), which makes the producer compile in place. A host that already sets the variable keeps its value; `compileInWorker: true` keeps the worker.
- **Warm browser for stills.** With `warmBrowserMs` (the server defaults to 30 s, `WARM_BROWSER_MS`), the engine holds a lease on a chrome-headless-shell from `@hyperframes/engine`'s browser pool, launched with the same arguments the producer would use for a one-frame render of that size. The producer's own `acquireBrowser` then reuses it instead of launching Chrome. One browser per size; a still of another size replaces it; it is closed after `warmBrowserMs` without stills and by `engine.close()` (the server's `close()`). If the producer ever launches its own browser anyway (another pool key), the engine logs a warning and stops warming. A warm still is byte-identical to a cold one (`test/png-engine.test.ts`).
- **What is left of a still** is the CanvasForge runtime's first draw in the page (Pixi WebGL on SwiftShader, then a pixel readback) and the PNG screenshot; a page pool would need a producer hook to hand a loaded page to a one-frame render.
- **Video.** Capture dominates: each 1080p frame is a CPU-bound SwiftShader draw of 320-630 ms on a 4-vCPU runner, about the same for every demo scene. The VP9 transcode of the demo's video asset took about 70 ms and the encode streams beside capture. The producer picks one capture worker on 4 vCPU (`boundBy: contention`); 2, 3 and 4 explicit workers (`workers`, `RENDER_WORKERS`) rendered no faster on the same runner. In-page encoding needs `drawElement` capture and an H.264 page encoder, which Linux software rendering does not have.

## Known limits

- PDF in Node has no rasterizer: filters, image tints, video and 3D nodes are dropped or drawn as placeholders (reported in `warnings`); a Chrome-backed rasterizer is a follow-up.
- Server text is laid out in Linux headless Chromium (video, stills) or with the OpenType measurer (SVG, PDF). Linux Chromium rounds glyph advances to whole pixels, so a line can break differently from a macOS preview (spike S5); fonts always come from the bundle.
- `scale` above 1 resamples the rendered frame (Lanczos); the canvas is not redrawn at the higher resolution.
- HyperFrames keeps the pitch of audio played at a rate other than 1 (`pitch_preserved` warning, see exporter-hyperframes).

## Licences

MIT. The HyperFrames packages and Puppeteer are Apache-2.0, Hono MIT, linkedom ISC; the Docker image adds FFmpeg (GPL build from Debian), Chromium's headless shell and the Inter font (OFL). See the repository's `THIRD_PARTY_NOTICES.md`.
