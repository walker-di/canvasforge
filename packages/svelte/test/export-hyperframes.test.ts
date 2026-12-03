// CF-401 / CF-402: ExportHyperframes dialog directly (modes, planHyperframes preview lists, focus/cancel,
// stale probes) and Studio integration (progress phases, Cancel abort, zip download, error messages).
import type { EditableExportPlan, Editor, HyperFramesExportMode } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import ExportHyperframes from '../src/ExportHyperframes.svelte';
import { en } from '../src/index.js';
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
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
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

function mockEditor(planHyperframes: () => Promise<EditableExportPlan>): Editor {
	return {
		export: {
			planHyperframes
		}
	} as unknown as Editor;
}

async function renderStudio(options: Record<string, unknown> = {}): Promise<Editor> {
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
	return box.editor as Editor;
}

describe('ExportHyperframes', () => {
	it('opens directly, switches Exact vs Editable, and displays planHyperframes lists', async () => {
		let resolvePlan!: (plan: EditableExportPlan) => void;
		const planHyperframes = vi.fn(
			() =>
				new Promise<EditableExportPlan>((resolve) => {
					resolvePlan = resolve;
				})
		);
		const onexport = vi.fn<(mode: HyperFramesExportMode) => void>();
		const labels: Record<string, string> = {
			'n-model': 'Hero 3D',
			'n-proc': 'Bars',
			'n-chroma': 'Keyed Video',
			'n-mask': 'Masked Photo',
			'n-media': 'Unknown Clip',
			'n-blend': 'Glow Card'
		};

		component = mount(ExportHyperframes, {
			target: host,
			props: {
				editor: mockEditor(planHyperframes),
				m: en,
				nodeLabel: (id: string) => labels[id] ?? id,
				onexport
			}
		});
		flushSync();

		const opener = host.querySelector<HTMLButtonElement>('[data-cf-export-hyperframes]')!;
		expect(opener.getAttribute('aria-haspopup')).toBe('dialog');
		opener.focus();
		await userEvent.click(opener);

		const dialog = host.querySelector<HTMLDialogElement>('dialog.cf-export-hf')!;
		expect(dialog.open).toBe(true);
		expect(planHyperframes).toHaveBeenCalledTimes(1);

		const exactRadio = dialog.querySelector<HTMLInputElement>('[data-cf-hf-mode="frame-source"]')!;
		const editableRadio = dialog.querySelector<HTMLInputElement>('[data-cf-hf-mode="editable"]')!;
		expect(exactRadio.checked).toBe(true);
		expect(dialog.querySelector('[data-cf-hf-plan]')).toBeNull();

		// Switch to Editable while planHyperframes is still pending -> shows checking hint.
		await userEvent.click(editableRadio);
		expect(editableRadio.checked).toBe(true);
		await expect.element(page.getByText(en.exportHyperframesChecking)).toBeVisible();

		const samplePlan: EditableExportPlan = {
			unsupported: [
				{ sceneId: 's1', nodeId: 'n-model', type: 'model3d', reasons: ['model3d'], animated: false },
				{ sceneId: 's1', nodeId: 'n-proc', type: 'procedural', reasons: ['procedural'], animated: false },
				{ sceneId: 's1', nodeId: 'n-chroma', type: 'video', reasons: ['chroma_key', 'media_size'], animated: false },
				{ sceneId: 's1', nodeId: 'n-mask', type: 'image', reasons: ['mask'], animated: false }
			],
			transitionFallbacks: [
				{ sceneId: 's1', kind: 'wipe', fallback: 'crossfade' },
				{ sceneId: 's2', kind: 'slide', fallback: 'crossfade' }
			],
			blendIsolated: [{ sceneId: 's1', nodeId: 'n-blend', isolatedBy: 'group' }]
		};
		resolvePlan(samplePlan);

		await vi.waitFor(() => expect(dialog.querySelector('[data-cf-hf-rasterized]')).not.toBeNull());
		const rasterItems = [...dialog.querySelectorAll('[data-cf-hf-rasterized] li')].map((el) => el.textContent?.trim());
		expect(rasterItems).toEqual([
			`Hero 3D (${en.exportHyperframesReasonModel3d})`,
			`Bars (${en.exportHyperframesReasonProcedural})`,
			`Keyed Video (${en.exportHyperframesReasonChromaKey}, ${en.exportHyperframesReasonMediaSize})`,
			`Masked Photo (${en.exportHyperframesReasonMask})`
		]);
		expect(dialog.querySelector('[data-cf-hf-fallbacks]')?.textContent).toBe('2 transitions are drawn as a crossfade.');
		const blendItems = [...dialog.querySelectorAll('[data-cf-hf-blends] li')].map((el) => el.textContent?.trim());
		expect(blendItems).toEqual(['Glow Card']);

		// Switching back to Exact hides the editable plan.
		await userEvent.click(exactRadio);
		expect(dialog.querySelector('[data-cf-hf-plan]')).toBeNull();

		// Cancel closes the dialog without calling onexport and restores focus to opener.
		await userEvent.click(page.getByRole('button', { name: en.exportHyperframesCancel }));
		expect(dialog.open).toBe(false);
		expect(onexport).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(document.activeElement).toBe(opener));

		// Reopen, choose Editable, and start export.
		await userEvent.click(opener);
		await userEvent.click(editableRadio);
		resolvePlan(samplePlan);
		await vi.waitFor(() => expect(dialog.querySelector('[data-cf-hf-rasterized]')).not.toBeNull());
		await userEvent.click(dialog.querySelector<HTMLButtonElement>('[data-cf-hf-start]')!);
		expect(dialog.open).toBe(false);
		expect(onexport).toHaveBeenCalledTimes(1);
		expect(onexport).toHaveBeenCalledWith('editable');
	});

	it('shows all-editable message when plan is empty and drops stale plan probes', async () => {
		let resolveFirst!: (plan: EditableExportPlan) => void;
		let resolveSecond!: (plan: EditableExportPlan) => void;
		let call = 0;
		const planHyperframes = vi.fn(
			() =>
				new Promise<EditableExportPlan>((resolve) => {
					call++;
					if (call === 1) resolveFirst = resolve;
					else resolveSecond = resolve;
				})
		);

		component = mount(ExportHyperframes, {
			target: host,
			props: {
				editor: mockEditor(planHyperframes),
				m: en,
				nodeLabel: (id: string) => id,
				onexport: vi.fn()
			}
		});
		flushSync();

		const opener = host.querySelector<HTMLButtonElement>('[data-cf-export-hyperframes]')!;
		const dialog = host.querySelector<HTMLDialogElement>('dialog.cf-export-hf')!;

		await userEvent.click(opener);
		await userEvent.click(page.getByRole('button', { name: en.exportHyperframesCancel }));

		// Reopen before the first probe resolves.
		await userEvent.click(opener);
		const editableRadio = dialog.querySelector<HTMLInputElement>('[data-cf-hf-mode="editable"]')!;
		await userEvent.click(editableRadio);

		// Resolving the stale first probe must not populate the newer opening's plan.
		resolveFirst({
			unsupported: [{ sceneId: 's1', nodeId: 'stale', type: 'model3d', reasons: ['model3d'], animated: false }],
			transitionFallbacks: [],
			blendIsolated: []
		});
		await Promise.resolve();
		expect(dialog.querySelector('[data-cf-hf-rasterized]')).toBeNull();

		resolveSecond({
			unsupported: [],
			transitionFallbacks: [],
			blendIsolated: []
		});
		await expect.element(page.getByText(en.exportHyperframesAllEditable)).toBeVisible();
	});

	it('reports progress, cancels with abort, downloads zip, and displays missing_fonts, missing_assets, and generic errors', async () => {
		let releaseExport!: () => void;
		const failures: unknown[] = [];
		const module = {
			exportFrameSourceProject: vi.fn(
				async (
					_doc: unknown,
					options: {
						signal: AbortSignal;
						onProgress?: (progress: { phase: string; loaded: number; total: number }) => void;
					}
				) => {
					options.onProgress?.({ phase: 'assets', loaded: 1, total: 3 });
					await new Promise<void>((resolve, reject) => {
						releaseExport = resolve;
						options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
					});
					const failure = failures.shift();
					if (failure) throw failure;
					return new Map([['index.html', '<html></html>']]);
				}
			),
			exportEditableProject: vi.fn(async () => new Map([['index.html', '<html></html>']])),
			planEditableExport: vi.fn(() => ({ unsupported: [], transitionFallbacks: [], blendIsolated: [] })),
			toZip: vi.fn(() => new Uint8Array([0x50, 0x4b, 0x05, 0x06]))
		};

		await renderStudio({ hyperframes: async () => module });
		const statusRegion = () => host.querySelector('[data-cf-status="document"]')?.textContent;
		const startExactExport = async () => {
			await userEvent.click(host.querySelector<HTMLButtonElement>('[data-cf-export-hyperframes]')!);
			await userEvent.click(host.querySelector<HTMLButtonElement>('[data-cf-hf-start]')!);
		};

		// Progress + Cancel abort.
		await startExactExport();
		await vi.waitFor(() => expect(statusRegion()).toBe('Building the HyperFrames project… 1 of 3 files'));
		const cancelBtn = host.querySelector<HTMLButtonElement>('[data-cf-hf-cancel]')!;
		expect(cancelBtn).not.toBeNull();
		await userEvent.click(cancelBtn);
		await vi.waitFor(() => expect(statusRegion()).toBe(en.exportHyperframesCancelled));
		expect(downloads).toHaveLength(0);

		// Successful zip download.
		await startExactExport();
		await vi.waitFor(() => expect(statusRegion()).toBe('Building the HyperFrames project… 1 of 3 files'));
		releaseExport();
		await vi.waitFor(() => expect(downloads).toHaveLength(1));
		expect(downloads[0]?.name).toBe('two-scenes.zip');
		expect(downloads[0]?.blob.type).toBe('application/zip');
		await vi.waitFor(() => expect(statusRegion()).toBe('HyperFrames project exported: two-scenes.zip'));

		// Error: missing_fonts.
		failures.push(Object.assign(new Error('missing fonts'), { code: 'missing_fonts', families: ['Inter', 'Roboto'] }));
		await startExactExport();
		await vi.waitFor(() => expect(statusRegion()).toBe('Building the HyperFrames project… 1 of 3 files'));
		releaseExport();
		await vi.waitFor(() =>
			expect(statusRegion()).toBe('HyperFrames export failed: no font files for Inter, Roboto. Add the fonts to the document and try again.')
		);

		// Error: missing_asset.
		failures.push(Object.assign(new Error('missing assets'), { code: 'missing_asset', assetIds: ['a1', 'a2', 'a3'] }));
		await startExactExport();
		await vi.waitFor(() => expect(statusRegion()).toBe('Building the HyperFrames project… 1 of 3 files'));
		releaseExport();
		await vi.waitFor(() => expect(statusRegion()).toBe('HyperFrames export failed: 3 media files could not be read.'));

		// Error: generic failure.
		failures.push(new Error('zip write failed'));
		await startExactExport();
		await vi.waitFor(() => expect(statusRegion()).toBe('Building the HyperFrames project… 1 of 3 files'));
		releaseExport();
		await vi.waitFor(() => expect(statusRegion()).toBe('Export failed: zip write failed'));
		expect(downloads).toHaveLength(1);
	});
});
