/**
 * The stress and KPI benches (CF-505, plan section 2.14), run by the `bench:*` scripts and the weekly
 * `.github/workflows/stress.yml`; not part of `bun run test:all` (the root config only runs the benches'
 * unit tests, `tests/bench/test`).
 *
 * - `bench-editor`: Chromium (SwiftShader WebGL, `--expose-gc`): 100 editor mount / destroy cycles with a
 *   text, picture, video and 3D scene (heap after a forced GC, WebGL objects, renderer textures) and the
 *   S6 editor FPS scene (500 mixed nodes and two 1080p videos).
 * - `bench-svg`: the SVG fast path in Node, the hard gate (< 50 ms per page).
 * - `bench-server`: `@canvasforge/render-server` warm 1080p still, the 10 s 1080p30 video render factor and
 *   50 sequential jobs (no leftover Chrome / FFmpeg or zombies, RSS flat), against the container over
 *   HTTP (`CF_RENDER_URL`, `CF_RENDER_TOKEN`, `CF_RENDER_CONTAINER`) or a local `dist/server.js` process.
 */
import { playwright } from '@vitest/browser-playwright';
import { relative } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';
import { OUT, ROOT } from './paths.js';

const source = (name: string): string => `${ROOT}/packages/${name}/src/index.ts`;
// Package sources, as in the root config (no dist/ build needed; the in-process still needs the
// HyperFrames runtime bundle, `bun run build:runtime`).
const alias = Object.fromEntries(
	['core', 'renderer-pixi', 'renderer-3d', 'interaction', 'video', 'editor', 'exporter-hyperframes', 'exporter-svg', 'exporter-pdf', 'render-server'].map((name) => [
		`@canvasforge/${name}`,
		source(name)
	])
);
const out = JSON.stringify(relative(ROOT, OUT).split('\\').join('/'));
/**
 * The browser benches write their records through `commands.writeFile`, which Vite's `server.fs.strict`
 * limits to the allowed folders: allow the output folder too, so `CF_BENCH_OUT` may point outside the
 * repository (as it may for the Node benches).
 */
const editorServer = { fs: { allow: [ROOT, OUT] } };

export default defineConfig({
	root: ROOT,
	resolve: { alias },
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				resolve: { alias },
				server: editorServer,
				// `commands.writeFile` paths are relative to the root.
				define: {
					__CF_BENCH_OUT__: out,
					// Fewer cycles for a quick local look (at least 30, so the 10-20 baseline and last-10 windows exist); CI runs the plan's 100.
					__CF_BENCH_CYCLES__: JSON.stringify(Math.max(30, Number(process.env.CF_BENCH_CYCLES ?? 100) || 100))
				},
				test: {
					name: 'bench-editor',
					root: ROOT,
					include: ['tests/bench/editor/**/*.bench.test.ts'],
					// One page, one bench at a time: the numbers must not share the CPU with each other.
					fileParallelism: false,
					testTimeout: 15 * 60_000,
					hookTimeout: 5 * 60_000,
					browser: {
						enabled: true,
						headless: true,
						provider: playwright({
							launchOptions: {
								args: [
									'--use-gl=angle',
									'--use-angle=swiftshader',
									'--enable-unsafe-swiftshader',
									// `gc()` for the heap samples (the CDP `HeapProfiler.collectGarbage` is used as well) and precise
									// `performance.memory`.
									'--js-flags=--expose-gc',
									'--enable-precise-memory-info',
									// rAF keeps its pace in a headless page that is never focused.
									'--disable-background-timer-throttling',
									'--disable-renderer-backgrounding',
									'--disable-backgrounding-occluded-windows'
								]
							}
						}),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 1280, height: 800 }
					}
				}
			},
			{
				resolve: { alias },
				test: {
					name: 'bench-svg',
					root: ROOT,
					include: ['tests/bench/server/svg.bench.test.ts'],
					exclude: [...configDefaults.exclude],
					environment: 'node',
					testTimeout: 10 * 60_000
				}
			},
			{
				resolve: { alias },
				test: {
					name: 'bench-server',
					root: ROOT,
					include: ['tests/bench/server/server.bench.test.ts'],
					exclude: [...configDefaults.exclude],
					environment: 'node',
					fileParallelism: false,
					sequence: { concurrent: false },
					testTimeout: 60 * 60_000,
					hookTimeout: 10 * 60_000
				}
			}
		]
	}
});
