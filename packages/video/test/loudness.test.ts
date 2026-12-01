// CF-305: the BS.1770-4 loudness meter and normaliser, validated against reference signals (the
// 48 kHz K-weighting table of BS.1770-4, EBU Tech 3341 style sines, the relative gate, true peak).
import { describe, expect, it } from 'vitest';
import { BS1770_PRE_FILTER_48K, BS1770_RLB_48K, analogSection, digitalSection, kWeightingFilters, measureLoudness, normalizeLoudness, type Biquad } from '../src/index.js';

const RATE = 48_000;

/** A `seconds` long sine of `hz` with peak `dbfs`, starting at phase `phase`. */
function sine(seconds: number, hz: number, dbfs: number, rate = RATE, phase = 0): Float32Array {
	const amplitude = 10 ** (dbfs / 20);
	const out = new Float32Array(Math.round(seconds * rate));
	for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / rate + phase);
	return out;
}

function concat(...parts: Float32Array[]): Float32Array {
	const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

describe('loudness meter (CF-305, ITU-R BS.1770-4)', () => {
	it('builds the K-weighting filters of BS.1770-4 tables 1 and 2 at 48 kHz', () => {
		const [shelf, highpass] = kWeightingFilters(RATE);
		expect(shelf.b0).toBeCloseTo(1.53512485958697, 9);
		expect(shelf.b1).toBeCloseTo(-2.69169618940638, 9);
		expect(shelf.b2).toBeCloseTo(1.19839281085285, 9);
		expect(shelf.a1).toBeCloseTo(-1.69065929318241, 9);
		expect(shelf.a2).toBeCloseTo(0.73248077421585, 9);
		expect([highpass.b0, highpass.b1, highpass.b2]).toEqual([1, -2, 1]);
		expect(highpass.a1).toBeCloseTo(-1.99004745483398, 9);
		expect(highpass.a2).toBeCloseTo(0.99007225036621, 9);
		expect(() => kWeightingFilters(1000)).toThrow(RangeError);
	});

	it('derives the analog prototypes from the 48 kHz tables and carries them to other rates with the same response', () => {
		const shelf = analogSection(BS1770_PRE_FILTER_48K, RATE);
		const rlb = analogSection(BS1770_RLB_48K, RATE);
		// The published design: a ~1.68 kHz shelf of about +4 dB (Q ~ 1/sqrt 2), a ~38 Hz high-pass (Q ~ 0.5).
		expect(shelf.f0).toBeGreaterThan(1670);
		expect(shelf.f0).toBeLessThan(1695);
		expect(shelf.q).toBeCloseTo(Math.SQRT1_2, 2);
		expect(20 * Math.log10(shelf.high)).toBeCloseTo(4, 1);
		expect(shelf.low).toBeCloseTo(1, 3);
		expect(rlb.f0).toBeGreaterThan(37);
		expect(rlb.f0).toBeLessThan(39);
		expect(rlb.q).toBeCloseTo(0.5, 2);
		expect([rlb.band, rlb.low]).toEqual([0, 0]);
		// Round trip: transforming the prototypes at 48 kHz gives the tables back.
		for (const [section, table] of [
			[shelf, BS1770_PRE_FILTER_48K],
			[rlb, BS1770_RLB_48K]
		] as const) {
			const again = digitalSection(section, RATE);
			for (const key of ['b0', 'b1', 'b2', 'a1', 'a2'] as const) expect(again[key], key).toBeCloseTo(table[key], 12);
		}
		// Magnitude of a biquad at `hz`.
		const gainDb = (f: Biquad, hz: number, rate: number): number => {
			const w = (2 * Math.PI * hz) / rate;
			const re = (c0: number, c1: number, c2: number) => c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w);
			const im = (c1: number, c2: number) => -c1 * Math.sin(w) - c2 * Math.sin(2 * w);
			const num = Math.hypot(re(f.b0, f.b1, f.b2), im(f.b1, f.b2));
			const den = Math.hypot(re(1, f.a1, f.a2), im(f.a1, f.a2));
			return 20 * Math.log10(num / den);
		};
		const reference = kWeightingFilters(RATE);
		for (const rate of [44_100, 96_000]) {
			const filters = kWeightingFilters(rate);
			for (const hz of [20, 38, 100, 1000, 1682, 5000]) {
				for (const stage of [0, 1] as const) {
					expect(Math.abs(gainDb(filters[stage], hz, rate) - gainDb(reference[stage], hz, RATE)), `stage ${stage + 1} at ${hz} Hz, ${rate} Hz`).toBeLessThan(0.05);
				}
			}
		}
	});

	it('reads a 1 kHz stereo sine at -20 dBFS as -20 LUFS and at -23 dBFS as -23 LUFS (EBU Tech 3341 case 1), at 48 and 44.1 kHz', () => {
		for (const [dbfs, rate] of [
			[-20, RATE],
			[-23, RATE],
			[-23, 44_100]
		] as const) {
			const tone = sine(5, 1000, dbfs, rate);
			const result = measureLoudness([tone, tone], rate);
			expect(result.integratedLufs, `${dbfs} dBFS at ${rate} Hz`).toBeCloseTo(dbfs, 1);
			expect(result.samplePeakDb).toBeCloseTo(dbfs, 1);
		}
		// One channel of the same sine is 3 dB quieter (channels add as power).
		const mono = sine(5, 1000, -20);
		expect(measureLoudness([mono, new Float32Array(mono.length)], RATE).integratedLufs).toBeCloseTo(-23.01, 1);
		expect(measureLoudness([mono], RATE).integratedLufs).toBeCloseTo(-23.01, 1);
	});

	it('applies the relative gate: quiet passages 13 LU down do not pull the loudness down (EBU Tech 3341 cases 3-4)', () => {
		const quiet = sine(2, 1000, -36);
		const loud = sine(6, 1000, -23);
		const signal = concat(quiet, loud, quiet);
		const result = measureLoudness([signal, signal], RATE);
		expect(result.integratedLufs).toBeGreaterThan(-23.2);
		expect(result.integratedLufs).toBeLessThan(-22.9);
		expect(result.gatedBlocks).toBeLessThan(result.blocks);
		// Without gating the mean power would read about 1.9 LU lower.
	});

	it('applies the absolute gate at -70 LUFS and reports silence as -Infinity', () => {
		const faint = sine(3, 1000, -75);
		expect(measureLoudness([faint, faint], RATE).integratedLufs).toBe(-Infinity);
		const silence = new Float32Array(RATE);
		const result = measureLoudness([silence, silence], RATE);
		expect([result.integratedLufs, result.samplePeakDb, result.truePeakDb]).toEqual([-Infinity, -Infinity, -Infinity]);
		// Shorter than one 400 ms block: measured as one block.
		const short = sine(0.2, 1000, -20);
		expect(measureLoudness([short, short], RATE).integratedLufs).toBeCloseTo(-20, 0);
	});

	it('estimates the true peak between samples (a sine at fs/4 sampled 45 degrees off its peaks)', () => {
		const tone = sine(1, RATE / 4, 0, RATE, Math.PI / 4);
		const result = measureLoudness([tone], RATE);
		expect(result.samplePeakDb).toBeCloseTo(-3.01, 1);
		expect(result.truePeakDb).toBeGreaterThan(-0.3);
		expect(result.truePeakDb).toBeLessThan(0.3);
	});
});

describe('normalizeLoudness (CF-305)', () => {
	it('brings a mix to the target with one gain, and leaves silence alone', () => {
		const left = sine(3, 440, -30);
		const right = sine(3, 660, -32);
		const result = normalizeLoudness([left, right], RATE, { targetLufs: -14 });
		expect(result.limited).toBe(false);
		expect(result.outputLufs).toBeCloseTo(-14, 5);
		expect(measureLoudness([left, right], RATE).integratedLufs).toBeCloseTo(-14, 2);
		const silence = new Float32Array(RATE);
		const silent = normalizeLoudness([silence, silence], RATE);
		expect(silent).toMatchObject({ silent: true, gainDb: 0 });
		expect(silence.every((value) => value === 0)).toBe(true);
	});

	it('caps the gain at the true-peak ceiling so a peaky mix never clips', () => {
		// Quiet bed with sparse full-height clicks: reaching -14 LUFS would need about +25 dB.
		const bed = sine(3, 200, -40);
		for (let i = 0; i < bed.length; i += RATE / 2) bed[i] = 0.5;
		const result = normalizeLoudness([bed, bed.slice()], RATE, { targetLufs: -14, ceilingDb: -1 });
		expect(result.limited).toBe(true);
		expect(result.outputTruePeakDb).toBeCloseTo(-1, 5);
		expect(result.outputLufs).toBeLessThan(-14);
		const after = measureLoudness([bed], RATE);
		expect(after.truePeakDb).toBeLessThanOrEqual(-0.99);
		expect(after.samplePeakDb).toBeLessThan(0);
		expect(() => normalizeLoudness([bed], RATE, { targetLufs: 3 })).toThrow(RangeError);
	});

	it('is deterministic: the same samples give the same gain and output', () => {
		const a = sine(2, 523, -25);
		const b = a.slice();
		const first = normalizeLoudness([a], RATE);
		const second = normalizeLoudness([b], RATE);
		expect(second.gainDb).toBe(first.gainDb);
		expect(b).toEqual(a);
	});
});
