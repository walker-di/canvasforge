---
'@canvasforge/core': patch
'@canvasforge/editor': patch
'@canvasforge/exporter-hyperframes': patch
'@canvasforge/exporter-pdf': patch
'@canvasforge/exporter-svg': patch
'@canvasforge/interaction': patch
'@canvasforge/react': patch
'@canvasforge/render-server': patch
'@canvasforge/renderer-3d': patch
'@canvasforge/renderer-pixi': patch
'@canvasforge/storyboard': patch
'@canvasforge/svelte': patch
'@canvasforge/video': patch
---

CF-506: ready to publish. Every package ships its MIT `LICENSE`, its README, its `CHANGELOG.md`, `dist/` and the `src/` its source maps and declaration maps point to (no tests); declares `homepage`, `bugs`, `keywords`, `engines.node` (`>=22`) and `publishConfig` (`access: public`, `provenance: true`); and depends on other CanvasForge packages with a caret range of the version it was released with (it was an exact pin). `@canvasforge/exporter-hyperframes` leaves out the bare runtime bundles nothing imports and ships the licence texts of the code its runtime modules bundle as `dist/runtime/LICENSES-2d.txt` and `LICENSES-3d.txt`. `@canvasforge/svelte` no longer runs `svelte-package` on `prepack`; the release builds it first. `@canvasforge/exporter-svg`, `@canvasforge/exporter-pdf` and `@canvasforge/render-server` are no longer held back from releases.
