/**
 * Content checks of bundle assets (CF-405): the bytes of every asset must be
 * what its `mime` says (magic bytes), images must declare a sane pixel size
 * in their header (checked before anything decodes them; rasters embedded in
 * SVG files and glTF models too), SVG files must pass the core sanitiser,
 * fonts must fit a size limit, and glTF models must not refer to files
 * outside themselves (D14: nothing outside the bundle is ever
 * fetched).
 *
 * Everything here is pure and DOM-free; it only reads headers, so its cost is
 * bounded by the file sizes the zip layer already limited.
 */
import { getAttribute, parseXml, SvgSanitizeError, walkElements } from '../svg/xml.js';
import { decodeDataUrl } from '../svg/import.js';
import { sanitizeSvgDetailed } from '../svg/sanitize.js';
import type { ValidationIssue } from '../schema.js';
import type { AssetRef } from '../types.js';

interface FatalDecoder {
	decode(bytes: Uint8Array): string;
}
/** core's lib has no DOM types; the platform's TextDecoder (browsers, Node, Bun, Workers). */
const codecs = globalThis as unknown as { TextDecoder: new (label: string, options: { fatal: boolean; ignoreBOM?: boolean }) => FatalDecoder };

/** Text of strictly valid UTF-8 `bytes` (a leading BOM is dropped), or `null` for invalid UTF-8. */
export function decodeUtf8Strict(bytes: Uint8Array): string | null {
	try {
		return new codecs.TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
}

const ascii = (bytes: Uint8Array, offset: number, text: string): boolean => {
	if (offset + text.length > bytes.length) return false;
	for (let index = 0; index < text.length; index++) if (bytes[offset + index] !== text.charCodeAt(index)) return false;
	return true;
};
const be16 = (b: Uint8Array, o: number): number => (b[o]! << 8) | b[o + 1]!;
const be32 = (b: Uint8Array, o: number): number => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const le16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
const le24 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);
const le32 = (b: Uint8Array, o: number): number => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

/** The container format of `bytes` judged by its magic bytes alone. */
export type SniffedFormat =
	| 'png'
	| 'jpeg'
	| 'gif'
	| 'webp'
	| 'mp4'
	| 'ebml'
	| 'mp3'
	| 'wav'
	| 'ogg'
	| 'glb'
	| 'sfnt'
	| 'woff'
	| 'woff2'
	| 'zip'
	| 'pdf';

/**
 * The binary format of `bytes` by magic number, or `null` when no binary
 * format matches (text formats such as SVG, glTF JSON and OBJ are checked by
 * their parsers instead). `mp4` covers every ISO-BMFF file with an `ftyp`
 * box (MP4, M4A); `ebml` covers WebM and Matroska.
 */
export function sniffFormat(bytes: Uint8Array): SniffedFormat | null {
	const b = bytes;
	if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 'PNG\r\n\u001a\n')) return 'png';
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
	if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return 'gif';
	if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'webp';
	if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE')) return 'wav';
	if (ascii(b, 4, 'ftyp')) return 'mp4';
	if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'ebml';
	if (ascii(b, 0, 'OggS')) return 'ogg';
	if (ascii(b, 0, 'ID3') || (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'mp3';
	if (ascii(b, 0, 'glTF')) return 'glb';
	if (ascii(b, 0, 'wOFF')) return 'woff';
	if (ascii(b, 0, 'wOF2')) return 'woff2';
	if ((b.length >= 4 && b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || ascii(b, 0, 'OTTO') || ascii(b, 0, 'true')) return 'sfnt';
	if (ascii(b, 0, 'PK\u0003\u0004')) return 'zip';
	if (ascii(b, 0, '%PDF-')) return 'pdf';
	return null;
}

/**
 * Pixel size read from an image header (PNG `IHDR`, the first JPEG frame
 * header, the GIF logical screen, WebP `VP8 ` / `VP8L` / `VP8X`), without
 * decoding anything. `null` when the header is missing or truncated.
 */
export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
	const format = sniffFormat(bytes);
	const b = bytes;
	switch (format) {
		case 'png':
			if (b.length < 24 || !ascii(b, 12, 'IHDR')) return null;
			return { width: be32(b, 16), height: be32(b, 20) };
		case 'gif':
			if (b.length < 10) return null;
			return { width: le16(b, 6), height: le16(b, 8) };
		case 'webp': {
			if (ascii(b, 12, 'VP8X')) return b.length < 30 ? null : { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
			if (ascii(b, 12, 'VP8L')) {
				if (b.length < 25 || b[20] !== 0x2f) return null;
				const bits = le32(b, 21);
				return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
			}
			if (ascii(b, 12, 'VP8 ')) {
				if (b.length < 30 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
				return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
			}
			return null;
		}
		case 'jpeg': {
			let offset = 2;
			while (offset + 4 <= b.length) {
				if (b[offset] !== 0xff) return null;
				const marker = b[offset + 1]!;
				if (marker === 0xff) {
					offset += 1; // fill byte
					continue;
				}
				if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
					offset += 2; // markers without a length
					continue;
				}
				if (marker === 0xd9 || marker === 0xda) return null; // end of image or scan data before any frame header
				const length = be16(b, offset + 2);
				if (length < 2) return null;
				const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
				if (isFrame) {
					if (offset + 9 > b.length) return null;
					return { width: be16(b, offset + 7), height: be16(b, offset + 5) };
				}
				offset += 2 + length;
			}
			return null;
		}
		default:
			return null;
	}
}

/** The JSON of a glTF model (`.glb` JSON chunk or `.gltf` file) and the GLB binary chunk, if any. */
function readGltf(model: Uint8Array): { json: Record<string, unknown>; bin?: Uint8Array } {
	let text: string | null;
	let bin: Uint8Array | undefined;
	if (ascii(model, 0, 'glTF')) {
		if (model.length < 20) throw new RangeError('GLB header is truncated');
		const chunkLength = le32(model, 12);
		if (!ascii(model, 16, 'JSON') || 20 + chunkLength > model.length) throw new RangeError('GLB has no complete JSON chunk');
		text = decodeUtf8Strict(model.subarray(20, 20 + chunkLength));
		const next = 20 + chunkLength;
		if (next + 8 <= model.length && ascii(model, next + 4, 'BIN\u0000')) {
			const binLength = le32(model, next);
			if (next + 8 + binLength > model.length) throw new RangeError('GLB binary chunk is truncated');
			bin = model.subarray(next + 8, next + 8 + binLength);
		}
	} else {
		text = decodeUtf8Strict(model);
	}
	if (text === null) throw new SyntaxError('glTF JSON is not valid UTF-8');
	const json: unknown = JSON.parse(text);
	if (json === null || typeof json !== 'object' || Array.isArray(json)) throw new SyntaxError('glTF JSON is not an object');
	return { json: json as Record<string, unknown>, ...(bin ? { bin } : {}) };
}

/** The objects of the glTF array `key` (`[]` when absent). Throws a `SyntaxError` when it is not an array. */
function gltfList(json: Record<string, unknown>, key: string): unknown[] {
	const list = json[key];
	if (list === undefined) return [];
	if (!Array.isArray(list)) throw new SyntaxError(`glTF ${key} is not an array`);
	return list;
}

const uriOf = (item: unknown): unknown => (item !== null && typeof item === 'object' ? (item as { uri?: unknown }).uri : undefined);

/**
 * The `uri` values of a glTF model (`buffers[]`, `images[]`) that point
 * outside the file: anything but a `data:` URI. `model` is the bytes of a
 * `.glb` (its JSON chunk is read) or of a `.gltf` JSON file. Throws a
 * `SyntaxError` / `RangeError` when the file is not a readable glTF.
 */
export function gltfExternalUris(model: Uint8Array): string[] {
	const { json } = readGltf(model);
	const external: string[] = [];
	for (const key of ['buffers', 'images'] as const) {
		gltfList(json, key).forEach((item: unknown, index) => {
			const uri = uriOf(item);
			if (uri === undefined) return;
			if (typeof uri !== 'string' || !/^data:/iu.test(uri)) external.push(`${key}[${index}]: ${String(uri).slice(0, 120)}`);
		});
	}
	return external;
}

/** Bytes of a `data:` URI (base64 or percent-encoded, as loaders read it); a `SyntaxError` when it cannot be decoded. */
function dataUriBytes(uri: string, what: string): Uint8Array {
	const decoded = decodeDataUrl(uri);
	if (decoded === null) throw new SyntaxError(`${what} is a data: URI that cannot be decoded`);
	return decoded.bytes;
}

/**
 * The bytes of every image embedded in a glTF model, so their pixel size can
 * be checked before anything decodes them: `images[].uri` `data:` URIs, and
 * `images[].bufferView` slices of the GLB binary chunk or of a `data:`
 * buffer. Images at external URIs are left out ({@link gltfExternalUris}
 * reports them). Throws a `SyntaxError` / `RangeError` for a reference that
 * does not resolve.
 */
export function gltfEmbeddedImages(model: Uint8Array): { where: string; bytes: Uint8Array }[] {
	const { json, bin } = readGltf(model);
	const buffers = gltfList(json, 'buffers');
	const views = gltfList(json, 'bufferViews');
	const decoded = new Map<number, Uint8Array>();
	const whole = (index: number): Uint8Array => {
		const cached = decoded.get(index);
		if (cached) return cached;
		if (!Number.isInteger(index) || index < 0 || index >= buffers.length) throw new RangeError(`glTF buffer ${index} does not exist`);
		const uri = uriOf(buffers[index]);
		let bytes: Uint8Array;
		if (uri === undefined) {
			if (index !== 0 || bin === undefined) throw new RangeError(`glTF buffer ${index} has no data`);
			bytes = bin;
		} else if (typeof uri === 'string' && /^data:/iu.test(uri)) {
			bytes = dataUriBytes(uri, `buffers[${index}]`);
		} else {
			throw new RangeError(`glTF buffer ${index} is outside the file`);
		}
		decoded.set(index, bytes);
		return bytes;
	};
	const images: { where: string; bytes: Uint8Array }[] = [];
	gltfList(json, 'images').forEach((item: unknown, index) => {
		const where = `images[${index}]`;
		const uri = uriOf(item);
		if (typeof uri === 'string') {
			if (/^data:/iu.test(uri)) images.push({ where, bytes: dataUriBytes(uri, where) });
			return;
		}
		const viewIndex = item !== null && typeof item === 'object' ? (item as { bufferView?: unknown }).bufferView : undefined;
		if (viewIndex === undefined) return;
		const view = typeof viewIndex === 'number' && Number.isInteger(viewIndex) ? views[viewIndex] : undefined;
		if (view === null || typeof view !== 'object') throw new RangeError(`${where} names a bufferView that does not exist`);
		const { buffer, byteOffset = 0, byteLength } = view as { buffer?: unknown; byteOffset?: unknown; byteLength?: unknown };
		if (typeof buffer !== 'number' || typeof byteOffset !== 'number' || typeof byteLength !== 'number' || !Number.isInteger(byteOffset) || !Number.isInteger(byteLength) || byteOffset < 0 || byteLength < 0) {
			throw new RangeError(`${where} has a malformed bufferView`);
		}
		const data = whole(buffer);
		if (byteOffset + byteLength > data.length) throw new RangeError(`${where} lies outside its buffer`);
		images.push({ where, bytes: data.subarray(byteOffset, byteOffset + byteLength) });
	});
	return images;
}

/** Pixel size of a KTX2 texture header (glTF `KHR_texture_basisu`), or `null`. */
function ktx2Dimensions(b: Uint8Array): { width: number; height: number } | null {
	if (b.length < 28 || b[0] !== 0xab || !ascii(b, 1, 'KTX 20') || b[7] !== 0xbb) return null;
	return { width: le32(b, 20), height: Math.max(1, le32(b, 24)) };
}

/** How each supported MIME type is recognised: the sniffed binary format, or a text parser. */
const MIME_RULES: ReadonlyMap<string, { kinds: readonly AssetRef['kind'][]; format: SniffedFormat | 'svg' | 'gltf' | 'obj' }> = new Map([
	['image/png', { kinds: ['image'], format: 'png' }],
	['image/jpeg', { kinds: ['image'], format: 'jpeg' }],
	['image/gif', { kinds: ['image'], format: 'gif' }],
	['image/webp', { kinds: ['image'], format: 'webp' }],
	['image/svg+xml', { kinds: ['svg', 'image'], format: 'svg' }],
	['video/mp4', { kinds: ['video'], format: 'mp4' }],
	['video/webm', { kinds: ['video'], format: 'ebml' }],
	['audio/mpeg', { kinds: ['audio'], format: 'mp3' }],
	['audio/mp4', { kinds: ['audio'], format: 'mp4' }],
	['audio/wav', { kinds: ['audio'], format: 'wav' }],
	['audio/x-wav', { kinds: ['audio'], format: 'wav' }],
	['audio/wave', { kinds: ['audio'], format: 'wav' }],
	['audio/ogg', { kinds: ['audio'], format: 'ogg' }],
	['audio/webm', { kinds: ['audio'], format: 'ebml' }],
	['model/gltf-binary', { kinds: ['model3d'], format: 'glb' }],
	['model/gltf+json', { kinds: ['model3d'], format: 'gltf' }],
	['model/obj', { kinds: ['model3d'], format: 'obj' }],
	['font/ttf', { kinds: ['font'], format: 'sfnt' }],
	['font/otf', { kinds: ['font'], format: 'sfnt' }],
	['font/woff', { kinds: ['font'], format: 'woff' }],
	['font/woff2', { kinds: ['font'], format: 'woff2' }]
]);

/** The MIME types a bundle may carry, per asset kind (lowercase essences). */
export const BUNDLE_MIME_TYPES: ReadonlyMap<string, readonly AssetRef['kind'][]> = new Map([...MIME_RULES].map(([mime, rule]) => [mime, rule.kinds]));

const mimeEssence = (mime: string): string => (mime.split(';', 1)[0] ?? '').trim().toLowerCase();

/** Limits of {@link assetContentIssues}. */
export interface AssetContentLimits {
	/** Longest side of an image asset, px, read from its header. */
	maxAssetSide: number;
	/** Most pixels (width x height) of an image asset, read from its header. */
	maxAssetPixels: number;
	/** Largest font file, bytes. */
	maxFontBytes: number;
}

/** One finding of {@link assetContentIssues}. */
export interface AssetContentIssue extends ValidationIssue {
	/** The `BundleError` code this finding maps to. */
	code: 'invalid_asset' | 'too_large' | 'not_self_contained';
	/** For `too_large`: the limit that was passed. */
	limit?: keyof AssetContentLimits;
}

/**
 * Check the bytes of one asset against its `kind` and `mime`:
 *
 * - the MIME type must be one CanvasForge renders for that kind
 *   ({@link BUNDLE_MIME_TYPES}) and the magic bytes must match it
 *   (`invalid_asset`);
 * - images: a readable header within `maxAssetSide` / `maxAssetPixels`
 *   (`too_large`), so a decompression bomb is refused before decoding;
 * - SVG: valid UTF-8 that core `sanitizeSvg` accepts (`invalid_asset`;
 *   too big or too complex SVGs included), and every raster it embeds
 *   within the image limits (`too_large`). Note: this verifies
 *   sanitisability while leaving the bundle's bytes untouched for SHA-256
 *   fidelity; callers serving or rendering SVGs directly must run
 *   `sanitizeSvg` / `sanitizeSvgDetailed` first;
 * - fonts: at most `maxFontBytes` (`too_large`);
 * - glTF: only `data:` URIs or the GLB chunk (`not_self_contained`);
 *   embedded textures (PNG, JPEG, GIF, WebP, KTX2) within the image
 *   limits (`too_large`; unreadable headers `invalid_asset`);
 * - OBJ: valid UTF-8 text without NUL bytes (`invalid_asset`).
 *
 * Issue paths are `assets.<id>.mime` / `assets.<id>.src`.
 */
/** The issue of a raster whose header is unreadable or above the limits (`what` names it in the message), or `null`. */
function rasterIssue(size: { width: number; height: number } | null, what: string, path: string, limits: AssetContentLimits): AssetContentIssue | null {
	if (size === null || size.width === 0 || size.height === 0) return { code: 'invalid_asset', path, message: `${what} has no readable image header` };
	if (Math.max(size.width, size.height) > limits.maxAssetSide) {
		return { code: 'too_large', limit: 'maxAssetSide', path, message: `${what} is ${size.width} x ${size.height} px (max side ${limits.maxAssetSide})` };
	}
	if (size.width * size.height > limits.maxAssetPixels) {
		return { code: 'too_large', limit: 'maxAssetPixels', path, message: `${what} is ${size.width} x ${size.height} px (max ${limits.maxAssetPixels} pixels)` };
	}
	return null;
}

export function assetContentIssues(asset: AssetRef, bytes: Uint8Array, limits: AssetContentLimits): AssetContentIssue[] {
	const mime = mimeEssence(asset.mime);
	const rule = MIME_RULES.get(mime);
	const at = (field: 'mime' | 'src'): string => `assets.${asset.id}.${field}`;
	if (rule === undefined || !rule.kinds.includes(asset.kind)) {
		return [{ code: 'invalid_asset', path: at('mime'), message: `${JSON.stringify(asset.mime)} is not a supported type for a ${asset.kind} asset` }];
	}
	const mismatch = (detail: string): AssetContentIssue[] => [{ code: 'invalid_asset', path: at('src'), message: `the file is not ${mime}: ${detail}` }];
	switch (rule.format) {
		case 'svg': {
			const text = decodeUtf8Strict(bytes);
			if (text === null) return mismatch('not valid UTF-8');
			let xml: string;
			try {
				xml = sanitizeSvgDetailed(text).xml;
			} catch (error) {
				if (error instanceof SvgSanitizeError) return mismatch(`${error.code}: ${error.message}`);
				throw error;
			}
			// Rasters the sanitiser keeps (`<image href="data:image/...;base64,...">`) are decoded by the browser
			// too: their headers get the same pixel limits as image assets. Parse the sanitised AST so
			// multiline base64 payloads are handled and literal `<text>` never triggers false positives.
			const root = parseXml(xml);
			let index = 0;
			for (const element of walkElements(root)) {
				if (element.name !== 'image') continue;
				const href = getAttribute(element, 'href');
				if (href === undefined || !href.startsWith('data:')) continue;
				const raster = decodeDataUrl(href);
				const issue = rasterIssue(raster === null ? null : imageDimensions(raster.bytes), `embedded image ${index} of the SVG`, at('src'), limits);
				if (issue) return [issue];
				index += 1;
			}
			return [];
		}
		case 'gltf':
		case 'glb': {
			if (rule.format === 'glb' && sniffFormat(bytes) !== 'glb') return mismatch('no GLB header');
			let external: string[];
			let images: { where: string; bytes: Uint8Array }[];
			try {
				external = gltfExternalUris(bytes);
				images = external.length > 0 ? [] : gltfEmbeddedImages(bytes);
			} catch (error) {
				return mismatch(error instanceof Error ? error.message : String(error));
			}
			if (external.length > 0) return external.map((uri) => ({ code: 'not_self_contained' as const, path: at('src'), message: `the glTF refers to a file outside the bundle (${uri})` }));
			// Textures are decoded at full size before the 3D renderer can scale them down: check their headers first.
			for (const { where, bytes: image } of images) {
				const issue = rasterIssue(imageDimensions(image) ?? ktx2Dimensions(image), `the glTF texture ${where}`, at('src'), limits);
				if (issue) return [issue];
			}
			return [];
		}
		case 'obj': {
			const text = decodeUtf8Strict(bytes);
			if (text === null || text.includes('\u0000')) return mismatch('not a text file');
			return [];
		}
		default: {
			const sniffed = sniffFormat(bytes);
			if (sniffed !== rule.format) return mismatch(sniffed === null ? 'unrecognised content' : `the content is ${sniffed}`);
			if (asset.kind === 'font' && bytes.length > limits.maxFontBytes) {
				return [{ code: 'too_large', limit: 'maxFontBytes', path: at('src'), message: `the font is ${bytes.length} bytes (max ${limits.maxFontBytes})` }];
			}
			if (asset.kind === 'image') {
				const size = imageDimensions(bytes);
				if (size === null || size.width === 0 || size.height === 0) return mismatch('no readable image header');
				const issue = rasterIssue(size, 'the image', at('src'), limits);
				if (issue) return [issue];
			}
			return [];
		}
	}
}
