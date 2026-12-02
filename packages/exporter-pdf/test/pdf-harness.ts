// Browser helpers of the toPDF tests: open a PDF with pdf.js and draw one page onto a canvas.
import { GlobalWorkerOptions, OPS, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PixelData } from '@canvasforge/renderer-pixi';

GlobalWorkerOptions.workerSrc = workerUrl;

/** An open PDF: the pdf.js document and `close()` (ends the loading task and its worker port). */
export interface OpenPdf {
	pdf: PDFDocumentProxy;
	close(): Promise<void>;
}

/** Open PDF bytes with pdf.js (a copy: pdf.js transfers the buffer to its worker). */
export async function openPdf(bytes: Uint8Array): Promise<OpenPdf> {
	const task = getDocument({ data: bytes.slice(), isEvalSupported: false });
	const pdf = await task.promise;
	return { pdf, close: () => task.destroy() };
}

/** Draw page `pageNumber` (1-based) at `width` x `height` px and read the RGBA pixels. */
export async function renderPdfPage(pdf: PDFDocumentProxy, pageNumber: number, width: number, height: number): Promise<PixelData> {
	const page = await pdf.getPage(pageNumber);
	const base = page.getViewport({ scale: 1 });
	const viewport = page.getViewport({ scale: width / base.width });
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
	await page.render({ canvas, canvasContext: context, viewport }).promise;
	const pixels = new Uint8ClampedArray(context.getImageData(0, 0, width, height).data);
	page.cleanup();
	return { width, height, pixels };
}

/** What page `pageNumber` draws: the pixel sizes of its image XObjects and its count of text-showing operators. */
export async function pageDrawing(pdf: PDFDocumentProxy, pageNumber: number): Promise<{ images: [number, number][]; textOps: number }> {
	const list = await (await pdf.getPage(pageNumber)).getOperatorList();
	const images: [number, number][] = [];
	let textOps = 0;
	list.fnArray.forEach((fn, index) => {
		const args = list.argsArray[index] as unknown[];
		if (fn === OPS.paintImageXObject) images.push([args[1] as number, args[2] as number]);
		else if (fn === OPS.showText || fn === OPS.showSpacedText) textOps++;
	});
	return { images, textOps };
}
