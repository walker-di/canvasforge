// Video and audio support of the editor (CF-303, CF-304): the lazily loaded @canvasforge/video
// module, and the bytes of media files inserted in this session. Only types are imported
// statically, so an editor whose documents have no video or audio never loads the module (nor
// mediabunny).
import type { AssetRef, CFDocument } from '@canvasforge/core';
import type { AssetLoader } from '@canvasforge/renderer-pixi';
import type { canExport, createAudioPlayer, createMediaPipeline, exportVideo, planExport, probeAudio, probeVideo } from '@canvasforge/video';

/** What the editor uses of `@canvasforge/video`. */
export interface MediaModule {
	createMediaPipeline: typeof createMediaPipeline;
	probeVideo: typeof probeVideo;
	/** Audio (CF-304); a loader without it gives a silent editor. */
	createAudioPlayer?: typeof createAudioPlayer;
	probeAudio?: typeof probeAudio;
	/** Video export (CF-305); a loader without it gives an editor whose `export.video` rejects with code `unsupported`. */
	exportVideo?: typeof exportVideo;
	canExport?: typeof canExport;
	/** Checks export options before anything is allocated (CF-305); without it the editor leaves the checks to `exportVideo`. */
	planExport?: typeof planExport;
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

/** Whether `doc` has something to hear: an audio asset or a document audio clip (only then, or with video, does the editor load the media module). */
export function documentHasAudio(doc: CFDocument): boolean {
	for (const asset of Object.values(doc.assets)) if (asset.kind === 'audio') return true;
	return doc.audioTracks.some((track) => track.clips.length > 0);
}

/**
 * Whether `doc` needs the media module: video ({@link documentHasVideo}), or
 * audio ({@link documentHasAudio}) when the editor plays sound (`audio`,
 * default `true`). A silent editor never loads it for audio alone.
 */
export function documentHasMedia(doc: CFDocument, audio = true): boolean {
	return documentHasVideo(doc) || (audio && documentHasAudio(doc));
}

/** The parts of an `AudioContext` the editor touches before the media module is loaded. */
export interface GestureAudioContext {
	readonly state: string;
	resume(): Promise<void>;
	close(): Promise<void>;
}

/**
 * A new `AudioContext` at the preview rate (48 kHz, like the export), resumed
 * at once, or `null` without Web Audio (or when the browser refuses one).
 * The editor calls this inside the user gesture that starts playback when the
 * media module (which owns the audio graph) is still loading, so autoplay
 * rules that need a gesture for `resume()` (Safari) are met; the audio player
 * adopts the context once it exists.
 */
export function createGestureAudioContext(): GestureAudioContext | null {
	const Context = (globalThis as { AudioContext?: new (options?: AudioContextOptions) => AudioContext }).AudioContext;
	if (!Context) return null;
	try {
		const context = new Context({ latencyHint: 'interactive', sampleRate: 48_000 });
		context.resume().catch(() => undefined);
		return context;
	} catch {
		return null;
	}
}

/**
 * Bytes of video and audio files inserted in this editor session, keyed by the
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

	/** Revoke `url` when an insertion fails before committing to the document. */
	release(url: string): void {
		if (!this.files.delete(url)) return;
		URL.revokeObjectURL(url);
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
