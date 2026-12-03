import { decodeDataUrl, extensionForMime, parseDocument, proceduralFontFamily, sha256Hex, type AssetRef, type CFDocument, type Node } from '@canvasforge/core';
import { HyperFramesExportError, type ExportSignal, type HyperFramesAssetProgress } from './errors.js';

/**
 * Supplies the bytes of document assets: the shape of renderer-pixi's
 * `AssetLoader`, so an editor or renderer loader can be passed as it is.
 */
export interface ExportAssetLoader {
	/** Resolve with the complete bytes of `asset`, or reject when they cannot be read. */
	loadBytes(asset: AssetRef): Promise<Uint8Array>;
}

function* walkNodes(nodes: readonly Node[], onlyVisible = false): Generator<Node> {
	for (const node of nodes) {
		if (onlyVisible && !node.visible) continue;
		yield node;
		if (node.type === 'group') yield* walkNodes(node.children, onlyVisible);
	}
}

function* documentNodes(doc: CFDocument): Generator<Node> {
	for (const scene of doc.scenes) for (const layer of scene.layers) yield* walkNodes(layer.children);
}

function* drawnDocumentNodes(doc: CFDocument): Generator<Node> {
	for (const scene of doc.scenes) {
		for (const layer of scene.layers) {
			if (!layer.visible || layer.role === 'guide') continue;
			yield* walkNodes(layer.children, true);
		}
	}
}

/**
 * Font families the document draws with: every text node's base family and
 * run families, and the label family of procedural nodes that draw labels,
 * sorted. By default guide layers and hidden nodes/layers count too (the
 * renderer may draw them in previews); pass `onlyDrawn: true` to skip
 * hidden layers, guide layers, and hidden nodes.
 */
export function usedFontFamilies(doc: CFDocument, options?: { onlyDrawn?: boolean }): string[] {
	const families = new Set<string>();
	const nodes = options?.onlyDrawn ? drawnDocumentNodes(doc) : documentNodes(doc);
	for (const node of nodes) {
		if (node.type === 'text') {
			families.add(node.base.fontFamily);
			for (const run of node.runs) if (run.style.fontFamily !== undefined) families.add(run.style.fontFamily);
		} else if (node.type === 'procedural') {
			const family = proceduralFontFamily(node);
			if (family !== undefined) families.add(family);
		}
	}
	return [...families].sort();
}

/**
 * CSS generic font families. A document that names one asks for "the
 * browser's sans-serif" (the Studio offers `sans-serif` and `serif`), so no
 * font file can be required for it: it draws in the render machine's
 * generic font, as in the editor.
 */
export const GENERIC_FONT_FAMILIES: ReadonlySet<string> = new Set([
	'serif',
	'sans-serif',
	'monospace',
	'cursive',
	'fantasy',
	'system-ui',
	'ui-serif',
	'ui-sans-serif',
	'ui-monospace',
	'ui-rounded',
	'math',
	'emoji',
	'fangsong'
]);

/**
 * Asset ids the exported project needs, sorted: assets of image (literal ids
 * and the defaults of image variables), svg, video, audio and model3d nodes,
 * document audio track clips, image variable defaults and the font faces of
 * `fonts`. Ids missing from `doc.assets` are included (the caller reports them).
 * Pass `onlyDrawn: true` to skip hidden layers, guide layers, hidden nodes,
 * and image variable defaults not referenced by a drawn image node.
 */
export function referencedAssetIds(
	doc: CFDocument,
	fonts: readonly CFDocument['fonts'][number][],
	options?: { onlyDrawn?: boolean }
): string[] {
	const ids = new Set<string>();
	const onlyDrawn = options?.onlyDrawn === true;
	for (const font of fonts) ids.add(font.assetId);
	for (const node of onlyDrawn ? drawnDocumentNodes(doc) : documentNodes(doc)) {
		if (node.type === 'image') {
			if (typeof node.assetId === 'string') ids.add(node.assetId);
			else {
				const value = doc.variables[node.assetId.var]?.default;
				if (value) ids.add(value);
			}
		} else if (node.type === 'svg' || node.type === 'video' || node.type === 'audio') ids.add(node.assetId);
		else if (node.type === 'model3d' && node.source.kind === 'asset') ids.add(node.source.assetId);
	}
	for (const track of doc.audioTracks) for (const clip of track.clips) ids.add(clip.assetId);
	// An image variable's default is an asset id a template value may fall back to.
	if (!onlyDrawn) {
		for (const variable of Object.values(doc.variables)) {
			if (variable.type === 'image' && variable.default && doc.assets[variable.default]) ids.add(variable.default);
		}
	}
	return [...ids].sort();
}

/** Whether the document has a node of type `model3d` (the 3D runtime variant is needed). */
export function documentHasModel3d(doc: CFDocument): boolean {
	for (const node of documentNodes(doc)) if (node.type === 'model3d') return true;
	return false;
}

/** Ids of the document's `model3d` nodes, in document order. */
export function model3dNodeIds(doc: CFDocument): string[] {
	const ids: string[] = [];
	for (const node of documentNodes(doc)) if (node.type === 'model3d') ids.push(node.id);
	return ids;
}

/** The project-relative file of an asset: `assets/<sha256>.<ext>` (`extensionForMime`, `bin` when unknown). */
export function assetFileName(sha256: string, mime: string): string {
	return `assets/${sha256}.${extensionForMime(mime)}`;
}

/** Result of {@link prepareDocument}. */
export interface PreparedDocument {
	/** The rewritten document (asset `src` = `asset:assets/<sha256>.<ext>`, `sha256` and `bytes` set). */
	document: CFDocument;
	/** Asset files by project path, sorted by path. */
	files: Map<string, Uint8Array>;
	/** Project path of each kept asset id. */
	pathOf: ReadonlyMap<string, string>;
}

/**
 * Validate `doc`, keep the fonts and assets it uses and load their bytes.
 *
 * - `fonts: 'require'` (default): every family {@link usedFontFamilies}
 *   lists must have a face in `doc.fonts`, or the export fails with
 *   `missing_fonts` (a render on another machine would fall back to a
 *   different system font, plan section 7). CSS generic families
 *   ({@link GENERIC_FONT_FAMILIES}) are exempt: they mean the render
 *   machine's generic font. `'fallback'` lets every family fall back to
 *   the render machine's fonts.
 * - Font faces of families nothing draws and assets nothing uses are left
 *   out of the project and of `document.json`.
 * - Each asset is loaded once (sorted id order; `data:` sources are
 *   decoded, every other source comes from `assets.loadBytes`), hashed and written as
 *   `assets/<sha256>.<ext>` (same naming as a `.cfz` bundle, core
 *   `packBundle`); identical bytes share one file. `onProgress` gets
 *   `{ loaded: 0, total }` once the ids are known, then one call per file
 *   read or decoded, so `loaded` ends at `total`.
 */
export async function prepareDocument(
	doc: CFDocument,
	assets: ExportAssetLoader,
	options: {
		fonts?: 'require' | 'fallback';
		signal?: ExportSignal;
		onProgress?: (progress: HyperFramesAssetProgress) => void;
		/**
		 * Which referenced assets to load (default all). A skipped asset keeps
		 * its entry in the document unchanged and gets no file (mode 2 skips
		 * the assets of nodes it draws from rasters).
		 */
		load?: (assetId: string) => boolean;
		/**
		 * Skip hidden layers, guide layers, and hidden nodes when collecting
		 * used font families and referenced assets (default `false`).
		 */
		onlyDrawn?: boolean;
	} = {}
): Promise<PreparedDocument> {
	const parsed = parseDocument(doc);
	if (!parsed.ok) {
		const detail = parsed.issues
			.slice(0, 5)
			.map((issue) => `${issue.path || '(document)'}: ${issue.message}`)
			.join('; ');
		throw new HyperFramesExportError('invalid', `the document is not valid: ${detail}`);
	}
	const source = parsed.value;
	const onlyDrawn = options.onlyDrawn === true;
	const familyKey = (family: string): string => family.trim().toLowerCase();
	const families = usedFontFamilies(source, { onlyDrawn });
	const manifestFamilies = new Set(source.fonts.map((font) => familyKey(font.family)));
	const missing = families.filter((family) => !manifestFamilies.has(familyKey(family)) && !GENERIC_FONT_FAMILIES.has(familyKey(family)));
	if (missing.length > 0 && (options.fonts ?? 'require') === 'require') {
		throw new HyperFramesExportError(
			'missing_fonts',
			`the document draws with font families that have no face in doc.fonts: ${missing.join(', ')} (add the font files, or export with fonts: 'fallback')`,
			{ families: missing }
		);
	}
	const used = new Set(families.map(familyKey));
	const fonts = source.fonts.filter((font) => used.has(familyKey(font.family)));
	const referenced = referencedAssetIds(source, fonts, { onlyDrawn });
	const unknown = referenced.filter((id) => source.assets[id] === undefined);
	if (unknown.length > 0) {
		throw new HyperFramesExportError('missing_asset', `the document uses assets that are not in doc.assets: ${unknown.join(', ')}`, { assetIds: unknown });
	}

	const load = options.load;
	const ids = load ? referenced.filter((id) => load(id)) : referenced;
	let loadedCount = 0;
	options.onProgress?.({ loaded: 0, total: ids.length });
	const files = new Map<string, Uint8Array>();
	const pathOf = new Map<string, string>();
	const rewritten: Record<string, AssetRef> = {};
	const loadIds = new Set(ids);
	for (const id of referenced) if (!loadIds.has(id)) rewritten[id] = { ...(source.assets[id] as AssetRef) };
	if (onlyDrawn) {
		// Hidden nodes/layers remain in `source.scenes` (e.g. hidden mask targets), so keep their
		// AssetRefs unchanged so re-parsing succeeds without loading or bundling their bytes.
		for (const id of referencedAssetIds(source, [])) {
			if (!(id in rewritten) && !loadIds.has(id) && source.assets[id] !== undefined) {
				rewritten[id] = { ...source.assets[id] };
			}
		}
	}
	const failed: string[] = [];
	let firstError: unknown;
	for (const id of ids) {
		options.signal?.throwIfAborted();
		const asset = source.assets[id] as AssetRef;
		let bytes: Uint8Array;
		try {
			// `data:` sources (inline SVG, small images) are decoded here; anything else comes from the loader.
			const inline = asset.src.startsWith('data:') ? decodeDataUrl(asset.src) : null;
			const loaded = inline ? inline.bytes : await assets.loadBytes({ ...asset });
			if (!(loaded instanceof Uint8Array)) throw new TypeError('loadBytes did not return a Uint8Array');
			// Snapshot: the hash and the file must describe the same bytes even if the loader reuses its buffer.
			bytes = loaded.slice();
			loadedCount++;
			options.onProgress?.({ loaded: loadedCount, total: ids.length });
		} catch (error) {
			options.signal?.throwIfAborted();
			failed.push(id);
			firstError ??= error;
			continue;
		}
		const hash = await sha256Hex(bytes);
		const path = assetFileName(hash, asset.mime);
		if (!files.has(path)) files.set(path, bytes);
		pathOf.set(id, path);
		rewritten[id] = { ...asset, src: `asset:${path}`, sha256: hash, bytes: bytes.length };
	}
	if (failed.length > 0) {
		const reason = firstError instanceof Error ? firstError.message : String(firstError);
		throw new HyperFramesExportError('missing_asset', `could not load the bytes of ${failed.join(', ')}: ${reason}`, { assetIds: failed, cause: firstError });
	}
	// Re-parse so the key order is the schema's field order whatever the input's was.
	const reparsed = parseDocument({ ...source, fonts, assets: rewritten });
	if (!reparsed.ok) throw new HyperFramesExportError('invalid', `the rewritten document is not valid: ${reparsed.issues[0]?.message ?? ''}`);
	const sorted = new Map([...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
	return { document: reparsed.value, files: sorted, pathOf };
}
