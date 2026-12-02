// globalSetup of the parity projects (tests/parity/vitest.config.ts): writes every golden scene's `.cfz`
// bundle into `<out>/bundles` before the client or server step reads them (deterministic; unchanged
// bundles are not rewritten).
import { writeBundles } from './assets.js';

export default async function setup(): Promise<void> {
	await writeBundles();
}
