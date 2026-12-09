/**
 * `importSvg` (CF-206, plan §2.7 `importSVG`): turn SVG markup into an asset
 * and a node ready for `addImportedSvg`. Lives in core (re-exported by
 * `@canvasforge/exporter-svg` as `importSVG`) because the editor needs it and
 * may not depend on the exporters (plan §2.1).
 */
import { sha256Hex } from '../bundle/bundle.js';
import { createId } from '../store/ids.js';
import { MAX_CANVAS_SIDE } from '../schema.js';
import type { AssetRef, SvgNode } from '../types.js';
import { explainSvgClassification } from './classify.js';
import { sanitizeSvgDetailed } from './sanitize.js';
import { intrinsicSizeOf } from './viewport.js';
import { parseXml, SvgSanitizeError, SVG_LIMITS, type SvgLimits } from './xml.js';

/** MIME type of SVG assets. */
export const SVG_MIME = 'image/svg+xml';

/** A non-fatal note from {@link importSvg}. */
export interface SvgImportWarning {
	/**
	 * - `sanitized`: unsafe or unsupported content was removed (see `message` for counts);
	 * - `default_size`: the SVG has no usable size; it got 300 x 150;
	 * - `relative_size`: a percentage (or unknown unit) `width`/`height` was ignored;
	 * - `vector_unsupported`: `mode: 'vector'` was asked but the SVG needs texture mode (see `message` for why);
	 * - `downscaled`: the node was scaled down to fit `maxWidth` x `maxHeight`.
	 */
	code: 'sanitized' | 'default_size' | 'relative_size' | 'vector_unsupported' | 'downscaled';
	message: string;
}

/** Options of {@link importSvg}. */
export interface SvgImportOptions {
	/** Largest node width in px; a larger SVG is scaled down (aspect kept). Never scaled up. */
	maxWidth?: number;
	/** Largest node height in px; see `maxWidth`. */
	maxHeight?: number;
	/** Where the node's centre goes (scene px). Default: the node's top-left corner at (0, 0). */
	center?: { x: number; y: number };
	/**
	 * Wanted mode. `'auto'` (default) takes the classification. `'texture'` is
	 * always honoured; `'vector'` falls back to `'texture'` with a
	 * `vector_unsupported` warning when the SVG classifies as texture
	 * (Pixi's parser cannot draw it).
	 */
	mode?: 'auto' | 'vector' | 'texture';
	/** Node id. Default a fresh `createId('n')`. */
	nodeId?: string;
	/** Asset id. Default `svg-` + the first 16 hex digits of the sanitised markup's SHA-256 (same content, same id). */
	assetId?: string;
	/** Node name. Default the SVG's `<title>` text, else `"SVG"`. */
	name?: string;
	/** Limits for the sanitiser (default `SVG_LIMITS`). */
	limits?: Partial<SvgLimits>;
}

/** Result of {@link importSvg}. */
export interface SvgImport {
	/** `kind: 'svg'`, `src` a `data:image/svg+xml;base64,` URL of the sanitised markup, `sha256`, `bytes`, intrinsic `width`/`height`. */
	asset: AssetRef;
	/** The node: intrinsic size fitted into the max box, centred on `center`, `mode` decided as documented. */
	node: SvgNode;
	/** The sanitised markup (what `asset.src` holds). */
	xml: string;
	/** Non-fatal notes, in a fixed order. */
	warnings: SvgImportWarning[];
}

interface Utf8Codecs {
	TextEncoder: new () => { encode(text: string): Uint8Array };
	TextDecoder: new (label?: string) => { decode(bytes: Uint8Array): string };
}

/** The platform's UTF-8 codecs (browsers, Node, Bun, Workers); core's lib has no DOM types. */
const codecs = globalThis as unknown as Utf8Codecs;

/** UTF-8 bytes of `text`. */
export function encodeUtf8(text: string): Uint8Array {
	return new codecs.TextEncoder().encode(text);
}

/** Text of UTF-8 `bytes` (invalid sequences become U+FFFD; a BOM is dropped). */
export function decodeUtf8(bytes: Uint8Array): string {
	return new codecs.TextDecoder('utf-8').decode(bytes);
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard base64 (with padding) of `bytes`. */
export function encodeBase64(bytes: Uint8Array): string {
	let out = '';
	let i = 0;
	for (; i + 2 < bytes.length; i += 3) {
		const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
		out += BASE64[n >> 18]! + BASE64[(n >> 12) & 63]! + BASE64[(n >> 6) & 63]! + BASE64[n & 63]!;
	}
	const rest = bytes.length - i;
	if (rest === 1) {
		const n = bytes[i]! << 16;
		out += `${BASE64[n >> 18]!}${BASE64[(n >> 12) & 63]!}==`;
	} else if (rest === 2) {
		const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
		out += `${BASE64[n >> 18]!}${BASE64[(n >> 12) & 63]!}${BASE64[(n >> 6) & 63]!}=`;
	}
	return out;
}

/**
 * Bytes of a `data:` URL (base64 or percent-encoded), or `null` when `src`
 * is not a well-formed `data:` URL.
 */
export function decodeDataUrl(src: string): { mime: string; bytes: Uint8Array } | null {
	const match = /^data:([^,]*?)(;base64)?,(.*)$/isu.exec(src);
	if (!match) return null;
	const mime = (match[1]!.split(';')[0] ?? '').trim().toLowerCase() || 'text/plain';
	const body = match[3]!;
	if (match[2]) {
		const clean = body.replace(/\s+/gu, '');
		if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(clean) || clean.length % 4 === 1) return null;
		const bytes = new Uint8Array(Math.floor((clean.replace(/=+$/u, '').length * 3) / 4));
		let buffer = 0;
		let bits = 0;
		let o = 0;
		for (const ch of clean) {
			if (ch === '=') break;
			buffer = (buffer << 6) | BASE64.indexOf(ch);
			bits += 6;
			if (bits >= 8) {
				bits -= 8;
				bytes[o++] = (buffer >> bits) & 0xff;
			}
		}
		return { mime, bytes };
	}
	try {
		return { mime, bytes: encodeUtf8(decodeURIComponent(body)) };
	} catch {
		return null;
	}
}

function round(value: number): number {
	return Math.round(value * 1000) / 1000;
}

/**
 * Import SVG markup (plan §2.7 `importSVG(xml)`): sanitise it
 * (`sanitizeSvg`; errors are thrown as `SvgSanitizeError`), measure its
 * intrinsic size (`svgIntrinsicSize`: absolute `width`/`height` with units
 * converted to px, else the viewBox, else 300 x 150), classify it
 * (`classifySvg`) and build:
 *
 * - an `AssetRef` whose `src` is a `data:image/svg+xml;base64,` URL of the
 *   sanitised markup (client-side; `packBundle` turns it into a bundle file),
 *   with `sha256` of those bytes, `bytes`, `width`, `height` (intrinsic px);
 * - an `SvgNode` sized to the intrinsic size, scaled down (never up) to fit
 *   `maxWidth` x `maxHeight`, centred on `center` (anchor 0, position = its
 *   top-left corner), sizes rounded to 0.001 px.
 *
 * Bytes (`Uint8Array`) are decoded as UTF-8. Only `crypto.subtle` is needed
 * (browsers, Node, Bun, Workers). Add the result to a document with
 * `addImportedSvg` (asset and node in one undo entry).
 * @throws SvgSanitizeError (`empty`, `too_large`, `malformed`, `not_svg`, ...).
 */
export async function importSvg(input: string | Uint8Array, options: SvgImportOptions = {}): Promise<SvgImport> {
	const limits: SvgLimits = { ...SVG_LIMITS, ...options.limits };
	if (input instanceof Uint8Array && input.length > limits.maxBytes) {
		throw new SvgSanitizeError('too_large', `SVG is larger than ${limits.maxBytes} bytes`);
	}
	const text = typeof input === 'string' ? input : decodeUtf8(input);
	const original = (() => {
		try {
			return parseXml(text, limits);
		} catch {
			return null;
		}
	})();
	const sanitized = sanitizeSvgDetailed(text, limits);
	const xml = sanitized.xml;
	const root = parseXml(xml, { ...limits, maxBytes: Math.max(limits.maxBytes, xml.length * 4) });
	const warnings: SvgImportWarning[] = [];
	const { removed } = sanitized;
	if (removed.elements + removed.attributes + removed.styles > 0) {
		warnings.push({
			code: 'sanitized',
			message: `removed ${removed.elements} element(s), ${removed.attributes} attribute(s) and ${removed.styles} style declaration(s) or rule(s)`
		});
	}
	// The size as the original declared it (the sanitiser adds a viewBox from it when there was none).
	const size = original ? intrinsicSizeOf(original) : intrinsicSizeOf(root);
	const declared = size;
	if (declared.source === 'default') warnings.push({ code: 'default_size', message: 'the SVG declares no size; it was given 300 x 150' });
	const rawWidth = original?.attributes.find((attribute) => attribute.name === 'width')?.value;
	const rawHeight = original?.attributes.find((attribute) => attribute.name === 'height')?.value;
	if ([rawWidth, rawHeight].some((value) => value !== undefined && !/^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*(?:px|pt|pc|in|cm|mm|q|em|rem|ex)?\s*$/iu.test(value))) {
		warnings.push({ code: 'relative_size', message: `width="${rawWidth ?? ''}" height="${rawHeight ?? ''}": percentages and unknown units are ignored` });
	}

	const classification = explainSvgClassification(xml, limits);
	const requested = options.mode ?? 'auto';
	let mode: SvgNode['mode'] = requested === 'texture' ? 'texture' : classification.mode;
	if (requested === 'vector' && classification.mode === 'texture') {
		warnings.push({ code: 'vector_unsupported', message: `drawn as a texture: ${classification.reasons.join(', ')}` });
		mode = 'texture';
	}

	let width = size.width;
	let height = size.height;
	const maxWidth = options.maxWidth ?? Number.POSITIVE_INFINITY;
	const maxHeight = options.maxHeight ?? Number.POSITIVE_INFINITY;
	if (!(maxWidth > 0) || !(maxHeight > 0)) throw new RangeError('importSvg: maxWidth and maxHeight must be > 0');
	// Never larger than the schema allows for a node side.
	const fit = Math.min(1, maxWidth / width, maxHeight / height, (MAX_CANVAS_SIDE * 4) / width, (MAX_CANVAS_SIDE * 4) / height);
	if (fit < 1) {
		width *= fit;
		height *= fit;
		warnings.push({ code: 'downscaled', message: `scaled to ${round(width)} x ${round(height)} px to fit ${maxWidth} x ${maxHeight}` });
	}
	width = Math.max(0.001, round(width));
	height = Math.max(0.001, round(height));
	const center = options.center ?? { x: width / 2, y: height / 2 };

	const bytes = encodeUtf8(xml);
	const sha256 = await sha256Hex(bytes);
	const assetId = options.assetId ?? `svg-${sha256.slice(0, 16)}`;
	const title = root.children.find((child) => child.kind === 'element' && child.name === 'title');
	const titleText =
		title?.kind === 'element'
			? title.children
					.map((child) => (child.kind === 'text' ? child.value : ''))
					.join('')
					.trim()
					.replace(/\s+/gu, ' ')
					.slice(0, 200)
			: '';
	const asset: AssetRef = {
		id: assetId,
		kind: 'svg',
		src: `data:${SVG_MIME};base64,${encodeBase64(bytes)}`,
		mime: SVG_MIME,
		bytes: bytes.length,
		sha256,
		width: Math.max(0.001, round(size.width)),
		height: Math.max(0.001, round(size.height))
	};
	const node: SvgNode = {
		id: options.nodeId ?? createId('n'),
		name: options.name ?? (titleText || 'SVG'),
		type: 'svg',
		visible: true,
		locked: false,
		transform: { x: round(center.x - width / 2), y: round(center.y - height / 2), scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		assetId,
		mode,
		width,
		height
	};
	return { asset, node, xml, warnings };
}
