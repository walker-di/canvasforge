import { sanitizeFontFamily, type AssetRef, type CFDocument } from '@canvasforge/core';

/** Supplies the raw bytes of document assets (bundle entries, URLs, blobs...). */
export interface AssetLoader {
	/** Resolve with the complete bytes of `asset`, or reject when they cannot be read. */
	loadBytes(asset: AssetRef): Promise<Uint8Array>;
	/**
	 * Optional: resolve with `asset` as a `Blob` without reading it into memory
	 * (e.g. a `File` the user picked). Large media (video, CF-303) uses it when
	 * present, so a multi-hundred MB file is read from disk on demand instead of
	 * copied; everything else uses {@link loadBytes}.
	 */
	loadBlob?(asset: AssetRef): Promise<Blob>;
}

/** One font face a frame needs. */
export interface FontRequest {
	family: string;
	/** CSS weight, e.g. `400` or `700`. */
	weight: number;
	style: 'normal' | 'italic';
}

/** Makes fonts usable by canvas text before a frame is measured and drawn. */
export interface FontLoader {
	/**
	 * Resolve once every requested face is ready to draw. Must be idempotent and
	 * cheap for faces already loaded. Rejects only for faces that exist in the
	 * document manifest but failed to load (the renderer then records an error
	 * and draws with the fallback face).
	 */
	ensure(fonts: readonly FontRequest[]): Promise<void>;
	/**
	 * Optional: release what this loader registered (e.g. `FontFace`s no other
	 * loader still uses). The renderer calls it once it no longer uses the
	 * loader it created; never called for a loader passed in `RendererOptions`.
	 * Idempotent; `ensure` must not be called afterwards.
	 */
	dispose?(): void;
}

/** Stable key of a font request: `family|weight|style`. */
export function fontRequestKey(font: FontRequest): string {
	return `${font.family}|${font.weight}|${font.style}`;
}

interface Registration {
	readonly key: string;
	/** `family|weight|style` (sanitised family): one face per descriptor lives in `document.fonts`. */
	readonly descriptor: string;
	promise: Promise<void>;
	face: FontFace | undefined;
	/** Loaders using this registration; it is dropped (face removed) when the last one disposes. */
	readonly users: Set<object>;
}

/**
 * Registrations shared by every browser font loader: `FontFace`s live in the
 * global `document.fonts`, so registering the same face twice would only add
 * duplicates. Keyed by face descriptor + the asset's id, src, mime and
 * sha256, so new bytes behind the same asset id are loaded again. Failed
 * loads are removed so a later `ensure` retries them.
 */
const registrations = new Map<string, Registration>();
/** The registration whose face is in `document.fonts`, per descriptor (the latest one loaded wins). */
const active = new Map<string, Registration>();
let fontEpoch = 0;

/** Monotonic counter bumped whenever the browser font loader adds or removes a `FontFace` in `document.fonts`. */
export function fontGeneration(): number {
	return fontEpoch;
}

function quoteFamily(family: string): string {
	return `"${sanitizeFontFamily(family).replace(/["\\]/gu, (character) => `\\${character}`)}"`;
}

function dropRegistration(registration: Registration): void {
	if (registrations.get(registration.key) === registration) registrations.delete(registration.key);
	if (active.get(registration.descriptor) === registration) {
		active.delete(registration.descriptor);
		if (registration.face) {
			document.fonts.delete(registration.face);
			fontEpoch++;
		}
	}
}

/**
 * A {@link FontLoader} for browsers (`FontFace` + `document.fonts`).
 *
 * For each requested family that appears in `doc.fonts`, every manifest entry
 * of that family is registered once (bytes from `assets.loadBytes`, then
 * `new FontFace(family, bytes, { weight, style })`, `face.load()` and
 * `document.fonts.add(face)`). Then `document.fonts.load()` is awaited for
 * each requested face (CSS shorthand `<style> <weight> 16px "<family>"`).
 * Families that are not in the manifest resolve without error, so the
 * renderer falls back to the CSS family name (system fonts, `sans-serif`).
 * Family names go through `sanitizeFontFamily`, like measuring and drawing.
 *
 * Registrations are shared between loaders while the asset's id, `src`,
 * `mime` and `sha256` match. When different bytes load for the same family,
 * weight and style, the newer face replaces the older one in
 * `document.fonts`. `dispose()` removes the faces no other loader uses.
 *
 * Rejects with an `Error` listing every manifest face that failed (missing
 * asset, unreadable bytes, invalid font data) after all others finished.
 */
export function createBrowserFontLoader(doc: CFDocument, assets: AssetLoader): FontLoader {
	const manifest = doc.fonts.map((font) => ({ ...font }));
	const assetTable: Readonly<Record<string, AssetRef>> = { ...doc.assets };
	const owner = {};
	const used = new Set<Registration>();
	let disposed = false;

	const register = (font: CFDocument['fonts'][number]): Promise<void> => {
		const asset = assetTable[font.assetId];
		if (!asset) return Promise.reject(new Error(`font "${font.family}" ${font.weight} ${font.style}: unknown asset "${font.assetId}"`));
		const family = sanitizeFontFamily(font.family);
		const descriptor = fontRequestKey({ family, weight: font.weight, style: font.style });
		const key = JSON.stringify([descriptor, asset.id, asset.src, asset.mime, asset.sha256 ?? '']);
		let registration = registrations.get(key);
		if (!registration) {
			const created: Registration = {
				key,
				descriptor,
				face: undefined,
				users: new Set(),
				promise: Promise.resolve()
			};
			created.promise = (async () => {
				const bytes = await assets.loadBytes(asset);
				const face = new FontFace(family, bytes.slice().buffer, { weight: String(font.weight), style: font.style });
				await face.load();
				// Disposed by every user (or replaced) while loading: do not add it.
				if (registrations.get(key) !== created) return;
				const previous = active.get(descriptor);
				if (previous && previous !== created) dropRegistration(previous);
				created.face = face;
				active.set(descriptor, created);
				document.fonts.add(face);
				fontEpoch++;
			})();
			registrations.set(key, created);
			created.promise.catch(() => {
				if (registrations.get(key) === created) registrations.delete(key);
			});
			registration = created;
		}
		registration.users.add(owner);
		used.add(registration);
		return registration.promise;
	};

	return {
		async ensure(fonts: readonly FontRequest[]): Promise<void> {
			if (disposed) throw new Error('font loader disposed');
			const failures: string[] = [];
			const families = new Set(fonts.map((font) => font.family));
			const wanted = manifest.filter((font) => families.has(font.family));
			const results = await Promise.allSettled(wanted.map(register));
			results.forEach((result, index) => {
				if (result.status === 'rejected') {
					const font = wanted[index] as (typeof wanted)[number];
					const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
					failures.push(`${font.family} ${font.weight} ${font.style} (asset "${font.assetId}"): ${reason}`);
				}
			});
			await Promise.allSettled(
				fonts.map((font) => document.fonts.load(`${font.style} ${font.weight} 16px ${quoteFamily(font.family)}`))
			);
			if (failures.length > 0) throw new Error(`font loading failed: ${failures.join('; ')}`);
		},
		dispose(): void {
			if (disposed) return;
			disposed = true;
			for (const registration of used) {
				registration.users.delete(owner);
				if (registration.users.size === 0) dropRegistration(registration);
			}
			used.clear();
		}
	};
}
