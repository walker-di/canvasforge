/**
 * Temp-directory fixture repositories for the guard-script tests.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A fixture repo: its root and a cleanup function. */
export interface FixtureRepo {
	/** Absolute path of the fixture root. */
	readonly root: string;
	/** Remove the fixture directory. */
	readonly cleanup: () => Promise<void>;
}

/**
 * Create a temp directory and write `files` (repo-relative path → contents;
 * objects are written as tab-indented JSON).
 */
export async function makeRepo(files: Readonly<Record<string, string | object>>): Promise<FixtureRepo> {
	const root = await mkdtemp(join(tmpdir(), 'canvasforge-guard-'));
	for (const [path, contents] of Object.entries(files)) {
		const full = join(root, path);
		await mkdir(dirname(full), { recursive: true });
		await writeFile(full, typeof contents === 'string' ? contents : `${JSON.stringify(contents, null, '\t')}\n`);
	}
	return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

/** Path of the repository that contains these scripts. */
export const REPO_ROOT: string = join(import.meta.dir, '..', '..');
