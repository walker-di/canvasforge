// Barrel for the SVG module (CF-206): DOM-free XML reader, allow-list sanitiser, vector/texture
// classification, viewport maths, paint colours and recolour, and importSvg.
export {
	SVG_LAYERED_LIMITS,
	SVG_LIMITS,
	SvgSanitizeError,
	parseSvgXml,
	parseXml,
	serializeXml,
	type SvgErrorCode,
	type SvgLimits,
	type XmlAttribute,
	type XmlChild,
	type XmlElement,
	type XmlText
} from './xml.js';
export {
	SVG_ATTRIBUTES,
	SVG_ELEMENTS,
	SVG_NAMESPACE,
	XLINK_NAMESPACE,
	sanitizeSvg,
	sanitizeSvgDetailed,
	type SvgSanitizeReport,
	type SvgSanitizeResult
} from './sanitize.js';
export { SVG_CSS_PROPERTIES } from './css.js';
export {
	SVG_VECTOR_MAX_PATH_COMMANDS,
	classifySvg,
	countPathDataCommands,
	countSvgPathCommands,
	explainSvgClassification,
	type SvgClassification
} from './classify.js';
export {
	SVG_DEFAULT_SIZE,
	SVG_LENGTH_UNITS,
	parseSvgLength,
	readSvgViewport,
	svgIntrinsicSize,
	svgViewportTransform,
	withSvgPixelSize,
	type SvgIntrinsicSize,
	type SvgSizeSource,
	type SvgViewport
} from './viewport.js';
export {
	SVG_PAINT_PROPERTIES,
	listSvgColors,
	normalizeRecolorMap,
	normalizeSvgColor,
	normalizeSvgPaints,
	recolorSvg,
	recolorTarget,
	type SvgColorUse
} from './colors.js';
export {
	SVG_MIME,
	decodeDataUrl,
	decodeUtf8,
	encodeBase64,
	encodeUtf8,
	importSvg,
	type SvgImport,
	type SvgImportOptions,
	type SvgImportWarning
} from './import.js';
export {
	decomposeSvg,
	type DecomposedSvgResult,
	type DecomposedSvgWarning,
	type DecomposeSvgOptions
} from './decompose.js';
