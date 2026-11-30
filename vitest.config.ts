import { playwright } from '@vitest/browser-playwright';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const coreSource = fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url));

export default defineConfig({
	resolve: { alias: { '@canvasforge/core': coreSource } },
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				test: {
					name: 'core',
					include: ['packages/core/test/**/*.test.ts', 'packages/exporter-svg/test/**/*.test.ts'],
					environment: 'node'
				}
			},
			{
				resolve: { alias: { '@canvasforge/core': coreSource } },
				// Browser tests cannot read process.env. Goldens use these to fail on a missing baseline in CI and to
				// keep text baselines per platform (font rasterisation and sub-pixel advances differ by OS).
				define: { __CF_CI__: JSON.stringify(Boolean(process.env.CI)), __CF_PLATFORM__: JSON.stringify(process.platform) },
				test: {
					name: 'renderer-pixi',
					include: ['packages/renderer-pixi/test/**/*.test.ts'],
					browser: {
						enabled: true,
						headless: true,
						provider: playwright({ launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } }),
						instances: [{ browser: 'chromium' }],
						viewport: { width: 800, height: 600 }
					}
				}
			}
		]
	}
});
