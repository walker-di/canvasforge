---
'@canvasforge/exporter-svg': patch
---

CF-404: the OpenType measurer imports opentype.js from its ES build (`opentype.js/dist/opentype.mjs`), so `createOpenTypeMeasurer`, and with it `toSVG` text outlines and exporter-pdf, load under plain Node ESM (the package `main` is a UMD bundle whose named exports Node cannot see). Bundlers resolved the same file already.
