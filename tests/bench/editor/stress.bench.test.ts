// Mount / destroy stress (CF-505, plan section 2.14): 100 cycles of a full editor (renderer-pixi on
// SwiftShader WebGL, the stage interaction, the browser font loader, the video pipeline and the shared 3D
// bridge) over a scene with Inter text, a picture, a looping VP9 clip and a 3D cube. Each cycle mounts,
// waits until every node draws (video frame and 3D frame on the stage), plays briefly, destroys, then
// samples after a forced GC. Gates (hard): the mean heap of the last 10 cycles within 10 % of the mean of
// cycles 10 to 20; no destroyed editor or renderer still reachable after the final GC (WeakRef); live
// WebGL objects while mounted not above cycle 10's and not growing over a repeated play / seek round
// (Pixi loses its context on destroy, so the counts after destroy cannot see what it left undeleted);
// live WebGL contexts and objects, open video decoders, font faces, DOM nodes and canvases back to the
// baseline after every cycle; the renderer's own texture counts equal every cycle.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { createEditor, createMemoryAssetLoader, type Editor, type RendererStats } from '@canvasforge/editor';
import { HEAP_TOLERANCE, RETAINED_EDITORS_MAX, flatness, lastWindow, metric, recordJson, staysAtMost, stillAlive, type BenchRecord, type Metric } from '../results.js';
import { BENCH_VIDEO_ASSETS, stressDocument } from '../scenes.js';
import { benchAssets, browserInfo, glCounts, heapAfterGc, installProbes, openDecoders, type GlCounts } from './probes.js';

declare const __CF_BENCH_OUT__: string;
declare const __CF_BENCH_CYCLES__: number;

/** Cycles of this run: the plan's 100 (`STRESS_CYCLES` in results.ts) unless `CF_BENCH_CYCLES` asks for fewer locally. */
const CYCLES = __CF_BENCH_CYCLES__;

const BASELINE = { from: 10, to: 20 } as const;

interface Sample {
	heapBytes: number;
	gl: GlCounts;
	decoders: number;
	fonts: number;
	domNodes: number;
	canvases: number;
	stats: RendererStats;
	/** Live WebGL objects while mounted: after the first play / seek round and after a second, identical one. */
	mounted: [GlCounts, GlCounts];
	ms: number;
}

interface Cycle {
	stats: RendererStats;
	mounted: [GlCounts, GlCounts];
}

/** WeakRefs of every destroyed editor and its renderer: they must be collectable after destroy. */
const destroyed: { editor: WeakRef<object>; renderer: WeakRef<object> }[] = [];

let table: Record<string, Uint8Array>;
let environment: Record<string, string>;

beforeAll(async () => {
	installProbes();
	environment = { ...browserInfo(), cycles: String(CYCLES) };
	table = await benchAssets([{ id: BENCH_VIDEO_ASSETS[0], width: 640, height: 360, frames: 30, fps: 30 }]);
});

afterAll(() => {
	for (const element of document.querySelectorAll('[data-bench-mount]')) element.remove();
});

/** Play briefly, pause, seek back to the first frame's time and wait for the frame. */
async function playRound(editor: Editor): Promise<GlCounts> {
	editor.play();
	await new Promise((resolve) => setTimeout(resolve, 120));
	editor.pause();
	editor.seek(500);
	await editor.whenIdle();
	return glCounts();
}

async function cycle(): Promise<Cycle> {
	const mount = document.createElement('div');
	mount.dataset['benchMount'] = '';
	mount.style.cssText = 'width: 640px; height: 360px; position: relative;';
	document.body.append(mount);
	let editor: Editor | undefined;
	try {
		editor = await createEditor({ document: structuredClone(stressDocument()), assets: createMemoryAssetLoader(table), mount, resolution: 1 });
		const live = editor;
		live.seek(500);
		// Every node draws for real: a decoded video frame and a 3D frame on the stage.
		await vi.waitFor(
			async () => {
				await live.whenIdle();
				const stats = live.renderer.stats();
				expect(stats.videoTextures, 'video frame on the stage').toBe(1);
				expect(stats.model3dTextures, '3D frame on the stage').toBe(1);
			},
			{ timeout: 30_000, interval: 50 }
		);
		destroyed.push({ editor: new WeakRef(live), renderer: new WeakRef(live.renderer) });
		// Two identical rounds: a renderer that creates GL objects per frame or seek and never deletes them
		// has more after the second (its context is lost on destroy, so only a mounted count can see it).
		const first = await playRound(live);
		const second = await playRound(live);
		return { stats: live.renderer.stats(), mounted: [first, second] };
	} finally {
		editor?.destroy();
		mount.remove();
	}
}

async function sample({ stats, mounted }: Cycle, ms: number): Promise<Sample> {
	// Let destroy callbacks, decoder closes and context losses settle before the GC.
	await new Promise((resolve) => setTimeout(resolve, 50));
	const heap = await heapAfterGc();
	return {
		heapBytes: heap.usedBytes,
		gl: glCounts(),
		decoders: openDecoders(),
		fonts: document.fonts.size,
		domNodes: document.getElementsByTagName('*').length,
		canvases: document.getElementsByTagName('canvas').length,
		stats,
		mounted,
		ms
	};
}

describe('editor mount / destroy stress (CF-505)', () => {
	it(`${CYCLES} cycles keep the heap, WebGL objects, decoders and textures flat`, async () => {
		const none: GlCounts = { contexts: 0, textures: 0, buffers: 0, framebuffers: 0, renderbuffers: 0, programs: 0 };
		const before = await sample({ stats: { scenesRetained: 0, texturesLive: 0, managedTextures: 0, videoTextures: 0, model3dTextures: 0, model3dPrepared: 0 }, mounted: [none, none] }, 0);
		const samples: Sample[] = [];
		for (let i = 0; i < CYCLES; i++) {
			const started = performance.now();
			const result = await cycle();
			samples.push(await sample(result, performance.now() - started));
		}
		// Every destroyed editor and renderer must be collectable: the heap window gate cannot see one kept alive.
		await heapAfterGc();
		const editorsAlive = stillAlive(destroyed.map((entry) => entry.editor));
		const renderersAlive = stillAlive(destroyed.map((entry) => entry.renderer));
		const heapMb = samples.map((entry) => entry.heapBytes / 2 ** 20);
		const heap = flatness(heapMb, BASELINE, lastWindow(heapMb.length, 10), HEAP_TOLERANCE, 'growth');
		// Baseline of the resource counts: after the warm-up window's first cycle (module singletons such as the
		// shared 3D bridge and font registrations may stay alive for the page by design).
		const sameAfter = (pick: (entry: Sample) => number): ReturnType<typeof staysAtMost> => staysAtMost(samples.map(pick), BASELINE.from);
		const glKinds = ['contexts', 'textures', 'buffers', 'framebuffers', 'renderbuffers', 'programs'] as const;
		const objectKinds = glKinds.filter((kind) => kind !== 'contexts');
		const mountedGl = Object.fromEntries(objectKinds.map((kind) => [kind, sameAfter((entry) => entry.mounted[1][kind])])) as Record<(typeof objectKinds)[number], ReturnType<typeof sameAfter>>;
		const repeatGrowth = Object.fromEntries(
			objectKinds.map((kind) => [kind, Math.max(...samples.slice(BASELINE.from - 1).map((entry) => entry.mounted[1][kind] - entry.mounted[0][kind]))])
		) as Record<(typeof objectKinds)[number], number>;
		const gl = Object.fromEntries(glKinds.map((kind) => [kind, sameAfter((entry) => entry.gl[kind])])) as Record<(typeof glKinds)[number], ReturnType<typeof sameAfter>>;
		const decoders = sameAfter((entry) => entry.decoders);
		const fonts = sameAfter((entry) => entry.fonts);
		const dom = sameAfter((entry) => entry.domNodes);
		const canvases = sameAfter((entry) => entry.canvases);
		const managed = samples.map((entry) => entry.stats.managedTextures);
		const managedSteady = managed.slice(BASELINE.from - 1).every((value) => value === managed[BASELINE.from - 1]);
		const metrics: Metric[] = [
			metric({
				id: 'heap-growth',
				label: 'JS heap after GC, last 10 cycles vs cycles 10-20',
				value: heap.change * 100,
				unit: '%',
				target: `<= +${HEAP_TOLERANCE * 100} %`,
				gate: 'hard',
				limit: HEAP_TOLERANCE * 100,
				compare: 'atMost',
				note: `${heap.baseline.toFixed(2)} MB -> ${heap.final.toFixed(2)} MB (before the first cycle ${(before.heapBytes / 2 ** 20).toFixed(2)} MB)`
			}),
			metric({
				id: 'editors-collected',
				label: `Destroyed editors still reachable after the final GC (of ${CYCLES})`,
				value: editorsAlive,
				unit: '',
				target: `<= ${RETAINED_EDITORS_MAX}`,
				gate: 'hard',
				limit: RETAINED_EDITORS_MAX,
				compare: 'atMost',
				note: 'WeakRef per editor; a destroyed editor kept reachable (listener, closure, registry) shows here even when the heap window gate passes'
			}),
			metric({
				id: 'renderers-collected',
				label: `Destroyed renderers still reachable after the final GC (of ${CYCLES})`,
				value: renderersAlive,
				unit: '',
				target: `<= ${RETAINED_EDITORS_MAX}`,
				gate: 'hard',
				limit: RETAINED_EDITORS_MAX,
				compare: 'atMost'
			}),
			...objectKinds.map((kind) =>
				metric({
					id: `gl-mounted-${kind}`,
					label: `Live WebGL ${kind} while mounted (max over cycles ${BASELINE.from}-${CYCLES})`,
					value: mountedGl[kind].max,
					unit: '',
					target: `<= ${mountedGl[kind].reference} (cycle ${BASELINE.from})`,
					gate: 'hard',
					limit: mountedGl[kind].reference,
					compare: 'atMost'
				})
			),
			...objectKinds.map((kind) =>
				metric({
					id: `gl-repeat-${kind}`,
					label: `WebGL ${kind} added by a second identical play / seek round while mounted (max over cycles ${BASELINE.from}-${CYCLES})`,
					value: repeatGrowth[kind],
					unit: '',
					target: '<= 0',
					gate: 'hard',
					limit: 0,
					compare: 'atMost'
				})
			),
			...glKinds.map((kind) =>
				metric({
					id: `gl-${kind}`,
					label: `Live WebGL ${kind} after destroy (max over cycles 10-${CYCLES})`,
					value: gl[kind].max,
					unit: '',
					target: `<= ${gl[kind].reference} (cycle ${BASELINE.from}; before the first cycle ${before.gl[kind]})`,
					...(kind === 'contexts' ? {} : { note: 'objects on a context lost at destroy count as freed (the browser frees them); the mounted gates check what the renderer leaves undeleted' }),
					gate: 'hard',
					limit: gl[kind].reference,
					compare: 'atMost'
				})
			),
			metric({ id: 'decoders', label: 'Open VideoDecoders after destroy', value: decoders.max, unit: '', target: `<= ${decoders.reference}`, gate: 'hard', limit: decoders.reference, compare: 'atMost' }),
			metric({ id: 'font-faces', label: 'document.fonts faces after destroy', value: fonts.max, unit: '', target: `<= ${fonts.reference}`, gate: 'hard', limit: fonts.reference, compare: 'atMost' }),
			metric({ id: 'dom-nodes', label: 'DOM elements after destroy', value: dom.max, unit: '', target: `<= ${dom.reference}`, gate: 'hard', limit: dom.reference, compare: 'atMost' }),
			metric({ id: 'canvases', label: 'Canvases in the document after destroy', value: canvases.max, unit: '', target: `<= ${canvases.reference}`, gate: 'hard', limit: canvases.reference, compare: 'atMost' }),
			{
				id: 'managed-textures',
				label: 'Renderer managed textures while mounted (cycles 10-100 equal)',
				value: managed[managed.length - 1]!,
				unit: '',
				target: `= ${managed[BASELINE.from - 1]} every cycle`,
				gate: 'hard',
				pass: managedSteady
			},
			metric({ id: 'cycle-ms', label: 'Median cycle time (mount, first frames, play 120 ms, destroy)', value: [...samples.map((entry) => entry.ms)].sort((a, b) => a - b)[samples.length >> 1]!, unit: 'ms', gate: 'report' })
		];
		const record: BenchRecord = {
			bench: 'editor-stress',
			title: `Editor mount / destroy stress (${CYCLES} cycles)`,
			environment,
			metrics,
			series: {
				heapMb,
				glContexts: samples.map((entry) => entry.gl.contexts),
				glTextures: samples.map((entry) => entry.gl.textures),
				glBuffers: samples.map((entry) => entry.gl.buffers),
				glTexturesMounted: samples.map((entry) => entry.mounted[1].textures),
				glBuffersMounted: samples.map((entry) => entry.mounted[1].buffers),
				glProgramsMounted: samples.map((entry) => entry.mounted[1].programs),
				decoders: samples.map((entry) => entry.decoders),
				managedTextures: managed,
				texturesLive: samples.map((entry) => entry.stats.texturesLive),
				cycleMs: samples.map((entry) => Math.round(entry.ms))
			},
			notes: [
				'Heap: CDP HeapProfiler.collectGarbage (twice) then Runtime.getHeapUsage after each destroy. Growth is gated (a heap that shrinks passes).',
				'WebGL counts: every context of a canvas or OffscreenCanvas and the textures, buffers, framebuffers, renderbuffers and programs created and not deleted on it; a lost or collected context frees its objects. PixiJS loses its context on destroy, so its objects are gated while mounted: after two identical play / seek rounds (the second may not add any) and against cycle 10.',
				'Retention: a WeakRef per destroyed editor and renderer, read after a final forced GC.'
			],
			recordedAt: new Date().toISOString()
		};
		await commands.writeFile(`${__CF_BENCH_OUT__}/editor-stress.json`, recordJson(record));
		console.info(`editor stress: heap ${heap.baseline.toFixed(2)} -> ${heap.final.toFixed(2)} MB (${(heap.change * 100).toFixed(1)} %), GL ${JSON.stringify(samples[samples.length - 1]!.gl)}, decoders ${decoders.last}, managed textures ${managed[managed.length - 1]}`);
		for (const entry of metrics) if (entry.gate === 'hard') expect(entry.pass, `${entry.label}: ${entry.value} (${entry.target ?? ''}) ${entry.note ?? ''}`).toBe(true);
	});
});
