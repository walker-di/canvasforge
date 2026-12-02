import { describe, expect, test } from 'bun:test';
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
	type AllowlistEntry,
	checkDeterminism,
	DETERMINISM_ALLOWLIST,
	DETERMINISM_SCOPES,
	type DeterminismScope,
	formatDeterminismReport,
	scanSource
} from '../check-determinism.ts';
import { makeRepo, REPO_ROOT } from './fixture.ts';

const tokens = (source: string, file = 'x.ts') => scanSource(source, file).map((f) => [f.token, f.line, f.column]);

describe('scanSource', () => {
	test('flags every forbidden construct with 1-based line and column', () => {
		const source = [
			'const a = Date.now();',
			'const b = new Date();',
			'const c = performance.now();',
			'const d = Math.random();',
			'requestAnimationFrame(tick);',
			'setTimeout(tick, 16);',
			'setInterval(tick, 16);',
			'const e = crypto.randomUUID();',
			'crypto.getRandomValues(buf);',
			'const f = Date();'
		].join('\n');
		expect(tokens(source)).toEqual([
			['Date.now', 1, 11],
			['new Date(', 2, 11],
			['performance.now', 3, 11],
			['Math.random', 4, 11],
			['requestAnimationFrame', 5, 1],
			['setTimeout', 6, 1],
			['setInterval', 7, 1],
			['crypto.randomUUID', 8, 11],
			['crypto.getRandomValues', 9, 1],
			['Date()', 10, 11]
		]);
	});

	test('sees globals through globalThis, window, self, element access and references', () => {
		const source = [
			'globalThis.Date.now();',
			"Math['random']();",
			'window.requestAnimationFrame(f);',
			'self.setTimeout(f);',
			'const raf = requestAnimationFrame;',
			'const now = performance.now;',
			'new globalThis.Date();',
			'(Math).random();'
		].join('\n');
		expect(tokens(source)).toEqual([
			['Date.now', 1, 1],
			['Math.random', 2, 1],
			['requestAnimationFrame', 3, 1],
			['setTimeout', 4, 1],
			['requestAnimationFrame', 5, 13],
			['performance.now', 6, 13],
			['new Date(', 7, 1],
			['Math.random', 8, 1]
		]);
	});

	test('new Date is constant only with a single numeric epoch argument; local-time forms are flagged', () => {
		expect(
			tokens("new Date(0);\nnew Date(-1);\nnew Date(1767225600000);\nnew Date(2026, 0, 1, 0, 0, 0);\nnew Date('2026-01-01T00:00:00');\nnew Date('2026-01-01T00:00:00Z');\nnew Date(ms);\nnew Date;\n")
		).toEqual([
			['new Date(', 4, 1],
			['new Date(', 5, 1],
			['new Date(', 6, 1],
			['new Date(', 7, 1],
			['new Date(', 8, 1]
		]);
	});

	test('ignores comments, strings, templates, declarations, type positions and other receivers', () => {
		const source = [
			'// Date.now() and Math.random()',
			'/* performance.now() */',
			"const s = 'setTimeout(f)';",
			'const t = `requestAnimationFrame ${1}`;',
			'interface Clock { setTimeout(f: () => void): void; now(): number }',
			'const o = { setInterval: 1, requestAnimationFrame() {} };',
			'clock.setTimeout(f);',
			'scheduler.requestAnimationFrame(f);',
			'myDate.now();',
			'rng.random();',
			'type T = typeof setTimeout;',
			"import { setTimeout as wait } from './timers.js';",
			'class K { setTimeout = 1 }',
			'function setInterval() {}'
		].join('\n');
		expect(tokens(source)).toEqual([]);
	});

	test('parses TSX and JS files and survives syntax errors', () => {
		expect(tokens('const el = <div onClick={() => Math.random()} />;', 'x.tsx')).toEqual([['Math.random', 1, 32]]);
		expect(tokens('export const t = Date.now();', 'x.js')).toEqual([['Date.now', 1, 18]]);
		expect(tokens('const x = (;\nMath.random();')).toEqual([['Math.random', 2, 1]]);
		expect(tokens('')).toEqual([]);
	});
});

const scopes: readonly DeterminismScope[] = [{ dir: 'packages/core/src', exclude: ['packages/core/src/store/', 'packages/core/src/clock.ts'] }];

async function run(files: Record<string, string>, allowlist: readonly AllowlistEntry[] = [], scope = scopes) {
	const repo = await makeRepo(files);
	try {
		return await checkDeterminism(repo.root, scope, allowlist);
	} finally {
		await repo.cleanup();
	}
}

describe('regressions', () => {
	test('sees globals through element access on globalThis, casts, non-null assertions and satisfies', () => {
		const source = [
			"globalThis['Date'].now();",
			'(Date as DateConstructor).now();',
			'Math!.random();',
			'(<Math>Math).random();',
			'(performance satisfies Performance).now();',
			'new (Date as DateConstructor)();',
			"window['Math']['random']();"
		].join('\n');
		expect(tokens(source)).toEqual([
			['Date.now', 1, 1],
			['Date.now', 2, 1],
			['Math.random', 3, 1],
			['Math.random', 4, 1],
			['performance.now', 5, 1],
			['new Date(', 6, 1],
			['Math.random', 7, 1]
		]);
	});

	test('flags aliasing, destructuring and dynamic member access of the clock and random globals', () => {
		const source = [
			'const { now } = Date;',
			'const { random } = Math;',
			'const M = Math;',
			'const P = globalThis.performance;',
			'use({ crypto });',
			'Math[key]();',
			'let T; T = Temporal;'
		].join('\n');
		expect(tokens(source)).toEqual([
			['Date alias', 1, 17],
			['Math alias', 2, 20],
			['Math alias', 3, 11],
			['performance alias', 4, 11],
			['crypto alias', 5, 7],
			['Math alias', 6, 1],
			['Temporal alias', 7, 12]
		]);
	});

	test('allowed uses of the watched globals are not aliases', () => {
		const source = [
			'Math.floor(1.5);',
			"Math['max'](1, 2);",
			'Date.UTC(2026, 0, 1);',
			'x instanceof Date;',
			'typeof performance;',
			'let d: Date;',
			'type C = typeof crypto;',
			'const o = { Math: 1 };',
			'o.Math;'
		].join('\n');
		expect(tokens(source)).toEqual([]);
	});

	test('flags Temporal.Now, process.hrtime, performance.timeOrigin, requestIdleCallback and setImmediate', () => {
		const source = [
			'Temporal.Now.instant();',
			'process.hrtime.bigint();',
			'process.hrtime();',
			'performance.timeOrigin;',
			'requestIdleCallback(f);',
			'setImmediate(f);',
			'window.requestIdleCallback(f);'
		].join('\n');
		expect(tokens(source)).toEqual([
			['Temporal.Now', 1, 1],
			['process.hrtime', 2, 1],
			['process.hrtime', 3, 1],
			['performance.timeOrigin', 4, 1],
			['requestIdleCallback', 5, 1],
			['setImmediate', 6, 1],
			['requestIdleCallback', 7, 1]
		]);
	});

	test('parses JSX files and scans .jsx and symlinked directories', async () => {
		expect(tokens('const el = <div onClick={() => Math.random()} />;', 'x.jsx')).toEqual([['Math.random', 1, 32]]);
		const repo = await makeRepo({ 'packages/core/elsewhere/x.ts': 'Math.random();\n', 'packages/core/src/a.jsx': 'Date.now();\n' });
		try {
			await symlink(join(repo.root, 'packages/core/elsewhere'), join(repo.root, 'packages/core/src/linked'));
			await symlink(join(repo.root, 'packages/core/src'), join(repo.root, 'packages/core/src/loop'));
			const report = await checkDeterminism(repo.root, scopes, []);
			expect(report.filesScanned).toBe(2);
			expect(report.findings.map((f) => `${f.file}:${f.line} ${f.token}`)).toEqual(['packages/core/src/a.jsx:1 Date.now', 'packages/core/src/linked/x.ts:1 Math.random']);
		} finally {
			await repo.cleanup();
		}
	});

	test('the bundle mtime is an explicit allowlist entry, not an implicit exemption', () => {
		expect(DETERMINISM_ALLOWLIST.find((e) => e.file === 'packages/core/src/bundle/bundle.ts')?.token).toBe('new Date(');
		// CF-406: the default timestamp of render request signatures (an HTTP header, never document or output data).
		expect(DETERMINISM_ALLOWLIST.find((e) => e.file === 'packages/core/src/bundle/signature.ts')?.token).toBe('Date.now');
	});
});

describe('checkDeterminism', () => {
	test('passes clean source and honours scope exclusions', async () => {
		const report = await run({
			'packages/core/src/time.ts': 'export const frameToMs = (f: number, fps: number) => (f * 1000) / fps;\n',
			'packages/core/src/clock.ts': 'export const now = () => performance.now();\n',
			'packages/core/src/store/store.ts': 'export const now = () => Date.now();\n',
			'packages/core/src/sub/clock.ts': 'export const x = 1;\n',
			'packages/core/README.md': 'Date.now()',
			'packages/other/src/x.ts': 'Math.random();\n'
		});
		expect(report).toEqual({ filesScanned: 2, findings: [], allowed: [] });
		expect(formatDeterminismReport(report)).toBe('check-determinism: OK (2 files, 0 allowlisted use(s))');
	});

	test('passes when a scope directory does not exist yet', async () => {
		expect(await run({}, [], DETERMINISM_SCOPES)).toEqual({ filesScanned: 0, findings: [], allowed: [] });
	});

	test('fails with file:line:col for each token kind, sorted', async () => {
		const report = await run({
			'packages/core/src/b.ts': 'export const r = Math.random();\nexport const t = setTimeout(() => {}, 1);\n',
			'packages/core/src/a.ts': '\nexport const n = Date.now();\n',
			'packages/core/src/scene/c.ts': 'export const d = new Date();\nrequestAnimationFrame(() => {});\nexport const p = performance.now();\nsetInterval(() => {}, 5);\n'
		});
		expect(report.findings.map((f) => `${f.file}:${f.line}:${f.column} ${f.token}`)).toEqual([
			'packages/core/src/a.ts:2:18 Date.now',
			'packages/core/src/b.ts:1:18 Math.random',
			'packages/core/src/b.ts:2:18 setTimeout',
			'packages/core/src/scene/c.ts:1:18 new Date(',
			'packages/core/src/scene/c.ts:2:1 requestAnimationFrame',
			'packages/core/src/scene/c.ts:3:18 performance.now',
			'packages/core/src/scene/c.ts:4:1 setInterval'
		]);
		expect(formatDeterminismReport(report).split('\n').slice(0, 2)).toEqual([
			'check-determinism: 7 problem(s)',
			"packages/core/src/a.ts:2:18 'Date.now' is not deterministic (RNF-03); derive it from the frame number or seed, or add an allowlist entry with a reason"
		]);
	});

	test('an allowlist entry suppresses every use of its token in its file only', async () => {
		const allowlist: AllowlistEntry[] = [{ file: 'packages/core/src/a.ts', token: 'Math.random', reason: 'test fixture' }];
		const report = await run(
			{
				'packages/core/src/a.ts': 'Math.random();\nMath.random();\nDate.now();\n',
				'packages/core/src/b.ts': 'Math.random();\n'
			},
			allowlist
		);
		expect(report.findings.map((f) => `${f.file}:${f.line} ${f.token}`)).toEqual(['packages/core/src/a.ts:3 Date.now', 'packages/core/src/b.ts:1 Math.random']);
		expect(report.allowed.map((f) => `${f.file}:${f.line} ${f.token}`)).toEqual(['packages/core/src/a.ts:1 Math.random', 'packages/core/src/a.ts:2 Math.random']);
	});

	test('a stale allowlist entry fails', async () => {
		const allowlist: AllowlistEntry[] = [{ file: 'packages/core/src/gone.ts', token: 'setTimeout', reason: 'removed long ago' }];
		const report = await run({ 'packages/core/src/a.ts': 'export {};\n' }, allowlist);
		expect(report.findings).toEqual([{ file: 'packages/core/src/gone.ts', line: 0, column: 0, token: 'setTimeout', stale: true }]);
		expect(formatDeterminismReport(report)).toBe(
			"check-determinism: 1 problem(s)\npackages/core/src/gone.ts stale allowlist entry for 'setTimeout': it no longer occurs; remove it from DETERMINISM_ALLOWLIST"
		);
	});
});

describe('defaults', () => {
	test('scopes cover core (minus store and clock), renderer-pixi, renderer-3d, exporter-svg, interaction, editor, video, exporter-hyperframes (minus its guard) and storyboard', () => {
		expect(DETERMINISM_SCOPES).toEqual([
			{ dir: 'packages/core/src', exclude: ['packages/core/src/store/', 'packages/core/src/clock.ts'] },
			{ dir: 'packages/renderer-pixi/src', exclude: [] },
			{ dir: 'packages/renderer-3d/src', exclude: [] },
			{ dir: 'packages/exporter-svg/src', exclude: [] },
			{ dir: 'packages/exporter-pdf/src', exclude: [] },
			{ dir: 'packages/interaction/src', exclude: [] },
			{ dir: 'packages/editor/src', exclude: [] },
			{ dir: 'packages/video/src', exclude: [] },
			{ dir: 'packages/exporter-hyperframes/src', exclude: [] },
			{ dir: 'packages/exporter-hyperframes/runtime', exclude: ['packages/exporter-hyperframes/runtime/guard.ts'] },
			{ dir: 'packages/storyboard/src', exclude: [] }
		]);
	});

	test('every allowlist entry has a file, token and non-empty reason', () => {
		for (const entry of DETERMINISM_ALLOWLIST) {
			expect(entry.file).toMatch(/^packages\/.+\.[cm]?[jt]sx?$/);
			expect(entry.reason.trim().length).toBeGreaterThan(0);
		}
		expect(Array.isArray(DETERMINISM_ALLOWLIST)).toBe(true);
	});
});

describe('CLI', () => {
	test('exits 1 with file:line on failure and 0 on success', async () => {
		const bad = await makeRepo({ 'packages/renderer-pixi/src/tick.ts': '\n\nrequestAnimationFrame(() => {});\n' });
		// The default allowlist must match, or its entry is reported as stale.
		const good = await makeRepo({
			'packages/renderer-pixi/src/tick.ts': 'export const frame = 0;\n',
			'packages/core/src/bundle/bundle.ts': 'export const mtime = new Date(2026, 0, 1, 0, 0, 0);\n',
			'packages/core/src/bundle/signature.ts': 'export const now = () => Math.floor(Date.now() / 1000);\n'
		});
		try {
			const script = join(REPO_ROOT, 'scripts', 'check-determinism.ts');
			const failed = Bun.spawnSync(['bun', script, '--root', bad.root]);
			expect(failed.exitCode).toBe(1);
			expect(failed.stderr.toString()).toContain("packages/renderer-pixi/src/tick.ts:3:1 'requestAnimationFrame'");
			const passed = Bun.spawnSync(['bun', script, '--root', good.root]);
			expect(passed.exitCode).toBe(0);
			expect(passed.stdout.toString().trim()).toBe('check-determinism: OK (3 files, 2 allowlisted use(s))');
		} finally {
			await bad.cleanup();
			await good.cleanup();
		}
	});
});
