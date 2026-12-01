# @canvasforge/svelte

Svelte 5 (runes) bindings for CanvasForge (plan §2.11, CF-107, CF-201, CF-202, CF-203, CF-204, CF-205, CF-206, CF-207, CF-208, CF-209): a stage with direct manipulation (selection, handles, smart guides, crop, inline text editing, marquee, grouping), SVG import and recolour, Elements, Layers, Inspector and Templates panels, a scene strip, a playback bar and a minimal `<Studio>` shell over the framework-free [`@canvasforge/editor`](../editor/README.md) controller.

Peer dependencies: `svelte` `^5.0.0` and `pixi.js` `^8.23.0`. Components ship as `.svelte` files with `<script lang="ts">` (Svelte 5 compiles TypeScript natively), resolved through the `svelte` export condition like other Svelte libraries.

```svelte
<script lang="ts">
	import { createMemoryAssetLoader, type CFDocument } from '@canvasforge/editor';
	import { Studio } from '@canvasforge/svelte';

	let { initial }: { initial: CFDocument } = $props();
	let document = $state.raw(initial);
	const assets = createMemoryAssetLoader({ logo: '/logo.png' });
</script>

<div style="height: 100dvh">
	<Studio {document} {assets} onchange={(next) => (document = next)} />
</div>
```

## Components

| Component | Props | |
|---|---|---|
| `<Studio>` | `document`, `assets`, `fonts?`, `messages?`, `theme?` (`'light' \| 'dark' \| 'auto'`), `onchange?(doc)`, `options?` (other `createEditor` options), `bind:editor?`, `actions?` (snippet at the end of the header), `headingLevel?` (1-6, default 2), `pageShortcuts?` (default `false`), `panels?` (default `true`) | Header bar (title, Undo, Redo, Export PNG, Export JSON, Export SVG when `options.svgExporter` is set; Group, Ungroup, Use as mask, Release mask and Delete selected, enabled by the stage selection while paused, moving focus to the stage when they disable themselves; a "Snap to guides" toggle button (`aria-pressed`, disabled while playing); a status row with two live regions, one for export and document errors, one announcing the selection), the Elements, Layers and Templates panels on the left, the stage, the Inspector on the right (CF-208; `panels={false}` leaves the stage alone), the playback bar and the scene strip. Below 900 px of width the panels move under the stage, side by side; below 560 px they stack. Creates the editor on mount and destroys it on unmount. Fills its parent's height. Renders no page landmarks (`header`, `main`, `footer`) so it fits inside a host layout; the title is an `h{headingLevel}`. |
| `<Stage>` | `editor`, `zoom?` (default `'fit'`), `messages?` | Moves `editor.canvas` and the editor's selection overlay into itself on a checkerboard backdrop. `role="group"` with an `aria-label` naming the active scene; the overlay inside is focusable (Tab reaches it) and shows a focus ring outside the canvas, on the stage backdrop. The canvas fits inside a 32 px margin, so selection handles and the rotate handle of a node at the canvas edge stay on screen. Fills its flex parent; it needs a definite size, because `'fit'` measures it. |
| `<SceneStrip>` | `editor`, `messages?` | Scenes with number, name, duration and transition. Click, Enter or Space selects; Left/Right/Home/End move focus (roving tabindex, one tab stop); `aria-current="true"` on the active scene. Add, Duplicate, Delete (disabled on the last scene), Move left/right act on the active scene. |
| `<PlaybackBar>` | `editor`, `messages?` | Play/Pause, `current / total` timecode and a range input over the document time (step = one frame). |
| `<EditorProvider>` | `editor`, `children` | Sets the editor context for `useEditor()`. `<Studio>` already provides one. |
| `<ElementsPanel>` | `editor?`, `messages?`, `defaults?` (`ElementDefaults`), `headingLevel?` (default 3) | Insert buttons (CF-208), see below. |
| `<LayersPanel>` | `editor?`, `messages?`, `headingLevel?` | The active scene as a tree (CF-208), see below. |
| `<Inspector>` | `editor?`, `messages?`, `headingLevel?` | Properties of the selection, or of the scene and document (CF-208), see below. |
| `<TemplatesPanel>` | `editor?`, `messages?`, `headingLevel?` | Template variables and preview (CF-209), see below. |
| `<NumberField>`, `<ColorField>`, `<SvgColors>` | see the components | The Inspector's labelled number field (commit on Enter or blur, Escape reverts, arrows step, clamped, `aria-invalid` for text that is not a number), colour field and SVG recolour group, for custom panels. |

`<Studio>` updates: `onchange(doc)` runs after every committed change (commands, undo, redo, direct store edits, and once per stage drag when it commits; the live updates during a drag are not reported). A new `document` prop that is not the document last reported replaces the editor's document (`replaceDocument`, history reset); passing back what `onchange` gave is a no-op. The editor works on a copy of the prop (`$state.snapshot`), so `$state` and `$state.raw` documents both work and the host's object is never frozen; the documents `onchange` reports are new and deep-frozen. A document the editor refuses (for example one without scenes) leaves the editor as it was and shows the error in the header status line.

Stage editing in `<Studio>` (CF-201, from `editor.interaction`): click selects (Shift toggles, Ctrl/Cmd picks inside groups), dragging moves the selection, a press on empty space draws a marquee, the 8 square handles resize (Shift keeps the ratio, Alt from the centre), the round handle rotates (snaps to 15° when close, Shift to 45°), Ctrl/Cmd on an edge handle skews, double-click enters a group. Moves and resizes snap to smart guides (CF-202: the canvas and other nodes' edges and centres within 6 CSS px, with equal-spacing hints) while "Snap to guides" is pressed; it starts from `options.snapping` (default on), and holding Ctrl/Cmd during a drag turns snapping off for that move. Crop (CF-203): the "Crop" toggle (`aria-pressed`; enabled for exactly one unlocked image or video whose asset declares its size, and not while playing), Enter on the stage or a double-click enter crop mode: drag inside the frame to move the image, drag a corner to scale it (Alt from the centre), arrows move it, Enter or Escape finish. Entering from the toggle moves focus to the stage, so arrows, Enter and Escape work at once. "Reset crop" removes the crop of that node (focus then moves to the stage, as the button disables itself). When the asset has no size the toggle stays disabled and says why (description, tooltip and the selection status line). The status line announces the start and end of crop mode (the end together with the new selection when a press outside or another selection ends it). Text (CF-204): with text nodes selected, or while editing one, the header shows a "Text formatting" group (`role="group"`, `data-cf-text-toolbar`): Bold, Italic, Underline, Strikethrough and Highlight toggles (`aria-pressed` `true`, `false` or `mixed` when the text differs; Highlight applies the highlight colour or removes it), Size (it always shows the size in effect: entries are clamped to 1-2000 px and one that is not applied is undone), Text colour and Highlight colour (named "not applied" when the text has no highlight); all disabled while playing and for locked text. On selected nodes they style the whole node (one undo step each); while editing they style the text selection, and pressing them (or a field's label) keeps the session, the focus and the selection. Alt+F10 in the text box moves focus to the group, keeping the session, and Escape there returns to the text. Double-click or Enter on a selected text node edits it in place; Escape or a press outside ends editing, and the session is one undo step. Undo and Redo in the header commit the session and then act. The status line announces the start and end of text editing. Tab from the text box ends editing. Masks (CF-205): "Use as mask" is enabled when the top-most selected shape or path can mask the other selected elements (interaction `planUseAsMask`), "Release mask" when a selected element has a mask or is one (`releasableMasks`); each is one undo step, and Ctrl+Alt+M / Cmd+Option+M on the stage toggles between them (`aria-keyshortcuts="Control+Alt+M Meta+Alt+M"`; strings `useAsMask`, `releaseMask`). Other Alt combinations are never Studio shortcuts. One drag is one undo step. Plain keys (arrows, Delete/Backspace, Escape) edit the selection only while focus is on the stage or the page body; Ctrl/Cmd shortcuts work from any Studio control. The interaction's strings come from `messages` (`canvasArea`, `selectionNone`, `selectionOne`, `selectionMany`, `cropStart`, `cropEnd`, `groupName`, `nodeTypes`; the Studio's own `crop`, `resetCrop`, `cropNeedsSize`, `textToolbar`, `bold`, `italic`, `underline`, `strikethrough`, `fontSize`, `textColor`, `backgroundColor`, `highlight`, `mixed`, `mixedField`, `noneField`, `textEditStart`, `textEditEnd`, `textEditor`) and follow it when it changes; the header's selection region announces selection changes, so the overlay's own live region is turned off (`options.interaction.announce` overrides that).

Keyboard in `<Studio>` (never while focus is in an input, textarea, select or editable element): keys go to `editor.handleKeydown` first (Delete/Backspace, arrows and Shift+arrows nudge, Ctrl/Cmd+A, Ctrl/Cmd+G and Shift+Ctrl/Cmd+G, Ctrl/Cmd+D, Ctrl/Cmd+] and [ with Shift for front/back, Escape), then to the Studio's own shortcuts: Space plays/pauses (not on buttons and links, which Space activates), Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z and Ctrl+Y redo, Page Up/Page Down select the previous/next scene. Keys count when focus is inside the Studio, or when nothing is focused (focus on the page body) and this Studio is the one the user last clicked or focused; clicking elsewhere on the page gives the keys back to the page, and with several Studios only the last-used one reacts. `pageShortcuts` lets a page that is only the Studio take body keys before the first interaction. Undo/redo shortcuts are not taken when there is nothing to undo or redo, so with `options={{ history: 'external' }}` they reach the host's own handler.

SVG in `<Studio>` (CF-206): "Import SVG" in the header opens a file picker (`accept=".svg,image/svg+xml"`; the button is the keyboard route, the file input itself is out of the tab order). An SVG file or SVG markup dropped on the stage, or pasted while focus is in the Studio but not in a text field, imports too (plain text and other pastes stay with the page). Each import goes through `editor.importSvg`: sanitised, into the top visible, unlocked layer of the active scene, fitted into 80 % of the scene, centred in the view, selected, one undo entry. The document status line says what was imported (and when unsafe or unsupported content was removed) or why the import failed (empty, too large, too complex, not valid XML, not an SVG, no layer to take it). While exactly one SVG element is selected, a colour group (`role="group"`, "SVG colours") shows one colour field per colour of the SVG (most used first, up to 16; named "Colour N (#rrggbb)"), each change recolouring through `commands.setSvgColor` (a drag on one field is one undo entry; back to the original colour removes the entry; the original's alpha is kept), and "Reset colours" removing every recolour. Messages: `importSvg`, `importedSvg`, `importedSvgCleaned`, `importSvgFailed`, `svgError*`, `svgColors`, `svgColor`, `resetSvgColors`.

Export SVG in `<Studio>` (CF-207): the button appears only when `options.svgExporter` is set. This package may not import `@canvasforge/exporter-svg` (plan section 2.1), so the host passes the exporter, as `apps/studio` does:

```ts
import { toSVGDetailed } from '@canvasforge/exporter-svg';
const options = { svgExporter: (input) => toSVGDetailed(input.document, input.sceneId, input) };
```

The button is a normal header button, reached with Tab and pressed with Enter or Space, and disabled while another export runs. It exports the active scene at the playhead through `editor.export.svg()`. Guide layers are left out, nodes SVG cannot express are drawn by a node rasterizer, and the result downloads as `<title>-scene-<n>.svg`. The document status line says "Exporting…", then names the elements the export draws differently from the stage, such as placeholders (`exportSvgWarnings`, with `{count}` and `{names}`; a malformed path, which draws nothing on the stage either, is not named) or why the export failed (`exportFailed`). The file name and the names come from the scene and document of the moment the button was pressed, even if the user switches scenes or edits while the export runs. Messages: `exportSvg`, `exportSvgWarnings`.

## Panels (CF-208)

`<ElementsPanel>`, `<LayersPanel>` and `<Inspector>` take the editor from `useEditor()` (inside `<Studio>` or `<EditorProvider>`) or from their `editor` prop, so a host can lay them out itself:

```svelte
<EditorProvider {editor}>
	<ElementsPanel />
	<LayersPanel />
	<Stage {editor} />
	<Inspector />
</EditorProvider>
```

Every change they make is one undo step, and every edit goes through a command that validates it against the schema, so the panels never write an invalid document; a refused edit is reported in the panel's status line. They are disabled while playing.

**Elements.** Rectangle, Ellipse, Polygon, Star, Line, Arrow (lines and arrows are path nodes), Text, Image and SVG buttons (labelled "Insert …"). A new element is centred in the visible part of the stage, goes on top of the layer of the selection (or the top-most visible, unlocked content layer), is themed for the scene background (blue fill `#4f6bed`; lines, arrows and text in black or white, whichever contrasts; text sized from the scene height, in the document's first font) and selected. A new text starts inline editing with its text selected. Image reads a PNG, JPEG, GIF or WebP file up to 25 MB through `editor.insertImage` (stored as a `data:` asset, fitted into 80 % of the scene, never enlarged); SVG reuses the SVG import. A live region says what was inserted or why nothing was.

**Layers.** `role="tree"` (multi-selectable), listed **front to back**: the top layer first, and within a layer the top-most element first (the document stores children back to front; the panel maps every move accordingly). Rows show a type icon, the name (or the type), a guide-layer badge, a mask badge on mask shapes, a masked badge on masked elements, and Visible and Locked toggles (layers and elements); the accessible name says all of it ("Box A, rectangle, hidden, masked by Star"). Selection follows the stage both ways: click selects, Shift or Ctrl/Cmd-click adds or removes; a stage selection highlights its rows, opens collapsed groups around them and scrolls the first into view. Keyboard (one tab stop, roving tabindex): Up/Down/Home/End move, Right/Left open, close or go to the parent, Enter or Space select (Ctrl/Cmd: toggle), F2 renames (Enter commits, Escape cancels, an empty name goes back to the type name), Alt+Up/Down bring forward or send backward, Alt+Right moves into the group above, Alt+Left out of its group, Delete removes. Drag a row onto the upper or lower part of another to put it in front of or behind it, onto the middle of a group or layer to put it inside; locked elements and locked targets refuse. A toolbar repeats Rename, Visible, Locked, Bring forward, Send backward and Remove for the focused row (each described as "Acts on {name}", message `layersTarget`), plus Group selection, Ungroup selection and Add layer (an empty layer on top, so a scene whose last layer was removed can take inserts again). A locked layer, or one holding locked elements, is never removed (the status line says why, `removeLockedLayer`), as the stage never deletes locked elements. Following the stage selection scrolls only the tree, never the Studio around it.

**Inspector.** Nothing selected: the active scene (name, duration, background, own canvas size, transition in with its duration, colour or direction) and the document (title, width, height, frame rate, background). With a selection: name, shown, lock, opacity and blend mode; transform (x, y, width, height, scale, rotation, skew, anchor); then the sections that apply: shape (corner radius, points, inner ratio), fill (none, solid colour with opacity, linear or radial gradient with each stop's colour and position and the linear angle; a selection with different gradients shows them read-only), stroke (on/off, colour, width, dash pattern, ends, corners), text style (font, size, weight, italic, fill, letter spacing through the CF-204 text styling, so while editing they style the selected text and keep the session; line height, alignment, grow with text), image (fit, tint, Edit crop and Remove crop through CF-203), SVG (render mode, recolour), filters (one element at a time: add, remove, move earlier or later, and every parameter within its schema range) and mask (Mask with top shape, Remove mask, Show outside the mask). Several elements: each field shows the shared value or "Mixed", and a change edits them all in ONE undo step (locked ones are skipped; name, shown and lock apply to them too, so they can be unlocked here). Number fields commit on Enter or leaving the field, Escape reverts, the arrow keys step (Shift: ×10; on a mixed field they do nothing, so differing values are never replaced by one), values outside the range are clamped and text that is not a number is marked `aria-invalid` and never written, with an error message (`invalidNumber`; `invalidDash` and `invalidMatrix` for the dash pattern and colour matrix) linked by `aria-errormessage` and kept outside the field's label, so the field's name never changes. Another selection drops typed drafts and invalid entries. Remove filter, Remove mask and Remove crop keep keyboard focus in the Inspector. Mask with top shape and Remove mask follow the Studio's Use as mask / Release mask rules (`maskActionState`). A field animated by keyframes shows ◆ and its value at the playhead; a change sets a keyframe there (like a stage drag; between whole milliseconds the keyframe value is clamped into the field's range, so the edit is never refused). Colour drags and repeated changes of one field coalesce into one undo step (history label `inspector-<field>` with a target per field and selection). Video, 3D and animation (keyframe list, effects) sections are not part of this release.

Performance: with 300 elements and one selected, a transform transaction updates both panels in about 2.5 ms at the median (`test/panels-perf.test.ts`, budget 16 ms median and 50 ms at the 95th percentile, headless Chromium): unchanged tree rows keep their objects and DOM (keyed each, `layerTreeRows(…, previous)`). With all 300 selected, the panels add about 2 ms to a transaction and 0.3 ms to a playback frame (same test, panels standalone under `<EditorProvider>` against the editor alone; budget 16 ms and 4 ms added): lock state is computed once per document, the mask rules once per document and selection, and fields are not recomputed on playback frames unless a selected element is animated.

Narrow layouts: below 900 px wide (container query on the Studio) the panels sit side by side under the stage, below 560 px stacked; they keep at least 280 px (320 px and 420 px on phones) and scroll inside, and the Studio body scrolls when stage and panels do not fit.

## Templates (CF-209)

`<TemplatesPanel>` takes the editor from `useEditor()` or its `editor` prop, like the other panels, so it works on its own:

```svelte
<EditorProvider {editor}>
	<TemplatesPanel />
</EditorProvider>
```

It lists the document's variables (core templates, see the [core README](../core/README.md#templates-cf-209)). Each row shows the name, the type and how often it is used, with an editor for the default value that fits the type:

- text: a text field;
- colour: a `<ColorField>`, which also rewrites every bound colour, and an opacity field (`#rrggbbaa`); the picker keeps the value's alpha;
- image: a picker over the document's image assets, plus Upload (PNG, JPEG, GIF or WebP, through `editor.setImageVariableFile`). "No image" is offered only while no element uses the variable.

Names used in the document but not declared (placeholders such as `{{headline}}`) are listed below the variables. One click on Declare declares a name with the type its uses suggest.

- **Add, Rename and Remove** check the name against the placeholder grammar and existing names. An invalid name or value is marked `aria-invalid`, with its error linked by `aria-errormessage` and kept outside the field's label, and is never written. Remove is refused while the variable is in use; the panel then offers "Remove, keep default", which writes the default into every use.
- **Preview with values** (a checkbox) shows a preview value for each variable. The stage draws those values through `editor.setTemplatePreview`, which never changes the document or the undo history. While a text is edited inline, its box shows the raw placeholders. Export PNG and Export SVG draw the preview; Export JSON never includes it.
- **Insert placeholder** inserts `{{name}}` at the caret of the text being edited. The session stays open, because the buttons sit in a `data-cf-text-toolbar` group. With one text element selected and no session open, it inserts at the end of that text. From the keyboard, `<Studio>`'s text toolbar has the same names in a Placeholder select and an Insert placeholder button: press Alt+F10 in the text box, Tab to them and press Enter to insert at the caret.

Bindings are in the `<Inspector>`, for one selected element at a time:

- Fill variable and Stroke variable on shapes and paths;
- Text colour variable on text;
- Image variable on images.

Choosing a variable binds the element and writes the default as its colour. Choosing "None" unbinds it and keeps the colour. A bound field is disabled and says "Bound to {name}". The controls that would write a bound slot's colour (fill type, fill colour, fill opacity, the Stroke checkbox, stroke colour, text fill outside inline editing, and `<Studio>`'s toolbar Text colour) are also disabled when several elements are selected and any of them binds that slot; a note says to select the element alone to unbind it.

Every change is one undo step. Strings are in `en`, `ja` and `pt-BR` (the `variableTypes` record merges key by key).

## Helpers

- `setEditorContext(editor)` / `useEditor()`: Svelte context; `useEditor()` throws when no ancestor provided an editor.
- `editorState(editor)`: `{ current }`, reactive in runes code (`svelte/store`'s `fromStore`). Inside a component `$editor` works too, because `editor.subscribe` follows the store contract.
- `en` (default), `ja`, `ptBR`, `locales` (`{ en, ja, 'pt-BR' }`): every visible string and `aria-label`. Components take partial overrides (`MessageOverrides`; the records `transitions`, `nodeTypes`, `elementKinds`, `blendModes`, `filterNames` and `variableTypes` merge key by key). `resolveMessages(overrides, base?)` and `formatMessage(template, values)` are exported.

## Theming

Pure CSS custom properties, no Tailwind: `--cf-bg`, `--cf-panel`, `--cf-ink`, `--cf-muted`, `--cf-accent`, `--cf-on-accent` (text on the accent), `--cf-border`, `--cf-focus`, `--cf-stage` and `--cf-checker` (stage backdrop), `--cf-danger` (invalid fields). `<Studio>` defines light defaults, dark defaults for `theme="dark"`, and follows `prefers-color-scheme` for `theme="auto"`. The defaults are declared with zero specificity, so a host rule such as `.cf-studio { --cf-accent: #b4232c; }` wins. The other components fall back to the light values when used outside `<Studio>`. Text and focus colours meet WCAG AA in both themes; every control has a visible focus ring.

## Checks and tests

- `bun run check:svelte` (root) runs `svelte-check` here and in `apps/studio`; it reads the editor's declaration files, so run `tsc -b` (`bun run build`) first. `bun run check` does both.
- ESLint lints `.svelte` files with `eslint-plugin-svelte`; the dependency-graph rule covers them, and `scripts/check-deps.ts` reads their `<script>` blocks. This package may import only `@canvasforge/editor` and `@canvasforge/storyboard`, which is why the editor re-exports the core and renderer types bindings need.
- Browser tests (`bun run test:browser`, Vitest project `svelte`): `test/*.test.ts` render `<Studio>` with the real PixiJS renderer in headless Chromium. `stage-editing.test.ts` drives the stage with Playwright clicks and drags and with PointerEvents at exact client coordinates: click, Shift-click, marquee, drag then one Undo, Shift corner resize, Shift rotate to 45°, Escape mid-drag, Ctrl+G / Shift+Ctrl+G and the header buttons, overlay placement at fit and zoom 2, the keyboard-only path and the Japanese strings.
- `bun run build` (in this folder, also `prepack`) packages `src/` into `dist/` with `@sveltejs/package`, which is what `exports` points at. The package is not part of `tsc -b`; the root `bun run build` (`tsc -b` then `build:svelte`) and CI build it, so the published shape is checked on every run.

## Not yet

Scene thumbnails in the strip (follow-up); importing an SVG at the drop point (it is centred in the view), several files per import, recolouring gradients as a whole and `currentColor`; font family and letter-spacing controls in the header text group (the Inspector has them); Inspector sections for video, 3D and animation (keyframe list, effects), gradient stops added or removed in the Inspector, filters edited over several elements at once; template bindings over several elements at once, colour variables on styled text runs and image uploads for preview values (preview picks existing assets); timeline tracks, board, ekonte and animatic views (later milestones).
