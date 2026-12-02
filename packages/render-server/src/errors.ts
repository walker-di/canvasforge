import type { BundleErrorCode, ValidationIssue } from '@canvasforge/core';
import type { RenderLimits } from './limits.js';

/**
 * Why `renderBundle` failed. Stable strings, safe to show to API clients:
 *
 * - `invalid_options`: the input or output options are malformed.
 * - `bundle_rejected`: the bundle is not a valid self-contained `.cfz`
 *   (`bundleCode` holds core's `BundleError` code; `issues` the details).
 * - `invalid_variables`: a template value does not fit its variable.
 * - `limit_exceeded`: a limit was passed (`limit` names it).
 * - `unknown_scene`: `sceneId` is not in the document.
 * - `missing_fonts`: text (SVG, PDF) or a canvas font (video, image) needs a
 *   font the bundle does not carry in a usable format (`families`).
 * - `transcode_failed`: FFmpeg could not transcode or probe a video asset.
 * - `render_failed`: the exporter, HyperFrames or the encoder failed.
 * - `timeout`: the wall-clock limit (`maxWallClockMs`) ran out.
 * - `aborted`: the caller's signal aborted the render.
 */
export type RenderErrorCode =
	| 'invalid_options'
	| 'bundle_rejected'
	| 'invalid_variables'
	| 'limit_exceeded'
	| 'unknown_scene'
	| 'missing_fonts'
	| 'transcode_failed'
	| 'render_failed'
	| 'timeout'
	| 'aborted';

/** Extra fields of a {@link RenderError}. */
export interface RenderErrorDetails {
	/** The limit that was passed (`limit_exceeded`). */
	limit?: keyof RenderLimits;
	/** core `BundleError` code (`bundle_rejected`). */
	bundleCode?: BundleErrorCode;
	/** Per-field details (`bundle_rejected`, `invalid_options`). */
	issues?: ValidationIssue[];
	/** Font families without a usable file (`missing_fonts`). */
	families?: string[];
	cause?: unknown;
}

/** The typed error `renderBundle` rejects with. `code` is stable; `message` is for people. */
export class RenderError extends Error {
	readonly code: RenderErrorCode;
	declare readonly limit?: keyof RenderLimits;
	declare readonly bundleCode?: BundleErrorCode;
	declare readonly issues?: ValidationIssue[];
	declare readonly families?: string[];

	constructor(code: RenderErrorCode, message: string, details: RenderErrorDetails = {}) {
		super(message, details.cause === undefined ? undefined : { cause: details.cause });
		this.name = 'RenderError';
		this.code = code;
		if (details.limit !== undefined) this.limit = details.limit;
		if (details.bundleCode !== undefined) this.bundleCode = details.bundleCode;
		if (details.issues !== undefined) this.issues = details.issues;
		if (details.families !== undefined) this.families = details.families;
	}

	/** A JSON-safe summary (what the HTTP server reports): code, message and the defined detail fields. */
	toJSON(): { code: RenderErrorCode; message: string; limit?: string; bundleCode?: string; issues?: ValidationIssue[]; families?: string[] } {
		return {
			code: this.code,
			message: this.message,
			...(this.limit !== undefined ? { limit: this.limit } : {}),
			...(this.bundleCode !== undefined ? { bundleCode: this.bundleCode } : {}),
			...(this.issues !== undefined ? { issues: this.issues.slice(0, 50) } : {}),
			...(this.families !== undefined ? { families: this.families } : {})
		};
	}
}
