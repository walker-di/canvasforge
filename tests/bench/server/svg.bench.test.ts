// The SVG fast path (CF-505, plan 2.12 step 2 and PRD section 8): `renderBundle` with `{ kind: 'svg' }` in
// Node, no browser, timed from the bundle bytes to the written SVG ("JSON parse to final buffer": unpack,
// validation, font parsing for outlining, toSVG, write). Per page = per scene: one cold run each, then
// SVG_WARMUP_ROUNDS untimed rounds over every page, then SVG_WARM_RUNS timed rounds, each page once per
// round in turn; a page's value is the median of its best-of-SVG_BEST_OF runs (medianOfBest). The hard
// gate of the KPI benches: every Studio demo page's value under 50 ms. The
// 500-node S6 scene is timed and recorded but not gated (SVG_GATED_BUNDLES in results.ts). A fixed CPU
// workload (calibrationWork) is timed between the rounds and recorded, to tell a slower runner from a
// slower page.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { renderBundle } from '@canvasforge/render-server';
import { OUT } from '../paths.js';
import { SVG_BEST_OF, SVG_GATE_MS, SVG_WARMUP_ROUNDS, SVG_WARM_RUNS, calibrationWork, median, medianOfBest, metric, percentile, recordJson, svgPageMetric, svgSchedule, type BenchRecord, type Metric } from '../results.js';
import { s6StillBundle, studioBundle, type BenchBundle } from './bundles.js';

const dirs: string[] = [];
afterAll(async () => {
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Page {
	bench: BenchBundle;
	sceneId: string;
	cold: number;
	warm: number[];
}

async function renderPage(page: Page, workDir: string): Promise<number> {
	const started = performance.now();
	const result = await renderBundle({ bundle: page.bench.bundle, output: { kind: 'svg', sceneId: page.sceneId }, workDir });
	const elapsed = performance.now() - started;
	await rm(result.path, { force: true });
	return elapsed;
}

function timeCalibration(): number {
	const started = performance.now();
	if (calibrationWork() === 0) throw new Error('calibration hash 0');
	return performance.now() - started;
}

describe('SVG fast path (CF-505)', () => {
	it(`every page of the Studio demo renders in under ${SVG_GATE_MS} ms warm (the 1080p S6 scene recorded)`, async () => {
		const workDir = await mkdtemp(join(tmpdir(), 'cf-bench-svg-'));
		dirs.push(workDir);
		const metrics: Metric[] = [];
		const series: Record<string, number[]> = {};
		const pages: Page[] = [];
		for (const bench of [await studioBundle(), await s6StillBundle()]) for (const scene of bench.doc.scenes) pages.push({ bench, sceneId: scene.id, cold: 0, warm: [] });
		for (const page of pages) page.cold = await renderPage(page, workDir);
		const calibration: number[] = [];
		for (const run of svgSchedule(pages.length, SVG_WARMUP_ROUNDS, SVG_WARM_RUNS)) {
			const page = pages[run.page]!;
			const elapsed = await renderPage(page, workDir);
			if (run.timed) page.warm.push(elapsed);
			// Once per timed round, between pages.
			if (run.timed && run.page === 0) calibration.push(timeCalibration());
		}
		for (const page of pages) {
			const id = `${page.bench.name}/${page.sceneId}`;
			series[id] = page.warm.map((value) => Math.round(value * 100) / 100);
			metrics.push(svgPageMetric({ bench: page.bench.name, sceneId: page.sceneId, warm: page.warm, cold: page.cold }));
		}
		series['calibration'] = calibration.map((value) => Math.round(value * 100) / 100);
		metrics.push(
			metric({
				id: 'svg-calibration',
				label: `Runner calibration: fixed string workload (median of ${Math.floor(calibration.length / SVG_BEST_OF)} best-of-${SVG_BEST_OF})`,
				value: medianOfBest(calibration, SVG_BEST_OF),
				unit: 'ms',
				gate: 'report',
				note: `median ${median(calibration).toFixed(1)} ms, p95 ${percentile(calibration, 95).toFixed(1)} ms; compare across runs before reading a slower page as a regression`
			})
		);
		const record: BenchRecord = {
			bench: 'svg-fast-path',
			title: 'SVG fast path (hard gate: Studio demo pages)',
			environment: { node: process.version, platform: `${process.platform} ${process.arch}`, cpus: `${cpus().length} x ${cpus()[0]?.model ?? 'unknown'}` },
			metrics,
			series,
			notes: [
				'renderBundle({ output: { kind: "svg", sceneId } }) from the bundle bytes to the SVG file: unpack and validate, outline fonts, toSVG, write.',
				`One cold run per page, ${SVG_WARMUP_ROUNDS} untimed rounds over all pages, then ${SVG_WARM_RUNS} timed rounds (every page once per round, in turn); the value is the median of each page's best-of-${SVG_BEST_OF} runs.`,
				'The calibration is a fixed string-building workload timed once per round: GitHub runners differ by about 2x, so compare it across runs before reading a slower page as a regression.',
				'Hard gate: the Studio demo pages. The 500-node S6 scene is recorded only: about 37 ms on an M1 Max leaves too little headroom for a slower runner.'
			],
			recordedAt: new Date().toISOString()
		};
		await mkdir(OUT, { recursive: true });
		await writeFile(join(OUT, 'svg-fast-path.json'), recordJson(record));
		for (const entry of metrics) console.info(`${entry.label}: ${entry.value?.toFixed(1)} ms (${entry.note})`);
		expect(metrics.some((entry) => entry.gate === 'hard')).toBe(true);
		for (const entry of metrics) if (entry.gate === 'hard') expect(entry.pass, `${entry.label}: ${entry.value} ms`).toBe(true);
	});
});
