import type { CFDocument, Layer, Node, Scene } from '../types.js';

/** Where a node lives inside a document. Produced by {@link findNode} and {@link iterateNodes}. */
export interface NodeLocation {
	/** The node itself (a frozen snapshot when read from a store, a draft inside a recipe). */
	node: Node;
	/** Index of the owning scene in `doc.scenes`. */
	sceneIndex: number;
	/** Index of the owning layer in `scene.layers`. */
	layerIndex: number;
	/** ids of ancestor groups, outermost first. Empty for a direct layer child. */
	groupPath: string[];
	/** Index inside its parent children array (layer or group). */
	index: number;
	/** immer/JSON path to the node, e.g. `["scenes",0,"layers",1,"children",2]`. */
	path: (string | number)[];
}

function* walk(
	nodes: readonly Node[],
	sceneIndex: number,
	layerIndex: number,
	groupPath: string[],
	parentPath: (string | number)[]
): Generator<NodeLocation> {
	for (let index = 0; index < nodes.length; index++) {
		const node = nodes[index]!;
		const path = [...parentPath, index];
		yield { node, sceneIndex, layerIndex, groupPath, index, path };
		if (node.type === 'group') {
			yield* walk(node.children, sceneIndex, layerIndex, [...groupPath, node.id], [...path, 'children']);
		}
	}
}

/**
 * Iterate every node of the document, depth first and in paint order:
 * scenes in order, layers in order, each layer's children from bottom
 * (`children[0]`) to top, with a group's descendants right after the group.
 *
 * The iteration is a live view: mutating the document while iterating
 * gives undefined results. Works on immer drafts too.
 */
export function* iterateNodes(doc: CFDocument): Generator<NodeLocation> {
	for (let sceneIndex = 0; sceneIndex < doc.scenes.length; sceneIndex++) {
		const scene = doc.scenes[sceneIndex]!;
		for (let layerIndex = 0; layerIndex < scene.layers.length; layerIndex++) {
			const layer = scene.layers[layerIndex]!;
			yield* walk(layer.children, sceneIndex, layerIndex, [], ['scenes', sceneIndex, 'layers', layerIndex, 'children']);
		}
	}
}

/**
 * Find a node by id anywhere in the document (any scene, layer or group depth).
 * Returns `undefined` when no node has that id. When a malformed document
 * holds the id twice, the first one in {@link iterateNodes} order wins.
 */
export function findNode(doc: CFDocument, id: string): NodeLocation | undefined {
	for (const location of iterateNodes(doc)) {
		if (location.node.id === id) return location;
	}
	return undefined;
}

/** Find a scene by id. Returns the scene and its index in `doc.scenes`, or `undefined`. */
export function findScene(doc: CFDocument, id: string): { scene: Scene; index: number } | undefined {
	const index = doc.scenes.findIndex((scene) => scene.id === id);
	return index < 0 ? undefined : { scene: doc.scenes[index]!, index };
}

/**
 * Find a layer by id in any scene. Returns the layer, the index of its scene
 * and its index in `scene.layers`, or `undefined`.
 */
export function findLayer(doc: CFDocument, layerId: string): { layer: Layer; sceneIndex: number; index: number } | undefined {
	for (let sceneIndex = 0; sceneIndex < doc.scenes.length; sceneIndex++) {
		const layers = doc.scenes[sceneIndex]!.layers;
		const index = layers.findIndex((layer) => layer.id === layerId);
		if (index >= 0) return { layer: layers[index]!, sceneIndex, index };
	}
	return undefined;
}
