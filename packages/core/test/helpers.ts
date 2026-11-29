import type { CFDocument, Node, NodeTransform, Scene, ShapeNode } from '../src/index.js';

export const identity: NodeTransform = {
	x: 0,
	y: 0,
	scaleX: 1,
	scaleY: 1,
	rotation: 0,
	skewX: 0,
	skewY: 0,
	anchorX: 0,
	anchorY: 0
};

export function rect(id: string, extra: Partial<ShapeNode> = {}): ShapeNode {
	return {
		id,
		type: 'shape',
		shape: 'rect',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 100,
		height: 50,
		fill: '#ff0000',
		...extra
	};
}

export function scene(id: string, durationMs: number, children: Node[] = [], extra: Partial<Scene> = {}): Scene {
	return {
		id,
		name: id,
		durationMs,
		layers: [{ id: `${id}-layer`, name: 'Layer 1', visible: true, locked: false, opacity: 1, children }],
		...extra
	};
}

export function doc(scenes: Scene[], extra: Partial<CFDocument> = {}): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc-1',
		title: 'Test',
		width: 1280,
		height: 720,
		fps: 30,
		background: '#0f172a',
		fonts: [],
		assets: {},
		variables: {},
		scenes,
		audioTracks: [],
		...extra
	};
}
