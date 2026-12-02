---
'@canvasforge/core': minor
'@canvasforge/editor': minor
---

CF-403 follow-up: PDF pages are drawn at a settled poster time instead of the scene start.

`@canvasforge/core`: new `scenePosterMs(doc, sceneId)` (and `POSTER_KEYFRAME_SHARE`), a pure, deterministic representative still time of a scene: the first frame at which its entrances have settled (in effects including typewriter and bounce, nodes whose clip window starts later, a bar chart's staggered grow-in, keyframed entrances of transform, opacity, blur and 3D rotation up to half the scene, and the mask targets of those nodes, from hidden or guide layers too; audio is skipped), clamped to the last frame before a node leaves (an out effect, a clip window that ends inside the scene, a keyframed exit), the outgoing transition and the last frame, snapped to the frame grid; 0 when nothing enters. Particles, spectra, loops and the scene camera do not delay it, and the incoming transition does not shift it (the scene is held at local 0 while it plays).

`@canvasforge/exporter-pdf` (unreleased, in the changesets `ignore` list): `toPDF` / `toPDFDetailed` draw each page at its scene's poster time by default (before: 0); an explicit `atMs` still wins, and scenes left out of an `atMs` record use their poster time. The poster time is taken on the document as drawn (the template view, or `variables` applied).

`@canvasforge/editor`: `export.pdf()` draws every scene at its poster time by default, so the file no longer depends on the playhead (before: the active scene at the playhead, the others at 0); `atMs` still overrides. Poster times are taken on the document as drawn (with `variables: null`, the template view). `scenePosterMs` and `POSTER_KEYFRAME_SHARE` are re-exported. The Studio's Export PDF uses this default.
