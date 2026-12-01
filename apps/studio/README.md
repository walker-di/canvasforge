# CanvasForge Studio (example app)

A minimal SvelteKit app (static build, not published) whose one page renders `<Studio>` from [`@canvasforge/svelte`](../../packages/svelte/README.md) on a built-in eight-scene demo document (shapes and text, the first scene a template). The scenes are joined by transitions, each with its kind's default easing. First the 2D ones (CF-301): Cover to Shapes slides in from the right, Shapes to Effects opens an iris, Effects to SVG wipes diagonally (the SVG scene's mid-blue background makes the edge plain against the dark Effects scene) and SVG to Timeline glitches. Then the 3D ones (CF-302): Timeline to Transitions turns a cube, Transitions to Depth flips a card and Depth to End opens as a door. Behind the cube's and the card's faces the transition frame is transparent, but the Studio's renderer is opaque (the editor does not pass `transparent`), so the canvas shows black there, not the stage's checkerboard; at the middle of the flip the card is edge-on and the whole frame is black for a moment. Press Space to play them, or select a scene with nothing else selected and change its transition, direction, colour and easing in the Inspector. Scenes 1 and 2 each contain a group, a rotated node and an ellipse, so selection, handles, rotation and grouping (CF-201) can be tried. Scene 2 also has a cropped picture (fit `cover`) for crop mode (CF-203): select it and press Enter, double-click it, or use the Crop button. The picture is drawn and PNG-encoded at start-up by `src/lib/demo-photo.ts` (no third-party image, no binary in the repository). Scene 3 shows filters and masks (CF-205): a green-screen shot drawn by `src/lib/demo-greenscreen.ts` and keyed with a chroma key, a badge with blur, colour and drop shadow filters, and the landscape masked by a star (select the picture and use Release mask to see the star; Use as mask, or Ctrl+Alt+M / Cmd+Option+M, masks again). Scene 4 shows SVG (CF-206), with inline `data:` assets: a rocket icon drawn as vectors, the same icon recoloured (select it to see its colours in the Inspector), and a badge with SVG text and a drop-shadow filter drawn as a texture. Import SVG in the header, dropping an `.svg` file on the stage or pasting SVG markup adds more. Export SVG in the header (CF-207) downloads the active scene as `<title>-scene-<n>.svg`. The page passes an `svgExporter` to the Studio: `toSVGDetailed` from `@canvasforge/exporter-svg` with the scene's fonts embedded (`documentFontFaces`), so the file shows Inter wherever it is opened. The green-screen shot is keyed by a chroma key, which SVG cannot express, so it is embedded as a raster. The editor and the Svelte bindings may not depend on an exporter (plan section 2.1); only this app does. The Studio shows the panels (CF-208): Elements on the left inserts shapes, lines, arrows, text, images and SVG files; Layers below it lists the active scene front to back (toggle visibility and lock, rename with F2 or a double-click, drag rows or use Alt+arrows to reorder, also into and out of groups; Add layer adds an empty layer on top); the Inspector on the right edits the selection (several elements at once, keyframed fields at the playhead) or, with nothing selected, the scene and the document. On a narrow window the panels move under the stage and the page scrolls to them. Scene 1 (Cover) is a template (CF-209): its title is `{{headline}}` (default "CanvasForge"), the sun's fill is bound to the colour variable `accent` and the framed picture in the band uses the image variable `photo` (default: the demo landscape). The Templates panel under Layers lists the three variables. Changing a default changes the document; turn on Preview with values to try other text, colours and pictures on the stage without touching the document or the undo history. While editing the title inline you see `{{headline}}`, and the panel's placeholder buttons insert `{{name}}` at the caret (from the keyboard: Alt+F10, then the text toolbar's Placeholder select and Insert placeholder button). Select the sun or the picture to see its binding in the Inspector (Fill variable, Image variable). Export PNG and Export SVG draw the preview; Export JSON saves the template. Scene 5 (Timeline) plays a looping video (CF-303): `src/lib/demo-video.webm`, a synthetic 3-second VP9 WebM clip (moving shapes and a frame counter, about 150 KB). `scripts/gen-demo-video.ts` draws and encodes it in headless Chromium with WebCodecs and mediabunny (`bun scripts/gen-demo-video.ts`), so it contains no third-party footage. The editor loads `@canvasforge/video` and mediabunny (a chunk of their own in the build) only when the document has a video, then shows frame-exact decodes while paused or scrubbing and a `<video>` element while playing. The Elements panel's Video button inserts more (WebM or MP4). The demo clip is silent (`hasAudio: false`, muted). Music (CF-304): a quiet synthetic pad, `src/lib/demo-audio.webm` (24 s, four soft chords with slow attacks, Opus in WebM, about 155 KB), plays under the whole demo as a document audio track (`Music`, volume 80 %) with a 2-second fade-in and a 3-second fade-out. `scripts/gen-demo-audio.ts` synthesises and encodes it in headless Chromium with WebCodecs and mediabunny (`bun scripts/gen-demo-audio.ts`) and checks it is under 300 KB, quiet (peak below -12 dBFS) and free of clicks; it contains no recordings. Press Play to hear it (the browser creates the audio context on that click); it is silent while paused or scrubbing. The Audio button in the Elements panel inserts audio files as audio nodes. Export video in the header (CF-305) opens a dialog that writes the whole demo as an MP4 or a WebM file (720 frames, 24 s at 1280 x 720 and 30 fps, with the music brought to -14 LUFS): pick a format (one this browser cannot encode is disabled), press Export, watch the progress or Cancel; the file downloads as `<title>.mp4` or `.webm`. It takes a few seconds; edits made meanwhile are not in the file. A much longer or larger document whose file would pass 1.5 GB is saved straight into a file you pick (Chrome, Edge); other browsers say it is too large instead. Text uses Inter from `@fontsource/inter` (SIL OFL).

The workspace packages are built from source through Vite aliases (`vite.config.ts`), so the app needs no package build first.

## Run it

From the repository root:

```sh
bun install
bun run dev:studio
```

Then open the URL Vite prints (by default `http://localhost:5173/`).

## Build

```sh
bun run build:studio
```

This runs `vite build` here (prerendering the page); adapter-static writes the site to `apps/studio/build/`. Preview it with `bun run --cwd apps/studio preview`.

To serve from a sub-path (for example GitHub Pages under `/canvasforge`), set `BASE_PATH` when building:

```sh
BASE_PATH=/canvasforge bun run build:studio
```

`BASE_PATH` must start with `/` and must not end with one. The Pages deployment itself is CF-503.

## Type-check

`bun run --cwd apps/studio check` runs `svelte-kit sync` and `svelte-check`. The root `bun run check:svelte` runs it together with the package check.
