// @canvasforge/renderer-3d: the 3D bridge of renderer-pixi (CF-308, plan section 2.4 and D18).
export { createModel3dBridge, loadThree } from './bridge.js';
export type { Model3dBridgeApi, Model3dBridgeOptions, Model3dBridgeStats, Model3dCanvasSizing, Model3dInfo, Model3dProbe, ThreeModule } from './bridge.js';
export {
	DEFAULT_MODEL3D_LIMITS,
	MAX_MODEL3D_BYTES,
	MAX_MODEL3D_TEXTURE_SIDE,
	MAX_MODEL3D_TRIANGLES,
	MODEL3D_ACCEPT,
	MODEL3D_EXTENSIONS,
	MODEL3D_MIME_TYPES,
	Model3dError,
	WARN_MODEL3D_TRIANGLES,
	checkGltfJson,
	detectModel3dFormat,
	readGltfJson
} from './format.js';
export type { Model3dErrorCode, Model3dFormat, Model3dLimits, Model3dWarning } from './format.js';
export { MOCKUP_SCREEN_COLOR, PRIMITIVE_COLORS, buildPrimitive } from './primitives.js';
export type { PrimitiveModel } from './primitives.js';
