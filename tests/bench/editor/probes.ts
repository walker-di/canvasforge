/**
 * Browser probes of the editor benches (CF-505): live WebGL contexts and objects, open WebCodecs
 * decoders, and the heap after a forced garbage collection (CDP), plus the asset bytes the bench
 * documents need (an encoded test clip, the synthetic picture, Inter).
 */
import interWoff2 from '@fontsource/inter/files/inter-latin-400-normal.woff2?url';
import { cdp } from 'vitest/browser';
import { demoPhotoPng } from '../../../apps/studio/src/lib/demo-photo.js';
import { encodeTestVideo, testCodec } from '../../../packages/video/test/media.js';
import { BENCH_FONT_ASSET, BENCH_IMAGE_ASSET } from '../scenes.js';

/** Live WebGL state: contexts not lost and not collected, and the objects created on them and not deleted. */
export interface GlCounts {
	contexts: number;
	textures: number;
	buffers: number;
	framebuffers: number;
	renderbuffers: number;
	programs: number;
}

type GlKind = Exclude<keyof GlCounts, 'contexts'>;
type Gl = WebGLRenderingContext | WebGL2RenderingContext;

const KINDS: readonly [GlKind, string, string][] = [
	['textures', 'createTexture', 'deleteTexture'],
	['buffers', 'createBuffer', 'deleteBuffer'],
	['framebuffers', 'createFramebuffer', 'deleteFramebuffer'],
	['renderbuffers', 'createRenderbuffer', 'deleteRenderbuffer'],
	['programs', 'createProgram', 'deleteProgram']
];

const contexts = new Set<WeakRef<Gl>>();
const perContext = new WeakMap<Gl, Record<GlKind, number>>();
const liveObjects = new WeakSet<object>();
const decoders = new Set<WeakRef<VideoDecoder>>();
let installed = false;

/**
 * Count WebGL contexts (canvas and OffscreenCanvas, WebGL 1 and 2) and the objects created and deleted on
 * them, by wrapping the prototypes; and every `VideoDecoder` constructed. Idempotent. Objects of a lost
 * or collected context count as freed (the GPU releases them with it).
 */
export function installProbes(): void {
	if (installed) return;
	installed = true;
	const track = (result: unknown): unknown => {
		if ((typeof WebGLRenderingContext !== 'undefined' && result instanceof WebGLRenderingContext) || (typeof WebGL2RenderingContext !== 'undefined' && result instanceof WebGL2RenderingContext)) {
			const gl = result as Gl;
			if (!perContext.has(gl)) {
				perContext.set(gl, { textures: 0, buffers: 0, framebuffers: 0, renderbuffers: 0, programs: 0 });
				contexts.add(new WeakRef(gl));
			}
		}
		return result;
	};
	for (const proto of [HTMLCanvasElement.prototype, OffscreenCanvas.prototype] as { getContext: (...args: unknown[]) => unknown }[]) {
		const original = proto.getContext;
		proto.getContext = function (this: unknown, ...args: unknown[]) {
			return track(original.apply(this, args));
		};
	}
	for (const glProto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype] as unknown as Record<string, (...args: unknown[]) => unknown>[]) {
		for (const [kind, create, remove] of KINDS) {
			const originalCreate = glProto[create]!;
			const originalDelete = glProto[remove]!;
			glProto[create] = function (this: Gl, ...args: unknown[]) {
				const object = originalCreate.apply(this, args);
				const counts = perContext.get(this);
				if (object && counts && !liveObjects.has(object as object)) {
					liveObjects.add(object as object);
					counts[kind]++;
				}
				return object;
			};
			glProto[remove] = function (this: Gl, object: unknown, ...rest: unknown[]) {
				const counts = perContext.get(this);
				if (object && counts && liveObjects.has(object as object)) {
					liveObjects.delete(object as object);
					counts[kind]--;
				}
				return originalDelete.call(this, object, ...rest);
			};
		}
	}
	if (typeof VideoDecoder !== 'undefined') {
		const Original = VideoDecoder;
		const Counted = class extends Original {
			constructor(init: VideoDecoderInit) {
				super(init);
				decoders.add(new WeakRef(this));
			}
		};
		Object.defineProperty(globalThis, 'VideoDecoder', { value: Counted, configurable: true, writable: true });
	}
}

/** The current {@link GlCounts}. */
export function glCounts(): GlCounts {
	const total: GlCounts = { contexts: 0, textures: 0, buffers: 0, framebuffers: 0, renderbuffers: 0, programs: 0 };
	for (const ref of contexts) {
		const gl = ref.deref();
		if (!gl) {
			contexts.delete(ref);
			continue;
		}
		if (gl.isContextLost()) continue;
		total.contexts++;
		const counts = perContext.get(gl)!;
		for (const [kind] of KINDS) total[kind] += counts[kind];
	}
	return total;
}

/** `VideoDecoder`s constructed and not closed (nor collected). */
export function openDecoders(): number {
	let open = 0;
	for (const ref of decoders) {
		const decoder = ref.deref();
		if (!decoder) decoders.delete(ref);
		else if (decoder.state !== 'closed') open++;
	}
	return open;
}

/** Collect garbage (CDP twice, then `gc()` when exposed) and read the JS heap in bytes. */
export async function heapAfterGc(): Promise<{ usedBytes: number; performanceBytes: number | null }> {
	const session = cdp();
	for (let i = 0; i < 2; i++) {
		await session.send('HeapProfiler.collectGarbage');
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
	(globalThis as { gc?: () => void }).gc?.();
	const usage = (await session.send('Runtime.getHeapUsage')) as { usedSize: number };
	const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
	return { usedBytes: usage.usedSize, performanceBytes: memory ? memory.usedJSHeapSize : null };
}

/** Chromium and WebGL renderer strings for the record. */
export function browserInfo(): Record<string, string> {
	const canvas = document.createElement('canvas');
	const gl = canvas.getContext('webgl2');
	const debug = gl?.getExtension('WEBGL_debug_renderer_info');
	const renderer = gl && debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unknown';
	gl?.getExtension('WEBGL_lose_context')?.loseContext();
	return { userAgent: navigator.userAgent, webgl: renderer, devicePixelRatio: String(globalThis.devicePixelRatio), hardwareConcurrency: String(navigator.hardwareConcurrency) };
}

/** The asset bytes of the bench documents: Inter 400, the synthetic picture and `clips` encoded test clips. */
export async function benchAssets(clips: { id: string; width: number; height: number; frames: number; fps: number }[]): Promise<Record<string, Uint8Array>> {
	const codec = await testCodec();
	if (!codec) throw new Error('this Chromium cannot encode and decode VP9 or VP8 (WebCodecs), which the video benches need');
	const table: Record<string, Uint8Array> = {
		[BENCH_FONT_ASSET]: new Uint8Array(await (await fetch(interWoff2)).arrayBuffer()),
		[BENCH_IMAGE_ASSET]: demoPhotoPng()
	};
	for (const clip of clips) table[clip.id] = await encodeTestVideo({ width: clip.width, height: clip.height, frames: clip.frames, fps: clip.fps, keyFrameInterval: 1, split: true });
	return table;
}
