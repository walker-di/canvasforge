/**
 * CF-401 in headless Chromium: an exported mode 1 project is served from memory by a test service
 * worker (`project-sw.js`) and opened in an iframe, with a minimal stand-in for
 * `window.__hyperframes.registerFrameSource` in place of the HyperFrames runtime. The frame source
 * the project registers draws frames 0, 37 and 90 in order and in reverse with identical pixels, no
 * CanvasForge code touches a guarded API while loading or drawing, and the guard throws when library
 * code calls one.
 */
import interBold from '@fontsource/inter/files/inter-latin-700-normal.woff2?url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CFDocument, Model3dNode } from '@canvasforge/core';
import { encodeTestVideo, frameColor } from '../../video/test/media.js';
import { opusWebm, signal } from '../../video/test/audio-media.js';
import { exportFrameSourceProject, type ExportAssetLoader, type HyperFramesProject } from '../src/index.js';
import { FONT_ASSET, MEDIA_MUSIC_ASSET, MEDIA_VIDEO_ASSET, MEDIA_VOICE_ASSET, at, fixture2d, fixtureMedia, scene, text } from './fixtures.js';

// Through a variable: Vite rewrites `new URL('<literal>', import.meta.url)` as an asset URL (and drops a trailing slash).
const HERE = import.meta.url;
const SW_URL = new URL('project-sw.js', HERE);
const SERVED = new URL('served/', HERE);
const FPS = 30;
const FRAMES = [0, 37, 90] as const;

/** The stand-in HyperFrames runtime: records the registered frame source and every page error. */
const HARNESS = `
window.__cfErrors = [];
addEventListener('error', (event) => window.__cfErrors.push(String(event.message)));
addEventListener('unhandledrejection', (event) => window.__cfErrors.push(String(event.reason && event.reason.message || event.reason)));
const consoleError = console.error.bind(console);
console.error = (...args) => { window.__cfErrors.push(args.map(String).join(' ')); consoleError(...args); };
window.__hyperframes = {
	registerFrameSource(spec) {
		window.__cfFrameSource = spec;
		// Like HyperFrames removing the element (or reverting the adapter) while the source is still loading.
		if (window.__cfDisposeOnRegister) spec.dispose();
		return () => spec.dispose && spec.dispose();
	}
};
`;

interface FrameSourceSpec {
	element: HTMLCanvasElement;
	ready: Promise<void>;
	render(sourceTime: number): Promise<void>;
	dispose(): void;
}

interface ProjectWindow extends Window {
	__cfErrors: string[];
	__cfFrameSource?: FrameSourceSpec;
	__canvasforge: {
		project?: { readPixels(): Promise<{ width: number; height: number; pixels: Uint8ClampedArray }>; durationMs: number };
		guard?: { mode: string; violations: readonly { api: string }[] };
		shimCalls: Record<string, number>;
		probe(api: string, options?: { through?: 'call' | 'array-map' }): unknown;
	};
	Date: DateConstructor;
	performance: Performance;
}

let worker: ServiceWorker;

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
});

afterAll(async () => {
	const registration = await navigator.serviceWorker.getRegistration(SERVED.pathname);
	await registration?.unregister();
});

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

/** Serve `project` and open its index.html in an iframe; resolves once the frame source is ready. */
async function open(id: string, project: HyperFramesProject, options: { disposeOnRegister?: boolean } = {}): Promise<{ win: ProjectWindow; frame: HTMLIFrameElement; close(): Promise<void> }> {
	await post({ id, files: [...project], harness: `${options.disposeOnRegister ? 'window.__cfDisposeOnRegister = true;\n' : ''}${HARNESS}` });
	const frame = document.createElement('iframe');
	frame.style.cssText = 'width:640px;height:360px;border:0';
	frame.src = new URL(`${id}/index.html`, SERVED).href;
	document.body.append(frame);
	const win = (await waitFor(() => ((frame.contentWindow as ProjectWindow | null)?.__cfFrameSource ? (frame.contentWindow as ProjectWindow) : undefined))) as ProjectWindow;
	await win.__cfFrameSource!.ready;
	return {
		win,
		frame,
		async close() {
			win.__cfFrameSource?.dispose();
			frame.remove();
			await post({ id, files: null });
		}
	};
}

async function hashFrame(win: ProjectWindow, frame: number): Promise<string> {
	await win.__cfFrameSource!.render(frame / FPS);
	const { pixels } = await win.__canvasforge.project!.readPixels();
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels.slice().buffer));
	return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function pixelAt(win: ProjectWindow, x: number, y: number): Promise<[number, number, number]> {
	const { width, pixels } = await win.__canvasforge.project!.readPixels();
	const i = (y * width + x) * 4;
	return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
}

/** Frames 0, 37 and 90 drawn in order, then in reverse: the same hash for each frame either way. */
async function inOrderAndReverse(win: ProjectWindow): Promise<Record<number, string>> {
	const forward: Record<number, string> = {};
	for (const frame of FRAMES) forward[frame] = await hashFrame(win, frame);
	const backward: Record<number, string> = {};
	for (const frame of [...FRAMES].reverse()) backward[frame] = await hashFrame(win, frame);
	expect(backward).toEqual(forward);
	return forward;
}

const fontBytes = async (): Promise<Uint8Array> => new Uint8Array(await (await fetch(interBold)).arrayBuffer());

function loader(table: Record<string, Uint8Array>): ExportAssetLoader {
	return {
		async loadBytes(asset) {
			const bytes = table[asset.id];
			if (!bytes) throw new Error(`no bytes for ${asset.id}`);
			return bytes;
		}
	};
}

describe('exported mode 1 project (frame source)', () => {
	it('draws the 2D fixture identically in any order, with no guarded call from library code', async () => {
		const project = await exportFrameSourceProject(fixture2d(), { assets: loader({ [FONT_ASSET]: await fontBytes() }) });
		const { win, close } = await open('fixture-2d', project);
		try {
			expect(win.__canvasforge.guard?.mode).toBe('throw');
			const hashes = await inOrderAndReverse(win);
			expect(new Set(Object.values(hashes)).size).toBe(3);
			// Frame 90 (3 s) is scene 2 alone: its teal background in the top-left corner.
			await win.__cfFrameSource!.render(90 / FPS);
			const [r, g, b] = await pixelAt(win, 620, 10);
			expect(Math.abs(r - 0x0f) + Math.abs(g - 0x76) + Math.abs(b - 0x6e)).toBeLessThan(12);
			// Nothing in CanvasForge reached a wall clock, a frame callback or Math.random while loading and drawing.
			expect(win.__canvasforge.guard?.violations).toEqual([]);
			// Pixi's GC and ticker read the frame clock through the stand-ins instead.
			expect(win.__canvasforge.shimCalls.performanceNow).toBeGreaterThan(0);
			expect(win.__cfErrors).toEqual([]);
		} finally {
			await close();
		}
	});

	it('throws when library code calls a guarded API, and leaves other callers alone', async () => {
		const project = await exportFrameSourceProject(fixture2d(), { assets: loader({ [FONT_ASSET]: await fontBytes() }) });
		const { win, close } = await open('guard', project);
		try {
			for (const api of ['Date.now', 'performance.now', 'Math.random', 'requestAnimationFrame']) {
				expect(() => win.__canvasforge.probe(api), api).toThrow(new RegExp(`${api.replace('.', '\\.')}\\(\\) was called by CanvasForge library code in render mode`));
			}
			// Handed to a native builtin ([0].map(Date.now)), the call is still charged to library code.
			for (const api of ['Date.now', 'performance.now', 'Math.random', 'requestAnimationFrame']) {
				expect(() => win.__canvasforge.probe(api, { through: 'array-map' }), `${api} through Array.map`).toThrow(/was called by CanvasForge library code in render mode/u);
			}
			const apis = ['Date.now', 'performance.now', 'Math.random', 'requestAnimationFrame'];
			expect(win.__canvasforge.guard?.violations.map((violation) => violation.api)).toEqual([...apis, ...apis]);
			// The page handing a guarded function to a builtin still gets the real API.
			expect(win.eval('[0].map(Date.now)[0]')).toBeGreaterThan(1_700_000_000_000);
			// The page (here: this test, like the HyperFrames runtime) still gets the real APIs.
			expect(win.Date.now()).toBeGreaterThan(1_700_000_000_000);
			expect(win.performance.now()).toBeGreaterThan(0);
			// A frame still draws after the probes.
			await win.__cfFrameSource!.render(1);
		} finally {
			await close();
		}
	});

	it('releases the project when the source is disposed before it is ready', async () => {
		const project = await exportFrameSourceProject(fixture2d(), { assets: loader({ [FONT_ASSET]: await fontBytes() }) });
		const { win, close } = await open('dispose-early', project, { disposeOnRegister: true });
		try {
			// The project that finished loading after dispose() was destroyed (destroy clears window.__canvasforge.project) …
			expect(win.__canvasforge.project).toBeUndefined();
			// … and the source draws nothing more.
			await expect(win.__cfFrameSource!.render(0)).rejects.toThrow(/render\(\) after dispose\(\)/u);
			expect(win.__cfErrors).toEqual([]);
		} finally {
			await close();
		}
	});

	it('draws video frame-exactly with audio elements beside it', async () => {
		const video = await encodeTestVideo({ frames: 15, fps: 10, width: 64, height: 48 });
		const sound = await opusWebm([signal(6, 48_000, (t) => 0.2 * Math.sin(2 * Math.PI * 440 * t))]);
		const doc = fixtureMedia({ durationMs: 1500, width: 64, height: 48, hasAudio: false });
		const project = await exportFrameSourceProject(doc, {
			assets: loader({ [FONT_ASSET]: await fontBytes(), [MEDIA_VIDEO_ASSET]: video, [MEDIA_MUSIC_ASSET]: sound, [MEDIA_VOICE_ASSET]: sound })
		});
		const { win, close } = await open('fixture-media', project);
		try {
			expect(win.document.querySelectorAll('audio[id][src]').length).toBe(3);
			await inOrderAndReverse(win);
			// At 1.0 s the looping clip (window from 200 ms) shows its frame 8.
			await win.__cfFrameSource!.render(1);
			const [r, g, b] = await pixelAt(win, 160, 112);
			const [er, eg, eb] = frameColor(8);
			expect(Math.abs(r - er) + Math.abs(g - eg) + Math.abs(b - eb)).toBeLessThan(60);
			expect(win.__canvasforge.guard?.violations).toEqual([]);
			expect(win.__cfErrors).toEqual([]);
		} finally {
			await close();
		}
	});

	it('draws model3d nodes with the 3D runtime variant, identically in any order', async () => {
		const cube: Model3dNode = {
			id: 'cube',
			type: 'model3d',
			visible: true,
			locked: false,
			transform: at(200, 60),
			opacity: 1,
			width: 240,
			height: 240,
			source: { kind: 'primitive', shape: 'cube' },
			rotX: 20,
			rotY: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 4000, value: 180 }] },
			rotZ: 0,
			camera: { fov: 40, distance: 4 },
			environment: 'none'
		};
		const doc: CFDocument = { ...fixture2d(), id: 'fixture-3d', title: 'Fixture 3D', scenes: [scene('d1', 4000, '#1f2937', [cube, text('t', '3D', 20, 20, 32)])] };
		const project = await exportFrameSourceProject(doc, { assets: loader({ [FONT_ASSET]: await fontBytes() }) });
		// The 3D variant carries three (its material classes are in the bundle).
		expect(project.get('runtime/canvasforge-runtime.js')).toContain('MeshStandardMaterial');
		const { win, close } = await open('fixture-3d', project);
		try {
			const hashes = await inOrderAndReverse(win);
			expect(hashes[0]).not.toBe(hashes[90]);
			expect(win.__canvasforge.guard?.violations).toEqual([]);
			expect(win.__cfErrors).toEqual([]);
		} finally {
			await close();
		}
	});
});
