// CF-305: editor.export.video wiring with a fake media module and fake renderers: the snapshot it
// exports, the renderer of its own, held playback, one export at a time, and media turned off.
import type { CFDocument } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MediaModule } from '../src/index.js';
import { createEditor, type Editor } from '../src/index.js';
import { planExport } from '../../video/src/export.js';
import { doc, fakeRendererFactory, flush, manualScheduler, rect, scene, type FakeRenderer } from './helpers.js';

type ExportCall = { doc: CFDocument; options: Parameters<NonNullable<MediaModule['exportVideo']>>[1] };

/** A media module whose exportVideo waits until `finish()` and records what it was given. */
function fakeModule() {
	const calls: ExportCall[] = [];
	let finish: (blob: Blob) => void = () => undefined;
	let fail: (error: unknown) => void = () => undefined;
	const clockModes: string[] = [];
	const module: MediaModule = {
		createMediaPipeline: vi.fn() as never,
		probeVideo: vi.fn() as never,
		canExport: vi.fn(async (format, options) => ({ format, supported: true, videoCodec: 'vp9', audioCodec: options?.audio ? 'opus' : null, reasons: [] })) as never,
		exportVideo: vi.fn((document: CFDocument, options: ExportCall['options']) => {
			calls.push({ doc: document, options });
			// exportVideo holds the clock in manual mode itself (see @canvasforge/video).
			options.clock?.setMode('manual');
			clockModes.push(options.clock?.mode ?? 'none');
			return new Promise<Blob>((resolve, reject) => {
				finish = (blob) => {
					options.clock?.setMode('realtime');
					resolve(blob);
				};
				fail = (error) => {
					options.clock?.setMode('realtime');
					reject(error);
				};
			});
		}) as never
	};
	return { module, calls, clockModes, finish: (blob: Blob) => finish(blob), fail: (error: unknown) => fail(error) };
}

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

async function setup(media: false | (() => Promise<MediaModule>), document = doc([scene('a', 1000, [rect('r')]), scene('b', 1000)], { width: 321, height: 181 })) {
	const { factory, instances } = fakeRendererFactory();
	const editor = await createEditor({ document, assets: { loadBytes: () => Promise.reject(new Error('no assets')) }, fonts: { ensure: async () => {} }, resolution: 2, renderer: factory, scheduler: manualScheduler(), media });
	editors.push(editor);
	return { editor, instances };
}

describe('editor.export.video (CF-305)', () => {
	it('exports a snapshot with a renderer of its own while playback is held, then releases everything', async () => {
		const fake = fakeModule();
		const { editor, instances } = await setup(async () => fake.module);
		expect(editor.export.videoAvailable).toBe(true);
		editor.play();
		expect(editor.getState().playing).toBe(true);
		const promise = editor.export.video({ format: 'webm', fps: 24 });
		expect(editor.getState()).toMatchObject({ playing: false, exportingVideo: true });
		await flush();
		await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
		const call = fake.calls[0] as ExportCall;
		const before = editor.store.get();
		expect(call.doc).toBe(before);
		expect(call.options).toMatchObject({ format: 'webm', fps: 24 });
		expect(call.options.clock).toBe(editor.clock);
		expect(fake.clockModes).toEqual(['manual']);
		// A renderer of its own at the document size rounded down to even, resolution 1.
		const exportRenderer = instances[1] as FakeRenderer;
		expect(call.options.renderer).toBe(exportRenderer);
		expect(exportRenderer.options).toMatchObject({ width: 320, height: 180, resolution: 1 });
		expect(exportRenderer.calls[0]).toEqual({ kind: 'setDocument', doc: before });
		// Playback stays held, edits still work and do not reach the exported document.
		editor.play();
		expect(editor.getState().playing).toBe(false);
		editor.commands.addScene();
		expect(editor.store.get()).not.toBe(before);
		expect(call.doc.scenes).toHaveLength(2);
		// One export at a time.
		await expect(editor.export.video({ format: 'mp4' })).rejects.toMatchObject({ code: 'busy' });
		const blob = new Blob(['video'], { type: 'video/webm' });
		fake.finish(blob);
		await expect(promise).resolves.toBe(blob);
		expect(exportRenderer.destroyed).toBe(true);
		expect(editor.getState().exportingVideo).toBe(false);
		expect(editor.clock.mode).toBe('realtime');
		editor.play();
		expect(editor.getState().playing).toBe(true);
	});

	it('passes template preview values to its renderer and releases it when the export fails', async () => {
		const fake = fakeModule();
		const document = doc([scene('a', 1000, [rect('r')])], { variables: { title: { type: 'text', default: 'x' } } });
		const { editor, instances } = await setup(async () => fake.module, document);
		editor.setTemplatePreview({ title: 'Hello' });
		const promise = editor.export.video({ format: 'webm' });
		await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
		const exportRenderer = instances[1] as FakeRenderer;
		expect(exportRenderer.templateValues()).toEqual({ title: 'Hello' });
		expect(fake.calls[0]?.options).not.toHaveProperty('variables');
		fake.fail(new DOMException('stopped', 'AbortError'));
		await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
		expect(exportRenderer.destroyed).toBe(true);
		expect(editor.getState().exportingVideo).toBe(false);
	});

	it('asks canExport about the document size, frame rate and audio', async () => {
		const fake = fakeModule();
		const { editor } = await setup(async () => fake.module);
		await expect(editor.export.canVideo('mp4')).resolves.toMatchObject({ supported: true, audioCodec: null });
		expect(fake.module.canExport).toHaveBeenCalledWith('mp4', { width: 321, height: 181, fps: 30, audio: false });
	});

	it('checks the options and limits before it creates a renderer, and aborts a target it will not use', async () => {
		const fake = fakeModule();
		fake.module.planExport = planExport;
		const { editor, instances } = await setup(async () => fake.module);
		await expect(editor.export.video({ format: 'webm', width: 7680, height: 4320 })).rejects.toMatchObject({ code: 'too_large' });
		await expect(editor.export.video({ format: 'webm', width: Number.NaN })).rejects.toMatchObject({ code: 'invalid' });
		await expect(editor.export.video({ format: 'webm', videoBitrate: 1.5 })).rejects.toMatchObject({ code: 'invalid' });
		await expect(editor.export.video({ format: 'webm', limits: { maxDurationMs: 500 } })).rejects.toMatchObject({ code: 'too_long' });
		// Too large to build in memory and no target: refused up front too.
		await expect(editor.export.video({ format: 'webm', limits: { streamThresholdBytes: 10 } })).rejects.toMatchObject({ code: 'too_large' });
		// Only the stage renderer was ever created, and exportVideo never ran.
		expect(instances).toHaveLength(1);
		expect(fake.calls).toHaveLength(0);
		expect(editor.getState().exportingVideo).toBe(false);
		// planVideo reports what video would write, and whether it needs a target.
		await expect(editor.export.planVideo({ format: 'webm', fps: 10, limits: { streamThresholdBytes: 10 } })).resolves.toMatchObject({ width: 320, height: 180, framesTotal: 20, needsTarget: true });
		// A target passed to an export that is refused is aborted, not left open.
		const events: string[] = [];
		const target = new WritableStream({ close: () => void events.push('close'), abort: () => void events.push('abort') });
		await expect(editor.export.video({ format: 'webm', width: 7680, height: 4320, target })).rejects.toMatchObject({ code: 'too_large' });
		expect(events).toEqual(['abort']);
	});

	it('aborts a running export on destroy() and when the caller aborts', async () => {
		const signals: AbortSignal[] = [];
		const module: MediaModule = {
			createMediaPipeline: vi.fn() as never,
			probeVideo: vi.fn() as never,
			canExport: vi.fn() as never,
			exportVideo: vi.fn((_doc: CFDocument, options: { signal?: AbortSignal }) => {
				const signal = options.signal as AbortSignal;
				signals.push(signal);
				return new Promise<Blob>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
			}) as never
		};
		const { editor, instances } = await setup(async () => module);
		const caller = new AbortController();
		const first = editor.export.video({ format: 'webm', signal: caller.signal });
		await vi.waitFor(() => expect(signals).toHaveLength(1));
		caller.abort();
		await expect(first).rejects.toMatchObject({ name: 'AbortError' });
		expect((instances[1] as FakeRenderer).destroyed).toBe(true);
		const second = editor.export.video({ format: 'webm' });
		await vi.waitFor(() => expect(signals).toHaveLength(2));
		expect(signals[1]?.aborted).toBe(false);
		editor.destroy();
		expect(signals[1]?.aborted).toBe(true);
		await expect(second).rejects.toMatchObject({ name: 'AbortError' });
		expect((instances[2] as FakeRenderer).destroyed).toBe(true);
	});

	it('rejects with code unsupported when media is off or the module has no export', async () => {
		const off = await setup(false);
		expect(off.editor.export.videoAvailable).toBe(false);
		await expect(off.editor.export.video({ format: 'webm' })).rejects.toMatchObject({ code: 'unsupported' });
		await expect(off.editor.export.canVideo('webm')).rejects.toMatchObject({ code: 'unsupported' });
		expect(off.editor.getState().exportingVideo).toBe(false);
		const bare = await setup(async () => ({ createMediaPipeline: vi.fn() as never, probeVideo: vi.fn() as never }));
		await expect(bare.editor.export.video({ format: 'webm' })).rejects.toMatchObject({ code: 'unsupported' });
		const broken = await setup(() => Promise.reject(new Error('chunk failed')));
		await expect(broken.editor.export.video({ format: 'webm' })).rejects.toMatchObject({ code: 'unsupported' });
	});
});
