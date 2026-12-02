/**
 * Worker tests (CF-406) in the Workers runtime through `@cloudflare/vitest-plugin`
 * (the successor of `@cloudflare/vitest-pool-workers`, which supports Vitest 4).
 * Miniflare runs locally: no Cloudflare account, no Docker (the container is faked).
 * The root vitest.config.ts lists this file as the `render-worker` project.
 */
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
	root,
	plugins: [cloudflareTest({ main: './src/index.ts', wrangler: { configPath: './test/wrangler.test.jsonc' } })],
	resolve: { alias: { '@canvasforge/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) } },
	test: {
		name: 'render-worker',
		include: ['test/**/*.test.ts'],
		exclude: ['test/node/**', '**/node_modules/**'],
		expect: { requireAssertions: true },
		testTimeout: 20_000
	}
});
