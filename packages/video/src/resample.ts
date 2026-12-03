// Band-limited sample-rate conversion of decoded audio (CF-304): a Kaiser-windowed sinc
// polyphase filter, so a 44.1 kHz file mixed at 48 kHz keeps its treble. Web Audio's
// AudioBufferSourceNode converts rates by linear interpolation, which loses several dB above
// 10 kHz; buffers are therefore converted once, at decode time, to the context's rate.

/** Zero crossings of the sinc on each side of the centre (filter half-width, in cutoff periods). */
export const RESAMPLE_ZERO_CROSSINGS = 24;
/** Cutoff as a fraction of the lower Nyquist frequency of the two rates. */
export const RESAMPLE_ROLLOFF = 0.95;
/** Kaiser window β (about 80 dB stopband). */
const KAISER_BETA = 8;
/** Most filter phases kept in the table; finer phases are rounded to the nearest of these. */
const MAX_PHASES = 4096;
/** Output samples per channel converted between two yields to the event loop. */
const SLICE = 1 << 18;

function gcd(a: number, b: number): number {
	while (b !== 0) [a, b] = [b, a % b];
	return a;
}

/** Modified Bessel function of the first kind, order 0 (series). */
function besselI0(x: number): number {
	let sum = 1;
	let term = 1;
	const half = x / 2;
	for (let k = 1; k < 64; k++) {
		term *= (half / k) * (half / k);
		sum += term;
		if (term < sum * 1e-16) break;
	}
	return sum;
}

/** The polyphase table: `phases` rows of `taps` coefficients (each row sums to 1). */
interface Kernel {
	readonly phases: number;
	readonly half: number;
	readonly taps: number;
	readonly table: Float32Array;
}

function makeKernel(fromRate: number, toRate: number, phases: number): Kernel {
	// Cutoff in cycles per input sample × 2 (1 = input Nyquist).
	const cutoff = Math.min(1, toRate / fromRate) * RESAMPLE_ROLLOFF;
	const width = RESAMPLE_ZERO_CROSSINGS / cutoff;
	const half = Math.ceil(width);
	const taps = 2 * half;
	const table = new Float32Array(phases * taps);
	const i0Beta = besselI0(KAISER_BETA);
	for (let p = 0; p < phases; p++) {
		const frac = p / phases;
		let sum = 0;
		const row = new Float64Array(taps);
		for (let j = 0; j < taps; j++) {
			// Input sample k = i - half + 1 + j sits at distance t = frac + half - 1 - j from the output position.
			const t = frac + half - 1 - j;
			if (Math.abs(t) >= width) continue;
			const x = cutoff * t;
			const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
			const r = t / width;
			const value = cutoff * sinc * (besselI0(KAISER_BETA * Math.sqrt(1 - r * r)) / i0Beta);
			row[j] = value;
			sum += value;
		}
		for (let j = 0; j < taps; j++) table[p * taps + j] = (row[j] as number) / sum;
	}
	return { phases, half, taps, table };
}

/** A macrotask yield (lets the page paint during a long conversion; never reads a clock). */
function yieldToEventLoop(): Promise<void> {
	if (typeof MessageChannel === 'undefined') return Promise.resolve();
	return new Promise((resolve) => {
		const channel = new MessageChannel();
		channel.port1.onmessage = () => {
			channel.port1.close();
			channel.port2.close();
			resolve();
		};
		channel.port2.postMessage(null);
	});
}

/**
 * Convert `channels` (sampled at `fromRate`) to `toRate`: output sample `n`
 * is the input signal at time `n / toRate` through a Kaiser-windowed sinc
 * low-pass ({@link RESAMPLE_ZERO_CROSSINGS} crossings per side, cutoff
 * {@link RESAMPLE_ROLLOFF} × the lower Nyquist frequency): for 44.1 kHz →
 * 48 kHz the level stays within 0.1 dB up to 15 kHz and 0.5 dB at 18 kHz
 * (the tests check it), and on downsampling content above the output
 * Nyquist is removed instead of aliasing. Output length `ceil(length × toRate / fromRate)`.
 * Deterministic (fixed-order float arithmetic, no clock); yields to the event
 * loop every `SLICE` output samples so the page stays responsive.
 * Equal rates return copies.
 */
export async function resampleChannels(channels: readonly Float32Array[], fromRate: number, toRate: number): Promise<Float32Array[]> {
	if (!(fromRate > 0 && toRate > 0 && Number.isInteger(fromRate) && Number.isInteger(toRate))) throw new RangeError(`resampleChannels: rates must be positive integers, got ${fromRate} -> ${toRate}`);
	if (fromRate === toRate) return channels.map((data) => data.slice());
	const g = gcd(fromRate, toRate);
	const up = toRate / g; // output samples per `down` input samples
	const down = fromRate / g;
	const phases = Math.min(up, MAX_PHASES);
	const { half, taps, table } = makeKernel(fromRate, toRate, phases);
	const inLength = channels[0]?.length ?? 0;
	const outLength = Math.ceil((inLength * toRate) / fromRate);
	const out = channels.map(() => new Float32Array(outLength));
	for (let start = 0; start < outLength; start += SLICE) {
		const end = Math.min(outLength, start + SLICE);
		for (let c = 0; c < channels.length; c++) {
			const input = channels[c] as Float32Array;
			const output = out[c] as Float32Array;
			for (let n = start; n < end; n++) {
				// Exact rational position n × down / up in input samples.
				const scaled = n * down;
				let i = Math.floor(scaled / up);
				let p = Math.round(((scaled - i * up) * phases) / up);
				if (p === phases) {
					p = 0;
					i++;
				}
				const first = i - half + 1;
				const row = p * taps;
				let acc = 0;
				if (first >= 0 && first + taps <= inLength) {
					for (let j = 0; j < taps; j++) acc += (input[first + j] as number) * (table[row + j] as number);
				} else {
					for (let j = 0; j < taps; j++) {
						const k = first + j;
						if (k >= 0 && k < inLength) acc += (input[k] as number) * (table[row + j] as number);
					}
				}
				output[n] = acc;
			}
		}
		if (end < outLength) await yieldToEventLoop();
	}
	return out;
}
