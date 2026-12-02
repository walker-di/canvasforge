---
title: Migrating from Konva
---

# Migrating from Konva

Konva is a scene graph of objects you mutate; CanvasForge is a JSON document you change through commands, with renderers and exporters as projections of it. Most Konva concepts have a direct equivalent, but the code that touches them moves from "set a property on a node" to "run a command on the store", which gives you undo, validation and change events for free.

Both draw 2D scenes with a stage, layers, groups and shapes. CanvasForge adds a timeline (scenes, keyframes, transitions, cameras), video and audio, 3D nodes, templates, storyboards, frame-exact video export and a server renderer. Konva has a wider event and drawing API, covered under [Gaps](#gaps).

## Concept map

| Konva | CanvasForge | Notes |
|---|---|---|
| `Konva.Stage` | `CFDocument` (size, fps, background) + `createEditor({ mount })` | The document holds several scenes; the editor shows one at a time. Display zoom is `editor.setZoom`, not a stage scale. |
| `Konva.Layer` | `Layer` in a scene | Ordering, `visible`, `locked`, `opacity` and `role: 'guide'`. All layers draw into one WebGL canvas, not one canvas each. |
| `Konva.Group` | `group` node | Transforms, opacity, clip window and masks apply to the children. |
| `Rect`, `Circle`, `Ellipse`, `RegularPolygon`, `Star` | `shape` node (`rect`, `ellipse`, `polygon`, `star`) | `cornerRadius`, `points`, `innerRatio`; fills may be linear or radial gradients. |
| `Line`, `Arrow`, `Path` | `path` node (SVG path data) | `editor.insertElement('line' \| 'arrow')` builds them. |
| `Text`, `TextPath` | `text` node | Rich text with style runs, inline editing with IME. Text along a path is not supported. |
| `Image` | `image` node + an asset | Non-destructive `crop`; the asset is stored once by id. |
| `Konva.Transformer` | Built into the stage | Eight resize handles, rotate and skew, multi-selection, smart guides. Thresholds via `createEditor({ interaction })`; no custom anchors. |
| `node.draggable(true)` | Always on for unlocked nodes | Lock a node (`locked: true`) to make it static. |
| `shape.on('click')`, `stage.on('mousedown')` | `editor.on('change' \| 'commit' \| 'time' \| 'scene')`, `editor.subscribe`, `hitTest` | Document-level events, not per-shape listeners. See below. |
| `stage.toJSON()` / `Konva.Node.create(json)` | `editor.export.json()` / `parseAnyVersion` + `replaceDocument` | Plain data: no class names, validated on load, versioned with migrations. |
| `stage.toDataURL()` / `toImage()` | `editor.export.png()` | A `Blob`; any scene and time, any scale. |
| SVG export (not built in) | `@canvasforge/exporter-svg` `toSVG` | Vector output in the browser, Node and Workers. |
| `Konva.Tween`, `node.to()` | Keyframes (`setKeyframe`), effects | Stored in the document, so they export and seek. |
| `Konva.Animation` (per-frame callback) | Keyframes, effects, procedural nodes | No user callback per frame: render paths must be deterministic. |
| `node.filters([...])` + `node.cache()` | `filters` on any node (`addFilter`) | No cache step. Blur, colour adjust, colour matrix, drop shadow, chroma key. |
| `shadowColor`, `shadowBlur`, … | `drop_shadow` filter | |
| `clipFunc`, `globalCompositeOperation` | `mask` (any node as a mask), `blendMode` | |
| Konva in Node (`canvas` package) | core, exporter-svg, exporter-pdf, render-server | No WebGL in Node: PNG and video on a server come from the render server (headless Chrome). |

## Events

Konva puts listeners on shapes. In CanvasForge the stage handles pointer input itself (select, move, resize) and reports the result as document changes, so most code listens to `change` or `commit`. To know which node is under the pointer, ask the hit-tester:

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

- `dragmove` → `change` with source `gesture` (live updates during a drag).
- `dragend` / `transformend` → `commit` (one history entry per drag).
- Selection changes → `editor.subscribe` and `getState().selection`.

## Saving and loading

<!-- snippet: examples/guides/src/migrating.ts#json -->
```ts
/** `stage.toJSON()` / `canvas.toJSON()` and `Node.create()` / `canvas.loadFromJSON()`. */
export function saveAndLoad(editor: Editor): void {
	const json = editor.export.json(); // the document is the JSON: no class names, no instance state
	editor.replaceDocument(loadDocument(json)); // validated (and migrated) before it reaches the editor
}
```

A Konva JSON tree has no equivalent loader; convert it once by mapping each class to the node types above and its attributes to the transform. Konva's `x`, `y` are the top-left corner and the rotation pivot, which is `anchorX: 0, anchorY: 0` in CanvasForge (the anchor has no default: every node needs it, and every node the editor inserts uses 0, 0). A Konva `offsetX` / `offsetY` moves the pivot; divide it by the size to get the anchor:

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

## Tweens become keyframes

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

Easing names map to `linear`, `ease_in`, `ease_out`, `ease_in_out` or a cubic Bézier; Konva's elastic and bounce easings have no direct equivalent (the `bounce` effect is the closest).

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

Things Konva has that CanvasForge does not (yet):

- **Custom shapes** with a `sceneFunc` drawing callback. Use a `path` node, an SVG asset or one of the procedural nodes (`bar-chart`, `particles`, `spectrum`).
- **Per-shape event listeners and custom hit regions** (`hitFunc`). Use `hitTest` and the document events.
- **Free drawing** with the pointer. There is no drawing tool; the stage tools are select, crop and pan.
- **Many filters**: Emboss, Pixelate, Noise, Posterize, Sepia, Kaleidoscope, … are not built in (a colour matrix covers sepia and greyscale).
- **Copy and paste of nodes** through the clipboard. Ctrl/Cmd+D duplicates the selection.
- **Text on a path** and **pattern fills**.
- **A 2D canvas fallback**: the renderer is PixiJS 8 on WebGL (WebGPU only when a renderer asks for it).
