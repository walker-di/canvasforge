// The SVG fast path (CF-505, plan 2.12 step 2 and PRD section 8): `renderBundle` with `{ kind: 'svg' }` in
// Node, no browser, timed from the bundle bytes to the written SVG ("JSON parse to final buffer": unpack,
// validation, font parsing for outlining, toSVG, write). Per page = per scene: one cold run, then the
// median of 10 warm runs. The hard gate of the KPI benches: every Studio demo page's warm median under
// 50 ms. The 500-node S6 scene is timed and recorded but not gated (SVG_GATED_BUNDLES in results.ts).
import { rm } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir, cpus } from 'node:os';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { renderBundle } from '@canvasforge/render-server';
import { OUT } from '../paths.js';
import { SVG_GATE_MS, recordJson, svgPageMetric, type BenchRecord, type Metric } from '../results.js';
import { s6StillBundle, studioBundle, type BenchBundle } from './bundles.js';

const WARM_RUNS = 10;
const dirs: string[] = [];
afterAll(async () => {
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function timePages(bench: BenchBundle, workDir: string): Promise<{ sceneId: string; cold: number; warm: number[] }[]> {
	const pages: { sceneId: string; cold: number; warm: number[] }[] = [];
	for (const scene of bench.doc.scenes) {
		const run = async (): Promise<number> => {
			const started = performance.now();
			const result = await renderBundle({ bundle: bench.bundle, output: { kind: 'svg', sceneId: scene.id }, workDir });
			const elapsed = performance.now() - started;
			await rm(result.path, { force: true });
			return elapsed;
		};
		const cold = await run();
		const warm: number[] = [];
		for (let i = 0; i < WARM_RUNS; i++) warm.push(await run());
		pages.push({ sceneId: scene.id, cold, warm });
	}
	return pages;
}

describe('SVG fast path (CF-505)', () => {
	it(`every page of the Studio demo renders in under ${SVG_GATE_MS} ms warm (the 1080p S6 scene recorded)`, async () => {
		const workDir = await mkdtemp(join(tmpdir(), 'cf-bench-svg-'));
		dirs.push(workDir);
		const metrics: Metric[] = [];
		const series: Record<string, number[]> = {};
		for (const bench of [await studioBundle(), await s6StillBundle()]) {
			for (const page of await timePages(bench, workDir)) {
				const id = `${bench.name}/${page.sceneId}`;
				series[id] = page.warm.map((value) => Math.round(value * 100) / 100);
				metrics.push(svgPageMetric({ bench: bench.name, sceneId: page.sceneId, warm: page.warm, cold: page.cold }));
			}
		}
		const record: BenchRecord = {
			bench: 'svg-fast-path',
			title: 'SVG fast path (hard gate: Studio demo pages)',
			environment: { node: process.version, platform: `${process.platform} ${process.arch}`, cpus: `${cpus().length} x ${cpus()[0]?.model ?? 'unknown'}` },
			metrics,
			series,
			notes: ['renderBundle({ output: { kind: "svg", sceneId } }) from the bundle bytes to the SVG file: unpack and validate, outline fonts, toSVG, write.', 'Hard gate: the Studio demo pages. The 500-node S6 scene is recorded only: about 37 ms on an M1 Max leaves too little headroom for a slower runner.'],
			recordedAt: new Date().toISOString()
		};
		await mkdir(OUT, { recursive: true });
		await writeFile(join(OUT, 'svg-fast-path.json'), recordJson(record));
		for (const entry of metrics) console.info(`${entry.label}: ${entry.value?.toFixed(1)} ms (${entry.note})`);
		expect(metrics.some((entry) => entry.gate === 'hard')).toBe(true);
		for (const entry of metrics) if (entry.gate === 'hard') expect(entry.pass, `${entry.label}: ${entry.value} ms`).toBe(true);
	});
});
