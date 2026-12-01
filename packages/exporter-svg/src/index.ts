// @canvasforge/exporter-svg: SVG export and OpenType text measurement without a browser.
export {
	BLUR_SIGMA_PER_STRENGTH,
	DROP_SHADOW_SIGMA_BASE_PX,
	DROP_SHADOW_SIGMA_PER_BLUR,
	SvgExportError,
	toSVG,
	toSVGDetailed,
	type RasterizeRequest,
	type SvgExportErrorCode,
	type SvgExportResult,
	type SvgExportWarning,
	type SvgExportWarningReason,
	type SvgFontFace,
	type ToSvgOptions
} from './to-svg.js';
export { documentFontFaces, type DocumentFontFacesOptions } from './font-faces.js';
export { sniffImage, type ImageInfo } from './image-info.js';
export {
	createOpenTypeMeasurer,
	matchFontWeight,
	type FontFileInput,
	type OpenTypeMeasurer,
	type OpenTypeMeasurerOptions
} from './measurer.js';

// SVG import (CF-206). The implementation lives in @canvasforge/core because the editor needs it and
// may not depend on the exporters (plan §2.1); it is re-exported here under the plan's name.
export {
	SvgSanitizeError,
	classifySvg,
	explainSvgClassification,
	importSvg as importSVG,
	listSvgColors,
	recolorSvg,
	sanitizeSvg,
	sanitizeSvgDetailed,
	svgIntrinsicSize,
	type SvgClassification,
	type SvgColorUse,
	type SvgErrorCode,
	type SvgImport,
	type SvgImportOptions,
	type SvgImportWarning,
	type SvgLimits
} from '@canvasforge/core';
