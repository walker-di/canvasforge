import { CommandError, SvgSanitizeError, TemplateError } from '@canvasforge/core';
import type { WebMcpErrorResult, WebMcpSuccessResult, WebMcpToolResult } from './types.js';

/**
 * Thrown by runtime input validators when a WebMCP tool receives malformed arguments.
 */
export class WebMcpInputError extends Error {
	readonly code: string;
	readonly details?: unknown;

	constructor(message: string, details?: unknown, code = 'invalid_input') {
		super(message);
		this.name = 'WebMcpInputError';
		this.code = code;
		if (details !== undefined) this.details = details;
	}
}

/** Options for {@link reqString} and {@link optString}. */
export interface StringValidationOptions {
	readonly minLength?: number | undefined;
	readonly maxLength?: number | undefined;
	readonly trim?: boolean | undefined;
}

/** Options for {@link reqNumber}, {@link optNumber}, and {@link optInt}. */
export interface NumberValidationOptions {
	readonly min?: number | undefined;
	readonly max?: number | undefined;
	readonly integer?: boolean | undefined;
}

/** Options for {@link optStringArray}. */
export interface StringArrayValidationOptions {
	readonly minLength?: number | undefined;
	readonly maxLength?: number | undefined;
	readonly nonEmptyItems?: boolean | undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Assert that `value` is a plain JSON object (not null or array). */
export function asRecord(value: unknown, label = 'input'): Record<string, unknown> {
	if (!isPlainObject(value)) {
		throw new WebMcpInputError(`${label} must be a JSON object`, { field: label });
	}
	return value;
}

function validateStringValue(raw: unknown, key: string, opts: StringValidationOptions = {}): string {
	if (typeof raw !== 'string') {
		throw new WebMcpInputError(`"${key}" must be a string`, { field: key });
	}
	const value = opts.trim ? raw.trim() : raw;
	const min = opts.minLength ?? 1;
	if (value.length < min) {
		throw new WebMcpInputError(
			min === 1 ? `"${key}" must be a non-empty string` : `"${key}" must have length >= ${min}`,
			{ field: key }
		);
	}
	if (opts.maxLength !== undefined && value.length > opts.maxLength) {
		throw new WebMcpInputError(`"${key}" must have length <= ${opts.maxLength}`, { field: key });
	}
	return value;
}

/** Require a string property on `obj`. Defaults to non-empty (`minLength: 1`). */
export function reqString(obj: Record<string, unknown>, key: string, opts?: StringValidationOptions): string {
	if (!(key in obj) || obj[key] === undefined) {
		throw new WebMcpInputError(`"${key}" is required`, { field: key });
	}
	return validateStringValue(obj[key], key, opts);
}

/** Read an optional string property on `obj` (`undefined` when absent). */
export function optString(obj: Record<string, unknown>, key: string, opts?: StringValidationOptions): string | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	return validateStringValue(obj[key], key, opts);
}

/** Read an optional nullable string property (`null` preserved for clearing optional fields). */
export function optNullableString(
	obj: Record<string, unknown>,
	key: string,
	opts?: StringValidationOptions
): string | null | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	if (obj[key] === null) return null;
	return validateStringValue(obj[key], key, opts);
}

function validateNumberValue(raw: unknown, key: string, opts: NumberValidationOptions = {}): number {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) {
		throw new WebMcpInputError(`"${key}" must be a finite number`, { field: key });
	}
	if (opts.integer && !Number.isInteger(raw)) {
		throw new WebMcpInputError(`"${key}" must be an integer`, { field: key });
	}
	if (opts.min !== undefined && raw < opts.min) {
		throw new WebMcpInputError(`"${key}" must be >= ${opts.min}`, { field: key, min: opts.min });
	}
	if (opts.max !== undefined && raw > opts.max) {
		throw new WebMcpInputError(`"${key}" must be <= ${opts.max}`, { field: key, max: opts.max });
	}
	return raw;
}

/** Require a finite number property on `obj`. */
export function reqNumber(obj: Record<string, unknown>, key: string, opts?: NumberValidationOptions): number {
	if (!(key in obj) || obj[key] === undefined) {
		throw new WebMcpInputError(`"${key}" is required`, { field: key });
	}
	return validateNumberValue(obj[key], key, opts);
}

/** Read an optional finite number property on `obj`. */
export function optNumber(obj: Record<string, unknown>, key: string, opts?: NumberValidationOptions): number | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	return validateNumberValue(obj[key], key, opts);
}

/** Require a finite integer property on `obj`. */
export function reqInt(obj: Record<string, unknown>, key: string, opts?: Omit<NumberValidationOptions, 'integer'>): number {
	return reqNumber(obj, key, { ...opts, integer: true });
}

/** Read an optional finite integer property on `obj`. */
export function optInt(obj: Record<string, unknown>, key: string, opts?: Omit<NumberValidationOptions, 'integer'>): number | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	return validateNumberValue(obj[key], key, { ...opts, integer: true });
}

/** Read an optional nullable integer property (`null` preserved for clearing optional fields). */
export function optNullableInt(
	obj: Record<string, unknown>,
	key: string,
	opts?: Omit<NumberValidationOptions, 'integer'>
): number | null | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	if (obj[key] === null) return null;
	return validateNumberValue(obj[key], key, { ...opts, integer: true });
}

/** Read an optional boolean property on `obj`. */
export function optBoolean(obj: Record<string, unknown>, key: string): boolean | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	if (typeof obj[key] !== 'boolean') {
		throw new WebMcpInputError(`"${key}" must be a boolean`, { field: key });
	}
	return obj[key];
}

/** Read an optional nullable boolean property (`null` preserved). */
export function optNullableBoolean(obj: Record<string, unknown>, key: string): boolean | null | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	if (obj[key] === null) return null;
	if (typeof obj[key] !== 'boolean') {
		throw new WebMcpInputError(`"${key}" must be a boolean or null`, { field: key });
	}
	return obj[key];
}

/** Read an optional string enum property on `obj`. */
export function optEnum<T extends string>(obj: Record<string, unknown>, key: string, values: readonly T[]): T | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	const raw = obj[key];
	if (typeof raw !== 'string' || !(values as readonly string[]).includes(raw)) {
		throw new WebMcpInputError(`"${key}" must be one of: ${values.join(', ')}`, { field: key, allowed: values });
	}
	return raw as T;
}

/** Require a string enum property on `obj`. */
export function reqEnum<T extends string>(obj: Record<string, unknown>, key: string, values: readonly T[]): T {
	if (!(key in obj) || obj[key] === undefined) {
		throw new WebMcpInputError(`"${key}" is required`, { field: key, allowed: values });
	}
	return optEnum(obj, key, values) as T;
}

/** Read an optional nullable string enum property (`null` preserved). */
export function optNullableEnum<T extends string>(
	obj: Record<string, unknown>,
	key: string,
	values: readonly T[]
): T | null | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	if (obj[key] === null) return null;
	return optEnum(obj, key, values);
}

/** Read an optional string array property on `obj`. */
export function optStringArray(
	obj: Record<string, unknown>,
	key: string,
	opts: StringArrayValidationOptions = {}
): string[] | undefined {
	if (!(key in obj) || obj[key] === undefined) return undefined;
	const raw = obj[key];
	if (!Array.isArray(raw)) {
		throw new WebMcpInputError(`"${key}" must be an array of strings`, { field: key });
	}
	if (opts.minLength !== undefined && raw.length < opts.minLength) {
		throw new WebMcpInputError(`"${key}" must contain at least ${opts.minLength} item(s)`, { field: key });
	}
	if (opts.maxLength !== undefined && raw.length > opts.maxLength) {
		throw new WebMcpInputError(`"${key}" must contain at most ${opts.maxLength} item(s)`, { field: key });
	}
	const nonEmpty = opts.nonEmptyItems ?? true;
	const out: string[] = [];
	for (let i = 0; i < raw.length; i++) {
		const item = raw[i];
		if (typeof item !== 'string' || (nonEmpty && item.length === 0)) {
			throw new WebMcpInputError(`"${key}[${i}]" must be a ${nonEmpty ? 'non-empty ' : ''}string`, { field: `${key}[${i}]` });
		}
		out.push(item);
	}
	return out;
}

/** Build a structured success response `{ ok: true, ...data }`. */
export function ok<T extends Record<string, unknown>>(data: T): WebMcpSuccessResult<T> {
	return { ok: true, ...data };
}

/** Build a structured error response `{ ok: false, code, message, details? }`. */
export function fail(code: string, message: string, details?: unknown): WebMcpErrorResult {
	return details !== undefined ? { ok: false, code, message, details } : { ok: false, code, message };
}

/**
 * Convert any thrown CanvasForge, validation, range, or generic error into a structured {@link WebMcpErrorResult}
 * so tool `execute()` functions never leak unhandled exceptions.
 */
export function formatError(err: unknown): WebMcpErrorResult {
	if (err instanceof WebMcpInputError) {
		return fail(err.code, err.message, err.details);
	}
	if (err instanceof CommandError) {
		return fail(err.code, err.message);
	}
	if (err instanceof TemplateError) {
		return fail(err.code, err.message);
	}
	if (err instanceof SvgSanitizeError) {
		return fail(err.code, err.message);
	}
	if (err instanceof RangeError) {
		return fail('out_of_range', err.message);
	}
	if (err instanceof Error) {
		const code = 'code' in err && typeof (err as { code?: unknown }).code === 'string'
			? (err as { code: string }).code
			: 'error';
		return fail(code, err.message);
	}
	return fail('unknown_error', typeof err === 'string' ? err : 'Unknown error');
}

/**
 * Execute a tool body and catch any thrown error into {@link formatError}.
 */
export async function runTool<T extends Record<string, unknown>>(
	fn: () => Promise<WebMcpToolResult<T>> | WebMcpToolResult<T>
): Promise<WebMcpToolResult<T>> {
	try {
		return await fn();
	} catch (err) {
		return formatError(err);
	}
}
