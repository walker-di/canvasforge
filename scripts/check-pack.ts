/**
 * `bun run check:pack` (CF-506): pack every public `@canvasforge/*` package the way the release
 * workflow does (`bun pm pack`, which rewrites `workspace:` ranges to the versions in the tree) and
 * check each tarball before anything reaches npm:
 *
 * - `manifest`: the published package.json has the publish metadata (name and version of the
 *   workspace package, description, MIT licence, `type: module`, repository with its directory,
 *   homepage, bugs, keywords, `sideEffects`, `engines.node`, `files`, `publishConfig` with
 *   `access: public` and `provenance: true`), an `exports['.']` with `types` first and `default`,
 *   and no install-time lifecycle script;
 * - `workspace-protocol`: no dependency field keeps a `workspace:` range, and every range on
 *   another CanvasForge package accepts the version that package has in the tree;
 * - `missing-target`: every `exports` / `imports` / `types` / `svelte` target is a file in the
 *   tarball (declarations end in `.d.ts`);
 * - `stray-file`: only package.json, README.md, LICENSE, CHANGELOG.md, `dist/`, `src/` (when
 *   `files` lists it) and files `files` names one by one are shipped, and never tests, snapshots,
 *   `node_modules`, `.tsbuildinfo` or `.env` files;
 * - `licence`: LICENSE is the repository's MIT text, README.md is there, and each bundled
 *   HyperFrames runtime (`dist/runtime/runtime-<variant>.js`) has its `LICENSES-<variant>.txt`;
 * - `undeclared-import`: every bare specifier imported by shipped JavaScript, declarations or
 *   Svelte components is the package itself, a Node built-in, or in `dependencies`,
 *   `peerDependencies` or `optionalDependencies` (a declaration that imports a devDependency
 *   breaks the consumer's type-check);
 * - `untyped-import`: a declaration file imports a package that ships no types of its own (`three`,
 *   `react`) and the manifest does not declare its `@types/` package (an optional peer is enough), so
 *   a consumer type-checking with `skipLibCheck: false` gets TS7016;
 * - `peer`: a peer marked optional (`peerDependenciesMeta`) is a required peer of a CanvasForge
 *   package this one depends on (directly or not), so npm installs it anyway and "optional" is not
 *   true;
 * - `consumer` (`checkConsumer`, run by `checkPacks` unless `consumer: false`): the tarballs installed
 *   as a consumer has them (copied into a scratch `node_modules`, with every third-party package they
 *   declare, optional peers included, linked from this repository's install and nothing else). A
 *   TypeScript file that imports every package type-checks with `strict` and `skipLibCheck: false`
 *   (errors in our declarations count; third-party declarations are theirs), and Node imports every
 *   package except the Svelte components, which need a bundler.
 *
 * Needs the built packages (`bun run build`). Usage:
 * `bun scripts/check-pack.ts [--out <dir>] [--keep]` (`--keep` leaves the tarballs and their
 * extracted contents on disk and prints where).
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

export const REPO_ROOT = resolve(import.meta.dir, '..');
export const REPOSITORY_URL = 'git+https://github.com/walker-di/canvasforge.git';

type Manifest = Record<string, unknown>;

/** A public workspace package under `packages/`. */
export interface WorkspacePackage {
	readonly name: string;
	readonly version: string;
	/** Absolute directory. */
	readonly dir: string;
	/** Directory relative to the repository root (`packages/core`). */
	readonly relDir: string;
	readonly manifest: Manifest;
}

/** What a tarball holds: its package.json and file list (paths without the `package/` prefix). */
export interface PackedPackage {
	readonly manifest: Manifest;
	readonly files: readonly string[];
	/** Text of a shipped file, or `undefined` when it is not in the tarball. */
	readonly text: (path: string) => string | undefined;
}

export type PackIssueCode = 'manifest' | 'workspace-protocol' | 'missing-target' | 'stray-file' | 'licence' | 'undeclared-import' | 'untyped-import' | 'peer' | 'consumer' | 'pack-failed';

export interface PackIssue {
	readonly package: string;
	readonly code: PackIssueCode;
	readonly message: string;
}

const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies'] as const;
const RUNTIME_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack'];
const ALWAYS_ALLOWED = new Set(['package.json', 'README.md', 'LICENSE', 'CHANGELOG.md']);
const FORBIDDEN = [
	/(^|\/)(test|tests|__tests__|__screenshots__|__actual__|node_modules|\.svelte-kit)\//u,
	/\.(test|spec|browser\.test)\.[cm]?[jt]sx?$/u,
	/\.tsbuildinfo$/u,
	/(^|\/)\.env(\.|$)/u,
	/(^|\/)\.DS_Store$/u
];

/** Public (not `private`) workspace packages under `packages/`, sorted by name. */
export function publicPackages(root = REPO_ROOT): WorkspacePackage[] {
	const out: WorkspacePackage[] = [];
	for (const entry of readdirSync(join(root, 'packages'))) {
		const dir = join(root, 'packages', entry);
		const file = join(dir, 'package.json');
		if (!existsSync(file)) continue;
		const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
		if (manifest.private === true) continue;
		out.push({ name: String(manifest.name), version: String(manifest.version), dir, relDir: `packages/${entry}`, manifest });
	}
	return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** `bun pm pack` one package into `outDir`; returns the tarball path. */
export function packPackage(pkg: WorkspacePackage, outDir: string): string {
	mkdirSync(outDir, { recursive: true });
	const result = spawnSync('bun', ['pm', 'pack', '--destination', outDir, '--quiet', '--ignore-scripts'], { cwd: pkg.dir, encoding: 'utf8' });
	if (result.status !== 0) throw new Error(`bun pm pack failed in ${pkg.relDir}: ${result.stderr || result.stdout}`);
	const tarball = result.stdout.trim().split('\n').at(-1)!.trim();
	if (!tarball.endsWith('.tgz') || !existsSync(tarball)) throw new Error(`bun pm pack in ${pkg.relDir} printed no tarball path: ${result.stdout}`);
	return tarball;
}

/** Extract a tarball into `dir` (created) and read it. */
export function readTarball(tarball: string, dir: string): PackedPackage {
	mkdirSync(dir, { recursive: true });
	const result = spawnSync('tar', ['-xzf', tarball, '-C', dir], { encoding: 'utf8' });
	if (result.status !== 0) throw new Error(`tar failed on ${tarball}: ${result.stderr}`);
	const base = join(dir, 'package');
	const files: string[] = [];
	const walk = (current: string): void => {
		for (const name of readdirSync(current)) {
			const full = join(current, name);
			if (statSync(full).isDirectory()) walk(full);
			else files.push(relative(base, full).split('\\').join('/'));
		}
	};
	walk(base);
	files.sort();
	const set = new Set(files);
	return {
		manifest: JSON.parse(readFileSync(join(base, 'package.json'), 'utf8')) as Manifest,
		files,
		text: (path) => (set.has(path) ? readFileSync(join(base, path), 'utf8') : undefined)
	};
}

/** Every string target of an `exports` / `imports` value, with the condition path that leads to it. */
function targets(value: unknown, path: string[] = []): { target: string; conditions: string[] }[] {
	if (typeof value === 'string') return [{ target: value, conditions: path }];
	if (Array.isArray(value)) return value.flatMap((item) => targets(item, path));
	if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => targets(item, [...path, key]));
	return [];
}

/** The package name of a bare specifier (`@scope/name/sub` -> `@scope/name`, `name/sub` -> `name`). */
export function packageNameOf(specifier: string): string {
	const parts = specifier.split('/');
	return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

const IMPORT_PATTERNS = [
	/(?:^|[\s;}])(?:import|export)\s(?:type\s)?[^'";]*?\sfrom\s*['"]([^'"\n]+)['"]/gmu,
	/(?:^|[\s;])import\s*['"]([^'"\n]+)['"]/gmu,
	/\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/gu
];

/** `source` without block comments and `//` line comments (JSDoc examples mention imports too). */
function stripComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//gu, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/gmu, '$1');
}

/** Bare module specifiers a shipped file imports (relative, `#` and URL-like specifiers are left out; comments are ignored). */
export function bareImports(source: string): string[] {
	const found = new Set<string>();
	const code = stripComments(source);
	for (const pattern of IMPORT_PATTERNS) {
		for (const match of code.matchAll(pattern)) {
			const specifier = match[1]!;
			if (/^[./#]/u.test(specifier) || /^[a-z][a-z0-9+.-]*:/iu.test(specifier)) {
				if (specifier.startsWith('node:')) found.add(specifier);
				continue;
			}
			found.add(specifier);
		}
	}
	return [...found].sort();
}

const BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

/** The DefinitelyTyped package of `name` (`three` -> `@types/three`, `@scope/name` -> `@types/scope__name`). */
export function typesPackageOf(name: string): string {
	return `@types/${name.startsWith('@') ? name.slice(1).replace('/', '__') : name}`;
}

/** The directory of the installed package `name` as `fromDir` (a workspace package) resolves it, or `undefined`. */
function installedDir(name: string, fromDir: string, root: string): string | undefined {
	for (const dir of [join(fromDir, 'node_modules', name), join(root, 'node_modules', name)]) if (existsSync(join(dir, 'package.json'))) return dir;
	return undefined;
}

/** Whether the installed package `name` ships declarations of its own (`types` / `typings`, a `types` export condition, or `index.d.ts`); `true` when it is not installed. */
export function shipsOwnTypes(name: string, fromDir: string, root = REPO_ROOT): boolean {
	const dir = installedDir(name, fromDir, root);
	if (!dir) return true;
	const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;
	if (typeof manifest.types === 'string' || typeof manifest.typings === 'string') return true;
	if (targets(manifest.exports).some((target) => target.conditions.includes('types'))) return true;
	return existsSync(join(dir, 'index.d.ts'));
}

/** Required (not optional) peers of the CanvasForge packages `manifest` depends on, directly or not: peer -> the package that requires it. */
function requiredPeersOfDependencies(manifest: Manifest, workspace: ReadonlyMap<string, Manifest>): Map<string, string> {
	const peers = new Map<string, string>();
	const seen = new Set<string>();
	const visit = (m: Manifest): void => {
		for (const dep of Object.keys((m.dependencies ?? {}) as Record<string, string>)) {
			const next = workspace.get(dep);
			if (!next || seen.has(dep)) continue;
			seen.add(dep);
			const meta = (next.peerDependenciesMeta ?? {}) as Record<string, { optional?: boolean }>;
			for (const peer of Object.keys((next.peerDependencies ?? {}) as Record<string, string>)) if (meta[peer]?.optional !== true && !peers.has(peer)) peers.set(peer, dep);
			visit(next);
		}
	};
	visit(manifest);
	return peers;
}

/**
 * Check one packed package against its workspace source. `versions`: workspace package name -> version;
 * `workspace`: workspace package name -> manifest (for the `peer` rule); `shipsOwnTypes`: whether an
 * installed third-party package has declarations of its own (for the `untyped-import` rule).
 */
export function verifyPackage(input: {
	packed: PackedPackage;
	source: WorkspacePackage;
	versions: ReadonlyMap<string, string>;
	rootLicense: string;
	workspace?: ReadonlyMap<string, Manifest>;
	shipsOwnTypes?: (name: string) => boolean;
}): PackIssue[] {
	const { packed, source, versions, rootLicense, workspace, shipsOwnTypes: hasTypes } = input;
	const m = packed.manifest;
	const issues: PackIssue[] = [];
	const add = (code: PackIssueCode, message: string): void => void issues.push({ package: source.name, code, message });
	const files = new Set(packed.files);

	// Manifest metadata.
	if (m.name !== source.name) add('manifest', `name is ${String(m.name)}, expected ${source.name}`);
	if (m.version !== source.version) add('manifest', `version is ${String(m.version)}, expected ${source.version}`);
	if (m.private === true) add('manifest', 'is private');
	if (typeof m.description !== 'string' || m.description.trim() === '') add('manifest', 'has no description');
	if (m.license !== 'MIT') add('manifest', `license is ${String(m.license)}, expected MIT`);
	if (m.type !== 'module') add('manifest', 'is not "type": "module"');
	const repository = m.repository as { type?: string; url?: string; directory?: string } | undefined;
	if (repository?.type !== 'git' || repository.url !== REPOSITORY_URL || repository.directory !== source.relDir) {
		add('manifest', `repository must be { type: git, url: ${REPOSITORY_URL}, directory: ${source.relDir} }`);
	}
	if (typeof m.homepage !== 'string' || !m.homepage.startsWith('https://')) add('manifest', 'has no https homepage');
	if (typeof (m.bugs as { url?: unknown } | undefined)?.url !== 'string') add('manifest', 'has no bugs.url');
	if (!Array.isArray(m.keywords) || !m.keywords.includes('canvasforge')) add('manifest', 'keywords must include "canvasforge"');
	if (m.sideEffects !== false && !Array.isArray(m.sideEffects)) add('manifest', 'sideEffects must be false or a list of files');
	if (typeof (m.engines as { node?: unknown } | undefined)?.node !== 'string') add('manifest', 'has no engines.node');
	if (!Array.isArray(m.files)) add('manifest', 'has no files allow-list');
	const publishConfig = m.publishConfig as { access?: unknown; provenance?: unknown } | undefined;
	if (publishConfig?.access !== 'public' || publishConfig.provenance !== true) add('manifest', 'publishConfig must be { access: "public", provenance: true }');
	const scripts = (m.scripts ?? {}) as Record<string, unknown>;
	for (const name of INSTALL_SCRIPTS) if (name in scripts) add('manifest', `ships the lifecycle script "${name}"`);
	const root = (m.exports as Record<string, unknown> | undefined)?.['.'];
	if (!root || typeof root !== 'object' || Array.isArray(root)) add('manifest', 'exports["."] must be a conditions object');
	else {
		const keys = Object.keys(root);
		if (keys[0] !== 'types') add('manifest', 'exports["."] must list "types" first');
		if (!keys.includes('default')) add('manifest', 'exports["."] has no "default"');
	}

	// Dependency ranges.
	for (const field of DEPENDENCY_FIELDS) {
		for (const [dep, range] of Object.entries((m[field] ?? {}) as Record<string, string>)) {
			if (range.startsWith('workspace:')) {
				add('workspace-protocol', `${field}.${dep} is still "${range}"`);
				continue;
			}
			const version = versions.get(dep);
			if (version !== undefined && field !== 'devDependencies' && !Bun.semver.satisfies(version, range)) {
				add('workspace-protocol', `${field}.${dep} is "${range}", which does not accept the workspace version ${version}`);
			}
		}
	}

	// Entry points.
	const entryTargets = [
		...targets(m.exports).map((t) => ({ ...t, field: 'exports' })),
		...targets(m.imports).map((t) => ({ ...t, field: 'imports' })),
		...(['types', 'svelte', 'main', 'module'] as const).filter((key) => typeof m[key] === 'string').map((key) => ({ target: m[key] as string, conditions: [key], field: key }))
	];
	for (const { target, conditions, field } of entryTargets) {
		if (!target.startsWith('./')) {
			add('missing-target', `${field} ${conditions.join('.')} -> ${target} is not a ./ path`);
			continue;
		}
		const path = target.slice(2);
		if (path.includes('*')) {
			const pattern = new RegExp(`^${path.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/gu, '\\$&')).join('.+')}$`, 'u');
			if (!packed.files.some((file) => pattern.test(file))) add('missing-target', `${field} ${conditions.join('.')} -> ${target} matches no file`);
		} else if (!files.has(path)) add('missing-target', `${field} ${conditions.join('.')} -> ${target} is not in the tarball`);
		if (conditions.includes('types') && !/\.d\.[cm]?ts$/u.test(path)) add('missing-target', `${field} ${conditions.join('.')} -> ${target} is not a declaration file`);
	}

	// Shipped files.
	const listed = (Array.isArray(m.files) ? (m.files as string[]) : []).filter((entry) => !entry.startsWith('!') && !entry.includes('*'));
	const shipsSource = listed.includes('src');
	for (const file of packed.files) {
		if (FORBIDDEN.some((pattern) => pattern.test(file))) {
			add('stray-file', `ships ${file}`);
			continue;
		}
		const allowed = ALWAYS_ALLOWED.has(file) || file.startsWith('dist/') || (shipsSource && file.startsWith('src/')) || listed.includes(file);
		if (!allowed) add('stray-file', `ships ${file}, which is outside the allow-list`);
	}

	// Licence and README.
	const licence = packed.text('LICENSE');
	if (licence === undefined) add('licence', 'has no LICENSE');
	else if (licence.trim() !== rootLicense.trim()) add('licence', 'LICENSE differs from the repository LICENSE');
	if (!files.has('README.md')) add('licence', 'has no README.md');
	for (const file of packed.files) {
		const runtime = /^dist\/runtime\/runtime-([a-z0-9]+)\.js$/u.exec(file);
		if (runtime && !files.has(`dist/runtime/LICENSES-${runtime[1]}.txt`)) add('licence', `${file} bundles third-party code but dist/runtime/LICENSES-${runtime[1]}.txt is missing`);
	}

	// Bare imports of shipped code.
	const declared = new Set<string>([source.name]);
	for (const field of RUNTIME_FIELDS) for (const dep of Object.keys((m[field] ?? {}) as Record<string, string>)) declared.add(dep);
	const undeclared = new Map<string, string>();
	for (const file of packed.files) {
		// The runtime bundles are self-contained single files (a string holds the bundle).
		if (!file.startsWith('dist/') || file.startsWith('dist/runtime/')) continue;
		if (!/\.(?:[cm]?js|d\.[cm]?ts|svelte)$/u.test(file)) continue;
		for (const specifier of bareImports(packed.text(file) ?? '')) {
			if (BUILTINS.has(specifier) || BUILTINS.has(specifier.split('/')[0]!)) continue;
			const name = packageNameOf(specifier);
			if (!declared.has(name) && !undeclared.has(name)) undeclared.set(name, file);
		}
	}
	for (const [name, file] of undeclared) add('undeclared-import', `${file} imports ${name}, which is not in dependencies, peerDependencies or optionalDependencies`);

	// Declarations importing a package without types of its own need its @types package.
	if (hasTypes) {
		const untyped = new Map<string, string>();
		for (const file of packed.files) {
			if (!file.startsWith('dist/') || !/\.d\.[cm]?ts$/u.test(file)) continue;
			for (const specifier of bareImports(packed.text(file) ?? '')) {
				if (BUILTINS.has(specifier) || BUILTINS.has(specifier.split('/')[0]!)) continue;
				const name = packageNameOf(specifier);
				if (name === source.name || name.startsWith('@types/') || versions.has(name) || untyped.has(name)) continue;
				if (!hasTypes(name) && !declared.has(typesPackageOf(name))) untyped.set(name, file);
			}
		}
		for (const [name, file] of untyped) add('untyped-import', `${file} imports ${name}, which ships no types; declare ${typesPackageOf(name)} in peerDependencies (optional) or dependencies, or a consumer's type-check fails with TS7016`);
	}

	// Optional peers that a dependency requires (npm installs them anyway).
	if (workspace) {
		const required = requiredPeersOfDependencies(m, workspace);
		const meta = (m.peerDependenciesMeta ?? {}) as Record<string, { optional?: boolean }>;
		for (const [peer, value] of Object.entries(meta)) {
			const via = required.get(peer);
			if (value.optional === true && via) add('peer', `${peer} is an optional peer, but its dependency ${via} requires it, so npm installs it anyway: make it a required peer here, or optional in ${via}`);
		}
	}

	return issues;
}

export interface PackReport {
	readonly packages: { name: string; version: string; tarball: string; files: number; bytes: number }[];
	readonly issues: PackIssue[];
}

/** What `verifyPackage` needs besides the tarball, for the packages under `root`. */
export function verifyContext(root = REPO_ROOT): { versions: Map<string, string>; workspace: Map<string, Manifest>; rootLicense: string } {
	const all = publicPackages(root);
	return { versions: new Map(all.map((pkg) => [pkg.name, pkg.version])), workspace: new Map(all.map((pkg) => [pkg.name, pkg.manifest])), rootLicense: readFileSync(join(root, 'LICENSE'), 'utf8') };
}

/**
 * Install the extracted tarballs (`dir` holds `package/`) the way a consumer gets them, into
 * `<outDir>/consumer`, then type-check an import of every package and import each one in Node.
 * Third-party packages are linked from this repository's install: only those the tarballs declare.
 */
export function checkConsumer(options: { root?: string; outDir: string; packages: readonly { pkg: WorkspacePackage; dir: string }[] }): PackIssue[] {
	const root = options.root ?? REPO_ROOT;
	const project = join(options.outDir, 'consumer');
	const issues: PackIssue[] = [];
	const add = (pkg: string, message: string): void => void issues.push({ package: pkg, code: 'consumer', message });
	rmSync(project, { recursive: true, force: true });
	mkdirSync(join(project, 'node_modules'), { recursive: true });
	const linked = new Set<string>();
	const nodeImports: string[] = [];
	for (const { pkg, dir } of options.packages) {
		const manifest = JSON.parse(readFileSync(join(dir, 'package', 'package.json'), 'utf8')) as Manifest;
		cpSync(join(dir, 'package'), join(project, 'node_modules', pkg.name), { recursive: true });
		if (typeof manifest.svelte !== 'string') nodeImports.push(pkg.name);
		for (const field of RUNTIME_FIELDS) {
			for (const dep of Object.keys((manifest[field] ?? {}) as Record<string, string>)) {
				if (dep.startsWith('@canvasforge/') || linked.has(dep)) continue;
				const from = installedDir(dep, pkg.dir, root);
				if (!from) {
					add(pkg.name, `${field}.${dep} is not installed in this repository, so the consumer check cannot link it`);
					continue;
				}
				mkdirSync(dirname(join(project, 'node_modules', dep)), { recursive: true });
				symlinkSync(realpathSync(from), join(project, 'node_modules', dep), 'dir');
				linked.add(dep);
			}
		}
	}
	const names = options.packages.map(({ pkg }) => pkg.name);
	writeFileSync(join(project, 'package.json'), `${JSON.stringify({ name: 'canvasforge-consumer', private: true, type: 'module' }, null, 2)}\n`);
	writeFileSync(join(project, 'index.ts'), names.map((name, i) => `export type * as m${i} from '${name}';`).join('\n') + '\n');
	const compilerOptions = { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'es2023', lib: ['es2023', 'dom', 'dom.iterable'], skipLibCheck: false, noEmit: true, types: [] };
	writeFileSync(join(project, 'tsconfig.json'), `${JSON.stringify({ compilerOptions, files: ['index.ts'] }, null, 2)}\n`);
	const tsc = spawnSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', project], { cwd: project, encoding: 'utf8' });
	// Our declarations and the consumer file; third-party declarations are not ours to fix.
	for (const line of `${tsc.stdout}\n${tsc.stderr}`.split('\n')) {
		const match = /^(?:node_modules\/((?:@[^/]+\/)?[^/]+)\/|index\.ts)/u.exec(line);
		if (!match || !/error TS\d+/u.test(line)) continue;
		const owner = match[1];
		if (owner !== undefined && !names.includes(owner)) continue;
		add(owner ?? 'consumer', `tsc (skipLibCheck: false): ${line.trim()}`);
	}
	const script = `const failed = [];\nfor (const name of ${JSON.stringify(nodeImports)}) {\n\ttry { await import(name); } catch (error) { failed.push([name, String(error && error.message || error).split('\\n')[0]]); }\n}\nconsole.log(JSON.stringify(failed));\n`;
	writeFileSync(join(project, 'import-all.mjs'), script);
	const node = spawnSync('node', ['import-all.mjs'], { cwd: project, encoding: 'utf8' });
	if (node.status !== 0 || node.error) add('consumer', `node could not run the import check: ${node.error?.message ?? node.stderr}`);
	else for (const [name, message] of JSON.parse(node.stdout.trim().split('\n').at(-1)!) as [string, string][]) add(name, `node: import('${name}') failed: ${message}`);
	return issues;
}

/** Pack and check every public package (or `only` of them); tarballs go to `outDir`. `consumer: false` skips `checkConsumer`. */
export function checkPacks(options: { root?: string; outDir: string; only?: readonly string[]; consumer?: boolean }): PackReport {
	const root = options.root ?? REPO_ROOT;
	const all = publicPackages(root);
	const { versions, workspace, rootLicense } = verifyContext(root);
	const report: PackReport = { packages: [], issues: [] };
	const extracted: { pkg: WorkspacePackage; dir: string }[] = [];
	for (const pkg of all) {
		if (options.only && !options.only.includes(pkg.name)) continue;
		let tarball: string;
		try {
			tarball = packPackage(pkg, join(options.outDir, 'tarballs'));
		} catch (error) {
			report.issues.push({ package: pkg.name, code: 'pack-failed', message: (error as Error).message });
			continue;
		}
		const dir = join(options.outDir, 'extracted', pkg.relDir.replace('/', '-'));
		const packed = readTarball(tarball, dir);
		extracted.push({ pkg, dir });
		report.packages.push({ name: pkg.name, version: pkg.version, tarball, files: packed.files.length, bytes: statSync(tarball).size });
		report.issues.push(...verifyPackage({ packed, source: pkg, versions, rootLicense, workspace, shipsOwnTypes: (name) => shipsOwnTypes(name, pkg.dir, root) }));
	}
	if (options.consumer !== false && extracted.length > 0) report.issues.push(...checkConsumer({ root, outDir: options.outDir, packages: extracted }));
	return report;
}

export function formatPackReport(report: PackReport): string {
	const lines = report.packages.map((pkg) => `  ${pkg.name}@${pkg.version}: ${pkg.files} files, ${(pkg.bytes / 1024).toFixed(1)} KiB packed`);
	if (report.issues.length === 0) return [`check-pack: OK (${report.packages.length} packages)`, ...lines].join('\n');
	return [`check-pack: ${report.issues.length} issue(s)`, ...report.issues.map((issue) => `  ${issue.package} [${issue.code}] ${issue.message}`), '', ...lines].join('\n');
}

/** Resolve `--out <dir>` or create a fresh temporary directory; throws when `--out` has no directory argument. */
export function resolveOutDir(args: readonly string[], prefix: string): { outDir: string; explicit: boolean } {
	const index = args.indexOf('--out');
	if (index === -1) return { outDir: mkdtempSync(join(tmpdir(), prefix)), explicit: false };
	const value = args[index + 1];
	if (!value || value.startsWith('--')) throw new Error('--out requires a directory path');
	return { outDir: resolve(value), explicit: true };
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const keep = args.includes('--keep');
	const { outDir, explicit } = resolveOutDir(args, 'canvasforge-pack-');
	try {
		const report = checkPacks({ outDir });
		const text = formatPackReport(report);
		if (report.issues.length > 0) {
			console.error(text);
			process.exitCode = 1;
		} else console.log(text);
		if (keep) console.log(`tarballs in ${join(outDir, 'tarballs')}`);
	} finally {
		if (!keep && !explicit) rmSync(outDir, { recursive: true, force: true });
	}
}
