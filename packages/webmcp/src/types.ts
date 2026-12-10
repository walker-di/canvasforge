/**
 * Tool category names exposed by {@link createWebMcpToolset} and {@link registerWebMcpTools}.
 */
export const WEBMCP_CATEGORIES = [
	'inspect',
	'navigate',
	'scenes',
	'elements',
	'timeline',
	'templates',
	'storyboard',
	'export',
	'ai'
] as const;

/** A CanvasForge WebMCP tool category. */
export type WebMcpCategory = (typeof WEBMCP_CATEGORIES)[number];

/**
 * Behavioral hints attached to a WebMCP tool definition (aligned with MCP / W3C WebMCP annotations).
 */
export interface WebMcpToolAnnotations {
	/** Tool does not modify document or editor state. */
	readonly readOnlyHint?: boolean | undefined;
	/** Tool performs an irreversible or broad destructive change (may trigger host confirmation). */
	readonly destructiveHint?: boolean | undefined;
	/** Calling the tool repeatedly with the same input has no additional effect. */
	readonly idempotentHint?: boolean | undefined;
	/** Tool interacts with external resources beyond the local document. */
	readonly openWorldHint?: boolean | undefined;
}

/**
 * Optional client handle passed by the browser WebMCP host into `execute(input, client)`.
 */
export interface WebMcpToolClient {
	/**
	 * Ask the host UI to run a user-interaction callback (such as a confirmation dialog)
	 * while the agent waits for the user's response.
	 */
	requestUserInteraction?: (<T>(cb: () => Promise<T> | T) => Promise<T>) | undefined;
}

/** JSON Schema object describing a tool's input parameters. */
export type WebMcpJsonSchema = Readonly<Record<string, unknown>>;

/** Structured success payload returned by CanvasForge WebMCP tools. */
export type WebMcpSuccessResult<T extends Record<string, unknown> = Record<string, unknown>> = {
	readonly ok: true;
} & T;

/** Structured error payload returned by CanvasForge WebMCP tools. */
export interface WebMcpErrorResult {
	readonly ok: false;
	readonly code: string;
	readonly message: string;
	readonly details?: unknown;
}

/** Union of structured success and error results returned by CanvasForge WebMCP tools. */
export type WebMcpToolResult<T extends Record<string, unknown> = Record<string, unknown>> = WebMcpSuccessResult<T> | WebMcpErrorResult;

/**
 * Tool descriptor registered with a W3C WebMCP `ModelContext`.
 */
export interface WebMcpToolDefinition {
	readonly name: string;
	readonly title?: string | undefined;
	readonly description: string;
	readonly inputSchema: WebMcpJsonSchema;
	readonly annotations?: WebMcpToolAnnotations | undefined;
	execute(input: unknown, client?: WebMcpToolClient): Promise<unknown> | unknown;
}

/** Options accepted by {@link WebMcpModelContext.registerTool}. */
export interface WebMcpRegisterToolOptions {
	readonly signal?: AbortSignal | undefined;
}

/**
 * Minimal W3C WebMCP `ModelContext` surface (`document.modelContext` or `navigator.modelContext`).
 */
export interface WebMcpModelContext {
	registerTool(tool: WebMcpToolDefinition, options?: WebMcpRegisterToolOptions): Promise<void> | void;
	/** Optional legacy unregister hook called by {@link WebMcpRegistration.dispose} when present. */
	unregisterTool?: ((name: string) => Promise<void> | void) | undefined;
}

/**
 * Context passed to {@link WebMcpToolsetOptions.confirm} before executing a destructive tool.
 */
export interface WebMcpConfirmRequest {
	readonly toolName: string;
	readonly rawName: string;
	readonly category: WebMcpCategory | 'custom';
	readonly description: string;
	readonly input: unknown;
}

/**
 * Options for building a CanvasForge WebMCP toolset with {@link createWebMcpToolset}.
 */
export interface WebMcpToolsetOptions {
	/** Prefix prepended to built-in tool names. Default `'canvasforge_'`. */
	readonly prefix?: string | undefined;
	/** Restrict built-in tools to these categories. */
	readonly categories?: readonly WebMcpCategory[] | undefined;
	/** When `true`, keep only tools marked `annotations.readOnlyHint === true`. */
	readonly readOnly?: boolean | undefined;
	/** Allow-list of tool names (either raw names like `'get_node'` or prefixed names). */
	readonly include?: readonly string[] | undefined;
	/** Deny-list of tool names (either raw names or prefixed names). */
	readonly exclude?: readonly string[] | undefined;
	/** Additional host-provided tools appended to the toolset. */
	readonly extraTools?: readonly WebMcpToolDefinition[] | undefined;
	/** Maximum width or height (px) for `export_snapshot` outputs. Default `1280`. */
	readonly maxSnapshotSide?: number | undefined;
	/**
	 * Optional confirmation callback invoked before executing destructive tools
	 * (`annotations.destructiveHint === true`). Returning `false` cancels execution.
	 */
	readonly confirm?: ((req: WebMcpConfirmRequest) => Promise<boolean> | boolean) | undefined;
}

/**
 * Options for registering CanvasForge tools onto a WebMCP context with {@link registerWebMcpTools}.
 */
export interface WebMcpRegistrationOptions extends WebMcpToolsetOptions {
	/**
	 * Explicit `ModelContext` to register against. Pass `null` to skip global discovery;
	 * omit or pass `undefined` to resolve `document.modelContext` then `navigator.modelContext`.
	 */
	readonly modelContext?: WebMcpModelContext | null | undefined;
	/** External signal whose abort triggers {@link WebMcpRegistration.dispose}. */
	readonly signal?: AbortSignal | undefined;
	/** Non-abort registration error callback (for example duplicate registration by host). */
	readonly onError?: ((error: unknown, toolName: string) => void) | undefined;
}

/**
 * Handle returned by {@link registerWebMcpTools} to inspect registration and clean up.
 */
export interface WebMcpRegistration {
	readonly supported: boolean;
	readonly tools: readonly WebMcpToolDefinition[];
	readonly toolNames: readonly string[];
	readonly modelContext: WebMcpModelContext | null;
	readonly disposed: boolean;
	/** Idempotently abort tool registration and invoke `unregisterTool` if supported. */
	dispose(): void;
}
