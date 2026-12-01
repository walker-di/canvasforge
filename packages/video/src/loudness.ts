// Loudness measurement and normalisation for video export (CF-305), written for CanvasForge from
// ITU-R BS.1770-4: K-weighting (the 48 kHz coefficient tables of BS.1770-4, carried to other rates by
// inverting and re-applying the bilinear transform, see analogSection), mean square over
// 400 ms blocks with 75 % overlap, an absolute gate at -70 LUFS and a relative gate 10 LU below the
// absolutely gated loudness. True peak is estimated by 4x oversampling (BS.1770-4 Annex 2).
// Pure maths on Float32Array channels: no Web Audio, no clock.

/** Default integrated loudness target of an export (LUFS): the common level of streaming platforms. */
export const DEFAULT_TARGET_LUFS = -14;
/** Default true-peak ceiling of a normalised export (dBTP): headroom for lossy codecs, whose decoded peaks overshoot. */
export const DEFAULT_TRUE_PEAK_CEILING_DB = -1;
/** BS.1770 absolute gate (LUFS). */
export const ABSOLUTE_GATE_LUFS = -70;
/** BS.1770 relative gate (LU below the absolutely gated loudness). */
export const RELATIVE_GATE_LU = -10;
/** Gating block length (s). */
export const LOUDNESS_BLOCK_S = 0.4;
/** Hop between gating blocks (s): 75 % overlap. */
export const LOUDNESS_STEP_S = 0.1;
/** Oversampling factor of the true-peak estimate. */
export const TRUE_PEAK_OVERSAMPLING = 4;

/** Second-order IIR section, `a0` normalised to 1. */
export interface Biquad {
	readonly b0: number;
	readonly b1: number;
	readonly b2: number;
	readonly a1: number;
	readonly a2: number;
}

/** Sample rate of the coefficient tables printed in BS.1770-4 (Hz). */
export const BS1770_TABLE_RATE = 48_000;

/** BS.1770-4 table 1: the stage 1 pre-filter (high shelf) at 48 kHz. */
export const BS1770_PRE_FILTER_48K: Biquad = Object.freeze({ b0: 1.53512485958697, b1: -2.69169618940638, b2: 1.19839281085285, a1: -1.69065929318241, a2: 0.73248077421585 });
/** BS.1770-4 table 2: the stage 2 RLB high-pass at 48 kHz. */
export const BS1770_RLB_48K: Biquad = Object.freeze({ b0: 1, b1: -2, b2: 1, a1: -1.99004745483398, a2: 0.99007225036621 });

/**
 * A second-order analog section in normalised frequency `S = s / (2 pi f0)`:
 * `H(S) = (high S^2 + band S + low) / (S^2 + S / q + 1)`. `high` is the gain
 * well above `f0`, `low` the gain at DC.
 */
export interface AnalogSection {
	readonly f0: number;
	readonly q: number;
	readonly high: number;
	readonly band: number;
	readonly low: number;
}

/**
 * The analog section that the bilinear transform (prewarped at its own `f0`)
 * maps onto `filter` at `sampleRate`: the transform inverted in closed form.
 * With `K = tan(pi f0 / fs)` the transform gives
 * `a0 = 1 + K/q + K^2`, `a1 = 2(K^2 - 1)/a0`, `a2 = (1 - K/q + K^2)/a0`, so
 * `(1 + a1 + a2) / (1 - a1 + a2) = K^2` and `1 - a2 = 2K/(q a0)`; the
 * numerator sums `b0 + b1 + b2`, `b0 - b1 + b2` and `b0 - b2` give `low`,
 * `high` and `band` the same way.
 */
export function analogSection(filter: Biquad, sampleRate: number): AnalogSection {
	const sum = 1 + filter.a1 + filter.a2;
	const diff = 1 - filter.a1 + filter.a2;
	if (!(sum > 0 && diff > 0 && filter.a2 < 1)) throw new RangeError('analogSection: the filter is not a stable second-order section with complex or real poles inside (0, fs/2)');
	const k = Math.sqrt(sum / diff);
	const a0 = 4 / diff;
	return {
		f0: (sampleRate * Math.atan(k)) / Math.PI,
		q: k / ((1 - filter.a2) * (a0 / 2)),
		high: ((filter.b0 - filter.b1 + filter.b2) * a0) / 4,
		band: ((filter.b0 - filter.b2) * a0) / (2 * k),
		low: ((filter.b0 + filter.b1 + filter.b2) * a0) / (4 * k * k)
	};
}

/** `section` through the bilinear transform at `sampleRate`, prewarped at its `f0` (the inverse of {@link analogSection}). */
export function digitalSection(section: AnalogSection, sampleRate: number): Biquad {
	const k = Math.tan((Math.PI * section.f0) / sampleRate);
	const a0 = 1 + k / section.q + k * k;
	return {
		b0: (section.high + section.band * k + section.low * k * k) / a0,
		b1: (2 * (section.low * k * k - section.high)) / a0,
		b2: (section.high - section.band * k + section.low * k * k) / a0,
		a1: (2 * (k * k - 1)) / a0,
		a2: (1 - k / section.q + k * k) / a0
	};
}

// The analog prototypes of both stages, recovered once from the published 48 kHz tables. Other rates
// get the same response by transforming them again (BS.1770 prints coefficients for 48 kHz only).
const PRE_FILTER = analogSection(BS1770_PRE_FILTER_48K, BS1770_TABLE_RATE);
const RLB = analogSection(BS1770_RLB_48K, BS1770_TABLE_RATE);

/**
 * The two K-weighting filters of BS.1770 at `sampleRate` (stage 1: the
 * high-shelf "pre-filter" modelling the head, stage 2: the RLB high-pass).
 * At 48 kHz they are the coefficients of BS.1770-4 tables 1 and 2; at other
 * rates the analog prototypes of those tables ({@link analogSection})
 * transformed again ({@link digitalSection}).
 */
export function kWeightingFilters(sampleRate: number): readonly [Biquad, Biquad] {
	if (!(Number.isFinite(sampleRate) && sampleRate > 2 * PRE_FILTER.f0)) throw new RangeError(`kWeightingFilters: sampleRate must be a finite number above ${Math.ceil(2 * PRE_FILTER.f0)}, got ${sampleRate}`);
	if (sampleRate === BS1770_TABLE_RATE) return [{ ...BS1770_PRE_FILTER_48K }, { ...BS1770_RLB_48K }];
	return [digitalSection(PRE_FILTER, sampleRate), digitalSection(RLB, sampleRate)];
}

/** First sample of 100 ms hop `index` (rounded, so rates whose 100 ms is not a whole number of samples do not drift). */
function hopStart(index: number, sampleRate: number): number {
	return Math.round(index * LOUDNESS_STEP_S * sampleRate);
}

/**
 * Sum of squares of the K-weighted `samples` per 100 ms hop (the last hop
 * may be shorter). Gating blocks are four consecutive hops.
 */
function hopEnergies(samples: Float32Array, sampleRate: number, filters: readonly [Biquad, Biquad], hops: number): Float64Array {
	const [s, h] = filters;
	const out = new Float64Array(hops);
	// Direct form I, both stages in double precision.
	let x1 = 0;
	let x2 = 0;
	let y1 = 0;
	let y2 = 0;
	let z1 = 0;
	let z2 = 0;
	for (let hop = 0; hop < hops; hop++) {
		const end = Math.min(samples.length, hopStart(hop + 1, sampleRate));
		let sum = 0;
		for (let i = hopStart(hop, sampleRate); i < end; i++) {
			const x = samples[i] as number;
			const y = s.b0 * x + s.b1 * x1 + s.b2 * x2 - s.a1 * y1 - s.a2 * y2;
			x2 = x1;
			x1 = x;
			const z = h.b0 * y + h.b1 * y1 + h.b2 * y2 - h.a1 * z1 - h.a2 * z2;
			y2 = y1;
			y1 = y;
			z2 = z1;
			z1 = z;
			sum += z * z;
		}
		out[hop] = sum;
	}
	return out;
}

/** BS.1770 loudness of a weighted mean square. */
function lufsOf(meanSquare: number): number {
	return meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity;
}

/**
 * Channel weights of BS.1770 for `channels` in the usual order (L, R, C,
 * LFE, Ls, Rs): 1 for the front channels, 0 for the LFE, 1.41 for the
 * surrounds. Mono and stereo weigh every channel 1.
 */
function channelWeights(channels: number): number[] {
	if (channels !== 6) return Array.from({ length: channels }, () => 1);
	return [1, 1, 1, 0, 1.41, 1.41];
}

/** Result of {@link measureLoudness}. */
export interface LoudnessMeasurement {
	/** Gated integrated loudness (LUFS); `-Infinity` when nothing passes the absolute gate (silence). */
	readonly integratedLufs: number;
	/** Largest absolute sample (dBFS); `-Infinity` for digital silence. */
	readonly samplePeakDb: number;
	/** Estimated true peak (dBTP, 4x oversampled), at least the sample peak. */
	readonly truePeakDb: number;
	/** Gating blocks measured, and those that passed both gates. */
	readonly blocks: number;
	readonly gatedBlocks: number;
}

/**
 * Measure `channels` (one `Float32Array` per channel, equal lengths) at
 * `sampleRate` per ITU-R BS.1770-4: K-weighting, 400 ms blocks every 100 ms,
 * absolute gate {@link ABSOLUTE_GATE_LUFS}, relative gate
 * {@link RELATIVE_GATE_LU}. A signal shorter than one block is measured as
 * one block over its whole length. Pure and deterministic.
 */
export function measureLoudness(channels: readonly Float32Array[], sampleRate: number): LoudnessMeasurement {
	const filters = kWeightingFilters(sampleRate);
	const length = channels[0]?.length ?? 0;
	for (const channel of channels) if (channel.length !== length) throw new RangeError('measureLoudness: every channel needs the same length');
	const weights = channelWeights(channels.length);
	const blockLength = Math.round(LOUDNESS_BLOCK_S * sampleRate);
	// Hops covering the signal; a block exists for every start j with j + 4 hops inside the signal.
	let hops = 0;
	while (hopStart(hops, sampleRate) < length) hops++;
	const energies = channels.map((channel) => hopEnergies(channel, sampleRate, filters, hops));
	const blockSquares: number[] = [];
	const perBlock = Math.round(LOUDNESS_BLOCK_S / LOUDNESS_STEP_S);
	if (length > 0 && length < blockLength) {
		let sum = 0;
		for (let c = 0; c < channels.length; c++) {
			let energy = 0;
			for (let hop = 0; hop < hops; hop++) energy += (energies[c] as Float64Array)[hop] as number;
			sum += (weights[c] as number) * (energy / length);
		}
		blockSquares.push(sum);
	} else {
		for (let j = 0; hopStart(j, sampleRate) + blockLength <= length; j++) {
			const samples = hopStart(j + perBlock, sampleRate) - hopStart(j, sampleRate);
			let sum = 0;
			for (let c = 0; c < channels.length; c++) {
				const channel = energies[c] as Float64Array;
				let energy = 0;
				for (let hop = j; hop < j + perBlock; hop++) energy += channel[hop] as number;
				sum += (weights[c] as number) * (energy / samples);
			}
			blockSquares.push(sum);
		}
	}
	const absolute = blockSquares.filter((square) => lufsOf(square) > ABSOLUTE_GATE_LUFS);
	let integratedLufs = -Infinity;
	let gatedBlocks = 0;
	if (absolute.length > 0) {
		const relativeGate = lufsOf(absolute.reduce((a, b) => a + b, 0) / absolute.length) + RELATIVE_GATE_LU;
		const gated = absolute.filter((square) => lufsOf(square) > relativeGate);
		gatedBlocks = gated.length;
		if (gated.length > 0) integratedLufs = lufsOf(gated.reduce((a, b) => a + b, 0) / gated.length);
	}
	const samplePeak = samplePeakOf(channels);
	const truePeak = truePeakOf(channels, samplePeak);
	return {
		integratedLufs,
		samplePeakDb: toDb(samplePeak),
		truePeakDb: toDb(truePeak),
		blocks: blockSquares.length,
		gatedBlocks
	};
}

function toDb(amplitude: number): number {
	return amplitude > 0 ? 20 * Math.log10(amplitude) : -Infinity;
}

function samplePeakOf(channels: readonly Float32Array[]): number {
	let peak = 0;
	for (const channel of channels) {
		for (let i = 0; i < channel.length; i++) {
			const value = Math.abs(channel[i] as number);
			if (value > peak) peak = value;
		}
	}
	return peak;
}

/** Taps on each side of an interpolated point. */
const TRUE_PEAK_HALF_TAPS = 12;
let truePeakKernel: Float64Array[] | undefined;

/** Interpolation filters of phases 1..3 of 4 (Hann-windowed sinc, 24 taps each, normalised to unit DC gain). */
function truePeakFilters(): Float64Array[] {
	if (truePeakKernel) return truePeakKernel;
	const phases: Float64Array[] = [];
	const taps = 2 * TRUE_PEAK_HALF_TAPS;
	for (let p = 1; p < TRUE_PEAK_OVERSAMPLING; p++) {
		const fraction = p / TRUE_PEAK_OVERSAMPLING;
		const kernel = new Float64Array(taps);
		let sum = 0;
		for (let n = 0; n < taps; n++) {
			// Sample offset of tap n relative to the point between samples i and i + 1.
			const t = n - (TRUE_PEAK_HALF_TAPS - 1) - fraction;
			const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
			const window = 0.5 + 0.5 * Math.cos((Math.PI * t) / (TRUE_PEAK_HALF_TAPS + 1));
			kernel[n] = sinc * window;
			sum += kernel[n] as number;
		}
		for (let n = 0; n < taps; n++) kernel[n] = (kernel[n] as number) / sum;
		phases.push(kernel);
	}
	truePeakKernel = phases;
	return phases;
}

/**
 * Estimated true peak (linear): the sample peak, or a larger value
 * interpolated at 1/4, 2/4 and 3/4 between samples. Only the gaps next to a
 * sample within 6 dB of the sample peak are interpolated (an inter-sample
 * peak more than 6 dB above both neighbours needs a pathological signal),
 * which keeps a 20 minute mix to a fraction of a second.
 */
function truePeakOf(channels: readonly Float32Array[], samplePeak: number): number {
	if (samplePeak === 0) return 0;
	const phases = truePeakFilters();
	const threshold = samplePeak / 2;
	let peak = samplePeak;
	for (const channel of channels) {
		const length = channel.length;
		for (let i = 0; i < length; i++) {
			const here = Math.abs(channel[i] as number);
			const next = i + 1 < length ? Math.abs(channel[i + 1] as number) : 0;
			if (here < threshold && next < threshold) continue;
			for (const kernel of phases) {
				let value = 0;
				for (let n = 0; n < kernel.length; n++) {
					const index = i + n - (TRUE_PEAK_HALF_TAPS - 1);
					if (index >= 0 && index < length) value += (kernel[n] as number) * (channel[index] as number);
				}
				const magnitude = Math.abs(value);
				if (magnitude > peak) peak = magnitude;
			}
		}
	}
	return peak;
}

/** Options of {@link normalizeLoudness}. */
export interface LoudnessOptions {
	/** Integrated loudness to reach (LUFS). Default {@link DEFAULT_TARGET_LUFS} (-14). */
	targetLufs?: number;
	/**
	 * Largest true peak allowed after the gain (dBTP). Default
	 * {@link DEFAULT_TRUE_PEAK_CEILING_DB} (-1). When the target gain would
	 * push the true peak above it, the gain is capped instead (the result is
	 * then quieter than the target, never clipped).
	 */
	ceilingDb?: number;
}

/** Result of {@link normalizeLoudness}. */
export interface LoudnessNormalization {
	/** The measurement before the gain. */
	readonly input: LoudnessMeasurement;
	/** Gain applied (dB); 0 for a silent mix. */
	readonly gainDb: number;
	/** Integrated loudness after the gain (LUFS): `input.integratedLufs + gainDb`. */
	readonly outputLufs: number;
	/** True peak after the gain (dBTP). */
	readonly outputTruePeakDb: number;
	/** Whether the ceiling capped the gain below the target. */
	readonly limited: boolean;
	/** Whether the mix was silent (nothing above the absolute gate), so no gain was applied. */
	readonly silent: boolean;
}

/** What is wrong with `options` (English), or `null` when {@link normalizeLoudness} accepts them. */
export function loudnessOptionsProblem(options: LoudnessOptions): string | null {
	if (typeof options !== 'object' || options === null) return `loudness must be an object or false, got ${String(options)}`;
	const target = options.targetLufs ?? DEFAULT_TARGET_LUFS;
	const ceiling = options.ceilingDb ?? DEFAULT_TRUE_PEAK_CEILING_DB;
	if (!(typeof target === 'number' && Number.isFinite(target) && target <= 0 && target >= -70)) return `targetLufs must be a number in -70..0, got ${String(target)}`;
	if (!(typeof ceiling === 'number' && Number.isFinite(ceiling) && ceiling <= 0)) return `ceilingDb must be a finite number <= 0, got ${String(ceiling)}`;
	return null;
}

/**
 * Bring `channels` to `targetLufs` integrated loudness (BS.1770-4) with one
 * constant gain, applied in place, capped so the true peak stays at or
 * below `ceilingDb`. A mix with nothing above the absolute gate is left
 * untouched (`silent`). Deterministic: the same samples give the same gain
 * and the same output.
 */
export function normalizeLoudness(channels: readonly Float32Array[], sampleRate: number, options: LoudnessOptions = {}): LoudnessNormalization {
	const problem = loudnessOptionsProblem(options);
	if (problem) throw new RangeError(`normalizeLoudness: ${problem}`);
	const target = options.targetLufs ?? DEFAULT_TARGET_LUFS;
	const ceiling = options.ceilingDb ?? DEFAULT_TRUE_PEAK_CEILING_DB;
	const input = measureLoudness(channels, sampleRate);
	if (!Number.isFinite(input.integratedLufs)) {
		return { input, gainDb: 0, outputLufs: input.integratedLufs, outputTruePeakDb: input.truePeakDb, limited: false, silent: true };
	}
	let gainDb = target - input.integratedLufs;
	let limited = false;
	if (input.truePeakDb + gainDb > ceiling) {
		gainDb = ceiling - input.truePeakDb;
		limited = true;
	}
	const gain = 10 ** (gainDb / 20);
	for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] = (channel[i] as number) * gain;
	return { input, gainDb, outputLufs: input.integratedLufs + gainDb, outputTruePeakDb: input.truePeakDb + gainDb, limited, silent: false };
}
