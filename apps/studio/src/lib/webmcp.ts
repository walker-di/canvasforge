import type { Editor } from '@canvasforge/editor';
import { STUDIO_VIEWS, type StudioView } from '@canvasforge/svelte';
import type * as webmcpTypes from '@canvasforge/webmcp';
import type { WebMcpModelContext, WebMcpRegistration } from '@canvasforge/webmcp';

/** Namespace type of the dynamically imported `@canvasforge/webmcp` module. */
export type WebMcpModule = typeof webmcpTypes;

/** W3C WebMCP `ModelContext` surface exposed on `document.modelContext` or `navigator.modelContext`. */
export type BrowserModelContext = WebMcpModelContext;

/** Options for connecting CanvasForge Studio's editor and view state to WebMCP. */
export interface StudioWebMcpOptions {
	readonly getView: () => StudioView;
	readonly setView: (view: StudioView) => void;
	readonly modelContext?: BrowserModelContext | null | undefined;
	readonly onError?: ((error: unknown, toolName?: string) => void) | undefined;
	readonly importWebMcp?: (() => Promise<WebMcpModule>) | undefined;
}

function isModelContext(value: unknown): value is BrowserModelContext {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { registerTool?: unknown }).registerTool === 'function'
	);
}

function resolveBrowserModelContext(explicit?: BrowserModelContext | null): BrowserModelContext | null {
	if (explicit !== undefined) {
		return isModelContext(explicit) ? explicit : null;
	}
	if (typeof document !== 'undefined') {
		const docContext = (document as { modelContext?: unknown }).modelContext;
		if (isModelContext(docContext)) return docContext;
	}
	if (typeof navigator !== 'undefined') {
		const navContext = (navigator as { modelContext?: unknown }).modelContext;
		if (isModelContext(navContext)) return navContext;
	}
	return null;
}

/**
 * Connect a Studio {@link Editor} and view switcher to a browser WebMCP `ModelContext`.
 *
 * Checks synchronously for a `ModelContext` before loading `@canvasforge/webmcp`, so
 * browsers without WebMCP pay zero bundle or registration cost (D17). Returns an
 * idempotent cleanup function that aborts and unregisters all tools even if called
 * before the dynamic import settles.
 */
export function connectStudioWebMcp(editor: Editor, options: StudioWebMcpOptions): () => void {
	const modelContext = resolveBrowserModelContext(options.modelContext);
	if (modelContext === null) {
		return () => {};
	}

	const controller = new AbortController();
	let disposed = false;
	let registration: WebMcpRegistration | null = null;

	const dispose = (): void => {
		if (disposed) return;
		disposed = true;
		controller.abort();
		registration?.dispose();
		registration = null;
	};

	const load = options.importWebMcp ?? (() => import('@canvasforge/webmcp'));

	void load()
		.then((webmcp) => {
			if (disposed) return;
			const reg = webmcp.registerWebMcpTools(editor, {
				modelContext,
				signal: controller.signal,
				onError: options.onError,
				extraTools: [
					{
						name: 'canvasforge_get_studio_view',
						title: 'Get Studio View',
						description: 'Return the active CanvasForge Studio view and the list of available views.',
						inputSchema: {
							type: 'object',
							properties: {},
							additionalProperties: false
						},
						annotations: { readOnlyHint: true, idempotentHint: true },
						execute(rawInput: unknown) {
							return webmcp.runTool(() => {
								if (disposed) {
									return webmcp.fail('disposed', 'CanvasForge Studio WebMCP registration has been disposed');
								}
								webmcp.asRecord(rawInput === undefined ? {} : rawInput);
								return webmcp.ok({
									view: options.getView(),
									views: STUDIO_VIEWS
								});
							});
						}
					},
					{
						name: 'canvasforge_set_studio_view',
						title: 'Set Studio View',
						description: 'Switch the active CanvasForge Studio view (design, board, ekonte, or animatic).',
						inputSchema: {
							type: 'object',
							properties: {
								view: {
									type: 'string',
									enum: [...STUDIO_VIEWS],
									description: 'Target Studio view.'
								}
							},
							required: ['view'],
							additionalProperties: false
						},
						annotations: { idempotentHint: true },
						execute(rawInput: unknown) {
							return webmcp.runTool(() => {
								if (disposed) {
									return webmcp.fail('disposed', 'CanvasForge Studio WebMCP registration has been disposed');
								}
								const obj = webmcp.asRecord(rawInput === undefined ? {} : rawInput);
								const view = webmcp.reqEnum(obj, 'view', STUDIO_VIEWS);
								options.setView(view);
								return webmcp.ok({ view });
							});
						}
					}
				]
			});
			// Guard against dispose() called synchronously during registration.
			if (disposed) {
				reg.dispose();
				return;
			}
			registration = reg;
		})
		.catch((error: unknown) => {
			if (disposed) return;
			options.onError?.(error);
		});

	return dispose;
}
