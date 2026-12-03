/**
 * `canvasforge-render`: the reference Cloudflare deployment of the render
 * server (plan section 2.12, D12-D14, CF-406).
 *
 * | Route | Body | Result |
 * |---|---|---|
 * | `POST /jobs` | JSON `{ jobId, inputKey, output, variables?, outputKey? }`, or multipart `bundle` + `options` (`{ jobId, output, variables?, outputKey? }`) | 202 `JobInfo` (new), 200 `JobInfo` (same request again), 409 `conflict` |
 * | `GET /jobs/:jobId` | - | 200 `JobInfo` |
 * | `GET /jobs/:jobId/output` | - | the output from R2 (`Range` supported; 409 until `done`, 410 once `expired`) |
 * | `DELETE /jobs/:jobId` | - | 200 `JobInfo` (`cancelled`, or unchanged when already finished) |
 * | `GET /health` | - | `{ ok: true }` (unsigned) |
 *
 * Every `/jobs` request carries `X-CF-Signature` (see `@canvasforge/core`
 * `signRenderRequest`); the body is read (bounded) and hashed before anything
 * else happens.
 */
import { RENDER_SIGNATURE_HEADER, RENDER_SIGNATURE_TOLERANCE_S, bodySha256Hex, parseRenderSignature, verifyRenderSignature } from '@canvasforge/core';
import type { Env } from './env.js';
import { ApiError, errorResponse } from './errors.js';
import { MAX_INLINE_BUNDLE_BYTES, MAX_OPTIONS_BYTES, MULTIPART_OVERHEAD_BYTES, canonicalJson, isJobId, parseJsonJob, parseMultipartOptions, type JobRequest } from './options.js';
import type { CreateJobInput, CreateJobResult, RenderJob } from './render-job.js';
import { parseMultipart } from './multipart.js';
import { isActive } from './state.js';
import { parseRange } from './streams.js';

export { RenderJob } from './render-job.js';
export type { CreateJobInput, CreateJobResult, JobInfo, JobProgress } from './render-job.js';
export type { JobStatus } from './state.js';

const JSON_TYPE = /^application\/json\s*(?:;|$)/iu;
const MULTIPART_TYPE = /^multipart\/form-data\s*;/iu;

/**
 * Read a body of at most `max` bytes (Content-Length checked first, chunked
 * bodies counted). With a Content-Length the body is read straight into one
 * buffer of that size, so it exists once; without one the chunks are joined at
 * the end.
 */
async function readBody(request: Request, max: number): Promise<Uint8Array> {
	const tooLarge = (): ApiError => new ApiError(413, 'limit_exceeded', `the request is larger than ${max} bytes`);
	const declaredHeader = request.headers.get('content-length');
	const declared = declaredHeader !== null && /^\d+$/u.test(declaredHeader) ? Number(declaredHeader) : null;
	if (declared !== null && declared > max) throw tooLarge();
	if (!request.body) return new Uint8Array(0);
	const reader = request.body.getReader();
	const fail = async (error: ApiError): Promise<never> => {
		await reader.cancel().catch(() => undefined);
		throw error;
	};
	if (declared !== null) {
		const body = new Uint8Array(declared);
		let filled = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (filled + value.length > declared) return fail(new ApiError(400, 'invalid_options', 'the body is longer than its Content-Length'));
			body.set(value, filled);
			filled += value.length;
		}
		if (filled !== declared) throw new ApiError(400, 'invalid_options', 'the body is shorter than its Content-Length');
		return body;
	}
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.length;
		if (total > max) return fail(tooLarge());
		chunks.push(value);
	}
	const body = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		body.set(chunk, offset);
		offset += chunk.length;
	}
	return body;
}

function secrets(env: Env): string[] {
	return [env.RENDER_SHARED_SECRET, env.RENDER_SHARED_SECRET_PREVIOUS].filter((s): s is string => typeof s === 'string' && s.length > 0);
}

const unauthorized = (): ApiError => new ApiError(401, 'unauthorized', `a valid ${RENDER_SIGNATURE_HEADER} header is required`);

/**
 * Check the signature: header shape and time first (no body read for a stale
 * or malformed header), then the body is read within `maxBody` and the HMAC
 * checked. Returns the body.
 *
 * The pre-checks need no secret: anyone can send a fresh, well-formed header
 * and make the Worker read and hash up to `maxBody` before the 401 (the HMAC
 * covers the body hash, so it cannot be checked earlier). `maxBody` is
 * therefore the per-request memory an unauthenticated caller can cost: 64 KiB
 * for JSON, {@link MAX_INLINE_BUNDLE_BYTES} plus framing for multipart.
 */
async function authenticate(request: Request, env: Env, path: string, maxBody: number): Promise<Uint8Array> {
	const keys = secrets(env);
	if (keys.length === 0) throw new ApiError(500, 'not_configured', 'RENDER_SHARED_SECRET is not set');
	const header = request.headers.get(RENDER_SIGNATURE_HEADER);
	const parsed = header ? parseRenderSignature(header) : null;
	const nowS = Math.floor(Date.now() / 1000);
	if (!parsed || Math.abs(nowS - parsed.timestamp) > RENDER_SIGNATURE_TOLERANCE_S) throw unauthorized();
	const body = await readBody(request, maxBody);
	const verdict = await verifyRenderSignature({ secret: keys, header, method: request.method, path, body, now: nowS });
	if (!verdict.ok) throw unauthorized();
	return body;
}

function stub(env: Env, jobId: string): DurableObjectStub<RenderJob> {
	return env.RENDER_JOB.get(env.RENDER_JOB.idFromName(jobId));
}

function json(value: unknown, status = 200): Response {
	return Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
}

/** The job fingerprint: SHA-256 of the canonical request (input identity, output key, output, variables). */
async function fingerprint(job: JobRequest, input: string): Promise<string> {
	return bodySha256Hex(canonicalJson({ input, outputKey: job.outputKey, output: job.output, variables: job.variables ?? {} }));
}

async function createJob(request: Request, env: Env, path: string): Promise<Response> {
	const type = request.headers.get('content-type') ?? '';
	if (JSON_TYPE.test(type)) {
		const body = await authenticate(request, env, path, MAX_OPTIONS_BYTES);
		const job = parseJsonJob(new TextDecoder().decode(body));
		const input: CreateJobInput = {
			jobId: job.jobId,
			fingerprint: await fingerprint(job, `key:${job.inputKey!}`),
			inputKey: job.inputKey!,
			inputOwned: false,
			outputKey: job.outputKey,
			output: job.output,
			...(job.variables ? { variables: job.variables } : {})
		};
		const result = await stub(env, job.jobId).create(input);
		return result.outcome === 'conflict' ? conflict() : json(result.job, result.outcome === 'created' ? 202 : 200);
	}
	if (MULTIPART_TYPE.test(type)) {
		const body = await authenticate(request, env, path, MAX_INLINE_BUNDLE_BYTES + MAX_OPTIONS_BYTES + MULTIPART_OVERHEAD_BYTES);
		// Parsed in place: the bundle is a view of `body`, never copied (Workers have 128 MB per isolate).
		const parts = parseMultipart(body, type);
		if (!parts) throw new ApiError(400, 'invalid_options', 'the body must be multipart/form-data with "bundle" and "options"');
		if (parts.some((part) => part.name !== 'bundle' && part.name !== 'options')) throw new ApiError(400, 'invalid_options', 'the form may only hold the fields "bundle" and "options"');
		const bundles = parts.filter((part) => part.name === 'bundle');
		const options = parts.filter((part) => part.name === 'options');
		if (bundles.length !== 1 || options.length !== 1) throw new ApiError(400, 'invalid_options', 'the form needs exactly one "bundle" and one "options"');
		const optionsPart = options[0]!;
		const job = parseMultipartOptions(optionsPart.filename === undefined ? new TextDecoder().decode(optionsPart.data) : null);
		const file = bundles[0]!;
		if (file.filename === undefined) throw new ApiError(400, 'invalid_options', 'the "bundle" field must be a file');
		if (file.data.length > MAX_INLINE_BUNDLE_BYTES) throw new ApiError(413, 'limit_exceeded', `the inline bundle is ${file.data.length} bytes (max ${MAX_INLINE_BUNDLE_BYTES}); upload it to the bucket and send inputKey`);
		const bytes = file.data;
		const bundleHash = await bodySha256Hex(bytes);
		const id = stub(env, job.jobId);
		const print = await fingerprint(job, `sha256:${bundleHash}`);
		// Seen before: answer without writing the bundle again.
		const known = await id.lookup(print);
		if (known) return known.outcome === 'conflict' ? conflict() : json(known.job, 200);
		// The key names the request, so two different requests racing for one jobId never overwrite each other's bundle.
		const inputKey = `inputs/${job.jobId}-${print.slice(0, 16)}.cfz`;
		await env.RENDERS.put(inputKey, bytes, { httpMetadata: { contentType: 'application/zip' }, sha256: bundleHash });
		let result: CreateJobResult;
		try {
			result = await id.create({
				jobId: job.jobId,
				fingerprint: print,
				inputKey,
				inputOwned: true,
				outputKey: job.outputKey,
				output: job.output,
				...(job.variables ? { variables: job.variables } : {})
			});
		} catch (error) {
			await env.RENDERS.delete(inputKey).catch(() => undefined);
			throw error;
		}
		if (result.outcome === 'conflict') {
			await env.RENDERS.delete(inputKey);
			return conflict();
		}
		if (result.outcome === 'existing' && !isActive(result.job.status)) {
			await env.RENDERS.delete(inputKey).catch(() => undefined);
		}
		return json(result.job, result.outcome === 'created' ? 202 : 200);
	}
	throw new ApiError(415, 'unsupported_media_type', 'POST /jobs takes application/json or multipart/form-data');
}

const conflict = (): Response => errorResponse(409, 'conflict', 'this jobId belongs to a different request');

async function output(request: Request, env: Env, jobId: string): Promise<Response> {
	const job = await stub(env, jobId).status();
	if (!job) throw new ApiError(404, 'not_found', 'no such job');
	if (job.status === 'expired') throw new ApiError(410, 'expired', 'the output has expired');
	if (job.status !== 'done') throw new ApiError(409, 'not_ready', `the job is ${job.status}`);
	const head = await env.RENDERS.head(job.outputKey);
	if (!head) throw new ApiError(410, 'expired', 'the output is no longer in the bucket');
	const range = parseRange(request.headers.get('range'), head.size);
	const headers: Record<string, string> = {
		'content-type': head.httpMetadata?.contentType ?? job.mime ?? 'application/octet-stream',
		'accept-ranges': 'bytes',
		etag: head.httpEtag,
		'cache-control': 'private, no-store',
		'content-disposition': `attachment; filename="${job.outputKey.slice(job.outputKey.lastIndexOf('/') + 1)}"`
	};
	if (range === 'unsatisfiable') return errorResponse(416, 'range_not_satisfiable', 'the range is outside the output', { 'content-range': `bytes */${head.size}` });
	const object = await env.RENDERS.get(job.outputKey, range ? { range: { offset: range.offset, length: range.length } } : undefined);
	if (!object) throw new ApiError(410, 'expired', 'the output is no longer in the bucket');
	if (range) {
		return new Response(object.body, {
			status: 206,
			headers: { ...headers, 'content-length': String(range.length), 'content-range': `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}` }
		});
	}
	return new Response(object.body, { status: 200, headers: { ...headers, 'content-length': String(head.size) } });
}

function methodNotAllowed(allow: string): ApiError {
	return new ApiError(405, 'method_not_allowed', `allowed: ${allow}`, { allow });
}

/** Route one request (exported for tests). */
export async function handle(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url);
	const path = url.pathname + url.search;
	const segments = url.pathname.split('/').slice(1);
	if (url.pathname === '/health') return request.method === 'GET' ? json({ ok: true }) : errorResponse(405, 'method_not_allowed', 'allowed: GET', { allow: 'GET' });
	if (segments[0] !== 'jobs') throw new ApiError(404, 'not_found', 'no such route');
	if (segments.length === 1) {
		if (request.method !== 'POST') throw methodNotAllowed('POST');
		return createJob(request, env, path);
	}
	let jobId = '';
	try {
		jobId = decodeURIComponent(segments[1] ?? '');
	} catch {
		// A malformed escape is no job id; isJobId('') refuses it below.
	}
	if (segments.length === 2) {
		if (request.method !== 'GET' && request.method !== 'DELETE') throw methodNotAllowed('GET, DELETE');
		await authenticate(request, env, path, 0);
		if (!isJobId(jobId)) throw new ApiError(404, 'not_found', 'no such job');
		const job = request.method === 'GET' ? await stub(env, jobId).status() : await stub(env, jobId).cancel();
		if (!job) throw new ApiError(404, 'not_found', 'no such job');
		return json(job);
	}
	if (segments.length === 3 && segments[2] === 'output') {
		if (request.method !== 'GET') throw methodNotAllowed('GET');
		await authenticate(request, env, path, 0);
		if (!isJobId(jobId)) throw new ApiError(404, 'not_found', 'no such job');
		return output(request, env, jobId);
	}
	throw new ApiError(404, 'not_found', 'no such route');
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		try {
			return await handle(request, env);
		} catch (error) {
			if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message, error.headers);
			console.error(`canvasforge render worker: ${request.method} ${new URL(request.url).pathname} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
			return errorResponse(500, 'internal', 'internal error');
		}
	}
} satisfies ExportedHandler<Env>;
