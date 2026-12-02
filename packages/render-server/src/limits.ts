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
	maxWallClockMs: 15 * 60 * 1000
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
		const whole = key !== 'maxDurationMs' && key !== 'maxWallClockMs';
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
