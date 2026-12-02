/**
 * The parity suite (CF-407), run by `bun run test:parity` (tests/parity/run.ts) one project at a time:
 *
 * - `parity-client`: the golden scenes drawn by renderer-pixi in headless Chromium (SwiftShader WebGL), launched with
 *   the producer's font and colour flags and, when `CF_PARITY_CHROME` is set (the Docker job), the producer's own
 *   chrome-headless-shell (browser-args.ts);
 * - `parity-server`: the same bundles drawn by `@canvasforge/render-server` (the container over HTTP with
 *   `CF_PARITY_SERVER_URL`, else `renderBundle` in process with the real HyperFrames producer);
 * - `parity-compare`: SSIM of every pair, gates, report.
 *
 * Not part of `bun run test:all` (the root config only runs the suite's unit tests, `tests/parity/test`).
 */
import { playwright } from '@vitest/browser-playwright';
import { fileURLToPath } from 'node:url';
import { relative } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';
// Not './assets.js': Vite loads this file without `resolve.alias`, so it must not reach a workspace package (no dist/ in CI).
import { OUT } from './paths.js';
// The producer's font and colour flags, and (in the Docker job) the producer's own Chrome binary: see browser-args.ts.
import { PARITY_CHROME_ARGS, parityChromePath } from './browser-args.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const source = (name: string): string => fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url));
// Package sources, as in the root config (no dist/ build needed).
const alias = Object.fromEntries(
	['core', 'renderer-pixi', 'renderer-3d', 'video', 'exporter-hyperframes', 'exporter-svg', 'exporter-pdf', 'render-server'].map((name) => [`@canvasforge/${name}`, source(name)])
);
const chrome = parityChromePath();
const setup = fileURLToPath(new URL('./setup.ts', import.meta.url));

export default defineConfig({
	root: ROOT,
	resolve: { alias },
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				resolve: { alias },
				// `commands.readFile` / `writeFile` paths are relative to the root.
				define: {
					__CF_PARITY_OUT__: JSON.stringify(relative(ROOT, OUT).split('\\').join('/')),
					// Recorded next to the client frames (browser.json), so the compare step knows the binary was pinned.
					__CF_PARITY_CHROME__: JSON.stringify(chrome ?? '')
				},
				test: {
					name: 'parity-client',
					root: ROOT,
					include: ['tests/parity/client.browser.test.ts'],
					globalSetup: [setup],
					testTimeout: 120_000,
					hookTimeout: 120_000,
					browser: {
						enabled: true,
						headless: true,
						provider: playwright({ launchOptions: { args: [...PARITY_CHROME_ARGS], ...(chrome ? { executablePath: chrome } : {}) } }),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				resolve: { alias },
				test: {
					name: 'parity-server',
					root: ROOT,
					include: ['tests/parity/server.test.ts'],
					exclude: [...configDefaults.exclude],
					globalSetup: [setup],
					environment: 'node',
					testTimeout: 30 * 60_000,
					hookTimeout: 120_000
				}
			},
			{
				resolve: { alias },
				test: {
					name: 'parity-compare',
					root: ROOT,
					include: ['tests/parity/compare.test.ts'],
					environment: 'node',
					testTimeout: 120_000,
					hookTimeout: 300_000
				}
			}
		]
	}
});
