// CF-304: audio decoding (cache cap, LRU, undecodable assets) and the offline mix, checked sample by
// sample with PCM WAV written by the test, plus Opus (WebCodecs) for real codec paths.
import type { AssetRef, AudioNode, AudioTrack, CFDocument, Node, VideoNode } from '@canvasforge/core';
import type { AssetLoader } from '@canvasforge/renderer-pixi';
import { beforeAll, describe, expect, it } from 'vitest';
import { AudioDecodeCache, AudioProbeError, decodeAudioBlob, probeAudio, renderAudioMix } from '../src/index.js';
import { opusSupported, opusWebm, ramp, rms, signal, videoWithAudio, wavBytes } from './audio-media.js';

const RATE = 48_000;
const identity = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

function audioNode(id: string, assetId: string, extra: Partial<AudioNode> = {}): AudioNode {
	return { id, type: 'audio', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, trimInMs: 0, volume: 1, ...extra };
}

function videoNode(id: string, assetId: string, extra: Partial<VideoNode> = {}): VideoNode {
	return { id, type: 'video', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, width: 32, height: 32, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: false, ...extra };
}

function makeDoc(durationMs: number, nodes: Node[], assets: Record<string, AssetRef>, audioTracks: AudioTrack[] = []): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'd',
		title: 't',
		width: 64,
		height: 64,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets,
		variables: {},
		scenes: [{ id: 's', name: 's', durationMs, layers: [{ id: 'l', name: 'l', visible: true, locked: false, opacity: 1, children: nodes }] }],
		audioTracks
	};
}

function wavAsset(id: string, durationMs: number, kind: 'audio' | 'video' = 'audio'): AssetRef {
	return kind === 'audio' ? { id, kind, src: `asset:${id}.wav`, mime: 'audio/wav', durationMs } : { id, kind, src: `asset:${id}.wav`, mime: 'audio/wav', durationMs, hasAudio: true, width: 32, height: 32 };
}

function loader(table: Record<string, Uint8Array>): AssetLoader & { loads: string[] } {
	const loads: string[] = [];
	return {
		loads,
		async loadBytes(asset) {
			loads.push(asset.id);
			const bytes = table[asset.id];
			if (!bytes) throw new Error(`no bytes for ${asset.id}`);
			return bytes;
		}
	};
}

/** Sample of `buffer` (channel `c`) at document ms `ms` (mix starting at 0). */
function at(buffer: AudioBuffer, ms: number, c = 0): number {
	return buffer.getChannelData(c)[Math.round((ms * buffer.sampleRate) / 1000)] as number;
}

const RAMP_S = 2;
let rampWav: Uint8Array;
let dcWav: Uint8Array;
let quarterWav: Uint8Array;

beforeAll(() => {
	rampWav = wavBytes([signal(RAMP_S, RATE, ramp(RAMP_S))], RATE);
	dcWav = wavBytes([signal(1, RATE, () => 0.5)], RATE);
	quarterWav = wavBytes([signal(1, RATE, () => 0.25)], RATE);
});

describe('decodeAudioBlob and probeAudio (CF-304)', () => {
	it('decodes PCM WAV exactly and probes it', async () => {
		const stereo = wavBytes([signal(0.5, 22_050, () => 0.25), signal(0.5, 22_050, () => -0.5)], 22_050);
		const buffer = await decodeAudioBlob(new Blob([stereo as Uint8Array<ArrayBuffer>]));
		expect([buffer.sampleRate, buffer.numberOfChannels, buffer.length]).toEqual([22_050, 2, 11_025]);
		expect(buffer.getChannelData(0)[100]).toBeCloseTo(0.25, 4);
		expect(buffer.getChannelData(1)[11_000]).toBeCloseTo(-0.5, 4);
		const probe = await probeAudio(stereo);
		expect(probe).toMatchObject({ durationMs: 500, sampleRate: 22_050, channels: 2, canDecode: true });
		await expect(probeAudio(new Uint8Array(300).fill(7))).rejects.toBeInstanceOf(AudioProbeError);
		await expect(probeAudio(new Uint8Array(300).fill(7))).rejects.toMatchObject({ code: 'unsupported' });
	});

	it('decodes Opus in WebM (WebCodecs) at 48 kHz', async () => {
		expect(await opusSupported(), 'Opus encode + decode in this browser').toBe(true);
		const bytes = await opusWebm([signal(1, RATE, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t))]);
		const probe = await probeAudio(bytes);
		expect(probe).toMatchObject({ codec: 'opus', sampleRate: 48_000, canDecode: true });
		expect(Math.abs(probe.durationMs - 1000)).toBeLessThanOrEqual(30);
		const buffer = await decodeAudioBlob(new Blob([bytes as Uint8Array<ArrayBuffer>]));
		expect(buffer.sampleRate).toBe(48_000);
		expect(rms(buffer.getChannelData(0), 4800, 43_200)).toBeCloseTo(0.5 / Math.SQRT2, 1);
	});
});

describe('renderAudioMix (CF-304)', () => {
	it('follows a fade-in on a constant-amplitude clip, sample by sample', async () => {
		const doc = makeDoc(1000, [], { dc: wavAsset('dc', 1000) }, [{ id: 't', name: 't', clips: [{ assetId: 'dc', startMs: 0, trimInMs: 0, durationMs: 1000, volume: 1, fadeInMs: 400, fadeOutMs: 200 }] }]);
		const mix = await renderAudioMix(doc, { assets: loader({ dc: dcWav }) });
		expect([mix.numberOfChannels, mix.sampleRate, mix.length]).toEqual([2, 48_000, 48_000]);
		for (const [ms, gain] of [
			[0, 0],
			[100, 0.25],
			[200, 0.5],
			[300, 0.75],
			[400, 1],
			[700, 1],
			[850, 0.75],
			[900, 0.5],
			[950, 0.25]
		] as const) {
			expect(at(mix, ms), `left at ${ms} ms`).toBeCloseTo(0.5 * gain, 2);
			expect(at(mix, ms, 1), `right at ${ms} ms`).toBeCloseTo(0.5 * gain, 2);
		}
	});

	it('plays the trimmed segment from its scene start, at the video playback rate', async () => {
		const assets = { r: wavAsset('r', RAMP_S * 1000), rv: wavAsset('rv', RAMP_S * 1000, 'video') };
		const bytes = loader({ r: rampWav, rv: rampWav });
		const f = ramp(RAMP_S);
		const trimmed = await renderAudioMix(makeDoc(800, [audioNode('n', 'r', { trimInMs: 500 })], assets), { assets: bytes });
		for (const ms of [0, 100, 400, 799]) expect(at(trimmed, ms), `trim at ${ms} ms`).toBeCloseTo(f((500 + ms) / 1000), 2);

		const clipped = await renderAudioMix(makeDoc(1000, [audioNode('n', 'r', { trimInMs: 200, clip: { startMs: 300, durationMs: 400 } })], assets), { assets: bytes });
		expect(at(clipped, 200)).toBe(0);
		expect(at(clipped, 350)).toBeCloseTo(f(0.25), 2);
		expect(at(clipped, 650)).toBeCloseTo(f(0.55), 2);
		expect(at(clipped, 800)).toBe(0);

		const fast = await renderAudioMix(makeDoc(900, [videoNode('v', 'rv', { playbackRate: 2, trimInMs: 100 })], assets), { assets: bytes });
		for (const ms of [0, 200, 500, 800]) expect(at(fast, ms), `rate 2 at ${ms} ms`).toBeCloseTo(f((100 + 2 * ms) / 1000), 2);
	});

	it('sums overlapping clips and mixes a window of the document', async () => {
		const assets = { q: wavAsset('q', 1000) };
		const doc = makeDoc(1500, [audioNode('n', 'q')], assets, [{ id: 't', name: 't', clips: [{ assetId: 'q', startMs: 500, trimInMs: 0, durationMs: 1000, volume: 1 }] }]);
		const mix = await renderAudioMix(doc, { assets: loader({ q: quarterWav }) });
		expect(at(mix, 250)).toBeCloseTo(0.25, 3);
		expect(at(mix, 750)).toBeCloseTo(0.5, 3);
		expect(at(mix, 1250)).toBeCloseTo(0.25, 3);
		const window = await renderAudioMix(doc, { assets: loader({ q: quarterWav }), startMs: 600, durationMs: 600, sampleRate: 24_000, channels: 1 });
		expect([window.numberOfChannels, window.sampleRate, window.length]).toEqual([1, 24_000, 14_400]);
		expect(at(window, 100)).toBeCloseTo(0.5, 3);
		expect(at(window, 500)).toBeCloseTo(0.25, 3);
	});

	it('is deterministic: two renders give identical samples', async () => {
		const assets = { r: wavAsset('r', RAMP_S * 1000), q: wavAsset('q', 1000) };
		const doc = makeDoc(
			1200,
			[audioNode('n', 'r', { trimInMs: 123, fadeInMs: 300, volume: { keyframes: [{ atMs: 0, value: 0.5 }, { atMs: 1200, value: 1.5, easing: 'ease_in_out' }] } })],
			assets,
			[{ id: 't', name: 't', clips: [{ assetId: 'q', startMs: 77, trimInMs: 10, durationMs: 900, volume: 0.7, fadeOutMs: 250 }] }]
		);
		const a = await renderAudioMix(doc, { assets: loader({ r: rampWav, q: quarterWav }) });
		const b = await renderAudioMix(doc, { assets: loader({ r: rampWav, q: quarterWav }) });
		for (let c = 0; c < 2; c++) expect(a.getChannelData(c)).toEqual(b.getChannelData(c));
		expect(rms(a.getChannelData(0))).toBeGreaterThan(0.1);
	});

	it('hears unmuted video audio and not muted video audio (VP9/VP8 + Opus WebM)', async () => {
		expect(await opusSupported(), 'Opus encode + decode in this browser').toBe(true);
		const clip = await videoWithAudio(signal(1, RATE, (t) => 0.5 * Math.sin(2 * Math.PI * 330 * t)), 1);
		const asset: AssetRef = { id: 'vid', kind: 'video', src: 'asset:vid.webm', mime: 'video/webm', width: 32, height: 32, durationMs: 1000, hasAudio: true };
		const bytes = loader({ vid: clip });
		const loud = await renderAudioMix(makeDoc(1000, [videoNode('v', 'vid')], { vid: asset }), { assets: bytes });
		expect(rms(loud.getChannelData(0), 4800, 43_200)).toBeCloseTo(0.5 / Math.SQRT2, 1);
		const muted = await renderAudioMix(makeDoc(1000, [videoNode('v', 'vid', { muted: true })], { vid: asset }), { assets: bytes });
		expect(rms(muted.getChannelData(0))).toBe(0);
		const noTrack = await renderAudioMix(makeDoc(1000, [videoNode('v', 'vid')], { vid: { ...asset, hasAudio: false } }), { assets: bytes });
		expect(rms(noTrack.getChannelData(0))).toBe(0);
	});

	it('plays an undecodable asset as silence with one warning, and honours an abort signal', async () => {
		const warnings: string[] = [];
		const assets = { junk: { id: 'junk', kind: 'audio', src: 'asset:junk', mime: 'audio/ogg', durationMs: 1000 } as AssetRef, q: wavAsset('q', 1000) };
		const doc = makeDoc(500, [audioNode('a', 'junk'), audioNode('b', 'junk', { trimInMs: 100 }), audioNode('c', 'q', { volume: 2 })], assets);
		const cache = new AudioDecodeCache({ assets: loader({ junk: new Uint8Array(400).fill(9), q: quarterWav }), onWarning: (_id, message) => warnings.push(message) });
		const mix = await renderAudioMix(doc, { cache });
		expect(at(mix, 250)).toBeCloseTo(0.5, 3);
		await renderAudioMix(doc, { cache });
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toMatch(/junk/u);
		const controller = new AbortController();
		controller.abort();
		await expect(renderAudioMix(doc, { cache, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
	});
});

describe('renderAudioMix abort (CF-304)', () => {
	it('rejects as soon as the signal aborts, also while an asset is still decoding', async () => {
		const pending = new Promise<AudioBuffer | null>(() => undefined);
		const slow = { peek: () => undefined, get: () => pending };
		const doc = makeDoc(1000, [audioNode('n', 'q')], { q: wavAsset('q', 1000) });
		const controller = new AbortController();
		const mix = renderAudioMix(doc, { cache: slow, signal: controller.signal });
		let settled = false;
		void mix.catch(() => (settled = true));
		await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
		expect(settled).toBe(false);
		controller.abort();
		await expect(mix).rejects.toMatchObject({ name: 'AbortError' });
		const reason = new AbortController();
		const custom = renderAudioMix(doc, { cache: slow, signal: reason.signal });
		reason.abort(new Error('cancelled by the user'));
		await expect(custom).rejects.toThrow('cancelled by the user');
	});
});

describe('sample-rate conversion at decode (CF-304)', () => {
	/** RMS of a 1 s, 0.5-amplitude sine at `hz` in a `rate` WAV, mixed by renderAudioMix at 48 kHz (middle 0.8 s). */
	async function mixedRms(hz: number, rate: number): Promise<number> {
		const wav = wavBytes([signal(1, rate, (t) => 0.5 * Math.sin(2 * Math.PI * hz * t))], rate);
		const doc = makeDoc(1000, [], { s: wavAsset('s', 1000) }, [{ id: 't', name: 't', clips: [{ assetId: 's', startMs: 0, trimInMs: 0, durationMs: 1000, volume: 1 }] }]);
		const mix = await renderAudioMix(doc, { assets: loader({ s: wav }), channels: 1 });
		expect(mix.sampleRate).toBe(48_000);
		return rms(mix.getChannelData(0), 4800, 43_200);
	}

	it('keeps the treble of a 44.1 kHz file in the 48 kHz mix (linear interpolation lost 1.5 dB at 10 kHz, 4 dB at 18 kHz)', async () => {
		const ideal = 0.5 / Math.SQRT2;
		const db = (value: number) => 20 * Math.log10(value / ideal);
		expect(Math.abs(db(await mixedRms(1000, 44_100)))).toBeLessThan(0.05);
		expect(Math.abs(db(await mixedRms(10_000, 44_100)))).toBeLessThan(0.1);
		expect(Math.abs(db(await mixedRms(15_000, 44_100)))).toBeLessThan(0.1);
		expect(Math.abs(db(await mixedRms(18_000, 44_100)))).toBeLessThan(0.5);
	});

	it('removes content above the output Nyquist when downsampling instead of aliasing it', async () => {
		// A 30 kHz tone in a 96 kHz file would fold to 18 kHz at 48 kHz.
		expect(await mixedRms(30_000, 96_000)).toBeLessThan(0.005);
		expect(Math.abs(20 * Math.log10((await mixedRms(5000, 96_000)) / (0.5 / Math.SQRT2)))).toBeLessThan(0.05);
	});

	it('decodes to the asked rate with the media time kept (a 2 s ramp at 22.05 kHz read at 48 kHz)', async () => {
		const blob = new Blob([wavBytes([signal(RAMP_S, 22_050, ramp(RAMP_S))], 22_050) as Uint8Array<ArrayBuffer>]);
		const buffer = await decodeAudioBlob(blob, 48_000);
		expect([buffer.sampleRate, buffer.length]).toEqual([48_000, 96_000]);
		const f = ramp(RAMP_S);
		for (const s of [0.25, 1, 1.75]) expect(buffer.getChannelData(0)[Math.round(s * 48_000)]).toBeCloseTo(f(s), 3);
		const cache = new AudioDecodeCache({ assets: loader({ r: wavBytes([signal(0.5, 44_100, () => 0.1)], 44_100) }) });
		const a = await cache.get(wavAsset('r', 500));
		const b = await cache.get(wavAsset('r', 500), 24_000);
		expect([a?.sampleRate, b?.sampleRate, cache.stats().decodes]).toEqual([48_000, 24_000, 2]);
		expect(cache.peek(wavAsset('r', 500), 24_000)).toBe(b);
	});
});

describe('AudioDecodeCache (CF-304)', () => {
	it('keeps decoded audio under its byte cap, least recently used out first', async () => {
		// 0.25 s of 48 kHz mono = 12,000 samples = 48,000 bytes each.
		const short = wavBytes([signal(0.25, RATE, () => 0.1)], RATE);
		const bytes = loader({ a: short, b: short, c: short, big: wavBytes([signal(1, RATE, () => 0.1)], RATE) });
		const warnings: string[] = [];
		const cache = new AudioDecodeCache({ assets: bytes, maxBytes: 100_000, onWarning: (id) => warnings.push(id) });
		const asset = (id: string) => wavAsset(id, 250);
		const [first, again] = await Promise.all([cache.get(asset('a')), cache.get(asset('a'))]);
		expect(first).toBe(again);
		expect(cache.stats()).toMatchObject({ entries: 1, bytes: 48_000, decodes: 1 });
		await cache.get(asset('b'));
		expect(cache.peek(asset('a'))).toBe(first);
		await cache.get(asset('c'));
		// a was used after b, so b goes.
		expect(cache.stats()).toMatchObject({ entries: 2, bytes: 96_000, evictions: 1, assetIds: ['a', 'c'] });
		expect(cache.peek(asset('b'))).toBeUndefined();
		await cache.get(asset('b'));
		expect(cache.stats()).toMatchObject({ decodes: 4, assetIds: ['c', 'b'] });
		expect(cache.stats().seconds).toBeCloseTo(0.5, 6);
		// One asset bigger than the whole cap is silence, with one warning.
		expect(await cache.get(wavAsset('big', 1000))).toBeNull();
		expect(await cache.get(wavAsset('big', 1000))).toBeNull();
		expect(warnings).toEqual(['big']);
		expect(cache.stats().assetIds).toEqual(['c', 'b']);
		cache.destroy();
		expect(await cache.get(asset('a'))).toBeNull();
	});

	it('decodes one asset at a time and never evicts retained audio: what does not fit is silent, retried when the retained set changes', async () => {
		const short = wavBytes([signal(0.375, RATE, () => 0.1)], RATE);
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const loads: string[] = [];
		const cache = new AudioDecodeCache({
			assets: {
				async loadBytes(asset) {
					loads.push(asset.id);
					if (asset.id === 'a') await gate;
					return short;
				}
			},
			maxBytes: 100_000,
			onWarning: () => undefined
		});
		const a = wavAsset('a', 375);
		const b = wavAsset('b', 375);
		const owner = {};
		cache.retain(owner, [a, b]);
		const both = Promise.all([cache.get(a), cache.get(b)]);
		await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
		await Promise.resolve();
		expect(loads).toEqual(['a']);
		release();
		const [first, second] = await both;
		expect(loads).toEqual(['a', 'b']);
		expect(first).not.toBeNull();
		expect(second).toBeNull();
		expect(cache.stats()).toMatchObject({ assetIds: ['a'], refused: 1, evictions: 0 });
		expect(cache.peek(b)).toBeNull();
		expect(await cache.get(b)).toBeNull();
		expect(cache.stats().decodes).toBe(2);
		// Only b retained now: a goes, b decodes again and fits.
		cache.retain(owner, [b]);
		expect(await cache.get(b)).not.toBeNull();
		expect(cache.stats()).toMatchObject({ assetIds: ['b'], evictions: 1, decodes: 3 });
	});

	it('warns once per missing, non-audio or undecodable asset and never rejects', async () => {
		const warnings: string[] = [];
		const cache = new AudioDecodeCache({ assets: loader({ junk: new Uint8Array(64) }), onWarning: (id) => warnings.push(id) });
		expect(await cache.get({ id: 'missing', kind: 'audio', src: 'asset:m', mime: 'audio/wav' })).toBeNull();
		expect(await cache.get({ id: 'missing', kind: 'audio', src: 'asset:m', mime: 'audio/wav' })).toBeNull();
		expect(await cache.get({ id: 'img', kind: 'image', src: 'asset:i', mime: 'image/png' })).toBeNull();
		expect(await cache.get({ id: 'junk', kind: 'audio', src: 'asset:j', mime: 'audio/wav' })).toBeNull();
		expect(cache.peek({ id: 'junk', kind: 'audio', src: 'asset:j', mime: 'audio/wav' })).toBeNull();
		expect(warnings).toEqual(['missing', 'img', 'junk']);
		// Refusing an asset over maxBytes rejects in decodeAudioBlob before growing unboundedly.
		const oneSec = wavBytes([signal(1, RATE, () => 0.1)], RATE);
		await expect(decodeAudioBlob(new Blob([oneSec as Uint8Array<ArrayBuffer>]), RATE, 100_000)).rejects.toThrow(/larger than/u);
	});
});
