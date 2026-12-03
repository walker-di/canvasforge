// HyperFrames export of the editor (CF-401, CF-402): the lazily loaded @canvasforge/exporter-hyperframes
// module. Only types are imported statically, so an editor that never exports to HyperFrames never
// downloads the exporter or its runtime bundles (plan D17).
import { findNode, type CFDocument, type GroupNode, type Node, type Scene } from '@canvasforge/core';
import type { EditableRasterMask, exportEditableProject, exportFrameSourceProject, planEditableExport, toZip } from '@canvasforge/exporter-hyperframes';

export type {
	EditableBlendIsolation,
	EditableExportPlan,
	EditableTransitionFallback,
	EditableUnsupportedNode,
	EditableUnsupportedReason,
	GsapBlendIsolation,
	GsapExportPlan,
	GsapTransitionFallback,
	GsapUnsupportedNode,
	GsapUnsupportedReason,
	HyperFramesExportWarning
} from '@canvasforge/exporter-hyperframes';

/** What the editor uses of `@canvasforge/exporter-hyperframes`. */
export interface HyperFramesModule {
	exportFrameSourceProject: typeof exportFrameSourceProject;
	toZip: typeof toZip;
	/** Mode 2 (CF-402); needed by `mode: 'editable'` only. */
	exportEditableProject?: typeof exportEditableProject;
	/** Mode 2 (CF-402); needed by `export.planHyperframes` only. */
	planEditableExport?: typeof planEditableExport;
	/** @deprecated The former name of {@link HyperFramesModule.exportEditableProject}; used when that one is missing. */
	exportGsapProject?: typeof exportEditableProject;
	/** @deprecated The former name of {@link HyperFramesModule.planEditableExport}; used when that one is missing. */
	planGsapExport?: typeof planEditableExport;
}

/** The two HyperFrames export modes (plan section 2.9). */
export type HyperFramesExportMode =
	/** Mode 1 (CF-401, default): "exact" — the CanvasForge runtime draws every frame into a canvas. */
	| 'frame-source'
	/** Mode 2 (CF-402): "editable" — positioned HTML / SVG animated by Web Animations; unsupported nodes become PNG rasters. */
	| 'editable'
	/** Deprecated: the former name of `'editable'` (mode 2 no longer uses GSAP); accepted for one release. */
	| 'gsap';

/** Loads {@link HyperFramesModule}, e.g. `() => import('@canvasforge/exporter-hyperframes')` (the default). */
export type HyperFramesModuleLoader = () => Promise<HyperFramesModule>;

/** The default {@link HyperFramesModuleLoader}: a dynamic import, so bundlers put the exporter and its runtime source in chunks of their own. */
export const loadHyperFramesModule: HyperFramesModuleLoader = () => import('@canvasforge/exporter-hyperframes');

/** Progress of `editor.export.hyperframes()`. */
export interface HyperFramesExportProgress {
	/**
	 * `'assets'` while asset and font files are read (then, in mode 1, the
	 * runtime bundle loads), `'rasters'` (mode 2) while unsupported nodes are
	 * drawn, `'zip'` while the project is zipped, then `'done'`.
	 */
	readonly phase: 'assets' | 'rasters' | 'zip' | 'done';
	/** Files read or decoded (`'assets'`) or rasters drawn (`'rasters'`) so far; it reaches `total` before the next phase. */
	readonly loaded: number;
	/** Files the project needs, or rasters to draw, as the exporter counts them (0 until it reports, e.g. with a custom exporter that does not). */
	readonly total: number;
}

/** Id of the wrapper group {@link maskedRasterDocument} draws. */
export const MASKED_RASTER_GROUP_ID = 'cf-hyperframes-masked-raster';

/**
 * The document and node a mode 2 raster of a masked node is drawn from
 * (the node rasterizer draws a node without its mask): the scene reduced to
 * a group holding the node (identity transform, so group px are node px;
 * no opacity, blend mode or effects, as the rasterizer draws a node) and the
 * exporter's copy of the mask target placed in node px, with the node
 * masked by it. Rasterising the group over the same box gives the node's
 * content clipped as on the stage.
 */
export function maskedRasterDocument(doc: CFDocument, sceneId: string, nodeId: string, mask: EditableRasterMask): { doc: CFDocument; nodeId: string } {
	const found = findNode(doc, nodeId);
	const scene = doc.scenes.find((candidate) => candidate.id === sceneId);
	if (!found || !scene) return { doc, nodeId };
	const source = found.node;
	const node = {
		...source,
		visible: true,
		opacity: 1,
		transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		mask: { nodeId: mask.target.id, ...(mask.inverse ? { inverse: true } : {}) }
	} as Node;
	delete node.blendMode;
	delete node.effects;
	if (source.type !== 'video' && source.type !== 'procedural') delete node.clip;
	const group: GroupNode = {
		id: MASKED_RASTER_GROUP_ID,
		type: 'group',
		name: 'masked raster',
		visible: true,
		locked: false,
		opacity: 1,
		transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		children: [node, mask.target as Node]
	} as GroupNode;
	const reduced: Scene = { ...scene, layers: [{ id: 'cf-hyperframes-raster-layer', name: 'raster', visible: true, locked: false, opacity: 1, children: [group] }] };
	return { doc: { ...doc, scenes: doc.scenes.map((candidate) => (candidate.id === sceneId ? reduced : candidate)) }, nodeId: MASKED_RASTER_GROUP_ID };
}
