// Public API of @canvasforge/webmcp: W3C WebMCP toolset and ModelContext registration for CanvasForge.
export {
	WEBMCP_CATEGORIES,
	type WebMcpCategory,
	type WebMcpConfirmRequest,
	type WebMcpErrorResult,
	type WebMcpJsonSchema,
	type WebMcpModelContext,
	type WebMcpRegisterToolOptions,
	type WebMcpRegistration,
	type WebMcpRegistrationOptions,
	type WebMcpSuccessResult,
	type WebMcpToolAnnotations,
	type WebMcpToolClient,
	type WebMcpToolDefinition,
	type WebMcpToolResult,
	type WebMcpToolsetOptions
} from './types.js';
export { isWebMcpSupported, resolveModelContext } from './context.js';
export {
	WebMcpInputError,
	asRecord,
	fail,
	formatError,
	ok,
	optBoolean,
	optEnum,
	optInt,
	optNullableBoolean,
	optNullableEnum,
	optNullableInt,
	optNullableString,
	optNumber,
	optString,
	optStringArray,
	reqEnum,
	reqInt,
	reqNumber,
	reqString,
	runTool,
	type NumberValidationOptions,
	type StringArrayValidationOptions,
	type StringValidationOptions
} from './validate.js';
export { createWebMcpToolset, registerWebMcpTools } from './register.js';
