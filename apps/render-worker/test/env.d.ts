// Types of `env` and `exports` from `cloudflare:workers` in the tests.
import type { Env as WorkerEnv } from '../src/env.js';
import type * as main from '../src/index.js';

declare global {
	namespace Cloudflare {
		// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- declaration merging needs the interface form
		interface Env extends WorkerEnv {}
		interface GlobalProps {
			mainModule: typeof main;
			durableNamespaces: 'RenderJob';
		}
	}
}
