import { findNode, type Editor } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { encodeTestVideo, testCodec } from '../../video/test/media.js';
import { en, ja, ptBR } from '../src/index.js';
import Harness from './Harness.svelte';
import { editingScenes, manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-303: the Elements panel's Video button and the Inspector's Video section.

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;
let clip: Uint8Array;

beforeAll(async () => {
	expect(await testCodec(), 'VP9 or VP8 encode + decode in this browser').not.toBeNull();
	clip = await encodeTestVideo({ frames: 4, fps: 10 });
});

beforeEach(() => {
	host = document.createElement('div');
	host.style.height = '900px';
	host.style.width = '1280px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
});

async function renderStudio(extra: Record<string, unknown> = {}): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document: editingScenes(),
			assets: noAssets,
			fonts: noFonts,
			onready: (editor: Editor) => {
				box.editor = editor;
			},
			options: { resolution: 1, scheduler: manualScheduler(), ...extra }
		}
	});
	await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
	flushSync();
	return box.editor!;
}

const labels = (editor: Editor): string[] => editor.store.history().map((entry) => entry.label);
const field = (label: string): HTMLInputElement => page.getByLabelText(label, { exact: true }).element() as HTMLInputElement;

describe('video in the Svelte panels', () => {
	it('the Video button inserts a WebM file as one selected step and reports unsupported files', async () => {
		const editor = await renderStudio();
		const button = page.getByRole('button', { name: en.insertVideoLabel });
		await expect.element(button).toBeEnabled();
		const input = host.querySelector<HTMLInputElement>('[data-cf-video-input]')!;
		expect(input.accept).toBe('video/webm,video/mp4');
		const chooser = vi.spyOn(input, 'click').mockImplementation(() => undefined);
		await userEvent.click(button);
		expect(chooser).toHaveBeenCalledTimes(1);
		const pick = (file: File): void => {
			const transfer = new DataTransfer();
			transfer.items.add(file);
			input.files = transfer.files;
			input.dispatchEvent(new Event('change', { bubbles: true }));
		};
		pick(new File([new Uint8Array(clip)], 'waves.webm', { type: 'video/webm' }));
		await vi.waitFor(() => expect(editor.getState().selection.length).toBe(1), { timeout: 4000 });
		const node = findNode(editor.getState().document, editor.getState().selection[0]!)!.node;
		expect(node).toMatchObject({ type: 'video', name: 'waves', width: 64, height: 48 });
		expect(labels(editor)).toEqual(['add-video']);
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe('Inserted waves.'));
		pick(new File(['x'], 'clip.mov', { type: 'video/quicktime' }));
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe(en.videoErrorUnsupported));
		expect(labels(editor)).toEqual(['add-video']);
		expect([ja.insertVideo, ptBR.insertVideo]).toEqual(['動画', 'Vídeo']);
	});

	it('the Inspector edits trim, speed, loop and muted, one undo step each', async () => {
		const editor = await renderStudio();
		const { nodeId } = await editor.insertVideo(new File([new Uint8Array(clip)], 'clip.webm', { type: 'video/webm' }));
		editor.select([nodeId]);
		flushSync();
		await expect.element(page.getByRole('heading', { name: en.videoSection })).toBeVisible();
		const commit = async (label: string, value: string): Promise<void> => {
			await userEvent.fill(field(label), value);
			await userEvent.keyboard('{Enter}');
			flushSync();
		};
		await commit(en.fieldPlaybackRate, '2');
		await commit(en.fieldTrimIn, '100');
		await commit(en.fieldTrimOut, '300');
		await userEvent.click(page.getByLabelText(en.fieldLoop));
		await userEvent.click(page.getByLabelText(en.fieldMuted));
		expect(findNode(editor.getState().document, nodeId)!.node).toMatchObject({ playbackRate: 2, trimInMs: 100, trimOutMs: 300, loop: true, muted: false });
		expect(labels(editor)).toEqual(['add-video', 'inspector-playbackRate', 'inspector-trimInMs', 'inspector-trimOutMs', 'inspector-loop', 'inspector-muted']);
		editor.undo();
		expect(findNode(editor.getState().document, nodeId)!.node).toMatchObject({ loop: true, muted: true });
		await commit(en.fieldTrimOut, '0');
		expect((findNode(editor.getState().document, nodeId)!.node as { trimOutMs?: number }).trimOutMs).toBeUndefined();
		// The '0 plays to the end' note describes the Trim out field for assistive technology.
		const described = (field(en.fieldTrimOut).getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
		expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(en.trimOutHint);
	});

	it('shows and reports the video limits the host set, not the defaults', async () => {
		const editor = await renderStudio({ videoLimits: { maxBytes: 1024 * 1024, maxDurationMs: 120_000 } });
		expect(editor.videoLimits).toEqual({ maxBytes: 1024 * 1024, maxDurationMs: 120_000 });
		const button = page.getByRole('button', { name: en.insertVideoLabel });
		await expect.element(button).toBeEnabled();
		const hintId = (button.element().getAttribute('aria-describedby') ?? '').trim();
		expect(document.getElementById(hintId)?.textContent).toBe('WebM or MP4, up to 1 MB and 2 minutes.');
		expect(button.element().getAttribute('title')).toBe('WebM or MP4, up to 1 MB and 2 minutes.');
		const input = host.querySelector<HTMLInputElement>('[data-cf-video-input]')!;
		expect(input.dataset.maxBytes).toBe(String(1024 * 1024));
		const transfer = new DataTransfer();
		transfer.items.add(new File([new Uint8Array(1536 * 1024)], 'big.webm', { type: 'video/webm' }));
		input.files = transfer.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe('The video could not be inserted: the file is larger than 1 MB.'));
		expect(labels(editor)).toEqual([]);
	});
});
