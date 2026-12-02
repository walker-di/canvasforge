---
title: Templates and variables
---

# Templates and variables

A template is an ordinary document with `variables`: text placeholders (`{{headline}}` inside a text node), colour bindings (a fill or stroke bound to a colour variable) and image bindings (an image node's asset bound to an image variable). Each variable has a type and a default, so a template renders on its own and the editor shows the defaults until a preview is on.

## Define

<!-- snippet: examples/guides/src/templates.ts#define -->
```ts
import { applyTemplateVariables, bindColorVariable, createStore, defineVariable, insertPlaceholder, listTemplateVariables, setNodeProps, type CFDocument } from '@canvasforge/core';

/** Turns the sample document into a template: a `{{headline}}` placeholder and an `accent` colour bound to the card. */
export function makeTemplate(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	defineVariable(store, 'headline', { type: 'text', default: 'Hello, CanvasForge' });
	defineVariable(store, 'accent', { type: 'color', default: '#4f6bed' });
	setNodeProps(store, 'title', { text: '' });
	insertPlaceholder(store, 'title', 'headline'); // the text becomes "{{headline}}"
	bindColorVariable(store, 'card', 'fill', 'accent'); // the literal fill stays, equal to the default
	return store.get();
}
```

Variable names are identifiers (`headline`, `accent_2`; core `variableNameIssue` says why a name is refused). `renameVariable` renames every use with the variable, and `removeVariable` refuses a variable that is still used (`CommandError` `in_use`) unless `{ inline: true }` writes its default into every use. Each command is one undo step.

## Apply

`applyTemplateVariables` returns a new document with every placeholder and binding replaced by a literal value and `variables` left as it was. It never mutates its input:

<!-- snippet: examples/guides/src/templates.ts#apply -->
```ts
/** What a server or an export does: strict values, a new document, the bindings resolved into literals. */
export function fillTemplate(template: CFDocument): CFDocument {
	console.log(listTemplateVariables(template)); // ['accent', 'headline']
	return applyTemplateVariables(template, { headline: 'Launch day', accent: '#e0533d' }); // TemplateError on a bad value
}
```

Values are checked strictly: an unknown name, a value of the wrong type, a colour that is not `#rrggbb` / `#rrggbbaa` or an image that names no asset of the document throws a `TemplateError`. The render server applies the `variables` of a request the same way, and checks the result again (self-containment and limits) before it draws anything.

## In the editor

- The editor has the same commands (`editor.defineVariable`, `renameVariable`, `removeVariable`, `bindImageVariable`, `bindColorVariable`, `insertPlaceholder`), and `insertTemplatePlaceholder(name)` inserts at the caret while a text is edited inline.
- `editor.setTemplatePreview(values)` draws the stage with those values without changing the document or the history; `null` shows the template again.
- Exports take `variables` (`editor.export.png({ variables })`, and likewise `svg`, `pdf`, `video` and `hyperframes`), so one template gives many files. PNG and SVG draw the stage preview by default.
- The Svelte `<TemplatesPanel>` (in `<Studio>`) lists the variables with their defaults, edits preview values and inserts placeholders into the text being edited.

## Next

- [Exporting](./exporting.md) for the formats a filled template can go to.
- [Security model](./security.md): template values are untrusted input, too.
