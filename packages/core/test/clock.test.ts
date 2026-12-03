import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTimelineClock, type FrameScheduler, type TimelineClockOptions } from '../src/index.js';

/** Scheduler that runs pending callbacks only when the test calls `frame(now)`. */
function fakeScheduler() {
	let nextHandle = 1;
	const pending = new Map<number, (now: number) => void>();
	const log = { requests: 0, cancels: [] as number[] };
	const scheduler: FrameScheduler = {
		request(cb) {
			log.requests++;
			const handle = nextHandle++;
			pending.set(handle, cb);
			return handle;
		},
		cancel(handle) {
			log.cancels.push(handle);
			pending.delete(handle);
		}
	};
	function frame(now: number): void {
		const callbacks = [...pending.values()];
		pending.clear();
		for (const cb of callbacks) cb(now);
	}
	return { scheduler, frame, log, pendingCount: () => pending.size };
}

function setup(options: Partial<TimelineClockOptions> = {}) {
	const fake = fakeScheduler();
	const clock = createTimelineClock({ durationMs: 1000, mode: 'realtime', scheduler: fake.scheduler, ...options });
	const ticks: number[] = [];
	clock.onTick((time) => ticks.push(time));
	return { ...fake, clock, ticks };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('createTimelineClock: defaults and validation', () => {
	it('starts paused at 0 in manual mode with loop off and rate 1', () => {
		const clock = createTimelineClock({ durationMs: 500 });
		expect([clock.mode, clock.playing, clock.timeMs, clock.durationMs, clock.loop, clock.rate]).toEqual([
			'manual',
			false,
			0,
			500,
			false,
			1
		]);
	});

	it.each([[-1], [Number.NaN], [Number.POSITIVE_INFINITY]])('rejects durationMs %d', (durationMs) => {
		expect(() => createTimelineClock({ durationMs })).toThrow(RangeError);
	});

	it.each([[0], [-1], [Number.NaN], [Number.POSITIVE_INFINITY]])('rejects rate %d', (rate) => {
		expect(() => createTimelineClock({ durationMs: 1, rate })).toThrow(RangeError);
		expect(() => createTimelineClock({ durationMs: 1 }).setRate(rate)).toThrow(RangeError);
	});

	it('rejects unknown modes and invalid durations in setters', () => {
		expect(() => createTimelineClock({ durationMs: 1, mode: 'fast' as 'manual' })).toThrow(RangeError);
		const clock = createTimelineClock({ durationMs: 1 });
		expect(() => clock.setMode('fast' as 'manual')).toThrow(RangeError);
		expect(() => clock.setDuration(-5)).toThrow(RangeError);
		expect(() => clock.seek(Number.NaN)).toThrow(RangeError);
		expect(() => clock.seek(Number.POSITIVE_INFINITY)).toThrow(RangeError);
	});
});

describe('seek', () => {
	it('clamps to [0, durationMs], keeps real numbers, notifies once per change', () => {
		const clock = createTimelineClock({ durationMs: 1000 });
		const ticks: number[] = [];
		clock.onTick((time) => ticks.push(time));
		clock.seek(250.5);
		clock.seek(250.5);
		clock.seek(5000);
		clock.seek(-3);
		clock.seek(-10);
		expect(ticks).toEqual([250.5, 1000, 0]);
		expect(clock.timeMs).toBe(0);
	});

	it('notifies while paused in realtime mode and never touches the scheduler', () => {
		const { clock, ticks, log } = setup();
		clock.seek(400);
		expect(ticks).toEqual([400]);
		expect(clock.playing).toBe(false);
		expect(log).toEqual({ requests: 0, cancels: [] });
	});

	it('while playing, continues from the new time without a jump', () => {
		const { clock, ticks, frame } = setup();
		clock.play();
		frame(1000);
		frame(1100);
		expect(clock.timeMs).toBe(100);
		clock.seek(600);
		frame(1150);
		expect(clock.timeMs).toBe(650);
		expect(ticks).toEqual([100, 600, 650]);
	});

	it('right after play(), before any frame, anchors at the next frame', () => {
		const { clock, frame } = setup();
		clock.play();
		clock.seek(300);
		frame(50);
		expect(clock.timeMs).toBe(300);
		frame(80);
		expect(clock.timeMs).toBe(330);
	});
});

describe('manual mode', () => {
	it('play() is a no-op that never needs a scheduler', () => {
		vi.stubGlobal('requestAnimationFrame', undefined);
		vi.stubGlobal('cancelAnimationFrame', undefined);
		const clock = createTimelineClock({ durationMs: 1000 });
		clock.play();
		expect(clock.playing).toBe(false);
		clock.seek(40);
		expect(clock.timeMs).toBe(40);
	});

	it('setMode("manual") pauses and keeps the time; setMode("realtime") does not start', () => {
		const { clock, frame, log } = setup();
		clock.play();
		frame(0);
		frame(120);
		clock.setMode('manual');
		expect([clock.mode, clock.playing, clock.timeMs]).toEqual(['manual', false, 120]);
		expect(log.cancels).toHaveLength(1);
		clock.setMode('realtime');
		expect(clock.playing).toBe(false);
		frame(500);
		expect(clock.timeMs).toBe(120);
	});
});

describe('realtime playback', () => {
	it('the first frame anchors, later frames advance by the timestamp delta', () => {
		const { clock, ticks, frame } = setup();
		clock.play();
		expect(clock.playing).toBe(true);
		frame(5000);
		expect(clock.timeMs).toBe(0);
		frame(5016.5);
		frame(5033);
		expect(ticks).toEqual([16.5, 33]);
	});

	it('does not notify for a frame that does not move time', () => {
		const { clock, ticks, frame } = setup();
		clock.play();
		frame(10);
		frame(10);
		frame(20);
		expect(ticks).toEqual([10]);
	});

	it('applies rate', () => {
		const { clock, frame } = setup({ rate: 2 });
		clock.play();
		frame(0);
		frame(100);
		expect(clock.timeMs).toBe(200);
	});

	it('setRate while playing re-anchors at the last frame, so there is no jump', () => {
		const { clock, frame, ticks } = setup();
		clock.play();
		frame(0);
		frame(100);
		clock.setRate(0.5);
		expect(clock.timeMs).toBe(100);
		frame(200);
		expect(clock.timeMs).toBe(150);
		clock.setRate(3);
		frame(210);
		expect(clock.timeMs).toBe(180);
		expect(ticks).toEqual([100, 150, 180]);
		expect(clock.rate).toBe(3);
	});

	it('setRate while paused only stores the rate', () => {
		const { clock, frame, log } = setup();
		clock.setRate(4);
		expect(log.requests).toBe(0);
		clock.play();
		frame(0);
		frame(10);
		expect(clock.timeMs).toBe(40);
	});

	it('without loop: clamps to the end, notifies, pauses, and stops scheduling', () => {
		const { clock, frame, ticks, log, pendingCount } = setup();
		clock.play();
		frame(0);
		frame(900);
		frame(1250);
		expect(ticks).toEqual([900, 1000]);
		expect([clock.playing, clock.timeMs]).toEqual([false, 1000]);
		expect(pendingCount()).toBe(0);
		const requests = log.requests;
		frame(2000);
		expect(log.requests).toBe(requests);
		expect(log.cancels).toEqual([]);
	});

	it('reaching the end exactly also pauses', () => {
		const { clock, frame, ticks } = setup();
		clock.play();
		frame(0);
		frame(1000);
		expect(ticks).toEqual([1000]);
		expect(clock.playing).toBe(false);
	});

	it('with loop: wraps modulo the duration and keeps playing', () => {
		const { clock, frame, ticks } = setup({ loop: true });
		clock.play();
		frame(0);
		frame(900);
		frame(1250);
		expect(clock.playing).toBe(true);
		frame(1300);
		frame(3550);
		frame(3700);
		expect(ticks).toEqual([900, 250, 300, 550, 700]);
	});

	it('with loop: landing exactly on the end wraps to 0', () => {
		const { clock, frame, ticks } = setup({ loop: true });
		clock.play();
		frame(0);
		frame(1000);
		expect(ticks).toEqual([]);
		expect(clock.timeMs).toBe(0);
		frame(1010);
		expect(ticks).toEqual([10]);
	});

	it('setLoop takes effect on the next frame', () => {
		const { clock, frame } = setup();
		clock.setLoop(true);
		expect(clock.loop).toBe(true);
		clock.play();
		frame(0);
		frame(1200);
		expect([clock.playing, clock.timeMs]).toEqual([true, 200]);
		clock.setLoop(false);
		frame(2500);
		expect([clock.playing, clock.timeMs]).toEqual([false, 1000]);
	});

	it('pause keeps the time and cancels the pending frame; play resumes from there', () => {
		const { clock, frame, log, ticks } = setup();
		clock.play();
		frame(0);
		frame(300);
		clock.pause();
		expect([clock.playing, clock.timeMs]).toEqual([false, 300]);
		expect(log.cancels).toHaveLength(1);
		clock.pause();
		expect(log.cancels).toHaveLength(1);
		frame(10_000);
		expect(clock.timeMs).toBe(300);
		clock.play();
		frame(20_000);
		frame(20_050);
		expect(clock.timeMs).toBe(350);
		expect(ticks).toEqual([300, 350]);
	});

	it('play while playing is a no-op', () => {
		const { clock, log } = setup();
		clock.play();
		clock.play();
		expect(log.requests).toBe(1);
	});

	it('play at the end without loop restarts from 0 and notifies', () => {
		const { clock, frame, ticks } = setup();
		clock.seek(1000);
		clock.play();
		expect([clock.playing, clock.timeMs]).toEqual([true, 0]);
		frame(0);
		frame(40);
		expect(ticks).toEqual([1000, 0, 40]);
	});

	it('play at the end with loop keeps the time and wraps on the first advance', () => {
		const { clock, frame, ticks } = setup({ loop: true });
		clock.seek(1000);
		clock.play();
		expect(clock.timeMs).toBe(1000);
		frame(0);
		expect(clock.timeMs).toBe(1000);
		frame(25);
		expect(ticks).toEqual([1000, 25]);
		expect(clock.playing).toBe(true);
	});

	it('play with durationMs 0 does nothing', () => {
		const { clock, log } = setup({ durationMs: 0 });
		clock.play();
		expect(clock.playing).toBe(false);
		expect(log.requests).toBe(0);
		clock.seek(5);
		expect(clock.timeMs).toBe(0);
	});

	it('ignores a stale callback that fires after pause', () => {
		const captured: ((now: number) => void)[] = [];
		const scheduler: FrameScheduler = {
			request: (cb) => captured.push(cb),
			cancel: () => {}
		};
		const clock = createTimelineClock({ durationMs: 1000, mode: 'realtime', scheduler });
		clock.play();
		captured[0]!(0);
		clock.pause();
		captured[1]!(500);
		expect(clock.timeMs).toBe(0);
		clock.play();
		captured[0]!(800);
		captured[1]!(900);
		expect(clock.timeMs).toBe(0);
		captured[2]!(1000);
		captured[3]!(1100);
		expect(clock.timeMs).toBe(100);
	});
});

describe('setDuration', () => {
	it('clamps the current time and notifies only if it moved', () => {
		const { clock, ticks } = setup();
		clock.seek(800);
		clock.setDuration(2000);
		clock.setDuration(500);
		expect(ticks).toEqual([800, 500]);
		expect([clock.durationMs, clock.timeMs]).toEqual([500, 500]);
	});

	it('while playing, continues from the clamped time', () => {
		const { clock, frame } = setup({ loop: true });
		clock.play();
		frame(0);
		frame(800);
		clock.setDuration(600);
		expect(clock.timeMs).toBe(600);
		frame(850);
		expect(clock.timeMs).toBe(50);
	});

	it('to 0 while playing pauses', () => {
		const { clock, frame, log } = setup();
		clock.play();
		frame(0);
		frame(100);
		clock.setDuration(0);
		expect([clock.playing, clock.timeMs]).toEqual([false, 0]);
		expect(log.cancels).toHaveLength(1);
	});

	it('to <= current timeMs while playing without loop pauses and cancels the pending frame', () => {
		const { clock, frame, log, ticks } = setup({ loop: false });
		clock.play();
		frame(0);
		frame(600);
		clock.setDuration(500);
		expect([clock.playing, clock.timeMs]).toEqual([false, 500]);
		expect(log.cancels).toHaveLength(1);
		expect(ticks).toEqual([600, 500]);
	});
});

describe('non-monotonic timestamps', () => {
	it('ignores backward timestamp jumps without moving timeMs backward', () => {
		const { clock, frame, ticks } = setup();
		clock.play();
		frame(1000);
		frame(1200);
		expect(clock.timeMs).toBe(200);
		frame(900);
		expect(clock.timeMs).toBe(200);
		frame(950);
		expect(clock.timeMs).toBe(250);
		expect(ticks).toEqual([200, 250]);
	});
});

describe('listeners', () => {
	it('unsubscribe is idempotent and the same function can subscribe twice', () => {
		const clock = createTimelineClock({ durationMs: 100 });
		const calls: number[] = [];
		const fn = (time: number) => calls.push(time);
		const off1 = clock.onTick(fn);
		clock.onTick(fn);
		clock.seek(10);
		off1();
		off1();
		clock.seek(20);
		expect(calls).toEqual([10, 10, 20]);
	});

	it('a throwing listener does not stop the others; the first error is rethrown', () => {
		const clock = createTimelineClock({ durationMs: 100 });
		const calls: string[] = [];
		const first = new Error('first');
		clock.onTick(() => {
			calls.push('a');
			throw first;
		});
		clock.onTick(() => {
			calls.push('b');
			throw new Error('second');
		});
		clock.onTick(() => calls.push('c'));
		expect(() => clock.seek(10)).toThrow(first);
		expect(calls).toEqual(['a', 'b', 'c']);
		expect(clock.timeMs).toBe(10);
	});

	it('a listener error during a frame does not stop playback', () => {
		const { clock, frame } = setup();
		const seen: number[] = [];
		clock.onTick((time) => {
			seen.push(time);
			if (time === 100) throw new Error('once');
		});
		clock.play();
		frame(0);
		expect(() => frame(100)).toThrow('once');
		expect(clock.playing).toBe(true);
		frame(150);
		expect(seen).toEqual([100, 150]);
	});

	it('a listener unsubscribed mid-round by another listener is not called', () => {
		const clock = createTimelineClock({ durationMs: 100 });
		const calls: string[] = [];
		let offB = () => {};
		clock.onTick(() => {
			calls.push('a');
			offB();
		});
		offB = clock.onTick(() => calls.push('b'));
		clock.seek(1);
		expect(calls).toEqual(['a']);
	});
});

describe('destroy', () => {
	it('cancels the frame, drops listeners, and makes later calls no-ops', () => {
		const { clock, frame, log, ticks } = setup();
		clock.play();
		frame(0);
		frame(100);
		clock.destroy();
		expect(log.cancels).toHaveLength(1);
		expect(clock.playing).toBe(false);
		clock.seek(500);
		clock.setDuration(10);
		clock.setRate(2);
		clock.setLoop(true);
		clock.setMode('manual');
		clock.play();
		clock.pause();
		clock.destroy();
		const late: number[] = [];
		clock.onTick((time) => late.push(time))();
		frame(400);
		expect([clock.timeMs, clock.durationMs, clock.rate, clock.loop, clock.mode]).toEqual([100, 1000, 1, false, 'realtime']);
		expect(ticks).toEqual([100]);
		expect(late).toEqual([]);
		expect(log.requests).toBe(3);
	});

	it('a listener destroying the clock stops the round', () => {
		const clock = createTimelineClock({ durationMs: 100 });
		const calls: string[] = [];
		clock.onTick(() => {
			calls.push('a');
			clock.destroy();
		});
		clock.onTick(() => calls.push('b'));
		clock.seek(5);
		expect(calls).toEqual(['a']);
	});
});

describe('default scheduler', () => {
	it('throws a clear error at play() without requestAnimationFrame', () => {
		vi.stubGlobal('requestAnimationFrame', undefined);
		vi.stubGlobal('cancelAnimationFrame', undefined);
		const clock = createTimelineClock({ durationMs: 1000, mode: 'realtime' });
		expect(() => clock.play()).toThrow(/requestAnimationFrame.*options\.scheduler/u);
		expect(clock.playing).toBe(false);
	});

	it('uses requestAnimationFrame with performance.now() timestamps', () => {
		const callbacks = new Map<number, (timestamp: number) => void>();
		let next = 1;
		const cancelled: number[] = [];
		vi.stubGlobal('requestAnimationFrame', (cb: (timestamp: number) => void) => {
			callbacks.set(next, cb);
			return next++;
		});
		vi.stubGlobal('cancelAnimationFrame', (handle: number) => cancelled.push(handle));
		let now = 1000;
		vi.stubGlobal('performance', { now: () => now });
		const clock = createTimelineClock({ durationMs: 1000, mode: 'realtime' });
		clock.play();
		callbacks.get(1)!(-1);
		now = 1250;
		callbacks.get(2)!(-1);
		expect(clock.timeMs).toBe(250);
		clock.pause();
		expect(cancelled).toEqual([3]);
	});
});

describe('hostile schedulers (review findings)', () => {
	it.each([[Number.NaN], [Number.POSITIVE_INFINITY], [Number.NEGATIVE_INFINITY]])(
		'ignores a frame with a non-finite timestamp %d and keeps playing',
		(bad) => {
			const { clock, frame, ticks, pendingCount } = setup();
			clock.play();
			frame(0);
			frame(100);
			frame(bad);
			expect(clock.timeMs).toBe(100);
			expect(clock.playing).toBe(true);
			expect(pendingCount()).toBe(1);
			frame(150);
			expect(clock.timeMs).toBe(150);
			expect(ticks).toEqual([100, 150]);
		}
	);

	it('ignores a non-finite timestamp on the anchoring frame', () => {
		const { clock, frame, ticks } = setup();
		clock.play();
		frame(Number.NaN);
		frame(10);
		frame(30);
		expect(clock.timeMs).toBe(20);
		expect(ticks).toEqual([20]);
	});

	it('a scheduler that calls back synchronously throws a clear Error and leaves the clock paused', () => {
		let requests = 0;
		const scheduler: FrameScheduler = {
			request(cb) {
				requests++;
				cb(0);
				return 1;
			},
			cancel() {}
		};
		const clock = createTimelineClock({ durationMs: 1000, mode: 'realtime', scheduler });
		expect(() => clock.play()).toThrow('TimelineClock: scheduler.request must not call its callback synchronously');
		expect(clock.playing).toBe(false);
		expect(clock.timeMs).toBe(0);
		expect(requests).toBe(1);
	});

	it('a scheduler whose request throws leaves the clock paused and can play again', () => {
		let fail = true;
		const fake = fakeScheduler();
		const scheduler: FrameScheduler = {
			request(cb) {
				if (fail) throw new Error('no frames');
				return fake.scheduler.request(cb);
			},
			cancel: (handle) => fake.scheduler.cancel(handle)
		};
		const clock = createTimelineClock({ durationMs: 1000, mode: 'realtime', scheduler });
		expect(() => clock.play()).toThrow('no frames');
		expect(clock.playing).toBe(false);
		fail = false;
		clock.play();
		expect(clock.playing).toBe(true);
		fake.frame(0);
		fake.frame(40);
		expect(clock.timeMs).toBe(40);
	});

	it('a request that throws mid-playback pauses at the current time and rethrows', () => {
		let fail = false;
		const fake = fakeScheduler();
		const scheduler: FrameScheduler = {
			request(cb) {
				if (fail) throw new Error('lost');
				return fake.scheduler.request(cb);
			},
			cancel: (handle) => fake.scheduler.cancel(handle)
		};
		const clock = createTimelineClock({ durationMs: 1000, mode: 'realtime', scheduler });
		clock.play();
		fake.frame(0);
		fail = true;
		expect(() => fake.frame(25)).toThrow('lost');
		expect(clock.playing).toBe(false);
		expect(clock.timeMs).toBe(25);
	});
});

describe('hostile schedulers: restart notification', () => {
	it('play at the end still notifies the restart to 0 when request throws', () => {
		const fake = fakeScheduler();
		let fail = false;
		const scheduler: FrameScheduler = {
			request(cb) {
				if (fail) throw new Error('no frames');
				return fake.scheduler.request(cb);
			},
			cancel: (handle) => fake.scheduler.cancel(handle)
		};
		const clock = createTimelineClock({ durationMs: 100, mode: 'realtime', scheduler });
		const ticks: number[] = [];
		clock.onTick((time) => ticks.push(time));
		clock.seek(100);
		fail = true;
		expect(() => clock.play()).toThrow('no frames');
		expect([clock.playing, clock.timeMs]).toEqual([false, 0]);
		expect(ticks).toEqual([100, 0]);
	});
});
