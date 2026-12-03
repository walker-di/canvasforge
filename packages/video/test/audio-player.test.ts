// CF-304: the preview audio graph against an instrumented fake AudioContext: sources started at the
// right context time and offset on play, stopped on pause and seek, rescheduled beyond the drift
// threshold, silent while paused, context created lazily and closed on destroy.
import type { AssetRef, AudioNode, CFDocument, Node } from '@canvasforge/core';
import { describe, expect, it, vi } from 'vitest';
import { AUDIO_DECLICK_S, AUDIO_HORIZON_MS, AudioDecodeCache, createAudioPlayer, type AudioBufferProvider, type PlayerAudioContext } from '../src/index.js';
import { signal, wavBytes } from './audio-media.js';

const identity = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

function audioNode(id: string, extra: Partial<AudioNode> = {}): AudioNode {
	return { id, type: 'audio', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'a', trimInMs: 0, volume: 1, ...extra };
}

const ASSET: AssetRef = { id: 'a', kind: 'audio', src: 'asset:a.wav', mime: 'audio/wav', durationMs: 60_000 };

function makeDoc(scenes: [number, Node[]][], clips: { startMs: number; durationMs: number; trimInMs?: number }[] = []): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'd',
		title: 't',
		width: 64,
		height: 64,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets: { a: ASSET },
		variables: {},
		scenes: scenes.map(([durationMs, children], i) => ({ id: `s${i}`, name: `s${i}`, durationMs, layers: [{ id: `l${i}`, name: 'l', visible: true, locked: false, opacity: 1, children }] })),
		audioTracks: clips.length > 0 ? [{ id: 't', name: 't', clips: clips.map((clip) => ({ assetId: 'a', trimInMs: 0, volume: 1, ...clip })) }] : []
	};
}

interface ParamCall {
	kind: 'set' | 'ramp' | 'cancel';
	value: number;
	time: number;
}

function fakeParam(initial: number) {
	const calls: ParamCall[] = [];
	return {
		value: initial,
		calls,
		setValueAtTime(value: number, time: number) {
			calls.push({ kind: 'set', value, time });
		},
		linearRampToValueAtTime(value: number, time: number) {
			calls.push({ kind: 'ramp', value, time });
		},
		cancelScheduledValues(time: number) {
			calls.push({ kind: 'cancel', value: 0, time });
		}
	};
}

interface FakeSource {
	buffer: AudioBuffer | null;
	playbackRate: ReturnType<typeof fakeParam>;
	started: { when: number; offset: number } | undefined;
	stops: (number | undefined)[];
	connected: unknown[];
	disconnected: boolean;
	onended: (() => void) | null;
}

/** An AudioContext stand-in whose clock the test moves. */
function fakeContext(initialState = 'running') {
	const sources: FakeSource[] = [];
	const gains: { gain: ReturnType<typeof fakeParam>; disconnected: boolean }[] = [];
	const listeners = new Set<() => void>();
	const node = () => ({ connect: (target: unknown) => target, disconnect: () => undefined });
	const context = {
		currentTime: 10,
		state: initialState,
		resumes: 0,
		closed: false,
		destination: node(),
		createBufferSource() {
			const source: FakeSource & { connect(t: unknown): unknown; disconnect(): void; start(w?: number, o?: number): void; stop(w?: number): void } = {
				buffer: null,
				playbackRate: fakeParam(1),
				started: undefined,
				stops: [],
				connected: [],
				disconnected: false,
				onended: null,
				connect(target: unknown) {
					this.connected.push(target);
					return target;
				},
				disconnect() {
					this.disconnected = true;
				},
				start(when = 0, offset = 0) {
					this.started = { when, offset };
				},
				stop(when?: number) {
					this.stops.push(when);
				}
			};
			sources.push(source);
			return source;
		},
		createGain() {
			const gain = { gain: fakeParam(1), disconnected: false, connect: (target: unknown) => target, disconnect() {
				this.disconnected = true;
			} };
			gains.push(gain);
			return gain;
		},
		resume() {
			this.resumes++;
			return Promise.resolve();
		},
		close() {
			this.closed = true;
			this.state = 'closed';
			return Promise.resolve();
		},
		addEventListener(_type: string, listener: () => void) {
			listeners.add(listener);
		},
		removeEventListener(_type: string, listener: () => void) {
			listeners.delete(listener);
		},
		setState(state: string) {
			this.state = state;
			for (const listener of [...listeners]) listener();
		}
	};
	return { context, sources, gains, listeners };
}

/** A decoded-audio provider with one long buffer, ready at once (or after `release()`). */
function fakeCache(ready = true): AudioBufferProvider & { release(): void; gets: number } {
	const buffer = new AudioBuffer({ length: 48_000 * 60, numberOfChannels: 1, sampleRate: 48_000 });
	let available = ready;
	let resolve: (() => void) | undefined;
	const waiting = new Promise<void>((r) => (resolve = r));
	return {
		gets: 0,
		peek: () => (available ? buffer : undefined),
		get(this: { gets: number }) {
			this.gets++;
			return available ? Promise.resolve(buffer) : waiting.then(() => buffer);
		},
		release() {
			available = true;
			resolve?.();
		}
	};
}

function setup(doc: CFDocument, options: { state?: string; cache?: ReturnType<typeof fakeCache>; horizonMs?: number } = {}) {
	const fake = fakeContext(options.state);
	let created = 0;
	const cache = options.cache ?? fakeCache();
	const player = createAudioPlayer({
		assets: { loadBytes: () => Promise.reject(new Error('unused')) },
		cache,
		createContext: () => {
			created++;
			return fake.context as unknown as PlayerAudioContext;
		},
		...(options.horizonMs ? { horizonMs: options.horizonMs } : {})
	});
	return { player, fake, cache, created: () => created };
}

const started = (sources: FakeSource[]) => sources.filter((source) => source.started).map((source) => [source.started!.when, Number(source.started!.offset.toFixed(6))]);

describe('createAudioPlayer (CF-304)', () => {
	it('creates no context for a document without audio, nor while paused', () => {
		const silent = setup(makeDoc([[1000, []]]));
		silent.player.update({ doc: makeDoc([[1000, []]]), timeMs: 0, playing: true });
		expect(silent.created()).toBe(0);
		const doc = makeDoc([[1000, [audioNode('n')]]]);
		const paused = setup(doc);
		paused.player.update({ doc, timeMs: 0, playing: false });
		paused.player.update({ doc, timeMs: 500, playing: false });
		expect(paused.created()).toBe(0);
		expect(paused.player.context).toBeNull();
		expect(paused.player.stats().events).toBe(1);
	});

	it('schedules every overlapping event at the right context time and offset on play', () => {
		const doc = makeDoc(
			[
				[2000, [audioNode('first', { trimInMs: 1000 })]],
				[2000, [audioNode('second', { trimInMs: 250 })]]
			],
			[{ startMs: 3000, durationMs: 500, trimInMs: 40 }]
		);
		const { player, fake, created } = setup(doc);
		player.update({ doc, timeMs: 500, playing: true });
		expect(created()).toBe(1);
		// Context time 10 s is document 500 ms.
		expect(started(fake.sources)).toEqual([
			[10, 1.5],
			[11.5, 0.25],
			[12.5, 0.04]
		]);
		expect(fake.sources.map((source) => source.stops)).toEqual([[11.5], [13.5], [13]]);
		expect(player.stats()).toMatchObject({ activeSources: 3, started: 3, reschedules: 1, contextState: 'running' });
		// Gain automation starts at the source start; a source joining inside its event fades in over AUDIO_DECLICK_S.
		expect(fake.gains[1]?.gain.calls.slice(0, 2)).toEqual([
			{ kind: 'set', value: 0, time: 10 },
			{ kind: 'ramp', value: 1, time: 10 + AUDIO_DECLICK_S }
		]);
		expect(fake.gains[2]?.gain.calls[0]).toEqual({ kind: 'set', value: 1, time: 11.5 });
	});

	it('stays put within the drift threshold, reschedules beyond it on two ticks, and at once on a jump', () => {
		const doc = makeDoc([[5000, [audioNode('n')]]]);
		const { player, fake } = setup(doc);
		player.update({ doc, timeMs: 0, playing: true });
		fake.context.currentTime = 10.1;
		player.update({ doc, timeMs: 100, playing: true });
		player.update({ doc, timeMs: 120, playing: true });
		expect(player.stats()).toMatchObject({ reschedules: 1, started: 1 });
		player.update({ doc, timeMs: 140, playing: true });
		expect(player.stats().reschedules).toBe(1);
		player.update({ doc, timeMs: 141, playing: true });
		expect(player.stats()).toMatchObject({ reschedules: 2, started: 2, stopped: 1, activeSources: 1 });
		// The rescheduled source fades out over AUDIO_DECLICK_S and stops then.
		expect(fake.sources[0]?.stops).toEqual([5000 / 1000 + 10, 10.1 + AUDIO_DECLICK_S]);
		expect(fake.sources[1]?.started).toEqual({ when: 10.1, offset: 0.141 });
		// A seek while playing.
		player.update({ doc, timeMs: 3000, playing: true });
		expect(player.stats()).toMatchObject({ reschedules: 3, started: 3, stopped: 2 });
		expect(fake.sources[2]?.started).toEqual({ when: 10.1, offset: 3 });
	});

	it('stops everything on pause, plays nothing while paused, and resumes from the clock', () => {
		const doc = makeDoc([[2000, [audioNode('n')]], [2000, [audioNode('m')]]]);
		const { player, fake } = setup(doc);
		player.update({ doc, timeMs: 1000, playing: true });
		expect(player.stats().activeSources).toBe(2);
		player.update({ doc, timeMs: 1100, playing: false });
		expect(player.stats()).toMatchObject({ activeSources: 0, stopped: 2 });
		expect(fake.sources.every((source) => source.stops.includes(undefined) && source.disconnected)).toBe(true);
		const count = fake.sources.length;
		player.update({ doc, timeMs: 2500, playing: false });
		fake.context.currentTime = 20;
		player.update({ doc, timeMs: 3000, playing: false });
		expect(fake.sources.length).toBe(count);
		player.update({ doc, timeMs: 3000, playing: true });
		expect(started(fake.sources.slice(count))).toEqual([[20, 1]]);
		// At the end nothing plays.
		player.update({ doc, timeMs: 4000, playing: true });
		expect(player.stats().activeSources).toBe(0);
	});

	it('plays at the clock rate, reschedules on a rate or document change, and adds events within the horizon', () => {
		const doc = makeDoc([[30_000, [audioNode('early'), audioNode('late', { clip: { startMs: 15_000, durationMs: 1000 } })]]]);
		const { player, fake } = setup(doc, { horizonMs: 6000 });
		expect(AUDIO_HORIZON_MS).toBe(10_000);
		player.update({ doc, timeMs: 0, playing: true, rate: 2 });
		expect(fake.sources.map((source) => source.playbackRate.value)).toEqual([2]);
		expect(fake.sources[0]?.stops).toEqual([25]);
		fake.context.currentTime = 15;
		player.update({ doc, timeMs: 10_000, playing: true, rate: 2 });
		expect(started(fake.sources)).toEqual([
			[10, 0],
			[17.5, 0]
		]);
		player.update({ doc, timeMs: 10_000, playing: true, rate: 1 });
		expect(player.stats().reschedules).toBe(2);
		expect(fake.sources.slice(2).map((source) => [source.started?.when, source.playbackRate.value])).toEqual([
			[15, 1],
			[20, 1]
		]);
		const edited = makeDoc([[30_000, [audioNode('early', { trimInMs: 500 })]]]);
		player.update({ doc: edited, timeMs: 10_000, playing: true });
		expect(player.stats()).toMatchObject({ reschedules: 3, events: 1, activeSources: 1 });
		expect(fake.sources.at(-1)?.started).toEqual({ when: 15, offset: 10.5 });
	});

	it('waits for the context to run (autoplay), joins late-decoded audio, and closes the context on destroy', async () => {
		const doc = makeDoc([[4000, [audioNode('n')]]]);
		const cache = fakeCache(false);
		const { player, fake } = setup(doc, { state: 'suspended', cache });
		player.update({ doc, timeMs: 0, playing: true });
		expect(fake.context.resumes).toBe(1);
		expect(fake.sources).toEqual([]);
		player.update({ doc, timeMs: 16, playing: true });
		expect(fake.context.resumes).toBe(1);
		fake.context.setState('running');
		// The audio is still decoding: nothing to start yet.
		expect(fake.sources).toEqual([]);
		fake.context.currentTime = 10.5;
		cache.release();
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
		expect(fake.sources[0]?.started).toEqual({ when: 10.5, offset: 0.516 });
		player.setVolume(0.5);
		player.setMuted(true);
		expect(player.volume).toBe(0.5);
		expect(player.muted).toBe(true);
		expect(fake.gains[0]?.gain.calls.at(-1)).toEqual({ kind: 'ramp', value: 0, time: 10.515 });
		player.destroy();
		expect(fake.context.closed).toBe(true);
		expect(fake.listeners.size).toBe(0);
		expect(fake.sources[0]?.stops).toContain(undefined);
		player.update({ doc, timeMs: 100, playing: true });
		expect(fake.sources.length).toBe(1);
	});

	it('plays a real AudioContext graph without errors and closes it', async () => {
		const doc = makeDoc([[1000, [audioNode('n')]]]);
		const player = createAudioPlayer({ assets: { loadBytes: () => Promise.reject(new Error('unused')) }, cache: fakeCache() });
		player.update({ doc, timeMs: 0, playing: true });
		const context = player.context;
		expect(context).not.toBeNull();
		// Headless Chromium may keep the context suspended (no gesture, no device): either way nothing throws.
		expect(['running', 'suspended']).toContain(context?.state);
		player.update({ doc, timeMs: 100, playing: false });
		player.destroy();
		await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
		expect(player.context).toBeNull();
	});
	it('never clicks: pausing ramps sounding sources to silence before they stop, and a restart inside an event fades in', () => {
		const doc = makeDoc([[5000, [audioNode('n', { volume: 0.8 })]]]);
		const { player, fake } = setup(doc);
		player.update({ doc, timeMs: 0, playing: true });
		fake.context.currentTime = 11;
		player.update({ doc, timeMs: 1000, playing: true });
		player.update({ doc, timeMs: 1000, playing: false });
		const [first] = fake.sources;
		// Stopped at the end of a 10 ms fade from the gain it has now, not cut at full level.
		expect(first?.stops).toEqual([15, 11 + AUDIO_DECLICK_S]);
		expect(fake.gains[1]?.gain.calls.slice(-3)).toEqual([
			{ kind: 'cancel', value: 0, time: 11 },
			{ kind: 'set', value: 0.8, time: 11 },
			{ kind: 'ramp', value: 0, time: 11 + AUDIO_DECLICK_S }
		]);
		expect(first?.disconnected).toBe(false);
		first?.onended?.();
		expect(first?.disconnected).toBe(true);
		// Playing again from inside the event: the new source fades in from 0.
		fake.context.currentTime = 12;
		player.update({ doc, timeMs: 1000, playing: true });
		expect(fake.sources[1]?.started).toEqual({ when: 12, offset: 1 });
		expect(fake.gains[2]?.gain.calls.slice(0, 2)).toEqual([
			{ kind: 'set', value: 0, time: 12 },
			{ kind: 'ramp', value: 0.8, time: 12 + AUDIO_DECLICK_S }
		]);
		// A seek fades the playing source out too.
		fake.context.currentTime = 12.5;
		player.update({ doc, timeMs: 3000, playing: true });
		expect(fake.sources[1]?.stops.at(-1)).toBe(12.5 + AUDIO_DECLICK_S);
		expect(fake.sources[2]?.started).toEqual({ when: 12.5, offset: 3 });
	});

	it('keeps playing through edits that do not change the sound, and reschedules on edits that do', () => {
		const doc = makeDoc([[5000, [audioNode('n', { volume: 0.8 })]]]);
		const { player, fake } = setup(doc);
		player.update({ doc, timeMs: 1000, playing: true });
		fake.context.currentTime = 10.05;
		for (const edited of [{ ...doc, title: 'renamed' }, { ...doc, title: 'again' }, makeDoc([[5000, [audioNode('n', { volume: 0.8, name: 'Music' })]]])]) {
			player.update({ doc: edited, timeMs: 1050, playing: true });
		}
		expect(player.stats()).toMatchObject({ reschedules: 1, started: 1, stopped: 0, activeSources: 1 });
		expect(fake.sources[0]?.stops).toEqual([14]);
		const louder = makeDoc([[5000, [audioNode('n', { volume: 0.5 })]]]);
		player.update({ doc: louder, timeMs: 1050, playing: true });
		expect(player.stats()).toMatchObject({ reschedules: 2, started: 2, stopped: 1 });
	});

	it('retains the document audio in a capped cache: no decode on later edits or seeks, the asset that does not fit stays silent', async () => {
		// Two assets of 0.375 s 48 kHz mono = 72,000 decoded bytes each, under a 100,000-byte cap.
		const wav = wavBytes([signal(0.375, 48_000, () => 0.1)], 48_000);
		const loads: string[] = [];
		const warnings: string[] = [];
		const cache = new AudioDecodeCache({
			assets: {
				async loadBytes(asset) {
					loads.push(asset.id);
					return wav;
				}
			},
			maxBytes: 100_000,
			onWarning: (id) => warnings.push(id)
		});
		const assets = { a: { ...ASSET, id: 'a', durationMs: 375 }, b: { ...ASSET, id: 'b', src: 'asset:b.wav', durationMs: 375 } };
		const doc: CFDocument = { ...makeDoc([[2000, [audioNode('x'), audioNode('y', { assetId: 'b' })]]]), assets };
		const fake = fakeContext();
		const player = createAudioPlayer({ assets: { loadBytes: () => Promise.reject(new Error('unused')) }, cache, createContext: () => fake.context as unknown as PlayerAudioContext });
		player.update({ doc, timeMs: 0, playing: false });
		await vi.waitFor(() => expect(cache.stats().decodes).toBe(2));
		await cache.get(assets.b);
		expect(cache.stats()).toMatchObject({ entries: 1, assetIds: ['a'], evictions: 0, refused: 1 });
		expect(warnings).toEqual(['b']);
		// Edits while paused: one that changes the schedule (a volume), others that do not.
		for (let i = 0; i < 6; i++) {
			const edited: CFDocument = i % 2 === 0 ? { ...doc, title: `edit ${i}` } : { ...makeDoc([[2000, [audioNode('x', { volume: 0.5 + i / 10 }), audioNode('y', { assetId: 'b' })]]]), assets };
			player.update({ doc: edited, timeMs: 0, playing: false });
		}
		// Playing with seeks.
		player.update({ doc, timeMs: 0, playing: true });
		player.update({ doc, timeMs: 1500, playing: true });
		player.update({ doc, timeMs: 200, playing: true });
		await Promise.resolve();
		expect(loads).toEqual(['a', 'b']);
		expect(cache.stats()).toMatchObject({ decodes: 2, evictions: 0, assetIds: ['a'] });
		expect(fake.sources.every((source) => source.buffer?.length === 18_000)).toBe(true);
		player.destroy();
		// Released on destroy: a later owner that needs only b gets it decoded.
		expect(await cache.get(assets.b)).not.toBeNull();
	});

	it('warns once and does not retry every tick when the AudioContext cannot be created', () => {
		const doc = makeDoc([[5000, [audioNode('n')]]]);
		let attempts = 0;
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		try {
			const player = createAudioPlayer({
				assets: { loadBytes: () => Promise.reject(new Error('unused')) },
				cache: fakeCache(),
				createContext: () => {
					attempts++;
					throw new DOMException('too many contexts', 'NotSupportedError');
				}
			});
			for (let i = 0; i < 60; i++) player.update({ doc, timeMs: i * 16, playing: true });
			expect(attempts).toBe(1);
			expect(warn).toHaveBeenCalledTimes(1);
			// The next play tries again (the limit may have cleared), still without a new warning.
			player.update({ doc, timeMs: 1000, playing: false });
			player.update({ doc, timeMs: 1000, playing: true });
			player.update({ doc, timeMs: 1016, playing: true });
			expect(attempts).toBe(2);
			expect(warn).toHaveBeenCalledTimes(1);
			player.destroy();
		} finally {
			warn.mockRestore();
		}
	});

	it('asks for decoded audio at the context rate (48 kHz by default)', () => {
		const doc = makeDoc([[1000, [audioNode('n')]]]);
		const rates: (number | undefined)[] = [];
		const cache = fakeCache();
		const provider: AudioBufferProvider = { peek: (asset, rate) => (rates.push(rate), cache.peek(asset, rate)), get: (asset, rate) => (rates.push(rate), cache.get(asset, rate)) };
		const fake = fakeContext();
		const at44 = Object.assign(fake.context, { sampleRate: 44_100 });
		const player = createAudioPlayer({ assets: { loadBytes: () => Promise.reject(new Error('unused')) }, cache: provider, createContext: () => at44 as unknown as PlayerAudioContext });
		player.update({ doc, timeMs: 0, playing: false });
		expect(new Set(rates)).toEqual(new Set([48_000]));
		rates.length = 0;
		player.update({ doc, timeMs: 0, playing: true });
		expect(rates.length).toBeGreaterThan(0);
		expect(new Set(rates)).toEqual(new Set([44_100]));
		player.destroy();
	});

	it('recovers previously refused audio through cache.peek() once cache room frees up, and clear() forgets warnings', async () => {
		const wav = wavBytes([signal(0.375, 48_000, () => 0.2)], 48_000);
		const warnings: string[] = [];
		const cache = new AudioDecodeCache({
			assets: { loadBytes: async () => wav },
			maxBytes: 100_000,
			onWarning: (id) => warnings.push(id)
		});
		const assets = { a: { ...ASSET, id: 'a', durationMs: 375 }, b: { ...ASSET, id: 'b', src: 'asset:b.wav', durationMs: 375 } };
		const docBoth: CFDocument = { ...makeDoc([[1000, [audioNode('x'), audioNode('y', { assetId: 'b' })]]]), assets };
		const docBOnly: CFDocument = { ...makeDoc([[1000, [audioNode('y', { assetId: 'b' })]]]), assets };
		const fake = fakeContext();
		const player = createAudioPlayer({
			assets: { loadBytes: () => Promise.reject(new Error('unused')) },
			cache,
			createContext: () => fake.context as unknown as PlayerAudioContext
		});
		player.update({ doc: docBoth, timeMs: 0, playing: true });
		await vi.waitFor(() => expect(cache.stats().refused).toBe(1));
		expect(player.stats().activeSources).toBe(1);
		// Updating doc drops 'a' from retain(): peek(b) must return undefined (not null) so b retries and plays.
		player.update({ doc: docBOnly, timeMs: 100, playing: true });
		expect(cache.peek(assets.b)).toBeUndefined();
		await vi.waitFor(() => expect(cache.stats().assetIds).toEqual(['b']));
		expect(player.stats().activeSources).toBe(1);
		expect(fake.sources.at(-1)?.started).toBeDefined();
		// clear() also resets warned state so peek() returns undefined instead of null.
		cache.clear();
		expect(cache.peek(assets.b)).toBeUndefined();
		player.destroy();
	});

	it('applies master volume ramps from the current gain without resetting to 1 via cancelScheduledValues(0)', () => {
		const doc = makeDoc([[2000, [audioNode('n')]]]);
		const { player, fake } = setup(doc);
		player.update({ doc, timeMs: 0, playing: true });
		const master = fake.gains[0]!;
		master.gain.value = 0.25;
		player.setVolume(0.5);
		expect(master.gain.calls).toEqual([
			{ kind: 'cancel', value: 0, time: 10 },
			{ kind: 'set', value: 0.25, time: 10 },
			{ kind: 'ramp', value: 0.5, time: 10.015 }
		]);
		player.destroy();
	});

	it('preserves rate changes made while the AudioContext is suspended and deduplicates pending decode callbacks', async () => {
		const doc = makeDoc([[2000, [audioNode('n')]]]);
		const cache = fakeCache(false);
		const { player, fake } = setup(doc, { state: 'suspended', cache });
		player.update({ doc, timeMs: 0, playing: true, rate: 1.5 });
		// Update multiple frames while suspended and decoding: should only request decode once.
		for (let i = 1; i <= 5; i++) player.update({ doc, timeMs: i * 16, playing: true, rate: 2 });
		expect(cache.gets).toBe(1);
		cache.release();
		await Promise.resolve();
		await Promise.resolve();
		fake.context.setState('running');
		expect(fake.sources).toHaveLength(1);
		expect(fake.sources[0]?.playbackRate.value).toBe(2);
		player.destroy();
	});
});
