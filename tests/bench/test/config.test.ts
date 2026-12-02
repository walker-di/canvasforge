// The bench Vitest config (CF-505): `CF_BENCH_OUT` outside the repository must stay writable for the
// browser benches, whose `commands.writeFile` goes through Vite's `server.fs` check.
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isFileLoadingAllowed, resolveConfig, type UserConfig } from 'vite';
import { ROOT } from '../paths.js';

const previous = process.env.CF_BENCH_OUT;

afterEach(() => {
	if (previous === undefined) delete process.env.CF_BENCH_OUT;
	else process.env.CF_BENCH_OUT = previous;
	vi.resetModules();
});

async function editorProject(): Promise<UserConfig> {
	vi.resetModules();
	const config = (await import('../vitest.config.js')).default as { test: { projects: (UserConfig & { test: { name: string } })[] } };
	return config.test.projects.find((project) => project.test.name === 'bench-editor')!;
}

describe('bench-editor project', () => {
	it('lets the browser bench write a record to a CF_BENCH_OUT outside the repository', async () => {
		const out = join(tmpdir(), 'cf-bench-out-elsewhere');
		process.env.CF_BENCH_OUT = out;
		const project = await editorProject();
		const resolved = await resolveConfig({ root: ROOT, configFile: false, server: project.server }, 'serve');
		expect(resolved.server.fs.strict).toBe(true);
		// The check reads only `server.fs` (the environment fields of its parameter type are not used).
		const allowed = (path: string): boolean => isFileLoadingAllowed(resolved as Parameters<typeof isFileLoadingAllowed>[0], path);
		expect(allowed(join(out, 'editor-stress.json'))).toBe(true);
		expect(allowed(join(ROOT, 'tests/bench/out/editor-stress.json'))).toBe(true);
		// Only the repository and the output folder, not the whole disk.
		expect(allowed(join(tmpdir(), 'cf-bench-unrelated/secret.txt'))).toBe(false);
	});
});
