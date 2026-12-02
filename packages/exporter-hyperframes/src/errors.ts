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
	| 'aborted';

/**
 * Error thrown by `exportFrameSourceProject`. `code` is stable; `families`
 * lists the missing font families (`missing_fonts`) and `assetIds` the
 * assets that could not be loaded (`missing_asset`), each sorted.
 */
export class HyperFramesExportError extends Error {
	readonly code: HyperFramesExportErrorCode;
	readonly families: readonly string[];
	readonly assetIds: readonly string[];

	constructor(code: HyperFramesExportErrorCode, message: string, details: { families?: readonly string[]; assetIds?: readonly string[]; cause?: unknown } = {}) {
		super(message, details.cause === undefined ? undefined : { cause: details.cause });
		this.name = 'HyperFramesExportError';
		this.code = code;
		this.families = details.families ?? [];
		this.assetIds = details.assetIds ?? [];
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
	'pitch_preserved';

/** Something the export could not reproduce exactly; the project is still written. */
export interface HyperFramesExportWarning {
	readonly code: HyperFramesExportWarningCode;
	readonly message: string;
	/** The audio events concerned (`AudioEvent.id`, also each element's `data-cf-event`), in schedule order. */
	readonly eventIds: readonly string[];
}

/** Asset and font files read so far by an export, of `total` (inline `data:` sources count when decoded). */
export interface HyperFramesAssetProgress {
	readonly loaded: number;
	readonly total: number;
}
