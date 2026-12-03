import { CommandError, setNodeProps, type CFDocument } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_ZOOM, MIN_ZOOM, createEditor, type EditorState } from '../src/editor.js';
import { doc, fakeRendererFactory, flush, makeEditor, scene, threeScenes, type Harness } from './helpers.js';

const live: Harness[] = [];

async function setup(...args: Parameters<typeof makeEditor>): Promise<Harness> {
	const harness = await makeEditor(...args);
	live.push(harness);
	return harness;
}

afterEach(() => {
	for (const { editor } of live.splice(0)) editor.destroy();
	vi.restoreAllMocks();
});

describe('createEditor', () => {
	it('starts in edit mode on the first scene and draws it once', async () => {
		const { editor, fake } = await setup();
		expect(fake.options).toMatchObject({ width: 64, height: 48, resolution: 1 });
		expect(fake.calls[0]).toEqual({ kind: 'setDocument', doc: editor.store.get() });
		const state = editor.getState();
		expect(state).toMatchObject({
			activeSceneId: 's1',
			activeSceneIndex: 0,
			mode: 'edit',
			timeMs: 0,
			sceneLocalMs: 0,
			zoom: 'fit',
			displayScale: 1,
			canUndo: false,
			canRedo: false,
			playing: false,
			durationMs: 3500,
			revision: 0
		});
		expect(state.document).toBe(editor.store.get());
		expect(editor.clock.mode).toBe('realtime');
		expect(editor.clock.durationMs).toBe(3500);
		await editor.whenIdle();
		expect(fake.renders()).toEqual([{ kind: 'renderScene', sceneId: 's1', localMs: 0, hideGuides: false }]);
		expect(fake.fakeCanvas.style).toMatchObject({ width: '64px', height: '48px', display: 'block' });
	});

	it('rejects a document without scenes and an invalid resolution', async () => {
		const { factory, instances } = fakeRendererFactory();
		const base = { assets: { loadBytes: () => Promise.reject(new Error('none')) }, renderer: factory };
		await expect(createEditor({ ...base, document: doc([]) })).rejects.toThrow('at least one scene');
		await expect(createEditor({ ...base, document: threeScenes(), resolution: 0 })).rejects.toThrow('resolution');
		expect(instances).toHaveLength(0);
	});

	it('passes the resolution, fonts and measurer to the renderer factory', async () => {
		const fonts = { ensure: async () => {} };
		const measurer = { measure: () => ({ width: 1, ascent: 1, descent: 0 }) } as never;
		const { fake } = await setup(threeScenes(), { resolution: 2, fonts, measurer });
		expect(fake.options.resolution).toBe(2);
		expect(fake.options.fonts).toBe(fonts);
		expect(fake.options.measurer).toBe(measurer);
		// Opaque canvas: the Studio README says 3D transitions show black behind their faces.
		expect(fake.options.transparent).toBeUndefined();
	});
});

describe('subscribe and events', () => {
	it('follows the Svelte store contract and bumps the revision once per change', async () => {
		const { editor } = await setup();
		const seen: EditorState[] = [];
		const unsubscribe = editor.subscribe((state) => seen.push(state));
		expect(seen).toEqual([editor.getState()]);
		editor.seek(1500);
		expect(seen).toHaveLength(2);
		expect(seen[1]).toBe(editor.getState());
		expect(seen[1]).toMatchObject({ revision: 1, timeMs: 1500, activeSceneId: 's2', sceneLocalMs: 500 });
		expect(Object.isFrozen(seen[1])).toBe(true);
		unsubscribe();
		unsubscribe();
		editor.seek(0);
		expect(seen).toHaveLength(2);
	});

	it('emits scene and time events; the same listener added twice is called twice', async () => {
		const { editor } = await setup();
		const scenes: [string, number][] = [];
		const times: number[] = [];
		const onScene = (id: string, index: number) => scenes.push([id, index]);
		const offA = editor.on('scene', onScene);
		const offB = editor.on('scene', onScene);
		editor.on('time', (ms) => times.push(ms));
		editor.seek(1000);
		expect(scenes).toEqual([
			['s2', 1],
			['s2', 1]
		]);
		offA();
		offA();
		editor.seek(3200);
		expect(scenes.slice(2)).toEqual([['s3', 2]]);
		offB();
		editor.seek(0);
		expect(scenes).toHaveLength(3);
		expect(times).toEqual([1000, 3200, 0]);
	});

	it('emits change with the store patches and source', async () => {
		const { editor } = await setup();
		const changes: string[] = [];
		editor.on('change', (document, patches, source) => changes.push(`${source}:${patches.length}:${document === editor.store.get()}`));
		editor.commands.renameScene('s1', 'Intro');
		editor.undo();
		editor.redo();
		editor.replaceDocument(threeScenes());
		expect(changes).toEqual(['transact:1:true', 'undo:1:true', 'redo:1:true', 'replace:1:true']);
	});

	it('routes listener errors to error listeners, and to console.error without one', async () => {
		const { editor } = await setup();
		const errors: unknown[] = [];
		const boom = new Error('listener boom');
		editor.on('time', () => {
			throw boom;
		});
		const off = editor.on('error', (error) => errors.push(error));
		editor.seek(10);
		expect(errors).toEqual([boom]);
		off();
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		editor.seek(20);
		expect(spy).toHaveBeenCalledWith('[@canvasforge/editor]', boom);
		expect(editor.getState().timeMs).toBe(20);
	});
});

describe('playhead and scenes', () => {
	it('derives the active scene from the playhead (boundaries belong to the next scene, the end to the last)', async () => {
		const { editor } = await setup();
		const at = (ms: number) => {
			editor.seek(ms);
			const { activeSceneId, sceneLocalMs, timeMs } = editor.getState();
			return [activeSceneId, sceneLocalMs, timeMs];
		};
		expect(at(999)).toEqual(['s1', 999, 999]);
		expect(at(1000)).toEqual(['s2', 0, 1000]);
		expect(at(2999.5)).toEqual(['s2', 1999.5, 2999.5]);
		expect(at(3000)).toEqual(['s3', 0, 3000]);
		expect(at(99999)).toEqual(['s3', 500, 3500]);
		expect(at(-5)).toEqual(['s1', 0, 0]);
		expect(() => editor.seek(Number.NaN)).toThrow(RangeError);
	});

	it('selectScene seeks to the scene start; next/previous stop at the ends', async () => {
		const { editor } = await setup();
		editor.seek(500);
		editor.selectScene('s3');
		expect(editor.getState()).toMatchObject({ activeSceneId: 's3', activeSceneIndex: 2, timeMs: 3000, sceneLocalMs: 0 });
		expect(editor.nextScene()).toBe(false);
		expect(editor.previousScene()).toBe(true);
		expect(editor.getState()).toMatchObject({ activeSceneId: 's2', timeMs: 1000 });
		expect(editor.previousScene()).toBe(true);
		expect(editor.previousScene()).toBe(false);
		expect(editor.getState().activeSceneId).toBe('s1');
		expect(() => editor.selectScene('nope')).toThrow(CommandError);
	});

	it('draws the active scene at its local time while paused', async () => {
		const { editor, fake } = await setup();
		await editor.whenIdle();
		editor.seek(1250);
		await editor.whenIdle();
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderScene', sceneId: 's2', localMs: 250, hideGuides: false });
	});

	it('plays through the scheduler, switches scenes and stops at the end', async () => {
		const { editor, fake, scheduler } = await setup();
		const scenes: string[] = [];
		editor.on('scene', (id) => scenes.push(id));
		editor.play();
		expect(editor.getState()).toMatchObject({ mode: 'play', playing: true });
		scheduler.frame(100); // anchors, time does not move
		expect(editor.getState().timeMs).toBe(0);
		scheduler.frame(600);
		await editor.whenIdle();
		expect(editor.getState()).toMatchObject({ timeMs: 500, activeSceneId: 's1', mode: 'play' });
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderAt', ms: 500, hideGuides: true });
		scheduler.frame(1300);
		await editor.whenIdle();
		expect(editor.getState()).toMatchObject({ timeMs: 1200, activeSceneId: 's2', activeSceneIndex: 1, sceneLocalMs: 200 });
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderAt', ms: 1200, hideGuides: true });
		scheduler.frame(9999);
		await editor.whenIdle();
		expect(editor.getState()).toMatchObject({ timeMs: 3500, activeSceneId: 's3', mode: 'edit', playing: false, sceneLocalMs: 500 });
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderScene', sceneId: 's3', localMs: 500, hideGuides: false });
		expect(scenes).toEqual(['s2', 's3']);
		expect(scheduler.pending).toBe(0);
		// Playing again from the end restarts at 0.
		editor.play();
		expect(editor.getState()).toMatchObject({ timeMs: 0, activeSceneId: 's1', playing: true });
	});

	it('pause keeps the playhead; togglePlay alternates; seeking to the end while playing pauses', async () => {
		const { editor, scheduler } = await setup();
		editor.togglePlay();
		scheduler.frame(0);
		scheduler.frame(250);
		editor.togglePlay();
		expect(editor.getState()).toMatchObject({ playing: false, mode: 'edit', timeMs: 250 });
		scheduler.frame(2000);
		expect(editor.getState().timeMs).toBe(250);
		editor.play();
		editor.seek(3500);
		expect(editor.getState()).toMatchObject({ playing: false, timeMs: 3500 });
		editor.pause();
		expect(editor.getState().playing).toBe(false);
	});

	it('selecting a scene while playing keeps playing from its start', async () => {
		const { editor, scheduler } = await setup();
		editor.play();
		scheduler.frame(0);
		editor.selectScene('s2');
		scheduler.frame(100);
		expect(editor.getState()).toMatchObject({ playing: true, activeSceneId: 's2', timeMs: 1100 });
	});
});

describe('render coalescing', () => {
	it('keeps at most one render in flight and one pending; the pending one draws the latest view', async () => {
		const { editor, fake } = await setup();
		await editor.whenIdle();
		fake.manual = true;
		const before = fake.renders().length;
		editor.seek(100);
		await flush();
		for (let ms = 200; ms <= 2500; ms += 100) editor.seek(ms);
		await flush();
		expect(fake.inFlight).toBe(1);
		expect(fake.renders().length - before).toBe(1);
		fake.settle();
		await flush();
		expect(fake.renders().length - before).toBe(2);
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderScene', sceneId: 's2', localMs: 1500, hideGuides: false });
		fake.settle();
		await editor.whenIdle();
		expect(fake.maxInFlight).toBe(1);
		expect(fake.renders().length - before).toBe(2);
	});

	it('does not queue renders unboundedly during playback', async () => {
		const { editor, fake, scheduler } = await setup();
		await editor.whenIdle();
		fake.manual = true;
		const before = fake.renders().length;
		editor.play();
		scheduler.frame(0);
		await flush();
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderAt', ms: 0, hideGuides: true });
		for (let now = 16; now < 1000; now += 16) {
			scheduler.frame(now);
			await flush();
		}
		expect(fake.inFlight).toBe(1);
		expect(fake.renders().length - before).toBe(1);
		fake.settle();
		await flush();
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderAt', ms: editor.getState().timeMs, hideGuides: true });
		fake.settle();
		await editor.whenIdle();
		expect(fake.maxInFlight).toBe(1);
		expect(fake.renders().length - before).toBe(2);
	});

	it('reports render failures through error events and keeps rendering', async () => {
		const { editor, fake } = await setup();
		await editor.whenIdle();
		const errors: unknown[] = [];
		editor.on('error', (error) => errors.push(error));
		const failure = new Error('gpu on fire');
		fake.failNext = failure;
		editor.seek(1500);
		await editor.whenIdle();
		expect(errors).toEqual([failure]);
		editor.seek(1600);
		await editor.whenIdle();
		expect(fake.renders().at(-1)).toMatchObject({ kind: 'renderScene', localMs: 600 });
		expect(errors).toHaveLength(1);
	});
});

describe('document sync', () => {
	it('sends store patches to applyPatches and replacements to setDocument', async () => {
		const { editor, fake } = await setup();
		setNodeProps(editor.store, 'a', { opacity: 0.5 });
		const patchCall = fake.calls.findLast((call) => call.kind === 'applyPatches');
		expect(patchCall).toMatchObject({ kind: 'applyPatches', doc: editor.store.get() });
		const next = threeScenes();
		editor.replaceDocument(next);
		expect(fake.calls.findLast((call) => call.kind === 'setDocument')).toEqual({ kind: 'setDocument', doc: editor.store.get() });
		expect(() => editor.replaceDocument(doc([]))).toThrow('at least one scene');
	});

	it('keeps the active scene and its local time when durations change; the clock follows', async () => {
		const { editor } = await setup();
		editor.seek(1500); // s2 @ 500
		editor.commands.setSceneDuration('s1', 3000);
		expect(editor.getState()).toMatchObject({ activeSceneId: 's2', sceneLocalMs: 500, timeMs: 3500, durationMs: 5500 });
		expect(editor.clock.durationMs).toBe(5500);
		editor.commands.setSceneDuration('s2', 400);
		expect(editor.getState()).toMatchObject({ activeSceneId: 's2', sceneLocalMs: 399, timeMs: 3399, durationMs: 3900 });
		editor.commands.moveScene('s2', 0);
		expect(editor.getState()).toMatchObject({ activeSceneId: 's2', activeSceneIndex: 0, sceneLocalMs: 399, timeMs: 399 });
	});

	it('pauses (and publishes it) when a store change parks a playing playhead on the new end', async () => {
		const { editor, scheduler, fake } = await setup();
		editor.selectScene('s3');
		editor.seek(3400);
		editor.play();
		scheduler.frame(0);
		scheduler.frame(50);
		expect(editor.getState()).toMatchObject({ playing: true, timeMs: 3450 });
		editor.commands.setSceneDuration('s3', 200);
		scheduler.frame(60);
		scheduler.frame(70);
		expect(editor.clock.playing).toBe(false);
		expect(editor.getState()).toMatchObject({ playing: false, mode: 'edit', activeSceneId: 's3', sceneLocalMs: 200, timeMs: 3200, durationMs: 3200 });
		await editor.whenIdle();
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderScene', sceneId: 's3', localMs: 200, hideGuides: false });
		// Toggling now plays (from 0); it does not need a pause first.
		editor.togglePlay();
		expect(editor.getState()).toMatchObject({ playing: true, timeMs: 0 });
	});

	it('commands run from a change listener select their scene once the queued change arrives', async () => {
		const { editor } = await setup();
		let added: string | undefined;
		let duplicated: string | undefined;
		const errors: unknown[] = [];
		editor.on('error', (error) => errors.push(error));
		editor.on('change', (_doc, _patches, source) => {
			if (source !== 'transact') return;
			if (added === undefined) added = editor.commands.addScene();
			else if (duplicated === undefined) duplicated = editor.commands.duplicateScene();
		});
		editor.commands.renameScene('s1', 'First');
		expect(errors).toEqual([]);
		expect(editor.getState().document.scenes.map((s) => s.id)).toEqual(['s1', added, duplicated, 's2', 's3']);
		expect(editor.getState()).toMatchObject({ activeSceneId: duplicated, activeSceneIndex: 2, sceneLocalMs: 0, timeMs: 4000 });
		expect(() => editor.selectScene('missing')).toThrow(CommandError);
	});

	it('replaceDocument keeps the active scene by id, otherwise by clamped index', async () => {
		const { editor } = await setup();
		editor.selectScene('s3');
		editor.replaceDocument(doc([scene('x', 1000), scene('s3', 800), scene('y', 1000)]));
		expect(editor.getState()).toMatchObject({ activeSceneId: 's3', activeSceneIndex: 1, timeMs: 1000 });
		editor.replaceDocument(doc([scene('p', 1000), scene('q', 1000)]));
		expect(editor.getState()).toMatchObject({ activeSceneId: 'q', activeSceneIndex: 1, sceneLocalMs: 0, durationMs: 2000, canUndo: false });
	});

	it('resizes the renderer and canvas to the active scene size', async () => {
		const { editor, fake } = await setup(doc([scene('s1', 1000), scene('s2', 1000, [], { width: 32, height: 96 })]));
		editor.setZoom(2);
		editor.selectScene('s2');
		expect(fake.fakeCanvas.style).toMatchObject({ width: '64px', height: '192px' });
		await editor.whenIdle();
		expect(fake.calls.filter((call) => call.kind === 'resize')).toEqual([{ kind: 'resize', width: 32, height: 96 }]);
		editor.selectScene('s1');
		await editor.whenIdle();
		expect(fake.calls.filter((call) => call.kind === 'resize').at(-1)).toEqual({ kind: 'resize', width: 64, height: 48 });
		expect(fake.fakeCanvas.style).toMatchObject({ width: '128px', height: '96px' });
	});
});

describe('zoom', () => {
	it('clamps numbers to the zoom range and rejects invalid values', async () => {
		const { editor, fake } = await setup();
		editor.setZoom(0.5);
		expect(editor.getState()).toMatchObject({ zoom: 0.5, displayScale: 0.5 });
		expect(fake.fakeCanvas.style).toMatchObject({ width: '32px', height: '24px' });
		editor.setZoom(100);
		expect(editor.getState().zoom).toBe(MAX_ZOOM);
		editor.setZoom(0.001);
		expect(editor.getState().zoom).toBe(MIN_ZOOM);
		editor.setZoom('fit');
		// No mount: fit falls back to the last scale.
		expect(editor.getState().zoom).toBe('fit');
		expect(() => editor.setZoom(0)).toThrow(RangeError);
		expect(() => editor.setZoom(Number.NaN)).toThrow(RangeError);
		expect(() => editor.setZoom('wide' as never)).toThrow(RangeError);
	});
});

describe('history', () => {
	it('external history: undo/redo are no-ops returning false', async () => {
		const { editor } = await setup(threeScenes(), { history: 'external' });
		editor.commands.renameScene('s1', 'Hello');
		expect(editor.getState().canUndo).toBe(false);
		expect(editor.undo()).toBe(false);
		expect(editor.commands.undo()).toBe(false);
		expect(editor.redo()).toBe(false);
		expect(editor.store.get().scenes[0]?.name).toBe('Hello');
	});

	it('canUndo / canRedo follow the store', async () => {
		const { editor } = await setup();
		editor.commands.renameScene('s1', 'A');
		expect(editor.getState()).toMatchObject({ canUndo: true, canRedo: false });
		editor.undo();
		expect(editor.getState()).toMatchObject({ canUndo: false, canRedo: true });
	});
});

describe('export (RF-11: PNG and JSON)', () => {
	it('png draws the requested scene with guides hidden, extracts at scene px, then redraws the stage', async () => {
		const { editor, fake } = await setup(threeScenes(), { resolution: 2 });
		editor.seek(1500);
		await editor.whenIdle();
		const blob = await editor.export.png();
		expect(blob.type).toBe('image/png');
		const tail = fake.calls.slice(-2);
		expect(tail).toEqual([
			{ kind: 'renderScene', sceneId: 's2', localMs: 500, hideGuides: true, camera: true },
			{ kind: 'extract', format: 'png', scale: 0.5 }
		]);
		await editor.whenIdle();
		expect(fake.renders().at(-1)).toEqual({ kind: 'renderScene', sceneId: 's2', localMs: 500, hideGuides: false });
		const jpeg = await editor.export.png({ sceneId: 's3', scale: 4, format: 'jpeg' });
		expect(jpeg.type).toBe('image/jpeg');
		expect(fake.calls.slice(-2)).toEqual([
			{ kind: 'renderScene', sceneId: 's3', localMs: 0, hideGuides: true, camera: true },
			{ kind: 'extract', format: 'jpeg', scale: 2 }
		]);
	});

	it('png rejects an unknown scene or scale without throwing synchronously', async () => {
		const { editor } = await setup();
		await expect(editor.export.png({ sceneId: 'nope' })).rejects.toMatchObject({ code: 'not_found' });
		await expect(editor.export.png({ scale: 0 })).rejects.toThrow('scale');
		await expect(editor.export.png({ atMs: -1 })).rejects.toThrow('atMs');
		await expect(editor.export.png({ atMs: Number.NaN })).rejects.toThrow('atMs');
	});

	it('png draws a scene at atMs (CF-501), clamped to the scene duration', async () => {
		const { editor, fake } = await setup(threeScenes());
		editor.seek(1500);
		await editor.whenIdle();
		await editor.export.png({ sceneId: 's2', atMs: 250 });
		expect(fake.calls.filter((call) => call.kind === 'renderScene').at(-1)).toEqual({ kind: 'renderScene', sceneId: 's2', localMs: 250, hideGuides: true, camera: true });
		await editor.export.png({ sceneId: 's3', atMs: 99_999 });
		const s3 = editor.getState().document.scenes.find((scene) => scene.id === 's3')!;
		expect(fake.calls.filter((call) => call.kind === 'renderScene').at(-1)).toEqual({ kind: 'renderScene', sceneId: 's3', localMs: s3.durationMs, hideGuides: true, camera: true });
	});

	it('png of a scene with another size resizes for the export and back for the stage', async () => {
		const { editor, fake } = await setup(doc([scene('s1', 1000), scene('big', 1000, [], { width: 128, height: 128 })]));
		await editor.whenIdle();
		await editor.export.png({ sceneId: 'big' });
		await editor.whenIdle();
		expect(fake.calls.filter((call) => call.kind === 'resize')).toEqual([
			{ kind: 'resize', width: 128, height: 128 },
			{ kind: 'resize', width: 64, height: 48 }
		]);
		expect(fake.renders().at(-1)).toMatchObject({ kind: 'renderScene', sceneId: 's1' });
	});

	it('json is the current document with 2-space indentation', async () => {
		const { editor } = await setup();
		editor.commands.renameScene('s2', 'Middle');
		expect(editor.export.json()).toBe(JSON.stringify(editor.store.get(), null, 2));
		expect((JSON.parse(editor.export.json()) as CFDocument).scenes[1]?.name).toBe('Middle');
	});
});

describe('destroy', () => {
	it('is idempotent and releases everything', async () => {
		const { editor, fake, scheduler } = await setup();
		const seen: EditorState[] = [];
		editor.subscribe((state) => seen.push(state));
		editor.play();
		fake.manual = true;
		scheduler.frame(0);
		scheduler.frame(100);
		editor.destroy();
		editor.destroy();
		expect(fake.destroyed).toBe(true);
		expect(fake.fakeCanvas.removed).toBeGreaterThanOrEqual(1);
		expect(editor.clock.playing).toBe(false);
		expect(scheduler.pending).toBe(0);
		const count = seen.length;
		editor.store.transact('x', (draft) => {
			draft.title = 'after';
		});
		expect(seen).toHaveLength(count);
		expect(() => editor.seek(0)).toThrow('editor destroyed');
		expect(() => editor.commands.addScene()).toThrow('editor destroyed');
		await expect(editor.export.png()).rejects.toThrow('editor destroyed');
		live.splice(0);
	});
});

describe('smart-guide snapping without a mount (CF-202)', () => {
	it('is on by default; setSnapping publishes before the interaction exists', async () => {
		const { editor } = await setup();
		expect(editor.getState().snapping).toBe(true);
		const seen: boolean[] = [];
		editor.subscribe((state) => seen.push(state.snapping));
		editor.setSnapping(false);
		editor.setSnapping(false);
		expect(editor.getState().snapping).toBe(false);
		editor.setSnapping(true);
		expect(seen).toEqual([true, false, true]);
	});

	it('starts off with snapping: false (or interaction.smartGuides: false); snapping wins over smartGuides', async () => {
		expect((await setup(undefined, { snapping: false })).editor.getState().snapping).toBe(false);
		expect((await setup(undefined, { interaction: { smartGuides: false } })).editor.getState().snapping).toBe(false);
		expect((await setup(undefined, { snapping: true, interaction: { smartGuides: false } })).editor.getState().snapping).toBe(true);
	});

	it('setSnapping throws after destroy', async () => {
		const { editor } = await setup();
		editor.destroy();
		expect(() => editor.setSnapping(false)).toThrow('editor destroyed');
	});
});

describe('stage interaction without a mount (CF-201)', () => {
	it('has no interaction, an empty selection and passes every key through', async () => {
		const { editor } = await setup();
		expect(editor.interaction).toBeNull();
		expect(editor.overlay).toBeNull();
		expect(editor.getState()).toMatchObject({ selection: [], enteredGroupId: null, tool: 'select' });
		const event = { key: 'a', ctrlKey: true, preventDefault: vi.fn() };
		expect(editor.handleKeydown(event)).toBe(false);
		expect(event.preventDefault).not.toHaveBeenCalled();
		// Undo and redo behave as before (no drag to cancel).
		expect(editor.undo()).toBe(false);
		expect(editor.redo()).toBe(false);
	});
});

describe('crop without a mount (CF-203)', () => {
	function photoDocument(): CFDocument {
		const base = threeScenes();
		const image = {
			id: 'img',
			type: 'image' as const,
			visible: true,
			locked: false,
			transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			opacity: 1,
			assetId: 'photo',
			width: 32,
			height: 32,
			fit: 'cover' as const,
			crop: { x: 0.25, y: 0, w: 0.5, h: 1 }
		};
		return {
			...base,
			assets: { photo: { id: 'photo', kind: 'image', src: 'asset:photo.png', mime: 'image/png', width: 64, height: 32 } },
			scenes: [{ ...base.scenes[0]!, layers: [{ ...base.scenes[0]!.layers[0]!, children: [image] }] }, ...base.scenes.slice(1)]
		};
	}

	it('has no crop mode without an interaction, but resetCrop(id) still removes a crop in one "crop" entry', async () => {
		const { editor } = await setup(photoDocument());
		expect(editor.getState()).toMatchObject({ tool: 'select', cropTarget: null });
		expect(editor.beginCrop('img')).toBe(false);
		expect(editor.endCrop()).toBe(false);
		expect(editor.resetCrop()).toBe(false);
		expect(editor.resetCrop('img')).toBe(true);
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['crop']);
		expect(editor.getState().canUndo).toBe(true);
		expect(editor.resetCrop('img')).toBe(false);
		editor.undo();
		expect((editor.store.get().scenes[0]!.layers[0]!.children[0] as { crop?: unknown }).crop).toEqual({ x: 0.25, y: 0, w: 0.5, h: 1 });
	});
});
