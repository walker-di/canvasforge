---
'@canvasforge/editor': minor
'@canvasforge/renderer-3d': patch
'@canvasforge/react': patch
---

CF-506: peer dependencies that match what a consumer gets. `@canvasforge/editor` now requires its `mediabunny` and `three` peers (they were marked optional, but its dependencies `@canvasforge/video` and `@canvasforge/renderer-3d` require them, so npm installed them anyway, and a bundler must resolve the editor's lazily imported video and 3D modules); both are still downloaded only when a document first has media or a 3D node. `@canvasforge/renderer-3d` declares `@types/three` and `@canvasforge/react` declares `@types/react` as optional peers: their declarations use those types, and three and React ship none, so a TypeScript consumer with `skipLibCheck: false` installs them.
