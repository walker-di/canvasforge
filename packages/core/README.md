# @canvasforge/core

The framework-free part of CanvasForge: the document schema (zod, with a published [JSON Schema](../../docs/schema/canvasforge-document-1.0.json)), the store and its undoable commands, the timeline, effects, text layout, SVG sanitising and recolour, `.cfz` bundles and templates. It has no DOM dependency, so the renderer, the editor, the exporters and a server share it. Each function's contract is in the JSDoc in `src/`.

## Install

```sh
npm install @canvasforge/core@next
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

## Transitions (CF-301, CF-302)

A scene's `transitionIn` plays over the tail of the previous scene (plan D6); `resolveFrame(doc, ms)` returns its eased `progress`. The easing is the transition's own `easing`, else the kind's default (`transitionEasing`): `linear` for `crossfade`, `fade_color` and `glitch`, `ease_in_out` for `slide`, `wipe`, `zoom`, `iris` and the 3D kinds. Renderers and exporters share the reference maths in `src/transition.ts`: `transitionUniforms(transition, progress, widthPx, heightPx, out?)` gives the per-frame values (written into `out` without allocating; a fade colour is parsed only when it changes; `cube3d`, `flip3d` and `door3d` get a crossfade's values, which a renderer uses only as a fallback where it cannot draw them in 3D) and `transitionPixel(uniforms, u, v)` says, for one output pixel, where the outgoing frame A and the incoming frame B are sampled and how they are weighted (`out = wa·A + wb·B + wc·colour`, premultiplied); `mixTransitionPixel` applies that to two frame readers. Lengths are in output px so every resolution looks the same. Progress 0 is A and progress 1 is B, exactly, for every kind.

| Kind | Look |
|---|---|
| `crossfade` | Linear mix. |
| `fade_color` | A to the colour over the first half, the colour to B over the second half (premultiplied colour, so a transparent colour works). |
| `slide` | B pushes in from the named side (`left`, `right`, `up` = top, `down` = bottom) while A moves out the other side; `diagonal`: B slides in from the top-left corner over a still A. |
| `wipe` | A straight edge from the named side (same naming) sweeps across and reveals B; `diagonal` is a 45° edge from the top-left corner. 3 px soft edge (`TRANSITION_SOFT_EDGE_PX`). |
| `zoom` | A grows about the centre to 1.5× while fading out; B settles from 1.5× to 1× while fading in. |
| `iris` | A centred circle, round in px at any aspect ratio, opens from 0 to the corners with a 3 px soft edge. |
| `glitch` | 12 px horizontal slices, re-rolled at 12 quantised steps from a fixed seed (`glitchRandom`, core `mulberry32`): some slices shift sideways (wrapping), red and blue split apart, and each slice switches from A to B at its own point near the middle; the intensity is a triangle that is 0 at both ends. |

The 3D kinds have their reference geometry in `src/transition3d.ts`. `transition3dGeometry(kind, progress, widthPx, heightPx, out?)` gives, for each face (a flat card showing a rectangle of A or B), its four camera-space corners in output px and their projection (output UV and the perspective divisor `w`, so a renderer gets perspective-correct texturing by drawing each corner at `clip * w` with `w`), whether it is visible (back faces and edge-on faces are culled), its shade, and the draw order (back to front; a face replaces what is behind it). `transition3dPixel(geometry, u, v)` is the inverse mapping: it casts the camera ray through an output pixel onto the faces and returns the front face that covers it and where its frame is sampled (or `-1`: transparent); `mixTransition3dPixel` turns that into a premultiplied colour. The camera sits `TRANSITION_3D_CAMERA_DISTANCE` (1.5) times the frame's larger side in front of the frame, so the look depends only on the aspect ratio, never on the resolution or export scale. A face turned away from the viewer by `tilt` has its premultiplied RGB multiplied by `1 - 0.3 · (1 - cos tilt)` (`TRANSITION_3D_SHADE`). Where no face covers the frame the output is transparent. Progress 0 is A and 1 is B exactly, full frame, without perspective.

| Kind | Look |
|---|---|
| `cube3d` | A and B are adjacent faces of a box as wide and deep as the frame; the box turns 90° about its vertical centre axis (half a frame width behind the frame), always the same way: A swings away to the left, B comes in from the right. The schema has no direction for it. |
| `flip3d` | One card, A on the front and B on the back, turns 180° about the frame's vertical centre line, its right edge coming towards the viewer. A shows before the middle, B (not mirrored) after it; at exactly 0.5 the card is edge-on and nothing covers the frame. |
| `door3d` | B lies still behind A, full frame. A splits down the middle into two doors hinged on the frame's left and right edges that swing open towards the viewer by 90° and leave the frame at the end. |

## Audio (CF-304)

`resolveAudioSchedule(doc, assetDurations?)` (`src/audio.ts`, pure) lists what sounds when, as `AudioEvent`s (`id`, `source`, `assetId`, `startMs` / `endMs` in document ms, `mediaStartMs`, `playbackRate`, `gain`), sorted by start and then document order. Sources: `audio` nodes, `video` nodes that are not `muted` and whose asset has `hasAudio: true`, and the clips of `doc.audioTracks`. Rules:

- A node sounds only while its scene is on and inside its own clip window and every ancestor group's (`isInsideClipWindow`); it starts at its own clip start. Hidden nodes, nodes in hidden groups or layers and guide layers are silent.
- Media time follows `videoMediaTime`: `trimInMs + floor(elapsed × playbackRate)`, `trimOutMs` (0 = the asset end) capped at the asset duration. A non-looping source is silent after its trimmed span; a looping one is split into passes (`id`, `id#1`, …) that wrap at a whole ms.
- Transitions (plan D6): the outgoing scene's audio plays until that scene ends, over the transition; the incoming scene's audio starts at its own scene start (the incoming picture is frozen at local 0, its sound is not delayed).
- Track clips play `[startMs, startMs + durationMs)` from `trimInMs`, cut at the asset end and the document end.
- Gain: `volume` (0..4, `MAX_AUDIO_VOLUME`; a node's volume may be keyframed) × fades. `fadeInMs` / `fadeOutMs` apply over the whole sounding span of the source (not per loop pass or per scene), each clamped to half of it, linear. `audioGainAt(event, ms)` samples it (0 outside the event); `audioGainPoints(event, { startMs, endMs, stepMs? })` gives the breakpoints for `linearRampToValueAtTime` (event and fade edges, keyframes, and, where the curve is not linear, steps of `AUDIO_GAIN_STEP_MS`, 20 ms at most, halved until the straight lines are within `AUDIO_GAIN_TOLERANCE` × the event's largest volume of the curve, for any keyframe spacing and easing). Audio nodes have no bounds (`nodeBounds` returns `null`), so they never stretch a group or selection box.
- `audioAssetIds(doc)` lists the assets a document may play; `assetHasAudio(asset)` says whether an asset carries sound.

The schema is unchanged (volume 0..4, fades in whole ms), so old documents stay valid.

Commands (each validated, one undo step, `CommandError` on invalid input): `addAudio(store, parent, { asset, node }, index?)` adds an audio asset and node (`add-audio`); `addAudioTrack(store, track?, index?)` (`add-audio-track`, default name "Audio N", returns the id), `removeAudioTrack(store, trackId)`, `renameAudioTrack(store, trackId, name)` (consecutive renames coalesce), `addAudioClip(store, trackId, clip, index?)` (returns the clip index), `updateAudioClip(store, trackId, index, patch)` and `removeAudioClip(store, trackId, index)`. A clip must match the schema, name an existing audio asset (or a video asset with `hasAudio`) and fit inside it (`trimInMs + durationMs <= durationMs` of the asset, when known): `not_found` / `invalid` otherwise. `audioClipIssues(clip)` and `audioTrackFieldIssues(track)` validate without a store.

## Procedural nodes and effects (CF-307)

`src/procedural/` (pure, no DOM) defines the three `ProceduralNode` presets and draws them for every backend:

- `PROCEDURAL_PARAMS[preset]` documents each param (type, default, range, integer or not, options, list limits); `defaultProceduralParams(preset)` gives the defaults. Params are flat numbers and strings: lists (`values`, `labels`, `colors`) are comma-separated strings, so `{{name}}` placeholders of text variables can sit in them (in `values` and `colors` only as a whole item: `5{{x}}` is refused; a resolved item that is not a number draws as 0, one that is not a colour is skipped).
  - `bar-chart`: `values`, `labels`, `colors`, `gap`, `radius`, `max` (0 = the largest value), `growMs` / `staggerMs` (bars grow with `ease_out` from the clip start), `axis`, `axisColor`, `labelColor`, `labelSize`, `font`. Negative values go below the baseline; an item that does not parse (an unresolved placeholder) draws as 0.
  - `particles`: `count` (0..`MAX_PARTICLES` = 2000), `emitter` (`area`, `point`, `line`, `ring`), `direction`, `spread`, `speed`, `gravity`, `lifetimeMs`, `size`, `sizeJitter`, `colors`, `fade`, `shape`. Each particle's lives are drawn from `mulberry32(hashSeed(seed, i, life))`, so a frame needs no simulation history. Particles are clipped to the node box.
  - `spectrum`: `bars` (1..256), `shape` (`bars`, `mirror`, `wave`), `colors` (interpolated across the bars), `gap`, `radius`, `speed`, `minLevel`, `lineWidth`. The levels are a seeded synthetic animation (`spectrumLevels`), not an analysis of any audio.
- `proceduralParamIssues(preset, params)` lists unknown keys and bad values. The editing commands (`setNodeProps`, `setNodesProps`, variable renames) refuse the params they write when it reports them; `parseDocument` and `nodeIssues` stay lenient (any number or string up to 500 characters, as before CF-307), so older documents keep loading. `proceduralParam(node, key)` reads a param as drawn: the default for an unknown or unusable value, numbers clamped (a `count` of 5000 draws 2000) and rounded.
- `proceduralPrimitives(node, localMs)` returns `{ primitives, clip }` (`clip`, also `proceduralClipsToBox(node)`: particles and labelled charts are clipped to the box; the spectrum wave is inset by half its line width): rects, circles, polylines and label texts in node-local px with `#rrggbb` colours and alpha. Time is relative to the node's clip start (`proceduralTime`). A zero, negative or non-finite size draws nothing. Being a function of the node and the time only, any seek order draws the same frame. The renderer and `toSVG` both draw from it.
- Seeds: `mulberry32(seed)` is the only randomness allowed in render paths; `hashSeed(...ints)`, `nextSeed(seed)` (the Inspector's Reseed) and `seedFromString(id)` (new elements) derive seeds.

Effects (`NodeBase.effects`, applied by `evalEffects` to every node type) gain editing support: `EFFECT_PHASE_PRESETS` (the presets each phase draws), `EFFECT_AMOUNT_RANGES` and `EFFECT_DEFAULT_AMOUNTS`, `effectAmount` / `effectDuration` (the values used when a field is absent), `effectSpans(node, sceneDurationMs)` (where each effect acts, for the timeline), `effectIssues(effect)` (strict: a supported phase and preset pair, integer ms up to `MAX_EFFECT_MS`, an amount in range; typewriter takes none) and the store commands `setEffects`, `addEffect`, `updateEffect` (a patch; `undefined` removes a field) and `removeEffect`, each one undo step (labels `set-effects`, `add-effect`, `update-effect`, `remove-effect`; at most `MAX_EFFECTS` = 8 per node). `parseDocument` stays lenient about effects in saved documents, and the commands check only what an edit adds or changes, so one older out-of-range effect never blocks editing, adding or reordering the others.

Template variables reach procedural params: `{{name}}` in a string param counts as a text use (`listTemplateVariables`), `resolveTemplate` / `applyTemplateVariables` substitute it (the template view uses the variable's default so the chart still draws), and `renameVariable` / `removeVariable({ inline: true })` rewrite params too.

## Poster time (CF-403 follow-up)

`scenePosterMs(doc, sceneId)` (`src/poster.ts`, pure) picks the scene-local time a still of the scene is drawn at: exporter-pdf draws every page there by default, and so does `editor.export.pdf`. Pass the document as it is drawn (a template resolved with `resolveTemplate` / `applyTemplateVariables`): a chart whose `values` are bound to a variable has as many bars, and so as long a grow-in, as the value. It is the earliest frame at which every entrance has settled, over the visible, drawn nodes (audio never counts) of visible, non-guide layers (group children included) and the mask targets of those nodes, wherever they sit (a target masks from a hidden or guide layer too):

| What enters | Counts until |
|---|---|
| `in` effects (`fade`, `slide_up`, `zoom`, `spin`, `bounce`, a text's `typewriter`) | their end: window start + `delayMs` + `durationMs` (`effectSpans`) |
| a clip window that starts later | its start, so the node is drawn; a node whose window starts once the scene is leaving (below) is left out |
| a bar chart's grow-in | `growMs` + `staggerMs` per further bar, from the clip start |
| keyframed entrances of transform, opacity, blur strength, 3D rotation | the end of the entrance, at most `POSTER_KEYFRAME_SHARE` (half) of the scene, so a move over the whole scene settles at its midpoint. Opacity rising, blur falling and a scale growing from 0 enter; for other values (and a scale between non-zero values) the first run of moving keyframes, up to a hold, enters |

Particles and spectra need no wait (particles start part-way through their lives, so the field is full from the first frame; spectrum levels never fall below `minLevel` and are above 0). Loops and the scene camera never count: any phase or framing is a valid still. The incoming transition does not shift the result: it plays over the previous scene's tail while this scene is held at local 0 (D6), so local time starts once the scene has arrived.

The result is clamped to the last frame before a counted node leaves: no later than an `out` effect's start, before the end of a clip window that ends inside the scene (a node that cuts out), no later than the start of a keyframed exit (opacity falling, blur rising, a scale shrinking to 0, another value moving again after a hold that followed its entrance), no later than the outgoing transition's start (the next scene's `transitionIn` over this scene's last `min(transition.durationMs, durationMs)` ms) and no later than the last frame (`durationMs - 1 frame`); when an entrance settles after that bound, the bound wins. A scene where nothing enters gives 0 (every static frame draws the same pixels; it is the frame a storyboard thumbnail shows). Times snap to the document's frame grid (settle times up, the bound down). Unknown scene ids throw.

PNG and SVG exports keep their own times (`toSVG`'s `localMs`, the editor's playhead); thumbnails are not changed by this rule.

## 3D models (CF-308)

`src/model3d.ts` (pure) holds what every 3D backend shares: `MODEL3D_PRIMITIVES` (`cube`, `torus`, `crystal`, `mockup`) and their default materials `MODEL3D_PRIMITIVE_MATERIALS`, `DEFAULT_MODEL3D_CAMERA` (35°, 4 units), the field ranges `MODEL3D_FOV_RANGE`, `MODEL3D_DISTANCE_RANGE` and `MODEL3D_SPIN_RANGE`, `model3dRotation(node, localMs, out?)` (the keyframed `rotX` / `rotY` / `rotZ` in degrees plus `autoSpin.degPerSec × localMs / 1000` on its axis), `model3dClipSeconds(localMs)` (the animation clip time) and `documentHasModel3d(doc)`. A frame depends only on the node and its local time. The store command `addModel3d(store, parent, { node, asset? })` adds a primitive, or a model file with its `model3d` asset, in one `add-model3d` transaction (asset reuse and refusal rules as `addImage`). [`@canvasforge/renderer-3d`](../renderer-3d/README.md) draws them.

## Scene camera (CF-309)

`src/camera.ts` (pure) holds the scene camera rules: a camera rect is normalized (`0..1` of the scene), lies inside the scene (within `CAMERA_EPSILON`) and is at least `MIN_CAMERA_SIZE` (0.05) on each side (`cameraRectIssue`, `cameraValueIssue` for a static or keyframed value). Aspect: `cameraTransform` scales x and y independently, so a rect whose normalized `w` and `h` differ stretches the output; the commands accept any valid rect (a deliberate anamorphic crop stays possible) and the editor keeps `w === h` (the scene's own aspect) unless asked not to. `clampCameraRect(rect, { keepAspect? })` makes a rect valid, `roundCameraRect` rounds to 1e-6, `sceneCameraRect(scene, localMs)` samples the camera (the whole scene without one), `cameraKeyframes(scene)` lists its keyframes. Presets (`CAMERA_PRESETS`: `push-in`, `pull-out`, `pan-left`, `pan-right`, `tilt-up`, `tilt-down`; Ken Burns moves between the whole scene and a centred or edge-aligned rect of `CAMERA_PRESET_SCALE`, 0.8) become two keyframes with `cameraPresetKeyframes(preset, endMs, { startMs?, easing?, scale? })` (ease in and out by default); `cameraPresetForMove(move)` maps a storyboard `cameraMove` to a preset (dolly or zoom in → push-in, out → pull-out, pan or truck → pan, tilt → tilt; `static`, `handheld` and `follow` → `null`). `planCameraDrag(start, handle, dx, dy, options)` plans a frame move or a corner resize (keeps the start ratio unless `keepAspect: false`, `fromCentre`, never below the minimum or outside the scene). Store commands (`src/store/camera.ts`), one undo step each and refused with `invalid` when the rect is not valid (`not_found` for an unknown scene): `setCamera(store, sceneId, value | null)` (labels `set-camera` / `clear-camera`), `setCameraKeyframe(store, sceneId, atMs, rect, easing?)` (adds or replaces the keyframe at that time, keeping its easing unless one is given; on a static camera it starts the keyframes; label `set-camera-keyframe`), `removeCameraKeyframe(store, sceneId, atMs)` (label `remove-camera-keyframe`; a single remaining keyframe collapses to a static rect, the camera stays) and `setCameraEasing(store, sceneId, times, easing)` (`times` is an array of keyframe times; label `camera-easing`; `linear` removes the easing). Each takes `{ label?, target? }` as its last argument: quick repeats with the same label and target (default `<sceneId>:camera`) coalesce into one undo step, and an explicit `target: undefined` never coalesces.

## Templates (CF-209)

A document can be a template. It declares its variables in `CFDocument.variables` as `{ [name]: { type: 'text' | 'image' | 'color', default } }` and uses them in three ways:

- **Text**: `{{name}}` placeholders in a text node's `text`. Spaces inside the braces are allowed (`{{ name }}`). A placeholder may name a variable that is not declared. It then stays verbatim until a value is given.
- **Image**: `assetId: { var: 'name' }` on an image node. The variable must be declared as type `image`, and its default is an asset id.
- **Colour**: `colorVars: { fill?: 'name', stroke?: 'name' }` on a shape or path, or `colorVars: { fill: 'name' }` on text (the text's base fill). The variable must be declared as type `color`, and its default is a valid colour. A stroke binding needs a stroke.

Colour design: the binding sits next to the colour, not inside it. The literal colour stays in its slot (`fill`, `stroke.color`, `base.fill`), so every reader that does not know about variables still sees a colour. The commands keep that literal equal to the variable's default:

- binding writes the default into the slot;
- a new colour default rewrites every bound literal;
- unbinding leaves the default as a plain literal.

When a document's literal is stale anyway, the binding wins, and a bound gradient fill draws as the variable's solid colour.

`planNodesProps(doc, edits)` (CF-306) runs the checks of `setNodesProps` without a store and returns the recipe (or `null` for no edits), so a binding can validate a live gesture step before writing it. Over more than a few edits both find their nodes through one walk of the document (a drag over hundreds of nodes stays linear).

`setNodeProps` and `setNodesProps` check `colorVars` like `parseDocument` (declared colour variables, a stroke for a stroke binding), and removing a bound stroke drops that binding, so node edits never leave a document that fails to parse.

Variable names match `VARIABLE_NAME_PATTERN` (`^[A-Za-z_][A-Za-z0-9_.-]*$`, at most `MAX_VARIABLE_NAME_LENGTH` = 80 characters, never `__proto__`).

### Resolving

| Function | |
|---|---|
| `applyTemplateVariables(doc, values)` | Strict, used by servers and exports. Returns a new document with the values applied. Unset variables use their defaults. Throws `TemplateError` with `code` `bad_value` (a value of the wrong type, a bad colour, or text over the length limit) or `unknown_asset` (an image value that is not an image asset of the document). Only text variables and undeclared names replace placeholders: a placeholder naming an image or colour variable stays verbatim. Applied colours become plain literals and their `colorVars` bindings are dropped, so drawing the result again (a renderer or `toSVG`, which resolve the template view) keeps them. |
| `resolveTemplate(doc, values \| null)` | Lenient, used to display a document. Bad values fall back to defaults, and unchanged objects are shared with the input. `null` is the template view: text keeps its placeholders, images and colours use their defaults and the bindings stay. With values, colour bindings become literals as in `applyTemplateVariables`. |
| `createTemplateResolver()` | `resolveTemplate` memoised per node, so a renderer that resolves on every change only rebuilds what changed. |
| `listTemplateVariables(doc)`, `templateVariableUses(doc)` | The names in use (placeholders, image references and colour bindings); `templateVariableUses` counts them per kind (`{ text, image, color }`). |
| `variableValueIssue(doc, type, value)` | Why a value cannot serve a variable type (for example, not a colour or not an image asset), or `undefined`. |

### Commands

Each command is one undo entry and refuses invalid input with `CommandError`, leaving the document untouched.

| Command | |
|---|---|
| `defineVariable(store, name, def)` | Declare a variable (label `define-variable`). |
| `updateVariable(store, name, patch)` | Change the type or default (label `update-variable`; consecutive edits of one variable coalesce). A new colour default rewrites every bound literal. Changing the type is refused with `in_use` when existing uses cannot serve it. An image variable that a node uses cannot go back to the `""` default (`invalid`). |
| `renameVariable(store, from, to)` | Rename the variable and rewrite every placeholder, image reference and colour binding in all scenes (label `rename-variable`). |
| `removeVariable(store, name, { inline? })` | Refuses with `in_use` while the variable is used. `inline: true` writes the default into every use (text into placeholders, the asset into image references, colour bindings dropped with their literal kept) and then removes it (label `remove-variable`). |
| `setVariableImage(store, name, asset)` | Make an image asset the variable's default, adding the asset to the document. An asset already there under that id is reused when its content matches, and refused otherwise (label `update-variable`). |
| `bindImageVariable(store, nodeId, name \| null)` | Bind an image node, or unbind it back to the default asset (label `bind-variable`). |
| `bindColorVariable(store, nodeId, slot, name \| null)` | Bind or unbind `fill` or `stroke` (`colorVarSlots(node)` lists the slots a node supports). Both directions write the default as the literal (label `bind-variable`). |
| `insertPlaceholder(store, nodeId, name, at?)` | Insert `{{name}}` into a text node like typed text: runs are extended, the default position is the end (label `insert-placeholder`). |

## Bundles and their limits (CF-405)

`packBundle(doc, fetchAsset, { limits? })` writes a `.cfz` (a stored zip of `document.json` and `assets/<sha256>.<ext>`, D14). `unpackBundle(bytes, limits?)` reads one from an untrusted source. Before it inflates anything, it reads the zip with its own strict reader, not a general unzip:

- Every local header must match its central directory record (name, method, flags, CRC, sizes), and a data descriptor must match too. Entries must start at byte 0 and follow each other without gaps or overlaps. The central directory must end exactly at the end record, with no archive comment, no data before or after, no multi-disk fields and no zip64 records.
- Entries may only be stored or deflated. Encrypted entries (traditional, strong or central-directory encryption), symbolic links and other special files (a Unix file type other than a regular file or directory, whatever host system the entry names), entry comments, malformed extra fields and unknown flags are refused. No byte of the archive is left unaccounted for: a deflate stream must end exactly where its entry ends, the `assets/` directory entry must carry no data (sizes and CRC-32 zero), and the central directory must hold nothing after its last record.
- Names must be relative, under `maxPathLength`, free of `..`, `.` and empty segments, backslashes, drive letters, NUL and C0/C1 control characters. Names that differ only in case or Unicode normalisation (NFKC) count as duplicates. Only `document.json`, the `assets/` directory (empty) and `assets/<64 hex>.<ext>` files are allowed.
- Sizes are checked from the directory first (`maxEntries`, `maxDocumentBytes`, `maxEntryBytes`, `maxExpandedBytes`, `maxCompressionRatio` per entry and for the whole archive). Inflation then runs in small chunks and stops as soon as the output passes the declared size. The CRC-32 of every entry is verified.
- `document.json` must be valid UTF-8 and JSON. It must not use the key `__proto__` or nest deeper than the schema allows, and it must parse as a document. `assertSelfContained` then requires every asset `src` to be an `asset:assets/<name>` reference. Asset `src` is the only document field that is ever fetched: fonts and image variables name assets by id, and text, names and `meta` are never loaded. `assertDocumentLimits` checks the counts below.
- Each file name must be the SHA-256 of its content. Every asset must have its file, and every file must belong to an asset. An asset's `sha256` and `bytes` must match its file.
- The content must match the declared MIME type by its magic bytes (PNG, JPEG, GIF, WebP, MP4/MOV, WebM/Matroska, MP3, WAV, Ogg, glTF/GLB, TrueType/OpenType, WOFF, WOFF2). Image width and height are read from the header without decoding and checked against `maxAssetSide` and `maxAssetPixels`; so are the rasters an SVG embeds (`<image href="data:image/...">`) and glTF textures (`data:` URIs, GLB binary chunk or `data:` buffer slices; PNG, JPEG, GIF, WebP and KTX2 headers). glTF models may not reference external URIs. SVG assets must pass `sanitizeSvgDetailed`. Fonts must fit in `maxFontBytes`.

Failures throw `BundleError` with a `code` (`bad_zip`, `bad_path`, `unexpected_entry`, `too_large`, `too_many_entries`, `too_complex`, `missing_document`, `invalid_document`, `not_self_contained`, `missing_asset`, `hash_mismatch`, `invalid_asset`), `issues` where they apply, and `limit` (the `BUNDLE_LIMITS` key) for limit failures. `packBundle` runs the same document limits, size limits (`maxEntries`, `maxEntryBytes`, `maxDocumentBytes`, `maxExpandedBytes`; pass `limits` to pack for an unpacker with lower ones) and content checks before it writes anything. It corrects a mislabelled raster, video, audio, WOFF or GLB MIME type from the file's magic bytes.

| Limit (`BUNDLE_LIMITS`) | Default |
|---|---|
| `maxEntries` | 2000 zip entries, directories included |
| `maxExpandedBytes` | 150 MiB, the sum of uncompressed sizes |
| `maxPathLength` | 512 characters per entry name |
| `maxEntryBytes` | 100 MiB per asset file |
| `maxDocumentBytes` | 16 MiB for `document.json` |
| `maxCompressionRatio` | 100 : 1 per entry and for the archive, once over 1 MiB uncompressed |
| `maxNodes` | 10,000 nodes in all layers, group children included |
| `maxKeyframes` | 100,000 keyframes (every animated value, scene cameras included) |
| `maxTextLength` | 1,000,000 characters over all text nodes |
| `maxAssets` | 2000 entries in `document.assets` |
| `maxScenes` | 2000 (`MAX_SCENES`) |
| `maxAudioClips` | 5000 clips over all audio tracks (each is a sound source of its own) |
| `maxAssetSide` | 16,384 px, the longer side of an image, from its header |
| `maxAssetPixels` | 40,000,000 px (7680 x 4320 fits) |
| `maxFontBytes` | 32 MiB per font file |

Pass a partial `limits` object to change them. A value that is not a non-negative whole number throws `RangeError`. The helpers are exported too: `assertDocumentLimits(doc, limits?)`, `documentLimitIssues`, `documentCounts`, `assetContentIssues(asset, bytes, limits)`, `sniffFormat`, `imageDimensions`, `gltfExternalUris`, `gltfEmbeddedImages`, `decodeUtf8Strict` and `BUNDLE_MIME_TYPES`. A host should run `assertSelfContained` and `assertDocumentLimits` again after it applies template variables, as the render server does.

## Render request signatures (CF-406)

A host application calls the render Worker (`apps/render-worker`) over HTTPS and signs every request with a secret it shares with the Worker (D13; no service binding). The helpers use Web Crypto only, so they run in Workers, Node 20+, Bun and Deno:

```ts
import { RENDER_SIGNATURE_HEADER, signRenderRequest } from '@canvasforge/core';

const body = JSON.stringify({ jobId, inputKey: `uploads/${jobId}.cfz`, output: { kind: 'video', format: 'mp4' } });
const signature = await signRenderRequest({ secret: env.RENDER_SHARED_SECRET, method: 'POST', path: '/jobs', body });
await fetch(`${env.RENDER_URL}/jobs`, { method: 'POST', body, headers: { 'content-type': 'application/json', [RENDER_SIGNATURE_HEADER]: signature } });
```

The header is `X-CF-Signature: t=<unix seconds>,v1=<hex>` with `v1 = HMAC-SHA256(secret, "<t>.<METHOD>.<path>.<sha256 hex of the body>")`. `METHOD` is upper case, `path` is the URL path plus its query string as sent (no origin), and a request without a body hashes the empty string (`EMPTY_BODY_SHA256`). `verifyRenderSignature({ secret, header, method, path, body | bodySha256, now?, toleranceSeconds? })` returns `{ ok: true, timestamp }` or `{ ok: false, reason }` (`missing`, `malformed`, `expired` when the time is more than `RENDER_SIGNATURE_TOLERANCE_S` = 300 s away, `mismatch`), compares with `crypto.subtle.verify` (constant time), accepts several secrets (rotation) and up to four `v1=` entries. Also exported: `bodySha256Hex`, `parseRenderSignature`, `renderSignaturePayload`. Inside the 300 s window a captured request can be replayed unchanged; the render API is built so that this does no harm (see the Worker's README).
