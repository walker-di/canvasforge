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

	test('no public package is held back (CF-506): the ignore list is empty, so exporter-svg, exporter-pdf and render-server release with the rest', async () => {
		const config = await json('.changeset/config.json');
		expect(config.ignore).toEqual([]);
		for (const name of ['exporter-svg', 'exporter-pdf', 'render-server']) expect((await json(`packages/${name}/package.json`)).private, name).toBeUndefined();
	});

	test('no changeset mixes an ignored package with released ones (changeset version refuses such a file)', async () => {
		const ignored = new Set((await json('.changeset/config.json')).ignore as string[]);
		// Right after a Version Packages merge there are none; that is the normal released state.
		const files = (await readdir(join(REPO_ROOT, '.changeset'))).filter((name) => name.endsWith('.md') && name !== 'README.md');
		for (const name of files) {
			const text = await readFile(join(REPO_ROOT, '.changeset', name), 'utf8');
			const front = /^---\n([\s\S]*?)\n---/u.exec(text)?.[1] ?? '';
			const packages = [...front.matchAll(/^['"]?(@[^'":]+)['"]?\s*:/gmu)].map((match) => match[1]!);
			expect(packages.length, name).toBeGreaterThan(0);
			const mixed = packages.some((pkg) => ignored.has(pkg)) && packages.some((pkg) => !ignored.has(pkg));
			expect(mixed, `${name}: ${packages.join(', ')}`).toBe(false);
		}
	});

	test('core and renderer-pixi carry a release version (0.1.0 or later; Changesets bumps them)', async () => {
		for (const name of ['core', 'renderer-pixi']) {
			const version = String((await json(`packages/${name}/package.json`)).version);
			const match = /^(\d+)\.(\d+)\.(\d+)(?:-[\w.]+)?$/u.exec(version);
			expect(match, `${name}@${version}`).not.toBeNull();
			const [major, minor] = [Number(match![1]), Number(match![2])];
			expect(major > 0 || minor >= 1, `${name}@${version}`).toBe(true);
		}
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
			'bun run typecheck:parity',
			'bun run dry-run:worker',
			'bun run build:runtime',
			'bun run schema:check',
			'bun run lint',
			'bun run check:deps',
			'bun run check:determinism',
			'bun run test:scripts',
			'bun run check:svelte',
			'bun run build:svelte',
			'bun run build:examples',
			'bun run build:studio',
			'bun run check:docs',
			'bun run docs:api',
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
			'tsc -b && bun run typecheck:scripts && bun run typecheck:runtime && bun run typecheck:worker && bun run typecheck:parity && bun run typecheck:bench && bun run schema:check && bun run check:deps && bun run check:determinism && bun run lint && bun run check:svelte && bun run check:docs'
		);
		// CF-504: the guides' samples type-check and the guides quote them unchanged.
		expect(scripts['check:docs']).toBe('bun run --cwd examples/guides check && bun scripts/docs-snippets.ts');
		// The parity suite (CF-407): type-checked against the packages' declarations; its renders are `test:parity`, not `test:all`.
		expect(scripts['typecheck:parity']).toBe('tsc -p tests/parity/tsconfig.json');
		expect(scripts['test:parity']).toBe('bun tests/parity/run.ts');
		// apps/render-worker (CF-406): its own tsconfig (Workers types) and a credential-free Wrangler dry run.
		expect(scripts['typecheck:worker']).toBe('tsc -p apps/render-worker/tsconfig.json');
		expect(scripts['dry-run:worker']).toBe('bun run --cwd apps/render-worker dry-run');
		expect(scripts['check:svelte']).toBe('bun run --cwd packages/svelte check && bun run --cwd apps/studio check');
		expect(scripts['typecheck:scripts']).toBe('tsc -p scripts/test/tsconfig.json');
		expect(scripts['typecheck:runtime']).toBe('tsc -p packages/exporter-hyperframes/runtime/tsconfig.json');
	});

	test('the Svelte package dist and the HyperFrames runtime bundles are built by the root build and CI (no prepack: the release builds first)', async () => {
		const scripts = (await json('package.json')).scripts as Record<string, string>;
		expect(scripts.build).toBe('tsc -b && bun run build:runtime && bun run build:svelte && bun run build:examples');
		expect(scripts['build:runtime']).toBe('bun scripts/build-hyperframes-runtime.ts');
		expect(scripts['build:svelte']).toBe('bun run --cwd packages/svelte build');
		const svelte = await json('packages/svelte/package.json');
		const own = svelte.scripts as Record<string, string>;
		expect(own.build).toBe('svelte-package -i src -o dist');
		expect(own.prepack).toBeUndefined();
		expect(svelte.files).toContain('dist');
	});

	test('checks the package tarballs and runs the guard-script tests after every build they read (CF-506)', async () => {
		const ci = await readFile(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
		const steps = ci.split(/\n\s+- /).slice(1);
		const at = (command: string) => steps.findIndex((s) => s.includes(`run: ${command}\n`) || s.trimEnd().endsWith(`run: ${command}`));
		for (const command of ['bun run check:pack', 'bun run test:scripts']) {
			expect(at(command), command).toBeGreaterThan(at('bunx tsc -b'));
			expect(at(command), command).toBeGreaterThan(at('bun run build:runtime'));
			expect(at(command), command).toBeGreaterThan(at('bun run build:svelte'));
		}
		expect((await json('package.json')).scripts).toMatchObject({ 'check:pack': 'bun scripts/check-pack.ts' });
	});
});

describe('parity workflow (CF-407)', () => {
	test('runs nightly, on `parity`-labelled pull requests and by hand, with both sides in Docker and the report uploaded', async () => {
		const workflow = await readFile(join(REPO_ROOT, '.github/workflows/parity.yml'), 'utf8');
		expect(workflow).toMatch(/schedule:\n\s+- cron: /u);
		expect(workflow).toContain('types: [labeled, opened, synchronize, reopened]');
		expect(workflow).toContain("contains(github.event.pull_request.labels.*.name, 'parity')");
		// Pushes to main that touch the suite or a renderer run it too (a path filter keeps unrelated pushes off it).
		const parsed = Bun.YAML.parse(workflow) as { on: { push?: { branches: string[]; paths: string[] } } };
		expect(parsed.on.push?.branches).toEqual(['main']);
		expect(parsed.on.push?.paths).toEqual(expect.arrayContaining(['fixtures/parity/**', 'tests/parity/**', 'packages/renderer-pixi/src/**', 'packages/render-server/**']));
		expect(workflow).toMatch(/workflow_dispatch:\n\s+inputs:\n\s+update_baselines:/u);
		// The server is the render-server image (same Dockerfile and cache as ci.yml); the client runs in its own image.
		expect(workflow).toContain('file: packages/render-server/Dockerfile');
		expect(workflow).toContain('cache-from: type=gha,scope=render-server');
		expect(workflow).toContain('file: tests/parity/client.Dockerfile');
		expect(workflow).toMatch(/docker run --rm [^\n]*\n?[^\n]*canvasforge-parity-client:ci bun tests\/parity\/run.ts --only client/u);
		expect(workflow).toContain('bun tests/parity/run.ts --only server');
		expect(workflow).toContain('bun tests/parity/run.ts --only compare');
		expect(workflow).toContain("CF_PARITY_DOCKER: '1'");
		expect(workflow).toContain('name: parity-report');
		expect(workflow).toContain('name: parity-baselines');
		// The main CI does not run the renders.
		const ci = await readFile(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
		expect(ci).not.toContain('test:parity');
		expect(ci).not.toContain('tests/parity/run.ts');
	});

	test('builds the packages (dist/ and the HyperFrames runtime) before any vitest step: a fresh checkout has no dist/', async () => {
		const workflow = Bun.YAML.parse(await readFile(join(REPO_ROOT, '.github/workflows/parity.yml'), 'utf8')) as { jobs: Record<string, { steps: { run?: string }[] }> };
		const steps = workflow.jobs.parity!.steps;
		const build = steps.findIndex((step) => step.run?.includes('tsc -b') && step.run.includes('build:runtime'));
		const first = steps.findIndex((step) => step.run?.includes('tests/parity/run.ts'));
		expect(build).toBeGreaterThan(-1);
		expect(first).toBeGreaterThan(build);
	});

	test('nightly, manual and pull-request runs never cancel each other, and other labels do not restart a run', async () => {
		type Concurrency = { group: string; 'cancel-in-progress': unknown };
		const workflow = Bun.YAML.parse(await readFile(join(REPO_ROOT, '.github/workflows/parity.yml'), 'utf8')) as { concurrency?: unknown; jobs: Record<string, { if: string; concurrency: Concurrency }> };
		// Workflow-level concurrency would let a skipped `labeled` run cancel a running one.
		expect(workflow.concurrency).toBeUndefined();
		const job = workflow.jobs.parity!;
		const group = job.concurrency.group;
		// The schedule and workflow_dispatch both have github.ref = refs/heads/main: the event name keeps them apart.
		const resolve = (event: string, pr: string, ref: string): string => group.replace('${{ github.event_name }}', event).replace('${{ github.event.pull_request.number || github.ref }}', pr || ref);
		expect(group.match(/\$\{\{/gu)?.length).toBe(2);
		expect(resolve('schedule', '', 'refs/heads/main')).not.toBe(resolve('workflow_dispatch', '', 'refs/heads/main'));
		expect(resolve('pull_request', '42', 'refs/pull/42/merge')).toBe(resolve('pull_request', '42', 'refs/pull/42/merge'));
		expect(job.concurrency['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}");
		expect(job.if).toContain("github.event.action != 'labeled' || github.event.label.name == 'parity'");
	});

	test('the render-server image context leaves the suite out but keeps its manifest for the frozen install', async () => {
		const ignore = (await readFile(join(REPO_ROOT, '.dockerignore'), 'utf8')).split('\n');
		expect(ignore).toContain('fixtures');
		expect(ignore).toContain('tests/**');
		expect(ignore.indexOf('!tests/parity/package.json')).toBeGreaterThan(ignore.indexOf('tests/**'));
		const root = await json('package.json');
		expect(root.workspaces).toContain('tests/parity');
		const suite = await json('tests/parity/package.json');
		expect(suite.private).toBe(true);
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

describe('Studio on GitHub Pages (CF-503)', () => {
	type Step = { uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, string> };
	type Workflow = {
		on: { push?: { branches: string[] }; workflow_dispatch?: unknown };
		permissions: Record<string, string>;
		concurrency: { group: string; 'cancel-in-progress': boolean };
		jobs: Record<string, { needs?: string; environment?: { name: string }; steps: Step[] }>;
	};

	test('pages.yml builds the Studio with BASE_PATH=/canvasforge on pushes to main and by hand, and deploys the build with the Pages actions', async () => {
		const text = await readFile(join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8');
		const workflow = Bun.YAML.parse(text) as Workflow;
		expect(workflow.on.push?.branches).toEqual(['main']);
		expect('workflow_dispatch' in workflow.on).toBe(true);
		expect(workflow.permissions).toEqual({ contents: 'read', pages: 'write', 'id-token': 'write' });
		expect(workflow.concurrency).toEqual({ group: 'pages', 'cancel-in-progress': false });
		const steps = workflow.jobs.build!.steps;
		const packages = steps.findIndex((step) => step.run?.includes('tsc -b') && step.run.includes('build:runtime'));
		const studio = steps.findIndex((step) => step.run === 'bun run build:studio');
		expect(steps.some((step) => step.run === 'bun install --frozen-lockfile')).toBe(true);
		expect(packages).toBeGreaterThan(-1);
		expect(studio).toBeGreaterThan(packages);
		expect(steps[studio]!.env).toMatchObject({ BASE_PATH: '/canvasforge' }); // plus VITE_DOCS_URL (CF-504, docs-site.test.ts)
		const upload = steps.findIndex((step) => step.uses?.startsWith('actions/upload-pages-artifact@'));
		expect(upload).toBeGreaterThan(studio);
		expect(steps[upload]!.with).toEqual({ path: 'apps/studio/build' });
		const deploy = workflow.jobs.deploy!;
		expect(deploy.needs).toBe('build');
		expect(deploy.environment?.name).toBe('github-pages');
		expect(deploy.steps.some((step) => step.uses?.startsWith('actions/deploy-pages@'))).toBe(true);
	});

	test('the Studio reads its SvelteKit base path from BASE_PATH and refuses malformed values', async () => {
		const { basePath } = (await import(join(REPO_ROOT, 'apps/studio/base-path.ts'))) as { basePath: (value: string | undefined) => string };
		expect(basePath(undefined)).toBe('');
		expect(basePath('')).toBe('');
		expect(basePath('/canvasforge')).toBe('/canvasforge');
		expect(basePath('/a/b-c_d.e~f')).toBe('/a/b-c_d.e~f');
		for (const bad of ['canvasforge', '/canvasforge/', '/', '//x', '/a b', '/a?b', '/a#b', '/%2e%2e']) expect(() => basePath(bad), bad).toThrow(/BASE_PATH/u);
		const config = await readFile(join(REPO_ROOT, 'apps/studio/vite.config.ts'), 'utf8');
		expect(config).toContain('const base = basePath(process.env.BASE_PATH);');
		expect(config).toContain('paths: { base }');
	});
});

/** Lines of app code of examples/react-minimal: every line (blank and comment lines included) of each source file under `src/`. */
async function reactMinimalLines(): Promise<{ total: number; files: Record<string, number> }> {
	const dir = join(REPO_ROOT, 'examples/react-minimal/src');
	const files: Record<string, number> = {};
	for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|css)$/u.test(entry.name)) continue;
		const path = join(entry.parentPath, entry.name);
		const text = await readFile(path, 'utf8');
		files[path.slice(dir.length + 1)] = text.replace(/\n$/u, '').split('\n').length;
	}
	return { total: Object.values(files).reduce((sum, lines) => sum + lines, 0), files };
}

describe('React minimal example (CF-502)', () => {
	test('is a working editor in under 80 lines of app code (plan section 2.11 KPI)', async () => {
		const { total, files } = await reactMinimalLines();
		expect(Object.keys(files).sort()).toEqual(['App.tsx', 'main.tsx']);
		expect(total, JSON.stringify(files)).toBeLessThan(80);
		const app = await readFile(join(REPO_ROOT, 'examples/react-minimal/src/App.tsx'), 'utf8');
		// Selection, text, image, PNG and MP4 export, through the public React API only.
		for (const needle of ['useSelection', "insertElement('text')", 'insertImage', 'exporter.png(', "format: 'mp4'", 'CanvasForgeStage']) expect(app).toContain(needle);
		expect(app).not.toMatch(/from '@canvasforge\/(?!react')/u);
	});

	test('is a private workspace that builds with the root build and takes React only from npm', async () => {
		const pkg = await json('examples/react-minimal/package.json');
		expect(pkg.private).toBe(true);
		expect((pkg.scripts as Record<string, string>).build).toBe('tsc -p tsconfig.json && vite build');
		expect((await json('package.json')).workspaces).toContain('examples/*');
		// React stays in the React binding and the React examples: no other package declares it.
		for (const name of await readdir(join(REPO_ROOT, 'packages'))) {
			if (name === 'react') continue;
			const other = await json(`packages/${name}/package.json`).catch(() => null);
			if (!other) continue;
			for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
				const deps = (other[field] ?? {}) as Record<string, string>;
				expect(Object.keys(deps).filter((dep) => dep === 'react' || dep === 'react-dom' || dep.startsWith('@types/react')), `${name} ${field}`).toEqual([]);
			}
		}
		const react = await json('packages/react/package.json');
		expect(react.peerDependencies).toMatchObject({ react: '^18.2.0 || ^19.0.0', 'react-dom': '^18.2.0 || ^19.0.0' });
		expect(Object.keys((react.dependencies ?? {}) as Record<string, string>).sort()).toEqual(['@canvasforge/editor', '@canvasforge/storyboard']);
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

describe('stress.yml (CF-505)', () => {
	type Step = { name?: string; run?: string; uses?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown> };
	type Workflow = { on: { schedule?: { cron: string }[]; push?: { branches: string[]; paths: string[] }; workflow_dispatch?: unknown }; jobs: Record<string, { steps: Step[]; needs?: string[]; if?: string; 'timeout-minutes'?: number }> };
	const load = async (): Promise<{ text: string; workflow: Workflow }> => {
		const text = await readFile(join(REPO_ROOT, '.github/workflows/stress.yml'), 'utf8');
		return { text, workflow: Bun.YAML.parse(text) as Workflow };
	};

	test('runs weekly, on pushes to main that change the benches or the workflow, and by hand', async () => {
		const { workflow } = await load();
		expect(workflow.on.schedule?.[0]?.cron).toMatch(/^\d+ \d+ \* \* [0-6]$/u);
		expect(workflow.on.push?.branches).toEqual(['main']);
		expect(workflow.on.push?.paths).toEqual(['tests/bench/**', '.github/workflows/stress.yml']);
		expect('workflow_dispatch' in workflow.on).toBe(true);
	});

	test('the editor job runs the editor and SVG benches; the server job the container benches; the report merges both', async () => {
		const { workflow } = await load();
		const runs = (job: string): string[] => workflow.jobs[job]!.steps.map((step) => step.run ?? '');
		expect(runs('editor')).toEqual(expect.arrayContaining(['bun run bench:editor', 'bun run bench:svg', 'bun run bench:report --expect editor-stress,editor-fps,svg-fast-path']));
		const server = workflow.jobs.server!.steps;
		const build = server.findIndex((step) => step.uses?.startsWith('docker/build-push-action'));
		const bench = server.findIndex((step) => step.run === 'bun run bench:server');
		expect(build).toBeGreaterThan(-1);
		expect(bench).toBeGreaterThan(build);
		expect(server[build]!.with).toMatchObject({ file: 'packages/render-server/Dockerfile', 'cache-from': 'type=gha,scope=render-server' });
		expect(server[bench]!.env).toEqual({ CF_RENDER_URL: 'http://127.0.0.1:8080', CF_RENDER_CONTAINER: 'cf-render' });
		// The in-process still needs the runtime bundle and the producer's headless shell before the bench. The
		// runtime bundles import the packages through their git-ignored dist/ exports: tsc -b must run first in
		// the same job (a fresh checkout has no dist/).
		const runtime = server.findIndex((step) => (step.run ?? '').includes('bun run build:runtime'));
		expect(runtime).toBeGreaterThan(-1);
		expect(runtime).toBeLessThan(bench);
		const tsc = server.findIndex((step) => /(^|&& )bunx tsc -b( |$)/u.test(step.run ?? ''));
		expect(tsc).toBeGreaterThan(-1);
		expect(tsc < runtime || (tsc === runtime && server[runtime]!.run!.indexOf('tsc -b') < server[runtime]!.run!.indexOf('build:runtime'))).toBe(true);
		expect(runs('server')).toContain('bun run bench:report --expect server-still,server-video,server-stress');
		expect(server.findIndex((step) => step.run === 'bunx hyperframes@0.9.107 browser ensure')).toBeLessThan(bench);
		expect(workflow.jobs.report!.needs).toEqual(['editor', 'server']);
		expect(workflow.jobs.report!.if).toBe('${{ always() }}');
		// A bench that never wrote its record fails the merged report instead of vanishing from it.
		expect(runs('report')).toContain('bun run bench:report bench-artifacts --out kpi-report --expect all --gate');
		for (const job of ['editor', 'server']) expect(workflow.jobs[job]!.steps.some((step) => step.uses === 'actions/upload-artifact@v4' && step.if === '${{ always() }}')).toBe(true);
	});

	test('the server container runs with the Node inspector on its own loopback only, not published, under tini', async () => {
		const { workflow } = await load();
		const server = workflow.jobs.server!.steps;
		const start = server.find((step) => step.name === 'Start the container');
		const run = (start?.run ?? '').split('\n').find((line) => line.trim().startsWith('docker run'));
		expect(run).toBeDefined();
		// The image's command replaced (the tini entrypoint stays) by the server with a loopback inspector for the heap gate.
		expect(run!.trim()).toMatch(/ canvasforge-render:ci node --inspect=127\.0\.0\.1:9229 dist\/server\.js$/u);
		expect(run).not.toMatch(/--entrypoint/u);
		// Only the HTTP port is published, on the runner's loopback; never the inspector.
		expect([...run!.matchAll(/ -p (\S+)/gu)].map((match) => match[1])).toEqual(['127.0.0.1:8080:8080']);
		expect(run).not.toMatch(/9229:|-P\b|--publish-all|--network[= ]host|0\.0\.0\.0/u);
		// The inspector is only in the bench's run, never in the image's default command.
		const dockerfile = await readFile(join(REPO_ROOT, 'packages/render-server/Dockerfile'), 'utf8');
		expect(dockerfile).not.toMatch(/--inspect/u);
		expect(dockerfile).not.toMatch(/EXPOSE 9229/u);
	});

	test('the bench scripts exist and the benches are not part of test:all or the main CI', async () => {
		const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string>; workspaces: string[] };
		for (const name of ['editor', '3d', 'svg', 'server']) expect(pkg.scripts[`bench:${name}`]).toBe(`vitest run --config tests/bench/vitest.config.ts --project bench-${name}`);
		expect(pkg.scripts['bench:report']).toBe('bun tests/bench/report.ts');
		expect(pkg.scripts.check).toContain('bun run typecheck:bench');
		expect(pkg.workspaces).toContain('tests/bench');
		const root = await readFile(join(REPO_ROOT, 'vitest.config.ts'), 'utf8');
		expect(root).toContain("include: ['tests/bench/test/**/*.test.ts']");
		expect(root).not.toMatch(/tests\/bench\/(editor|gpu|server)/u);
		const ci = await readFile(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
		expect(ci).toContain('bun run typecheck:bench');
		expect(ci).not.toContain('bench:editor');
		expect(ci).not.toContain('bench:3d');
	});
});
