// Video support of the editor (CF-303): the lazily loaded @canvasforge/video module, and the bytes
// of video files inserted in this session. Only types are imported statically, so an editor whose
// documents have no video never loads the module (nor mediabunny).
import type { AssetRef, CFDocument } from '@canvasforge/core';
import type { AssetLoader } from '@canvasforge/renderer-pixi';
import type { createMediaPipeline, probeVideo } from '@canvasforge/video';

/** What the editor uses of `@canvasforge/video`. */
export interface MediaModule {
	createMediaPipeline: typeof createMediaPipeline;
	probeVideo: typeof probeVideo;
}

/** Loads {@link MediaModule}, e.g. `() => import('@canvasforge/video')` (the default). */
export type MediaModuleLoader = () => Promise<MediaModule>;

/** The default {@link MediaModuleLoader}: a dynamic import, so bundlers put the module (and mediabunny) in a chunk of its own. */
export const loadMediaModule: MediaModuleLoader = () => import('@canvasforge/video');

/** A Blob over `bytes` (copied once by the Blob constructor; a shared buffer is copied first, as Blob requires). */
export function bytesBlob(bytes: Uint8Array, type: string): Blob {
	return new Blob([bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes)], { type });
}

/** Whether `doc` has a video asset (only then does the editor load the media module). */
export function documentHasVideo(doc: CFDocument): boolean {
	for (const asset of Object.values(doc.assets)) if (asset.kind === 'video') return true;
	return false;
}

/**
 * Bytes of video files inserted in this editor session, keyed by the
 * `blob:` object URL the editor gives their asset as `src` (a multi-hundred
 * MB file is never copied into the document as a `data:` URL). `wrap`
 * serves them before asking the host loader; `destroy` revokes the URLs.
 */
export class SessionVideos {
	private readonly files = new Map<string, Blob>();

	/** A `blob:` URL for `file` (one per file object). */
	add(file: Blob): string {
		for (const [url, existing] of this.files) if (existing === file) return url;
		const url = URL.createObjectURL(file);
		this.files.set(url, file);
		return url;
	}

	/**
	 * `loader` with session videos served from their files: `loadBlob` hands
	 * the `File` itself to the media pipeline (read from disk on demand, never
	 * copied); other assets go to `loader` (its own `loadBlob` when it has one).
	 */
	wrap(loader: AssetLoader): AssetLoader {
		return {
			loadBytes: async (asset: AssetRef): Promise<Uint8Array> => {
				const file = this.files.get(asset.src);
				if (file) return new Uint8Array(await file.arrayBuffer());
				return loader.loadBytes(asset);
			},
			loadBlob: async (asset: AssetRef): Promise<Blob> => {
				const file = this.files.get(asset.src);
				if (file) return file;
				if (loader.loadBlob) return loader.loadBlob(asset);
				return bytesBlob(await loader.loadBytes(asset), asset.mime);
			}
		};
	}

	/** Revoke every URL. */
	destroy(): void {
		for (const url of this.files.keys()) URL.revokeObjectURL(url);
		this.files.clear();
	}
}
