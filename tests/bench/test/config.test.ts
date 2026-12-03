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

describe('bench-3d project (CF-308 frame budget)', () => {
	it('asks Chromium for hardware WebGL per platform, and SwiftShader only when told to', async () => {
		vi.resetModules();
		const { gpuLaunchArgs } = await import('../vitest.config.js');
		expect(gpuLaunchArgs('darwin', undefined)).toEqual(expect.arrayContaining(['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']));
		expect(gpuLaunchArgs('win32', undefined)).toContain('--use-angle=d3d11');
		expect(gpuLaunchArgs('linux', undefined).some((arg) => arg.startsWith('--use-angle='))).toBe(false);
		for (const platform of ['darwin', 'win32', 'linux'] as const) expect(gpuLaunchArgs(platform, undefined)).not.toContain('--use-angle=swiftshader');
		expect(gpuLaunchArgs('darwin', 'software')).toEqual(expect.arrayContaining(['--use-angle=swiftshader', '--enable-unsafe-swiftshader']));
		expect(gpuLaunchArgs('darwin', 'software')).not.toContain('--use-angle=metal');
	});
});
