// CF-502: <CanvasForgeStage> and the hooks in headless Chromium (react-dom/client, StrictMode):
// editor lifecycle and WebGL cleanup, selection, timeline, onChange per transaction, controlled
// document swaps, keyboard, messages, and PNG / WebM / MP4 export through useExport.
import type { CFDocument, Editor } from '@canvasforge/editor';
import { Activity, act, createElement, StrictMode, type ReactElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { decodeExport } from '../../video/test/decode.js';
import { manualScheduler, noFonts, twoScenes } from './fixtures.js';
import {
	CanvasForgeStage,
	ja,
	useCuts,
	useEditor,
	useEditorSelector,
	useExport,
	useSelection,
	useTimeline,
	type CanvasForgeStageProps,
	type EditorModule,
	type ExportApi,
	type SelectionApi,
	type TimelineApi
} from '../src/index.js';
import { cleanup, countingRenderers, render } from './helpers.js';

// The stage loads the editor with `import()` on first mount. Load that module graph (Pixi, the exporters' entry
// points: many files for Vite to transform) once here, with its own timeout, so the tests time the stage's work
// and not a cold import, which takes over 10 s on a loaded CI runner (run 46949304431).
beforeAll(async () => {
	await import('@canvasforge/editor');
}, 120_000);

afterEach(async () => {
	await cleanup();
});

type StageProps = Omit<CanvasForgeStageProps, 'document'> & { document?: CFDocument };

/** A stage in StrictMode with a manual scheduler and no font loading; resolves once the editor runs. */
async function renderStage(props: StageProps = {}, strict = true) {
	const renderers = countingRenderers();
	const ready: Editor[] = [];
	const scheduler = manualScheduler();
	const doc = props.document ?? twoScenes();
	const make = (extra: StageProps = {}): ReactElement => {
		const stage = createElement(CanvasForgeStage, {
			fonts: noFonts,
			...props,
			...extra,
			document: extra.document ?? doc,
			options: { resolution: 1, scheduler, renderer: renderers.factory, ...props.options, ...extra.options },
			onReady: (editor: Editor) => {
				ready.push(editor);
				props.onReady?.(editor);
			}
		});
		return strict ? createElement(StrictMode, null, stage) : stage;
	};
	const rendered = await render(make());
	// The editor starts asynchronously: wait inside `act` so its state updates are flushed there.
	await act(async () => {
		await vi.waitFor(() => expect(ready.length).toBeGreaterThan(0), { timeout: 10_000 });
	});
	const editor = ready.at(-1) as Editor;
	await act(async () => editor.whenIdle());
	return { ...rendered, editor, ready, renderers, scheduler, doc, rerenderWith: (extra: StageProps) => rendered.rerender(make(extra)) };
}

function isDestroyed(editor: Editor): boolean {
	try {
		editor.getState();
		editor.renderer.stats();
		return false;
	} catch {
		return true;
	}
}

describe('CanvasForgeStage lifecycle (CF-502)', () => {
	it('creates one live editor under StrictMode and leaves no editor or WebGL renderer after unmount', async () => {
		const { container, editor, ready, renderers, unmount } = await renderStage();
		// StrictMode mounts, unmounts and mounts again: the editor of the discarded mount is destroyed as soon as it resolves.
		await vi.waitFor(() => expect(renderers.live()).toHaveLength(1));
		expect(ready.filter((e) => !isDestroyed(e))).toEqual([editor]);
		expect(container.querySelectorAll('canvas')).toHaveLength(1);
		expect(editor.canvas.parentElement?.hasAttribute('data-cf-react-mount')).toBe(true);
		const group = container.querySelector('[role="group"]') as HTMLElement;
		expect(group.getAttribute('aria-label')).toBe('Canvas preview: Red');
		expect(group.hasAttribute('aria-busy')).toBe(false);
		await unmount();
		expect(renderers.created.length).toBeGreaterThan(0);
		expect(renderers.live()).toEqual([]);
		for (const renderer of renderers.created) expect(() => renderer.stats()).toThrow('renderer destroyed');
		expect(isDestroyed(editor)).toBe(true);
		expect(document.querySelectorAll('canvas')).toHaveLength(0);
	});

	it('destroys an editor whose creation resolves after the stage unmounted', async () => {
		// The gate holds the renderer factory, so the stage unmounts while createEditor itself is pending.
		const counted = countingRenderers();
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => (release = resolve));
		let asked = 0;
		const rendered = await render(
			createElement(CanvasForgeStage, {
				document: twoScenes(),
				fonts: noFonts,
				options: {
					resolution: 1,
					scheduler: manualScheduler(),
					renderer: async (options) => {
						asked++;
						await gate;
						return counted.factory(options);
					}
				}
			})
		);
		await vi.waitFor(() => expect(asked).toBe(1), { timeout: 10_000 });
		await rendered.unmount();
		release();
		// The editor is created after unmount; the disposed effect must destroy it (and its WebGL renderer).
		await vi.waitFor(() => expect(counted.created).toHaveLength(1), { timeout: 10_000 });
		await vi.waitFor(() => expect(counted.live()).toEqual([]), { timeout: 2_000 });
		expect(() => counted.created[0]!.stats()).toThrow('renderer destroyed');
	});

	it('does not create an editor when the stage unmounted while the editor module loaded', async () => {
		const counted = countingRenderers();
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => (release = resolve));
		let creations = 0;
		const rendered = await render(
			createElement(CanvasForgeStage, {
				document: twoScenes(),
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler(), renderer: counted.factory },
				loadEditor: async (): Promise<EditorModule> => {
					const module = await import('@canvasforge/editor');
					await gate;
					return {
						createMemoryAssetLoader: module.createMemoryAssetLoader,
						createEditor: (options) => {
							creations++;
							return module.createEditor(options);
						}
					};
				}
			})
		);
		expect(rendered.container.querySelector('[role="status"]')?.textContent).toBe('Loading the editor…');
		await rendered.unmount();
		release();
		await gate;
		// Let the load continuation and anything it would start settle before counting.
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(creations).toBe(0);
		expect(counted.created).toEqual([]);
	});

	it('reports a failed start with an alert and onError', async () => {
		const errors: unknown[] = [];
		const rendered = await render(
			createElement(CanvasForgeStage, {
				document: { ...twoScenes(), scenes: [] },
				fonts: noFonts,
				onError: (error: unknown) => errors.push(error),
				options: { resolution: 1, scheduler: manualScheduler() }
			})
		);
		await act(async () => {
			await vi.waitFor(() => expect(errors).toHaveLength(1));
		});
		expect(rendered.container.querySelector('[role="alert"]')?.textContent).toMatch(/^The editor could not start: /u);
		expect(errors).toHaveLength(1);
	});

	it('uses the ja messages', async () => {
		const { container } = await renderStage({ messages: ja });
		expect(container.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('キャンバスのプレビュー: Red');
	});

	it('relabels an unnamed scene when the messages change while the editor state does not', async () => {
		const unnamed = twoScenes();
		unnamed.scenes[0] = { ...unnamed.scenes[0]!, name: '' };
		const stage = await renderStage({ document: unnamed });
		const group = stage.container.querySelector('[role="group"]') as HTMLElement;
		expect(group.getAttribute('aria-label')).toBe('Canvas preview: Scene 1');
		const state = stage.editor.getState();
		await stage.rerenderWith({ document: unnamed, messages: ja });
		expect(stage.editor.getState()).toBe(state);
		expect(group.getAttribute('aria-label')).toBe('キャンバスのプレビュー: シーン 1');
	});

	it('keeps the edited document when an <Activity> hides and shows the stage (effects re-run)', async () => {
		const initial = twoScenes();
		const changes: CFDocument[] = [];
		const renderers = countingRenderers();
		const ready: Editor[] = [];
		const make = (mode: 'visible' | 'hidden'): ReactElement =>
			createElement(
				Activity,
				{ mode },
				createElement(CanvasForgeStage, {
					// The uncontrolled pattern: the initial document is never updated, onChange only saves.
					document: initial,
					fonts: noFonts,
					onChange: (doc: CFDocument) => changes.push(doc),
					onReady: (editor: Editor) => ready.push(editor),
					options: { resolution: 1, scheduler: manualScheduler(), renderer: renderers.factory }
				})
			);
		const rendered = await render(make('visible'));
		await act(async () => {
			await vi.waitFor(() => expect(ready).toHaveLength(1), { timeout: 10_000 });
		});
		const first = ready[0]!;
		let textId = '';
		await act(async () => void (textId = first.insertElement('text')));
		expect(changes).toHaveLength(1);
		await rendered.rerender(make('hidden'));
		expect(isDestroyed(first)).toBe(true);
		await rendered.rerender(make('visible'));
		await act(async () => {
			await vi.waitFor(() => expect(ready).toHaveLength(2), { timeout: 10_000 });
		});
		const second = ready[1]!;
		await act(async () => second.whenIdle());
		// A new editor (history starts empty), but on the edited document, with no replacement and no report.
		expect(second.getState().document).toEqual(changes[0]);
		expect(second.getState().document.scenes[0]?.layers[0]?.children.some((node) => node.id === textId)).toBe(true);
		expect(changes).toHaveLength(1);
		expect(renderers.live()).toHaveLength(1);
		await rendered.unmount();
		expect(renderers.live()).toEqual([]);
	});
});

describe('hooks (CF-502)', () => {
	it('useEditorSelector runs a changed selector again although the editor state is the same', async () => {
		const state = { document: { ...twoScenes(), scenes: [{ ...twoScenes().scenes[0]!, id: 'a', name: 'A' }, { ...twoScenes().scenes[1]!, id: 'b', name: 'B' }] } };
		// A fake editor whose state never changes: only the selector's closure does.
		const editor = {
			getState: () => state,
			subscribe: (listener: (s: unknown) => void) => {
				listener(state);
				return () => undefined;
			}
		} as unknown as Editor;
		function View({ id }: { id: string }): ReactElement {
			const name = useEditorSelector((s) => s?.document.scenes.find((scene) => scene.id === id)?.name ?? null, editor);
			return createElement('output', null, name);
		}
		const rendered = await render(createElement(View, { id: 'a' }));
		const output = rendered.container.querySelector('output') as HTMLOutputElement;
		expect(output.textContent).toBe('A');
		await rendered.rerender(createElement(View, { id: 'b' }));
		expect(output.textContent).toBe('B');
		await rendered.rerender(createElement(View, { id: 'a' }));
		expect(output.textContent).toBe('A');
	});

	it('useEditor and useSelection follow the stage selection', async () => {
		const seen: { editor: Editor | null; selection: SelectionApi }[] = [];
		function Probe(): ReactElement {
			const editor = useEditor();
			const selection = useSelection();
			seen.push({ editor, selection });
			return createElement('output', { 'data-testid': 'sel' }, selection.ids.join(','));
		}
		const { container, editor } = await renderStage({ children: createElement(Probe) });
		const output = container.querySelector('output') as HTMLOutputElement;
		expect(seen.at(-1)?.editor).toBe(editor);
		expect(output.textContent).toBe('');
		await act(async () => void editor.select(['red-fill']));
		expect(output.textContent).toBe('red-fill');
		const renders = seen.length;
		// A playhead move does not re-render a selection-only component.
		await act(async () => editor.seek(100));
		expect(seen.length).toBe(renders);
		await act(async () => void seen.at(-1)?.selection.clear());
		expect(output.textContent).toBe('');
		let textId = '';
		await act(async () => void (textId = editor.insertElement('text')));
		expect(output.textContent).toBe(textId);
	});

	it('useTimeline plays, seeks and changes scenes', async () => {
		let timeline: TimelineApi | undefined;
		function Probe(): ReactElement {
			timeline = useTimeline();
			return createElement('output', null, `${timeline.timeMs}/${timeline.durationMs} ${timeline.activeSceneId} ${timeline.playing ? 'playing' : 'paused'}`);
		}
		const { container, scheduler } = await renderStage({ children: createElement(Probe) });
		const output = container.querySelector('output') as HTMLOutputElement;
		expect(output.textContent).toBe('0/2000 red paused');
		await act(async () => timeline?.seek(1500));
		expect(output.textContent).toBe('1500/2000 blue paused');
		await act(async () => timeline?.seek(0));
		await act(async () => timeline?.play());
		expect(output.textContent).toMatch(/ playing$/u);
		await act(async () => {
			scheduler.frame(1000);
			scheduler.frame(1250);
		});
		expect(timeline?.timeMs).toBe(250);
		await act(async () => timeline?.pause());
		expect(timeline?.playing).toBe(false);
		await act(async () => void timeline?.nextScene());
		expect(timeline?.activeSceneIndex).toBe(1);
		expect(timeline?.sceneCount).toBe(2);
		expect(timeline?.fps).toBe(30);
	});

	it('useCuts lists the storyboard cuts and follows the document', async () => {
		let cuts: readonly { sceneId: string; label: string }[] = [];
		function Probe(): ReactElement {
			cuts = useCuts();
			return createElement('span');
		}
		const { editor } = await renderStage({ children: createElement(Probe) });
		expect(cuts.map((cut) => [cut.sceneId, cut.label])).toEqual([
			['red', '1'],
			['blue', '2']
		]);
		await act(async () => void editor.commands.addScene());
		expect(cuts).toHaveLength(3);
	});
});

describe('document and onChange (CF-502)', () => {
	it('calls onChange once per transaction with the frozen document, and not for live drag updates', async () => {
		const changes: CFDocument[] = [];
		const { editor } = await renderStage({ onChange: (doc) => changes.push(doc) });
		// A stage drag of the full-canvas rect: its live updates are not reported, its commit is, once.
		const box = editor.overlay!.getBoundingClientRect();
		const scale = editor.getState().displayScale;
		const at = (x: number, y: number) => ({ x: box.left + x * scale, y: box.top + y * scale });
		const live: string[] = [];
		const off = editor.on('change', (_doc, _patches, source) => live.push(source));
		await act(async () => {
			const fire = (type: string, c: { x: number; y: number }) =>
				(type === 'pointerdown' ? (document.elementFromPoint(c.x, c.y) ?? editor.overlay!) : editor.overlay!).dispatchEvent(
					new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: c.x, clientY: c.y, pointerId: 7, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 })
				);
			fire('pointerdown', at(20, 20));
			for (let i = 1; i <= 4; i++) fire('pointermove', at(20 + i * 3, 20 + i * 2));
			fire('pointerup', at(32, 28));
		});
		off();
		expect(live.filter((source) => source === 'gesture').length).toBeGreaterThan(1);
		expect(editor.getState().selection).toEqual(['red-fill']);
		expect(changes).toHaveLength(1);
		expect(changes[0]?.scenes[0]?.layers[0]?.children[0]?.transform.x).toBeGreaterThan(0);
		await act(async () => void editor.insertElement('text'));
		expect(changes).toHaveLength(2);
		expect(changes[1]).toBe(editor.getState().document);
		expect(Object.isFrozen(changes[1])).toBe(true);
		// One transaction over several nodes is one call.
		await act(async () =>
			editor.commands.setNodesProps([
				{ id: 'red-fill', patch: { opacity: 0.5 } },
				{ id: changes[1]!.scenes[0]!.layers[0]!.children[1]!.id, patch: { opacity: 0.5 } }
			])
		);
		expect(changes).toHaveLength(3);
		await act(async () => void editor.undo());
		await act(async () => void editor.redo());
		expect(changes).toHaveLength(5);
	});

	it('leaves the host document unfrozen and does not replace when the host renders a reported document back', async () => {
		const initial = twoScenes();
		const changes: CFDocument[] = [];
		const stage = await renderStage({ document: initial, onChange: (doc) => changes.push(doc) });
		expect(Object.isFrozen(initial)).toBe(false);
		await act(async () => void stage.editor.insertElement('text'));
		await act(async () => void stage.editor.insertElement('rect'));
		// The host lags behind: it renders the first report, then the second.
		await stage.rerenderWith({ document: changes[0] });
		expect(stage.editor.getState().document).toBe(changes[1]);
		await stage.rerenderWith({ document: changes[1] });
		expect(stage.editor.getState().document).toBe(changes[1]);
		expect(stage.editor.getState().canUndo).toBe(true);
		expect(changes).toHaveLength(2);
	});

	it('replaces the editor document (history reset) and reports the frozen copy when the host passes a new one', async () => {
		const changes: CFDocument[] = [];
		const stage = await renderStage({ onChange: (doc) => changes.push(doc) });
		await act(async () => void stage.editor.insertElement('text'));
		expect(stage.editor.getState().canUndo).toBe(true);
		const swapped: CFDocument = { ...twoScenes(), id: 'swapped', title: 'Swapped', background: '#00ff00' };
		await stage.rerenderWith({ document: swapped });
		const state = stage.editor.getState();
		expect(state.document.id).toBe('swapped');
		expect(state.document).not.toBe(swapped);
		expect(Object.isFrozen(swapped)).toBe(false);
		expect(state.canUndo).toBe(false);
		// As the Svelte <Studio>: the swap is reported once, with the editor's frozen copy (an autosave host saves it).
		expect(changes).toHaveLength(2);
		expect(changes[1]).toBe(state.document);
		expect(Object.isFrozen(changes[1])).toBe(true);
		// The same object again is no change, and rendering the reported copy back is none either (no loop).
		await stage.rerenderWith({ document: swapped });
		await stage.rerenderWith({ document: changes[1] });
		expect(stage.editor.getState().document).toBe(state.document);
		expect(changes).toHaveLength(2);
		// Edits after the swap are reported again.
		await act(async () => void stage.editor.insertElement('text'));
		expect(changes).toHaveLength(3);
		expect(changes[2]?.id).toBe('swapped');
	});
});

describe('keyboard (CF-502)', () => {
	it('undoes with Ctrl+Z inside the stage and plays with Space on the stage', async () => {
		const { editor } = await renderStage();
		await act(async () => void editor.insertElement('text'));
		const overlay = editor.overlay as HTMLElement;
		overlay.focus();
		await act(async () => void overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })));
		expect(editor.getState().canUndo).toBe(false);
		expect(editor.getState().canRedo).toBe(true);
		const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
		await act(async () => void overlay.dispatchEvent(space));
		expect(space.defaultPrevented).toBe(true);
		expect(editor.getState().playing).toBe(true);
	});
});

describe('useExport (CF-502)', () => {
	function exportProbe(sink: { api?: ExportApi }): ReactElement {
		function Probe(): ReactElement {
			sink.api = useExport();
			return createElement('output', null, `${sink.api.running ?? 'idle'} ${sink.api.progress ?? '-'}`);
		}
		return createElement(Probe);
	}

	it('exports a PNG blob of the active scene', async () => {
		const sink: { api?: ExportApi } = {};
		const { container } = await renderStage({ children: exportProbe(sink) });
		let blob: Blob | undefined;
		await act(async () => {
			blob = await sink.api!.png();
		});
		expect(blob?.type).toBe('image/png');
		const bitmap = await createImageBitmap(blob as Blob);
		expect([bitmap.width, bitmap.height]).toEqual([64, 48]);
		bitmap.close();
		expect(container.querySelector('output')?.textContent).toBe('idle -');
	});

	it('exports a WebM and an MP4 of the whole document through the video exporter, with progress', async () => {
		const sink: { api?: ExportApi } = {};
		const { editor } = await renderStage({ children: exportProbe(sink) });
		// CI Chromium has no H.264 encoder; MP4 falls back to VP9 in MP4 and must still be supported.
		const mp4 = await editor.export.canVideo('mp4');
		expect(mp4.supported, mp4.reasons.join('; ')).toBe(true);
		for (const format of ['webm', 'mp4'] as const) {
			const fractions: number[] = [];
			let blob: Blob | null = null;
			await act(async () => {
				blob = await sink.api!.video({ format, onProgress: (p) => fractions.push(p.fraction) });
			});
			expect((blob as Blob | null)?.type).toMatch(format === 'webm' ? /^video\/webm/u : /^video\/mp4/u);
			expect(fractions.at(-1)).toBe(1);
			const decoded = await decodeExport(blob as unknown as Blob);
			expect(decoded.frames).toHaveLength(60);
			expect(decoded.videoCodec).toBe(format === 'webm' ? 'vp9' : mp4.videoCodec);
		}
		expect(sink.api?.running).toBeNull();
	}, 60_000);

	it('aborts a running video export, rejects a second export while one runs, and aborts on unmount', async () => {
		const sink: { api?: ExportApi } = {};
		const stage = await renderStage({ children: exportProbe(sink) });
		let outcome: Promise<string> | undefined;
		await act(async () => {
			outcome = sink.api!.video({ format: 'webm' }).then(
				() => 'resolved',
				(error: unknown) => (error as DOMException).name
			);
		});
		expect(sink.api?.running).toBe('video');
		await expect(sink.api!.png()).rejects.toMatchObject({ name: 'InvalidStateError' });
		await act(async () => {
			sink.api!.abort();
			expect(await outcome).toBe('AbortError');
		});
		expect(sink.api?.running).toBeNull();
		expect((sink.api?.error as DOMException).name).toBe('AbortError');
		// Unmounting mid-export aborts it.
		let late: Promise<string> | undefined;
		await act(async () => {
			late = sink.api!.video({ format: 'webm' }).then(
				() => 'resolved',
				(error: unknown) => (error as DOMException).name
			);
		});
		await stage.unmount();
		expect(await late).toBe('AbortError');
	}, 30_000);

	it('useExport does not let a prior aborted export clobber a new export after <Activity> hide/show or editor swap', async () => {
		let releaseOld: (() => void) | undefined;
		let releaseNew: (() => void) | undefined;
		let call = 0;
		const makeFakeEditor = (): Editor =>
			({
				export: {
					png: vi.fn(
						() =>
							new Promise<Blob>((resolve) => {
								call++;
								if (call === 1) releaseOld = () => resolve(new Blob(['old'], { type: 'image/png' }));
								else releaseNew = () => resolve(new Blob(['new'], { type: 'image/png' }));
							})
					)
				}
			}) as unknown as Editor;

		const sink: { api?: ExportApi } = {};
		function Harness({ editor }: { editor: Editor }) {
			sink.api = useExport(editor);
			return createElement('output', null, `${sink.api.running ?? 'idle'} ${sink.api.error ? 'err' : 'ok'}`);
		}
		const ed1 = makeFakeEditor();
		const ed2 = makeFakeEditor();
		const make = (mode: 'visible' | 'hidden', ed: Editor) => createElement(Activity, { mode }, createElement(Harness, { editor: ed }));
		const rendered = await render(make('visible', ed1));
		let oldExport: Promise<unknown> | undefined;
		await act(async () => {
			oldExport = sink.api!.png().catch((e: unknown) => e);
		});
		expect(sink.api?.running).toBe('png');
		// Hide Activity, show it again, and start a fresh export before the old one resolves.
		await rendered.rerender(make('hidden', ed1));
		await rendered.rerender(make('visible', ed1));
		let newExport: Promise<unknown> | undefined;
		await act(async () => {
			newExport = sink.api!.png();
		});
		expect(sink.api?.running).toBe('png');
		await act(async () => {
			releaseOld?.();
			await oldExport;
		});
		// Old aborted export settling must not clear running or set AbortError on the active export.
		expect(sink.api?.running).toBe('png');
		expect(sink.api?.error).toBeNull();
		await act(async () => {
			releaseNew?.();
			await newExport;
		});
		expect(sink.api?.running).toBeNull();
		// Swapping editor aborts the active export on cleanup.
		await act(async () => {
			oldExport = sink.api!.png().catch((e: unknown) => e);
		});
		await rendered.rerender(make('visible', ed2));
		expect(sink.api?.running).toBeNull();
	});

	it('onReady throwing cleans up the editor when onError is absent and ignores repeated Space keydown', async () => {
		const renderers = countingRenderers();
		let readyThrew = false;
		const rendered = await render(
			createElement(CanvasForgeStage, {
				document: twoScenes(),
				fonts: noFonts,
				onReady: () => {
					readyThrew = true;
					throw new Error('ready failed');
				},
				options: { resolution: 1, scheduler: manualScheduler(), renderer: renderers.factory }
			})
		);
		await act(async () => {
			await vi.waitFor(() => expect(readyThrew).toBe(true), { timeout: 10_000 });
		});
		expect(rendered.container.querySelector('[role="alert"]')?.textContent ?? '').toContain('ready failed');
		expect(renderers.live()).toEqual([]);
		await rendered.unmount();

		const stage = await renderStage();
		const overlay = stage.editor.overlay as unknown as HTMLElement;
		overlay.focus();
		overlay.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, repeat: true }));
		expect(stage.editor.getState().playing).toBe(false);
	});
});
