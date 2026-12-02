import { describe, expect, test } from 'bun:test';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { REPO_ROOT } from './fixture.ts';

const json = async (path: string) => JSON.parse(await readFile(join(REPO_ROOT, path), 'utf8')) as Record<string, unknown>;

describe('changesets config', () => {
	test('matches CF-001: base branch, access, internal bumps, private packages', async () => {
		const config = await json('.changeset/config.json');
		expect(config.baseBranch).toBe('main');
		expect(config.access).toBe('public');
		expect(config.updateInternalDependencies).toBe('patch');
		expect((config.privatePackages as Record<string, unknown>).version).toBe(false);
	});

	test('exporter-svg, exporter-pdf and render-server (which depend on it) are ignored, so a core release cannot bump them past 0.0.0', async () => {
		const config = await json('.changeset/config.json');
		expect(config.ignore).toEqual(['@canvasforge/exporter-svg', '@canvasforge/exporter-pdf', '@canvasforge/render-server']);
		expect((await json('packages/exporter-svg/package.json')).version).toBe('0.0.0');
		expect((await json('packages/exporter-pdf/package.json')).version).toBe('0.0.0');
		expect((await json('packages/render-server/package.json')).version).toBe('0.0.0');
	});

	test('no changeset mixes an ignored package with released ones (changeset version refuses such a file)', async () => {
		const ignored = new Set((await json('.changeset/config.json')).ignore as string[]);
		const files = (await readdir(join(REPO_ROOT, '.changeset'))).filter((name) => name.endsWith('.md') && name !== 'README.md');
		expect(files.length).toBeGreaterThan(0);
		for (const name of files) {
			const text = await readFile(join(REPO_ROOT, '.changeset', name), 'utf8');
			const front = /^---\n([\s\S]*?)\n---/u.exec(text)?.[1] ?? '';
			const packages = [...front.matchAll(/^['"]?(@[^'":]+)['"]?\s*:/gmu)].map((match) => match[1]!);
			expect(packages.length, name).toBeGreaterThan(0);
			const mixed = packages.some((pkg) => ignored.has(pkg)) && packages.some((pkg) => !ignored.has(pkg));
			expect(mixed, `${name}: ${packages.join(', ')}`).toBe(false);
		}
	});

	test('core and renderer-pixi are at 0.1.0', async () => {
		expect((await json('packages/core/package.json')).version).toBe('0.1.0');
		expect((await json('packages/renderer-pixi/package.json')).version).toBe('0.1.0');
	});
});

describe('CI workflow', () => {
	test('runs every gate as its own step that still runs after an earlier gate fails', async () => {
		const ci = await readFile(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
		const steps = ci.split(/\n\s+- /).slice(1);
		for (const command of [
			'bunx tsc -b',
			'bun run typecheck:scripts',
			'bun run typecheck:runtime',
			'bun run typecheck:worker',
			'bun run dry-run:worker',
			'bun run build:runtime',
			'bun run schema:check',
			'bun run lint',
			'bun run check:deps',
			'bun run check:determinism',
			'bun run test:scripts',
			'bun run check:svelte',
			'bun run build:svelte',
			'bun run build:studio',
			'bunx playwright install --with-deps chromium',
			'bun run test:all'
		]) {
			const step = steps.find((s) => s.includes(`run: ${command}\n`) || s.trimEnd().endsWith(`run: ${command}`));
			expect(step, command).toBeDefined();
			expect(step).toContain("!cancelled() && steps.install.outcome == 'success'");
		}
	});

	test('lints the HyperFrames exports once the runtime bundles are built (CF-401)', async () => {
		const ci = await readFile(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
		const steps = ci.split(/\n\s+- /).slice(1);
		const runtime = steps.findIndex((s) => s.trimEnd().endsWith('run: bun run build:runtime'));
		const lint = steps.findIndex((s) => s.trimEnd().endsWith('run: bun run lint:hyperframes'));
		expect(steps[runtime]).toContain('id: runtime');
		expect(lint).toBeGreaterThan(runtime);
		expect(steps[lint]).toContain("!cancelled() && steps.runtime.outcome == 'success'");
		// The tests import the bundles too: they are built before the test step.
		expect(runtime).toBeLessThan(steps.findIndex((s) => s.trimEnd().endsWith('run: bun run test:all')));
	});

	test('the root check script runs every gate, including the script type-check', async () => {
		const scripts = (await json('package.json')).scripts as Record<string, string>;
		expect(scripts.check).toBe(
			'tsc -b && bun run typecheck:scripts && bun run typecheck:runtime && bun run typecheck:worker && bun run schema:check && bun run check:deps && bun run check:determinism && bun run lint && bun run check:svelte'
		);
		// apps/render-worker (CF-406): its own tsconfig (Workers types) and a credential-free Wrangler dry run.
		expect(scripts['typecheck:worker']).toBe('tsc -p apps/render-worker/tsconfig.json');
		expect(scripts['dry-run:worker']).toBe('bun run --cwd apps/render-worker dry-run');
		expect(scripts['check:svelte']).toBe('bun run --cwd packages/svelte check && bun run --cwd apps/studio check');
		expect(scripts['typecheck:scripts']).toBe('tsc -p scripts/test/tsconfig.json');
		expect(scripts['typecheck:runtime']).toBe('tsc -p packages/exporter-hyperframes/runtime/tsconfig.json');
	});

	test('the Svelte package dist and the HyperFrames runtime bundles are built by the root build, CI and prepack', async () => {
		const scripts = (await json('package.json')).scripts as Record<string, string>;
		expect(scripts.build).toBe('tsc -b && bun run build:runtime && bun run build:svelte');
		expect(scripts['build:runtime']).toBe('bun scripts/build-hyperframes-runtime.ts');
		expect(scripts['build:svelte']).toBe('bun run --cwd packages/svelte build');
		const svelte = await json('packages/svelte/package.json');
		const own = svelte.scripts as Record<string, string>;
		expect(own.build).toBe('svelte-package -i src -o dist');
		expect(own.prepack).toBe(own.build);
		expect(svelte.files).toContain('dist');
	});
});

describe('Studio build', () => {
	test("maps jsPDF's optional dependencies (html2canvas, canvg, dompurify) to a stub, so the build ships none of their code", async () => {
		const config = (await import(join(REPO_ROOT, 'apps/studio/vite.config.ts'))).default as { resolve: { alias: { find: RegExp | string; replacement: string }[] } };
		for (const name of ['html2canvas', 'canvg', 'dompurify']) {
			const alias = config.resolve.alias.find((entry) => (typeof entry.find === 'string' ? entry.find === name : entry.find.test(name)));
			expect(alias?.replacement).toBe(join(REPO_ROOT, 'apps/studio/src/lib/jspdf-optional.ts'));
		}
		// jsPDF loads them with import() and reports a failed load: the stub fails to load.
		await expect(import(join(REPO_ROOT, 'apps/studio/src/lib/jspdf-optional.ts'))).rejects.toThrow(/not part of the CanvasForge Studio build/);
	});
});

describe('render-server Dockerfile (CF-404)', () => {
	const runtimeStage = async () => {
		const text = await readFile(join(REPO_ROOT, 'packages/render-server/Dockerfile'), 'utf8');
		// Instructions of the last stage, continuation lines joined.
		const stage = text.split(/^FROM /mu).at(-1)!;
		return stage
			.replace(/\\\n/gu, ' ')
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line !== '' && !line.startsWith('#'));
	};

	test('downloads the headless shell before copying the per-commit application, so the download stays a cached layer', async () => {
		const lines = await runtimeStage();
		const ensure = lines.findIndex((line) => line.startsWith('RUN ') && line.includes('browser ensure'));
		const app = lines.findIndex((line) => line.startsWith('COPY ') && line.includes('/deploy'));
		expect(ensure).toBeGreaterThanOrEqual(0);
		expect(app).toBeGreaterThan(ensure);
		// Nothing before the download comes from the build stage's compiled sources.
		const copies = lines.slice(0, ensure).filter((line) => line.startsWith('COPY '));
		expect(copies.every((line) => line.includes('/fonts/'))).toBe(true);
	});

	test('runs node under tini, which reaps the orphaned Chrome helpers node as PID 1 would leave as zombies', async () => {
		const lines = await runtimeStage();
		expect(lines.find((line) => line.startsWith('RUN apt-get'))).toMatch(/\btini\b/u);
		expect(lines).toContain('ENTRYPOINT ["/usr/bin/tini", "--"]');
		expect(lines.at(-1)).toBe('CMD ["node", "dist/server.js"]');
	});
});
