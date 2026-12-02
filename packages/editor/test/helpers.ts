import type { CFDocument, CFPatch, FrameScheduler, Layer, Node, NodeTransform, Scene, ShapeNode } from '@canvasforge/core';
import type { Model3dBridge, Renderer, RendererOptions, VideoFrameProvider } from '@canvasforge/renderer-pixi';
import { createEditor, type Editor, type EditorOptions } from '../src/editor.js';

export const identity: NodeTransform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

export function rect(id: string, extra: Partial<ShapeNode> = {}): ShapeNode {
	return { id, type: 'shape', shape: 'rect', visible: true, locked: false, transform: { ...identity }, opacity: 1, width: 32, height: 32, fill: '#ff0000', ...extra };
}

export function layer(id: string, children: Node[], extra: Partial<Layer> = {}): Layer {
	return { id, name: id, visible: true, locked: false, opacity: 1, children, ...extra };
}

export function scene(id: string, durationMs: number, children: Node[] = [], extra: Partial<Scene> = {}): Scene {
	return { id, name: id, durationMs, layers: [layer(`${id}-layer`, children)], ...extra };
}

export function doc(scenes: Scene[], extra: Partial<CFDocument> = {}): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Test',
		width: 64,
		height: 48,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets: {},
		variables: {},
		scenes,
		audioTracks: [],
		...extra
	};
}

/** Three scenes: s1 1000 ms, s2 2000 ms, s3 500 ms (total 3500). */
export function threeScenes(): CFDocument {
	return doc([scene('s1', 1000, [rect('a')]), scene('s2', 2000), scene('s3', 500)]);
}

/** A frame scheduler driven by hand: `frame(now)` runs every pending callback with timestamp `now`. */
export interface ManualScheduler extends FrameScheduler {
	/** Callbacks waiting for the next frame. */
	readonly pending: number;
	frame(nowMs: number): void;
}

export function manualScheduler(): ManualScheduler {
	let next = 1;
	const queue = new Map<number, (now: number) => void>();
	return {
		get pending() {
			return queue.size;
		},
		request(cb) {
			const handle = next++;
			queue.set(handle, cb);
			return handle;
		},
		cancel(handle) {
			queue.delete(handle);
		},
		frame(nowMs) {
			const callbacks = [...queue.values()];
			queue.clear();
			for (const cb of callbacks) cb(nowMs);
		}
	};
}

/** One recorded renderer call. */
export type FakeCall =
	| { kind: 'setDocument'; doc: CFDocument }
	| { kind: 'applyPatches'; doc: CFDocument; patches: readonly CFPatch[] }
	| { kind: 'renderAt'; ms: number; hideGuides: boolean }
	| { kind: 'renderScene'; sceneId: string; localMs: number; hideGuides: boolean; camera?: true }
	| { kind: 'resize'; width: number; height: number }
	| { kind: 'extract'; format: string; scale: number }
	| { kind: 'setHiddenNodes'; ids: string[] }
	| { kind: 'setTemplateValues'; values: Readonly<Record<string, string>> | null }
	| { kind: 'setVideoProvider'; provider: VideoFrameProvider | null }
	| { kind: 'setModel3dBridge'; bridge: Model3dBridge | null };

interface Deferred {
	resolve(): void;
	reject(error: unknown): void;
}

/** Minimal canvas stand-in for Node (style + remove). */
export interface FakeCanvas {
	style: Record<string, string>;
	removed: number;
	remove(): void;
}

/** Renderer double. With `manual` true, renders stay pending until `settle()` (FIFO). */
export interface FakeRenderer extends Renderer {
	readonly calls: FakeCall[];
	readonly options: RendererOptions;
	readonly fakeCanvas: FakeCanvas;
	destroyed: boolean;
	manual: boolean;
	/** Number of renders started and not settled. */
	readonly inFlight: number;
	/** Maximum `inFlight` ever seen. */
	maxInFlight: number;
	/** Settle the oldest pending render (rejecting with `error` when given). */
	settle(error?: unknown): void;
	/** Next renderAt / renderScene rejects with this. */
	failNext: unknown;
	renders(): FakeCall[];
}

export function fakeRendererFactory(): { factory: (options: RendererOptions) => Promise<Renderer>; instances: FakeRenderer[] } {
	const instances: FakeRenderer[] = [];
	const factory = async (options: RendererOptions): Promise<Renderer> => {
		const pending: Deferred[] = [];
		const fakeCanvas: FakeCanvas = {
			style: {},
			removed: 0,
			remove() {
				this.removed++;
			}
		};
		const calls: FakeCall[] = [];
		let hidden: string[] = [];
		let videoProvider: VideoFrameProvider | null = null;
		let model3dBridge: Model3dBridge | null = options.model3d ?? null;
		let templateValues: Readonly<Record<string, string>> | null = null;
		const render = (call: FakeCall): Promise<void> => {
			if (fake.destroyed) return Promise.reject(new Error('renderer destroyed'));
			calls.push(call);
			if (fake.failNext !== undefined) {
				const error = fake.failNext;
				fake.failNext = undefined;
				return Promise.reject(error);
			}
			if (!fake.manual) return Promise.resolve();
			return new Promise<void>((resolve, reject) => {
				pending.push({ resolve, reject });
				fake.maxInFlight = Math.max(fake.maxInFlight, pending.length);
			});
		};
		const fake: FakeRenderer = {
			calls,
			options,
			fakeCanvas,
			destroyed: false,
			manual: false,
			maxInFlight: 0,
			failNext: undefined,
			get inFlight() {
				return pending.length;
			},
			settle(error?: unknown) {
				const next = pending.shift();
				if (!next) throw new Error('no pending render');
				if (error === undefined) next.resolve();
				else next.reject(error);
			},
			renders: () => calls.filter((call) => call.kind === 'renderAt' || call.kind === 'renderScene'),
			canvas: fakeCanvas as unknown as HTMLCanvasElement,
			contextLost: false,
			setDocument(doc) {
				calls.push({ kind: 'setDocument', doc });
			},
			applyPatches(doc, patches) {
				calls.push({ kind: 'applyPatches', doc, patches });
			},
			renderAt: (ms, opts = {}) => render({ kind: 'renderAt', ms, hideGuides: opts.hideGuides ?? false }),
			renderScene: (sceneId, localMs, opts = {}) => render({ kind: 'renderScene', sceneId, localMs, hideGuides: opts.hideGuides ?? false, ...(opts.camera ? { camera: true as const } : {}) }),
			async extract(opts = {}) {
				calls.push({ kind: 'extract', format: opts.format ?? 'png', scale: opts.scale ?? 1 });
				return new Blob(['x'], { type: `image/${opts.format ?? 'png'}` });
			},
			readPixels: () => Promise.reject(new Error('not supported')),
			nodeDisplay: () => undefined,
			setHiddenNodes(ids) {
				hidden = [...ids];
				calls.push({ kind: 'setHiddenNodes', ids: [...hidden] });
			},
			hiddenNodes: () => [...hidden],
			setTemplateValues(values) {
				templateValues = values;
				calls.push({ kind: 'setTemplateValues', values });
			},
			templateValues: () => templateValues,
			whenReady: () => Promise.resolve(),
			resize(width, height) {
				calls.push({ kind: 'resize', width, height });
			},
			getErrors: () => [],
			stats: () => ({ scenesRetained: 0, texturesLive: 0, managedTextures: 0, videoTextures: 0, model3dTextures: 0, model3dPrepared: 0 }),
			setModel3dBridge(bridge) {
				model3dBridge = bridge;
				calls.push({ kind: 'setModel3dBridge', bridge });
			},
			model3dBridge: () => model3dBridge,
			setVideoProvider(provider) {
				videoProvider = provider;
				calls.push({ kind: 'setVideoProvider', provider });
			},
			videoProvider: () => videoProvider,
			destroy() {
				fake.destroyed = true;
			}
		};
		instances.push(fake);
		return fake;
	};
	return { factory, instances };
}

export interface Harness {
	editor: Editor;
	fake: FakeRenderer;
	scheduler: ManualScheduler;
}

/** An editor over a fake renderer and a manual scheduler, with no mount. */
export async function makeEditor(document: CFDocument = threeScenes(), options: Partial<EditorOptions> = {}): Promise<Harness> {
	const { factory, instances } = fakeRendererFactory();
	const scheduler = manualScheduler();
	const editor = await createEditor({
		document,
		assets: { loadBytes: () => Promise.reject(new Error('no assets')) },
		fonts: { ensure: async () => {} },
		resolution: 1,
		renderer: factory,
		scheduler,
		...options
	});
	return { editor, fake: instances[0] as FakeRenderer, scheduler };
}

/** Let queued microtasks and promise chains run. */
export async function flush(): Promise<void> {
	for (let i = 0; i < 10; i++) await Promise.resolve();
}
