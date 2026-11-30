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
					include: ['packages/core/test/**/*.test.ts'],
					environment: 'node'
				}
			},
			{
				resolve: { alias: { '@canvasforge/core': coreSource } },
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
