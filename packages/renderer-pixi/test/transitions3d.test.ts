/**
 * CF-302: the 3D transition mesh on WebGL against core `transition3dPixel`.
 * Pixels are compared with the reference geometry (not goldens) wherever a
 * small shift of the frames or of the pixel would not change them.
 */
import { resolveFrame, transition3dGeometry, transition3dPixel, type Transition3d } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRANSITION_3D_GLSL, TRANSITION_3D_VERTEX_GLSL, TRANSITION_3D_WGSL, type Renderer } from '../src/index.js';
import { cleanup, doc, expectPixel, makeRenderer, px, rect, scene } from './helpers.js';
import { HEIGHT, WIDTH, allTransitions3d, compareWithReference, extractPixels, hashPixels, label, transitionDocument } from './transition-fixtures.js';

afterEach(cleanup);

/** Fewest pixels compared per frame: face and pattern edges are skipped, the rest must match. */
const MIN_COMPARED = WIDTH * HEIGHT * 0.4;

describe('3D transitions match the core reference (WebGL)', () => {
	for (const transition of allTransitions3d()) {
		it(`${label(transition)} at progress 0, 0.25, 0.5, 0.75 and 1`, async () => {
			const document = transitionDocument(transition);
			const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
			renderer.setDocument(document);
			for (const ms of [800, 850, 900, 950, 1000]) {
				await renderer.renderAt(ms);
				const data = await renderer.readPixels();
				const { bad, compared } = compareWithReference(document, ms, data);
				expect(compared, `${label(transition)} at ${ms} ms: pixels compared`).toBeGreaterThan(MIN_COMPARED);
				expect(bad.slice(0, 5), `${label(transition)} at ${ms} ms: ${bad.length} pixels differ`).toEqual([]);
			}
			// Exact ends: a's and b's own colours (centre of a quadrant).
			await renderer.renderAt(800);
			expectPixel(await renderer.readPixels(), 16, 12, [255, 0, 0, 255], 0);
			await renderer.renderAt(1000);
			expectPixel(await renderer.readPixels(), 48, 36, [64, 64, 64, 255], 0);
		});
	}

	it('shows each face where the reference puts it, with transparent background behind the faces', async () => {
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
		for (const transition of allTransitions3d()) {
			const document = transitionDocument(transition);
			renderer.setDocument(document);
			await renderer.renderAt(850);
			const data = await renderer.readPixels();
			const frame = resolveFrame(document, 850);
			const geometry = transition3dGeometry(transition.kind, frame.transition!.progress, WIDTH, HEIGHT);
			const seen = new Set<number>();
			let transparent = 0;
			for (let y = 0; y < HEIGHT; y += 2) {
				for (let x = 0; x < WIDTH; x += 2) {
					const sample = transition3dPixel(geometry, (x + 0.5) / WIDTH, (y + 0.5) / HEIGHT);
					seen.add(sample.face);
					if (sample.face < 0 && (px(data, x, y)[3] as number) === 0) transparent++;
				}
			}
			if (transition.kind === 'door3d') {
				// B behind both doors: nothing transparent.
				expect([...seen].sort()).toEqual([0, 1, 2]);
				expect(transparent).toBe(0);
			} else {
				expect(seen.has(-1), label(transition)).toBe(true);
				expect(transparent, `${label(transition)}: transparent pixels behind the faces`).toBeGreaterThan(10);
			}
		}
		// Flip half-way: the card is edge-on, the whole frame is transparent.
		renderer.setDocument(transitionDocument({ kind: 'flip3d', durationMs: 200, easing: 'linear' }));
		await renderer.renderAt(900);
		const data = await renderer.readPixels();
		expect(Math.max(...Array.from(data.pixels).filter((_, index) => index % 4 === 3))).toBe(0);
	});

	it('a door replaces what is behind it, also where the outgoing scene is transparent', async () => {
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT, transparent: true });
		const document = doc(
			[
				scene('a', [rect('r', { width: 16, height: 16, fill: '#ff0000' })]),
				scene('b', [rect('b', { width: WIDTH, height: HEIGHT, fill: '#0000ff' })], { transitionIn: { kind: 'door3d', durationMs: 200, easing: 'linear' } })
			],
			{ width: WIDTH, height: HEIGHT }
		);
		renderer.setDocument(document);
		await renderer.renderAt(850);
		const data = await renderer.readPixels();
		const geometry = transition3dGeometry('door3d', 0.25, WIDTH, HEIGHT);
		// A point on the left door outside a's red square, and one in the gap between the doors.
		const door = transition3dPixel(geometry, 20.5 / WIDTH, 30.5 / HEIGHT);
		expect([door.face, door.frame]).toEqual([1, 0]);
		expect(door.x > 16 / WIDTH || door.y > 16 / HEIGHT).toBe(true);
		expectPixel(data, 20, 30, [0, 0, 0, 0]);
		expect(transition3dPixel(geometry, 32 / WIDTH, 0.5).face).toBe(0);
		expectPixel(data, 31, 24, [0, 0, 255, 255]);
		// At progress 0 a transparent a is transparent (b does not show through the closed doors).
		await renderer.renderAt(800);
		expectPixel(await renderer.readPixels(), 40, 30, [0, 0, 0, 0], 0);
	});
});

describe('3D transition output px and determinism', () => {
	it('looks the same at resolution 1 and 2 and in a 2x extract', async () => {
		const one = await makeRenderer({ width: WIDTH, height: HEIGHT });
		const two = await makeRenderer({ width: WIDTH, height: HEIGHT, resolution: 2 });
		for (const transition of allTransitions3d()) {
			const document = transitionDocument(transition);
			one.setDocument(document);
			two.setDocument(document);
			for (const ms of [850, 900]) {
				await one.renderAt(ms);
				await two.renderAt(ms);
				const low = await one.readPixels();
				const high = await two.readPixels();
				const scaled = await extractPixels(one, 2);
				expect([high.width, high.height, scaled.width, scaled.height]).toEqual([WIDTH * 2, HEIGHT * 2, WIDTH * 2, HEIGHT * 2]);
				for (const [name, data] of [
					['1x', low],
					['resolution 2', high],
					['2x extract', scaled]
				] as const) {
					const { bad, compared } = compareWithReference(document, ms, data);
					expect(compared, `${label(transition)} ${name} at ${ms} ms: pixels compared`).toBeGreaterThan(data.width * data.height * 0.4);
					expect(bad.slice(0, 5), `${label(transition)} ${name} at ${ms} ms`).toEqual([]);
				}
			}
		}
	});

	it('renders the same pixels for the same time, in any order and from a cold renderer', async () => {
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
		const hashes = new Map<string, string>();
		const transitions = allTransitions3d();
		const order: [number, number][] = [
			[0, 900],
			[1, 850],
			[2, 950],
			[0, 820],
			[1, 850],
			[2, 950],
			[0, 900],
			[2, 870],
			[1, 980],
			[0, 820],
			[2, 870]
		];
		for (const [index, ms] of order) {
			renderer.setDocument(transitionDocument(transitions[index] as Transition3d));
			await renderer.renderAt(ms);
			const key = `${index}@${ms}`;
			const hash = hashPixels(await renderer.readPixels());
			if (hashes.has(key)) expect(hash, `${key} again`).toBe(hashes.get(key));
			else hashes.set(key, hash);
		}
		const cold = await makeRenderer({ width: WIDTH, height: HEIGHT });
		cold.setDocument(transitionDocument(transitions[2] as Transition3d));
		await cold.renderAt(950);
		expect(hashPixels(await cold.readPixels())).toBe(hashes.get('2@950'));
		expect(new Set(hashes.values()).size).toBe(hashes.size);
	});

	it('100 3D transition renders leave the managed texture count unchanged and unbind before destroy', async () => {
		const warnings: string[] = [];
		const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
			warnings.push(args.map(String).join(' '));
		});
		try {
			const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
			const transitions = allTransitions3d();
			renderer.setDocument(transitionDocument(transitions[0] as Transition3d));
			await renderer.renderAt(900);
			await renderer.readPixels();
			const before = renderer.stats().managedTextures;
			for (let index = 0; index < 100; index++) {
				if (index % 10 === 0) renderer.setDocument(transitionDocument(transitions[(index / 10) % transitions.length] as Transition3d));
				await renderer.renderAt(800 + ((index * 37) % 200));
			}
			await renderer.readPixels();
			expect(renderer.stats().managedTextures).toBe(before);
			// Resizes and scaled extracts after a 3D frame destroy targets the mesh had bound.
			await renderer.renderAt(900);
			renderer.resize(WIDTH + 1, HEIGHT);
			await renderer.renderAt(900);
			await extractPixels(renderer, 2);
			await renderer.extract({ scale: 3 });
			renderer.resize(WIDTH, HEIGHT);
			await renderer.renderAt(850);
			await renderer.readPixels();
		} finally {
			spy.mockRestore();
		}
		expect(warnings.filter((text) => text.includes('still bound'))).toEqual([]);
	});
});

/** The WEBGL_lose_context extension of the renderer's context. */
function loseContextOf(renderer: Renderer): WEBGL_lose_context {
	const gl = renderer.canvas.getContext('webgl2') ?? renderer.canvas.getContext('webgl');
	const extension = gl?.getExtension('WEBGL_lose_context');
	if (!extension) throw new Error('WEBGL_lose_context unavailable');
	return extension;
}

function nextEvent(target: EventTarget, type: string): Promise<void> {
	return new Promise((resolve) => target.addEventListener(type, () => resolve(), { once: true }));
}

describe('3D transitions across a lost context and on WebGL 1', () => {
	it('draws the same 3D frame after the WebGL context is lost and restored', async () => {
		const transition: Transition3d = { kind: 'cube3d', durationMs: 200, easing: 'linear' };
		const document = transitionDocument(transition);
		const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT });
		renderer.setDocument(document);
		await renderer.renderAt(900);
		const before = hashPixels(await renderer.readPixels());
		const extension = loseContextOf(renderer);
		const lost = nextEvent(renderer.canvas, 'webglcontextlost');
		extension.loseContext();
		await lost;
		await new Promise((resolve) => setTimeout(resolve, 0));
		const restored = nextEvent(renderer.canvas, 'webglcontextrestored');
		extension.restoreContext();
		await restored;
		await renderer.whenReady();
		await renderer.renderAt(900);
		const data = await renderer.readPixels();
		expect(compareWithReference(document, 900, data).bad.slice(0, 5)).toEqual([]);
		expect(hashPixels(data)).toBe(before);
	});

	it('a WebGL 1 context crossfades the 3D kinds instead of failing the GLSL ES 3.0 program', async () => {
		const canvas = document.createElement('canvas');
		const getContext = canvas.getContext.bind(canvas) as (type: string, options?: unknown) => RenderingContext | null;
		(canvas as unknown as { getContext: typeof getContext }).getContext = (type, options) => (type === 'webgl2' ? null : getContext(type, options));
		const errors: string[] = [];
		const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			errors.push(args.map(String).join(' '));
		});
		try {
			const renderer = await makeRenderer({ width: WIDTH, height: HEIGHT, canvas });
			for (const transition of allTransitions3d()) {
				renderer.setDocument(transitionDocument(transition));
				await renderer.renderAt(800);
				expectPixel(await renderer.readPixels(), 16, 12, [255, 0, 0, 255]);
				await renderer.renderAt(900);
				// Top-left quadrant: a red, b yellow; the middle of a crossfade.
				expectPixel(await renderer.readPixels(), 16, 12, [255, 128, 0, 255]);
				await renderer.renderAt(1000);
				expectPixel(await renderer.readPixels(), 16, 12, [255, 255, 0, 255]);
			}
		} finally {
			spy.mockRestore();
		}
		expect(errors).toEqual([]);
	});

	it('ships GLSL and WGSL with homogeneous w and no clock', () => {
		expect(TRANSITION_3D_VERTEX_GLSL).toContain('gl_Position = vec4(clip * w, 0.0, w)');
		expect(TRANSITION_3D_WGSL).toContain('vec4<f32>(clip * w, 0.0, w)');
		for (const source of [TRANSITION_3D_VERTEX_GLSL, TRANSITION_3D_GLSL, TRANSITION_3D_WGSL]) expect(source).not.toMatch(/uTime|Date|random\s*\(/);
	});
});
