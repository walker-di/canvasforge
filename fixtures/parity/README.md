# Golden scenes (parity suite)

[`scenes.ts`](./scenes.ts) holds the 20 golden documents of the parity suite (CF-407): CanvasForge documents of 480 x 270 px at 30 fps, each with the document times to compare, its SSIM gate and, if any, its known client/server difference. See [`tests/parity/README.md`](../../tests/parity/README.md) for how they are drawn and compared.

| Scene | Covers |
|---|---|
| `shapes` | rect, rounded rect, ellipse, polygon, star; fills, strokes, joins; rotation and skew; a colour variable over a stale literal fill |
| `paths` | cubic / quadratic curves, arcs, compound paths, open strokes with caps |
| `gradients` | linear gradients at several angles and stop counts, radial gradients |
| `image-crop` | fill / contain / cover, crop rects, tint, opacity, rotation; an image variable with its default |
| `text-latin` | Inter 400 / 700: alignments, wrapping, line height, letter spacing; a `{{ text }}` variable with its default |
| `text-japanese` | Noto Sans JP: grapheme wrapping with kinsoku, centred and right-aligned |
| `text-mixed` | Latin runs in Inter and Japanese runs in Noto Sans JP in one paragraph |
| `rich-text` | style runs: weight, size, colour, underline, strike, background |
| `filters` | blur (animated), colour, colour matrix, drop shadow, a chain |
| `chroma-mask` | chroma key, a picture masked by a star, an inverse mask |
| `svg-import` | vector mode, recolour, texture mode |
| `groups-blend` | nested groups, layer opacity, hidden layer, a guide layer (never drawn), blend modes |
| `motion` | keyframes with easings; all nine effect presets in every phase core draws them in, typewriter part-way typed; nine times over two scenes (also the MP4 check) |
| `transitions-2d` | crossfade, slide (left, up, down), wipe (diagonal, right), zoom; each kind mid-way and near the end |
| `transitions-2d-b` | iris, glitch (mid-way and near the end), fade through a colour, cut |
| `transitions-3d` | cube, flip, door at two progress values each |
| `camera` | scene camera push-in |
| `video` | video nodes: crop, trim, playback rate, loop, drop shadow; a VP9 video with alpha over stripes (gate 0.98) |
| `model3d` | all four primitives (cube, torus, crystal, phone mockup): environment, material, wireframe, spin |
| `procedural` | bar chart, particles, spectrum at three times |

Everything is synthetic: shapes and text are written in `scenes.ts`; the pictures are the Studio's generated PNGs (`apps/studio/src/lib/demo-photo.ts`, `demo-greenscreen.ts`); the videos are the Studio's synthetic `demo-video.webm` (`scripts/gen-demo-video.ts`) and [`alpha-video.webm`](./alpha-video.webm) here (a 2 s, 192 x 108 VP9 clip with an alpha channel drawn on a canvas, made by `scripts/gen-parity-alpha-video.ts`); the fonts are Inter and Noto Sans JP from `@fontsource` (SIL Open Font License 1.1, licence texts in those packages), resolved at run time rather than copied here. The module is free of DOM and Node APIs, so the browser side of the suite imports it too.
