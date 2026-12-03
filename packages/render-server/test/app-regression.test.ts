import type * as FsPromises from 'node:fs/promises';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from './helpers.js';

const rmGate = vi.hoisted(() => ({
	active: false,
	targetSuffix: '',
	onEnter: null as (() => void) | null,
	wait: null as Promise<void> | null
}));

vi.mock('node:fs/promises', async (importOriginal) => {
	const actual = await importOriginal<typeof FsPromises>();
	return {
		...actual,
		async rm(path: Parameters<typeof actual.rm>[0], options?: Parameters<typeof actual.rm>[1]) {
			const text = String(path);
			if (rmGate.active && text.endsWith(rmGate.targetSuffix)) {
				rmGate.active = false;
				rmGate.onEnter?.();
				if (rmGate.wait) await rmGate.wait;
			}
			return actual.rm(path, options);
		}
	};
});

const { createServer } = await import('../src/app.js');

const dirs: string[] = [];
const TOKEN = 'test-token';
const auth = { authorization: `Bearer ${TOKEN}` };

function makeForm(options: unknown, bytes = new Uint8Array([1, 2, 3])): FormData {
	const form = new FormData();
	form.set('options', JSON.stringify(options));
	form.set('bundle', new File([bytes], 'bundle.cfz', { type: 'application/zip' }));
	return form;
}

async function waitForDone(fetchFn: (request: Request) => Promise<Response>, id: string): Promise<Record<string, unknown>> {
	for (let i = 0; i < 50; i++) {
		const response = await fetchFn(new Request(`http://render.test/render/${id}`, { headers: auth }));
		const info = (await response.json()) as Record<string, unknown>;
		if (info.status !== 'queued' && info.status !== 'running') return info;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error(`timed out waiting for job ${id}`);
}

afterEach(() => {
	rmGate.active = false;
	rmGate.targetSuffix = '';
	rmGate.onEnter = null;
	rmGate.wait = null;
});

afterAll(async () => {
	const { rm } = await import('node:fs/promises');
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('render-server app regressions', () => {
	it('clears current before awaiting discard so DELETE cannot wipe out a new job', async () => {
		const workDir = await tempDir();
		dirs.push(workDir);

		let calls = 0;
		let releaseSecond!: () => void;
		const secondGate = new Promise<void>((resolve) => {
			releaseSecond = resolve;
		});

		const server = createServer({
			token: TOKEN,
			workDir,
			renderDefaults: { engine: { renderFrame: async () => [], renderVideo: async () => [] } },
			render: async ({ workDir: dir }) => {
				calls++;
				const outDir = dir ?? workDir;
				await mkdir(outDir, { recursive: true });
				const outFile = join(outDir, `out-${calls}.png`);
				await writeFile(outFile, 'png');
				if (calls === 2) await secondGate;
				return { path: outFile, mime: 'image/png', bytes: 3, warnings: [] };
			}
		});

		const post1 = await server.fetch(
			new Request('http://render.test/render', {
				method: 'POST',
				headers: auth,
				body: makeForm({ output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 0 } })
			})
		);
		expect(post1.status).toBe(202);
		const { id: id1 } = (await post1.json()) as { id: string };
		await waitForDone(server.fetch, id1);

		let enteredDiscard!: () => void;
		let releaseDiscard!: () => void;
		const entered = new Promise<void>((resolve) => {
			enteredDiscard = resolve;
		});
		rmGate.active = true;
		rmGate.targetSuffix = 'out-1.png';
		rmGate.onEnter = enteredDiscard;
		rmGate.wait = new Promise<void>((resolve) => {
			releaseDiscard = resolve;
		});

		const deletePromise = server.fetch(new Request(`http://render.test/render/${id1}`, { method: 'DELETE', headers: auth }));
		await entered;

		const post2 = await server.fetch(
			new Request('http://render.test/render', {
				method: 'POST',
				headers: auth,
				body: makeForm({ output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 0 } })
			})
		);
		expect(post2.status).toBe(202);
		const { id: id2 } = (await post2.json()) as { id: string };

		releaseDiscard();
		const delRes = await deletePromise;
		expect(delRes.status).toBe(200);

		const health = (await (await server.fetch(new Request('http://render.test/health'))).json()) as { busy: boolean };
		expect(health.busy).toBe(true);
		const status2 = await server.fetch(new Request(`http://render.test/render/${id2}`, { headers: auth }));
		expect(status2.status).toBe(200);

		releaseSecond();
		await server.close();
	});

	it('rejects POST /render with 503 shutting_down while closing', async () => {
		const workDir = await tempDir();
		dirs.push(workDir);

		let markStarted!: () => void;
		let finishRender!: () => void;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const gate = new Promise<void>((resolve) => {
			finishRender = resolve;
		});

		const server = createServer({
			token: TOKEN,
			workDir,
			renderDefaults: { engine: { renderFrame: async () => [], renderVideo: async () => [] } },
			render: async ({ workDir: dir }) => {
				markStarted();
				await gate;
				const outFile = join(dir ?? workDir, 'out.png');
				await mkdir(dir ?? workDir, { recursive: true });
				await writeFile(outFile, 'png');
				return { path: outFile, mime: 'image/png', bytes: 3, warnings: [] };
			}
		});

		const post1 = await server.fetch(
			new Request('http://render.test/render', {
				method: 'POST',
				headers: auth,
				body: makeForm({ output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 0 } })
			})
		);
		expect(post1.status).toBe(202);
		await started;

		const closing = server.close();
		const post2 = await server.fetch(
			new Request('http://render.test/render', {
				method: 'POST',
				headers: auth,
				body: makeForm({ output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 0 } })
			})
		);
		expect(post2.status).toBe(503);
		expect(await post2.json()).toEqual({ error: { code: 'shutting_down', message: 'the server is shutting down' } });

		finishRender();
		await closing;
	});

	it('returns 404 not_found from GET /render/:id/output when output file is missing on disk', async () => {
		const workDir = await tempDir();
		dirs.push(workDir);

		let outFile = '';
		const server = createServer({
			token: TOKEN,
			workDir,
			renderDefaults: { engine: { renderFrame: async () => [], renderVideo: async () => [] } },
			render: async ({ workDir: dir }) => {
				const outDir = dir ?? workDir;
				await mkdir(outDir, { recursive: true });
				outFile = join(outDir, 'missing.png');
				await writeFile(outFile, 'png');
				return { path: outFile, mime: 'image/png', bytes: 3, warnings: [] };
			}
		});

		const post = await server.fetch(
			new Request('http://render.test/render', {
				method: 'POST',
				headers: auth,
				body: makeForm({ output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 0 } })
			})
		);
		const { id } = (await post.json()) as { id: string };
		await waitForDone(server.fetch, id);

		const { unlink } = await import('node:fs/promises');
		await unlink(outFile);

		const outputRes = await server.fetch(new Request(`http://render.test/render/${id}/output`, { headers: auth }));
		expect(outputRes.status).toBe(404);
		expect(await outputRes.json()).toEqual({ error: { code: 'not_found', message: 'no such job' } });

		await server.close();
	});
});
