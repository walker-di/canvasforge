# @canvasforge/core

The framework-free part of CanvasForge: the document schema (zod, with a published [JSON Schema](../../docs/schema/canvasforge-document-1.0.json)), the store and its undoable commands, the timeline, effects, text layout, SVG sanitising and recolour, `.cfz` bundles and templates. It has no DOM dependency, so the renderer, the editor, the exporters and a server share it. Each function's contract is in the JSDoc in `src/`.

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
