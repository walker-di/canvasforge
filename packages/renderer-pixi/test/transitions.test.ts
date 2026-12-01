/**
 * CF-301: the 2D transition quad on WebGL against core `transitionPixel`.
 * Pixels are compared with the reference maths (not goldens) wherever a
 * small shift of the frames would not change them.
 */
import { resolveFrame, transitionPixel, transitionUniforms, type Transition2d } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRANSITION_GLSL, TRANSITION_WGSL } from '../src/index.js';
import { cleanup, doc, expectPixel, makeRenderer, px, rect, scene, type RGBA } from './helpers.js';
import { HEIGHT, WIDTH, allTransitions, compareWithReference, hashPixels, label, transitionDocument } from './transition-fixtures.js';

afterEach(cleanup);

describe('2D transitions match the core reference (WebGL)', () => {
	for (const transition of allTransitions()) {
		it(`${label(transition)} at progress 0, 0.5 and the incoming scene`, async () => {
			const document = transitionDocument(transition);
			const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
			renderer.setDocument(document);
			for (const ms of [800, 900, 1000]) {
				await renderer.renderAt(ms);
				const data = await renderer.readPixels();
				const { bad, compared } = compareWithReference(document, ms, data);
				expect(compared, `${label(transition)} at ${ms} ms: pixels compared`).toBeGreaterThan(WIDTH * HEIGHT * 0.5);
				expect(bad.slice(0, 5), `${label(transition)} at ${ms} ms: ${bad.length} pixels differ`).toEqual([]);
			}
			// Progress 0 is scene a itself, the end is scene b itself (exact colours, centre of each quadrant).
			await renderer.renderAt(800);
			expectPixel(await renderer.readPixels(), 16, 12, [255, 0, 0, 255], 0);
			await renderer.renderAt(1000);
			expectPixel(await renderer.readPixels(), 48, 36, [64, 64, 64, 255], 0);
		});
	}

	it('also matches a quarter and three quarters in, with the default easing', async () => {
		for (const transition of [
			{ kind: 'iris', durationMs: 200 },
			{ kind: 'wipe', direction: 'diagonal', durationMs: 200 },
			{ kind: 'glitch', durationMs: 200 }
		] satisfies Transition2d[]) {
			const document = transitionDocument(transition);
			const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
			renderer.setDocument(document);
			for (const ms of [850, 950]) {
				await renderer.renderAt(ms);
				const { bad } = compareWithReference(document, ms, await renderer.readPixels());
				expect(bad.slice(0, 5), `${label(transition)} at ${ms} ms`).toEqual([]);
			}
		}
	});
});

describe('transition output px', () => {
	for (const transition of [
		{ kind: 'wipe', direction: 'left', durationMs: 200, easing: 'linear' },
		{ kind: 'iris', durationMs: 200, easing: 'linear' },
		{ kind: 'glitch', durationMs: 200 }
	] satisfies Transition2d[]) {
		it(`${label(transition)} looks the same at resolution 1 and 2 and in a 2x extract`, async () => {
			const document = transitionDocument(transition);
			const one = await makeRenderer({ width: WIDTH, height: HEIGHT });
			const two = await makeRenderer({ width: WIDTH, height: HEIGHT, resolution: 2 });
			one.setDocument(document);
			two.setDocument(document);
			await one.renderAt(900);
			await two.renderAt(900);
			const low = await one.readPixels();
			const high = await two.readPixels();
			expect([high.width, high.height]).toEqual([WIDTH * 2, HEIGHT * 2]);
			expect(compareWithReference(document, 900, low).bad.slice(0, 5)).toEqual([]);
			expect(compareWithReference(document, 900, high).bad.slice(0, 5)).toEqual([]);
			const scaled = await one.readPixels({ scale: 2 });
			expect(compareWithReference(document, 900, scaled).bad.slice(0, 5)).toEqual([]);
			if (transition.kind === 'wipe') {
				// A quarter in, the 3 output px soft edge (13.75..16.75 px) crosses about 3 device px at 1x and 6 at 2x.
				await one.renderAt(850);
				await two.renderAt(850);
				const partial = (data: typeof low) => {
					let count = 0;
					const y = Math.floor(data.height / 4);
					for (let x = 0; x < data.width / 2; x++) {
						const [r, g] = px(data, x, y);
						// a is red (255, 0, 0) and b yellow (255, 255, 0) in the top-left quadrant.
						if ((r as number) > 250 && (g as number) > 1 && (g as number) < 254) count++;
					}
					return count;
				};
				const lowEdge = partial(await one.readPixels());
				const highEdge = partial(await two.readPixels());
				expect(lowEdge).toBeGreaterThanOrEqual(2);
				expect(lowEdge).toBeLessThanOrEqual(3);
				expect(highEdge).toBeGreaterThanOrEqual(5);
				expect(highEdge).toBeLessThanOrEqual(6);
			}
		});
	}
});

describe('transition alpha, determinism and resources', () => {
	it('blends premultiplied colour over a transparent outgoing background', async () => {
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT, transparent: true });
		renderer.setDocument(
			doc(
				[
					scene('a', [rect('r', { width: 16, height: 16, fill: '#ff0000' })]),
					scene('b', [rect('b', { width: WIDTH, height: HEIGHT, fill: '#0000ff' })], { transitionIn: { kind: 'crossfade', durationMs: 200 } })
				],
				{ width: WIDTH, height: HEIGHT }
			)
		);
		await renderer.renderAt(900);
		const data = await renderer.readPixels();
		// Transparent A: half of opaque blue is blue at alpha 0.5 (straight colour stays blue).
		expectPixel(data, 40, 30, [0, 0, 255, 128]);
		// Opaque red over opaque blue: the midpoint colour.
		expectPixel(data, 8, 8, [128, 0, 128, 255]);
	});

	it('renders the same pixels for the same time, in any order and from a cold renderer', async () => {
		const document = transitionDocument({ kind: 'glitch', durationMs: 200 });
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
		renderer.setDocument(document);
		const hashes = new Map<number, string>();
		for (const ms of [900, 850, 950, 820, 900, 980, 850, 950]) {
			await renderer.renderAt(ms);
			const hash = hashPixels(await renderer.readPixels());
			if (hashes.has(ms)) expect(hash, `${ms} ms again`).toBe(hashes.get(ms));
			else hashes.set(ms, hash);
		}
		const cold = await makeRenderer({ width: WIDTH, height: HEIGHT });
		cold.setDocument(document);
		await cold.renderAt(950);
		expect(hashPixels(await cold.readPixels())).toBe(hashes.get(950));
		// Different steps give different glitch frames.
		expect(new Set(hashes.values()).size).toBeGreaterThan(3);
	});

	it('keeps the D6 timing: the transition plays over the tail of the outgoing scene', async () => {
		const document = transitionDocument({ kind: 'wipe', direction: 'left', durationMs: 200 });
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
		renderer.setDocument(document);
		expect(resolveFrame(document, 2000).sceneIndex).toBe(1);
		await renderer.renderAt(799);
		expectPixel(await renderer.readPixels(), 2, 2, [255, 0, 0, 255], 0);
		await renderer.renderAt(950);
		// Three quarters in (ease_in_out 0.875): the left edge already shows b.
		const frame = resolveFrame(document, 950);
		expect(frame.sceneIndex).toBe(0);
		expect(transitionPixel(transitionUniforms(frame.transition!.transition as Transition2d, frame.transition!.progress, WIDTH, HEIGHT), 2.5 / WIDTH, 0.5).wb).toBe(1);
		expectPixel(await renderer.readPixels(), 2, 2, [255, 255, 0, 255], 0);
		await renderer.renderAt(1000);
		expectPixel(await renderer.readPixels(), 62, 2, [255, 0, 255, 255], 0);
	});

	it('keeps the 3D kinds as a crossfade until CF-302', async () => {
		for (const kind of ['cube3d', 'flip3d', 'door3d'] as const) {
			const renderer = await makeRenderer();
			renderer.setDocument(doc([scene('a', [], { background: '#ff0000' }), scene('b', [], { background: '#0000ff', transitionIn: { kind, durationMs: 200, easing: 'linear' } })]));
			await renderer.renderAt(900);
			expectPixel(await renderer.readPixels(), 32, 32, [128, 0, 128, 255]);
		}
	});

	it('100 transition renders leave the managed texture count unchanged', async () => {
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
		const kinds = allTransitions();
		renderer.setDocument(transitionDocument(kinds[0] as Transition2d));
		await renderer.renderAt(900);
		await renderer.readPixels();
		const before = renderer.stats().managedTextures;
		for (let index = 0; index < 100; index++) {
			// Same scenes, a different kind every 10 frames, times spread over the window.
			if (index % 10 === 0) renderer.setDocument(transitionDocument(kinds[(index / 10) % kinds.length] as Transition2d));
			await renderer.renderAt(800 + ((index * 37) % 200));
		}
		await renderer.readPixels();
		expect(renderer.stats().managedTextures).toBe(before);
	});

	it('resize, scaled extracts and a restore after a transition frame unbind the old targets first', async () => {
		const warnings: string[] = [];
		const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
			warnings.push(args.map(String).join(' '));
		});
		try {
			const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
			renderer.setDocument(transitionDocument({ kind: 'wipe', direction: 'left', durationMs: 200 }));
			for (let cycle = 0; cycle < 3; cycle++) {
				await renderer.renderAt(900);
				renderer.resize(WIDTH + cycle + 1, HEIGHT);
			}
			await renderer.renderAt(900);
			await renderer.readPixels({ scale: 2 });
			await renderer.extract({ scale: 3 });
			renderer.resize(WIDTH, HEIGHT);
		} finally {
			spy.mockRestore();
		}
		expect(warnings.filter((text) => text.includes('still bound'))).toEqual([]);
	});

	it('a scaled extract of a transition frame leaves no pooled texture behind', async () => {
		const document = transitionDocument({ kind: 'iris', durationMs: 200 });
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
		renderer.setDocument(document);
		await renderer.renderAt(500);
		await renderer.readPixels();
		const plain = renderer.stats().managedTextures;
		await renderer.renderAt(900);
		await renderer.readPixels();
		// The two scene targets, and nothing else: the quad draws straight into the frame target (no filter input texture).
		const transition = renderer.stats().managedTextures;
		expect(transition).toBe(plain + 2);
		expect(compareWithReference(document, 900, await renderer.readPixels({ scale: 2 })).bad.slice(0, 5)).toEqual([]);
		await renderer.extract({ scale: 3 });
		expect(renderer.stats().managedTextures).toBe(transition);
	});

	it('a WebGL 1 context crossfades instead of failing the GLSL ES 3.0 program', async () => {
		const canvas = document.createElement('canvas');
		const getContext = canvas.getContext.bind(canvas) as (type: string, options?: unknown) => RenderingContext | null;
		(canvas as unknown as { getContext: typeof getContext }).getContext = (type, options) => (type === 'webgl2' ? null : getContext(type, options));
		const errors: string[] = [];
		const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			errors.push(args.map(String).join(' '));
		});
		try {
			const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT, canvas });
			const gl = (renderer as unknown as { app: { renderer: { gl: unknown } } }).app.renderer.gl;
			expect(gl instanceof WebGL2RenderingContext).toBe(false);
			for (const [transition, expected] of [
				[{ kind: 'wipe', direction: 'left', durationMs: 200, easing: 'linear' }, [255, 128, 0, 255]],
				[{ kind: 'crossfade', durationMs: 200, easing: 'linear' }, [255, 128, 0, 255]],
				[{ kind: 'fade_color', color: '#000000', durationMs: 200 }, [0, 0, 0, 255]]
			] satisfies [Transition2d, RGBA][]) {
				renderer.setDocument(transitionDocument(transition));
				await renderer.renderAt(800);
				expectPixel(await renderer.readPixels(), 16, 12, [255, 0, 0, 255]);
				await renderer.renderAt(900);
				// Top-left quadrant: a red, b yellow; the middle of a crossfade (or the fade colour itself).
				expectPixel(await renderer.readPixels(), 16, 12, expected);
				await renderer.renderAt(1000);
				expectPixel(await renderer.readPixels(), 16, 12, [255, 255, 0, 255]);
			}
		} finally {
			spy.mockRestore();
		}
		expect(errors).toEqual([]);
	});

	it('ships GLSL and WGSL computing the same kinds', () => {
		for (const source of [TRANSITION_GLSL, TRANSITION_WGSL]) {
			expect(source).toContain('mulberry');
			expect(source).toContain('0x2f6b1d3au');
			expect(source).not.toMatch(/uTime|Date|random\s*\(/);
		}
	});
});
