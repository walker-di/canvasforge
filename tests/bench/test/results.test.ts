// Unit tests of the bench gates and records (CF-505): the statistics, the flatness rule of the stress
// gates, the Markdown report, and the bench documents (valid, the sizes and node mix the plan names).
import { describe, expect, it } from 'vitest';
import { parseDocument, type Node } from '@canvasforge/core';
import { demoDocument } from '../../../apps/studio/src/lib/demo.js';
import {
	EXPECTED_BENCHES,
	FPS_FIRST_FRAME_TIMEOUT_MS,
	FPS_MAX_WINDOW_MS,
	FPS_MIN_FRAMES,
	FPS_WINDOW_MS,
	FRAME_3D_BUDGET_MS,
	HEAP_GC_TOLERANCE,
	HEAP_TOLERANCE,
	RETAINED_EDITORS_MAX,
	RSS_TOLERANCE,
	SERVER_STRESS_JOBS,
	STILL_TARGET_MS,
	STRESS_CYCLES,
	SVG_BEST_OF,
	SVG_GATE_MS,
	SVG_WARMUP_ROUNDS,
	SVG_WARM_RUNS,
	VIDEO_FACTOR_CPU_TARGET,
	calibrationWork,
	failures,
	fpsWindowDone,
	flatness,
	gateFailures,
	isBenchRecord,
	lastWindow,
	mean,
	median,
	medianOfBest,
	metric,
	missingBenches,
	percentile,
	renderMarkdown,
	staysAtMost,
	softwareGl,
	stillAlive,
	svgPageMetric,
	svgSchedule,
	type BenchRecord
} from '../results.js';
import { BENCH_GLB_ASSET, BENCH_IMAGE_ASSET, BENCH_OBJ_ASSET, BENCH_VIDEO_ASSETS, FRAME_3D, S6, S6_NODE_KINDS, firstMs, frame3dDocument, onlyScenes, s6Document, scaledDocument, stressDocument } from '../scenes.js';

const walk = (nodes: readonly Node[]): Node[] => nodes.flatMap((node) => (node.type === 'group' ? [node, ...walk(node.children)] : [node]));

describe('targets follow the plan and the PRD', () => {
	it('keeps the numbers of plan 2.14 and PRD section 8', () => {
		expect([STRESS_CYCLES, SERVER_STRESS_JOBS, SVG_GATE_MS, STILL_TARGET_MS, VIDEO_FACTOR_CPU_TARGET, HEAP_TOLERANCE]).toEqual([100, 50, 50, 500, 4, 0.1]);
	});

	it('gates the server heap after GC at 4 % and keeps RSS as a loose 25 % band (CF-505 follow-up)', () => {
		expect([HEAP_GC_TOLERANCE, RSS_TOLERANCE]).toEqual([0.04, 0.25]);
		// The local measurements behind 4 %: flat runs passed, the producer signal leak failed.
		for (const [growth, pass] of [
			[0.019, true],
			[0.013, true],
			[0.062, false]
		] as const) {
			const series = [...Array.from({ length: 20 }, () => 70), ...Array.from({ length: 30 }, () => 70 * (1 + growth))];
			expect(flatness(series, { from: 11, to: 20 }, { from: 41, to: 50 }, HEAP_GC_TOLERANCE, 'growth').pass).toBe(pass);
		}
	});
});

describe('statistics', () => {
	it('mean, median and interpolated percentiles', () => {
		expect(mean([1, 2, 3, 6])).toBe(3);
		expect(median([5, 1, 3])).toBe(3);
		expect(median([1, 2, 3, 4])).toBe(2.5);
		expect(percentile([0, 10], 95)).toBeCloseTo(9.5);
		expect(() => mean([])).toThrow();
	});

	it('flatness: growth mode passes a shrinking series and fails growth past the tolerance', () => {
		const flat = Array.from({ length: 100 }, () => 40);
		expect(flatness(flat, { from: 10, to: 20 }, lastWindow(100, 10), 0.1, 'growth')).toMatchObject({ change: 0, pass: true });
		const shrinking = Array.from({ length: 100 }, (_, i) => 50 - i * 0.1);
		expect(flatness(shrinking, { from: 10, to: 20 }, lastWindow(100, 10), 0.1, 'growth').pass).toBe(true);
		// A leak of 0.1 MB per cycle on 40 MB: +21 % by cycle 100.
		const leaking = Array.from({ length: 100 }, (_, i) => 40 + i * 0.1);
		const leak = flatness(leaking, { from: 10, to: 20 }, lastWindow(100, 10), 0.1, 'growth');
		expect(leak.pass).toBe(false);
		expect(leak.change).toBeCloseTo((49.45 - 41.4) / 41.4, 5);
	});

	it('flatness: band mode fails a drop as well as growth', () => {
		const series = [...Array.from({ length: 20 }, () => 400), ...Array.from({ length: 30 }, () => 350)];
		expect(flatness(series, { from: 11, to: 20 }, { from: 41, to: 50 }, 0.1, 'band').pass).toBe(false);
		expect(flatness(series, { from: 11, to: 20 }, { from: 41, to: 50 }, 0.2, 'band').pass).toBe(true);
		expect(() => flatness(series, { from: 0, to: 5 }, { from: 41, to: 50 }, 0.1, 'band')).toThrow(/outside/u);
		expect(() => flatness(series, { from: 41, to: 51 }, { from: 41, to: 50 }, 0.1, 'band')).toThrow(/outside/u);
	});

	it('flatness: median windows ignore single spikes and drops', () => {
		// RSS sawtooth: +40 MB after cancels, -37 MB when V8 shrinks its heap; the medians stay put.
		const series = Array.from({ length: 50 }, (_, i) => (i + 1) % 10 === 0 ? 340 : i === 44 ? 263 : 300);
		const byMedian = flatness(series, { from: 11, to: 20 }, { from: 41, to: 50 }, 0.01, 'band', 'median');
		expect(byMedian).toMatchObject({ baseline: 300, final: 300, change: 0, pass: true });
		expect(flatness(series, { from: 11, to: 20 }, { from: 41, to: 50 }, 0.01, 'band').baseline).toBe(304);
	});

	it('metric: pass from a limit, null without a value or a limit', () => {
		expect(metric({ id: 'a', label: 'a', value: 49.9, unit: 'ms', gate: 'hard', limit: 50 }).pass).toBe(true);
		expect(metric({ id: 'a', label: 'a', value: 50, unit: 'ms', gate: 'hard', limit: 50 }).pass).toBe(false);
		expect(metric({ id: 'a', label: 'a', value: 50, unit: 'ms', gate: 'hard', limit: 50, compare: 'atMost' }).pass).toBe(true);
		expect(metric({ id: 'a', label: 'a', value: 30, unit: 'FPS', gate: 'report', limit: 60, compare: 'atLeast' }).pass).toBe(false);
		expect(metric({ id: 'a', label: 'a', value: null, unit: 'ms', gate: 'report', limit: 50 }).pass).toBeNull();
		expect(metric({ id: 'a', label: 'a', value: 3, unit: 'ms', gate: 'report' }).pass).toBeNull();
	});
});

describe('stress gates beyond the heap window', () => {
	it('the heap window gate alone passes the measured retention leak (every destroyed editor kept): hence the WeakRef gate', () => {
		// The measured run with `globalThis.__leak.push(editor)` before destroy: 39.16 MB at cycles 10-20,
		// 43.01 MB over the last 10 (+9.8 %), under the 10 % window tolerance.
		const leaking = Array.from({ length: 100 }, (_, i) => 39.16 + (i - 14) * ((43.01 - 39.16) / 80));
		expect(flatness(leaking, { from: 10, to: 20 }, lastWindow(100, 10), HEAP_TOLERANCE, 'growth').pass).toBe(true);
		// The retention gate sees it: 100 destroyed editors still reachable.
		const kept = Array.from({ length: 100 }, () => ({}));
		const refs = kept.map((editor) => new WeakRef(editor));
		expect(stillAlive(refs)).toBe(100);
		expect(metric({ id: 'editors-collected', label: 'editors', value: stillAlive(refs), unit: '', gate: 'hard', limit: RETAINED_EDITORS_MAX, compare: 'atMost' }).pass).toBe(false);
		expect(metric({ id: 'editors-collected', label: 'editors', value: 1, unit: '', gate: 'hard', limit: RETAINED_EDITORS_MAX, compare: 'atMost' }).pass).toBe(true);
		expect(RETAINED_EDITORS_MAX).toBe(1);
		kept.length = 0;
	});

	it('staysAtMost: a count above its value at the reference index fails, a drop passes', () => {
		expect(staysAtMost([5, 3, 3, 3, 2], 2)).toEqual({ reference: 3, max: 3, last: 2, pass: true });
		// A renderer leaking one texture per cycle while mounted.
		expect(staysAtMost([10, 11, 12, 13], 2)).toMatchObject({ reference: 11, max: 13, pass: false });
		expect(() => staysAtMost([1], 2)).toThrow(/outside/u);
	});
});

describe('SVG fast-path gate', () => {
	const warm = (ms: number): number[] => Array.from({ length: 10 }, () => ms);

	it('hard-gates the Studio demo pages', () => {
		const page = svgPageMetric({ bench: 'studio-demo', sceneId: 'cover', warm: warm(52), cold: 80 });
		expect(page).toMatchObject({ id: 'svg-studio-demo/cover', gate: 'hard', pass: false, value: 52 });
		expect(svgPageMetric({ bench: 'studio-demo', sceneId: 'cover', warm: warm(31), cold: 80 })).toMatchObject({ gate: 'hard', pass: true });
	});

	it('warms every page before the timed rounds and takes each page once per round, in turn', () => {
		// Stress run 47121595175: the cover, timed first without a warm-up, fell from 72 to 42 ms over its 10 "warm" runs.
		expect(SVG_WARMUP_ROUNDS).toBeGreaterThanOrEqual(1);
		expect(SVG_WARM_RUNS).toBeGreaterThanOrEqual(20);
		expect(SVG_WARM_RUNS % SVG_BEST_OF).toBe(0);
		const runs = svgSchedule(3, 1, 2);
		expect(runs.map((run) => run.page)).toEqual([0, 1, 2, 0, 1, 2, 0, 1, 2]);
		expect(runs.map((run) => run.timed)).toEqual([false, false, false, true, true, true, true, true, true]);
		const full = svgSchedule(10, SVG_WARMUP_ROUNDS, SVG_WARM_RUNS);
		for (let page = 0; page < 10; page++) expect(full.filter((run) => run.timed && run.page === page)).toHaveLength(SVG_WARM_RUNS);
		// No page gets two runs in a row, so a runner pause spreads over the pages.
		expect(full.every((run, i) => i === 0 || full[i - 1]!.page !== run.page)).toBe(true);
	});

	it('gates the median of best-of-3 runs: busy-runner outliers drop out, a slower page shows in full', () => {
		expect(SVG_BEST_OF).toBe(3);
		expect(medianOfBest([30, 90, 31, 95, 32, 33, 30, 80], 3)).toBe(31);
		expect(() => medianOfBest([1, 2], 3)).toThrow(/groups of 3/u);
		expect(() => medianOfBest([1, 2, 3], 0)).toThrow(RangeError);
		// Two of every three runs slowed by contention: the page stays at its 30 ms.
		const busy = Array.from({ length: SVG_WARM_RUNS }, (_, i) => (i % 3 === 0 ? 30 : 30 + 40 + i));
		expect(svgPageMetric({ bench: 'studio-demo', sceneId: 'cover', warm: busy, cold: 80 })).toMatchObject({ value: 30, pass: true, label: 'SVG page studio-demo/cover (warm: median of 10 best-of-3)' });
		// A page that got 25 ms slower in every run fails.
		const slower = busy.map((value) => value + 25);
		expect(svgPageMetric({ bench: 'studio-demo', sceneId: 'cover', warm: slower, cold: 80 })).toMatchObject({ value: 55, pass: false });
	});

	it('the calibration workload is deterministic and depends on its size', () => {
		expect(calibrationWork(1000)).toBe(calibrationWork(1000));
		expect(calibrationWork(1000)).not.toBe(calibrationWork(1001));
		expect(calibrationWork()).toBeGreaterThan(0);
	});

	it('records the 500-node S6 scene without gating it: a slower runner over 50 ms is not a failed job', () => {
		const s6 = svgPageMetric({ bench: 's6-1080p', sceneId: 's6', warm: warm(52), cold: 90 });
		expect(s6).toMatchObject({ id: 'svg-s6-1080p/s6', gate: 'report', pass: false });
		const record: BenchRecord = { bench: 'svg-fast-path', title: 'SVG', environment: {}, metrics: [s6], recordedAt: '2026-12-02T00:00:00.000Z' };
		expect(failures(record)).toEqual([]);
	});
});

describe('editor FPS window', () => {
	it('closes after the window when it holds enough frames', () => {
		expect(fpsWindowDone(FPS_MIN_FRAMES, FPS_WINDOW_MS)).toBe(true);
		expect(fpsWindowDone(30, FPS_WINDOW_MS - 1)).toBe(false);
	});

	it('runs on while a slow runner has drawn too few frames, up to the longest window', () => {
		// Stress run 47121595175: two 1080p videos on SwiftShader, no frame finished in the old fixed window.
		expect(fpsWindowDone(0, FPS_WINDOW_MS)).toBe(false);
		expect(fpsWindowDone(FPS_MIN_FRAMES - 1, FPS_MAX_WINDOW_MS - 1)).toBe(false);
		expect(fpsWindowDone(0, FPS_MAX_WINDOW_MS)).toBe(true);
		expect(FPS_MAX_WINDOW_MS).toBeGreaterThan(FPS_WINDOW_MS);
		expect(FPS_FIRST_FRAME_TIMEOUT_MS).toBeGreaterThanOrEqual(FPS_MAX_WINDOW_MS);
	});
});

describe('records and the report', () => {
	const record: BenchRecord = {
		bench: 'svg-fast-path',
		title: 'SVG | fast path',
		environment: { node: 'v22' },
		metrics: [
			metric({ id: 'p1', label: 'Page 1', value: 20.5, unit: 'ms', target: '< 50 ms', gate: 'hard', limit: 50 }),
			metric({ id: 'p2', label: 'Page 2', value: 61, unit: 'ms', target: '< 50 ms', gate: 'hard', limit: 50 }),
			metric({ id: 'still', label: 'Still', value: 1260, unit: 'ms', target: '< 500 ms', gate: 'report', limit: 500 }),
			{ id: 'video', label: 'Video', value: null, unit: 'x', gate: 'report', pass: null, note: 'no FFmpeg' }
		],
		notes: ['A note.'],
		recordedAt: '2026-12-02T00:00:00.000Z'
	};

	it('lists hard-gate failures only (a reported miss is not a failure)', () => {
		expect(failures(record).map((entry) => entry.id)).toEqual(['p2']);
	});

	it('renders a table per record with statuses, escaped cells and notes', () => {
		const markdown = renderMarkdown([record]);
		expect(markdown).toContain('Hard gates failed: svg-fast-path: Page 2.');
		expect(markdown).toContain('## SVG | fast path');
		expect(markdown).toContain('| Page 1 | 20.50 ms | < 50 ms | hard | pass |  |');
		expect(markdown).toContain('| Page 2 | 61 ms | < 50 ms | hard | **FAIL** |  |');
		expect(markdown).toContain('| Still | 1260 ms | < 500 ms | report | miss (reported) |  |');
		expect(markdown).toContain('| Video | not measured |  | report | n/a | no FFmpeg |');
		expect(markdown).toContain('- A note.');
		expect(renderMarkdown([])).toContain('No bench records were found.');
		expect(renderMarkdown([{ ...record, metrics: [record.metrics[0]!] }])).toContain('Hard gates: all pass.');
	});

	it('counts an expected bench without a record as a failed hard gate', () => {
		const passing = { ...record, metrics: [record.metrics[0]!] };
		expect(missingBenches([passing], ['svg-fast-path', 'server-stress'])).toEqual(['server-stress']);
		expect(gateFailures([passing], ['svg-fast-path', 'server-stress'])).toEqual(['server-stress: no record (the bench did not run or did not finish)']);
		expect(gateFailures([passing])).toEqual([]);
		const markdown = renderMarkdown([passing], ['svg-fast-path', 'server-stress']);
		expect(markdown).not.toContain('all pass');
		expect(markdown).toContain('Hard gates failed: server-stress: no record');
		expect(renderMarkdown([], ['server-stress'])).toContain('Hard gates failed: server-stress: no record');
		expect([...EXPECTED_BENCHES].sort()).toEqual(['editor-fps', 'editor-stress', 'server-still', 'server-stress', 'server-video', 'svg-fast-path']);
	});

	it('recognises records and refuses other JSON', () => {
		expect(isBenchRecord(JSON.parse(JSON.stringify(record)))).toBe(true);
		expect(isBenchRecord({ generatedAt: 'x', records: [] })).toBe(false);
		expect(isBenchRecord({ ...record, metrics: [{ id: 'x', value: 'fast' }] })).toBe(false);
		expect(isBenchRecord(null)).toBe(false);
	});
});

describe('bench documents', () => {
	it('S6: a valid 1920 x 1080 scene of 500 mixed nodes over two looping 1080p videos', () => {
		const doc = s6Document();
		expect(parseDocument(doc).ok).toBe(true);
		expect([doc.width, doc.height]).toEqual([S6.width, S6.height]);
		const nodes = doc.scenes[0]!.layers.flatMap((layer) => walk(layer.children));
		const videos = nodes.filter((node) => node.type === 'video');
		expect(videos.map((node) => node.type === 'video' && node.assetId)).toEqual([...BENCH_VIDEO_ASSETS]);
		expect(videos.every((node) => node.type === 'video' && node.loop && node.muted)).toBe(true);
		expect(Object.values(doc.assets).filter((asset) => asset.kind === 'video').every((asset) => asset.width === 1920 && asset.height === 1080)).toBe(true);
		const mixed = nodes.filter((node) => node.type !== 'video');
		expect(mixed).toHaveLength(500);
		// Every kind of the mix about equally often, each node animated.
		const kinds = new Map<string, number>();
		for (const node of mixed) {
			const kind = node.type === 'shape' ? node.shape : node.type;
			kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
		}
		expect([...kinds.keys()].sort()).toEqual([...S6_NODE_KINDS].sort());
		expect(Math.min(...kinds.values())).toBeGreaterThanOrEqual(71);
		expect(mixed.every((node) => typeof node.transform.x === 'object')).toBe(true);
		expect(mixed.every((node) => node.transform.x !== undefined && (node.transform.x as { keyframes: unknown[] }).keyframes.length === 2)).toBe(true);
		const s6Video = s6Document({ videos: 0, nodes: 10, fontFormat: 'woff' });
		expect(parseDocument(s6Video).ok).toBe(true);
		expect(Object.keys(s6Video.assets).sort()).toEqual(['bench-inter-400', BENCH_IMAGE_ASSET].sort());
		expect(s6Video.assets['bench-inter-400']?.mime).toBe('font/woff');
	});

	it('3D frame budget (CF-308): six animated 3D nodes (GLB, OBJ, four primitives) with 2D content on a valid 1080p scene', () => {
		const doc = frame3dDocument();
		expect(parseDocument(doc).ok).toBe(true);
		expect([doc.width, doc.height]).toEqual([1920, 1080]);
		const nodes = doc.scenes[0]!.layers.flatMap((layer) => walk(layer.children));
		const models = nodes.filter((node) => node.type === 'model3d');
		expect(models).toHaveLength(FRAME_3D.models);
		const sources = models.map((node) => (node.source.kind === 'asset' ? node.source.assetId : node.source.shape));
		expect(sources).toEqual([BENCH_GLB_ASSET, BENCH_OBJ_ASSET, 'cube', 'torus', 'crystal', 'mockup']);
		expect(models.filter((node) => node.environment === 'room').length).toBeGreaterThanOrEqual(4);
		// Every 3D node changes every frame: a keyframed turn, and a spin on all but the GLB (which plays its clip).
		expect(models.every((node) => typeof node.rotY === 'object')).toBe(true);
		expect(models.every((node) => Math.min(node.width, node.height) >= 300)).toBe(true);
		expect(nodes.filter((node) => node.type === 'shape')).toHaveLength(FRAME_3D.shapes + 1);
		expect(nodes.some((node) => node.type === 'text') && nodes.some((node) => node.type === 'image')).toBe(true);
	});

	it('tells software WebGL from a GPU by the unmasked renderer string', () => {
		expect(FRAME_3D_BUDGET_MS).toBe(16);
		for (const software of [
			'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)',
			'Google SwiftShader',
			'llvmpipe (LLVM 15.0.7, 256 bits)',
			'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
			'',
			'unknown'
		])
			expect(softwareGl(software), software).toBe(true);
		for (const gpu of [
			'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version)',
			'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
			'Mesa Intel(R) UHD Graphics 620 (KBL GT2)'
		])
			expect(softwareGl(gpu), gpu).toBe(false);
	});

	it('stress: text, picture, video and a 3D node in one valid scene', () => {
		const doc = stressDocument();
		expect(parseDocument(doc).ok).toBe(true);
		const types = doc.scenes[0]!.layers[0]!.children.map((node) => node.type).sort();
		expect(types).toEqual(['image', 'model3d', 'shape', 'text', 'video']);
	});

	it('scaledDocument draws the Studio demo at 1920 x 1080 through one scaled group per layer', () => {
		const demo = demoDocument({ regular: 'asset:inter-400.woff', bold: 'asset:inter-700.woff' });
		const scaled = scaledDocument(demo);
		expect(parseDocument(scaled).ok).toBe(true);
		expect([scaled.width, scaled.height]).toEqual([1920, 1080]);
		for (const layer of scaled.scenes.flatMap((scene) => scene.layers)) {
			if (layer.children.length === 0) continue;
			expect(layer.children).toHaveLength(1);
			expect(layer.children[0]).toMatchObject({ type: 'group', transform: { scaleX: 1.5, scaleY: 1.5 } });
		}
		expect(() => scaledDocument(demo, 1920, 1200)).toThrow(/cannot scale/u);
	});

	it('firstMs cuts the demo to exactly 10 s with its music clips; onlyScenes keeps the assets a scene can use', () => {
		const demo = demoDocument({ regular: 'asset:inter-400.woff', bold: 'asset:inter-700.woff' });
		const clip = firstMs(demo, 10_000);
		expect(parseDocument(clip).ok).toBe(true);
		expect(clip.scenes.reduce((sum, scene) => sum + scene.durationMs, 0)).toBe(10_000);
		expect(clip.audioTracks.flatMap((track) => track.clips).every((entry) => entry.startMs + entry.durationMs <= 10_000)).toBe(true);
		const cover = onlyScenes(demo, ['cover']);
		expect(parseDocument(cover).ok).toBe(true);
		expect(cover.scenes.map((scene) => scene.id)).toEqual(['cover']);
		// No video, audio or 3D media left (nothing to transcode); pictures and fonts kept.
		expect(Object.values(cover.assets).some((asset) => asset.kind === 'video' || asset.kind === 'audio' || asset.kind === 'model3d')).toBe(false);
		expect(Object.values(cover.assets).some((asset) => asset.kind === 'image')).toBe(true);
		expect(() => onlyScenes(demo, ['nope'])).toThrow(/missing scene/u);
	});
});
