/**
 * `toPDF` (plan section 2.8, CF-403): one PDF page per scene, each page the
 * scene's exporter-svg SVG (text as glyph outlines) drawn by svg2pdf.js on a
 * jsPDF page of the scene's size. Vector content stays vector; what
 * svg2pdf.js cannot draw (SVG filters, image tints, some SVG assets, text in
 * families without font files) is drawn from rasters at `dpi`.
 */
import { applyTemplateVariables, decodeDataUrl, decodeUtf8, encodeBase64, encodeUtf8, explainSvgClassification, isNeutralFilter, proceduralFontFamily, recolorSvg, resolveNodeState, resolveTemplate, sanitizeSvg, scenePosterMs, type AssetRef, type CFDocument, type Node, type Scene, type SvgNode, type TextMeasurer, type TextStyle } from '@canvasforge/core';
import { SvgExportError, sniffImage, toSVGDetailed, type RasterizeRequest, type SvgExportWarning } from '@canvasforge/exporter-svg';
import { acquireDom, type PdfDom } from './dom.js';
import { MAX_PAGE_PT, PdfExportError, type PdfExportWarning, type PdfExportWarningReason } from './errors.js';
import { prepareSvgForPdf, sanitizeSvgAsset } from './svg-dom.js';

/** PDF points per CSS px: 72 pt per inch over 96 px per inch. */
export const PT_PER_PX = 0.75;
/** Default raster density of {@link ToPdfOptions.dpi}. */
export const DEFAULT_PDF_DPI = 300;
/** Smallest and largest accepted {@link ToPdfOptions.dpi}. */
export const MIN_PDF_DPI = 36;
export const MAX_PDF_DPI = 1200;
/**
 * The creation date every export writes (`D:20000101000000+00'00'`), so the same
 * input gives the same bytes; pass {@link ToPdfOptions.creationDate} for a real one.
 */
export const PDF_FIXED_CREATION_DATE = new Date(946_684_800_000); // 2000-01-01T00:00:00Z

/** What {@link ToPdfOptions.rasterize} is asked to draw: exporter-svg's request plus the pixel density. */
export interface PdfRasterizeRequest extends RasterizeRequest {
	/**
	 * Raster px per node px for the requested `dpi` where the node is drawn:
	 * `dpi / 96 * scale` (`scale`: page px per node px, from the node's and
	 * its groups' scale and the camera zoom). A raster of
	 * `box.width * pixelRatio` px wide prints at `dpi`.
	 */
	pixelRatio: number;
	/** Why the node is a raster: `'svg'` (exporter-svg cannot express it: video, 3D, chroma key) or `'pdf'` (svg2pdf.js cannot draw it). */
	cause: 'svg' | 'pdf';
}

/** Progress of {@link toPDF}: `done` of `total` pages drawn, `sceneId` the page being drawn (absent when finished). */
export interface PdfExportProgress {
	done: number;
	total: number;
	sceneId?: string;
}

/** Options of {@link toPDF} and {@link toPDFDetailed}. */
export interface ToPdfOptions {
	/** Scenes to export, one page each, in this order. Default every scene in document order. */
	sceneIds?: readonly string[];
	/**
	 * Scene-local time drawn on each page, ms: one number for every scene, or
	 * a value per scene id (scenes left out use their poster time). Default
	 * each scene's poster time, core `scenePosterMs`: the first frame at which
	 * its entrances (in effects, later clip windows, a chart's grow-in,
	 * keyframes up to the scene's midpoint) have settled, before any out
	 * effect or outgoing transition; 0 for a scene where nothing enters.
	 * Finite and `>= 0`.
	 */
	atMs?: number | Readonly<Record<string, number>>;
	/**
	 * The text measurer: required when an exported scene has text. It must
	 * draw glyph outlines (text is vector paths, no font is embedded):
	 * `documentOutlineMeasurer` (document fonts, optionally the preview's
	 * line breaks) or exporter-svg `createOpenTypeMeasurer`.
	 */
	measurer?: TextMeasurer;
	/**
	 * Draws a node as a raster `data:image/(png|jpeg|gif|webp);base64,` URL
	 * covering `request.box` (in a browser renderer-pixi `createNodeRasterizer`
	 * with `resolution: dpi / 96`, called with `request.scale`). Asked for what SVG cannot
	 * express (video, 3D, chroma key) and for what svg2pdf.js cannot draw
	 * (non-neutral filters, image tints, SVG assets with filters, masks or
	 * text, text in a family the measurer cannot outline). Without it the
	 * first draw as placeholders and the second without the feature (warnings).
	 */
	rasterize?: (nodeId: string, request: PdfRasterizeRequest) => Promise<string>;
	/** Raster density, dots per inch of the page. Default {@link DEFAULT_PDF_DPI}. In `[MIN_PDF_DPI, MAX_PDF_DPI]`. */
	dpi?: number;
	/** Bytes of image, SVG and font assets whose `src` is not a `data:` URL (as exporter-svg `ToSvgOptions.loadAsset`). Nothing is fetched. */
	loadAsset?: (asset: AssetRef) => Promise<Uint8Array | string>;
	/** Template values (exporter-svg `variables`, strict). Default the template view. */
	variables?: Record<string, string>;
	/** Draw each scene through its camera rect at its time (default `true`, as video and PNG exports do); `false` draws the whole scene canvas. */
	camera?: boolean;
	/** Export `guide` layers too. Default `false`. */
	includeGuides?: boolean;
	/** PDF `/Title`; default the document title. */
	title?: string;
	/** PDF `/CreationDate`; default {@link PDF_FIXED_CREATION_DATE} so output is deterministic. */
	creationDate?: Date;
	/** Deflate page streams (default `true`). */
	compress?: boolean;
	/** A DOM for Node (see `PdfDom`); not needed in a browser. */
	dom?: PdfDom;
	/** Aborts the export (it rejects with code `aborted`). */
	signal?: AbortSignal;
	onProgress?: (progress: PdfExportProgress) => void;
}

/** One page of {@link PdfExportResult}. */
export interface PdfPage {
	sceneId: string;
	/** Scene-local time drawn, ms. */
	atMs: number;
	/** Page size, PDF points (the scene px times {@link PT_PER_PX}). */
	widthPt: number;
	heightPt: number;
}

/** Result of {@link toPDFDetailed}. */
export interface PdfExportResult {
	bytes: Uint8Array;
	pages: PdfPage[];
	/** Nodes drawn differently from the document, page by page in document order. */
	warnings: PdfExportWarning[];
}

/** Every drawn node of `nodes` and their descendants, depth first (hidden subtrees skipped). */
function walkVisible(nodes: readonly Node[], visit: (node: Node) => void): void {
	for (const node of nodes) {
		if (!node.visible) continue;
		visit(node);
		if (node.type === 'group') walkVisible(node.children, visit);
	}
}

/** A font a node draws text with. */
interface TextFace {
	family: string;
	weight: number;
	italic: boolean;
}

/** The fonts a node draws text with (the base style and each run's, a bar chart's labels). */
function textFaces(node: Node): TextFace[] {
	if (node.type === 'text') {
		const face = (style: Partial<TextStyle>): TextFace => ({
			family: style.fontFamily ?? node.base.fontFamily,
			weight: style.fontWeight ?? node.base.fontWeight,
			italic: style.italic ?? node.base.italic
		});
		return [face(node.base), ...node.runs.map((run) => face(run.style))];
	}
	if (node.type === 'procedural') {
		const family = proceduralFontFamily(node);
		return family === undefined ? [] : [{ family, weight: 400, italic: false }];
	}
	return [];
}

/** Elements and CSS svg2pdf.js 2.9 does not draw inside an embedded SVG asset. */
const SVG_ASSET_UNSUPPORTED = /<(?:[\w-]+:)?(?:filter|mask|text|foreignObject)\b|mix-blend-mode|\b(?:filter|mask)\s*[:=]/i;
const SVG_ASSET_STYLE = /<(?:[\w-]+:)?style\b/i;

/** Smallest density, dpi, of a raster `url` drawn over `box` (node px) at `scale` page px per node px; `undefined` when its size cannot be read. */
function rasterDpi(url: string, box: { width: number; height: number }, scale: number): number | undefined {
	const decoded = decodeDataUrl(url);
	const info = decoded ? sniffImage(decoded.bytes) : null;
	if (!info || !(box.width > 0 && box.height > 0 && scale > 0)) return undefined;
	return Math.min(info.width / (box.width * scale), info.height / (box.height * scale)) * 96;
}

/** `value` as a CSS attribute-selector string (node ids are plain, but quotes and backslashes are escaped). */
const CSS_ESCAPE = (value: string): string => value.replace(/["\\]/g, '\\$&');

/** A 32-hex-digit PDF file id from FNV-1a hashes of `text` (four seeds). */
function fileId(text: string): string {
	let out = '';
	for (const seed of [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b]) {
		let hash = seed >>> 0;
		for (let i = 0; i < text.length; i++) {
			hash ^= text.charCodeAt(i);
			hash = Math.imul(hash, 0x01000193) >>> 0;
		}
		out += hash.toString(16).padStart(8, '0');
	}
	return out.toUpperCase();
}

/** A PDF date string of `date` in UTC (`D:YYYYMMDDHHmmSS+00'00'`): jsPDF would write a `Date` in the machine's time zone. */
function pdfDate(date: Date): string {
	const pad = (value: number): string => String(value).padStart(2, '0');
	return `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}+00'00'`;
}

function aborted(signal: AbortSignal | undefined): PdfExportError {
	return new PdfExportError('aborted', 'the PDF export was aborted', { cause: signal?.reason });
}

function sceneSize(doc: CFDocument, scene: Scene): { width: number; height: number } {
	return { width: scene.width ?? doc.width, height: scene.height ?? doc.height };
}

/**
 * Export scenes of a document as a PDF, one page per scene (plan section
 * 2.8), with the warnings and the page list. See {@link toPDF}.
 */
export async function toPDFDetailed(doc: CFDocument, options: ToPdfOptions = {}): Promise<PdfExportResult> {
	const signal = options.signal;
	if (signal?.aborted) throw aborted(signal);
	const dpi = options.dpi ?? DEFAULT_PDF_DPI;
	if (typeof dpi !== 'number' || !Number.isFinite(dpi) || dpi < MIN_PDF_DPI || dpi > MAX_PDF_DPI) {
		throw new PdfExportError('invalid', `dpi must be a number in [${MIN_PDF_DPI}, ${MAX_PDF_DPI}], got ${String(dpi)}`);
	}
	const ids = options.sceneIds ?? doc.scenes.map((scene) => scene.id);
	if (ids.length === 0) throw new PdfExportError('invalid', 'sceneIds is empty: a PDF needs at least one page');
	if (new Set(ids).size !== ids.length) throw new PdfExportError('invalid', 'sceneIds lists a scene twice');
	const scenes = ids.map((id) => {
		const scene = doc.scenes.find((candidate) => candidate.id === id);
		if (!scene) throw new PdfExportError('unknown_scene', `scene "${id}" is not in the document`);
		return scene;
	});
	// Poster times are taken on the document as drawn (exporter-svg resolves the template the same way): a
	// procedural param bound to a variable (a chart's values) changes how long the scene's entrance runs.
	let drawnDoc: CFDocument | undefined;
	const posterOf = (scene: Scene): number => {
		drawnDoc ??= options.variables ? applyTemplateVariables(doc, options.variables) : resolveTemplate(doc, null);
		return scenePosterMs(drawnDoc, scene.id);
	};
	const timeOf = (scene: Scene): number => {
		const at = options.atMs;
		const value = typeof at === 'number' ? at : (at?.[scene.id] ?? posterOf(scene));
		if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new PdfExportError('invalid', `atMs of scene "${scene.id}" must be a finite number >= 0, got ${String(value)}`);
		return value;
	};
	const pages: PdfPage[] = scenes.map((scene) => {
		const { width, height } = sceneSize(doc, scene);
		const widthPt = width * PT_PER_PX;
		const heightPt = height * PT_PER_PX;
		if (!(widthPt > 0 && heightPt > 0 && Number.isFinite(widthPt) && Number.isFinite(heightPt))) throw new PdfExportError('invalid', `scene "${scene.id}" has no size`);
		if (widthPt > MAX_PAGE_PT || heightPt > MAX_PAGE_PT) {
			throw new PdfExportError('too_large', `scene "${scene.id}" is ${width} x ${height} px: a PDF page side is at most ${MAX_PAGE_PT} pt (${MAX_PAGE_PT / PT_PER_PX} px)`);
		}
		return { sceneId: scene.id, atMs: timeOf(scene), widthPt, heightPt };
	});
	if (options.creationDate !== undefined && !(options.creationDate instanceof Date && Number.isFinite(options.creationDate.getTime()) && options.creationDate.getUTCFullYear() >= 1970 && options.creationDate.getUTCFullYear() <= 2037)) {
		throw new PdfExportError('invalid', 'creationDate must be a valid Date in 1970..2037 (the years jsPDF writes)');
	}

	const measurer = options.measurer as (TextMeasurer & { canOutline?: (family: string, weight?: number, italic?: boolean) => boolean }) | undefined;
	const canOutline = (face: TextFace): boolean => typeof measurer?.canOutline !== 'function' || measurer.canOutline(face.family, face.weight, face.italic);
	// Families with a font the measurer cannot outline: drawn from rasters, so they need a rasterizer.
	const missing = new Set<string>();
	const svgAssets = new Set<string>();
	const exportedLayers = (scene: Scene): Scene['layers'] => scene.layers.filter((layer) => layer.visible && (layer.role !== 'guide' || options.includeGuides));
	for (const scene of scenes) {
		for (const layer of exportedLayers(scene)) {
			walkVisible(layer.children, (node) => {
				for (const face of textFaces(node)) if (!canOutline(face)) missing.add(face.family);
				if (node.type === 'svg') svgAssets.add(node.assetId);
			});
		}
	}
	if (missing.size > 0 && !options.rasterize) {
		const families = [...missing].sort();
		throw new PdfExportError('missing_fonts', `no outlines for ${families.map((family) => `"${family}"`).join(', ')} and no rasterize callback to draw that text`, { families });
	}

	const lease = await acquireDom(options.dom);
	try {
		// SVG assets with content svg2pdf.js does not draw, and the same assets without it (what is drawn when the node is not rasterized).
		const svgProblems = new Map<string, string>();
		const svgXmlByAsset = new Map<string, string>();
		const sanitizedAssets: Record<string, AssetRef> = {};
		for (const id of [...svgAssets].sort()) {
			const asset = doc.assets[id];
			if (!asset) continue;
			let xml: string | undefined;
			try {
				const source = asset.src.startsWith('data:') ? asset.src : options.loadAsset ? await options.loadAsset(asset) : undefined;
				const bytes = typeof source === 'string' ? decodeDataUrl(source)?.bytes : source instanceof Uint8Array ? source : undefined;
				xml = bytes ? decodeUtf8(bytes) : undefined;
			} catch {
				xml = undefined;
			}
			if (xml === undefined) continue;
			svgXmlByAsset.set(id, xml);
			if (!SVG_ASSET_UNSUPPORTED.test(xml) && !(lease.shimmed && SVG_ASSET_STYLE.test(xml))) continue;
			const sanitized = sanitizeSvgAsset(lease.parser, xml, { styles: lease.shimmed });
			if (!sanitized) {
				svgProblems.set(id, 'markup that could not be read');
				continue;
			}
			if (sanitized.dropped.length === 0) continue;
			svgProblems.set(id, sanitized.dropped.join(', '));
			sanitizedAssets[id] = { ...asset, src: `data:image/svg+xml;base64,${encodeBase64(encodeUtf8(sanitized.xml))}`, mime: 'image/svg+xml' };
		}
		const textureClassification = new Map<string, boolean>();
		const isTextureSvg = (node: SvgNode): boolean => {
			if (node.mode === 'texture') return true;
			const xml = svgXmlByAsset.get(node.assetId);
			if (xml === undefined) return false;
			const key = `${node.assetId}\u0000${JSON.stringify(Object.entries(node.recolor ?? {}).sort())}`;
			let cached = textureClassification.get(key);
			if (cached === undefined) {
				try {
					const sanitized = sanitizeSvg(xml);
					const recolored = node.recolor && Object.keys(node.recolor).length > 0 ? recolorSvg(sanitized, node.recolor) : sanitized;
					cached = explainSvgClassification(recolored).mode === 'texture';
				} catch {
					cached = false;
				}
				textureClassification.set(key, cached);
			}
			return cached;
		};
		// The document drawn as SVG: SVG assets svg2pdf.js cannot draw (or that would fail it, e.g. text in Node) without those features.
		const drawn: CFDocument = Object.keys(sanitizedAssets).length > 0 ? { ...doc, assets: { ...doc.assets, ...sanitizedAssets } } : doc;
		if (signal?.aborted) throw aborted(signal);

		const [{ jsPDF }, { svg2pdf }] = await Promise.all([import('jspdf'), import('svg2pdf.js/dist/svg2pdf.es.min.js')]);
		if (signal?.aborted) throw aborted(signal);

		const warnings: PdfExportWarning[] = [];
		// The SVG of each page: the file /ID is hashed from them, so it changes with the content.
		const drawnSvgs: string[] = [];
		let pdf: InstanceType<typeof jsPDF> | undefined;
		for (const [index, scene] of scenes.entries()) {
			const page = pages[index] as PdfPage;
			options.onProgress?.({ done: index, total: scenes.length, sceneId: scene.id });
			// Texture-mode SVG nodes drawn with an opacity at the page time (own, group or layer; keyframes and
			// fade effects included): one image with that opacity, as on the stage, not shapes faded one by one.
			const fadedTextures = new Set<string>();
			const visitFaded = (nodes: readonly Node[], inherited: boolean): void => {
				for (const node of nodes) {
					if (!node.visible) continue;
					const alpha = inherited || resolveNodeState(node, page.atMs, scene.durationMs).opacity < 1;
					if (node.type === 'svg' && alpha && isTextureSvg(node)) fadedTextures.add(node.id);
					if (node.type === 'group') visitFaded(node.children, alpha);
				}
			};
			for (const layer of exportedLayers(scene)) visitFaded(layer.children, layer.opacity < 1);
			// Why each node is rasterized for the PDF (filled by `rasterizeIf`, read when the raster is drawn).
			const causes = new Map<string, string>();
			const rasterizeIf = (node: Node): boolean => {
				let cause: string | undefined;
				if ((node.filters ?? []).some((filter) => !isNeutralFilter(filter))) cause = 'its filters';
				else if (node.type === 'image' && node.tint) cause = 'its tint';
				else if (node.type === 'svg' && svgProblems.has(node.assetId)) cause = `its SVG uses ${svgProblems.get(node.assetId)}`;
				else if (fadedTextures.has(node.id)) cause = 'the opacity of a texture-mode SVG as one layer';
				else if (textFaces(node).some((face) => !canOutline(face))) cause = 'its font has no outlines (no TrueType, OpenType or WOFF file for its weight and style)';
				if (cause) causes.set(node.id, cause);
				return cause !== undefined;
			};
			const svgWarnings: SvgExportWarning[] = [];
			let svg: string;
			try {
				const result = await toSVGDetailed(drawn, scene.id, {
					localMs: page.atMs,
					textAsPaths: true,
					camera: options.camera ?? true,
					...(measurer ? { measurer } : {}),
					...(options.loadAsset ? { loadAsset: options.loadAsset } : {}),
					...(options.variables ? { variables: options.variables } : {}),
					...(options.includeGuides ? { includeGuides: true } : {}),
					...(options.rasterize
						? {
								rasterizeIf,
								rasterize: async (nodeId: string, request: RasterizeRequest) => {
									if (signal?.aborted) throw aborted(signal);
									const cause = causes.get(nodeId);
									const scale = Number.isFinite(request.scale) && request.scale > 0 ? request.scale : 1;
									const url = await (options.rasterize as NonNullable<ToPdfOptions['rasterize']>)(nodeId, { ...request, scale, pixelRatio: (dpi / 96) * scale, cause: cause ? 'pdf' : 'svg' });
									// The density the raster prints at: below `dpi` when the rasterizer capped its size (renderer-pixi: 4096 px a side).
									const measured = typeof url === 'string' ? rasterDpi(url, request.box, scale) : undefined;
									if (measured !== undefined) {
										const reduced = measured < dpi * 0.99;
										const printed = reduced ? Math.floor(measured) : dpi;
										const lower = reduced ? `, below the requested ${dpi} dpi (the raster is smaller than asked, e.g. capped at 4096 px a side)` : '';
										if (cause) warnings.push({ sceneId: scene.id, nodeId, reason: 'rasterized', dpi: printed, message: `drawn as an image at ${printed} dpi${lower}: svg2pdf.js cannot draw ${cause}` });
										else if (reduced) warnings.push({ sceneId: scene.id, nodeId, reason: 'rasterized', dpi: printed, message: `drawn as an image at ${printed} dpi${lower}` });
									}
									return url;
								}
							}
						: {})
				});
				svg = result.svg;
				svgWarnings.push(...result.warnings);
			} catch (error) {
				if (signal?.aborted) throw aborted(signal);
				if (error instanceof SvgExportError) {
					const code = error.code === 'unknown_scene' || error.code === 'measurer_required' || error.code === 'outlines_required' ? error.code : 'invalid';
					throw new PdfExportError(code, error.message, { cause: error });
				}
				throw error;
			}
			if (signal?.aborted) throw aborted(signal);
			for (const warning of svgWarnings) warnings.push({ sceneId: scene.id, nodeId: warning.nodeId, type: warning.type, reason: warning.reason, message: warning.message });
			drawnSvgs.push(svg);
			const parsed = lease.parser.parseFromString(svg, 'image/svg+xml');
			const root = parsed.documentElement;
			if (!root || root.localName !== 'svg' || parsed.getElementsByTagName('parsererror').length > 0) throw new PdfExportError('failed', `the SVG of scene "${scene.id}" could not be parsed`);
			// SVG assets drawn as vectors without what svg2pdf.js cannot draw (no rasterize callback to draw them whole).
			if (!options.rasterize && svgProblems.size > 0) {
				for (const layer of exportedLayers(scene)) {
					walkVisible(layer.children, (node) => {
						if (node.type !== 'svg' || !svgProblems.has(node.assetId)) return;
						if (!root.querySelector(`[data-cf-node="${CSS_ESCAPE(node.id)}"]`)) return;
						warnings.push({ sceneId: scene.id, nodeId: node.id, type: 'svg', reason: 'svg_feature_dropped', message: `its SVG is drawn without ${svgProblems.get(node.assetId)}: svg2pdf.js cannot draw them (pass rasterize to draw it from a raster)` });
					});
				}
			}
			const warn = (nodeId: string, reason: PdfExportWarningReason, message: string): void => {
				warnings.push({ sceneId: scene.id, nodeId, reason, message });
			};
			prepareSvgForPdf(root, warn);
			const orientation = page.widthPt > page.heightPt ? 'landscape' : 'portrait';
			const format: [number, number] = [page.widthPt, page.heightPt];
			if (!pdf) pdf = new jsPDF({ unit: 'pt', format, orientation, compress: options.compress ?? true, putOnlyUsedFonts: true });
			else pdf.addPage(format, orientation);
			try {
				await svg2pdf(root, pdf, { x: 0, y: 0, width: page.widthPt, height: page.heightPt });
			} catch (error) {
				throw new PdfExportError('failed', `svg2pdf.js could not draw scene "${scene.id}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
			}
			if (signal?.aborted) throw aborted(signal);
		}
		const out = pdf as InstanceType<typeof jsPDF>;
		out.setDocumentProperties({ title: options.title ?? doc.title, creator: 'CanvasForge' });
		out.setCreationDate(pdfDate(options.creationDate ?? PDF_FIXED_CREATION_DATE));
		// Same input, same id; other content (an edit, other template values), another id.
		out.setFileId(fileId(JSON.stringify([doc.id, options.title ?? doc.title, pages, dpi, drawnSvgs])));
		const bytes = new Uint8Array(out.output('arraybuffer'));
		options.onProgress?.({ done: scenes.length, total: scenes.length });
		return { bytes, pages, warnings };
	} finally {
		lease.release();
	}
}

/**
 * Export scenes of a document as a PDF (plan section 2.8): one page per
 * scene, sized to the scene (1 px = {@link PT_PER_PX} pt), drawn from
 * exporter-svg `toSVG(..., { textAsPaths: true })` by svg2pdf.js on jsPDF.
 * Shapes, paths, gradients, images, procedural nodes and text (as glyph
 * outlines) are vector; masks become clips. Nodes svg2pdf.js cannot draw
 * are drawn from rasters at `dpi` through `rasterize`. Blend modes draw as
 * `normal`. Deterministic: the same input gives the same bytes (fixed
 * creation date, file id hashed from the document id, title, pages and the
 * drawn SVG of each page, so other content gets another id).
 *
 * Runs in a browser; in Node pass a `dom` (see `PdfDom`).
 *
 * @throws PdfExportError (rejects): `invalid`, `unknown_scene`,
 *   `measurer_required`, `outlines_required`, `missing_fonts`,
 *   `unsupported_env`, `too_large`, `aborted`, `failed`; core
 *   `TemplateError` for invalid `variables`.
 */
export async function toPDF(doc: CFDocument, options: ToPdfOptions = {}): Promise<Uint8Array> {
	return (await toPDFDetailed(doc, options)).bytes;
}
