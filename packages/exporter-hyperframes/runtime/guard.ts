/**
 * RNF-03 determinism guard of the HyperFrames runtime (CF-401, plan section 2.9).
 *
 * In render mode the page's `requestAnimationFrame`, `Date.now`,
 * `performance.now` and `Math.random` are replaced by wrappers that throw a
 * {@link DeterminismError} naming the API when the direct caller is code of
 * this runtime bundle (CanvasForge library code: core, renderer-pixi, video,
 * renderer-3d and the runtime itself). Callers elsewhere (the HyperFrames
 * runtime, the page's own scripts, the browser) get the real API.
 *
 * "Library code" is decided from the caller's stack frame: V8's
 * `Error.captureStackTrace(holder, wrapper)` gives the frames above the
 * wrapper; builtin frames (`Array.map`, `String.replace`, … which have no
 * script URL) are skipped, and the call is library code when the first
 * script frame's URL is this module's own `import.meta.url` (the bundle is
 * one file). So handing a guarded function to a builtin
 * (`[0].map(Date.now)`) is caught like a direct call. Third-party code
 * bundled into the same file (pixi.js, three, mediabunny) never reaches the
 * wrappers: the build rewrites its references to the frame-time stand-ins of
 * `shim.ts`, so the only bundle code that can still call these globals is
 * CanvasForge's, and any such call fails the frame instead of drawing
 * something that depends on the wall clock or unseeded randomness.
 *
 * This file is excluded from scripts/check-determinism.ts by design: it is
 * the one place that reads and replaces those globals.
 */

/** The guarded APIs, as named in errors. */
export type GuardedApi = 'requestAnimationFrame' | 'Date.now' | 'performance.now' | 'Math.random';

/** Every guarded API. */
export const GUARDED_APIS: readonly GuardedApi[] = ['requestAnimationFrame', 'Date.now', 'performance.now', 'Math.random'];

/** Thrown when library code calls a guarded API in render mode. */
export class DeterminismError extends Error {
	readonly api: GuardedApi;
	/** The caller's stack frame, as V8 printed it. */
	readonly frame: string;

	constructor(api: GuardedApi, frame: string) {
		super(`CanvasForge determinism guard: ${api}() was called by CanvasForge library code in render mode (${frame.trim() || 'unknown caller'}); frames must depend only on the document and the frame time`);
		this.name = 'DeterminismError';
		this.api = api;
		this.frame = frame;
	}
}

/** One recorded call of a guarded API by library code. */
export interface DeterminismViolation {
	readonly api: GuardedApi;
	readonly frame: string;
}

/** The installed guard. */
export interface DeterminismGuard {
	/** `'throw'` (render mode) or `'record'` (diagnostics: the call goes through and is recorded). */
	readonly mode: 'throw' | 'record';
	/** Library calls seen so far (also the ones that threw). */
	readonly violations: readonly DeterminismViolation[];
	/** Put the original functions back. Idempotent. */
	uninstall(): void;
}

const BUNDLE_URL: string = import.meta.url;

let installed: (DeterminismGuard & { violations: DeterminismViolation[] }) | undefined;

interface V8ErrorConstructor {
	captureStackTrace?(target: object, constructorOpt?: (...args: never[]) => unknown): void;
	stackTraceLimit?: number;
}

/** Frames of engine builtins (`at Array.map (<anonymous>)`, `at Array.forEach (native)`): they carry no script URL. */
const NATIVE_FRAME = /\((?:<anonymous>|native)\)\s*$|^\s*at (?:<anonymous>|native)\s*$/u;

/** Frames looked at above the wrapper: enough to pass a few nested builtins (`Array.from` calling `map`, …). */
const CALLER_FRAMES = 16;

/**
 * The first script frame that called `wrapper`, or '' when the engine cannot say. Builtin frames
 * are skipped, so a guarded function handed to a native higher-order builtin (`[0].map(Date.now)`,
 * `Array.from(list, Math.random)`, a `String.replace` callback) is charged to the code that handed
 * it over, not to the builtin.
 */
function callerFrame(wrapper: (...args: never[]) => unknown): string {
	const errorType = Error as unknown as V8ErrorConstructor;
	const holder: { stack?: string } = {};
	let lines: string[];
	if (typeof errorType.captureStackTrace === 'function') {
		const limit = errorType.stackTraceLimit;
		if (typeof limit === 'number' && limit < CALLER_FRAMES) errorType.stackTraceLimit = CALLER_FRAMES;
		errorType.captureStackTrace(holder, wrapper);
		if (typeof limit === 'number' && limit < CALLER_FRAMES) errorType.stackTraceLimit = limit;
		lines = (holder.stack ?? '').split('\n').slice(1);
	} else {
		// Other engines: frame 0 is callerFrame, frame 1 the wrapper, then its callers.
		lines = (new Error().stack ?? '').split('\n').filter((line) => line.trim() !== '' && line !== 'Error').slice(2);
	}
	return lines.find((line) => !NATIVE_FRAME.test(line)) ?? '';
}

/** Whether a stack frame points into this bundle. */
function isLibraryFrame(frame: string): boolean {
	return BUNDLE_URL !== '' && frame.includes(BUNDLE_URL);
}

/**
 * Install the guard (render mode). Calling it again returns the installed
 * guard. The exported project's module script installs it before the
 * renderer is created, so it covers loading as well as every frame.
 */
export function installDeterminismGuard(options: { mode?: 'throw' | 'record' } = {}): DeterminismGuard {
	if (installed) return installed;
	const mode = options.mode ?? 'throw';
	const violations: DeterminismViolation[] = [];
	const check = (api: GuardedApi, wrapper: (...args: never[]) => unknown): void => {
		const frame = callerFrame(wrapper);
		if (!isLibraryFrame(frame)) return;
		violations.push({ api, frame: frame.trim() });
		if (mode === 'throw') throw new DeterminismError(api, frame);
	};

	const host = globalThis as unknown as { requestAnimationFrame?: (callback: FrameRequestCallback) => number; performance?: Performance };
	const realRaf = host.requestAnimationFrame;
	const realDateNow = Date.now;
	const realRandom = Math.random;
	const perf = host.performance;
	const realPerfNow: (() => number) | undefined = perf?.now;
	const hadOwnPerfNow = perf !== undefined && Object.prototype.hasOwnProperty.call(perf, 'now');

	const dateNow = function now(): number {
		check('Date.now', dateNow);
		return realDateNow.call(Date);
	};
	const random = function random(): number {
		check('Math.random', random);
		return realRandom.call(Math);
	};
	const perfNow = function now(this: Performance): number {
		check('performance.now', perfNow);
		return (realPerfNow as () => number).call(perf);
	};
	const raf = function requestAnimationFrame(callback: FrameRequestCallback): number {
		check('requestAnimationFrame', raf);
		return (realRaf as (callback: FrameRequestCallback) => number).call(globalThis, callback);
	};

	Date.now = dateNow;
	Math.random = random;
	if (perf && realPerfNow) Object.defineProperty(perf, 'now', { value: perfNow, configurable: true, writable: true, enumerable: true });
	if (realRaf) host.requestAnimationFrame = raf;

	let active = true;
	const guard = {
		mode,
		violations,
		uninstall(): void {
			if (!active) return;
			active = false;
			if (Date.now === dateNow) Date.now = realDateNow;
			if (Math.random === random) Math.random = realRandom;
			if (perf && realPerfNow) {
				if (hadOwnPerfNow) Object.defineProperty(perf, 'now', { value: realPerfNow, configurable: true, writable: true, enumerable: true });
				else delete (perf as { now?: unknown }).now;
			}
			if (realRaf && host.requestAnimationFrame === raf) host.requestAnimationFrame = realRaf;
			if (installed === guard) installed = undefined;
		}
	};
	installed = guard;
	return guard;
}

/** The installed guard, if any. */
export function determinismGuard(): DeterminismGuard | undefined {
	return installed;
}

/**
 * Call a guarded API from library code (this bundle), for tests and for
 * checking a deployment: with the guard installed in `'throw'` mode this
 * throws a {@link DeterminismError} naming `api`. `through: 'array-map'`
 * hands the function to `Array.prototype.map` instead of calling it.
 */
export function probeDeterminismGuard(api: GuardedApi, options: { through?: 'call' | 'array-map' } = {}): unknown {
	if (options.through === 'array-map') {
		// Hand the guarded function to a native builtin: the builtin, not this bundle, is its direct caller.
		const fn = api === 'Date.now' ? Date.now : api === 'performance.now' ? performance.now.bind(performance) : api === 'Math.random' ? Math.random : requestAnimationFrame;
		return [() => undefined].map(fn as (value: unknown) => unknown);
	}
	switch (api) {
		case 'Date.now':
			return Date.now();
		case 'performance.now':
			return performance.now();
		case 'Math.random':
			return Math.random();
		case 'requestAnimationFrame':
			return requestAnimationFrame(() => undefined);
	}
}
