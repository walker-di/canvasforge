// CF-305: the Studio's Export video dialog: keyboard reachable, formats from canExport (an
// unsupported one disabled and explained), progress, Cancel, Escape held while running, the download
// of a real WebM (decoded with mediabunny), and the ja / pt-BR strings.
import type { Editor, MediaModule } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { en, ja, ptBR } from '../src/index.js';
import { decodeExport } from '../../video/test/decode.js';
import Harness from './Harness.svelte';
import { manualScheduler, noAssets, noFonts, twoScenes } from './fixtures.js';

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;
let downloads: { name: string; blob: Blob }[];

beforeEach(() => {
	host = document.createElement('div');
	host.style.height = '600px';
	document.body.appendChild(host);
	downloads = [];
	const blobs = new Map<string, Blob>();
	const create = URL.createObjectURL.bind(URL);
	vi.spyOn(URL, 'createObjectURL').mockImplementation((object: Blob | MediaSource) => {
		const url = create(object);
		if (object instanceof Blob) blobs.set(url, object);
		return url;
	});
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
		const blob = blobs.get(this.href);
		if (blob && this.download) downloads.push({ name: this.download, blob });
	});
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
	vi.restoreAllMocks();
});

async function renderStudio(options: Record<string, unknown> = {}, messages?: Record<string, string>): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document: twoScenes(),
			assets: noAssets,
			fonts: noFonts,
			options: { resolution: 1, scheduler: manualScheduler(), ...options },
			...(messages ? { messages } : {}),
			onready: (editor: Editor) => {
				box.editor = editor;
			}
		}
	});
	await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
	flushSync();
	await box.editor!.whenIdle();
	return box.editor as Editor;
}

/** A media module whose export waits for the signal or `finish()`; MP4 is reported unsupported. */
function fakeMedia() {
	let finish: () => void = () => undefined;
	const module: MediaModule = {
		createMediaPipeline: vi.fn() as never,
		probeVideo: vi.fn() as never,
		canExport: (async (format: 'mp4' | 'webm') => ({
			format,
			supported: format === 'webm',
			videoCodec: format === 'webm' ? 'vp9' : null,
			audioCodec: null,
			reasons: format === 'webm' ? [] : ['no video encoder for mp4']
		})) as never,
		exportVideo: ((_doc: unknown, options: { signal?: AbortSignal; onProgress?: (p: unknown) => void }) => {
			options.onProgress?.({ stage: 'video', framesDone: 12, framesTotal: 60, fraction: 0.2 });
			return new Promise<Blob>((resolve, reject) => {
				options.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
				finish = () => resolve(new Blob(['x'], { type: 'video/webm' }));
			});
		}) as never
	};
	return { load: async () => module, finish: () => finish() };
}

describe('Studio Export video (CF-305)', () => {
	it('opens from the keyboard, disables a format the browser cannot encode, shows progress and cancels', async () => {
		const media = fakeMedia();
		const editor = await renderStudio({ media: media.load });
		const button = page.getByRole('button', { name: en.exportVideo });
		await expect.element(button).toBeVisible();
		(button.element() as HTMLButtonElement).focus();
		await userEvent.keyboard('{Enter}');
		const dialog = page.getByRole('dialog', { name: en.exportVideoTitle });
		await expect.element(dialog).toBeVisible();
		const dialogElement = dialog.element() as HTMLDialogElement;
		await expect.element(page.getByText('MP4 is not available in this browser.')).toBeVisible();
		const select = host.querySelector<HTMLSelectElement>('[data-cf-export-format]') as HTMLSelectElement;
		expect(select.value).toBe('webm');
		expect([...select.options].map((option) => [option.value, option.disabled])).toEqual([
			['mp4', true],
			['webm', false]
		]);
		// The select is described by the hint, which carries the browser's reason.
		const hint = document.getElementById(select.getAttribute('aria-describedby') ?? '');
		expect(hint?.textContent).toContain('MP4 is not available in this browser.');
		expect(hint?.textContent).toContain('no video encoder for mp4');
		await userEvent.click(page.getByRole('button', { name: en.exportVideoStart, exact: true }));
		await expect.element(page.getByRole('status').filter({ hasText: 'Frame 12 of 60' })).toBeVisible();
		const progress = page.getByRole('progressbar', { name: en.exportVideoProgressLabel }).element() as HTMLProgressElement;
		expect([progress.value, progress.max]).toEqual([12, 60]);
		// Escape does not close the dialog while the export runs.
		await userEvent.keyboard('{Escape}');
		expect(dialogElement.open).toBe(true);
		await userEvent.click(page.getByRole('button', { name: en.exportVideoCancel }));
		await expect.element(page.getByRole('status').filter({ hasText: en.exportVideoCancelled })).toBeVisible();
		expect(downloads).toEqual([]);
		expect(editor.getState().exportingVideo).toBe(false);
		// Closing returns focus to the header button.
		await userEvent.click(page.getByRole('button', { name: en.exportVideoClose }));
		expect(dialogElement.open).toBe(false);
		await vi.waitFor(() => expect(document.activeElement).toBe(button.element()));
	});

	it('downloads a real WebM of the whole document (60 frames, 2 s)', async () => {
		await renderStudio();
		await userEvent.click(page.getByRole('button', { name: en.exportVideo }));
		const select = host.querySelector<HTMLSelectElement>('[data-cf-export-format]') as HTMLSelectElement;
		await vi.waitFor(() => expect(host.querySelector('[data-cf-export-start]')?.hasAttribute('disabled')).toBe(false), { timeout: 5000 });
		await userEvent.selectOptions(select, 'webm');
		await userEvent.click(page.getByRole('button', { name: en.exportVideoStart, exact: true }));
		await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 30_000 });
		expect(downloads[0]?.name).toBe('two-scenes.webm');
		await expect.element(page.getByRole('status').filter({ hasText: 'Video exported: two-scenes.webm' })).toBeVisible();
		const decoded = await decodeExport(downloads[0]?.blob as Blob);
		expect(decoded.frames).toHaveLength(60);
		expect(Math.abs(decoded.durationS - 2)).toBeLessThanOrEqual(1 / 30 + 1e-6);
		expect(decoded.audio).toBeNull();
	}, 60_000);

	it('aborts a running export when the Studio unmounts, and downloads nothing afterwards', async () => {
		const signals: AbortSignal[] = [];
		let finish: () => void = () => undefined;
		const module = await fakeMedia().load();
		module.exportVideo = ((_doc: unknown, options: { signal?: AbortSignal }) => {
			signals.push(options.signal as AbortSignal);
			// An export that only notices the abort late still must not download.
			return new Promise<Blob>((resolve) => {
				finish = () => resolve(new Blob(['x'], { type: 'video/webm' }));
			});
		}) as never;
		await renderStudio({ media: async () => module });
		await userEvent.click(page.getByRole('button', { name: en.exportVideo }));
		await vi.waitFor(() => expect(host.querySelector('[data-cf-export-start]')?.hasAttribute('disabled')).toBe(false));
		await userEvent.click(page.getByRole('button', { name: en.exportVideoStart, exact: true }));
		await vi.waitFor(() => expect(signals).toHaveLength(1));
		expect(signals[0]?.aborted).toBe(false);
		unmount(component as ReturnType<typeof mount>);
		component = undefined;
		expect(signals[0]?.aborted).toBe(true);
		finish();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(downloads).toEqual([]);
	});

	it('streams a video too large for memory into a file the user picks, or explains when it cannot', async () => {
		const media = fakeMedia();
		const module = await media.load();
		const targets: unknown[] = [];
		module.planExport = (() => ({ format: 'webm', width: 1920, height: 1080, fps: 60, framesTotal: 72_000, durationMs: 1_200_000, audio: true, estimatedBytes: 2_268_000_000, needsTarget: true, limits: {} })) as never;
		module.exportVideo = ((_doc: unknown, options: { target?: unknown }) => {
			targets.push(options.target);
			return Promise.resolve(options.target ? null : new Blob(['x']));
		}) as never;
		const writable = new WritableStream();
		const picks: unknown[] = [];
		Object.assign(window, {
			showSaveFilePicker: async (options: unknown) => {
				picks.push(options);
				return { createWritable: async () => writable };
			}
		});
		try {
			await renderStudio({ media: async () => module });
			await userEvent.click(page.getByRole('button', { name: en.exportVideo }));
			await vi.waitFor(() => expect(host.querySelector('[data-cf-export-start]')?.hasAttribute('disabled')).toBe(false));
			await userEvent.click(page.getByRole('button', { name: en.exportVideoStart, exact: true }));
			await expect.element(page.getByRole('status').filter({ hasText: 'Video saved: two-scenes.webm' })).toBeVisible();
			expect(picks).toMatchObject([{ suggestedName: 'two-scenes.webm' }]);
			expect(targets).toEqual([writable]);
			expect(downloads).toEqual([]);
			// Without the save picker (Firefox, Safari) it says why instead of failing inside the export.
			delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
			await userEvent.click(page.getByRole('button', { name: en.exportVideoStart, exact: true }));
			await expect.element(page.getByRole('status').filter({ hasText: 'about 2268 MB' })).toBeVisible();
			expect(targets).toHaveLength(1);
		} finally {
			delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
		}
	});

	it('says when video export could not be loaded, rather than blaming the codecs', async () => {
		await renderStudio({ media: () => Promise.reject(new Error('chunk failed')) });
		await userEvent.click(page.getByRole('button', { name: en.exportVideo }));
		await expect.element(page.getByText(en.exportVideoLoadFailed)).toBeVisible();
		expect(host.querySelector('[data-cf-export-unavailable]')).toBeNull();
		const select = host.querySelector<HTMLSelectElement>('[data-cf-export-format]') as HTMLSelectElement;
		expect(document.getElementById(select.getAttribute('aria-describedby') ?? '')?.textContent).toBe(en.exportVideoLoadFailed);
		expect((host.querySelector('[data-cf-export-start]') as HTMLButtonElement).disabled).toBe(true);
	});

	it('is translated (ja, pt-BR) and disabled when media support is off', async () => {
		for (const messages of [ja, ptBR]) {
			expect(messages.exportVideo).not.toBe(en.exportVideo);
			expect(messages.exportVideoProgress).toContain('{done}');
			expect(messages.exportVideoProgress).toContain('{total}');
			expect(messages.exportVideoNote).toContain('{fps}');
			expect(messages.exportVideoTooLarge).toContain('{size}');
			expect(messages.exportVideoSaved).toContain('{name}');
			expect(messages.exportVideoLoadFailed).not.toBe(en.exportVideoLoadFailed);
		}
		await renderStudio({ media: false }, { exportVideo: ja.exportVideo });
		await expect.element(page.getByRole('button', { name: ja.exportVideo })).toBeDisabled();
	});

	it('cancelling during planVideo skips the OS file picker and stale canVideo probes do not clobber reopen', async () => {
		let releaseCan: (() => void) | undefined;
		let call = 0;
		let releasePlan: (() => void) | undefined;
		const picker = vi.fn();
		Object.assign(window, { showSaveFilePicker: picker });
		const module = {
			canExport: vi.fn(
				(format: 'mp4' | 'webm') =>
					new Promise((resolve) => {
						call++;
						if (call <= 2) {
							releaseCan = () => resolve({ format, supported: false, videoCodec: null, audioCodec: null, reasons: ['stale'] });
						} else {
							resolve({ format, supported: true, videoCodec: 'vp9', audioCodec: null, reasons: [] });
						}
					})
			),
			planExport: vi.fn(
				() =>
					new Promise((resolve) => {
						releasePlan = () => resolve({ needsTarget: true, estimatedBytes: 2_000_000_000 });
					})
			),
			exportVideo: vi.fn(async () => new Blob([]))
		} as unknown as MediaModule;

		try {
			await renderStudio({ media: async () => module });
			await userEvent.click(page.getByRole('button', { name: en.exportVideo }));
			await userEvent.click(page.getByRole('button', { name: en.exportVideoClose }));
			// Reopen immediately before stale canExport resolves:
			await userEvent.click(page.getByRole('button', { name: en.exportVideo }));
			await vi.waitFor(() => expect(host.querySelector('[data-cf-export-start]')?.hasAttribute('disabled')).toBe(false));
			releaseCan?.();
			await Promise.resolve();
			expect(host.querySelector('[data-cf-export-start]')?.hasAttribute('disabled')).toBe(false);

			// Start export, cancel while planExport is still pending -> showSaveFilePicker must not be invoked.
			await userEvent.click(page.getByRole('button', { name: en.exportVideoStart, exact: true }));
			await vi.waitFor(() => expect(releasePlan).toBeDefined());
			await userEvent.click(page.getByRole('button', { name: en.exportVideoCancel }));
			releasePlan!();
			await Promise.resolve();
			expect(picker).not.toHaveBeenCalled();
		} finally {
			delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
		}
	});

	it('ExportHyperframes dialog opens, inspects editable plan, and cancels cleanly', async () => {
		const planHyperframes = vi.fn(async () => ({
			unsupported: [],
			transitionFallbacks: [],
			blendIsolated: []
		}));
		const ed = await renderStudio({
			hyperframes: async () => ({
				exportFrameSourceProject: vi.fn(async () => new Map([['index.html', '<html></html>']])),
				exportEditableProject: vi.fn(async () => new Map([['index.html', '<html></html>']])),
				planEditableExport: planHyperframes,
				toZip: vi.fn(() => new Uint8Array([1, 2]))
			})
		});
		void ed;
		await userEvent.click(host.querySelector<HTMLButtonElement>('[data-cf-export-hyperframes]')!);
		const dialog = host.querySelector<HTMLDialogElement>('dialog.cf-export-hf')!;
		expect(dialog.open).toBe(true);
		await userEvent.click(dialog.querySelector<HTMLInputElement>('[data-cf-hf-mode="editable"]')!);
		await expect.element(page.getByText(en.exportHyperframesAllEditable)).toBeVisible();
		await userEvent.click(page.getByRole('button', { name: en.exportHyperframesCancel }));
		expect(dialog.open).toBe(false);
	});
});
