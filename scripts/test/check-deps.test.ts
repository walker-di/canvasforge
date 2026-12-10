import { describe, expect, test } from 'bun:test';
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
	checkDeps,
	type DependencyGraph,
	extractImports,
	findCycles,
	formatDepReport,
	isNodeBuiltin,
	packageNameOf,
	rootFromArgs,
	svelteScriptBlocks
} from '../check-deps.ts';
import { DEPENDENCY_GRAPH, NODE_BUILTINS } from '../../eslint.config.js';
import { makeRepo, REPO_ROOT } from './fixture.ts';

const pkg = (name: string, extra: object = {}) => ({ name: `@canvasforge/${name}`, version: '0.0.0', type: 'module', ...extra });

/** A clean baseline: core + renderer-pixi + exporter-svg like the real repo. */
const baseline = {
	'packages/core/package.json': pkg('core', { dependencies: { zod: '^4', immer: '^11' } }),
	'packages/core/src/index.ts': "import { z } from 'zod';\nimport { produce } from 'immer';\nexport * from './time.js';\nexport { z, produce };\n",
	'packages/core/src/time.ts': 'export const fps = 24;\n',
	'packages/renderer-pixi/package.json': pkg('renderer-pixi', {
		dependencies: { '@canvasforge/core': 'workspace:*', 'pixi-filters': '^6' },
		peerDependencies: { 'pixi.js': '^8' },
		devDependencies: { pixelmatch: '^8' }
	}),
	'packages/renderer-pixi/src/index.ts':
		"import type { CFDocument } from '@canvasforge/core';\nimport { Application } from 'pixi.js';\nimport 'pixi.js/advanced-blend-modes';\nexport { Application };\nexport type { CFDocument };\nconst lazy = () => import('pixi-filters');\nexport { lazy };\n",
	'packages/exporter-svg/package.json': pkg('exporter-svg', { dependencies: { '@canvasforge/core': 'workspace:*', 'opentype.js': '^1' } }),
	'packages/exporter-svg/src/index.ts': "export * from '@canvasforge/core';\nimport opentype from 'opentype.js';\nexport { opentype };\n"
};

async function run(files: Record<string, string | object>, graph?: DependencyGraph) {
	const repo = await makeRepo(files);
	try {
		return await checkDeps(repo.root, graph);
	} finally {
		await repo.cleanup();
	}
}

describe('extractImports', () => {
	test('finds static, type, export-from, dynamic literal and require imports with 1-based lines', () => {
		const source = [
			"import a from 'a';",
			'import type { B } from "b";',
			"export * from 'c/sub';",
			"export { d } from '@s/d/x';",
			"const e = await import('e');",
			'const f = await import(`f`);',
			'const g = await import(name);',
			"// import 'h';",
			'const s = "import \'i\'";',
			"import j = require('j');",
			"import 'k';"
		].join('\n');
		expect(extractImports(source)).toEqual([
			{ specifier: 'a', line: 1 },
			{ specifier: 'b', line: 2 },
			{ specifier: 'c/sub', line: 3 },
			{ specifier: '@s/d/x', line: 4 },
			{ specifier: 'e', line: 5 },
			{ specifier: 'f', line: 6 },
			{ specifier: 'j', line: 10 },
			{ specifier: 'k', line: 11 }
		]);
	});

	test('returns nothing for an empty or import-free file', () => {
		expect(extractImports('')).toEqual([]);
		expect(extractImports('export const x = 1;')).toEqual([]);
	});
});

describe('packageNameOf', () => {
	test('maps bare specifiers to package names', () => {
		expect(packageNameOf('zod')).toBe('zod');
		expect(packageNameOf('pixi.js/advanced-blend-modes')).toBe('pixi.js');
		expect(packageNameOf('@canvasforge/core')).toBe('@canvasforge/core');
		expect(packageNameOf('@canvasforge/core/sub/path')).toBe('@canvasforge/core');
	});

	test('returns undefined for relative, absolute, subpath-import, URL and malformed specifiers', () => {
		for (const spec of ['./a.js', '../b.js', '.', '/abs/x', '#internal', 'node:fs', 'data:text/plain,x', 'https://x.test/a.js', '', '@scope']) {
			expect(packageNameOf(spec)).toBeUndefined();
		}
	});
});

describe('isNodeBuiltin', () => {
	test('recognises node: and bare core modules, not look-alikes', () => {
		expect(isNodeBuiltin('node:fs')).toBe(true);
		expect(isNodeBuiltin('node:test')).toBe(true);
		expect(isNodeBuiltin('fs')).toBe(true);
		expect(isNodeBuiltin('fs/promises')).toBe(true);
		expect(isNodeBuiltin('path')).toBe(true);
		expect(isNodeBuiltin('fsx')).toBe(false);
		expect(isNodeBuiltin('zod')).toBe(false);
		expect(isNodeBuiltin('./fs')).toBe(false);
	});
});

describe('findCycles', () => {
	const graph = (edges: Record<string, string[]>) => new Map(Object.entries(edges).map(([k, v]) => [k, new Set(v)]));

	test('returns no cycles for a DAG', () => {
		expect(findCycles(graph({ a: ['b', 'c'], b: ['c'], c: [] }))).toEqual([]);
	});

	test('reports each cycle once, rotated to its smallest node, sorted', () => {
		expect(findCycles(graph({ c: ['a'], a: ['b'], b: ['c'], x: ['y'], y: ['x'] }))).toEqual([
			['a', 'b', 'c'],
			['x', 'y']
		]);
	});

	test('finds overlapping cycles and ignores edges to unknown nodes', () => {
		expect(findCycles(graph({ a: ['b', 'zz'], b: ['a', 'c'], c: ['b'] }))).toEqual([
			['a', 'b'],
			['b', 'c']
		]);
	});

	test('handles an empty graph', () => {
		expect(findCycles(new Map())).toEqual([]);
	});
});

describe('checkDeps', () => {
	test('passes the baseline fixture', async () => {
		const report = await run(baseline);
		expect(report.issues).toEqual([]);
		expect(report.packages).toEqual(['@canvasforge/core', '@canvasforge/exporter-svg', '@canvasforge/renderer-pixi']);
		expect(report.filesScanned).toBe(4);
		expect(formatDepReport(report)).toBe('check-deps: OK (3 packages, 4 source files)');
	});

	test('passes an empty repository and skips directories without package.json', async () => {
		expect((await run({})).issues).toEqual([]);
		const report = await run({ ...baseline, 'packages/scratch/src/index.ts': "import 'anything';\n" });
		expect(report.issues).toEqual([]);
		expect(report.packages).toHaveLength(3);
	});

	test('undeclared-dependency: bare import missing from dependencies (devDependencies do not count)', async () => {
		const report = await run({
			...baseline,
			'packages/renderer-pixi/src/diff.ts': "\nimport pixelmatch from 'pixelmatch';\nexport { pixelmatch };\n"
		});
		expect(report.issues).toEqual([
			{
				kind: 'forbidden-external',
				packageName: '@canvasforge/renderer-pixi',
				file: 'packages/renderer-pixi/src/diff.ts',
				line: 2,
				specifier: 'pixelmatch',
				message: '@canvasforge/renderer-pixi may import only pixi.js, pixi-filters from third parties, not pixelmatch.'
			},
			{
				kind: 'undeclared-dependency',
				packageName: '@canvasforge/renderer-pixi',
				file: 'packages/renderer-pixi/src/diff.ts',
				line: 2,
				specifier: 'pixelmatch',
				message: 'pixelmatch is imported but not declared in dependencies or peerDependencies of @canvasforge/renderer-pixi.'
			}
		]);
	});

	test('undeclared-dependency alone when the package has no allow-list', async () => {
		const report = await run({ ...baseline, 'packages/core/src/zip.ts': "export { zip } from 'fflate/browser';\n" });
		expect(report.issues.map((i) => [i.kind, i.file, i.line, i.specifier])).toEqual([['undeclared-dependency', 'packages/core/src/zip.ts', 1, 'fflate/browser']]);
	});

	test('forbidden-workspace-import: core importing a workspace package, and a dynamic import outside the graph', async () => {
		const report = await run({
			...baseline,
			'packages/core/package.json': pkg('core', { dependencies: { zod: '^4', immer: '^11', '@canvasforge/renderer-pixi': 'workspace:*' } }),
			'packages/core/src/bad.ts': "import '@canvasforge/renderer-pixi';\n",
			'packages/exporter-svg/src/lazy.ts': "export const load = () => import('@canvasforge/renderer-pixi');\n"
		});
		expect(report.issues.map((i) => [i.kind, i.file, i.line ?? null, i.specifier ?? null])).toEqual([
			['forbidden-workspace-dependency', 'packages/core/package.json', null, '@canvasforge/renderer-pixi'],
			['forbidden-workspace-import', 'packages/core/src/bad.ts', 1, '@canvasforge/renderer-pixi'],
			['forbidden-workspace-import', 'packages/exporter-svg/src/lazy.ts', 1, '@canvasforge/renderer-pixi'],
			['undeclared-dependency', 'packages/exporter-svg/src/lazy.ts', 1, '@canvasforge/renderer-pixi'],
			['cycle', undefined, null, null]
		]);
		expect(report.issues.at(-1)?.message).toBe('workspace dependency cycle: @canvasforge/core -> @canvasforge/renderer-pixi -> @canvasforge/core');
		expect(report.issues[1]?.message).toBe('@canvasforge/core may not import @canvasforge/renderer-pixi; allowed: no workspace packages.');
	});

	test('forbidden-external: core importing pixi.js even when declared', async () => {
		const report = await run({
			...baseline,
			'packages/core/package.json': pkg('core', { dependencies: { zod: '^4', immer: '^11', 'pixi.js': '^8' } }),
			'packages/core/src/draw.ts': "import type { Container } from 'pixi.js';\nexport type C = Container;\n"
		});
		expect(report.issues).toEqual([
			{
				kind: 'forbidden-external',
				packageName: '@canvasforge/core',
				file: 'packages/core/src/draw.ts',
				line: 1,
				specifier: 'pixi.js',
				message: '@canvasforge/core must never import pixi.js.'
			}
		]);
	});

	test('node-builtin: node: and bare built-ins are rejected outside render-server, allowed inside it', async () => {
		const report = await run({
			...baseline,
			'packages/core/src/fs.ts': "import { readFile } from 'node:fs/promises';\nimport path from 'path';\nexport { readFile, path };\n",
			'packages/render-server/package.json': pkg('render-server', { dependencies: { '@canvasforge/core': 'workspace:*' } }),
			'packages/render-server/src/index.ts': "import { readFile } from 'node:fs/promises';\nimport os from 'os';\nimport '@canvasforge/core';\nexport { readFile, os };\n"
		});
		expect(report.issues.map((i) => [i.kind, i.file, i.line, i.specifier])).toEqual([
			['node-builtin', 'packages/core/src/fs.ts', 1, 'node:fs/promises'],
			['node-builtin', 'packages/core/src/fs.ts', 2, 'path']
		]);
	});

	test('unknown-package: a workspace package missing from the graph table', async () => {
		const report = await run({ ...baseline, 'packages/widgets/package.json': pkg('widgets'), 'packages/widgets/src/index.ts': 'export {};\n' });
		expect(report.issues).toEqual([
			{
				kind: 'unknown-package',
				packageName: '@canvasforge/widgets',
				file: 'packages/widgets/package.json',
				message: '@canvasforge/widgets has no row in the dependency graph (eslint.config.js DEPENDENCY_GRAPH); add it with its allowed edges.'
			}
		]);
	});

	test('unresolved-subpath-import: # specifiers must be declared in package.json imports', async () => {
		const report = await run({
			...baseline,
			'packages/core/package.json': pkg('core', { dependencies: { zod: '^4', immer: '^11' }, imports: { '#env': './src/env.js', '#internal/*': './src/internal/*.js' } }),
			'packages/core/src/sub.ts': "import '#env';\nimport '#internal/a.js';\nimport '#missing';\n"
		});
		expect(report.issues.map((i) => [i.kind, i.line, i.specifier])).toEqual([['unresolved-subpath-import', 3, '#missing']]);
	});

	test('cycle: through devDependencies between packages the graph otherwise allows', async () => {
		const report = await run({
			...baseline,
			'packages/core/package.json': pkg('core', { dependencies: { zod: '^4', immer: '^11' }, devDependencies: { '@canvasforge/exporter-svg': 'workspace:*' } })
		});
		expect(report.issues).toEqual([
			{ kind: 'cycle', packageName: '@canvasforge/core', message: 'workspace dependency cycle: @canvasforge/core -> @canvasforge/exporter-svg -> @canvasforge/core' }
		]);
	});

	test('self-imports, relative imports and non-literal dynamic imports are ignored', async () => {
		const report = await run({
			...baseline,
			'packages/core/src/self.ts': "import '@canvasforge/core';\nimport './time.js';\nconst n = 'x';\nexport const l = () => import(n);\n"
		});
		expect(report.issues).toEqual([]);
	});

	test('a custom graph replaces the default', async () => {
		const graph: DependencyGraph = { ...DEPENDENCY_GRAPH, 'exporter-svg': { workspace: [], node: false } };
		const report = await run(baseline, graph);
		expect(report.issues.map((i) => [i.kind, i.specifier])).toEqual([
			['forbidden-workspace-dependency', '@canvasforge/core'],
			['forbidden-workspace-import', '@canvasforge/core']
		]);
	});

	test('formatDepReport prints file:line [kind] message lines', async () => {
		const report = await run({ ...baseline, 'packages/core/src/x.ts': "\n\nimport 'left-pad';\n", 'packages/widgets/package.json': pkg('widgets') });
		expect(formatDepReport(report)).toBe(
			[
				'check-deps: 2 problem(s)',
				'packages/core/src/x.ts:3 [undeclared-dependency] left-pad is imported but not declared in dependencies or peerDependencies of @canvasforge/core.',
				'packages/widgets/package.json [unknown-package] @canvasforge/widgets has no row in the dependency graph (eslint.config.js DEPENDENCY_GRAPH); add it with its allowed edges.'
			].join('\n')
		);
	});
});

describe('DEPENDENCY_GRAPH', () => {
	test('is acyclic and every edge names a package in the table', () => {
		const edges = new Map(Object.entries(DEPENDENCY_GRAPH).map(([k, v]) => [k, new Set(v.workspace)]));
		expect(findCycles(edges)).toEqual([]);
		for (const rule of Object.values(DEPENDENCY_GRAPH)) for (const dep of rule.workspace) expect(DEPENDENCY_GRAPH[dep]).toBeDefined();
	});

	test('encodes every package from plan §2.1, webmcp and ai', () => {
		expect(Object.keys(DEPENDENCY_GRAPH).sort()).toEqual(
			[
				'ai',
				'core',
				'renderer-pixi',
				'renderer-3d',
				'interaction',
				'video',
				'exporter-svg',
				'exporter-pdf',
				'exporter-hyperframes',
				'storyboard',
				'editor',
				'svelte',
				'react',
				'render-server',
				'webmcp'
			].sort()
		);
		expect(DEPENDENCY_GRAPH.core?.workspace).toEqual([]);
		expect(DEPENDENCY_GRAPH['renderer-pixi']?.externals).toEqual(['pixi.js', 'pixi-filters']);
		expect(DEPENDENCY_GRAPH['exporter-svg']?.externals).toEqual(['opentype.js', 'fflate']);
		expect(DEPENDENCY_GRAPH.video?.externals).toEqual(['mediabunny']);
		expect(DEPENDENCY_GRAPH.video?.peers).toEqual(['mediabunny']);
		expect(DEPENDENCY_GRAPH.svelte?.externals).toEqual(['svelte']);
		expect(DEPENDENCY_GRAPH.storyboard?.workspace).toEqual(['core']);
		expect(DEPENDENCY_GRAPH.storyboard?.forbidden).toEqual(DEPENDENCY_GRAPH.core?.forbidden);
		expect(DEPENDENCY_GRAPH.ai?.workspace).toEqual(['core']);
		expect(DEPENDENCY_GRAPH.ai?.forbidden).toEqual(DEPENDENCY_GRAPH.core?.forbidden);
		expect(DEPENDENCY_GRAPH.react?.externals).toEqual(['react', 'react-dom']);
		expect(DEPENDENCY_GRAPH.react?.peers).toEqual(['react', 'react-dom']);
		expect(DEPENDENCY_GRAPH.react?.workspace).toEqual(['editor', 'storyboard']);
		expect(DEPENDENCY_GRAPH.webmcp?.workspace).toEqual(['core', 'editor', 'storyboard']);
		expect(DEPENDENCY_GRAPH.webmcp?.externals).toEqual([]);
		expect(DEPENDENCY_GRAPH.webmcp?.forbidden).toEqual(DEPENDENCY_GRAPH.core?.forbidden);
		expect(Object.entries(DEPENDENCY_GRAPH).filter(([, r]) => r.node).map(([k]) => k)).toEqual(['render-server']);
	});

	test('has exactly the workspace edges the plan §2.1 graph lists', async () => {
		const plan = await Bun.file(join(REPO_ROOT, 'docs/implementation-plan.md')).text();
		const section = plan.slice(plan.indexOf('Dependency rules', plan.indexOf('### 2.1 ')), plan.indexOf('### 2.2 '));
		const open = section.indexOf('```') + 3;
		const block = section.slice(open, section.indexOf('```', open));
		const planned = new Map<string, string[]>();
		for (const line of block.split('\n')) {
			const match = /^(.+?)\s+→\s+(.+)$/u.exec(line.trim());
			if (!match) continue;
			// Edge names: drop annotations such as "(peer)" and "(Node only)", keep "(renderer-3d optional, lazy)".
			const names = match[2]!.replace(/\((?:peer|Node only)\)/gu, '').replace(/[()]/gu, ',').split(/[,\s]+/u);
			const workspace = names.filter((name) => DEPENDENCY_GRAPH[name] !== undefined).sort();
			for (const from of match[1]!.split('/').map((name) => name.trim())) planned.set(from, workspace);
		}
		const encoded = Object.fromEntries(
			Object.entries(DEPENDENCY_GRAPH)
				.filter(([name]) => planned.has(name))
				.map(([name, rule]) => [name, [...rule.workspace].sort()])
		);
		expect(encoded).toEqual(Object.fromEntries([...planned.entries()].sort(([a], [b]) => (a < b ? -1 : 1))));
	});
});

describe('CLI', () => {
	test('rootFromArgs reads --root and falls back otherwise', () => {
		expect(rootFromArgs(['--root', '/tmp/x'], '/fallback')).toBe('/tmp/x');
		expect(rootFromArgs([], '/fallback')).toBe('/fallback');
		expect(rootFromArgs(['--root'], '/fallback')).toBe('/fallback');
	});

	test('exits 1 with the report on failure and 0 on success', async () => {
		const bad = await makeRepo({ ...baseline, 'packages/core/src/x.ts': "import 'left-pad';\n" });
		const good = await makeRepo(baseline);
		try {
			const script = join(REPO_ROOT, 'scripts', 'check-deps.ts');
			const failed = Bun.spawnSync(['bun', script, '--root', bad.root]);
			expect(failed.exitCode).toBe(1);
			expect(failed.stderr.toString()).toContain('packages/core/src/x.ts:1 [undeclared-dependency]');
			const passed = Bun.spawnSync(['bun', script, '--root', good.root]);
			expect(passed.exitCode).toBe(0);
			expect(passed.stdout.toString().trim()).toBe('check-deps: OK (3 packages, 4 source files)');
		} finally {
			await bad.cleanup();
			await good.cleanup();
		}
	});
});

describe('regressions', () => {
	test('extractImports sees namespace re-exports, export type * as, import types and plain require', () => {
		const source = [
			"export * as ns from 'a';",
			"const x = 1; export * as y from 'b';",
			"export type * as t from 'c';",
			"export type * from 'd';",
			"type P = import('e').P;",
			"const r = require('f');",
			"declare module 'g' {}",
			'export { x };'
		].join('\n');
		expect(extractImports(source)).toEqual([
			{ specifier: 'a', line: 1 },
			{ specifier: 'b', line: 2 },
			{ specifier: 'c', line: 3 },
			{ specifier: 'd', line: 4 },
			{ specifier: 'e', line: 5 },
			{ specifier: 'f', line: 6 }
		]);
	});

	test('checkDeps sees `export * as` re-exports of forbidden, workspace and built-in modules', async () => {
		const report = await run({
			...baseline,
			'packages/core/src/index.ts': "export * as pixi from 'pixi.js';\nexport * as rp from '@canvasforge/renderer-pixi';\nexport * as fs from 'node:fs';\nexport * as z from 'some-undeclared-lib';\n"
		});
		expect(report.issues.map((i) => [i.kind, i.line ?? null, i.specifier ?? null])).toEqual([
			['forbidden-external', 1, 'pixi.js'],
			['undeclared-dependency', 1, 'pixi.js'],
			['forbidden-workspace-import', 2, '@canvasforge/renderer-pixi'],
			['undeclared-dependency', 2, '@canvasforge/renderer-pixi'],
			['node-builtin', 3, 'node:fs'],
			['undeclared-dependency', 4, 'some-undeclared-lib'],
			['cycle', null, null]
		]);
	});

	test('NODE_BUILTINS is Node\'s list, not the host runtime\'s (no bun, ws or undici)', () => {
		expect(isNodeBuiltin('ws')).toBe(false);
		expect(isNodeBuiltin('undici')).toBe(false);
		expect(isNodeBuiltin('bun')).toBe(false);
		expect(NODE_BUILTINS).not.toContain('ws');
		expect(NODE_BUILTINS).toContain('worker_threads');
	});

	test('an undeclared ws / undici import in render-server is reported', async () => {
		const report = await run({
			...baseline,
			'packages/render-server/package.json': pkg('render-server', { dependencies: { '@canvasforge/core': 'workspace:*' } }),
			'packages/render-server/src/index.ts': "import 'ws';\nimport 'undici';\n"
		});
		expect(report.issues.map((i) => [i.kind, i.specifier])).toEqual([
			['undeclared-dependency', 'ws'],
			['undeclared-dependency', 'undici']
		]);
	});

	test('bun runtime modules and URL-like specifiers are reported', async () => {
		const report = await run({
			...baseline,
			'packages/core/src/a.ts': "import { Database } from 'bun:sqlite';\nimport 'bun';\nexport const l = () => import('https://esm.sh/pixi.js@8');\nimport 'npm:three';\nexport { Database };\n",
			'packages/render-server/package.json': pkg('render-server', { dependencies: { '@canvasforge/core': 'workspace:*' } }),
			'packages/render-server/src/index.ts': "import 'bun:ffi';\nimport 'jsr:@std/path';\nimport 'node:fs';\n"
		});
		expect(report.issues.map((i) => [i.kind, i.file, i.line, i.specifier])).toEqual([
			['runtime-builtin', 'packages/core/src/a.ts', 1, 'bun:sqlite'],
			['runtime-builtin', 'packages/core/src/a.ts', 2, 'bun'],
			['url-import', 'packages/core/src/a.ts', 3, 'https://esm.sh/pixi.js@8'],
			['url-import', 'packages/core/src/a.ts', 4, 'npm:three'],
			['runtime-builtin', 'packages/render-server/src/index.ts', 1, 'bun:ffi'],
			['url-import', 'packages/render-server/src/index.ts', 2, 'jsr:@std/path']
		]);
	});

	test('invalid-package-json: a syntax error or a non-object is reported, not skipped', async () => {
		const report = await run({
			...baseline,
			'packages/core/package.json': '{ "name": "@canvasforge/core", }\n',
			'packages/exporter-svg/package.json': 'null\n'
		});
		expect(report.issues.map((i) => [i.kind, i.packageName, i.file])).toEqual([
			['invalid-package-json', '@canvasforge/core', 'packages/core/package.json'],
			['invalid-package-json', '@canvasforge/exporter-svg', 'packages/exporter-svg/package.json']
		]);
	});

	test('a peers entry must be a peer dependency, never a regular or optional one', async () => {
		const graph: DependencyGraph = { ...DEPENDENCY_GRAPH };
		const video = (fields: object) => ({
			...baseline,
			'packages/video/package.json': pkg('video', { dependencies: { '@canvasforge/core': 'workspace:*' }, ...fields }),
			'packages/video/src/index.ts': "import { Input } from 'mediabunny';\nexport { Input };\n"
		});
		const regular = await run(video({ dependencies: { '@canvasforge/core': 'workspace:*', mediabunny: '^1.61.4' } }), graph);
		expect(regular.issues.map((i) => [i.kind, i.packageName, i.specifier])).toEqual([['peer-only', '@canvasforge/video', 'mediabunny']]);
		expect(regular.issues[0]?.message).toMatch(/not in dependencies/);
		const optional = await run(video({ optionalDependencies: { mediabunny: '^1.61.4' }, peerDependencies: { mediabunny: '^1.61.0' } }), graph);
		expect(optional.issues.map((i) => i.kind)).toEqual(['peer-only']);
		const peer = await run(video({ peerDependencies: { mediabunny: '^1.61.0' }, devDependencies: { mediabunny: '^1.61.4' } }), graph);
		expect(peer.issues).toEqual([]);
	});

	test('core rejects scoped and sister packages of the forbidden ecosystems', async () => {
		const deps = { zod: '^4', immer: '^11', '@pixi/core': '^7', 'three-stdlib': '^2', '@mediabunny/mp3-encoder': '^1', 'pixi-viewport': '^6' };
		const report = await run({
			...baseline,
			'packages/core/package.json': pkg('core', { dependencies: deps }),
			'packages/core/src/a.ts': "import '@pixi/core';\nimport 'three-stdlib';\nimport '@mediabunny/mp3-encoder';\nimport 'pixi-viewport';\n"
		});
		expect(report.issues.map((i) => [i.kind, i.specifier])).toEqual([
			['forbidden-external', '@pixi/core'],
			['forbidden-external', 'three-stdlib'],
			['forbidden-external', '@mediabunny/mp3-encoder'],
			['forbidden-external', 'pixi-viewport']
		]);
	});

	test('symlinked directories and .jsx files under src are scanned', async () => {
		const repo = await makeRepo({ ...baseline, 'packages/core/elsewhere/x.ts': "import 'pixi.js';\n", 'packages/core/src/a.jsx': "import 'three';\n" });
		try {
			await symlink(join(repo.root, 'packages/core/elsewhere'), join(repo.root, 'packages/core/src/linked'));
			await symlink(join(repo.root, 'packages/core/src'), join(repo.root, 'packages/core/src/loop'));
			const report = await checkDeps(repo.root);
			expect(report.filesScanned).toBe(6);
			expect(report.issues.map((i) => [i.kind, i.file, i.specifier])).toEqual([
				['forbidden-external', 'packages/core/src/a.jsx', 'three'],
				['undeclared-dependency', 'packages/core/src/a.jsx', 'three'],
				['forbidden-external', 'packages/core/src/linked/x.ts', 'pixi.js'],
				['undeclared-dependency', 'packages/core/src/linked/x.ts', 'pixi.js']
			]);
		} finally {
			await repo.cleanup();
		}
	});

	test('Svelte components: imports of every <script> block are read with component line numbers', () => {
		const source = [
			'<!-- <script>import "commented";</script> -->',
			'<script module lang="ts">',
			"\timport { a } from 'a';",
			'</script>',
			'<script lang="ts" generics="T extends Record<string, unknown>">',
			"\timport type { B } from '@scope/b';",
			"\tconst c = () => import('c');",
			'</script>',
			'',
			"<p>{'import \\'markup\\''}</p>",
			'<SCRIPT>',
			"import d from 'd';",
			'</script >'
		].join('\n');
		expect(svelteScriptBlocks(source).map((b) => b.lineOffset)).toEqual([1, 4, 10]);
		expect(extractImports(source, 'Comp.svelte')).toEqual([
			{ specifier: 'a', line: 3 },
			{ specifier: '@scope/b', line: 6 },
			{ specifier: 'c', line: 7 },
			{ specifier: 'd', line: 12 }
		]);
		expect(extractImports('<h1>No script</h1>\n', 'Plain.svelte')).toEqual([]);
	});

	test('checkDeps scans .svelte files: graph, declaration and node-builtin rules apply to their scripts', async () => {
		const report = await run({
			...baseline,
			'packages/editor/package.json': pkg('editor', { dependencies: { '@canvasforge/core': 'workspace:*' } }),
			'packages/editor/src/index.ts': "export * from '@canvasforge/core';\n",
			'packages/svelte/package.json': pkg('svelte', {
				dependencies: { '@canvasforge/editor': 'workspace:*' },
				peerDependencies: { svelte: '^5', 'pixi.js': '^8' }
			}),
			'packages/svelte/src/Ok.svelte': "<script lang=\"ts\">\n\timport { onMount } from 'svelte';\n\timport { writable } from 'svelte/store';\n\timport type { X } from '@canvasforge/editor';\n</script>\n<p>ok</p>\n",
			'packages/svelte/src/Bad.svelte':
				"<h1>Bad</h1>\n<script>\n\timport { parse } from '@canvasforge/core';\n\timport fs from 'node:fs';\n\timport x from 'lodash';\n\timport * as PIXI from 'pixi.js';\n</script>\n"
		});
		expect(report.filesScanned).toBe(7);
		// pixi.js is a declared peer, yet a UI binding may import only svelte from third parties.
		expect(report.issues.map((i) => [i.kind, i.file, i.line, i.specifier])).toEqual([
			['undeclared-dependency', 'packages/svelte/src/Bad.svelte', 3, '@canvasforge/core'],
			['forbidden-workspace-import', 'packages/svelte/src/Bad.svelte', 3, '@canvasforge/core'],
			['node-builtin', 'packages/svelte/src/Bad.svelte', 4, 'node:fs'],
			['forbidden-external', 'packages/svelte/src/Bad.svelte', 5, 'lodash'],
			['undeclared-dependency', 'packages/svelte/src/Bad.svelte', 5, 'lodash'],
			['forbidden-external', 'packages/svelte/src/Bad.svelte', 6, 'pixi.js']
		]);
	});
});
