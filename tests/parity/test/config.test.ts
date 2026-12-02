// tests/parity/vitest.config.ts is loaded by Vite without its `resolve.alias`, so a workspace package reached from it
// resolves through its package `exports` (dist/), which a fresh CI checkout does not have: every parity step would
// fail before running a test. Nothing the config imports may reach `@canvasforge/*`.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SUITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Static and dynamic import specifiers of a module (type-only imports are erased, so they do not count). */
function specifiers(source: string): string[] {
	const out: string[] = [];
	for (const match of source.matchAll(/^\s*(?:import|export)\s+(?!type\s)(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gmu)) out.push(match[1]!);
	for (const match of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/gu)) out.push(match[1]!);
	return out;
}

/** Every bare specifier reachable from `entry` through relative imports. */
function reachableBare(entry: string): Map<string, string> {
	const bare = new Map<string, string>();
	const seen = new Set<string>();
	const visit = (file: string): void => {
		if (seen.has(file)) return;
		seen.add(file);
		for (const spec of specifiers(readFileSync(file, 'utf8'))) {
			if (spec.startsWith('.')) visit(resolve(dirname(file), spec.replace(/\.js$/u, '.ts')));
			else if (!bare.has(spec)) bare.set(spec, file);
		}
	};
	visit(entry);
	return bare;
}

describe('parity vitest config', () => {
	it('reaches no workspace package while Vite loads it (no dist/ needed)', () => {
		const bare = reachableBare(resolve(SUITE, 'vitest.config.ts'));
		const workspace = [...bare].filter(([spec]) => spec.startsWith('@canvasforge/')).map(([spec, from]) => `${spec} (from ${from.slice(SUITE.length + 1)})`);
		expect(workspace).toEqual([]);
		// The walk does see the config's own imports.
		expect(bare.has('vitest/config')).toBe(true);
	});

	it('the specifier scan finds value imports and re-exports, not type-only ones', () => {
		expect(specifiers("import { a } from '@x/a';\nimport type { B } from '@x/b';\nexport { c } from './c.js';\nconst d = import('@x/d');")).toEqual(['@x/a', './c.js', '@x/d']);
	});
});
