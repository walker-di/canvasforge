/**
 * `bun run release:publish` (CF-506, plan section 2.14): the `publish` command of the release
 * workflow (`.github/workflows/release.yml`, changesets/action), run on `main` once the Version
 * Packages pull request is merged and no changeset is pending. Never run it by hand, except with
 * `--dry-run`.
 *
 * Changesets publishes a Bun workspace with `npm publish`, which does not rewrite `workspace:`
 * ranges. So this script publishes tarballs instead (Changesets' artifact mode):
 *
 * 1. Branch and credentials: in GitHub Actions it publishes only from `refs/heads/main`; and it needs
 *    `NPM_TOKEN` (the repository secret) or npm trusted publishing (the repository variable
 *    `NPM_TRUSTED_PUBLISHING=true`, the job's `id-token: write` and npm 11.5.1 or later). Otherwise
 *    it stops with a message before anything is packed.
 * 2. `changeset publish-plan`: the public packages whose version is not on npm yet, in
 *    dependency order. A public package whose version is already on npm but has no git tag (an
 *    earlier run published it and then failed, so its tag never left the runner) is tagged now, so
 *    a re-run restores its tag and GitHub release.
 * 3. Each one is packed with `bun pm pack` (which writes the tree's versions over `workspace:`
 *    ranges) and the tarball is checked like `bun run check:pack` does (scripts/check-pack.ts).
 * 4. The npm dist-tag: the pre-release tag in pre mode (`.changeset/pre.json`); `next` for a
 *    `0.x` version (pre-1.0 releases stay off `latest`, plan section 2.14); `latest` from 1.0.0.
 * 5. `changeset publish --from-pack-dir`: `npm publish <tarball> --access public --tag <tag>`,
 *    with provenance (`NPM_CONFIG_PROVENANCE=true` and each package's `publishConfig`), then one
 *    git tag per published package.
 * 6. A `New tag: <name>@<version>` line per git tag, the line changesets/action reads to push the
 *    tags and create the GitHub releases. The lines are printed also when a later package fails to
 *    publish (the run then fails; the re-run tags the packages that did publish, step 2).
 *
 * `--dry-run` does steps 2 to 4 (it reads the npm registry, publishes nothing) and prints the plan.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { packPackage, publicPackages, readTarball, REPO_ROOT, shipsOwnTypes, verifyContext, verifyPackage, type PackIssue } from './check-pack.ts';

/** One entry of a Changesets publish plan (`changeset publish-plan -o`, version 1). */
export interface PlanRelease {
	kind: 'publish' | 'tag-only';
	name: string;
	version: string;
	access?: string;
	tag?: string;
	tarball?: { path: string; integrity: string };
}

export interface PublishPlan {
	version: 1;
	plan: PlanRelease[][];
}

/** The npm dist-tag for `version`: the pre-mode tag, `next` before 1.0.0, else `latest`. */
export function distTagFor(version: string, preTag?: string): string {
	if (preTag) return preTag;
	const major = Number(version.split('.')[0]);
	return major === 0 ? 'next' : 'latest';
}

/** The tag of `.changeset/pre.json` while in pre mode, else `undefined`. */
export function preModeTag(root = REPO_ROOT): string | undefined {
	const file = join(root, '.changeset/pre.json');
	if (!existsSync(file)) return undefined;
	const pre = JSON.parse(readFileSync(file, 'utf8')) as { mode?: string; tag?: string };
	return pre.mode === 'pre' ? pre.tag : undefined;
}

/** Why publishing cannot start with this environment, or `undefined` when credentials are set up. */
export function credentialProblem(env: Record<string, string | undefined>, npmVersion: string | undefined): string | undefined {
	// changesets/action writes NPM_TOKEN into ~/.npmrc; NODE_AUTH_TOKEN is what actions/setup-node's .npmrc reads.
	if (env.NPM_TOKEN || env.NODE_AUTH_TOKEN) return undefined;
	if (env.NPM_TRUSTED_PUBLISHING === 'true') {
		if (!env.ACTIONS_ID_TOKEN_REQUEST_URL) return 'NPM_TRUSTED_PUBLISHING is true but the job has no OIDC token: give it `permissions: id-token: write`.';
		if (!npmVersion || !Bun.semver.satisfies(npmVersion, '>=11.5.1')) return `npm trusted publishing needs npm 11.5.1 or later; this runner has ${npmVersion ?? 'no npm'}.`;
		return undefined;
	}
	return 'No npm credentials: set the NPM_TOKEN repository secret, or configure npm trusted publishing for this workflow and set the repository variable NPM_TRUSTED_PUBLISHING=true (docs/releasing.md).';
}

/** Why publishing must not run on this ref: in GitHub Actions only `main` publishes (a run started by hand on another branch must not). */
export function branchProblem(env: Record<string, string | undefined>): string | undefined {
	if (env.GITHUB_ACTIONS !== 'true') return undefined;
	if (env.GITHUB_REF === 'refs/heads/main') return undefined;
	return `Releases publish only from main, not from ${env.GITHUB_REF ?? 'an unknown ref'}.`;
}

/**
 * Git tags (`<name>@<version>`) of public packages that are not in this publish (so their version is
 * already on npm: `changeset publish-plan` lists every unpublished one) and have no tag yet: an earlier
 * run published them and failed before changesets/action pushed the tags. Sorted.
 */
export function untaggedPublished(packages: readonly { name: string; version: string }[], publishing: ReadonlySet<string>, tags: ReadonlySet<string>): string[] {
	return packages
		.filter((pkg) => !publishing.has(pkg.name))
		.map((pkg) => `${pkg.name}@${pkg.version}`)
		.filter((tag) => !tags.has(tag))
		.sort();
}

/** The git tags of `root`. */
export function gitTags(root = REPO_ROOT): Set<string> {
	const result = spawnSync('git', ['tag', '--list'], { cwd: root, encoding: 'utf8' });
	if (result.status !== 0) throw new Error(`git tag --list failed: ${result.stderr}`);
	return new Set(result.stdout.split('\n').map((line) => line.trim()).filter(Boolean));
}

/**
 * Run `changeset publish` (`run` returns its exit status) and return the `New tag:` lines of the tags it
 * created from its output report, also when it failed: Changesets tags the packages that published before
 * it exits 1 for a package that did not.
 */
export function publishWithTags(run: () => number | null, readReport: () => string): { ok: boolean; lines: string[] } {
	const status = run();
	return { ok: status === 0, lines: newTagLines(readReport()) };
}

/** `plan` with each release's tarball and dist-tag filled in (`tarballs`: name -> file name in `packages/`). */
export function packedPlan(plan: PublishPlan, tarballs: ReadonlyMap<string, { file: string; integrity: string }>, preTag?: string): PublishPlan {
	return {
		version: 1,
		plan: plan.plan.map((group) =>
			group.map((release) => {
				if (release.kind !== 'publish') return release;
				const tarball = tarballs.get(release.name);
				if (!tarball) throw new Error(`no tarball for ${release.name}`);
				return { ...release, access: 'public', tag: distTagFor(release.version, preTag), tarball: { path: `packages/${tarball.file}`, integrity: tarball.integrity } };
			})
		)
	};
}

/** `New tag:` lines for changesets/action from a Changesets output report (JSON lines, `git-tag` events). */
export function newTagLines(report: string): string[] {
	const lines: string[] = [];
	for (const line of report.split('\n')) {
		if (!line.trim()) continue;
		const event = JSON.parse(line) as { type?: string; tag?: string };
		if (event.type === 'git-tag' && event.tag) lines.push(`New tag: ${event.tag}`);
	}
	return lines;
}

function changesetStatus(args: string[], env: Record<string, string | undefined> = process.env): number | null {
	return spawnSync(process.execPath, [join(REPO_ROOT, 'node_modules/@changesets/cli/bin.js'), ...args], { cwd: REPO_ROOT, stdio: 'inherit', env }).status;
}

function changeset(args: string[], env: Record<string, string | undefined> = process.env): void {
	const status = changesetStatus(args, env);
	if (status !== 0) throw new Error(`changeset ${args.join(' ')} failed (exit ${status})`);
}

function npmVersion(): string | undefined {
	const result = spawnSync('npm', ['--version'], { encoding: 'utf8' });
	return result.status === 0 ? result.stdout.trim() : undefined;
}

export async function main(args: string[]): Promise<number> {
	const dryRun = args.includes('--dry-run');
	if (!dryRun) {
		const problem = branchProblem(process.env) ?? credentialProblem(process.env, npmVersion());
		if (problem) {
			console.error(`::error title=Release not published::${problem}`);
			return 1;
		}
	}
	const dir = mkdtempSync(join(tmpdir(), 'canvasforge-release-'));
	try {
		changeset(['publish-plan', '-o', join(dir, 'plan.json')]);
		const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8')) as PublishPlan;
		const releases = plan.plan.flat().filter((release) => release.kind === 'publish');
		const all = publicPackages();
		const untagged = untaggedPublished(all, new Set(releases.map((release) => release.name)), gitTags());
		for (const tag of untagged) {
			if (dryRun) console.log(`release: ${tag} is on npm without a git tag; a real run tags it.`);
			else {
				const result = spawnSync('git', ['tag', tag], { cwd: REPO_ROOT, encoding: 'utf8' });
				if (result.status !== 0) throw new Error(`git tag ${tag} failed: ${result.stderr}`);
				console.log(`New tag: ${tag}`);
			}
		}
		if (releases.length === 0) {
			console.log('release: every public package version is already on npm; nothing to publish.');
			return 0;
		}
		const byName = new Map(all.map((pkg) => [pkg.name, pkg]));
		const { versions, workspace, rootLicense } = verifyContext();
		const tarballs = new Map<string, { file: string; integrity: string }>();
		const issues: PackIssue[] = [];
		mkdirSync(join(dir, 'packages'), { recursive: true });
		for (const release of releases) {
			const pkg = byName.get(release.name);
			if (!pkg) throw new Error(`the publish plan names ${release.name}, which is not a public package under packages/`);
			if (pkg.version !== release.version) throw new Error(`${release.name}: the plan says ${release.version}, the tree ${pkg.version}`);
			const packed = packPackage(pkg, join(dir, 'packs'));
			const file = `${release.name.slice(1).replace('/', '-')}-${release.version}.tgz`;
			renameSync(packed, join(dir, 'packages', file));
			issues.push(
				...verifyPackage({ packed: readTarball(join(dir, 'packages', file), join(dir, 'extracted', basename(file, '.tgz'))), source: pkg, versions, rootLicense, workspace, shipsOwnTypes: (name) => shipsOwnTypes(name, pkg.dir) })
			);
			const integrity = `sha256-${createHash('sha256').update(readFileSync(join(dir, 'packages', file))).digest('base64')}`;
			tarballs.set(release.name, { file, integrity });
		}
		if (issues.length > 0) {
			for (const issue of issues) console.error(`${issue.package} [${issue.code}] ${issue.message}`);
			console.error('::error title=Release not published::a tarball failed the package checks (bun run check:pack)');
			return 1;
		}
		const preTag = preModeTag();
		const packedReleasePlan = packedPlan(plan, tarballs, preTag);
		writeFileSync(join(dir, 'publish-plan.json'), `${JSON.stringify(packedReleasePlan, null, 2)}\n`);
		console.log('release: publish plan');
		for (const release of packedReleasePlan.plan.flat()) if (release.kind === 'publish') console.log(`  ${release.name}@${release.version} -> npm dist-tag "${release.tag}"`);
		if (dryRun) {
			console.log('release: --dry-run, nothing published.');
			return 0;
		}
		const report = join(dir, 'changesets-output.jsonl');
		const published = publishWithTags(
			() => changesetStatus(['publish', '--from-pack-dir', dir], { ...process.env, CHANGESETS_OUTPUT: report, NPM_CONFIG_PROVENANCE: 'true' }),
			() => (existsSync(report) ? readFileSync(report, 'utf8') : '')
		);
		for (const line of published.lines) console.log(line);
		if (!published.ok) {
			console.error('::error title=Release partly published::changeset publish failed. Re-run the job: versions already on npm are skipped, and those without a git tag are tagged then (docs/releasing.md).');
			return 1;
		}
		return 0;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
