// Samples of docs/guides/exporting.md. `sceneToSvg` and `bundleRoundTrip` run in Node (examples/guides/test);
// the editor ones are browser code, type-checked by `bun run check:docs`.
import { createFixedMeasurer, packBundle, unpackBundle, type AssetRef, type CFDocument } from '@canvasforge/core';
import { createEditor, createMemoryAssetLoader, type Editor } from '@canvasforge/editor';
import { toSVGDetailed } from '@canvasforge/exporter-svg';

// #region editor-options
/** An editor with every export on: SVG through exporter-svg, PDF loaded on the first PDF export (D17). */
export function createExportingEditor(doc: CFDocument, element: HTMLElement): Promise<Editor> {
	return createEditor({
		document: doc,
		assets: createMemoryAssetLoader({}),
		mount: element,
		svgExporter: (input) => toSVGDetailed(input.document, input.sceneId, input),
		pdf: () => import('@canvasforge/exporter-pdf')
		// HyperFrames (`hyperframes`) and video (`media`) are on by default and load on first use.
	});
}
// #endregion editor-options

// #region editor-exports
/** One file of each kind from the editor. */
export async function exportAll(editor: Editor): Promise<Record<string, Blob | string | null>> {
	const png = await editor.export.png({ scale: 2, format: 'png' }); // the active scene at the playhead
	const { svg, warnings } = await editor.export.svg(); // `warnings`: nodes drawn as rasters or placeholders
	const pdf = await editor.export.pdf({ dpi: 150 }); // one page per scene at its poster time
	const webm = await editor.export.video({ format: 'webm', fps: 30 }); // frame-exact, sound mixed to -14 LUFS
	const hyperframes = await editor.export.hyperframes(); // a HyperFrames project as a zip
	const json = editor.export.json(); // the document itself
	console.log(warnings, pdf.skippedFonts);
	return { png, svg, pdf: pdf.blob, webm, hyperframes, json };
}
// #endregion editor-exports

// #region template-exports
/**
 * Template values of an export. Left out, PNG and SVG draw what the stage shows: its preview values
 * (`setTemplatePreview`), or the template view (placeholders as written) when no preview is set.
 */
export async function exportTemplate(editor: Editor): Promise<Record<string, string>> {
	editor.setTemplatePreview({ headline: 'Sale' });
	const asOnStage = await editor.export.svg(); // "Sale", like the stage
	const defaults = await editor.export.svg({ variables: {} }); // every variable at its default
	const filled = await editor.export.svg({ variables: { headline: 'Launch day' } }); // checked strictly
	const template = await editor.export.svg({ variables: null }); // the template view: "{{headline}}" as written
	return { asOnStage: asOnStage.svg, defaults: defaults.svg, filled: filled.svg, template: template.svg };
}
// #endregion template-exports

// #region abort
/** A long export with progress and a cancel button. */
export async function exportWithCancel(editor: Editor, cancel: HTMLButtonElement): Promise<Blob | null> {
	const controller = new AbortController();
	cancel.onclick = () => controller.abort();
	const plan = await editor.export.planVideo({ format: 'mp4' }); // size, frames and estimated bytes, nothing allocated
	console.log(plan.framesTotal, plan.estimatedBytes);
	try {
		return await editor.export.video({ format: 'mp4', signal: controller.signal, onProgress: (p) => console.log(p.fraction) });
	} catch (error) {
		if ((error as Error).name === 'AbortError') return null;
		throw error; // VideoExportError with a `code`, e.g. unsupported or too_large
	}
}
// #endregion abort

// #region svg-node
/**
 * SVG without a browser: pure and deterministic. On a server, measure text with exporter-svg's
 * `createOpenTypeMeasurer` over the document's font files so lines break as in the editor; the fixed
 * measurer here is only for a quick preview.
 */
export async function sceneToSvg(doc: CFDocument): Promise<string> {
	const { svg, warnings } = await toSVGDetailed(doc, doc.scenes[0]!.id, { localMs: 0, measurer: createFixedMeasurer() });
	if (warnings.length > 0) console.warn(warnings.map((warning) => `${warning.nodeId}: ${warning.reason}`));
	return svg;
}
// #endregion svg-node

// #region bundle
/**
 * A `.cfz` bundle: `document.json` plus every asset under `assets/<sha256>.<ext>`. Packing reads each asset
 * once through `loadAsset`; unpacking treats the bytes as hostile and checks everything (see SECURITY.md).
 */
export async function bundleRoundTrip(doc: CFDocument, loadAsset: (asset: AssetRef) => Promise<Uint8Array>): Promise<CFDocument> {
	const bytes = await packBundle(doc, loadAsset);
	const { document } = await unpackBundle(bytes); // rejects with a BundleError and its `code` (bad_zip, too_large, hash_mismatch, ...)
	return document;
}
// #endregion bundle
