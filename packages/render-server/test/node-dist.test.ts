// The built package under plain Node (CF-404): the server and the Docker image run `node dist/server.js`,
// where no Vite / vitest interop rewrites CommonJS imports. Vitest resolves the workspace packages to their
// sources and papers over such imports (opentype.js's UMD `main` lost its named exports under Node's ESM
// loader once), so this spawns Node on the compiled dist/ files and renders SVG and PDF there.
// Needs the packages' dist/ (`tsc -b`, which CI runs before the tests).
import { execFile } from 'node:child_process';
import { access, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { outlinable2dBundle, tempDir } from './helpers.js';

const run = promisify(execFile);
const dist = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const dirs: string[] = [];
afterAll(async () => {
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('dist under plain Node (no Vite)', () => {
	it('renders SVG and PDF through the compiled packages', { timeout: 60_000 }, async () => {
		await access(dist).catch(() => {
			throw new Error(`${dist} is missing: run \`bunx tsc -b\` first`);
		});
		const dir = await tempDir();
		dirs.push(dir);
		const { bundle } = await outlinable2dBundle();
		const bundlePath = join(dir, 'job.cfz');
		await writeFile(bundlePath, bundle);
		const script = join(dir, 'smoke.mjs');
		await writeFile(
			script,
			`import { renderBundle } from ${JSON.stringify(pathToFileURL(dist).href)};
const [bundle, workDir] = process.argv.slice(2);
const svg = await renderBundle({ bundle, workDir, output: { kind: 'svg', sceneId: 's2' } });
const pdf = await renderBundle({ bundle, workDir, output: { kind: 'pdf' } });
process.stdout.write(JSON.stringify({ svg: svg.path, pdf: pdf.path }));
`
		);
		expect(process.versions.bun, 'vitest must run under Node here').toBeUndefined();
		const { stdout } = await run(process.execPath, [script, bundlePath, join(dir, 'out')], { cwd: dir });
		const paths = JSON.parse(stdout) as { svg: string; pdf: string };
		expect((await readFile(paths.svg, 'utf8')).startsWith('<svg')).toBe(true);
		expect((await readFile(paths.pdf)).subarray(0, 5).toString('latin1')).toBe('%PDF-');
	});
});
