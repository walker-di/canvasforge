---
'@canvasforge/core': minor
'@canvasforge/renderer-pixi': minor
'@canvasforge/interaction': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-205: filters and masks.

`@canvasforge/core` validates filters (`filterSchema`, `MAX_FILTERS`, `MAX_FILTER_BLUR`, `MAX_FILTER_OFFSET`, `COLOR_FILTER_RANGES`, `FILTER_TYPES`; the JSON Schema now carries these ranges, and chroma key parameters must be 0..1), documents units and composition on `Filter` and the mask rules on the new `NodeMask` type, and adds the shared filter maths (`colorAdjustmentMatrix`, `multiplyColorMatrix`, `applyColorMatrix`, `isIdentityColorMatrix`, `chromaKeyPixel`, `chromaDistance`, `chromaRamp`, the BT.709 constants, `isNeutralFilter`). New commands, one undo entry each: `setFilters`, `addFilter`, `updateFilter`, `removeFilter`, `setMask`, `clearMask`, with `maskBlocker`, `nodesMaskedBy` and `MaskBlocker` (only `updateFilter` and `setFilters` coalesce quick repeats). `sceneMasks` resolves which masks of a scene take effect. `setNodeProps` now validates `filters` and `mask` like these commands, and `moveNode` clears a group's mask when its mask target is moved inside that group.

`@canvasforge/renderer-pixi` applies `chroma_key` with its own `ChromaKeyFilter` (GLSL and WGSL, exported with `CHROMA_KEY_GLSL` / `CHROMA_KEY_WGSL`) instead of warning and ignoring it. Filter lengths are now node-local px (blur strength and drop shadow offset and blur follow the node's scale, rotation, groups and the camera), filters follow the render resolution, a drop shadow with blur 0 has a hard edge, the colour's alpha of a drop shadow multiplies its `alpha`, neutral filters are skipped, and nested filter passes are disposed. Masks follow the documented rules: the target is never drawn, its own and its groups' visibility and clip window count, its opacity, filters and own mask do not, invalid masks and chains draw unmasked with a warning.

`@canvasforge/interaction` adds "Use as mask" and "Release mask" (`planUseAsMask`, `useSelectionAsMask`, `releasableMasks`, `releaseSelectionMask`, `MaskPlan`, `USE_AS_MASK_LABEL`, `RELEASE_MASK_LABEL`), the key commands `use-as-mask`, `release-mask` and `toggle-mask`, and the Ctrl+Alt+M / Cmd+Option+M shortcut (Use as mask when it applies, else Release mask). Hit testing, marquee selection and smart guides follow masks: mask targets are never picked or snapped to, and masked nodes are picked only where their mask lets them through. The editor forwards the filter and mask commands on `editor.commands` (`EditorCommands`) and re-exports what bindings need. The Svelte `Studio` adds "Use as mask" and "Release mask" buttons (`useAsMask`, `releaseMask` messages in `en`/`ja`/`pt-BR`) and passes Ctrl/Cmd+Alt shortcuts to the stage.
