# S1: PixiJS canvas as a HyperFrames frame source

**Verdict: pass.** The frame source works with the real HyperFrames 0.9.107 runtime: `hyperframes snapshot` captured correct frames of exported mode 1 projects (a 2D fixture and the Studio demo with video and 3D), and frames drawn in order and in reverse have identical pixels. The spike's own pass criterion, a 150-frame MP4, could not run on the development machine (no Docker; its FFmpeg is deliberately left broken) and moved to CF-404, whose `render-server-docker` CI job renders it through the HyperFrames producer in the render image: exactly 150 frames (see below). The fallback (capturing frames ourselves) is **not** needed.

The project under test is what CF-401 ships: `exportFrameSourceProject` from `@canvasforge/exporter-hyperframes` (see its [README](../../packages/exporter-hyperframes/README.md)).

## What was verified

| Check | How | Result |
|---|---|---|
| Static composition contract | `validateHyperframeHtmlContract` from `@hyperframes/core@0.9.107` on the 2D, media and Studio demo exports (`packages/exporter-hyperframes/test/project.test.ts`) | pass |
| Lint | `hyperframes@0.9.107 lint --json` (the CLI pinned as a devDependency, never `npx`) on the same three exports: `bun run lint:hyperframes`, about 1.3 s | pass: 0 errors, 0 warnings, 0 info on each |
| Frame source under the real runtime | `hyperframes snapshot <2d project> --at 0,1.233333,3` with the CLI's cached `chrome-headless-shell` | pass: three correct frames (gradient, blur, keyframed shape, Inter text, the crossfade halfway at 1.233 s, the bar chart at 3 s) |
| Studio demo under the real runtime | The zip downloaded by the built Studio's Export HyperFrames button (24 s; video, audio, procedural elements, SVG, 3D with the 3D runtime variant). It is byte-identical to the Node export of the same document. Unzipped, then `hyperframes lint` and `hyperframes snapshot --at 1,5,9,13,17,21` | pass: lint 0 errors, 0 warnings; all six frames correct, including the video frame, the spinning torus and glTF model, the bar chart, the particles and the spectrum; Studio console clean |
| Out-of-order frames identical | Vitest browser test (`packages/exporter-hyperframes/test/frame-source.browser.test.ts`): the project is served by a test service worker and opened in an iframe, with a small stand-in for `window.__hyperframes.registerFrameSource`. Frames 0, 37 and 90 are drawn in order, then in reverse, and the SHA-256 of their pixels is compared | pass for the 2D fixture, a fixture with frame-exact video and three `<audio>` elements, and a 3D fixture (3D runtime variant) |
| Determinism guard | Same test file: `Date.now`, `performance.now`, `Math.random` and `requestAnimationFrame` called from CanvasForge code in render mode throw `DeterminismError`; the page's own calls still work; nothing in CanvasForge calls them while loading or drawing | pass |
| `hyperframes render` to MP4 (150 frames, 5 s) | rendered in CI through the HyperFrames producer in the render image (CF-404 `render-server-docker` job, `packages/render-server/test/docker/container.test.ts`, run 46886792788 on ce85edb) | pass: FFprobe counts exactly 150 frames; stills of frames 90, 37 and 0 drawn out of order match the MP4 frames within SSIM 0.95 (a repeated still byte-identical); see below |

## Environment

- macOS (Apple Silicon), Bun 1.4.2.
- `hyperframes` and `@hyperframes/core` 0.9.107 (exact pins).
- Browser tests: Vitest 4.1.12 browser mode, Playwright Chromium, WebGL through ANGLE + SwiftShader.
- Snapshot: the `chrome-headless-shell` the HyperFrames CLI caches under `~/.cache/hyperframes/chrome/`.

## Findings that shaped CF-401

- `data-no-timeline` on the root is required. Without it, lint expects a `window.__timelines` entry that a frame-source composition does not have.
- HyperFrames mixes only `audio[id][src]` elements, so each `<audio>` gets an `id`. Fades are linear and in seconds. `data-volume` is capped at 3.98 (+12 dB), and volume automation (`data-automation`) is limited to 512 points per lane.
- HyperFrames keeps the pitch when audio plays at a rate other than 1: its render mixer uses an FFmpeg `atempo` chain and its preview sets `preservesPitch`. CanvasForge's Web Audio preview and the CF-305 mix are varispeed (`AudioBufferSourceNode.playbackRate`), so a video node at rate 2 sounds an octave higher in CanvasForge and at the original pitch in HyperFrames. HyperFrames has no varispeed attribute; the exporter writes `data-playback-rate` and reports a `pitch_preserved` warning. Read from the 0.9.107 code, not checked by ear.
- HyperFrames can call a frame source's `dispose` before `ready` resolves (element disconnected, adapter reverted), so the project script destroys a project that finishes loading after dispose.
- The frame source's `render(sourceTime)` gets seconds. The project rounds `sourceTime * 1000` to whole ms, the same rounding as core `frameToMs`, so a frame index maps to the same document time in the editor, in a CF-305 video export and in HyperFrames.
- Third-party libraries (PixiJS's ticker and GC, mediabunny, three) read the clock. The runtime build rewrites those references to frame-time stand-ins. The guard covers only CanvasForge's own code, which must never read the clock.

## The 150-frame render (CF-404)

The 150-frame check now lives in CI's `render-server-docker` job (`packages/render-server/test/docker/container.test.ts`): the render image renders a 5 s, 30 fps mode 1 project of the 2D fixture to MP4 through `renderBundle` (the HyperFrames 0.9.107 producer), FFprobe in the container counts exactly 150 frames, and stills of frames 90, 37 and 0 rendered out of order (a repeat byte-identical) must each be within SSIM 0.95 of the MP4's frame (pixel-exact hashing is not possible against a lossy H.264 frame).

Result: pass in GitHub Actions run 46886792788 (commit ce85edb), test "S1: a 5 s 30 fps mode 1 project renders to an MP4 of 150 frames" (17 s) and "S1: stills drawn out of order (frames 90, 37, 0, 37) are identical when repeated and match the MP4 frames" (9.6 s).
