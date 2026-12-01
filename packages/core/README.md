# @canvasforge/core

The framework-free part of CanvasForge: the document schema (zod, with a published [JSON Schema](../../docs/schema/canvasforge-document-1.0.json)), the store and its undoable commands, the timeline, effects, text layout, SVG sanitising and recolour, `.cfz` bundles and templates. It has no DOM dependency, so the renderer, the editor, the exporters and a server share it. Each function's contract is in the JSDoc in `src/`.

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
