import type { CFDocument, GroupNode, Layer, Node, NodeTransform, PathNode, Scene, ShapeNode, TextNode } from '@canvasforge/core';

export const identity: NodeTransform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

export function t(extra: Partial<NodeTransform> = {}): NodeTransform {
	return { ...identity, ...extra };
}

export function rect(id: string, transform: Partial<NodeTransform> = {}, extra: Partial<ShapeNode> = {}): ShapeNode {
	return { id, type: 'shape', shape: 'rect', visible: true, locked: false, transform: t(transform), opacity: 1, width: 100, height: 50, fill: '#ff0000', ...extra };
}

export function ellipse(id: string, transform: Partial<NodeTransform> = {}, extra: Partial<ShapeNode> = {}): ShapeNode {
	return rect(id, transform, { shape: 'ellipse', ...extra });
}

export function path(id: string, d: string, transform: Partial<NodeTransform> = {}, extra: Partial<PathNode> = {}): PathNode {
	return { id, type: 'path', d, visible: true, locked: false, transform: t(transform), opacity: 1, fill: '#00ff00', ...extra };
}

export function group(id: string, children: Node[], transform: Partial<NodeTransform> = {}, extra: Partial<GroupNode> = {}): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: t(transform), opacity: 1, children, ...extra };
}

export function text(id: string, transform: Partial<NodeTransform> = {}, extra: Partial<TextNode> = {}): TextNode {
	return {
		id,
		type: 'text',
		visible: true,
		locked: false,
		transform: t(transform),
		opacity: 1,
		width: 200,
		autoHeight: true,
		text: 'Hello world, this wraps',
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: 20, fontWeight: 400, italic: false, fill: '#000000', letterSpacing: 0 },
		...extra
	};
}

export function layer(id: string, children: Node[], extra: Partial<Layer> = {}): Layer {
	return { id, name: id, visible: true, locked: false, opacity: 1, children, ...extra };
}

export function scene(id: string, layers: Layer[], extra: Partial<Scene> = {}): Scene {
	return { id, name: id, durationMs: 4000, layers, ...extra };
}

export function doc(scenes: Scene[]): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Test',
		width: 1280,
		height: 720,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {},
		variables: {},
		scenes,
		audioTracks: []
	};
}

/** A one-scene, one-layer document with `children`. */
export function single(children: Node[]): CFDocument {
	return doc([scene('s1', [layer('l1', children)])]);
}
