// createServer (CF-404): bearer auth, one job per process (429), the job lifecycle, streamed output, DELETE
// (cancel and delete), request validation, and cleanup; a fake renderer except for one real SVG render.
import { access, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RenderError, createServer, safeEqual, type JobInfo, type RenderBundleInput, type RenderResult, type RenderServer } from '../src/index.js';
import { buildZip } from '../../core/test/zip-builder.js';
import { fakeEngine, list, outlinable2dBundle, tempDir } from './helpers.js';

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
	const logs: string[] = [];
	const server = createServer({ token: TOKEN, workDir, ...(render ? { render } : {}), log: (message) => logs.push(message), ...extra });
	servers.push(server);
	const call = (path: string, init: RequestInit = {}) => server.fetch(new Request(`http://render.test${path}`, init));
	return { server, call, workDir, logs };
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

describe('createServer request hardening (CF-405)', () => {
	const svg = { output: { kind: 'svg' } };

	it('stops a chunked body over the limit while streaming, before the renderer runs', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render, { limits: { maxBundleBytes: 1024 } });
		let pulled = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				// 64 MiB in total if read to the end; the limit is ~1 MiB of form overhead plus 1 KiB.
				if (pulled >= 1024) return controller.close();
				pulled += 1;
				controller.enqueue(new Uint8Array(64 * 1024));
			}
		});
		const response = await call('/render', { method: 'POST', headers: { ...auth, 'content-type': 'multipart/form-data; boundary=x' }, body, duplex: 'half' } as RequestInit);
		expect(response.status).toBe(413);
		expect(((await response.json()) as { error: { code: string } }).error.code).toBe('limit_exceeded');
		expect(pulled).toBeLessThan(1024);
		expect(fake.calls).toHaveLength(0);
	});

	it('refuses a second upload with 429 before reading its body while a chunked upload is still being read', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render);
		let finishFirst: () => void = () => undefined;
		let firstPulls = 0;
		const first = new ReadableStream<Uint8Array>({
			async pull(controller) {
				firstPulls += 1;
				if (firstPulls === 1) return controller.enqueue(new Uint8Array(1024));
				await new Promise<void>((resolve) => (finishFirst = resolve));
				controller.close();
			}
		});
		const headers = { ...auth, 'content-type': 'multipart/form-data; boundary=x' };
		const firstResponse = call('/render', { method: 'POST', headers, body: first, duplex: 'half' } as RequestInit);
		for (let i = 0; i < 200 && firstPulls < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
		expect(firstPulls).toBe(2);
		let secondPulls = 0;
		const second = new ReadableStream<Uint8Array>({
			pull(controller) {
				secondPulls += 1;
				if (secondPulls > 64) return controller.close();
				controller.enqueue(new Uint8Array(64 * 1024));
			}
		});
		const refused = await call('/render', { method: 'POST', headers, body: second, duplex: 'half' } as RequestInit);
		expect(refused.status).toBe(429);
		expect(secondPulls).toBeLessThanOrEqual(1);
		expect(((await (await call('/health')).json()) as { busy: boolean }).busy).toBe(true);
		finishFirst();
		expect((await firstResponse).status).toBe(400);
		// The slot is free again once the first upload was refused.
		expect(((await (await call('/health')).json()) as { busy: boolean }).busy).toBe(false);
		expect((await call('/render', { method: 'POST', headers: auth, body: form(svg) })).status).toBe(202);
		expect(fake.calls).toHaveLength(1);
	});

	it('refuses a declared Content-Length over the limit without reading the body', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render, { limits: { maxBundleBytes: 1024 } });
		const response = await call('/render', { method: 'POST', headers: { ...auth, 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(64 * 1024 * 1024) }, body: 'x' });
		expect(response.status).toBe(413);
		expect(fake.calls).toHaveLength(0);
	});

	it('limits the options field, refuses unknown form fields, and frees the slot afterwards', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render);
		const post = (body: FormData) => call('/render', { method: 'POST', headers: auth, body });
		const big = await post(form({ output: { kind: 'svg' }, variables: { name: 'x'.repeat(70 * 1024) } }));
		expect(big.status).toBe(413);
		expect(((await big.json()) as { error: { code: string } }).error.code).toBe('limit_exceeded');
		const extra = form(svg);
		extra.set('limits', '{"maxFps":240}');
		const refused = await post(extra);
		expect(refused.status).toBe(400);
		expect(((await refused.json()) as { error: { message: string } }).error.message).toContain('only hold the fields');
		expect(fake.calls).toHaveLength(0);
		expect((await post(form(svg))).status).toBe(202);
	});

	it('answers malformed or unknown job ids with 404 and never echoes them', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render);
		const ids = ['..%2f..%2fetc%2fpasswd', '<script>alert(1)</script>', 'x'.repeat(5000), '00000000-0000-4000-8000-000000000000', 'ABCDEF00-0000-4000-8000-000000000000'];
		for (const id of ids) {
			for (const [method, suffix] of [['GET', ''], ['GET', '/output'], ['DELETE', '']] as const) {
				const response = await call(`/render/${encodeURIComponent(id)}${suffix}`, { method, headers: auth });
				expect(response.status, id).toBe(404);
				const text = await response.text();
				expect(text).toBe(JSON.stringify({ error: { code: 'not_found', message: 'no such job' } }));
			}
		}
	});

	it('reports an untyped render failure without its message, stack or paths', async () => {
		const fake = controlledRender();
		const { call } = await setup(fake.render);
		const { id } = (await (await call('/render', { method: 'POST', headers: auth, body: form(svg) })).json()) as { id: string };
		await waitFor(call, id, (info) => info.status === 'running');
		fake.finish(new Error('EACCES: permission denied, open /srv/secret/internal.key'));
		const failed = await waitFor(call, id, (info) => info.status === 'failed');
		expect(failed.error).toEqual({ code: 'render_failed', message: 'the render failed' });
		expect(JSON.stringify(failed)).not.toContain('secret');
	});

	it('logs the cause of a failed render on the server, never in the job', async () => {
		const fake = controlledRender();
		const { call, logs } = await setup(fake.render);
		const { id } = (await (await call('/render', { method: 'POST', headers: auth, body: form(svg) })).json()) as { id: string };
		await waitFor(call, id, (info) => info.status === 'running');
		fake.finish(new RenderError('render_failed', 'the render failed', { cause: new Error('Failed to launch chrome at /opt/internal/chrome') }));
		const failed = await waitFor(call, id, (info) => info.status === 'failed');
		expect(failed.error).toEqual({ code: 'render_failed', message: 'the render failed' });
		expect(logs).toEqual([`canvasforge render ${id} failed (render_failed): the render failed <- Failed to launch chrome at /opt/internal/chrome`]);
	});

	it('answers an unexpected error in a route with a bare 500 and logs it', async () => {
		const leaky = async (input: RenderBundleInput): Promise<RenderResult> => {
			const path = join(input.workDir, 'out.svg');
			await writeFile(path, '<svg/>');
			const warning = { source: 'svg' as const, code: 'x', message: 'x' };
			// Serialising the job throws an error that names a server path.
			Object.defineProperty(warning, 'message', {
				enumerable: true,
				get() {
					throw new Error('ENOENT: /srv/secret/state.json');
				}
			});
			return { path, mime: 'image/svg+xml', bytes: 6, warnings: [warning] };
		};
		const { call, logs } = await setup(leaky);
		const { id } = (await (await call('/render', { method: 'POST', headers: auth, body: form(svg) })).json()) as { id: string };
		let response: Response | undefined;
		for (let i = 0; i < 200; i++) {
			response = await call(`/render/${id}`, { headers: auth });
			if (response.status === 500) break;
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		expect(response!.status).toBe(500);
		expect(await response!.text()).toBe(JSON.stringify({ error: { code: 'internal', message: 'internal error' } }));
		expect(logs.some((line) => line.includes('/srv/secret/state.json'))).toBe(true);
		// The slot is not held by the failed request.
		expect(((await (await call('/health')).json()) as { busy: boolean }).busy).toBe(false);
	});

	it('rejects a malicious bundle sent over HTTP with the real renderer before the engine runs', async () => {
		const engine = fakeEngine();
		const { call } = await setup(undefined, { renderDefaults: { engine } });
		// A deflate bomb: 4 MiB of zeros that compress to a few KiB (over the 100x ratio once past 1 MiB).
		const bomb = buildZip([{ name: 'document.json', data: new Uint8Array(4 * 1024 * 1024), method: 8 }]);
		const response = await call('/render', { method: 'POST', headers: auth, body: form({ output: { kind: 'video', format: 'mp4' } }, bomb) });
		expect(response.status).toBe(202);
		const { id } = (await response.json()) as { id: string };
		const failed = await waitFor(call, id, (info) => info.status === 'failed');
		expect(failed.error?.code).toBe('limit_exceeded');
		expect(engine.videos).toHaveLength(0);
		expect(engine.frames).toHaveLength(0);
	});
});
