// `bench:report` (CF-505): a bench that crashed before writing its record must not vanish from the KPI
// summary, and `--gate` must fail on it.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROOT } from '../paths.js';
import { metric, recordJson, type BenchRecord } from '../results.js';

let dir: string;

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'cf-bench-report-'));
	// What the editor job's artefact holds when the stress bench crashed: only a passing SVG record.
	const svg: BenchRecord = {
		bench: 'svg-fast-path',
		title: 'SVG fast path',
		environment: {},
		metrics: [metric({ id: 'svg-studio-demo/cover', label: 'cover', value: 30, unit: 'ms', gate: 'hard', limit: 50 })],
		recordedAt: '2026-12-02T00:00:00.000Z'
	};
	await mkdir(join(dir, 'in/bench-editor'), { recursive: true });
	await writeFile(join(dir, 'in/bench-editor/svg-fast-path.json'), recordJson(svg));
});

afterAll(async () => {
	await rm(dir, { recursive: true, force: true });
});

const report = (...args: string[]): { status: number | null; markdown: Promise<string> } => {
	const out = join(dir, `out-${args.join('-').replace(/[^a-z]/giu, '')}`);
	const result = spawnSync('bun', [join(ROOT, 'tests/bench/report.ts'), join(dir, 'in'), '--out', out, ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
	return { status: result.status, markdown: readFile(join(out, 'kpi.md'), 'utf8') };
};

describe('bench:report', () => {
	it('with --expect all, a missing record fails the gate and the summary names it', async () => {
		const { status, markdown } = report('--expect', 'all', '--gate');
		expect(status).toBe(1);
		const text = await markdown;
		expect(text).not.toContain('Hard gates: all pass.');
		for (const bench of ['editor-stress', 'editor-fps', 'server-still', 'server-video', 'server-stress']) expect(text).toContain(`${bench}: no record`);
	});

	it('passes when every expected record is there and passes', async () => {
		const { status, markdown } = report('--expect', 'svg-fast-path', '--gate');
		expect(status).toBe(0);
		expect(await markdown).toContain('Hard gates: all pass.');
	});
});
