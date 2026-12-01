---
'@canvasforge/core': minor
'@canvasforge/renderer-pixi': minor
'@canvasforge/exporter-svg': minor
'@canvasforge/interaction': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-209: templates and variables.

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
