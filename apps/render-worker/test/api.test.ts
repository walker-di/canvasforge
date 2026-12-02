import { signRenderRequest } from '@canvasforge/core';
import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, test } from 'vitest';
import type { Env } from '../src/env.js';
import { handle } from '../src/index.js';
import { MAX_INLINE_BUNDLE_BYTES } from '../src/options.js';
import { SECRET, call, containerOf, createJob, installFakes, jobStub, multipartBody, postJob, runUntilFinished, signed } from './helpers.js';

beforeEach(() => installFakes());

const nowS = (): number => Math.floor(Date.now() / 1000);
const fetchWorker = (request: Request): Promise<Response> => exports.default.fetch(request);

describe('signature (D13)', () => {
	test('a signed request passes; GET /health needs none', async () => {
		expect((await fetchWorker(new Request('https://render.test/health'))).status).toBe(200);
		expect((await call('GET', '/jobs/sig-ok')).status).toBe(404); // authenticated, no such job
	});

	test('missing, malformed, expired and future-dated signatures get 401 before the job is read', async () => {
		const unauthorized = { error: { code: 'unauthorized', message: 'a valid X-CF-Signature header is required' } };
		const plain = await fetchWorker(new Request('https://render.test/jobs/a'));
		expect(plain.status).toBe(401);
		expect(await plain.json()).toEqual(unauthorized);
		const malformed = await fetchWorker(new Request('https://render.test/jobs/a', { headers: { 'x-cf-signature': 'v1=abc' } }));
		expect(malformed.status).toBe(401);
		for (const skew of [-301, 301, -3600]) {
			const response = await fetchWorker(await signed('GET', '/jobs/a', { now: nowS() + skew }));
			expect(response.status, `skew ${skew}`).toBe(401);
		}
		for (const skew of [-250, 250]) {
			expect((await fetchWorker(await signed('GET', '/jobs/a', { now: nowS() + skew }))).status, `skew ${skew}`).toBe(404);
		}
	});

	test('a captured request replays inside the window (harmless: idempotent) and not after it', async () => {
		await createJob('sig-replay');
		const request = await signed('GET', '/jobs/sig-replay');
		const header = request.headers.get('x-cf-signature')!;
		for (let i = 0; i < 2; i++) expect((await fetchWorker(new Request(request.url, { headers: { 'x-cf-signature': header } }))).status).toBe(200);
		const old = await signed('GET', '/jobs/sig-replay', { now: nowS() - 400 });
		expect((await fetchWorker(old)).status).toBe(401);
	});

	test('tampering with the body, method, path, query or secret is refused', async () => {
		const body = JSON.stringify({ jobId: 'sig-tamper', inputKey: 'uploads/x.cfz', output: { kind: 'video', format: 'mp4' } });
		const good = await signed('POST', '/jobs', { body, headers: { 'content-type': 'application/json' } });
		const header = good.headers.get('x-cf-signature')!;
		const send = (method: string, path: string, sentBody?: string): Promise<Response> =>
			fetchWorker(new Request(`https://render.test${path}`, { method, headers: { 'content-type': 'application/json', 'x-cf-signature': header }, ...(sentBody !== undefined ? { body: sentBody } : {}) }));
		expect((await send('POST', '/jobs', body.replace('mp4', 'webm'))).status).toBe(401);
		expect((await send('POST', '/jobs?x=1', body)).status).toBe(401);
		expect((await send('DELETE', '/jobs/sig-tamper')).status).toBe(401);
		expect((await send('GET', '/jobs/sig-tamper')).status).toBe(401);
		const otherSecret = await signed('POST', '/jobs', { body, headers: { 'content-type': 'application/json' }, secret: 'not-the-secret' });
		expect((await fetchWorker(otherSecret)).status).toBe(401);
		// Nothing was created by any of them.
		expect(await jobStub('sig-tamper').status()).toBe(null);
		expect((await fetchWorker(good)).status).toBe(202);
	});

	test('a GET signature does not authorise DELETE of the same job', async () => {
		await createJob('sig-method');
		const get = await signed('GET', '/jobs/sig-method');
		const response = await fetchWorker(new Request(get.url, { method: 'DELETE', headers: { 'x-cf-signature': get.headers.get('x-cf-signature')! } }));
		expect(response.status).toBe(401);
		expect((await jobStub('sig-method').status())?.status).toBe('queued');
	});

	test('the previous secret is accepted while rotating; no secret at all is a 500, never an open door', async () => {
		const rotated: Env = { ...env, RENDER_SHARED_SECRET: 'new-secret', RENDER_SHARED_SECRET_PREVIOUS: SECRET };
		// handle() throws the ApiError the default export turns into a response: 404 means "signature accepted, no such job".
		await expect(handle(await signed('GET', '/jobs/rot'), rotated)).rejects.toMatchObject({ status: 404 });
		await expect(handle(await signed('GET', '/jobs/rot', { secret: 'new-secret' }), rotated)).rejects.toMatchObject({ status: 404 });
		await expect(handle(await signed('GET', '/jobs/rot', { secret: 'third' }), rotated)).rejects.toMatchObject({ status: 401 });
		const response = await exports.default.fetch(await signed('GET', '/jobs/rot', { secret: 'third' }));
		expect(response.status).toBe(401);
		const unset: Env = { ...env, RENDER_SHARED_SECRET: '' };
		await expect(handle(await signed('GET', '/jobs/rot'), unset)).rejects.toMatchObject({ status: 500, code: 'not_configured' });
	});

	test('a body larger than the route allows is refused with 413 (declared or streamed)', async () => {
		const big = 'x'.repeat(70 * 1024);
		const response = await call('POST', '/jobs', { body: big, headers: { 'content-type': 'application/json' } });
		expect(response.status).toBe(413);
		expect(((await response.json()) as { error: { code: string } }).error.code).toBe('limit_exceeded');
		const withBody = await call('DELETE', '/jobs/a', { body: 'x' });
		expect(withBody.status).toBe(413);
	});
});

describe('POST /jobs', () => {
	test('JSON form: 202 queued, idempotent on jobId, 409 for another request under the same id', async () => {
		const first = await createJob('idem-1');
		expect(first.status).toBe(202);
		const job = (await first.json()) as { jobId: string; status: string; outputKey: string; progress: unknown };
		expect(job).toMatchObject({ jobId: 'idem-1', status: 'queued', outputKey: 'outputs/idem-1.mp4', progress: { stage: 'queued', fraction: 0 } });
		const again = await createJob('idem-1');
		expect(again.status).toBe(200);
		expect(((await again.json()) as { status: string }).status).toBe('queued');
		// Key order does not matter.
		const reordered = await postJob({ output: { format: 'mp4', kind: 'video' }, inputKey: 'uploads/idem-1.cfz', jobId: 'idem-1' });
		expect(reordered.status).toBe(200);
		const other = await createJob('idem-1', { output: { kind: 'video', format: 'webm' } });
		expect(other.status).toBe(409);
		expect(await other.json()).toEqual({ error: { code: 'conflict', message: 'this jobId belongs to a different request' } });
		// Still the first request.
		expect((await jobStub('idem-1').status())?.outputKey).toBe('outputs/idem-1.mp4');
	});

	test('the same jobId after the job finished is still the same job', async () => {
		await createJob('idem-done');
		await runUntilFinished('idem-done');
		const again = await createJob('idem-done');
		expect(again.status).toBe(200);
		expect(((await again.json()) as { status: string }).status).toBe('done');
		expect((await containerOf('idem-done')).starts).toHaveLength(1);
	});

	test('validation mirrors the render-server (400 invalid_options)', async () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ jobId: 'v', inputKey: 'a.cfz', output: { kind: 'gif' } }, "output.kind must be 'video', 'image', 'svg' or 'pdf'"],
			[{ jobId: 'v', inputKey: 'a.cfz', output: { kind: 'video', format: 'mp4', fps: 29.97 } }, 'output.fps must be one of 24, 25, 30, 50, 60'],
			[{ jobId: 'v', inputKey: 'a.cfz', output: { kind: 'image', format: 'png', scale: 9 } }, 'output.scale must be a number in (0, 8]'],
			[{ jobId: 'v', inputKey: 'a.cfz', output: { kind: 'pdf' }, variables: { a: 1 } }, 'variables must be an object of strings'],
			[{ jobId: '../x', inputKey: 'a.cfz', output: { kind: 'pdf' } }, 'jobId must be 1-128 characters of A-Z, a-z, 0-9, "_" or "-", starting with a letter or digit'],
			[{ jobId: 'v', inputKey: '../secrets', output: { kind: 'pdf' } }, 'inputKey must be an R2 key of "/"-separated segments of A-Z, a-z, 0-9, ".", "_" or "-" (at most 512 characters)'],
			[{ jobId: 'v', inputKey: 'a.cfz', outputKey: 'a//b', output: { kind: 'pdf' } }, 'outputKey must be an R2 key of "/"-separated segments of A-Z, a-z, 0-9, ".", "_" or "-" (at most 512 characters)'],
			[{ jobId: 'v', inputKey: 'a.cfz', output: { kind: 'pdf' }, limits: {} }, 'unknown field "limits"'],
			// Key ownership: outputs only under outputs/<jobId>, host inputs never under the Worker's prefixes.
			[{ jobId: 'v', inputKey: 'a.cfz', outputKey: 'renders/latest.mp4', output: { kind: 'pdf' } }, 'outputKey must be under "outputs/<jobId>/" (each job owns its own output keys)'],
			[{ jobId: 'v', inputKey: 'a.cfz', outputKey: 'outputs/other/x.pdf', output: { kind: 'pdf' } }, 'outputKey must be under "outputs/<jobId>/" (each job owns its own output keys)'],
			[{ jobId: 'v', inputKey: 'a.cfz', outputKey: 'outputs/v-2/x.pdf', output: { kind: 'pdf' } }, 'outputKey must be under "outputs/<jobId>/" (each job owns its own output keys)'],
			[{ jobId: 'v', inputKey: 'a.cfz', outputKey: 'outputs/v.mp4', output: { kind: 'pdf' } }, 'outputKey must be under "outputs/<jobId>/" (each job owns its own output keys)'],
			[{ jobId: 'v', inputKey: 'uploads/x.cfz', outputKey: 'uploads/x.cfz', output: { kind: 'pdf' } }, 'outputKey must be under "outputs/<jobId>/" (each job owns its own output keys)'],
			[{ jobId: 'v', inputKey: 'inputs/c-0123456789abcdef.cfz', output: { kind: 'pdf' } }, 'inputKey must not be under "inputs/" or "outputs/" (the Worker writes and deletes there)'],
			[{ jobId: 'v', inputKey: 'outputs/c.mp4', output: { kind: 'pdf' } }, 'inputKey must not be under "inputs/" or "outputs/" (the Worker writes and deletes there)']
		];
		for (const [body, message] of cases) {
			const response = await postJob(body);
			expect(response.status, message).toBe(400);
			expect(await response.json()).toEqual({ error: { code: 'invalid_options', message } });
		}
		const notJson = await call('POST', '/jobs', { body: '{', headers: { 'content-type': 'application/json' } });
		expect(await notJson.json()).toEqual({ error: { code: 'invalid_options', message: 'the body is not valid JSON' } });
		const text = await call('POST', '/jobs', { body: 'x', headers: { 'content-type': 'text/plain' } });
		expect(text.status).toBe(415);
		expect(await jobStub('v').status()).toBe(null);
	});

	test('a custom outputKey under outputs/<jobId>/ (or the default spelled out) is the job\'s own', async () => {
		await createJob('own-key', { outputKey: 'outputs/own-key/final-cut.mp4' });
		await runUntilFinished('own-key');
		expect(await jobStub('own-key').status()).toMatchObject({ status: 'done', outputKey: 'outputs/own-key/final-cut.mp4' });
		expect(await env.RENDERS.head('outputs/own-key/final-cut.mp4')).not.toBe(null);
		expect((await createJob('own-default', { outputKey: 'outputs/own-default.mp4' })).status).toBe(202);
	});

	test('multipart form: the bundle is stored in R2, rendered, and deleted when the job ends', async () => {
		const bundle = new TextEncoder().encode('inline bundle bytes');
		const { body, contentType } = multipartBody({ jobId: 'multi-1', output: { kind: 'image', format: 'jpeg' }, variables: { title: 'Hi' } }, bundle);
		const response = await call('POST', '/jobs', { body, headers: { 'content-type': contentType } });
		expect(response.status).toBe(202);
		expect(((await response.json()) as { outputKey: string }).outputKey).toBe('outputs/multi-1.jpg');
		const listed = await env.RENDERS.list({ prefix: 'inputs/multi-1-' });
		expect(listed.objects).toHaveLength(1);
		// The same form again: no second upload, same job.
		const again = await call('POST', '/jobs', { body, headers: { 'content-type': contentType } });
		expect(again.status).toBe(200);
		expect((await env.RENDERS.list({ prefix: 'inputs/multi-1-' })).objects).toHaveLength(1);
		await runUntilFinished('multi-1');
		const container = await containerOf('multi-1');
		expect(container.received?.bundle).toEqual(bundle);
		expect(container.received?.options).toEqual({ output: { kind: 'image', format: 'jpeg' }, variables: { title: 'Hi' } });
		expect((await jobStub('multi-1').status())?.status).toBe('done');
		expect((await env.RENDERS.list({ prefix: 'inputs/multi-1-' })).objects).toHaveLength(0);
		// A different bundle under the same id: conflict, and its upload is not kept.
		const other = multipartBody({ jobId: 'multi-1', output: { kind: 'image', format: 'jpeg' }, variables: { title: 'Hi' } }, new TextEncoder().encode('other'));
		expect((await call('POST', '/jobs', { body: other.body, headers: { 'content-type': other.contentType } })).status).toBe(409);
		expect((await env.RENDERS.list({ prefix: 'inputs/multi-1-' })).objects).toHaveLength(0);
	});

	test('multipart form errors: inputKey, extra fields, missing parts, oversize bundle', async () => {
		const bundle = new Uint8Array([1, 2, 3]);
		const send = async (parts: { body: Uint8Array; contentType: string }): Promise<{ status: number; body: { error: { code: string; message: string } } }> => {
			const response = await call('POST', '/jobs', { body: parts.body, headers: { 'content-type': parts.contentType } });
			return { status: response.status, body: (await response.json()) as { error: { code: string; message: string } } };
		};
		expect((await send(multipartBody({ jobId: 'mp', inputKey: 'a.cfz', output: { kind: 'pdf' } }, bundle))).body.error.message).toBe(
			'inputKey is only allowed in the JSON form (the multipart form carries the bundle)'
		);
		expect((await send(multipartBody({ jobId: 'mp', output: { kind: 'pdf' } }, bundle, [['limits', '{}']]))).body.error.message).toBe('the form may only hold the fields "bundle" and "options"');
		expect((await send(multipartBody({ jobId: 'mp', output: { kind: 'pdf' } }, bundle, [['options', '{}']]))).body.error.message).toBe('the form needs exactly one "bundle" and one "options"');
		const huge = await send(multipartBody({ jobId: 'mp', output: { kind: 'pdf' } }, new Uint8Array(MAX_INLINE_BUNDLE_BYTES + 1)));
		expect(huge.status).toBe(413);
		expect(huge.body.error.code).toBe('limit_exceeded');
		expect((await send({ body: new TextEncoder().encode('no parts'), contentType: 'multipart/form-data; boundary=x' })).body.error.message).toBe(
			'the body must be multipart/form-data with "bundle" and "options"'
		);
		const optionsAsFile = multipartBody({ jobId: 'mp', output: { kind: 'pdf' } }, bundle);
		const text = new TextDecoder().decode(optionsAsFile.body).replace('name="options"', 'name="options"; filename="o.json"');
		expect((await send({ body: new TextEncoder().encode(text), contentType: optionsAsFile.contentType })).body.error.message).toBe('the "options" field must be a JSON string');
		const bundleAsText = new TextDecoder().decode(optionsAsFile.body).replace('name="bundle"; filename="b.cfz"', 'name="bundle"');
		expect((await send({ body: new TextEncoder().encode(bundleAsText), contentType: optionsAsFile.contentType })).body.error.message).toBe('the "bundle" field must be a file');
		expect(await jobStub('mp').status()).toBe(null);
	});

	test('the inline limit is a small share of the 128 MB isolate: 8 MiB is taken intact, one byte more is refused', async () => {
		expect(MAX_INLINE_BUNDLE_BYTES).toBe(8 * 1024 * 1024);
		const bundle = new Uint8Array(MAX_INLINE_BUNDLE_BYTES).map((_, i) => (i * 7 + (i >> 12)) % 256);
		const form = multipartBody({ jobId: 'mp-limit', output: { kind: 'pdf' } }, bundle);
		const response = await call('POST', '/jobs', { body: form.body, headers: { 'content-type': form.contentType } });
		expect(response.status).toBe(202);
		const stored = (await env.RENDERS.list({ prefix: 'inputs/mp-limit-' })).objects;
		expect(stored).toHaveLength(1);
		const object = (await env.RENDERS.get(stored[0]!.key))!;
		const sha = async (bytes: ArrayBuffer | Uint8Array): Promise<string> => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
		expect(await sha(await object.arrayBuffer())).toBe(await sha(bundle));
		const over = multipartBody({ jobId: 'mp-over', output: { kind: 'pdf' } }, new Uint8Array(8 * 1024 * 1024 + 1));
		expect((await call('POST', '/jobs', { body: over.body, headers: { 'content-type': over.contentType } })).status).toBe(413);
	});

	test('the inline bundle is written to R2 as a view of the request body, not as another copy', async () => {
		const bundle = new Uint8Array(256 * 1024).map((_, i) => i % 249);
		const form = multipartBody({ jobId: 'mp-view', output: { kind: 'pdf' } }, bundle);
		const puts: { byteLength: number; bufferBytes: number }[] = [];
		const recording: Env = {
			...env,
			RENDERS: Object.assign(Object.create(env.RENDERS) as R2Bucket, {
				put: (key: string, value: Uint8Array, options?: R2PutOptions) => {
					puts.push({ byteLength: value.byteLength, bufferBytes: (value.buffer as ArrayBuffer).byteLength });
					return env.RENDERS.put(key, value, options);
				},
				delete: (keys: string | string[]) => env.RENDERS.delete(keys)
			})
		};
		const response = await handle(await signed('POST', '/jobs', { body: form.body, headers: { 'content-type': form.contentType } }), recording);
		expect(response.status).toBe(202);
		// One buffer holds the whole form (options, framing and bundle); the bundle handed to R2 is a slice of it.
		expect(puts).toEqual([{ byteLength: bundle.length, bufferBytes: form.body.length }]);
	});

	test('a forged, fresh signature header makes the Worker read at most the multipart limit before it refuses', async () => {
		let pulled = 0;
		const total = 12 * 1024 * 1024;
		const chunk = new Uint8Array(64 * 1024);
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (pulled >= total) return controller.close();
				pulled += chunk.length;
				controller.enqueue(chunk.slice());
			}
		});
		const forged = `t=${nowS()},v1=${'a'.repeat(64)}`;
		const response = await fetchWorker(
			new Request('https://render.test/jobs', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x', 'x-cf-signature': forged }, body, duplex: 'half' } as RequestInit)
		);
		expect([401, 413]).toContain(response.status);
		await response.body?.cancel();
		// The cap (8 MiB + 128 KiB of options and framing) plus what the runtime buffers ahead; never the 12 MiB.
		expect(pulled).toBeLessThan(9 * 1024 * 1024);
	});
});

describe('routes', () => {
	test('unknown routes 404, wrong methods 405 with Allow, odd ids 404', async () => {
		expect((await call('GET', '/nope')).status).toBe(404);
		const wrong = await call('PUT', '/jobs/a');
		expect(wrong.status).toBe(405);
		expect(wrong.headers.get('allow')).toBe('GET, DELETE');
		expect((await call('GET', '/jobs')).status).toBe(405);
		expect((await call('POST', '/jobs/a/output')).status).toBe(405);
		expect((await call('GET', '/jobs/%E0%A4%A')).status).toBe(404);
		expect((await call('GET', '/jobs/a%2Fb')).status).toBe(404);
		expect((await call('GET', '/jobs/a/b/c')).status).toBe(404);
	});

	test('signatures cover the path as sent, query included', async () => {
		const signature = await signRenderRequest({ secret: SECRET, method: 'GET', path: '/jobs/q?x=1' });
		expect((await fetchWorker(new Request('https://render.test/jobs/q?x=1', { headers: { 'x-cf-signature': signature } }))).status).toBe(404);
		expect((await fetchWorker(new Request('https://render.test/jobs/q?x=2', { headers: { 'x-cf-signature': signature } }))).status).toBe(401);
	});
});
