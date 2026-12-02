// Samples of docs/guides/3d-nodes.md. `addSpinningCube` runs in Node (examples/guides/test); the editor ones are
// browser code, type-checked by `bun run check:docs`.
import { addModel3d, createStore, DEFAULT_MODEL3D_CAMERA, type CFDocument, type Model3dNode } from '@canvasforge/core';
import { createEditor, createMemoryAssetLoader, type Editor } from '@canvasforge/editor';

// #region primitive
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
// #endregion primitive

// #region editor-3d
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
// #endregion editor-3d

// #region no-3d
/** A host that never shows 3D turns the module off: 3D nodes then draw as placeholders. */
export function editorWithout3d(doc: CFDocument): Promise<Editor> {
	return createEditor({ document: doc, assets: createMemoryAssetLoader({}), model3d: false });
}
// #endregion no-3d
