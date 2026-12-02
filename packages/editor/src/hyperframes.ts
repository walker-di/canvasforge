// HyperFrames export of the editor (CF-401): the lazily loaded @canvasforge/exporter-hyperframes
// module. Only types are imported statically, so an editor that never exports to HyperFrames never
// downloads the exporter or its runtime bundles (plan D17).
import type { exportFrameSourceProject, toZip } from '@canvasforge/exporter-hyperframes';

export type { HyperFramesExportWarning } from '@canvasforge/exporter-hyperframes';

/** What the editor uses of `@canvasforge/exporter-hyperframes`. */
export interface HyperFramesModule {
	exportFrameSourceProject: typeof exportFrameSourceProject;
	toZip: typeof toZip;
}

/** Loads {@link HyperFramesModule}, e.g. `() => import('@canvasforge/exporter-hyperframes')` (the default). */
export type HyperFramesModuleLoader = () => Promise<HyperFramesModule>;

/** The default {@link HyperFramesModuleLoader}: a dynamic import, so bundlers put the exporter and its runtime source in chunks of their own. */
export const loadHyperFramesModule: HyperFramesModuleLoader = () => import('@canvasforge/exporter-hyperframes');

/** Progress of `editor.export.hyperframes()`. */
export interface HyperFramesExportProgress {
	/** `'assets'` while asset and font files are read (then the runtime bundle loads), `'zip'` while the project is zipped, then `'done'`. */
	readonly phase: 'assets' | 'zip' | 'done';
	/** Files read or decoded so far (the `'assets'` phase); it reaches `total` before `'zip'`. */
	readonly loaded: number;
	/** Asset and font files the project needs, as the exporter counts them (0 until it reports, e.g. with a custom exporter that does not). */
	readonly total: number;
}
