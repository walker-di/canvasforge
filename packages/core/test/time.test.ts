import { describe, expect, it } from 'vitest';
import {
	cubicBezier,
	ease,
	formatTimecode,
	frameCount,
	frameToMs,
	mulberry32,
	resolveFrame,
	resolveTimeline,
	sampleNumber,
	totalDurationMs
} from '../src/index.js';
import { doc, scene } from './helpers.js';

describe('easing and sampling (RF-08)', () => {
	it('evaluates the named easings at known points', () => {
		expect(ease('linear', 0.25)).toBe(0.25);
		expect(ease('ease_in', 0.5)).toBe(0.25);
		expect(ease('ease_out', 0.5)).toBe(0.75);
		expect(ease('ease_in_out', 0.25)).toBe(0.125);
		expect(ease('ease_in_out', 0.75)).toBe(0.875);
		expect(ease('ease_in', 2)).toBe(1);
		expect(ease('ease_in', -1)).toBe(0);
	});

	it('solves cubic beziers: linear control points give the identity, CSS "ease" matches its reference value', () => {
		expect(cubicBezier(0.25, 0.25, 0.75, 0.75, 0.3)).toBeCloseTo(0.3, 6);
		// cubic-bezier(0.25, 0.1, 0.25, 1) at x = 0.5 is 0.8024 (CSS "ease").
		expect(cubicBezier(0.25, 0.1, 0.25, 1, 0.5)).toBeCloseTo(0.8024, 3);
		expect(cubicBezier(0.42, 0, 0.58, 1, 0.5)).toBeCloseTo(0.5, 6);
	});

	it('holds before the first and after the last keyframe and eases between', () => {
		const value = {
			keyframes: [
				{ atMs: 1000, value: 10, easing: 'ease_in' as const },
				{ atMs: 2000, value: 20 },
				{ atMs: 4000, value: 0 }
			]
		};
		expect(sampleNumber(value, 0)).toBe(10);
		expect(sampleNumber(value, 1000)).toBe(10);
		expect(sampleNumber(value, 1500)).toBe(12.5);
		expect(sampleNumber(value, 2000)).toBe(20);
		expect(sampleNumber(value, 3000)).toBe(10);
		expect(sampleNumber(value, 9999)).toBe(0);
		expect(sampleNumber(7, 123)).toBe(7);
	});

	it('gives the same value regardless of the order frames are requested in', () => {
		const value = { keyframes: [{ atMs: 0, value: 0 }, { atMs: 3000, value: 300, easing: 'ease_in_out' as const }] };
		const forward = [0, 700, 1500, 2900].map((time) => sampleNumber(value, time));
		const backward = [2900, 1500, 700, 0].map((time) => sampleNumber(value, time)).reverse();
		expect(backward).toEqual(forward);
	});
});

describe('timeline (RF-02: transitions play over the outgoing tail, total = sum of scenes)', () => {
	const document = doc([
		scene('a', 4000),
		scene('b', 2000, [], { transitionIn: { kind: 'crossfade', durationMs: 1000 } }),
		scene('c', 500, [], { transitionIn: { kind: 'fade_color', color: '#000000', durationMs: 5000 } }),
		scene('d', 1000, [], { transitionIn: { kind: 'cut' } })
	]);

	it('lays scenes end to end; transitions do not change the total', () => {
		expect(totalDurationMs(document)).toBe(7500);
		expect(resolveTimeline(document).map((segment) => [segment.startMs, segment.endMs])).toEqual([
			[0, 4000],
			[4000, 6000],
			[6000, 6500],
			[6500, 7500]
		]);
	});

	it('plays a transition over the tail of the outgoing scene', () => {
		expect(resolveFrame(document, 2999).transition).toBeUndefined();
		const middle = resolveFrame(document, 3500);
		expect(middle.sceneIndex).toBe(0);
		expect(middle.localMs).toBe(3500);
		expect(middle.transition).toEqual({
			transition: { kind: 'crossfade', durationMs: 1000 },
			toSceneIndex: 1,
			progress: 0.5
		});
		expect(resolveFrame(document, 3000).transition?.progress).toBe(0);
	});

	it('gives a boundary instant to the scene that starts there', () => {
		const frame = resolveFrame(document, 4000);
		expect(frame.sceneIndex).toBe(1);
		expect(frame.localMs).toBe(0);
	});

	it('caps a transition at the outgoing scene length', () => {
		// Scene c wants 5000 ms but scene b is only 2000 ms long.
		expect(resolveFrame(document, 4000).transition?.progress).toBe(0);
		expect(resolveFrame(document, 5000).transition?.progress).toBe(0.5);
	});

	it('treats cut as no transition and clamps out-of-range times', () => {
		expect(resolveFrame(document, 6400).transition).toBeUndefined();
		expect(resolveFrame(document, -50)).toMatchObject({ sceneIndex: 0, localMs: 0 });
		expect(resolveFrame(document, 99_999)).toMatchObject({ sceneIndex: 3, localMs: 1000 });
	});

	it('samples the scene camera, defaulting to the full frame', () => {
		const withCamera = doc([
			scene('a', 2000, [], {
				camera: {
					rect: {
						keyframes: [
							{ atMs: 0, value: { x: 0, y: 0, w: 1, h: 1 } },
							{ atMs: 2000, value: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 } }
						]
					}
				}
			})
		]);
		const rect = resolveFrame(withCamera, 1000).cameraRect;
		expect(rect.x).toBeCloseTo(0.1, 12);
		expect(rect.w).toBeCloseTo(0.8, 12);
		expect(resolveFrame(document, 100).cameraRect).toEqual({ x: 0, y: 0, w: 1, h: 1 });
	});
});

describe('frames, timecode and randomness', () => {
	it('derives exact frame times', () => {
		expect(frameToMs(0, 30)).toBe(0);
		expect(frameToMs(1, 30)).toBe(33);
		expect(frameToMs(90, 30)).toBe(3000);
		expect(frameToMs(90.9, 30)).toBe(3000);
		expect(frameCount(26_000, 30)).toBe(780);
		expect(frameCount(1, 24)).toBe(1);
	});

	it('formats clock and seconds+frames timecode', () => {
		expect(formatTimecode(0)).toBe('00:00.0');
		expect(formatTimecode(83_450)).toBe('01:23.4');
		expect(formatTimecode(3500, 'sec_frames', 24)).toBe('3+12');
		expect(formatTimecode(4000, 'sec_frames', 24)).toBe('4+00');
	});

	it('produces a reproducible sequence per seed', () => {
		const first = mulberry32(42);
		const second = mulberry32(42);
		const other = mulberry32(43);
		const sequence = [first(), first(), first()];
		expect([second(), second(), second()]).toEqual(sequence);
		expect([other(), other(), other()]).not.toEqual(sequence);
		expect(sequence.every((value) => value >= 0 && value < 1)).toBe(true);
	});
});
