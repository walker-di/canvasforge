---
'@canvasforge/core': minor
'@canvasforge/interaction': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-201: store gestures (`beginGesture`: live updates with patch source `gesture`, one history entry on commit, exact cancel, typed `StoreError`) and the new `@canvasforge/interaction` package (hit testing, selection boxes, move/resize/rotate/skew maths, marquee, grouping and keyboard commands, and the `createInteraction` DOM overlay).

The editor lays an interaction overlay over its canvas (`interactive`, `interaction`, `overlay`, `handleKeydown`, `EditorState.selection` / `enteredGroupId` / `tool`, a `commit` event; undo, redo and scene commands cancel a drag first). The Svelte `Studio` routes keys to the editor first, adds Group / Ungroup / Delete selected buttons and announces the selection in its status line (new `en`/`ja`/`pt-BR` messages); `Stage` is now `role="group"` instead of `role="img"`.
