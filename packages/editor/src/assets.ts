import type { AssetRef } from '@canvasforge/core';
import type { AssetLoader } from '@canvasforge/renderer-pixi';

/** One entry of {@link createMemoryAssetLoader}: raw bytes, a `Blob`, or a URL string fetched on demand. */
export type MemoryAssetSource = Uint8Array | Blob | string;

/**
 * An {@link AssetLoader} over a table keyed by asset id (`AssetRef.id`).
 *
 * - `Uint8Array`: returned as is (not copied; do not mutate it afterwards).
 * - `Blob`: read with `Blob.arrayBuffer()` on every load.
 * - `string`: a URL passed to `fetch`; a non-2xx response rejects with an Error naming the status.
 *
 * The table is copied shallowly at creation, so later changes to `map` are not seen.
 * A missing id rejects with an Error naming the asset (the renderer then draws a placeholder).
 * @param map Asset id to source.
 */
export function createMemoryAssetLoader(map: Readonly<Record<string, MemoryAssetSource>>): AssetLoader {
	const table = new Map<string, MemoryAssetSource>(Object.entries(map));
	return {
		async loadBytes(asset: AssetRef): Promise<Uint8Array> {
			const source = table.get(asset.id);
			if (source === undefined) throw new Error(`createMemoryAssetLoader: no source for asset "${asset.id}"`);
			if (source instanceof Uint8Array) return source;
			if (typeof source === 'string') {
				const response = await fetch(source);
				if (!response.ok) throw new Error(`createMemoryAssetLoader: asset "${asset.id}" fetch failed with HTTP ${response.status}`);
				return new Uint8Array(await response.arrayBuffer());
			}
			return new Uint8Array(await source.arrayBuffer());
		}
	};
}
