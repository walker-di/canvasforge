// CF-303: media time of video nodes (clip window, trims, rate, loop, clamps) and the addVideo command.
import { describe, expect, it } from 'vitest';
import {
	CommandError,
	VIDEO_FRAME_TOLERANCE_MS,
	addVideo,
	createStore,
	frameToMs,
	parseDocument,
	videoMediaTime,
	type AssetRef,
	type VideoNode,
	type VideoTiming
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

const base: VideoTiming = { trimInMs: 0, playbackRate: 1, loop: false };
const at = (timing: Partial<VideoTiming>, local: number, duration?: number, sceneDuration?: number) =>
	videoMediaTime({ ...base, ...timing }, local, duration, sceneDuration);

describe('videoMediaTime (CF-303, RF-07: trim and playback rate)', () => {
	it('plays the source from 0 at scene time, holding the last frame at the end', () => {
		expect(at({}, 0, 2000)).toEqual({ visible: true, mediaMs: 0, ended: false, elapsedMs: 0, endMs: 2000 });
		expect(at({}, 1234, 2000).mediaMs).toBe(1234);
		expect(at({}, 1999, 2000)).toMatchObject({ mediaMs: 1999, ended: false });
		expect(at({}, 2000, 2000)).toMatchObject({ mediaMs: 1999, ended: true });
		expect(at({}, 9000, 2000)).toMatchObject({ mediaMs: 1999, ended: true });
	});

	it('is unbounded without an asset duration or trim out', () => {
		expect(at({}, 90_000)).toMatchObject({ mediaMs: 90_000, ended: false, endMs: Infinity });
		expect(at({ loop: true }, 90_000)).toMatchObject({ mediaMs: 90_000, ended: false });
	});

	it('starts at the clip window and is visible only inside it', () => {
		const clip = { startMs: 1000, durationMs: 500 };
		expect(at({ clip }, 999, 4000)).toMatchObject({ visible: false, mediaMs: 0, elapsedMs: 0 });
		expect(at({ clip }, 1000, 4000)).toMatchObject({ visible: true, mediaMs: 0 });
		expect(at({ clip }, 1250, 4000)).toMatchObject({ visible: true, mediaMs: 250, elapsedMs: 250 });
		expect(at({ clip }, 1499, 4000)).toMatchObject({ visible: true, mediaMs: 499 });
		expect(at({ clip }, 1500, 4000)).toMatchObject({ visible: false, mediaMs: 500 });
		// The scene's last instant counts as inside when the window reaches the scene end.
		const tail = { startMs: 1000, durationMs: 1000 };
		expect(at({ clip: tail }, 2000, 4000, 2000).visible).toBe(true);
		expect(at({ clip: tail }, 2000, 4000).visible).toBe(false);
	});

	it('applies trim in and trim out (exclusive end)', () => {
		const trim = { trimInMs: 500, trimOutMs: 1500 };
		expect(at(trim, 0, 4000)).toMatchObject({ mediaMs: 500, endMs: 1500 });
		expect(at(trim, 999, 4000)).toMatchObject({ mediaMs: 1499, ended: false });
		expect(at(trim, 1000, 4000)).toMatchObject({ mediaMs: 1499, ended: true });
		expect(at({ ...trim, loop: true }, 1000, 4000)).toMatchObject({ mediaMs: 500, ended: false });
		expect(at({ ...trim, loop: true }, 2345, 4000)).toMatchObject({ mediaMs: 845 });
	});

	it('treats a trim out at or before trim in as absent, and caps it at the asset end', () => {
		expect(at({ trimInMs: 500, trimOutMs: 500 }, 100, 1000)).toMatchObject({ mediaMs: 600, endMs: 1000 });
		expect(at({ trimInMs: 500, trimOutMs: 200 }, 100, 1000)).toMatchObject({ mediaMs: 600, endMs: 1000 });
		expect(at({ trimOutMs: 5000 }, 4000, 1000)).toMatchObject({ mediaMs: 999, ended: true, endMs: 1000 });
	});

	it('holds the last frame when trim in is past the end of the asset', () => {
		expect(at({ trimInMs: 3000 }, 0, 1000)).toMatchObject({ mediaMs: 999, ended: true });
		expect(at({ trimInMs: 3000, loop: true }, 700, 1000)).toMatchObject({ mediaMs: 999 });
	});

	it('scales elapsed time by the playback rate with whole-millisecond flooring', () => {
		expect(at({ playbackRate: 2 }, 300, 4000).mediaMs).toBe(600);
		expect(at({ playbackRate: 0.5 }, 301, 4000).mediaMs).toBe(150);
		// 1000 * 0.29 is 289.99999999999994 in binary floating point; the frame is the 290 ms one.
		expect(at({ playbackRate: 0.29 }, 1000, 4000).mediaMs).toBe(290);
		expect(at({ playbackRate: 3, loop: true, trimInMs: 100, trimOutMs: 1100 }, 500, 4000).mediaMs).toBe(600);
		expect(at({ playbackRate: 10 }, 1000, 4000)).toMatchObject({ mediaMs: 3999, ended: true });
		// A rate the schema would reject plays at normal speed instead of throwing.
		expect(at({ playbackRate: 0 }, 400, 4000).mediaMs).toBe(400);
		expect(at({ playbackRate: Number.NaN }, 400, 4000).mediaMs).toBe(400);
	});

	it('loops modulo the trimmed span, including at exact boundaries', () => {
		const loop = { loop: true };
		expect(at(loop, 999, 1000).mediaMs).toBe(999);
		expect(at(loop, 1000, 1000).mediaMs).toBe(0);
		expect(at(loop, 1001, 1000).mediaMs).toBe(1);
		expect(at(loop, 25_250, 1000).mediaMs).toBe(250);
	});

	it('always returns whole milliseconds inside the asset, and is order independent', () => {
		const timing: VideoTiming = { trimInMs: 123, trimOutMs: 2877, playbackRate: 1.37, loop: true, clip: { startMs: 333, durationMs: 9000 } };
		const times = Array.from({ length: 200 }, (_, i) => (i * 7919) % 10_000);
		const forward = times.map((t) => videoMediaTime(timing, t, 3000, 10_000));
		const backward = [...times].reverse().map((t) => videoMediaTime(timing, t, 3000, 10_000)).reverse();
		expect(backward).toEqual(forward);
		for (const result of forward) {
			expect(Number.isInteger(result.mediaMs)).toBe(true);
			expect(result.mediaMs).toBeGreaterThanOrEqual(123);
			expect(result.mediaMs).toBeLessThan(2877);
		}
	});

	it('clamps negative and non-finite scene times to the start', () => {
		expect(at({ trimInMs: 40 }, -500, 1000).mediaMs).toBe(40);
		expect(at({ trimInMs: 40 }, Number.NaN, 1000).mediaMs).toBe(40);
		expect(at({}, 12.9, 1000).mediaMs).toBe(13);
		expect(at({}, 12.4, 1000).mediaMs).toBe(12);
	});

	it('maps every project frame of a 30 fps document to the matching 30 fps source frame', () => {
		// The playhead sits on k * 1000 / 30 (fractional); a 30 fps WebM stores frame i at round(i * 1000 / 30)
		// and a 30 fps MP4 (time scale 30) at i * 1000 / 30 exactly. The frame shown is the last sample with
		// timestamp <= mediaMs + VIDEO_FRAME_TOLERANCE_MS: it must be frame k, never k - 1 (repeat) or skip.
		const shownFrame = (stamps: readonly number[], mediaMs: number) => {
			let index = 0;
			for (let i = 0; i < stamps.length; i++) if ((stamps[i] as number) <= mediaMs + VIDEO_FRAME_TOLERANCE_MS) index = i;
			return index;
		};
		const webm = Array.from({ length: 90 }, (_, i) => Math.round((i * 1000) / 30));
		const mp4 = Array.from({ length: 90 }, (_, i) => (i * 1000) / 30);
		for (let k = 0; k < 90; k++) {
			const { mediaMs } = at({ loop: true }, (k * 1000) / 30, 3000);
			expect(shownFrame(webm, mediaMs), `webm frame ${k}`).toBe(k);
			expect(shownFrame(mp4, mediaMs), `mp4 frame ${k}`).toBe(k);
			// The same with the integer document ms of core frameToMs.
			expect(shownFrame(mp4, at({}, frameToMs(k, 30), 3000).mediaMs), `mp4 frameToMs ${k}`).toBe(k);
		}
		expect(VIDEO_FRAME_TOLERANCE_MS).toBe(0.5);
	});
});

describe('addVideo (CF-303)', () => {
	const asset: AssetRef = { id: 'vid-1', kind: 'video', src: 'blob:x', mime: 'video/webm', width: 64, height: 48, durationMs: 1000, hasAudio: false, sha256: 'c'.repeat(64) };
	const video = (id: string, assetId = 'vid-1'): VideoNode => ({
		id,
		type: 'video',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		assetId,
		width: 64,
		height: 48,
		trimInMs: 0,
		playbackRate: 1,
		loop: false,
		volume: 1,
		muted: false
	});

	it('adds the asset and the node in one undo step, reusing the same asset', () => {
		let t = 0;
		const store = createStore(doc([scene('s1', 4000, [rect('a')])]), { now: () => (t += 10_000) });
		addVideo(store, { sceneId: 's1', layerId: 's1-layer' }, { asset, node: video('v1') });
		addVideo(store, { sceneId: 's1', layerId: 's1-layer' }, { asset, node: video('v2') });
		expect(store.history().map((entry) => entry.label)).toEqual(['add-video', 'add-video']);
		expect(Object.keys(store.get().assets)).toEqual(['vid-1']);
		expect(parseDocument(store.get()).ok).toBe(true);
		store.undo();
		store.undo();
		expect(store.get().assets).toEqual({});
		expect(store.get().scenes[0]!.layers[0]!.children.map((node) => node.id)).toEqual(['a']);
	});

	it('refuses an image asset, a mismatched node or a conflicting asset', () => {
		const store = createStore(doc([scene('s1', 4000, [rect('a')])]));
		const parent = { sceneId: 's1', layerId: 's1-layer' };
		expect(() => addVideo(store, parent, { asset: { ...asset, kind: 'image' }, node: video('v1') })).toThrow(CommandError);
		expect(() => addVideo(store, parent, { asset, node: video('v1', 'other') })).toThrow(CommandError);
		expect(() => addVideo(store, parent, { asset, node: { ...video('v1'), playbackRate: 20 } })).toThrow(CommandError);
		addVideo(store, parent, { asset, node: video('v1') });
		expect(() => addVideo(store, parent, { asset: { ...asset, sha256: 'd'.repeat(64) }, node: video('v2') })).toThrow(CommandError);
		expect(store.history()).toHaveLength(1);
	});
});
