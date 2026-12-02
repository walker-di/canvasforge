// Samples of docs/guides/migrating-from-konva.md and migrating-from-fabric.md. Browser code (except where noted),
// type-checked by `bun run check:docs`; `blurAndShadow` and `tweenLikeAnimation` also run in examples/guides/test.
import { addFilter, createStore, setKeyframe, type CFDocument, type ShapeNode } from '@canvasforge/core';
import type { Editor } from '@canvasforge/editor';
import { hitTest } from '@canvasforge/interaction';
import { loadDocument } from './document.ts';

// #region pointer-events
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
// #endregion pointer-events

// #region json
/** `stage.toJSON()` / `canvas.toJSON()` and `Node.create()` / `canvas.loadFromJSON()`. */
export function saveAndLoad(editor: Editor): void {
	const json = editor.export.json(); // the document is the JSON: no class names, no instance state
	editor.replaceDocument(loadDocument(json)); // validated (and migrated) before it reaches the editor
}
// #endregion json

// #region konva-rect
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
// #endregion konva-rect

// #region tween
/** A `Konva.Tween` / `fabric animate()` becomes keyframes in the document (Node or browser). */
export function tweenLikeAnimation(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	setKeyframe(store, 'card', 'transform.rotation', 0, 0);
	setKeyframe(store, 'card', 'transform.rotation', 1000, 360, 'ease_in_out');
	setKeyframe(store, 'card', 'transform.scaleX', 0, 1);
	setKeyframe(store, 'card', 'transform.scaleX', 1000, 1.5);
	return store.get();
}
// #endregion tween

// #region filters
/** `node.filters([Konva.Filters.Blur])` / `image.filters.push(new fabric.filters.Blur())` (Node or browser). */
export function blurAndShadow(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	addFilter(store, 'card', { type: 'blur', strength: 4 });
	addFilter(store, 'card', { type: 'drop_shadow', color: '#000000', blur: 8, offsetX: 0, offsetY: 6, alpha: 0.4 });
	return store.get();
}
// #endregion filters
