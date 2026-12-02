/**
 * Runtime bundle, 3D variant: the 2D variant plus renderer-3d and three, for
 * documents with `model3d` nodes. Every model3d node draws through one shared
 * Three.js renderer (D18). Draco and KTX2 decoders are not shipped: such
 * models are refused (`decoder_missing`) and draw a placeholder.
 */
import { createModel3dBridge } from '@canvasforge/renderer-3d';
import * as THREE from 'three';
import { loadProject as load, type LoadProjectOptions, type LoadedProject } from './boot.js';

export { createProjectAssetLoader, type LoadProjectOptions, type LoadedProject } from './boot.js';
export { DeterminismError, GUARDED_APIS, determinismGuard, installDeterminismGuard, probeDeterminismGuard, type DeterminismGuard, type DeterminismViolation, type GuardedApi } from './guard.js';
export { SHIM_EPOCH_MS, SHIM_RANDOM_SEED, shimCalls } from './shim.js';

/** Which runtime this bundle is. */
export const RUNTIME_VARIANT = '3d';

/** Load the project (see `boot.ts`), with a 3D bridge for `model3d` nodes. */
export function loadProject(options: LoadProjectOptions): Promise<LoadedProject> {
	return load(options, { createModel3dBridge: () => createModel3dBridge({ three: THREE }) });
}
