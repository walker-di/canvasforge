/**
 * Output and baseline folders of the parity suite. Node built-ins only: `vitest.config.ts` imports this
 * module, and Vite loads a config file without its `resolve.alias`, so anything reachable from here that
 * imports a workspace package (`@canvasforge/*`) would need that package's `dist/` build to exist.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Repository root. */
export const ROOT = resolve(HERE, '../..');
/**
 * Output folder of a run (bundles, client and server frames, report). `CF_PARITY_OUT` overrides it;
 * the default is `tests/parity/out` (git-ignored).
 */
export const OUT = resolve(process.env.CF_PARITY_OUT ?? join(HERE, 'out'));
/** Folders inside {@link OUT}; paths relative to the repository root are what vitest's browser `commands` take. */
export const OUT_DIRS = {
	bundles: join(OUT, 'bundles'),
	client: join(OUT, 'client'),
	server: join(OUT, 'server'),
	serverVideo: join(OUT, 'server-video'),
	report: join(OUT, 'report')
} as const;
/** Committed Docker baselines (optional; see README): `baselines/client` and `baselines/server`. */
export const BASELINES = join(HERE, 'baselines');
