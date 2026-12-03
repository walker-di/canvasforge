import type { EditableUnsupportedNode } from './editable/support.js';

/** Machine-readable reason a HyperFrames export failed. */
export type HyperFramesExportErrorCode =
	/** The document fails `parseDocument`, or an option is out of range (`fps`, `fonts`). */
	| 'invalid'
	/** A text or procedural node uses a font family with no face in `doc.fonts` (see `families`). */
	| 'missing_fonts'
	/** An asset the document uses is not in `doc.assets`, or its bytes could not be loaded (see `assetIds`). */
	| 'missing_asset'
	/** The runtime bundle could not be loaded (the package was not built, or the import failed). */
	| 'no_runtime'
	/** A file of the project would pass a HyperFrames limit (the 16 MB `index.html` cap). */
	| 'too_large'
	/** The export was aborted through its `signal`. */
	| 'aborted'
	/**
	 * Mode 2 (`exportEditableProject`) without a `rasterize` callback: nodes the
	 * editable composition cannot express (see `unsupported`), or a
	 * `rasterize` call that failed.
	 */
	| 'unsupported'
	/** Mode 2: the document draws text and no `measurer` was given (text is laid out by core `layoutText`). */
	| 'measurer_required';

/**
 * Error thrown by `exportFrameSourceProject`. `code` is stable; `families`
 * lists the missing font families (`missing_fonts`) and `assetIds` the
 * assets that could not be loaded (`missing_asset`), each sorted.
 */
export class HyperFramesExportError extends Error {
	readonly code: HyperFramesExportErrorCode;
	readonly families: readonly string[];
	readonly assetIds: readonly string[];
	/** Mode 2 `unsupported`: the nodes the composition cannot express, with their reasons (`planEditableExport`). */
	readonly unsupported: readonly EditableUnsupportedNode[];

	constructor(
		code: HyperFramesExportErrorCode,
		message: string,
		details: { families?: readonly string[]; assetIds?: readonly string[]; unsupported?: readonly EditableUnsupportedNode[]; cause?: unknown } = {}
	) {
		super(message, details.cause === undefined ? undefined : { cause: details.cause });
		this.name = 'HyperFramesExportError';
		this.code = code;
		this.families = details.families ?? [];
		this.assetIds = details.assetIds ?? [];
		this.unsupported = details.unsupported ?? [];
	}
}

/** The part of `AbortSignal` the exporter uses (the package runs without DOM types, e.g. on a server). */
export interface ExportSignal {
	readonly aborted: boolean;
	readonly reason?: unknown;
	throwIfAborted(): void;
}

/** Machine-readable kind of a {@link HyperFramesExportWarning}. */
export type HyperFramesExportWarningCode =
	/**
	 * Audio events with a playback rate other than 1 (sped-up or slowed video
	 * audio, see `eventIds`). CanvasForge plays them varispeed (Web Audio
	 * `AudioBufferSourceNode.playbackRate`: the pitch moves with the speed, in
	 * the editor and in the CF-305 mix). HyperFrames 0.9.107 keeps the pitch
	 * (`atempo` when it renders, `preservesPitch` in its preview) and has no
	 * varispeed attribute, so these events sound at their original pitch.
	 */
	| 'pitch_preserved'
	/** Mode 2: `glitch` scene transitions drawn as crossfades (see `sceneIds`). */
	| 'transition_fallback'
	/** Mode 2: blended nodes whose blend CSS isolates in their group or layer (see `nodeIds`, `planEditableExport`'s `blendIsolated`). */
	| 'blend_isolated'
	/** Mode 2: nodes drawn from rasters (`rasterize`) instead of DOM (see `nodeIds`): not editable as HTML. */
	| 'rasterized';

/** Something the export could not reproduce exactly; the project is still written. */
export interface HyperFramesExportWarning {
	readonly code: HyperFramesExportWarningCode;
	readonly message: string;
	/** The audio events concerned (`AudioEvent.id`, also each element's `data-cf-event`), in schedule order. */
	readonly eventIds: readonly string[];
	/** Mode 2 `rasterized`: the nodes concerned, in document order. */
	readonly nodeIds?: readonly string[];
	/** Mode 2 `transition_fallback`: the scenes whose incoming transition is drawn differently. */
	readonly sceneIds?: readonly string[];
}

/** Asset and font files read so far by an export, of `total` (inline `data:` sources count when decoded). */
export interface HyperFramesAssetProgress {
	readonly loaded: number;
	readonly total: number;
}
