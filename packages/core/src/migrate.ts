import { parseDocument, type ParseResult, type ValidationIssue } from './schema.js';
import { SCHEMA_VERSION, type CFDocument } from './types.js';

/**
 * One schema migration: a pure function from a document at one version to
 * the same document at the next version.
 *
 * It receives a private deep copy (`structuredClone`) of the document, so it
 * may mutate and return its argument or build a new object. It must return a
 * plain object (not an array or `null`). It does not need to set
 * `schemaVersion`: the runner stamps the step's `to` on the result.
 */
export type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

/** A registry entry: the version a migration produces, and the migration. */
export interface MigrationStep {
	/** Version the migrated document is at after this step. */
	to: string;
	migrate: Migration;
}

/** Maximum number of migration steps `migrate` follows before giving up. */
export const MAX_MIGRATION_STEPS = 32;

/**
 * Registered migrations, keyed by the version they migrate FROM.
 *
 * Empty in schema `1.0`: `1.0` is the first published version, so no older
 * document exists yet. A future version adds `{ '1.0': { to: '1.1', migrate } }`
 * and bumps `SCHEMA_VERSION`. Frozen; pass a custom registry to `migrate` to
 * test chains.
 */
export const MIGRATIONS: Readonly<Record<string, MigrationStep>> = Object.freeze({});

function failure(message: string): { ok: false; issues: ValidationIssue[] } {
	return { ok: false, issues: [{ path: 'schemaVersion', message }] };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Message of a thrown value; never throws (a hostile `toString` or `message` getter gives `unknown error`). */
function describeError(error: unknown): string {
	try {
		return error instanceof Error ? String(error.message) : String(error);
	} catch {
		return 'unknown error';
	}
}

/** Short description of a non-string `schemaVersion`; never throws (no `JSON.stringify`). */
function describeValue(value: unknown): string {
	if (typeof value === 'bigint') return `${value}n`;
	if (typeof value === 'symbol') return value.toString();
	if (typeof value === 'function') return 'a function';
	if (Array.isArray(value)) return 'an array';
	if (typeof value === 'object' && value !== null) return 'an object';
	return String(value);
}

/**
 * Bring a raw document of any known schema version up to `SCHEMA_VERSION`.
 *
 * - Already current: returns `ok` with the input object itself (same
 *   reference, not copied, not validated).
 * - Otherwise follows `registry[version].to` from `raw.schemaVersion` until it
 *   reaches `SCHEMA_VERSION`. The input is deep-copied with `structuredClone`
 *   once before the first step and is never mutated; each step's output is
 *   shallow-copied and stamped with `schemaVersion = step.to`.
 * - Registry lookups use own properties only, so `"constructor"` or
 *   `"__proto__"` never resolve to a migration.
 * - Never throws. Every failure is a single issue with path `schemaVersion`:
 *   a non-object input (including arrays and `null`), a missing, unreadable
 *   (throwing getter) or non-string `schemaVersion` (BigInt, Symbol and
 *   circular values included), a malformed registry entry (`null`, a
 *   primitive, or missing `to`/`migrate`), a version with no migration (at the start or part-way
 *   along the chain), a cycle, a step that throws or returns a non-object,
 *   an input `structuredClone` cannot copy (or a runtime without it), or a chain longer than
 *   `MAX_MIGRATION_STEPS` steps.
 *
 * The result is not validated; use `parseAnyVersion` for that.
 */
export function migrate(
	raw: unknown,
	registry: Readonly<Record<string, MigrationStep>> = MIGRATIONS
): ParseResult<Record<string, unknown>> {
	if (!isPlainRecord(raw)) return failure('expected a document object');
	let start: unknown;
	try {
		start = raw.schemaVersion;
	} catch (error) {
		return failure(`schemaVersion cannot be read: ${describeError(error)}`);
	}
	if (start === undefined) return failure('missing schemaVersion');
	if (typeof start !== 'string') return failure(`schemaVersion must be a string, got ${describeValue(start)}`);
	if (start === SCHEMA_VERSION) return { ok: true, value: raw };

	// `structuredClone` is in every supported runtime (browsers, Node 18+, Workers) but not in the ES lib typings.
	const clone = (globalThis as { structuredClone?: <T>(value: T) => T }).structuredClone;
	if (typeof clone !== 'function') return failure('document cannot be copied for migration: structuredClone is not available');
	let current: Record<string, unknown>;
	try {
		current = clone(raw);
	} catch (error) {
		return failure(`document cannot be copied for migration: ${describeError(error)}`);
	}

	let version: string = start;
	const visited = new Set<string>();
	for (let step = 0; step < MAX_MIGRATION_STEPS; step++) {
		visited.add(version);
		const entry: unknown = Object.prototype.hasOwnProperty.call(registry, version) ? registry[version] : undefined;
		if (entry === undefined) {
			return failure(
				version === start
					? `unsupported schemaVersion ${JSON.stringify(start)}; no migration to "${SCHEMA_VERSION}"`
					: `migration chain from ${JSON.stringify(start)} stops at ${JSON.stringify(version)}; no migration to "${SCHEMA_VERSION}"`
			);
		}
		if (!isPlainRecord(entry) || typeof entry.to !== 'string' || typeof entry.migrate !== 'function') {
			return failure(`migration from ${JSON.stringify(version)} is malformed`);
		}
		const step = entry as unknown as MigrationStep;
		if (visited.has(step.to)) {
			return failure(`migration cycle: ${JSON.stringify(version)} migrates back to ${JSON.stringify(step.to)}`);
		}
		let output: unknown;
		try {
			output = step.migrate(current);
		} catch (error) {
			return failure(`migration ${JSON.stringify(version)} -> ${JSON.stringify(step.to)} failed: ${describeError(error)}`);
		}
		if (!isPlainRecord(output)) {
			return failure(`migration ${JSON.stringify(version)} -> ${JSON.stringify(step.to)} did not return an object`);
		}
		current = { ...output, schemaVersion: step.to };
		version = step.to;
		if (version === SCHEMA_VERSION) return { ok: true, value: current };
	}
	return failure(`migration chain from ${JSON.stringify(start)} exceeds ${MAX_MIGRATION_STEPS} steps`);
}

/**
 * Validate a document of any known schema version: `migrate` (with the
 * built-in `MIGRATIONS`) and then `parseDocument`. Never throws; returns the
 * migration issue or every validation issue. `parseDocument` itself stays
 * strict and only accepts `SCHEMA_VERSION`.
 */
export function parseAnyVersion(raw: unknown): ParseResult<CFDocument> {
	const migrated = migrate(raw);
	return migrated.ok ? parseDocument(migrated.value) : migrated;
}
