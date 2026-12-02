// 3D support of the editor (CF-308): the lazily loaded @canvasforge/renderer-3d module (and Three),
// the 3D elements' node factory and the import checks of model files. Only types are imported
// statically, so an editor whose documents have no 3D never loads the module (nor Three, plan D17).
import { DEFAULT_MODEL3D_CAMERA, type Model3dNode, type Model3dPrimitive, type NodeTransform } from '@canvasforge/core';
import type { createModel3dBridge, loadThree } from '@canvasforge/renderer-3d';

/** What the editor uses of `@canvasforge/renderer-3d`. */
export interface Model3dModule {
	createModel3dBridge: typeof createModel3dBridge;
	loadThree: typeof loadThree;
}

/** Loads {@link Model3dModule}, e.g. `() => import('@canvasforge/renderer-3d')` (the default). */
export type Model3dModuleLoader = () => Promise<Model3dModule>;

/** The default {@link Model3dModuleLoader}: a dynamic import, so bundlers put the module and Three in chunks of their own. */
export const loadModel3dModule: Model3dModuleLoader = () => import('@canvasforge/renderer-3d');

/** Model file extensions `Editor.insertModel3dFile` accepts: binary glTF, single-file glTF (embedded data) and OBJ. */
export const MODEL3D_FILE_EXTENSIONS = ['.glb', '.gltf', '.obj'] as const;
/** MIME type of each accepted extension (the asset's `mime`). */
export const MODEL3D_FILE_TYPES: Readonly<Record<(typeof MODEL3D_FILE_EXTENSIONS)[number], string>> = Object.freeze({ '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.obj': 'model/obj' });
/** `accept` attribute of a 3D model file input. */
export const MODEL3D_ACCEPT = [...MODEL3D_FILE_EXTENSIONS, ...Object.values(MODEL3D_FILE_TYPES)].join(',');
/** Largest model file `Editor.insertModel3dFile` reads (bytes): 30 MiB (plan section 2.4). Stored in the document as a `data:` URL. */
export const MAX_MODEL3D_FILE_BYTES = 30 * 1024 * 1024;

/**
 * The accepted model file type of `file` (by extension, else by MIME type),
 * or `null`. Browsers give `.glb` / `.gltf` / `.obj` files no or a generic
 * type, so the extension decides first. Pure.
 */
export function model3dFileType(file: { readonly type: string; readonly name?: string }): (typeof MODEL3D_FILE_EXTENSIONS)[number] | null {
	const match = /\.[a-z0-9]+$/iu.exec(file.name ?? '');
	const extension = match ? match[0].toLowerCase() : '';
	if ((MODEL3D_FILE_EXTENSIONS as readonly string[]).includes(extension)) return extension as (typeof MODEL3D_FILE_EXTENSIONS)[number];
	for (const [key, mime] of Object.entries(MODEL3D_FILE_TYPES)) if (file.type === mime) return key as (typeof MODEL3D_FILE_EXTENSIONS)[number];
	return null;
}

/**
 * A model3d node (CF-308): a square box half the scene's shorter side
 * (at least 16 px), centred on `center`, drawing `source` with the default
 * camera (35° field of view, 4 units away), the room environment, no
 * rotation and no auto-spin. Pure.
 */
export function createModel3dElement(
	id: string,
	source: Model3dNode['source'],
	scene: { width: number; height: number },
	center: { x: number; y: number },
	name?: string
): Model3dNode {
	const side = Math.max(16, Math.round(Math.min(scene.width, scene.height) / 2));
	const transform: NodeTransform = { x: Math.round(center.x - side / 2), y: Math.round(center.y - side / 2), scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };
	return {
		id,
		...(name !== undefined && name.length > 0 ? { name: name.slice(0, 200) } : {}),
		type: 'model3d',
		visible: true,
		locked: false,
		transform,
		opacity: 1,
		width: side,
		height: side,
		source,
		rotX: 0,
		rotY: 0,
		rotZ: 0,
		camera: { ...DEFAULT_MODEL3D_CAMERA },
		environment: 'room'
	};
}

/** Primitive shapes, re-exported for UIs. */
export type { Model3dPrimitive };
