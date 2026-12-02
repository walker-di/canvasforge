// Public API of @canvasforge/exporter-hyperframes (plan section 2.9). CF-401: mode 1 (frame source).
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
