// Public API of @canvasforge/renderer-pixi (plan section 2.3, CF-105 / CF-106 / CF-205 / CF-301 / CF-303 / CF-308).
export {
	DEFAULT_MAX_TEXTURE_SIZE,
	createRenderer,
	GPU_DEVICE_ERROR_ID,
	type ExtractOptions,
	type PixelData,
	type RenderOptions,
	type Renderer,
	type RendererOptions,
	type RendererStats
} from './renderer.js';
export {
	MAX_RASTER_SIDE,
	createNodeRasterizer,
	rasterizeLayer,
	type NodeRasterizer,
	type NodeRasterizerOptions,
	type RasterBox,
	type RasterizeLayerOptions,
	type StandaloneRasterizeLayerOptions
} from './rasterize-node.js';
export { createBrowserFontLoader, fontRequestKey, type AssetLoader, type FontLoader, type FontRequest } from './fonts.js';
export { CANVAS_MEASURER_CACHE_LIMIT, createCanvasMeasurer, cssFontString, sanitizeFontFamily } from './measure.js';
export {
	SVG_MAX_RASTER_SIDE,
	SVG_VECTOR_MAX_PATH_COMMANDS,
	SvgSanitizeError,
	classifySvg,
	countSvgPathCommands,
	readSvgViewport,
	recolorSvg,
	sanitizeSvg,
	svgViewportTransform,
	withSvgPixelSize,
	type SvgViewport
} from './svg.js';
export {
	DEFAULT_POLYGON_POINTS,
	DEFAULT_STAR_INNER_RATIO,
	DEFAULT_STAR_POINTS,
	cameraTransform,
	clampCornerRadius,
	linearGradientLine,
	placeImage,
	shapeVertices,
	type ImagePlacement
} from './geometry.js';
export { parseHexColor, type ParsedColor } from './color.js';
export { planPatches, type PatchPlan } from './patches.js';
export {
	DEFAULT_PREVIEW_MAX_TEXTURE_SIDE,
	DEFAULT_TEXTURE_BYTE_BUDGET,
	type AssetCacheOptions,
	type AssetError
} from './assets.js';
export type { VideoFrame, VideoFrameProvider, VideoFrameRequest } from './video.js';
export { MODEL3D_DRAW_STEP, MODEL3D_MAX_DRAW_SIDE, model3dDrawSize, type Model3dBridge, type Model3dDrawSize, type Model3dPrepareContext } from './model3d.js';
export { CHROMA_KEY_GLSL, CHROMA_KEY_WGSL, ChromaKeyFilter, type ChromaKeyFilterOptions } from './chroma-key.js';
export { TRANSITION_3D_GLSL, TRANSITION_3D_VERTEX_GLSL, TRANSITION_3D_WGSL, TransitionMesh3d } from './transition-mesh.js';
export { TRANSITION_GLSL, TRANSITION_VERTEX_GLSL, TRANSITION_WGSL, TransitionQuad } from './transition-quad.js';
