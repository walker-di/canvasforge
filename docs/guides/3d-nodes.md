---
title: 3D nodes
---

# 3D nodes

A `model3d` node draws a 3D object into its box on the 2D stage: a primitive (`cube`, `torus`, `crystal`, `mockup`) or a glTF, GLB or OBJ file. `@canvasforge/renderer-3d` renders every 3D node of a Pixi renderer with one Three.js `WebGLRenderer` on an `OffscreenCanvas` and hands each frame to Pixi as a bitmap (plan D18, phase 1), so a 3D node takes part in the scene like any other node: z-order with 2D nodes and video, opacity, blend modes, filters, masks, clip windows and effects all apply.

`three` is a peer dependency (`>=0.185.0 <0.190.0`). The editor imports `@canvasforge/renderer-3d` and Three.js only when a document first has a 3D node or asset, or on a 3D insert.

## In a document

Rotation (`rotX`, `rotY`, `rotZ`, degrees) is keyframable; `autoSpin` adds a constant rotation per second; `camera` sets the field of view and distance; `environment: 'room'` lights the model with a room environment map; `material` overrides colour, wireframe, metalness and roughness; `clipName` plays a glTF animation clip driven by scene time. A frame depends only on the node and its local time, so exports and server renders match the stage.

<!-- snippet: examples/guides/src/model3d.ts#primitive -->
```ts
/** A cube primitive that turns 90 degrees per second about y and is tilted by a keyframed x rotation. */
export function addSpinningCube(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	const cube: Model3dNode = {
		id: 'cube',
		type: 'model3d',
		visible: true,
		locked: false,
		transform: { x: 980, y: 360, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0.5, anchorY: 0.5 },
		opacity: 1,
		width: 320,
		height: 320,
		source: { kind: 'primitive', shape: 'cube' },
		rotX: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 3000, value: 30, easing: 'ease_in_out' }] },
		rotY: 0,
		rotZ: 0,
		autoSpin: { axis: 'y', degPerSec: 90 },
		camera: { ...DEFAULT_MODEL3D_CAMERA },
		environment: 'room',
		material: { color: '#06d6a0', roughness: 0.4 }
	};
	addModel3d(store, { sceneId: 'scene-1', layerId: 'layer-1' }, { node: cube });
	return store.get();
}
```

## In the editor

<!-- snippet: examples/guides/src/model3d.ts#editor-3d -->
```ts
/** Inserts a primitive and a glTF / GLB / OBJ file; three.js loads only now, not with the editor (D17). */
export async function insert3d(editor: Editor, file: File): Promise<void> {
	const torus = editor.insertModel3d('torus'); // one undo step, selected
	editor.commands.setNodesProps([{ id: torus, patch: { autoSpin: { axis: 'x', degPerSec: 45 } } }]);
	try {
		const { nodeId, warnings } = await editor.insertModel3dFile(file); // checked: size, triangles, no external files
		console.log(nodeId, warnings, editor.model3dInfo(nodeId)?.clips); // glTF animation clips to set as `clipName`
	} catch (error) {
		// `code`: unsupported, too_large, too_complex, external_resource, decoder_missing or decode
		console.error((error as { code?: string }).code);
	}
}
```

Model files are checked before they are added: at most 30 MiB and 500,000 triangles, no external files (a glTF must be single-file or GLB), Draco and KTX2 only when the host passes decoder paths, textures over 2048 px downscaled with a warning. The file is stored as a `model3d` asset with a `data:` URL; a host that saves documents uploads it and replaces `src`, or packs a `.cfz` bundle.

A host that never shows 3D can turn the module off:

<!-- snippet: examples/guides/src/model3d.ts#no-3d -->
```ts
/** A host that never shows 3D turns the module off: 3D nodes then draw as placeholders. */
export function editorWithout3d(doc: CFDocument): Promise<Editor> {
	return createEditor({ document: doc, assets: createMemoryAssetLoader({}), model3d: false });
}
```

## Exports

PNG, video and HyperFrames exports draw 3D nodes with a bridge of their own (the HyperFrames runtime bundle includes Three.js when the document has 3D). The SVG export draws them as rasters through the editor's node rasterizer, and a server PDF (no browser) draws a placeholder and reports it in `warnings`.

## Limits

- Phase 1 renders 3D in its own WebGL context and copies the frame into Pixi; a shared context (`ExternalSource`) is a later upgrade (plan D18).
- OBJ models load without their `mtllib` material files.
- Animated GIF-style texture animation and external glTF resources are not supported; everything a model needs must be in its one file.
