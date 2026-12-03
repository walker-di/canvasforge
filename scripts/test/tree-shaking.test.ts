// CF-506, plan section 5 ("tree-shaking verified: a `core` import does not pull Pixi"): bundle small
// consumer entries with Vite (Rolldown, what a Vite app ships) against the built packages, installed
// as a consumer sees them (node_modules/@canvasforge/* links to packages/*, resolved through each
// package.json `exports` to dist/), and look at which modules reach the output.
// Needs the built packages (`bun run build`).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, type Rolldown } from 'vite';
import { REPO_ROOT } from './fixture.ts';

type Chunk = Rolldown.OutputChunk;

let project = '';

beforeAll(() => {
	project = mkdtempSync(join(tmpdir(), 'canvasforge-treeshake-'));
	mkdirSync(join(project, 'node_modules/@canvasforge'), { recursive: true });
	for (const name of readdirSync(join(REPO_ROOT, 'packages'))) {
		expect(existsSync(join(REPO_ROOT, 'packages', name, 'dist')), `packages/${name}/dist (run bun run build first)`).toBe(true);
		symlinkSync(join(REPO_ROOT, 'packages', name), join(project, 'node_modules/@canvasforge', name), 'dir');
	}
});

afterAll(() => {
	if (project) rmSync(project, { recursive: true, force: true });
});

/** Bundle `source` as an ES library entry (minified, nothing external) and return the output chunks. */
async function bundle(name: string, source: string): Promise<{ entry: Chunk; chunks: Chunk[] }> {
	const file = join(project, `${name}.js`);
	writeFileSync(file, source);
	const result = await build({
		root: project,
		configFile: false,
		logLevel: 'silent',
		build: { write: false, minify: true, emptyOutDir: false, lib: { entry: file, formats: ['es'], fileName: name } }
	});
	const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
	const chunks = outputs.flatMap((output) => output.output).filter((item): item is Chunk => item.type === 'chunk');
	const entry = chunks.find((chunk) => chunk.isEntry);
	if (!entry) throw new Error(`${name}: no entry chunk`);
	return { entry, chunks };
}

/** Module ids in the entry chunk and every chunk it imports statically (what loads before any `import()`). */
function staticModules(entry: Chunk, chunks: Chunk[]): string[] {
	const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
	const seen = new Set<string>();
	const ids: string[] = [];
	const visit = (chunk: Chunk): void => {
		if (seen.has(chunk.fileName)) return;
		seen.add(chunk.fileName);
		ids.push(...chunk.moduleIds);
		for (const name of chunk.imports) {
			const next = byName.get(name);
			if (next) visit(next);
		}
	};
	visit(entry);
	return ids;
}

const HEAVY = { pixi: /\/(pixi\.js|pixi-filters)\//u, three: /\/three\//u, mediabunny: /\/mediabunny\//u };
const packageOf = (id: string): string | undefined => /\/node_modules\/(?:\.bun\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)\//u.exec(id)?.[1] ?? /\/packages\/([^/]+)\/dist\//u.exec(id)?.[1];

describe('tree-shaking (plan section 5, CF-506)', () => {
	test('a @canvasforge/core import bundles core, zod and immer only: no PixiJS, Three.js or mediabunny', async () => {
		const { entry, chunks } = await bundle('core-only', "import { parseDocument, createStore, layoutText } from '@canvasforge/core';\nexport { parseDocument, createStore, layoutText };\n");
		const ids = chunks.flatMap((chunk) => chunk.moduleIds);
		for (const [name, pattern] of Object.entries(HEAVY)) expect(ids.filter((id) => pattern.test(id)), name).toEqual([]);
		const packages = new Set(ids.map(packageOf).filter((name) => name !== undefined));
		expect([...packages].sort()).toEqual(expect.arrayContaining(['core', 'zod']));
		for (const name of packages) expect(['core', 'zod', 'immer', 'fflate'], name).toContain(name);
		expect(entry.code).not.toMatch(/pixi|THREE\./u);
	}, 60_000);

	test('core is side-effect free: an import that uses nothing leaves no core code in the bundle', async () => {
		const { chunks } = await bundle('core-unused', "import '@canvasforge/core';\nimport { parseDocument } from '@canvasforge/core';\nexport const unused = typeof parseDocument === 'undefined' ? 0 : 1;\n");
		// `typeof` keeps parseDocument's own module; nothing else of core or its dependencies may come with it.
		const ids = chunks.flatMap((chunk) => chunk.moduleIds).filter((id) => id.includes('/node_modules/') || id.includes('/packages/'));
		expect(ids.filter((id) => /\/(immer|fflate)\//u.test(id))).toEqual([]);
		const { chunks: bare } = await bundle('core-bare', "import '@canvasforge/core';\nexport const x = 1;\n");
		expect(bare.flatMap((chunk) => chunk.moduleIds).filter((id) => id.includes('/packages/') || id.includes('/node_modules/'))).toEqual([]);
	}, 60_000);

	test('the headless packages (storyboard, exporter-svg) do not pull a renderer either', async () => {
		const { chunks } = await bundle('headless', "import { listCuts, formatTimecode } from '@canvasforge/storyboard';\nimport { toSVG } from '@canvasforge/exporter-svg';\nexport { listCuts, formatTimecode, toSVG };\n");
		const ids = chunks.flatMap((chunk) => chunk.moduleIds);
		for (const [name, pattern] of Object.entries(HEAVY)) expect(ids.filter((id) => pattern.test(id)), name).toEqual([]);
	}, 60_000);

	test('the editor loads Three.js, mediabunny and the HyperFrames runtimes only through import() (D17)', async () => {
		const { entry, chunks } = await bundle('editor', "import { createEditor } from '@canvasforge/editor';\nexport { createEditor };\n");
		const initial = staticModules(entry, chunks);
		expect(initial.some((id) => HEAVY.pixi.test(id))).toBe(true); // the renderer is the editor's own peer
		expect(initial.filter((id) => HEAVY.three.test(id) || HEAVY.mediabunny.test(id) || id.includes('/renderer-3d/') || id.includes('/dist/runtime/'))).toEqual([]);
		// They are in the output, as lazy chunks.
		const lazy = chunks.filter((chunk) => !initial.includes(chunk.moduleIds[0] ?? '')).flatMap((chunk) => chunk.moduleIds);
		expect(lazy.some((id) => HEAVY.three.test(id))).toBe(true);
	}, 60_000);
});
