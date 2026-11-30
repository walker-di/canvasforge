import { describe, expect, it, vi } from 'vitest';
import {
	MAX_MIGRATION_STEPS,
	MIGRATIONS,
	SCHEMA_VERSION,
	migrate,
	parseAnyVersion,
	parseDocument,
	type MigrationStep
} from '../src/index.js';
import { doc, scene } from './helpers.js';

type Registry = Record<string, MigrationStep>;

function issuesOf(result: ReturnType<typeof migrate>): string[] {
	return result.ok ? [] : result.issues.map((issue) => `${issue.path}: ${issue.message}`);
}

/** A 0.8 document: `name` instead of `title`, no `audioTracks`. */
function legacy(): Record<string, unknown> {
	const current = doc([scene('s1', 1000)]) as unknown as Record<string, unknown>;
	const { title, audioTracks: _audioTracks, ...rest } = current;
	return { ...rest, schemaVersion: '0.8', name: title };
}

const chain: Registry = {
	'0.8': {
		to: '0.9',
		migrate: (raw) => {
			const { name, ...rest } = raw;
			return { ...rest, title: name };
		}
	},
	'0.9': {
		to: SCHEMA_VERSION,
		migrate: (raw) => ({ ...raw, audioTracks: [] })
	}
};

describe('MIGRATIONS', () => {
	it('is empty and frozen in 1.0', () => {
		expect(Object.keys(MIGRATIONS)).toEqual([]);
		expect(Object.isFrozen(MIGRATIONS)).toBe(true);
		expect(MAX_MIGRATION_STEPS).toBe(32);
	});
});

describe('migrate', () => {
	it('returns the same object when already current', () => {
		const input = doc([scene('s1', 1000)]);
		const result = migrate(input);
		expect(result.ok).toBe(true);
		expect(result.ok && result.value).toBe(input);
	});

	it('does not validate a current document', () => {
		const input = { schemaVersion: SCHEMA_VERSION, anything: 1 };
		expect(migrate(input)).toEqual({ ok: true, value: input });
	});

	it('follows a chain to SCHEMA_VERSION, stamping each step version', () => {
		const seen: unknown[] = [];
		const registry: Registry = {
			'0.8': { to: '0.9', migrate: (raw) => (seen.push(raw.schemaVersion), chain['0.8']!.migrate(raw)) },
			'0.9': { to: SCHEMA_VERSION, migrate: (raw) => (seen.push(raw.schemaVersion), chain['0.9']!.migrate(raw)) }
		};
		const input = legacy();
		const result = migrate(input, registry);
		expect(seen).toEqual(['0.8', '0.9']);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.schemaVersion).toBe(SCHEMA_VERSION);
		expect(result.value.title).toBe('Test');
		expect('name' in result.value).toBe(false);
		expect(result.value).toEqual(doc([scene('s1', 1000)]));
		expect(parseDocument(result.value).ok).toBe(true);
	});

	it('never mutates the input, even when a step mutates its argument', () => {
		const input = legacy();
		const before = structuredClone(input);
		const registry: Registry = {
			'0.8': {
				to: SCHEMA_VERSION,
				migrate: (raw) => {
					delete raw.name;
					(raw.scenes as { durationMs: number }[])[0]!.durationMs = 5;
					raw.title = 'x';
					raw.audioTracks = [];
					return raw;
				}
			}
		};
		const result = migrate(input, registry);
		expect(result.ok).toBe(true);
		expect(input).toEqual(before);
		expect(result.ok && result.value).not.toBe(input);
	});

	it('stamps the version even when the step forgets or lies', () => {
		const registry: Registry = { '0.9': { to: SCHEMA_VERSION, migrate: (raw) => ({ ...raw, schemaVersion: 'bogus' }) } };
		const result = migrate({ schemaVersion: '0.9', a: 1 }, registry);
		expect(result).toEqual({ ok: true, value: { schemaVersion: SCHEMA_VERSION, a: 1 } });
	});

	it.each([
		[null, 'schemaVersion: expected a document object'],
		[undefined, 'schemaVersion: expected a document object'],
		['1.0', 'schemaVersion: expected a document object'],
		[42, 'schemaVersion: expected a document object'],
		[[{ schemaVersion: '1.0' }], 'schemaVersion: expected a document object'],
		[{}, 'schemaVersion: missing schemaVersion'],
		[{ schemaVersion: 1 }, 'schemaVersion: schemaVersion must be a string, got 1'],
		[{ schemaVersion: null }, 'schemaVersion: schemaVersion must be a string, got null'],
		[{ schemaVersion: '2.0' }, 'schemaVersion: unsupported schemaVersion "2.0"; no migration to "1.0"'],
		[{ schemaVersion: '' }, 'schemaVersion: unsupported schemaVersion ""; no migration to "1.0"']
	])('rejects %j', (input, message) => {
		expect(issuesOf(migrate(input, chain))).toEqual([message]);
	});

	it('ignores inherited registry keys', () => {
		for (const version of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
			expect(issuesOf(migrate({ schemaVersion: version }, chain))).toEqual([
				`schemaVersion: unsupported schemaVersion "${version}"; no migration to "1.0"`
			]);
		}
	});

	it('rejects a chain that stops before SCHEMA_VERSION', () => {
		const registry: Registry = { '0.8': { to: '0.9', migrate: (raw) => raw } };
		expect(issuesOf(migrate({ schemaVersion: '0.8' }, registry))).toEqual([
			'schemaVersion: migration chain from "0.8" stops at "0.9"; no migration to "1.0"'
		]);
	});

	it('rejects cycles, including a self-loop', () => {
		const loop: Registry = {
			a: { to: 'b', migrate: (raw) => raw },
			b: { to: 'c', migrate: (raw) => raw },
			c: { to: 'a', migrate: (raw) => raw }
		};
		expect(issuesOf(migrate({ schemaVersion: 'a' }, loop))).toEqual(['schemaVersion: migration cycle: "c" migrates back to "a"']);
		const self: Registry = { x: { to: 'x', migrate: (raw) => raw } };
		expect(issuesOf(migrate({ schemaVersion: 'x' }, self))).toEqual(['schemaVersion: migration cycle: "x" migrates back to "x"']);
	});

	it('reports a step that throws, with its message', () => {
		const registry: Registry = {
			'0.9': {
				to: SCHEMA_VERSION,
				migrate: () => {
					throw new Error('boom');
				}
			}
		};
		expect(issuesOf(migrate({ schemaVersion: '0.9' }, registry))).toEqual([
			'schemaVersion: migration "0.9" -> "1.0" failed: boom'
		]);
		const throwsString: Registry = {
			'0.9': {
				to: SCHEMA_VERSION,
				migrate: () => {
					throw 'plain';
				}
			}
		};
		expect(issuesOf(migrate({ schemaVersion: '0.9' }, throwsString))).toEqual([
			'schemaVersion: migration "0.9" -> "1.0" failed: plain'
		]);
	});

	it.each([[null], [undefined], [[1]], ['doc'], [7]])('reports a step that returns %j', (output) => {
		const registry: Registry = { '0.9': { to: SCHEMA_VERSION, migrate: () => output as unknown as Record<string, unknown> } };
		expect(issuesOf(migrate({ schemaVersion: '0.9' }, registry))).toEqual([
			'schemaVersion: migration "0.9" -> "1.0" did not return an object'
		]);
	});

	it('reports a malformed registry entry', () => {
		const registry = { '0.9': { to: 1, migrate: (raw: Record<string, unknown>) => raw } } as unknown as Registry;
		expect(issuesOf(migrate({ schemaVersion: '0.9' }, registry))).toEqual(['schemaVersion: migration from "0.9" is malformed']);
	});

	it('reports an input structuredClone cannot copy', () => {
		const result = migrate({ schemaVersion: '0.9', fn: () => 1 }, chain);
		expect(result.ok).toBe(false);
		expect(!result.ok && result.issues[0]!.path).toBe('schemaVersion');
		expect(!result.ok && result.issues[0]!.message.startsWith('document cannot be copied for migration: ')).toBe(true);
	});

	it('reports a runtime without structuredClone', () => {
		vi.stubGlobal('structuredClone', undefined);
		try {
			expect(issuesOf(migrate({ schemaVersion: '0.9' }, chain))).toEqual([
				'schemaVersion: document cannot be copied for migration: structuredClone is not available'
			]);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	function linear(steps: number): Registry {
		const registry: Registry = {};
		for (let index = 0; index < steps; index++) {
			registry[`v${index}`] = {
				to: index === steps - 1 ? SCHEMA_VERSION : `v${index + 1}`,
				migrate: (raw) => ({ ...raw, count: ((raw.count as number | undefined) ?? 0) + 1 })
			};
		}
		return registry;
	}

	it(`follows exactly ${MAX_MIGRATION_STEPS} steps`, () => {
		const result = migrate({ schemaVersion: 'v0' }, linear(MAX_MIGRATION_STEPS));
		expect(result).toEqual({ ok: true, value: { schemaVersion: SCHEMA_VERSION, count: MAX_MIGRATION_STEPS } });
	});

	it(`rejects a chain of ${MAX_MIGRATION_STEPS + 1} steps`, () => {
		expect(issuesOf(migrate({ schemaVersion: 'v0' }, linear(MAX_MIGRATION_STEPS + 1)))).toEqual([
			'schemaVersion: migration chain from "v0" exceeds 32 steps'
		]);
	});

	it('uses the built-in MIGRATIONS by default', () => {
		expect(issuesOf(migrate({ schemaVersion: '0.9' }))).toEqual([
			'schemaVersion: unsupported schemaVersion "0.9"; no migration to "1.0"'
		]);
	});
});

describe('parseAnyVersion', () => {
	it('parses a current document like parseDocument', () => {
		const input = doc([scene('s1', 1000)]);
		expect(parseAnyVersion(input)).toEqual(parseDocument(input));
		expect(parseAnyVersion(input).ok).toBe(true);
	});

	it('returns the migration issue for an unknown version', () => {
		expect(parseAnyVersion({ ...doc([scene('s1', 1000)]), schemaVersion: '2.0' })).toEqual({
			ok: false,
			issues: [{ path: 'schemaVersion', message: 'unsupported schemaVersion "2.0"; no migration to "1.0"' }]
		});
		expect(parseAnyVersion(null)).toEqual({ ok: false, issues: [{ path: 'schemaVersion', message: 'expected a document object' }] });
	});

	it('returns every validation issue of a current but invalid document', () => {
		const input = { ...doc([scene('s1', 1000)]), fps: 7 };
		const result = parseAnyVersion(input);
		expect(result).toEqual(parseDocument(input));
		expect(!result.ok && result.issues[0]!.path).toBe('fps');
	});

	it('leaves parseDocument strict about the version', () => {
		expect(parseDocument({ ...doc([scene('s1', 1000)]), schemaVersion: '0.9' })).toEqual({
			ok: false,
			issues: [{ path: 'schemaVersion', message: 'unsupported schemaVersion "0.9"; expected "1.0"' }]
		});
	});
});

describe('migrate: never throws on hostile input (review findings)', () => {
	it('reports a BigInt schemaVersion as an issue', () => {
		expect(issuesOf(migrate({ schemaVersion: 1n }))).toEqual(['schemaVersion: schemaVersion must be a string, got 1n']);
		expect(() => parseAnyVersion({ schemaVersion: 1n })).not.toThrow();
		expect(parseAnyVersion({ schemaVersion: 1n }).ok).toBe(false);
	});

	it('reports a Symbol schemaVersion as an issue', () => {
		expect(issuesOf(migrate({ schemaVersion: Symbol('v') }))).toEqual([
			'schemaVersion: schemaVersion must be a string, got Symbol(v)'
		]);
	});

	it('reports a circular object schemaVersion as an issue', () => {
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		expect(issuesOf(migrate({ schemaVersion: circular }))).toEqual(['schemaVersion: schemaVersion must be a string, got an object']);
		expect(parseAnyVersion({ schemaVersion: circular }).ok).toBe(false);
	});

	it('describes number, boolean, null and array values', () => {
		expect(issuesOf(migrate({ schemaVersion: 1 }))).toEqual(['schemaVersion: schemaVersion must be a string, got 1']);
		expect(issuesOf(migrate({ schemaVersion: true }))).toEqual(['schemaVersion: schemaVersion must be a string, got true']);
		expect(issuesOf(migrate({ schemaVersion: null }))).toEqual(['schemaVersion: schemaVersion must be a string, got null']);
		expect(issuesOf(migrate({ schemaVersion: [] }))).toEqual(['schemaVersion: schemaVersion must be a string, got an array']);
	});

	it('reports a schemaVersion getter that throws', () => {
		const raw = {
			get schemaVersion(): string {
				throw new Error('boom');
			}
		};
		expect(issuesOf(migrate(raw))).toEqual(['schemaVersion: schemaVersion cannot be read: boom']);
	});

	it.each([[null], [0], ['0.9-entry'], [[]]])('reports a registry entry of %j as malformed', (entry) => {
		const registry = { '0.9': entry } as unknown as Registry;
		expect(issuesOf(migrate({ schemaVersion: '0.9' }, registry))).toEqual(['schemaVersion: migration from "0.9" is malformed']);
	});

	it('reports a step that throws a value whose toString throws', () => {
		const registry: Registry = {
			'0.9': {
				to: SCHEMA_VERSION,
				migrate: () => {
					throw {
						toString() {
							throw new Error('x');
						}
					};
				}
			}
		};
		expect(issuesOf(migrate({ schemaVersion: '0.9' }, registry))).toEqual([
			`schemaVersion: migration "0.9" -> "${SCHEMA_VERSION}" failed: unknown error`
		]);
	});

	it('reports a step that throws a string', () => {
		const registry: Registry = {
			'0.9': {
				to: SCHEMA_VERSION,
				migrate: () => {
					throw 'nope';
				}
			}
		};
		expect(issuesOf(migrate({ schemaVersion: '0.9' }, registry))).toEqual([
			`schemaVersion: migration "0.9" -> "${SCHEMA_VERSION}" failed: nope`
		]);
	});
});
