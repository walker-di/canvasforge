import type { Node, NodeMask, Scene } from '../types.js';

/**
 * Which masks of a scene take effect, by the rules of `NodeMask` (the same
 * resolution the Pixi renderer makes), so editors can treat mask targets and
 * masked nodes the way they are drawn (hit testing, snapping).
 */
export interface SceneMasks {
	/** Masked node id to its mask, for every mask that takes effect. */
	readonly links: ReadonlyMap<string, NodeMask>;
	/**
	 * Ids of the nodes that are never drawn as content because they are
	 * referenced as a mask target by a structurally valid mask (also when that
	 * mask is ignored because its node is itself a target: masks never chain).
	 */
	readonly targets: ReadonlySet<string>;
}

/**
 * Resolve the masks of `scene` (see {@link SceneMasks}). A mask is ignored
 * when its target is missing from the scene, is the node itself, one of its
 * ancestor groups or descendants, or not a `shape` / `path` node; a masked
 * node that is itself a target draws unmasked.
 */
export function sceneMasks(scene: Scene): SceneMasks {
	const ancestry = new Map<string, { node: Node; path: readonly string[] }>();
	const walk = (children: readonly Node[], path: readonly string[]): void => {
		for (const node of children) {
			if (!ancestry.has(node.id)) ancestry.set(node.id, { node, path });
			if (node.type === 'group') walk(node.children, [...path, node.id]);
		}
	};
	for (const layer of scene.layers) walk(layer.children, []);
	const valid: [string, NodeMask][] = [];
	const targets = new Set<string>();
	for (const [id, { node, path }] of ancestry) {
		const mask = node.mask;
		if (mask === undefined) continue;
		const target = ancestry.get(mask.nodeId);
		if (target === undefined || mask.nodeId === id || path.includes(mask.nodeId) || target.path.includes(id)) continue;
		if (target.node.type !== 'shape' && target.node.type !== 'path') continue;
		valid.push([id, mask]);
		targets.add(mask.nodeId);
	}
	const links = new Map<string, NodeMask>();
	for (const [id, mask] of valid) if (!targets.has(id)) links.set(id, mask);
	return { links, targets };
}
