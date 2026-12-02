/**
 * Runtime bundle, 2D variant (core + renderer-pixi + video, with pixi.js and
 * mediabunny): written to an exported project as `runtime/canvasforge-runtime.js`.
 */
import { loadProject as load, type LoadProjectOptions, type LoadedProject } from './boot.js';

export { createProjectAssetLoader, type LoadProjectOptions, type LoadedProject } from './boot.js';
export { DeterminismError, GUARDED_APIS, determinismGuard, installDeterminismGuard, probeDeterminismGuard, type DeterminismGuard, type DeterminismViolation, type GuardedApi } from './guard.js';
export { SHIM_EPOCH_MS, SHIM_RANDOM_SEED, shimCalls } from './shim.js';

/** Which runtime this bundle is. */
export const RUNTIME_VARIANT = '2d';

/** Load the project (see `boot.ts`). Documents with `model3d` nodes need the 3D variant. */
export function loadProject(options: LoadProjectOptions): Promise<LoadedProject> {
	return load(options);
}
