/**
 * Builds the HyperFrames runtime bundles of `@canvasforge/exporter-hyperframes` (CF-401, plan
 * section 2.9): one single-file ES module per variant, from
 * `packages/exporter-hyperframes/runtime/entry-<variant>.ts` and the built `dist/` of the
 * CanvasForge packages (run `tsc -b` first; `bun run build` does both):
 *
 * - `2d`: core + renderer-pixi + video, with pixi.js, pixi-filters and mediabunny;
 * - `3d`: the same plus renderer-3d and three (and the three addons it loads on demand).
 *
 * Output, per variant, in `packages/exporter-hyperframes/dist/runtime/`:
 * `canvasforge-runtime-<variant>.js` (the bundle itself) and `runtime-<variant>.js` (an ES module
 * whose default export is `{ variant, source, sha256 }`, what the exporter loads through the
 * package's `#runtime-<variant>` import), plus `LICENSES-<variant>.txt` (see below).
 *
 * Determinism rewrite: in every bundled file under `node_modules/` (third-party code), references
 * to `performance.now`, `Date.now`, `Math.random`, `requestAnimationFrame` and
 * `cancelAnimationFrame` (bare, or through `globalThis` / `window` / `self`) become members of
 * `__cfShim` from `runtime/shim.ts` (frame time, per-frame seeded random, frame callbacks that
 * never fire). Found with the TypeScript parser, so comments and strings are left alone. A
 * third-party CommonJS file that uses one of them fails the build (it cannot import the shim).
 * CanvasForge's own code is not rewritten; the runtime guard (`runtime/guard.ts`) throws when it
 * calls these APIs in render mode.
 *
 * Licences: minifying drops most licence comments, so the build lists every third-party package
 * it bundled (from the files it loaded) and writes their licence texts, with CanvasForge's own,
 * as `licenses` next to `source`; the exporter writes them into each project as
 * `runtime/LICENSES.txt`, and the bundle starts with a comment that points there.
 *
 * Usage: `bun scripts/build-hyperframes-runtime.ts [--variant 2d|3d] [--no-minify]`.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = join(ROOT, 'packages/exporter-hyperframes');
const OUT_DIR = join(PACKAGE, 'dist/runtime');
const SHIM = join(PACKAGE, 'runtime/shim.ts');

export type RuntimeVariant = '2d' | '3d';
export const RUNTIME_VARIANTS: readonly RuntimeVariant[] = ['2d', '3d'];

/** `owner.member` → replacement (Maps, so names such as `constructor` never match an `Object.prototype` key). */
const MEMBER_REWRITES: ReadonlyMap<string, string> = new Map([
	['performance.now', '__cfShim.performanceNow'],
	['Date.now', '__cfShim.dateNow'],
	['Math.random', '__cfShim.random']
]);
const IDENTIFIER_REWRITES: ReadonlyMap<string, string> = new Map([
	['requestAnimationFrame', '__cfShim.requestAnimationFrame'],
	['cancelAnimationFrame', '__cfShim.cancelAnimationFrame']
]);
const GLOBAL_RECEIVERS = new Set(['globalThis', 'window', 'self']);
/** Cheap pre-check: files without any of these words are not parsed. */
const QUICK = /\b(?:performance|Date|Math|requestAnimationFrame|cancelAnimationFrame)\b/u;

/** One text replacement. */
interface Edit {
	start: number;
	end: number;
	text: string;
}

function receiverName(node: ts.Expression): string | undefined {
	let inner = node;
	while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
	if (ts.isIdentifier(inner)) return inner.text;
	if (ts.isPropertyAccessExpression(inner) && ts.isIdentifier(inner.expression) && GLOBAL_RECEIVERS.has(inner.expression.text)) return inner.name.text;
	return undefined;
}

function isDeclarationName(node: ts.Identifier): boolean {
	const parent = node.parent;
	if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
	if (
		(ts.isPropertyAssignment(parent) ||
			ts.isPropertyDeclaration(parent) ||
			ts.isMethodDeclaration(parent) ||
			ts.isGetAccessorDeclaration(parent) ||
			ts.isSetAccessorDeclaration(parent) ||
			ts.isVariableDeclaration(parent) ||
			ts.isFunctionDeclaration(parent) ||
			ts.isFunctionExpression(parent) ||
			ts.isParameter(parent) ||
			ts.isBindingElement(parent) ||
			ts.isClassDeclaration(parent)) &&
		parent.name === node
	) {
		return true;
	}
	if (ts.isLabeledStatement(parent) && parent.label === node) return true;
	return ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent);
}

/**
 * The rewritten text of one third-party module, or `undefined` when it uses none of the APIs.
 * @throws Error for a CommonJS file that uses one (it cannot import the shim).
 */
export function rewriteForDeterminism(source: string, file: string, shimImport: string): string | undefined {
	if (!QUICK.test(source)) return undefined;
	const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
	const edits: Edit[] = [];
	const visit = (node: ts.Node): void => {
		if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && !ts.isPropertyAccessChain(node)) {
			const name = ts.isPropertyAccessExpression(node) ? node.name.text : ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
			const owner = name === undefined ? undefined : receiverName(node.expression);
			const member = owner === undefined || name === undefined ? undefined : MEMBER_REWRITES.get(`${owner}.${name}`);
			const timer = name !== undefined && GLOBAL_RECEIVERS.has(receiverName(node.expression) ?? '') && ts.isIdentifier(node.expression) ? IDENTIFIER_REWRITES.get(name) : undefined;
			const replacement = member ?? timer;
			// Assignments to these globals (polyfills) are left alone.
			const assigned = ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
			if (replacement && !assigned) {
				edits.push({ start: node.getStart(sf), end: node.getEnd(), text: replacement });
				return;
			}
		} else if (ts.isIdentifier(node) && IDENTIFIER_REWRITES.has(node.text) && !isDeclarationName(node)) {
			const replacement = IDENTIFIER_REWRITES.get(node.text)!;
			if (ts.isShorthandPropertyAssignment(node.parent)) edits.push({ start: node.getStart(sf), end: node.getEnd(), text: `${node.text}: ${replacement}` });
			else edits.push({ start: node.getStart(sf), end: node.getEnd(), text: replacement });
			return;
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	if (edits.length === 0) return undefined;
	const isModule = sf.statements.some(
		(statement) =>
			ts.isImportDeclaration(statement) ||
			ts.isExportDeclaration(statement) ||
			ts.isExportAssignment(statement) ||
			(ts.canHaveModifiers(statement) && (ts.getModifiers(statement) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
	);
	if (!isModule) {
		throw new Error(`${file}: CommonJS/script file uses ${edits.map((edit) => source.slice(edit.start, edit.end)).join(', ')}; it cannot import the determinism shim`);
	}
	let out = source;
	for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
	return `import { __cfShim } from ${JSON.stringify(shimImport)};\n${out}`;
}

/** One third-party package bundled into the runtime. */
export interface BundledPackage {
	name: string;
	version: string;
	/** SPDX expression from its package.json. */
	license: string;
	/** Its licence file(s) as shipped, or a notice built from package.json when it ships none. */
	text: string;
}

/** Root folder of the package that owns a file under `node_modules/`, or `undefined`. */
export function packageRootOf(file: string): string | undefined {
	const normalized = file.replace(/\\/gu, '/');
	const at = normalized.lastIndexOf('/node_modules/');
	if (at < 0) return undefined;
	const rest = normalized.slice(at + '/node_modules/'.length).split('/');
	const depth = rest[0]?.startsWith('@') ? 2 : 1;
	if (rest.length <= depth) return undefined;
	return normalized.slice(0, at + '/node_modules/'.length) + rest.slice(0, depth).join('/');
}

const LICENSE_FILE = /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/iu;

/** The packages that own `files` (paths under `node_modules/`), with their licences, sorted by name. */
export function collectLicenses(files: readonly string[]): BundledPackage[] {
	const roots = new Set<string>();
	for (const file of files) {
		const root = packageRootOf(file);
		if (root) roots.add(root);
	}
	const out = new Map<string, BundledPackage>();
	for (const root of roots) {
		const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string; version: string; license?: string; author?: string | { name?: string } };
		const licenseFiles = readdirSync(root)
			.filter((name) => LICENSE_FILE.test(name))
			.sort();
		const author = typeof manifest.author === 'string' ? manifest.author : manifest.author?.name;
		const text =
			licenseFiles.length > 0
				? licenseFiles.map((name) => readFileSync(join(root, name), 'utf8').trim()).join('\n\n')
				: `${manifest.name} ships no licence file. package.json: "license": ${JSON.stringify(manifest.license ?? 'UNKNOWN')}${author ? `, author ${author}` : ''}.`;
		out.set(`${manifest.name}@${manifest.version}`, { name: manifest.name, version: manifest.version, license: manifest.license ?? 'UNKNOWN', text });
	}
	return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));
}

/** The `runtime/LICENSES.txt` text of a bundle: CanvasForge's licence, then each bundled package. */
export function licensesText(variant: RuntimeVariant, packages: readonly BundledPackage[], extra: readonly { title: string; text: string }[] = []): string {
	const own = readFileSync(join(ROOT, 'LICENSE'), 'utf8').trim();
	const sections = [
		`Licences of runtime/canvasforge-runtime.js (CanvasForge HyperFrames runtime, ${variant} variant).`,
		'The bundle contains CanvasForge and the third-party packages listed below, each under its own licence.',
		`Bundled packages: ${packages.map((pkg) => `${pkg.name}@${pkg.version} (${pkg.license})`).join(', ')}.`,
		`==== CanvasForge (MIT) ====\n${own}`,
		...packages.map((pkg) => `==== ${pkg.name}@${pkg.version} (${pkg.license}) ====\n${pkg.text}`),
		...extra.map((entry) => `==== ${entry.title} ====\n${entry.text}`)
	];
	return `${sections.join('\n\n')}\n`;
}

/**
 * Notices of bundled files that carry their own licence header inside a package (three's
 * meshopt decoder is meshoptimizer's, MIT): the file's leading comment lines, as shipped.
 */
function embeddedNotices(files: readonly string[]): { title: string; text: string }[] {
	const out: { title: string; text: string }[] = [];
	for (const file of [...new Set(files)].sort()) {
		const normalized = file.replace(/\\/gu, '/');
		if (!normalized.endsWith('/three/examples/jsm/libs/meshopt_decoder.module.js')) continue;
		const header = readFileSync(file, 'utf8')
			.split('\n')
			.filter((line, index, lines) => line.startsWith('//') && lines.slice(0, index).every((before) => before.startsWith('//')))
			.map((line) => line.replace(/^\/\/\s?/u, ''))
			.join('\n');
		if (header) out.push({ title: 'three/examples/jsm/libs/meshopt_decoder.module.js (meshoptimizer)', text: header });
	}
	return out;
}

/** Statistics of one build. */
export interface RuntimeBuild {
	variant: RuntimeVariant;
	source: string;
	sha256: string;
	rewrittenFiles: string[];
	/** Third-party packages in the bundle. */
	packages: BundledPackage[];
	/** `runtime/LICENSES.txt` of a project that ships this bundle. */
	licenses: string;
}

/** Absolute paths of the input files with bytes in the build's output, from its metafile. */
function bundledInputs(result: { metafile?: unknown }): string[] {
	const metafile = result.metafile as { outputs?: Record<string, { inputs?: Record<string, { bytesInOutput?: number }> }> } | undefined;
	const outputs = Object.values(metafile?.outputs ?? {});
	if (outputs.length === 0) throw new Error('the build returned no metafile; cannot list the bundled packages for runtime/LICENSES.txt');
	const files: string[] = [];
	for (const output of outputs) {
		for (const [path, input] of Object.entries(output.inputs ?? {})) if ((input.bytesInOutput ?? 0) > 0) files.push(resolve(process.cwd(), path));
	}
	return files.sort();
}

/** Build one variant (see the module comment) and return its text without writing anything. */
export async function buildRuntime(variant: RuntimeVariant, options: { minify?: boolean } = {}): Promise<RuntimeBuild> {
	const rewrittenFiles: string[] = [];
	const result = await Bun.build({
		entrypoints: [join(PACKAGE, `runtime/entry-${variant}.ts`)],
		target: 'browser',
		format: 'esm',
		splitting: false,
		minify: options.minify ?? true,
		sourcemap: 'none',
		// The metafile says which input files reached the output (tree-shaken packages are not bundled).
		metafile: true,
		define: { 'process.env.NODE_ENV': '"production"' },
		plugins: [
			{
				name: 'canvasforge-determinism-shim',
				setup(build) {
					build.onLoad({ filter: /[\\/]node_modules[\\/].*\.(?:m?js|cjs)$/u }, async (args) => {
						const text = await Bun.file(args.path).text();
						const rewritten = rewriteForDeterminism(text, args.path, SHIM);
						const normalized = args.path.replace(/\\/gu, '/');
						if (rewritten !== undefined) rewrittenFiles.push(normalized.slice(normalized.lastIndexOf('node_modules/') + 'node_modules/'.length));
						return { contents: rewritten ?? text, loader: 'js' };
					});
				}
			}
		]
	});
	if (!result.success) throw new AggregateError(result.logs, `runtime ${variant}: build failed`);
	if (result.outputs.length !== 1) throw new Error(`runtime ${variant}: expected one output file, got ${result.outputs.length}`);
	const bundledFiles = bundledInputs(result);
	const packages = collectLicenses(bundledFiles);
	const licenses = licensesText(variant, packages, embeddedNotices(bundledFiles));
	const header = `/*! CanvasForge HyperFrames runtime (${variant}). MIT. Bundles ${packages.map((pkg) => pkg.name).join(', ')}; their licences are in ./LICENSES.txt */\n`;
	const source = header + (await result.outputs[0]!.text());
	if (/\bimport\s*\(\s*["'`]/u.test(source) || /^import\b|\bfrom\s*["'][./]/mu.test(source)) {
		throw new Error(`runtime ${variant}: the bundle still imports other files; it must be a single file`);
	}
	const sha256 = createHash('sha256').update(source).digest('hex');
	return { variant, source, sha256, rewrittenFiles: rewrittenFiles.sort(), packages, licenses };
}

/**
 * Write a build's files into `dir` (default the package's `dist/runtime`): the bundle, the module the
 * exporter imports, its declarations and `LICENSES-<variant>.txt`. The published package leaves the
 * bare bundle out (`files` in its package.json; nothing imports it) and ships the licence file, since
 * the module carries the bundled third-party code (CF-506).
 */
export function writeRuntime(build: RuntimeBuild, dir = OUT_DIR): void {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, `canvasforge-runtime-${build.variant}.js`), build.source);
	const module = `// Generated by scripts/build-hyperframes-runtime.ts. Do not edit.\nexport default ${JSON.stringify({ variant: build.variant, source: build.source, sha256: build.sha256, licenses: build.licenses })};\n`;
	writeFileSync(join(dir, `runtime-${build.variant}.js`), module);
	writeFileSync(join(dir, `runtime-${build.variant}.d.ts`), readFileSync(join(PACKAGE, 'runtime/runtime-source.d.ts'), 'utf8'));
	writeFileSync(join(dir, `LICENSES-${build.variant}.txt`), build.licenses);
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const only = args.includes('--variant') ? (args[args.indexOf('--variant') + 1] as RuntimeVariant) : undefined;
	if (only !== undefined && !RUNTIME_VARIANTS.includes(only)) throw new Error(`unknown variant ${String(only)}`);
	for (const variant of only ? [only] : RUNTIME_VARIANTS) {
		const build = await buildRuntime(variant, { minify: !args.includes('--no-minify') });
		writeRuntime(build);
		console.log(`runtime ${variant}: ${(build.source.length / 1024).toFixed(0)} KiB, sha256 ${build.sha256.slice(0, 12)}…, ${build.rewrittenFiles.length} third-party files rewritten, packages: ${build.packages.map((pkg) => `${pkg.name} (${pkg.license})`).join(', ')}`);
	}
}
