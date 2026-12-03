// CF-506: the release workflow and its scripts (release-publish.ts, release-prepare-1.0.ts).
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AFTER_PUBLISH_ITEM, openChecklistItems, prepare, releaseChangeset } from '../release-prepare-1.0.ts';
import { branchProblem, credentialProblem, distTagFor, gitTags, newTagLines, packedPlan, publishWithTags, untaggedPublished, type PublishPlan } from '../release-publish.ts';
import { makeRepo, REPO_ROOT } from './fixture.ts';

describe('release-publish', () => {
	test('0.x versions go to the next dist-tag, 1.0.0 and later to latest, and pre mode uses its own tag (plan section 2.14)', () => {
		expect(distTagFor('0.0.1')).toBe('next');
		expect(distTagFor('0.12.3')).toBe('next');
		expect(distTagFor('1.0.0')).toBe('latest');
		expect(distTagFor('2.3.4')).toBe('latest');
		expect(distTagFor('0.3.0-next.1', 'next')).toBe('next');
		expect(distTagFor('1.0.0-rc.0', 'rc')).toBe('rc');
	});

	test('needs an npm token or a complete trusted-publishing setup before anything is packed', () => {
		expect(credentialProblem({ NPM_TOKEN: 'x' }, undefined)).toBeUndefined();
		expect(credentialProblem({ NODE_AUTH_TOKEN: 'x' }, undefined)).toBeUndefined();
		expect(credentialProblem({ NPM_TOKEN: '' }, '11.6.2')).toMatch(/No npm credentials/u);
		expect(credentialProblem({ NPM_TRUSTED_PUBLISHING: 'true' }, '11.6.2')).toMatch(/id-token: write/u);
		expect(credentialProblem({ NPM_TRUSTED_PUBLISHING: 'true', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token' }, '10.9.0')).toMatch(/11\.5\.1/u);
		expect(credentialProblem({ NPM_TRUSTED_PUBLISHING: 'true', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token' }, '11.6.2')).toBeUndefined();
	});

	test('fills the Changesets plan with the bun-packed tarballs and the dist-tag, keeping its dependency order', () => {
		const plan: PublishPlan = {
			version: 1,
			plan: [
				[{ kind: 'publish', name: '@canvasforge/core', version: '0.2.0', access: 'public', tag: 'latest' }],
				[
					{ kind: 'publish', name: '@canvasforge/editor', version: '1.0.0', access: 'public', tag: 'latest' },
					{ kind: 'tag-only', name: '@canvasforge/video', version: '0.1.0' }
				]
			]
		};
		const tarballs = new Map([
			['@canvasforge/core', { file: 'canvasforge-core-0.2.0.tgz', integrity: 'sha256-a' }],
			['@canvasforge/editor', { file: 'canvasforge-editor-1.0.0.tgz', integrity: 'sha256-b' }]
		]);
		expect(packedPlan(plan, tarballs)).toEqual({
			version: 1,
			plan: [
				[{ kind: 'publish', name: '@canvasforge/core', version: '0.2.0', access: 'public', tag: 'next', tarball: { path: 'packages/canvasforge-core-0.2.0.tgz', integrity: 'sha256-a' } }],
				[
					{ kind: 'publish', name: '@canvasforge/editor', version: '1.0.0', access: 'public', tag: 'latest', tarball: { path: 'packages/canvasforge-editor-1.0.0.tgz', integrity: 'sha256-b' } },
					{ kind: 'tag-only', name: '@canvasforge/video', version: '0.1.0' }
				]
			]
		});
		expect(() => packedPlan(plan, new Map())).toThrow(/no tarball for @canvasforge\/core/u);
	});

	test('in GitHub Actions it publishes only from main, so a run started by hand on another branch publishes nothing', () => {
		expect(branchProblem({})).toBeUndefined();
		expect(branchProblem({ GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main' })).toBeUndefined();
		expect(branchProblem({ GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/feat/x' })).toMatch(/only from main, not from refs\/heads\/feat\/x/u);
		expect(branchProblem({ GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/tags/@canvasforge/core@0.1.0' })).toMatch(/only from main/u);
		expect(branchProblem({ GITHUB_ACTIONS: 'true' })).toMatch(/only from main/u);
	});

	test('a publish that fails part-way still reports the tags of the packages that did publish', () => {
		const report = '{"type":"git-tag","tag":"@canvasforge/core@0.2.0","packageName":"@canvasforge/core"}\n';
		expect(publishWithTags(() => 1, () => report)).toEqual({ ok: false, lines: ['New tag: @canvasforge/core@0.2.0'] });
		expect(publishWithTags(() => 0, () => report)).toEqual({ ok: true, lines: ['New tag: @canvasforge/core@0.2.0'] });
		expect(publishWithTags(() => null, () => '')).toEqual({ ok: false, lines: [] });
	});

	test('a re-run tags the packages an earlier, failed run published (on npm, not in this publish, no git tag)', async () => {
		const packages = [
			{ name: '@canvasforge/core', version: '0.2.0' },
			{ name: '@canvasforge/editor', version: '0.1.0' },
			{ name: '@canvasforge/interaction', version: '0.1.0' },
			{ name: '@canvasforge/video', version: '0.1.0' }
		];
		// core and interaction published in the failed run (tags lost with its runner), editor failed, video was released earlier.
		expect(untaggedPublished(packages, new Set(['@canvasforge/editor']), new Set(['@canvasforge/video@0.1.0', '@canvasforge/core@0.1.0']))).toEqual(['@canvasforge/core@0.2.0', '@canvasforge/interaction@0.1.0']);
		expect(untaggedPublished(packages, new Set(), new Set(packages.map((pkg) => `${pkg.name}@${pkg.version}`)))).toEqual([]);
		const repo = await makeRepo({ 'a.txt': 'a' });
		try {
			const git = (...args: string[]) => expect(Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: repo.root }).exitCode).toBe(0);
			git('init', '-q');
			git('add', '.');
			git('commit', '-q', '-m', 'x');
			git('tag', '@canvasforge/video@0.1.0');
			expect([...gitTags(repo.root)]).toEqual(['@canvasforge/video@0.1.0']);
		} finally {
			await repo.cleanup();
		}
	});

	test('reports each created git tag as the "New tag:" line changesets/action reads', () => {
		const report = ['{"type":"git-tag","tag":"@canvasforge/core@0.2.0","packageName":"@canvasforge/core"}', '{"type":"other"}', '', '{"type":"git-tag","tag":"@canvasforge/editor@0.1.0","packageName":"@canvasforge/editor"}'].join('\n');
		expect(newTagLines(report)).toEqual(['New tag: @canvasforge/core@0.2.0', 'New tag: @canvasforge/editor@0.1.0']);
	});
});

describe('release-prepare-1.0', () => {
	const PLAN = (boxes: string) => `# Plan\n\n## 4. Work\n\n- [ ] not in section 5\n\n## 5. Definition of done\n\nLibrary \`1.0.0\`:\n\n${boxes}\n\n---\n\n## 6. Verification\n\n- [ ] not in section 5 either\n`;
	const pkg = (name: string, version: string) => ({ name: `@canvasforge/${name}`, version, type: 'module' });

	test('lists only the open boxes of section 5', () => {
		expect(openChecklistItems(PLAN('- [x] done one\n- [ ] open one\n- [ ] open two'))).toEqual(['open one', 'open two']);
		expect(openChecklistItems(PLAN('- [x] done'))).toEqual([]);
		expect(() => openChecklistItems('# no section')).toThrow(/Definition of done/u);
	});

	test('writes a major bump of every public package', () => {
		const text = releaseChangeset(['@canvasforge/video', '@canvasforge/core']);
		expect(text.startsWith("---\n'@canvasforge/core': major\n'@canvasforge/video': major\n---\n\nCanvasForge 1.0.0: ")).toBe(true);
	});

	test('refuses while the checklist is open, in pre mode, past 1.0 or when the file exists; private packages are left out', async () => {
		const base = {
			'packages/core/package.json': pkg('core', '0.4.0'),
			'packages/svelte/package.json': pkg('svelte', '0.2.1'),
			'packages/bench/package.json': { ...pkg('bench', '0.0.0'), private: true }
		};
		const open = await makeRepo({ ...base, 'docs/implementation-plan.md': PLAN('- [x] a\n- [ ] b') });
		const green = await makeRepo({ ...base, 'docs/implementation-plan.md': PLAN('- [x] a\n- [x] b') });
		const pre = await makeRepo({ ...base, 'docs/implementation-plan.md': PLAN('- [x] a'), '.changeset/pre.json': { mode: 'pre', tag: 'next', initialVersions: {}, changesets: [] } });
		const past = await makeRepo({ ...base, 'packages/core/package.json': pkg('core', '1.0.0'), 'docs/implementation-plan.md': PLAN('- [x] a') });
		const exists = await makeRepo({ ...base, 'docs/implementation-plan.md': PLAN('- [x] a'), '.changeset/release-1-0.md': '---\n---\n' });
		try {
			const refused = prepare({ root: open.root });
			expect(refused.ok).toBe(false);
			expect(refused.messages).toContain('  - b');
			expect(prepare({ root: open.root, allowOpenChecklist: true }).ok).toBe(true);
			const ok = prepare({ root: green.root });
			expect(ok).toMatchObject({ ok: true, messages: [] });
			expect(ok.text).toContain("'@canvasforge/core': major\n'@canvasforge/svelte': major\n---");
			expect(ok.text).not.toContain('bench');
			expect(prepare({ root: pre.root }).messages.join('\n')).toContain('changeset pre exit');
			expect(prepare({ root: past.root }).messages.join('\n')).toContain('@canvasforge/core@1.0.0');
			expect(prepare({ root: exists.root }).messages.join('\n')).toContain('exists already');
		} finally {
			await Promise.all([open, green, pre, past, exists].map((repo) => repo.cleanup()));
		}
	});

	test('the provenance box does not block: the 1.0 publish can be the release that closes it, so the procedure cannot deadlock', async () => {
		const base = { 'packages/core/package.json': pkg('core', '0.4.0') };
		const provenance = 'Packages published with provenance. Open: waits for the owner.';
		const onlyProvenance = await makeRepo({ ...base, 'docs/implementation-plan.md': PLAN(`- [x] a\n- [ ] ${provenance}`) });
		const more = await makeRepo({ ...base, 'docs/implementation-plan.md': PLAN(`- [ ] b\n- [ ] ${provenance}`) });
		try {
			const ok = prepare({ root: onlyProvenance.root });
			expect(ok.ok).toBe(true);
			expect(ok.messages).toEqual([`Ticked after the publish (does not block): ${provenance}`]);
			expect(ok.text).toContain("'@canvasforge/core': major");
			const refused = prepare({ root: more.root });
			expect(refused.ok).toBe(false);
			expect(refused.messages).toContain('1 open item(s) in the section 5 checklist:');
			expect(refused.messages).toContain('  - b');
			expect(refused.messages).not.toContain(`  - ${provenance}`);
		} finally {
			await Promise.all([onlyProvenance, more].map((repo) => repo.cleanup()));
		}
	});

	test('in this repository it lists every open box of the real section 5 checklist and refuses while one other than the provenance box is open', () => {
		const items = openChecklistItems(readFileSync(join(REPO_ROOT, 'docs/implementation-plan.md'), 'utf8'));
		expect(items.filter((item) => AFTER_PUBLISH_ITEM.test(item)).length).toBeLessThanOrEqual(1);
		const result = prepare({});
		for (const item of items) expect(result.messages.some((message) => message.endsWith(item))).toBe(true);
		if (items.some((item) => !AFTER_PUBLISH_ITEM.test(item))) expect(result.ok).toBe(false);
	});

	test('docs/releasing.md names every item an open section 5 box waits on, and who does it (owner or engineering)', () => {
		const items = openChecklistItems(readFileSync(join(REPO_ROOT, 'docs/implementation-plan.md'), 'utf8'));
		const releasing = readFileSync(join(REPO_ROOT, 'docs/releasing.md'), 'utf8');
		const status = releasing.slice(releasing.indexOf('## Status (CF-506)'));
		expect(status.startsWith('## Status (CF-506)')).toBe(true);
		for (const item of items) {
			// The open part of the audit note ("…; the rest holds: <evidence>" lists what is done).
			const note = item.slice(item.indexOf('Open (')).split('the rest holds')[0]!;
			expect(note.startsWith('Open ('), item).toBe(true);
			const ids = [...new Set(note.match(/\b(?:CF|RNF)-\d+\b/gu) ?? [])];
			expect(ids.length, item).toBeGreaterThan(0);
			for (const id of ids) expect(status, `${id} (from: ${item.slice(0, 60)}…)`).toContain(id);
			if (note.includes('(engineering)')) expect(status).toMatch(/\*\*Engineering\*\*/u);
			if (/owner/u.test(note)) expect(status).toMatch(/\*\*Owner\*\*/u);
		}
	});
});

describe('release.yml (CF-506, plan section 2.14)', () => {
	type Step = { id?: string; name?: string; uses?: string; run?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown> };
	type Job = { needs?: string; if?: string; permissions?: Record<string, string>; outputs?: Record<string, string>; steps: Step[] };
	type Workflow = { on: { push?: { branches: string[] }; workflow_dispatch?: unknown }; permissions: Record<string, string>; concurrency: { group: string; 'cancel-in-progress': boolean }; jobs: Record<string, Job> };
	const load = async (): Promise<Workflow> => Bun.YAML.parse(await readFile(join(REPO_ROOT, '.github/workflows/release.yml'), 'utf8')) as Workflow;

	test('runs on pushes to main, one run at a time, read-only by default', async () => {
		const workflow = await load();
		expect(workflow.on.push?.branches).toEqual(['main']);
		expect(workflow.permissions).toEqual({ contents: 'read' });
		expect(workflow.concurrency).toEqual({ group: 'release', 'cancel-in-progress': false });
	});

	test('the gate leaves a notice and succeeds until the owner sets RELEASE_ENABLED, and fails only when it is set without npm credentials', async () => {
		const gate = (await load()).jobs.gate!;
		const step = gate.steps[0]!;
		expect(step.env).toMatchObject({ RELEASE_ENABLED: '${{ vars.RELEASE_ENABLED }}', HAS_NPM_TOKEN: "${{ secrets.NPM_TOKEN != '' }}", NPM_TRUSTED_PUBLISHING: '${{ vars.NPM_TRUSTED_PUBLISHING }}', IS_MAIN: "${{ github.ref == 'refs/heads/main' }}" });
		const dir = mkdtempSync(join(tmpdir(), 'canvasforge-release-gate-'));
		let n = 0;
		const run = (env: Record<string, string>) => {
			const out = join(dir, `output-${n++}`);
			const result = Bun.spawnSync(['bash', '-e', '-c', step.run!], { env: { IS_MAIN: 'true', REF: 'refs/heads/main', ...env, PATH: process.env.PATH ?? '', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: `${out}.summary` } });
			return { code: result.exitCode, stdout: result.stdout.toString(), output: existsSync(out) ? readFileSync(out, 'utf8') : '' };
		};
		const off = run({ IS_UPSTREAM: 'true', RELEASE_ENABLED: '', HAS_NPM_TOKEN: 'false', NPM_TRUSTED_PUBLISHING: '' });
		expect(off).toMatchObject({ code: 0, output: 'enabled=false\n' });
		expect(off.stdout).toContain('::notice title=Release skipped::');
		expect(run({ IS_UPSTREAM: 'false', RELEASE_ENABLED: 'true', HAS_NPM_TOKEN: 'true', NPM_TRUSTED_PUBLISHING: '' })).toMatchObject({ code: 0, output: 'enabled=false\n' });
		const misconfigured = run({ IS_UPSTREAM: 'true', RELEASE_ENABLED: 'true', HAS_NPM_TOKEN: 'false', NPM_TRUSTED_PUBLISHING: '' });
		expect(misconfigured.code).toBe(1);
		expect(misconfigured.stdout).toContain('::error title=Release misconfigured::');
		expect(run({ IS_UPSTREAM: 'true', RELEASE_ENABLED: 'true', HAS_NPM_TOKEN: 'true', NPM_TRUSTED_PUBLISHING: '' })).toMatchObject({ code: 0, output: 'enabled=true\n' });
		expect(run({ IS_UPSTREAM: 'true', RELEASE_ENABLED: 'true', HAS_NPM_TOKEN: 'false', NPM_TRUSTED_PUBLISHING: 'true' })).toMatchObject({ code: 0, output: 'enabled=true\n' });
		// A run started by hand on another branch: skipped, even with everything set up.
		const branch = run({ IS_UPSTREAM: 'true', IS_MAIN: 'false', REF: 'refs/heads/feat/x', RELEASE_ENABLED: 'true', HAS_NPM_TOKEN: 'true', NPM_TRUSTED_PUBLISHING: 'true' });
		expect(branch).toMatchObject({ code: 0, output: 'enabled=false\n' });
		expect(branch.stdout).toContain('::notice title=Release skipped::Releases run only from main, not from refs/heads/feat/x');
		rmSync(dir, { recursive: true, force: true });
	});

	test('the release job builds, checks the tarballs, then runs changesets/action with the version and publish scripts and provenance', async () => {
		const workflow = await load();
		const job = workflow.jobs.release!;
		expect(job.needs).toBe('gate');
		expect(job.if).toBe("${{ needs.gate.outputs.enabled == 'true' && github.ref == 'refs/heads/main' }}");
		expect(job.permissions).toEqual({ contents: 'write', 'pull-requests': 'write', 'id-token': 'write' });
		const index = (predicate: (step: Step) => boolean) => job.steps.findIndex(predicate);
		const install = index((step) => step.run === 'bun install --frozen-lockfile');
		const build = index((step) => step.run === 'bunx tsc -b && bun run build:runtime && bun run build:svelte');
		const pack = index((step) => step.run === 'bun run check:pack');
		const action = index((step) => step.uses?.startsWith('changesets/action@') === true);
		expect(install).toBeGreaterThan(-1);
		expect(build).toBeGreaterThan(install);
		expect(pack).toBeGreaterThan(build);
		expect(action).toBeGreaterThan(pack);
		expect(job.steps.find((step) => step.uses?.startsWith('actions/setup-node@'))?.with).toMatchObject({ 'node-version': 24 });
		const step = job.steps[action]!;
		expect(step.with).toMatchObject({ version: 'bun run release:version', publish: 'bun run release:publish', createGithubReleases: true });
		expect(step.env).toMatchObject({ GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}', NPM_TOKEN: '${{ secrets.NPM_TOKEN }}', NPM_CONFIG_PROVENANCE: 'true' });
		const scripts = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8')).scripts as Record<string, string>;
		expect(scripts['release:version']).toBe('changeset version && bun install --lockfile-only');
		expect(scripts['release:publish']).toBe('bun scripts/release-publish.ts');
		expect(scripts['release:prepare-1.0']).toBe('bun scripts/release-prepare-1.0.ts');
	});
});
