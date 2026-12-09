import { formatTimecode, type CFDocument, type Editor } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { Studio, en, ja, locales, ptBR, resolveMessages, formatMessage } from '../src/index.js';
import Harness from './Harness.svelte';
import StateHarness from './StateHarness.svelte';
import { manualScheduler, noAssets, noFonts, twoScenes } from './fixtures.js';

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;
let consoleErrors: unknown[][];
let pageErrors: unknown[];
const onError = (event: ErrorEvent): void => {
	pageErrors.push(event.error ?? event.message);
};
const onRejection = (event: PromiseRejectionEvent): void => {
	pageErrors.push(event.reason);
};

beforeEach(() => {
	consoleErrors = [];
	pageErrors = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
		consoleErrors.push(args);
	});
	window.addEventListener('error', onError);
	window.addEventListener('unhandledrejection', onRejection);
	host = document.createElement('div');
	host.style.height = '600px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
	window.removeEventListener('error', onError);
	window.removeEventListener('unhandledrejection', onRejection);
	vi.restoreAllMocks();
});

/** Mount `<Studio>` on the two-scene fixture and wait for its editor. */
async function renderStudio(extra: { onchange?: (doc: CFDocument) => void; pageShortcuts?: boolean } = {}) {
	const scheduler = manualScheduler();
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document: twoScenes(),
			assets: noAssets,
			fonts: noFonts,
			options: { resolution: 1, scheduler },
			onready: (editor: Editor) => {
				box.editor = editor;
			},
			...extra
		}
	});
	await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
	flushSync();
	await box.editor!.whenIdle();
	return { editor: box.editor as Editor, scheduler };
}

function sceneButtons(): HTMLButtonElement[] {
	return [...host.querySelectorAll<HTMLButtonElement>('.cf-strip__scene')];
}

function currentIndex(): number {
	return sceneButtons().findIndex((button) => button.getAttribute('aria-current') === 'true');
}

describe('<Studio>', () => {
	it('renders the stage, strip and playback bar, and edits through the strip', async () => {
		const changes: CFDocument[] = [];
		const { editor } = await renderStudio({ onchange: (doc) => changes.push(doc) });

		// A heading of level 2 by default and no page landmarks, so it fits a host layout.
		expect(host.querySelector('h2')?.textContent).toBe('Two scenes');
		expect(host.querySelectorAll('h1, header, main, footer, [role="banner"], [role="main"], [role="contentinfo"]')).toHaveLength(0);
		expect(editor.canvas.isConnected).toBe(true);
		const stage = page.getByRole('group', { name: 'Canvas preview: Red' });
		await expect.element(stage).toBeVisible();
		expect(sceneButtons()).toHaveLength(2);
		expect(currentIndex()).toBe(0);
		expect(sceneButtons()[1]?.getAttribute('aria-label')).toBe('Scene 2: Blue, 00:01.0, Crossfade');
		expect(sceneButtons()[0]?.getAttribute('aria-label')).toBe('Scene 1: Red, 00:01.0, Cut');

		// Select the next scene in the strip.
		await userEvent.click(page.getByRole('button', { name: /^Scene 2: Blue/ }));
		expect(currentIndex()).toBe(1);
		expect(editor.getState().activeSceneId).toBe('blue');
		await expect.element(page.getByRole('group', { name: 'Canvas preview: Blue' })).toBeVisible();

		// Add a scene after the active one; Undo restores the two scenes.
		const undo = page.getByRole('button', { name: 'Undo', exact: true });
		await expect.element(undo).toBeDisabled();
		await userEvent.click(page.getByRole('button', { name: 'Add scene' }));
		expect(sceneButtons()).toHaveLength(3);
		expect(currentIndex()).toBe(2);
		expect(changes).toHaveLength(1);
		expect(changes[0]?.scenes).toHaveLength(3);
		await expect.element(undo).toBeEnabled();
		await userEvent.click(undo);
		expect(sceneButtons()).toHaveLength(2);
		expect(editor.getState().activeSceneId).toBe('blue');
		expect(changes).toHaveLength(2);
		await expect.element(page.getByRole('button', { name: 'Redo', exact: true })).toBeEnabled();

		// Delete is disabled on the last scene only; Move left/right follow the active index.
		await expect.element(page.getByRole('button', { name: 'Move scene right' })).toBeDisabled();
		await userEvent.click(page.getByRole('button', { name: 'Move scene left' }));
		expect(editor.getState().document.scenes.map((s) => s.id)).toEqual(['blue', 'red']);
		expect(currentIndex()).toBe(0);
		await userEvent.click(page.getByRole('button', { name: 'Delete', exact: true }));
		expect(sceneButtons()).toHaveLength(1);
		await expect.element(page.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();
		// The used button disabled itself: focus went to the active scene, not to the body.
		await vi.waitFor(() => expect(document.activeElement).toBe(sceneButtons()[0]));

		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('toggles playback from the button and the Space shortcut, and seeks with the slider', async () => {
		const { editor, scheduler } = await renderStudio();

		await userEvent.click(page.getByRole('button', { name: 'Play' }));
		expect(editor.getState().playing).toBe(true);
		await expect.element(page.getByRole('button', { name: 'Pause' })).toBeVisible();
		scheduler.frame(0);
		scheduler.frame(1500);
		flushSync();
		expect(editor.getState()).toMatchObject({ activeSceneId: 'blue', timeMs: 1500 });
		expect(currentIndex()).toBe(1);
		await userEvent.click(page.getByRole('button', { name: 'Pause' }));
		expect(editor.getState().playing).toBe(false);

		// Space on the page (focus on the body) toggles; on a button it only activates the button.
		(document.activeElement as HTMLElement | null)?.blur();
		await userEvent.keyboard(' ');
		expect(editor.getState().playing).toBe(true);
		(document.activeElement as HTMLElement | null)?.blur();
		await userEvent.keyboard(' ');
		expect(editor.getState().playing).toBe(false);

		const slider = host.querySelector<HTMLInputElement>('input[type="range"][aria-label="Playhead"]');
		expect(slider?.getAttribute('aria-label')).toBe('Playhead');
		expect(Number(slider?.max)).toBe(2000);
		expect(Number(slider?.step)).toBeCloseTo(1000 / 30);
		slider!.value = '500';
		slider!.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		expect(editor.getState()).toMatchObject({ activeSceneId: 'red' });
		expect(editor.getState().timeMs).toBeCloseTo(500, 0);
		expect(slider?.getAttribute('aria-valuetext')).toBe(`${formatTimecode(editor.getState().timeMs, 'clock', 30)} of 00:02.0`);

		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('handles undo/redo and scene shortcuts, but not inside text fields', async () => {
		const { editor } = await renderStudio();
		// Body keys belong to the Studio the user last interacted with.
		await userEvent.click(page.getByRole('group', { name: 'Canvas preview: Red' }));
		(document.activeElement as HTMLElement | null)?.blur();

		await userEvent.keyboard('{PageDown}');
		expect(editor.getState().activeSceneId).toBe('blue');
		await userEvent.keyboard('{PageUp}');
		expect(editor.getState().activeSceneId).toBe('red');

		editor.commands.addScene();
		expect(editor.getState().document.scenes).toHaveLength(3);
		await userEvent.keyboard('{Control>}z{/Control}');
		expect(editor.getState().document.scenes).toHaveLength(2);
		await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
		expect(editor.getState().document.scenes).toHaveLength(3);
		await userEvent.keyboard('{Control>}z{/Control}');
		await userEvent.keyboard('{Control>}y{/Control}');
		expect(editor.getState().document.scenes).toHaveLength(3);

		const field = document.createElement('input');
		host.querySelector('.cf-studio__header')?.appendChild(field);
		field.focus();
		await userEvent.keyboard('{Control>}z{/Control} {PageDown}');
		expect(editor.getState().document.scenes).toHaveLength(3);
		expect(editor.getState().playing).toBe(false);
		field.remove();

		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('leaves body keys to the page until the Studio is used, and after a click elsewhere', async () => {
		const { editor } = await renderStudio();
		const outside = document.createElement('p');
		outside.textContent = 'Page text';
		document.body.appendChild(outside);
		try {
			const keys: { key: string; prevented: boolean }[] = [];
			const record = (event: KeyboardEvent): void => {
				keys.push({ key: event.key, prevented: event.defaultPrevented });
			};
			// Not engaged yet: Space and Page Down reach the page untouched.
			await userEvent.keyboard(' ');
			await userEvent.keyboard('{PageDown}');
			expect(editor.getState()).toMatchObject({ playing: false, activeSceneId: 'red' });
			// Engaged by a click inside the Studio.
			await userEvent.click(page.getByRole('group', { name: 'Canvas preview: Red' }));
			await userEvent.keyboard('{PageDown}');
			expect(editor.getState().activeSceneId).toBe('blue');
			// A click on page text hands the keys back.
			await userEvent.click(page.getByText('Page text'));
			window.addEventListener('keydown', record);
			await userEvent.keyboard('{PageUp}');
			window.removeEventListener('keydown', record);
			expect(editor.getState().activeSceneId).toBe('blue');
			expect(keys).toEqual([{ key: 'PageUp', prevented: false }]);
		} finally {
			outside.remove();
		}
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('with two Studios only the last-used one reacts to body keys; pageShortcuts engages before any use', async () => {
		const first = await renderStudio({ pageShortcuts: true });
		const secondHost = document.createElement('div');
		secondHost.style.height = '600px';
		document.body.appendChild(secondHost);
		const box: { editor: Editor | undefined } = { editor: undefined };
		const second = mount(Harness, {
			target: secondHost,
			props: { document: twoScenes(), assets: noAssets, fonts: noFonts, options: { resolution: 1, scheduler: manualScheduler() }, onready: (e: Editor) => (box.editor = e) }
		});
		try {
			await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
			(document.activeElement as HTMLElement | null)?.blur();
			await userEvent.keyboard('{PageDown}');
			expect(first.editor.getState().activeSceneId).toBe('blue');
			expect(box.editor!.getState().activeSceneId).toBe('red');
			// Using the second Studio moves the keys to it.
			await userEvent.click(secondHost.querySelector<HTMLElement>('.cf-stage') ?? secondHost);
			(document.activeElement as HTMLElement | null)?.blur();
			await userEvent.keyboard('{PageDown}');
			expect(box.editor!.getState().activeSceneId).toBe('blue');
			await userEvent.keyboard('{PageUp}');
			expect(first.editor.getState().activeSceneId).toBe('blue');
			expect(box.editor!.getState().activeSceneId).toBe('red');
		} finally {
			unmount(second);
			secondHost.remove();
		}
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('leaves undo/redo shortcuts to the page when there is nothing to undo, e.g. with external history', async () => {
		const scheduler = manualScheduler();
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(Harness, {
			target: host,
			props: {
				document: twoScenes(),
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler, history: 'external' },
				pageShortcuts: true,
				onready: (e: Editor) => (box.editor = e)
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		(document.activeElement as HTMLElement | null)?.blur();
		const seen: boolean[] = [];
		const record = (event: KeyboardEvent): void => {
			if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') seen.push(event.defaultPrevented);
		};
		window.addEventListener('keydown', record);
		try {
			box.editor!.commands.addScene();
			await userEvent.keyboard('{Control>}z{/Control}');
			await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
			await userEvent.keyboard('{Control>}y{/Control}');
		} finally {
			window.removeEventListener('keydown', record);
		}
		expect(seen).toEqual([false, false, false]);
		expect(box.editor!.getState().document.scenes).toHaveLength(3);
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('accepts a deep $state document, keeps history across onchange round trips and reports refused replacements', async () => {
		const warnings: unknown[][] = [];
		vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
			warnings.push(args);
		});
		const initial = twoScenes();
		const box: { editor: Editor | undefined; set: ((next: CFDocument) => void) | undefined } = { editor: undefined, set: undefined };
		const hostDocs: CFDocument[] = [];
		component = mount(StateHarness, {
			target: host,
			props: {
				initial,
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (editor: Editor, set: (next: CFDocument) => void) => {
					box.editor = editor;
					box.set = set;
				},
				onhostchange: (doc: CFDocument) => hostDocs.push(doc)
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		const editor = box.editor!;
		flushSync();
		// Freezing the proxy would have thrown (state_descriptors_fixed) and shown the load alert.
		expect(host.querySelector('[role="alert"]')).toBeNull();

		// An edit goes out through onchange and comes back as a $state proxy: not a replacement.
		await userEvent.click(page.getByRole('button', { name: 'Add scene' }));
		flushSync();
		expect(hostDocs).toHaveLength(1);
		expect(editor.getState()).toMatchObject({ canUndo: true });
		expect(editor.getState().document.scenes).toHaveLength(3);
		await expect.element(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();

		// A new document from the host replaces the editor's document (history reset).
		const next = twoScenes();
		next.title = 'Replaced';
		box.set!(next);
		flushSync();
		expect(editor.getState().document.title).toBe('Replaced');
		expect(editor.getState().canUndo).toBe(false);
		// `$state` wrapped `next` itself; the editor froze its own copy, never the host's object.
		expect(Object.isFrozen(next)).toBe(false);

		// A document the editor refuses is reported in the status line; the editor keeps its document.
		box.set!({ ...twoScenes(), scenes: [] });
		flushSync();
		expect(editor.getState().document.title).toBe('Replaced');
		expect(host.querySelector('.cf-studio__status')?.textContent).toBe('The new document could not be opened: replaceDocument: the document needs at least one scene');
		// No dev warning about comparing a $state proxy with its target.
		expect(warnings).toEqual([]);
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('moves focus through the strip with the arrow keys (roving tabindex)', async () => {
		const { editor } = await renderStudio();
		const [first, second] = sceneButtons();
		expect([first?.tabIndex, second?.tabIndex]).toEqual([0, -1]);
		first?.focus();
		await userEvent.keyboard('{ArrowRight}');
		expect(document.activeElement).toBe(second);
		expect([first?.tabIndex, second?.tabIndex]).toEqual([-1, 0]);
		expect(editor.getState().activeSceneId).toBe('red');
		await userEvent.keyboard('{Enter}');
		expect(editor.getState().activeSceneId).toBe('blue');
		await userEvent.keyboard('{Home}');
		expect(document.activeElement).toBe(first);
		expect(consoleErrors).toEqual([]);
	});

	it('destroys the editor and removes the canvas on unmount', async () => {
		const { editor } = await renderStudio();
		const canvas = editor.canvas;
		expect(canvas.isConnected).toBe(true);
		unmount(component!);
		component = undefined;
		expect(canvas.isConnected).toBe(false);
		expect(host.childElementCount).toBe(0);
		expect(() => editor.play()).toThrow('editor destroyed');
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('uses message overrides and shipped translations', async () => {
		component = mount(Studio, {
			target: host,
			props: { document: twoScenes(), assets: noAssets, fonts: noFonts, options: { resolution: 1, scheduler: manualScheduler() }, messages: ja, theme: 'dark' }
		});
		await expect.element(page.getByRole('button', { name: 'シーンを追加' })).toBeVisible();
		expect(host.querySelector('.cf-studio')?.getAttribute('data-cf-theme')).toBe('dark');
		expect(getComputedStyle(host.querySelector('.cf-studio')!).getPropertyValue('--cf-bg').trim()).toBe('#14161b');
	});
});

describe('<Studio> Export PDF (CF-403)', () => {
	async function mountWith(options: Record<string, unknown>, locale?: typeof ja, document: CFDocument = twoScenes()): Promise<Editor> {
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(Harness, {
			target: host,
			props: {
				document,
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler(), ...options },
				...(locale ? { messages: locale } : {}),
				onready: (editor: Editor) => {
					box.editor = editor;
				}
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		flushSync();
		await box.editor!.whenIdle();
		return box.editor!;
	}

	const documentRegion = (): HTMLElement | null => host.querySelector('[data-cf-status="document"]');

	/** A fake exporter module: one page per scene, `warnings` returned as given, held until `release()`. */
	function fakePdf(warnings: { sceneId: string; nodeId: string; reason: string; message: string }[] = []) {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const toPDFDetailed = vi.fn(async (document: CFDocument, options: { onProgress?: (p: { done: number; total: number; sceneId?: string }) => void }) => {
			options.onProgress?.({ done: 0, total: document.scenes.length, sceneId: document.scenes[0]?.id });
			await gate;
			options.onProgress?.({ done: document.scenes.length, total: document.scenes.length });
			return { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), pages: document.scenes.map((scene) => ({ sceneId: scene.id, atMs: 0, widthPt: 48, heightPt: 36 })), warnings };
		});
		const module = {
			toPDFDetailed,
			documentOutlineMeasurer: async () => ({ measurer: { measure: () => ({ width: 1, ascent: 1, descent: 0 }) }, families: [], skipped: [] })
		};
		return { loader: vi.fn(async () => module), toPDFDetailed, release: () => release() };
	}

	function captureDownloads(): { name: string; blob: Blob }[] {
		const downloads: { name: string; blob: Blob }[] = [];
		let lastBlob: Blob | undefined;
		vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
			lastBlob = blob as Blob;
			return 'blob:test';
		});
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
			downloads.push({ name: this.download, blob: lastBlob as Blob });
		});
		return downloads;
	}

	it('is absent without a pdf loader', async () => {
		await mountWith({});
		await expect.element(page.getByRole('button', { name: 'Export PNG' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Export PDF' }).query()).toBeNull();
	});

	it('downloads <title>.pdf from the keyboard, busy while it runs, with progress, result and failures in the status line', async () => {
		const pdf = fakePdf();
		await mountWith({ pdf: pdf.loader });
		const downloads = captureDownloads();
		const button = page.getByRole('button', { name: 'Export PDF' });
		expect(pdf.loader).not.toHaveBeenCalled();
		(button.element() as HTMLButtonElement).focus();
		await userEvent.keyboard('{Enter}');
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Exporting PDF: page 1 of 2…'));
		expect(button.element().getAttribute('aria-busy')).toBe('true');
		expect((button.element() as HTMLButtonElement).disabled).toBe(true);
		pdf.release();
		await vi.waitFor(() => expect(downloads).toHaveLength(1));
		expect(downloads[0]?.name).toBe('two-scenes.pdf');
		expect(downloads[0]?.blob.type).toBe('application/pdf');
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Exported two-scenes.pdf (2 pages)'));
		expect(button.element().getAttribute('aria-busy')).toBe('false');

		pdf.toPDFDetailed.mockRejectedValueOnce(Object.assign(new Error('svg2pdf failed'), { code: 'failed' }));
		await userEvent.click(button);
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Export failed: svg2pdf failed'));
		expect(downloads).toHaveLength(1);
	});

	it('says "1 page" for a one-scene document (en and pt-BR)', async () => {
		const pdf = fakePdf();
		pdf.release();
		const one = twoScenes();
		const single: CFDocument = { ...one, scenes: one.scenes.slice(0, 1) };
		await mountWith({ pdf: pdf.loader }, undefined, single);
		captureDownloads();
		await userEvent.click(page.getByRole('button', { name: 'Export PDF' }));
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Exported two-scenes.pdf (1 page)'));
		if (component) unmount(component);
		component = undefined;
		await mountWith({ pdf: pdf.loader }, ptBR, single);
		await userEvent.click(page.getByRole('button', { name: ptBR.exportPdf }));
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('two-scenes.pdf exportado (1 página)'));
	});

	it('lists the elements that look different in the PDF (not the rasterized ones), in Japanese', async () => {
		const pdf = fakePdf([
			{ sceneId: 'red', nodeId: 'red-fill', reason: 'blend_dropped', message: 'x' },
			{ sceneId: 'red', nodeId: 'red-fill', reason: 'mask_approximated', message: 'y' },
			{ sceneId: 'blue', nodeId: 'blue-fill', reason: 'rasterized', message: 'z' }
		]);
		pdf.release();
		await mountWith({ pdf: pdf.loader }, ja);
		captureDownloads();
		await userEvent.click(page.getByRole('button', { name: ja.exportPdf }));
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe(formatMessage(ja.exportPdfWarnings, { name: 'two-scenes.pdf', count: 1, names: ja.nodeTypes.shape })));
	});
});

describe('<Studio> Export SVG (CF-207)', () => {
	async function mountWith(options: Record<string, unknown>): Promise<Editor> {
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(Harness, {
			target: host,
			props: {
				document: twoScenes(),
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler(), ...options },
				onready: (editor: Editor) => {
					box.editor = editor;
				}
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		flushSync();
		await box.editor!.whenIdle();
		return box.editor!;
	}

	function documentRegion(): HTMLElement | null {
		return host.querySelector('[data-cf-status="document"]');
	}

	it('is absent without an svgExporter', async () => {
		await mountWith({});
		await expect.element(page.getByRole('button', { name: 'Export PNG' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Export SVG' }).query()).toBeNull();
	});

	it('downloads <title>-scene-<n>.svg from the keyboard and reports warnings and failures in the status line', async () => {
		const svgExporter = vi.fn(async (input: { sceneId: string }) => ({
			svg: `<svg xmlns="http://www.w3.org/2000/svg" data-scene="${input.sceneId}"/>`,
			warnings: input.sceneId === 'blue' ? [{ nodeId: 'blue-fill', type: 'shape', reason: 'not_expressible', message: 'x' }] : []
		}));
		const editor = await mountWith({ svgExporter });
		const downloads: { name: string; blob: Blob }[] = [];
		let lastBlob: Blob | undefined;
		vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
			lastBlob = blob as Blob;
			return 'blob:test';
		});
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
			downloads.push({ name: this.download, blob: lastBlob as Blob });
		});
		const button = page.getByRole('button', { name: 'Export SVG' });
		(button.element() as HTMLButtonElement).focus();
		await userEvent.keyboard('{Enter}');
		await vi.waitFor(() => expect(downloads).toHaveLength(1));
		expect(downloads[0]?.name).toBe('two-scenes-scene-1.svg');
		expect(downloads[0]?.blob.type).toBe('image/svg+xml');
		expect(await downloads[0]?.blob.text()).toContain('data-scene="red"');
		expect(documentRegion()?.textContent).toBe('');

		editor.selectScene('blue');
		await editor.whenIdle();
		await userEvent.click(button);
		await vi.waitFor(() => expect(downloads).toHaveLength(2));
		expect(downloads[1]?.name).toBe('two-scenes-scene-2.svg');
		await vi.waitFor(() => expect(documentRegion()?.textContent).toMatch(/^SVG exported; 1 element\(s\) could not be drawn as in the editor: /u));

		svgExporter.mockRejectedValueOnce(new Error('no measurer'));
		await userEvent.click(button);
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Export failed: no measurer'));
		expect(downloads).toHaveLength(2);
	});

	it('names the file and the warned elements from the moment of the click; malformed paths are not reported', async () => {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const svgExporter = vi.fn(async (input: { sceneId: string }) => {
			await gate;
			return {
				svg: `<svg xmlns="http://www.w3.org/2000/svg" data-scene="${input.sceneId}"/>`,
				warnings: [
					{ nodeId: 'red-fill', type: 'shape', reason: 'not_expressible', message: 'x' },
					{ nodeId: 'red-fill', type: 'shape', reason: 'asset_style_dropped', message: 'y' },
					{ nodeId: 'broken-path', type: 'path', reason: 'path_invalid', message: 'draws nothing, as in the editor' }
				]
			};
		});
		const editor = await mountWith({ svgExporter });
		const names: string[] = [];
		vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:test');
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
			names.push(this.download);
		});
		await userEvent.click(page.getByRole('button', { name: 'Export SVG' }));
		await vi.waitFor(() => expect(svgExporter).toHaveBeenCalledTimes(1));
		// While the export runs: another scene is shown and the warned element is renamed away.
		editor.selectScene('blue');
		editor.store.transact('rename', (draft) => {
			const node = draft.scenes[0]?.layers[0]?.children[0];
			if (node) node.name = 'Renamed later';
		});
		await editor.whenIdle();
		release();
		await vi.waitFor(() => expect(names).toHaveLength(1));
		expect(names[0]).toBe('two-scenes-scene-1.svg');
		expect(svgExporter.mock.calls[0]?.[0].sceneId).toBe('red');
		// One element (its two warnings counted once) under the name it had when the export started.
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('SVG exported; 1 element(s) could not be drawn as in the editor: shape'));

		svgExporter.mockImplementationOnce(async () => ({
			svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
			warnings: [{ nodeId: 'broken-path', type: 'path', reason: 'path_invalid', message: 'draws nothing' }]
		}));
		await userEvent.click(page.getByRole('button', { name: 'Export SVG' }));
		await vi.waitFor(() => expect(names).toHaveLength(2));
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe(''));
	});
});

describe('<Studio> Export HyperFrames (CF-401)', () => {
	async function mountWith(options: Record<string, unknown>): Promise<Editor> {
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(Harness, {
			target: host,
			props: {
				document: twoScenes(),
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler(), ...options },
				onready: (editor: Editor) => {
					box.editor = editor;
				}
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		flushSync();
		await box.editor!.whenIdle();
		return box.editor!;
	}

	function documentRegion(): HTMLElement | null {
		return host.querySelector('[data-cf-status="document"]');
	}

	function captureDownloads(): { name: string; blob: Blob }[] {
		const downloads: { name: string; blob: Blob }[] = [];
		let lastBlob: Blob | undefined;
		vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
			lastBlob = blob as Blob;
			return 'blob:test';
		});
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
			downloads.push({ name: this.download, blob: lastBlob as Blob });
		});
		return downloads;
	}

	it('downloads <title>.zip, a HyperFrames project of the document, from the keyboard', async () => {
		await mountWith({});
		const downloads = captureDownloads();
		const button = page.getByRole('button', { name: 'Export HyperFrames' });
		await expect.element(button).toBeEnabled();
		expect(button.element().getAttribute('aria-haspopup')).toBe('dialog');
		(button.element() as HTMLButtonElement).focus();
		await userEvent.keyboard('{Enter}');
		// The dialog opens on "Exact (canvas)", the default; Export starts it from the keyboard too.
		const dialog = page.getByRole('dialog', { name: 'Export HyperFrames project' });
		await expect.element(dialog).toBeVisible();
		const dialogElement = dialog.element() as HTMLDialogElement;
		await expect.element(page.getByRole('radio', { name: /Exact \(canvas\)/u })).toBeChecked();
		(page.getByRole('button', { name: 'Export', exact: true }).element() as HTMLButtonElement).focus();
		await userEvent.keyboard('{Enter}');
		await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 10_000 });
		expect(dialogElement.open).toBe(false);
		expect(downloads[0]?.name).toBe('two-scenes.zip');
		expect(downloads[0]?.blob.type).toBe('application/zip');
		const bytes = new Uint8Array(await downloads[0]!.blob.arrayBuffer());
		// A zip (local file header) whose first entry, in sorted order, is document.json.
		expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
		expect(new TextDecoder().decode(bytes.slice(30, 30 + 'document.json'.length))).toBe('document.json');
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('HyperFrames project exported: two-scenes.zip'));
		expect(button.element().getAttribute('aria-busy')).toBe('false');
		expect(consoleErrors).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	it('shows progress and keeps the exports disabled while it runs, then reports failures', async () => {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const failures: unknown[] = [];
		const module = {
			exportFrameSourceProject: vi.fn(async (_document: unknown, options: { onProgress?: (progress: { loaded: number; total: number }) => void }) => {
				// The exporter reports the files it needs, then each one it reads.
				options.onProgress?.({ loaded: 0, total: 2 });
				await gate;
				const failure = failures.shift();
				if (failure) throw failure;
				return new Map([['index.html', '<html></html>']]);
			}),
			toZip: () => new Uint8Array([0x50, 0x4b, 0x05, 0x06])
		};
		await mountWith({ hyperframes: async () => module });
		const downloads = captureDownloads();
		const button = page.getByRole('button', { name: 'Export HyperFrames' });
		const run = async (): Promise<void> => {
			await userEvent.click(button);
			await userEvent.click(page.getByRole('button', { name: 'Export', exact: true }));
		};
		await run();
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Building the HyperFrames project… 0 of 2 files'));
		await expect.element(button).toBeDisabled();
		expect(button.element().getAttribute('aria-busy')).toBe('true');
		await expect.element(page.getByRole('button', { name: 'Export PNG' })).toBeDisabled();
		release();
		await vi.waitFor(() => expect(downloads).toHaveLength(1));
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('HyperFrames project exported: two-scenes.zip'));
		await expect.element(button).toBeEnabled();

		failures.push(Object.assign(new Error('fonts'), { name: 'HyperFramesExportError', code: 'missing_fonts', families: ['Brand Sans', 'Mono'], assetIds: [] }));
		await run();
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('HyperFrames export failed: no font files for Brand Sans, Mono. Add the fonts to the document and try again.'));
		failures.push(Object.assign(new Error('assets'), { name: 'HyperFramesExportError', code: 'missing_asset', families: [], assetIds: ['a', 'b'] }));
		await run();
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('HyperFrames export failed: 2 media files could not be read.'));
		failures.push(new Error('disk full'));
		await run();
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Export failed: disk full'));
		expect(downloads).toHaveLength(1);
	});

	it('exports the editable mode and lists what it draws as images', async () => {
		const calls: { mode: string; options: Record<string, unknown> }[] = [];
		const module = {
			exportFrameSourceProject: vi.fn(async () => new Map([['index.html', '<html></html>']])),
			exportEditableProject: vi.fn(async (_document: unknown, options: { onProgress?: (progress: { phase: string; loaded: number; total: number }) => void }) => {
				calls.push({ mode: 'editable', options });
				options.onProgress?.({ phase: 'rasters', loaded: 1, total: 4 });
				return new Map([['index.html', '<html></html>']]);
			}),
			planEditableExport: vi.fn(() => ({
				unsupported: [{ nodeId: 'red-rect', sceneId: 'red', type: 'shape', reasons: ['chroma_key', 'mask'], animated: false }],
				transitionFallbacks: [{ sceneId: 'blue', kind: 'glitch', fallback: 'crossfade' }],
				blendIsolated: [{ nodeId: 'red-rect', sceneId: 'red', isolatedBy: 'group' }]
			})),
			toZip: () => new Uint8Array([0x50, 0x4b, 0x05, 0x06])
		};
		await mountWith({ hyperframes: async () => module });
		const downloads = captureDownloads();
		await userEvent.click(page.getByRole('button', { name: 'Export HyperFrames' }));
		const editable = page.getByRole('radio', { name: /Editable \(HTML \+ Web Animations\)/u });
		await expect.element(editable).not.toBeChecked();
		// Each mode carries its description.
		expect(editable.element().getAttribute('aria-describedby')).toBeTruthy();
		await userEvent.click(editable);
		await vi.waitFor(() => expect(host.ownerDocument.querySelector('[data-cf-hf-rasterized]')?.textContent).toContain('(chroma key, mask)'));
		expect(host.ownerDocument.querySelector('[data-cf-hf-plan]')?.textContent).toContain('1 element is drawn as images (not editable as HTML):');
		expect(host.ownerDocument.querySelector('[data-cf-hf-fallbacks]')?.textContent).toBe('1 transition is drawn as a crossfade.');
		expect(host.ownerDocument.querySelector('[data-cf-hf-plan]')?.textContent).toContain('1 blended element mixes only with its group or layer in HTML, not with everything behind it.');
		expect(host.ownerDocument.querySelectorAll('[data-cf-hf-blends] li')).toHaveLength(1);
		await userEvent.click(page.getByRole('button', { name: 'Export', exact: true }));
		await vi.waitFor(() => expect(downloads).toHaveLength(1));
		expect(module.exportEditableProject).toHaveBeenCalledTimes(1);
		expect(module.exportFrameSourceProject).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('HyperFrames project exported: two-scenes.zip'));
		// Cancel closes without exporting.
		await userEvent.click(page.getByRole('button', { name: 'Export HyperFrames' }));
		await userEvent.click(page.getByRole('button', { name: 'Cancel', exact: true }));
		expect(downloads).toHaveLength(1);
		expect(consoleErrors).toEqual([]);
	});

	it('cancels a running editable export from the header', async () => {
		let started!: () => void;
		const running = new Promise<void>((resolve) => (started = resolve));
		const module = {
			exportFrameSourceProject: vi.fn(async () => new Map([['index.html', '<html></html>']])),
			exportEditableProject: vi.fn(async (_document: unknown, options: { signal: AbortSignal; onProgress?: (progress: { phase: string; loaded: number; total: number }) => void }) => {
				options.onProgress?.({ phase: 'rasters', loaded: 3, total: 391 });
				started();
				// A long raster phase: it ends only when aborted.
				await new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'HyperFramesExportError', code: 'aborted' })), { once: true }));
				return new Map();
			}),
			planEditableExport: vi.fn(() => ({ unsupported: [], transitionFallbacks: [], blendIsolated: [] })),
			toZip: () => new Uint8Array([0x50, 0x4b, 0x05, 0x06])
		};
		await mountWith({ hyperframes: async () => module });
		const downloads = captureDownloads();
		expect(page.getByRole('button', { name: 'Cancel HyperFrames export' }).query()).toBeNull();
		await userEvent.click(page.getByRole('button', { name: 'Export HyperFrames' }));
		await userEvent.click(page.getByRole('radio', { name: /Editable \(HTML \+ Web Animations\)/u }));
		await userEvent.click(page.getByRole('button', { name: 'Export', exact: true }));
		await running;
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('Drawing elements as images… 3 of 391'));
		const stop = page.getByRole('button', { name: 'Cancel HyperFrames export' });
		await expect.element(stop).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Export PNG' })).toBeDisabled();
		await userEvent.click(stop);
		await vi.waitFor(() => expect(documentRegion()?.textContent).toBe('HyperFrames export cancelled'));
		expect(page.getByRole('button', { name: 'Cancel HyperFrames export' }).query()).toBeNull();
		await expect.element(page.getByRole('button', { name: 'Export PNG' })).toBeEnabled();
		expect(downloads).toHaveLength(0);
		expect(formatMessage(ja.exportHyperframesBlendIsolated, { count: 2 })).toContain('2 個');
		expect(ptBR.exportHyperframesCancelled).toBe('Exportação HyperFrames cancelada');
		expect(consoleErrors).toEqual([]);
	});

	it('fits the HyperFrames dialog in a 375 px wide window', async () => {
		await page.viewport(375, 700);
		try {
			await mountWith({});
			await userEvent.click(page.getByRole('button', { name: 'Export HyperFrames' }));
			await userEvent.click(page.getByRole('radio', { name: /Editable \(HTML \+ Web Animations\)/u }));
			const dialog = page.getByRole('dialog', { name: 'Export HyperFrames project' }).element() as HTMLDialogElement;
			await vi.waitFor(() => expect(dialog.querySelector('[data-cf-hf-plan]')?.textContent).toContain('Every element is written as HTML.'));
			const box = dialog.getBoundingClientRect();
			expect(box.left).toBeGreaterThanOrEqual(0);
			expect(box.right).toBeLessThanOrEqual(375);
			expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
			const start = dialog.querySelector('[data-cf-hf-start]')!.getBoundingClientRect();
			expect(start.right).toBeLessThanOrEqual(375);
			await userEvent.click(page.getByRole('button', { name: 'Cancel', exact: true }));
		} finally {
			await page.viewport(1024, 720);
		}
	});

	it('is absent when the editor HyperFrames export is off, and translated', async () => {
		await mountWith({ hyperframes: false });
		await expect.element(page.getByRole('button', { name: 'Export PNG' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Export HyperFrames' }).query()).toBeNull();
		expect(ja.exportHyperframes).toBe('HyperFrames を書き出す');
		expect(ptBR.exportHyperframes).toBe('Exportar HyperFrames');
		expect(formatMessage(ptBR.exportHyperframesMissingAssets, { count: 1 })).toBe('Falha ao exportar para HyperFrames: 1 arquivo de mídia não pôde ser lido.');
		expect(formatMessage(ja.exportHyperframesProgress, { loaded: 1, total: 3 })).toBe('HyperFrames プロジェクトを作成中… 1 / 3 ファイル');
		expect(ja.exportHyperframesEditable).toBe('編集可能（HTML + Web Animations）');
		expect(ptBR.exportHyperframesEditable).toBe('Editável (HTML + Web Animations)');
		expect(ptBR.exportHyperframesExact).toBe('Exato (canvas)');
		expect(formatMessage(ptBR.exportHyperframesRasterized, { count: 2 })).toBe('2 elementos são desenhados como imagem (não editável como HTML):');
	});
});

describe('messages', () => {
	it('ship every key in every locale', () => {
		const keys = (messages: object) => Object.keys(messages).sort();
		for (const dictionary of [ja, ptBR]) {
			expect(keys(dictionary)).toEqual(keys(en));
			expect(keys(dictionary.transitions)).toEqual(keys(en.transitions));
			expect(keys(dictionary.nodeTypes)).toEqual(keys(en.nodeTypes));
			// Panels (CF-208).
			expect(keys(dictionary.elementKinds)).toEqual(keys(en.elementKinds));
			expect(keys(dictionary.blendModes)).toEqual(keys(en.blendModes));
			expect(keys(dictionary.filterNames)).toEqual(keys(en.filterNames));
			for (const value of [
				...Object.values(dictionary).filter((v) => typeof v === 'string'),
				...Object.values(dictionary.transitions),
				...Object.values(dictionary.nodeTypes),
				...Object.values(dictionary.elementKinds),
				...Object.values(dictionary.blendModes),
				...Object.values(dictionary.filterNames)
			]) {
				expect(value).not.toBe('');
			}
		}
		expect(locales['pt-BR']).toBe(ptBR);
	});

	it('merge overrides (transitions key by key) and fill placeholders', () => {
		const merged = resolveMessages({ play: 'Go', transitions: { wipe: 'Sweep' } });
		expect(merged.play).toBe('Go');
		expect(merged.pause).toBe('Pause');
		expect(merged.transitions.wipe).toBe('Sweep');
		expect(merged.transitions.slide).toBe('Slide');
		const types = resolveMessages({ nodeTypes: { shape: 'Form' } });
		expect(types.nodeTypes.shape).toBe('Form');
		expect(types.nodeTypes.group).toBe('group');
		const panels = resolveMessages({ elementKinds: { star: 'Burst' }, blendModes: { add: 'Plus' }, filterNames: { blur: 'Soften' } });
		expect([panels.elementKinds.star, panels.elementKinds.rect, panels.blendModes.add, panels.blendModes.screen, panels.filterNames.blur, panels.filterNames.color]).toEqual([
			'Burst',
			'Rectangle',
			'Plus',
			'Screen',
			'Soften',
			'Colour adjustment'
		]);
		// The canvas label names both platform modifiers.
		for (const dictionary of [en, ja, ptBR]) expect(dictionary.canvasArea).toContain('Cmd+A');
		expect(resolveMessages(undefined)).toBe(en);
		expect(formatMessage('{a} of {b} {c}', { a: 1, b: 'two' })).toBe('1 of two {c}');
		// Singular and plural forms of a count (CF-306); a branch may hold placeholders.
		const moved = '{count, plural, one {# keyframe moved to {time}} other {# keyframes moved; the first is at {time}}}';
		expect(formatMessage(moved, { count: 1, time: '0:01' })).toBe('1 keyframe moved to 0:01');
		expect(formatMessage(moved, { count: 3, time: '0:01' })).toBe('3 keyframes moved; the first is at 0:01');
		expect(formatMessage(moved, { time: '0:01' })).toBe(moved.replaceAll('{time}', '0:01'));
		for (const dictionary of [en, ptBR]) expect(formatMessage(dictionary.timelineSelectedKeyframes, { count: 1 })).not.toMatch(/keyframes|quadros/u);
	});
});

describe('Studio regressions (queue, shortcuts, export naming)', () => {
	it('does not reset undo history when an older reported document arrives after a newer edit', async () => {
		const initial = twoScenes();
		const box: { editor?: Editor } = {};
		let delayedSet: ((next: CFDocument) => void) | undefined;
		const emitted: CFDocument[] = [];
		component = mount(StateHarness, {
			target: host,
			props: {
				initial,
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (ready: Editor, set: (next: CFDocument) => void) => {
					box.editor = ready;
					delayedSet = set;
				},
				onhostchange: (doc: CFDocument) => emitted.push(doc)
			}
		});
		await vi.waitFor(() => expect(delayedSet).toBeDefined(), { timeout: 10_000 });
		const studioEditor = box.editor!;
		studioEditor.commands.addScene();
		const firstDoc = emitted.at(-1)!;
		studioEditor.commands.addScene();
		const secondDoc = emitted.at(-1)!;
		expect(studioEditor.getState().document.scenes).toHaveLength(4);
		expect(studioEditor.getState().canUndo).toBe(true);
		// Host echoes firstDoc after secondDoc was already emitted: must NOT reset to 3 scenes or wipe undo.
		delayedSet!(firstDoc);
		flushSync();
		expect(studioEditor.getState().document.scenes).toHaveLength(4);
		expect(studioEditor.getState().canUndo).toBe(true);
		delayedSet!(secondDoc);
		flushSync();
		expect(studioEditor.getState().document.scenes).toHaveLength(4);
		expect(studioEditor.getState().canUndo).toBe(true);
	});

	it('ignores Ctrl+Alt+M outside Design view, ignores repeated Space, and captures PNG scene name before await', async () => {
		const doc = twoScenes();
		doc.scenes[0]!.layers[0]!.children = [
			{ id: 'r1', type: 'shape', shape: 'rect', visible: true, locked: false, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, opacity: 1, width: 10, height: 10, fill: '#ff0000' },
			{ id: 'r2', type: 'shape', shape: 'ellipse', visible: true, locked: false, transform: { x: 2, y: 2, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, opacity: 1, width: 6, height: 6, fill: '#00ff00' }
		];
		const box: { editor?: Editor } = {};
		component = mount(Harness, {
			target: host,
			props: {
				document: doc,
				assets: noAssets,
				fonts: noFonts,
				view: 'board',
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (ed: Editor) => (box.editor = ed)
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		const ed = box.editor!;
		ed.select(['r1', 'r2']);
		flushSync();
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
		expect(ed.getState().document.scenes[0]!.layers[0]!.children[0]!.mask).toBeUndefined();

		// Repeated Space must not toggle playback.
		window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, repeat: true }));
		expect(ed.getState().playing).toBe(false);

		// PNG export names file from the scene active at the moment of the click.
		let releasePng: ((blob: Blob) => void) | undefined;
		vi.spyOn(ed.export, 'png').mockImplementationOnce(() => new Promise<Blob>((resolve) => (releasePng = resolve)));
		const downloads: string[] = [];
		vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:png');
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
			downloads.push(this.download);
		});
		await userEvent.click(page.getByRole('button', { name: 'Export PNG' }));
		await vi.waitFor(() => expect(releasePng).toBeDefined());
		ed.selectScene('blue');
		releasePng!(new Blob(['png'], { type: 'image/png' }));
		await vi.waitFor(() => expect(downloads).toHaveLength(1));
		expect(downloads[0]).toBe('two-scenes-scene-1.png');
	});
});
