import type { CFDocument, CFPatch } from '@canvasforge/core';

/**
 * What a batch of document patches invalidates in the display tree. Ids are
 * looked up in the document AFTER the patches. Removed and moved entities
 * need no entry: the renderer reconciles scenes, layers and top-level nodes
 * by id at the next render.
 */
export interface PatchPlan {
	/** Discard every display (same as `setDocument`). */
	full: boolean;
	/** Scenes whose whole display tree is rebuilt. */
	scenes: string[];
	/** Layers whose node displays are all rebuilt. */
	layers: string[];
	/** Top-level nodes (direct children of a layer) whose display subtree is rebuilt. */
	nodes: string[];
}

/**
 * Root keys that never change pixels or are re-read every frame
 * (`background` is sampled per render).
 */
const FRAME_ONLY_ROOT_KEYS = new Set(['title', 'meta', 'audioTracks', 'fps', 'background', 'schemaVersion', 'id']);

function isStructural(patch: CFPatch): boolean {
	return patch.op === 'add' || patch.op === 'remove';
}

function idOf(value: unknown): string | undefined {
	if (typeof value !== 'object' || value === null) return undefined;
	const id = (value as { id?: unknown }).id;
	return typeof id === 'string' ? id : undefined;
}

/**
 * Turn immer patches (`CFPatch`) into a {@link PatchPlan}.
 *
 * Granularity, from the deepest path segment that identifies an entity:
 * - `scenes[i].layers[j].children[k]...` -> rebuild top-level node `k`
 *   (deeper edits, e.g. inside a group, rebuild the whole top-level subtree);
 *   adding, removing or reordering top-level nodes only marks the added value;
 * - `scenes[i].layers[j].children` replaced -> rebuild layer `j`; other layer
 *   fields (`opacity`, `visible`, `role`, `name`...) are applied per frame and
 *   rebuild nothing;
 * - `scenes[i].layers` replaced, or a layer `id` changed -> rebuild scene `i`;
 *   other scene fields (`background`, `camera`, `durationMs`, sizes,
 *   `transitionIn`...) are read per frame;
 * - a replaced scene rebuilds that scene; an added/removed scene needs nothing;
 * - root fields in `title`, `meta`, `audioTracks`, `fps`, `background`,
 *   `schemaVersion`, `id` need nothing; anything else (`assets`, `fonts`,
 *   `variables`, `width`, `height`, the root itself) -> `full`.
 *
 * Indices in a patch batch refer to intermediate states, so when ANY patch of
 * the batch adds or removes items of an array, indices into that array are
 * not trusted and the plan escalates one level (children -> layer, layers ->
 * scene, scenes -> full). Index lookups that miss in `doc` escalate the same
 * way. Pure; `doc` is not modified.
 */
export function planPatches(doc: CFDocument, patches: readonly CFPatch[]): PatchPlan {
	const plan: PatchPlan = { full: false, scenes: [], layers: [], nodes: [] };
	let scenesStructural = false;
	const layersStructural = new Set<string>();
	const childrenStructural = new Set<string>();
	for (const patch of patches) {
		const path = patch.path;
		if (path[0] !== 'scenes') continue;
		if (path.length === 1 || (path.length === 2 && (isStructural(patch) || path[1] === 'length'))) scenesStructural = true;
		if (path.length === 4 && path[2] === 'layers' && (isStructural(patch) || path[3] === 'length')) layersStructural.add(String(path[1]));
		if (path.length === 6 && path[4] === 'children' && (isStructural(patch) || path[5] === 'length')) {
			childrenStructural.add(`${String(path[1])}/${String(path[3])}`);
		}
	}

	const scenes = new Set<string>();
	const layers = new Set<string>();
	const nodes = new Set<string>();

	for (const patch of patches) {
		const path = patch.path;
		if (path.length === 0) return { full: true, scenes: [], layers: [], nodes: [] };
		const root = path[0];
		if (root !== 'scenes') {
			if (typeof root === 'string' && FRAME_ONLY_ROOT_KEYS.has(root)) continue;
			return { full: true, scenes: [], layers: [], nodes: [] };
		}
		if (path.length === 1) return { full: true, scenes: [], layers: [], nodes: [] };
		const sceneKey = path[1];
		if (sceneKey === 'length') continue;
		if (path.length === 2) {
			if (patch.op !== 'replace') continue;
			const id = idOf(patch.value);
			if (id === undefined) return { full: true, scenes: [], layers: [], nodes: [] };
			scenes.add(id);
			continue;
		}
		if (scenesStructural) return { full: true, scenes: [], layers: [], nodes: [] };
		const scene = doc.scenes[Number(sceneKey)];
		if (!scene) return { full: true, scenes: [], layers: [], nodes: [] };
		if (path[2] !== 'layers') {
			if (path[2] === 'id') return { full: true, scenes: [], layers: [], nodes: [] };
			continue;
		}
		if (path.length === 3) {
			scenes.add(scene.id);
			continue;
		}
		const layerKey = path[3];
		if (layerKey === 'length') continue;
		if (path.length === 4) {
			const id = idOf(patch.value);
			if (patch.op === 'replace') {
				if (id !== undefined && !layersStructural.has(String(sceneKey))) layers.add(id);
				else scenes.add(scene.id);
			}
			continue;
		}
		if (layersStructural.has(String(sceneKey))) {
			scenes.add(scene.id);
			continue;
		}
		const layer = scene.layers[Number(layerKey)];
		if (!layer) {
			scenes.add(scene.id);
			continue;
		}
		if (path[4] !== 'children') {
			if (path[4] === 'id') scenes.add(scene.id);
			continue;
		}
		if (path.length === 5) {
			layers.add(layer.id);
			continue;
		}
		const childKey = path[5];
		if (childKey === 'length') continue;
		if (path.length === 6) {
			if (patch.op === 'remove') continue;
			const id = idOf(patch.value);
			if (id !== undefined) nodes.add(id);
			else layers.add(layer.id);
			continue;
		}
		if (childrenStructural.has(`${String(sceneKey)}/${String(layerKey)}`)) {
			layers.add(layer.id);
			continue;
		}
		const node = layer.children[Number(childKey)];
		if (node) nodes.add(node.id);
		else layers.add(layer.id);
	}
	plan.scenes = [...scenes];
	plan.layers = [...layers];
	plan.nodes = [...nodes];
	return plan;
}
