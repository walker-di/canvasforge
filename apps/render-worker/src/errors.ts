/**
 * Errors of the render Worker. HTTP errors use the render-server's shape,
 * `{ error: { code, message } }`, and its status codes:
 *
 * | Status | Code | When |
 * |---|---|---|
 * | 400 | `invalid_options` | malformed body, job id, keys, output or variables |
 * | 401 | `unauthorized` | missing, malformed, expired or wrong `X-CF-Signature` |
 * | 404 | `not_found` | no such job or route |
 * | 405 | `method_not_allowed` | known route, other method |
 * | 409 | `conflict` | `POST /jobs` with a used `jobId` and a different request |
 * | 409 | `not_ready` | output requested before the job is `done` |
 * | 410 | `expired` | output requested after the job expired |
 * | 413 | `limit_exceeded` | body, inline bundle or `options` too large |
 * | 415 | `unsupported_media_type` | `POST /jobs` neither JSON nor multipart |
 * | 416 | `range_not_satisfiable` | `Range` outside the output |
 * | 500 | `internal` / `not_configured` | route failure / no `RENDER_SHARED_SECRET` |
 *
 * Job failures (in `GET /jobs/:id`, `status: 'failed'`) keep the
 * render-server's `RenderError` JSON (`code`, `message`, `limit`,
 * `bundleCode`, `issues`, `families`) and add the Worker's own codes
 * ({@link WorkerJobErrorCode}).
 */

/** Failure codes the Worker adds to the render-server's `RenderErrorCode`s. */
export type WorkerJobErrorCode =
	/** The bundle is not at `inputKey` in R2. */
	| 'input_missing'
	/** No container binding, no `/health` answer within `START_TIMEOUT_S`, or a replacement container still busy (429) after a lost answer. */
	| 'container_unavailable'
	/** The container stopped twice (one restart is allowed). */
	| 'container_exit'
	/** Writing the output to R2 failed three times. */
	| 'upload_failed'
	/** `JOB_TIMEOUT_S` ran out. */
	| 'timeout'
	/** The container answered with something the Worker does not understand. */
	| 'render_failed';

/** A JSON scalar. */
export type JsonLeaf = string | number | boolean | null;

/**
 * An issue or warning record of the render-server (`ValidationIssue`,
 * `RenderWarning`): flat fields of scalars or scalar arrays. Kept shallow
 * so the Durable Object RPC types stay finite.
 */
export type JsonValue = Record<string, JsonLeaf | JsonLeaf[]>;

/** A job failure as `GET /jobs/:id` reports it. */
export interface JobError {
	code: string;
	message: string;
	limit?: string;
	bundleCode?: string;
	issues?: JsonValue[];
	families?: string[];
}

/** An HTTP error with the render-server's body shape. */
export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		readonly headers: Record<string, string> = {}
	) {
		super(message);
		this.name = 'ApiError';
	}
}

/** `{ error: { code, message } }` with `status`, never cached. */
export function errorResponse(status: number, code: string, message: string, headers: Record<string, string> = {}): Response {
	return Response.json({ error: { code, message } }, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

const RENDER_ERROR_FIELDS = ['limit', 'bundleCode', 'families'] as const;

/**
 * Keep a render-server error body (`{ error: RenderError JSON }` or a job's
 * `error`) as a {@link JobError}: only known fields, strings checked, at most
 * 50 issues; anything unusable becomes `render_failed`.
 */
export function jobErrorFrom(value: unknown, fallbackMessage = 'the render failed'): JobError {
	const source = value !== null && typeof value === 'object' && 'error' in value && typeof (value as { error: unknown }).error === 'object' ? (value as { error: unknown }).error : value;
	if (source === null || typeof source !== 'object') return { code: 'render_failed', message: fallbackMessage };
	const s = source as Record<string, unknown>;
	if (typeof s.code !== 'string' || !/^[a-z_]{1,64}$/u.test(s.code) || typeof s.message !== 'string') return { code: 'render_failed', message: fallbackMessage };
	const error: JobError = { code: s.code, message: s.message.slice(0, 2000) };
	for (const field of RENDER_ERROR_FIELDS) {
		const v = s[field];
		if (field === 'families') {
			if (Array.isArray(v) && v.every((f) => typeof f === 'string')) error.families = (v as string[]).slice(0, 50);
		} else if (typeof v === 'string') {
			error[field] = v;
		}
	}
	if (Array.isArray(s.issues)) error.issues = (s.issues as JsonValue[]).slice(0, 50);
	return error;
}
