import { sanitizeSvg, withSvgPixelSize, type AssetRef } from '@canvasforge/core';
import { ImageSource, Texture } from 'pixi.js';
import type { AssetLoader } from './fonts.js';
import { recolorSvgCached } from './svg.js';

/** A failed asset load, as reported by `Renderer.getErrors()`. */
export interface AssetError {
	assetId: string;
	message: string;
}

/** Default interactive preview texture clamp side, px. */
export const DEFAULT_PREVIEW_MAX_TEXTURE_SIDE = 4096;

/** Default intra-scene decoded image texture VRAM budget, bytes (512 MiB). */
export const DEFAULT_TEXTURE_BYTE_BUDGET = 512 * 1024 * 1024;

/** Tuning options for {@link AssetCache}. */
export interface AssetCacheOptions {
	/** Maximum decoded image texture side in px. Default {@link DEFAULT_PREVIEW_MAX_TEXTURE_SIDE}. */
	maxTextureSide?: number;
	/** Intra-scene RGBA byte budget for decoded image textures. Default {@link DEFAULT_TEXTURE_BYTE_BUDGET}. */
	textureByteBudget?: number;
	/** Called when an image texture is evicted by the byte-budget LRU. */
	onEvictImage?: (assetId: string) => void;
}

type Slot<T> = { state: 'pending'; promise: Promise<void> } | { state: 'ready'; value: T } | { state: 'error'; message: string };

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function sameAsset(a: AssetRef, b: AssetRef): boolean {
	return a.src === b.src && a.mime === b.mime && a.sha256 === b.sha256 && a.kind === b.kind;
}

function closeBitmap(bitmap: unknown): void {
	if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) bitmap.close();
}

function destroyTexture(texture: Texture): void {
	closeBitmap(texture.source.resource);
	texture.destroy(true);
}

/** Decode raster image bytes into an `ImageBitmap` clamped to `maxSide` px (browser only). */
async function decodeBitmap(
	bytes: Uint8Array,
	mime: string,
	maxSide: number,
	declaredWidth?: number,
	declaredHeight?: number
): Promise<ImageBitmap> {
	const blob = new Blob([new Uint8Array(bytes)], { type: mime });
	if (
		declaredWidth !== undefined &&
		declaredHeight !== undefined &&
		declaredWidth > 0 &&
		declaredHeight > 0 &&
		Math.max(declaredWidth, declaredHeight) > maxSide
	) {
		const scale = maxSide / Math.max(declaredWidth, declaredHeight);
		const resizeWidth = Math.max(1, Math.round(declaredWidth * scale));
		const resizeHeight = Math.max(1, Math.round(declaredHeight * scale));
		return createImageBitmap(blob, { resizeWidth, resizeHeight, resizeQuality: 'high' });
	}
	const bitmap = await createImageBitmap(blob);
	if (bitmap.width <= maxSide && bitmap.height <= maxSide) return bitmap;
	const scale = maxSide / Math.max(bitmap.width, bitmap.height);
	const resizeWidth = Math.max(1, Math.round(bitmap.width * scale));
	const resizeHeight = Math.max(1, Math.round(bitmap.height * scale));
	bitmap.close();
	return createImageBitmap(blob, { resizeWidth, resizeHeight, resizeQuality: 'high' });
}

/** Rasterise SVG markup at exactly `width` x `height` device px through an `Image` of a blob URL. */
async function rasterizeSvg(xml: string, width: number, height: number): Promise<ImageBitmap> {
	const sized = withSvgPixelSize(xml, width, height);
	const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
	try {
		const image = new Image(width, height);
		image.src = url;
		await image.decode();
		return await createImageBitmap(image, { resizeWidth: width, resizeHeight: height });
	} finally {
		URL.revokeObjectURL(url);
	}
}

/**
 * Asset cache of one renderer: raw bytes, decoded image textures and
 * sanitised SVG markup keyed by asset id, plus rasterised SVG textures keyed
 * by asset id, pixel size and recolour map.
 *
 * Loads start with `request*()` and settle into `ready` or `error`; the
 * `get*()` lookups are synchronous so displays can be built inside a frame.
 * A failure is recorded once per asset id until {@link AssetCache.sync}
 * forgets it (the next document then retries).
 */
export class AssetCache {
	private assets: Readonly<Record<string, AssetRef>> = {};
	private readonly bytes = new Map<string, Promise<Uint8Array>>();
	private readonly images = new Map<string, Slot<Texture>>();
	private readonly imageBytes = new Map<string, number>();
	private totalImageBytes = 0;
	private readonly svgs = new Map<string, Slot<string>>();
	private readonly rasters = new Map<string, { assetId: string; slot: Slot<Texture> }>();
	private readonly errors = new Map<string, string>();
	private readonly pending = new Set<Promise<void>>();
	private generation = 0;
	private readonly maxTextureSide: number;
	private readonly textureByteBudget: number;
	private readonly onEvictImage: ((assetId: string) => void) | undefined;

	constructor(
		private readonly loader: AssetLoader,
		options: AssetCacheOptions = {}
	) {
		this.maxTextureSide = Math.max(1, Math.floor(options.maxTextureSide ?? DEFAULT_PREVIEW_MAX_TEXTURE_SIDE));
		this.textureByteBudget = Math.max(1, Math.floor(options.textureByteBudget ?? DEFAULT_TEXTURE_BYTE_BUDGET));
		this.onEvictImage = options.onEvictImage;
	}

	private dropImageBytes(assetId: string): void {
		const size = this.imageBytes.get(assetId);
		if (size !== undefined) {
			this.totalImageBytes -= size;
			this.imageBytes.delete(assetId);
		}
	}

	private touchImageLru(assetId: string): void {
		const size = this.imageBytes.get(assetId);
		if (size === undefined) return;
		this.imageBytes.delete(assetId);
		this.imageBytes.set(assetId, size);
	}

	private enforceByteBudget(protectAssetId: string): void {
		if (this.totalImageBytes <= this.textureByteBudget) return;
		for (const [id, size] of [...this.imageBytes]) {
			if (this.totalImageBytes <= this.textureByteBudget) break;
			if (id === protectAssetId) continue;
			const slot = this.images.get(id);
			if (slot?.state === 'ready') destroyTexture(slot.value);
			this.images.delete(id);
			this.imageBytes.delete(id);
			this.totalImageBytes -= size;
			this.onEvictImage?.(id);
		}
	}

	/**
	 * Adopt the asset table of a new document and release everything no longer
	 * used: entries whose id is not in `referenced`, or whose `AssetRef`
	 * changed (`src`, `mime`, `sha256` or `kind`), are destroyed; recorded
	 * errors are cleared so failed assets are retried. Call only when no
	 * display uses the released textures any more.
	 */
	sync(assets: Readonly<Record<string, AssetRef>>, referenced: ReadonlySet<string>): void {
		const previous = this.assets;
		this.assets = assets;
		this.generation++;
		const keep = (id: string): boolean => {
			const before = previous[id];
			const now = assets[id];
			return referenced.has(id) && before !== undefined && now !== undefined && sameAsset(before, now);
		};
		for (const id of [...this.bytes.keys()]) if (!keep(id)) this.bytes.delete(id);
		for (const [id, slot] of [...this.images]) {
			if (keep(id) && slot.state === 'ready') continue;
			if (slot.state === 'ready') destroyTexture(slot.value);
			this.images.delete(id);
			this.dropImageBytes(id);
		}
		for (const [id, slot] of [...this.svgs]) if (!keep(id) || slot.state !== 'ready') this.svgs.delete(id);
		for (const [key, entry] of [...this.rasters]) {
			if (keep(entry.assetId) && entry.slot.state === 'ready') continue;
			if (entry.slot.state === 'ready') destroyTexture(entry.slot.value);
			this.rasters.delete(key);
		}
		this.errors.clear();
	}

	/** Every recorded load failure, in the order they happened. */
	getErrors(): AssetError[] {
		return [...this.errors].map(([assetId, message]) => ({ assetId, message }));
	}

	/** Record a failure that did not come from this cache (e.g. an unresolved image variable). */
	recordError(assetId: string, message: string): void {
		if (!this.errors.has(assetId)) this.errors.set(assetId, message);
	}

	/** Resolves when every load started so far has settled (never rejects). */
	async whenSettled(): Promise<void> {
		while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
	}

	private track(promise: Promise<void>): Promise<void> {
		this.pending.add(promise);
		void promise.finally(() => this.pending.delete(promise));
		return promise;
	}

	private loadBytes(assetId: string): Promise<Uint8Array> {
		const cached = this.bytes.get(assetId);
		if (cached) return cached;
		const asset = this.assets[assetId];
		const promise = asset ? this.loader.loadBytes(asset) : Promise.reject(new Error(`unknown asset "${assetId}"`));
		this.bytes.set(assetId, promise);
		promise.catch(() => {
			if (this.bytes.get(assetId) === promise) this.bytes.delete(assetId);
		});
		return promise;
	}

	private fail(assetId: string, error: unknown): string {
		const message = messageOf(error);
		this.recordError(assetId, message);
		return message;
	}

	/** Start (or join) decoding raster image `assetId`. Resolves when it settled. */
	requestImage(assetId: string): Promise<void> {
		const slot = this.images.get(assetId);
		if (slot) return slot.state === 'pending' ? slot.promise : Promise.resolve();
		const generation = this.generation;
		const promise = this.track(
			(async () => {
				try {
					const asset = this.assets[assetId];
					if (!asset) throw new Error(`unknown asset "${assetId}"`);
					const bitmap = await decodeBitmap(
						await this.loadBytes(assetId),
						asset.mime,
						this.maxTextureSide,
						asset.width,
						asset.height
					);
					if (generation !== this.generation) {
						bitmap.close();
						return;
					}
					const byteSize = bitmap.width * bitmap.height * 4;
					const texture = new Texture({ source: new ImageSource({ resource: bitmap }) });
					this.images.set(assetId, { state: 'ready', value: texture });
					this.dropImageBytes(assetId);
					this.imageBytes.set(assetId, byteSize);
					this.totalImageBytes += byteSize;
					this.enforceByteBudget(assetId);
				} catch (error) {
					if (generation === this.generation) this.images.set(assetId, { state: 'error', message: this.fail(assetId, error) });
				}
			})()
		);
		if (!this.images.has(assetId)) this.images.set(assetId, { state: 'pending', promise });
		return promise;
	}

	/** Decoded texture of `assetId`, `'error'` when it failed, `undefined` while unknown or pending. */
	getImage(assetId: string): Texture | 'error' | undefined {
		const slot = this.images.get(assetId);
		if (!slot || slot.state === 'pending') return undefined;
		if (slot.state === 'ready') {
			this.touchImageLru(assetId);
			return slot.value;
		}
		return 'error';
	}

	/** Start (or join) reading and sanitising SVG `assetId`. */
	requestSvg(assetId: string): Promise<void> {
		const slot = this.svgs.get(assetId);
		if (slot) return slot.state === 'pending' ? slot.promise : Promise.resolve();
		const generation = this.generation;
		const promise = this.track(
			(async () => {
				try {
					const bytes = await this.loadBytes(assetId);
					const xml = sanitizeSvg(new TextDecoder().decode(bytes));
					if (generation === this.generation) this.svgs.set(assetId, { state: 'ready', value: xml });
				} catch (error) {
					if (generation === this.generation) this.svgs.set(assetId, { state: 'error', message: this.fail(assetId, error) });
				}
			})()
		);
		if (!this.svgs.has(assetId)) this.svgs.set(assetId, { state: 'pending', promise });
		return promise;
	}

	/** Sanitised markup of SVG `assetId`, `'error'`, or `undefined` while unknown or pending. */
	getSvg(assetId: string): string | 'error' | undefined {
		const slot = this.svgs.get(assetId);
		if (!slot || slot.state === 'pending') return undefined;
		return slot.state === 'ready' ? slot.value : 'error';
	}

	/** Cache key of an SVG raster: asset, device-px size and recolour map. */
	static rasterKey(assetId: string, width: number, height: number, recolor: Readonly<Record<string, string>> | undefined): string {
		return `${assetId}|${width}x${height}|${recolor ? JSON.stringify(Object.entries(recolor).sort()) : ''}`;
	}

	/**
	 * Start (or join) rasterising SVG `assetId` at `width` x `height` device px
	 * (integers >= 1) with `recolor` applied. The texture gets `resolution`, so
	 * its logical size is the device size divided by it.
	 */
	requestSvgRaster(
		assetId: string,
		width: number,
		height: number,
		resolution: number,
		recolor: Readonly<Record<string, string>> | undefined
	): Promise<void> {
		const key = AssetCache.rasterKey(assetId, width, height, recolor);
		const existing = this.rasters.get(key);
		if (existing) return existing.slot.state === 'pending' ? existing.slot.promise : Promise.resolve();
		const generation = this.generation;
		const promise = this.track(
			(async () => {
				try {
					await this.requestSvg(assetId);
					const xml = this.getSvg(assetId);
					if (xml === undefined || xml === 'error') throw new Error(this.errors.get(assetId) ?? `svg "${assetId}" unavailable`);
					const bitmap = await rasterizeSvg(recolorSvgCached(xml, recolor), width, height);
					if (generation !== this.generation) {
						bitmap.close();
						return;
					}
					const texture = new Texture({ source: new ImageSource({ resource: bitmap, resolution }) });
					this.rasters.set(key, { assetId, slot: { state: 'ready', value: texture } });
				} catch (error) {
					if (generation === this.generation) {
						this.rasters.set(key, { assetId, slot: { state: 'error', message: this.fail(assetId, error) } });
					}
				}
			})()
		);
		if (!this.rasters.has(key)) this.rasters.set(key, { assetId, slot: { state: 'pending', promise } });
		return promise;
	}

	/** Rasterised SVG texture, `'error'`, or `undefined` while unknown or pending. */
	getSvgRaster(
		assetId: string,
		width: number,
		height: number,
		recolor: Readonly<Record<string, string>> | undefined
	): Texture | 'error' | undefined {
		const entry = this.rasters.get(AssetCache.rasterKey(assetId, width, height, recolor));
		if (!entry || entry.slot.state === 'pending') return undefined;
		return entry.slot.state === 'ready' ? entry.slot.value : 'error';
	}

	/**
	 * Release every loaded asset whose id is not in `keep` (the renderer passes
	 * the ids used by its retained display trees, i.e. assets whose reference
	 * count is above zero): ready image textures and SVG raster textures are
	 * destroyed, and cached bytes and SVG markup are forgotten, so the next
	 * `request*()` loads them again from the {@link AssetLoader}. Loads still
	 * pending and recorded failures are kept (a failed asset is not retried
	 * until {@link AssetCache.sync}). Call only when no live display uses the
	 * released textures. `release(new Set())` releases everything loaded.
	 *
	 * With `keepRasters` (raster keys, see {@link AssetCache.rasterKey}), a
	 * ready SVG raster is also destroyed when its key is not in it, even if
	 * its asset is kept: rasters of an earlier recolour map or size (one per
	 * step of a colour-picker drag) do not pile up while the asset stays in use.
	 * @returns The number of textures destroyed.
	 */
	release(keep: ReadonlySet<string>, keepRasters?: ReadonlySet<string>): number {
		let destroyed = 0;
		for (const [id, slot] of [...this.images]) {
			if (keep.has(id) || slot.state !== 'ready') continue;
			destroyTexture(slot.value);
			this.images.delete(id);
			this.dropImageBytes(id);
			destroyed++;
		}
		for (const [key, entry] of [...this.rasters]) {
			if (entry.slot.state !== 'ready') continue;
			if (keep.has(entry.assetId) && (keepRasters === undefined || keepRasters.has(key))) continue;
			destroyTexture(entry.slot.value);
			this.rasters.delete(key);
			destroyed++;
		}
		for (const [id, slot] of [...this.svgs]) if (!keep.has(id) && slot.state === 'ready') this.svgs.delete(id);
		for (const id of [...this.bytes.keys()]) {
			if (keep.has(id)) continue;
			const pendingImage = this.images.get(id)?.state === 'pending';
			const pendingSvg = this.svgs.get(id)?.state === 'pending';
			const pendingRaster = [...this.rasters.values()].some((entry) => entry.assetId === id && entry.slot.state === 'pending');
			if (!pendingImage && !pendingSvg && !pendingRaster) this.bytes.delete(id);
		}
		return destroyed;
	}

	/** Number of decoded textures this cache owns right now (ready images plus ready SVG rasters). */
	liveTextureCount(): number {
		let count = 0;
		for (const slot of this.images.values()) if (slot.state === 'ready') count++;
		for (const entry of this.rasters.values()) if (entry.slot.state === 'ready') count++;
		return count;
	}

	/** Approximate RGBA VRAM bytes held by decoded image textures right now. */
	liveImageBytes(): number {
		return this.totalImageBytes;
	}

	/** Destroy every texture. The cache must not be used afterwards. */
	destroy(): void {
		this.generation++;
		for (const slot of this.images.values()) if (slot.state === 'ready') destroyTexture(slot.value);
		for (const entry of this.rasters.values()) if (entry.slot.state === 'ready') destroyTexture(entry.slot.value);
		this.images.clear();
		this.imageBytes.clear();
		this.totalImageBytes = 0;
		this.rasters.clear();
		this.svgs.clear();
		this.bytes.clear();
		this.errors.clear();
	}
}
