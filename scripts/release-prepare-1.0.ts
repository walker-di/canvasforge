/**
 * `bun run release:prepare-1.0` (CF-506): write `.changeset/release-1-0.md`, the changeset that takes
 * every public package to 1.0.0 (a `major` bump of a `0.x` version), for the owner to commit once the
 * definition-of-done checklist in docs/implementation-plan.md section 5 is green. Merging it opens a
 * Version Packages pull request with 1.0.0 everywhere; merging that one publishes under `latest`.
 *
 * Refuses (exit 1, nothing written) when:
 * - a box of the section 5 checklist is still open (`--allow-open-checklist` overrides, for a
 *   deliberate owner decision; the open items are printed either way). The one exception is
 *   "Packages published with provenance" ({@link AFTER_PUBLISH_ITEM}): the 1.0 publish itself can
 *   be the release that closes it, so it is listed but does not block;
 * - Changesets is in pre mode (`.changeset/pre.json` with `mode: pre`): run `bunx changeset pre exit`
 *   first, or the versions would be `1.0.0-<tag>.N`;
 * - a public package is already at 1.0.0 or later, or the file exists.
 *
 * `--check` prints what it would write and writes nothing.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { publicPackages, REPO_ROOT } from './check-pack.ts';
import { preModeTag } from './release-publish.ts';

export const CHANGESET_FILE = '.changeset/release-1-0.md';

/** The section 5 box that the release itself closes: ticked after a publish with provenance, so it never blocks the 1.0 changeset. */
export const AFTER_PUBLISH_ITEM = /^Packages published with provenance\b/u;

/** The unticked `- [ ]` lines of the "## 5. Definition of done" section of the plan. */
export function openChecklistItems(plan: string): string[] {
	const start = plan.search(/^## 5\. Definition of done$/mu);
	if (start < 0) throw new Error('docs/implementation-plan.md has no "## 5. Definition of done" section');
	const rest = plan.slice(start + 1);
	const end = rest.search(/^## /mu);
	const section = end < 0 ? rest : rest.slice(0, end);
	return section
		.split('\n')
		.filter((line) => /^- \[ \] /u.test(line))
		.map((line) => line.slice('- [ ] '.length).trim());
}

/** The 1.0 changeset: a major bump of every package in `names`. */
export function releaseChangeset(names: readonly string[]): string {
	const front = [...names].sort().map((name) => `'${name}': major`);
	return [
		'---',
		...front,
		'---',
		'',
		'CanvasForge 1.0.0: the first stable release of every public package (docs/implementation-plan.md section 5 is green). The document schema `1.0`, the package APIs and the dependency graph are now covered by semantic versioning: breaking changes need a major release from here on. Published to npm under `latest` with provenance.',
		''
	].join('\n');
}

export interface PrepareResult {
	readonly ok: boolean;
	readonly messages: string[];
	readonly text?: string;
}

export function prepare(options: { root?: string; allowOpenChecklist?: boolean }): PrepareResult {
	const root = options.root ?? REPO_ROOT;
	const messages: string[] = [];
	let ok = true;
	const items = openChecklistItems(readFileSync(join(root, 'docs/implementation-plan.md'), 'utf8'));
	const afterPublish = items.filter((item) => AFTER_PUBLISH_ITEM.test(item));
	const open = items.filter((item) => !AFTER_PUBLISH_ITEM.test(item));
	for (const item of afterPublish) messages.push(`Ticked after the publish (does not block): ${item}`);
	if (open.length > 0) {
		messages.push(`${open.length} open item(s) in the section 5 checklist:`, ...open.map((item) => `  - ${item}`));
		if (!options.allowOpenChecklist) {
			messages.push('Tick them first (or pass --allow-open-checklist for a deliberate owner decision).');
			ok = false;
		}
	}
	const pre = preModeTag(root);
	if (pre !== undefined) {
		messages.push(`Changesets is in pre mode ("${pre}"): run \`bunx changeset pre exit\` first, or the versions become 1.0.0-${pre}.N.`);
		ok = false;
	}
	const packages = publicPackages(root);
	const done = packages.filter((pkg) => Number(pkg.version.split('.')[0]) >= 1);
	if (done.length > 0) {
		messages.push(`Already at 1.0.0 or later: ${done.map((pkg) => `${pkg.name}@${pkg.version}`).join(', ')}.`);
		ok = false;
	}
	if (existsSync(join(root, CHANGESET_FILE))) {
		messages.push(`${CHANGESET_FILE} exists already.`);
		ok = false;
	}
	return { ok, messages, text: ok ? releaseChangeset(packages.map((pkg) => pkg.name)) : undefined };
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const result = prepare({ allowOpenChecklist: args.includes('--allow-open-checklist') });
	for (const message of result.messages) (result.ok ? console.log : console.error)(message);
	if (!result.ok || result.text === undefined) process.exitCode = 1;
	else if (args.includes('--check')) console.log(`Would write ${CHANGESET_FILE}:\n\n${result.text}`);
	else {
		writeFileSync(join(REPO_ROOT, CHANGESET_FILE), result.text);
		console.log(`Wrote ${CHANGESET_FILE}. Check it with \`bunx changeset status\`, commit it on a branch and open a pull request; after it merges, the release workflow opens the Version Packages pull request with 1.0.0.`);
	}
}
