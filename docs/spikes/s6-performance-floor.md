# S6: performance floor (500 nodes and two 1080p videos)

Question (plan section 1, RNF-01): does the editor hold 60 FPS on a 1080p stage with 500 mixed nodes and two 1080p videos, on an M1 Air and a mid-range Windows laptop?

Status: **method and CI bench in place; reference-machine runs open.** Pass or fail of RNF-01 needs the two reference machines with hardware WebGL, which are not available to the CI or the development session.

## Scene

`s6Document()` in [tests/bench/scenes.ts](../../tests/bench/scenes.ts) builds one scene at 1920 x 1080 and 30 fps:

- **500 mixed nodes** in a 25 x 20 grid, each moving and rotating over the scene with two keyframes per property, so every frame changes. The kinds repeat in order: rounded rectangles, stroked ellipses, stars, Bézier paths with round caps, Inter text words, pictures (one shared 480 x 300 PNG) and hexagons. That gives about 71 nodes of each kind.
- **Two 1920 x 1080 VP9 videos**, looping and muted, each shown over half the stage under the nodes. They are encoded in the page with WebCodecs, 30 frames at 30 fps.

## Method

[tests/bench/editor/fps.bench.test.ts](../../tests/bench/editor/fps.bench.test.ts) runs the real editor in Chromium with `resolution: 1`, `zoom: 'fit'` in a 960 x 540 mount, and the real `requestAnimationFrame` clock:

1. Wait until every asset has loaded and both video frames are drawn.
2. Play, and wait for the first playback frame (up to 60 s). Playback hands the videos from WebCodecs decodes to `<video>` elements, and a slow CI runner can take seconds to draw the first such frames.
3. Play for 1 s of warm-up.
4. Count the playback frames the renderer finished (`renderAt` calls that resolved) over the next 5 s. When fewer than 3 have finished by then, the window runs on until it holds 3 or reaches 30 s.

FPS is that count over the window's wall time. A variant fails only when playback is broken: no first frame in 60 s, or no frame in the 30 s window. The bench also records:

- the frame interval (median and 95th percentile);
- the main-thread time of `renderAt`;
- the time from `play()` to the first playback frame;
- the page's idle `requestAnimationFrame` rate, as the ceiling.

Variants separate the costs: the empty stage, the 500 nodes alone, the two videos alone, and the full S6 scene. The weekly `stress.yml` workflow runs it on ubuntu-latest with SwiftShader and keeps the numbers in the `kpi-report` artefact.

To run it on a reference machine, use `bun run bench:editor` (it also runs the stress bench). It launches Playwright's Chromium with SwiftShader, as in CI. For hardware numbers, change the `bench-editor` launch arguments in `tests/bench/vitest.config.ts` (drop the three SwiftShader flags) and run on mains power. Record the result here with the machine, OS, browser and GPU.

## Results so far

Development machine (M1 Max, macOS, Playwright Chromium 151 headless with **SwiftShader**, shared with other heavy jobs, load average above 100), 2026-12-02:

| Variant | FPS | Frame interval median | `renderAt` main thread |
|---|---|---|---|
| Idle page rAF (ceiling) | 120 Hz | — | — |
| Empty 1080p stage | 16.6 | 59.5 ms | 0.2 ms |
| 500 mixed nodes | 9.0 | 109 ms | 1.3 ms |
| Two 1080p videos | 8.6 | 114 ms | 0.5 ms |
| S6 (500 nodes + two videos) | 6.0 | 165 ms | 1.7 ms |

These are software-rendering numbers and say nothing about RNF-01. The main thread spends under 2 ms per frame. The rest is GPU work (SwiftShader rasterising 1080p on the CPU), which `renderAt` only submits. Even the empty stage stays below 60 FPS here.

## Notes for the reference runs

- The renderer draws each frame into a render target and then presents it: one extra full-screen pass, which keeps transitions and `extract` simple. If the reference machines miss 60 FPS, drawing straight to the canvas when no transition or extract needs the target is the first lever. The plan's fallbacks come next: render-group caching per static layer and culling.
- Left (owner): run `bun run bench:editor` with hardware WebGL on an M1 Air and a mid-range Windows laptop, and record the S6 row of each here. That closes S6 and the RNF-01 line of the definition of done.
