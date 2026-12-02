/**
 * RNF-03 determinism guard (CF-001).
 *
 * Render and evaluation code must produce the same pixels for the same
 * document and frame number, so it may not read the wall clock, schedule on
 * real time or draw unseeded random numbers. This script parses every source
 * file in {@link DETERMINISM_SCOPES} with the TypeScript parser (comments and
 * string contents never match) and fails with `file:line:col` for each use of:
 *
 * - `Date.now`, `Date()` called without `new` (returns the current time as text);
 * - `new Date(...)` unless its only argument is a numeric literal (epoch
 *   milliseconds, the one form that does not depend on the clock or the time
 *   zone). `new Date()` reads the clock; `new Date(2026, 0, 1)` and offset-free
 *   ISO strings are read in local time, so their value differs between
 *   machines; `new Date(x)` cannot be proven constant. All of these are flagged;
 * - `performance.now`, `performance.timeOrigin`, `Math.random`,
 *   `crypto.randomUUID`, `crypto.getRandomValues`, `Temporal.Now`, `process.hrtime`;
 * - `requestAnimationFrame`, `requestIdleCallback`, `setTimeout`, `setInterval`,
 *   `setImmediate`, called or referenced;
 * - `<Global> alias`: a value use of `Date`, `Math`, `performance`, `crypto` or
 *   `Temporal` other than a static member access (`Math.floor`, `Math['max']`),
 *   a call, `new`, `instanceof` or `typeof`. This catches `const M = Math`,
 *   `const { random } = Math`, `{ crypto }` and `Math[key]`, which would
 *   otherwise hide one of the tokens above.
 *
 * Each global may also be reached through `globalThis.`, `window.` or `self.`
 * (dotted or `['X']`), and through parentheses, `as`, `satisfies`, `!` and
 * `<T>` casts. Calls on other receivers (`clock.setTimeout`) are not flagged.
 *
 * The realtime `TimelineClock` (`packages/core/src/clock.ts`), the store's
 * coalescing clock (`packages/core/src/store/`) and the HyperFrames runtime's
 * determinism guard (`packages/exporter-hyperframes/runtime/guard.ts`, which
 * wraps the real globals to catch library calls) are out of scope by design.
 * Anything else must be listed in {@link DETERMINISM_ALLOWLIST} with a reason;
 * an allowlist entry that no longer matches anything also fails, so the list
 * cannot rot.
 *
 * Usage: `bun scripts/check-determinism.ts [--root <repo dir>]` → exit 0 when
 * clean, exit 1 with one line per finding otherwise.
 */
import { readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { listSourceFiles, rootFromArgs, scriptKindOf } from './check-deps.ts';

/** The forbidden constructs, as reported. */
export type DeterminismToken =
	| 'Date.now'
	| 'Date()'
	| 'new Date('
	| 'performance.now'
	| 'performance.timeOrigin'
	| 'Math.random'
	| 'crypto.randomUUID'
	| 'crypto.getRandomValues'
	| 'Temporal.Now'
	| 'process.hrtime'
	| 'requestAnimationFrame'
	| 'requestIdleCallback'
	| 'setTimeout'
	| 'setInterval'
	| 'setImmediate'
	| 'Date alias'
	| 'Math alias'
	| 'performance alias'
	| 'crypto alias'
	| 'Temporal alias';

/** A directory to scan and the paths inside it to skip. */
export interface DeterminismScope {
	/** Repo-relative directory, forward slashes. */
	readonly dir: string;
	/** Repo-relative files or directories (trailing `/`) excluded from the scan. */
	readonly exclude: readonly string[];
}

/** An explicit exception. All three fields are required. */
export interface AllowlistEntry {
	/** Repo-relative file, forward slashes. */
	readonly file: string;
	/** The token allowed in that file (every occurrence in the file). */
	readonly token: DeterminismToken;
	/** Why this use cannot change rendered output. */
	readonly reason: string;
}

/** One forbidden use, or a stale allowlist entry (`stale: true`, line 0). */
export interface DeterminismFinding {
	/** Repo-relative file, forward slashes. */
	readonly file: string;
	/** 1-based line; 0 for a stale allowlist entry. */
	readonly line: number;
	/** 1-based column; 0 for a stale allowlist entry. */
	readonly column: number;
	/** Which construct matched. */
	readonly token: DeterminismToken;
	/** True when this reports an allowlist entry that matched nothing. */
	readonly stale?: boolean;
}

/** Result of {@link checkDeterminism}. */
export interface DeterminismReport {
	/** Number of files parsed. */
	readonly filesScanned: number;
	/** Failing findings (allowlisted uses removed, stale entries added), sorted by file, line, column. */
	readonly findings: readonly DeterminismFinding[];
	/** Uses that matched an allowlist entry, for information. */
	readonly allowed: readonly DeterminismFinding[];
}

/** Render / evaluation source scanned by default (RNF-03). */
export const DETERMINISM_SCOPES: readonly DeterminismScope[] = [
	{ dir: 'packages/core/src', exclude: ['packages/core/src/store/', 'packages/core/src/clock.ts'] },
	{ dir: 'packages/renderer-pixi/src', exclude: [] },
	{ dir: 'packages/renderer-3d/src', exclude: [] },
	{ dir: 'packages/exporter-svg/src', exclude: [] },
	// The PDF exporter: a fixed creation date and file id, so the same input gives the same bytes (CF-403).
	{ dir: 'packages/exporter-pdf/src', exclude: [] },
	// Not render code, but it writes keyframes at the stage time and must never read a wall clock (CF-201).
	{ dir: 'packages/interaction/src', exclude: [] },
	// Not render code, but it drives renders: time must come from the TimelineClock (CF-107).
	{ dir: 'packages/editor/src', exclude: [] },
	// Preview elements follow render calls, exact frames follow media times: no timers (CF-303).
	{ dir: 'packages/video/src', exclude: [] },
	// The HyperFrames exporter and its in-page runtime (CF-401). The guard wraps the real globals by design.
	{ dir: 'packages/exporter-hyperframes/src', exclude: [] },
	{ dir: 'packages/exporter-hyperframes/runtime', exclude: ['packages/exporter-hyperframes/runtime/guard.ts'] },
	// Storyboard helpers (CF-501): beat sheets, ekonte rows and animatic captions follow document time only.
	{ dir: 'packages/storyboard/src', exclude: [] }
];

/**
 * Explicit exceptions. Keep each entry narrow (one file, one token) and say
 * why the value cannot reach a rendered frame or output byte. The realtime
 * clock and store are excluded by scope instead.
 */
export const DETERMINISM_ALLOWLIST: readonly AllowlistEntry[] = [
	{
		file: 'packages/core/src/bundle/bundle.ts',
		token: 'new Date(',
		reason:
			'fixed zip entry mtime new Date(2026, 0, 1, 0, 0, 0): fflate writes DOS date/time fields from the local-time getters, so the local-time constructor round-trips to the same bytes in every time zone'
	},
	{
		file: 'packages/core/src/bundle/signature.ts',
		token: 'Date.now',
		reason:
			'default timestamp of render API request signatures (CF-406, `now` option): an HTTP authentication header, never part of a document, a rendered frame or an output byte'
	}
];

const GLOBAL_RECEIVERS = new Set(['globalThis', 'window', 'self']);
const MEMBER_TOKENS: Readonly<Record<string, Readonly<Record<string, DeterminismToken>>>> = {
	Date: { now: 'Date.now' },
	performance: { now: 'performance.now', timeOrigin: 'performance.timeOrigin' },
	Math: { random: 'Math.random' },
	crypto: { randomUUID: 'crypto.randomUUID', getRandomValues: 'crypto.getRandomValues' },
	Temporal: { Now: 'Temporal.Now' },
	process: { hrtime: 'process.hrtime' }
};
const TIMER_TOKENS: Readonly<Record<string, DeterminismToken>> = {
	requestAnimationFrame: 'requestAnimationFrame',
	requestIdleCallback: 'requestIdleCallback',
	setTimeout: 'setTimeout',
	setInterval: 'setInterval',
	setImmediate: 'setImmediate'
};
/** Globals whose every value use other than a static member access, call, `new`, `instanceof` or `typeof` is flagged. */
const ALIAS_TOKENS: Readonly<Record<string, DeterminismToken>> = {
	Date: 'Date alias',
	Math: 'Math alias',
	performance: 'performance alias',
	crypto: 'crypto alias',
	Temporal: 'Temporal alias'
};

/** Strip parentheses and type-only wrappers (`as`, `satisfies`, `!`, `<T>`). */
function unwrap(node: ts.Expression): ts.Expression {
	while (
		ts.isParenthesizedExpression(node) ||
		ts.isAsExpression(node) ||
		ts.isSatisfiesExpression(node) ||
		ts.isNonNullExpression(node) ||
		ts.isTypeAssertionExpression(node)
	) {
		node = node.expression;
	}
	return node;
}

/** `globalThis.X`, `globalThis['X']` (or `window` / `self`) → `X`; anything else → undefined. */
function globalAccessName(node: ts.Expression): string | undefined {
	if (ts.isPropertyAccessExpression(node)) {
		const receiver = unwrap(node.expression);
		return ts.isIdentifier(receiver) && GLOBAL_RECEIVERS.has(receiver.text) ? node.name.text : undefined;
	}
	if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
		const receiver = unwrap(node.expression);
		return ts.isIdentifier(receiver) && GLOBAL_RECEIVERS.has(receiver.text) ? node.argumentExpression.text : undefined;
	}
	return undefined;
}

/** `X` or a global access to `X` (see {@link globalAccessName}), through {@link unwrap} → `X`; anything else → undefined. */
function globalName(node: ts.Expression): string | undefined {
	const inner = unwrap(node);
	if (ts.isIdentifier(inner)) return inner.text;
	return globalAccessName(inner);
}

/** Whether `node` (a reference to a watched global) is used only in an allowed position. */
function isAllowedGlobalUse(node: ts.Expression): boolean {
	let outer: ts.Node = node;
	while (
		(ts.isParenthesizedExpression(outer.parent) ||
			ts.isAsExpression(outer.parent) ||
			ts.isSatisfiesExpression(outer.parent) ||
			ts.isNonNullExpression(outer.parent) ||
			ts.isTypeAssertionExpression(outer.parent)) &&
		outer.parent.expression === outer
	) {
		outer = outer.parent;
	}
	const parent = outer.parent;
	if (ts.isPropertyAccessExpression(parent)) return parent.expression === outer;
	if (ts.isElementAccessExpression(parent)) return parent.expression === outer && ts.isStringLiteralLike(parent.argumentExpression);
	if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) return parent.expression === outer;
	if (ts.isBinaryExpression(parent)) return parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === outer;
	return ts.isTypeOfExpression(parent);
}

function memberName(node: ts.Node): { object: ts.Expression; name: string } | undefined {
	if (ts.isPropertyAccessExpression(node)) return { object: node.expression, name: node.name.text };
	if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
		return { object: node.expression, name: node.argumentExpression.text };
	}
	return undefined;
}

/** Whether `node` is a numeric literal, optionally negated (epoch milliseconds). */
function isNumericLiteralArgument(node: ts.Expression): boolean {
	if (ts.isNumericLiteral(node)) return true;
	return ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand);
}

/** Whether an identifier is a value reference (not a declaration name, property name or import/export name). */
function isValueReference(node: ts.Identifier): boolean {
	const parent = node.parent;
	if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
	if (ts.isQualifiedName(parent)) return false;
	if (
		(ts.isPropertyAssignment(parent) ||
			ts.isPropertyDeclaration(parent) ||
			ts.isPropertySignature(parent) ||
			ts.isMethodDeclaration(parent) ||
			ts.isMethodSignature(parent) ||
			ts.isGetAccessorDeclaration(parent) ||
			ts.isSetAccessorDeclaration(parent) ||
			ts.isVariableDeclaration(parent) ||
			ts.isFunctionDeclaration(parent) ||
			ts.isParameter(parent) ||
			ts.isBindingElement(parent) ||
			ts.isClassDeclaration(parent) ||
			ts.isInterfaceDeclaration(parent) ||
			ts.isTypeAliasDeclaration(parent) ||
			ts.isEnumMember(parent)) &&
		parent.name === node
	) {
		return false;
	}
	if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return false;
	if (ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent)) return false;
	return true;
}

/**
 * Find every forbidden construct in one source text.
 * @param source File text (TypeScript or JavaScript).
 * @param file Path used in the findings and to pick TSX parsing for `.tsx`.
 * @returns Findings in source order; never throws on syntax errors (the
 *   parser recovers and whatever parsed is scanned).
 */
export function scanSource(source: string, file: string): DeterminismFinding[] {
	const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKindOf(file));
	const findings: DeterminismFinding[] = [];
	const report = (node: ts.Node, token: DeterminismToken): void => {
		const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
		findings.push({ file, line: line + 1, column: character + 1, token });
	};
	const visit = (node: ts.Node): void => {
		const watched =
			ts.isIdentifier(node) ? (isValueReference(node) ? node.text : undefined) : ts.isExpression(node) ? globalAccessName(node) : undefined;
		const aliasToken = watched === undefined ? undefined : ALIAS_TOKENS[watched];
		if (aliasToken && !isAllowedGlobalUse(node as ts.Expression)) report(node, aliasToken);
		const member = memberName(node);
		if (member) {
			const owner = globalName(member.object);
			const token = owner === undefined ? undefined : MEMBER_TOKENS[owner]?.[member.name];
			const receiver = unwrap(member.object);
			if (token) report(node, token);
			else if (ts.isIdentifier(receiver) && GLOBAL_RECEIVERS.has(receiver.text) && TIMER_TOKENS[member.name]) {
				report(node, TIMER_TOKENS[member.name]!);
			}
		} else if (ts.isNewExpression(node) && globalName(node.expression) === 'Date') {
			const args = node.arguments ?? [];
			if (!(args.length === 1 && isNumericLiteralArgument(args[0]!))) report(node, 'new Date(');
		} else if (ts.isCallExpression(node) && globalName(node.expression) === 'Date') {
			report(node, 'Date()');
		} else if (ts.isIdentifier(node) && TIMER_TOKENS[node.text] && isValueReference(node)) {
			report(node, TIMER_TOKENS[node.text]!);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return findings;
}

/**
 * Scan a repository.
 * @param root Repository root. Missing scope directories are skipped (a
 *   package that does not exist yet has nothing to scan).
 * @param scopes Directories to scan; defaults to {@link DETERMINISM_SCOPES}.
 * @param allowlist Exceptions; defaults to {@link DETERMINISM_ALLOWLIST}.
 *   Entries whose file is outside every scanned file, or whose token never
 *   occurs in it, are reported as stale findings.
 */
export async function checkDeterminism(
	root: string,
	scopes: readonly DeterminismScope[] = DETERMINISM_SCOPES,
	allowlist: readonly AllowlistEntry[] = DETERMINISM_ALLOWLIST
): Promise<DeterminismReport> {
	const all: DeterminismFinding[] = [];
	let filesScanned = 0;
	for (const scope of scopes) {
		for (const full of await listSourceFiles(join(root, scope.dir))) {
			const rel = relative(root, full).split(sep).join('/');
			if (scope.exclude.some((ex) => (ex.endsWith('/') ? rel.startsWith(ex) : rel === ex))) continue;
			filesScanned++;
			all.push(...scanSource(await readFile(full, 'utf8'), rel));
		}
	}
	const used = new Set<AllowlistEntry>();
	const findings: DeterminismFinding[] = [];
	const allowed: DeterminismFinding[] = [];
	for (const finding of all) {
		const entry = allowlist.find((e) => e.file === finding.file && e.token === finding.token);
		if (entry) {
			used.add(entry);
			allowed.push(finding);
		} else {
			findings.push(finding);
		}
	}
	for (const entry of allowlist) {
		if (!used.has(entry)) findings.push({ file: entry.file, line: 0, column: 0, token: entry.token, stale: true });
	}
	findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column || a.token.localeCompare(b.token));
	return { filesScanned, findings, allowed };
}

/** Render a report as the lines the CLI prints (`file:line:col token`). */
export function formatDeterminismReport(report: DeterminismReport): string {
	if (report.findings.length === 0) {
		return `check-determinism: OK (${report.filesScanned} files, ${report.allowed.length} allowlisted use(s))`;
	}
	const lines = report.findings.map((f) =>
		f.stale
			? `${f.file} stale allowlist entry for '${f.token}': it no longer occurs; remove it from DETERMINISM_ALLOWLIST`
			: `${f.file}:${f.line}:${f.column} '${f.token}' is not deterministic (RNF-03); derive it from the frame number or seed, or add an allowlist entry with a reason`
	);
	return [`check-determinism: ${report.findings.length} problem(s)`, ...lines].join('\n');
}

if (import.meta.main) {
	const root = rootFromArgs(process.argv.slice(2), join(import.meta.dir, '..'));
	const report = await checkDeterminism(root);
	const text = formatDeterminismReport(report);
	if (report.findings.length) {
		console.error(text);
		process.exit(1);
	}
	console.log(text);
}
