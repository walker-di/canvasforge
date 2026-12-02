/**
 * The CanvasForge runtime of an exported HyperFrames project (CF-401, mode 1).
 *
 * `loadProject` reads `document.json`, creates the renderer on the project's
 * canvas with fonts and assets served from `assets/`, attaches a media
 * pipeline in exact mode (frame-exact decode, no `<video>` elements) and a
 * clock in manual mode, and returns `renderAt(ms)`, which draws one frame
 * and resolves once it is fully drawn. Nothing in the runtime schedules
 * frames of its own: HyperFrames' frame source calls `renderAt` for every
 * frame it captures.
 */
import { assetPathFromSrc, createTimelineClock, parseDocument, totalDurationMs, type AssetRef, type CFDocument, type TimelineClock } from '@canvasforge/core';
import { createRenderer, type AssetLoader, type Model3dBridge, type PixelData, type Renderer } from '@canvasforge/renderer-pixi';
import { createMediaPipeline, type MediaPipeline } from '@canvasforge/video';
import { setShimFrame, shimCalls } from './shim.js';
import { determinismGuard, probeDeterminismGuard, type DeterminismGuard, type GuardedApi } from './guard.js';

/**
 * Read-only diagnostics on `window.__canvasforge` (for a test harness or the DevTools console):
 * the loaded project, the installed guard, the third-party stand-in call counts, and
 * `probe(api)`, which calls a guarded API from library code (it throws in render mode).
 */
export interface RuntimeDiagnostics {
	readonly project: LoadedProject | undefined;
	readonly guard: DeterminismGuard | undefined;
	readonly shimCalls: Readonly<typeof shimCalls>;
	probe(api: GuardedApi, options?: { through?: 'call' | 'array-map' }): unknown;
}

let current: LoadedProject | undefined;
Object.defineProperty(globalThis, '__canvasforge', {
	configurable: true,
	value: Object.freeze({
		get project() {
			return current;
		},
		get guard() {
			return determinismGuard();
		},
		shimCalls,
		probe: probeDeterminismGuard
	} satisfies RuntimeDiagnostics)
});

/** Options of {@link loadProject}. */
export interface LoadProjectOptions {
	/** The canvas HyperFrames captures (`#cf-canvas`). */
	canvas: HTMLCanvasElement;
	/** URL of `document.json`; asset paths resolve against it. */
	documentUrl: string | URL;
	/** The composition's frame rate (informational; times come from `renderAt`). */
	fps?: number;
	/** Called once per asset that cannot be drawn (video decode problems). Default `console.warn`. */
	onWarning?: (assetId: string, message: string) => void;
}

/** A loaded project. */
export interface LoadedProject {
	readonly document: CFDocument;
	readonly renderer: Renderer;
	readonly durationMs: number;
	/** Draw the frame at document time `ms` (guide layers hidden); resolves once it is fully drawn. */
	renderAt(ms: number): Promise<void>;
	/** Straight RGBA pixels of the last frame (tests and diagnostics). */
	readPixels(): Promise<PixelData>;
	/** Release the renderer, the media pipeline, the 3D bridge and the clock. Idempotent. */
	destroy(): void;
}

/** What a runtime variant adds to {@link loadProject}: the 3D bridge factory of the `'3d'` variant. */
export interface RuntimeExtras {
	createModel3dBridge?: () => Model3dBridge & { destroy?(): void };
}

function hasNode(doc: CFDocument, type: 'video' | 'model3d'): boolean {
	const visit = (nodes: CFDocument['scenes'][number]['layers'][number]['children']): boolean =>
		nodes.some((node) => node.type === type || (node.type === 'group' && visit(node.children)));
	return doc.scenes.some((scene) => scene.layers.some((layer) => visit(layer.children)));
}

/**
 * An asset loader for the project folder: `asset:assets/<file>` sources
 * are fetched relative to `base` (each once); any other source is refused,
 * so a rendered project never reaches outside its folder.
 */
export function createProjectAssetLoader(base: string | URL): AssetLoader {
	const bytes = new Map<string, Promise<Uint8Array>>();
	const urlOf = (asset: AssetRef): URL => {
		const path = assetPathFromSrc(asset.src);
		if (path === null) throw new Error(`asset ${asset.id}: source ${JSON.stringify(asset.src)} is not a project file (asset:assets/<file>)`);
		return new URL(path, base);
	};
	const fetchOk = async (asset: AssetRef): Promise<Response> => {
		const response = await fetch(urlOf(asset));
		if (!response.ok) throw new Error(`asset ${asset.id}: ${response.status} ${response.statusText} for ${asset.src}`);
		return response;
	};
	return {
		loadBytes(asset) {
			let pending = bytes.get(asset.src);
			if (!pending) {
				pending = fetchOk(asset).then(async (response) => new Uint8Array(await response.arrayBuffer()));
				pending.catch(() => bytes.delete(asset.src));
				bytes.set(asset.src, pending);
			}
			return pending;
		},
		async loadBlob(asset) {
			return (await fetchOk(asset)).blob();
		}
	};
}

/** Load `document.json` and make the project ready to draw (see the module comment). */
export async function loadProject(options: LoadProjectOptions, extras: RuntimeExtras = {}): Promise<LoadedProject> {
	setShimFrame(0);
	const response = await fetch(options.documentUrl);
	if (!response.ok) throw new Error(`document.json: ${response.status} ${response.statusText}`);
	const parsed = parseDocument(await response.json());
	if (!parsed.ok) throw new Error(`document.json is not a valid CanvasForge document: ${parsed.issues[0]?.path ?? ''} ${parsed.issues[0]?.message ?? ''}`);
	const doc = parsed.value;
	const assets = createProjectAssetLoader(options.documentUrl);
	const durationMs = totalDurationMs(doc);
	let bridge: (Model3dBridge & { destroy?(): void }) | undefined;
	if (hasNode(doc, 'model3d')) {
		if (!extras.createModel3dBridge) throw new Error('this document has model3d nodes: export it with the 3D runtime variant');
		bridge = extras.createModel3dBridge();
	}
	let renderer: Renderer | undefined;
	let pipeline: MediaPipeline | undefined;
	let clock: TimelineClock | undefined;
	try {
		renderer = await createRenderer({ canvas: options.canvas, width: doc.width, height: doc.height, resolution: 1, assets, ...(bridge ? { model3d: bridge } : {}) });
		// Manual clock: time moves only through renderAt (it is also the media pipeline's MediaClock, never playing).
		clock = createTimelineClock({ mode: 'manual', durationMs });
		if (hasNode(doc, 'video')) {
			pipeline = createMediaPipeline({ renderer, assets, clock, mode: 'exact', ...(options.onWarning ? { onWarning: options.onWarning } : {}) });
		}
		renderer.setDocument(doc);
		await renderer.whenReady();
	} catch (error) {
		pipeline?.destroy();
		renderer?.destroy();
		clock?.destroy();
		bridge?.destroy?.();
		throw error;
	}
	const live = { renderer, pipeline, clock, bridge };
	let destroyed = false;
	const project: LoadedProject = {
		document: doc,
		renderer,
		durationMs,
		async renderAt(ms: number) {
			if (destroyed) throw new Error('renderAt: the project was destroyed');
			if (!Number.isFinite(ms)) throw new RangeError(`renderAt: time must be a finite number of ms, got ${ms}`);
			const time = Math.min(Math.max(0, ms), durationMs);
			setShimFrame(time);
			live.clock.seek(time);
			await live.renderer.renderAt(time, { hideGuides: true });
		},
		readPixels: () => live.renderer.readPixels(),
		destroy() {
			if (destroyed) return;
			destroyed = true;
			live.pipeline?.destroy();
			live.renderer.destroy();
			live.clock.destroy();
			live.bridge?.destroy?.();
			if (current === project) current = undefined;
		}
	};
	current = project;
	return project;
}
