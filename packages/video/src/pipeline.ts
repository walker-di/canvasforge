// The media pipeline of CF-303: a renderer-pixi `VideoFrameProvider` with a preview mode (<video>
// elements kept near the clock) and an exact mode (mediabunny decode, frame-exact).
import { VIDEO_FRAME_TOLERANCE_MS, type AssetRef, type CFDocument } from '@canvasforge/core';
import type { AssetLoader, Renderer, VideoFrame, VideoFrameProvider, VideoFrameRequest } from '@canvasforge/renderer-pixi';
import { TIMESTAMP_EPSILON_S, VideoDecodeSession, type DecodeCounters } from './decoder.js';

/** How the pipeline supplies frames: see {@link MediaPipeline}. */
export type MediaMode = 'preview' | 'exact';

/** The part of a core `TimelineClock` the preview mode reads. */
export interface MediaClock {
	readonly playing: boolean;
	/** Playback speed of the clock (multiplies each node's `playbackRate`). */
	readonly rate: number;
}

/**
 * Largest number of live decoders in the page (plan 2.3: hard cap of 2). The
 * cap is shared by every pipeline (a stage pipeline and an export's
 * rasterizer pipeline together never hold more than 2).
 */
export const MAX_LIVE_DECODERS = 2;
/** Default largest video asset (bytes) a pipeline reads: larger ones draw the placeholder with a warning. */
export const MAX_PIPELINE_ASSET_BYTES = 1024 * 1024 * 1024;
/** Default preview drift (ms) beyond which a playing `<video>` element is re-seeked to the clock (plan 2.6). */
export const PREVIEW_MAX_DRIFT_MS = 80;

/** Options of {@link createMediaPipeline}. */
export interface MediaPipelineOptions {
	/** The renderer to supply; the pipeline attaches itself with `renderer.setVideoProvider` and detaches on `destroy`. */
	renderer: Pick<Renderer, 'setVideoProvider' | 'videoProvider'>;
	/** Source of video asset bytes (the renderer's loader). */
	assets: AssetLoader;
	/** Playback state for preview mode. Without one, preview elements play whenever they are drawn. */
	clock?: MediaClock;
	/** Initial mode. Default `'exact'`. */
	mode?: MediaMode;
	/** Live decoders this pipeline may hold (LRU), 1 or 2. Default and maximum {@link MAX_LIVE_DECODERS}; the page-wide cap of {@link MAX_LIVE_DECODERS} applies on top. */
	maxDecoders?: number;
	/** Largest video asset read, in bytes; a larger one draws the placeholder with a warning. Default {@link MAX_PIPELINE_ASSET_BYTES} (1 GiB). */
	maxAssetBytes?: number;
	/** Preview re-seek threshold in ms. Default {@link PREVIEW_MAX_DRIFT_MS}. */
	maxDriftMs?: number;
	/** Called once per asset that cannot be drawn (missing, unreadable, unsupported codec, decode error). Default `console.warn`. */
	onWarning?: (assetId: string, message: string) => void;
}

/** Resource counters of a pipeline (see {@link MediaPipeline.stats}). */
export interface MediaPipelineStats {
	/** Open decode sessions of this pipeline (mediabunny input + WebCodecs decoder), at most `maxDecoders`. */
	liveDecoders: number;
	/** Asset ids of this pipeline's live decoders, least recently used first (an asset drawn by several nodes at different times may have two). */
	liveDecoderAssets: string[];
	/** Live decoders of every pipeline in the page, at most {@link MAX_LIVE_DECODERS}. */
	pageDecoders: number;
	/** Samples decoded so far (exact mode). */
	decodedSamples: number;
	/** Decoder (re)starts so far: each one seeks to a key frame. */
	decoderSeeks: number;
	/** Decoded `VideoFrame`s currently open: at most one look-ahead per live decoder between calls. */
	openFrames: number;
	/** `<video>` elements alive (preview mode). */
	previewElements: number;
	/** Preview re-seeks so far (`currentTime` set because of drift or a paused clock). */
	previewSeeks: number;
	/** Object URLs alive (one per asset with a preview element). */
	objectUrls: number;
	/** Video nodes with a decoded frame held in a canvas. */
	frames: number;
}

/** A failed video asset, as reported by {@link MediaPipeline.getErrors}. */
export interface MediaError {
	assetId: string;
	message: string;
}

/**
 * A renderer-pixi `VideoFrameProvider` (see {@link createMediaPipeline}).
 */
export interface MediaPipeline extends VideoFrameProvider {
	readonly mode: MediaMode;
	/**
	 * Switch mode; takes effect from the next render. Switching to exact pauses
	 * every preview element (they are kept for a quick resume); switching to
	 * preview closes this pipeline's decoders (frames already decoded stay).
	 */
	setMode(mode: MediaMode): void;
	/** Assets that draw as the placeholder, with the reason (one entry per asset). */
	getErrors(): MediaError[];
	/** Counters, for tests and diagnostics. */
	stats(): MediaPipelineStats;
	/** The preview `<video>` element of a node (tests and diagnostics; never attach it to a page or change it). */
	previewElement(nodeId: string): HTMLVideoElement | undefined;
	/** Detach from the renderer and release every element, decoder, frame and object URL. Idempotent. */
	destroy(): void;
}

interface NodeState {
	readonly nodeId: string;
	readonly assetId: string;
	/** Asset identity (id, src, mime, hash): a change releases the node's state. */
	readonly assetKey: string;
	failed: boolean;
	/** Exact mode: the decoded frame, drawn into a canvas (the `VideoFrame` itself is closed at once). */
	canvas: OffscreenCanvas | undefined;
	version: number;
	/** Media interval (s) the canvas shows: `[start, end)`. */
	shown: { start: number; end: number } | undefined;
	/** Preview mode. */
	element: HTMLVideoElement | undefined;
	elementVersion: number;
	elementTime: number;
	/** Target time (s) passed to the element's last seek (`NaN` once settled during playback). */
	elementSeekTarget: number;
	/** `readyState` at the last version change. */
	elementReady: number;
	/** Display size of the element's last frame with data (0 before it had any). */
	elementWidth: number;
	elementHeight: number;
	onElementError: (() => void) | undefined;
	onFrameCallbackId: number | undefined;
}

function assetKey(asset: AssetRef): string {
	return `${asset.id}\u0000${asset.src}\u0000${asset.mime}\u0000${asset.sha256 ?? ''}`;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** A Blob over `bytes` without copying them first (the Blob constructor copies once; only a shared buffer needs a copy before). */
export function bytesToBlob(bytes: Uint8Array, type: string): Blob {
	const part = bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes);
	return new Blob([part], { type });
}

/**
 * One decode session of a pipeline: a decoder over one asset with its own
 * forward position. An asset drawn by two nodes at different media times
 * gets two lanes (within the cap), so each node steps its own decoder
 * instead of both restarting from the key frame every frame.
 */
interface Lane {
	readonly owner: Pipeline;
	readonly assetId: string;
	readonly session: VideoDecodeSession;
	/** {@link tick} of the decode pass that last used it. */
	usedAt: number;
	closed: boolean;
}

/** Live lanes of every pipeline in the page, least recently used first (the cap is page-wide). */
const pool: Lane[] = [];
/**
 * Decode tasks of every pipeline run one at a time on this chain, so a
 * pipeline may close another pipeline's lane (to keep the page-wide cap)
 * without racing its decode.
 */
let sharedChain: Promise<void> = Promise.resolve();
/** Counts decode passes (any pipeline), to tell lanes used by the current pass. */
let tick = 0;

function touch(lane: Lane): void {
	const index = pool.indexOf(lane);
	if (index >= 0) pool.splice(index, 1);
	pool.push(lane);
}

function unpool(lane: Lane): void {
	const index = pool.indexOf(lane);
	if (index >= 0) pool.splice(index, 1);
}

/** Whether media second `seconds` is inside `shown` (`[start, end)`). */
function covers(shown: { start: number; end: number } | undefined, seconds: number): boolean {
	return shown !== undefined && seconds >= shown.start - TIMESTAMP_EPSILON_S && seconds < shown.end - TIMESTAMP_EPSILON_S;
}

class Pipeline implements MediaPipeline {
	private current: MediaMode;
	private destroyed = false;
	private readonly nodes = new Map<string, NodeState>();
	/** Bytes of each asset as a Blob (decoders and object URLs are made from it). */
	private readonly blobs = new Map<string, { key: string; promise: Promise<Blob>; blob: Blob | undefined }>();
	private readonly urls = new Map<string, { key: string; url: string }>();
	private readonly errors = new Map<string, string>();
	private readonly counters: DecodeCounters = { samples: 0, seeks: 0, open: 0 };
	private previewSeeks = 0;
	private readonly pending = new Set<Promise<unknown>>();
	private readonly maxDecoders: number;
	private readonly maxDriftMs: number;
	private readonly maxAssetBytes: number;

	constructor(private readonly options: MediaPipelineOptions) {
		this.current = options.mode ?? 'exact';
		const max = options.maxDecoders ?? MAX_LIVE_DECODERS;
		if (!Number.isInteger(max) || max < 1 || max > MAX_LIVE_DECODERS) {
			throw new RangeError(`createMediaPipeline: maxDecoders must be 1 or ${MAX_LIVE_DECODERS}, got ${max}`);
		}
		this.maxDecoders = max;
		const drift = options.maxDriftMs ?? PREVIEW_MAX_DRIFT_MS;
		if (!(drift >= 0) || !Number.isFinite(drift)) throw new RangeError(`createMediaPipeline: maxDriftMs must be a finite number >= 0, got ${drift}`);
		this.maxDriftMs = drift;
		const bytes = options.maxAssetBytes ?? MAX_PIPELINE_ASSET_BYTES;
		if (!(bytes > 0)) throw new RangeError(`createMediaPipeline: maxAssetBytes must be > 0, got ${bytes}`);
		this.maxAssetBytes = bytes;
	}

	/** This pipeline's lanes, least recently used first. */
	private lanes(assetId?: string): Lane[] {
		return pool.filter((lane) => lane.owner === this && (assetId === undefined || lane.assetId === assetId));
	}

	get mode(): MediaMode {
		return this.current;
	}

	setMode(mode: MediaMode): void {
		if (mode !== 'preview' && mode !== 'exact') throw new RangeError(`setMode: unknown mode ${JSON.stringify(mode)}`);
		const previous = this.current;
		this.current = mode;
		if (mode === 'exact') for (const state of this.nodes.values()) state.element?.pause();
		else if (previous !== 'preview' && this.lanes().length > 0) {
			// Playback draws <video> elements: free the decoders for others (an export, another pipeline).
			void this.enqueue(async () => {
				if (this.current === 'preview') for (const lane of this.lanes()) await this.closeLane(lane);
			});
		}
	}

	// ------------------------------------------------------------------ bookkeeping

	private track<T>(promise: Promise<T>): Promise<T> {
		this.pending.add(promise);
		void promise.then(
			() => this.pending.delete(promise),
			() => this.pending.delete(promise)
		);
		return promise;
	}

	/** Run `task` after every earlier decode task (decoders are used by one task at a time). Never rejects. */
	private enqueue(task: () => Promise<void>): Promise<void> {
		const run = sharedChain.then(task).catch((error: unknown) => {
			console.error('[canvasforge/video] unexpected pipeline error', error);
		});
		sharedChain = run;
		return this.track(run);
	}

	private fail(assetId: string, message: string): void {
		if (this.errors.has(assetId)) return;
		this.errors.set(assetId, message);
		const text = `video asset "${assetId}" draws as a placeholder: ${message}`;
		if (this.options.onWarning) this.options.onWarning(assetId, text);
		else console.warn(`[canvasforge/video] ${text}`);
	}

	private failNode(state: NodeState, message: string): void {
		state.failed = true;
		this.fail(state.assetId, message);
	}

	private blob(asset: AssetRef): Promise<Blob> {
		const key = assetKey(asset);
		const cached = this.blobs.get(asset.id);
		if (cached && cached.key === key) return cached.promise;
		const entry: { key: string; promise: Promise<Blob>; blob: Blob | undefined } = { key, promise: Promise.resolve(new Blob()), blob: undefined };
		const loader = this.options.assets;
		const type = asset.mime || 'video/webm';
		// A loader that has a Blob (an inserted File, a Blob table entry) hands it over as is: never read into memory here.
		const load: Promise<Blob> = loader.loadBlob ? loader.loadBlob(asset) : loader.loadBytes(asset).then((bytes) => bytesToBlob(bytes, type));
		entry.promise = this.track(
			load.then((blob) => {
				if (blob.size > this.maxAssetBytes) {
					throw new Error(`it is ${Math.ceil(blob.size / (1024 * 1024))} MB, larger than the ${Math.floor(this.maxAssetBytes / (1024 * 1024))} MB this pipeline reads`);
				}
				entry.blob = blob;
				return blob;
			})
		);
		entry.promise.catch(() => {
			if (this.blobs.get(asset.id) === entry) this.blobs.delete(asset.id);
		});
		this.blobs.set(asset.id, entry);
		return entry.promise;
	}

	/** Object URL of a loaded asset blob, `undefined` while it loads (the load is started). */
	private urlFor(asset: AssetRef, state: NodeState): string | undefined {
		const key = assetKey(asset);
		const existing = this.urls.get(asset.id);
		if (existing && existing.key === key) return existing.url;
		if (existing) {
			URL.revokeObjectURL(existing.url);
			this.urls.delete(asset.id);
		}
		const entry = this.blobs.get(asset.id);
		if (entry && entry.key === key && entry.blob) {
			const url = URL.createObjectURL(entry.blob);
			this.urls.set(asset.id, { key, url });
			return url;
		}
		this.blob(asset).catch((error: unknown) => {
			if (this.nodes.get(state.nodeId) === state) this.failNode(state, `its bytes could not be loaded: ${messageOf(error)}`);
		});
		return undefined;
	}

	private releaseElement(state: NodeState): void {
		const element = state.element;
		if (!element) return;
		state.element = undefined;
		state.elementWidth = 0;
		state.elementHeight = 0;
		state.elementTime = Number.NaN;
		state.elementSeekTarget = Number.NaN;
		state.elementReady = -1;
		if (state.onFrameCallbackId !== undefined && typeof element.cancelVideoFrameCallback === 'function') {
			element.cancelVideoFrameCallback(state.onFrameCallbackId);
		}
		state.onFrameCallbackId = undefined;
		if (state.onElementError) element.removeEventListener('error', state.onElementError);
		state.onElementError = undefined;
		element.pause();
		element.removeAttribute('src');
		element.load();
	}

	private releaseNode(state: NodeState): void {
		this.releaseElement(state);
		if (state.canvas) {
			state.canvas.width = 0;
			state.canvas.height = 0;
		}
		state.canvas = undefined;
		state.shown = undefined;
		this.nodes.delete(state.nodeId);
	}

	/** Release blobs, object URLs and decoders of assets no node uses any more. */
	private releaseUnusedAssets(): void {
		const used = new Set<string>();
		const withElement = new Set<string>();
		for (const state of this.nodes.values()) {
			used.add(state.assetId);
			if (state.element) withElement.add(state.assetId);
		}
		for (const [id, entry] of [...this.urls]) {
			if (withElement.has(id)) continue;
			URL.revokeObjectURL(entry.url);
			this.urls.delete(id);
		}
		const laned = new Set(this.lanes().map((lane) => lane.assetId));
		for (const id of [...this.blobs.keys()]) if (!used.has(id) && !laned.has(id)) this.blobs.delete(id);
		const stale = [...laned].filter((id) => !used.has(id));
		if (stale.length > 0) {
			void this.enqueue(async () => {
				for (const id of stale) {
					// A node may have started using it again in the meantime.
					if ([...this.nodes.values()].some((state) => state.assetId === id)) continue;
					await this.closeAsset(id);
					if (![...this.nodes.values()].some((state) => state.assetId === id)) this.blobs.delete(id);
				}
			});
		}
	}

	// ------------------------------------------------------------------ provider

	prepare(requests: readonly VideoFrameRequest[], _doc: CFDocument): Promise<void> {
		if (this.destroyed) return Promise.resolve();
		const wanted = new Map<string, VideoFrameRequest>();
		for (const request of requests) wanted.set(request.nodeId, request);
		for (const state of [...this.nodes.values()]) {
			const request = wanted.get(state.nodeId);
			if (!request || request.node.assetId !== state.assetId || (request.asset !== undefined && assetKey(request.asset) !== state.assetKey)) {
				this.releaseNode(state);
			}
		}
		for (const request of wanted.values()) {
			if (this.nodes.has(request.nodeId)) continue;
			const state: NodeState = {
				nodeId: request.nodeId,
				assetId: request.node.assetId,
				assetKey: request.asset ? assetKey(request.asset) : '',
				failed: false,
				canvas: undefined,
				version: 0,
				shown: undefined,
				element: undefined,
				elementVersion: 0,
				elementTime: Number.NaN,
				elementSeekTarget: Number.NaN,
				elementReady: -1,
				elementWidth: 0,
				elementHeight: 0,
				onElementError: undefined,
				onFrameCallbackId: undefined
			};
			this.nodes.set(request.nodeId, state);
			const asset = request.asset;
			if (!asset) this.failNode(state, 'it is not in the document assets');
			else if (asset.kind !== 'video') this.failNode(state, `it is a ${asset.kind} asset, not a video`);
		}
		this.releaseUnusedAssets();
		const list = [...wanted.values()];
		if (this.current === 'preview') {
			this.syncPreview(list);
			return Promise.resolve();
		}
		for (const state of this.nodes.values()) state.element?.pause();
		return this.enqueue(() => this.decodeAll(list));
	}

	frame(nodeId: string): VideoFrame | undefined {
		const state = this.nodes.get(nodeId);
		if (!state || state.failed) return undefined;
		const element = state.element;
		if (this.current === 'preview' && element) {
			if (element.readyState >= 2 && element.videoWidth > 0 && element.videoHeight > 0) {
				state.elementWidth = element.videoWidth;
				state.elementHeight = element.videoHeight;
				return { resource: element, width: element.videoWidth, height: element.videoHeight, version: state.elementVersion };
			}
			// Seeking (readyState drops to HAVE_METADATA after every re-seek or loop wrap): the same
			// resource and version, so the renderer keeps the texture it uploaded last instead of
			// flashing the placeholder and rebuilding the texture.
			if (state.elementWidth > 0 && state.elementHeight > 0) {
				return { resource: element, width: state.elementWidth, height: state.elementHeight, version: state.elementVersion };
			}
		}
		const canvas = state.canvas;
		if (canvas && state.shown && canvas.width > 0 && canvas.height > 0) return { resource: canvas, width: canvas.width, height: canvas.height, version: state.version };
		return undefined;
	}

	async whenReady(): Promise<void> {
		while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
	}

	// ------------------------------------------------------------------ exact mode

	/** Close `lane`, which may belong to another pipeline (decode tasks of every pipeline share one chain). */
	private async closeLane(lane: Lane): Promise<void> {
		if (lane.closed) return;
		lane.closed = true;
		unpool(lane);
		await lane.session.close();
	}

	private async closeAsset(assetId: string): Promise<void> {
		for (const lane of this.lanes(assetId)) await this.closeLane(lane);
	}

	/**
	 * Open a new lane on `asset`, closing least recently used lanes to stay
	 * within both caps: preferably lanes this pass does not use (another
	 * pipeline's idle decoders first, by LRU order).
	 */
	private async openLane(asset: AssetRef): Promise<Lane> {
		const evictable = (candidates: Lane[]): Lane => (candidates.find((lane) => lane.usedAt !== tick) ?? candidates[0]) as Lane;
		while (this.lanes().length >= this.maxDecoders) await this.closeLane(evictable(this.lanes()));
		while (pool.length >= MAX_LIVE_DECODERS) await this.closeLane(evictable([...pool]));
		const blob = await this.blob(asset);
		const session = await VideoDecodeSession.open(assetKey(asset), blob, this.counters);
		if (this.destroyed) {
			await session.close();
			throw new Error('media pipeline destroyed');
		}
		const lane: Lane = { owner: this, assetId: asset.id, session, usedAt: tick, closed: false };
		pool.push(lane);
		return lane;
	}

	/**
	 * Decode the requests of one frame. Per asset, times are taken in
	 * ascending order. A time inside the frame another node of the same asset
	 * already holds is copied from that node's canvas (no decode). The other
	 * times are matched to lanes, highest first, each to the lane whose
	 * position is the latest one at or before it, so it steps forward. A time
	 * no lane can step to restarts a lane left over (from its key frame), else
	 * opens a new lane while the caps allow, else shares (restarts) one of the
	 * asset's lanes. So two nodes of one asset at different times each step
	 * their own decoder, and one node scrubbing backwards restarts its one
	 * decoder instead of opening another.
	 */
	private async decodeAll(requests: readonly VideoFrameRequest[]): Promise<void> {
		tick++;
		type Item = { request: VideoFrameRequest; state: NodeState; seconds: number };
		const groups = new Map<string, { asset: AssetRef; items: Item[] }>();
		for (const request of requests) {
			const state = this.nodes.get(request.nodeId);
			const asset = request.asset;
			if (!state || state.failed || !asset) continue;
			// Frame rule (core videoMediaTime): the last sample with timestamp <= mediaMs + VIDEO_FRAME_TOLERANCE_MS.
			const seconds = (request.mediaMs + VIDEO_FRAME_TOLERANCE_MS) / 1000;
			if (covers(state.shown, seconds)) continue;
			let group = groups.get(asset.id);
			if (!group) groups.set(asset.id, (group = { asset, items: [] }));
			group.items.push({ request, state, seconds });
		}
		// Lanes of every asset this pass decodes count as used, so one asset's second lane never evicts another's.
		for (const lane of this.lanes()) if (groups.has(lane.assetId)) lane.usedAt = tick;
		// Assets in id order, all nodes of one asset together, so two assets never take turns evicting each other mid-frame.
		for (const id of [...groups.keys()].sort()) {
			const { asset, items } = groups.get(id) as { asset: AssetRef; items: Item[] };
			items.sort((a, b) => a.seconds - b.seconds);
			const key = assetKey(asset);
			for (const lane of this.lanes(id)) if (lane.session.key !== key) await this.closeLane(lane);
			const free = this.lanes(id);
			const assigned = new Map<number, Lane>();
			const targets = [...new Set(items.filter((item) => !this.peerFrame(item.state, item.seconds)).map((item) => item.seconds))].sort((a, b) => b - a);
			for (const target of targets) {
				let best: Lane | undefined;
				for (const lane of free) {
					const position = lane.session.position;
					if (position !== undefined && position <= target + TIMESTAMP_EPSILON_S && (best === undefined || position > (best.session.position as number))) best = lane;
				}
				if (!best) continue;
				free.splice(free.indexOf(best), 1);
				best.usedAt = tick;
				assigned.set(target, best);
			}
			for (const { request, state, seconds } of items) {
				if (this.destroyed) return;
				if (this.nodes.get(request.nodeId) !== state || state.failed) continue;
				const peer = this.peerFrame(state, seconds);
				if (peer) {
					this.copyFrame(state, peer);
					continue;
				}
				try {
					let lane = assigned.get(seconds);
					if (!lane || lane.closed) {
						lane = free.shift();
						while (lane?.closed) lane = free.shift();
						if (!lane) {
							const own = this.lanes(id);
							const room = this.lanes().length < this.maxDecoders && (pool.length < MAX_LIVE_DECODERS || pool.some((other) => other.usedAt !== tick));
							lane = !room && own.length > 0 ? (own.find((candidate) => candidate.usedAt !== tick) ?? (own[0] as Lane)) : await this.openLane(asset);
						}
					}
					lane.usedAt = tick;
					touch(lane);
					const session = lane.session;
					const sample = await session.sampleAt(seconds);
					if (!sample) {
						this.failNode(state, 'it has no video frames');
						continue;
					}
					try {
						if (this.nodes.get(request.nodeId) !== state || this.destroyed) continue;
						const canvas = this.canvasFor(state, sample.displayWidth, sample.displayHeight);
						const context = canvas.getContext('2d');
						if (!context) throw new Error('no 2D canvas context');
						context.clearRect(0, 0, canvas.width, canvas.height);
						sample.draw(context, 0, 0);
						// Before the first sample (target earlier than its timestamp) the first frame shows.
						state.shown = { start: sample.timestamp <= seconds + TIMESTAMP_EPSILON_S ? sample.timestamp : -Infinity, end: session.nextTimestamp };
						state.version++;
					} finally {
						session.closeSample(sample);
					}
				} catch (error) {
					if (this.destroyed) return;
					this.failNode(state, messageOf(error));
					await this.closeAsset(id).catch(() => undefined);
				}
			}
		}
	}

	/** Another node of the same asset whose canvas holds the frame shown at `seconds`. */
	private peerFrame(state: NodeState, seconds: number): NodeState | undefined {
		for (const other of this.nodes.values()) {
			if (other !== state && other.assetId === state.assetId && other.assetKey === state.assetKey && !other.failed && other.canvas && covers(other.shown, seconds)) return other;
		}
		return undefined;
	}

	private canvasFor(state: NodeState, width: number, height: number): OffscreenCanvas {
		let canvas = state.canvas;
		if (!canvas) canvas = state.canvas = new OffscreenCanvas(width, height);
		else if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
		return canvas;
	}

	/** Show the frame `peer` (same asset) holds on `state`: a canvas copy, no decode. */
	private copyFrame(state: NodeState, peer: NodeState): void {
		const source = peer.canvas as OffscreenCanvas;
		const canvas = this.canvasFor(state, source.width, source.height);
		const context = canvas.getContext('2d');
		if (!context) return;
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.drawImage(source, 0, 0);
		state.shown = { ...(peer.shown as { start: number; end: number }) };
		state.version++;
	}

	// ------------------------------------------------------------------ preview mode

	private createElement(state: NodeState, url: string): HTMLVideoElement {
		const element = globalThis.document.createElement('video');
		element.muted = true;
		element.defaultMuted = true;
		element.playsInline = true;
		element.preload = 'auto';
		element.loop = false;
		element.disableRemotePlayback = true;
		const onError = (): void => {
			if (this.nodes.get(state.nodeId) === state) this.failNode(state, `the browser cannot play it (${element.error?.message || `media error ${element.error?.code ?? '?'}`})`);
		};
		element.addEventListener('error', onError);
		state.onElementError = onError;
		// A frame the element has actually presented is new pixels, also when it arrives after the
		// render that asked for it (Chromium on Linux can report HAVE_CURRENT_DATA before the
		// sought frame is presented, and uploading then gives a black texture).
		if (typeof element.requestVideoFrameCallback === 'function') {
			const onPresented = (): void => {
				if (this.destroyed || this.nodes.get(state.nodeId) !== state || (state.element !== undefined && state.element !== element)) return;
				state.elementVersion++;
				state.onFrameCallbackId = element.requestVideoFrameCallback(onPresented);
			};
			state.onFrameCallbackId = element.requestVideoFrameCallback(onPresented);
		}
		element.src = url;
		return element;
	}

	/**
	 * Keep one `<video>` element per drawn node near its media time: while the
	 * clock plays (and the node has not ended), the element plays at
	 * `playbackRate * clock.rate` and is re-seeked when it is more than
	 * `maxDriftMs` away; otherwise it is paused and seeked to the exact time.
	 */
	private syncPreview(requests: readonly VideoFrameRequest[]): void {
		const clock = this.options.clock;
		const playing = clock ? clock.playing : true;
		const clockRate = clock && Number.isFinite(clock.rate) && clock.rate > 0 ? clock.rate : 1;
		for (const request of requests) {
			const state = this.nodes.get(request.nodeId);
			const asset = request.asset;
			if (!state || state.failed || !asset) continue;
			if (!state.element) {
				const url = this.urlFor(asset, state);
				if (url === undefined) continue;
				state.element = this.createElement(state, url);
			}
			const element = state.element;
			const rate = Math.min(16, Math.max(0.0625, request.node.playbackRate * clockRate));
			if (element.playbackRate !== rate) element.playbackRate = rate;
			let targetS = Math.max(0, request.mediaMs / 1000);
			if (Number.isFinite(element.duration) && element.duration >= 0) {
				targetS = Math.min(targetS, element.duration);
			}
			const drift = Math.abs(element.currentTime - targetS) * 1000;
			// A held request (the incoming scene of a transition) is a still frame, like a paused clock.
			if (playing && !request.ended && request.held !== true) {
				const seekJump = Math.max(this.maxDriftMs * 3, 250);
				const jumpedWhileSeeking = !Number.isFinite(state.elementSeekTarget) || Math.abs(state.elementSeekTarget - targetS) * 1000 > seekJump;
				if (drift > this.maxDriftMs && (!element.seeking || jumpedWhileSeeking)) {
					element.currentTime = targetS;
					state.elementSeekTarget = targetS;
					this.previewSeeks++;
				} else if (!element.seeking) {
					state.elementSeekTarget = Number.NaN;
				}
				if (element.paused) element.play().catch(() => undefined);
			} else {
				if (!element.paused) element.pause();
				if (drift > 0.5 && state.elementSeekTarget !== targetS) {
					element.currentTime = targetS;
					state.elementSeekTarget = targetS;
					this.previewSeeks++;
				}
			}
			// New pixels when the element has data at a new time or more data (2 -> 4), never while it
			// seeks: readyState can stay at 2+ during a seek, before the sought frame exists.
			if (!element.seeking && element.readyState >= 2 && (element.currentTime !== state.elementTime || element.readyState !== state.elementReady)) {
				state.elementTime = element.currentTime;
				state.elementReady = element.readyState;
				state.elementVersion++;
			}
		}
	}

	// ------------------------------------------------------------------ public

	getErrors(): MediaError[] {
		return [...this.errors].map(([assetId, message]) => ({ assetId, message }));
	}

	stats(): MediaPipelineStats {
		let previewElements = 0;
		let frames = 0;
		for (const state of this.nodes.values()) {
			if (state.element) previewElements++;
			if (state.canvas && state.shown) frames++;
		}
		const lanes = this.lanes();
		return {
			liveDecoders: lanes.length,
			liveDecoderAssets: lanes.map((lane) => lane.assetId),
			pageDecoders: pool.length,
			decodedSamples: this.counters.samples,
			decoderSeeks: this.counters.seeks,
			openFrames: this.counters.open,
			previewElements,
			previewSeeks: this.previewSeeks,
			objectUrls: this.urls.size,
			frames
		};
	}

	previewElement(nodeId: string): HTMLVideoElement | undefined {
		return this.nodes.get(nodeId)?.element;
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		try {
			if (this.options.renderer.videoProvider() === this) this.options.renderer.setVideoProvider(null);
		} catch {
			// The renderer was destroyed first: nothing to detach.
		}
		for (const state of [...this.nodes.values()]) this.releaseNode(state);
		for (const entry of this.urls.values()) URL.revokeObjectURL(entry.url);
		this.urls.clear();
		this.blobs.clear();
		const lanes = this.lanes();
		for (const lane of lanes) {
			lane.closed = true;
			unpool(lane);
		}
		// Decode tasks still running stop at their next check; the sessions close after them.
		void this.track(sharedChain.then(() => Promise.allSettled(lanes.map((lane) => lane.session.close()))));
	}
}

/**
 * Create the media pipeline of a renderer (plan 2.6, CF-303) and attach it
 * with `renderer.setVideoProvider`.
 *
 * - **Exact mode** (export, scrubbing or editing while paused; the default):
 *   the renderer awaits each frame's videos. Each asset is opened with
 *   mediabunny (`Input` over the loader's bytes, `VideoSampleSink`); the
 *   sample at the node's media time (core `videoMediaTime`: the last sample
 *   whose timestamp is `<=` it) is drawn into a canvas per node, which the
 *   renderer uploads, and the `VideoFrame` is closed right after the copy.
 *   Decoders are cached per asset, at most 2 alive in the whole page
 *   ({@link MAX_LIVE_DECODERS}, shared by every pipeline; least recently used
 *   closed first); stepping forward reuses the running decoder (see
 *   `VideoDecodeSession`), so playing frame after frame decodes each frame
 *   once, also with two nodes of one asset (each gets its own decoder
 *   position, or a copy of the frame another node holds). Out-of-order
 *   requests give the same pixels as in-order ones.
 * - **Preview mode** (playback): one muted, inline `<video>` element per drawn
 *   node (created when the node is first drawn, from an object URL of the
 *   asset bytes; released with the URL when the node is no longer drawn),
 *   playing at the node's rate while the clock plays and re-seeked when it
 *   drifts more than 80 ms from the clock; paused and seeked when the clock
 *   is paused, or the request is `held` (the incoming scene of a
 *   transition). The renderer draws whatever frame the element shows; while
 *   the element seeks it keeps the frame it uploaded last. Until an element
 *   has data, the node's last exact frame (if any) is drawn. Elements are
 *   always muted: the audio graph (`createAudioPlayer`, CF-304) owns all sound.
 *
 * Missing assets, unreadable bytes, unsupported codecs and decode errors draw
 * the renderer's placeholder, with one warning per asset ({@link MediaPipeline.getErrors}).
 * Nothing reads the wall clock: preview elements follow the render calls.
 */
export function createMediaPipeline(options: MediaPipelineOptions): MediaPipeline {
	const pipeline = new Pipeline(options);
	options.renderer.setVideoProvider(pipeline);
	return pipeline;
}
