---
'@canvasforge/react': minor
---

CF-502: React bindings.

New package `@canvasforge/react` (depends on `@canvasforge/editor` and `@canvasforge/storyboard`; `react` and `react-dom` `^18.2.0 || ^19.0.0` and `pixi.js` are peer dependencies):

- `<CanvasForgeStage document onChange>`: creates an editor on mount (the editor module is imported then, so the entry point is server-render safe and keeps Pixi out of the first chunk), shows its canvas with a focusable, focus-ringed stage, and destroys it on unmount; StrictMode safe (the editor of a discarded mount is destroyed as soon as it resolves). `document` is read at creation and works on a copy; `onChange` reports each committed change once (each transaction, each stage drag on commit) as a frozen document that can be passed straight back; any other new `document` replaces the editor's (history reset) and is reported once as the editor's frozen copy, as the Svelte `<Studio>` does; effects that run again on a mounted stage (`<Activity>`, Fast Refresh) recreate the editor from the last committed document. Props `assets`, `fonts`, `options`, `zoom`, `messages`, `label`, `keyboard`, `onReady`, `onError`, `loadEditor`, `className`, `style`, `children` (rendered above the stage with the editor in context).
- Hooks over `useSyncExternalStore`: `useEditor`, `useEditorState`, `useEditorSelector`, `useSelection`, `useTimeline` (playhead and transport), `useExport` (PNG, SVG, PDF, video and HyperFrames exports with `running`, `progress`, `error` and `abort`, one at a time, aborted on unmount) and `useCuts` (storyboard cuts of the current document).
- `EditorProvider`, `EditorContext`, `downloadBlob`, `shallowEqual`; stage messages in `en`, `ja` and `ptBR`.
