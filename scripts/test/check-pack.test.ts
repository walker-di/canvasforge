// CF-506: the tarball check of every public package (scripts/check-pack.ts).
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bareImports, checkPacks, packageNameOf, publicPackages, typesPackageOf, verifyPackage, type PackedPackage, type WorkspacePackage } from '../check-pack.ts';
import { REPO_ROOT } from './fixture.ts';

const LICENSE = readFileSync(join(REPO_ROOT, 'LICENSE'), 'utf8');

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		name: '@canvasforge/demo',
		version: '0.2.0',
		description: 'Demo.',
		keywords: ['canvasforge'],
		homepage: 'https://github.com/walker-di/canvasforge/tree/main/packages/demo#readme',
		bugs: { url: 'https://github.com/walker-di/canvasforge/issues' },
		repository: { type: 'git', url: 'git+https://github.com/walker-di/canvasforge.git', directory: 'packages/demo' },
		license: 'MIT',
		type: 'module',
		sideEffects: false,
		files: ['dist', 'src', 'CHANGELOG.md'],
		exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
		engines: { node: '>=22' },
		publishConfig: { access: 'public', provenance: true },
		dependencies: { '@canvasforge/core': '^0.3.0', zod: '^4.6.0' },
		...overrides
	};
}

function packed(files: Record<string, string>, m = manifest()): PackedPackage {
	const all: Record<string, string> = { 'package.json': JSON.stringify(m), LICENSE, 'README.md': '# demo', 'dist/index.js': "import { z } from 'zod';\n", 'dist/index.d.ts': 'export {};\n', ...files };
	return { manifest: m, files: Object.keys(all).sort(), text: (path) => all[path] };
}

const source: WorkspacePackage = { name: '@canvasforge/demo', version: '0.2.0', dir: '/x', relDir: 'packages/demo', manifest: {} };
const versions = new Map([
	['@canvasforge/core', '0.3.1'],
	['@canvasforge/demo', '0.2.0']
]);
const check = (p: PackedPackage) => verifyPackage({ packed: p, source, versions, rootLicense: LICENSE }).map((issue) => `${issue.code}: ${issue.message}`);

describe('verifyPackage', () => {
	test('accepts a well-formed package', () => {
		expect(check(packed({ 'src/index.ts': 'export {};', 'CHANGELOG.md': '# x' }))).toEqual([]);
	});

	test('reports a workspace: range left in the published manifest and a range that misses the tree version', () => {
		expect(check(packed({}, manifest({ dependencies: { '@canvasforge/core': 'workspace:^', zod: '^4.6.0' } })))).toEqual(['workspace-protocol: dependencies.@canvasforge/core is still "workspace:^"']);
		expect(check(packed({}, manifest({ dependencies: { '@canvasforge/core': '^0.2.0', zod: '^4' } })))).toEqual([
			'workspace-protocol: dependencies.@canvasforge/core is "^0.2.0", which does not accept the workspace version 0.3.1'
		]);
		expect(check(packed({}, manifest({ devDependencies: { '@canvasforge/core': 'workspace:*' } })))).toEqual(['workspace-protocol: devDependencies.@canvasforge/core is still "workspace:*"']);
	});

	test('reports missing publish metadata', () => {
		const issues = check(packed({}, manifest({ publishConfig: { access: 'public' }, repository: { type: 'git', url: 'git+https://github.com/walker-di/canvasforge.git' }, keywords: [], engines: undefined, scripts: { postinstall: 'x' } })));
		expect(issues).toEqual([
			'manifest: repository must be { type: git, url: git+https://github.com/walker-di/canvasforge.git, directory: packages/demo }',
			'manifest: keywords must include "canvasforge"',
			'manifest: has no engines.node',
			'manifest: publishConfig must be { access: "public", provenance: true }',
			'manifest: ships the lifecycle script "postinstall"'
		]);
	});

	test('reports export targets that are not in the tarball, and types that are not declarations', () => {
		const m = manifest({ exports: { '.': { default: './dist/index.js', types: './dist/index.ts' }, './extra': './dist/extra.js' }, imports: { '#rt': './dist/runtime/rt.js' } });
		expect(check(packed({}, m))).toEqual([
			'manifest: exports["."] must list "types" first',
			'missing-target: exports ..types -> ./dist/index.ts is not in the tarball',
			'missing-target: exports ..types -> ./dist/index.ts is not a declaration file',
			'missing-target: exports ./extra -> ./dist/extra.js is not in the tarball',
			'missing-target: imports #rt -> ./dist/runtime/rt.js is not in the tarball'
		]);
	});

	test('reports tests, snapshots, build info and files outside the allow-list', () => {
		const issues = check(packed({ 'dist/a.test.js': '', 'dist/__screenshots__/a.png': '', 'tsconfig.tsbuildinfo': '', 'test/a.ts': '', 'notes.md': '' }, manifest({ files: ['dist'] })));
		expect(issues).toEqual(['stray-file: ships dist/__screenshots__/a.png', 'stray-file: ships dist/a.test.js', 'stray-file: ships notes.md, which is outside the allow-list', 'stray-file: ships test/a.ts', 'stray-file: ships tsconfig.tsbuildinfo']);
		// src/ only when `files` lists it.
		expect(check(packed({ 'src/index.ts': '' }, manifest({ files: ['dist'] })))).toEqual(['stray-file: ships src/index.ts, which is outside the allow-list']);
	});

	test('reports a missing or different LICENSE and a bundled runtime without its licence file', () => {
		const p = packed({ 'dist/runtime/runtime-2d.js': 'export default {}' });
		const other: PackedPackage = { ...p, text: (path) => (path === 'LICENSE' ? 'Apache' : p.text(path)) };
		expect(check(other)).toEqual(['licence: LICENSE differs from the repository LICENSE', 'licence: dist/runtime/runtime-2d.js bundles third-party code but dist/runtime/LICENSES-2d.txt is missing']);
	});

	test('reports bare imports of shipped code that the manifest does not declare, ignoring comments and built-ins', () => {
		const issues = check(
			packed({
				'dist/a.js': "import { x } from 'pixi.js';\nimport 'node:fs';\nimport { readFile } from 'fs/promises';\n// import('three')\nexport * from '@canvasforge/demo';",
				'dist/a.d.ts': "/** `import('@canvasforge/exporter-pdf')` */\nexport type T = import('@types/three').X;\nexport type { Y } from 'opentype.js';"
			})
		);
		expect(issues).toEqual([
			'undeclared-import: dist/a.d.ts imports @types/three, which is not in dependencies, peerDependencies or optionalDependencies',
			'undeclared-import: dist/a.d.ts imports opentype.js, which is not in dependencies, peerDependencies or optionalDependencies',
			'undeclared-import: dist/a.js imports pixi.js, which is not in dependencies, peerDependencies or optionalDependencies'
		]);
	});
});

describe('verifyPackage: types and peers a consumer gets', () => {
	const typed = new Set(['zod', 'pixi.js']);
	const withTypes = (p: PackedPackage) =>
		verifyPackage({ packed: p, source, versions, rootLicense: LICENSE, shipsOwnTypes: (name) => typed.has(name) }).map((issue) => `${issue.code}: ${issue.message}`);

	test('a declaration importing a package without types of its own needs its @types package declared (an optional peer is enough)', () => {
		const files = { 'dist/a.d.ts': "import type * as Three from 'three';\nimport type { Container } from 'pixi.js';\nexport type A = Three.Object3D | Container;", 'dist/a.js': "export const load = () => import('three');" };
		const m = manifest({ peerDependencies: { three: '>=0.185.0 <0.190.0', 'pixi.js': '^8.23.0' } });
		expect(withTypes(packed(files, m))).toEqual([
			"untyped-import: dist/a.d.ts imports three, which ships no types; declare @types/three in peerDependencies (optional) or dependencies, or a consumer's type-check fails with TS7016"
		]);
		const fixed = manifest({ peerDependencies: { '@types/three': '>=0.185.0 <0.190.0', three: '>=0.185.0 <0.190.0', 'pixi.js': '^8.23.0' }, peerDependenciesMeta: { '@types/three': { optional: true } } });
		expect(withTypes(packed(files, fixed))).toEqual([]);
		// JavaScript alone needs no types; a scoped package maps to @types/scope__name.
		expect(withTypes(packed({ 'dist/a.js': "import x from 'three';" }, m))).toEqual([]);
		expect(typesPackageOf('@scope/name')).toBe('@types/scope__name');
	});

	test('an optional peer that a CanvasForge dependency (directly or not) requires is reported: npm installs it anyway', () => {
		const workspace = new Map<string, Record<string, unknown>>([
			['@canvasforge/core', { name: '@canvasforge/core' }],
			['@canvasforge/mid', { name: '@canvasforge/mid', dependencies: { '@canvasforge/leaf': '^0.1.0', '@canvasforge/core': '^0.3.0' } }],
			['@canvasforge/leaf', { name: '@canvasforge/leaf', peerDependencies: { three: '>=0.185.0', '@types/three': '>=0.185.0' }, peerDependenciesMeta: { '@types/three': { optional: true } } }],
			['@canvasforge/video', { name: '@canvasforge/video', peerDependencies: { mediabunny: '^1.61.0' }, peerDependenciesMeta: { mediabunny: { optional: true } } }]
		]);
		const peers = (deps: Record<string, string>) =>
			verifyPackage({
				packed: packed({}, manifest({ dependencies: deps, peerDependencies: { three: '>=0.185.0', mediabunny: '^1.61.0', '@types/three': '>=0.185.0' }, peerDependenciesMeta: { three: { optional: true }, mediabunny: { optional: true }, '@types/three': { optional: true } } })),
				source,
				versions,
				rootLicense: LICENSE,
				workspace
			}).map((issue) => `${issue.code}: ${issue.message}`);
		expect(peers({ zod: '^4.6.0', '@canvasforge/mid': '^0.1.0', '@canvasforge/video': '^0.1.0' })).toEqual([
			'peer: three is an optional peer, but its dependency @canvasforge/leaf requires it, so npm installs it anyway: make it a required peer here, or optional in @canvasforge/leaf'
		]);
		expect(peers({ zod: '^4.6.0', '@canvasforge/video': '^0.1.0' })).toEqual([]);
	});
});

describe('import helpers', () => {
	test('bareImports finds static, re-export, side-effect and dynamic imports', () => {
		expect(bareImports("import a from 'a';\nexport { b } from \"@s/b/sub\";\nimport 'c';\nconst d = await import('d');\nimport x from './local.js';\nimport y from '#rt';\nimport type { Z } from 'z';")).toEqual(['@s/b/sub', 'a', 'c', 'd', 'z']);
	});

	test('packageNameOf keeps the scope', () => {
		expect(packageNameOf('@canvasforge/core')).toBe('@canvasforge/core');
		expect(packageNameOf('@scope/name/sub/path')).toBe('@scope/name');
		expect(packageNameOf('three/addons/loaders/GLTFLoader.js')).toBe('three');
	});
});

describe('every public package (bun pm pack, as the release does)', () => {
	const out = mkdtempSync(join(tmpdir(), 'canvasforge-pack-test-'));
	afterAll(() => rmSync(out, { recursive: true, force: true }));

	test('the public packages are the fifteen under packages/, all published (none private)', () => {
		expect(publicPackages().map((pkg) => pkg.name)).toEqual([
			'@canvasforge/ai',
			'@canvasforge/core',
			'@canvasforge/editor',
			'@canvasforge/exporter-hyperframes',
			'@canvasforge/exporter-pdf',
			'@canvasforge/exporter-svg',
			'@canvasforge/interaction',
			'@canvasforge/react',
			'@canvasforge/render-server',
			'@canvasforge/renderer-3d',
			'@canvasforge/renderer-pixi',
			'@canvasforge/storyboard',
			'@canvasforge/svelte',
			'@canvasforge/video',
			'@canvasforge/webmcp'
		]);
	});

	test('packs each one and every tarball passes: metadata, no workspace: ranges, entry points present with types, only allowed files, licences, declared imports and their types, peers; installed as a consumer, every package type-checks with skipLibCheck: false and imports in Node', () => {
		const report = checkPacks({ outDir: out });
		expect(report.issues).toEqual([]);
		// The consumer project really holds the tarballs and only the third-party packages they declare.
		const consumer = join(out, 'consumer', 'node_modules');
		expect(readdirSync(join(consumer, '@canvasforge')).sort()).toHaveLength(15);
		expect(existsSync(join(consumer, '@types/three'))).toBe(true);
		expect(existsSync(join(consumer, 'vitest'))).toBe(false);
		expect(report.packages.length).toBe(15);
		for (const pkg of report.packages) expect(pkg.files, pkg.name).toBeGreaterThan(4);
	}, 120_000);
});
