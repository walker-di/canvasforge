/**
 * Output folder of the benches. Node built-ins only: `vitest.config.ts` imports this module, and Vite
 * loads a config file without its `resolve.alias`, so nothing reachable from here may import a workspace
 * package (that would need the package's `dist/`).
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Repository root. */
export const ROOT = resolve(HERE, '../..');
/** Where every bench writes `<bench>.json` and the report writes `kpi.json` / `kpi.md`. `CF_BENCH_OUT` overrides it; default `tests/bench/out` (git-ignored). */
export const OUT = resolve(process.env.CF_BENCH_OUT ?? join(HERE, 'out'));
