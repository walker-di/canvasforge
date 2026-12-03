/**
 * Result records, statistics and gates of the stress and KPI benches (CF-505). Pure (no DOM, no Node), so
 * the browser benches, the Node benches, `report.ts` and the unit tests share one definition of every
 * target and tolerance.
 */

/** PRD section 8: a 1080p still on the server, warm, from JSON parse to the final buffer (ms). Reported, not gated (plan 2.14). */
export const STILL_TARGET_MS = 500;
/** Plan 2.12 step 2 and PRD section 8: the SVG fast path per page (ms). The hard gate: a slower page fails the job. */
export const SVG_GATE_MS = 50;
/** PRD section 8: render time of a 10 s 1080p30 clip over its duration, on CPU. Reported (the plan does not gate it). */
export const VIDEO_FACTOR_CPU_TARGET = 4;
/** PRD section 8: the same factor on GPU instances (none in CI; listed for the report). */
export const VIDEO_FACTOR_GPU_TARGET = 1.5;
/** RNF-01: the editor holds 60 FPS (S6 scene). Reported: CI draws with SwiftShader, not a reference machine. */
export const FPS_TARGET = 60;
/**
 * CF-308: the 60 FPS frame budget (ms) of a 1080p stage with several 3D nodes, on hardware WebGL. Hard on a
 * GPU (`bun run bench:3d`): the 95th percentile frame cost, GPU work included, at most this. Not gated on
 * software WebGL (see {@link softwareGl}), where the 2D frame alone is over 33 ms at 1080p.
 */
export const FRAME_3D_BUDGET_MS = 16;
/**
 * Whether an unmasked WebGL renderer string (`WEBGL_debug_renderer_info`) names a software rasteriser:
 * SwiftShader (Chromium's default in headless and CI), Mesa llvmpipe / softpipe, or Windows' Basic Render
 * Driver (WARP). An empty or unknown string counts as software, so the GPU gate never runs on a guess.
 */
export function softwareGl(renderer: string): boolean {
	if (renderer.trim() === '' || renderer === 'unknown') return true;
	return /swiftshader|llvmpipe|softpipe|software|basic render driver|microsoft basic|warp/i.test(renderer);
}
/** Mount / destroy stress: the mean JS heap of the last 10 cycles may exceed the mean of cycles 10 to 20 by at most this share. */
export const HEAP_TOLERANCE = 0.1;
/**
 * Server stress, the hard memory gate: the server's JS heap after two forced GCs (`heapUsed`), mean of
 * jobs 41-50 at most this share above the mean of jobs 11-20. Measured locally in the CI job mix
 * (CF-505 follow-up): +1.9 % without video jobs, +1.3 % with the producer signal fix, +6.2 % with the
 * leak it fixed (about 0.9 MB per MP4 job).
 */
export const HEAP_GC_TOLERANCE = 0.04;
/**
 * Server stress: container RSS, median of jobs 41-50 within this share (either way) of the median of jobs
 * 11-20. A loose band for gross native growth only: raw RSS moves by about 40 MB either way with V8's heap
 * headroom and the allocator (drops when V8 shrinks its heap, spikes after cancelled jobs), so the plan's
 * +/-10 % on RSS cannot tell a leak from that noise; the heap after GC is the leak gate.
 */
export const RSS_TOLERANCE = 0.25;
/** Mount / destroy cycles (plan 2.14). */
export const STRESS_CYCLES = 100;
/** Sequential server jobs in one container (plan 2.14). */
export const SERVER_STRESS_JOBS = 50;
/**
 * Mount / destroy stress: destroyed editors still reachable after the final forced GC, at most. The heap
 * window gate alone cannot see an editor kept alive after destroy (about 40 KB a cycle, under the 10 %
 * window allowance); a `WeakRef` per editor can. One is allowed for a reference the last cycle's
 * timers or the CDP session may still hold.
 */
export const RETAINED_EDITORS_MAX = 1;
/**
 * The SVG fast-path bundles whose pages are the hard gate: the Studio demo's pages (plan 2.12 step 2,
 * "per page"). The 500-node S6 scene is recorded, not gated: its 37 ms on an M1 Max leaves too little
 * headroom for a slower CI runner to tell a regression from the hardware.
 */
export const SVG_GATED_BUNDLES: readonly string[] = ['studio-demo'];
/**
 * SVG fast path: untimed rounds over every page before the timed ones, so the gate measures warm code. Without
 * them the first page timed (the Studio demo cover) carried V8's warm-up: its 10 "warm" runs fell from 72 to
 * 42 ms in stress run 47121595175 and from 60 to 33 ms in 47015114782.
 */
export const SVG_WARMUP_ROUNDS = 3;
/**
 * SVG fast path: timed rounds. Each round renders every page once, in turn, so a pause of the shared runner
 * spreads over all pages instead of landing on one page's consecutive runs.
 */
export const SVG_WARM_RUNS = 30;
/**
 * SVG fast path: a page's gated value is the median of the best of each {@link SVG_BEST_OF} consecutive
 * timed runs ({@link medianOfBest}). Contention on a shared runner only ever adds time, so the best of a
 * few runs drops it; a slower code path is slower in every run, so it still shows in full.
 */
export const SVG_BEST_OF = 3;

/**
 * The median of the minima of consecutive groups of `k` values (a trailing partial group is left out):
 * a timing statistic that ignores slow outliers from a busy machine (at most `k - 1` in a group) but moves
 * with a change that slows every run.
 */
export function medianOfBest(values: readonly number[], k: number): number {
	if (!(k >= 1) || !Number.isInteger(k)) throw new RangeError(`medianOfBest: k must be an integer >= 1, got ${k}`);
	const best: number[] = [];
	for (let i = 0; i + k <= values.length; i += k) best.push(Math.min(...values.slice(i, i + k)));
	if (best.length === 0) throw new Error(`medianOfBest of ${values.length} values in groups of ${k}`);
	return median(best);
}

/**
 * The order of the SVG bench's runs: `warmup` untimed rounds, then `rounds` timed ones, each over page
 * indexes `0..pages-1` in turn.
 */
export function svgSchedule(pages: number, warmup: number, rounds: number): { page: number; timed: boolean }[] {
	const runs: { page: number; timed: boolean }[] = [];
	for (let round = 0; round < warmup + rounds; round++) for (let page = 0; page < pages; page++) runs.push({ page, timed: round >= warmup });
	return runs;
}

/**
 * A fixed CPU workload like the SVG serialiser's (build markup strings, join them, hash the text), timed
 * in the SVG bench beside the pages and recorded, not gated: GitHub's runners differ by about 2x, so when
 * a page is slower, compare this number across the runs before reading it as a regression.
 * @returns a hash of the text, so the work cannot be optimised away.
 */
export function calibrationWork(paths = 40_000): number {
	const parts: string[] = [];
	for (let i = 0; i < paths; i++) {
		const colour = ((Math.imul(i, 2654435761) >>> 8) & 0xffffff).toString(16).padStart(6, '0');
		parts.push(`<path d="M${i % 97} ${i % 89}L${(i * 7) % 101}.5 ${(i * 13) % 103}Z" fill="#${colour}" opacity="${((i % 10) / 10).toFixed(1)}"/>`);
	}
	const text = parts.join('');
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
	return hash >>> 0;
}

/** Editor FPS: the measured window after the warm-up (ms). */
export const FPS_WINDOW_MS = 5000;
/**
 * Editor FPS: frames the window should hold. When fewer have finished after {@link FPS_WINDOW_MS} (a slow
 * runner: SwiftShader draws the two 1080p videos in 300-800 ms per frame), the window runs on until it
 * holds them or reaches {@link FPS_MAX_WINDOW_MS}; FPS stays frames over the window's wall time.
 */
export const FPS_MIN_FRAMES = 3;
/** Editor FPS: the longest measured window (ms). No finished frame in it means playback stalled. */
export const FPS_MAX_WINDOW_MS = 30_000;
/**
 * Editor FPS: the longest wait for the first playback frame after `play()` (ms), before the warm-up. Stress
 * run 47121595175 finished no frame of "two 1080p videos alone" in the old fixed 1 s warm-up plus 5 s window
 * on a slow runner. No frame in this time means playback is broken.
 */
export const FPS_FIRST_FRAME_TIMEOUT_MS = 60_000;

/** Whether the FPS window may close: `elapsed` ms after it opened, holding `frames` finished frames. */
export function fpsWindowDone(frames: number, elapsed: number): boolean {
	if (elapsed >= FPS_MAX_WINDOW_MS) return true;
	return elapsed >= FPS_WINDOW_MS && frames >= FPS_MIN_FRAMES;
}
/**
 * Every record a full stress workflow run writes. A bench that crashes before its end writes none, so the
 * report counts a missing expected record as a failed hard gate.
 */
export const EXPECTED_BENCHES = ['editor-fps', 'editor-stress', 'server-still', 'server-stress', 'server-video', 'svg-fast-path'] as const;

/** One measured number. `gate: 'hard'` fails the bench when `pass` is false; `report` only records it. */
export interface Metric {
	id: string;
	label: string;
	/** `null` when it could not be measured here (then `note` says why). */
	value: number | null;
	unit: string;
	/** Human-readable target, e.g. `< 500 ms`. */
	target?: string;
	gate: 'hard' | 'report';
	/** Whether the value meets the target; `null` without a target or a value. */
	pass: boolean | null;
	note?: string;
}

/** What one bench writes to `tests/bench/out/<bench>.json`. */
export interface BenchRecord {
	bench: string;
	title: string;
	/** Where it ran: browser, renderer, machine, mode. */
	environment: Record<string, string>;
	metrics: Metric[];
	/** Raw per-cycle or per-job series, for the artefact. */
	series?: Record<string, number[]>;
	notes?: string[];
	recordedAt: string;
}

export function mean(values: readonly number[]): number {
	if (values.length === 0) throw new Error('mean of no values');
	return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Linear-interpolated percentile `p` (0..100) of `values`. */
export function percentile(values: readonly number[], p: number): number {
	if (values.length === 0) throw new Error('percentile of no values');
	const sorted = [...values].sort((a, b) => a - b);
	const rank = (Math.min(100, Math.max(0, p)) / 100) * (sorted.length - 1);
	const low = Math.floor(rank);
	const high = Math.ceil(rank);
	return sorted[low]! + (sorted[high]! - sorted[low]!) * (rank - low);
}

export function median(values: readonly number[]): number {
	return percentile(values, 50);
}

/** A window of a series, 1-based and inclusive like the plan's wording ("cycles 10 to 20"). */
export interface Window {
	from: number;
	to: number;
}

/** Result of {@link flatness}. */
export interface Flatness {
	baseline: number;
	final: number;
	/** `final / baseline - 1`. */
	change: number;
	pass: boolean;
}

/**
 * Whether a series stays flat: the mean (or `statistic: 'median'`) of `final` against that of `baseline`
 * (1-based inclusive windows). `mode: 'growth'` allows any drop and at most `tolerance` growth (a heap that
 * shrinks is not a leak); `mode: 'band'` allows `tolerance` either way.
 */
export function flatness(series: readonly number[], baseline: Window, final: Window, tolerance: number, mode: 'growth' | 'band', statistic: 'mean' | 'median' = 'mean'): Flatness {
	const slice = (window: Window): number[] => {
		if (window.from < 1 || window.to > series.length || window.from > window.to) throw new Error(`window ${window.from}..${window.to} outside a series of ${series.length}`);
		return series.slice(window.from - 1, window.to);
	};
	const of = statistic === 'median' ? median : mean;
	const base = of(slice(baseline));
	const last = of(slice(final));
	const change = base === 0 ? (last === 0 ? 0 : Infinity) : last / base - 1;
	const pass = mode === 'growth' ? change <= tolerance : Math.abs(change) <= tolerance;
	return { baseline: base, final: last, change, pass };
}

/** The last `count` items of a series as a 1-based window. */
export function lastWindow(length: number, count: number): Window {
	return { from: Math.max(1, length - count + 1), to: length };
}

/** A metric with `pass` worked out from `value` against `limit` (`below`: value < limit). */
export function metric(input: Omit<Metric, 'pass'> & { limit?: number; compare?: 'below' | 'atMost' | 'atLeast' }): Metric {
	const { limit, compare = 'below', ...rest } = input;
	let pass: boolean | null = null;
	if (limit !== undefined && rest.value !== null) {
		pass = compare === 'below' ? rest.value < limit : compare === 'atMost' ? rest.value <= limit : rest.value >= limit;
	}
	return { ...rest, pass };
}

/**
 * Whether a count series never rises above its value at the 1-based index `from` from there on (resource
 * counts after destroy: the baseline after the warm-up cycle may include page-lifetime singletons).
 */
export function staysAtMost(series: readonly number[], from: number): { reference: number; max: number; last: number; pass: boolean } {
	if (from < 1 || from > series.length) throw new Error(`index ${from} outside a series of ${series.length}`);
	const later = series.slice(from - 1);
	const reference = later[0]!;
	const max = Math.max(...later);
	return { reference, max, last: later[later.length - 1]!, pass: max <= reference };
}

/** Destroyed objects still reachable through their `WeakRef` (call after a forced GC). */
export function stillAlive(refs: readonly WeakRef<object>[]): number {
	let alive = 0;
	for (const ref of refs) if (ref.deref() !== undefined) alive++;
	return alive;
}

/** The SVG fast-path metric of one page: hard-gated for the {@link SVG_GATED_BUNDLES}, recorded otherwise. */
export function svgPageMetric(input: { bench: string; sceneId: string; warm: readonly number[]; cold: number }): Metric {
	const id = `${input.bench}/${input.sceneId}`;
	const gated = SVG_GATED_BUNDLES.includes(input.bench);
	return metric({
		id: `svg-${id}`,
		label: `SVG page ${id} (warm: median of ${Math.floor(input.warm.length / SVG_BEST_OF)} best-of-${SVG_BEST_OF})`,
		value: medianOfBest(input.warm, SVG_BEST_OF),
		unit: 'ms',
		target: `< ${SVG_GATE_MS} ms`,
		gate: gated ? 'hard' : 'report',
		limit: SVG_GATE_MS,
		note: `median ${median(input.warm).toFixed(1)} ms, p95 ${percentile(input.warm, 95).toFixed(1)} ms of ${input.warm.length} runs, cold ${input.cold.toFixed(1)} ms${gated ? '' : '; recorded, not gated (S6 stress scene)'}`
	});
}

/** Expected benches without a record. */
export function missingBenches(records: readonly BenchRecord[], expected: readonly string[]): string[] {
	const found = new Set(records.map((record) => record.bench));
	return expected.filter((bench) => !found.has(bench));
}

/** Every failed hard gate as `<bench>: <label>`, a missing expected record included. */
export function gateFailures(records: readonly BenchRecord[], expected: readonly string[] = []): string[] {
	return [
		...missingBenches(records, expected).map((bench) => `${bench}: no record (the bench did not run or did not finish)`),
		...records.flatMap((record) => failures(record).map((entry) => `${record.bench}: ${entry.label}`))
	];
}

/** Hard-gated metrics that failed. */
export function failures(record: BenchRecord): Metric[] {
	return record.metrics.filter((entry) => entry.gate === 'hard' && entry.pass === false);
}

const formatValue = (entry: Metric): string => {
	if (entry.value === null) return 'not measured';
	const value = Math.abs(entry.value) >= 100 || Number.isInteger(entry.value) ? entry.value.toFixed(0) : entry.value.toFixed(entry.unit === '%' ? 1 : 2);
	return `${value} ${entry.unit}`.trim();
};

const status = (entry: Metric): string => {
	if (entry.pass === null) return entry.value === null ? 'n/a' : 'recorded';
	if (entry.pass) return 'pass';
	return entry.gate === 'hard' ? '**FAIL**' : 'miss (reported)';
};

const cell = (text: string): string => text.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');

/**
 * The Markdown summary (GitHub job summary and `kpi.md`) of a set of records. `expected` names the benches
 * that should have written one: a missing one is listed as a failed hard gate.
 */
export function renderMarkdown(records: readonly BenchRecord[], expected: readonly string[] = []): string {
	const lines: string[] = ['# CanvasForge stress and KPI benches', ''];
	const failed = gateFailures(records, expected);
	if (records.length === 0 && failed.length === 0) return `${lines.join('\n')}No bench records were found.\n`;
	lines.push(failed.length === 0 ? 'Hard gates: all pass.' : `Hard gates failed: ${failed.map(cell).join('; ')}.`, '');
	for (const record of records) {
		lines.push(`## ${record.title}`, '');
		const env = Object.entries(record.environment);
		if (env.length > 0) lines.push(env.map(([key, value]) => `${key}: ${value}`).join(' · '), '');
		lines.push('| Metric | Value | Target | Gate | Status | Note |', '|---|---|---|---|---|---|');
		for (const entry of record.metrics) {
			lines.push(`| ${cell(entry.label)} | ${cell(formatValue(entry))} | ${cell(entry.target ?? '')} | ${entry.gate} | ${status(entry)} | ${cell(entry.note ?? '')} |`);
		}
		lines.push('');
		for (const note of record.notes ?? []) lines.push(`- ${note}`);
		if ((record.notes ?? []).length > 0) lines.push('');
	}
	return `${lines.join('\n')}\n`;
}

/** Check a parsed JSON value is a {@link BenchRecord} (the report reads files other jobs wrote). */
export function isBenchRecord(value: unknown): value is BenchRecord {
	if (typeof value !== 'object' || value === null) return false;
	const record = value as Partial<BenchRecord>;
	return (
		typeof record.bench === 'string' &&
		typeof record.title === 'string' &&
		typeof record.recordedAt === 'string' &&
		typeof record.environment === 'object' &&
		record.environment !== null &&
		Array.isArray(record.metrics) &&
		record.metrics.every((entry) => typeof entry === 'object' && entry !== null && typeof entry.id === 'string' && (entry.value === null || typeof entry.value === 'number'))
	);
}

/** Serialise a record for `out/<bench>.json`. */
export function recordJson(record: BenchRecord): string {
	return `${JSON.stringify(record, null, '\t')}\n`;
}
