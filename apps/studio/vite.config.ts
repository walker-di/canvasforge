import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const source = (pkg: string): string => fileURLToPath(new URL(`../../packages/${pkg}/src/index.ts`, import.meta.url));

// BASE_PATH serves the build from a sub-path, e.g. `/canvasforge` for GitHub Pages (CF-503).
// It must start with `/` and not end with one; empty (the default) serves from the root.
const base = process.env.BASE_PATH ?? '';
if (base !== '' && (!base.startsWith('/') || base.endsWith('/'))) throw new Error(`BASE_PATH must start with "/" and not end with one, got "${base}"`);

export default defineConfig({
	plugins: [sveltekit({ adapter: adapter(), paths: { base: base as '' | `/${string}` } })],
	resolve: {
		// Build the workspace packages from source, so `dev` and `build` need no prior package build
		// (the same aliases as the repository's vitest.config.ts).
		alias: [
			{ find: /^@canvasforge\/core$/, replacement: source('core') },
			{ find: /^@canvasforge\/renderer-pixi$/, replacement: source('renderer-pixi') },
			{ find: /^@canvasforge\/interaction$/, replacement: source('interaction') },
			{ find: /^@canvasforge\/editor$/, replacement: source('editor') },
			// Loaded by the editor with a dynamic import (CF-303): it and mediabunny become a chunk of their own.
			{ find: /^@canvasforge\/video$/, replacement: source('video') },
			// Loaded by the editor with a dynamic import for documents with 3D (CF-308): it and Three become chunks of their own.
			{ find: /^@canvasforge\/renderer-3d$/, replacement: source('renderer-3d') },
			{ find: /^@canvasforge\/exporter-svg$/, replacement: source('exporter-svg') },
			{ find: /^@canvasforge\/svelte$/, replacement: source('svelte') },
			// The headless storyboard helpers behind the Board, Ekonte and Animatic views (CF-501).
			{ find: /^@canvasforge\/storyboard$/, replacement: source('storyboard') },
			// jsPDF's optional dependencies (its html() and addSvgAsImage(), unused by exporter-pdf):
			// a stub, so they are not bundled or shipped (see src/lib/jspdf-optional.ts).
			{ find: /^(?:html2canvas|canvg|dompurify)$/, replacement: fileURLToPath(new URL('./src/lib/jspdf-optional.ts', import.meta.url)) }
		]
	}
});
