/**
 * `bun run lint:hyperframes` (CF-401, CF-402): export the HyperFrames fixtures (a 2D document, one
 * with audio and video, and the Studio demo; see packages/exporter-hyperframes/test/node-assets.ts)
 * as mode 1 projects, and the mode 2 fixtures (the editable supported-subset document, the media
 * fixture and the Studio demo with a stub `rasterize`) as editable HTML + Web Animations projects, into a
 * scratch folder and run the pinned HyperFrames CLI (`hyperframes lint --json`, the exporter
 * package's devDependency, never a download) on each. Fails when any project has a lint error;
 * warnings and info findings are printed.
 *
 * Needs the built runtime bundles (`bun run build`).
 *
 * Usage: `bun scripts/lint-hyperframes-fixtures.ts [--keep] [--out <dir>]` (`--keep` leaves the
 * exported projects on disk and prints where).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFixedMeasurer } from '../packages/core/src/index.ts';
import { exportFrameSourceProject, exportEditableProject, HYPERFRAMES_VERSION, type HyperFramesProject } from '../packages/exporter-hyperframes/src/index.ts';
import { editableFixtures, nodeFixtures, stubRasterizer } from '../packages/exporter-hyperframes/test/node-assets.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'packages/exporter-hyperframes/node_modules/.bin/hyperframes');

/** One lint finding as `hyperframes lint --json` prints it. */
export interface LintFinding {
	code: string;
	severity: 'error' | 'warning' | 'info';
	message: string;
	file?: string;
}

/** Write a project map into `dir`. */
export function writeProject(project: ReadonlyMap<string, string | Uint8Array>, dir: string): void {
	for (const [path, content] of project) {
		const file = join(dir, path);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content);
	}
}

/** Run the pinned `hyperframes lint --json` on a project folder. */
export function lintProject(dir: string): { findings: LintFinding[]; raw: string } {
	const result = spawnSync(CLI, ['lint', dir, '--json'], { encoding: 'utf8', env: { ...process.env, HYPERFRAMES_NO_UPDATE_CHECK: '1', DO_NOT_TRACK: '1' } });
	const raw = `${result.stdout ?? ''}`;
	const start = raw.indexOf('{');
	if (start < 0) throw new Error(`hyperframes lint printed no JSON (exit ${result.status}): ${raw}${result.stderr ?? ''}`);
	const parsed = JSON.parse(raw.slice(start)) as { findings?: LintFinding[] };
	return { findings: parsed.findings ?? [], raw };
}

/** Resolve `--out <dir>` or create a fresh temporary directory; throws when `--out` has no directory argument. */
export function resolveOutDir(args: readonly string[], prefix: string): { outDir: string; explicit: boolean } {
	const index = args.indexOf('--out');
	if (index === -1) return { outDir: mkdtempSync(join(tmpdir(), prefix)), explicit: false };
	const value = args[index + 1];
	if (!value || value.startsWith('--')) throw new Error('--out requires a directory path');
	return { outDir: resolve(value), explicit: true };
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const keep = args.includes('--keep');
	const { outDir: out, explicit } = resolveOutDir(args, 'cf-hyperframes-lint-');
	let errors = 0;
	try {
		const runs: { name: string; project: () => Promise<HyperFramesProject> }[] = [
			...nodeFixtures().map((fixture) => ({ name: fixture.name, project: () => exportFrameSourceProject(fixture.document, { assets: fixture.assets }) })),
			...editableFixtures().map((fixture) => ({
				name: `editable-${fixture.name}`,
				project: () => exportEditableProject(fixture.document, { assets: fixture.assets, measurer: createFixedMeasurer(), rasterize: stubRasterizer })
			}))
		];
		for (const fixture of runs) {
			const project = await fixture.project();
			const dir = join(out, fixture.name);
			rmSync(dir, { recursive: true, force: true });
			writeProject(project, dir);
			const { findings } = lintProject(dir);
			const counts = { error: 0, warning: 0, info: 0 };
			for (const finding of findings) counts[finding.severity]++;
			errors += counts.error;
			console.log(`hyperframes@${HYPERFRAMES_VERSION} lint ${fixture.name}: ${counts.error} errors, ${counts.warning} warnings, ${counts.info} info`);
			for (const finding of findings) console.log(`  ${finding.severity} ${finding.code}: ${finding.message}`);
		}
	} finally {
		if (keep) console.log(`projects kept in ${out}`);
		else if (!explicit) rmSync(out, { recursive: true, force: true });
	}
	if (errors > 0) process.exit(1);
}
