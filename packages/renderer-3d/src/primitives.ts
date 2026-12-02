// The primitive shapes of model3d nodes (CF-308): cube, torus, crystal and a phone-like mockup, each
// about one unit in radius and centred on the origin, so `camera.distance` means the same for every
// shape and for normalised model files.
import { MODEL3D_PRIMITIVE_MATERIALS, type Model3dPrimitive } from '@canvasforge/core';
import type * as Three from 'three';

/** Default colours of the primitives (sRGB; core `MODEL3D_PRIMITIVE_MATERIALS`). */
export const PRIMITIVE_COLORS: Readonly<Record<Model3dPrimitive, string>> = Object.freeze({
	cube: MODEL3D_PRIMITIVE_MATERIALS.cube.color,
	torus: MODEL3D_PRIMITIVE_MATERIALS.torus.color,
	crystal: MODEL3D_PRIMITIVE_MATERIALS.crystal.color,
	mockup: MODEL3D_PRIMITIVE_MATERIALS.mockup.color
});

/** Colour of the mockup's screen. */
export const MOCKUP_SCREEN_COLOR = '#6f8cff';

/** A primitive: its object and the materials a node's `material` override changes. */
export interface PrimitiveModel {
	object: Three.Object3D;
	/** Materials the override colour, metalness and roughness apply to (the body; not the mockup's screen). */
	primary: Three.MeshStandardMaterial[];
}

/** A rounded rectangle `width` x `height` with corner `radius`, centred on the origin. */
function roundedRect(THREE: typeof Three, width: number, height: number, radius: number): Three.Shape {
	const shape = new THREE.Shape();
	const x = -width / 2;
	const y = -height / 2;
	const r = Math.min(radius, width / 2, height / 2);
	shape.moveTo(x + r, y);
	shape.lineTo(x + width - r, y);
	shape.absarc(x + width - r, y + r, r, -Math.PI / 2, 0, false);
	shape.lineTo(x + width, y + height - r);
	shape.absarc(x + width - r, y + height - r, r, 0, Math.PI / 2, false);
	shape.lineTo(x + r, y + height);
	shape.absarc(x + r, y + height - r, r, Math.PI / 2, Math.PI, false);
	shape.lineTo(x, y + r);
	shape.absarc(x + r, y + r, r, Math.PI, (3 * Math.PI) / 2, false);
	return shape;
}

/**
 * Build primitive `shape` with `THREE`. Geometry sizes: a 1.2 cube with
 * slightly bevelled edges, a torus of radius 0.72 and tube 0.28, an
 * octahedron crystal of radius 1 (flat shaded, detail 0), and a phone mockup
 * (0.95 x 1.9 rounded slab, 0.12 deep, with a screen face on its front).
 */
export function buildPrimitive(THREE: typeof Three, shape: Model3dPrimitive): PrimitiveModel {
	const material = (key: Model3dPrimitive, extra: Three.MeshStandardMaterialParameters = {}): Three.MeshStandardMaterial => {
		const { color, metalness, roughness } = MODEL3D_PRIMITIVE_MATERIALS[key];
		return new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
	};
	switch (shape) {
		case 'cube': {
			const body = material('cube');
			return { object: new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), body), primary: [body] };
		}
		case 'torus': {
			const body = material('torus');
			return { object: new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.28, 32, 96), body), primary: [body] };
		}
		case 'crystal': {
			const body = material('crystal', { flatShading: true });
			return { object: new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), body), primary: [body] };
		}
		case 'mockup': {
			const depth = 0.12;
			const bodyGeometry = new THREE.ExtrudeGeometry(roundedRect(THREE, 0.95, 1.9, 0.14), {
				depth,
				bevelEnabled: true,
				bevelThickness: 0.02,
				bevelSize: 0.02,
				bevelSegments: 2,
				curveSegments: 8
			});
			bodyGeometry.translate(0, 0, -depth / 2);
			const body = material('mockup');
			const screenMaterial = new THREE.MeshBasicMaterial({ color: MOCKUP_SCREEN_COLOR });
			const screen = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(THREE, 0.83, 1.76, 0.09), 8), screenMaterial);
			screen.position.z = depth / 2 + 0.021;
			const group = new THREE.Group();
			group.add(new THREE.Mesh(bodyGeometry, body), screen);
			return { object: group, primary: [body] };
		}
	}
}
