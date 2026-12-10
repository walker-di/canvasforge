import type { CFDocument } from '@canvasforge/core';
import { createEditor, createMemoryAssetLoader, type Editor } from '@canvasforge/editor';
import { STUDIO_VIEWS, type StudioView } from '@canvasforge/svelte';
import type { WebMcpToolDefinition } from '@canvasforge/webmcp';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from '../routes/+page.svelte';
import { STUDIO_DB_NAME } from './persistence.js';
import { connectStudioWebMcp, type BrowserModelContext, type WebMcpModule } from './webmcp.js';

const editors: Editor[] = [];
const mounts: HTMLElement[] = [];
const cleanups: (() => void)[] = [];
let pageComponent: ReturnType<typeof mount> | undefined;

function deleteDatabase(): Promise<void> {
	return new Promise((resolve) => {
		const request = indexedDB.deleteDatabase(STUDIO_DB_NAME);
		request.onsuccess = request.onerror = request.onblocked = () => resolve();
	});
}

function makeMount(): HTMLElement {
	const el = document.createElement('div');
	el.style.width = '320px';
	el.style.height = '180px';
	document.body.appendChild(el);
	mounts.push(el);
	return el;
}

function starterDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'studio_webmcp_doc',
		title: 'Studio WebMCP',
		width: 640,
		height: 360,
		fps: 30,
		background: '#111827',
		fonts: [],
		assets: {},
		variables: {},
		scenes: [
			{
				id: 's1',
				name: 'Scene 1',
				durationMs: 2000,
				layers: [
					{
						id: 'l1',
						name: 'Content',
						visible: true,
						locked: false,
						opacity: 1,
						children: []
					}
				]
			}
		],
		audioTracks: []
	};
}

async function makeEditor(): Promise<Editor> {
	const editor = await createEditor({
		document: starterDoc(),
		mount: makeMount(),
		assets: createMemoryAssetLoader({}),
		fonts: { ensure: async () => {} },
		resolution: 1
	});
	editors.push(editor);
	return editor;
}

function createMockModelContext(): {
	modelContext: BrowserModelContext;
	registry: Map<string, WebMcpToolDefinition>;
	signals: Map<string, AbortSignal>;
} {
	const registry = new Map<string, WebMcpToolDefinition>();
	const signals = new Map<string, AbortSignal>();
	const modelContext: BrowserModelContext = {
		registerTool(tool, opts) {
			registry.set(tool.name, tool);
			if (opts?.signal) {
				signals.set(tool.name, opts.signal);
				opts.signal.addEventListener('abort', () => {
					registry.delete(tool.name);
				});
			}
		}
	};
	return { modelContext, registry, signals };
}

afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	if (pageComponent) {
		unmount(pageComponent);
		pageComponent = undefined;
	}
	for (const editor of editors.splice(0)) editor.destroy();
	for (const mountEl of mounts.splice(0)) mountEl.remove();
	delete (document as { modelContext?: unknown }).modelContext;
	delete (navigator as { modelContext?: unknown }).modelContext;
	if (location.hash) {
		history.replaceState(history.state, '', location.pathname + location.search);
	}
	await deleteDatabase();
});

describe('Studio WebMCP integration', () => {
	it('is a synchronous no-op without importing @canvasforge/webmcp when no modelContext exists', async () => {
		const editor = await makeEditor();
		const importWebMcp = vi.fn(() => import('@canvasforge/webmcp'));

		let view: StudioView = 'design';
		const dispose = connectStudioWebMcp(editor, {
			getView: () => view,
			setView: (next) => {
				view = next;
			},
			importWebMcp
		});

		expect(typeof dispose).toBe('function');
		expect(importWebMcp).not.toHaveBeenCalled();

		// Cleanup is idempotent.
		dispose();
		dispose();
		await Promise.resolve();
		expect(importWebMcp).not.toHaveBeenCalled();
	});

	it('registers all CanvasForge and Studio view tools on document.modelContext and cleans up on dispose', async () => {
		const editor = await makeEditor();
		const { modelContext, registry, signals } = createMockModelContext();
		Object.defineProperty(document, 'modelContext', {
			value: modelContext,
			configurable: true
		});

		let currentView: StudioView = 'design';
		const setView = vi.fn((next: StudioView) => {
			currentView = next;
		});

		const dispose = connectStudioWebMcp(editor, {
			getView: () => currentView,
			setView
		});
		cleanups.push(dispose);

		await vi.waitFor(() => {
			expect(registry.size).toBe(55);
		});

		expect(registry.has('canvasforge_get_studio_view')).toBe(true);
		expect(registry.has('canvasforge_set_studio_view')).toBe(true);
		expect(registry.has('canvasforge_insert_element')).toBe(true);
		expect(registry.has('canvasforge_get_document_summary')).toBe(true);

		for (const toolName of registry.keys()) {
			const signal = signals.get(toolName);
			expect(signal).toBeInstanceOf(AbortSignal);
			expect(signal!.aborted).toBe(false);
		}

		// Invoke canvasforge_insert_element and canvasforge_get_document_summary
		const insertRes = (await registry.get('canvasforge_insert_element')!.execute({
			kind: 'rect',
			name: 'HeroRect',
			fill: '#38bdf8'
		})) as Record<string, unknown>;
		expect(insertRes).toMatchObject({ ok: true, kind: 'rect' });

		const summaryRes = (await registry.get('canvasforge_get_document_summary')!.execute({})) as Record<string, unknown>;
		expect(summaryRes).toMatchObject({
			ok: true,
			id: 'studio_webmcp_doc',
			nodeCounts: { total: 1 }
		});

		// Invoke canvasforge_get_studio_view and canvasforge_set_studio_view
		const initialViewRes = (await registry.get('canvasforge_get_studio_view')!.execute({})) as Record<string, unknown>;
		expect(initialViewRes).toEqual({
			ok: true,
			view: 'design',
			views: STUDIO_VIEWS
		});

		const setViewRes = (await registry.get('canvasforge_set_studio_view')!.execute({
			view: 'board'
		})) as Record<string, unknown>;
		expect(setViewRes).toEqual({ ok: true, view: 'board' });
		expect(setView).toHaveBeenCalledWith('board');
		expect(currentView).toBe('board');

		const updatedViewRes = (await registry.get('canvasforge_get_studio_view')!.execute({})) as Record<string, unknown>;
		expect(updatedViewRes).toEqual({
			ok: true,
			view: 'board',
			views: STUDIO_VIEWS
		});

		const invalidViewRes = (await registry.get('canvasforge_set_studio_view')!.execute({
			view: 'timeline'
		})) as Record<string, unknown>;
		expect(invalidViewRes).toMatchObject({ ok: false, code: 'invalid_input' });

		// dispose() aborts AbortSignal and unregisters every tool
		const observedSignals = [...signals.values()];
		dispose();
		expect(registry.size).toBe(0);
		expect(observedSignals.every((signal) => signal.aborted)).toBe(true);
		dispose();
		expect(registry.size).toBe(0);
	});

	it('never registers dangling tools when dispose() is called before the lazy import settles', async () => {
		const editor = await makeEditor();
		const { modelContext, registry } = createMockModelContext();
		const registerSpy = vi.spyOn(modelContext, 'registerTool');

		let resolveImport!: (mod: WebMcpModule) => void;
		const deferred = new Promise<WebMcpModule>((resolve) => {
			resolveImport = resolve;
		});

		const dispose = connectStudioWebMcp(editor, {
			modelContext,
			getView: () => 'design',
			setView: () => {},
			importWebMcp: () => deferred
		});

		// Dispose before the dynamic import resolves.
		dispose();
		const mod = await import('@canvasforge/webmcp');
		resolveImport(mod);
		await deferred;
		// Allow microtask continuation in connectStudioWebMcp to run.
		await Promise.resolve();
		await Promise.resolve();

		expect(registerSpy).not.toHaveBeenCalled();
		expect(registry.size).toBe(0);
	});

	it('wires connectStudioWebMcp in +page.svelte and syncs view and URL hash without loops', async () => {
		await deleteDatabase();
		const { modelContext, registry } = createMockModelContext();
		Object.defineProperty(document, 'modelContext', {
			value: modelContext,
			configurable: true
		});

		const host = makeMount();
		pageComponent = mount(Page, { target: host });
		flushSync();

		await vi.waitFor(
			() => {
				expect(registry.has('canvasforge_set_studio_view')).toBe(true);
				expect(host.querySelector('[data-cf-view="design"]')).not.toBeNull();
			},
			{ timeout: 10_000 }
		);

		const res = (await registry.get('canvasforge_set_studio_view')!.execute({ view: 'ekonte' })) as Record<
			string,
			unknown
		>;
		expect(res).toEqual({ ok: true, view: 'ekonte' });
		expect(location.hash).toBe('#ekonte');

		await vi.waitFor(() => {
			expect(host.querySelector<HTMLButtonElement>('[data-cf-view="ekonte"]')?.getAttribute('aria-selected')).toBe('true');
		});

		const backToDesign = (await registry.get('canvasforge_set_studio_view')!.execute({
			view: 'design'
		})) as Record<string, unknown>;
		expect(backToDesign).toEqual({ ok: true, view: 'design' });
		expect(location.hash).toBe('');

		unmount(pageComponent);
		pageComponent = undefined;
		expect(registry.size).toBe(0);
	});
});
