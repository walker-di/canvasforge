import type { WebMcpModelContext } from './types.js';

function isModelContext(value: unknown): value is WebMcpModelContext {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { registerTool?: unknown }).registerTool === 'function'
	);
}

/**
 * Resolve the active W3C WebMCP {@link WebMcpModelContext}.
 *
 * When `explicit` is provided (`null` or an object), global discovery is skipped.
 * Otherwise checks `document.modelContext` first, then `navigator.modelContext`,
 * safely returning `null` in SSR / non-browser environments.
 */
export function resolveModelContext(explicit?: WebMcpModelContext | null): WebMcpModelContext | null {
	if (explicit !== undefined) {
		return isModelContext(explicit) ? explicit : null;
	}
	const g = globalThis as {
		document?: { modelContext?: unknown };
		navigator?: { modelContext?: unknown };
	};
	const docContext = g.document?.modelContext;
	if (isModelContext(docContext)) return docContext;
	const navContext = g.navigator?.modelContext;
	if (isModelContext(navContext)) return navContext;
	return null;
}

/**
 * Return `true` when a usable WebMCP {@link WebMcpModelContext} (exposing `registerTool`) is available.
 */
export function isWebMcpSupported(explicit?: WebMcpModelContext | null): boolean {
	return resolveModelContext(explicit) !== null;
}
