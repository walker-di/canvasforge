// jsPDF's optional dependencies (html2canvas, canvg with core-js, DOMPurify) serve jsPDF.html() and
// addSvgAsImage(), which CanvasForge never calls (exporter-pdf draws with svg2pdf.js). vite.config.ts
// maps them to this module so the Studio build ships none of their code (THIRD_PARTY_NOTICES.md):
// jsPDF imports them lazily and reports "Could not load ..." if one were ever asked for.
export {};

throw new Error('jsPDF optional dependencies (html2canvas, canvg, dompurify) are not part of the CanvasForge Studio build');
