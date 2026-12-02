/**
 * Frame-time stand-ins for third-party code inside the runtime bundle.
 *
 * scripts/build-hyperframes-runtime.ts rewrites every reference to
 * `performance.now`, `Date.now`, `Math.random`, `requestAnimationFrame` and
 * `cancelAnimationFrame` in bundled third-party modules (pixi.js,
 * pixi-filters, three, mediabunny and their dependencies, i.e. every file
 * under `node_modules/`) into the members of {@link __cfShim}, so in a
 * rendered project those libraries see:
 *
 * - `performance.now()` and `Date.now()`: the time of the frame being drawn
 *   (ms; `Date.now` adds the fixed epoch {@link SHIM_EPOCH_MS}), set by
 *   {@link setShimFrame} before each frame, 0 while loading. Pixi's
 *   `GCSystem` stamps textures with it; nothing it changes reaches a pixel.
 * - `Math.random()`: `mulberry32` (as in core) reseeded from the frame time before
 *   each frame, so the values a frame draws with do not depend on which
 *   frames were drawn before it (out-of-order seeks give the same pixels).
 * - `requestAnimationFrame(cb)`: an id; `cb` is never called. Pixi's system
 *   ticker (and with it the scheduler that runs texture GC) never ticks, and
 *   nothing in the bundle draws outside `renderAt`.
 * - `cancelAnimationFrame(id)`: nothing.
 *
 * CanvasForge's own code is not rewritten: it must not use these APIs at
 * all in render mode, which the guard in `guard.ts` enforces.
 */
/**
 * core's `mulberry32`, copied so this module imports nothing: every rewritten
 * third-party module imports it, and an import of core here would put zod,
 * immer and fflate (rewritten too) in an import cycle with it.
 */
function mulberry32(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let value = state;
		value = Math.imul(value ^ (value >>> 15), value | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

/** `Date.now()` of third-party code at frame time 0: 2026-01-01T00:00:00Z. */
export const SHIM_EPOCH_MS = 1_767_225_600_000;
/** Seed mixed with the frame time for `Math.random()`. */
export const SHIM_RANDOM_SEED = 0x5eed_c0de;

let frameMs = 0;
let random = mulberry32(SHIM_RANDOM_SEED);
let nextFrameId = 0;

/** How often bundled third-party code reached each stand-in (diagnostics and tests). */
export const shimCalls = { performanceNow: 0, dateNow: 0, random: 0, requestAnimationFrame: 0, cancelAnimationFrame: 0 };

/** Set the frame time (ms) third-party code sees, and reseed its `Math.random`. Called before each frame. */
export function setShimFrame(ms: number): void {
	frameMs = ms;
	random = mulberry32((SHIM_RANDOM_SEED ^ Math.round(ms)) >>> 0);
}

/** The stand-ins the build rewrites third-party references to (see the module comment). */
export const __cfShim = {
	performanceNow(): number {
		shimCalls.performanceNow++;
		return frameMs;
	},
	dateNow(): number {
		shimCalls.dateNow++;
		return SHIM_EPOCH_MS + Math.round(frameMs);
	},
	random(): number {
		shimCalls.random++;
		return random();
	},
	requestAnimationFrame(_callback: FrameRequestCallback): number {
		shimCalls.requestAnimationFrame++;
		return ++nextFrameId;
	},
	cancelAnimationFrame(_id: number): void {
		shimCalls.cancelAnimationFrame++;
	}
};
