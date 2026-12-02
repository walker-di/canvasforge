import { defineConfig } from 'vite';

// No React plugin needed for a production build: Vite compiles TSX with the automatic JSX runtime.
// The largest chunk is the editor's lazy HyperFrames 3D runtime (about 2.2 MB), loaded on a HyperFrames export only.
export default defineConfig({
	oxc: { jsx: { runtime: 'automatic' } },
	build: { target: 'es2022', chunkSizeWarningLimit: 2600 }
});
