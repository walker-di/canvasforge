/**
 * `RenderJob`: one Durable Object per `jobId` (`idFromName(jobId)`), holding
 * the job in its SQLite storage and driving one container through alarms
 * (state machine in `state.ts`, plan section 2.12).
 *
 * Every state change is a synchronous read-check-write of the single job row
 * (Durable Object code between two `await`s runs alone), so a `DELETE` that
 * lands while an alarm awaits the container wins: the alarm's later write
 * expects the old status, finds `cancelled` and drops its result.
 */
import { DurableObject } from 'cloudflare:workers';
import { makeContainer, now, type RenderContainer } from './container.js';
import { readConfig, type Env, type RenderWorkerConfig } from './env.js';
import { jobErrorFrom, type JobError, type JsonValue } from './errors.js';
import { ACTIVE_STATUSES, canTransition, isActive, type JobStatus } from './state.js';
import { renderForm, streamToR2, UploadCancelled } from './streams.js';
import type { RenderOutput } from './options.js';

/** Container starts per job: the first plus one restart after an exit. */
export const MAX_CONTAINER_STARTS = 2;

/** Attempts to write the output to R2. */
export const MAX_UPLOAD_ATTEMPTS = 3;

/** `setInactivityTimeout` while a job runs: the container survives this long without a request from its Durable Object. */
export const CONTAINER_INACTIVITY_MS = 5 * 60 * 1000;

/** Progress as `GET /jobs/:id` reports it: the render-server's stages plus `queued`, `start`, `upload` and `done`. */
export interface JobProgress {
	stage: string;
	fraction: number;
}

/** What `GET /jobs/:id` returns. Times are Unix ms. */
export interface JobInfo {
	jobId: string;
	status: JobStatus;
	progress: JobProgress;
	outputKey: string;
	error?: JobError;
	mime?: string;
	bytes?: number;
	warnings?: JsonValue[];
	/** Wall-clock seconds from `POST` to the end, once finished. */
	seconds?: number;
	createdAt: number;
	updatedAt: number;
	/** When a finished job's output and record are removed. */
	expiresAt?: number;
}

/** A job as the Worker hands it over (already validated and fingerprinted). */
export interface CreateJobInput {
	jobId: string;
	fingerprint: string;
	inputKey: string;
	/** The Worker wrote the input (multipart form): it is deleted when the job ends. */
	inputOwned: boolean;
	outputKey: string;
	output: RenderOutput;
	variables?: Record<string, string>;
}

/** Result of {@link RenderJob.create}. */
export interface CreateJobResult {
	/** `created`: new job; `existing`: same request seen before; `conflict`: the `jobId` holds another request. */
	outcome: 'created' | 'existing' | 'conflict';
	job: JobInfo;
}

interface JobRecord {
	jobId: string;
	fingerprint: string;
	status: JobStatus;
	inputKey: string;
	inputOwned: boolean;
	outputKey: string;
	/** The render-server `options` field: `{ output, variables? }` as JSON. */
	options: string;
	/** Bearer token of this job's container (random, never leaves the Durable Object). */
	token: string;
	renderId?: string;
	progress: JobProgress;
	error?: JobError;
	mime?: string;
	bytes?: number;
	warnings?: JsonValue[];
	starts: number;
	uploadAttempts: number;
	createdAt: number;
	updatedAt: number;
	startDeadline?: number;
	endedAt?: number;
	expiresAt?: number;
	purgeAt?: number;
}

function randomToken(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The render-server's job record (`GET /render/:id`), as far as the Worker reads it. */
interface ServerJob {
	status?: unknown;
	progress?: { stage?: unknown; fraction?: unknown };
	error?: unknown;
	mime?: unknown;
	bytes?: unknown;
	warnings?: unknown;
}

export class RenderJob extends DurableObject<Env> {
	private readonly container: RenderContainer | null;
	private readonly config: RenderWorkerConfig;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.config = readConfig(env);
		this.container = makeContainer(ctx, env);
		// Re-armed on every start of the object (plan 2.12): a running job keeps its container while the alarms poll.
		void ctx.blockConcurrencyWhile(async () => {
			const job = this.load();
			if (job && isActive(job.status) && this.container?.running) await this.container.setInactivityTimeout?.(CONTAINER_INACTIVITY_MS).catch(() => undefined);
		});
	}

	// ---------------------------------------------------------------------------------------------
	// Storage

	/**
	 * Create the table: only {@link create} does, because creating it is a
	 * storage write. A Durable Object that is only read (a status request for an
	 * unknown or purged jobId) keeps empty storage and so never persists.
	 */
	private ensureSchema(): void {
		this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS job (id INTEGER PRIMARY KEY CHECK (id = 1), status TEXT NOT NULL, data TEXT NOT NULL)');
	}

	/** Whether the table exists (a read; nothing is written). */
	private hasSchema(): boolean {
		return this.ctx.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'job'").toArray().length > 0;
	}

	private load(): JobRecord | null {
		if (!this.hasSchema()) return null;
		const row = this.ctx.storage.sql.exec<{ data: string }>('SELECT data FROM job WHERE id = 1').toArray()[0];
		return row ? (JSON.parse(row.data) as JobRecord) : null;
	}

	private save(job: JobRecord): void {
		this.ctx.storage.sql.exec('INSERT OR REPLACE INTO job (id, status, data) VALUES (1, ?, ?)', job.status, JSON.stringify(job));
	}

	/**
	 * Move the job to `to` (or patch it in place when `to` is its status) if it
	 * is in one of `from` and the transition is allowed; returns the new record,
	 * or `null` when the job changed meanwhile (then nothing is written).
	 */
	private move(from: readonly JobStatus[], to: JobStatus, patch: Partial<JobRecord> = {}): JobRecord | null {
		const job = this.load();
		if (!job || !from.includes(job.status)) return null;
		if (job.status !== to && !canTransition(job.status, to)) return null;
		const next: JobRecord = { ...job, ...patch, status: to, updatedAt: now() };
		this.save(next);
		return next;
	}

	private info(job: JobRecord): JobInfo {
		return {
			jobId: job.jobId,
			status: job.status,
			progress: job.progress,
			outputKey: job.outputKey,
			...(job.error ? { error: job.error } : {}),
			...(job.mime !== undefined ? { mime: job.mime } : {}),
			...(job.bytes !== undefined ? { bytes: job.bytes } : {}),
			...(job.warnings !== undefined ? { warnings: job.warnings } : {}),
			...(job.endedAt !== undefined ? { seconds: Math.round((job.endedAt - job.createdAt) / 100) / 10 } : {}),
			createdAt: job.createdAt,
			updatedAt: job.updatedAt,
			...(job.status === 'expired' ? (job.purgeAt !== undefined ? { expiresAt: job.purgeAt } : {}) : job.expiresAt !== undefined ? { expiresAt: job.expiresAt } : {})
		};
	}

	// ---------------------------------------------------------------------------------------------
	// RPC (called by the Worker's router)

	/** Store a new job and arm the first alarm; the same request again returns the job, another one `conflict`. */
	async create(input: CreateJobInput): Promise<CreateJobResult> {
		const existing = this.load();
		if (existing) return { outcome: existing.fingerprint === input.fingerprint ? 'existing' : 'conflict', job: this.info(existing) };
		this.ensureSchema();
		const t = now();
		const job: JobRecord = {
			jobId: input.jobId,
			fingerprint: input.fingerprint,
			status: 'queued',
			inputKey: input.inputKey,
			inputOwned: input.inputOwned,
			outputKey: input.outputKey,
			options: JSON.stringify({ output: input.output, ...(input.variables ? { variables: input.variables } : {}) }),
			token: randomToken(),
			progress: { stage: 'queued', fraction: 0 },
			starts: 0,
			uploadAttempts: 0,
			createdAt: t,
			updatedAt: t
		};
		this.save(job);
		await this.ctx.storage.setAlarm(t);
		return { outcome: 'created', job: this.info(job) };
	}

	/** Whether a request with `fingerprint` was seen (`existing`), another one holds the jobId (`conflict`), or neither (`null`). */
	async lookup(fingerprint: string): Promise<CreateJobResult | null> {
		const existing = this.load();
		return existing ? { outcome: existing.fingerprint === fingerprint ? 'existing' : 'conflict', job: this.info(existing) } : null;
	}

	/** The job, or `null` when this object holds none. */
	async status(): Promise<JobInfo | null> {
		const job = this.load();
		return job ? this.info(job) : null;
	}

	/** Cancel a running job (destroying its container); a finished job is returned unchanged. */
	async cancel(): Promise<JobInfo | null> {
		const job = this.load();
		if (!job) return null;
		if (!isActive(job.status)) return this.info(job);
		const t = now();
		const cancelled = this.move(ACTIVE_STATUSES, 'cancelled', { endedAt: t, expiresAt: t + this.config.outputTtlMs, progress: { ...job.progress } });
		if (!cancelled) return this.info(this.load() ?? job);
		await this.finish(cancelled);
		await this.schedule();
		return this.info(this.load() ?? cancelled);
	}

	// ---------------------------------------------------------------------------------------------
	// Alarms

	override async alarm(): Promise<void> {
		const job = this.load();
		if (!job) return;
		const t = now();
		if (!isActive(job.status)) {
			await this.finalAlarm(job, t);
			return;
		}
		if (t - job.createdAt >= this.config.jobTimeoutMs) {
			await this.fail(job, { code: 'timeout', message: `the job did not finish within ${Math.round(this.config.jobTimeoutMs / 1000)} s` });
		} else {
			try {
				switch (job.status) {
					case 'queued':
						await this.startContainer(job);
						break;
					case 'starting':
						await this.submit(job);
						break;
					case 'rendering':
						await this.poll(job);
						break;
					case 'uploading':
						await this.upload(job);
						break;
				}
			} catch (error) {
				// Transient (a container request that failed in flight, an R2 hiccup): the next alarm tries again,
				// bounded by the job timeout. Never rethrown, so the platform's alarm retries do not pile up.
				console.error(`canvasforge render job ${job.jobId}: ${job.status} step failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		await this.schedule();
	}

	/** Arm the next alarm from the stored job: the next poll, the expiry, the purge, or none. */
	private async schedule(): Promise<void> {
		const job = this.load();
		if (!job) return;
		if (isActive(job.status)) {
			const deadline = job.createdAt + this.config.jobTimeoutMs;
			await this.ctx.storage.setAlarm(Math.min(now() + this.config.pollIntervalMs, deadline));
		} else {
			const at = job.status === 'expired' ? job.purgeAt : job.expiresAt;
			if (at !== undefined) await this.ctx.storage.setAlarm(at);
			else await this.ctx.storage.deleteAlarm();
		}
	}

	private async finalAlarm(job: JobRecord, t: number): Promise<void> {
		if (job.status === 'expired') {
			if (job.purgeAt !== undefined && t >= job.purgeAt) {
				// The tombstone is gone: the jobId may be used again.
				await this.ctx.storage.deleteAlarm();
				await this.ctx.storage.deleteAll();
				return;
			}
		} else if (job.expiresAt !== undefined && t >= job.expiresAt) {
			if (job.status === 'done') await this.env.RENDERS.delete(job.outputKey);
			if (job.inputOwned) await this.env.RENDERS.delete(job.inputKey);
			this.move([job.status], 'expired', { purgeAt: t + this.config.tombstoneTtlMs });
		}
		await this.schedule();
	}

	// ---------------------------------------------------------------------------------------------
	// Steps

	private auth(job: JobRecord): Record<string, string> {
		return { authorization: `Bearer ${job.token}` };
	}

	/** An authorised GET to the render-server; `null` when it failed because the container stopped (other failures throw). */
	private async request(job: JobRecord, path: string): Promise<Response | null> {
		const container = this.container!;
		try {
			return await container.fetch(path, { headers: this.auth(job) });
		} catch (error) {
			if (!container.running) return null;
			throw error;
		}
	}

	/** queued → starting (also the restart after an exit): a fresh container with this job's token. */
	private async startContainer(job: JobRecord): Promise<void> {
		const container = this.container;
		if (!container) {
			await this.fail(job, { code: 'container_unavailable', message: 'this Worker has no container binding' });
			return;
		}
		if (container.running) await container.destroy().catch(() => undefined);
		const t = now();
		const started = this.move([job.status], 'starting', {
			starts: job.starts + 1,
			startDeadline: t + this.config.startTimeoutMs,
			renderId: undefined,
			uploadAttempts: 0,
			progress: { stage: 'start', fraction: 0 }
		});
		if (!started) return;
		container.start({ env: { TOKEN: job.token, WARM_BROWSER_MS: '0' }, ...(this.config.instance !== undefined ? { instance: this.config.instance } : {}) });
		await container.setInactivityTimeout?.(CONTAINER_INACTIVITY_MS).catch(() => undefined);
	}

	/** The container stopped: start it once more, then fail. */
	private async containerExited(job: JobRecord): Promise<void> {
		if (job.starts < MAX_CONTAINER_STARTS) await this.startContainer(job);
		else await this.fail(job, { code: 'container_exit', message: 'the render container stopped twice' });
	}

	/** starting → rendering: wait for `/health`, then stream the bundle from R2 to `POST /render`. */
	private async submit(job: JobRecord): Promise<void> {
		const container = this.container!;
		if (!container.running) return this.containerExited(job);
		let healthy = false;
		try {
			const health = await container.fetch('/health');
			healthy = health.ok;
			await health.body?.cancel();
		} catch {
			healthy = false;
		}
		if (!healthy) {
			if (job.startDeadline !== undefined && now() >= job.startDeadline) {
				await this.fail(job, { code: 'container_unavailable', message: `the render container did not answer /health within ${Math.round(this.config.startTimeoutMs / 1000)} s` });
			}
			return;
		}
		const object = await this.env.RENDERS.get(job.inputKey);
		if (!object) {
			await this.fail(job, { code: 'input_missing', message: 'the bundle is not in the bucket at inputKey' });
			return;
		}
		const form = renderForm(job.options, object.body, object.size);
		let response: Response;
		try {
			response = await container.fetch('/render', { method: 'POST', headers: { ...this.auth(job), 'content-type': form.contentType }, body: form.body });
		} catch (error) {
			await form.abort(error);
			if (!container.running) return this.containerExited(job);
			throw error;
		}
		if (response.status === 202) {
			await form.pump;
			const body = (await response.json()) as { id?: unknown };
			if (typeof body.id !== 'string') {
				await this.fail(job, { code: 'render_failed', message: 'the render container answered without a job id' });
				return;
			}
			this.move(['starting'], 'rendering', { renderId: body.id, progress: { stage: 'unpack', fraction: 0 } });
			return;
		}
		// Any other answer: the render-server may refuse before it reads the body, so release the R2 stream now.
		await form.abort(new Error(`the render container answered ${response.status}`));
		const payload: unknown = await response.json().catch(() => null);
		if (response.status === 429) {
			// The process holds a render already: an earlier POST /render was accepted but its 202 never arrived (the
			// connection dropped while the answer was read). Its id is unknown, so it cannot be collected: replace the
			// container (counted against MAX_CONTAINER_STARTS) instead of asking the same busy process again.
			if (job.starts < MAX_CONTAINER_STARTS) await this.startContainer(job);
			else await this.fail(job, { code: 'container_unavailable', message: 'the render container stayed busy with a render whose answer was lost' });
			return;
		}
		if (response.status >= 400 && response.status < 500) await this.fail(job, jobErrorFrom(payload, 'the render container refused the job'));
		else await this.fail(job, { code: 'render_failed', message: `the render container answered ${response.status}` });
	}

	/** rendering → uploading | failed: read the render-server's job; on success go on with the upload. */
	private async poll(job: JobRecord): Promise<void> {
		const container = this.container!;
		if (!container.running || job.renderId === undefined) return this.containerExited(job);
		const response = await this.request(job, `/render/${encodeURIComponent(job.renderId)}`);
		if (!response) return this.containerExited(job);
		// 404: the process restarted and lost its job.
		// 401: the container was replaced or restarted with another token.
		if (response.status === 404 || response.status === 401) {
			await response.body?.cancel();
			return this.containerExited(job);
		}
		if (!response.ok) {
			await response.body?.cancel();
			console.error(`canvasforge render job ${job.jobId}: container poll returned HTTP ${response.status}`);
			return;
		}
		const server = (await response.json()) as ServerJob;
		const progress = server.progress && typeof server.progress.stage === 'string' && typeof server.progress.fraction === 'number' ? { stage: server.progress.stage, fraction: server.progress.fraction } : job.progress;
		switch (server.status) {
			case 'queued':
			case 'running':
				this.move(['rendering'], 'rendering', { progress });
				return;
			case 'succeeded': {
				const next = this.move(['rendering'], 'uploading', {
					progress: { stage: 'upload', fraction: 0 },
					...(typeof server.mime === 'string' ? { mime: server.mime } : {}),
					...(typeof server.bytes === 'number' ? { bytes: server.bytes } : {}),
					...(Array.isArray(server.warnings) ? { warnings: (server.warnings as JsonValue[]).slice(0, 200) } : {})
				});
				if (next) await this.upload(next);
				return;
			}
			case 'failed':
				await this.fail(job, jobErrorFrom(server.error));
				return;
			default:
				await this.fail(job, { code: 'render_failed', message: `the render container reported status ${JSON.stringify(server.status)}` });
		}
	}

	/** uploading → done: stream `GET /render/:id/output` into R2 at `outputKey`. */
	private async upload(job: JobRecord): Promise<void> {
		const container = this.container!;
		if (!container.running || job.renderId === undefined) return this.containerExited(job);
		const response = await this.request(job, `/render/${encodeURIComponent(job.renderId)}/output`);
		if (!response) return this.containerExited(job);
		if (response.status === 404) return this.containerExited(job);
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			return this.uploadFailed(job, `the render container answered ${response.status} for the output`);
		}
		const length = response.headers.get('content-length');
		const size = length !== null && /^\d+$/u.test(length) ? Number(length) : null;
		let bytes: number;
		try {
			const result = await streamToR2(this.env.RENDERS, job.outputKey, response.body, {
				size,
				contentType: job.mime ?? response.headers.get('content-type') ?? 'application/octet-stream',
				cancelled: () => this.load()?.status !== 'uploading'
			});
			bytes = result.bytes;
		} catch (error) {
			if (error instanceof UploadCancelled) return;
			return this.uploadFailed(job, error instanceof Error ? error.message : String(error));
		}
		const t = now();
		const done = this.move(['uploading'], 'done', { bytes, endedAt: t, expiresAt: t + this.config.outputTtlMs, progress: { stage: 'done', fraction: 1 } });
		if (!done) {
			// Cancelled while the last bytes were written: the output must not outlive the cancel.
			await this.env.RENDERS.delete(job.outputKey);
			return;
		}
		await this.finish(done);
	}

	private async uploadFailed(job: JobRecord, detail: string): Promise<void> {
		console.error(`canvasforge render job ${job.jobId}: output upload failed: ${detail}`);
		const attempts = job.uploadAttempts + 1;
		if (attempts >= MAX_UPLOAD_ATTEMPTS) await this.fail(job, { code: 'upload_failed', message: 'the output could not be written to the bucket' });
		else this.move(['uploading'], 'uploading', { uploadAttempts: attempts });
	}

	/** Any active status → failed, then clean up. */
	private async fail(_job: JobRecord, error: JobError): Promise<void> {
		const t = now();
		const failed = this.move(ACTIVE_STATUSES, 'failed', { error, endedAt: t, expiresAt: t + this.config.outputTtlMs });
		// null: cancelled or finished meanwhile; that change did its own clean-up.
		if (failed) await this.finish(failed);
	}

	/** After done, failed or cancelled: destroy the container and delete an input the Worker wrote. */
	private async finish(job: JobRecord): Promise<void> {
		if (this.container?.running) await this.container.destroy().catch(() => undefined);
		if (job.inputOwned) await this.env.RENDERS.delete(job.inputKey).catch(() => undefined);
	}
}
