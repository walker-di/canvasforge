/**
 * Request validation of the render Worker. Pure (no Workers APIs), so a Node
 * test can check that {@link checkOutput} and {@link checkVariables} refuse
 * exactly what `@canvasforge/render-server` refuses
 * (`test/node/options-parity.test.ts`): a request the container would reject
 * gets its 400 at `POST /jobs`, before a container starts.
 */
import { FPS_VALUES } from '@canvasforge/core';
import { ApiError } from './errors.js';

/** What a job renders: the render-server's `output` option. */
export type RenderOutput =
	| { kind: 'video'; format: 'mp4' | 'webm'; fps?: number; quality?: 'draft' | 'standard' | 'high' }
	| { kind: 'image'; format: 'png' | 'jpeg'; sceneId?: string; atMs?: number; scale?: number }
	| { kind: 'svg'; sceneId?: string; atMs?: number }
	| { kind: 'pdf'; sceneIds?: string[] };

/** A validated `POST /jobs` request. */
export interface JobRequest {
	jobId: string;
	output: RenderOutput;
	variables?: Record<string, string>;
	/** R2 key of the bundle when the host uploaded it (JSON form). */
	inputKey?: string;
	/** R2 key the output is written to: `outputs/<jobId>.<ext>` by default, or a key under `outputs/<jobId>/`. */
	outputKey: string;
}

/** Largest JSON body of `POST /jobs`, and largest `options` field of the multipart form (the render-server's limit). */
export const MAX_OPTIONS_BYTES = 64 * 1024;

/**
 * Largest bundle sent inline (multipart `bundle` field). The Worker must hold
 * the whole body before it can check the signature, and an unauthenticated
 * caller can make it do so with a forged header, so the limit is a small share
 * of the 128 MB isolate memory: the body is read into one buffer (two while
 * chunks are joined when there is no Content-Length) and the bundle is a view
 * of it, so several such requests fit in one isolate at once. Larger bundles
 * (up to the render-server's 150 MiB) go through R2 (`inputKey`).
 */
export const MAX_INLINE_BUNDLE_BYTES = 8 * 1024 * 1024;

/** R2 prefix of the bundles the Worker stores from the multipart form (`inputs/<jobId>-<fingerprint>.cfz`). */
export const INPUTS_PREFIX = 'inputs/';

/** R2 prefix of the outputs: every job writes under `outputs/<jobId>`, so no two jobs share a key. */
export const OUTPUTS_PREFIX = 'outputs/';

/** Multipart framing allowed on top of {@link MAX_INLINE_BUNDLE_BYTES} + {@link MAX_OPTIONS_BYTES}. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const KEY_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/u;

/** Whether `jobId` is usable: 1-128 of `A-Z a-z 0-9 _ -`, starting with a letter or digit. */
export function isJobId(value: unknown): value is string {
	return typeof value === 'string' && JOB_ID.test(value);
}

/**
 * Whether `key` is a safe R2 key for inputs and outputs: at most 512
 * characters, `/`-separated segments of `A-Z a-z 0-9 . _ -` that do not start
 * with `.` or `-` (so no `..`, no empty segment, no leading or trailing `/`).
 */
export function isObjectKey(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && value.length <= 512 && value.split('/').every((segment) => KEY_SEGMENT.test(segment));
}

const bad = (message: string): never => {
	throw new ApiError(400, 'invalid_options', message);
};

/** Same checks, in the same order and with the same messages, as render-server `checkOutput`. */
export function checkOutput(output: unknown): RenderOutput {
	if (output === null || typeof output !== 'object') return bad('output must be an object');
	const o = output as Record<string, unknown>;
	const optionalString = (key: string): void => {
		if (o[key] !== undefined && (typeof o[key] !== 'string' || o[key] === '')) bad(`output.${key} must be a non-empty string`);
	};
	const optionalTime = (): void => {
		if (o.atMs !== undefined && (typeof o.atMs !== 'number' || !Number.isFinite(o.atMs) || o.atMs < 0)) bad('output.atMs must be a finite number >= 0');
	};
	switch (o.kind) {
		case 'video':
			if (o.format !== 'mp4' && o.format !== 'webm') bad(`output.format must be 'mp4' or 'webm'`);
			if (o.fps !== undefined && !(FPS_VALUES as readonly unknown[]).includes(o.fps)) bad(`output.fps must be one of ${FPS_VALUES.join(', ')}`);
			if (o.quality !== undefined && o.quality !== 'draft' && o.quality !== 'standard' && o.quality !== 'high') bad(`output.quality must be 'draft', 'standard' or 'high'`);
			break;
		case 'image':
			if (o.format !== 'png' && o.format !== 'jpeg') bad(`output.format must be 'png' or 'jpeg'`);
			optionalString('sceneId');
			optionalTime();
			if (o.scale !== undefined && (typeof o.scale !== 'number' || !Number.isFinite(o.scale) || o.scale <= 0 || o.scale > 8)) bad('output.scale must be a number in (0, 8]');
			break;
		case 'svg':
			optionalString('sceneId');
			optionalTime();
			break;
		case 'pdf':
			if (o.sceneIds !== undefined && (!Array.isArray(o.sceneIds) || o.sceneIds.length === 0 || o.sceneIds.some((id) => typeof id !== 'string' || id === ''))) {
				bad('output.sceneIds must be a non-empty array of scene ids');
			}
			break;
		default:
			bad(`output.kind must be 'video', 'image', 'svg' or 'pdf'`);
	}
	return output as RenderOutput;
}

/** Same check as render-server `checkVariables`: an object of strings, or absent. */
export function checkVariables(variables: unknown): Record<string, string> | undefined {
	if (variables === undefined) return undefined;
	if (variables === null || typeof variables !== 'object' || Array.isArray(variables) || Object.values(variables).some((value) => typeof value !== 'string')) {
		throw new ApiError(400, 'invalid_options', 'variables must be an object of strings');
	}
	return variables as Record<string, string>;
}

const EXTENSIONS = { mp4: 'mp4', webm: 'webm', png: 'png', jpeg: 'jpg', svg: 'svg', pdf: 'pdf' } as const;

/** File extension of an output (`jpeg` → `jpg`). */
export function outputExtension(output: RenderOutput): string {
	if (output.kind === 'svg') return EXTENSIONS.svg;
	if (output.kind === 'pdf') return EXTENSIONS.pdf;
	return EXTENSIONS[output.format];
}

/** The output key of a job that names none: `outputs/<jobId>.<ext>`. */
export function defaultOutputKey(jobId: string, output: RenderOutput): string {
	return `${OUTPUTS_PREFIX}${jobId}.${outputExtension(output)}`;
}

function parseJson(text: string, what: string): Record<string, unknown> {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return bad(`${what} is not valid JSON`);
	}
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return bad(`${what} must be a JSON object`);
	return value as Record<string, unknown>;
}

/**
 * Validate the job fields shared by both request forms. `allowInputKey`:
 * the JSON form names the bundle by `inputKey`; the multipart form carries it.
 */
export function checkJobFields(fields: Record<string, unknown>, allowInputKey: boolean): JobRequest {
	const { jobId, output, variables, inputKey, outputKey, ...rest } = fields;
	const unknown = Object.keys(rest);
	if (unknown.length > 0) bad(`unknown field ${JSON.stringify(unknown[0])}`);
	if (!isJobId(jobId)) bad('jobId must be 1-128 characters of A-Z, a-z, 0-9, "_" or "-", starting with a letter or digit');
	const checkedOutput = checkOutput(output);
	const checkedVariables = checkVariables(variables);
	if (allowInputKey) {
		if (!isObjectKey(inputKey)) bad('inputKey must be an R2 key of "/"-separated segments of A-Z, a-z, 0-9, ".", "_" or "-" (at most 512 characters)');
		// The Worker writes and deletes under these prefixes; a host object there could be overwritten or deleted.
		if ((inputKey as string).startsWith(INPUTS_PREFIX) || (inputKey as string).startsWith(OUTPUTS_PREFIX)) bad(`inputKey must not be under "${INPUTS_PREFIX}" or "${OUTPUTS_PREFIX}" (the Worker writes and deletes there)`);
	} else if (inputKey !== undefined) {
		bad('inputKey is only allowed in the JSON form (the multipart form carries the bundle)');
	}
	const id = jobId as string;
	if (outputKey !== undefined) {
		if (!isObjectKey(outputKey)) bad('outputKey must be an R2 key of "/"-separated segments of A-Z, a-z, 0-9, ".", "_" or "-" (at most 512 characters)');
		// Each job owns the keys under outputs/<jobId>/ (jobIds are unique, one Durable Object each), so expiry and cancel
		// only ever delete this job's own object, and no other job can overwrite it.
		if (outputKey !== defaultOutputKey(id, checkedOutput) && !(outputKey as string).startsWith(`${OUTPUTS_PREFIX}${id}/`)) {
			bad(`outputKey must be under "${OUTPUTS_PREFIX}<jobId>/" (each job owns its own output keys)`);
		}
	}
	return {
		jobId: id,
		output: checkedOutput,
		...(checkedVariables !== undefined ? { variables: checkedVariables } : {}),
		...(allowInputKey ? { inputKey: inputKey as string } : {}),
		outputKey: (outputKey as string | undefined) ?? defaultOutputKey(id, checkedOutput)
	};
}

/** Parse the JSON form of `POST /jobs`: `{ jobId, inputKey, output, variables?, outputKey? }`. */
export function parseJsonJob(text: string): JobRequest {
	return checkJobFields(parseJson(text, 'the body'), true);
}

/** Parse the `options` field of the multipart form: `{ jobId, output, variables?, outputKey? }`. */
export function parseMultipartOptions(raw: unknown): JobRequest {
	if (typeof raw !== 'string') return bad('the "options" field must be a JSON string');
	if (raw.length > MAX_OPTIONS_BYTES || new TextEncoder().encode(raw).length > MAX_OPTIONS_BYTES) {
		throw new ApiError(413, 'limit_exceeded', `the "options" field is larger than ${MAX_OPTIONS_BYTES} bytes`);
	}
	return checkJobFields(parseJson(raw, 'the "options" field'), false);
}

/** Canonical JSON (sorted keys), so equal requests give equal fingerprints. */
export function canonicalJson(value: unknown): string {
	if (value === null || typeof value !== 'object') return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	const entries = Object.entries(value as Record<string, unknown>)
		.filter(([, v]) => v !== undefined)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}
