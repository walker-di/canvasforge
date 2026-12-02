/**
 * Test helpers: a fake render-server container, a fake clock, signed requests.
 *
 * The fake speaks the render-server's HTTP API (packages/render-server/src/app.ts):
 * `GET /health`, `POST /render` (multipart `options` + `bundle`, bearer token,
 * 202 `{ id }`), `GET /render/:id`, `GET /render/:id/output`, `DELETE /render/:id`.
 */
import { signRenderRequest } from '@canvasforge/core';
import { env, exports } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { setRenderJobHooks, type RenderContainer, type RenderContainerStart } from '../src/container.js';
import type { RenderJob } from '../src/render-job.js';

export const SECRET = 'test-secret-not-a-real-one';

/** Fake time, far in the future so alarms set on it never fire by themselves: tests run them. */
export const clock = { t: Date.UTC(2100, 0, 1) };

/** What the fake's `GET /render/:id` answers, one entry per poll (the last one repeats). */
export interface ServerJobScript {
	status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
	progress?: { stage: string; fraction: number };
	error?: Record<string, unknown>;
	mime?: string;
	bytes?: number;
	warnings?: Record<string, unknown>[];
}

export class FakeContainer implements RenderContainer {
	running = false;
	starts: RenderContainerStart[] = [];
	destroyed = 0;
	inactivity: number[] = [];
	requests: string[] = [];
	/** `/health` calls that fail after each start before one succeeds. */
	healthFailures = 0;
	/** Never become healthy. */
	neverHealthy = false;
	/** Answer of `POST /render` (default 202 with an id). */
	postAnswer: { status: number; body: unknown } | null = null;
	/** Polls of `GET /render/:id`. */
	script: ServerJobScript[] = [{ status: 'running', progress: { stage: 'render', fraction: 0.5 } }, { status: 'succeeded', mime: 'video/mp4' }];
	output: Uint8Array = new TextEncoder().encode('fake mp4 bytes');
	/** Leave out Content-Length on the output. */
	chunkedOutput = false;
	/** Output answers that fail with 500 before one succeeds. */
	outputFailures = 0;
	/** Stop the container at the next request to this route prefix. */
	exitOn: string | null = null;
	/** Called while `GET /render/:id/output` streams (to cancel mid-upload). */
	onOutput: (() => Promise<void>) | null = null;
	received: { options: unknown; bundle: Uint8Array } | null = null;
	/** Accept the next `POST /render` (the render starts), then drop the connection before the 202 is read. */
	dropNextAccept = false;
	/** `POST /render` answers refused with 429 because a render was running (the real server's `busy`). */
	busyRefusals = 0;
	private token = '';
	private renderId = '';
	private polls = 0;
	private healthCalls = 0;

	start(options: RenderContainerStart): void {
		this.running = true;
		this.starts.push(options);
		this.token = options.env.TOKEN ?? '';
		this.renderId = '';
		this.polls = 0;
		this.healthCalls = 0;
	}

	async setInactivityTimeout(ms: number): Promise<void> {
		this.inactivity.push(ms);
	}

	async destroy(): Promise<void> {
		this.running = false;
		this.destroyed++;
	}

	async fetch(path: string, init?: RequestInit): Promise<Response> {
		if (!this.running) throw new Error('container is not running');
		const request = new Request(`http://container${path}`, init);
		this.requests.push(`${request.method} ${path}`);
		if (this.exitOn !== null && path.startsWith(this.exitOn)) {
			this.exitOn = null;
			this.running = false;
			throw new Error('connection reset');
		}
		if (path === '/health') {
			this.healthCalls++;
			if (this.neverHealthy || this.healthCalls <= this.healthFailures) throw new Error('connection refused');
			return Response.json({ ok: true, busy: this.renderId !== '' });
		}
		if (request.headers.get('authorization') !== `Bearer ${this.token}`) return Response.json({ error: { code: 'unauthorized', message: 'bad token' } }, { status: 401 });
		if (path === '/render' && request.method === 'POST') {
			// Like render-server createServer: 429 while a job runs, before the body is read.
			if (this.renderId !== '') {
				this.busyRefusals++;
				return Response.json({ error: { code: 'busy', message: 'a render is already running in this process' } }, { status: 429 });
			}
			const form = await request.formData();
			const bundle = form.get('bundle') as File;
			this.received = { options: JSON.parse(form.get('options') as string), bundle: new Uint8Array(await bundle.arrayBuffer()) };
			if (this.postAnswer) return Response.json(this.postAnswer.body, { status: this.postAnswer.status });
			this.renderId = crypto.randomUUID();
			if (this.dropNextAccept) {
				this.dropNextAccept = false;
				throw new Error('connection dropped while the answer was read');
			}
			return Response.json({ id: this.renderId }, { status: 202 });
		}
		const match = /^\/render\/([^/]+)(\/output)?$/u.exec(path);
		if (!match || match[1] !== this.renderId) return Response.json({ error: { code: 'not_found', message: 'no such job' } }, { status: 404 });
		if (match[2]) {
			if (this.outputFailures > 0) {
				this.outputFailures--;
				return Response.json({ error: { code: 'internal', message: 'internal error' } }, { status: 500 });
			}
			const bytes = this.output;
			const hook = this.onOutput;
			const body = new ReadableStream<Uint8Array>({
				async start(controller) {
					controller.enqueue(bytes.subarray(0, Math.floor(bytes.length / 2)));
					if (hook) await hook();
					controller.enqueue(bytes.subarray(Math.floor(bytes.length / 2)));
					controller.close();
				}
			});
			const last = this.script[this.script.length - 1];
			return new Response(body, { headers: { 'content-type': last?.mime ?? 'application/octet-stream', ...(this.chunkedOutput ? {} : { 'content-length': String(bytes.length) }) } });
		}
		if (request.method === 'DELETE') return Response.json({ id: this.renderId, status: 'cancelled' });
		const entry = this.script[Math.min(this.polls, this.script.length - 1)]!;
		this.polls++;
		return Response.json({
			id: this.renderId,
			progress: entry.progress ?? { stage: 'render', fraction: entry.status === 'succeeded' ? 1 : 0 },
			...entry,
			...(entry.status === 'succeeded' ? { bytes: entry.bytes ?? this.output.length } : {})
		});
	}
}

/** One fake per Durable Object id; it survives the object's eviction like a real container. */
export const containers = new Map<string, FakeContainer>();

/** Install the fakes and reset the clock. `factory` returns null for "no container binding". */
export function installFakes(options: { noContainer?: boolean } = {}): void {
	containers.clear();
	clock.t = Date.UTC(2100, 0, 1);
	setRenderJobHooks({
		now: () => clock.t,
		container: (ctx) => {
			if (options.noContainer) return null;
			const key = ctx.id.toString();
			let fake = containers.get(key);
			if (!fake) {
				fake = new FakeContainer();
				containers.set(key, fake);
			}
			return fake;
		}
	});
}

export function jobStub(jobId: string): DurableObjectStub<RenderJob> {
	return env.RENDER_JOB.get(env.RENDER_JOB.idFromName(jobId));
}

/** The fake container of a job (created on first use of its Durable Object). */
export async function containerOf(jobId: string): Promise<FakeContainer> {
	const stub = jobStub(jobId);
	await runInDurableObject(stub, () => undefined);
	return containers.get(env.RENDER_JOB.idFromName(jobId).toString())!;
}

/** Advance the fake clock by `ms` and run the job's alarm (false when none was due or set). */
export async function tick(jobId: string, ms = 3000): Promise<boolean> {
	clock.t += ms;
	return runDurableObjectAlarm(jobStub(jobId));
}

/** The alarm time of a job's Durable Object. */
export async function alarmOf(jobId: string): Promise<number | null> {
	return runInDurableObject(jobStub(jobId), (_instance, state) => state.storage.getAlarm());
}

/** A signed request to the Worker (real clock: the Worker checks the signature against `Date.now`). */
export async function signed(method: string, path: string, init: { body?: string | Uint8Array; headers?: Record<string, string>; now?: number; secret?: string } = {}): Promise<Request> {
	const signature = await signRenderRequest({ secret: init.secret ?? SECRET, method, path, body: init.body ?? null, ...(init.now !== undefined ? { now: init.now } : {}) });
	return new Request(`https://render.test${path}`, { method, headers: { ...init.headers, 'x-cf-signature': signature }, ...(init.body !== undefined ? { body: init.body } : {}) });
}

export async function call(method: string, path: string, init: Parameters<typeof signed>[2] = {}): Promise<Response> {
	return exports.default.fetch(await signed(method, path, init));
}

/** `POST /jobs` (JSON form). */
export async function postJob(body: Record<string, unknown>): Promise<Response> {
	return call('POST', '/jobs', { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
}

/** Put a bundle into the bucket and create a JSON job for it. */
export async function createJob(jobId: string, extra: Record<string, unknown> = {}): Promise<Response> {
	await env.RENDERS.put(`uploads/${jobId}.cfz`, new TextEncoder().encode(`bundle of ${jobId}`));
	return postJob({ jobId, inputKey: `uploads/${jobId}.cfz`, output: { kind: 'video', format: 'mp4' }, ...extra });
}

/** Multipart body of `POST /jobs`. */
export function multipartBody(options: unknown, bundle: Uint8Array, extra: [string, string][] = []): { body: Uint8Array; contentType: string } {
	const boundary = '----testboundary7d1f';
	const enc = new TextEncoder();
	const parts: Uint8Array[] = [enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="options"\r\n\r\n${typeof options === 'string' ? options : JSON.stringify(options)}\r\n`)];
	for (const [name, value] of extra) parts.push(enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
	parts.push(enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="bundle"; filename="b.cfz"\r\nContent-Type: application/zip\r\n\r\n`), bundle, enc.encode(`\r\n--${boundary}--\r\n`));
	const total = parts.reduce((n, p) => n + p.length, 0);
	const body = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		body.set(part, offset);
		offset += part.length;
	}
	return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

/** Run alarms until the job leaves the active statuses (at most `max`). */
export async function runUntilFinished(jobId: string, max = 20): Promise<void> {
	for (let i = 0; i < max; i++) {
		const info = await jobStub(jobId).status();
		if (!info || !['queued', 'starting', 'rendering', 'uploading'].includes(info.status)) return;
		await tick(jobId);
	}
}
