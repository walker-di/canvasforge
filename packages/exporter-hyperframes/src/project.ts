import { FPS_VALUES, totalDurationMs, writeZip, type CFDocument, type ZipEntry } from '@canvasforge/core';
import { audioElements } from './audio.js';
import { documentHasModel3d, prepareDocument, type ExportAssetLoader } from './document.js';
import { HyperFramesExportError, type ExportSignal, type HyperFramesAssetProgress, type HyperFramesExportWarning } from './errors.js';
import { buildIndexHtml, DOCUMENT_PATH, INDEX_PATH, RUNTIME_LICENSES_PATH, RUNTIME_PATH } from './html.js';
import { loadRuntime, type HyperFramesRuntime, type RuntimeVariant } from './runtime.js';

/** HyperFrames version the exported projects target (pinned exactly, plan section 2.1). */
export const HYPERFRAMES_VERSION = '0.9.107';

/** HyperFrames' size cap on a composition's `index.html` (16 MB). Assets are files, never inlined. */
export const MAX_INDEX_HTML_BYTES = 16 * 1024 * 1024;

/**
 * An exported project folder: project-relative path → file content (text
 * as a string, binary as bytes). Insertion order: `index.html`,
 * `document.json`, the runtime and its licences, then assets sorted by path.
 */
export type HyperFramesProject = Map<string, string | Uint8Array>;

/** Options of {@link exportFrameSourceProject}. */
export interface FrameSourceExportOptions {
	/** Bytes of the document's assets (renderer-pixi's `AssetLoader` fits). */
	assets: ExportAssetLoader;
	/** Frame rate written as `data-fps` (a render hint; `hyperframes render --fps` overrides it). Default `doc.fps`. One of 24, 25, 30, 50, 60. */
	fps?: number;
	/**
	 * The runtime bundle to write: a {@link HyperFramesRuntime} (e.g. from
	 * {@link loadRuntime}), or the bundle text. Default: the packaged bundle
	 * of the variant the document needs (`'3d'` with `model3d` nodes).
	 */
	runtime?: HyperFramesRuntime | string;
	/**
	 * Font policy. `'require'` (default): every family a text or procedural
	 * node draws with needs a face in `doc.fonts`, else `missing_fonts` (a
	 * system font would differ between the machine that previews and the one
	 * that renders). `'fallback'`: such families use the render machine's fonts.
	 */
	fonts?: 'require' | 'fallback';
	/** Aborts asset loading and runtime loading (`aborted`). */
	signal?: ExportSignal;
	/** Called with `{ loaded: 0, total }` once the needed files are known, then after each file is read. */
	onProgress?: (progress: HyperFramesAssetProgress) => void;
	/** Called for what the project cannot reproduce exactly (see {@link HyperFramesExportWarning}); the export still succeeds. */
	onWarning?: (warning: HyperFramesExportWarning) => void;
}

/**
 * Export a document as a HyperFrames project in mode 1 ("GPU fidelity",
 * plan section 2.9, D10/D11): the CanvasForge runtime draws every frame
 * into one canvas registered with `window.__hyperframes.registerFrameSource`,
 * and audio is mixed by HyperFrames from `<audio>` elements.
 *
 * Files:
 * - `index.html`: the composition root (see `buildIndexHtml`).
 * - `document.json`: the document with only the fonts and assets it uses,
 *   each asset `src` rewritten to `asset:assets/<sha256>.<ext>`.
 * - `assets/<sha256>.<ext>`: one file per distinct asset content.
 * - `runtime/canvasforge-runtime.js`: the runtime bundle (variant `'3d'`
 *   when the document has `model3d` nodes, else `'2d'`).
 * - `runtime/LICENSES.txt`: the licences of everything the bundle contains
 *   (omitted when `runtime` is given as bare text).
 *
 * The same document and assets always give the same files.
 * @throws HyperFramesExportError (rejects) `invalid`, `missing_fonts`, `missing_asset`, `no_runtime`, `too_large` or `aborted`.
 */
export async function exportFrameSourceProject(doc: CFDocument, options: FrameSourceExportOptions): Promise<HyperFramesProject> {
	const fps = options.fps ?? doc.fps;
	if (!(FPS_VALUES as readonly number[]).includes(fps)) {
		throw new HyperFramesExportError('invalid', `fps must be one of ${FPS_VALUES.join(', ')}, got ${String(fps)}`);
	}
	if (options.fonts !== undefined && options.fonts !== 'require' && options.fonts !== 'fallback') {
		throw new HyperFramesExportError('invalid', `fonts must be 'require' or 'fallback', got ${JSON.stringify(options.fonts)}`);
	}
	try {
		options.signal?.throwIfAborted();
		const prepared = await prepareDocument(doc, options.assets, {
			...(options.fonts ? { fonts: options.fonts } : {}),
			...(options.signal ? { signal: options.signal } : {}),
			...(options.onProgress ? { onProgress: options.onProgress } : {})
		});
		const variant: RuntimeVariant = documentHasModel3d(prepared.document) ? '3d' : '2d';
		const bundle: HyperFramesRuntime | string = options.runtime === undefined ? await loadRuntime(variant) : options.runtime;
		const runtime = typeof bundle === 'string' ? bundle : bundle.source;
		const licenses = typeof bundle === 'string' ? undefined : bundle.licenses;
		options.signal?.throwIfAborted();
		const durationMs = totalDurationMs(prepared.document);
		const audio = audioElements(prepared.document, prepared.pathOf);
		const html = buildIndexHtml({ doc: prepared.document, durationMs, fps, audio });
		const htmlBytes = utf8Length(html);
		if (htmlBytes > MAX_INDEX_HTML_BYTES) {
			throw new HyperFramesExportError('too_large', `index.html would be ${htmlBytes} bytes (HyperFrames caps it at ${MAX_INDEX_HTML_BYTES})`);
		}
		const project: HyperFramesProject = new Map();
		project.set(INDEX_PATH, html);
		project.set(DOCUMENT_PATH, `${JSON.stringify(prepared.document, null, 2)}\n`);
		project.set(RUNTIME_PATH, runtime);
		if (licenses !== undefined) project.set(RUNTIME_LICENSES_PATH, licenses);
		for (const [path, bytes] of prepared.files) project.set(path, bytes);
		const varispeed = audio.filter((spec) => spec.playbackRate !== 1).map((spec) => spec.eventId);
		if (varispeed.length > 0) {
			options.onWarning?.({
				code: 'pitch_preserved',
				message: `HyperFrames keeps the pitch of sped-up or slowed audio, while CanvasForge changes it with the speed: ${varispeed.join(', ')} will sound at the original pitch`,
				eventIds: varispeed
			});
		}
		return project;
	} catch (error) {
		if (options.signal?.aborted && !(error instanceof HyperFramesExportError && error.code !== 'aborted')) {
			throw new HyperFramesExportError('aborted', 'the HyperFrames export was aborted', { cause: options.signal.reason });
		}
		throw error;
	}
}

/** UTF-8 byte length of `text`. */
function utf8Length(text: string): number {
	let bytes = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 0x80) bytes += 1;
		else if (code < 0x800) bytes += 2;
		else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
			bytes += 4;
			i++;
		} else bytes += 3;
	}
	return bytes;
}

/** File kinds stored without compression (already compressed media). */
const TEXT_FILE = /\.(?:html|json|js|css|svg|txt|obj|gltf)$/u;

/**
 * The project as a deterministic zip (core `writeZip`): entries sorted by
 * path, the fixed 2026-01-01 timestamp, text files deflated (level 6) and
 * media stored. The same project always gives byte-identical zips.
 */
export function toZip(project: ReadonlyMap<string, string | Uint8Array>): Uint8Array {
	const entries: ZipEntry[] = [...project.keys()]
		.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
		.map((path) => ({ path, data: project.get(path)!, level: TEXT_FILE.test(path) ? 6 : 0 }));
	return writeZip(entries);
}
