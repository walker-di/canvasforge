---
'@canvasforge/interaction': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-202: smart guides and snapping. `@canvasforge/interaction` gains the pure `smart-guides` module (`collectSnapTargets`, `snapMove`, `snapResize`, `smartSnap`, `createSnapHook`, `SNAP_THRESHOLD_PX`): moves and resizes snap to the canvas edges and centre and to the edges and centres of other drawn nodes within 6 screen px, moves also to equal spacing between neighbours; Ctrl/Cmd during a move or corner resize turns it off for that move, and keyboard nudges never snap. `createInteraction` snaps by default (`smartGuides` option, `setSnapping`, `InteractionState.snapping`; a host `snap` hook replaces the built-in guides) and draws guide lines and equal-spacing markers in the new `GUIDE_STROKE` colour over a halo while dragging.

The editor forwards it (`snapping` option, `setSnapping`, `EditorState.snapping`). The Svelte `Studio` adds a "Snap to guides" toggle button (`aria-pressed`, disabled while playing; new `snapToGuides` message in `en`/`ja`/`pt-BR`).
