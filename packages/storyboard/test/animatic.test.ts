import { mulberry32, resolveFrame } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import { animaticCaptions } from '../src/index.js';
import { documentOf, meta, sampleBoard, scene } from './fixtures.js';

const texts = (ms: number): [string, string, string, number][] =>
	animaticCaptions(sampleBoard(), ms).captions.map((caption) => [caption.cut, caption.telop, caption.dialogue, Math.round(caption.opacity * 1000) / 1000]);

describe('animaticCaptions (RF-15)', () => {
	it('has no captions on cuts without telop or dialogue', () => {
		const frame = animaticCaptions(sampleBoard(), 0);
		expect(frame).toMatchObject({ timeMs: 0, totalMs: 9500, sceneIndex: 0, cut: '1', localMs: 0, transition: null });
		expect(frame.captions).toEqual([]);
	});

	it('switches at a cut boundary: the boundary belongs to the cut that starts there', () => {
		// Cut 2 (no captions) runs 3500..5000 with a 400 ms crossfade into cut 3 over its last 400 ms.
		expect(animaticCaptions(sampleBoard(), 3499).sceneIndex).toBe(0);
		expect(animaticCaptions(sampleBoard(), 3500).sceneIndex).toBe(1);
		expect(texts(4599)).toEqual([]);
		expect(texts(5000)).toEqual([['3', 'MORNING', 'Right on time.', 1]]);
	});

	it('cross-fades captions with the eased transition progress', () => {
		// Into cut 3: window 4600..5000; cut 2 has no caption, so only the incoming one fades in.
		const start = animaticCaptions(sampleBoard(), 4600);
		expect(start.transition).toEqual({ toSceneIndex: 2, progress: 0 });
		expect(start.captions).toEqual([]);
		const mid = animaticCaptions(sampleBoard(), 4800);
		const eased = resolveFrame(sampleBoard(), 4800).transition!.progress;
		expect(mid.captions).toHaveLength(1);
		expect(mid.captions[0]!.opacity).toBeCloseTo(eased, 10);
		// Into cut 4 (slide, 600 ms): window 6900..7500, both cuts have captions.
		const both = animaticCaptions(sampleBoard(), 7200);
		const p = resolveFrame(sampleBoard(), 7200).transition!.progress;
		expect(both.sceneIndex).toBe(2);
		expect(both.captions.map((caption) => caption.cut)).toEqual(['3', '4']);
		expect(both.captions[0]!.opacity).toBeCloseTo(1 - p, 10);
		expect(both.captions[1]!.opacity).toBeCloseTo(p, 10);
		expect(texts(7500)).toEqual([['4', 'THE END', '', 1]]);
	});

	it('clamps time: NaN and negative to 0, past the end and +Infinity to the last instant of the last cut', () => {
		expect(animaticCaptions(sampleBoard(), Number.NaN).timeMs).toBe(0);
		expect(animaticCaptions(sampleBoard(), -10).timeMs).toBe(0);
		for (const late of [9500, 20_000, Number.POSITIVE_INFINITY]) {
			const frame = animaticCaptions(sampleBoard(), late);
			expect(frame.timeMs).toBe(9500);
			expect(frame.sceneIndex).toBe(3);
			expect(frame.captions.map((caption) => caption.cut)).toEqual(['4']);
		}
	});

	it('trims text and uses positions for cuts without numbers', () => {
		const doc = documentOf([scene('a', 1000), scene('b', 1000, { storyboard: meta('', { telop: '  Hi  ', dialogue: '\n' }) })]);
		expect(animaticCaptions(doc, 1500).captions).toEqual([{ sceneId: 'b', sceneIndex: 1, cut: '2', telop: 'Hi', dialogue: '', opacity: 1 }]);
	});

	it('follows resolveFrame on every frame (seeded documents)', () => {
		const random = mulberry32(42);
		for (let round = 0; round < 20; round++) {
			const scenes = Array.from({ length: 2 + Math.floor(random() * 4) }, (_, index) =>
				scene(`s${index}`, 200 + Math.floor(random() * 2000), {
					storyboard: meta(String(index + 1), { telop: `T${index}`, dialogue: random() < 0.5 ? `D${index}` : '' }),
					...(index > 0 && random() < 0.7 ? { transitionIn: { kind: 'crossfade' as const, durationMs: 100 + Math.floor(random() * 1500) } } : {})
				})
			);
			const doc = documentOf(scenes, { fps: 30 });
			const total = scenes.reduce((sum, s) => sum + s.durationMs, 0);
			for (let ms = 0; ms <= total; ms += 1000 / 30) {
				const t = Math.round(ms);
				const frame = animaticCaptions(doc, t);
				const reference = resolveFrame(doc, t);
				expect(frame.sceneIndex).toBe(reference.sceneIndex);
				const opacity = frame.captions.reduce((sum, caption) => sum + caption.opacity, 0);
				expect(opacity).toBeCloseTo(1, 10);
				for (const caption of frame.captions) expect(caption.opacity).toBeGreaterThan(0);
			}
		}
	});

	it('clamps out-of-range transition easing overshoot progress to [0, 1]', () => {
		const overshoot = documentOf([
			scene('s1', 1000, { storyboard: meta('1', { telop: 'OUT' }) }),
			scene('s2', 1000, {
				transitionIn: { kind: 'crossfade', durationMs: 500, easing: { cubicBezier: [0.5, 2, 0.5, 2] } },
				storyboard: meta('2', { telop: 'IN' })
			})
		]);
		const frame = animaticCaptions(overshoot, 750);
		expect(frame.transition?.progress).toBeLessThanOrEqual(1);
		expect(frame.transition?.progress).toBeGreaterThanOrEqual(0);
		for (const caption of frame.captions) {
			expect(caption.opacity).toBeGreaterThan(0);
			expect(caption.opacity).toBeLessThanOrEqual(1);
		}
	});
});
