import type { AssetRef } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryAssetLoader } from '../src/assets.js';

const ref = (id: string): AssetRef => ({ id, kind: 'image', src: `asset:${id}`, mime: 'image/png' });

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('createMemoryAssetLoader', () => {
	it('returns bytes, reads blobs and fetches URLs by asset id', async () => {
		const bytes = new Uint8Array([1, 2, 3]);
		const fetchMock = vi.fn(async (url: string) => new Response(new Uint8Array([9, 8]), { status: url.endsWith('ok.png') ? 200 : 404 }));
		vi.stubGlobal('fetch', fetchMock);
		const loader = createMemoryAssetLoader({ raw: bytes, blob: new Blob([new Uint8Array([4, 5])]), url: 'https://example.test/ok.png', missing: 'https://example.test/gone.png' });
		expect(await loader.loadBytes(ref('raw'))).toBe(bytes);
		expect([...(await loader.loadBytes(ref('blob')))]).toEqual([4, 5]);
		expect([...(await loader.loadBytes(ref('url')))]).toEqual([9, 8]);
		expect(fetchMock).toHaveBeenCalledWith('https://example.test/ok.png');
		await expect(loader.loadBytes(ref('missing'))).rejects.toThrow('HTTP 404');
		await expect(loader.loadBytes(ref('none'))).rejects.toThrow('no source for asset "none"');
	});

	it('copies the table at creation', async () => {
		const table: Record<string, Uint8Array> = {};
		const loader = createMemoryAssetLoader(table);
		table['late'] = new Uint8Array([1]);
		await expect(loader.loadBytes(ref('late'))).rejects.toThrow('no source');
	});
});
