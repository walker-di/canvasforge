import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { resolveOutDir as resolvePackOutDir } from '../check-pack.ts';
import { resolveOutDir as resolveLintOutDir } from '../lint-hyperframes-fixtures.ts';

const dirs: string[] = [];

afterEach(() => {
	while (dirs.length > 0) {
		rmSync(dirs.pop()!, { recursive: true, force: true });
	}
});

describe('resolveOutDir (--out handling)', () => {
	for (const [name, resolveOutDir] of [
		['check-pack', resolvePackOutDir],
		['lint-hyperframes-fixtures', resolveLintOutDir]
	] as const) {
		it(`${name}: creates a temp directory when --out is omitted`, () => {
			const { outDir, explicit } = resolveOutDir([], 'cf-test-out-');
			dirs.push(outDir);
			expect(explicit).toBe(false);
			expect(existsSync(outDir)).toBe(true);
		});

		it(`${name}: throws when --out has no directory path or is followed by a flag`, () => {
			expect(() => resolveOutDir(['--out'], 'cf-test-out-')).toThrow('--out requires a directory path');
			expect(() => resolveOutDir(['--out', '--keep'], 'cf-test-out-')).toThrow('--out requires a directory path');
		});

		it(`${name}: resolves explicit --out without wiping existing files`, () => {
			const existing = mkdtempSync(join(tmpdir(), 'cf-existing-'));
			dirs.push(existing);
			const sentinel = join(existing, 'keep-me.txt');
			writeFileSync(sentinel, 'preserved');

			const { outDir, explicit } = resolveOutDir(['--out', existing], 'cf-test-out-');
			expect(explicit).toBe(true);
			expect(outDir).toBe(resolve(existing));
			expect(existsSync(sentinel)).toBe(true);
		});
	}
});
