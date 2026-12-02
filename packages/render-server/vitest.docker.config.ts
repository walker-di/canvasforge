// Integration tests of the render server image (CF-404), run by CI's `render-server-docker` job against a
// running container: `CF_RENDER_URL`, `CF_RENDER_TOKEN` and `CF_RENDER_CONTAINER` (for `docker exec ffprobe`)
// must be set. Not part of `bun run test:all` (there is no Docker daemon on the development machines).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const source = (path: string): string => fileURLToPath(new URL(`../${path}/src/index.ts`, import.meta.url));
// Package sources, as in the root vitest config (the CI job does not build dist/): the Studio
// demo fixture imports @canvasforge/editor, which pulls in the renderer packages.
const alias = {
	'@canvasforge/core': source('core'),
	'@canvasforge/editor': source('editor'),
	'@canvasforge/renderer-pixi': source('renderer-pixi'),
	'@canvasforge/interaction': source('interaction'),
	'@canvasforge/video': source('video'),
	'@canvasforge/renderer-3d': source('renderer-3d'),
	'@canvasforge/exporter-hyperframes': source('exporter-hyperframes'),
	'@canvasforge/exporter-svg': source('exporter-svg'),
	'@canvasforge/exporter-pdf': source('exporter-pdf')
};

export default defineConfig({
	resolve: { alias },
	test: {
		name: 'render-server-docker',
		root: fileURLToPath(new URL('../..', import.meta.url)),
		include: ['packages/render-server/test/docker/**/*.test.ts'],
		environment: 'node',
		expect: { requireAssertions: true },
		// One container, one job at a time: the files and tests run in order.
		fileParallelism: false,
		sequence: { concurrent: false },
		testTimeout: 20 * 60 * 1000,
		hookTimeout: 5 * 60 * 1000
	}
});
