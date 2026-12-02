import { BUNDLE_LIMITS, type BundleLimits } from '@canvasforge/core';
import { RenderError } from './errors.js';

/**
 * Limits of one render (plan section 2.12). Video and image sizes apply in
 * either orientation: the long side of the output must fit the long side of
 * the limit and the short side the short side, so a 1080 x 1920 portrait
 * video fits the 1920 x 1080 default.
 */
export interface RenderLimits {
	/** Long side x short side of a video, px. Default 1920 x 1080. */
	maxVideoWidth: number;
	maxVideoHeight: number;
	/** Long side x short side of an image, px, checked for both the document size (Chrome draws the frame at it) and the output size after `scale`. Default 3840 x 2160. */
	maxImageWidth: number;
	maxImageHeight: number;
	/** Highest video frame rate (software rendering on CPU). Default 30. */
	maxFps: number;
	/** Longest video, ms. Default 180,000 (3 min). */
	maxDurationMs: number;
	/** Largest bundle, bytes, and largest sum of its unpacked entries. Default 150 MiB (core `BUNDLE_LIMITS.maxExpandedBytes`). */
	maxBundleBytes: number;
	/** Wall-clock budget of one render, ms; past it the render is aborted with `timeout`. Default 900,000 (15 min). */
	maxWallClockMs: number;
	/** Most zip entries of a bundle. Default 2,000 (core `BUNDLE_LIMITS.maxEntries`). */
	maxEntries: number;
	/** Largest single asset file, bytes. Default 100 MiB (core `maxEntryBytes`). */
	maxAssetBytes: number;
	/** Largest `document.json`, bytes. Default 16 MiB. */
	maxDocumentBytes: number;
	/** Most nodes of the document. Default 10,000. */
	maxNodes: number;
	/** Most keyframes of the document. Default 100,000. */
	maxKeyframes: number;
	/** Most characters of text over all text nodes, also after template values are applied. Default 1,000,000. */
	maxTextLength: number;
	/** Most entries of `document.assets`. Default 2,000. */
	maxAssets: number;
	/** Most scenes. Default 2,000 (the schema's maximum). */
	maxScenes: number;
	/** Most clips over all audio tracks (each is a sound source of the mix). Default 5,000 (core `maxAudioClips`). */
	maxAudioClips: number;
	/** Longest side of an image asset, px, read from its header before anything decodes it. Default 16,384. */
	maxAssetSide: number;
	/** Most pixels of an image asset, read from its header. Default 40,000,000. */
	maxAssetPixels: number;
	/** Largest font file, bytes. Default 32 MiB. */
	maxFontBytes: number;
	/** Long side x short side of a video asset, px (either orientation), declared or probed, checked before FFmpeg decodes it. Default 3840 x 2160. */
	maxSourceVideoWidth: number;
	maxSourceVideoHeight: number;
	/** Longest video asset, ms, declared or probed, checked before FFmpeg decodes it; the transcode stops a second past it. Default 1,800,000 (30 min). */
	maxSourceVideoDurationMs: number;
	/** Longest audio asset, ms, declared or probed (a probe must report one), checked before Chrome or the audio mix start. Default 1,800,000 (30 min). */
	maxSourceAudioDurationMs: number;
}

/** The default limits (plan section 2.12). */
export const DEFAULT_RENDER_LIMITS: Readonly<RenderLimits> = Object.freeze({
	maxVideoWidth: 1920,
	maxVideoHeight: 1080,
	maxImageWidth: 3840,
	maxImageHeight: 2160,
	maxFps: 30,
	maxDurationMs: 180_000,
	maxBundleBytes: 150 * 1024 * 1024,
	maxWallClockMs: 15 * 60 * 1000,
	maxEntries: BUNDLE_LIMITS.maxEntries,
	maxAssetBytes: BUNDLE_LIMITS.maxEntryBytes,
	maxDocumentBytes: BUNDLE_LIMITS.maxDocumentBytes,
	maxNodes: BUNDLE_LIMITS.maxNodes,
	maxKeyframes: BUNDLE_LIMITS.maxKeyframes,
	maxTextLength: BUNDLE_LIMITS.maxTextLength,
	maxAssets: BUNDLE_LIMITS.maxAssets,
	maxScenes: BUNDLE_LIMITS.maxScenes,
	maxAudioClips: BUNDLE_LIMITS.maxAudioClips,
	maxAssetSide: BUNDLE_LIMITS.maxAssetSide,
	maxAssetPixels: BUNDLE_LIMITS.maxAssetPixels,
	maxFontBytes: BUNDLE_LIMITS.maxFontBytes,
	maxSourceVideoWidth: 3840,
	maxSourceVideoHeight: 2160,
	maxSourceVideoDurationMs: 30 * 60 * 1000,
	maxSourceAudioDurationMs: 30 * 60 * 1000
});

const LIMIT_KEYS = Object.keys(DEFAULT_RENDER_LIMITS) as (keyof RenderLimits)[];

/**
 * The defaults with `overrides` applied. Every override must be a positive
 * finite number (`maxFps`, the sizes and `maxBundleBytes` whole numbers).
 * @throws RenderError `invalid_options`
 */
export function resolveLimits(overrides: Partial<RenderLimits> | undefined): RenderLimits {
	const limits: RenderLimits = { ...DEFAULT_RENDER_LIMITS };
	if (overrides === undefined) return limits;
	if (overrides === null || typeof overrides !== 'object') throw new RenderError('invalid_options', 'limits must be an object');
	for (const [key, value] of Object.entries(overrides)) {
		if (value === undefined) continue;
		if (!LIMIT_KEYS.includes(key as keyof RenderLimits)) throw new RenderError('invalid_options', `unknown limit ${JSON.stringify(key)}`);
		const whole = key !== 'maxDurationMs' && key !== 'maxWallClockMs' && key !== 'maxSourceVideoDurationMs' && key !== 'maxSourceAudioDurationMs';
		if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || (whole && !Number.isInteger(value))) {
			throw new RenderError('invalid_options', `limit ${key} must be a positive ${whole ? 'whole ' : ''}number, got ${String(value)}`);
		}
		limits[key as keyof RenderLimits] = value;
	}
	return limits;
}

/**
 * Throw `limit_exceeded` unless `width` x `height` fits `maxLong` x `maxShort`
 * in either orientation.
 */
export function assertFits(width: number, height: number, maxLong: number, maxShort: number, limit: keyof RenderLimits, what: string): void {
	const long = Math.max(width, height);
	const short = Math.min(width, height);
	const capLong = Math.max(maxLong, maxShort);
	const capShort = Math.min(maxLong, maxShort);
	if (long > capLong || short > capShort) {
		throw new RenderError('limit_exceeded', `${what} is ${width} x ${height} px; the limit is ${capLong} x ${capShort} px (either orientation)`, { limit });
	}
}

/** The core `unpackBundle` / `assertDocumentLimits` limits of a render. */
export function bundleLimits(limits: RenderLimits): Partial<BundleLimits> {
	return {
		maxExpandedBytes: limits.maxBundleBytes,
		maxEntries: limits.maxEntries,
		maxEntryBytes: limits.maxAssetBytes,
		maxDocumentBytes: limits.maxDocumentBytes,
		maxNodes: limits.maxNodes,
		maxKeyframes: limits.maxKeyframes,
		maxTextLength: limits.maxTextLength,
		maxAssets: limits.maxAssets,
		maxScenes: limits.maxScenes,
		maxAudioClips: limits.maxAudioClips,
		maxAssetSide: limits.maxAssetSide,
		maxAssetPixels: limits.maxAssetPixels,
		maxFontBytes: limits.maxFontBytes
	};
}

/** The render limit behind a core bundle limit (`maxExpandedBytes` and the compression ratio are the bundle size). */
export function renderLimitOf(limit: keyof BundleLimits | undefined): keyof RenderLimits {
	switch (limit) {
		case 'maxEntries':
		case 'maxDocumentBytes':
		case 'maxNodes':
		case 'maxKeyframes':
		case 'maxTextLength':
		case 'maxAssets':
		case 'maxScenes':
		case 'maxAudioClips':
		case 'maxAssetSide':
		case 'maxAssetPixels':
		case 'maxFontBytes':
			return limit;
		case 'maxEntryBytes':
			return 'maxAssetBytes';
		default:
			return 'maxBundleBytes';
	}
}
