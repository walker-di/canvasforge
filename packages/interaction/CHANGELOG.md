# @canvasforge/interaction

## 0.2.0

### Minor Changes

- 5a499c6: Add native Nano Banana 3 support across CanvasForge:
  
  - **`@canvasforge/ai` (`0.1.0`):** New headless generative image/SVG provider package with direct Gemini `v1beta/interactions` (plus `generateContent` fallback) and browser-safe proxy transports, pricing/ratio tables, alpha helpers, session/style presets, and atomic `@canvasforge/core` document applicators.
  - **`@canvasforge/core`:** Add `Layer.parallax` (`0..4`), `Layer.meta`, `NodeBase.meta`, `AssetRef.meta`, `layerCameraTransform`, `SVG_LAYERED_LIMITS`, `parseSvgXml`, `decomposeSvg`, raised `BUNDLE_LIMITS` for 8K assets, and atomic undoable commands (`addAssetsAndLayers`, `replaceAsset`, `swapNodeAsset`, `updateLayerMeta`, `updateNodeMeta`, `updateDocumentMeta`).
  - **`@canvasforge/renderer-pixi`:** Add GPU `MAX_TEXTURE_SIZE` detection, clamped preview textures with LRU VRAM budget, tiled `OffscreenCanvas` 4K/8K extraction, per-layer parallax + non-mutating preview offset, transparent canvas clear, and `rasterizeLayer`.
  - **`@canvasforge/interaction`:** Add `'mask-brush'` (0/255 binary mask PNG & soft annotation overlay) and `'region'` selection tools.
  - **`@canvasforge/editor`:** Add decoupled lazy `editor.ai` controller, `insertAssetImage` / external image storage, `decompose` SVG import / `decomposeSvgNode`, `editor.export.layerPng` / `nodePng`, and `editor.parallax`.
  - **`@canvasforge/exporter-svg` & `@canvasforge/exporter-hyperframes`:** Add per-layer `layerCameraTransform` parallax support in SVG export and Mode 2 editable HyperFrames export, plus rebuilt runtime bundles.
  - **`@canvasforge/svelte` & `@canvasforge/webmcp`:** Add Studio extension snippet slots, per-layer parallax controls & AI hooks, provenance inspector, transparency checkerboard, `insert_image` / `decompose` / `parallax` WebMCP parameters, and optional `'ai'` tool category.

### Patch Changes

- Updated dependencies [5a499c6]
  - @canvasforge/core@0.3.0

## 0.1.0

### Minor Changes

- da75844: CF-201: store gestures (`beginGesture`: live updates with patch source `gesture`, one history entry on commit, exact cancel, typed `StoreError`) and the new `@canvasforge/interaction` package (hit testing, selection boxes, move/resize/rotate/skew maths, marquee, grouping and keyboard commands, and the `createInteraction` DOM overlay).
  
  The editor lays an interaction overlay over its canvas (`interactive`, `interaction`, `overlay`, `handleKeydown`, `EditorState.selection` / `enteredGroupId` / `tool`, a `commit` event; undo, redo and scene commands cancel a drag first). The Svelte `Studio` routes keys to the editor first, adds Group / Ungroup / Delete selected buttons and announces the selection in its status line (new `en`/`ja`/`pt-BR` messages); `Stage` is now `role="group"` instead of `role="img"`.
- 313813c: CF-202: smart guides and snapping. `@canvasforge/interaction` gains the pure `smart-guides` module (`collectSnapTargets`, `snapMove`, `snapResize`, `smartSnap`, `createSnapHook`, `SNAP_THRESHOLD_PX`): moves and resizes snap to the canvas edges and centre and to the edges and centres of other drawn nodes within 6 screen px, moves also to equal spacing between neighbours; Ctrl/Cmd during a move or corner resize turns it off for that move, and keyboard nudges never snap. `createInteraction` snaps by default (`smartGuides` option, `setSnapping`, `InteractionState.snapping`; a host `snap` hook replaces the built-in guides) and draws guide lines and equal-spacing markers in the new `GUIDE_STROKE` colour over a halo while dragging.
  
  The editor forwards it (`snapping` option, `setSnapping`, `EditorState.snapping`). The Svelte `Studio` adds a "Snap to guides" toggle button (`aria-pressed`, disabled while playing; new `snapToGuides` message in `en`/`ja`/`pt-BR`).
- 402d5a8: CF-203: non-destructive crop. `placeImage` (and `ImagePlacement`) move from `@canvasforge/renderer-pixi` to `@canvasforge/core` so the interaction's crop maths and the renderer share one placement; renderer-pixi re-exports them unchanged.
  
  `@canvasforge/interaction` gains the pure crop module (`cropLayout`, `cropFromExtent`, `panCrop`, `scaleCrop`, `cropBlocker`, `cropFrameOf`, `resetCrop`, `nudgeCrop`, `tidyCrop`, `sameCropRect`, `CROP_LABEL`, `CROP_TIDY_PX`, …) and crop mode in `createInteraction`: tool `crop`, `beginCrop` / `endCrop`, `InteractionState.cropTarget`, gestures `crop-pan` / `crop-scale`, the `enter` key command, `cropStart` / `cropEnd` announcements and `CROP_SHADE_OPACITY`. Crop edits only `node.crop` (never the box); each drag is one `crop` undo entry; images and videos need an asset with a declared pixel size and an unlocked node. Corner handles outside the visible stage are drawn on the extent's diagonal where they can be grabbed; leaving crop mode returns to the previous tool.
  
  The editor forwards it (`beginCrop`, `endCrop`, `resetCrop`, `EditorState.cropTarget`, `tool: 'crop'`, re-exported `cropBlocker`). The Svelte `Studio` adds a "Crop" toggle and a "Reset crop" button (`crop`, `resetCrop`, `cropNeedsSize`, `cropStart`, `cropEnd` messages in `en`/`ja`/`pt-BR`).
- 63a9c9c: CF-204: inline rich text editing with runs and IME. `@canvasforge/core` gains the pure rich-text module (`normalizeRuns`, `replaceTextRange`, `applyTextStyle`, `toggleTextStyle`, `togglePatch`, `styleAt`, `textStyleState`, `sameTextStyleState`, grapheme helpers `graphemeFloor` / `graphemeCeil` / `previousGrapheme` / `nextGrapheme`, `normalizeNewlines`, `sanitizeTextStylePatch`, `MIXED`, `MAX_TEXT_LENGTH`, `MIN_FONT_SIZE`, `MAX_FONT_SIZE`, `NO_BACKGROUND`, `TEXT_STYLE_KEYS`, types `TextStylePatch`, `TextStyleState`, `TextToggle`): edits keep runs on grapheme cluster boundaries, text typed over a selection takes the style of its first replaced character and text typed at a caret the style of the character before it (the next one at the start of a paragraph), runs are normalised (merged, empty and base-equal styles dropped), style patches are made schema-valid, and `background: null` removes a highlight even over a base highlight.
  
  `@canvasforge/renderer-pixi` adds `setHiddenNodes(ids)` / `hiddenNodes()`, used to hide the node being edited on the stage (exports still draw it).
  
  `@canvasforge/interaction` adds `createTextEditor` (a contenteditable box over the node, mapped to runs, with `beforeinput` handling, a composition guard for IME, grapheme-aware delete, plain-text paste, its own session undo stack and Ctrl/Cmd+B/I/U), the DOM mapping helpers (`renderRichText`, `readDomText`, `domToOffset`, `offsetToDom`, `textStyleCss`, `paragraphCss`), text commands (`commitTextEdit`, `styleTextNodes`, `toggleTextNodes`, `textNodesStyleState`, `editableTextNodes`, `TEXT_LABEL`, `TEXT_STYLE_LABEL`), and text editing in `createInteraction`: `beginTextEdit`, `endTextEdit`, `setTextStyle`, `toggleTextStyle`, `InteractionState.textEditing` / `textStyle`, the `options.keepsTextSession` option, Alt+F10 into a `data-cf-text-toolbar` toolbar and Escape back, double-click and Enter to edit, and `textEditStart` / `textEditEnd` / `textEditor` messages. A session commits as one `text` history entry; whole-node style changes are one `text-style` entry.
  
  The editor forwards it (`beginTextEdit`, `endTextEdit`, `setTextStyle`, `toggleTextStyle`, `EditorState.textEditing` / `textStyle`, re-exported text types, `MIXED`, `MIN_FONT_SIZE`, `MAX_FONT_SIZE`, `NO_BACKGROUND` and `TEXT_TOOLBAR_ATTR`; undo, redo, scene commands and play commit the session first). The Svelte `Studio` adds a text formatting group (Bold, Italic, Underline, Strikethrough and Highlight toggles with `aria-pressed` including `mixed`, size, text colour and highlight colour), working on the whole node when selected and on the text selection while editing, with messages in `en`/`ja`/`pt-BR`. The group sits in a header row that stays when empty, so selecting text never moves the stage.
- 0aeec69: CF-205: filters and masks.
  
  `@canvasforge/core` validates filters (`filterSchema`, `MAX_FILTERS`, `MAX_FILTER_BLUR`, `MAX_FILTER_OFFSET`, `COLOR_FILTER_RANGES`, `FILTER_TYPES`; the JSON Schema now carries these ranges, and chroma key parameters must be 0..1), documents units and composition on `Filter` and the mask rules on the new `NodeMask` type, and adds the shared filter maths (`colorAdjustmentMatrix`, `multiplyColorMatrix`, `applyColorMatrix`, `isIdentityColorMatrix`, `chromaKeyPixel`, `chromaDistance`, `chromaRamp`, the BT.709 constants, `isNeutralFilter`). New commands, one undo entry each: `setFilters`, `addFilter`, `updateFilter`, `removeFilter`, `setMask`, `clearMask`, with `maskBlocker`, `nodesMaskedBy` and `MaskBlocker` (only `updateFilter` and `setFilters` coalesce quick repeats). `sceneMasks` resolves which masks of a scene take effect. `setNodeProps` now validates `filters` and `mask` like these commands, and `moveNode` clears a group's mask when its mask target is moved inside that group.
  
  `@canvasforge/renderer-pixi` applies `chroma_key` with its own `ChromaKeyFilter` (GLSL and WGSL, exported with `CHROMA_KEY_GLSL` / `CHROMA_KEY_WGSL`) instead of warning and ignoring it. Filter lengths are now node-local px (blur strength and drop shadow offset and blur follow the node's scale, rotation, groups and the camera), filters follow the render resolution, a drop shadow with blur 0 has a hard edge, the colour's alpha of a drop shadow multiplies its `alpha`, neutral filters are skipped, and nested filter passes are disposed. Masks follow the documented rules: the target is never drawn, its own and its groups' visibility and clip window count, its opacity, filters and own mask do not, invalid masks and chains draw unmasked with a warning.
  
  `@canvasforge/interaction` adds "Use as mask" and "Release mask" (`planUseAsMask`, `useSelectionAsMask`, `releasableMasks`, `releaseSelectionMask`, `MaskPlan`, `USE_AS_MASK_LABEL`, `RELEASE_MASK_LABEL`), the key commands `use-as-mask`, `release-mask` and `toggle-mask`, and the Ctrl+Alt+M / Cmd+Option+M shortcut (Use as mask when it applies, else Release mask). Hit testing, marquee selection and smart guides follow masks: mask targets are never picked or snapped to, and masked nodes are picked only where their mask lets them through. The editor forwards the filter and mask commands on `editor.commands` (`EditorCommands`) and re-exports what bindings need. The Svelte `Studio` adds "Use as mask" and "Release mask" buttons (`useAsMask`, `releaseMask` messages in `en`/`ja`/`pt-BR`) and passes Ctrl/Cmd+Alt shortcuts to the stage.
- 94e5f04: CF-209: templates and variables.
  
  `@canvasforge/core`: colour variables. Shapes and paths take `colorVars: { fill?, stroke? }` and text takes `colorVars: { fill? }`, each naming a declared `color` variable. The literal colour stays in its slot and the commands keep it equal to the variable's default, so readers that do not know about variables still see a colour. When a slot is bound, the binding wins over a stale literal. `parseDocument` now checks that:
  
  - every `colorVars` entry names a declared `color` variable whose default is a valid colour;
  - a stroke binding has a stroke;
  - every `{ var }` image reference names a declared `image` variable.
  
  Text placeholders may still name undeclared variables. The JSON Schema is regenerated.
  
  `applyTemplateVariables` substitutes colours and checks each value against its variable's type; a bad colour throws `TemplateError` `bad_value`. Applied colours become plain literals and their bindings are dropped (also in `resolveTemplate` with values), so a renderer or `toSVG` drawing the result keeps them. `setNodeProps` and `setNodesProps` validate `colorVars` and drop a stroke binding when the bound stroke is removed; an image variable in use cannot go back to the `""` default. Placeholders are only replaced for text variables or undeclared names, so a placeholder naming an image or colour variable stays verbatim.
  
  New core exports:
  
  - Resolution: `resolveTemplate(doc, values | null)` resolves leniently (bad values fall back to defaults, untouched objects are shared, `null` gives the template view with raw text) and `createTemplateResolver()` is its memoised form. Also `templateVariableUses`, `variableValueIssue`, `isColor`, `VARIABLE_NAME_PATTERN`, `MAX_VARIABLE_NAME_LENGTH` and `VARIABLE_TYPES`.
  - Commands, one undo entry each: `defineVariable`, `updateVariable` (a colour default rewrites every bound literal; consecutive edits of one variable coalesce; refuses a type change existing uses cannot serve), `renameVariable` (rewrites every placeholder, image reference and colour binding), `removeVariable(name, { inline? })`, `setVariableImage`, `bindImageVariable`, `bindColorVariable` and `insertPlaceholder`.
  - `removeVariable` refuses with the new `CommandError` code `in_use` while the variable is used, unless `inline` writes the default into every use. Unbinding writes the default back as a literal.
  
  `@canvasforge/renderer-pixi`: resolves colour and image variables to their defaults and re-renders when a variable changes. `setTemplateValues(values | null)` and `templateValues()` draw preview values. Patch sync resolves through the same memoised resolver, so it matches a full sync.
  
  `@canvasforge/exporter-svg`: `toSVG` honours colour variables, both with and without `options.variables`.
  
  `@canvasforge/interaction`: `insertText(value)` inserts at the caret of the open text editor.
  
  `@canvasforge/editor`:
  
  - `setTemplatePreview(values | null)` is editor state only (`EditorState.templatePreview`). It is never written to the document or the history. The stage draws the preview, while an element being edited inline shows its raw placeholders. Renaming a variable copies its preview value and removing keeps it, so undo and redo find the values again.
  - `insertTemplatePlaceholder(name)` and `setImageVariableFile(name, file)`.
  - The variable commands on `editor.commands`.
  - `export.png` and `export.svg` take `variables`: the preview by default, `null` for the template view, or explicit values checked strictly. `export.json(variables?)` never includes the preview.
  - Panel models: `templateVariableRows`, `defaultVariableValue`, `variablesOfType`, `colorBinding`, `imageBinding`, `placeholderVariableNames`, `anyColorSlotBound`, plus re-exports for bindings.
  
  `@canvasforge/svelte`:
  
  - `<TemplatesPanel>` works standalone under `<EditorProvider>`. It lists variables with an editor for each type (text, `<ColorField>`, an image picker with upload), lists undeclared names with Declare, and supports Add, Rename and Remove with validation (`aria-invalid` plus a linked error). It also has a Preview toggle with per-variable preview values and inserts a `{{name}}` placeholder at the caret. Colour values have an opacity field; "No image" is offered only for an unused image variable.
  - `<Inspector>` gains Fill, Stroke and Text colour variable bindings and an Image variable binding. A bound field is disabled and shows the variable's name; controls that would write a bound slot (including fill opacity and the Stroke checkbox) are disabled for mixed selections too.
  - `<Studio>` shows the panel under Layers. Its text toolbar has a Placeholder select and an Insert placeholder button (keyboard: Alt+F10), and its Text colour is disabled outside inline editing while a selected text's fill is bound.
  - New messages in `en`, `ja` and `pt-BR`, with the `variableTypes` record.

### Patch Changes

- 83822c8: CF-208: Elements, Layers and Inspector panels.
  
  `@canvasforge/core`: `setNodesProps(store, edits, { label?, target? })` edits several nodes in one transaction (every resulting node validated against the schema with the new `nodeIssues`; one failure refuses all; only changed keys are written; label `set-props`, coalescing when a `target` is given). `updateDocument(store, patch)` changes the title, size, fps or background (label `update-document`, validated by `documentFieldIssues`). `addImage(store, parent, { asset, node }, index?)` adds an image asset and its node in one step (label `add-image`; the same asset is reused by sha256 or src). `updateScene` and `updateLayer` now validate the resulting fields (`sceneFieldIssues`, `layerFieldIssues`), so a bad colour, size or transition is refused instead of written; `updateLayer` takes `{ label?, target? }` (`target: undefined` turns coalescing off). `maskBlockers(doc, nodeIds, targetId)` answers `maskBlocker` for many nodes in one walk of the document.
  
  `@canvasforge/interaction`: `lockedNodeIds(doc)` (every locked node in one walk); `topLevelSelection`, `planUseAsMask` and `releasableMasks` walk the document once instead of once per selected node (same results), so Use as mask / Release mask stay fast with hundreds of nodes selected.
  
  `@canvasforge/editor`: framework-free panel logic. `layerTreeRows(scene, collapsed, previous?)` lists a scene front to back (row objects reused when unchanged), `planTreeDrop` / `planTreeNudge` turn drops and Alt+arrow moves into core `moveNode` / `moveLayer` indices (locked nodes and targets refused, never into itself), `treeAncestors`, `insertionLayer`. `createElement(kind, …)` (rect, ellipse, polygon, star, line and arrow as paths, text; themed for the scene background with `inkFor`), `createImageElement`, `IMAGE_MIME_TYPES`, `MAX_IMAGE_BYTES` (25 MiB). Inspector model: `NUMBER_FIELDS` (schema ranges), `clampField`, `numberField` / `valueField` (shared value or `MIXED`, keyframed, locked), `numberFieldEdits` / `valueFieldEdits` (one edit per unlocked node; keyframed fields get a keyframe at the playhead, its value clamped into the field's range between whole milliseconds), `keyframeAtPlayhead`, `lockedNodeIds` (cached per document), `maskActionState` (Use as mask / Release mask, cached per document and selection), `layerHasLocks`, `parseDash`, `withAlpha`, `colorAlpha`, `gradientFrom`. New editor methods `insertElement(kind, opts)` (one undo step, selected), `insertImage(file, opts)` (PNG, JPEG, GIF, WebP as a content-addressed `data:` asset; SVG routed to `importSvg`; errors with `code` `unsupported`, `too_large`, `decode`) and `select(ids)`. New commands `setNodesProps`, `updateDocument`, `updateScene`, `updateLayer` (visibility and lock toggles are one undo step each), `addLayer`, `removeLayer` (refuses a locked layer or one holding locked nodes), `removeNodes`, `moveInTree`. Re-exports for bindings: `BLEND_MODES`, `FPS_VALUES`, `MAX_CANVAS_SIDE`, `TRANSITION_DIRECTIONS`, `upsertAnimatable`, `isLockedInDocument`, `MAX_SKEW_DEG` and more.
  
  `@canvasforge/svelte`: `<ElementsPanel>`, `<LayersPanel>` (ARIA tree, front to back, visibility and lock toggles, two-way selection sync, rename, drag-and-drop and Alt+arrow reorder into and out of groups, delete (never a locked layer or one holding locked elements), group and ungroup, Add layer, guide layers and masks marked; toolbar buttons described by the row they act on) and `<Inspector>` (scene and document fields; transform, appearance, shape, fill with alpha and gradient stops, stroke, text style, image fit, tint and crop, SVG mode and recolour, filters and mask; mixed values for multi-selections edited in one undo step, arrow keys inert on a mixed field; keyframed fields keyed at the playhead; error messages linked with `aria-errormessage` outside the field's label; focus kept in the panel after Remove filter, mask or crop), plus `<NumberField>`, `<ColorField>` and `<SvgColors>`. All work standalone under `<EditorProvider>`. `<Studio>` shows Elements and Layers on the left and the Inspector on the right (responsive: below 900 px the panels sit under the stage with a usable height and the body scrolls; `panels={false}` for the stage alone, with the header's SVG colour group rendered by the same `<SvgColors>`) and gains the `--cf-danger` token. New messages in `en`, `ja` and `pt-BR`, with the `elementKinds`, `blendModes` and `filterNames` records (merged key by key) and the `ElementKind`, `BlendMode` and `FilterType` types.
- 8bdd3ef: CF-506: ready to publish. Every package ships its MIT `LICENSE`, its README, its `CHANGELOG.md`, `dist/` and the `src/` its source maps and declaration maps point to (no tests); declares `homepage`, `bugs`, `keywords`, `engines.node` (`>=22`) and `publishConfig` (`access: public`, `provenance: true`); and depends on other CanvasForge packages with a caret range of the version it was released with (it was an exact pin). `@canvasforge/exporter-hyperframes` leaves out the bare runtime bundles nothing imports and ships the licence texts of the code its runtime modules bundle as `dist/runtime/LICENSES-2d.txt` and `LICENSES-3d.txt`. `@canvasforge/svelte` no longer runs `svelte-package` on `prepack`; the release builds it first. `@canvasforge/exporter-svg`, `@canvasforge/exporter-pdf` and `@canvasforge/render-server` are no longer held back from releases.
- Updated dependencies [61ac78b]
- Updated dependencies [da75844]
- Updated dependencies [402d5a8]
- Updated dependencies [63a9c9c]
- Updated dependencies [0aeec69]
- Updated dependencies [45b2a9c]
- Updated dependencies [1a87dd8]
- Updated dependencies [83822c8]
- Updated dependencies [94e5f04]
- Updated dependencies [d3c0cb0]
- Updated dependencies [203bc1f]
- Updated dependencies [2a541b4]
- Updated dependencies [0c9a6c4]
- Updated dependencies [8ee110c]
- Updated dependencies [2d85869]
- Updated dependencies [3f4a030]
- Updated dependencies [7ea6c91]
- Updated dependencies [a687847]
- Updated dependencies [eb67077]
- Updated dependencies [d690a96]
- Updated dependencies [909cbf4]
- Updated dependencies [aa150a8]
- Updated dependencies [8bdd3ef]
- Updated dependencies [3a4fe7b]
  - @canvasforge/core@0.2.0
