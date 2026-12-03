/**
 * `createServer`: the render HTTP API (plan section 2.12) as a Hono app.
 *
 * | Route | Auth | Result |
 * |---|---|---|
 * | `POST /render` | bearer | multipart `bundle` (file) + `options` (JSON) → 202 `{ id }`; 429 while a job runs |
 * | `GET /render/:id` | bearer | `{ id, status, progress, error?, mime?, bytes?, warnings?, seconds? }` |
 * | `GET /render/:id/output` | bearer | the output file, streamed (409 until the job succeeded) |
 * | `DELETE /render/:id` | bearer | cancels a running job, or deletes a finished job and its output |
 * | `GET /health` | none | `{ ok: true, busy }` |
 *
 * One job per process: a POST while a job is queued or running, or while
 * another upload is still being read, gets 429 before its body is read.
 * Request hardening (CF-405): the body limit is checked before the body is
 * buffered (from `Content-Length`, or while streaming a chunked body), so at
 * most one body of at most the limit is in memory at a time; the form may
 * hold only `bundle` and `options`; `options` is at most
 * {@link MAX_OPTIONS_BYTES}; job ids are server-made UUIDs, compared exactly
 * and never echoed; error bodies carry only typed codes and messages, and
 * untyped failures (engine, producer, FFmpeg text) go to `log` only.
 * Accepting a job discards the previous finished one (and its output file).
 */
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { open, rm, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { hyperframesEngine, type EnginePerf, type RenderEngine } from './engine.js';
import { RenderError } from './errors.js';
import { errorDetail } from './ffmpeg.js';
import { resolveLimits, type RenderLimits } from './limits.js';
import { checkOutput, checkVariables, renderBundle, type RenderBundleInput, type RenderOutput, type RenderProgress, type RenderResult, type RenderWarning } from './render.js';

/** Status of a job. */
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

/** What `GET /render/:id` returns. */
export interface JobInfo {
	id: string;
	status: JobStatus;
	progress: RenderProgress;
	error?: ReturnType<RenderError['toJSON']>;
	mime?: string;
	bytes?: number;
	warnings?: RenderWarning[];
	/** Wall-clock seconds from start to end, once finished. */
	seconds?: number;
}

/** Options of {@link createServer}. */
export interface RenderServerOptions {
	/** The bearer token every route but `/health` requires. Must not be empty. */
	token: string;
	/** Where jobs keep temp folders and outputs. Default `<os tmpdir>/canvasforge-render`. */
	workDir?: string;
	/** Limits of every job (requests cannot change them). */
	limits?: Partial<RenderLimits>;
	/** The renderer (default {@link renderBundle}); tests pass a fake. Gets everything but `workDir`'s choice of output name. */
	render?: (input: RenderBundleInput) => Promise<RenderResult>;
	/** Passed through to each render (FFmpeg paths, engine). */
	renderDefaults?: Pick<RenderBundleInput, 'ffmpeg' | 'engine'>;
	/** Where failure details go (the whole `cause` chain, FFmpeg stderr included); clients never see them. Default `console.error`. */
	log?: (message: string) => void;
	/**
	 * Keep a headless browser warm this many milliseconds after each still (default 0: off), so back-to-back stills
	 * skip the browser launch (`HyperframesEngineOptions.warmBrowserMs`). Only for the default engine (not
	 * with `renderDefaults.engine`). {@link RenderServer.close} releases it.
	 */
	warmBrowserMs?: number;
	/** Log one `canvasforge render <id> perf {...}` line per finished job: time per step and the producer's stage times. Default false. */
	logPerf?: boolean;
	/** Chrome capture workers per video render for the default engine (`HyperframesEngineOptions.workers`; default the producer's sizing). */
	workers?: number;
}

/** The server: a Hono app plus its fetch handler and a shutdown. */
export interface RenderServer {
	app: Hono;
	fetch: (request: Request) => Response | Promise<Response>;
	/** Aborts a running job and deletes the outputs this server still holds. */
	close(): Promise<void>;
}

interface Job extends JobInfo {
	controller: AbortController;
	startedAt: number;
	outputPath?: string;
	/** Settles when the render settles. */
	done: Promise<void>;
}

const MULTIPART_OVERHEAD = 1024 * 1024;

/** Largest `options` form field (JSON), bytes. */
export const MAX_OPTIONS_BYTES = 64 * 1024;

/** Constant-time comparison of two secrets of any length (SHA-256 of each, then `timingSafeEqual`). */
export function safeEqual(a: string, b: string): boolean {
	const left = createHash('sha256').update(a).digest();
	const right = createHash('sha256').update(b).digest();
	return timingSafeEqual(left, right);
}

function publicInfo(job: Job): JobInfo {
	return {
		id: job.id,
		status: job.status,
		progress: job.progress,
		...(job.error ? { error: job.error } : {}),
		...(job.mime ? { mime: job.mime } : {}),
		...(job.bytes !== undefined ? { bytes: job.bytes } : {}),
		...(job.warnings ? { warnings: job.warnings } : {}),
		...(job.seconds !== undefined ? { seconds: job.seconds } : {})
	};
}

function errorBody(c: Context, status: 400 | 401 | 404 | 409 | 413 | 429 | 500 | 503, code: string, message: string): Response {
	return c.json({ error: { code, message } }, status);
}

/** Parse the `options` form field: `{ output, variables? }`. Throws `RenderError` `invalid_options` (`limit_exceeded` above {@link MAX_OPTIONS_BYTES}). */
function parseOptions(raw: unknown): { output: RenderOutput; variables?: Record<string, string> } {
	if (typeof raw !== 'string') throw new RenderError('invalid_options', 'the "options" field must be a JSON string');
	if (raw.length > MAX_OPTIONS_BYTES || Buffer.byteLength(raw) > MAX_OPTIONS_BYTES) {
		throw new RenderError('limit_exceeded', `the "options" field is larger than ${MAX_OPTIONS_BYTES} bytes`);
	}
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		throw new RenderError('invalid_options', 'the "options" field is not valid JSON');
	}
	if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new RenderError('invalid_options', 'options must be an object');
	const { output, variables, ...rest } = value as Record<string, unknown>;
	const unknown = Object.keys(rest);
	if (unknown.length > 0) throw new RenderError('invalid_options', `unknown option ${JSON.stringify(unknown[0])} (limits are set by the server)`);
	// Checked here too, so a malformed request gets 400 at once instead of taking the job slot.
	const checked = checkVariables(variables);
	return { output: checkOutput(output), ...(checked !== undefined ? { variables: checked } : {}) };
}

/**
 * Create the render server. `token` is required; every route but
 * `/health` needs `Authorization: Bearer <token>` (compared in constant time).
 */
export function createServer(options: RenderServerOptions): RenderServer {
	if (typeof options?.token !== 'string' || options.token.length === 0) throw new TypeError('createServer: token must be a non-empty string');
	const token = options.token;
	const limits = resolveLimits(options.limits);
	const workDir = options.workDir ?? join(tmpdir(), 'canvasforge-render');
	const render = options.render ?? renderBundle;
	const log = options.log ?? ((message: string): void => console.error(message));
	let current: Job | undefined;
	let reserving = false;
	let closing = false;
	let lastPerf: EnginePerf | undefined;
	const ownEngine: RenderEngine | undefined = options.renderDefaults?.engine
		? undefined
		: hyperframesEngine({
				...(options.warmBrowserMs ? { warmBrowserMs: options.warmBrowserMs } : {}),
				...(options.workers !== undefined ? { workers: options.workers } : {}),
				...(options.logPerf
					? {
							onPerf: (perf: EnginePerf) => {
								lastPerf = perf;
							}
						}
					: {})
			});
	const engine = options.renderDefaults?.engine ?? ownEngine;

	const busy = (): boolean => reserving || current?.status === 'queued' || current?.status === 'running';
	const discard = async (job: Job | undefined): Promise<void> => {
		if (job?.outputPath) await rm(job.outputPath, { force: true }).catch(() => undefined);
	};

	const app = new Hono();
	app.get('/health', (c) => c.json({ ok: true, busy: busy() }));

	const authorize = async (c: Context, next: () => Promise<void>): Promise<Response | void> => {
		const match = /^Bearer\s+(.+)$/iu.exec(c.req.header('authorization') ?? '');
		if (!match || !safeEqual(match[1]!.trim(), token)) {
			c.header('WWW-Authenticate', 'Bearer realm="canvasforge-render"');
			return errorBody(c, 401, 'unauthorized', 'a valid bearer token is required');
		}
		await next();
	};
	app.use('/render', authorize);
	app.use('/render/*', authorize);

	app.post(
		'/render',
		// The slot is taken before the body is read, so concurrent uploads (chunked ones too, which the body limit
		// buffers) are refused at once instead of each holding up to the body limit in memory.
		async (c, next) => {
			if (closing) return errorBody(c, 503, 'shutting_down', 'the server is shutting down');
			if (busy()) return errorBody(c, 429, 'busy', 'a render is already running in this process');
			reserving = true;
			try {
				await next();
			} finally {
				// Released on every exit: refused, failed or accepted (then the queued job keeps the process busy).
				reserving = false;
			}
		},
		bodyLimit({
			maxSize: limits.maxBundleBytes + MULTIPART_OVERHEAD,
			onError: (c) => errorBody(c, 413, 'limit_exceeded', `the request is larger than ${limits.maxBundleBytes} bytes plus form overhead`)
		}),
		async (c) => {
			let pendingBundle: Uint8Array | undefined;
			let output: RenderOutput;
			let variables: Record<string, string> | undefined;
			try {
				const form = await c.req.parseBody();
				const extra = Object.keys(form).filter((key) => key !== 'bundle' && key !== 'options');
				if (extra.length > 0) throw new RenderError('invalid_options', 'the form may only hold the fields "bundle" and "options"');
				const file = form.bundle;
				if (!(file instanceof Blob)) throw new RenderError('invalid_options', 'the "bundle" field must be a file');
				if (file.size > limits.maxBundleBytes) {
					return errorBody(c, 413, 'limit_exceeded', `the bundle is ${file.size} bytes (max ${limits.maxBundleBytes})`);
				}
				const parsed = parseOptions(form.options);
				output = parsed.output;
				variables = parsed.variables;
				pendingBundle = new Uint8Array(await file.arrayBuffer());
			} catch (error) {
				if (error instanceof RenderError) return errorBody(c, error.code === 'limit_exceeded' ? 413 : 400, error.code, error.message);
				return errorBody(c, 400, 'invalid_options', 'the body must be multipart/form-data with "bundle" and "options"');
			}
			const previous = current;
			const controller = new AbortController();
			const job: Job = {
				id: randomUUID(),
				status: 'queued',
				progress: { stage: 'unpack', fraction: 0 },
				controller,
				startedAt: Date.now(),
				done: Promise.resolve()
			};
			current = job;
			await discard(previous);
			job.done = (async () => {
				job.status = 'running';
				// Milliseconds per renderBundle step, for the perf log.
				const steps: Record<string, number> = {};
				let step: { stage: string; at: number } | undefined;
				const mark = (stage: string): void => {
					const now = performance.now();
					if (step) steps[step.stage] = Math.round((steps[step.stage] ?? 0) + now - step.at);
					step = { stage, at: now };
				};
				lastPerf = undefined;
				const startRender = (): Promise<RenderResult> => {
					const bundle = pendingBundle!;
					pendingBundle = undefined;
					return render({
						...options.renderDefaults,
						...(engine ? { engine } : {}),
						bundle,
						output,
						...(variables ? { variables } : {}),
						limits,
						workDir,
						signal: controller.signal,
						onProgress: (progress) => {
							if (options.logPerf && progress.stage !== step?.stage) mark(progress.stage);
							job.progress = progress;
						}
					});
				};
				try {
					const result = await startRender();
					if (options.logPerf) {
						mark('done');
						const { kind } = output;
						const format = 'format' in output ? output.format : kind;
						log(`canvasforge render ${job.id} perf ${JSON.stringify({ output: `${kind}/${format}`, ms: Math.round(Date.now() - job.startedAt), steps, engine: lastPerf })}`);
					}
					job.outputPath = result.path;
					if (controller.signal.aborted) {
						await discard(job);
						job.outputPath = undefined;
						job.status = 'cancelled';
					} else {
						job.status = 'succeeded';
						job.mime = result.mime;
						job.bytes = result.bytes;
						job.warnings = result.warnings;
					}
				} catch (error) {
					if (controller.signal.aborted) {
						job.status = 'cancelled';
					} else {
						job.status = 'failed';
						// Only typed errors carry a message to the client (renderBundle keeps untyped text in `cause` and
						// replaces its own paths); anything else is internal. The details go to the log.
						job.error = error instanceof RenderError ? error.toJSON() : { code: 'render_failed', message: 'the render failed' };
						log(`canvasforge render ${job.id} failed (${job.error.code}): ${errorDetail(error)}`);
					}
				} finally {
					job.seconds = Math.round((Date.now() - job.startedAt) / 100) / 10;
				}
			})();
			return c.json({ id: job.id }, 202);
		}
	);
	app.onError((error, c) => {
		log(`canvasforge render server: ${c.req.method} ${c.req.path} failed: ${errorDetail(error)}`);
		return errorBody(c, 500, 'internal', 'internal error');
	});

	const find = (c: Context): Job | undefined => {
		const id = c.req.param('id') ?? '';
		return current && current.id === id ? current : undefined;
	};

	app.get('/render/:id', (c) => {
		const job = find(c);
		if (!job) return errorBody(c, 404, 'not_found', 'no such job');
		return c.json(publicInfo(job));
	});

	app.get('/render/:id/output', async (c) => {
		const job = find(c);
		if (!job) return errorBody(c, 404, 'not_found', 'no such job');
		if (job.status !== 'succeeded' || !job.outputPath) return errorBody(c, 409, 'not_ready', `the job is ${job.status}`);
		let handle: FileHandle;
		try {
			handle = await open(job.outputPath, 'r');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return errorBody(c, 404, 'not_found', 'no such job');
			throw error;
		}
		let stream: ReadableStream<Uint8Array>;
		try {
			stream = Readable.toWeb(handle.createReadStream()) as unknown as ReadableStream<Uint8Array>;
		} catch (error) {
			await handle.close().catch(() => undefined);
			throw error;
		}
		const extension = job.outputPath.slice(job.outputPath.lastIndexOf('.') + 1);
		return new Response(stream, {
			status: 200,
			headers: {
				'content-type': job.mime ?? 'application/octet-stream',
				...(job.bytes !== undefined ? { 'content-length': String(job.bytes) } : {}),
				'content-disposition': `attachment; filename="canvasforge-${job.id}.${extension}"`,
				'cache-control': 'no-store'
			}
		});
	});

	app.delete('/render/:id', async (c) => {
		const job = find(c);
		if (!job) return errorBody(c, 404, 'not_found', 'no such job');
		if (job.status === 'queued' || job.status === 'running') {
			job.controller.abort(new Error('cancelled by DELETE'));
			await job.done;
			return c.json(publicInfo(job));
		}
		if (current === job) current = undefined;
		await discard(job);
		return c.json({ id: job.id, status: 'deleted' });
	});

	return {
		app,
		fetch: (request) => app.fetch(request),
		async close() {
			closing = true;
			const job = current;
			if (job && (job.status === 'queued' || job.status === 'running')) {
				job.controller.abort(new Error('server closed'));
				await job.done;
			}
			if (current === job) current = undefined;
			await discard(job);
			await ownEngine?.close?.();
		}
	};
}

