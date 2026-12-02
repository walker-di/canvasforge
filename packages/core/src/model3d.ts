// 3D node maths shared by the 3D bridge, the editor and the exporters (CF-308). Pure: no Three, no DOM.
import { sampleNumber } from './animate.js';
import type { CFDocument, Model3dNode, Node } from './types.js';

/** The primitive shapes a model3d node can draw without a file (`source.kind: 'primitive'`). */
export const MODEL3D_PRIMITIVES = ['cube', 'torus', 'crystal', 'mockup'] as const;
/** See {@link MODEL3D_PRIMITIVES}. */
export type Model3dPrimitive = (typeof MODEL3D_PRIMITIVES)[number];

/**
 * Built-in material of each primitive (sRGB colour, metalness, roughness): what a node's
 * `material` override replaces, and what an inspector shows while there is none.
 */
export const MODEL3D_PRIMITIVE_MATERIALS: Readonly<Record<Model3dPrimitive, Readonly<{ color: string; metalness: number; roughness: number }>>> = Object.freeze({
	cube: Object.freeze({ color: '#4f6bed', metalness: 0.1, roughness: 0.45 }),
	torus: Object.freeze({ color: '#f2a93b', metalness: 0.3, roughness: 0.35 }),
	crystal: Object.freeze({ color: '#22b8a7', metalness: 0.1, roughness: 0.2 }),
	mockup: Object.freeze({ color: '#2a2f3a', metalness: 0.4, roughness: 0.3 })
});

/** Field of view range of `Model3dNode.camera.fov` (degrees, the schema's bounds). */
export const MODEL3D_FOV_RANGE = Object.freeze({ min: 1, max: 170 });
/** Camera distance range the editor offers (model units; models are normalised to a unit sphere). The schema only asks for > 0. */
export const MODEL3D_DISTANCE_RANGE = Object.freeze({ min: 0.5, max: 100 });
/** Auto-spin speed range the editor offers (degrees per second, either direction). */
export const MODEL3D_SPIN_RANGE = Object.freeze({ min: -3600, max: 3600 });
/** Camera a new 3D element gets: 35° field of view, 4 units away (a unit-sphere model fills about two thirds of the box). */
export const DEFAULT_MODEL3D_CAMERA: Readonly<Model3dNode['camera']> = Object.freeze({ fov: 35, distance: 4 });

/** Rotation of a model3d node, degrees about each axis. */
export interface Model3dRotation {
	x: number;
	y: number;
	z: number;
}

/**
 * The model's rotation at scene-local `localMs` (CF-308): the sampled
 * `rotX` / `rotY` / `rotZ` keyframes (degrees) plus the auto-spin,
 * `degPerSec * localMs / 1000` on its axis. A function of the node and the
 * time only (no clock), so any seek order gives the same frame. Not wrapped
 * into 0..360 (Euler angles in radians are periodic anyway); a non-finite
 * result (a huge speed or time) counts as 0.
 */
export function model3dRotation(node: Pick<Model3dNode, 'rotX' | 'rotY' | 'rotZ' | 'autoSpin'>, localMs: number, out: Model3dRotation = { x: 0, y: 0, z: 0 }): Model3dRotation {
	out.x = sampleNumber(node.rotX, localMs);
	out.y = sampleNumber(node.rotY, localMs);
	out.z = sampleNumber(node.rotZ, localMs);
	const spin = node.autoSpin;
	if (spin && Number.isFinite(spin.degPerSec) && spin.degPerSec !== 0) out[spin.axis] += (spin.degPerSec * localMs) / 1000;
	for (const axis of ['x', 'y', 'z'] as const) if (!Number.isFinite(out[axis])) out[axis] = 0;
	return out;
}

/**
 * Animation time (seconds) of a model3d node's glTF clip at scene-local
 * `localMs` (CF-308): the scene time itself, so `AnimationMixer.setTime`
 * shows the same pose for the same frame whatever was drawn before. Negative
 * or non-finite times count as 0.
 */
export function model3dClipSeconds(localMs: number): number {
	return Number.isFinite(localMs) && localMs > 0 ? localMs / 1000 : 0;
}

function* walk(nodes: readonly Node[]): Generator<Node> {
	for (const node of nodes) {
		yield node;
		if (node.type === 'group') yield* walk(node.children);
	}
}

/** Whether `doc` has a model3d node (only then does an editor load the 3D module, plan D17) or a model3d asset. */
export function documentHasModel3d(doc: CFDocument): boolean {
	for (const asset of Object.values(doc.assets)) if (asset.kind === 'model3d') return true;
	for (const scene of doc.scenes) for (const layer of scene.layers) for (const node of walk(layer.children)) if (node.type === 'model3d') return true;
	return false;
}
