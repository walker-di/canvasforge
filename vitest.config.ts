import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const coreSource = fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url));
const aiSource = fileURLToPath(new URL('./packages/ai/src/index.ts', import.meta.url));
const rendererPixiSource = fileURLToPath(new URL('./packages/renderer-pixi/src/index.ts', import.meta.url));
const editorSource = fileURLToPath(new URL('./packages/editor/src/index.ts', import.meta.url));
const interactionSource = fileURLToPath(new URL('./packages/interaction/src/index.ts', import.meta.url));
const videoSource = fileURLToPath(new URL('./packages/video/src/index.ts', import.meta.url));
const renderer3dSource = fileURLToPath(new URL('./packages/renderer-3d/src/index.ts', import.meta.url));
const exporterHyperframesSource = fileURLToPath(new URL('./packages/exporter-hyperframes/src/index.ts', import.meta.url));
const exporterSvgSource = fileURLToPath(new URL('./packages/exporter-svg/src/index.ts', import.meta.url));
const exporterPdfSource = fileURLToPath(new URL('./packages/exporter-pdf/src/index.ts', import.meta.url));
const storyboardSource = fileURLToPath(new URL('./packages/storyboard/src/index.ts', import.meta.url));
const reactSource = fileURLToPath(new URL('./packages/react/src/index.ts', import.meta.url));
const webmcpSource = fileURLToPath(new URL('./packages/webmcp/src/index.ts', import.meta.url));
// Tests run against package sources, not the (possibly stale) dist builds.
const alias = {
	'@canvasforge/core': coreSource,
	'@canvasforge/ai': aiSource,
	'@canvasforge/renderer-pixi': rendererPixiSource,
	'@canvasforge/interaction': interactionSource,
	'@canvasforge/editor': editorSource,
	'@canvasforge/video': videoSource,
	'@canvasforge/renderer-3d': renderer3dSource,
	'@canvasforge/exporter-hyperframes': exporterHyperframesSource,
	'@canvasforge/exporter-svg': exporterSvgSource,
	'@canvasforge/exporter-pdf': exporterPdfSource,
	'@canvasforge/storyboard': storyboardSource,
	'@canvasforge/react': reactSource,
	'@canvasforge/webmcp': webmcpSource
};
/**
 * Headless Chromium with software WebGL (SwiftShader), one provider per browser project. `webgpu` also
 * turns on WebGPU with Dawn's SwiftShader adapter, so renderer tests can compile and run WGSL (the
 * renderers under test still choose WebGL unless a test asks for WebGPU).
 */
const browserProvider = (webgpu = false) =>
	playwright({
		launchOptions: {
			args: [
				'--use-gl=angle',
				'--use-angle=swiftshader',
				'--enable-unsafe-swiftshader',
				...(webgpu ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] : [])
			]
		}
	});

/** renderer-pixi tests that need WebGPU: they run in their own browser page (`renderer-pixi-gpu`). */
const rendererGpuTests = ['packages/renderer-pixi/test/webgpu*.test.ts', 'packages/renderer-pixi/test/filters.test.ts'];

/**
 * Browser test timeout (ms). CI runs with software GL on a shared 4-CPU runner, where a full-Studio
 * test can pass 30 s under load (Vitest also gives each locator action only the test's remaining time);
 * developer machines keep 30 s with bounded browser project concurrency so SwiftShader stays responsive.
 */
const browserTestTimeout = process.env.CI ? 60_000 : 30_000;
const browserMaxWorkers = 2;

// Each Playwright browser project registers a SIGTERM listener on `process` in the Vitest coordinator;
// 12 browser projects would otherwise trigger Node's default MaxListenersExceededWarning (10).
process.setMaxListeners(Math.max(process.getMaxListeners(), 32));

export default defineConfig({
	resolve: { alias },
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				resolve: { alias },
				test: {
					name: 'core',
					include: [
						'packages/core/test/**/*.test.ts',
						'packages/exporter-svg/test/**/*.test.ts',
						'packages/interaction/test/**/*.test.ts',
						'packages/editor/test/**/*.test.ts',
						'packages/exporter-hyperframes/test/**/*.test.ts',
						'packages/exporter-pdf/test/**/*.test.ts',
						'packages/storyboard/test/**/*.test.ts',
						'packages/react/test/**/*.test.ts',
						'packages/webmcp/test/**/*.test.ts',
						'apps/studio/src/**/*.test.ts',
						// The Node samples of docs/guides (CF-504); the render-server one runs in that project.
						'examples/guides/test/**/*.test.ts'
					],
					exclude: [...configDefaults.exclude, '**/*.browser.test.ts', '**/*.server.test.ts'],
					environment: 'node',
					// A test that cold-imports an exporter (dynamic import plus Vite transform) can pass 5 s on a loaded
					// 4-CPU CI runner while every browser project runs alongside; locally the 5 s default still applies.
					testTimeout: process.env.CI ? 20_000 : 5_000
				}
			},
			{
				resolve: { alias },
				test: {
					name: 'ai',
					include: ['packages/ai/test/**/*.test.ts'],
					exclude: [...configDefaults.exclude, '**/*.browser.test.ts'],
					environment: 'node',
					testTimeout: process.env.CI ? 20_000 : 10_000
				}
			},
			{
				// @canvasforge/render-server (CF-404): renderBundle and the HTTP server in Node. The PNG test drives the real
				// HyperFrames producer with the headless shell `hyperframes browser ensure` caches; FFmpeg is faked (the Docker
				// image's real FFmpeg runs in CI's render-server job, packages/render-server/test/docker).
				resolve: { alias },
				test: {
					name: 'render-server',
					// apps/render-worker/test/node: the Worker's request checks against render-server's (CF-406).
					include: ['packages/render-server/test/**/*.test.ts', 'apps/render-worker/test/node/**/*.test.ts', 'examples/guides/test/**/*.server.test.ts'],
					exclude: [...configDefaults.exclude, 'packages/render-server/test/docker/**'],
					environment: 'node',
					testTimeout: 30_000
				}
			},
			{
				// The parity suite's own unit tests (CF-407): the SSIM implementation and the golden scene fixtures. The renders
				// themselves run with `bun run test:parity` (tests/parity/vitest.config.ts), locally or in the Docker job.
				resolve: { alias },
				test: {
					name: 'parity',
					include: ['tests/parity/test/**/*.test.ts'],
					environment: 'node',
					testTimeout: process.env.CI ? 20_000 : 10_000
				}
			},
			{
				// The stress and KPI benches' own unit tests (CF-505): statistics, gates, the report and the bench documents. The
				// benches themselves run with `bun run bench:*` (tests/bench/vitest.config.ts) and in .github/workflows/stress.yml.
				resolve: { alias },
				test: {
					name: 'bench',
					include: ['tests/bench/test/**/*.test.ts'],
					environment: 'node',
					testTimeout: process.env.CI ? 20_000 : 10_000
				}
			},
			// apps/render-worker (CF-406): Worker and RenderJob tests in the Workers runtime (Miniflare, fake container).
			'apps/render-worker/vitest.config.ts',
			{
				resolve: { alias },
				// Browser tests cannot read process.env. Goldens use these to fail on a missing baseline in CI and to
				// keep text baselines per platform (font rasterisation and sub-pixel advances differ by OS).
				define: { __CF_CI__: JSON.stringify(Boolean(process.env.CI)), __CF_PLATFORM__: JSON.stringify(process.platform) },
				test: {
					name: 'renderer-pixi',
					include: ['packages/renderer-pixi/test/**/*.test.ts'],
					exclude: [...configDefaults.exclude, ...rendererGpuTests],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 1 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				// The WebGPU and filter tests (WGSL compiled on Dawn's SwiftShader adapter) on a page of their own:
				// with every renderer test in one page, CI's Chromium page crashed under the GL contexts.
				resolve: { alias },
				define: { __CF_CI__: JSON.stringify(Boolean(process.env.CI)), __CF_PLATFORM__: JSON.stringify(process.platform) },
				test: {
					name: 'renderer-pixi-gpu',
					include: rendererGpuTests,
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 3 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(true),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				// The 3D bridge (CF-308): Three.js on SwiftShader WebGL, drawn alone and through renderer-pixi.
				resolve: { alias },
				define: { __CF_CI__: JSON.stringify(Boolean(process.env.CI)), __CF_PLATFORM__: JSON.stringify(process.platform) },
				test: {
					name: 'renderer-3d',
					include: ['packages/renderer-3d/test/**/*.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 2 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				// toSVG parity (CF-207): Pixi renders vs the browser's rasterisation of the exported SVG.
				resolve: { alias },
				define: { __CF_CI__: JSON.stringify(Boolean(process.env.CI)), __CF_PLATFORM__: JSON.stringify(process.platform) },
				test: {
					name: 'exporter-svg',
					include: ['packages/exporter-svg/test/**/*.browser.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 3 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				// toPDF (CF-403): the PDF opened and drawn by pdf.js, compared with the Pixi render of the same scene.
				resolve: { alias },
				define: { __CF_CI__: JSON.stringify(Boolean(process.env.CI)), __CF_PLATFORM__: JSON.stringify(process.platform) },
				test: {
					name: 'exporter-pdf',
					include: ['packages/exporter-pdf/test/**/*.browser.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 3 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				// Media pipeline (CF-303): WebCodecs + mediabunny decode and <video> preview, media encoded in the tests.
				resolve: { alias },
				test: {
					name: 'video',
					include: ['packages/video/test/**/*.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 2 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				// HyperFrames mode 1 (CF-401): exported projects served by a test service worker and drawn in an iframe.
				// Needs the runtime bundles in packages/exporter-hyperframes/dist/runtime (`bun run build`).
				resolve: { alias },
				test: {
					name: 'exporter-hyperframes',
					include: ['packages/exporter-hyperframes/test/**/*.browser.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 4 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				// Interaction DOM layer (overlay, pointer and keyboard handling); no renderer needed.
				resolve: { alias },
				test: {
					name: 'interaction',
					include: ['packages/interaction/test/**/*.browser.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 4 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				resolve: { alias },
				test: {
					name: 'editor',
					// examples/guides: the browser samples of docs/guides (CF-504) on the real editor.
					include: ['packages/editor/test/**/*.browser.test.ts', 'packages/webmcp/test/**/*.browser.test.ts', 'examples/guides/test/**/*.browser.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 5 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			},
			{
				// React bindings (CF-502): react-dom/client roots in StrictMode, the editor on SwiftShader WebGL.
				resolve: { alias },
				test: {
					name: 'react',
					include: ['packages/react/test/**/*.browser.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 5 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 1024, height: 720 }
					}
				}
			},
			{
				// apps/studio (CF-503): IndexedDB persistence and autosave, and the project controls (Import / Export .cfz,
				// Reset to showcase, typed bundle errors) as a Svelte component, and the page itself, in headless Chromium.
				plugins: [svelte({ configFile: false })],
				resolve: { alias },
				test: {
					name: 'studio',
					include: ['apps/studio/src/**/*.browser.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 6 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 1024, height: 720 }
					}
				}
			},
			{
				// Svelte components, compiled by vite-plugin-svelte and driven in headless Chromium.
				plugins: [svelte({ configFile: false })],
				resolve: { alias },
				define: { __CF_CI__: JSON.stringify(Boolean(process.env.CI)) },
				test: {
					name: 'svelte',
					include: ['packages/svelte/test/**/*.test.ts'],
					testTimeout: browserTestTimeout,
					maxWorkers: browserMaxWorkers,
					sequence: { groupOrder: 6 },

					browser: {
						enabled: true,
						headless: true,
						provider: browserProvider(),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 1024, height: 720 }
					}
				}
			}
		]
	}
});
