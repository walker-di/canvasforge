import { SvgSanitizeError, SVG_LIMITS, decodeDataUrl, type AssetRef } from '@canvasforge/core';
import type { AssetLoader } from '@canvasforge/renderer-pixi';

/**
 * Wrap an {@link AssetLoader} so assets whose `src` is a `data:` URL are
 * decoded locally (no host round trip). Imported SVGs (`importSvg`) carry
 * their markup that way, so they draw with any host loader. Everything else
 * goes to `loader`; a malformed `data:` URL rejects.
 */
export function withDataUrlAssets(loader: AssetLoader): AssetLoader {
	return {
		loadBytes(asset: AssetRef): Promise<Uint8Array> {
			if (!asset.src.startsWith('data:')) return loader.loadBytes(asset);
			const decoded = decodeDataUrl(asset.src);
			return decoded ? Promise.resolve(decoded.bytes) : Promise.reject(new Error(`asset "${asset.id}" has a malformed data: URL`));
		}
	};
}

/**
 * Text of an SVG source: a string as is, a `Blob`/`File` read as UTF-8 after
 * checking its size against `maxBytes` (so a huge file is refused before it
 * is read).
 * @throws SvgSanitizeError `too_large`.
 */
export async function readSvgSource(source: string | Blob, maxBytes: number = SVG_LIMITS.maxBytes): Promise<string> {
	if (typeof source === 'string') return source;
	if (source.size > maxBytes) throw new SvgSanitizeError('too_large', `SVG is larger than ${maxBytes} bytes`);
	return source.text();
}

/** A file name without its directory and extension (`"icons/star.svg"` → `"star"`), or `undefined`. */
export function fileStem(source: string | Blob): string | undefined {
	const name = (source as { name?: unknown }).name;
	if (typeof name !== 'string') return undefined;
	const stem = name
		.replace(/^.*[\\/]/u, '')
		.replace(/\.[^.]*$/u, '')
		.trim()
		.slice(0, 200);
	return stem.length > 0 ? stem : undefined;
}
