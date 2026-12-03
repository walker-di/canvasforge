/**
 * Keeps the code samples of `docs/guides/*.md` (CF-504) equal to the compiled sample files they quote.
 *
 * A guide quotes a region of a sample file with a marker line right before a fenced block:
 *
 * ```md
 * <!-- snippet: examples/guides/src/document.ts#minimal-document -->
 * ```ts
 * …the lines between `// #region minimal-document` and `// #endregion minimal-document`…
 * ```
 * ```
 *
 * Paths are relative to the repository root. In `.svelte` files the markers are `<!-- #region name -->` and
 * `<!-- #endregion name -->`. The samples are type-checked by `bun run check:docs` and the Node ones run in
 * Vitest (examples/guides/test), so a quoted sample cannot rot.
 *
 * Rules (`--check`, the default, fails on any of them; `--write` rewrites the quoted blocks):
 * - `stale`: a quoted block differs from its region;
 * - `missing-region` / `missing-file`: a marker names a region or file that does not exist;
 * - `no-block`: a marker is not followed by a fenced block;
 * - `unquoted-code`: a `ts`, `tsx`, `js`, `jsx` or `svelte` block without a marker (shell, JSON, YAML and
 *   text blocks may stand alone).
 *
 * Usage: `bun scripts/docs-snippets.ts [--write] [--root <repo dir>]`.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

/** Guides folder, relative to the repository root. */
export const GUIDES_DIR = 'docs/guides';

/** Fence languages that must be quoted from a compiled sample. */
export const CHECKED_LANGUAGES: ReadonlySet<string> = new Set(['ts', 'tsx', 'typescript', 'js', 'jsx', 'javascript', 'svelte']);

const MARKER = /^<!-- snippet: ([^\s#]+)#([A-Za-z0-9_-]+) -->$/u;
const FENCE = /^(```+)([A-Za-z0-9_-]*)\s*$/u;

/** A problem found in a guide. */
export interface SnippetIssue {
	readonly kind: 'stale' | 'missing-region' | 'missing-file' | 'no-block' | 'unquoted-code';
	readonly file: string;
	/** 1-based line of the marker or fence. */
	readonly line: number;
	readonly message: string;
}

/** The fence language of a sample file. */
export function languageOf(path: string): string {
	const extension = extname(path).slice(1);
	return extension === 'svelte' ? 'svelte' : extension === 'tsx' ? 'tsx' : 'ts';
}

/** The lines of region `name` in `source`, dedented by their common indent; `null` when there is no such region. */
export function extractRegion(source: string, name: string): string | null {
	const lines = source.split('\n');
	const opens = (line: string) => new RegExp(`^\\s*(?://|<!--)\\s*#region ${name}(?:\\s*-->)?\\s*$`, 'u').test(line);
	const closes = (line: string) => new RegExp(`^\\s*(?://|<!--)\\s*#endregion ${name}(?:\\s*-->)?\\s*$`, 'u').test(line);
	const start = lines.findIndex(opens);
	if (start === -1) return null;
	const end = lines.findIndex((line, index) => index > start && closes(line));
	if (end === -1) return null;
	const body = lines.slice(start + 1, end).filter((line) => !/^\s*(?:\/\/|<!--)\s*#(?:end)?region\b/u.test(line));
	const indents = body.filter((line) => line.trim() !== '').map((line) => /^[\t ]*/u.exec(line)![0].length);
	const indent = indents.length > 0 ? Math.min(...indents) : 0;
	return body.map((line) => line.slice(indent)).join('\n').replace(/^\n+|\n+$/gu, '');
}

/**
 * Checks (and with `write`, updates) one guide. `load` reads a sample file by its repository path and
 * resolves `null` when it does not exist.
 */
export async function syncGuide(
	file: string,
	markdown: string,
	load: (path: string) => Promise<string | null>,
	write = false
): Promise<{ markdown: string; issues: SnippetIssue[] }> {
	const lines = markdown.split('\n');
	const out: string[] = [];
	const issues: SnippetIssue[] = [];
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index]!;
		const marker = MARKER.exec(line.trim());
		const fence = FENCE.exec(line);
		if (fence && fence[2] !== undefined) {
			// A fence with no marker before it (skipping nothing: the marker must be the line right above).
			const close = lines.findIndex((other, at) => at > index && other.startsWith(fence[1]!) && FENCE.exec(other)?.[2] === '');
			if (CHECKED_LANGUAGES.has(fence[2])) {
				issues.push({ kind: 'unquoted-code', file, line: index + 1, message: `a ${fence[2]} block must quote a compiled sample (<!-- snippet: path#region -->)` });
			}
			const stop = close === -1 ? lines.length - 1 : close;
			out.push(...lines.slice(index, stop + 1));
			index = stop;
			continue;
		}
		out.push(line);
		if (!marker) continue;
		const [, path, region] = marker as unknown as [string, string, string];
		const open = lines[index + 1];
		const openFence = open === undefined ? null : FENCE.exec(open);
		const close = openFence ? lines.findIndex((other, at) => at > index + 1 && other.startsWith(openFence[1]!) && FENCE.exec(other)?.[2] === '') : -1;
		if (!openFence || close === -1) {
			issues.push({ kind: 'no-block', file, line: index + 1, message: `${path}#${region}: the marker must be followed by a fenced block` });
			continue;
		}
		const source = await load(path);
		const current = lines.slice(index + 2, close).join('\n');
		let expected: string | null = null;
		if (source === null) issues.push({ kind: 'missing-file', file, line: index + 1, message: `${path} does not exist` });
		else {
			expected = extractRegion(source, region);
			if (expected === null) issues.push({ kind: 'missing-region', file, line: index + 1, message: `${path} has no region "${region}"` });
		}
		const language = languageOf(path);
		const fresh = expected !== null && current === expected && openFence[2] === language;
		if (expected !== null && !fresh && !write) issues.push({ kind: 'stale', file, line: index + 1, message: `${path}#${region} differs from the guide (run bun scripts/docs-snippets.ts --write)` });
		if (expected !== null && write) out.push('```' + language, expected, '```');
		else out.push(...lines.slice(index + 1, close + 1));
		index = close;
	}
	return { markdown: out.join('\n'), issues };
}

/** Every guide under {@link GUIDES_DIR}, as repository paths. */
export async function listGuides(root: string): Promise<string[]> {
	const names = await readdir(join(root, GUIDES_DIR));
	return names.filter((name) => name.endsWith('.md')).sort().map((name) => `${GUIDES_DIR}/${name}`);
}

/** Checks or updates every guide; returns the issues left. */
export async function syncGuides(root: string, write = false): Promise<SnippetIssue[]> {
	const rootDir = resolve(root);
	const rootPrefix = rootDir.endsWith(sep) ? rootDir : `${rootDir}${sep}`;
	const load = async (path: string) => {
		const full = resolve(rootDir, path);
		if (!full.startsWith(rootPrefix)) return null;
		return readFile(full, 'utf8').catch(() => null);
	};
	const issues: SnippetIssue[] = [];
	for (const guide of await listGuides(root)) {
		const markdown = await readFile(join(root, guide), 'utf8');
		const result = await syncGuide(guide, markdown, load, write);
		if (write && result.markdown !== markdown) await writeFile(join(root, guide), result.markdown);
		issues.push(...result.issues);
	}
	return issues;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const rootIndex = args.indexOf('--root');
	const root = rootIndex === -1 ? resolve(import.meta.dir, '..') : resolve(args[rootIndex + 1] ?? '.');
	const issues = await syncGuides(root, args.includes('--write'));
	for (const issue of issues) console.error(`${issue.file}:${issue.line}: ${issue.kind}: ${issue.message}`);
	if (issues.length > 0) process.exit(1);
	console.log('docs-snippets: every guide sample matches its compiled source');
}
