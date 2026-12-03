// CF-308's 1080p frame budget (RNF-01, plan CF-308 "Left"): the real editor plays a 1920 x 1080 stage with
// six animated 3D nodes (the synthetic animated GLB, an OBJ, four primitives; four lit by the room
// environment as the Studio inserts them) and 2D content, with the real requestAnimationFrame clock.
//
// Measured over a 5 s window after a 1 s warm-up, in two passes:
// - natural: playback as a viewer gets it; the interval between finished `renderAt` calls (p50 / p95) and
//   the main-thread time of `renderAt`;
// - synced: each `renderAt` followed by a 1 px read-back of the stage canvas, which waits until the GPU has
//   finished that frame (the 3D bitmaps uploaded into Pixi included), so the frame cost below is the whole
//   frame, GPU work included, and queued work cannot hide in the next frame. Its p95 is the gate.
//
// The gate (p95 frame cost <= 16 ms) applies only on hardware WebGL: the bench reads the unmasked renderer
// string (WEBGL_debug_renderer_info) and on a software rasteriser (SwiftShader, llvmpipe, WARP) records the
// numbers with a note and skips the gate, since there the 2D frame alone is over 33 ms at 1080p. Run with
// `bun run bench:3d` (Chromium with ANGLE on Metal / D3D11, see `gpuLaunchArgs` in tests/bench/vitest.config.ts).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { createEditor, createMemoryAssetLoader, createRenderer, loadModel3dModule, type Editor, type Model3dModuleLoader, type Renderer } from '@canvasforge/editor';
import { buildSyntheticGlb } from '../../../scripts/synthetic-gltf.js';
import { FRAME_3D_BUDGET_MS, median, metric, percentile, recordJson, softwareGl, type BenchRecord, type Metric } from '../results.js';
import { BENCH_GLB_ASSET, BENCH_OBJ_ASSET, FRAME_3D, frame3dDocument } from '../scenes.js';
import { benchAssets, browserInfo } from '../editor/probes.js';

declare const __CF_BENCH_OUT__: string;

const WARMUP_MS = 1000;
const WINDOW_MS = 5000;

const OBJ = `# a square pyramid
o Pyramid
v -1 -1 -1
v 1 -1 -1
v 1 -1 1
v -1 -1 1
v 0 1 0
f 1 2 3
f 1 3 4
f 1 5 2
f 2 5 3
f 3 5 4
f 4 5 1
`;

let table: Record<string, Uint8Array>;
let environment: Record<string, string>;
let software = true;
const metrics: Metric[] = [];
const series: Record<string, number[]> = {};
const notes: string[] = [];

beforeAll(async () => {
	environment = { ...browserInfo(), stage: `${FRAME_3D.width} x ${FRAME_3D.height} at resolution 1`, window: `${WARMUP_MS} ms warm-up, ${WINDOW_MS} ms measured per pass` };
	software = softwareGl(environment['webgl'] ?? '');
	environment['webglKind'] = software ? 'software' : 'hardware';
	console.info(`[cf-308 1080p 3D] WebGL renderer: ${environment['webgl']} (${environment['webglKind']})`);
	table = {
		...(await benchAssets([])),
		[BENCH_GLB_ASSET]: buildSyntheticGlb(),
		[BENCH_OBJ_ASSET]: new TextEncoder().encode(OBJ)
	};
});

afterAll(async () => {
	const record: BenchRecord = {
		bench: 'editor-3d-frame',
		title: '1080p frame budget with six 3D nodes (CF-308)',
		environment,
		metrics,
		series,
		notes: [
			'Method (tests/bench/gpu/frame-3d.bench.test.ts): the editor plays a 1920 x 1080 scene with six animated 3D nodes (GLB with its clip, OBJ, cube, torus, crystal, phone mockup; four with the room environment) and 2D content, real requestAnimationFrame clock, 1 s warm-up then 5 s per pass.',
			'Frame cost = renderAt plus a 1 px read-back of the stage canvas (waits for the GPU to finish the frame); the gate is its 95th percentile <= 16 ms, on hardware WebGL only.',
			...notes
		],
		recordedAt: new Date().toISOString()
	};
	await commands.writeFile(`${__CF_BENCH_OUT__}/editor-3d-frame.json`, recordJson(record));
});

/** Wait until the GPU has finished the last frame of `renderer`: a 1 px read-back of its canvas (a pipeline sync). */
function finishGl(renderer: Renderer): void {
	const canvas = renderer.canvas as HTMLCanvasElement;
	const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
	if (!gl) throw new Error('no WebGL context on the stage canvas');
	gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
}

interface Pass {
	/** Interval between finished playback renders (ms). */
	intervals: number[];
	/** `renderAt` main-thread time, or `renderAt` plus the GPU finish when `synced` (ms). */
	frameMs: number[];
	/** 3D bridge draws in the window and their main-thread time (ms). */
	draws: number;
	drawMs: number[];
	fps: number;
}

/** Play the 3D document in a fresh editor for warm-up plus one window; `synced` waits for the GPU after every frame. */
async function play(synced: boolean): Promise<Pass> {
	const frameMs: number[] = [];
	const finishedAt: number[] = [];
	const drawMs: number[] = [];
	let measuring = false;
	const counting = async (options: Parameters<typeof createRenderer>[0]): Promise<Renderer> => {
		const renderer = await createRenderer(options);
		const renderAt = renderer.renderAt.bind(renderer);
		renderer.renderAt = async (ms, opts) => {
			const started = performance.now();
			await renderAt(ms, opts);
			if (synced) finishGl(renderer);
			const now = performance.now();
			frameMs.push(now - started);
			finishedAt.push(now);
		};
		return renderer;
	};
	// The stage's 3D bridge, its draws timed (main thread: the Three render and `transferToImageBitmap`).
	const model3d: Model3dModuleLoader = async () => {
		const module = await loadModel3dModule();
		return {
			...module,
			createModel3dBridge: (options) => {
				const bridge = module.createModel3dBridge(options);
				const draw = bridge.draw.bind(bridge);
				bridge.draw = (...args) => {
					const started = performance.now();
					const bitmap = draw(...args);
					if (measuring) drawMs.push(performance.now() - started);
					return bitmap;
				};
				return bridge;
			}
		};
	};
	const mount = document.createElement('div');
	mount.style.cssText = 'width: 960px; height: 540px; position: relative;';
	document.body.append(mount);
	let editor: Editor | undefined;
	try {
		editor = await createEditor({ document: frame3dDocument(), assets: createMemoryAssetLoader(table), mount, resolution: 1, renderer: counting, model3d, interactive: false, audio: false });
		editor.setZoom('fit');
		const ready = editor;
		// Every model loaded and drawn once, the font and picture in place.
		await vi.waitFor(
			async () => {
				await ready.whenIdle();
				expect(ready.renderer.stats().model3dTextures).toBe(FRAME_3D.models);
				expect(ready.renderer.getErrors()).toEqual([]);
				for (const id of ['gem', 'pyramid', 'cube', 'torus', 'crystal', 'mockup']) expect(ready.model3dInfo(id)?.state, id).toBe('ready');
			},
			{ timeout: 60_000, interval: 100 }
		);
		expect(editor.renderer.canvas.width).toBe(FRAME_3D.width);
		expect(editor.renderer.canvas.height).toBe(FRAME_3D.height);
		editor.play();
		await new Promise((resolve) => setTimeout(resolve, WARMUP_MS));
		const from = performance.now();
		const first = finishedAt.length;
		measuring = true;
		await new Promise((resolve) => setTimeout(resolve, WINDOW_MS));
		measuring = false;
		const to = performance.now();
		editor.pause();
		const window = finishedAt.slice(first).filter((at) => at <= to);
		expect(window.length, `no playback frame finished in ${WINDOW_MS} ms`).toBeGreaterThan(1);
		return {
			intervals: window.slice(1).map((at, i) => at - window[i]!),
			frameMs: frameMs.slice(first, first + window.length),
			draws: drawMs.length,
			drawMs,
			fps: (window.length * 1000) / (to - from)
		};
	} finally {
		editor?.destroy();
		mount.remove();
	}
}

const round = (values: number[]): number[] => values.map((value) => Math.round(value * 100) / 100);

describe('1080p frame budget with six 3D nodes (CF-308)', () => {
	it('natural playback: frame interval and renderAt main-thread time', async () => {
		const pass = await play(false);
		const p50 = median(pass.intervals);
		const p95 = percentile(pass.intervals, 95);
		series['natural-frameIntervalMs'] = round(pass.intervals);
		series['natural-renderAtMs'] = round(pass.frameMs);
		metrics.push(
			metric({ id: 'natural-fps', label: 'Natural playback: FPS', value: pass.fps, unit: 'FPS', gate: 'report' }),
			metric({ id: 'natural-interval-p50', label: 'Natural playback: frame interval median', value: p50, unit: 'ms', gate: 'report' }),
			metric({ id: 'natural-interval-p95', label: 'Natural playback: frame interval 95th percentile', value: p95, unit: 'ms', gate: 'report' }),
			metric({ id: 'natural-render-cpu-p50', label: 'Natural playback: renderAt main-thread median', value: median(pass.frameMs), unit: 'ms', gate: 'report' })
		);
		console.info(
			`[cf-308 1080p 3D] natural: ${pass.fps.toFixed(1)} FPS, interval p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, renderAt p50 ${median(pass.frameMs).toFixed(2)} ms, p95 ${percentile(pass.frameMs, 95).toFixed(2)} ms (${pass.frameMs.length} frames, ${pass.draws} 3D draws)`
		);
		// Every playback frame redrew the six 3D nodes (time changes every frame).
		expect(pass.draws).toBeGreaterThanOrEqual(FRAME_3D.models * (pass.frameMs.length - 1));
	});

	it(`synced frame cost (GPU included): p95 <= ${FRAME_3D_BUDGET_MS} ms on hardware WebGL`, async () => {
		const pass = await play(true);
		const p50 = median(pass.frameMs);
		const p95 = percentile(pass.frameMs, 95);
		const drawP50 = median(pass.drawMs);
		series['synced-frameCostMs'] = round(pass.frameMs);
		series['synced-frameIntervalMs'] = round(pass.intervals);
		series['synced-3dDrawMs'] = round(pass.drawMs);
		const gateNote = software
			? `Gate skipped: software WebGL (${environment['webgl']}); the 16 ms budget needs a GPU. Numbers recorded only.`
			: `Hardware WebGL (${environment['webgl']}).`;
		notes.push(gateNote);
		metrics.push(
			metric({ id: 'frame-cost-p50', label: 'Frame cost with GPU work, median', value: p50, unit: 'ms', gate: 'report' }),
			metric({
				id: 'frame-cost-p95',
				label: 'Frame cost with GPU work, 95th percentile',
				value: p95,
				unit: 'ms',
				target: `<= ${FRAME_3D_BUDGET_MS} ms (60 FPS, hardware WebGL)`,
				gate: software ? 'report' : 'hard',
				limit: FRAME_3D_BUDGET_MS,
				compare: 'atMost',
				...(software ? { note: gateNote } : {})
			}),
			metric({ id: 'synced-interval-p50', label: 'Synced playback: frame interval median', value: median(pass.intervals), unit: 'ms', gate: 'report' }),
			metric({ id: 'synced-interval-p95', label: 'Synced playback: frame interval 95th percentile', value: percentile(pass.intervals, 95), unit: 'ms', gate: 'report' }),
			metric({ id: '3d-draw-p50', label: 'One 3D node draw (main thread), median', value: drawP50, unit: 'ms', gate: 'report' })
		);
		console.info(
			`[cf-308 1080p 3D] synced: frame cost p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${Math.max(...pass.frameMs).toFixed(2)} ms; interval p50 ${median(pass.intervals).toFixed(2)} ms, p95 ${percentile(pass.intervals, 95).toFixed(2)} ms; 3D draw p50 ${drawP50.toFixed(2)} ms (${pass.frameMs.length} frames, ${pass.draws} 3D draws) — ${software ? 'software GL, gate skipped' : 'hardware GL, gated'}`
		);
		expect(pass.draws).toBeGreaterThanOrEqual(FRAME_3D.models * (pass.frameMs.length - 1));
		if (!software) expect(p95, `p95 frame cost on ${environment['webgl']}`).toBeLessThanOrEqual(FRAME_3D_BUDGET_MS);
	});
});
