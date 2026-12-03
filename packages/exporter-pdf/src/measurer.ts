import { createFixedMeasurer, decodeDataUrl, type AssetRef, type CFDocument, type TextMeasurer, type TextMetrics, type TextStyle } from '@canvasforge/core';
import { createOpenTypeMeasurer, matchFontWeight, type FontFileInput, type OpenTypeMeasurer } from '@canvasforge/exporter-svg';

/**
 * A measurer that draws glyph outlines (what `toSVG({ textAsPaths: true })`
 * needs) and says which families it can outline. `toPDF` draws text in
 * other families from rasters (or rejects with `missing_fonts`).
 */
export interface PdfOutlineMeasurer extends TextMeasurer {
	outline(text: string, style: TextStyle, x: number, baseline: number): string;
	outlineParts(text: string, style: TextStyle, x: number, baseline: number): { d: string; embolden: number }[];
	hasGlyph(char: string, style: TextStyle): boolean;
	/**
	 * Whether text in `family` (matched case-insensitively) at `weight`
	 * (default 400) and `italic` (default false) can be outlined: the face
	 * the document's fonts give for that weight and style (CSS weight
	 * matching over every font of the family, then the style, as
	 * exporter-svg `createOpenTypeMeasurer`) was loaded. A family whose
	 * WOFF 1.0 regular loaded but whose bold is WOFF2 outlines regular text
	 * only: bold text is not drawn with a synthetic bold of the regular.
	 */
	canOutline(family: string, weight?: number, italic?: boolean): boolean;
}

/** A document font that {@link documentOutlineMeasurer} could not use. */
export interface SkippedFont {
	family: string;
	weight: number;
	style: 'normal' | 'italic';
	assetId: string;
	/** `missing_asset` (not in `doc.assets`), `load_failed`, `woff2` (opentype.js reads TrueType, OpenType and WOFF 1.0 only) or `unreadable`. */
	reason: 'missing_asset' | 'load_failed' | 'woff2' | 'unreadable';
}

/** Options of {@link documentOutlineMeasurer}. */
export interface DocumentOutlineMeasurerOptions {
	/** Bytes of a font asset whose `src` is not a `data:` URL. Without it such fonts are skipped (`load_failed`). */
	loadAsset?: (asset: AssetRef) => Promise<Uint8Array | string>;
	/**
	 * The measurer the preview lays text out with (in a browser, the stage's
	 * canvas measurer): line breaks and run positions then match the preview
	 * exactly (D7), and only the glyph shapes come from the font files.
	 * Default: the font files measure too (as on a server).
	 */
	layout?: TextMeasurer;
}

/** Result of {@link documentOutlineMeasurer}. */
export interface DocumentOutlineMeasurer {
	measurer: PdfOutlineMeasurer;
	/** Families with at least one usable font file, as spelled in `doc.fonts` (see `canOutline` for weights and styles). */
	families: string[];
	/** Fonts that could not be used. */
	skipped: SkippedFont[];
}

const familyKey = (family: string): string => family.trim().toLowerCase();

/**
 * A {@link PdfOutlineMeasurer} from the document's own font files
 * (`doc.fonts`, read through `data:` sources or `loadAsset`; nothing is
 * fetched). WOFF2 files cannot be outlined (opentype.js has no Brotli
 * decoder): ship TrueType, OpenType or WOFF 1.0 fonts for PDF export.
 */
export async function documentOutlineMeasurer(doc: CFDocument, options: DocumentOutlineMeasurerOptions = {}): Promise<DocumentOutlineMeasurer> {
	const skippedByIndex = new Map<number, SkippedFont>();
	const candidatesByFamily = new Map<string, { index: number; input: FontFileInput }[]>();
	for (const [index, font] of doc.fonts.entries()) {
		const skip = (reason: SkippedFont['reason']): void => {
			skippedByIndex.set(index, { family: font.family, weight: font.weight, style: font.style, assetId: font.assetId, reason });
		};
		const asset = doc.assets[font.assetId];
		if (!asset) {
			skip('missing_asset');
			continue;
		}
		let bytes: Uint8Array | undefined;
		try {
			const source = asset.src.startsWith('data:') ? asset.src : options.loadAsset ? await options.loadAsset(asset) : undefined;
			if (typeof source === 'string') bytes = decodeDataUrl(source)?.bytes;
			else if (source instanceof Uint8Array) bytes = source;
		} catch {
			bytes = undefined;
		}
		if (!bytes) {
			skip('load_failed');
			continue;
		}
		if (String.fromCharCode(...bytes.subarray(0, 4)) === 'wOF2') {
			skip('woff2');
			continue;
		}
		const key = familyKey(font.family);
		const list = candidatesByFamily.get(key) ?? [];
		list.push({ index, input: { family: font.family, weight: font.weight, style: font.style, bytes } });
		candidatesByFamily.set(key, list);
	}
	const validByIndex = new Map<number, FontFileInput>();
	const byFamily = new Map<string, OpenTypeMeasurer>();
	for (const [key, group] of candidatesByFamily) {
		try {
			byFamily.set(
				key,
				createOpenTypeMeasurer(group.map((entry) => entry.input))
			);
			for (const entry of group) validByIndex.set(entry.index, entry.input);
		} catch {
			// At least one file in this family failed: isolate broken files individually.
			const valid: FontFileInput[] = [];
			for (const entry of group) {
				try {
					createOpenTypeMeasurer([entry.input]);
					valid.push(entry.input);
					validByIndex.set(entry.index, entry.input);
				} catch {
					const font = doc.fonts[entry.index] as CFDocument['fonts'][number];
					skippedByIndex.set(entry.index, { family: font.family, weight: font.weight, style: font.style, assetId: font.assetId, reason: 'unreadable' });
				}
			}
			if (valid.length > 0) byFamily.set(key, createOpenTypeMeasurer(valid));
		}
	}
	const files: FontFileInput[] = [];
	const skipped: SkippedFont[] = [];
	for (let i = 0; i < doc.fonts.length; i++) {
		const valid = validByIndex.get(i);
		if (valid) files.push(valid);
		const skip = skippedByIndex.get(i);
		if (skip) skipped.push(skip);
	}
	const families = [...new Map(files.map((file) => [familyKey(file.family), file.family.trim()])).values()];
	// Every face of the document per family (loaded or skipped), and the loaded ones: a request is outlined
	// only when the face the stage would draw it with is a loaded one.
	const faceKey = (weight: number, style: string): string => `${weight}\u0000${style}`;
	const declared = new Map<string, { weight: number; style: string }[]>();
	for (const font of doc.fonts) {
		const list = declared.get(familyKey(font.family)) ?? [];
		if (!list.some((face) => face.weight === font.weight && face.style === font.style)) list.push({ weight: font.weight, style: font.style });
		declared.set(familyKey(font.family), list);
	}
	const loaded = new Set(files.map((file) => `${familyKey(file.family)}\u0000${faceKey(file.weight, file.style)}`));
	const fixed = createFixedMeasurer();
	const canOutline = (family: string, weight = 400, italic = false): boolean => {
		const key = familyKey(family);
		const faces = declared.get(key);
		if (!faces) return false;
		const desired = Number.isFinite(weight) ? Math.min(1000, Math.max(1, weight)) : 400;
		const chosen = matchFontWeight(desired, [...new Set(faces.map((face) => face.weight))]);
		const sameWeight = faces.filter((face) => face.weight === chosen);
		const face = sameWeight.find((candidate) => candidate.style === (italic ? 'italic' : 'normal')) ?? sameWeight[0];
		return face !== undefined && loaded.has(`${key}\u0000${faceKey(face.weight, face.style)}`);
	};
	const outlined = (style: TextStyle): boolean => canOutline(style.fontFamily, style.fontWeight, style.italic);
	const familyOf = (style: TextStyle): OpenTypeMeasurer => byFamily.get(familyKey(style.fontFamily)) as OpenTypeMeasurer;
	const measurer: PdfOutlineMeasurer = {
		measure(text: string, style: TextStyle): TextMetrics {
			if (options.layout) return options.layout.measure(text, style);
			return outlined(style) ? familyOf(style).measure(text, style) : fixed.measure(text, style);
		},
		outline: (text, style, x, baseline) => (outlined(style) ? familyOf(style).outline(text, style, x, baseline) : ''),
		outlineParts: (text, style, x, baseline) => (outlined(style) ? familyOf(style).outlineParts(text, style, x, baseline) : []),
		hasGlyph: (char, style) => !outlined(style) || familyOf(style).hasGlyph(char, style),
		canOutline
	};
	return { measurer, families, skipped };
}
