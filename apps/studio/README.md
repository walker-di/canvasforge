# CanvasForge Studio (example app)

A minimal SvelteKit app (static build, not published) whose one page renders `<Studio>` from [`@canvasforge/svelte`](../../packages/svelte/README.md) on a built-in seven-scene demo document (shapes and text, the first scene a template). The scenes are joined by the 2D transitions (CF-301), each with its kind's default easing: Cover to Shapes slides in from the right, Shapes to Effects opens an iris, Effects to SVG wipes diagonally (the SVG scene's mid-blue background makes the edge plain against the dark Effects scene), SVG to Timeline glitches, Timeline to Transitions zooms and Transitions to End fades through black. Press Space to play them, or select a scene with nothing else selected and change its transition, direction, colour and easing in the Inspector. Scenes 1 and 2 each contain a group, a rotated node and an ellipse, so selection, handles, rotation and grouping (CF-201) can be tried. Scene 2 also has a cropped picture (fit `cover`) for crop mode (CF-203): select it and press Enter, double-click it, or use the Crop button. The picture is drawn and PNG-encoded at start-up by `src/lib/demo-photo.ts` (no third-party image, no binary in the repository). Scene 3 shows filters and masks (CF-205): a green-screen shot drawn by `src/lib/demo-greenscreen.ts` and keyed with a chroma key, a badge with blur, colour and drop shadow filters, and the landscape masked by a star (select the picture and use Release mask to see the star; Use as mask, or Ctrl+Alt+M / Cmd+Option+M, masks again). Scene 4 shows SVG (CF-206), with inline `data:` assets: a rocket icon drawn as vectors, the same icon recoloured (select it to see its colours in the Inspector), and a badge with SVG text and a drop-shadow filter drawn as a texture. Import SVG in the header, dropping an `.svg` file on the stage or pasting SVG markup adds more. Export SVG in the header (CF-207) downloads the active scene as `<title>-scene-<n>.svg`. The page passes an `svgExporter` to the Studio: `toSVGDetailed` from `@canvasforge/exporter-svg` with the scene's fonts embedded (`documentFontFaces`), so the file shows Inter wherever it is opened. The green-screen shot is keyed by a chroma key, which SVG cannot express, so it is embedded as a raster. The editor and the Svelte bindings may not depend on an exporter (plan section 2.1); only this app does. The Studio shows the panels (CF-208): Elements on the left inserts shapes, lines, arrows, text, images and SVG files; Layers below it lists the active scene front to back (toggle visibility and lock, rename with F2 or a double-click, drag rows or use Alt+arrows to reorder, also into and out of groups; Add layer adds an empty layer on top); the Inspector on the right edits the selection (several elements at once, keyframed fields at the playhead) or, with nothing selected, the scene and the document. On a narrow window the panels move under the stage and the page scrolls to them. Scene 1 (Cover) is a template (CF-209): its title is `{{headline}}` (default "CanvasForge"), the sun's fill is bound to the colour variable `accent` and the framed picture in the band uses the image variable `photo` (default: the demo landscape). The Templates panel under Layers lists the three variables. Changing a default changes the document; turn on Preview with values to try other text, colours and pictures on the stage without touching the document or the undo history. While editing the title inline you see `{{headline}}`, and the panel's placeholder buttons insert `{{name}}` at the caret (from the keyboard: Alt+F10, then the text toolbar's Placeholder select and Insert placeholder button). Select the sun or the picture to see its binding in the Inspector (Fill variable, Image variable). Export PNG and Export SVG draw the preview; Export JSON saves the template. Text uses Inter from `@fontsource/inter` (SIL OFL).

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
