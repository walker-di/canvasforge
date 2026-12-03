// Mode 2 (CF-402): which parts of a document the editable HTML + Web Animations composition can express.
// Pure; no DOM. The builder (build.ts) and planEditableExport share these checks.
import {
	EFFECT_PHASE_PRESETS,
	isAnimated,
	isNeutralFilter,
	isTransition2d,
	isTransition3d,
	parsePathData,
	PathDataError,
	sceneMasks,
	type CFDocument,
	type Node,
	type NodeType,
	type Scene,
	type Transition,
	sampleNumber
} from '@canvasforge/core';

/**
 * Why a node cannot be written as DOM + Web Animations. Such a node is drawn by the
 * caller's `rasterize` (a PNG, or one PNG per frame when its content moves),
 * or the export fails with code `unsupported`.
 */
export type EditableUnsupportedReason =
	/** A 3D node: HTML has no WebGL scene. */
	| 'model3d'
	/** A procedural node (chart, particles, spectrum): drawn per frame by CanvasForge. */
	| 'procedural'
	/** A chroma key filter that changes pixels: CSS and SVG filters cannot key a colour the same way. */
	| 'chroma_key'
	/**
	 * A mask CSS `clip-path` cannot follow exactly: the target has a stroke
	 * (the renderer's stencil includes it), no fill, a clip window or a
	 * hidden group, or the target's place relative to the masked node's
	 * parent moves (keyframes or effects on the target, its groups or the
	 * masked node's groups).
	 */
	| 'mask'
	/** A cropped video whose asset has no `width` / `height`: the crop cannot be placed. */
	| 'media_size';

/** A node the composition draws from rasters (or that fails the export without `rasterize`). */
export interface EditableUnsupportedNode {
	readonly nodeId: string;
	readonly sceneId: string;
	readonly type: NodeType;
	readonly reasons: readonly EditableUnsupportedReason[];
	/** Whether its content changes over time: then it is drawn from one raster per frame, else from one PNG. */
	readonly animated: boolean;
}

/** A scene transition drawn differently from the editor (see {@link EditableExportPlan.transitionFallbacks}). */
export interface EditableTransitionFallback {
	readonly sceneId: string;
	readonly kind: Transition['kind'];
	/** What is drawn instead. */
	readonly fallback: 'crossfade';
}

/**
 * A node with a blend mode that only reaches inside an element of its
 * own (see {@link EditableExportPlan.blendIsolated}).
 */
export interface EditableBlendIsolation {
	readonly nodeId: string;
	readonly sceneId: string;
	/** The group or layer whose HTML element isolates the blend (a CSS stacking context). */
	readonly isolatedBy: string;
}

/** Result of {@link planEditableExport}. */
export interface EditableExportPlan {
	/** Nodes drawn from rasters, in document order (outermost first; their descendants are not listed). */
	readonly unsupported: readonly EditableUnsupportedNode[];
	/** `glitch` transitions: crossfades in the composition (the export reports them as warnings). */
	readonly transitionFallbacks: readonly EditableTransitionFallback[];
	/**
	 * Blended nodes (`multiply`, `screen`, …) inside a group or layer whose
	 * element is a CSS stacking context (a transform other than a static
	 * translation, animation, opacity below 1, a blend mode or a mask
	 * clip-path of the group; a layer's opacity below 1): CSS blends them
	 * only with what is inside that element, while the renderer blends them
	 * with everything drawn behind (a filtered group isolates in both). The
	 * export reports them as warnings (`blend_isolated`); rasters would not
	 * help (an image of the node blends the same way).
	 */
	readonly blendIsolated: readonly EditableBlendIsolation[];
}

/** Transitions the composition draws: all 2D kinds but `glitch`, and the 3D kinds. */
export function editableTransitionSupported(transition: Transition): boolean {
	if (transition.kind === 'cut') return true;
	if (isTransition2d(transition)) return transition.kind !== 'glitch';
	return isTransition3d(transition);
}

/** Whether a transform field, the opacity or an effect of the node changes its place or size over time. */
export function transformAnimated(node: Node): boolean {
	const t = node.transform;
	if ([t.x, t.y, t.scaleX, t.scaleY, t.rotation, t.skewX, t.skewY].some((value) => isAnimated(value))) return true;
	return (node.effects ?? []).some((effect) => effect.preset !== 'fade' && effect.preset !== 'typewriter');
}

/** Whether the node's transform chain is written as elements driven by Web Animations (keyframed transform or opacity, or a transform / opacity effect). */
export function chainAnimated(node: Node): boolean {
	if (transformAnimated(node) || isAnimated(node.opacity)) return true;
	return (node.effects ?? []).some((effect) => effect.preset !== 'typewriter' && (EFFECT_PHASE_PRESETS[effect.phase] as readonly string[]).includes(effect.preset));
}

/** Whether a static transform is a translation only (rotation and skew 0, scale 1). */
export function translateOnly(node: Node): boolean {
	const t = node.transform;
	if ([t.x, t.y, t.scaleX, t.scaleY, t.rotation, t.skewX, t.skewY].some((value) => isAnimated(value))) return false;
	return sampleNumber(t.rotation, 0) === 0 && sampleNumber(t.skewX, 0) === 0 && sampleNumber(t.skewY, 0) === 0 && sampleNumber(t.scaleX, 0) === 1 && sampleNumber(t.scaleY, 0) === 1;
}

/** Whether a node below `group` has a blend mode other than `normal`. */
export function subtreeHasBlend(group: Node): boolean {
	if (group.type !== 'group') return false;
	return group.children.some((child) => (child.blendMode !== undefined && child.blendMode !== 'normal') || subtreeHasBlend(child));
}

/** Every keyframe time of the transform, opacity and blur strength of a node and its descendants, scene-local ms. */
export function keyframeTimes(node: Node): number[] {
	const times: number[] = [];
	const t = node.transform;
	const values = [t.x, t.y, t.scaleX, t.scaleY, t.rotation, t.skewX, t.skewY, node.opacity];
	for (const filter of node.filters ?? []) if (filter.type === 'blur') values.push(filter.strength);
	for (const value of values) if (isAnimated(value)) for (const frame of value.keyframes) times.push(frame.atMs);
	if (node.type === 'group') for (const child of node.children) times.push(...keyframeTimes(child));
	return times;
}

/** Whether anything about the node's look or place changes over time (its descendants included). */
export function anyAnimation(node: Node): boolean {
	if (transformAnimated(node) || isAnimated(node.opacity) || (node.effects ?? []).length > 0 || node.clip !== undefined) return true;
	if ((node.filters ?? []).some((filter) => filter.type === 'blur' && isAnimated(filter.strength))) return true;
	if (contentAnimated(node)) return true;
	return node.type === 'group' && node.children.some(anyAnimation);
}

/** Whether the node's own drawing (what a raster of it shows, without its transform) changes over time. */
export function contentAnimated(node: Node): boolean {
	if ((node.filters ?? []).some((filter) => filter.type === 'blur' && isAnimated(filter.strength))) return true;
	switch (node.type) {
		case 'procedural':
		case 'video':
			return true;
		case 'model3d':
			return (
				(node.autoSpin !== undefined && node.autoSpin.degPerSec !== 0) ||
				isAnimated(node.rotX) ||
				isAnimated(node.rotY) ||
				isAnimated(node.rotZ) ||
				(node.source.kind === 'asset' && node.clipName !== undefined && node.clipName !== '')
			);
		case 'group':
			return node.children.some((child) => child.visible && anyAnimation(child));
		default:
			return false;
	}
}

/** Parent of every node of a scene (`undefined` for a layer's children). */
export function sceneParents(scene: Scene): Map<string, Node | undefined> {
	const parents = new Map<string, Node | undefined>();
	const walk = (nodes: readonly Node[], parent: Node | undefined): void => {
		for (const node of nodes) {
			if (!parents.has(node.id)) parents.set(node.id, parent);
			if (node.type === 'group') walk(node.children, node);
		}
	};
	for (const layer of scene.layers) walk(layer.children, undefined);
	return parents;
}

/** Every node of a scene by id (first occurrence). */
export function sceneNodes(scene: Scene): Map<string, Node> {
	const byId = new Map<string, Node>();
	const walk = (nodes: readonly Node[]): void => {
		for (const node of nodes) {
			if (!byId.has(node.id)) byId.set(node.id, node);
			if (node.type === 'group') walk(node.children);
		}
	};
	for (const layer of scene.layers) walk(layer.children);
	return byId;
}

/** How a node's mask is written: none, a `clip-path`, hidden entirely (normal mask, target never visible) or not expressible. */
export type MaskSupport = { kind: 'none' } | { kind: 'clip'; targetId: string; inverse: boolean } | { kind: 'hide' } | { kind: 'unsupported' };

/**
 * The mask of `node` as the composition can write it. The renderer's
 * rules (core `NodeMask`): a link that breaks a rule draws the node
 * unmasked (`none`); a target that is never visible covers nothing (`hide`
 * for a normal mask, `none` for an inverse one). A `clip-path` needs a
 * filled target without a stroke whose visibility never changes and whose
 * place relative to the masked node's parent never moves.
 */
export function maskSupport(scene: Scene, node: Node, masks = sceneMasks(scene), parents = sceneParents(scene), byId = sceneNodes(scene)): MaskSupport {
	const link = masks.links.get(node.id);
	if (!node.mask || !link) return { kind: 'none' };
	const target = byId.get(link.nodeId);
	if (!target || (target.type !== 'shape' && target.type !== 'path')) return { kind: 'none' };
	const inverse = link.inverse === true;
	// Visibility of the target: its flag and its groups' flags are static; clip windows are not.
	let visible = true;
	for (let item: Node | undefined = target; item; item = parents.get(item.id)) {
		if (!item.visible) visible = false;
		else if (item.clip !== undefined) return { kind: 'unsupported' };
	}
	if (!visible) return inverse ? { kind: 'none' } : { kind: 'hide' };
	if (target.fill === undefined || (target.stroke !== undefined && target.stroke.width > 0)) return { kind: 'unsupported' };
	if (target.type === 'path') {
		try {
			if (parsePathData(target.d).length === 0) return inverse ? { kind: 'none' } : { kind: 'hide' };
		} catch (error) {
			if (error instanceof PathDataError) return inverse ? { kind: 'none' } : { kind: 'hide' };
			throw error;
		}
	}
	for (let item: Node | undefined = target; item; item = parents.get(item.id)) if (transformAnimated(item)) return { kind: 'unsupported' };
	for (let item = parents.get(node.id); item; item = parents.get(item.id)) if (transformAnimated(item)) return { kind: 'unsupported' };
	return { kind: 'clip', targetId: target.id, inverse };
}

/**
 * Whether a raster of a node with an unsupported mask must be redrawn over
 * time: the target's place relative to the node moves (keyframes or effects
 * on the target, the node or any of their groups) or the target's
 * visibility changes (a clip window on it or its groups). A mask that is
 * unsupported only for a static reason (a stroked or unfilled target) is
 * drawn once.
 */
export function maskMoves(scene: Scene, node: Node, parents = sceneParents(scene), byId = sceneNodes(scene)): boolean {
	const target = node.mask ? byId.get(node.mask.nodeId) : undefined;
	if (!target) return false;
	for (let item: Node | undefined = target; item; item = parents.get(item.id)) if (transformAnimated(item) || item.clip !== undefined) return true;
	for (let item: Node | undefined = node; item; item = parents.get(item.id)) if (transformAnimated(item)) return true;
	return false;
}

/**
 * The group or layer whose element isolates a blended node's blend mode in
 * CSS but not in the renderer (see {@link EditableExportPlan.blendIsolated}), or
 * `null` when the blend reaches as far as on the stage.
 */
export function blendIsolation(scene: Scene, node: Node, parents = sceneParents(scene), masks = sceneMasks(scene), byId = sceneNodes(scene)): string | null {
	if (node.blendMode === undefined || node.blendMode === 'normal') return null;
	for (let group = parents.get(node.id); group; group = parents.get(group.id)) {
		// A filtered group is drawn to a texture by the renderer too: the blend stops there in both.
		if ((group.filters ?? []).some((filter) => !isNeutralFilter(filter))) return null;
		const opacity = isAnimated(group.opacity) ? 0 : sampleNumber(group.opacity, 0);
		const blended = group.blendMode !== undefined && group.blendMode !== 'normal';
		if (chainAnimated(group) || !translateOnly(group) || opacity < 1 || blended || maskSupport(scene, group, masks, parents, byId).kind === 'clip') return group.id;
	}
	let top: Node = node;
	for (let item = parents.get(node.id); item; item = parents.get(item.id)) top = item;
	const layer = scene.layers.find((candidate) => candidate.children.includes(top));
	return layer && layer.opacity < 1 ? layer.id : null;
}

/** Unsupported reasons of the node itself (not its descendants), in a fixed order. */
export function nodeUnsupportedReasons(doc: CFDocument, scene: Scene, node: Node, mask: MaskSupport): EditableUnsupportedReason[] {
	const reasons: EditableUnsupportedReason[] = [];
	if (node.type === 'model3d') reasons.push('model3d');
	if (node.type === 'procedural') reasons.push('procedural');
	if ((node.filters ?? []).some((filter) => filter.type === 'chroma_key' && !isNeutralFilter(filter))) reasons.push('chroma_key');
	if (mask.kind === 'unsupported') reasons.push('mask');
	if (node.type === 'video' && node.crop !== undefined) {
		const asset = doc.assets[node.assetId];
		if (!asset || !(asset.width && asset.width > 0 && asset.height && asset.height > 0)) reasons.push('media_size');
	}
	void scene;
	return reasons;
}

/**
 * Walk the drawn nodes of a scene in paint order (layers back to front,
 * children back to front): visible nodes of visible content layers that are
 * not mask targets. `visit` returns `false` to skip a group's children.
 */
export function walkDrawn(scene: Scene, visit: (node: Node, parent: Node | undefined) => boolean | void, masks = sceneMasks(scene)): void {
	const walk = (nodes: readonly Node[], parent: Node | undefined): void => {
		for (const node of nodes) {
			if (!node.visible || node.type === 'audio' || masks.targets.has(node.id)) continue;
			if (visit(node, parent) === false) continue;
			if (node.type === 'group') walk(node.children, node);
		}
	};
	for (const layer of scene.layers) {
		if (!layer.visible || layer.role === 'guide') continue;
		walk(layer.children, undefined);
	}
}

/**
 * What the editable composition cannot express, without exporting: the
 * nodes that need rasters (`unsupported`; with no `rasterize` callback,
 * `exportEditableProject` fails with code `unsupported` listing them) and the
 * transitions drawn as crossfades. Hidden nodes, hidden and guide layers,
 * mask targets and audio nodes are never listed. Pure.
 */
export function planEditableExport(doc: CFDocument): EditableExportPlan {
	const unsupported: EditableUnsupportedNode[] = [];
	const transitionFallbacks: EditableTransitionFallback[] = [];
	const blendIsolated: EditableBlendIsolation[] = [];
	for (const [index, scene] of doc.scenes.entries()) {
		const transition = scene.transitionIn;
		if (index > 0 && transition && !editableTransitionSupported(transition)) transitionFallbacks.push({ sceneId: scene.id, kind: transition.kind, fallback: 'crossfade' });
		const masks = sceneMasks(scene);
		const parents = sceneParents(scene);
		const byId = sceneNodes(scene);
		walkDrawn(
			scene,
			(node) => {
				const mask = maskSupport(scene, node, masks, parents, byId);
				const reasons = nodeUnsupportedReasons(doc, scene, node, mask);
				const isolatedBy = blendIsolation(scene, node, parents, masks, byId);
				if (isolatedBy !== null) blendIsolated.push({ nodeId: node.id, sceneId: scene.id, isolatedBy });
				if (reasons.length === 0) return true;
				unsupported.push({ nodeId: node.id, sceneId: scene.id, type: node.type, reasons, animated: contentAnimated(node) || (reasons.includes('mask') && maskMoves(scene, node, parents, byId)) });
				return false;
			},
			masks
		);
	}
	return { unsupported, transitionFallbacks, blendIsolated };
}
