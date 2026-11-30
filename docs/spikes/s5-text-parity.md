# S5: text parity, PixiJS vs SVG

**Verdict: conditional pass.** Line breaks match on all 20 fixtures. Horizontal glyph drift is 1 px or less on 19 of the 20. The one failure is a kerning mismatch: canvas text kerns differently from SVG. A one-line fix exists, and with it all 20 fixtures pass. The fix belongs in the renderer, so it is listed under follow-ups. The plan's fallback (Pixi drawing text from an SVG rasterisation) is **not** needed.

Test: `packages/renderer-pixi/test/text-parity.test.ts`. Fixtures and helpers: `packages/renderer-pixi/test/text-parity-fixtures.ts`.

```sh
bunx vitest run --project renderer-pixi packages/renderer-pixi/test/text-parity.test.ts --reporter=verbose
```

## What was measured

1. **Layout.** `layoutText` from `@canvasforge/core` laid out 20 paragraphs, using `createCanvasMeasurer()` from the renderer package. The fixtures cover:
   - Latin text in Inter 400/700, aligned left, center, right and justify
   - letter spacing of +6, -2 and +4 px
   - hard breaks, including an empty line and a trailing newline
   - a word wider than its box
   - kerning pairs
   - runs with mixed sizes and mixed weights
   - digits and punctuation
   - Japanese text in Noto Sans JP 400 (with kinsoku and brackets)
   - mixed Japanese/Latin runs, one of them justified

   Font sizes run from 24 to 96 px, the range used at 1080p. For each fixture, a per-platform baseline (`packages/renderer-pixi/test/goldens/<platform>/s5-layout.json`) stores, per line, the start and end offsets, the line width and each run's x (rounded to 0.01 px). This is the CF-104 acceptance check "S5 fixtures snapshot". A change to line breaking or to run placement fails the comparison.
2. **Two rasters of the same layout**, each on a 1200 x 400 canvas with the text box at (40, 24). Fixtures are rendered one at a time.
   - **Renderer:** `createRenderer` (WebGL, transparent), one text node, `renderScene` then `readPixels`. This is the production path: one Pixi `Text` per run, placed at `run.x` with its baseline on `line.baseline`.
   - **SVG:** `layoutToSvg` writes one `<text>` per run at `x = run.x` and `y = baseline`. Font attributes come from the run style, with `letter-spacing`, `white-space: pre` and `xml:space="preserve"`. The same font files are embedded as `data:` `@font-face` rules, because an SVG image cannot reach `document.fonts`. The SVG is drawn through an `Image` of a Blob URL onto a 2D canvas.
3. **Ink comparison.** Each canvas row is assigned to the line box that contains the row's centre. For each line, the ink extents are measured: the first and last column with alpha > 32. The check is that both rasters have ink in exactly the lines that have visible text, and that `|left diff|` and `|right diff|` are 1 px or less. Vertical drift is reported but not asserted.
4. **Line-isolation guard.** Each line of each fixture is drawn alone as SVG. The test requires all of that line's ink, moved 1 px up or down, to stay inside its own line box. So every band's extents are the ink of that line only, and no ink row of a line is ignored.
5. **Font guard.** Every visible character of every run is drawn at 32 px, once in its own font and once in the bare fallback face. The test requires the two pixel buffers to differ. So no fixture is silently measured with a fallback font.

## Environment

- macOS (Apple Silicon). Vitest 4.1.12 browser mode with `@vitest/browser-playwright`. Playwright 1.62.1, headless Chromium 151.0.7922.34. WebGL runs through ANGLE + SwiftShader (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`).
- Fonts, loaded as `FontFace` from Vite `?url` imports and awaited through `document.fonts` before anything is measured:
  - `@fontsource/inter` 5.3.0: `inter-latin-400-normal.woff` and `inter-latin-700-normal.woff`, with the latin `unicode-range` from the package CSS.
  - `@fontsource/noto-sans-jp` 5.3.1: `noto-sans-jp-japanese-400-normal.woff2`, the `japanese` subset. It covers every kana, kanji and CJK punctuation character the fixtures use; the package CSS gives it no `unicode-range`. It has no Latin glyphs, so in mixed fixtures every Latin word, digit and space is in an Inter run. The font guard enforces this.
- Resolution 1 and no `devicePixelRatio`. A run takes about 3 s of test time.

## Results (max drift per fixture, px, renderer vs SVG)

"Lines" is the number of lines with ink in the renderer and in the SVG. "With fix" is the horizontal maximum when canvas text uses `fontKerning = 'normal'` (see below).

| Fixture | Lines | Left | Right | Vertical | Verdict | With fix |
|---|---|---|---|---|---|---|
| latin-24-left | 4/4 | 0 | 0 | 1 | pass | 0 |
| latin-bold-48-left | 2/2 | 0 | 0 | 0 | pass | 0 |
| latin-36-center | 2/2 | 0 | 1 | 1 | pass | 1 |
| latin-32-right | 2/2 | 0 | 0 | 1 | pass | 0 |
| latin-28-justify | 3/3 | 0 | 1 | 1 | pass | 1 |
| letterspacing-wide-40 | 2/2 | 0 | 0 | 1 | pass | 0 |
| letterspacing-tight-64 | 1/1 | 0 | 0 | 0 | pass | 0 |
| hard-breaks-32 | 3/3 | 0 | 0 | 1 | pass | 0 |
| long-word-48 | 4/4 | 0 | 0 | 1 | pass | 0 |
| display-96 | 2/2 | 0 | 0 | 1 | pass | 0 |
| **kerning-72** | 2/2 | 0 | **7** | 0 | **fail** (`it.fails`) | **0** |
| mixed-sizes | 2/2 | 0 | 0 | 1 | pass | 0 |
| mixed-weights-36 | 2/2 | 1 | 0 | 1 | pass | 1 |
| punctuation-40 | 2/2 | 0 | 0 | 1 | pass | 0 |
| japanese-32-left | 3/3 | 0 | 0 | 1 | pass | 0 |
| japanese-48-center | 2/2 | 1 | 0 | 1 | pass | 1 |
| japanese-40-right | 2/2 | 0 | 1 | 1 | pass | 1 |
| japanese-letterspacing-36 | 2/2 | 0 | 1 | 1 | pass | 1 |
| mixed-ja-latin-36 | 2/2 | 0 | 0 | 1 | pass | 0 |
| mixed-ja-latin-justify-28 | 3/3 | 0 | 1 | 1 | pass | 1 |

The 1 px values are sub-pixel effects. Pixi draws each run's canvas texture at 1x and samples it bilinearly at a fractional `run.x`. The SVG draws its glyphs at the exact fractional position, so an edge pixel's alpha can land on either side of the threshold. These values appear only where `run.x` is fractional: center, right, justify, and runs after the first.

## Why kerning-72 fails, and the fix

Chromium's canvas 2D `fontKerning` defaults to `'auto'`, and with that setting it applies only part of Inter's kerning. SVG text, like HTML, applies all of it.

The probe measured `AWAY TO VAULT. Ty, Yo, P.` in Inter 700 at 72 px:

| Setting | Canvas `measureText` width | Right ink edge (canvas) | Right ink edge (SVG) |
|---|---|---|---|
| `fontKerning` `auto` (default) | 951.71 px | 986 | n/a |
| `fontKerning` `normal` | 945.07 px | 979 | 979 (SVG `auto` or `normal`) |
| `fontKerning` `none` | 1003.64 px | 1037 | 1037 (SVG `none`) |

`text-rendering: optimizeLegibility` and `geometricPrecision` also switch canvas kerning fully on. `letter-spacing` has no effect at 0.

Both the measurer and Pixi `Text` draw on canvas with the `auto` default, so the layout and the renderer agree with each other. Every SVG, HTML or PDF output that kerns fully is narrower by the kerning the canvas skipped. On this line that is 6.64 px, which moves the right ink edge by 7 px. Fixtures with fewer strong kerning pairs per run stay under 1 px, so the gap only showed on the kerning fixture.

None of the other usual suspects caused drift:

- **Letter spacing:** the layout adds `letterSpacing * graphemes`, Pixi uses the native `context.letterSpacing`, SVG uses `letter-spacing`. All three agree to 1 px or less, at +6, -2 and +4 px, in Latin and Japanese.
- **Baseline:** about 1 px lower in Pixi. That is only vertical, and comes from `y = baseline - measureFont().ascent` plus bilinear sampling.
- **Font fallback:** excluded by the font guard.

**Exact fix** (renderer owner; a test agent may not edit renderer source):

1. `packages/renderer-pixi/src/measure.ts`, in `createCanvasMeasurer().measure`, next to `context.letterSpacing = '0px'`: add `if ('fontKerning' in context) context.fontKerning = 'normal';`.
2. Pixi `Text` has no kerning option, and its pooled canvases lose context state whenever they are resized. So the renderer has to set `fontKerning = 'normal'` on Pixi's text contexts before each `measureText`, `fillText` and `strokeText`. It should also clear `CanvasTextMetrics` caches (`clearMetrics()` and `_measurementCache`) when it switches this on. Two ways to do it:
   - Install a `DOMAdapter` whose `createCanvas()` returns canvases whose 2D context methods are wrapped in this way.
   - Or wrap `CanvasRenderingContext2D.prototype` / `OffscreenCanvasRenderingContext2D.prototype` once at renderer init.

The test proves this fix without touching the source. `S5 proposed fix: fontKerning 'normal' for canvas text` wraps both prototypes this way, then builds a new measurer and renderer. With them, all 20 fixtures are within 1 px and kerning-72 drops to 0 px. Afterwards it checks that the prototype methods are the originals again and that a fresh measurer is back to 951.71 px. It has to be a fresh one: a measurer caches per (font, text), so one that already measured the text reports 951.71 even with the patch still in place (a separate test shows this). After applying the fix:

- Remove `kerning-72` from `KNOWN_DRIFT`. The `it.fails` entry will then start failing to signal that the gap is closed.
- Regenerate the layout baselines (delete the platform's `s5-layout.json` and run locally; take the Linux one from the CI artifact). Kerned line widths shrink, for example kerning-72 line 1 goes from 951.71 to 945.07 px, and line breaks may move.

## Method notes

- A line box smaller than the font box lets descenders cross into the next line's rows. Inter's font box is about 1.21 em, so this happens below a `lineHeight` of about 1.21. The ink check assigns each row to a line box, so the next line's extents then include the previous line's descenders, and that line is not really compared. At `lineHeight` 1.15, a single row of comma ink (alpha 96) moved kerning-72's line 2 right edge by 173 px. At 1.1, display-96's line 1 descenders (y, p) set line 2's extents to columns 40..1101, while "type" alone spans 40..249; its earlier 0 px result said nothing about line 2. On the last line of a box, ink below the box is ignored instead. The line-isolation guard catches both. It flagged display-96 (both lines), and latin-bold-48-left and letterspacing-tight-64, whose last-line descenders ended less than 1 px above the box bottom. All Inter fixtures with large glyphs now use `lineHeight` 1.25 (kerning-72, display-96, latin-bold-48-left, letterspacing-tight-64). Line widths and breaks do not depend on line height, so the layout snapshot is unchanged.
- Tight leading (below the font box) is therefore not covered by the raster check. Covering it needs per-line rasters on the renderer side too (one text node per line, or a clip per line box), which this test does not do.
- The layout baseline depends on the platform: it holds this Chromium's sub-pixel advances, which differ between macOS and Linux (kerning-72 line 1 is 951.71 px on macOS and wider on Linux CI). Each platform therefore has its own baseline file; line breaks and the ≤ 1 px ink drift are checked on every platform. The plan already makes export run in the same engine as preview.
- A missing baseline is written on a local run. In CI it is never written: the test fails and the actual layout is uploaded in the `golden-actuals` workflow artifact, to be reviewed and committed.

## Cross-platform finding (CI, Linux)

Linux headless Chromium rounds every measured advance to a whole pixel (no sub-pixel text positioning), while macOS Chromium keeps fractions. Inter loads on both: kerning-72 line 1 is 958 px on Linux and 951.71 px on macOS, and display-96 is 1095 vs 1095.47 px. At small sizes the rounding adds up and moves line breaks: latin-24-left breaks after offsets 49/104/155 on Linux and 54/108/162 on macOS, and latin-36-center after 46 vs 53. Within one platform the renderer and SVG still agree (the ≤ 1 px ink check passes on both).

Consequence: a document laid out in a Mac browser and rendered again on a Linux server (plan §2.12) can break lines differently. Before CF-404 ships, one of these must hold: the server uses the client's measured layout (carried in the bundle), or every target measures with the platform-independent OpenType measurer from `@canvasforge/exporter-svg`. Recorded as a risk in the implementation plan.

## Follow-ups

1. Renderer: apply the `fontKerning = 'normal'` fix above (measurer and Pixi text contexts), then flip `kerning-72` and regenerate the layout baselines.
2. `exporter-svg` and the future `exporter-pdf`: write runs at the layout's `run.x`, as this test does, never as one flowing `<text>`, so their line breaks can never drift from the canvas. After fix 1, the glyph advances also match within a run.
3. Underline, strike and run backgrounds are not compared here; the SVG side draws glyphs only. Extend the comparison once `exporter-svg` draws decorations.
4. Italic faces and other scripts (Hangul, Arabic, emoji) are not covered, because there are no italic or non-Latin/Japanese faces in the dev dependencies.
5. Tight leading (`lineHeight` below about 1.21 for Inter): compare per-line rasters (one renderer text node or clip per line box) so overlapping descenders can be checked.
