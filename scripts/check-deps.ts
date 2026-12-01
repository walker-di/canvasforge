/**
 * CI dependency-graph check (docs/implementation-plan.md §2.1, CF-001).
 *
 * For every `packages/<name>/package.json` and every source file under
 * `packages/<name>/src/` it fails when:
 *
 * - `unknown-package`: a workspace package has no row in {@link DEPENDENCY_GRAPH};
 * - `undeclared-dependency`: `src/` imports a bare module not in `dependencies`,
 *   `peerDependencies` or `optionalDependencies` (devDependencies do not count:
 *   they are not installed for consumers);
 * - `forbidden-workspace-import`: `src/` imports an `@canvasforge/*` package
 *   outside the allowed graph edges;
 * - `forbidden-workspace-dependency`: package.json declares a runtime
 *   (`dependencies` / `peerDependencies` / `optionalDependencies`) workspace
 *   dependency outside the allowed edges;
 * - `forbidden-external`: `src/` imports a third-party package the graph row
 *   forbids (deny-list) or does not list (allow-list);
 * - `node-builtin`: `src/` imports a Node built-in (`node:*` or bare `fs`, …)
 *   in a package that is not Node-only;
 * - `runtime-builtin`: `src/` imports a Bun runtime module (`bun`, `bun:*`),
 *   which exists neither in Node nor in browsers (every package);
 * - `url-import`: `src/` imports a URL or protocol specifier other than `node:`
 *   (`https:`, `data:`, `npm:`, `jsr:`, …), which bypasses package.json (every package);
 * - `unresolved-subpath-import`: `src/` uses a `#…` specifier not declared in
 *   the package.json `imports` field;
 * - `invalid-package-json`: a package.json exists but is not valid JSON or not
 *   a JSON object (the package's sources are then not checked);
 * - `peer-only`: a package the graph row lists in `peers` is declared in
 *   `dependencies` / `optionalDependencies`, or missing from `peerDependencies`;
 * - `cycle`: the workspace graph built from every package.json field
 *   (devDependencies included) plus actual `src/` imports contains a cycle.
 *
 * Specifiers are read from the TypeScript AST, so static imports,
 * `import type`, `export … from` (including `export * as ns from`),
 * `import x = require()`, `require('literal')`, `import('literal')` types and
 * dynamic imports are all seen; comments and strings are not mistaken for
 * imports. Svelte components (`.svelte`) are checked through their `<script>`
 * blocks; imports inside markup expressions are not seen. Symlinked directories under `src/` are followed (each real
 * directory once). Dynamic imports with a non-literal argument cannot be checked
 * and are ignored. Triple-slash `/// <reference types>` directives are not checked.
 *
 * Usage: `bun scripts/check-deps.ts [--root <repo dir>]` → exit 0 when clean,
 * exit 1 with one line per issue otherwise.
 */
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { BUN_RUNTIME_SOURCE, DEPENDENCY_GRAPH, matchesPackage, NODE_BUILTINS, URL_SPECIFIER_SOURCE, WORKSPACE_SCOPE } from '../eslint.config.js';

/** One row of the allowed dependency graph; see `DEPENDENCY_GRAPH` in eslint.config.js. */
export interface PackageRule {
	/** Short names (after `@canvasforge/`) of workspace packages this package may depend on. */
	readonly workspace: readonly string[];
	/** Whether `src/` may import Node built-ins. */
	readonly node: boolean;
	/** Exhaustive third-party allow-list for `src/`; absent = anything declared in package.json. */
	readonly externals?: readonly string[];
	/** Third-party packages `src/` must never import; an entry ending in `*` is a prefix (see `matchesPackage`). */
	readonly forbidden?: readonly string[];
	/** Third-party packages the host provides: declared in `peerDependencies` only (plus `devDependencies` for tests). */
	readonly peers?: readonly string[];
}

/** The allowed graph: short package name → rule. */
export type DependencyGraph = Readonly<Record<string, PackageRule>>;

/** The categories of problem {@link checkDeps} reports. */
export type DepIssueKind =
	| 'unknown-package'
	| 'undeclared-dependency'
	| 'forbidden-workspace-import'
	| 'forbidden-workspace-dependency'
	| 'forbidden-external'
	| 'node-builtin'
	| 'runtime-builtin'
	| 'url-import'
	| 'unresolved-subpath-import'
	| 'invalid-package-json'
	| 'peer-only'
	| 'cycle';

/** One problem found by {@link checkDeps}. */
export interface DepIssue {
	/** Category of the problem. */
	readonly kind: DepIssueKind;
	/** npm name of the package the problem belongs to (for `cycle`, the first package of the cycle). */
	readonly packageName: string;
	/** Repo-relative path (forward slashes) of the offending file, when there is one. */
	readonly file?: string;
	/** 1-based line in {@link file}, when the issue points at an import. */
	readonly line?: number;
	/** The import specifier or dependency name involved, when there is one. */
	readonly specifier?: string;
	/** Human-readable explanation. */
	readonly message: string;
}

/** Result of {@link checkDeps}. */
export interface DepReport {
	/** npm names of the packages that were checked, sorted. */
	readonly packages: readonly string[];
	/** Number of source files scanned. */
	readonly filesScanned: number;
	/** Every problem, sorted by file, line, then message. Empty = pass. */
	readonly issues: readonly DepIssue[];
}

/** One import found in a source file. */
export interface ImportRef {
	/** The specifier text, e.g. `pixi.js/advanced`. */
	readonly specifier: string;
	/** 1-based line of the specifier. */
	readonly line: number;
}

/** File extensions scanned under `src/`. `.d.ts` files are included; `.svelte` files are read through their `<script>` blocks. */
export const SOURCE_EXTENSIONS: readonly string[] = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.svelte'];

/** TypeScript script kind for a file name: TSX for `.tsx`, JSX for `.jsx`, TS for `.ts`/`.mts`/`.cts`/`.svelte` (scripts may be `lang="ts"`), JS otherwise. */
export function scriptKindOf(file: string): ts.ScriptKind {
	if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
	if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
	if (file.endsWith('.ts') || file.endsWith('.mts') || file.endsWith('.cts') || file.endsWith('.svelte')) return ts.ScriptKind.TS;
	return ts.ScriptKind.JS;
}

/** One `<script>` block of a Svelte component. */
export interface ScriptBlock {
	/** The code between `<script …>` and `</script>`. */
	readonly content: string;
	/** Number of line breaks before the content starts (add it to a 1-based line inside `content`). */
	readonly lineOffset: number;
}

/** An opening `<script>` tag whose attribute values may contain `>` (e.g. `generics="T extends Record<string, unknown>"`). */
const SCRIPT_BLOCK = /<script(?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*\s*>([\s\S]*?)<\/script\s*>/gi;

/**
 * The `<script>` blocks (instance and `module`) of a Svelte component, in
 * source order. HTML comments are skipped, so a commented-out block is not
 * read. Imports in markup expressions (`{#await import('x')}`) are not seen.
 */
export function svelteScriptBlocks(source: string): ScriptBlock[] {
	// Blank out comments but keep their line breaks, so offsets stay right.
	const text = source.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));
	const blocks: ScriptBlock[] = [];
	for (const match of text.matchAll(SCRIPT_BLOCK)) {
		const content = match[1] ?? '';
		// The content ends where the closing tag starts.
		const start = (match.index ?? 0) + match[0].lastIndexOf('</script') - content.length;
		blocks.push({ content, lineOffset: text.slice(0, start).split('\n').length - 1 });
	}
	return blocks;
}

const RUNTIME_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
const ALL_FIELDS = [...RUNTIME_FIELDS, 'devDependencies'] as const;

interface PackageJson {
	name?: string;
	imports?: Record<string, unknown>;
	dependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
}

/**
 * Every module specifier imported by `source`, in source order.
 * @param source File text.
 * @param file File name, used only to pick the parser dialect (see {@link scriptKindOf}); defaults to TypeScript.
 *   A `.svelte` file is read through its `<script>` blocks (see {@link svelteScriptBlocks}), with lines
 *   counted in the whole component.
 * @returns Static imports, `export … from` (all forms), `import x = require()`,
 *   `require()` calls, `import('x')` types and dynamic imports whose argument
 *   is a string literal or a substitution-free template. `declare module 'x'`
 *   is a declaration, not an import, and is not returned. Never throws on
 *   syntax errors (the parser recovers).
 */
export function extractImports(source: string, file = 'source.ts'): ImportRef[] {
	if (file.endsWith('.svelte')) {
		return svelteScriptBlocks(source).flatMap(({ content, lineOffset }) =>
			extractImports(content, 'script.ts').map((ref) => ({ specifier: ref.specifier, line: ref.line + lineOffset }))
		);
	}
	const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKindOf(file));
	const out: ImportRef[] = [];
	const add = (node: ts.Node | undefined): void => {
		if (node && ts.isStringLiteralLike(node)) out.push({ specifier: node.text, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
	};
	const visit = (node: ts.Node): void => {
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier);
		else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) add(node.moduleReference.expression);
		else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal);
		else if (
			ts.isCallExpression(node) &&
			node.arguments.length >= 1 &&
			(node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
		) {
			add(node.arguments[0]);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return out;
}

/**
 * The package a bare specifier belongs to: `@scope/name/sub` → `@scope/name`,
 * `name/sub` → `name`. Returns `undefined` for relative or absolute paths,
 * `#` subpath imports and URL-like (`node:`, `data:`, `https:`) specifiers.
 */
export function packageNameOf(specifier: string): string | undefined {
	if (specifier === '' || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#')) return undefined;
	if (/^[a-z][a-z0-9+.-]*:/i.test(specifier)) return undefined;
	const parts = specifier.split('/');
	if (specifier.startsWith('@')) return parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : undefined;
	return parts[0];
}

/** Whether `specifier` names a Bun runtime module (`bun` or `bun:*`). */
export function isBunRuntime(specifier: string): boolean {
	return new RegExp(BUN_RUNTIME_SOURCE).test(specifier);
}

/** Whether `specifier` has a URL-like scheme other than `node:` and `bun:` (`https:`, `data:`, `npm:`, `jsr:`, `file:`, …). */
export function isUrlSpecifier(specifier: string): boolean {
	return new RegExp(URL_SPECIFIER_SOURCE).test(specifier) && !isBunRuntime(specifier);
}

/** Whether `specifier` names a Node built-in (`node:*`, or a bare core module such as `fs/promises`; Node's list, not Bun's). */
export function isNodeBuiltin(specifier: string): boolean {
	if (specifier.startsWith('node:')) return true;
	const name = packageNameOf(specifier);
	return name !== undefined && NODE_BUILTINS.includes(name);
}

/**
 * Find every elementary cycle reachable in `edges`, each reported once,
 * rotated to start at its alphabetically smallest node. Deterministic:
 * nodes and neighbours are visited in sorted order.
 * @returns Cycles as node lists without repeating the first node, sorted.
 */
export function findCycles(edges: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
	const seen = new Set<string>();
	const cycles: string[][] = [];
	const nodes = [...edges.keys()].sort();
	const stack: string[] = [];
	const onStack = new Set<string>();
	const visit = (node: string): void => {
		stack.push(node);
		onStack.add(node);
		for (const next of [...(edges.get(node) ?? [])].sort()) {
			if (onStack.has(next)) {
				const cycle = stack.slice(stack.indexOf(next));
				let min = 0;
				for (let i = 1; i < cycle.length; i++) if (cycle[i]! < cycle[min]!) min = i;
				const rotated = [...cycle.slice(min), ...cycle.slice(0, min)];
				const key = rotated.join('\u0000');
				if (!seen.has(key)) {
					seen.add(key);
					cycles.push(rotated);
				}
			} else {
				visit(next);
			}
		}
		stack.pop();
		onStack.delete(node);
	};
	for (const node of nodes) visit(node);
	return cycles.sort((a, b) => a.join(' ').localeCompare(b.join(' ')));
}

async function isDirectory(path: string): Promise<boolean> {
	return stat(path).then((s) => s.isDirectory()).catch(() => false);
}

/**
 * Every file with a {@link SOURCE_EXTENSIONS} extension under `dir`, sorted by
 * path, skipping `node_modules`. Symlinks are followed (`stat`); each real
 * directory is visited once, so a symlink loop terminates. Paths keep the
 * symlinked spelling. A missing `dir` yields `[]`; broken symlinks are skipped.
 * @param dir Absolute or cwd-relative directory.
 * @param visited Real paths already walked (internal; pass nothing).
 */
export async function listSourceFiles(dir: string, visited: Set<string> = new Set()): Promise<string[]> {
	if (!(await isDirectory(dir))) return [];
	const real = await realpath(dir);
	if (visited.has(real)) return [];
	visited.add(real);
	const out: string[] = [];
	for (const name of (await readdir(dir)).sort()) {
		const full = join(dir, name);
		const info = await stat(full).catch(() => undefined);
		if (!info) continue;
		if (info.isDirectory()) {
			if (name !== 'node_modules') out.push(...(await listSourceFiles(full, visited)));
		} else if (info.isFile() && SOURCE_EXTENSIONS.some((ext) => name.endsWith(ext))) {
			out.push(full);
		}
	}
	return out;
}

const toPosix = (path: string): string => path.split(sep).join('/');

/**
 * Run the graph check on a repository.
 * @param root Repository root containing `packages/`. Directories in
 *   `packages/` without a package.json are skipped. A missing `packages/`
 *   directory yields an empty, passing report.
 * @param graph Allowed graph; defaults to the one in eslint.config.js.
 */
export async function checkDeps(root: string, graph: DependencyGraph = DEPENDENCY_GRAPH): Promise<DepReport> {
	const packagesDir = join(root, 'packages');
	const issues: DepIssue[] = [];
	const names: string[] = [];
	const edges = new Map<string, Set<string>>();
	const addEdge = (from: string, to: string): void => {
		if (from === to) return;
		if (!edges.has(from)) edges.set(from, new Set());
		edges.get(from)!.add(to);
	};
	let filesScanned = 0;
	const dirs = (await isDirectory(packagesDir)) ? (await readdir(packagesDir)).sort() : [];
	for (const dir of dirs) {
		const pkgDir = join(packagesDir, dir);
		const pkgPath = join(pkgDir, 'package.json');
		const pkgFile = toPosix(relative(root, pkgPath));
		let text: string;
		try {
			text = await readFile(pkgPath, 'utf8');
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === 'ENOENT' || code === 'ENOTDIR') continue;
			throw error;
		}
		let parsed: unknown;
		let parseError: string | undefined;
		try {
			parsed = JSON.parse(text);
		} catch (error) {
			parseError = (error as Error).message;
		}
		if (parseError !== undefined || typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
			const packageName = `${WORKSPACE_SCOPE}${dir}`;
			names.push(packageName);
			issues.push({
				kind: 'invalid-package-json',
				packageName,
				file: pkgFile,
				message:
					parseError !== undefined
						? `package.json is not valid JSON (${parseError}); its sources were not checked.`
						: 'package.json is not a JSON object; its sources were not checked.'
			});
			continue;
		}
		const pkg = parsed as PackageJson;
		const packageName = typeof pkg.name === 'string' ? pkg.name : `${WORKSPACE_SCOPE}${dir}`;
		names.push(packageName);
		edges.set(packageName, edges.get(packageName) ?? new Set());
		const short = packageName.startsWith(WORKSPACE_SCOPE) ? packageName.slice(WORKSPACE_SCOPE.length) : undefined;
		const rule = short === undefined ? undefined : graph[short];
		if (!rule) {
			issues.push({
				kind: 'unknown-package',
				packageName,
				file: pkgFile,
				message: `${packageName} has no row in the dependency graph (eslint.config.js DEPENDENCY_GRAPH); add it with its allowed edges.`
			});
		}
		const allowedWorkspace = new Set((rule?.workspace ?? []).map((s) => WORKSPACE_SCOPE + s));
		const runtime = new Set<string>();
		for (const field of ALL_FIELDS) {
			for (const dep of Object.keys(pkg[field] ?? {}).sort()) {
				if (dep.startsWith(WORKSPACE_SCOPE)) addEdge(packageName, dep);
				if (!(RUNTIME_FIELDS as readonly string[]).includes(field)) continue;
				runtime.add(dep);
				if (rule && dep.startsWith(WORKSPACE_SCOPE) && dep !== packageName && !allowedWorkspace.has(dep)) {
					issues.push({
						kind: 'forbidden-workspace-dependency',
						packageName,
						file: pkgFile,
						specifier: dep,
						message: `${packageName} declares ${dep} in ${field}, outside the allowed graph (${[...allowedWorkspace].join(', ') || 'no workspace packages'}).`
					});
				}
			}
		}
		for (const peer of rule?.peers ?? []) {
			const misplaced = (['dependencies', 'optionalDependencies'] as const).filter((field) => pkg[field]?.[peer] !== undefined);
			if (misplaced.length > 0 || pkg.peerDependencies?.[peer] === undefined) {
				issues.push({
					kind: 'peer-only',
					packageName,
					file: pkgFile,
					specifier: peer,
					message: `${packageName} must declare ${peer} in peerDependencies only (the host provides it)${misplaced.length > 0 ? `, not in ${misplaced.join(' / ')}` : ''}.`
				});
			}
		}
		const subpathImports = Object.keys(pkg.imports ?? {});
		for (const file of await listSourceFiles(join(pkgDir, 'src'))) {
			filesScanned++;
			const rel = toPosix(relative(root, file));
			for (const { specifier, line } of extractImports(await readFile(file, 'utf8'), file)) {
				const at = { packageName, file: rel, line, specifier };
				if (specifier.startsWith('#')) {
					const declared = subpathImports.some((key) => key === specifier || (key.endsWith('*') && specifier.startsWith(key.slice(0, -1))));
					if (!declared) issues.push({ kind: 'unresolved-subpath-import', ...at, message: `'${specifier}' is not declared in the package.json "imports" field.` });
					continue;
				}
				if (isBunRuntime(specifier)) {
					issues.push({ kind: 'runtime-builtin', ...at, message: `'${specifier}' is a Bun runtime module; ${packageName} must run under Node and in browsers.` });
					continue;
				}
				if (isUrlSpecifier(specifier)) {
					issues.push({ kind: 'url-import', ...at, message: `'${specifier}' is a URL or protocol import; declare the package in package.json and import it by name.` });
					continue;
				}
				if (isNodeBuiltin(specifier)) {
					if (rule && !rule.node) issues.push({ kind: 'node-builtin', ...at, message: `'${specifier}' is a Node built-in; ${packageName} must run outside Node.` });
					continue;
				}
				const dep = packageNameOf(specifier);
				if (dep === undefined || dep === packageName) continue;
				if (dep.startsWith(WORKSPACE_SCOPE)) {
					addEdge(packageName, dep);
					if (rule && !allowedWorkspace.has(dep)) {
						issues.push({
							kind: 'forbidden-workspace-import',
							...at,
							message: `${packageName} may not import ${dep}; allowed: ${[...allowedWorkspace].join(', ') || 'no workspace packages'}.`
						});
					}
				} else if (rule?.forbidden?.some((f) => matchesPackage(dep, f)) || (rule?.externals && !rule.externals.includes(dep))) {
					issues.push({
						kind: 'forbidden-external',
						...at,
						message: rule.externals
							? `${packageName} may import only ${rule.externals.join(', ')} from third parties, not ${dep}.`
							: `${packageName} must never import ${dep}.`
					});
				}
				if (!runtime.has(dep)) {
					issues.push({
						kind: 'undeclared-dependency',
						...at,
						message: `${dep} is imported but not declared in dependencies or peerDependencies of ${packageName}.`
					});
				}
			}
		}
	}
	for (const cycle of findCycles(edges)) {
		issues.push({
			kind: 'cycle',
			packageName: cycle[0]!,
			message: `workspace dependency cycle: ${[...cycle, cycle[0]].join(' -> ')}`
		});
	}
	issues.sort(
		(a, b) =>
			(a.file ?? '￿').localeCompare(b.file ?? '￿') || (a.line ?? 0) - (b.line ?? 0) || a.message.localeCompare(b.message)
	);
	return { packages: names.sort(), filesScanned, issues };
}

/** Render a report as the lines the CLI prints (`file:line [kind] message`). */
export function formatDepReport(report: DepReport): string {
	if (report.issues.length === 0) {
		return `check-deps: OK (${report.packages.length} packages, ${report.filesScanned} source files)`;
	}
	const lines = report.issues.map((issue) => {
		const where = issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ''}` : issue.packageName;
		return `${where} [${issue.kind}] ${issue.message}`;
	});
	return [`check-deps: ${report.issues.length} problem(s)`, ...lines].join('\n');
}

/** Parse `--root <dir>` from CLI arguments; defaults to the repository containing this script. */
export function rootFromArgs(args: readonly string[], fallback: string): string {
	const index = args.indexOf('--root');
	const value = index >= 0 ? args[index + 1] : undefined;
	return resolve(value ?? fallback);
}

if (import.meta.main) {
	const root = rootFromArgs(process.argv.slice(2), join(import.meta.dir, '..'));
	const report = await checkDeps(root);
	const text = formatDepReport(report);
	if (report.issues.length) {
		console.error(text);
		process.exit(1);
	}
	console.log(text);
}
