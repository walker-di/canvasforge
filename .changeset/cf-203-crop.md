---
'@canvasforge/core': minor
'@canvasforge/renderer-pixi': patch
'@canvasforge/interaction': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-203: non-destructive crop. `placeImage` (and `ImagePlacement`) move from `@canvasforge/renderer-pixi` to `@canvasforge/core` so the interaction's crop maths and the renderer share one placement; renderer-pixi re-exports them unchanged.

`@canvasforge/interaction` gains the pure crop module (`cropLayout`, `cropFromExtent`, `panCrop`, `scaleCrop`, `cropBlocker`, `cropFrameOf`, `resetCrop`, `nudgeCrop`, `tidyCrop`, `sameCropRect`, `CROP_LABEL`, `CROP_TIDY_PX`, …) and crop mode in `createInteraction`: tool `crop`, `beginCrop` / `endCrop`, `InteractionState.cropTarget`, gestures `crop-pan` / `crop-scale`, the `enter` key command, `cropStart` / `cropEnd` announcements and `CROP_SHADE_OPACITY`. Crop edits only `node.crop` (never the box); each drag is one `crop` undo entry; images and videos need an asset with a declared pixel size and an unlocked node. Corner handles outside the visible stage are drawn on the extent's diagonal where they can be grabbed; leaving crop mode returns to the previous tool.

The editor forwards it (`beginCrop`, `endCrop`, `resetCrop`, `EditorState.cropTarget`, `tool: 'crop'`, re-exported `cropBlocker`). The Svelte `Studio` adds a "Crop" toggle and a "Reset crop" button (`crop`, `resetCrop`, `cropNeedsSize`, `cropStart`, `cropEnd` messages in `en`/`ja`/`pt-BR`).
