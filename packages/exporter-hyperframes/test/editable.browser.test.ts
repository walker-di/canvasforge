/**
 * CF-402 in headless Chromium: an exported mode 2 (editable HTML + Web Animations) project is served
 * from memory by the CF-401 test service worker and opened in an iframe. A small stand-in for the
 * HyperFrames runtime seeks the page's animations as HyperFrames' Web Animations adapter does
 * (`document.getAnimations()`, each paused with `currentTime` = document ms) and shows timed
 * elements (`data-start` / `data-duration`) as HyperFrames does; the iframe is screenshotted and
 * compared with the Pixi render of the same document time (SSIM), and node transforms and opacity
 * read back from the browser are compared with core's sampler.
 */
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff2?url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { decodeDataUrl, localMatrix, nodeIntrinsicSize, resolveNodeState, resolveTimeline, sampleNumber, type CFDocument, type Matrix, type Node, type Scene, type TextMeasurer, type Transition } from '@canvasforge/core';
import { createCanvasMeasurer, createNodeRasterizer, createRenderer, type PixelData, type Renderer } from '@canvasforge/renderer-pixi';
import { demoPhotoPng } from '../../../apps/studio/src/lib/demo-photo.js';
import { exportEditableProject, type ExportAssetLoader, type HyperFramesProject } from '../src/index.js';
import { ssim } from '../../exporter-svg/test/parity-harness.js';
import { EDITABLE_PHOTO_ASSET, FONT_ASSET, at, fixture2d, fixtureEditable, rect, scene } from './fixtures.js';

const HERE = import.meta.url;
const SW_URL = new URL('project-sw.js', HERE);
const SERVED = new URL('served/', HERE);
const WIDTH = 640;
const HEIGHT = 360;
/** Text is drawn by Pixi's canvas text and by the DOM: anti-aliasing and hinting differ a little by platform. */
const MIN_SSIM = 0.95;

/**
 * The stand-in HyperFrames runtime: `__cfSeek(t)` seeks every Web Animation of the page to `t`
 * seconds as HyperFrames' adapter does (pause, `currentTime` in ms) and shows each timed element
 * (except the root and audio) over `[data-start, data-start + data-duration)`, like HyperFrames'
 * clip visibility. Page errors are recorded.
 */
const HARNESS = `
window.__cfErrors = [];
addEventListener('error', (event) => window.__cfErrors.push(String(event.message)));
addEventListener('unhandledrejection', (event) => window.__cfErrors.push(String(event.reason && event.reason.message || event.reason)));
const consoleError = console.error.bind(console);
console.error = (...args) => { window.__cfErrors.push(args.map(String).join(' ')); consoleError(...args); };
const consoleWarn = console.warn.bind(console);
console.warn = (...args) => { window.__cfErrors.push('warn: ' + args.map(String).join(' ')); consoleWarn(...args); };
window.__cfSeek = async (t) => {
	for (const animation of document.getAnimations()) {
		animation.pause();
		animation.currentTime = t * 1000;
	}
	for (const el of document.querySelectorAll('[data-start]')) {
		if (el.id === 'cf-root' || el.tagName === 'AUDIO') continue;
		const start = Number(el.getAttribute('data-start'));
		const duration = Number(el.getAttribute('data-duration'));
		el.style.visibility = t >= start && t < start + duration ? 'inherit' : 'hidden';
	}
	await document.fonts.ready;
	await Promise.all([...document.images].map((image) => image.decode().catch(() => undefined)));
	await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
};
`;

interface ProjectWindow extends Window {
	__cfErrors: string[];
	__cfSeek(t: number): Promise<void>;
}

let worker: ServiceWorker;
let measurer: TextMeasurer;
let renderer: Renderer;
let face: FontFace;
let fontBytes: Uint8Array;

beforeAll(async () => {
	const registration = await navigator.serviceWorker.register(SW_URL, { scope: SERVED.pathname });
	const pending = registration.installing ?? registration.waiting ?? registration.active;
	if (!pending) throw new Error('no service worker');
	if (pending.state !== 'activated') {
		await new Promise<void>((resolve) => {
			const check = (): void => {
				if (pending.state === 'activated') resolve();
			};
			pending.addEventListener('statechange', check);
			check();
		});
	}
	worker = registration.active as ServiceWorker;
	fontBytes = new Uint8Array(await (await fetch(interBoldUrl)).arrayBuffer());
	face = new FontFace('Inter', fontBytes.slice().buffer, { weight: '700', style: 'normal' });
	await face.load();
	document.fonts.add(face);
	measurer = createCanvasMeasurer();
	renderer = await createRenderer({ width: WIDTH, height: HEIGHT, preference: 'webgl', assets: dataLoader(), fonts: { ensure: async () => {} }, measurer });
}, 30_000);

afterAll(async () => {
	renderer?.destroy();
	if (face) document.fonts.delete(face);
	const registration = await navigator.serviceWorker.getRegistration(SERVED.pathname);
	await registration?.unregister();
});

/** Asset bytes: the font, the Studio's synthetic photo, and `data:` sources. */
function dataLoader(): ExportAssetLoader {
	return {
		async loadBytes(asset) {
			if (asset.id === FONT_ASSET) return fontBytes;
			if (asset.id === EDITABLE_PHOTO_ASSET) return demoPhotoPng();
			const decoded = decodeDataUrl(asset.src);
			if (!decoded) throw new Error(`no bytes for ${asset.id}`);
			return decoded.bytes;
		}
	};
}

function post(message: unknown): Promise<void> {
	const channel = new MessageChannel();
	const done = new Promise<void>((resolve) => {
		channel.port1.onmessage = () => resolve();
	});
	worker.postMessage(message, [channel.port2]);
	return done;
}

async function waitFor<T>(read: () => T | undefined, timeoutMs = 10_000): Promise<T> {
	const end = performance.now() + timeoutMs;
	for (;;) {
		const value = read();
		if (value !== undefined) return value;
		if (performance.now() > end) throw new Error('timed out');
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

/** Serve `project` (exactly its files: it loads no third-party script) and open it in an iframe. */
async function open(id: string, project: HyperFramesProject): Promise<{ win: ProjectWindow; frame: HTMLIFrameElement; close(): Promise<void> }> {
	const files = new Map(project);
	const html = files.get('index.html') as string;
	expect(html).not.toMatch(/<script [^>]*src=/u);
	await post({ id, files: [...files], harness: HARNESS });
	const frame = document.createElement('iframe');
	frame.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px;border:0;display:block`;
	frame.src = new URL(`${id}/index.html`, SERVED).href;
	document.body.prepend(frame);
	const win = await waitFor(() => {
		const candidate = frame.contentWindow as ProjectWindow | null;
		return candidate && candidate.document.readyState === 'complete' && typeof candidate.__cfSeek === 'function' ? candidate : undefined;
	});
	return {
		win,
		frame,
		async close() {
			frame.remove();
			await post({ id, files: null });
		}
	};
}

/** Seek the composition to `t` s and screenshot the iframe as straight RGBA pixels. */
async function shoot(win: ProjectWindow, frame: HTMLIFrameElement, t: number): Promise<PixelData> {
	await win.__cfSeek(t);
	const base64 = await page.screenshot({ element: frame, save: false });
	const bitmap = await createImageBitmap(new Blob([decodeDataUrl(`data:image/png;base64,${base64}`)!.bytes as BlobPart], { type: 'image/png' }));
	try {
		const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(bitmap, 0, 0, WIDTH, HEIGHT);
		return { width: WIDTH, height: HEIGHT, pixels: new Uint8ClampedArray(context.getImageData(0, 0, WIDTH, HEIGHT).data) };
	} finally {
		bitmap.close();
	}
}

/**
 * The Pixi render at document `ms`, over opaque black: mode 1's canvas is
 * opaque, so where a 3D transition leaves the frame uncovered a HyperFrames
 * render of mode 1 shows black (checked with `hyperframes snapshot`).
 */
async function pixi(doc: CFDocument, ms: number): Promise<PixelData> {
	renderer.setDocument(doc);
	await renderer.renderAt(ms);
	const data = await renderer.readPixels();
	const back = [0, 0, 0];
	const pixels = new Uint8ClampedArray(data.pixels);
	for (let i = 0; i < pixels.length; i += 4) {
		const a = (pixels[i + 3] as number) / 255;
		for (let c = 0; c < 3; c++) pixels[i + c] = Math.round((pixels[i + c] as number) * a + (back[c] as number) * (1 - a));
		pixels[i + 3] = 255;
	}
	return { width: data.width, height: data.height, pixels };
}

describe('exported mode 2 project (editable HTML + Web Animations)', () => {
	it('matches the Pixi render of the supported-subset fixture at several times', async () => {
		const doc = fixtureEditable();
		const project = await exportEditableProject(doc, { assets: dataLoader(), measurer });
		const { win, frame, close } = await open('editable', project);
		try {
			// Every animation is paused at creation and ends with the document (4 s).
			const animations = win.document.getAnimations();
			expect(animations.length).toBeGreaterThan(10);
			for (const animation of animations) {
				expect(animation.playState).toBe('paused');
				expect(animation.effect?.getComputedTiming().endTime).toBe(4000);
			}
			// Scene 1 mid-move, the wipe, scene 2 (camera, typewriter), the cube, scene 3.
			const scores: Record<string, number> = {};
			for (const ms of [0, 600, 1300, 2200, 2750, 3700]) {
				scores[ms] = ssim(await shoot(win, frame, ms / 1000), await pixi(doc, ms));
			}
			for (const [ms, score] of Object.entries(scores)) expect(score, `SSIM at ${ms} ms (${JSON.stringify(scores)})`).toBeGreaterThanOrEqual(MIN_SSIM);
			// Seeking backwards gives the same picture.
			const again = ssim(await shoot(win, frame, 0.6), await pixi(doc, 600));
			expect(again).toBeCloseTo(scores[600] as number, 2);
			expect(win.__cfErrors).toEqual([]);
		} finally {
			await close();
		}
	}, 90_000);

	it('draws a procedural node from node rasters', async () => {
		const doc = fixture2d();
		const rasterizer = createNodeRasterizer({ assets: dataLoader(), measurer, fonts: { ensure: async () => {} }, resolution: 1 });
		try {
			const project = await exportEditableProject(doc, {
				assets: dataLoader(),
				measurer,
				rasterMaxFrames: 12,
				rasterize: async (request) => decodeDataUrl(await rasterizer.rasterize(request.doc, request.sceneId, request.nodeId, request.localMs, request.box))!.bytes
			});
			const rasters = [...project.keys()].filter((path) => path.endsWith('.png'));
			expect(rasters.length).toBeGreaterThan(1);
			const { win, frame, close } = await open('rasters', project);
			try {
				// Scene 1, and scene 2 once the chart has grown (strided rasters show an earlier frame).
				for (const ms of [500, 3300]) {
					const score = ssim(await shoot(win, frame, ms / 1000), await pixi(doc, ms));
					expect(score, `SSIM at ${ms} ms`).toBeGreaterThanOrEqual(MIN_SSIM);
				}
				expect(win.__cfErrors).toEqual([]);
			} finally {
				await close();
			}
		} finally {
			rasterizer.destroy();
		}
	}, 90_000);

	/**
	 * Every transition kind the composition draws (but the wipe and cube of the editable fixture),
	 * sampled inside its window, and blend modes inside a translated group: shapes only (no text),
	 * a distinct high-contrast pattern per scene.
	 */
	function transitionsDoc(transitions: Exclude<Transition, { kind: 'cut' }>[]): CFDocument {
		const palette = ['#ef4444', '#22c55e', '#3b82f6', '#eab308', '#a855f7', '#14b8a6', '#f97316', '#ec4899'];
		const scenes: Scene[] = [undefined, ...transitions].map((transition, index) => {
			const color = (k: number): string => palette[(index + k) % palette.length] as string;
			const children: Node[] = [
				rect(`a${index}`, 40 + 30 * index, 40, 200, 120, color(1)),
				{ ...rect(`b${index}`, 300, 60 + 10 * index, 220, 200, color(2)), shape: 'ellipse' } as Node,
				rect(`c${index}`, 80, 200, 160, 110, color(3), { transform: at(80, 200, { rotation: 8 * index }) }),
				rect(`d${index}`, 560 - 20 * index, 20, 60, 300, color(4))
			];
			return scene(`t${index}`, 700, ['#0b1020', '#f8fafc', '#1f2937', '#fef3c7'][index % 4] as string, children, transition ? { transitionIn: transition } : {});
		});
		return { ...fixture2d(), id: 'transitions', title: 'Transitions', fonts: [], assets: {}, scenes };
	}

	/** Document ms at raw progress `p` of the incoming transition of each scene after the first. */
	function transitionTimes(doc: CFDocument, p: (kind: string) => number): number[] {
		const segments = resolveTimeline(doc);
		return segments.slice(1).map((segment, index) => {
			const transition = segment.scene.transitionIn as { kind: string; durationMs: number };
			const duration = Math.min(transition.durationMs, (segments[index] as { durationMs: number }).durationMs);
			return Math.round(segment.startMs - duration + p(transition.kind) * duration);
		});
	}

	async function expectTransitionsMatch(name: string, doc: CFDocument): Promise<void> {
		const project = await exportEditableProject(doc, { assets: dataLoader() });
		const { win, frame, close } = await open(name, project);
		try {
			// fade_color past its midpoint (colour fading into B); the others a little past half way.
			const times = transitionTimes(doc, (kind) => (kind === 'fade_color' ? 0.75 : 0.6));
			const scores: Record<string, number> = {};
			for (const [index, ms] of times.entries()) scores[`${(doc.scenes[index + 1]!.transitionIn as { kind: string }).kind}@${ms}`] = ssim(await shoot(win, frame, ms / 1000), await pixi(doc, ms));
			for (const [label, score] of Object.entries(scores)) expect(score, `SSIM of ${label} (${JSON.stringify(scores)})`).toBeGreaterThanOrEqual(MIN_SSIM);
			expect(win.__cfErrors).toEqual([]);
		} finally {
			await close();
		}
	}

	it('matches the Pixi render inside every 2D transition', async () => {
		await expectTransitionsMatch(
			'transitions-2d',
			transitionsDoc([
				{ kind: 'crossfade', durationMs: 400 },
				{ kind: 'fade_color', color: '#ffffff', durationMs: 400 },
				{ kind: 'slide', direction: 'left', durationMs: 400 },
				{ kind: 'slide', direction: 'diagonal', durationMs: 400 },
				{ kind: 'zoom', durationMs: 400 },
				{ kind: 'iris', durationMs: 400 },
				{ kind: 'wipe', direction: 'down', durationMs: 400 }
			] as Exclude<Transition, { kind: 'cut' }>[])
		);
	}, 90_000);

	it('matches the Pixi render inside 3D transitions and blends through a translated group', async () => {
		const doc = transitionsDoc([
			{ kind: 'flip3d', durationMs: 400 },
			{ kind: 'door3d', durationMs: 400 },
			{ kind: 'slide', direction: 'up', durationMs: 400 }
		] as Exclude<Transition, { kind: 'cut' }>[]);
		// A multiply square in a translated group over a lower layer: on the stage it multiplies what is behind the group.
		const first = doc.scenes[0]!;
		first.layers.push({
			id: 'blend-layer',
			name: 'Blend',
			visible: true,
			locked: false,
			opacity: 1,
			children: [{ id: 'blend-group', type: 'group', visible: true, locked: false, transform: at(60, 30), opacity: 1, children: [rect('blend', 0, 0, 260, 200, '#00ffff', { blendMode: 'multiply' })] } as Node]
		});
		await expectTransitionsMatch('transitions-3d', doc);
		const project = await exportEditableProject(doc, { assets: dataLoader() });
		const { win, frame, close } = await open('blend-group', project);
		try {
			const shot = await shoot(win, frame, 0.1);
			const stage = await pixi(doc, 100);
			// Inside the square, over the green rect a0 (#22c55e): multiplied by cyan it is (0, 197, 94), not cyan.
			const i = (80 * WIDTH + 120) * 4;
			const pixel = [shot.pixels[i], shot.pixels[i + 1], shot.pixels[i + 2]] as number[];
			expect(pixel).not.toEqual([0, 255, 255]);
			for (let c = 0; c < 3; c++) expect(Math.abs((pixel[c] as number) - (stage.pixels[i + c] as number)), `channel ${c}: ${pixel.join(',')}`).toBeLessThanOrEqual(3);
			expect(ssim(shot, stage)).toBeGreaterThanOrEqual(MIN_SSIM);
		} finally {
			await close();
		}
	}, 90_000);
	/**
	 * Nodes with every kind of motion the composition writes: keyframes with each core easing (an
	 * overshooting cubic-bezier, `ease_in_out` split in two), skew, the `bounce` in-effect (a sampled
	 * `linear()`), loop waves (float, pulse, orbit, fade) and a spin sawtooth, in / out effects, a
	 * clip window, and steep / overshooting cubic-bezier keyframes the document end cuts short at a
	 * third (written as the exact sub-curve).
	 */
	function motionDoc(): CFDocument {
		const overshoot = { cubicBezier: [0.68, -0.6, 0.32, 1.6] as [number, number, number, number] };
		const nodes: Node[] = [
			rect('keyed', 0, 0, 60, 40, '#ef4444', {
				transform: {
					...at(40, 40, { anchorX: 0.5, anchorY: 0.5 }),
					x: { keyframes: [{ atMs: 0, value: 40, easing: overshoot }, { atMs: 900, value: 300, easing: 'ease_in_out' }, { atMs: 1800, value: 120, easing: 'ease_in' }, { atMs: 2400, value: 500 }] },
					rotation: { keyframes: [{ atMs: 200, value: -30, easing: 'ease_out' }, { atMs: 1400, value: 70 }] },
					skewX: { keyframes: [{ atMs: 0, value: 0, easing: 'ease_in_out' }, { atMs: 2000, value: 20 }] },
					scaleY: { keyframes: [{ atMs: 300, value: 1, easing: overshoot }, { atMs: 1500, value: 1.6 }] }
				},
				opacity: { keyframes: [{ atMs: 0, value: 0.3, easing: 'ease_in_out' }, { atMs: 1000, value: 1 }] }
			}),
			rect('bouncer', 0, 0, 50, 50, '#22c55e', { transform: at(120, 200), effects: [{ phase: 'in', preset: 'bounce', durationMs: 900, delayMs: 150, amount: 80 }] }),
			rect('waves', 0, 0, 50, 50, '#3b82f6', {
				transform: at(260, 200, { anchorX: 0.5, anchorY: 0.5 }),
				effects: [
					{ phase: 'loop', preset: 'float', durationMs: 700, amount: 24 },
					{ phase: 'loop', preset: 'pulse', durationMs: 500, amount: 0.25 },
					{ phase: 'loop', preset: 'fade', durationMs: 900, amount: 0.7 }
				]
			}),
			rect('orbiter', 0, 0, 40, 40, '#eab308', { transform: at(400, 220), effects: [{ phase: 'loop', preset: 'orbit', durationMs: 1100, amount: 30, delayMs: 200 }] }),
			rect('spinner', 0, 0, 60, 20, '#a855f7', { transform: at(520, 120, { anchorX: 0.5, anchorY: 0.5 }), effects: [{ phase: 'loop', preset: 'spin', durationMs: 800 }] }),
			rect('cut', 0, 0, 30, 30, '#f97316', {
				transform: {
					...at(80, 300, { anchorX: 0.5, anchorY: 0.5 }),
					x: { keyframes: [{ atMs: 0, value: 80, easing: { cubicBezier: [0.9, -1.5, 0.1, 2.5] } }, { atMs: 7800, value: 1580 }] },
					rotation: { keyframes: [{ atMs: 0, value: 0, easing: { cubicBezier: [0, 0, 0.05, 1] } }, { atMs: 7800, value: 720 }] }
				}
			}),
			rect('windowed', 0, 0, 40, 40, '#14b8a6', {
				transform: at(560, 260, { anchorX: 0.5, anchorY: 0.5 }),
				clip: { startMs: 400, durationMs: 1700 },
				effects: [
					{ phase: 'in', preset: 'zoom', durationMs: 400 },
					{ phase: 'out', preset: 'slide_up', durationMs: 500, delayMs: 100 }
				]
			})
		];
		return { ...fixture2d(), id: 'motion', title: 'Motion', fonts: [], assets: {}, scenes: [scene('m', 2600, '#0b1020', nodes)] };
	}

	it('draws a keyframed blur between SVG filters like the one-filter static blur of the same strength', async () => {
		// A keyframed blur is a CSS blur() of an animated --cf-b<i> between the SVG filters before and after it; a
		// static blur is an feGaussianBlur inside one SVG filter. At each time both must draw the same picture.
		const strength = { keyframes: [{ atMs: 0, value: 0, easing: 'ease_in' as const }, { atMs: 800, value: 8 }] };
		const blurred = (blur: number | typeof strength): CFDocument => ({
			...fixture2d(),
			id: `blur-${typeof blur === 'number' ? blur : 'keyed'}`,
			fonts: [],
			assets: {},
			scenes: [
				scene('b', 1000, '#1e293b', [
					{
						...rect('soft', 200, 100, 160, 100, '#f97316'),
						filters: [
							{ type: 'color', brightness: 1.2, saturation: 0.5 },
							{ type: 'blur', strength: blur },
							{ type: 'drop_shadow', color: '#000000', blur: 4, offsetX: 12, offsetY: 16, alpha: 0.8 }
						]
					} as Node
				])
			]
		});
		const keyed = await open('blur-keyed', await exportEditableProject(blurred(strength), { assets: dataLoader() }));
		try {
			for (const t of [0.4, 0.8]) {
				const value = sampleNumber(strength, t * 1000);
				const sharp = await shoot(keyed.win, keyed.frame, t);
				const filter = keyed.win.getComputedStyle(keyed.win.document.getElementById('cf-c-soft')!).filter;
				const px = Number(/blur\(([\d.]+)px\)/u.exec(filter)?.[1]);
				expect(px, filter).toBeCloseTo(1.39 * value, 3);
				const fixed = await open(`blur-${t}`, await exportEditableProject(blurred(value), { assets: dataLoader() }));
				try {
					const reference = await shoot(fixed.win, fixed.frame, t);
					let total = 0;
					for (let i = 0; i < reference.pixels.length; i++) total += Math.abs((sharp.pixels[i] as number) - (reference.pixels[i] as number));
					const mean = total / reference.pixels.length;
					expect(mean, `mean channel difference at ${t} s`).toBeLessThan(0.5);
					expect(ssim(sharp, reference), `SSIM at ${t} s`).toBeGreaterThan(0.995);
					expect(fixed.win.__cfErrors).toEqual([]);
				} finally {
					await fixed.close();
				}
			}
			expect(keyed.win.__cfErrors).toEqual([]);
		} finally {
			await keyed.close();
		}
	}, 30_000);

	it('seeks every animated value to the core sampler at many frame times (HyperFrames-style currentTime)', async () => {
		const doc = motionDoc();
		const project = await exportEditableProject(doc, { assets: dataLoader() });
		const { win, close } = await open('motion', project);
		try {
			const nodes = doc.scenes[0]!.layers[0]!.children;
			const chain = (id: string): HTMLElement[] => {
				const out: HTMLElement[] = [];
				for (let k = 1; ; k++) {
					const element = win.document.getElementById(k === 1 ? `cf-n-${id}` : `cf-n-${id}-${k}`);
					if (!element) return out;
					out.push(element);
				}
			};
			let checked = 0;
			// 30 fps frame times, in a shuffled order (seeking backwards and forwards).
			const frames = Array.from({ length: 78 }, (_, k) => (k * 37) % 78);
			for (const k of frames) {
				const ms = (k * 1000) / 30;
				await win.__cfSeek(ms / 1000);
				for (const node of nodes) {
					const start = node.clip?.startMs ?? 0;
					const end = node.clip ? node.clip.startMs + node.clip.durationMs : 2600;
					if (ms < start || ms >= end) continue;
					let matrix = new DOMMatrix();
					let opacity = 1;
					for (const element of chain(node.id)) {
						const style = win.getComputedStyle(element);
						matrix = matrix.multiply(new DOMMatrix(style.transform === 'none' ? undefined : style.transform));
						opacity *= Number(style.opacity);
					}
					const state = resolveNodeState(node, ms, 2600);
					const size = nodeIntrinsicSize(node, () => 0);
					const m: Matrix = localMatrix(state, size.width, size.height);
					const px = state.anchorX * size.width;
					const py = state.anchorY * size.height;
					const expected = [m[0], m[1], m[2], m[3], m[4] + px * m[0] + py * m[2], m[5] + px * m[1] + py * m[3]];
					const actual = [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f];
					for (let i = 0; i < 6; i++) {
						// Linear parts to 2e-3, positions to a twentieth of a pixel.
						const tolerance = i < 4 ? 2e-3 : 0.05;
						expect(Math.abs(actual[i]! - expected[i]!), `${node.id} matrix[${i}] at ${ms.toFixed(1)} ms: ${actual[i]} vs ${expected[i]}`).toBeLessThan(tolerance);
					}
					expect(Math.abs(opacity - state.opacity), `${node.id} opacity at ${ms.toFixed(1)} ms`).toBeLessThan(2e-3);
					checked++;
				}
			}
			expect(checked).toBeGreaterThan(300);
			expect(win.__cfErrors).toEqual([]);
		} finally {
			await close();
		}
	}, 60_000);
});
