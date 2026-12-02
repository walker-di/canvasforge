// @canvasforge/exporter-pdf: one vector PDF page per scene (exporter-svg + svg2pdf.js + jsPDF).
export {
	DEFAULT_PDF_DPI,
	MAX_PDF_DPI,
	MIN_PDF_DPI,
	PDF_FIXED_CREATION_DATE,
	PT_PER_PX,
	toPDF,
	toPDFDetailed,
	type PdfExportProgress,
	type PdfExportResult,
	type PdfPage,
	type PdfRasterizeRequest,
	type ToPdfOptions
} from './to-pdf.js';
export { MAX_PAGE_PT, PdfExportError, type PdfExportErrorCode, type PdfExportWarning, type PdfExportWarningReason } from './errors.js';
export { documentOutlineMeasurer, type DocumentOutlineMeasurer, type DocumentOutlineMeasurerOptions, type PdfOutlineMeasurer, type SkippedFont } from './measurer.js';
export type { PdfDom } from './dom.js';
