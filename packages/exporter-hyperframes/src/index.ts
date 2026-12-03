// Public API of @canvasforge/exporter-hyperframes (plan section 2.9). CF-401: mode 1 (frame source); CF-402: mode 2 (editable).
export { HYPERFRAMES_VERSION, MAX_INDEX_HTML_BYTES, exportFrameSourceProject, toZip, type FrameSourceExportOptions, type HyperFramesProject } from './project.js';
export {
	HyperFramesExportError,
	type ExportSignal,
	type HyperFramesAssetProgress,
	type HyperFramesExportErrorCode,
	type HyperFramesExportWarning,
	type HyperFramesExportWarningCode
} from './errors.js';
export { loadRuntime, type HyperFramesRuntime, type RuntimeVariant } from './runtime.js';
export {
	assetFileName,
	GENERIC_FONT_FAMILIES,
	documentHasModel3d,
	model3dNodeIds,
	prepareDocument,
	referencedAssetIds,
	usedFontFamilies,
	type ExportAssetLoader,
	type PreparedDocument
} from './document.js';
export { HYPERFRAMES_MAX_GAIN, HYPERFRAMES_MAX_LANE_POINTS, audioElements, gainLane, msToSeconds, reduceGainPoints, type AudioElementSpec, type LanePoint } from './audio.js';
export { DOCUMENT_PATH, INDEX_PATH, RUNTIME_LICENSES_PATH, RUNTIME_PATH, buildIndexHtml, compositionId, escapeHtml, type IndexHtmlInput } from './html.js';
// CF-402: mode 2 (editable HTML + Web Animations).
export {
	EDITABLE_RASTER_MAX_FRAMES,
	exportEditableProject,
	type EditableExportOptions,
	type EditableExportProgress,
	type EditableRasterMask,
	type EditableRasterRequest,
	type EditableRasterizer
} from './editable/project.js';
export {
	planEditableExport,
	type EditableBlendIsolation,
	type EditableExportPlan,
	type EditableTransitionFallback,
	type EditableUnsupportedNode,
	type EditableUnsupportedReason
} from './editable/support.js';
export { EDITABLE_PRESET_EASINGS } from './editable/ease.js';
// Deprecated names of mode 2 (from when it drove a GSAP timeline; kept for one release).
export {
	GSAP_RASTER_MAX_FRAMES,
	exportGsapProject,
	planGsapExport,
	type GsapBlendIsolation,
	type GsapExportOptions,
	type GsapExportPlan,
	type GsapExportProgress,
	type GsapRasterMask,
	type GsapRasterRequest,
	type GsapRasterizer,
	type GsapTransitionFallback,
	type GsapUnsupportedNode,
	type GsapUnsupportedReason
} from './editable/deprecated.js';
