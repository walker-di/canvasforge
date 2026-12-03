# Parity suite (CF-407)

Client vs server visual parity (PRD RNF-02, plan section 2.14). The 20 golden scenes in [`fixtures/parity/scenes.ts`](../../fixtures/parity/scenes.ts) are drawn twice from the same `.cfz` bundle bytes:

- **client:** `@canvasforge/renderer-pixi` in Chromium with software WebGL (SwiftShader), the way the editor and an exported project draw: the browser font loader over the bundle's fonts, a `@canvasforge/video` media pipeline in exact mode for video nodes, the shared Three.js bridge of `@canvasforge/renderer-3d` for model3d nodes, a manual clock (`client.browser.test.ts`);
- **server:** `@canvasforge/render-server` PNG stills (`{ kind: 'image', sceneId, atMs }`: the exported HyperFrames mode 1 project drawn by the HyperFrames producer in headless Chrome), plus one encoded video check: the `motion` scene rendered to MP4 and its frames extracted by FFmpeg (`server.test.ts`).

Each server frame is scored against the client frame of the same document time with SSIM and a pixel guard (`compare.test.ts`) and gated. Plan D10 makes parity structural (the same Pixi code on both sides); this suite proves it per scene and catches what is not shared: Chrome builds, font loading, video transcoding, the producer's capture.

## Gates

| Frames | Gate | Scored by |
|---|---|---|
| Server stills (PNG) | SSIM >= **0.99** | `ssim.ts`, and FFmpeg's `ssim` filter where FFmpeg runs (the Docker job); the lower score is gated |
| The `video` scene's stills (the server transcodes every video asset to VP9 WebM first, spike S3) | SSIM >= **0.98** | same |
| The MP4 check's frames | SSIM >= **0.98** on the codec's **yuv420p** planes | `ssimPlanes` in `ssim.ts` and FFmpeg's `ssim` on the same raw planes in the container; the lower score is gated. The RGB SSIM is reported for information |
| Docker job only: current client and server frames against committed baselines, if `baselines/` exists | SSIM >= 0.99 | same |

SSIM is a mean over every 8 x 8 window, so on these mostly flat frames a missing word (a 40 x 16 px patch) or a +6 shift of one channel still scores above 0.99. Every row is therefore also held to a **pixel guard** (`pixelStats` in `ssim.ts`, limits `IMAGE_PIXEL_GUARD` / `VIDEO_PIXEL_GUARD` in `fixtures/parity/scenes.ts`, checked by `frameFailures` in `report.ts`):

| Frames | Pixels whose largest channel difference is over 16 | Shift of a channel's mean over the frame | Shift of a channel's mean over any 16 x 16 window (8 px stride) |
|---|---|---|---|
| Stills and baselines (SSIM 0.99) | <= 0.1 % | <= 1 (of 255) | <= 4 |
| Through a video codec (SSIM 0.98) | <= 5 % | <= 2 | <= 12 |

Locally the client and server stills measure at most 0 %, 0.29 and 1.3 (`filters`); a missing word gives a window shift of 75 to 150 and about 0.25 % differing pixels, a +6 red shift a mean shift of about 6 (or a window shift of 5 on a white frame). The codec limits are deliberately loose (codec noise and 4:2:0 chroma move single pixels, not 16 x 16 means). The first Docker run measured the codec floor (the server still against the server's own MP4 frame) at most 3.4 % / 1.24 / 5.3, inside them; that run decoded the MP4 with FFmpeg's default conversion, before the explicit BT.709 decode below, so the `mp4-codec-floor` rows of the next run, 46934357984 (06e6213), are the reference.

### Why the MP4 frames are scored in YUV

The producer encodes H.264 in yuv420p (BT.709, limited range), so every MP4 frame has lost three quarters of its chroma samples. On the `motion` scene's thin saturated orange typewriter text that alone moves the **RGB-plane** SSIM of a frame far below 0.98: on the first Docker run (GitHub run 46931836141), the server still against the server's own MP4 frame, where the codec is the only difference, scored 0.965 to 0.996 in RGB planes (0.977 at 2300 ms, 0.965 at 3800 ms) but 0.998 to 0.9995 on the yuv420p planes. A renderer that matches the server bit for bit could not pass an RGB-scored gate, so the MP4 rows score the gate where the codec works: the MP4 frame's raw yuv420p planes (extracted by FFmpeg without conversion) against the client still converted with the producer's matrix (FFmpeg `scale=out_color_matrix=bt709:out_range=tv`, in the container; `rgbToYuv420p` elsewhere), Y, U and V weighted by size, (4 Y + U + V) / 6, as FFmpeg does. The gate value is unchanged.

The **pixel guard stays on RGB**: the MP4 frame is decoded explicitly with BT.709 limited range (`scale=in_color_matrix=bt709:in_range=tv`, accurate rounding, full chroma interpolation), and the mean and 16 x 16 window shifts are the colour-matrix and range detectors. A BT.601 / BT.709 or tv / pc mismatch leaves the YUV planes identical (SSIM 1) and costs the RGB SSIM little, but shifts saturated colours by 10 or more; `test/gate.test.ts` shows the window shift catching it. These limits must not be loosened to make a codec row pass. Every run also writes an informational **`mp4-codec-floor`** row per MP4 frame (server still against its own MP4 frame, in both domains), so the evidence behind the gate's domain and the codec guard is re-measured each time. `test/gate.test.ts` pins the gate numbers, the "lower of the two SSIM scores" rule, and that a missing word and a colour shift fail while anti-aliasing-sized noise passes.

`ssim.ts` is FFmpeg's `vf_ssim` algorithm (8 x 8 windows at a 4 px stride from 4 x 4 block sums, FFmpeg's integer constants, mean over windows, "All" = mean of the planes) on planar RGB; FFmpeg is run with `format=gbrp` on both inputs so it scores the same planes. `test/ssim.test.ts` checks it against a direct window-by-window implementation.

A scene that cannot reach its gate because of a real renderer difference is not given a lower gate: fix the renderer, or add a `known: { frames?, reason }` entry to the scene. Its rows then run as `it.fails` (the run stays green while the difference exists and fails once it is fixed, so the entry gets removed) and show as `known` in the report.

### Known differences and exclusions

- **Known differences:** none. The first Docker run (GitHub run 46931836141) failed 40 of 66 compares; none became a `known` entry, see "First Docker run" below.
- **Audio** is not compared: stills are silent and the video check compares pictures. Audio parity of the MP4 is covered by render-server's Docker tests (AAC stream, duration) and `@canvasforge/video`'s RMS envelope tests.
- **Effect presets, transitions, model3d, template variables and guide layers are all drawn:** every preset in every phase core draws it (`motion`, including a typewriter text part-way typed), every transition kind and direction (the timed 2D kinds mid-way and near the end), all four model3d primitives, a text, an image and a colour variable with their defaults (`text-latin`, `image-crop`, `shapes`; the colour binding over a stale literal), and a visible guide layer that both sides must leave out (`groups-blend`: renderer-pixi's `hideGuides` on the client, the HyperFrames export's guide check on the server). `test/scenes.test.ts` fails if one goes missing.
- **Alpha video:** `video` draws [`fixtures/parity/alpha-video.webm`](../../fixtures/parity/alpha-video.webm) (VP9 with an alpha stream) over stripes. The server decodes it with libvpx (FFmpeg's native vp9 decoder drops alpha) and keeps the alpha through its transcode; the client decodes it with mediabunny. Like the rest of `video`, it runs in the Docker job only (it needs FFmpeg).
- **Dashed strokes:** `shapes` has one, but renderer-pixi draws dashes solid for now (on both sides), so it does not test dash patterns.
- **SVG text:** the texture-mode SVG has no `<text>`: SVG text uses system fonts, which differ between the two images by design (documents carry their own fonts).
- **glTF / OBJ model assets:** `model3d` uses the four primitives only (cube, torus, crystal, mockup); asset models go through the same bridge and are covered by renderer-3d's own tests. Draco / KTX2 are refused by the server runtime anyway.
- **Audio nodes and clips** draw nothing.
- **Template values** (`renderBundle`'s `variables`, the editor's template values) are not passed: both sides draw the defaults. render-server's own tests cover values.
- **SVG and PDF outputs** of render-server are not part of this suite (no browser draws them on the server); exporter-svg and exporter-pdf have their own parity tests against Pixi.

### First Docker run

Run 46931836141 failed every frame with Latin text (`text-latin`, `rich-text`, `text-mixed`, the `motion` stills, and the text labels of `camera`, `procedural`, `transitions-2d`, `transitions-2d-b`, `transitions-3d` and `video`) and the MP4 frames. Masked outside the text boxes, the AA-level scenes were bit-identical; the non-text raster noise (`filters`, `gradients`, `groups-blend`, `chroma-mask`, at most 4 levels) already passed. The cause was the client's launch: Linux headless Chrome hints fonts fully by default (whole-pixel advances, so wider lines and a different line break in `text-latin`), while the producer passes `--font-render-hinting=none`. CJK advances are whole pixels either way (`text-japanese` passed), and macOS ignores the flag (local runs scored about 1.0). Fixes, none of them a gate or guard change:

1. the client launches with the producer's flags (`browser-args.ts`, checked against the engine's `buildChromeArgs` by `test/browser-args.test.ts`);
2. in the Docker job the client runs the producer's own chrome-headless-shell (`CF_PARITY_CHROME`, installed by `client.Dockerfile` with the same `hyperframes browser ensure` as the render-server image); the report header shows both sides' Chrome (client user agent and WebGL renderer, the producer's `--version`), and the compare step fails if a pinned client's build is not the producer's;
3. the MP4 frames are scored in yuv420p (above).

What only CI could prove, CI run 46934357984 (06e6213) proved (74/74 compares passed): Linux hinting with the new flags (`text-latin` keeps "dog," on line 2), Playwright driving chrome-headless-shell, and the raw-plane extraction. If a text row trips the guard later, diagnose the glyph positions again before anything else; a guard change needs a measured same-binary noise floor (two client runs in the same image), documented next to the guard.

## Running it

```sh
bun run test:parity                 # client, then server, then compare
bun tests/parity/run.ts --only client   # one step: client | server | compare
```

Locally (no Docker): the client step runs in the repository's Playwright Chromium (or the binary `CF_PARITY_CHROME` names), with the producer's flags; the server step runs `renderBundle` in process with the real HyperFrames producer and the headless shell `bunx hyperframes@0.9.107 browser ensure` caches. Scenes that need FFmpeg (the `video` scene: its asset is transcoded) and the MP4 check are **skipped** when no working FFmpeg is on `PATH` (`out/server/skipped.json`, shown as `skipped` in the report). Local numbers are a development check, **not the gate**: font rasterisation and the Chrome builds differ between machines.

Outputs go to `tests/parity/out/` (git-ignored; `CF_PARITY_OUT` moves it): `bundles/` (the `.cfz` of every scene and `manifest.json`), `client/` and `server/` (`<scene>@<ms>.png`), `server-video/` (`<scene>@<ms>.mp4.png`, RGB, and `<scene>@<ms>.mp4.yuv`, the raw yuv420p planes), `client/browser.json` and `server/browser.json` (the Chrome each side ran), and `report/` with `report.json` (the browsers in `meta`; every row: scores and their domain, gate, status, notes), `report.md`, `index.html` (client, server and difference pictures side by side) and `yuv/` (stills converted to yuv420p in the container).

Environment variables:

| Variable | Meaning |
|---|---|
| `CF_PARITY_OUT` | Output folder (default `tests/parity/out`). |
| `CF_PARITY_SERVER_URL`, `CF_PARITY_SERVER_TOKEN` | Draw the server side with a running render-server container over HTTP instead of `renderBundle` in process. |
| `CF_PARITY_CONTAINER` | Name of that container: FFmpeg runs in it (`docker exec`) to extract video frames and for the FFmpeg SSIM. |
| `CF_PARITY_DOCKER=1` | The Docker job: nothing may be skipped, and committed baselines are compared. |
| `CF_PARITY_FFMPEG` | `none` turns the FFmpeg SSIM off; `local` uses the host's FFmpeg even when a container is set. |
| `CF_PARITY_CHROME` | Chrome binary for the client step (set in `client.Dockerfile` to the producer's chrome-headless-shell); unset = Playwright's Chromium. When set, the compare step requires the producer's Chrome to be the same build; with `CF_PARITY_DOCKER=1` it must be set. |

## In CI (Docker)

[`.github/workflows/parity.yml`](../../.github/workflows/parity.yml) runs nightly, on pull requests labelled `parity`, on pushes to `main` that touch `fixtures/parity`, `tests/parity`, a renderer (core, renderer-pixi, renderer-3d, video, exporter-hyperframes sources) or the render server, and by hand (`workflow_dispatch`); the main `ci.yml` does not run it (it runs only the suite's unit tests, `tests/parity/test`, in the `parity` vitest project). Both sides render in Docker:

0. the packages are built on the runner (`tsc -b` for the workspace packages' `dist/`, `build:runtime` for the HyperFrames runtime bundles), since a fresh checkout has neither;
1. the render-server image is built from `packages/render-server/Dockerfile` (the same image and cache as ci.yml's `render-server-docker` job) and started;
2. the client step runs in [`client.Dockerfile`](./client.Dockerfile) (Node 22, Bun 1.4.2, Playwright 1.62.1's Chromium libraries, and the producer's chrome-headless-shell from `hyperframes@0.9.107 browser ensure`, which `CF_PARITY_CHROME` selects) with the checkout bind-mounted;
3. the server step asks the render-server container for every still and the MP4 over HTTP, FFmpeg in that container extracts the MP4 frames (RGB PNG and raw yuv420p), and the producer's Chrome version is read in the container;
4. the compare step scores every pair with `ssim.ts` and with FFmpeg's `ssim` filter in the container, adds the pixel guard, writes the report (also the job summary) and fails on any gate. The report, client and server frames are uploaded as the `parity-report` artifact.

The gate compares client and server **live, in the same job**, so it needs no committed baseline.

Concurrency is per job and per event (`parity-<event>-<pull request or ref>`): a nightly run and a manual run (an `update_baselines` run, say) never cancel each other; only a newer push to the same pull request cancels its older run. A `labeled` event starts a run only for the `parity` label itself, so adding another label to a `parity` pull request neither restarts nor cancels it.

### Baselines

Baselines are generated in Docker only (local GPU and font output differs; plan section 2.14). To make or refresh them, run the workflow by hand with `update_baselines` checked: it uploads the Docker client and server frames as the `parity-baselines` artifact. A maintainer looks at them and commits the artifact's `client/` and `server/` folders as `tests/parity/baselines/client/` and `tests/parity/baselines/server/`. From then on the Docker job also gates each side against its baseline (SSIM >= 0.99), so a change that moves both renderers the same way still shows up. The committed baselines come from CI run 46934357984 (06e6213): its `parity-report` artifact holds the same Docker client and server frames, recompressed losslessly (pixel-identical) before committing. Any lossless PNG optimiser is fine for a refresh; re-encoding must never change a pixel.

## Files

| File | |
|---|---|
| `../../fixtures/parity/scenes.ts` | The golden documents, their frames, gates and known differences; asset sources (Inter and Noto Sans JP from `@fontsource`, OFL; the Studio's generated pictures and synthetic video). |
| `assets.ts` | Asset bytes and bundles (Node). |
| `setup.ts` | Writes the bundles before the client or server step. |
| `client.browser.test.ts`, `server.test.ts`, `compare.test.ts` | The three steps (projects `parity-client`, `parity-server`, `parity-compare` of `vitest.config.ts`). |
| `server.ts` | HTTP and in-process server backends, FFmpeg in the container (frame extraction, YUV conversion, SSIM), the producer's Chrome version. |
| `browser-args.ts` | The client's Chrome flags (the producer's) and `CF_PARITY_CHROME`. No imports: `vitest.config.ts` loads it. |
| `paths.ts` | Output and baseline folders (Node built-ins only: `vitest.config.ts` imports it, and Vite loads a config without `resolve.alias`, so it must not reach a workspace package whose `dist/` a fresh checkout lacks). |
| `ssim.ts`, `report.ts` | SSIM (RGB planes and yuv420p planes), the BT.709 conversion, the pixel statistics, the gate verdict (`frameFailures`), the browser check and the report. |
| `run.ts` | `bun run test:parity`. |
| `client.Dockerfile` | The client image of the Docker job. |
| `test/` | Unit tests (in `bun run test:all`): SSIM against a reference and `ssimPlanes` (plane sizes, 4 : 1 : 1 weights, the BT.709 conversion); the gates and pixel guard (`gate.test.ts`, also: a bit-exact frame through 4:2:0 passes in YUV, a matrix mismatch and a missing word still fail); the client's Chrome flags against the engine's `buildChromeArgs` and the client image's browser install (`browser-args.test.ts`); the config's import graph (`config.test.ts`); the scenes (20, valid, on the frame grid, server frame choice, coverage of node types, shape kinds, transition kinds and directions with their sampled progress, filters, blend modes, procedural presets, effect presets per phase, model3d primitives, template variables, a guide layer, an alpha video; deterministic bundles). |
