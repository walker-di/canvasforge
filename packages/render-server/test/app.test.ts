// createServer (CF-404): bearer auth, one job per process (429), the job lifecycle, streamed output, DELETE
// (cancel and delete), request validation, and cleanup; a fake renderer except for one real SVG render.
import { access, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RenderError, createServer, safeEqual, type JobInfo, type RenderBundleInput, type RenderResult, type RenderServer } from '../src/index.js';
import { list, outlinable2dBundle, tempDir } from './helpers.js';

const TOKEN = 'test-token-0123456789abcdef';
const auth = { authorization: `Bearer ${TOKEN}` };

/** A renderer the test releases by hand. */
function controlledRender() {
	const calls: RenderBundleInput[] = [];
	let release: ((result: 'ok' | Error) => void) | undefined;
	const render = async (input: RenderBundleInput): Promise<RenderResult> => {
		calls.push(input);
		input.onProgress?.({ stage: 'render', fraction: 0.5 });
		const outcome = await new Promise<'ok' | Error>((resolve, reject) => {
			release = resolve;
			input.signal?.addEventListener('abort', () => reject(new RenderError('aborted', 'aborted', { cause: input.signal?.reason })));
		});
		if (outcome instanceof Error) throw outcome;
		const path = join(input.workDir, 'out.mp4');
		await writeFile(path, 'VIDEO-BYTES');
		return { path, mime: 'video/mp4', bytes: 11, warnings: [{ source: 'hyperframes', code: 'pitch_preserved', message: 'x' }] };
	};
	return { calls, render, finish: (outcome: 'ok' | Error = 'ok') => release?.(outcome) };
}

function form(options: unknown, bundle: Uint8Array | string = new Uint8Array([80, 75, 5, 6])): FormData {
	const data = new FormData();
	if (typeof bundle === 'string') data.set('bundle', bundle);
	else data.set('bundle', new Blob([bundle]), 'job.cfz');
	data.set('options', typeof options === 'string' ? options : JSON.stringify(options));
	return data;
}

const servers: RenderServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
	await Promise.all(servers.splice(0).map((server) => server.close()));
	await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup(render?: (input: RenderBundleInput) => Promise<RenderResult>, extra: Partial<Parameters<typeof createServer>[0]> = {}) {
	const workDir = await tempDir();
	dirs.push(workDir);
	const server = createServer({ token: TOKEN, workDir, ...(render ? { render } : {}), ...extra });
	servers.push(server);
	const call = (path: string, init: RequestInit = {}) => server.fetch(new Request(`http://render.test${path}`, init));
	return { server, call, workDir };
}

async function waitFor(call: (path: string, init?: RequestInit) => Response | Promise<Response>, id: string, done: (info: JobInfo) => boolean): Promise<JobInfo> {
	for (let i = 0; i < 400; i++) {
		const info = (await (await call(`/render/${id}`, { headers: auth })).json()) as JobInfo;
		if (done(info)) return info;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error('job did not reach the state');
}

describe('createServer', () => {
	it('needs a token', () => {
		expect(() => createServer({ token: '' })).toThrow(TypeError);
		expect(safeEqual('abc', 'abc')).toBe(true);
		expect(safeEqual('abc', 'abd')).toBe(false);
		expect(safeEqual('abc', 'abcd')).toBe(false);
	});

	it('serves /health without auth and requires the bearer token everywhere else', async () => {
		const { call } = await setup(controlledRender().render);
		const health = await call('/health');
		expect(health.status).toBe(200);
		expect(await health.json()).toEqual({ ok: true, busy: false });
		const routes: [string, string][] = [
			['POST', '/render'],
			['GET', '/render/x'],
			['GET', '/render/x/output'],
			['DELETE', '/render/x']
		];
		for (const [method, path] of routes) {
			for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: TOKEN }, { authorization: `Basic ${TOKEN}` }]) {
				const response = await call(path, { method, headers, ...(method === 'POST' ? { body: form({ output: { kind: 'svg' } }) } : {}) });
				expect(response.status, `${method} ${path} ${JSON.stringify(headers)}`).toBe(401);
				expect(response.headers.get('www-authenticate')).toContain('Bearer');
			}
		}
		expect((await call('/render/x', { headers: auth })).status).toBe(404);
	});

	it('runs one job at a time: 202, progress, 429 for a second job, success, streamed output, then delete', async () => {
		const fake = controlledRender();
		const { call, workDir } = await setup(fake.render);
		const accepted = await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'video', format: 'mp4' }, variables: { name: 'A' } }) });
		expect(accepted.status).toBe(202);
		const { id } = (await accepted.json()) as { id: string };
		expect(id).toMatch(/^[0-9a-f-]{36}$/);
		const running = await waitFor(call, id, (info) => info.status === 'running' && info.progress.fraction === 0.5);
		expect(running.progress).toEqual({ stage: 'render', fraction: 0.5 });
		expect((await (await call('/health')).json()) as { busy: boolean }).toEqual({ ok: true, busy: true });
		const busy = await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'svg' } }) });
		expect(busy.status).toBe(429);
		expect(((await busy.json()) as { error: { code: string } }).error.code).toBe('busy');
		expect((await call(`/render/${id}/output`, { headers: auth })).status).toBe(409);
		expect(fake.calls).toHaveLength(1);
		expect(fake.calls[0]).toMatchObject({ output: { kind: 'video', format: 'mp4' }, variables: { name: 'A' }, workDir });
		expect(fake.calls[0]!.bundle).toEqual(new Uint8Array([80, 75, 5, 6]));
		fake.finish();
		const done = await waitFor(call, id, (info) => info.status === 'succeeded');
		expect(done).toMatchObject({ mime: 'video/mp4', bytes: 11, warnings: [{ code: 'pitch_preserved' }] });
		expect(typeof done.seconds).toBe('number');
		const output = await call(`/render/${id}/output`, { headers: auth });
		expect(output.status).toBe(200);
		expect(output.headers.get('content-type')).toBe('video/mp4');
		expect(output.headers.get('content-length')).toBe('11');
		expect(output.headers.get('content-disposition')).toContain(`canvasforge-${id}.mp4`);
		expect(await output.text()).toBe('VIDEO-BYTES');
		const deleted = await call(`/render/${id}`, { method: 'DELETE', headers: auth });
		expect(await deleted.json()).toEqual({ id, status: 'deleted' });
		await expect(access(join(workDir, 'out.mp4'))).rejects.toThrow();
		expect((await call(`/render/${id}`, { headers: auth })).status).toBe(404);
	});

	it('DELETE cancels a running job (the renderer sees the abort) and frees the process', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render);
		const { id } = (await (await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'svg' } }) })).json()) as { id: string };
		await waitFor(call, id, (info) => info.status === 'running');
		const cancelled = await call(`/render/${id}`, { method: 'DELETE', headers: auth });
		expect(cancelled.status).toBe(200);
		expect(((await cancelled.json()) as JobInfo).status).toBe('cancelled');
		expect(fake.calls[0]!.signal?.aborted).toBe(true);
		const next = await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'svg' } }) });
		expect(next.status).toBe(202);
		// The new job replaced the old one.
		expect((await call(`/render/${id}`, { headers: auth })).status).toBe(404);
	});

	it('reports a failed render with its typed error', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render);
		const { id } = (await (await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'svg' } }) })).json()) as { id: string };
		await waitFor(call, id, (info) => info.status === 'running');
		fake.finish(new RenderError('limit_exceeded', 'too long', { limit: 'maxDurationMs' }));
		const failed = await waitFor(call, id, (info) => info.status === 'failed');
		expect(failed.error).toEqual({ code: 'limit_exceeded', message: 'too long', limit: 'maxDurationMs' });
		expect((await call(`/render/${id}/output`, { headers: auth })).status).toBe(409);
	});

	it('validates the request: bundle file, options JSON, no client limits, size', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render, { limits: { maxBundleBytes: 2048 } });
		const post = (body: BodyInit, headers: Record<string, string> = auth) => call('/render', { method: 'POST', headers, body });
		const cases: [BodyInit, number, string][] = [
			[form({ output: { kind: 'svg' } }, 'not a file'), 400, 'invalid_options'],
			[form('{nope'), 400, 'invalid_options'],
			[form([1]), 400, 'invalid_options'],
			[form({ output: { kind: 'svg' }, limits: { maxFps: 120 } }), 400, 'invalid_options'],
			['plain text', 400, 'invalid_options'],
			[form({ output: { kind: 'svg' } }, new Uint8Array(4096)), 413, 'limit_exceeded']
		];
		for (const [body, status, code] of cases) {
			const response = await post(body);
			expect(response.status).toBe(status);
			expect(((await response.json()) as { error: { code: string } }).error.code).toBe(code);
		}
		expect(fake.calls).toHaveLength(0);
		// A failed request does not hold the slot.
		expect((await post(form({ output: { kind: 'svg' } }))).status).toBe(202);
		// The server's limits are what the renderer gets.
		expect(fake.calls[0]!.limits).toMatchObject({ maxBundleBytes: 2048, maxFps: 30 });
	});

	it('rejects malformed output options and variables with 400 before taking the slot or touching the previous job', async () => {
		const fake = controlledRender();
		const { call, workDir } = await setup(fake.render);
		const post = (options: unknown) => call('/render', { method: 'POST', headers: auth, body: form(options) });
		const first = await post({ output: { kind: 'video', format: 'mp4' } });
		const { id } = (await first.json()) as { id: string };
		fake.finish();
		await waitFor(call, id, (info) => info.status === 'succeeded');
		for (const options of [
			{ output: { kind: 'gif' } },
			{},
			{ output: { kind: 'video', format: 'mp4', fps: 29 } },
			{ output: { kind: 'image', format: 'png', scale: 0 } },
			{ output: { kind: 'svg' }, variables: { name: 1 } }
		]) {
			const response = await post(options);
			expect(response.status, JSON.stringify(options)).toBe(400);
			expect(((await response.json()) as { error: { code: string } }).error.code).toBe('invalid_options');
		}
		expect(fake.calls).toHaveLength(1);
		// The finished job and its output are still there.
		expect(((await (await call(`/render/${id}`, { headers: auth })).json()) as JobInfo).status).toBe('succeeded');
		await access(join(workDir, 'out.mp4'));
		expect((await (await call('/health')).json()) as { busy: boolean }).toEqual({ ok: true, busy: false });
	});

	it('close() aborts a running job', async () => {
		const fake = controlledRender();
		const { server, call } = await setup(fake.render);
		await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'svg' } }) });
		await new Promise((resolve) => setTimeout(resolve, 20));
		await server.close();
		expect(fake.calls[0]!.signal?.aborted).toBe(true);
	});

	it('renders a real bundle to SVG end to end with the default renderer', async () => {
		const { call, workDir } = await setup();
		const { bundle } = await outlinable2dBundle();
		const { id } = (await (await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'svg', sceneId: 's2' } }, bundle) })).json()) as { id: string };
		const done = await waitFor(call, id, (info) => info.status === 'succeeded' || info.status === 'failed');
		expect(done.status).toBe('succeeded');
		const svg = await (await call(`/render/${id}/output`, { headers: auth })).text();
		expect(svg.startsWith('<svg')).toBe(true);
		expect(done.bytes).toBe(Buffer.byteLength(svg));
		const rejected = await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'svg' } }, new Uint8Array([1, 2, 3])) });
		const failedId = ((await rejected.json()) as { id: string }).id;
		const failed = await waitFor(call, failedId, (info) => info.status === 'failed');
		expect(failed.error).toMatchObject({ code: 'bundle_rejected', bundleCode: 'bad_zip' });
		// The previous job's output went when the next job was accepted.
		expect((await list(workDir)).filter((name) => name.endsWith('.svg'))).toEqual([]);
	});
});
