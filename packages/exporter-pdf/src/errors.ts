import type { Node } from '@canvasforge/core';
import type { SvgExportWarningReason } from '@canvasforge/exporter-svg';

/** Code of a {@link PdfExportError}. */
export type PdfExportErrorCode =
	/** An option is out of range (`dpi`, `atMs`, an empty or repeated `sceneIds` entry, a non-finite size). */
	| 'invalid'
	/** A `sceneIds` entry is not a scene of the document. */
	| 'unknown_scene'
	/** A scene has text and no `measurer` was given. */
	| 'measurer_required'
	/** A scene has text and the `measurer` cannot draw glyph outlines (it needs `outline`, as `createOpenTypeMeasurer` and `documentOutlineMeasurer` give). */
	| 'outlines_required'
	/** Text uses a family the measurer cannot outline (`canOutline` is false) and there is no `rasterize` callback to draw it as an image. */
	| 'missing_fonts'
	/** No DOM: not in a browser and no `dom` option (Node needs one, e.g. linkedom's `parseHTML`). */
	| 'unsupported_env'
	/** A page side is larger than the PDF limit ({@link MAX_PAGE_PT} pt). */
	| 'too_large'
	/** The `signal` aborted the export. */
	| 'aborted'
	/** svg2pdf.js or jsPDF failed on a page. */
	| 'failed';

/** Thrown (the promise rejects) for a PDF export that cannot run or was aborted. */
export class PdfExportError extends Error {
	override readonly name = 'PdfExportError';
	readonly code: PdfExportErrorCode;
	/** For `missing_fonts`: the families that could not be outlined, sorted. */
	readonly families: readonly string[];

	constructor(code: PdfExportErrorCode, message: string, options: { cause?: unknown; families?: readonly string[] } = {}) {
		super(message, options.cause === undefined ? undefined : { cause: options.cause });
		this.code = code;
		this.families = options.families ?? [];
	}
}

/** Why a node was drawn differently in the PDF than in the document (see {@link PdfExportWarning}). */
export type PdfExportWarningReason =
	| SvgExportWarningReason
	/** The node was drawn from a raster image (filters, an image tint, an SVG asset svg2pdf.js cannot draw, text in a font without outlines), at the warning's `dpi`; also a video, 3D or chroma-key raster that came out below the export's `dpi`. */
	| 'rasterized'
	/** A filter was left out (no `rasterize` callback to draw the node with it). */
	| 'filter_dropped'
	/** A blend mode was drawn as `normal` (PDF output has no blend modes here). */
	| 'blend_dropped'
	/** A mask could not be expressed as a clip exactly (a stroked path or polygon target clips to its fill area only) or was left out (a stroke-only path or polygon target). */
	| 'mask_approximated'
	/** An SVG asset uses features svg2pdf.js does not draw (filters, masks, text, `foreignObject`, blend modes, styles in Node) and there is no `rasterize` callback: it is drawn without them. */
	| 'svg_feature_dropped';

/** One node the PDF draws differently from the document. */
export interface PdfExportWarning {
	sceneId: string;
	nodeId: string;
	/** The node type, when known. */
	type?: Node['type'];
	reason: PdfExportWarningReason;
	/** English explanation (for logs and status lines). */
	message: string;
	/**
	 * For `rasterized`: the density the raster prints at, dpi. Below the
	 * export's `dpi` when the rasterizer returned a smaller image than asked
	 * (renderer-pixi `createNodeRasterizer` caps a side at 4096 px).
	 */
	dpi?: number;
}

/** Largest page side, PDF points: the PDF 1.x implementation limit Acrobat enforces (200 inches). */
export const MAX_PAGE_PT = 14_400;
