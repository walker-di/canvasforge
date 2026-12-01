/**
 * Generates the Studio demo music bed `apps/studio/src/lib/demo-audio.webm` (CF-304):
 * a quiet 24-second synthetic pad (four soft chords, each fading in and out
 * slowly over the next, sines with a little second and third harmonic and a
 * slow chorus) encoded as Opus in WebM with WebCodecs + mediabunny in headless
 * Chromium via Playwright. No recordings or third-party media: every sample
 * comes from the code below, so the output is free to redistribute.
 *
 * The script decodes the result again and checks it: under the 300 KB budget,
 * quiet (peak below -12 dBFS), and smooth (no sample-to-sample jump a click
 * would make, silent at both ends).
 *
 * Usage: `bun scripts/gen-demo-audio.ts [output.webm]`. The committed file was
 * made with it; rerun only to change the music.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = resolve(process.argv[2] ?? join(ROOT, 'apps/studio/src/lib/demo-audio.webm'));
const MAX_BYTES = 300 * 1024;
const ORIGIN = 'https://demo-audio.invalid';

const entry = Bun.resolveSync('mediabunny', join(ROOT, 'packages/video'));
const packageDir = entry.slice(0, entry.lastIndexOf('/dist/'));
const bundle = readFileSync(join(packageDir, 'dist/bundles/mediabunny.min.mjs'), 'utf8');

/** Runs in the page: synthesizes, encodes and re-decodes the pad. Plain JS (it is sent as text). */
const PAGE_SCRIPT = String.raw`
(async ({ seconds, sampleRate, bitrate }) => {
	const mb = await import('/mediabunny.mjs');
	if (!(await mb.canEncodeAudio('opus', { numberOfChannels: 2, sampleRate, bitrate }))) throw new Error('this Chromium cannot encode Opus');
	const length = seconds * sampleRate;
	const left = new Float32Array(length);
	const right = new Float32Array(length);
	const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
	// Fmaj7, Am7, Dm7, Cmaj7 in low-mid voicings (MIDI note numbers), six seconds each, with a soft bass an octave below.
	const chords = [
		[53, 57, 60, 64],
		[57, 60, 64, 67],
		[50, 57, 60, 65],
		[48, 55, 59, 64]
	];
	const step = seconds / chords.length;
	const attack = 2.2;
	const release = 2.6;
	// Raised cosine: smooth start and end, so no envelope corner can click.
	const rise = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x));
	for (const [index, notes] of chords.entries()) {
		const start = Math.max(0, index * step - 1);
		const fadeFrom = index === chords.length - 1 ? seconds - release : (index + 1) * step;
		const end = Math.min(seconds, fadeFrom + release);
		const bass = Math.min(...notes) - 12;
		const voices = [...notes.map((note) => ({ f: hz(note), a: 1 })), { f: hz(bass), a: 0.7 }];
		for (let i = Math.floor(start * sampleRate); i < Math.ceil(end * sampleRate); i++) {
			const t = i / sampleRate;
			const env = rise((t - start) / attack) * (1 - rise((t - fadeFrom) / release));
			if (env <= 0) continue;
			let l = 0;
			let r = 0;
			for (const [v, { f, a }] of voices.entries()) {
				const phase = v * 1.3;
				// Two copies detuned by 0.2%, one per side: a slow, gentle chorus.
				const lo = 2 * Math.PI * f * 0.999 * t + phase;
				const hi = 2 * Math.PI * f * 1.001 * t + phase;
				l += a * (Math.sin(lo) + 0.12 * Math.sin(2 * lo) + 0.04 * Math.sin(3 * lo));
				r += a * (Math.sin(hi) + 0.12 * Math.sin(2 * hi) + 0.04 * Math.sin(3 * hi));
			}
			left[i] += env * l;
			right[i] += env * r;
		}
	}
	let peak = 0;
	for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
	const gain = 0.18 / peak;
	for (let i = 0; i < length; i++) {
		left[i] *= gain;
		right[i] *= gain;
	}

	const target = new mb.BufferTarget();
	const output = new mb.Output({ format: new mb.WebMOutputFormat(), target });
	const source = new mb.AudioBufferSource({ codec: 'opus', bitrate });
	output.addAudioTrack(source);
	await output.start();
	for (let offset = 0; offset < length; offset += sampleRate) {
		const frames = Math.min(sampleRate, length - offset);
		const buffer = new AudioBuffer({ length: frames, numberOfChannels: 2, sampleRate });
		buffer.copyToChannel(left.subarray(offset, offset + frames), 0);
		buffer.copyToChannel(right.subarray(offset, offset + frames), 1);
		await source.add(buffer);
	}
	source.close();
	await output.finalize();
	const bytes = new Uint8Array(target.buffer);

	// Decode it again and measure what a listener gets.
	const context = new OfflineAudioContext(2, length, sampleRate);
	const decoded = await context.decodeAudioData(bytes.slice().buffer);
	let decodedPeak = 0;
	let jump = 0;
	for (let c = 0; c < decoded.numberOfChannels; c++) {
		const data = decoded.getChannelData(c);
		for (let i = 0; i < data.length; i++) {
			decodedPeak = Math.max(decodedPeak, Math.abs(data[i]));
			if (i > 0) jump = Math.max(jump, Math.abs(data[i] - data[i - 1]));
		}
	}
	const edge = (data, from, to) => data.subarray(from, to).reduce((max, x) => Math.max(max, Math.abs(x)), 0);
	const ch = decoded.getChannelData(0);
	const ends = Math.max(edge(ch, 0, sampleRate / 100), edge(ch, ch.length - sampleRate / 100, ch.length));
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return { base64: btoa(binary), durationS: decoded.duration, peak: decodedPeak, jump, ends };
})`;

const browser = await chromium.launch({ headless: true });
try {
	const page = await browser.newPage();
	await page.route(`${ORIGIN}/**`, (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === '/mediabunny.mjs') return route.fulfill({ status: 200, contentType: 'text/javascript', body: bundle });
		return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>demo audio</title>' });
	});
	await page.goto(`${ORIGIN}/`);
	const result = (await page.evaluate(`${PAGE_SCRIPT}(${JSON.stringify({ seconds: 24, sampleRate: 48_000, bitrate: 48_000 })})`)) as {
		base64: string;
		durationS: number;
		peak: number;
		jump: number;
		ends: number;
	};
	const bytes = Buffer.from(result.base64, 'base64');
	if (bytes.length > MAX_BYTES) throw new Error(`demo audio is ${bytes.length} bytes, over the ${MAX_BYTES} byte budget`);
	// -12 dBFS; a jump of 0.05 between samples is far above what the slow pad makes and well below a click.
	if (result.peak > 0.25) throw new Error(`demo audio peaks at ${result.peak.toFixed(3)}, louder than -12 dBFS`);
	if (result.jump > 0.05) throw new Error(`demo audio has a ${result.jump.toFixed(3)} sample-to-sample jump (a click)`);
	if (result.ends > 0.01) throw new Error(`demo audio is not silent at its ends (${result.ends.toFixed(4)})`);
	writeFileSync(OUTPUT, bytes);
	console.log(
		`wrote ${OUTPUT} (opus, ${bytes.length} bytes, ${result.durationS.toFixed(2)} s, peak ${result.peak.toFixed(3)}, max step ${result.jump.toFixed(4)}, ends ${result.ends.toFixed(4)})`
	);
} finally {
	await browser.close();
}
