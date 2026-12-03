import { decodeDataUrl, encodeBase64, proceduralFontFamily, type AssetRef, type CFDocument, type Node } from '@canvasforge/core';
import { fontFaceProblem, type SvgFontFace } from './to-svg.js';

/** Options of {@link documentFontFaces}. */
export interface DocumentFontFacesOptions {
	/** Only the fonts whose family a text node of this scene uses (base style or a run) or a procedural node's labels draw with. Default: every document font. */
	sceneId?: string;
	/** Bytes of a font asset whose `src` is not a `data:` URL (as `ToSvgOptions.loadAsset`). Without it such fonts are skipped. */
	loadAsset?: (asset: AssetRef) => Promise<Uint8Array | string>;
}

/** `@font-face` format and data-URL type of font bytes, from their signature; `undefined` for anything else. */
function fontFormat(bytes: Uint8Array): { format: NonNullable<SvgFontFace['format']>; mime: string } | undefined {
	const tag = String.fromCharCode(...bytes.subarray(0, 4));
	if (tag === 'wOF2') return { format: 'woff2', mime: 'font/woff2' };
	if (tag === 'wOFF') return { format: 'woff', mime: 'font/woff' };
	if (tag === 'OTTO') return { format: 'opentype', mime: 'font/otf' };
	if (tag === 'true' || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) return { format: 'truetype', mime: 'font/ttf' };
	return undefined;
}

function sceneFamilies(nodes: readonly Node[], out: Set<string>): Set<string> {
	for (const node of nodes) {
		if (node.type === 'text') {
			out.add(node.base.fontFamily);
			for (const run of node.runs) if (run.style.fontFamily !== undefined) out.add(run.style.fontFamily);
		} else if (node.type === 'procedural') {
			// A bar chart's labels (CF-307): the renderer loads this family too.
			const family = proceduralFontFamily(node);
			if (family !== undefined) out.add(family);
		} else if (node.type === 'group') sceneFamilies(node.children, out);
	}
	return out;
}

/**
 * The document's fonts (`doc.fonts`) as {@link SvgFontFace}s for
 * `ToSvgOptions.fontFaces`, so an exported SVG shows its text in the same
 * fonts wherever it is opened (an SVG viewed as an image cannot load fonts).
 * Font bytes come from `data:` sources or `loadAsset` (nothing is fetched);
 * fonts that cannot be loaded, are not WOFF, WOFF2, TrueType or OpenType, or
 * that `toSVG` would reject (a family name without any letter or digit) are
 * skipped. The output grows by the size of the fonts (base64).
 */
export async function documentFontFaces(doc: CFDocument, options: DocumentFontFacesOptions = {}): Promise<SvgFontFace[]> {
	let families: Set<string> | undefined;
	if (options.sceneId !== undefined) {
		const scene = doc.scenes.find((candidate) => candidate.id === options.sceneId);
		families = new Set();
		for (const layer of scene?.layers ?? []) sceneFamilies(layer.children, families);
	}
	const faces: SvgFontFace[] = [];
	for (const font of doc.fonts) {
		if (families && !families.has(font.family)) continue;
		const asset = doc.assets[font.assetId];
		if (!asset) continue;
		let bytes: Uint8Array | undefined;
		try {
			const source = asset.src.startsWith('data:') ? asset.src : options.loadAsset ? await options.loadAsset(asset) : undefined;
			if (typeof source === 'string') bytes = decodeDataUrl(source)?.bytes;
			else if (source instanceof Uint8Array) bytes = source;
		} catch {
			bytes = undefined;
		}
		const type = bytes ? fontFormat(bytes) : undefined;
		if (!bytes || !type) continue;
		const face: SvgFontFace = { family: font.family, weight: font.weight, style: font.style, src: `data:${type.mime};base64,${encodeBase64(bytes)}`, format: type.format };
		// A face toSVG would reject (a family with no letter or digit, such as "★") is left out, so
		// one odd document font never fails the whole export: its text falls back to sans-serif.
		if (fontFaceProblem(face) !== undefined) continue;
		faces.push(face);
	}
	return faces;
}
