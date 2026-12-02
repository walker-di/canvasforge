---
'@canvasforge/core': patch
'@canvasforge/editor': patch
'@canvasforge/svelte': patch
'@canvasforge/video': patch
---

CF-504: API reference and guides.

- TSDoc for the public document types and constants of `@canvasforge/core` (`CFDocument`, `Scene`, `Layer`, every node type, `Animatable`, `Keyframe`, `Easing`, `Paint`, `Stroke`, `Filter`, `NodeTransform`, the schema limits, `ParseResult`, `ResolvedFrame`, the samplers and clock methods, …), and links in comments that pointed at symbols the packages do not export turned into code spans, so the typedoc reference builds without warnings.
- `@canvasforge/editor` exports the `PropertyChange` type (the input of `animatableEdits`).
- `@canvasforge/svelte` exports the `NestedKey` type (the message groups `resolveMessages` merges key by key).
- `@canvasforge/video` exports `MAX_PIPELINE_ASSET_BYTES` (the 1 GiB default of the media pipeline's `maxAssetBytes`).

No runtime behaviour changes.
