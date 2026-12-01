---
'@canvasforge/core': minor
'@canvasforge/renderer-pixi': minor
'@canvasforge/interaction': minor
'@canvasforge/editor': minor
'@canvasforge/svelte': minor
---

CF-204: inline rich text editing with runs and IME. `@canvasforge/core` gains the pure rich-text module (`normalizeRuns`, `replaceTextRange`, `applyTextStyle`, `toggleTextStyle`, `togglePatch`, `styleAt`, `textStyleState`, `sameTextStyleState`, grapheme helpers `graphemeFloor` / `graphemeCeil` / `previousGrapheme` / `nextGrapheme`, `normalizeNewlines`, `sanitizeTextStylePatch`, `MIXED`, `MAX_TEXT_LENGTH`, `MIN_FONT_SIZE`, `MAX_FONT_SIZE`, `NO_BACKGROUND`, `TEXT_STYLE_KEYS`, types `TextStylePatch`, `TextStyleState`, `TextToggle`): edits keep runs on grapheme cluster boundaries, text typed over a selection takes the style of its first replaced character and text typed at a caret the style of the character before it (the next one at the start of a paragraph), runs are normalised (merged, empty and base-equal styles dropped), style patches are made schema-valid, and `background: null` removes a highlight even over a base highlight.

`@canvasforge/renderer-pixi` adds `setHiddenNodes(ids)` / `hiddenNodes()`, used to hide the node being edited on the stage (exports still draw it).

`@canvasforge/interaction` adds `createTextEditor` (a contenteditable box over the node, mapped to runs, with `beforeinput` handling, a composition guard for IME, grapheme-aware delete, plain-text paste, its own session undo stack and Ctrl/Cmd+B/I/U), the DOM mapping helpers (`renderRichText`, `readDomText`, `domToOffset`, `offsetToDom`, `textStyleCss`, `paragraphCss`), text commands (`commitTextEdit`, `styleTextNodes`, `toggleTextNodes`, `textNodesStyleState`, `editableTextNodes`, `TEXT_LABEL`, `TEXT_STYLE_LABEL`), and text editing in `createInteraction`: `beginTextEdit`, `endTextEdit`, `setTextStyle`, `toggleTextStyle`, `InteractionState.textEditing` / `textStyle`, the `options.keepsTextSession` option, Alt+F10 into a `data-cf-text-toolbar` toolbar and Escape back, double-click and Enter to edit, and `textEditStart` / `textEditEnd` / `textEditor` messages. A session commits as one `text` history entry; whole-node style changes are one `text-style` entry.

The editor forwards it (`beginTextEdit`, `endTextEdit`, `setTextStyle`, `toggleTextStyle`, `EditorState.textEditing` / `textStyle`, re-exported text types, `MIXED`, `MIN_FONT_SIZE`, `MAX_FONT_SIZE`, `NO_BACKGROUND` and `TEXT_TOOLBAR_ATTR`; undo, redo, scene commands and play commit the session first). The Svelte `Studio` adds a text formatting group (Bold, Italic, Underline, Strikethrough and Highlight toggles with `aria-pressed` including `mixed`, size, text colour and highlight colour), working on the whole node when selected and on the text selection while editing, with messages in `en`/`ja`/`pt-BR`. The group sits in a header row that stays when empty, so selecting text never moves the stage.
