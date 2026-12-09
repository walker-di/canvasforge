// @ts-check
/**
 * ESLint flat config for the CanvasForge monorepo.
 *
 * - typescript-eslint `recommended` (not type-checked: keeps `bun run lint` fast).
 * - One `no-restricted-imports` block per package, generated from
 *   {@link DEPENDENCY_GRAPH}, so editors flag a forbidden import as it is typed.
 *   `scripts/check-deps.ts` imports the same table for the CI graph check, so
 *   the two can never disagree.
 *
 * - eslint-plugin-svelte `recommended` for `.svelte` components, with the
 *   TypeScript parser for `<script lang="ts">`. Type errors in components are
 *   svelte-check's job (`bun run check:svelte`), not ESLint's.
 * - eslint-plugin-react-hooks' two classic rules (`rules-of-hooks`,
 *   `exhaustive-deps`, both errors) for the React bindings and the React
 *   examples (CF-502); its React Compiler rules are not turned on.
 *
 * Conventions encoded here: unused variables, parameters and caught errors are
 * allowed when their name starts with `_`.
 */
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import svelte from 'eslint-plugin-svelte';
import tseslint from 'typescript-eslint';

/**
 * @typedef {object} PackageRule
 * @property {readonly string[]} workspace Workspace package short names (the part after `@canvasforge/`) this package may import. Empty = none.
 * @property {boolean} node Whether Node built-ins (`node:*` or bare `fs`, `path`, …) may be imported from `src/`.
 * @property {readonly string[]} [externals] When present, the exhaustive list of third-party packages `src/` may import (in addition to the package.json check). Absent = anything declared in package.json.
 * @property {readonly string[]} [forbidden] Third-party packages `src/` must never import, even when declared. An entry ending in `*` is a prefix (`@pixi/*`, `three-*`); see {@link matchesPackage}.
 * @property {readonly string[]} [peers] Third-party packages the host app provides: package.json must declare them in `peerDependencies` (a `devDependencies` copy for tests is fine), never in `dependencies` or `optionalDependencies`, so a host's own pin is the one copy installed.
 */

/**
 * Packages that only make sense with a DOM or a UI framework; the canonical
 * document package must stay usable in Node, Workers and the render server.
 * @type {readonly string[]}
 */
export const DOM_ONLY_PACKAGES = Object.freeze(['jsdom', 'happy-dom', 'linkedom', 'svelte', 'react', 'react-dom', '@testing-library/*']);

/**
 * Renderer / media ecosystems core must stay free of, with their scoped and
 * sister packages (`@pixi/core`, `pixi-filters`, `three-stdlib`, `@mediabunny/mp3-encoder`).
 * @type {readonly string[]}
 */
export const RENDERER_PACKAGES = Object.freeze(['pixi.js', 'pixi-*', '@pixi/*', 'three', 'three-*', '@three/*', 'mediabunny', '@mediabunny/*']);

/**
 * The full package dependency graph from docs/implementation-plan.md §2.1,
 * including packages that do not exist yet. Keys are short names; the npm
 * name is `@canvasforge/<key>`.
 *
 * Deliberate choices (deterministic, safest reading of the plan):
 * - Node built-ins are allowed only in `render-server` (the one Node-only package).
 * - `svelte` / `react` get exactly `editor` + `storyboard`, as written, plus only their own
 *   framework from third parties (a UI binding never drives the renderer directly); widen here on purpose.
 * - `editor` may import `renderer-3d` (the plan's optional lazy edge).
 * - `editor` may import `exporter-hyperframes` (CF-401, lazy `import()` in `editor.export.hyperframes`; plan §2.1). It is
 *   the one exporter edge: SVG export stays injected (`svgExporter`) so the editor does not pull opentype.js.
 * - `core` keeps a deny-list rather than an allow-list for third-party code,
 *   because its declared dependencies (zod, immer, fflate) are already
 *   policed by the package.json check.
 * - `react` (CF-502) takes React from the host: `react` / `react-dom` are peers (18 and 19), and its
 *   editor import is a lazy `import()` so the entry point stays server-render safe (D17).
 * - `storyboard` (CF-501) is headless like `core`: the same deny-list keeps renderers and UI frameworks out,
 *   so its helpers run in Node, Workers and the render server; the Board, Ekonte and Animatic views live in the bindings.
 * @type {Readonly<Record<string, PackageRule>>}
 */
export const DEPENDENCY_GRAPH = Object.freeze({
	core: { workspace: [], node: false, forbidden: [...RENDERER_PACKAGES, ...DOM_ONLY_PACKAGES] },
	'renderer-pixi': { workspace: ['core'], node: false, externals: ['pixi.js', 'pixi-filters'] },
	'renderer-3d': { workspace: ['core', 'renderer-pixi'], node: false, externals: ['three'], peers: ['three'] },
	interaction: { workspace: ['core', 'renderer-pixi'], node: false },
	video: { workspace: ['core', 'renderer-pixi'], node: false, externals: ['mediabunny'], peers: ['mediabunny'] },
	'exporter-svg': { workspace: ['core'], node: false, externals: ['opentype.js', 'fflate'] },
	'exporter-pdf': { workspace: ['core', 'exporter-svg'], node: false, externals: ['jspdf', 'svg2pdf.js'] },
	'exporter-hyperframes': { workspace: ['core'], node: false },
	storyboard: { workspace: ['core'], node: false, forbidden: [...RENDERER_PACKAGES, ...DOM_ONLY_PACKAGES] },
	ai: { workspace: ['core'], node: false, forbidden: [...RENDERER_PACKAGES, ...DOM_ONLY_PACKAGES] },
	editor: { workspace: ['core', 'ai', 'renderer-pixi', 'interaction', 'video', 'renderer-3d', 'exporter-hyperframes'], node: false },
	svelte: { workspace: ['editor', 'storyboard'], node: false, externals: ['svelte'], peers: ['svelte'] },
	react: { workspace: ['editor', 'storyboard'], node: false, externals: ['react', 'react-dom'], peers: ['react', 'react-dom'] },
	'render-server': { workspace: ['core', 'exporter-svg', 'exporter-pdf', 'exporter-hyperframes'], node: true },
	webmcp: { workspace: ['core', 'editor', 'storyboard'], node: false, externals: [], forbidden: [...RENDERER_PACKAGES, ...DOM_ONLY_PACKAGES] }
});

/** npm scope shared by every workspace package. */
export const WORKSPACE_SCOPE = '@canvasforge/';

/**
 * Bare Node built-in module names (`fs`, `path`, …) without the `node:` prefix
 * or internal `_` modules: Node 24's `require('node:module').builtinModules`,
 * hard-coded so the list does not depend on the runtime that loads this file
 * (Bun's own list adds `bun`, `ws` and `undici`, which are not Node built-ins).
 * Modules that exist only with the prefix (`node:test`, `node:sqlite`, `node:sea`)
 * are covered by the `node:` rule instead.
 * @type {readonly string[]}
 */
export const NODE_BUILTINS = Object.freeze([
	'assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram',
	'diagnostics_channel', 'dns', 'dns/promises', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector',
	'inspector/promises', 'module', 'net', 'os', 'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'punycode',
	'querystring', 'readline', 'readline/promises', 'repl', 'stream', 'stream/consumers', 'stream/promises', 'stream/web',
	'string_decoder', 'sys', 'timers', 'timers/promises', 'tls', 'trace_events', 'tty', 'url', 'util', 'util/types', 'v8', 'vm',
	'wasi', 'worker_threads', 'zlib'
]);

/**
 * Whether package `name` matches a {@link PackageRule.forbidden} entry: equal
 * to it, or, for an entry ending in `*`, starting with the text before the `*`.
 * @param {string} name npm package name (`@scope/name` or `name`).
 * @param {string} pattern Exact name or `prefix*`.
 * @returns {boolean}
 */
export function matchesPackage(name, pattern) {
	return pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern;
}

/**
 * Regex source matching a specifier with a URL-like scheme other than `node:`
 * (`https:`, `data:`, `npm:`, `jsr:`, `bun:`, …). Such imports bypass the
 * package.json check, so every package rejects them.
 */
export const URL_SPECIFIER_SOURCE = '^(?!node:)[a-zA-Z][a-zA-Z0-9+.-]*:';

/** Regex source matching the Bun runtime modules (`bun`, `bun:*`), which are not available under Node or in browsers. */
export const BUN_RUNTIME_SOURCE = '^bun(?::|$)';

/** @param {string} text */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Build the `no-restricted-imports` options for one package of the graph.
 * Relative specifiers are never restricted.
 * @param {string} name Short package name (a key of {@link DEPENDENCY_GRAPH}).
 * @param {PackageRule} rule
 */
function restrictedImportsFor(name, rule) {
	const allowedWorkspace = rule.workspace.map((short) => WORKSPACE_SCOPE + short);
	/** @type {{ regex: string, message: string }[]} */
	const patterns = [];
	// Any @canvasforge/* package outside the allowed edges (subpaths included).
	const workspaceAllow = allowedWorkspace.length ? `(?!(?:${allowedWorkspace.map(escapeRegExp).join('|')})(?:/|$))` : '';
	patterns.push({
		regex: `^${workspaceAllow}${escapeRegExp(WORKSPACE_SCOPE)}`,
		message: `@canvasforge/${name} may import only: ${allowedWorkspace.join(', ') || 'no workspace packages'} (docs/implementation-plan.md §2.1).`
	});
	patterns.push({ regex: BUN_RUNTIME_SOURCE, message: `@canvasforge/${name} must not import Bun runtime modules.` });
	patterns.push({ regex: `^(?!bun:)${URL_SPECIFIER_SOURCE.slice(1)}`, message: `@canvasforge/${name} must not import URL or protocol specifiers; declare the package instead.` });
	const nodeBuiltins = `node:|(?:${NODE_BUILTINS.map(escapeRegExp).join('|')})(?:/|$)`;
	if (!rule.node) {
		patterns.push({ regex: `^(?:${nodeBuiltins})`, message: `@canvasforge/${name} runs outside Node: no Node built-ins.` });
	}
	if (rule.externals) {
		const allowed = [...rule.externals, ...allowedWorkspace].map(escapeRegExp).join('|');
		patterns.push({
			// Bare specifiers that are neither relative, Node built-ins / workspace (each handled above) nor allowed.
			regex: `^(?!\\.|${nodeBuiltins}|${escapeRegExp(WORKSPACE_SCOPE)}|(?:${allowed})(?:/|$))`,
			message: `@canvasforge/${name} may import only: ${[...allowedWorkspace, ...rule.externals].join(', ')} (docs/implementation-plan.md §2.1).`
		});
	}
	if (rule.forbidden?.length) {
		patterns.push({
			regex: `^(?:${rule.forbidden.map((f) => (f.endsWith('*') ? `${escapeRegExp(f.slice(0, -1))}[^/]*` : escapeRegExp(f))).join('|')})(?:/|$)`,
			message: `@canvasforge/${name} must not import renderer, DOM or UI packages (docs/implementation-plan.md §2.1).`
		});
	}
	return { patterns };
}

export default defineConfig(
	{
		ignores: [
			'**/dist/**',
			'**/node_modules/**',
			'docs/schema/**',
			'**/__screenshots__/**',
			'**/coverage/**',
			'.vitest-attachments/**',
			'**/*.tsbuildinfo',
			'**/.svelte-kit/**',
			'apps/*/build/**',
			'docs-site/**'
		]
	},
	tseslint.configs.recommended,
	svelte.configs.recommended,
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: { parserOptions: { parser: tseslint.parser, extraFileExtensions: ['.svelte'] } }
	},
	{
		files: ['**/*.{ts,tsx,mts,cts,js,mjs,cjs,svelte}'],
		rules: {
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_', ignoreRestSiblings: true }
			],
			'@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }]
		}
	},
	{
		name: 'canvasforge/react-hooks',
		files: ['packages/react/**/*.{ts,tsx}', 'examples/react-*/**/*.{ts,tsx}'],
		// Only the rules: the plugin's `configs` (legacy and flat side by side) do not fit ESLint's `Plugin` type.
		plugins: { 'react-hooks': /** @type {import('eslint').ESLint.Plugin} */ ({ meta: reactHooks.meta, rules: reactHooks.rules }) },
		rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' }
	},
	...Object.entries(DEPENDENCY_GRAPH).map(([name, rule]) => ({
		name: `canvasforge/graph/${name}`,
		files: [`packages/${name}/src/**/*.{ts,tsx,mts,cts,js,mjs,svelte}`],
		rules: { 'no-restricted-imports': /** @type {import('eslint').Linter.RuleEntry} */ (['error', restrictedImportsFor(name, rule)]) }
	}))
);
