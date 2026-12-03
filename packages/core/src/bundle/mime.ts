/**
 * MIME type → file extension table used when packing `.cfz` bundles.
 *
 * Only the types CanvasForge can render or play are listed. Anything else is
 * stored as `.bin`: the extension is cosmetic (renderers always read
 * `AssetRef.mime`), so an unknown type never blocks packing.
 */
const EXTENSIONS: ReadonlyMap<string, string> = new Map([
	['image/png', 'png'],
	['image/jpeg', 'jpg'],
	['image/webp', 'webp'],
	['image/gif', 'gif'],
	['image/svg+xml', 'svg'],
	['video/mp4', 'mp4'],
	['video/webm', 'webm'],
	['audio/mpeg', 'mp3'],
	['audio/mp4', 'm4a'],
	['audio/wav', 'wav'],
	['audio/x-wav', 'wav'],
	['audio/wave', 'wav'],
	['audio/ogg', 'ogg'],
	['audio/webm', 'weba'],
	['model/gltf-binary', 'glb'],
	['model/gltf+json', 'gltf'],
	['model/obj', 'obj'],
	['font/ttf', 'ttf'],
	['font/otf', 'otf'],
	['font/woff', 'woff'],
	['font/woff2', 'woff2']
]);

/** Extension used for MIME types that are not in the table. */
export const MIME_FALLBACK_EXTENSION = 'bin' as const;

/**
 * File extension (without the dot) for a MIME type.
 *
 * Matching ignores ASCII case, surrounding whitespace and parameters, so
 * `"Image/PNG; charset=binary"` yields `"png"`. Unknown or empty types yield
 * `"bin"`. The result always matches `/^[a-z0-9]+$/`, which keeps bundle entry
 * names safe.
 */
export function extensionForMime(mime: string): string {
	const essence = (mime.split(';', 1)[0] ?? '').trim().toLowerCase();
	return EXTENSIONS.get(essence) ?? MIME_FALLBACK_EXTENSION;
}
