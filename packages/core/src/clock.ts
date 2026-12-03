/**
 * How a `TimelineClock` advances:
 * - `manual`: time moves only through `seek` (export, scrubbing). `play()` is a no-op.
 * - `realtime`: `play()` advances time from frame timestamps of a `FrameScheduler`.
 */
export type ClockMode = 'realtime' | 'manual';

/**
 * Source of animation frames. `request` schedules `cb` once and returns a
 * handle for `cancel`; `cb` receives a monotonic timestamp in milliseconds.
 * Inject a fake in tests to advance time deterministically.
 *
 * `request` must call `cb` later, never before it returns: a synchronous
 * callback makes the clock stop and throw an `Error`. If `request` throws,
 * playback stops at the current time and the error propagates. A frame with
 * a non-finite timestamp (`NaN`, `Infinity`) is skipped.
 */
export interface FrameScheduler {
	/** Schedules `cb` for the next frame and returns a handle for `cancel`. */
	request(cb: (nowMs: number) => void): number;
	/** Cancels a callback scheduled by `request`. */
	cancel(handle: number): void;
}

/** Options for `createTimelineClock`. */
export interface TimelineClockOptions {
	/** Timeline length in ms. Finite and `>= 0`; otherwise `RangeError`. */
	durationMs: number;
	/** Default `manual`. */
	mode?: ClockMode;
	/** Wrap to the start at the end instead of pausing. Default `false`. */
	loop?: boolean;
	/** Playback speed multiplier. Finite and `> 0`; otherwise `RangeError`. Default `1`. */
	rate?: number;
	/**
	 * Frame source for realtime playback. Default: `globalThis.requestAnimationFrame`
	 * / `cancelAnimationFrame`, with timestamps from `performance.now()`. It is
	 * resolved at the first realtime `play()`, which throws if neither exists.
	 */
	scheduler?: FrameScheduler;
}

/**
 * Playback position of a timeline, in milliseconds.
 *
 * `timeMs` is always clamped to `[0, durationMs]` and is a real number;
 * consumers floor or round it (for example to a frame with `frameToMs`).
 * Tick listeners are called synchronously whenever `timeMs` changes, and
 * never when it does not.
 */
export interface TimelineClock {
	readonly mode: ClockMode;
	readonly playing: boolean;
	/** Current time in ms, within `[0, durationMs]`. */
	readonly timeMs: number;
	readonly durationMs: number;
	readonly loop: boolean;
	readonly rate: number;
	/** Switch mode. Switching to `manual` pauses; switching to `realtime` does not start playback. */
	setMode(mode: ClockMode): void;
	/**
	 * Change the duration (finite, `>= 0`, else `RangeError`). The current time
	 * is clamped into the new range (notifying if it moved). A duration of 0
	 * pauses playback.
	 */
	setDuration(durationMs: number): void;
	/** Turns looping on or off: at the end, playback restarts from 0 instead of pausing. */
	setLoop(loop: boolean): void;
	/** Change the speed (finite, `> 0`, else `RangeError`). While playing, playback continues from the current time without a jump. */
	setRate(rate: number): void;
	/**
	 * Jump to `ms` (finite, else `RangeError`), clamped to `[0, durationMs]`.
	 * Notifies once synchronously, even while paused or in manual mode, unless
	 * the clamped time equals the current time. While playing, playback
	 * continues from the new time.
	 */
	seek(ms: number): void;
	/**
	 * Start realtime playback. No-op in manual mode, while already playing, or
	 * when `durationMs` is 0. At the end with `loop` off it restarts from 0.
	 * Time starts advancing from the timestamp of the first frame after this
	 * call; that first frame does not move time. Throws (and stays paused) if
	 * the scheduler's `request` throws or calls back synchronously.
	 */
	play(): void;
	/** Stop playback, keeping the current time. No-op while paused. */
	pause(): void;
	/**
	 * Subscribe to time changes; returns an idempotent unsubscribe. The same
	 * function subscribed twice is called twice. A listener that throws does
	 * not stop the others; the first error is rethrown after every listener ran.
	 */
	onTick(listener: (timeMs: number) => void): () => void;
	/** Cancel any pending frame and drop all listeners. Every later call is a no-op. */
	destroy(): void;
}

function assertDuration(ms: number): void {
	if (!Number.isFinite(ms) || ms < 0) throw new RangeError(`TimelineClock: durationMs must be a finite number >= 0, got ${ms}`);
}

function assertRate(rate: number): void {
	if (!Number.isFinite(rate) || rate <= 0) throw new RangeError(`TimelineClock: rate must be a finite number > 0, got ${rate}`);
}

function assertMode(mode: ClockMode): void {
	if (mode !== 'realtime' && mode !== 'manual') throw new RangeError(`TimelineClock: unknown mode ${JSON.stringify(mode)}`);
}

function defaultScheduler(): FrameScheduler {
	const host = globalThis as {
		requestAnimationFrame?: (cb: (timestamp: number) => void) => number;
		cancelAnimationFrame?: (handle: number) => void;
		performance?: { now(): number };
	};
	const request = host.requestAnimationFrame;
	const cancel = host.cancelAnimationFrame;
	if (typeof request !== 'function' || typeof cancel !== 'function') {
		throw new Error(
			'TimelineClock: realtime playback needs requestAnimationFrame/cancelAnimationFrame; pass options.scheduler in this environment'
		);
	}
	return {
		request: (cb) => request.call(globalThis, (timestamp) => cb(host.performance ? host.performance.now() : timestamp)),
		cancel: (handle) => cancel.call(globalThis, handle)
	};
}

/**
 * Create a timeline clock (see `TimelineClock`). It starts paused at time 0.
 * Throws `RangeError` for an invalid `durationMs`, `rate` or `mode`.
 */
export function createTimelineClock(options: TimelineClockOptions): TimelineClock {
	assertDuration(options.durationMs);
	const initialRate = options.rate ?? 1;
	assertRate(initialRate);
	const initialMode = options.mode ?? 'manual';
	assertMode(initialMode);

	let mode: ClockMode = initialMode;
	let durationMs = options.durationMs;
	let loop = options.loop ?? false;
	let rate = initialRate;
	let timeMs = 0;
	let playing = false;
	let destroyed = false;
	let scheduler: FrameScheduler | undefined = options.scheduler;

	let handle: number | undefined;
	/** Bumped on every request and cancel, so a stale callback is ignored. */
	let frameToken = 0;
	/** Time and scheduler timestamp playback is measured from; `anchorNow` undefined = anchor at next frame. */
	let anchorTime = 0;
	let anchorNow: number | undefined;
	/** Timestamp of the most recent frame while playing. */
	let lastNow: number | undefined;

	const listeners = new Set<{ fn: (timeMs: number) => void }>();

	function notify(): void {
		let firstError: { error: unknown } | undefined;
		for (const entry of [...listeners]) {
			if (destroyed) break;
			if (!listeners.has(entry)) continue;
			try {
				entry.fn(timeMs);
			} catch (error) {
				firstError ??= { error };
			}
		}
		if (firstError) throw firstError.error;
	}

	function setTime(next: number): boolean {
		if (!Number.isFinite(next)) return false;
		const clamped = Math.min(Math.max(next, 0), durationMs);
		if (clamped === timeMs) return false;
		timeMs = clamped;
		return true;
	}

	/** Measure playback from the current time and the last frame timestamp. */
	function reanchor(): void {
		anchorTime = timeMs;
		anchorNow = lastNow;
	}

	function cancelFrame(): void {
		frameToken++;
		if (handle !== undefined && scheduler) scheduler.cancel(handle);
		handle = undefined;
	}

	/** True while `scheduler.request` runs; a callback arriving then is synchronous. */
	let requesting = false;
	let calledBackSynchronously = false;

	/**
	 * Ask the scheduler for the next frame. If `request` throws, or calls its
	 * callback before returning (which would recurse without bound), playback
	 * stops at the current time and the error is thrown.
	 */
	function requestFrame(): void {
		const token = ++frameToken;
		requesting = true;
		calledBackSynchronously = false;
		try {
			handle = scheduler!.request((now) => onFrame(token, now));
		} catch (error) {
			stop();
			throw error;
		} finally {
			requesting = false;
		}
		if (calledBackSynchronously) {
			stop();
			throw new Error('TimelineClock: scheduler.request must not call its callback synchronously; schedule it for a later frame');
		}
	}

	/** `requestFrame`, returning its error instead of throwing (so a frame can notify first). */
	function tryRequestFrame(): { error: unknown } | undefined {
		try {
			requestFrame();
			return undefined;
		} catch (error) {
			return { error };
		}
	}

	function stop(): void {
		playing = false;
		anchorNow = undefined;
		lastNow = undefined;
		cancelFrame();
	}

	function onFrame(token: number, now: number): void {
		if (requesting) {
			calledBackSynchronously = true;
			return;
		}
		if (destroyed || !playing || token !== frameToken) return;
		handle = undefined;
		// A non-finite timestamp would poison timeMs: skip the frame, keep the anchor.
		if (!Number.isFinite(now)) {
			requestFrame();
			return;
		}
		lastNow = now;
		if (anchorNow === undefined) {
			anchorNow = now;
			anchorTime = timeMs;
			requestFrame();
			return;
		}
		if (now < anchorNow) {
			reanchor();
			requestFrame();
			return;
		}
		const raw = anchorTime + (now - anchorNow) * rate;
		if (raw >= durationMs) {
			if (loop && durationMs > 0) {
				const wrapped = raw % durationMs;
				const changed = setTime(wrapped);
				anchorTime = timeMs;
				anchorNow = now;
				const failed = tryRequestFrame();
				if (changed) notify();
				if (failed) throw failed.error;
			} else {
				const changed = setTime(durationMs);
				stop();
				if (changed) notify();
			}
			return;
		}
		const changed = setTime(raw);
		const failed = tryRequestFrame();
		if (changed) notify();
		if (failed) throw failed.error;
	}

	return {
		get mode() {
			return mode;
		},
		get playing() {
			return playing;
		},
		get timeMs() {
			return timeMs;
		},
		get durationMs() {
			return durationMs;
		},
		get loop() {
			return loop;
		},
		get rate() {
			return rate;
		},
		setMode(next) {
			if (destroyed) return;
			assertMode(next);
			mode = next;
			if (next === 'manual' && playing) stop();
		},
		setDuration(ms) {
			if (destroyed) return;
			assertDuration(ms);
			durationMs = ms;
			const changed = setTime(timeMs);
			if (playing) {
				if (durationMs === 0 || (!loop && timeMs >= durationMs)) stop();
				else reanchor();
			}
			if (changed) notify();
		},
		setLoop(next) {
			if (destroyed) return;
			loop = next;
		},
		setRate(next) {
			if (destroyed) return;
			assertRate(next);
			if (playing) reanchor();
			rate = next;
		},
		seek(ms) {
			if (destroyed) return;
			if (!Number.isFinite(ms)) throw new RangeError(`TimelineClock: seek needs a finite time, got ${ms}`);
			const changed = setTime(ms);
			if (playing) reanchor();
			if (changed) notify();
		},
		play() {
			if (destroyed || playing || mode !== 'realtime' || durationMs === 0) return;
			scheduler ??= defaultScheduler();
			const restarted = !loop && timeMs >= durationMs ? setTime(0) : false;
			playing = true;
			anchorNow = undefined;
			lastNow = undefined;
			const failed = tryRequestFrame();
			if (restarted) notify();
			if (failed) throw failed.error;
		},
		pause() {
			if (destroyed || !playing) return;
			stop();
		},
		onTick(fn) {
			if (destroyed) return () => {};
			const entry = { fn };
			listeners.add(entry);
			return () => {
				listeners.delete(entry);
			};
		},
		destroy() {
			if (destroyed) return;
			if (playing) stop();
			destroyed = true;
			listeners.clear();
		}
	};
}
