---
'@canvasforge/exporter-svg': patch
---

CF-505: `toSVG` embeds each raster asset once. The picture is an `<image>` with its `data:` URL in `<defs>` at its own size, and every image node draws it with a `<use>` in its own frame, with its own tint filter. Before, each image node carried its own copy of the bytes: the 1080p S6 bench page, with 71 nodes showing one 480 x 300 PNG, was 41 MB and took 109 ms. It is now 0.96 MB and 37 ms, under the 50 ms SVG fast-path gate. The output draws the same pixels. Single-image pages gain a `<defs>` entry, and the image node's `<image>` becomes a `<use>`.
