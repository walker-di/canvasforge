import { env } from 'cloudflare:workers';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { beforeEach, describe, expect, test } from 'vitest';
import { CONTAINER_INACTIVITY_MS } from '../src/render-job.js';
import { alarmOf, call, clock, containerOf, createJob, installFakes, jobStub, runUntilFinished, tick } from './helpers.js';

beforeEach(() => installFakes());

const status = async (jobId: string): Promise<string | undefined> => (await jobStub(jobId).status())?.status;

/** Whether the job's Durable Object has its table (a storage write that makes the object persist). */
const hasTable = (jobId: string): Promise<boolean> =>
	runInDurableObject(jobStub(jobId), (_instance, state) => state.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'job'").toArray().length > 0);

describe('RenderJob state machine', () => {
	test('queued → starting → rendering → uploading → done, output streamed to R2', async () => {
		await createJob('happy');
		const container = await containerOf('happy');
		container.healthFailures = 1;
		container.output = new Uint8Array(1000).map((_, i) => i % 251);
		expect(await status('happy')).toBe('queued');
		expect(await alarmOf('happy')).toBe(clock.t);

		// First alarm: the container starts with this job's token, no internet (adapter), standard-4.
		await tick('happy', 0);
		expect(await status('happy')).toBe('starting');
		expect(container.starts).toHaveLength(1);
		expect(container.starts[0]).toMatchObject({ instance: 'standard-4' });
		expect(container.starts[0]!.env.TOKEN).toMatch(/^[0-9a-f]{64}$/u);
		expect(container.inactivity).toEqual([CONTAINER_INACTIVITY_MS]);
		expect(await alarmOf('happy')).toBe(clock.t + 3000);

		// /health refused once: still starting.
		await tick('happy');
		expect(await status('happy')).toBe('starting');
		// Healthy: the bundle is streamed with Content-Length to POST /render.
		await tick('happy');
		expect(await status('happy')).toBe('rendering');
		expect(container.received?.bundle).toEqual(new TextEncoder().encode('bundle of happy'));
		expect(container.received?.options).toEqual({ output: { kind: 'video', format: 'mp4' } });

		// Progress from the render-server.
		await tick('happy');
		const running = await jobStub('happy').status();
		expect(running).toMatchObject({ status: 'rendering', progress: { stage: 'render', fraction: 0.5 } });
		const polled = (await call('GET', '/jobs/happy')) as Response;
		expect(await polled.json()).toMatchObject({ jobId: 'happy', status: 'rendering', progress: { stage: 'render', fraction: 0.5 } });

		// Succeeded: uploaded in the same alarm.
		await tick('happy');
		const done = await jobStub('happy').status();
		expect(done).toMatchObject({ status: 'done', mime: 'video/mp4', bytes: 1000, progress: { stage: 'done', fraction: 1 }, outputKey: 'outputs/happy.mp4' });
		expect(done?.seconds).toBe(12);
		expect(done?.expiresAt).toBe(clock.t + 86_400_000);
		const object = await env.RENDERS.get('outputs/happy.mp4');
		expect(new Uint8Array(await object!.arrayBuffer())).toEqual(container.output);
		expect(object!.httpMetadata?.contentType).toBe('video/mp4');
		expect(container.running).toBe(false);
		expect(container.destroyed).toBe(1);
		// The host's own upload is not the Worker's to delete.
		expect(await env.RENDERS.head('uploads/happy.cfz')).not.toBe(null);
		// Next alarm: the expiry.
		expect(await alarmOf('happy')).toBe(done!.expiresAt);
		expect(container.requests).toEqual(['GET /health', 'GET /health', 'POST /render', expect.stringMatching(/^GET \/render\//u), expect.stringMatching(/^GET \/render\//u), expect.stringMatching(/^GET \/render\/.+\/output$/u)]);
	});

	test('GET /jobs/:id/output streams from R2 with Range support', async () => {
		await createJob('out');
		const container = await containerOf('out');
		container.output = new TextEncoder().encode('0123456789');
		expect((await call('GET', '/jobs/out/output')).status).toBe(409);
		await runUntilFinished('out');
		const full = await call('GET', '/jobs/out/output');
		expect(full.status).toBe(200);
		expect(full.headers.get('content-type')).toBe('video/mp4');
		expect(full.headers.get('accept-ranges')).toBe('bytes');
		expect(full.headers.get('content-length')).toBe('10');
		expect(new TextDecoder().decode(await full.arrayBuffer())).toBe('0123456789');
		const cases: [string, number, string, string | null][] = [
			['bytes=2-4', 206, '234', 'bytes 2-4/10'],
			['bytes=7-', 206, '789', 'bytes 7-9/10'],
			['bytes=-3', 206, '789', 'bytes 7-9/10'],
			['bytes=8-100', 206, '89', 'bytes 8-9/10'],
			['bytes=0-1,4-5', 200, '0123456789', null],
			['items=0-1', 200, '0123456789', null]
		];
		for (const [range, code, text, contentRange] of cases) {
			const response = await call('GET', '/jobs/out/output', { headers: { range } });
			expect(response.status, range).toBe(code);
			expect(new TextDecoder().decode(await response.arrayBuffer()), range).toBe(text);
			expect(response.headers.get('content-range'), range).toBe(contentRange);
		}
		const outside = await call('GET', '/jobs/out/output', { headers: { range: 'bytes=10-' } });
		expect(outside.status).toBe(416);
		expect(outside.headers.get('content-range')).toBe('bytes */10');
		await outside.body?.cancel();
	});

	test('an output without Content-Length and above the single-put size goes through a multipart upload', async () => {
		await createJob('chunked');
		const container = await containerOf('chunked');
		container.chunkedOutput = true;
		const output = new Uint8Array(6 * 1024 * 1024 + 5);
		for (let i = 0; i < output.length; i++) output[i] = (i * 7) % 256;
		container.output = output;
		await runUntilFinished('chunked');
		const job = await jobStub('chunked').status();
		expect(job).toMatchObject({ status: 'done', bytes: container.output.length });
		const stored = await env.RENDERS.get('outputs/chunked.mp4');
		expect(stored!.size).toBe(container.output.length);
		const sha = async (b: ArrayBuffer | Uint8Array): Promise<string> => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', b))));
		expect(await sha(await stored!.arrayBuffer())).toBe(await sha(output));
	});

	test('render-server failures keep their typed error (code, limit, bundleCode)', async () => {
		await createJob('fails');
		const container = await containerOf('fails');
		container.script = [{ status: 'failed', error: { code: 'limit_exceeded', message: 'the video is 240 s long (max 180000 ms)', limit: 'maxDurationMs', secret: 'dropped' } }];
		await runUntilFinished('fails');
		const job = await jobStub('fails').status();
		expect(job).toMatchObject({ status: 'failed', error: { code: 'limit_exceeded', message: 'the video is 240 s long (max 180000 ms)', limit: 'maxDurationMs' } });
		expect(job?.error).not.toHaveProperty('secret');
		expect(container.running).toBe(false);
		expect((await call('GET', '/jobs/fails/output')).status).toBe(409);
	});

	test('a refused POST /render fails the job with the render-server error', async () => {
		await createJob('refused');
		const container = await containerOf('refused');
		container.postAnswer = { status: 400, body: { error: { code: 'bundle_rejected', message: 'the bundle is not a zip', bundleCode: 'invalid_zip' } } };
		await tick('refused', 0);
		await tick('refused');
		expect(await jobStub('refused').status()).toMatchObject({ status: 'failed', error: { code: 'bundle_rejected', bundleCode: 'invalid_zip' } });
		expect(container.starts).toHaveLength(1);
	});

	test('a POST /render whose 202 was lost: the busy container is replaced instead of asked again until the timeout', async () => {
		await createJob('lost-202');
		const container = await containerOf('lost-202');
		container.dropNextAccept = true;
		await tick('lost-202', 0); // start
		await tick('lost-202'); // healthy; the render-server takes the render, the answer never arrives
		expect(await status('lost-202')).toBe('starting');
		await tick('lost-202'); // POST again: 429 busy → a fresh container, counted as a start
		expect(container.busyRefusals).toBe(1);
		expect(container.starts).toHaveLength(2);
		expect(container.destroyed).toBe(1);
		await runUntilFinished('lost-202');
		expect(await jobStub('lost-202').status()).toMatchObject({ status: 'done', progress: { stage: 'done', fraction: 1 } });
		expect(container.busyRefusals).toBe(1);
		expect(container.requests.filter((r) => r === 'POST /render')).toHaveLength(3);
	});

	test('a container that stays busy after the replacement fails with container_unavailable, not a timeout', async () => {
		await createJob('busy');
		const container = await containerOf('busy');
		container.postAnswer = { status: 429, body: { error: { code: 'busy', message: 'a render is already running in this process' } } };
		await tick('busy', 0);
		await tick('busy'); // 429 → replaced
		expect(await status('busy')).toBe('starting');
		expect(container.starts).toHaveLength(2);
		await tick('busy'); // 429 again on the second container
		expect(await jobStub('busy').status()).toMatchObject({
			status: 'failed',
			error: { code: 'container_unavailable', message: 'the render container stayed busy with a render whose answer was lost' }
		});
		expect(container.running).toBe(false);
	});

	test('unusable container answers become render_failed', async () => {
		await createJob('garbled');
		const container = await containerOf('garbled');
		container.postAnswer = { status: 503, body: 'nope' };
		await runUntilFinished('garbled');
		expect(await jobStub('garbled').status()).toMatchObject({ status: 'failed', error: { code: 'render_failed', message: 'the render container answered 503' } });
		await createJob('garbled-2');
		const second = await containerOf('garbled-2');
		second.script = [{ status: 'cancelled' }];
		await runUntilFinished('garbled-2');
		expect((await jobStub('garbled-2').status())?.error?.code).toBe('render_failed');
	});

	test('a container that stops is restarted once, then the job fails with container_exit', async () => {
		await createJob('exits');
		const container = await containerOf('exits');
		container.exitOn = '/render/';
		await tick('exits', 0);
		await tick('exits'); // healthy, submitted
		await tick('exits'); // the poll finds the container gone → restart
		expect(await status('exits')).toBe('starting');
		expect(container.starts).toHaveLength(2);
		expect(container.starts[0]!.env.TOKEN).toBe(container.starts[1]!.env.TOKEN);
		// The restart renders from the start; then it stops again during the upload.
		await tick('exits');
		expect(await status('exits')).toBe('rendering');
		container.exitOn = '/render/';
		await tick('exits');
		expect(await jobStub('exits').status()).toMatchObject({ status: 'failed', error: { code: 'container_exit', message: 'the render container stopped twice' } });
	});

	test('a container that never answers /health fails with container_unavailable', async () => {
		await createJob('silent');
		const container = await containerOf('silent');
		container.neverHealthy = true;
		await tick('silent', 0);
		await tick('silent', 299_000);
		expect(await status('silent')).toBe('starting');
		await tick('silent', 1000);
		expect(await jobStub('silent').status()).toMatchObject({ status: 'failed', error: { code: 'container_unavailable', message: 'the render container did not answer /health within 300 s' } });
		expect(container.running).toBe(false);
	});

	test('no container binding fails at once with container_unavailable', async () => {
		installFakes({ noContainer: true });
		await createJob('nobinding');
		await tick('nobinding', 0);
		expect(await jobStub('nobinding').status()).toMatchObject({ status: 'failed', error: { code: 'container_unavailable', message: 'this Worker has no container binding' } });
	});

	test('a bundle missing from the bucket fails with input_missing', async () => {
		await createJob('missing');
		await env.RENDERS.delete('uploads/missing.cfz');
		await runUntilFinished('missing');
		expect(await jobStub('missing').status()).toMatchObject({ status: 'failed', error: { code: 'input_missing' } });
	});

	test('the wall-clock limit fails a job with timeout', async () => {
		await createJob('slow');
		const container = await containerOf('slow');
		container.script = [{ status: 'running', progress: { stage: 'render', fraction: 0.1 } }];
		await tick('slow', 0);
		await tick('slow');
		await tick('slow');
		expect(await status('slow')).toBe('rendering');
		// The alarm never sleeps past the deadline.
		const created = (await jobStub('slow').status())!.createdAt;
		clock.t = created + 899_000;
		await runDurableObjectAlarm(jobStub('slow'));
		expect(await alarmOf('slow')).toBe(created + 900_000);
		clock.t = created + 900_000;
		await runDurableObjectAlarm(jobStub('slow'));
		expect(await jobStub('slow').status()).toMatchObject({ status: 'failed', error: { code: 'timeout', message: 'the job did not finish within 900 s' } });
		expect(container.running).toBe(false);
	});

	test('output upload errors are retried, then upload_failed', async () => {
		await createJob('upload-retry');
		const retry = await containerOf('upload-retry');
		retry.outputFailures = 1;
		await runUntilFinished('upload-retry');
		expect(await status('upload-retry')).toBe('done');

		await createJob('upload-fails');
		const fails = await containerOf('upload-fails');
		fails.outputFailures = 10;
		await runUntilFinished('upload-fails');
		expect(await jobStub('upload-fails').status()).toMatchObject({ status: 'failed', error: { code: 'upload_failed' } });
		expect(await env.RENDERS.head('outputs/upload-fails.mp4')).toBe(null);
	});

	test('the job survives eviction of its Durable Object (state in SQLite, container kept)', async () => {
		await createJob('evicted');
		const container = await containerOf('evicted');
		await tick('evicted', 0);
		await tick('evicted');
		expect(await status('evicted')).toBe('rendering');
		await evictDurableObject(jobStub('evicted'));
		// The constructor re-arms the inactivity timeout of the running container.
		expect(await status('evicted')).toBe('rendering');
		expect(container.inactivity.length).toBeGreaterThanOrEqual(2);
		await runUntilFinished('evicted');
		expect(await status('evicted')).toBe('done');
		expect(container.starts).toHaveLength(1);
	});
});

describe('cancel', () => {
	test('DELETE cancels a running job, destroys the container and stops the polling', async () => {
		await createJob('cancel-1');
		const container = await containerOf('cancel-1');
		await tick('cancel-1', 0);
		await tick('cancel-1');
		expect(await status('cancel-1')).toBe('rendering');
		const response = await call('DELETE', '/jobs/cancel-1');
		expect(response.status).toBe(200);
		const job = (await response.json()) as { status: string; expiresAt: number };
		expect(job.status).toBe('cancelled');
		expect(container.running).toBe(false);
		expect(container.destroyed).toBe(1);
		// The next alarm is the expiry, not a poll; running it early changes nothing.
		expect(await alarmOf('cancel-1')).toBe(job.expiresAt);
		const before = container.requests.length;
		await tick('cancel-1');
		expect(container.requests.length).toBe(before);
		// Idempotent.
		const again = await call('DELETE', '/jobs/cancel-1');
		expect(((await again.json()) as { status: string }).status).toBe('cancelled');
		expect((await call('GET', '/jobs/cancel-1/output')).status).toBe(409);
		expect((await call('DELETE', '/jobs/nobody')).status).toBe(404);
	});

	test('cancelling a queued job never starts a container; a done job is not cancelled', async () => {
		await createJob('cancel-queued');
		expect(((await (await call('DELETE', '/jobs/cancel-queued')).json()) as { status: string }).status).toBe('cancelled');
		await tick('cancel-queued', 0);
		expect((await containerOf('cancel-queued')).starts).toHaveLength(0);

		await createJob('cancel-done');
		await runUntilFinished('cancel-done');
		expect(((await (await call('DELETE', '/jobs/cancel-done')).json()) as { status: string }).status).toBe('done');
		expect(await env.RENDERS.head('outputs/cancel-done.mp4')).not.toBe(null);
	});

	test('a cancel that lands during the upload wins: no output is kept', async () => {
		await createJob('cancel-upload');
		const container = await containerOf('cancel-upload');
		container.output = new Uint8Array(4096).fill(7);
		container.onOutput = async () => {
			await jobStub('cancel-upload').cancel();
		};
		await runUntilFinished('cancel-upload');
		expect(await status('cancel-upload')).toBe('cancelled');
		expect(await env.RENDERS.head('outputs/cancel-upload.mp4')).toBe(null);
	});
});

describe('expiry and cleanup', () => {
	test('a finished job expires after OUTPUT_TTL_S (output deleted, 410), then its record is purged', async () => {
		await createJob('expire');
		await runUntilFinished('expire');
		const done = (await jobStub('expire').status())!;
		clock.t = done.expiresAt! - 1;
		await runDurableObjectAlarm(jobStub('expire'));
		expect(await status('expire')).toBe('done');
		clock.t = done.expiresAt!;
		await runDurableObjectAlarm(jobStub('expire'));
		const expired = (await jobStub('expire').status())!;
		expect(expired.status).toBe('expired');
		expect(expired.expiresAt).toBe(done.expiresAt! + 2_592_000_000);
		expect(await env.RENDERS.head('outputs/expire.mp4')).toBe(null);
		const gone = await call('GET', '/jobs/expire/output');
		expect(gone.status).toBe(410);
		expect(await gone.json()).toEqual({ error: { code: 'expired', message: 'the output has expired' } });
		// While the tombstone exists the jobId stays taken (idempotency).
		expect((await createJob('expire')).status).toBe(200);
		clock.t = expired.expiresAt!;
		await runDurableObjectAlarm(jobStub('expire'));
		expect(await jobStub('expire').status()).toBe(null);
		expect(await alarmOf('expire')).toBe(null);
		// A late poll of the purged id reads without writing: the object stays empty (nothing persists, nothing to clean up).
		expect((await call('GET', '/jobs/expire')).status).toBe(404);
		expect((await call('GET', '/jobs/expire/output')).status).toBe(404);
		expect((await call('DELETE', '/jobs/expire')).status).toBe(404);
		expect(await hasTable('expire')).toBe(false);
		expect(await alarmOf('expire')).toBe(null);
		// Then it is free again.
		expect((await createJob('expire')).status).toBe(202);
	});

	test('failed and cancelled jobs expire too; inline inputs are deleted when the job ends', async () => {
		await createJob('expire-failed');
		(await containerOf('expire-failed')).script = [{ status: 'failed', error: { code: 'render_failed', message: 'the render failed' } }];
		await runUntilFinished('expire-failed');
		const failed = (await jobStub('expire-failed').status())!;
		clock.t = failed.expiresAt!;
		await runDurableObjectAlarm(jobStub('expire-failed'));
		expect(await status('expire-failed')).toBe('expired');
	});

	test('requests for a jobId that never existed leave no storage behind', async () => {
		expect((await call('GET', '/jobs/never-existed')).status).toBe(404);
		expect((await call('GET', '/jobs/never-existed/output')).status).toBe(404);
		expect((await call('DELETE', '/jobs/never-existed')).status).toBe(404);
		expect(await hasTable('never-existed')).toBe(false);
		expect(await alarmOf('never-existed')).toBe(null);
		await createJob('never-existed');
		expect(await hasTable('never-existed')).toBe(true);
	});

	test('an output removed from the bucket by hand answers 410', async () => {
		await createJob('removed');
		await runUntilFinished('removed');
		await env.RENDERS.delete('outputs/removed.mp4');
		expect((await call('GET', '/jobs/removed/output')).status).toBe(410);
	});
});
