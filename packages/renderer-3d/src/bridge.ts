// The 3D bridge (CF-308, plan section 2.4 and D18 phase 1): one THREE.WebGLRenderer on an
// OffscreenCanvas draws every model3d node of a renderer-pixi renderer, each frame handed over as an
// ImageBitmap (`OffscreenCanvas.transferToImageBitmap`, no read-back to the CPU; on a GPU copied first
// into a 2D OffscreenCanvas of the node's size, see `Model3dCanvasSizing`) that the Pixi renderer
// uploads into the node's texture source.
import { model3dClipSeconds, model3dRotation, type AssetRef, type Model3dNode, type Model3dRotation } from '@canvasforge/core';
import type { Model3dBridge, Model3dDrawSize, Model3dPrepareContext } from '@canvasforge/renderer-pixi';
import type * as Three from 'three';
import type { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { DEFAULT_MODEL3D_LIMITS, Model3dError, checkGltfJson, detectModel3dFormat, readGltfJson, type Model3dFormat, type Model3dLimits, type Model3dWarning } from './format.js';
import { buildPrimitive } from './primitives.js';

/** The `three` module namespace (`import('three')`): the same copy the `three/addons/*` loaders import. */
export type ThreeModule = typeof Three;

/** Options of {@link createModel3dBridge}. */
export interface Model3dBridgeOptions {
	/**
	 * The `three` module (`await import('three')`, or {@link loadThree}). It
	 * must be the copy that `three/addons/...` resolves to in the host's bundle
	 * (the bridge loads `GLTFLoader`, `OBJLoader`, `RoomEnvironment` and the
	 * meshopt decoder from there, on first use).
	 */
	three: ThreeModule;
	/** Folder of the Draco decoder (`draco_decoder.js` / `.wasm`). Without it, Draco-compressed glTF is refused (`decoder_missing`). */
	dracoPath?: string;
	/** Folder of the Basis transcoder (`basis_transcoder.js` / `.wasm`). Without it, KTX2 textures are refused (`decoder_missing`). */
	basisPath?: string;
	/** Import limits; any field overrides {@link DEFAULT_MODEL3D_LIMITS}. */
	limits?: Partial<Model3dLimits>;
	/** Canvas the shared renderer draws into. Default a new `OffscreenCanvas(1, 1)`. */
	canvas?: OffscreenCanvas;
	/**
	 * How the shared canvas follows nodes of different sizes ({@link Model3dCanvasSizing}). Default
	 * `'auto'`: `'fit'` on a software rasteriser (SwiftShader, llvmpipe, WARP), else `'shared'`.
	 */
	canvasSizing?: 'auto' | Model3dCanvasSizing;
	/** Called once per node and code for each warning (too many triangles, a downscaled texture, a missing clip). */
	onWarning?: (warning: Model3dWarning & { nodeId: string }) => void;
	/**
	 * Called when the renderer's WebGL context is back after a loss. Frames
	 * drawn meanwhile were placeholders, and nothing else may ask for a new
	 * frame (a paused editor): the host draws again here (the editor calls
	 * its `requestRender`).
	 */
	onContextRestored?: () => void;
}

/**
 * How the bridge's one canvas serves nodes of different sizes (CF-308 1080p frame budget):
 *
 * - `'shared'`: the canvas keeps the largest size among the held nodes' last draws; each node is drawn
 *   into its top-left corner (viewport and scissor) and copied into a 2D `OffscreenCanvas` of the node's
 *   own size, whose bitmap is handed over. Resizing a WebGL canvas waits for the GPU (about 2 ms on an
 *   M1 Max), so resizing it per node made six 3D nodes of six sizes cost about 11 ms a frame; shared,
 *   they cost about 5 ms with the GPU work.
 * - `'fit'`: the canvas is resized to each node's size and handed over directly. Cheaper on a software
 *   rasteriser, where copying a corner of a large multisampled canvas costs its whole area.
 */
export type Model3dCanvasSizing = 'shared' | 'fit';

/**
 * Whether WebGL context `gl` draws on a software rasteriser (SwiftShader, Mesa llvmpipe / softpipe,
 * Windows' Basic Render Driver): `RENDERER` first, then the unmasked name of `WEBGL_debug_renderer_info`
 * where the browser masks `RENDERER` (Chromium, Safari). An unknown name counts as hardware.
 */
export function isSoftwareRasterizer(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
	const software = (name: unknown): boolean => typeof name === 'string' && /swiftshader|llvmpipe|softpipe|basic render driver/iu.test(name);
	const plain = gl.getParameter(gl.RENDERER) as unknown;
	if (software(plain)) return true;
	const debug = gl.getExtension('WEBGL_debug_renderer_info');
	return debug ? software(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : false;
}

/** What {@link Model3dBridgeApi.info} knows about a prepared node. */
export interface Model3dInfo {
	/** `loading` until the model file is parsed, `ready` when it draws, `error` when it cannot be drawn. */
	readonly state: 'loading' | 'ready' | 'error';
	/** Names of the model's animation clips, in file order (empty for primitives and OBJ). */
	readonly clips: readonly string[];
	readonly triangles: number;
	readonly warnings: readonly Model3dWarning[];
	readonly error?: Model3dError;
}

/** What {@link Model3dBridgeApi.probe} learns about a model file. */
export interface Model3dProbe {
	readonly format: Model3dFormat;
	readonly triangles: number;
	readonly clips: readonly string[];
	readonly warnings: readonly Model3dWarning[];
}

/** Resource counters of a bridge. */
export interface Model3dBridgeStats {
	/** Nodes with a model held (loading, ready or failed). */
	readonly nodes: number;
	/** `renderer.info.memory` of the shared Three renderer: geometries and textures on the GPU. */
	readonly geometries: number;
	readonly textures: number;
	/** Whether the room environment map exists. */
	readonly environment: boolean;
	readonly contextLost: boolean;
}

/** The bridge renderer-pixi draws with, plus import checks and diagnostics. */
export interface Model3dBridgeApi extends Model3dBridge {
	/** The renderer's canvas. */
	readonly canvas: OffscreenCanvas;
	/** The shared Three renderer (tests and diagnostics). */
	readonly renderer: Three.WebGLRenderer;
	/** How the canvas serves nodes of different sizes, `'auto'` resolved ({@link Model3dCanvasSizing}). */
	readonly canvasSizing: Model3dCanvasSizing;
	/** The limits in force. */
	readonly limits: Readonly<Model3dLimits>;
	/**
	 * Parse a model file as `prepare` would (format, limits, external
	 * resources, decoders), report its triangles, clips and warnings, and
	 * release it again. The editor checks an import with this.
	 * @throws (rejects) Model3dError
	 */
	probe(bytes: Uint8Array, hint?: { mime?: string; name?: string }): Promise<Model3dProbe>;
	/** What is known about node `nodeId`, or `undefined` when it was never prepared (or was disposed). */
	info(nodeId: string): Model3dInfo | undefined;
	/** Nodes that cannot be drawn and why (cleared for a node when it is prepared with another source or disposed). */
	errors(): { nodeId: string; error: Model3dError }[];
	stats(): Model3dBridgeStats;
}

/** Loads the `three` module (a dynamic import, so bundlers put Three in a chunk of its own; plan D17). */
export function loadThree(): Promise<ThreeModule> {
	return import('three');
}

interface RestPose {
	readonly object: Three.Object3D;
	readonly position: Three.Vector3;
	readonly quaternion: Three.Quaternion;
	readonly scale: Three.Vector3;
	readonly morph: number[] | undefined;
}

interface ParsedModel {
	root: Three.Object3D;
	clips: Three.AnimationClip[];
	triangles: number;
	warnings: Model3dWarning[];
	format: Model3dFormat | 'primitive';
	/** Materials a `material` override applies to. */
	materials: Three.Material[];
	/** Colour / metalness / roughness overrides apply only to these (all mesh materials of a file; the body of a primitive). */
	tinted: Three.Material[];
}

interface NodeModel {
	readonly id: string;
	readonly key: string;
	node: Model3dNode;
	state: 'loading' | 'ready' | 'error';
	error?: Model3dError;
	loading: Promise<void>;
	disposed: boolean;
	scene: Three.Scene;
	pivot: Three.Group;
	lights: Three.Group;
	model?: ParsedModel;
	mixer?: Three.AnimationMixer;
	action?: Three.AnimationAction;
	/** Clip the action plays (`null`: rest pose). */
	activeClip: string | null;
	rest: RestPose[];
	/** Material override applied last (JSON), so unchanged overrides cost nothing per frame. */
	appliedMaterial: string;
	warned: Set<string>;
	/** Pixel size of the node's last draw (`'shared'` sizing: the canvas holds the largest). */
	drawnWidth: number;
	drawnHeight: number;
	/** `'shared'` sizing: the 2D canvas of the node's own size its frames are copied into. */
	crop?: { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D };
}

interface MaterialOriginal {
	color?: Three.Color;
	metalness?: number;
	roughness?: number;
	wireframe: boolean;
}

const DEG = Math.PI / 180;

/** Source of a node's model: a primitive shape or an asset (its id plus what identifies its bytes). */
function sourceKey(node: Model3dNode, asset: AssetRef | undefined): string {
	if (node.source.kind === 'primitive') return `primitive:${node.source.shape}`;
	if (!asset) return `missing:${node.source.assetId}`;
	return `asset:${asset.id}:${asset.sha256 ?? ''}:${asset.bytes ?? ''}:${asset.src.length}:${asset.src.slice(0, 64)}`;
}

/** Every texture a material holds (maps of any kind). */
function materialTextures(material: Three.Material): Three.Texture[] {
	const out: Three.Texture[] = [];
	for (const value of Object.values(material)) if (value && typeof value === 'object' && (value as Three.Texture).isTexture) out.push(value as Three.Texture);
	return out;
}

function meshMaterials(object: Three.Object3D): Three.Material[] {
	const material = (object as Three.Mesh).material;
	if (!material) return [];
	return Array.isArray(material) ? material : [material];
}

/** Release the GPU resources of an object tree: geometries, materials, their textures (closing ImageBitmaps) and skeletons. */
function disposeObject(root: Three.Object3D, beforeDispose?: (material: Three.Material) => void): void {
	const materials = new Set<Three.Material>();
	const textures = new Set<Three.Texture>();
	root.traverse((object) => {
		const mesh = object as Three.Mesh & Partial<Three.SkinnedMesh>;
		mesh.geometry?.dispose();
		for (const material of meshMaterials(object)) materials.add(material);
		mesh.skeleton?.dispose();
	});
	for (const material of materials) {
		for (const texture of materialTextures(material)) textures.add(texture);
		beforeDispose?.(material);
		material.dispose();
	}
	for (const texture of textures) {
		texture.dispose();
		const data = texture.source?.data as { close?: () => void } | undefined;
		if (data && typeof ImageBitmap !== 'undefined' && data instanceof ImageBitmap) data.close();
	}
}

/** Triangles of the meshes of `root` (instanced meshes count every instance). */
function countTriangles(root: Three.Object3D): number {
	let total = 0;
	root.traverse((object) => {
		const mesh = object as Three.Mesh & Partial<Three.InstancedMesh>;
		if (!mesh.isMesh || !mesh.geometry) return;
		const geometry = mesh.geometry;
		const count = geometry.index ? geometry.index.count : (geometry.getAttribute('position')?.count ?? 0);
		total += Math.floor(count / 3) * (mesh.isInstancedMesh ? (mesh.count ?? 1) : 1);
	});
	return total;
}

/**
 * Whether every vertex position of the meshes of `root` is a finite number.
 * OBJLoader turns a face that refers to a vertex the file does not have into
 * NaN positions, which would make the model's bounds (and so its placement)
 * NaN and draw nothing at all.
 */
function finitePositions(root: Three.Object3D): boolean {
	let finite = true;
	root.traverse((object) => {
		const mesh = object as Three.Mesh;
		if (!finite || !mesh.isMesh || !mesh.geometry) return;
		const position = mesh.geometry.getAttribute('position');
		if (!position) return;
		for (let i = 0; i < position.count; i++) {
			if (!Number.isFinite(position.getX(i)) || !Number.isFinite(position.getY(i)) || !Number.isFinite(position.getZ(i))) {
				finite = false;
				return;
			}
		}
	});
	return finite;
}

/**
 * Create the 3D bridge of renderer-pixi (`RendererOptions.model3d`,
 * `Renderer.setModel3dBridge`): one shared `THREE.WebGLRenderer` on an
 * `OffscreenCanvas` (alpha, antialias, pixel ratio 1) for every model3d node
 * of one Pixi renderer, sized per {@link Model3dCanvasSizing} (on a GPU it keeps the largest node's
 * size and each frame is copied out at the size the renderer asks for).
 *
 * - Sources: the primitives `cube`, `torus`, `crystal` and `mockup`; GLB,
 *   single-file glTF (`GLTFLoader` with the meshopt decoder always, Draco and
 *   KTX2 only with `dracoPath` / `basisPath`) and OBJ (`OBJLoader`, standard
 *   materials) read through the renderer's asset loader. Models are centred
 *   and scaled into a unit sphere. Nothing outside the file is ever fetched.
 * - Limits on import: {@link Model3dLimits} (file size, triangles with a
 *   warning threshold, textures downscaled to `maxTextureSide`).
 * - Environment `'room'`: `PMREMGenerator.fromScene(new RoomEnvironment())`,
 *   made once and shared by every node (released when no node is held);
 *   `'none'`: an ambient and a directional light.
 * - Camera: perspective, `camera.fov`, `camera.distance` from the origin on
 *   +Z, aspect of the node box. Material overrides: `color`, `metalness`,
 *   `roughness` (bodies of primitives, every mesh material of a file) and
 *   `wireframe` (every material); removed overrides restore the originals.
 * - Determinism (RNF-03): rotation from core `model3dRotation` (keyframes in
 *   degrees plus the auto-spin from the scene time), the glTF clip (`clipName`,
 *   else the first) posed with `AnimationMixer.setTime(localMs / 1000)` from
 *   its rest pose, no clock and no randomness: a frame depends only on the
 *   node, the time and the size, in any seek order.
 * - Disposal: `dispose(nodeId)` releases geometries, materials, textures,
 *   skeletons and the mixer (`stopAllAction` + `uncacheRoot`); with no node
 *   left, the environment map too, so `renderer.info.memory` returns to zero.
 * - Context loss: while the WebGL context is lost `draw` returns `undefined`
 *   (the Pixi renderer shows its placeholder); on restore the environment map
 *   is made again on first use, Three uploads the models again and
 *   `onContextRestored` tells the host to draw again. A context the browser
 *   never gives back (evicted for good) keeps drawing placeholders.
 */
export function createModel3dBridge(options: Model3dBridgeOptions): Model3dBridgeApi {
	const THREE = options.three;
	const limits: Readonly<Model3dLimits> = Object.freeze({ ...DEFAULT_MODEL3D_LIMITS, ...stripUndefined(options.limits ?? {}) });
	const canvas = options.canvas ?? new OffscreenCanvas(1, 1);
	const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: false });
	renderer.setPixelRatio(1);
	renderer.setClearColor(0x000000, 0);
	renderer.autoClear = false;
	const requested = options.canvasSizing ?? 'auto';
	const canvasSizing: Model3dCanvasSizing = requested === 'auto' ? (isSoftwareRasterizer(renderer.getContext()) ? 'fit' : 'shared') : requested;
	const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
	camera.position.set(0, 0, 1);
	camera.lookAt(0, 0, 0);
	const models = new Map<string, NodeModel>();
	const originals = new WeakMap<Three.Material, MaterialOriginal>();
	const rotation: Model3dRotation = { x: 0, y: 0, z: 0 };
	let environment: Three.WebGLRenderTarget | undefined;
	/**
	 * Three's DFG lookup texture of physically based materials: a module-wide singleton each renderer
	 * uploads on first use and never frees. Disposed with the last node, so `renderer.info.memory`
	 * returns to zero (any other renderer using it uploads it again when it next needs it).
	 */
	let dfgLut: Three.Texture | undefined;
	const noteLut = (material: Three.Material): void => {
		if (dfgLut || !renderer.properties.has(material)) return;
		const uniforms = (renderer.properties.get(material) as { uniforms?: Record<string, { value?: unknown }> }).uniforms;
		const lut = uniforms?.['dfgLUT']?.value as Three.Texture | null | undefined;
		if (lut?.isTexture) dfgLut = lut;
	};
	let lost = false;
	let destroyed = false;
	let gltfLoader: Promise<GLTFLoader> | undefined;
	let draco: DRACOLoader | undefined;
	let ktx2: KTX2Loader | undefined;

	const onLost = (): void => {
		lost = true;
	};
	const onRestored = (): void => {
		lost = false;
		// The environment map is a render target: its pixels are gone with the context.
		environment?.dispose();
		environment = undefined;
		options.onContextRestored?.();
	};
	canvas.addEventListener('webglcontextlost', onLost);
	canvas.addEventListener('webglcontextrestored', onRestored);

	function assertAlive(): void {
		if (destroyed) throw new Error('3D bridge destroyed');
	}

	function warn(model: NodeModel | undefined, warning: Model3dWarning): void {
		if (!model) return;
		if (model.warned.has(warning.code)) return;
		model.warned.add(warning.code);
		options.onWarning?.({ ...warning, nodeId: model.id });
	}

	async function loadGltf(): Promise<GLTFLoader> {
		if (!gltfLoader) {
			const pending = (async () => {
				const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/libs/meshopt_decoder.module.js')]);
				assertAlive();
				// Belt and braces after `checkGltfJson`: anything but data: / blob: URLs resolves to nothing.
				const manager = new THREE.LoadingManager();
				manager.setURLModifier((url) => (url.startsWith('data:') || url.startsWith('blob:') ? url : 'data:application/octet-stream;base64,'));
				const loader = new GLTFLoader(manager);
				loader.setMeshoptDecoder(MeshoptDecoder);
				if (options.dracoPath) {
					const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
					assertAlive();
					draco = new DRACOLoader().setDecoderPath(options.dracoPath);
					loader.setDRACOLoader(draco);
				}
				if (options.basisPath) {
					const { KTX2Loader } = await import('three/addons/loaders/KTX2Loader.js');
					if (destroyed) {
						draco?.dispose();
						draco = undefined;
						throw new Error('3D bridge destroyed');
					}
					ktx2 = new KTX2Loader().setTranscoderPath(options.basisPath).detectSupport(renderer);
					loader.setKTX2Loader(ktx2);
				}
				return loader;
			})();
			gltfLoader = pending;
			pending.catch(() => {
				if (gltfLoader === pending) gltfLoader = undefined;
			});
		}
		return gltfLoader;
	}

	function isCanvasImageSource(image: unknown): image is CanvasImageSource {
		if (!image || typeof image !== 'object') return false;
		return (
			(typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement) ||
			(typeof SVGImageElement !== 'undefined' && image instanceof SVGImageElement) ||
			(typeof HTMLVideoElement !== 'undefined' && image instanceof HTMLVideoElement) ||
			(typeof HTMLCanvasElement !== 'undefined' && image instanceof HTMLCanvasElement) ||
			(typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) ||
			(typeof OffscreenCanvas !== 'undefined' && image instanceof OffscreenCanvas) ||
			(typeof VideoFrame !== 'undefined' && image instanceof VideoFrame)
		);
	}

	/** Downscale textures over `maxTextureSide` (aspect kept) and report it. */
	function limitTextures(root: Three.Object3D, warnings: Model3dWarning[]): void {
		const seen = new Set<Three.Texture>();
		let downscaled = 0;
		let compressed = 0;
		root.traverse((object) => {
			for (const material of meshMaterials(object)) {
				for (const texture of materialTextures(material)) {
					if (seen.has(texture)) continue;
					seen.add(texture);
					const image = texture.image as { width?: number; height?: number } | undefined;
					const width = image?.width ?? 0;
					const height = image?.height ?? 0;
					const side = Math.max(width, height);
					if (!(side > limits.maxTextureSide)) continue;
					if ((texture as Three.CompressedTexture).isCompressedTexture) {
						compressed++;
						continue;
					}
					if (!isCanvasImageSource(texture.image)) continue;
					const scale = limits.maxTextureSide / side;
					const target = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
					const context = target.getContext('2d');
					if (!context) continue;
					context.drawImage(texture.image, 0, 0, target.width, target.height);
					const old = texture.image as { close?: () => void };
					texture.image = target.transferToImageBitmap();
					if (typeof ImageBitmap !== 'undefined' && old instanceof ImageBitmap) old.close();
					texture.needsUpdate = true;
					downscaled++;
				}
			}
		});
		if (downscaled > 0) warnings.push({ code: 'texture_downscaled', message: `${downscaled} texture(s) larger than ${limits.maxTextureSide} px were scaled down` });
		if (compressed > 0) warnings.push({ code: 'compressed_texture', message: `${compressed} compressed texture(s) are larger than ${limits.maxTextureSide} px and cannot be scaled down` });
	}

	/** Parse a model file into a centred, unit-sphere object. @throws Model3dError */
	async function parseFile(bytes: Uint8Array, hint: { mime?: string | undefined; name?: string | undefined }): Promise<ParsedModel> {
		if (bytes.length > limits.maxBytes) throw new Model3dError('too_large', `the model file has ${bytes.length} bytes, more than the ${limits.maxBytes} allowed`);
		const format = detectModel3dFormat(bytes, hint);
		if (!format) throw new Model3dError('unsupported', 'not a GLB, glTF or OBJ model file');
		let root: Three.Object3D;
		let clips: Three.AnimationClip[] = [];
		if (format === 'obj') {
			const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
			try {
				root = new OBJLoader().parse(new TextDecoder().decode(bytes));
			} catch (error) {
				throw new Model3dError('parse', `the OBJ file cannot be read: ${error instanceof Error ? error.message : String(error)}`);
			}
			// OBJ without its MTL comes with Phong materials: standard ones light like everything else.
			root.traverse((object) => {
				const mesh = object as Three.Mesh;
				if (!mesh.isMesh) return;
				const replace = (material: Three.Material): Three.Material => {
					const color = (material as Three.MeshPhongMaterial).color;
					const next = new THREE.MeshStandardMaterial({ color: color ? color.clone() : new THREE.Color(0xcccccc), metalness: 0.1, roughness: 0.6, flatShading: (material as Three.MeshPhongMaterial).flatShading ?? false });
					material.dispose();
					return next;
				};
				mesh.material = Array.isArray(mesh.material) ? mesh.material.map(replace) : replace(mesh.material);
			});
		} else {
			const json = readGltfJson(bytes, format);
			checkGltfJson(json, { draco: Boolean(options.dracoPath), basis: Boolean(options.basisPath) });
			const loader = await loadGltf();
			const data = format === 'glb' ? bytes.slice().buffer : new TextDecoder().decode(bytes);
			try {
				const gltf = await loader.parseAsync(data, '');
				root = gltf.scene ?? gltf.scenes[0];
				clips = gltf.animations ?? [];
			} catch (error) {
				throw new Model3dError('parse', `the glTF file cannot be read: ${error instanceof Error ? error.message : String(error)}`);
			}
			if (!root) throw new Model3dError('parse', 'the glTF file has no scene');
		}
		try {
			const triangles = countTriangles(root);
			const warnings: Model3dWarning[] = [];
			if (triangles === 0) throw new Model3dError('parse', 'the model has no triangles to draw');
			if (triangles > limits.maxTriangles) throw new Model3dError('too_complex', `the model has ${triangles} triangles, more than the ${limits.maxTriangles} allowed`);
			if (!finitePositions(root)) throw new Model3dError('parse', 'the model has vertex positions that are not numbers (a face may refer to a vertex the file does not have)');
			if (triangles > limits.warnTriangles) warnings.push({ code: 'many_triangles', message: `the model has ${triangles} triangles; over ${limits.warnTriangles} drawing may be slow` });
			limitTextures(root, warnings);
			// Centre the model and fit it into a unit sphere, so camera distances mean the same for every model.
			const holder = new THREE.Group();
			holder.add(root);
			root.updateMatrixWorld(true);
			const sphere = new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere());
			const scale = sphere.radius > 0 && Number.isFinite(sphere.radius) ? 1 / sphere.radius : 1;
			holder.scale.setScalar(scale);
			holder.position.copy(sphere.center).multiplyScalar(-scale);
			const materials = new Set<Three.Material>();
			root.traverse((object) => {
				for (const material of meshMaterials(object)) materials.add(material);
			});
			return { root: holder, clips, triangles, warnings, format, materials: [...materials], tinted: [...materials] };
		} catch (error) {
			disposeObject(root);
			throw error;
		}
	}

	function primitiveModel(shape: Extract<Model3dNode['source'], { kind: 'primitive' }>['shape']): ParsedModel {
		const built = buildPrimitive(THREE, shape);
		const materials = new Set<Three.Material>();
		built.object.traverse((object) => {
			for (const material of meshMaterials(object)) materials.add(material);
		});
		return { root: built.object, clips: [], triangles: countTriangles(built.object), warnings: [], format: 'primitive', materials: [...materials], tinted: built.primary };
	}

	function newNodeModel(node: Model3dNode, key: string): NodeModel {
		const scene = new THREE.Scene();
		const pivot = new THREE.Group();
		const lights = new THREE.Group();
		const sun = new THREE.DirectionalLight(0xffffff, 2.4);
		sun.position.set(3, 4, 5);
		lights.add(new THREE.AmbientLight(0xffffff, 0.7), sun);
		scene.add(pivot, lights);
		return { id: node.id, key, node, state: 'loading', loading: Promise.resolve(), disposed: false, scene, pivot, lights, activeClip: null, rest: [], appliedMaterial: '', warned: new Set(), drawnWidth: 0, drawnHeight: 0 };
	}

	function install(model: NodeModel, parsed: ParsedModel): void {
		model.model = parsed;
		model.pivot.add(parsed.root);
		for (const warning of parsed.warnings) warn(model, warning);
		for (const material of parsed.materials) {
			const standard = material as Three.MeshStandardMaterial;
			originals.set(material, {
				...(standard.color ? { color: standard.color.clone() } : {}),
				...(typeof standard.metalness === 'number' ? { metalness: standard.metalness } : {}),
				...(typeof standard.roughness === 'number' ? { roughness: standard.roughness } : {}),
				wireframe: (material as Three.MeshBasicMaterial).wireframe ?? false
			});
		}
		if (parsed.clips.length > 0) {
			model.mixer = new THREE.AnimationMixer(parsed.root);
			parsed.root.traverse((object) => {
				const influences = (object as Three.Mesh).morphTargetInfluences;
				model.rest.push({ object, position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone(), morph: influences ? [...influences] : undefined });
			});
		}
		model.state = 'ready';
	}

	/**
	 * The node's 2D copy canvas at `width` x `height` (`'shared'` sizing), made on first use and resized only
	 * when the node's size changes; `undefined` when the browser gives no 2D context (the bridge then
	 * resizes the shared canvas for this draw, as `'fit'` does).
	 */
	function cropCanvas(model: NodeModel, width: number, height: number): NodeModel['crop'] {
		if (!model.crop) {
			const copy = new OffscreenCanvas(width, height);
			const context = copy.getContext('2d');
			if (!context) return undefined;
			model.crop = { canvas: copy, context };
		}
		const { canvas: copy, context } = model.crop;
		if (copy.width !== width || copy.height !== height) {
			copy.width = width;
			copy.height = height;
		}
		// Replace every pixel (the 3D frame's transparent background included), never blend over the last frame.
		context.globalCompositeOperation = 'copy';
		return model.crop;
	}

	function releaseModel(model: NodeModel): void {
		model.disposed = true;
		if (model.mixer && model.model) {
			model.mixer.stopAllAction();
			for (const clip of model.model.clips) model.mixer.uncacheClip(clip);
			model.mixer.uncacheRoot(model.model.root);
		}
		model.mixer = undefined;
		model.action = undefined;
		if (model.model) {
			model.pivot.remove(model.model.root);
			disposeObject(model.model.root, noteLut);
			model.model = undefined;
		}
		model.rest = [];
		model.drawnWidth = 0;
		model.drawnHeight = 0;
		if (model.crop) {
			// Give the 2D canvas's memory back now, not when the model is collected.
			model.crop.canvas.width = 0;
			model.crop.canvas.height = 0;
			model.crop = undefined;
		}
		models.delete(model.id);
		if (models.size === 0) {
			environment?.dispose();
			environment = undefined;
			dfgLut?.dispose();
			dfgLut = undefined;
		}
	}

	async function loadAsset(model: NodeModel, asset: AssetRef | undefined, context: Model3dPrepareContext): Promise<void> {
		try {
			if (!asset || asset.kind !== 'model3d') throw new Model3dError('missing_asset', `asset "${model.node.source.kind === 'asset' ? model.node.source.assetId : ''}" is not a model3d asset of the document`);
			if (asset.bytes !== undefined && asset.bytes > limits.maxBytes) throw new Model3dError('too_large', `the model file has ${asset.bytes} bytes, more than the ${limits.maxBytes} allowed`);
			let bytes: Uint8Array;
			try {
				bytes = await context.assets.loadBytes(asset);
			} catch (error) {
				throw new Model3dError('load', `the model file "${asset.id}" cannot be read: ${error instanceof Error ? error.message : String(error)}`);
			}
			const parsed = await parseFile(bytes, { mime: asset.mime, name: asset.src });
			if (model.disposed || destroyed) {
				disposeObject(parsed.root);
				return;
			}
			install(model, parsed);
		} catch (error) {
			if (model.disposed) return;
			model.state = 'error';
			model.error = error instanceof Model3dError ? error : new Model3dError('parse', error instanceof Error ? error.message : String(error));
		}
	}

	/** Make the node's material override current (restoring originals for removed fields). */
	function applyMaterial(model: NodeModel, parsed: ParsedModel): void {
		const override = model.node.material;
		const key = override ? JSON.stringify(override) : '';
		if (key === model.appliedMaterial) return;
		model.appliedMaterial = key;
		const tinted = new Set(parsed.tinted);
		for (const material of parsed.materials) {
			const original = originals.get(material);
			if (!original) continue;
			const standard = material as Three.MeshStandardMaterial;
			if (tinted.has(material)) {
				if (standard.color && original.color) {
					if (override?.color) standard.color.set(override.color.slice(0, 7));
					else standard.color.copy(original.color);
				}
				if (original.metalness !== undefined) standard.metalness = override?.metalness ?? original.metalness;
				if (original.roughness !== undefined) standard.roughness = override?.roughness ?? original.roughness;
			}
			if ('wireframe' in material) (material as Three.MeshBasicMaterial).wireframe = override?.wireframe ?? original.wireframe;
		}
	}

	/** Play the node's clip (`clipName`, else the first) from the rest pose, posed at `localMs`. */
	function applyAnimation(model: NodeModel, parsed: ParsedModel, localMs: number): void {
		const mixer = model.mixer;
		if (!mixer) return;
		const wanted = model.node.clipName ?? parsed.clips[0]?.name ?? null;
		const clip = wanted === null ? undefined : parsed.clips.find((item) => item.name === wanted);
		const target = clip ? wanted : null;
		if (model.node.clipName !== undefined && !clip) warn(model, { code: 'clip_missing', message: `the model has no clip "${model.node.clipName}"; it is drawn in its rest pose` });
		if (target !== model.activeClip) {
			mixer.stopAllAction();
			for (const pose of model.rest) {
				pose.object.position.copy(pose.position);
				pose.object.quaternion.copy(pose.quaternion);
				pose.object.scale.copy(pose.scale);
				const influences = (pose.object as Three.Mesh).morphTargetInfluences;
				if (influences && pose.morph) for (let i = 0; i < pose.morph.length; i++) influences[i] = pose.morph[i] as number;
			}
			model.action = clip ? mixer.clipAction(clip) : undefined;
			model.action?.play();
			model.activeClip = target;
		}
		if (model.action) mixer.setTime(model3dClipSeconds(localMs));
	}

	function ensureEnvironment(RoomEnvironment: new () => Three.Scene & { dispose(): void }): Three.Texture {
		if (!environment) {
			const generator = new THREE.PMREMGenerator(renderer);
			const room = new RoomEnvironment();
			environment = generator.fromScene(room, 0.04);
			room.dispose();
			generator.dispose();
		}
		return environment.texture;
	}

	let roomEnvironment: (new () => Three.Scene & { dispose(): void }) | undefined;
	let roomLoad: Promise<void> | undefined;
	function loadRoomEnvironment(): Promise<void> {
		if (!roomLoad) {
			const pending = import('three/addons/environments/RoomEnvironment.js').then((module) => {
				roomEnvironment = module.RoomEnvironment;
			});
			roomLoad = pending;
			pending.catch(() => {
				if (roomLoad === pending) roomLoad = undefined;
			});
		}
		return roomLoad;
	}

	const bridge: Model3dBridgeApi = {
		canvas,
		renderer,
		canvasSizing,
		limits,
		async prepare(node: Model3dNode, asset: AssetRef | undefined, context: Model3dPrepareContext): Promise<void> {
			if (destroyed) return;
			const key = sourceKey(node, asset);
			let model = models.get(node.id);
			if (model && model.key !== key) {
				releaseModel(model);
				model = undefined;
			}
			if (!model) {
				model = newNodeModel(node, key);
				models.set(node.id, model);
				if (node.source.kind === 'primitive') install(model, primitiveModel(node.source.shape));
				else model.loading = loadAsset(model, asset, context);
			}
			if (model.node !== node) {
				model.node = node;
			}
			const pending: Promise<unknown>[] = [model.loading];
			if (node.environment === 'room' && !roomEnvironment) pending.push(loadRoomEnvironment().catch(() => undefined));
			await Promise.all(pending);
		},
		draw(nodeId: string, localMs: number, size: Model3dDrawSize): ImageBitmap | undefined {
			assertAlive();
			const model = models.get(nodeId);
			if (!model || model.state !== 'ready' || !model.model || lost || renderer.getContext().isContextLost()) return undefined;
			const node = model.node;
			const parsed = model.model;
			applyMaterial(model, parsed);
			applyAnimation(model, parsed, localMs);
			model3dRotation(node, localMs, rotation);
			model.pivot.rotation.set(rotation.x * DEG, rotation.y * DEG, rotation.z * DEG, 'XYZ');
			const room = node.environment === 'room' && roomEnvironment !== undefined;
			model.scene.environment = room ? ensureEnvironment(roomEnvironment as NonNullable<typeof roomEnvironment>) : null;
			model.lights.visible = !room;
			const aspect = node.width > 0 && node.height > 0 ? node.width / node.height : 1;
			const near = Math.max(0.01, node.camera.distance / 1000);
			const far = node.camera.distance + 100;
			if (camera.fov !== node.camera.fov || camera.aspect !== aspect || camera.near !== near || camera.far !== far) {
				camera.fov = node.camera.fov;
				camera.aspect = aspect;
				camera.near = near;
				camera.far = far;
				camera.updateProjectionMatrix();
			}
			camera.position.z = node.camera.distance;
			const width = Math.max(1, Math.round(size.width));
			const height = Math.max(1, Math.round(size.height));
			const crop = canvasSizing === 'shared' ? cropCanvas(model, width, height) : undefined;
			if (!crop) {
				if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false);
				renderer.setViewport(0, 0, width, height);
				renderer.clear();
				renderer.render(model.scene, camera);
				return canvas.transferToImageBitmap();
			}
			// Shared: the canvas holds the largest last draw of the held nodes, so nodes of different sizes
			// draw without resizing it (a resize waits for the GPU); the frame is drawn in the top-left
			// corner (WebGL's origin is bottom-left) and copied out at the node's own size.
			model.drawnWidth = width;
			model.drawnHeight = height;
			let canvasWidth = 1;
			let canvasHeight = 1;
			for (const held of models.values()) {
				canvasWidth = Math.max(canvasWidth, held.drawnWidth);
				canvasHeight = Math.max(canvasHeight, held.drawnHeight);
			}
			if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) renderer.setSize(canvasWidth, canvasHeight, false);
			const y = canvasHeight - height;
			renderer.setViewport(0, y, width, height);
			renderer.setScissor(0, y, width, height);
			renderer.setScissorTest(true);
			try {
				renderer.clear();
				renderer.render(model.scene, camera);
			} finally {
				renderer.setScissorTest(false);
			}
			crop.context.drawImage(canvas, 0, 0, width, height, 0, 0, width, height);
			return crop.canvas.transferToImageBitmap();
		},
		dispose(nodeId: string): void {
			const model = models.get(nodeId);
			if (model) releaseModel(model);
		},
		destroy(): void {
			if (destroyed) return;
			for (const model of [...models.values()]) releaseModel(model);
			environment?.dispose();
			environment = undefined;
			destroyed = true;
			canvas.removeEventListener('webglcontextlost', onLost);
			canvas.removeEventListener('webglcontextrestored', onRestored);
			draco?.dispose();
			ktx2?.dispose();
			renderer.dispose();
			// Give the context back now instead of when the canvas is collected (browsers cap live WebGL contexts).
			renderer.forceContextLoss();
		},
		async probe(bytes: Uint8Array, hint: { mime?: string; name?: string } = {}): Promise<Model3dProbe> {
			assertAlive();
			const parsed = await parseFile(bytes, hint);
			const result: Model3dProbe = { format: parsed.format as Model3dFormat, triangles: parsed.triangles, clips: parsed.clips.map((clip) => clip.name), warnings: parsed.warnings };
			disposeObject(parsed.root);
			return result;
		},
		info(nodeId: string): Model3dInfo | undefined {
			const model = models.get(nodeId);
			if (!model) return undefined;
			const warnings: Model3dWarning[] = model.model?.warnings ?? [];
			return {
				state: model.state,
				clips: model.model?.clips.map((clip) => clip.name) ?? [],
				triangles: model.model?.triangles ?? 0,
				warnings,
				...(model.error ? { error: model.error } : {})
			};
		},
		errors() {
			const out: { nodeId: string; error: Model3dError }[] = [];
			for (const model of models.values()) if (model.error) out.push({ nodeId: model.id, error: model.error });
			return out;
		},
		stats(): Model3dBridgeStats {
			return { nodes: models.size, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, environment: environment !== undefined, contextLost: lost };
		}
	};
	return bridge;
}

function stripUndefined<T extends object>(value: T): Partial<T> {
	const out: Partial<T> = {};
	for (const [key, item] of Object.entries(value)) if (item !== undefined) (out as Record<string, unknown>)[key] = item;
	return out;
}
