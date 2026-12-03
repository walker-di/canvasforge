// CF-506, plan section 5: "RF-01…RF-15 each have at least one automated test named after the
// requirement id". Scans the test files of the vitest projects for `describe` / `it` / `test`
// titles that contain each id (a title names the requirement it covers, e.g.
// `describe('scene commands (RF-01: add, duplicate, delete, reorder, durations)', ...)`).
import { describe, expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { REPO_ROOT } from './fixture.ts';

const REQUIREMENTS = Array.from({ length: 15 }, (_, i) => `RF-${String(i + 1).padStart(2, '0')}`);
const ROOTS = ['packages', 'apps', 'examples', 'tests'];
const SKIP = new Set(['node_modules', 'dist', 'build', '.svelte-kit', '__screenshots__', 'out']);

async function testFiles(dir: string): Promise<string[]> {
	const out: string[] = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (SKIP.has(entry.name)) continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...(await testFiles(path)));
		else if (/\.test\.[cm]?tsx?$/u.test(entry.name)) out.push(path);
	}
	return out;
}

/** Titles of `describe(`, `it(`, `test(` (plain, `.concurrent`, `.sequential` or `.only`) calls with a string literal title. */
function testTitles(source: string): string[] {
	const titles: string[] = [];
	for (const match of source.matchAll(/\b(?:describe|it|test)(?:\.(?:concurrent|sequential|only))?\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/gu)) titles.push(match[2]!);
	return titles;
}

describe('requirement ids in test names (plan section 5)', () => {
	test('testTitles reads describe, it and test titles in any quote style', () => {
		expect(testTitles("describe('a (RF-01)', () => {\n\tit(\"b\", () => {});\n\ttest(`c ${'x'}`, () => {});\n\tit.concurrent('d', () => {});\n});")).toEqual(['a (RF-01)', 'b', "c ${'x'}", 'd']);
	});

	test('RF-01…RF-15 each name at least one automated test', async () => {
		const files = (await Promise.all(ROOTS.map((root) => testFiles(join(REPO_ROOT, root))))).flat();
		const found = new Map<string, string[]>(REQUIREMENTS.map((id) => [id, []]));
		for (const file of files) {
			const titles = testTitles(await readFile(file, 'utf8'));
			for (const id of REQUIREMENTS) {
				const pattern = new RegExp(`\\b${id}\\b`, 'u');
				if (titles.some((title) => pattern.test(title))) found.get(id)!.push(relative(REPO_ROOT, file));
			}
		}
		const missing = REQUIREMENTS.filter((id) => found.get(id)!.length === 0);
		expect(missing, JSON.stringify(Object.fromEntries(found), null, 1)).toEqual([]);
		// Every id is covered by a test that runs in CI's test:all (not only in a Docker or bench config).
		for (const id of REQUIREMENTS) expect(found.get(id)!.some((file) => !file.includes('/test/docker/') && !file.startsWith('tests/bench/')), id).toBe(true);
	});
});
