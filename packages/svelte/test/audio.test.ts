import { findNode, type Editor } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { signal, wavBytes } from '../../video/test/audio-media.js';
import { encodeTestVideo, testCodec } from '../../video/test/media.js';
import { en, ja, ptBR } from '../src/index.js';
import Harness from './Harness.svelte';
import { editingScenes, manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-304: the Elements panel's Audio button, the Inspector's Audio section, the volume and fade
// fields of the Video section, and the audio icon in Layers.

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;
let wav: Uint8Array;
let clip: Uint8Array;

beforeAll(async () => {
	wav = wavBytes([signal(1, 8000, (t) => 0.2 * Math.sin(2 * Math.PI * 300 * t))], 8000);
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
const wavFile = (name = 'tone.wav'): File => new File([new Uint8Array(wav)], name, { type: 'audio/wav' });

function pick(input: HTMLInputElement, file: File): void {
	const transfer = new DataTransfer();
	transfer.items.add(file);
	input.files = transfer.files;
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function commit(label: string, value: string): Promise<void> {
	await userEvent.fill(field(label), value);
	await userEvent.keyboard('{Enter}');
	flushSync();
}

describe('audio in the Svelte panels', () => {
	it('the Audio button inserts a WAV file as one selected step, listed in Layers, and reports errors per code', async () => {
		const editor = await renderStudio();
		const button = page.getByRole('button', { name: en.insertAudioLabel });
		await expect.element(button).toBeEnabled();
		const input = host.querySelector<HTMLInputElement>('[data-cf-audio-input]')!;
		expect(input.accept.split(',')).toEqual(expect.arrayContaining(['audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/mp4', 'audio/x-m4a', '.m4a']));
		const chooser = vi.spyOn(input, 'click').mockImplementation(() => undefined);
		await userEvent.click(button);
		expect(chooser).toHaveBeenCalledTimes(1);
		pick(input, wavFile('rain.wav'));
		await vi.waitFor(() => expect(editor.getState().selection.length).toBe(1), { timeout: 4000 });
		const node = findNode(editor.getState().document, editor.getState().selection[0]!)!.node;
		expect(node).toMatchObject({ type: 'audio', name: 'rain' });
		expect(labels(editor)).toEqual(['add-audio']);
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe('Inserted rain.'));
		// Listed in Layers with its type.
		await expect.element(page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name: /rain/u })).toBeVisible();
		pick(input, new File(['x'], 'song.mid', { type: 'audio/midi' }));
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe(en.audioErrorUnsupported));
		pick(input, new File([new Uint8Array(500).fill(1)], 'broken.wav', { type: 'audio/wav' }));
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe(en.audioErrorUnsupported));
		expect(labels(editor)).toEqual(['add-audio']);
		expect([ja.insertAudio, ptBR.insertAudio, ja.audioSection, ptBR.fieldFadeIn]).toEqual(['音声', 'Áudio', '音声', 'Entrada gradual (ms)']);
	});

	it('shows and reports the audio limits the host set', async () => {
		const editor = await renderStudio({ audioLimits: { maxBytes: 1024 * 1024, maxDurationMs: 90_000 } });
		const button = page.getByRole('button', { name: en.insertAudioLabel });
		await expect.element(button).toBeEnabled();
		const hintId = (button.element().getAttribute('aria-describedby') ?? '').trim();
		expect(document.getElementById(hintId)?.textContent).toBe('WAV, MP3, Ogg, WebM or M4A, up to 1 MB and 1.5 minutes.');
		const input = host.querySelector<HTMLInputElement>('[data-cf-audio-input]')!;
		expect(input.dataset.maxBytes).toBe(String(1024 * 1024));
		pick(input, new File([new Uint8Array(1536 * 1024)], 'big.wav', { type: 'audio/wav' }));
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe('The audio could not be inserted: the file is larger than 1 MB.'));
		expect(labels(editor)).toEqual([]);
		unmount(component!);
		component = undefined;
		// A limit under a minute reads in seconds (minutes would round to "0 minutes").
		const short = await renderStudio({ audioLimits: { maxDurationMs: 500 } });
		const shortHint = (page.getByRole('button', { name: en.insertAudioLabel }).element().getAttribute('aria-describedby') ?? '').trim();
		expect(document.getElementById(shortHint)?.textContent).toBe('WAV, MP3, Ogg, WebM or M4A, up to 50 MB and 0.5 seconds.');
		pick(host.querySelector<HTMLInputElement>('[data-cf-audio-input]')!, wavFile());
		await vi.waitFor(() => expect(host.querySelector('.cf-elements__status')!.textContent).toBe('The audio could not be inserted: it is longer than 0.5 seconds.'));
		expect([ja.audioErrorTooLongSeconds, ptBR.audioLimitsSeconds]).toEqual(['音声を挿入できませんでした: {maxSeconds} 秒を超えています。', 'WAV, MP3, Ogg, WebM ou M4A, até {maxMb} MB e {maxSeconds} segundos.']);
		expect(labels(short)).toEqual([]);
	});

	it('the Inspector Audio section edits trims, volume and fades, one undo step each', async () => {
		const editor = await renderStudio();
		const { nodeId } = await editor.insertAudio(wavFile());
		editor.select([nodeId!]);
		flushSync();
		await expect.element(page.getByRole('heading', { name: en.audioSection })).toBeVisible();
		await commit(en.fieldTrimIn, '100');
		await commit(en.fieldTrimOut, '900');
		await commit(en.fieldVolume, '50');
		await commit(en.fieldFadeIn, '200');
		await commit(en.fieldFadeOut, '300');
		expect(findNode(editor.getState().document, nodeId!)!.node).toMatchObject({ trimInMs: 100, trimOutMs: 900, volume: 0.5, fadeInMs: 200, fadeOutMs: 300 });
		expect(labels(editor)).toEqual(['add-audio', 'inspector-trimInMs', 'inspector-trimOutMs', 'inspector-volume', 'inspector-fadeInMs', 'inspector-fadeOutMs']);
		editor.undo();
		expect(findNode(editor.getState().document, nodeId!)!.node).not.toHaveProperty('fadeOutMs');
		await commit(en.fieldFadeIn, '0');
		expect(findNode(editor.getState().document, nodeId!)!.node).not.toHaveProperty('fadeInMs');
		const described = (field(en.fieldTrimOut).getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
		expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(en.audioTrimOutHint);
		expect(host.querySelector('[data-cf-section="video"]')).toBeNull();
		// Nothing of an audio node is drawn: only its name, visibility, lock and the Audio section are shown.
		expect([...host.querySelectorAll('[data-cf-section]')].map((section) => section.getAttribute('data-cf-section'))).toEqual(['element', 'audio']);
		expect(host.querySelector('input[aria-label="' + en.fieldOpacity + '"]')).toBeNull();
		expect(page.getByLabelText(en.fieldOpacity, { exact: true }).elements()).toHaveLength(0);
		expect(page.getByLabelText(en.fieldName, { exact: true }).elements()).toHaveLength(1);
		// With a shape in the selection the visual sections come back.
		const shape = editor.getState().document.scenes[editor.getState().activeSceneIndex]?.layers.flatMap((layer) => layer.children).find((node) => node.type === 'shape');
		expect(shape).toBeDefined();
		editor.select([nodeId!, shape!.id]);
		flushSync();
		await vi.waitFor(() => expect(host.querySelector('[data-cf-section="transform"]')).not.toBeNull());
		expect(host.querySelector('[data-cf-section="filters"]')).not.toBeNull();
	});

	it('the Video section has volume and fade fields', async () => {
		const editor = await renderStudio();
		const { nodeId } = await editor.insertVideo(new File([new Uint8Array(clip)], 'clip.webm', { type: 'video/webm' }));
		editor.select([nodeId]);
		flushSync();
		await expect.element(page.getByRole('heading', { name: en.videoSection })).toBeVisible();
		await commit(en.fieldVolume, '150');
		await commit(en.fieldFadeIn, '250');
		await commit(en.fieldFadeOut, '350');
		expect(findNode(editor.getState().document, nodeId)!.node).toMatchObject({ volume: 1.5, fadeInMs: 250, fadeOutMs: 350 });
		expect(labels(editor)).toEqual(['add-video', 'inspector-volume', 'inspector-fadeInMs', 'inspector-fadeOutMs']);
	});
});
