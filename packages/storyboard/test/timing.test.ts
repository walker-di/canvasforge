import { FPS_VALUES, MAX_SCENE_DURATION_MS, MIN_SCENE_DURATION_MS, mulberry32 } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import { clampSceneDuration, formatTimecode, parseDurationInput } from '../src/index.js';

describe('formatTimecode', () => {
	it('writes seconds with one decimal, or two when the hundredths are not zero', () => {
		expect(formatTimecode(3500, 24)).toBe('3.5s');
		expect(formatTimecode(3000, 24, 'seconds')).toBe('3.0s');
		expect(formatTimecode(3250, 24)).toBe('3.25s');
		expect(formatTimecode(1234, 24)).toBe('1.23s');
		expect(formatTimecode(1236, 24)).toBe('1.24s');
		expect(formatTimecode(600_000, 30)).toBe('600.0s');
	});

	it('writes seconds plus frames at the document fps', () => {
		expect(formatTimecode(3500, 24, 'sec_frames')).toBe('3+12');
		expect(formatTimecode(3500, 30, 'sec_frames')).toBe('3+15');
		expect(formatTimecode(1000, 25, 'sec_frames')).toBe('1+00');
		expect(formatTimecode(41, 24, 'sec_frames')).toBe('0+01');
		expect(formatTimecode(999, 60, 'sec_frames')).toBe('1+00');
	});

	it('formats non-finite and negative times as zero', () => {
		for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -50]) {
			expect(formatTimecode(bad, 24)).toBe('0.0s');
			expect(formatTimecode(bad, 24, 'sec_frames')).toBe('0+00');
		}
	});
});

describe('parseDurationInput', () => {
	it('reads every notation and clamps to the scene range', () => {
		const cases: [string, number | null][] = [
			['3.5', 3500],
			['3.5s', 3500],
			[' 3.5 s ', 3500],
			['3,5', 3500],
			['.5', 500],
			['12 sec', 12_000],
			['4秒', 4000],
			['3+12', 3500],
			['3 + 12', 3500],
			['3+30', 4250],
			['1500ms', 1500],
			['1:05.2', 65_200],
			['01:05', 65_000],
			['0.1', MIN_SCENE_DURATION_MS],
			['0+00', MIN_SCENE_DURATION_MS],
			['9999', MAX_SCENE_DURATION_MS],
			// Long but well-formed numbers clamp too, they are not unreadable.
			['99999999', MAX_SCENE_DURATION_MS],
			['1234567890ms', MAX_SCENE_DURATION_MS],
			['99999999+0', MAX_SCENE_DURATION_MS],
			['0+99999999', MAX_SCENE_DURATION_MS],
			['99999:00', MAX_SCENE_DURATION_MS],
			['0.00000001', MIN_SCENE_DURATION_MS],
			['9'.repeat(400), MAX_SCENE_DURATION_MS],
			['', null],
			['   ', null],
			['-3', null],
			['abc', null],
			['3.5.1', null],
			['3+', null],
			['1:75', null],
			['3s5', null]
		];
		for (const [raw, expected] of cases) expect(parseDurationInput(raw, 24), raw).toBe(expected);
	});

	it('returns null for non-strings', () => {
		expect(parseDurationInput(undefined as unknown as string, 24)).toBeNull();
		expect(parseDurationInput(42 as unknown as string, 24)).toBeNull();
	});

	it('round-trips every formatted duration (seeded random durations, every fps)', () => {
		const random = mulberry32(501);
		for (const fps of FPS_VALUES) {
			for (let i = 0; i < 400; i++) {
				const ms = MIN_SCENE_DURATION_MS + Math.floor(random() * (MAX_SCENE_DURATION_MS - MIN_SCENE_DURATION_MS + 1));
				// seconds: within half a hundredth.
				const seconds = parseDurationInput(formatTimecode(ms, fps, 'seconds'), fps);
				expect(seconds, `${ms} ms at ${fps} fps`).not.toBeNull();
				expect(Math.abs(seconds! - ms)).toBeLessThanOrEqual(5);
				// sec_frames: exactly the duration rounded to a frame, and formatting it again gives the same text.
				const text = formatTimecode(ms, fps, 'sec_frames');
				const frames = parseDurationInput(text, fps)!;
				expect(frames).toBe(Math.round((Math.round((ms * fps) / 1000) * 1000) / fps));
				expect(formatTimecode(frames, fps, 'sec_frames')).toBe(text);
				// Parsing is idempotent on its own output in both notations.
				expect(parseDurationInput(formatTimecode(seconds!, fps, 'seconds'), fps)).toBe(seconds);
				expect(Number.isInteger(seconds) && Number.isInteger(frames)).toBe(true);
			}
		}
	});

	it('always lands inside the scene range (seeded random inputs)', () => {
		const random = mulberry32(7);
		for (let i = 0; i < 500; i++) {
			const raw = (random() * 2000).toFixed(Math.floor(random() * 4));
			const ms = parseDurationInput(raw, 30);
			expect(ms).not.toBeNull();
			expect(ms!).toBeGreaterThanOrEqual(MIN_SCENE_DURATION_MS);
			expect(ms!).toBeLessThanOrEqual(MAX_SCENE_DURATION_MS);
		}
	});
});

describe('clampSceneDuration', () => {
	it('clamps and rounds', () => {
		expect(clampSceneDuration(1234.6)).toBe(1235);
		expect(clampSceneDuration(10)).toBe(MIN_SCENE_DURATION_MS);
		expect(clampSceneDuration(Number.NaN)).toBe(MIN_SCENE_DURATION_MS);
		expect(clampSceneDuration(Number.POSITIVE_INFINITY)).toBe(MAX_SCENE_DURATION_MS);
	});
});
