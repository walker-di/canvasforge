// Decoded audio of assets (CF-304): mediabunny AudioBufferSink -> one AudioBuffer per asset, kept in
// an LRU cache with a memory cap. Undecodable assets are silence with one warning each.
import type { AssetRef } from '@canvasforge/core';
import type { AssetLoader } from '@canvasforge/renderer-pixi';
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';
import { bytesToBlob } from './pipeline.js';
import { resampleChannels } from './resample.js';

/**
 * Default memory cap of an {@link AudioDecodeCache} in bytes of decoded
 * samples (32-bit float per sample per channel): 512 MiB, about 46 minutes of
 * 48 kHz stereo, so the longest audio file the editor accepts (20 minutes)
 * fits with room for more.
 */
export const DEFAULT_AUDIO_CACHE_BYTES = 512 * 1024 * 1024;
/** Default largest encoded audio asset (bytes) the cache reads: 200 MiB (a video file with an audio track may be that large). */
export const MAX_AUDIO_ASSET_BYTES = 200 * 1024 * 1024;

/** Default rate (Hz) decoded audio is converted to: the export mix rate and the preview context rate. */
export const DEFAULT_AUDIO_SAMPLE_RATE = 48_000;

/** Something that hands out decoded audio per asset (the {@link AudioDecodeCache}, or a fake in tests). */
export interface AudioBufferProvider {
	/** The decoded buffer of `asset` at `sampleRate` when it is ready, `null` when it cannot be decoded or held (silence), `undefined` while unknown. Never starts a decode. */
	peek(asset: AssetRef, sampleRate?: number): AudioBuffer | null | undefined;
	/** Decode `asset` and convert it to `sampleRate` (once; later calls share the result). Resolves `null` for silence. Never rejects. */
	get(asset: AssetRef, sampleRate?: number): Promise<AudioBuffer | null>;
	/**
	 * Declare the assets `owner` needs right now (replacing its earlier list;
	 * an empty list releases it). They are never evicted while declared; see
	 * {@link AudioDecodeCache}.
	 */
	retain?(owner: object, assets: readonly AssetRef[], sampleRate?: number): void;
}

/** Options of {@link AudioDecodeCache}. */
export interface AudioDecodeCacheOptions {
	/** Source of asset bytes (the editor's loader). `loadBlob` is preferred (an inserted `File` is never copied). */
	assets: AssetLoader;
	/** Memory cap in bytes of decoded samples. Default {@link DEFAULT_AUDIO_CACHE_BYTES}. */
	maxBytes?: number;
	/** Largest encoded asset read, in bytes. Default {@link MAX_AUDIO_ASSET_BYTES}. */
	maxAssetBytes?: number;
	/** Rate buffers are converted to when `get`/`peek` name none. Default {@link DEFAULT_AUDIO_SAMPLE_RATE}. */
	sampleRate?: number;
	/** Called once per asset that cannot be decoded or held (it plays as silence). Default `console.warn`. */
	onWarning?: (assetId: string, message: string) => void;
}

/** Counters of an {@link AudioDecodeCache}. */
export interface AudioDecodeCacheStats {
	/** Decoded buffers held. */
	entries: number;
	/** Their size in bytes (samples × channels × 4). */
	bytes: number;
	/** Their total length in seconds. */
	seconds: number;
	/** Decodes run so far (a buffer evicted and asked for again decodes again). */
	decodes: number;
	/** Buffers evicted to stay under the cap. */
	evictions: number;
	/** Decoded buffers dropped because the retained ones left no room under the cap (they play as silence). */
	refused: number;
	/** Asset ids held, least recently used first. */
	assetIds: string[];
}

interface Entry {
	readonly assetId: string;
	readonly key: string;
	promise: Promise<AudioBuffer | null>;
	buffer: AudioBuffer | null | undefined;
	bytes: number;
	/** Dropped for lack of room under the cap; decoded again once the retained set changes. */
	refused: boolean;
}

function keyOf(asset: AssetRef): string {
	return `${asset.id}\u0000${asset.src}\u0000${asset.mime}\u0000${asset.sha256 ?? ''}`;
}

function bufferBytes(buffer: AudioBuffer): number {
	return buffer.length * buffer.numberOfChannels * 4;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Decode the primary audio track of `blob` (an audio file, or a video file
 * with sound) into one `AudioBuffer`. Sample `i` holds media time `i /
 * sampleRate`: each decoded chunk is written at `round(timestamp × rate)`
 * (parts before 0 dropped). With `sampleRate` (the rate of the context that
 * plays it) a track at another rate is converted once here with a
 * band-limited sinc filter ({@link resampleChannels}); Web Audio would
 * otherwise convert it on every playback by linear interpolation, which
 * dulls everything above about 10 kHz (-1.5 dB at 10 kHz, -4 dB at 18 kHz
 * for 44.1 kHz in a 48 kHz mix). Without `sampleRate` the buffer keeps the
 * track's own rate (Opus is always 48 kHz).
 * @throws Error when the file has no audio track, the codec cannot be decoded, or decoding fails.
 */
export async function decodeAudioBlob(blob: Blob, sampleRate?: number, maxBytes?: number): Promise<AudioBuffer> {
	if (sampleRate !== undefined && !(Number.isInteger(sampleRate) && sampleRate >= 3000 && sampleRate <= 768_000)) throw new RangeError(`decodeAudioBlob: sampleRate must be an integer in 3000..768000, got ${sampleRate}`);
	const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
	try {
		let format: unknown = null;
		try {
			format = await input.getFormat();
		} catch {
			format = null;
		}
		if (format === null) throw new Error('it is not a media file this library reads');
		const track = await input.getPrimaryAudioTrack();
		if (!track) throw new Error('it has no audio track');
		if (!(await track.canDecode())) throw new Error(`this browser cannot decode its "${track.codec ?? 'unknown'}" audio`);
		const trackRate = await track.getSampleRate();
		const numChannels = Math.max(1, await track.getNumberOfChannels());
		const duration = await track.computeDuration();
		const maxOutputBytes = maxBytes === undefined ? Infinity : sampleRate !== undefined && trackRate > sampleRate ? Math.ceil(maxBytes * (trackRate / sampleRate)) : maxBytes;
		const maxSamples = maxOutputBytes === Infinity ? Infinity : Math.floor(maxOutputBytes / (numChannels * 4));
		let length = Math.max(1, Math.ceil(duration * trackRate));
		if (length > maxSamples) {
			throw new Error(`its decoded audio (${Math.ceil((length * numChannels * 4) / (1024 * 1024))} MB) is larger than the ${Math.floor((maxBytes as number) / (1024 * 1024))} MB audio cache`);
		}
		let output = new AudioBuffer({ length, numberOfChannels: numChannels, sampleRate: trackRate });
		let written = 0;
		let grew = false;
		const sink = new AudioBufferSink(track);
		for await (const wrapped of sink.buffers()) {
			const chunk = wrapped.buffer;
			let at = Math.round(wrapped.timestamp * trackRate);
			let skip = 0;
			if (at < 0) {
				skip = -at;
				at = 0;
			}
			const count = chunk.length - skip;
			if (count <= 0) continue;
			if (at + count > maxSamples) {
				throw new Error(`its decoded audio (${Math.ceil(((at + count) * numChannels * 4) / (1024 * 1024))} MB) is larger than the ${Math.floor((maxBytes as number) / (1024 * 1024))} MB audio cache`);
			}
			if (at + count > length) {
				// The container under-reported the duration: grow exponentially to avoid O(N^2) copies.
				const nextLength = Math.min(maxSamples, Math.max(at + count, length * 2));
				const grown = new AudioBuffer({ length: nextLength, numberOfChannels: output.numberOfChannels, sampleRate: trackRate });
				for (let c = 0; c < output.numberOfChannels; c++) grown.copyToChannel(output.getChannelData(c), c);
				output = grown;
				length = nextLength;
				grew = true;
			}
			for (let c = 0; c < output.numberOfChannels; c++) {
				const source = chunk.getChannelData(Math.min(c, chunk.numberOfChannels - 1));
				output.copyToChannel(skip > 0 ? source.subarray(skip) : source, c, at);
			}
			written = Math.max(written, at + count);
		}
		if (written === 0) throw new Error('it has no audio samples');
		if (grew && written < output.length) {
			const trimmed = new AudioBuffer({ length: written, numberOfChannels: output.numberOfChannels, sampleRate: trackRate });
			for (let c = 0; c < output.numberOfChannels; c++) trimmed.copyToChannel(output.getChannelData(c).subarray(0, written), c);
			output = trimmed;
		}
		if (sampleRate === undefined || sampleRate === trackRate) return output;
		const source: Float32Array[] = [];
		for (let c = 0; c < output.numberOfChannels; c++) source.push(output.getChannelData(c));
		const converted = await resampleChannels(source, trackRate, sampleRate);
		const resampled = new AudioBuffer({ length: Math.max(1, (converted[0] as Float32Array).length), numberOfChannels: converted.length, sampleRate });
		converted.forEach((data, c) => resampled.copyToChannel(data as Float32Array<ArrayBuffer>, c));
		return resampled;
	} finally {
		input.dispose();
	}
}

/**
 * Decoded audio per asset (CF-304), shared by the preview player and the
 * offline mix. Each asset is decoded with mediabunny (`Input` +
 * `AudioBufferSink`, see {@link decodeAudioBlob}) and converted to the
 * requested rate (default {@link DEFAULT_AUDIO_SAMPLE_RATE}) once; buffers are
 * keyed by asset and rate. A video asset gives its audio track. Concurrent
 * requests share one decode, and decodes run one at a time, so at most one
 * buffer being decoded exists outside the cap.
 *
 * **Memory cap**: decoded samples held are at most `maxBytes` (default
 * {@link DEFAULT_AUDIO_CACHE_BYTES}, counted as `length × channels × 4`
 * bytes). To make room, buffers no owner retains ({@link retain}) go first,
 * least recently used first (a later request decodes them again). Retained
 * buffers are never evicted: when the retained ones leave no room for a new
 * buffer, the new one is dropped and plays as silence with one warning (the
 * player retains the assets of the document it plays, and the offline mix
 * those it mixes, so a document whose audio exceeds the cap keeps a stable
 * set audible instead of decoding the same files again on every edit or
 * seek). A dropped buffer is tried again when the retained set changes. A
 * single asset larger than the cap is never kept (silence, one warning).
 * Buffers already handed to Web Audio stay valid after eviction (the cache
 * only drops its reference).
 *
 * **Errors**: a missing asset, unreadable bytes, a file without audio, a
 * codec this browser cannot decode or a decode error resolve `null`
 * (silence, never a rejection) and warn once per asset (`onWarning`, default
 * `console.warn` prefixed `[canvasforge/video]`).
 */
export class AudioDecodeCache implements AudioBufferProvider {
	/** Entries by `<assetId>@<rate>`, least recently used first. */
	private readonly entries = new Map<string, Entry>();
	private readonly warned = new Set<string>();
	private readonly retained = new Map<object, Set<string>>();
	private readonly maxBytes: number;
	private readonly maxAssetBytes: number;
	private readonly sampleRate: number;
	private queue: Promise<unknown> = Promise.resolve();
	private decodes = 0;
	private evictions = 0;
	private refusals = 0;
	private destroyed = false;

	constructor(private readonly options: AudioDecodeCacheOptions) {
		const max = options.maxBytes ?? DEFAULT_AUDIO_CACHE_BYTES;
		if (!(max > 0)) throw new RangeError(`AudioDecodeCache: maxBytes must be > 0, got ${max}`);
		this.maxBytes = max;
		const asset = options.maxAssetBytes ?? MAX_AUDIO_ASSET_BYTES;
		if (!(asset > 0)) throw new RangeError(`AudioDecodeCache: maxAssetBytes must be > 0, got ${asset}`);
		this.maxAssetBytes = asset;
		this.sampleRate = checkRate(options.sampleRate ?? DEFAULT_AUDIO_SAMPLE_RATE, 'AudioDecodeCache');
	}

	private rateOf(sampleRate: number | undefined): number {
		return sampleRate === undefined ? this.sampleRate : checkRate(sampleRate, 'AudioDecodeCache');
	}

	private warn(assetId: string, message: string): void {
		if (this.warned.has(assetId)) return;
		this.warned.add(assetId);
		const text = `audio of asset "${assetId}" is silent: ${message}`;
		if (this.options.onWarning) this.options.onWarning(assetId, text);
		else console.warn(`[canvasforge/video] ${text}`);
	}

	/** Mark `slot` most recently used. */
	private touch(slot: string, entry: Entry): void {
		this.entries.delete(slot);
		this.entries.set(slot, entry);
	}

	private isRetained(slot: string): boolean {
		for (const slots of this.retained.values()) if (slots.has(slot)) return true;
		return false;
	}

	/** Bytes held by decoded buffers other than `except`. */
	private heldBytes(except: string): number {
		let total = 0;
		for (const [slot, entry] of this.entries) if (slot !== except) total += entry.bytes;
		return total;
	}

	/** Make room for `bytes` more under the cap, dropping least recently used buffers nobody retains (never `keep`). Whether it fits. */
	private makeRoom(keep: string, bytes: number): boolean {
		for (const [slot, entry] of [...this.entries]) {
			if (this.heldBytes(keep) + bytes <= this.maxBytes) return true;
			if (slot === keep || !entry.buffer || this.isRetained(slot)) continue;
			this.entries.delete(slot);
			this.evictions++;
		}
		return this.heldBytes(keep) + bytes <= this.maxBytes;
	}

	retain(owner: object, assets: readonly AssetRef[], sampleRate?: number): void {
		const rate = this.rateOf(sampleRate);
		const slots = new Set(assets.map((asset) => slotOf(asset.id, rate)));
		const before = this.retained.get(owner);
		if (slots.size === 0) this.retained.delete(owner);
		else this.retained.set(owner, slots);
		const same = before !== undefined && before.size === slots.size && [...slots].every((slot) => before.has(slot));
		if (same || (before === undefined && slots.size === 0)) return;
		// The retained set changed: buffers dropped for lack of room may fit now.
		for (const [slot, entry] of [...this.entries]) if (entry.refused) this.entries.delete(slot);
	}

	peek(asset: AssetRef, sampleRate?: number): AudioBuffer | null | undefined {
		const slot = slotOf(asset.id, this.rateOf(sampleRate));
		const entry = this.entries.get(slot);
		if (!entry || entry.key !== keyOf(asset)) return undefined;
		if (entry.buffer !== undefined) this.touch(slot, entry);
		return entry.buffer;
	}

	get(asset: AssetRef, sampleRate?: number): Promise<AudioBuffer | null> {
		if (this.destroyed) return Promise.resolve(null);
		const rate = this.rateOf(sampleRate);
		const slot = slotOf(asset.id, rate);
		const key = keyOf(asset);
		const existing = this.entries.get(slot);
		if (existing && existing.key === key) {
			this.touch(slot, existing);
			return existing.promise;
		}
		if (existing) this.entries.delete(slot);
		const entry: Entry = { assetId: asset.id, key, promise: Promise.resolve(null), buffer: undefined, bytes: 0, refused: false };
		// One decode at a time: a decode's buffer exists outside the cap only while it runs.
		const run = this.queue.then(() => (this.entries.get(slot) === entry && !this.destroyed ? this.decode(asset, rate) : null));
		this.queue = run.catch(() => undefined);
		entry.promise = run.then(
			(buffer) => {
				if (this.entries.get(slot) !== entry) return buffer;
				if (buffer && bufferBytes(buffer) > this.maxBytes) {
					entry.buffer = null;
					entry.bytes = 0;
					this.warn(asset.id, `its decoded audio (${Math.ceil(bufferBytes(buffer) / (1024 * 1024))} MB) is larger than the ${Math.floor(this.maxBytes / (1024 * 1024))} MB audio cache`);
					return null;
				}
				if (buffer && !this.makeRoom(slot, bufferBytes(buffer))) {
					entry.buffer = null;
					entry.refused = true;
					this.refusals++;
					this.warn(asset.id, `the ${Math.floor(this.maxBytes / (1024 * 1024))} MB audio cache is full with other audio in use (${Math.ceil(this.heldBytes(slot) / (1024 * 1024))} MB)`);
					return null;
				}
				entry.buffer = buffer;
				entry.bytes = buffer ? bufferBytes(buffer) : 0;
				return buffer;
			},
			(error: unknown) => {
				// decode() never rejects; this is a safety net.
				entry.buffer = null;
				this.warn(asset.id, messageOf(error));
				return null;
			}
		);
		this.entries.set(slot, entry);
		return entry.promise;
	}

	private async decode(asset: AssetRef, sampleRate: number): Promise<AudioBuffer | null> {
		if (asset.kind !== 'audio' && asset.kind !== 'video') {
			this.warn(asset.id, `it is a ${asset.kind} asset`);
			return null;
		}
		let blob: Blob;
		try {
			const loader = this.options.assets;
			blob = loader.loadBlob ? await loader.loadBlob(asset) : bytesToBlob(await loader.loadBytes(asset), asset.mime || 'application/octet-stream');
		} catch (error) {
			this.warn(asset.id, `its bytes could not be loaded: ${messageOf(error)}`);
			return null;
		}
		if (blob.size > this.maxAssetBytes) {
			this.warn(asset.id, `it is ${Math.ceil(blob.size / (1024 * 1024))} MB, larger than the ${Math.floor(this.maxAssetBytes / (1024 * 1024))} MB this cache reads`);
			return null;
		}
		this.decodes++;
		try {
			return await decodeAudioBlob(blob, sampleRate, this.maxBytes);
		} catch (error) {
			this.warn(asset.id, messageOf(error));
			return null;
		}
	}

	/** Counters (tests and diagnostics). */
	stats(): AudioDecodeCacheStats {
		let bytes = 0;
		let seconds = 0;
		const assetIds: string[] = [];
		for (const entry of this.entries.values()) {
			if (!entry.buffer) continue;
			bytes += entry.bytes;
			seconds += entry.buffer.duration;
			assetIds.push(entry.assetId);
		}
		return { entries: assetIds.length, bytes, seconds, decodes: this.decodes, evictions: this.evictions, refused: this.refusals, assetIds };
	}

	/** Drop every buffer (decodes in flight finish and are dropped). Later `get`s decode again. */
	clear(): void {
		this.entries.clear();
		this.warned.clear();
	}

	/** Drop everything; later `get`s resolve `null`. */
	destroy(): void {
		this.destroyed = true;
		this.entries.clear();
		this.retained.clear();
	}
}

function slotOf(assetId: string, sampleRate: number): string {
	return `${assetId}@${sampleRate}`;
}

function checkRate(sampleRate: number, where: string): number {
	if (!(Number.isInteger(sampleRate) && sampleRate >= 3000 && sampleRate <= 768_000)) throw new RangeError(`${where}: sampleRate must be an integer in 3000..768000, got ${sampleRate}`);
	return sampleRate;
}
