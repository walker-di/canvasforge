// svg2pdf.js 2.9 is imported from its ES build (dist/svg2pdf.es.min.js): its `main` is a UMD build that
// expects a global `jspdf` and fails under Node's ESM loader. The package's own types.d.ts declares the
// bare specifier only, so the subpath is declared here (not emitted; no public type mentions it).
declare module 'svg2pdf.js/dist/svg2pdf.es.min.js' {
	import type { jsPDF } from 'jspdf';

	export function svg2pdf(element: Element, pdf: jsPDF, options?: { x?: number; y?: number; width?: number; height?: number; loadExternalStyleSheets?: boolean }): Promise<jsPDF>;
}
