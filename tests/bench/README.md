# Stress and KPI benches

The stress jobs and KPI benches of the implementation plan (section 2.14, item CF-505) and the PRD's success metrics (section 8). They are not part of `bun run test:all`: they take minutes and their numbers depend on the machine. They run weekly in [`.github/workflows/stress.yml`](../../.github/workflows/stress.yml), on every push to `main` that changes this folder or that workflow, and by hand. The unit tests of their gates and documents (`test/`) do run in `test:all` (vitest project `bench`).

| Script | What it measures | Gate |
|---|---|---|
| `bun run bench:editor` | 100 editor mount / destroy cycles in Chromium; editor FPS of the S6 scene | Stress: hard. FPS: recorded |
| `bun run bench:3d` | CF-308's 1080p frame budget: six animated 3D nodes and 2D content in the editor, hardware WebGL | **Hard on a GPU: p95 frame cost <= 16 ms**; recorded only on software WebGL |
| `bun run bench:svg` | The SVG fast path per page in Node | **Hard: every Studio demo page < 50 ms** (warm median); the S6 page recorded |
| `bun run bench:server` | Warm 1080p still, 10 s 1080p30 video render factor, 50 sequential server jobs | Still and factor: recorded. Stress: hard (heap after GC, children, temp folders, loose RSS band) |
| `bun run bench:report [folders…] [--out dir] [--expect all\|bench,…] [--gate]` | Merges every record into `kpi.json` and `kpi.md` (and the GitHub job summary) | `--gate` exits 1 on a failed hard gate or a missing expected record |

Every bench writes a record to `tests/bench/out/<bench>.json` (git-ignored; `CF_BENCH_OUT` moves it, inside or outside the repository): the metrics with their targets, gate and status, the environment (browser, WebGL renderer, CPU, mode) and the raw series per cycle or job. The workflow uploads them as the `bench-editor` and `bench-server` artefacts and the merged `kpi-report`. A bench that fails before its end writes no record, so the report takes `--expect`: each job's summary expects its own benches and the report job expects all six (`--expect all`); a missing record is listed as a failed hard gate instead of disappearing from the summary.

These are heavy runs. On a shared machine, run each through the machine's job lease, one at a time.

## Editor (Chromium, `bench-editor`)

Headless Chromium with SwiftShader WebGL (as in CI), launched with `--js-flags=--expose-gc` and `--enable-precise-memory-info`.

**Mount / destroy stress** (`editor/stress.bench.test.ts`). The stress document (`scenes.ts`, `stressDocument`) is one 1280 x 720 scene with Inter text with a style run, a picture, a looping VP9 clip encoded in the page, a 3D cube primitive and a shape. Each cycle:

1. Creates a full editor: renderer-pixi, the stage interaction, the browser font loader, the lazy video pipeline and the shared 3D bridge.
2. Waits until the video frame and the 3D frame are on the stage.
3. Twice: plays for 120 ms, pauses, seeks back and samples the live WebGL objects.
4. Destroys the editor and removes its mount.
5. Collects garbage twice through CDP `HeapProfiler.collectGarbage` and samples.

Hard gates:

- **JS heap** (CDP `Runtime.getHeapUsage`): the mean of the last 10 cycles is at most 10 % above the mean of cycles 10 to 20. A shrinking heap passes.
- **Destroyed editors collected:** a `WeakRef` to every destroyed editor and its renderer; after a final forced GC at most one of each may still be reachable. The heap window gate cannot see this leak on its own: keeping all 100 destroyed editors alive measured +9.8 %, just under its 10 %.
- **WebGL while mounted:** PixiJS loses its context on destroy, and the browser frees the objects of a lost context, so counts after destroy cannot show what the renderer left undeleted. Each cycle therefore runs two identical play / pause / seek rounds while mounted; the second may not add a texture, buffer, framebuffer, renderbuffer or program, and the counts after it never exceed cycle 10's.
- **WebGL after destroy:** live contexts, textures, buffers, framebuffers, renderbuffers and programs never exceed the count after cycle 10. They are counted by wrapping the WebGL prototypes; objects of a lost or collected context count as freed.
- **Other resources:** open `VideoDecoder`s, `document.fonts` faces, DOM elements and canvases never exceed the count after cycle 10.
- **Renderer textures:** the renderer's own `managedTextures` while mounted is the same in every cycle.

`CF_BENCH_CYCLES=30` runs fewer cycles for a quick local look; CI runs 100.

**Editor FPS, spike S6** (`editor/fps.bench.test.ts`, method in [docs/spikes/s6-performance-floor.md](../../docs/spikes/s6-performance-floor.md)). The S6 document (`s6Document`) is a 1920 x 1080 stage with 500 animated mixed nodes (rectangles, ellipses, stars, polygons, paths, Inter text and pictures, about 71 of each) over two looping 1920 x 1080 VP9 videos. The editor plays it with the real `requestAnimationFrame` clock. FPS is the number of `renderAt` calls that finished in a 5 s window after a 1 s warm-up. The record also has the frame interval (median, 95th percentile) and the main-thread time of `renderAt`. Four variants separate the costs:

- the empty stage;
- the nodes alone;
- the videos alone;
- the full scene.

The page's idle `requestAnimationFrame` rate is recorded as the ceiling. FPS is recorded, not gated: RNF-01 is defined on reference hardware, and CI draws with software WebGL.

## 1080p 3D frame budget (Chromium with a GPU, `bench-3d`)

CF-308's 60 FPS budget for several 3D nodes at 1080p (`gpu/frame-3d.bench.test.ts`). Not part of the weekly workflow: GitHub's runners have no GPU, and this gate means something only on one. Run it by hand on a machine with a GPU, through the job lease on a shared machine.

The document (`frame3dDocument` in `scenes.ts`) is a 1920 x 1080 scene with six 3D nodes of 300 to 420 px, all animated: the synthetic animated GLB (`scripts/synthetic-gltf.ts`) playing its clip, an OBJ pyramid with a material override, and the cube, torus, crystal and phone mockup primitives. Four use the room environment, as the Studio inserts them; two use plain lights. Around them are a gradient backdrop, a picture, an Inter title and 24 moving shapes. The editor plays it at resolution 1 with the real `requestAnimationFrame` clock, 1 s of warm-up and then 5 s per pass:

- **Natural:** playback as a viewer gets it. Records the frame interval (median, p95), FPS and the main-thread time of `renderAt`.
- **Synced:** every `renderAt` is followed by a 1 px read-back of the stage canvas. The read-back waits until the GPU has finished that frame, including the 3D bitmaps uploaded into Pixi. That is the **frame cost**, and its 95th percentile is the gate. On a 120 Hz page it sits at the 8.3 ms refresh interval, so it is an upper bound of the GPU work.

The bench reads the unmasked WebGL renderer (`WEBGL_debug_renderer_info`) into the record. On a software rasteriser (SwiftShader, llvmpipe, WARP) it records the numbers with a note and skips the gate: there the 2D frame alone is over 33 ms at 1080p. On a GPU the gate is hard. Headless Chromium would pick SwiftShader, so the project launches it with ANGLE on Metal (macOS) or D3D11 (Windows), plus `--enable-gpu --ignore-gpu-blocklist` (`gpuLaunchArgs` in `vitest.config.ts`). `CF_BENCH_3D_GL=software` forces SwiftShader, to check the software path. The record is `editor-3d-frame.json`.

Measured on an Apple M1 Max (Chromium 151 headless shell, ANGLE Metal), with the machine's load average at 120-140: p95 frame cost 9.0-9.4 ms, natural playback at the page's 120 Hz. Before the bridge fix below it was 18.4 ms.

## SVG fast path (Node, `bench-svg`)

`renderBundle({ output: { kind: 'svg', sceneId } })`, timed from the bundle bytes to the written SVG: unpack, validation, font parsing for outlines, `toSVG` and the write. Per page means per scene, measured as one cold run and then the median of 10 warm runs. The pages are the nine scenes of the Studio demo and the 1080p S6 scene without its videos (500 nodes, 71 pictures). **Every Studio demo page's warm median must be under 50 ms: this is the hard KPI gate** (PRD section 8: the server still target falls back to it when a warm browser cannot meet 500 ms). The S6 page is recorded, not gated: it measured 37 ms on an M1 Max (40 ms and a 55 ms p95 under load), too close to 50 ms for a slower CI runner to tell a regression from the hardware. The gate is verified in CI: stress run 47002524535 (737ad97) measured 19.9-29.3 ms per Studio demo page, recorded in the plan's CF-505 note, and later stress runs on main pass.

## Render server (`bench-server`)

The server runs in one of two places:

- **Container:** the render-server container over HTTP when `CF_RENDER_URL`, `CF_RENDER_TOKEN` and `CF_RENDER_CONTAINER` are set. This is the stress workflow, with the same Dockerfile and layer cache as the `render-server-docker` job of `ci.yml`. The workflow starts it as `docker run ... canvasforge-render:ci node --inspect=127.0.0.1:9229 dist/server.js`: tini stays the entrypoint, the inspector listens on the container's own loopback, and only port 8080 is published (on the runner's loopback). The image's default command has no inspector.
- **Local:** otherwise a local `node --inspect=127.0.0.1:0 packages/render-server/dist/server.js` (the inspector's URL is read from its stderr). This needs `bun run build` and the headless shell from `bunx hyperframes@0.9.107 browser ensure`. FFmpeg outputs (JPEG, MP4, WebM, the 3D still with its video transcode) and the video factor are left out when `ffmpeg -version` fails, and the record says so. `CF_BENCH_SERVER_NODE_ARGS` passes extra Node flags to the local server, for example `--expose-gc --import <probe.mjs>` when hunting a leak. The local server gets a private folder holding its `WORK_DIR` and its `TMPDIR`; the process checks see the server and its descendants, plus processes reparented out of its tree (to launchd or init) whose command line names that folder (Chrome's profile, FFmpeg's paths) or that were seen below the server before. An orphan that matches neither is not seen locally; only the container run, which reads every process in `/proc`, rules that out. A server that does not answer `/health` in 30 s is killed and its folder removed.

The three benches:

- **Warm 1080p still:** the Studio demo cover drawn at 1920 x 1080 (`scaledDocument`: every layer in one group scaled 1.5). One cold render, then the median of five warm ones. It is timed two ways: in process with `renderBundle`, which is the PRD's "JSON parse to final buffer" (when the producer's headless shell is cached on the runner), and over HTTP from the POST to the downloaded PNG. The target is < 500 ms, recorded.
- **Video render factor:** the first 10 s of the Studio demo at 1920 x 1080 and 30 fps to MP4 at `standard` quality: video, music, 3D and transitions. The factor is the server-side job seconds over 10 s. The target is < 4x on CPU, recorded. The GitHub runner (4 vCPU) stands in for the `standard-4` instance until spike S4 runs on Cloudflare.
- **50 sequential jobs:** PNG, SVG, PDF, JPEG, MP4, WebM, a 3D still whose video is transcoded first, and a render cancelled with `DELETE` while Chrome or FFmpeg runs, every tenth job. Hard gates after every job:
  - no FFmpeg or FFprobe process, no zombie and no Chrome or chrome-headless-shell other than the server's one warm browser tree, polled for up to 10 s; after job 50 a final check waits up to 60 s, past the warm browser's idle time, and then allows no Chrome at all;
  - no `.cf-render-*` temp folder, and at most the last output, in the work folder;
  - in the container, `/tmp` holds no more entries after job 50 than after job 20;
  - **JS heap after a forced GC:** after every job the bench forces two full GCs in the server and reads its `process.memoryUsage()` (`server/inspector.ts`: a small Chrome DevTools Protocol client, `HeapProfiler.collectGarbage` twice and then `Runtime.evaluate`, run with `node -e` through `docker exec` in the container or directly against the local server's loopback inspector). The mean `heapUsed` of jobs 41 to 50 may be at most 4 % above the mean of jobs 11 to 20; a shrinking heap passes. The 4 % comes from local runs of the CI job mix: +1.9 % without video jobs, +1.3 % with the producer signal fix below, +6.2 % with the leak it fixed. Jobs 1 to 10 run every job kind once, so modules, the producer and V8's heap reach their working size before the warm-up window. `external` and `arrayBuffers` after the GC are recorded with their window change (no gate).
  - RSS (the sum of VmRSS over the container's processes, read from `/proc`, sampled after the forced GC): the median of jobs 41 to 50 within ±25 % of the median of jobs 11 to 20. This is a loose band for gross native growth only. Raw RSS moves by about 40 MB either way with V8's heap headroom and the allocator (drops of about 37 MB when V8 shrinks its heap, spikes of about 40 MB after each cancelled job), so the plan's ±10 % on RSS could not tell a leak from that noise. Compare window statistics, not single samples: the record's note gives the window medians and the server process's window means. The cgroup's anonymous memory is recorded too.

The inspector is a debugging interface to the server process: it is opened only in these bench runs, bound to loopback (the container's own, never published), and the bench's client refuses a non-loopback URL.

## Findings and fixes (CF-505)

- **3D bridge resized its canvas per node (CF-308).** The first hardware run of `bench:3d` missed 16 ms: p95 18.4 ms, `renderAt` 14.5 ms on the main thread. The shared Three canvas was resized for every node of another size, and each resize waits for the GPU (about 2 ms on the M1 Max). On a GPU the bridge now keeps the canvas at the largest node's size and copies each frame out at the node's own size (`canvasSizing`, `packages/renderer-3d/src/bridge.ts`). That brought p95 to 9.0-9.4 ms. Software rasterisers keep the per-node resize, which is cheaper there. Regression tests: "canvas sizing" in `packages/renderer-3d/test/bridge.test.ts`.

- **SVG pages repeated a picture's bytes per image node.** The S6 page embedded the same 480 x 300 PNG 71 times: a 41 MB SVG, 109 ms. `toSVG` now writes each raster asset once in `<defs>`, and every image node is a `<use>` of it with its own frame and tint. The page is now 37 ms and 0.96 MB. The regression test is in `packages/exporter-svg/test/to-svg.test.ts` ("repeated pictures").
- **Editor heap grows about 15 KB per cycle.** A heap snapshot diff of 20 cycles showed three PixiJS `TextStyle` / `CanvasTextMetrics` entries per cycle. They sit in `CanvasTextMetrics._measurementCache`, an LRU that PixiJS bounds at 1000 entries. Every new `TextStyle` has a new `uid`, so its entries are new keys. The cache is bounded and owned by PixiJS, not a leak: it adds +3.2 % over 100 cycles, under the 10 % gate. WebGL objects, decoders, fonts, DOM and canvases all return to the baseline. One WebGL context stays alive across cycles with no objects on it: the shared 3D bridge (plan D18), by design.
- **The server kept about 0.9 MB of JS heap per successful MP4 job.** The weekly stress run 46993067528 failed its RSS gate. Forcing GCs and reading the heap per job showed `heapUsed` after GC growing in steps of 0.8 to 1.0 MB exactly at the MP4 jobs (71.2 MB in jobs 11-20, 75.7 MB in 41-50, 78.2 MB in 61-70 of a longer local run of the CI mix). The retainer: `@hyperframes/producer` 0.9.107's `encodeWhileCapturing` (H.264 MP4 with JPEG capture and 1 < workers < CPUs) builds `AbortSignal.any([input.abortSignal, stop.signal])` and adds an abort listener that it never removes, and `stop` is not aborted on success. Node keeps such a composite signal (in `gcPersistentSignals`) until a source aborts, and the listener's closure holds the render input, including the 1 MB HyperFrames runtime script. The render server's engine now hands the producer a private `AbortController` per render, forwards the job's abort to it and aborts it once the render settles (`packages/render-server/src/engine.ts`; regression test `packages/render-server/test/engine-signal.test.ts`, which fails without the fix). With the fix the same local run went 62.5 to 64.1 MB over jobs 11-30, flattening, against 65.9 to 71.8 MB before. The rest of the RSS failure was measurement: the note compared single samples (server process 220.7 MB at job 20 against 300.5 MB at job 50) inside the ±40 MB sawtooth. The gate is now the heap after GC (above). Upstream, the producer should remove that listener or abort `stop` when the encode ends; reporting it is the owner's call.
- **Warm 1080p still: over the 500 ms target.** Each still is a one-frame HyperFrames producer render. Since 54fca4d the engine leases a warm browser from `@hyperframes/engine`'s pool between stills (`hyperframesEngine({ warmBrowserMs })`; the server keeps it 30 s, the bench 60 s) and has the producer compile on the calling thread. A local warm 1080p PNG still went from 1.24 s to about 0.95 s; in CI, stress run 47015114782 (54fca4d) measured 1751 ms in process and 1548 ms over HTTP, against 2900 / 3160 ms before. What remains is the runtime's first draw in the page (Pixi WebGL on SwiftShader, then a pixel readback) and the PNG screenshot (see the render-server README's Performance section); a page pool would need a producer hook. The SVG fast path stays the hard gate, as the plan says.
- **Editor FPS on SwiftShader is far below 60.** Even the empty 1080p stage stays below 60. This is software WebGL on a loaded machine, not a reference measurement. The renderer draws each frame into a render target and then presents it, which costs one extra full-screen pass. That pass and the S6 fallbacks (render-group caching per static layer, culling) are the levers if the reference machines miss 60 FPS.
