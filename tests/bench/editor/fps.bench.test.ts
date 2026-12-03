// Editor FPS, spike S6 (CF-505, plan sections 1 and 2.14, RNF-01): the S6 scene (500 mixed nodes and two
// 1080p videos on a 1920 x 1080 stage, docs/spikes/s6-performance-floor.md) played in the real editor with
// the real requestAnimationFrame clock. FPS = playback frames the renderer finished (`renderAt` calls that
// resolved) over the wall time of a 5 s window (longer when it holds fewer than FPS_MIN_FRAMES frames, up
// to FPS_MAX_WINDOW_MS) that opens 1 s after the first playback frame; also the median and 95th
// percentile time of one `renderAt` and the time from `play()` to the first finished frame. A variant
// fails only when playback is broken (no frame within FPS_FIRST_FRAME_TIMEOUT_MS of `play()`, or none in
// the longest window), never because the runner is slow. Three variants separate the costs: the 500 nodes alone, the two videos alone,
// and both (the S6 scene). Recorded, not gated: CI draws with SwiftShader (software WebGL) on a shared
// runner, not on the reference machines of RNF-01.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { createEditor, createMemoryAssetLoader, createRenderer, type Editor, type Renderer } from '@canvasforge/editor';
import { FPS_FIRST_FRAME_TIMEOUT_MS, FPS_MAX_WINDOW_MS, FPS_TARGET, FPS_WINDOW_MS, fpsWindowDone, median, metric, percentile, recordJson, type BenchRecord, type Metric } from '../results.js';
import { BENCH_VIDEO_ASSETS, S6, s6Document } from '../scenes.js';
import { benchAssets, browserInfo, installProbes } from './probes.js';

declare const __CF_BENCH_OUT__: string;

const WARMUP_MS = 1000;
const CLIP = { width: S6.width, height: S6.height, frames: 30, fps: 30 };

let table: Record<string, Uint8Array>;
let environment: Record<string, string>;
const editors: Editor[] = [];
const metrics: Metric[] = [];
const series: Record<string, number[]> = {};

beforeAll(async () => {
	installProbes();
	environment = { ...browserInfo(), stage: `${S6.width} x ${S6.height} at resolution 1`, window: `first playback frame, ${WARMUP_MS} ms warm-up, then ${FPS_WINDOW_MS} ms measured (up to ${FPS_MAX_WINDOW_MS} ms until it holds a few frames)` };
	table = await benchAssets(BENCH_VIDEO_ASSETS.map((id) => ({ id, ...CLIP })));
});

afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
	for (const element of document.querySelectorAll('[data-bench-mount]')) element.remove();
});

/** Play `doc` in an editor and count finished playback renders. */
async function measure(name: string, label: string, nodes: number, videos: 0 | 1 | 2): Promise<{ fps: number; p50: number; p95: number }> {
	const durations: number[] = [];
	const finishedAt: number[] = [];
	const counting = async (options: Parameters<typeof createRenderer>[0]): Promise<Renderer> => {
		const renderer = await createRenderer(options);
		const renderAt = renderer.renderAt.bind(renderer);
		renderer.renderAt = async (ms, opts) => {
			const started = performance.now();
			await renderAt(ms, opts);
			const now = performance.now();
			durations.push(now - started);
			finishedAt.push(now);
		};
		return renderer;
	};
	const mount = document.createElement('div');
	mount.dataset['benchMount'] = '';
	mount.style.cssText = 'width: 960px; height: 540px; position: relative;';
	document.body.append(mount);
	const editor = await createEditor({
		document: s6Document({ nodes, videos, videoDurationMs: 1000 }),
		assets: createMemoryAssetLoader(table),
		mount,
		resolution: 1,
		renderer: counting,
		interactive: false,
		audio: false
	});
	editors.push(editor);
	editor.setZoom('fit');
	// Everything loaded and drawn once: pictures, font, both video frames.
	await vi.waitFor(
		async () => {
			await editor.whenIdle();
			expect(editor.renderer.stats().videoTextures).toBe(videos);
			expect(editor.renderer.getErrors()).toEqual([]);
		},
		{ timeout: 60_000, interval: 100 }
	);
	const played = performance.now();
	editor.play();
	// The first playback frame: starting playback hands the videos from WebCodecs decodes to <video>
	// elements, which a slow runner can take seconds to draw. Only no frame at all is a failure.
	await vi.waitFor(
		() => {
			expect(finishedAt.length, `${name}: no playback frame finished ${FPS_FIRST_FRAME_TIMEOUT_MS} ms after play()`).toBeGreaterThan(0);
		},
		{ timeout: FPS_FIRST_FRAME_TIMEOUT_MS, interval: 50 }
	);
	const firstFrameMs = (finishedAt[0] as number) - played;
	await new Promise((resolve) => setTimeout(resolve, WARMUP_MS));
	const from = performance.now();
	const first = finishedAt.length;
	await new Promise((resolve) => setTimeout(resolve, FPS_WINDOW_MS));
	while (!fpsWindowDone(finishedAt.length - first, performance.now() - from)) await new Promise((resolve) => setTimeout(resolve, 50));
	const to = performance.now();
	editor.pause();
	const window = finishedAt.slice(first).filter((at) => at <= to);
	const frameMs = durations.slice(first, first + window.length);
	expect(window.length, `${name}: playback stalled: no frame finished in ${Math.round(to - from)} ms after the first one`).toBeGreaterThan(0);
	const fps = (window.length * 1000) / (to - from);
	// Frame interval: time between two finished playback renders (what a viewer sees). `renderAt` itself only
	// submits GL work on the main thread; the GPU process (SwiftShader in CI) draws and presents after it.
	const intervals = window.slice(1).map((at, i) => at - window[i]!);
	const result = { fps, p50: intervals.length > 0 ? median(intervals) : to - from, p95: intervals.length > 0 ? percentile(intervals, 95) : to - from };
	series[`${name}-frameIntervalMs`] = intervals.map((value) => Math.round(value * 10) / 10);
	series[`${name}-renderAtMs`] = frameMs.map((value) => Math.round(value * 10) / 10);
	metrics.push(
		metric({ id: `${name}-fps`, label: `${label}: playback FPS`, value: fps, unit: 'FPS', target: `>= ${FPS_TARGET} (RNF-01, reference machines)`, gate: 'report', limit: FPS_TARGET, compare: 'atLeast' }),
		metric({ id: `${name}-interval-p50`, label: `${label}: frame interval median`, value: result.p50, unit: 'ms', target: `<= ${(1000 / FPS_TARGET).toFixed(1)} ms`, gate: 'report', limit: 1000 / FPS_TARGET + 0.5, compare: 'atMost' }),
		metric({ id: `${name}-interval-p95`, label: `${label}: frame interval 95th percentile`, value: result.p95, unit: 'ms', gate: 'report' }),
		metric({ id: `${name}-render-cpu`, label: `${label}: renderAt main-thread median`, value: median(frameMs), unit: 'ms', gate: 'report' }),
		metric({ id: `${name}-first-frame`, label: `${label}: play() to the first playback frame`, value: firstFrameMs, unit: 'ms', gate: 'report', note: `measured window ${Math.round(to - from)} ms` })
	);
	console.info(`S6 ${name}: ${fps.toFixed(1)} FPS, frame interval p50 ${result.p50.toFixed(1)} ms, p95 ${result.p95.toFixed(1)} ms, renderAt ${median(frameMs).toFixed(1)} ms (${window.length} frames in ${Math.round(to - from)} ms; first frame ${Math.round(firstFrameMs)} ms after play())`);
	editor.destroy();
	editors.splice(editors.indexOf(editor), 1);
	mount.remove();
	return result;
}

/** requestAnimationFrame callbacks per second of this page with nothing drawn: the ceiling of any editor FPS here. */
async function idleRafRate(): Promise<number> {
	let frames = 0;
	let running = true;
	const tick = (): void => {
		frames++;
		if (running) requestAnimationFrame(tick);
	};
	requestAnimationFrame(tick);
	await new Promise((resolve) => setTimeout(resolve, 2000));
	running = false;
	return frames / 2;
}

describe('editor FPS, spike S6 (CF-505)', () => {
	it('the page itself: requestAnimationFrame rate with nothing drawn', async () => {
		const rate = await idleRafRate();
		metrics.push(metric({ id: 'idle-raf', label: 'Idle page requestAnimationFrame rate (ceiling)', value: rate, unit: 'Hz', gate: 'report' }));
		expect(rate).toBeGreaterThan(0);
	});

	it('the empty 1080p stage (background only): the floor of the editor loop', async () => {
		const result = await measure('stage', 'Empty 1080p stage', 0, 0);
		expect(result.fps).toBeGreaterThan(0);
	});

	it('500 mixed nodes alone', async () => {
		const result = await measure('nodes', `${S6.nodes} mixed nodes`, S6.nodes, 0);
		expect(result.fps).toBeGreaterThan(0);
	});

	it('two 1080p videos alone', async () => {
		const result = await measure('videos', 'Two 1080p videos', 0, 2);
		expect(result.fps).toBeGreaterThan(0);
	});

	it('the S6 scene: 500 mixed nodes and two 1080p videos; writes the record', async () => {
		const result = await measure('s6', `S6 (${S6.nodes} nodes + two 1080p videos)`, S6.nodes, 2);
		expect(result.fps).toBeGreaterThan(0);
		const record: BenchRecord = {
			bench: 'editor-fps',
			title: 'Editor FPS (spike S6)',
			environment,
			metrics,
			series,
			notes: [
				`Method (docs/spikes/s6-performance-floor.md): the editor plays the S6 document with the real requestAnimationFrame clock; FPS counts renderer.renderAt calls that finished in a ${FPS_WINDOW_MS} ms window (run on to at most ${FPS_MAX_WINDOW_MS} ms until it holds a few frames) that opens ${WARMUP_MS} ms after the first playback frame.`,
				'Not a pass or fail of RNF-01: that needs an M1 Air and a mid-range Windows laptop with hardware WebGL. CI uses SwiftShader on a shared runner.'
			],
			recordedAt: new Date().toISOString()
		};
		await commands.writeFile(`${__CF_BENCH_OUT__}/editor-fps.json`, recordJson(record));
	});
});
