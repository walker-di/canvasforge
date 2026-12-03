import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { streamToR2 } from '../src/streams.js';
import { containerOf, createJob, installFakes, jobStub, multipartBody, runUntilFinished, signed, tick } from './helpers.js';

beforeEach(() => {
	installFakes();
});

describe('render-worker regressions', () => {
	it('cancels fixed.readable and avoids hanging when bucket.put rejects before reading', async () => {
		let cancelled = false;
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array([1, 2, 3]));
			},
			cancel() {
				cancelled = true;
			}
		});
		const fakeBucket = {
			async put() {
				throw new Error('r2 down');
			},
			async delete() {}
		} as unknown as R2Bucket;

		await expect(streamToR2(fakeBucket, 'outputs/fail.bin', body, { size: 10, contentType: 'application/octet-stream' })).rejects.toThrow('r2 down');
		expect(cancelled).toBe(true);
	});

	it('deletes the uploaded inputs/ object when id.create throws or returns an inactive existing job', async () => {
		const { body, contentType } = multipartBody({ jobId: 'orphan-throw', output: { kind: 'video', format: 'mp4' } }, new Uint8Array([9, 8, 7]));
		const request = await signed('POST', '/jobs', { body, headers: { 'content-type': contentType } });

		const customEnv = {
			...env,
			RENDER_JOB: {
				...env.RENDER_JOB,
				idFromName: (name: string) => env.RENDER_JOB.idFromName(name),
				get: () => ({
					lookup: async () => null,
					create: async () => {
						throw new Error('do failed');
					}
				})
			} as unknown as typeof env.RENDER_JOB
		};

		const response1 = await worker.fetch(request, customEnv);
		expect(response1.status).toBe(500);
		const left = await env.RENDERS.list({ prefix: 'inputs/orphan-throw-' });
		expect(left.objects).toHaveLength(0);

		const { body: body2, contentType: ct2 } = multipartBody({ jobId: 'orphan-expired', output: { kind: 'video', format: 'mp4' } }, new Uint8Array([6, 5, 4]));
		const request2 = await signed('POST', '/jobs', { body: body2, headers: { 'content-type': ct2 } });
		const expiredEnv = {
			...env,
			RENDER_JOB: {
				...env.RENDER_JOB,
				idFromName: (name: string) => env.RENDER_JOB.idFromName(name),
				get: () => ({
					lookup: async () => null,
					create: async () => ({
						outcome: 'existing' as const,
						job: {
							jobId: 'orphan-expired',
							status: 'expired' as const,
							progress: { stage: 'done', fraction: 1 },
							outputKey: 'outputs/orphan-expired.mp4',
							createdAt: Date.now(),
							updatedAt: Date.now()
						}
					})
				})
			} as unknown as typeof env.RENDER_JOB
		};

		const response2 = await worker.fetch(request2, expiredEnv);
		expect(response2.status).toBe(200);
		const left2 = await env.RENDERS.list({ prefix: 'inputs/orphan-expired-' });
		expect(left2.objects).toHaveLength(0);
	});

	it('starts containers with WARM_BROWSER_MS=0 and treats poll 401 as container exit while logging 500', async () => {
		const res = await createJob('poll-401');
		expect(res.status).toBe(202);
		// Tick 1: queued -> starting (starts container).
		await tick('poll-401');
		const fake = await containerOf('poll-401');
		expect(fake.starts[0]!.env.WARM_BROWSER_MS).toBe('0');

		// Tick 2: /health + POST /render -> rendering.
		await tick('poll-401');
		expect((await jobStub('poll-401').status())?.status).toBe('rendering');

		// Next poll gets 401 (e.g. replaced container with a different token): should restart once.
		const origFetch = fake.fetch.bind(fake);
		let inject401 = true;
		fake.fetch = async (path: string, init?: RequestInit) => {
			if (inject401 && path.startsWith('/render/') && (!init?.method || init.method === 'GET')) {
				inject401 = false;
				return Response.json({ error: { code: 'unauthorized' } }, { status: 401 });
			}
			return origFetch(path, init);
		};

		await tick('poll-401');
		expect(fake.starts).toHaveLength(2);
		expect((await jobStub('poll-401').status())?.status).toBe('starting');

		await runUntilFinished('poll-401');
		expect((await jobStub('poll-401').status())?.status).toBe('done');

		// Non-404/401 HTTP status during poll is logged without restarting.
		await createJob('poll-500');
		await tick('poll-500');
		const fake500 = await containerOf('poll-500');
		await tick('poll-500');
		const origFetch500 = fake500.fetch.bind(fake500);
		let inject500 = true;
		fake500.fetch = async (path: string, init?: RequestInit) => {
			if (inject500 && path.startsWith('/render/') && (!init?.method || init.method === 'GET')) {
				inject500 = false;
				return new Response('server error', { status: 500 });
			}
			return origFetch500(path, init);
		};
		const logSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		try {
			await tick('poll-500');
			expect(logSpy).toHaveBeenCalledWith('canvasforge render job poll-500: container poll returned HTTP 500');
			expect(fake500.starts).toHaveLength(1);
			expect((await jobStub('poll-500').status())?.status).toBe('rendering');
		} finally {
			logSpy.mockRestore();
		}
	});
});
