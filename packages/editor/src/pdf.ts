// PDF export of the editor (CF-403). The editor does not depend on @canvasforge/exporter-pdf (plan
// section 2.1: SVG and PDF export are injected, so the editor never pulls opentype.js, jsPDF or
// svg2pdf.js): the host passes a loader, e.g. `pdf: () => import('@canvasforge/exporter-pdf')`, and
// bundlers put the exporter in a chunk of its own that loads on the first PDF export (plan D17).
// These are the structural types the editor needs of that module.
import type { AssetRef, CFDocument, TextMeasurer } from '@canvasforge/core';
import type { RasterBox } from '@canvasforge/renderer-pixi';

/** What `rasterize` is asked to draw (exporter-pdf `PdfRasterizeRequest`). */
export interface PdfModuleRasterRequest {
	sceneId: string;
	localMs: number;
	box: RasterBox;
	/** Raster px per node px for the export's dpi where the node is drawn (`dpi / 96 * scale`). */
	pixelRatio: number;
	/** Page px per node px where the node is drawn (its scale, the camera zoom); default 1. */
	scale?: number;
}

/** One node the PDF draws differently from the document (exporter-pdf `PdfExportWarning`). */
export interface PdfExportWarningInfo {
	sceneId: string;
	nodeId: string;
	type?: string;
	/** E.g. `'rasterized'`, `'blend_dropped'`, `'mask_approximated'`, or an exporter-svg reason. */
	reason: string;
	message: string;
	/** For `rasterized`: the density the raster prints at (below the export's dpi when the raster was capped at 4096 px a side). */
	dpi?: number;
}

/** One page of the PDF (exporter-pdf `PdfPage`). */
export interface PdfPageInfo {
	sceneId: string;
	atMs: number;
	widthPt: number;
	heightPt: number;
}

/** Progress of `editor.export.pdf()`: `done` of `total` pages drawn; `sceneId` the page being drawn. */
export interface PdfExportProgress {
	done: number;
	total: number;
	sceneId?: string;
}

/** A document font the PDF could not outline (exporter-pdf `SkippedFont`): text drawn in it (its family, weight and style) is drawn from a raster. */
export interface PdfSkippedFont {
	family: string;
	weight: number;
	style: 'normal' | 'italic';
	assetId: string;
	reason: string;
}

/** What the editor uses of `@canvasforge/exporter-pdf`. */
export interface PdfModule {
	toPDFDetailed(
		doc: CFDocument,
		options: {
			sceneIds?: readonly string[];
			atMs?: number | Readonly<Record<string, number>>;
			measurer?: TextMeasurer;
			rasterize?: (nodeId: string, request: PdfModuleRasterRequest) => Promise<string>;
			dpi?: number;
			loadAsset?: (asset: AssetRef) => Promise<Uint8Array | string>;
			title?: string;
			signal?: AbortSignal;
			onProgress?: (progress: PdfExportProgress) => void;
		}
	): Promise<{ bytes: Uint8Array; pages: PdfPageInfo[]; warnings: PdfExportWarningInfo[] }>;
	documentOutlineMeasurer(
		doc: CFDocument,
		options: { loadAsset?: (asset: AssetRef) => Promise<Uint8Array | string>; layout?: TextMeasurer }
	): Promise<{ measurer: TextMeasurer; families: string[]; skipped: PdfSkippedFont[] }>;
}

/** Loads {@link PdfModule}, e.g. `() => import('@canvasforge/exporter-pdf')`. */
export type PdfModuleLoader = () => Promise<PdfModule>;
