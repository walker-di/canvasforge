---
title: Migrating from Fabric.js
---

# Migrating from Fabric.js

Fabric.js is an object model on a 2D canvas with interactive controls; CanvasForge is a JSON document you change through commands, drawn by PixiJS and exported by pure functions. The interactive parts map closely (selection, controls, text editing, SVG). What changes is where state lives: in the document, with undo, validation and change events built in, instead of in the objects.

CanvasForge adds a timeline (scenes, keyframes, transitions, cameras), video and audio, 3D nodes, templates, storyboards, frame-exact video export and a server renderer. Fabric has free drawing and a more customisable control set, covered under [Gaps](#gaps).

## Concept map

| Fabric.js | CanvasForge | Notes |
|---|---|---|
| `fabric.Canvas` | `createEditor({ document, mount })` | The interactive editor over one document of several scenes. |
| `fabric.StaticCanvas` | `@canvasforge/renderer-pixi` `createRenderer` | Drawing without interaction, or `editor.export.png` for a still. |
| `Rect`, `Circle`, `Ellipse`, `Triangle`, `Polygon` | `shape` node (`rect`, `ellipse`, `polygon`, `star`) | A triangle is a three-point polygon. |
| `Line`, `Polyline`, `Path` | `path` node (SVG path data) | |
| `IText`, `Textbox` | `text` node | Inline editing in a `contenteditable` box (IME, clipboard), style runs, wrapping width. |
| `FabricImage` | `image` node + an asset | Non-destructive `crop`; filters work on every node type, not only images. |
| `Group` | `group` node | |
| `ActiveSelection` | The editor selection (`editor.select`, `getState().selection`) | Multi-selection is a list of ids, not an object. |
| Controls (`cornerSize`, custom `controls`) | Built-in handles | Resize, rotate and skew handles; thresholds via `createEditor({ interaction })`; no custom controls. |
| `lockMovementX`, `selectable: false` | `locked: true` | Per node, layer or group. |
| `canvas.on('object:modified')` | `editor.on('commit')` | One history entry per drag. |
| `object:moving`, `object:scaling` | `editor.on('change')` with source `gesture` | Live updates during a drag. |
| `selection:created` / `updated` / `cleared` | `editor.subscribe` + `getState().selection` | |
| `mouse:down` with `target` | Pointer events + `hitTest` | See below. |
| `canvas.toJSON()` / `loadFromJSON()` | `editor.export.json()` / `parseAnyVersion` + `replaceDocument` | Versioned, validated, no class registry. |
| `toDataURL()` | `editor.export.png()` | |
| `toSVG()` | `@canvasforge/exporter-svg` `toSVG` | Also in Node and Workers, without a canvas. |
| `loadSVGFromString` | `editor.importSvg` | Sanitised by core's allow-list sanitiser; kept as one `svg` node with recolourable fills. |
| `object.animate()` | Keyframes (`setKeyframe`), effects | Stored in the document, so they export and seek. |
| `filters` + `applyFilters()` | `filters` on any node (`addFilter`) | Blur, colour adjust, colour matrix, drop shadow, chroma key; no apply step. |
| `shadow` | `drop_shadow` filter | |
| `clipPath` | `mask` | Any node can mask another. |
| Gradients | Linear and radial gradient fills | |
| `fabric/node` (`node-canvas`) | core, exporter-svg, exporter-pdf, render-server | No WebGL in Node: PNG and video on a server come from the render server (headless Chrome). |
| Undo (not built in) | `editor.undo` / `redo` | Or `history: 'external'` to keep your own. |

## Events

<!-- snippet: examples/guides/src/migrating.ts#pointer-events -->
```ts
/** The node under a pointer event, like Konva's `shape.on('click')` / Fabric's `mouse:down` target. */
export function nodeAtPointer(editor: Editor, event: PointerEvent): string | null {
	const state = editor.getState();
	const box = editor.canvas.getBoundingClientRect();
	const point = { x: (event.clientX - box.left) / state.displayScale, y: (event.clientY - box.top) / state.displayScale };
	return hitTest(state.document, state.activeSceneId, state.sceneLocalMs, point, { deep: true });
}

/** Document events instead of per-shape events: one listener for every change, undo and redo included. */
export function watchChanges(editor: Editor): () => void {
	const offChange = editor.on('change', (doc, patches, source) => console.log(source, patches.length, doc.title));
	const offPointer = (() => {
		const target = editor.overlay ?? editor.canvas;
		const listener = (event: PointerEvent) => console.log('hit', nodeAtPointer(editor, event));
		target.addEventListener('pointerdown', listener);
		return () => target.removeEventListener('pointerdown', listener);
	})();
	return () => {
		offChange();
		offPointer();
	};
}
```

## Saving and loading

<!-- snippet: examples/guides/src/migrating.ts#json -->
```ts
/** `stage.toJSON()` / `canvas.toJSON()` and `Node.create()` / `canvas.loadFromJSON()`. */
export function saveAndLoad(editor: Editor): void {
	const json = editor.export.json(); // the document is the JSON: no class names, no instance state
	editor.replaceDocument(loadDocument(json)); // validated (and migrated) before it reaches the editor
}
```

Fabric JSON has no direct loader; convert it once. Fabric positions objects by `left` / `top` with an `originX` / `originY`; CanvasForge places the anchor (`anchorX`, `anchorY`, fractions of the node box with no default; the editor inserts nodes at 0, 0) at `transform.x` / `y`. So `originX: 'left'`, `originY: 'top'` is anchor 0, 0 and `'center'` is 0.5. Fabric `angle` is CanvasForge `rotation`, both in degrees, about the anchor:

<!-- snippet: examples/guides/src/migrating.ts#konva-rect -->
```ts
/** The attributes of a Konva `Rect` (for Fabric: `left`, `top`, `angle` with `originX: 'left'`, `originY: 'top'`). */
export interface KonvaRectAttrs {
	x: number;
	y: number;
	width: number;
	height: number;
	rotation?: number;
	scaleX?: number;
	scaleY?: number;
	cornerRadius?: number;
	fill?: string;
	opacity?: number;
}

/**
 * One Konva `Rect` as a CanvasForge shape (Node or browser). Konva's `x` / `y` is the top-left corner and the
 * rotation pivot: anchor 0, 0, which every node the editor inserts uses too. The anchor has no default.
 */
export function fromKonvaRect(id: string, rect: KonvaRectAttrs): ShapeNode {
	return {
		id,
		type: 'shape',
		shape: 'rect',
		visible: true,
		locked: false,
		transform: { x: rect.x, y: rect.y, scaleX: rect.scaleX ?? 1, scaleY: rect.scaleY ?? 1, rotation: rect.rotation ?? 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: rect.opacity ?? 1,
		width: rect.width,
		height: rect.height,
		...(rect.cornerRadius === undefined ? {} : { cornerRadius: rect.cornerRadius }),
		...(rect.fill === undefined ? {} : { fill: rect.fill })
	};
}
```

## `animate()` becomes keyframes

<!-- snippet: examples/guides/src/migrating.ts#tween -->
```ts
/** A `Konva.Tween` / `fabric animate()` becomes keyframes in the document (Node or browser). */
export function tweenLikeAnimation(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	setKeyframe(store, 'card', 'transform.rotation', 0, 0);
	setKeyframe(store, 'card', 'transform.rotation', 1000, 360, 'ease_in_out');
	setKeyframe(store, 'card', 'transform.scaleX', 0, 1);
	setKeyframe(store, 'card', 'transform.scaleX', 1000, 1.5);
	return store.get();
}
```

## Filters

<!-- snippet: examples/guides/src/migrating.ts#filters -->
```ts
/** `node.filters([Konva.Filters.Blur])` / `image.filters.push(new fabric.filters.Blur())` (Node or browser). */
export function blurAndShadow(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	addFilter(store, 'card', { type: 'blur', strength: 4 });
	addFilter(store, 'card', { type: 'drop_shadow', color: '#000000', blur: 8, offsetX: 0, offsetY: 6, alpha: 0.4 });
	return store.get();
}
```

## SVG and rendering outside the browser

<!-- snippet: examples/guides/src/exporting.ts#svg-node -->
```ts
/**
 * SVG without a browser: pure and deterministic. On a server, measure text with exporter-svg's
 * `createOpenTypeMeasurer` over the document's font files so lines break as in the editor; the fixed
 * measurer here is only for a quick preview.
 */
export async function sceneToSvg(doc: CFDocument): Promise<string> {
	const { svg, warnings } = await toSVGDetailed(doc, doc.scenes[0]!.id, { localMs: 0, measurer: createFixedMeasurer() });
	if (warnings.length > 0) console.warn(warnings.map((warning) => `${warning.nodeId}: ${warning.reason}`));
	return svg;
}
```

For PNG or MP4 on a server, see [Self-hosting the render server](./self-hosting-render-server.md).

## Gaps

Things Fabric.js has that CanvasForge does not (yet):

- **Free drawing** (`isDrawingMode`, pencil, spray and pattern brushes). The stage tools are select, crop and pan.
- **Custom controls** and per-object control styling.
- **Custom object classes** with their own `_render`. Use a `path` node, an SVG asset or a procedural node (`bar-chart`, `particles`, `spectrum`).
- **Many image filters** (Pixelate, Noise, Sepia, Convolute, Gamma, BlendColor, …). A colour matrix covers sepia and greyscale.
- **Copy and paste of objects** through the clipboard. Ctrl/Cmd+D duplicates the selection.
- **Pattern fills**, text on a path, and per-character styles beyond the run styles (font, size, weight, italic, underline, strike, fill, background, letter spacing).
- **A 2D canvas renderer**: drawing is PixiJS 8 on WebGL (WebGPU only when a renderer asks for it).
