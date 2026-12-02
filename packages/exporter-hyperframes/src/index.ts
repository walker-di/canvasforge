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
// CF-402: mode 2 (editable HTML + GSAP).
export {
	GSAP_RASTER_MAX_FRAMES,
	exportGsapProject,
	type GsapExportOptions,
	type GsapExportProgress,
	type GsapRasterMask,
	type GsapRasterRequest,
	type GsapRasterizer
} from './gsap/project.js';
export { planGsapExport, type GsapBlendIsolation, type GsapExportPlan, type GsapTransitionFallback, type GsapUnsupportedNode, type GsapUnsupportedReason } from './gsap/support.js';
export { GSAP_CDN_URL, GSAP_CUSTOM_EASE_URL, GSAP_PRESET_EASES, GSAP_VERSION } from './gsap/ease.js';
