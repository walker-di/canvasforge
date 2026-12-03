// CF-304: the audio schedule (scene offsets, clip windows, trims, rate, loops, silent nodes,
// transitions, document clips), gains (fades, clamping, volume keyframes), automation points and the
// audio commands.
import { describe, expect, it } from 'vitest';
import {
	AUDIO_GAIN_TOLERANCE,
	CommandError,
	MAX_AUDIO_VOLUME,
	addAudio,
	addAudioClip,
	addAudioTrack,
	audioGainAt,
	audioGainPoints,
	createStore,
	parseDocument,
	removeAudioClip,
	removeAudioTrack,
	renameAudioTrack,
	resolveAudioSchedule,
	resolveFrame,
	setKeyframe,
	updateAudioClip,
	videoMediaTime,
	type AssetRef,
	type AudioEvent,
	type AudioNode,
	type CFDocument,
	type GroupNode,
	type Node,
	type VideoNode
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function audio(id: string, extra: Partial<AudioNode> = {}): AudioNode {
	return { id, type: 'audio', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'a', trimInMs: 0, volume: 1, ...extra };
}

function video(id: string, extra: Partial<VideoNode> = {}): VideoNode {
	return {
		id,
		type: 'video',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		assetId: 'v',
		width: 64,
		height: 36,
		trimInMs: 0,
		playbackRate: 1,
		loop: false,
		volume: 1,
		muted: false,
		...extra
	};
}

function group(id: string, children: Node[], extra: Partial<GroupNode> = {}): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children, ...extra };
}

const ASSETS: Record<string, AssetRef> = {
	a: { id: 'a', kind: 'audio', src: 'asset:a.wav', mime: 'audio/wav', durationMs: 10_000 },
	short: { id: 'short', kind: 'audio', src: 'asset:s.wav', mime: 'audio/wav', durationMs: 400 },
	v: { id: 'v', kind: 'video', src: 'asset:v.webm', mime: 'video/webm', durationMs: 1000, hasAudio: true },
	silent: { id: 'silent', kind: 'video', src: 'asset:s.webm', mime: 'video/webm', durationMs: 1000, hasAudio: false },
	unknown: { id: 'unknown', kind: 'video', src: 'asset:u.webm', mime: 'video/webm', durationMs: 1000 }
};

function withScenes(...scenes: ReturnType<typeof scene>[]): CFDocument {
	return doc(scenes, { assets: { ...ASSETS } });
}

/** `[id, startMs, endMs, mediaStartMs]` of each event. */
function spans(events: readonly AudioEvent[]): [string, number, number, number][] {
	return events.map((event) => [event.id, event.startMs, event.endMs, event.mediaStartMs]);
}

describe('resolveAudioSchedule (CF-304)', () => {
	it('places audio nodes at their scene start (resolveTimeline) until the scene ends', () => {
		const d = withScenes(scene('s1', 1000, [audio('n1')]), scene('s2', 2000, [rect('r'), audio('n2')]), scene('s3', 1500, [audio('n3')]));
		const events = resolveAudioSchedule(d);
		expect(spans(events)).toEqual([
			['n1', 0, 1000, 0],
			['n2', 1000, 3000, 0],
			['n3', 3000, 4500, 0]
		]);
		expect(events[1]?.source).toEqual({ kind: 'node', nodeType: 'audio', nodeId: 'n2', sceneId: 's2', sceneIndex: 1, segment: 0 });
		expect(events[1]?.playbackRate).toBe(1);
		expect(events[1]?.gain).toMatchObject({ volumeOriginMs: 1000, spanStartMs: 1000, spanEndMs: 3000, fadeInMs: 0, fadeOutMs: 0 });
	});

	it('applies the clip window, trims and the asset end', () => {
		const d = withScenes(
			scene('s1', 1000, []),
			scene('s2', 3000, [
				audio('window', { clip: { startMs: 500, durationMs: 700 } }),
				audio('trim', { trimInMs: 300, trimOutMs: 800 }),
				audio('end', { assetId: 'short' }),
				audio('late', { assetId: 'short', trimInMs: 100, clip: { startMs: 2900, durationMs: 1000 } }),
				audio('past', { assetId: 'short', trimInMs: 400 }),
				audio('bad-out', { trimInMs: 9900, trimOutMs: 50 })
			])
		);
		expect(spans(resolveAudioSchedule(d))).toEqual([
			['trim', 1000, 1500, 300],
			['end', 1000, 1400, 0],
			['bad-out', 1000, 1100, 9900],
			['window', 1500, 2200, 0],
			['late', 3900, 4000, 100]
		]);
	});

	it('uses assetDurations over AssetRef.durationMs and plays unbounded without either', () => {
		const d = doc([scene('s', 2000, [audio('n')])], { assets: { a: { id: 'a', kind: 'audio', src: 'asset:a', mime: 'audio/ogg' } } });
		expect(spans(resolveAudioSchedule(d))).toEqual([['n', 0, 2000, 0]]);
		expect(spans(resolveAudioSchedule(d, { a: 700 }))).toEqual([['n', 0, 700, 0]]);
		expect(spans(resolveAudioSchedule(d, new Map([['a', 900]])))).toEqual([['n', 0, 900, 0]]);
	});

	it('maps video audio with videoMediaTime rules: rate, trims, end and loop passes', () => {
		const rated = withScenes(scene('s', 2000, [video('v', { playbackRate: 2, trimInMs: 100 })]));
		expect(spans(resolveAudioSchedule(rated))).toEqual([['v', 0, 450, 100]]);
		expect(resolveAudioSchedule(rated)[0]?.playbackRate).toBe(2);

		const looped = withScenes(scene('s', 2500, [video('v', { loop: true })]));
		expect(spans(resolveAudioSchedule(looped))).toEqual([
			['v', 0, 1000, 0],
			['v#1', 1000, 2000, 0],
			['v#2', 2000, 2500, 0]
		]);
		expect(resolveAudioSchedule(looped).map((event) => event.source.kind === 'node' && event.source.segment)).toEqual([0, 1, 2]);
		// All passes share one fade span.
		expect(new Set(resolveAudioSchedule(looped).map((event) => `${event.gain.spanStartMs}-${event.gain.spanEndMs}`))).toEqual(new Set(['0-2500']));
	});

	it('matches videoMediaTime at every whole ms of a looping, rated, trimmed, clipped video', () => {
		for (const node of [
			video('v', { loop: true, playbackRate: 1.5, trimInMs: 100, trimOutMs: 700, clip: { startMs: 250, durationMs: 3000 } }),
			video('v', { loop: true, playbackRate: 0.3, trimInMs: 40 }),
			video('v', { loop: false, playbackRate: 2.5, trimInMs: 10 }),
			video('v', { loop: true, playbackRate: 7, trimOutMs: 333 })
		]) {
			const d = withScenes(scene('s0', 500, []), scene('s', 4000, [node]));
			const events = resolveAudioSchedule(d);
			expect(events.length).toBeGreaterThan(0);
			for (let t = 0; t < 4500; t++) {
				const local = t - 500;
				const expected = local < 0 ? undefined : videoMediaTime(node, local, 1000, 4000);
				const event = events.find((e) => t >= e.startMs && t < e.endMs);
				const audible = expected !== undefined && expected.visible && !expected.ended;
				expect(event !== undefined, `t=${t} rate=${node.playbackRate}`).toBe(audible);
				if (event && expected) {
					const media = event.mediaStartMs + Math.floor((t - event.startMs) * event.playbackRate + 1e-6);
					expect(Math.abs(media - expected.mediaMs), `t=${t} rate=${node.playbackRate}`).toBeLessThanOrEqual(1);
				}
			}
		}
	});

	it('is silent for muted video, video without audio, hidden nodes and groups, hidden and guide layers', () => {
		const base = scene('s', 1000, [
			video('muted', { muted: true }),
			video('no-audio', { assetId: 'silent' }),
			video('unknown', { assetId: 'unknown' }),
			audio('hidden', { visible: false }),
			group('hidden-group', [audio('in-hidden-group')], { visible: false }),
			group('shown-group', [audio('in-group')])
		]);
		base.layers.push({ id: 'off', name: 'Off', visible: false, locked: false, opacity: 1, children: [audio('in-hidden-layer')] });
		base.layers.push({ id: 'guide', name: 'Guide', visible: true, locked: false, opacity: 1, role: 'guide', children: [audio('in-guide')] });
		base.layers.push({ id: 'faint', name: 'Faint', visible: true, locked: true, opacity: 0, children: [audio('in-transparent-layer', { opacity: 0 })] });
		const d = withScenes(base);
		expect(parseDocument(d).ok).toBe(true);
		expect(resolveAudioSchedule(d).map((event) => event.id)).toEqual(['in-group', 'in-transparent-layer']);
	});

	it('gates a node by every ancestor group clip window, keeping its own playback start', () => {
		const d = withScenes(scene('s', 2000, [group('g', [audio('n'), audio('m', { clip: { startMs: 600, durationMs: 1000 } })], { clip: { startMs: 300, durationMs: 400 } })]));
		expect(spans(resolveAudioSchedule(d))).toEqual([
			['n', 300, 700, 300],
			['m', 600, 700, 0]
		]);
	});

	it('plays the outgoing scene to its end and starts the incoming one at its start during a transition (D6)', () => {
		const d = withScenes(scene('a', 2000, [audio('out')]), scene('b', 2000, [audio('in')], { transitionIn: { kind: 'crossfade', durationMs: 1000 } }));
		const frame = resolveFrame(d, 1500);
		// The incoming scene is drawn frozen at its local time 0 over the tail of the outgoing one ...
		expect(frame.sceneIndex).toBe(0);
		expect(frame.transition?.toSceneIndex).toBe(1);
		// ... and is heard only from its own start, while the outgoing audio plays to the end of its scene.
		expect(spans(resolveAudioSchedule(d))).toEqual([
			['out', 0, 2000, 0],
			['in', 2000, 4000, 0]
		]);
		expect(audioGainAt(resolveAudioSchedule(d)[0] as AudioEvent, 1999)).toBe(1);
	});

	it('places document audio clips, capped at the asset end and the document end, sorted with nodes', () => {
		const d = withScenes(scene('s1', 2000, [audio('n', { clip: { startMs: 100, durationMs: 300 } })]), scene('s2', 2000, []));
		d.audioTracks = [
			{
				id: 'bgm',
				name: 'Music',
				clips: [
					{ assetId: 'a', startMs: 0, trimInMs: 200, durationMs: 9000, volume: 0.5, fadeInMs: 100, fadeOutMs: 500 },
					{ assetId: 'short', startMs: 50, trimInMs: 100, durationMs: 1000, volume: 1 },
					{ assetId: 'a', startMs: 5000, trimInMs: 0, durationMs: 100, volume: 1 }
				]
			},
			{ id: 'vo', name: 'Voice', clips: [{ assetId: 'v', startMs: 3000, trimInMs: 0, durationMs: 1000, volume: 2 }] }
		];
		expect(parseDocument(d).ok).toBe(true);
		const events = resolveAudioSchedule(d);
		expect(spans(events)).toEqual([
			['bgm/0', 0, 4000, 200],
			['bgm/1', 50, 350, 100],
			['n', 100, 400, 0],
			['vo/0', 3000, 4000, 0]
		]);
		expect(events[0]?.source).toEqual({ kind: 'clip', trackId: 'bgm', clipIndex: 0 });
		// The fade-out ends where the document cuts the clip.
		expect(events[0]?.gain).toMatchObject({ spanStartMs: 0, spanEndMs: 4000, fadeInMs: 100, fadeOutMs: 500, volumeOriginMs: 0 });
	});
});

describe('audioGainAt and audioGainPoints (CF-304, RF-07: volume and fades)', () => {
	const single = (node: AudioNode, sceneMs = 4000, before = 0): AudioEvent => {
		const scenes = before > 0 ? [scene('pre', before, []), scene('s', sceneMs, [node])] : [scene('s', sceneMs, [node])];
		return resolveAudioSchedule(withScenes(...scenes))[0] as AudioEvent;
	};

	it('fades in from the event start and out to the event end, linearly', () => {
		const event = single(audio('n', { fadeInMs: 1000, fadeOutMs: 500, volume: 0.8 }), 4000);
		const table: [number, number][] = [
			[0, 0],
			[250, 0.2],
			[500, 0.4],
			[1000, 0.8],
			[2000, 0.8],
			[3500, 0.8],
			[3750, 0.4],
			[3999, 0.8 * (1 / 500)],
			[4000, 0],
			[-1, 0]
		];
		for (const [t, gain] of table) expect(audioGainAt(event, t), `t=${t}`).toBeCloseTo(gain, 9);
	});

	it('clamps fades longer than half the event', () => {
		const event = single(audio('n', { assetId: 'short', fadeInMs: 3000, fadeOutMs: 900 }), 4000);
		expect(event.gain).toMatchObject({ spanStartMs: 0, spanEndMs: 400, fadeInMs: 200, fadeOutMs: 200 });
		expect(audioGainAt(event, 100)).toBeCloseTo(0.5, 9);
		expect(audioGainAt(event, 200)).toBeCloseTo(1, 9);
		expect(audioGainAt(event, 300)).toBeCloseTo(0.5, 9);
	});

	it('samples volume keyframes in scene-local time and clamps them to the schema range', () => {
		const event = single(
			audio('n', {
				volume: {
					keyframes: [
						{ atMs: 0, value: 0 },
						{ atMs: 1000, value: 2, easing: 'ease_in' },
						{ atMs: 2000, value: 4 }
					]
				}
			}),
			3000,
			1000
		);
		expect(event.startMs).toBe(1000);
		expect(audioGainAt(event, 1000)).toBeCloseTo(0, 9);
		expect(audioGainAt(event, 1500)).toBeCloseTo(1, 9);
		expect(audioGainAt(event, 2000)).toBeCloseTo(2, 9);
		expect(audioGainAt(event, 2500)).toBeLessThan(3);
		expect(audioGainAt(event, 3500)).toBeCloseTo(MAX_AUDIO_VOLUME, 9);
		const clip = resolveAudioSchedule({ ...withScenes(scene('s', 1000, [])), audioTracks: [{ id: 't', name: 't', clips: [{ assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 500, volume: 9 }] }] })[0] as AudioEvent;
		expect(audioGainAt(clip, 100)).toBe(MAX_AUDIO_VOLUME);
	});

	it('gives automation points that match audioGainAt within tolerance when joined linearly', () => {
		const cases: AudioEvent[] = [
			single(audio('n', { fadeInMs: 700, fadeOutMs: 1300 }), 4000),
			single(audio('n', { fadeInMs: 3000, fadeOutMs: 3000, volume: 1.7 }), 4000),
			single(
				audio('n', {
					fadeInMs: 1500,
					fadeOutMs: 800,
					volume: {
						keyframes: [
							{ atMs: 200, value: 0.2 },
							{ atMs: 900, value: 1.8, easing: 'ease_in_out' },
							{ atMs: 2100, value: 0.5, easing: { cubicBezier: [0.2, 0.9, 0.3, 1.4] } },
							{ atMs: 3000, value: 1 }
						]
					}
				}),
				4000,
				500
			),
			...resolveAudioSchedule(withScenes(scene('s', 2500, [video('v', { loop: true, fadeInMs: 400, fadeOutMs: 900, volume: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 2500, value: 3 }] } })])))
		];
		for (const event of cases) {
			const points = audioGainPoints(event);
			expect(points[0]?.timeMs).toBe(event.startMs);
			expect(points[points.length - 1]?.timeMs).toBe(event.endMs);
			for (let i = 1; i < points.length; i++) expect(points[i]!.timeMs).toBeGreaterThan(points[i - 1]!.timeMs);
			let max = 0;
			for (let t = event.startMs; t < event.endMs; t++) {
				const k = points.findIndex((point) => point.timeMs > t);
				const a = points[k - 1]!;
				const b = points[k]!;
				const linear = a.value + ((b.value - a.value) * (t - a.timeMs)) / (b.timeMs - a.timeMs);
				max = Math.max(max, Math.abs(linear - audioGainAt(event, t)));
			}
			expect(max, event.id).toBeLessThan(0.01);
		}
		// A constant volume with plain fades needs only the breakpoints.
		expect(audioGainPoints(single(audio('n', { fadeInMs: 500, fadeOutMs: 500 }), 4000)).map((point) => [point.timeMs, point.value])).toEqual([
			[0, 0],
			[500, 1],
			[3500, 1],
			[4000, 0]
		]);
		// A window inside the event.
		const window = audioGainPoints(single(audio('n', { fadeInMs: 1000 }), 4000), { startMs: 500, endMs: 2000 });
		expect(window.map((point) => [point.timeMs, Number(point.value.toFixed(6))])).toEqual([
			[500, 0.5],
			[1000, 1],
			[2000, 1]
		]);
	});

	it('follows short eased segments and steep cubicBezier curves within AUDIO_GAIN_TOLERANCE × peak', () => {
		/** Largest error of the points joined linearly against audioGainAt, every 0.25 ms, relative to the peak gain. */
		const relativeError = (event: AudioEvent): number => {
			const points = audioGainPoints(event);
			let k = 1;
			let max = 0;
			let peak = 1e-9;
			for (let t = event.startMs; t < event.endMs; t += 0.25) {
				while (points[k]!.timeMs <= t && k < points.length - 1) k++;
				const a = points[k - 1]!;
				const b = points[k]!;
				const linear = a.value + ((b.value - a.value) * (t - a.timeMs)) / (b.timeMs - a.timeMs);
				const exact = audioGainAt(event, t);
				peak = Math.max(peak, exact);
				max = Math.max(max, Math.abs(linear - exact));
			}
			return max / peak;
		};
		const keyed = (keyframes: { atMs: number; value: number; easing?: unknown }[], extra: Partial<AudioNode> = {}): AudioEvent =>
			single(audio('n', { volume: { keyframes } as AudioNode['volume'], ...extra }), 2000, 333);
		// An 18 ms ease_in segment (shorter than the 20 ms step): was 0.5 off (about 20 % of the gain).
		expect(relativeError(keyed([{ atMs: 673, value: 2.45, easing: 'ease_in' }, { atMs: 691, value: 0.46 }]))).toBeLessThanOrEqual(AUDIO_GAIN_TOLERANCE);
		// Steep easings over 300 ms: were about 0.0022 and 0.03 × the peak.
		expect(relativeError(keyed([{ atMs: 500, value: 0, easing: 'ease_in_out' }, { atMs: 800, value: 3.9 }]))).toBeLessThanOrEqual(AUDIO_GAIN_TOLERANCE);
		expect(relativeError(keyed([{ atMs: 500, value: 0, easing: { cubicBezier: [0.9, 0, 0.1, 1] } }, { atMs: 800, value: 3.9 }]))).toBeLessThanOrEqual(AUDIO_GAIN_TOLERANCE);
		// Seeded random keyframes (spacing 1..400 ms, every easing) under fades.
		let seed = 12345;
		const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
		const easings = ['linear', 'ease_in', 'ease_out', 'ease_in_out', { cubicBezier: [0.9, 0, 0.1, 1] }, { cubicBezier: [0.2, 1.6, 0.8, -0.6] }];
		for (let run = 0; run < 12; run++) {
			let at = Math.floor(next() * 100);
			const keyframes: { atMs: number; value: number; easing?: unknown }[] = [];
			while (at < 2000) {
				keyframes.push({ atMs: at, value: Math.round(next() * 400) / 100, easing: easings[Math.floor(next() * easings.length)] });
				at += 1 + Math.floor(next() * 400);
			}
			const event = keyed(keyframes, { fadeInMs: Math.floor(next() * 800), fadeOutMs: Math.floor(next() * 800) });
			expect(relativeError(event), `run ${run}`).toBeLessThanOrEqual(AUDIO_GAIN_TOLERANCE);
		}
	});
});

describe('audio commands (CF-304)', () => {
	const audioAsset: AssetRef = { id: 'aud-1', kind: 'audio', src: 'asset:a.ogg', mime: 'audio/ogg', durationMs: 5000, sha256: 'a'.repeat(64) };

	function store() {
		return createStore(withScenes(scene('s', 4000, [])));
	}

	it('addAudio adds the asset and node in one undo step', () => {
		const s = store();
		const id = addAudio(s, { sceneId: 's', layerId: 's-layer' }, { asset: audioAsset, node: audio('new', { assetId: 'aud-1', name: 'Music' }) });
		expect(id).toBe('new');
		expect(s.get().assets['aud-1']).toEqual(audioAsset);
		expect(s.history().at(-1)?.label).toBe('add-audio');
		expect(resolveAudioSchedule(s.get()).map((event) => event.id)).toEqual(['new']);
		s.undo();
		expect(s.get().assets['aud-1']).toBeUndefined();
		expect(s.get().scenes[0]?.layers[0]?.children).toEqual([]);
		expect(() => addAudio(s, { sceneId: 's', layerId: 's-layer' }, { asset: { ...audioAsset, kind: 'video' }, node: audio('x', { assetId: 'aud-1' }) })).toThrow(CommandError);
		expect(() => addAudio(s, { sceneId: 's', layerId: 's-layer' }, { asset: audioAsset, node: audio('x', { assetId: 'aud-1', trimInMs: -1 }) })).toThrow(/trimInMs/u);
	});

	it('adds, renames and removes tracks and clips, one undo step each', () => {
		const s = store();
		const before = s.get();
		const track = addAudioTrack(s, { name: 'Music' });
		expect(s.get().audioTracks).toEqual([{ id: track, name: 'Music', clips: [] }]);
		renameAudioTrack(s, track, 'Bed');
		expect(s.get().audioTracks[0]?.name).toBe('Bed');
		const index = addAudioClip(s, track, { assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 4000, volume: 0.5, fadeInMs: 500 });
		expect(index).toBe(0);
		updateAudioClip(s, track, 0, { volume: 0.25, fadeInMs: undefined, fadeOutMs: 800 });
		expect(s.get().audioTracks[0]?.clips[0]).toEqual({ assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 4000, volume: 0.25, fadeOutMs: 800 });
		removeAudioClip(s, track, 0);
		expect(s.get().audioTracks[0]?.clips).toEqual([]);
		removeAudioTrack(s, track);
		expect(s.get().audioTracks).toEqual([]);
		expect(s.history().map((entry) => entry.label)).toEqual(['add-audio-track', 'rename-audio-track', 'add-audio-clip', 'update-audio-clip', 'remove-audio-clip', 'remove-audio-track']);
		for (let i = 0; i < 6; i++) expect(s.undo()).toBe(true);
		expect(s.get()).toEqual(before);
		for (let i = 0; i < 6; i++) expect(s.redo()).toBe(true);
		expect(s.get().audioTracks).toEqual([]);
	});

	it('validates clips: whole non-negative ms, a sounding asset, inside a known asset duration', () => {
		const s = store();
		const track = addAudioTrack(s, { id: 'music', name: 'Music' });
		const clip = { assetId: 'a', startMs: 0, trimInMs: 0, durationMs: 1000, volume: 1 };
		const code = (fn: () => unknown) => {
			try {
				fn();
			} catch (error) {
				return (error as CommandError).code;
			}
			return 'ok';
		};
		expect(code(() => addAudioClip(s, track, { ...clip, startMs: -1 }))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, { ...clip, startMs: 1.5 }))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, { ...clip, durationMs: 0 }))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, { ...clip, volume: 4.5 }))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, { ...clip, fadeInMs: -3 }))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, { ...clip, trimInMs: 9500, durationMs: 501 }))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, { ...clip, assetId: 'silent' }))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, { ...clip, assetId: 'nope' }))).toBe('not_found');
		expect(code(() => addAudioClip(s, 'nope', clip))).toBe('not_found');
		expect(code(() => addAudioClip(s, track, { ...clip, extra: 1 } as never))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, clip, 3))).toBe('invalid');
		expect(code(() => addAudioClip(s, track, { ...clip, assetId: 'v', trimInMs: 0, durationMs: 1000 }))).toBe('ok');
		expect(code(() => updateAudioClip(s, track, 0, { durationMs: 1001 }))).toBe('invalid');
		expect(code(() => updateAudioClip(s, track, 4, { volume: 1 }))).toBe('not_found');
		expect(code(() => removeAudioClip(s, track, 1))).toBe('not_found');
		expect(code(() => addAudioTrack(s, { id: 's' }))).toBe('invalid');
		expect(code(() => renameAudioTrack(s, track, 'x'.repeat(201)))).toBe('invalid');
		expect(s.history().map((entry) => entry.label)).toEqual(['add-audio-track', 'add-audio-clip']);
	});

	it('keyframes audio volume with setKeyframe, and old documents with volume up to 4 stay valid', () => {
		const s = createStore(withScenes(scene('s', 4000, [audio('n', { volume: 4 }), video('vid', { volume: 3.5, muted: true })])));
		expect(parseDocument(s.get()).ok).toBe(true);
		setKeyframe(s, 'n', 'volume', 1000, 0.5);
		const node = s.get().scenes[0]?.layers[0]?.children[0] as AudioNode;
		expect(node.volume).toEqual({ keyframes: [{ atMs: 1000, value: 0.5 }] });
		expect(audioGainAt(resolveAudioSchedule(s.get())[0] as AudioEvent, 2000)).toBeCloseTo(0.5, 9);
	});

	it('bounds loop passes on tiny-span and high-rate looping videos and guards asset lookups with Object.hasOwn', () => {
		const tiny = withScenes(scene('s', 600_000, [video('v', { loop: true, trimInMs: 0, trimOutMs: 1, playbackRate: 4 })]));
		const events = resolveAudioSchedule(tiny);
		expect(events.length).toBeLessThanOrEqual(10_000);
		expect(events.length).toBeGreaterThan(0);

		const hyperRate = withScenes(scene('s', 500, [video('v', { loop: true, trimInMs: 0, trimOutMs: 1, playbackRate: 1e30 })]));
		expect(resolveAudioSchedule(hyperRate).length).toBeLessThanOrEqual(10_000);

		const protoAssetDoc = withScenes(scene('s', 1000, [video('v', { assetId: 'toString' }), audio('au', { assetId: 'constructor' })]));
		expect(resolveAudioSchedule(protoAssetDoc, { constructor: 500 }).length).toBe(1);
	});
});
