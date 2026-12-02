/**
 * CF-402 in headless Chromium: an exported mode 2 (editable HTML + GSAP) project is served from memory
 * by the CF-401 test service worker and opened in an iframe. A small stand-in for the HyperFrames
 * runtime seeks the registered GSAP timeline and shows timed elements (`data-start` /
 * `data-duration`) as HyperFrames does; the iframe is screenshotted and compared with the Pixi
 * render of the same document time (SSIM). GSAP is served from the package's pinned devDependency
 * in place of the CDN URL (same version, 3.15.0).
 */
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff2?url';
import customEaseUrl from 'gsap/dist/CustomEase.min.js?url';
import gsapUrl from 'gsap/dist/gsap.min.js?url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { decodeDataUrl, resolveTimeline, type CFDocument, type Node, type Scene, type TextMeasurer, type Transition } from '@canvasforge/core';
import { createCanvasMeasurer, createNodeRasterizer, createRenderer, type PixelData, type Renderer } from '@canvasforge/renderer-pixi';
import { demoPhotoPng } from '../../../apps/studio/src/lib/demo-photo.js';
import { GSAP_CDN_URL, GSAP_CUSTOM_EASE_URL, exportGsapProject, type ExportAssetLoader, type HyperFramesProject } from '../src/index.js';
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
 * The stand-in HyperFrames runtime: `__cfSeek(t)` seeks every registered timeline to `t` seconds
 * and shows each timed element (except the root and audio) over `[data-start, data-start +
 * data-duration)`, like HyperFrames' clip visibility. Page errors are recorded.
 */
const HARNESS = `
window.__cfErrors = [];
window.__timelines = {};
addEventListener('error', (event) => window.__cfErrors.push(String(event.message)));
addEventListener('unhandledrejection', (event) => window.__cfErrors.push(String(event.reason && event.reason.message || event.reason)));
const consoleError = console.error.bind(console);
console.error = (...args) => { window.__cfErrors.push(args.map(String).join(' ')); consoleError(...args); };
const consoleWarn = console.warn.bind(console);
console.warn = (...args) => { window.__cfErrors.push('warn: ' + args.map(String).join(' ')); consoleWarn(...args); };
window.__cfSeek = async (t) => {
	for (const tl of Object.values(window.__timelines)) tl.seek(t, false);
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
	__timelines: Record<string, { duration(): number }>;
	__cfSeek(t: number): Promise<void>;
}

let worker: ServiceWorker;
let gsapSource: string;
let customEaseSource: string;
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
	gsapSource = await (await fetch(gsapUrl)).text();
	customEaseSource = await (await fetch(customEaseUrl)).text();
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

/** Serve `project` (GSAP from the local package in place of the CDN) and open it in an iframe. */
async function open(id: string, project: HyperFramesProject): Promise<{ win: ProjectWindow; frame: HTMLIFrameElement; close(): Promise<void> }> {
	const files = new Map(project);
	const html = files.get('index.html') as string;
	expect(html).toContain(`<script src="${GSAP_CDN_URL}"></script>`);
	files.set('index.html', html.replace(GSAP_CDN_URL, 'vendor/gsap.min.js').replace(GSAP_CUSTOM_EASE_URL, 'vendor/CustomEase.min.js'));
	files.set('vendor/gsap.min.js', gsapSource);
	files.set('vendor/CustomEase.min.js', customEaseSource);
	await post({ id, files: [...files], harness: HARNESS });
	const frame = document.createElement('iframe');
	frame.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px;border:0;display:block`;
	frame.src = new URL(`${id}/index.html`, SERVED).href;
	document.body.prepend(frame);
	const win = await waitFor(() => {
		const candidate = frame.contentWindow as ProjectWindow | null;
		return candidate && candidate.document.readyState === 'complete' && Object.keys(candidate.__timelines ?? {}).length > 0 ? candidate : undefined;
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

describe('exported mode 2 project (editable HTML + GSAP)', () => {
	it('matches the Pixi render of the supported-subset fixture at several times', async () => {
		const doc = fixtureEditable();
		const project = await exportGsapProject(doc, { assets: dataLoader(), measurer });
		const { win, frame, close } = await open('editable', project);
		try {
			expect(win.__timelines['cf-fixture-editable']?.duration()).toBeGreaterThan(3);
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
			const project = await exportGsapProject(doc, {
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
		const project = await exportGsapProject(doc, { assets: dataLoader() });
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
		const project = await exportGsapProject(doc, { assets: dataLoader() });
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
});
