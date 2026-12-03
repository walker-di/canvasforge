/**
 * Documents of the stress and KPI benches (CF-505). DOM- and Node-free (types from core only), so the
 * browser benches, the Node benches and the unit tests build the same documents. Every picture, clip
 * and font is synthetic or OFL (Inter); the hosts supply the bytes under the asset ids below.
 */
import type { Animatable, CFDocument, GroupNode, Layer, Model3dNode, Node, NodeTransform, Scene } from '@canvasforge/core';

/** Asset ids the bench documents reference. */
export const BENCH_FONT_ASSET = 'bench-inter-400';
export const BENCH_IMAGE_ASSET = 'bench-picture';
export const BENCH_VIDEO_ASSETS = ['bench-video-a', 'bench-video-b'] as const;
/** The bench font family (Inter 400 from `@fontsource/inter`, OFL). */
export const BENCH_FONT_FAMILY = 'Inter';

/** Spike S6 (plan section 1, RNF-01): 500 mixed nodes and two 1080p videos on a 1080p stage. */
export const S6 = { width: 1920, height: 1080, fps: 30, nodes: 500, videos: 2, durationMs: 10_000 } as const;

const at = (x: Animatable<number>, y: Animatable<number>, rotation: Animatable<number> = 0): NodeTransform => ({
	x,
	y,
	scaleX: 1,
	scaleY: 1,
	rotation,
	skewX: 0,
	skewY: 0,
	anchorX: 0.5,
	anchorY: 0.5
});

const PALETTE = ['#ef476f', '#ffd166', '#06d6a0', '#118ab2', '#8338ec', '#fb5607', '#3a86ff', '#ff006e'] as const;
const WORDS = ['Forge', 'canvas', 'frame', 'scene', 'layer', 'motion', 'pixel', 'vector', 'timeline', 'render'] as const;
/** The node kinds the S6 scene mixes, in this repeating order (so 500 nodes give about 71 of each). */
export const S6_NODE_KINDS = ['rect', 'ellipse', 'star', 'path', 'text', 'image', 'polygon'] as const;

/**
 * Node `index` of the S6 mix: a 48 to 96 px element on a grid over the stage, each moving and turning over
 * the scene (two keyframes per property), so every frame of playback really changes every node.
 */
export function s6Node(index: number, stage: { width: number; height: number; durationMs: number }): Node {
	const kind = S6_NODE_KINDS[index % S6_NODE_KINDS.length]!;
	const columns = 25;
	const cellW = stage.width / columns;
	const rows = Math.ceil(S6.nodes / columns);
	const cellH = stage.height / rows;
	const x0 = (index % columns) * cellW + cellW / 2;
	const y0 = Math.floor(index / columns) * cellH + cellH / 2;
	const size = 48 + (index % 5) * 12;
	const fill = PALETTE[index % PALETTE.length]!;
	const x: Animatable<number> = { keyframes: [{ atMs: 0, value: x0, easing: 'ease_in_out' }, { atMs: stage.durationMs, value: x0 + cellW / 2 }] };
	const rotation: Animatable<number> = { keyframes: [{ atMs: 0, value: 0 }, { atMs: stage.durationMs, value: 90 + (index % 4) * 45 }] };
	const base = { id: `n${index}`, visible: true, locked: false, opacity: 0.9, transform: at(x, y0, rotation) };
	switch (kind) {
		case 'rect':
			return { ...base, type: 'shape', shape: 'rect', width: size, height: size * 0.6, cornerRadius: 6, fill };
		case 'ellipse':
			return { ...base, type: 'shape', shape: 'ellipse', width: size, height: size, fill, stroke: { color: '#ffffff', width: 2 } };
		case 'star':
			return { ...base, type: 'shape', shape: 'star', width: size, height: size, points: 5, innerRatio: 0.5, fill };
		case 'polygon':
			return { ...base, type: 'shape', shape: 'polygon', width: size, height: size, points: 6, fill };
		case 'path':
			return {
				...base,
				type: 'path',
				d: `M 0 ${size / 2} C ${size / 4} 0 ${(3 * size) / 4} ${size} ${size} ${size / 2}`,
				stroke: { color: fill, width: 4, cap: 'round', join: 'round' }
			};
		case 'image':
			return { ...base, type: 'image', assetId: BENCH_IMAGE_ASSET, width: size, height: size * 0.625, fit: 'cover' };
		case 'text':
			return {
				...base,
				type: 'text',
				width: 140,
				autoHeight: true,
				text: WORDS[index % WORDS.length]!,
				runs: [],
				paragraph: { align: 'center', lineHeight: 1.2 },
				base: { fontFamily: BENCH_FONT_FAMILY, fontSize: 22, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
			};
	}
}

/** Options of {@link s6Document}. */
export interface S6Options {
	/** Mixed nodes (default {@link S6.nodes}). */
	nodes?: number;
	/** 1080p video nodes, 0 to 2 (default {@link S6.videos}); each plays its own asset, looped, muted. */
	videos?: 0 | 1 | 2;
	/** Declared length of the clips (ms) behind {@link BENCH_VIDEO_ASSETS}. Default 1000. */
	videoDurationMs?: number;
	/** Font file format behind {@link BENCH_FONT_ASSET}: `woff2` (browser, default) or `woff` (the server outlines WOFF, not WOFF2). */
	fontFormat?: FontFormat;
}

/** Font file format of the bench documents' Inter asset. */
export type FontFormat = 'woff' | 'woff2';

const fontAsset = (format: FontFormat): CFDocument['assets'][string] => ({ id: BENCH_FONT_ASSET, kind: 'font', src: `asset:inter-400.${format}`, mime: `font/${format}` });

/**
 * The S6 document: one 1920 x 1080 scene of {@link S6.durationMs} with `nodes` mixed nodes (shapes, paths,
 * Inter text, images) over up to two 1920 x 1080 looping videos, each shown at half the stage.
 */
export function s6Document(options: S6Options = {}): CFDocument {
	const nodes = options.nodes ?? S6.nodes;
	const videos = options.videos ?? S6.videos;
	const videoDurationMs = options.videoDurationMs ?? 1000;
	const stage = { width: S6.width, height: S6.height, durationMs: S6.durationMs };
	const videoNodes: Node[] = BENCH_VIDEO_ASSETS.slice(0, videos).map((assetId, i) => ({
		id: `video-${i}`,
		type: 'video',
		visible: true,
		locked: false,
		opacity: 1,
		transform: { ...at(S6.width / 4 + (i * S6.width) / 2, S6.height / 2), anchorX: 0.5, anchorY: 0.5 },
		assetId,
		width: S6.width / 2,
		height: S6.height / 2,
		trimInMs: 0,
		playbackRate: 1,
		loop: true,
		volume: 1,
		muted: true
	}));
	const assets: CFDocument['assets'] = {
		[BENCH_FONT_ASSET]: fontAsset(options.fontFormat ?? 'woff2'),
		[BENCH_IMAGE_ASSET]: { id: BENCH_IMAGE_ASSET, kind: 'image', src: 'asset:picture.png', mime: 'image/png', width: 480, height: 300 }
	};
	for (const assetId of BENCH_VIDEO_ASSETS.slice(0, videos)) {
		assets[assetId] = { id: assetId, kind: 'video', src: `asset:${assetId}.webm`, mime: 'video/webm', width: S6.width, height: S6.height, durationMs: videoDurationMs, hasAudio: false };
	}
	const layers: Layer[] = [];
	if (videoNodes.length > 0) layers.push({ id: 'videos', name: 'Videos', visible: true, locked: false, opacity: 1, children: videoNodes });
	layers.push({ id: 'mix', name: 'Mixed nodes', visible: true, locked: false, opacity: 1, children: Array.from({ length: nodes }, (_, i) => s6Node(i, stage)) });
	return {
		schemaVersion: '1.0',
		id: 'bench-s6',
		title: 'S6 performance floor',
		width: S6.width,
		height: S6.height,
		fps: S6.fps,
		background: '#101820',
		fonts: [{ family: BENCH_FONT_FAMILY, weight: 400, style: 'normal', assetId: BENCH_FONT_ASSET }],
		assets,
		variables: {},
		scenes: [{ id: 's6', name: 'S6', durationMs: S6.durationMs, layers }],
		audioTracks: []
	};
}

/**
 * The mount / destroy stress document (plan section 2.14): one 1280 x 720 scene with Inter text, a
 * picture, a looping video, a 3D cube primitive and a shape, so every cycle builds text textures, an
 * image texture, a video pipeline with its decoder and the shared 3D bridge.
 */
export function stressDocument(videoDurationMs = 1000): CFDocument {
	const videoAsset = BENCH_VIDEO_ASSETS[0];
	const cube: Model3dNode = {
		id: 'cube',
		type: 'model3d',
		visible: true,
		locked: false,
		opacity: 1,
		transform: at(1000, 360),
		width: 320,
		height: 320,
		source: { kind: 'primitive', shape: 'cube' },
		rotX: 20,
		rotY: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 2000, value: 180 }] },
		rotZ: 0,
		camera: { fov: 35, distance: 4 },
		environment: 'none'
	};
	const children: Node[] = [
		{ id: 'card', type: 'shape', shape: 'rect', visible: true, locked: false, opacity: 1, transform: at(640, 360), width: 1200, height: 640, cornerRadius: 24, fill: '#1d3557' },
		{
			id: 'clip',
			type: 'video',
			visible: true,
			locked: false,
			opacity: 1,
			transform: at(320, 420),
			assetId: videoAsset,
			width: 480,
			height: 270,
			trimInMs: 0,
			playbackRate: 1,
			loop: true,
			volume: 1,
			muted: true
		},
		{ id: 'picture', type: 'image', visible: true, locked: false, opacity: 1, transform: at(640, 560), assetId: BENCH_IMAGE_ASSET, width: 240, height: 150, fit: 'cover' },
		{
			id: 'title',
			type: 'text',
			visible: true,
			locked: false,
			opacity: 1,
			transform: at(640, 120),
			width: 1000,
			autoHeight: true,
			text: 'Mount and destroy, one hundred times',
			runs: [{ start: 0, end: 5, style: { fontWeight: 400, fill: '#ffd166' } }],
			paragraph: { align: 'center', lineHeight: 1.2 },
			base: { fontFamily: BENCH_FONT_FAMILY, fontSize: 56, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
		},
		cube
	];
	return {
		schemaVersion: '1.0',
		id: 'bench-stress',
		title: 'Stress',
		width: 1280,
		height: 720,
		fps: 30,
		background: '#000000',
		fonts: [{ family: BENCH_FONT_FAMILY, weight: 400, style: 'normal', assetId: BENCH_FONT_ASSET }],
		assets: {
			[BENCH_FONT_ASSET]: fontAsset('woff2'),
			[BENCH_IMAGE_ASSET]: { id: BENCH_IMAGE_ASSET, kind: 'image', src: 'asset:picture.png', mime: 'image/png', width: 480, height: 300 },
			[videoAsset]: { id: videoAsset, kind: 'video', src: `asset:${videoAsset}.webm`, mime: 'video/webm', width: 640, height: 360, durationMs: videoDurationMs, hasAudio: false }
		},
		variables: {},
		scenes: [{ id: 'stress', name: 'Stress', durationMs: 2000, layers: [{ id: 'content', name: 'Content', visible: true, locked: false, opacity: 1, children }] }],
		audioTracks: []
	};
}

/** Asset ids of the 3D frame-budget document's models: the synthetic animated GLB and an OBJ pyramid. */
export const BENCH_GLB_ASSET = 'bench-gem-glb';
export const BENCH_OBJ_ASSET = 'bench-pyramid-obj';

/** CF-308's 1080p 3D frame budget: a 1920 x 1080 stage with six 3D nodes and 2D content. */
export const FRAME_3D = { width: 1920, height: 1080, fps: 30, durationMs: 10_000, models: 6, shapes: 24 } as const;

/**
 * The 3D frame-budget document (CF-308): one 1920 x 1080 scene with six model3d nodes of 300 to 420 px
 * (the synthetic animated GLB playing its first clip, an OBJ pyramid with a material override, and the
 * four primitives cube, torus, crystal and phone mockup spinning), four of them lit by the room
 * environment as the Studio inserts them and two by plain lights, over a full-stage background, a
 * picture, an Inter title and {@link FRAME_3D.shapes} moving shapes. Every 3D node and every shape
 * changes every frame, so the renderer redraws every 3D node on each playback frame.
 */
export function frame3dDocument(): CFDocument {
	const { width, height, durationMs } = FRAME_3D;
	const spin = (degPerSec: number, axis: 'x' | 'y' | 'z' = 'y'): Model3dNode['autoSpin'] => ({ axis, degPerSec });
	const model = (id: string, x: number, y: number, side: number, source: Model3dNode['source'], extra: Partial<Model3dNode> = {}): Model3dNode => ({
		id,
		type: 'model3d',
		visible: true,
		locked: false,
		opacity: 1,
		transform: at(x, y),
		width: side,
		height: side,
		source,
		rotX: 15,
		rotY: { keyframes: [{ atMs: 0, value: 0 }, { atMs: durationMs, value: 360 }] },
		rotZ: 0,
		camera: { fov: 35, distance: 4 },
		environment: 'room',
		...extra
	});
	const models: Model3dNode[] = [
		model('gem', 330, 300, 420, { kind: 'asset', assetId: BENCH_GLB_ASSET }),
		model('pyramid', 960, 300, 360, { kind: 'asset', assetId: BENCH_OBJ_ASSET }, { material: { color: '#ff5a36', roughness: 0.4 }, autoSpin: spin(45) }),
		model('cube', 1590, 300, 380, { kind: 'primitive', shape: 'cube' }, { autoSpin: spin(90), environment: 'none' }),
		model('torus', 330, 790, 380, { kind: 'primitive', shape: 'torus' }, { autoSpin: spin(120, 'x') }),
		model('crystal', 960, 790, 300, { kind: 'primitive', shape: 'crystal' }, { autoSpin: spin(60), environment: 'none' }),
		model('mockup', 1590, 790, 400, { kind: 'primitive', shape: 'mockup' }, { autoSpin: spin(30) })
	];
	const shapes: Node[] = Array.from({ length: FRAME_3D.shapes }, (_, i): Node => {
		const x0 = 80 + (i % 12) * 160;
		const y0 = i < 12 ? 560 : 1020;
		const size = 40 + (i % 4) * 10;
		return {
			id: `shape-${i}`,
			type: 'shape',
			shape: i % 2 === 0 ? 'rect' : 'ellipse',
			visible: true,
			locked: false,
			opacity: 0.85,
			transform: at({ keyframes: [{ atMs: 0, value: x0 }, { atMs: durationMs, value: x0 + 80 }] }, y0, { keyframes: [{ atMs: 0, value: 0 }, { atMs: durationMs, value: 180 }] }),
			width: size,
			height: size,
			...(i % 2 === 0 ? { cornerRadius: 6 } : {}),
			fill: PALETTE[i % PALETTE.length]!
		};
	});
	const children: Node[] = [
		{
			id: 'backdrop',
			type: 'shape',
			shape: 'rect',
			visible: true,
			locked: false,
			opacity: 1,
			transform: at(width / 2, height / 2),
			width,
			height,
			fill: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#14213d' }, { offset: 1, color: '#3a0ca3' }] }
		},
		{ id: 'picture', type: 'image', visible: true, locked: false, opacity: 1, transform: at(width / 2, 560), assetId: BENCH_IMAGE_ASSET, width: 240, height: 150, fit: 'cover' },
		{
			id: 'title',
			type: 'text',
			visible: true,
			locked: false,
			opacity: 1,
			transform: at(width / 2, 60),
			width: 1200,
			autoHeight: true,
			text: 'Six 3D nodes at 1080p',
			runs: [],
			paragraph: { align: 'center', lineHeight: 1.2 },
			base: { fontFamily: BENCH_FONT_FAMILY, fontSize: 56, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
		},
		...shapes,
		...models
	];
	return {
		schemaVersion: '1.0',
		id: 'bench-frame-3d',
		title: '3D frame budget',
		width,
		height,
		fps: FRAME_3D.fps,
		background: '#000000',
		fonts: [{ family: BENCH_FONT_FAMILY, weight: 400, style: 'normal', assetId: BENCH_FONT_ASSET }],
		assets: {
			[BENCH_FONT_ASSET]: fontAsset('woff2'),
			[BENCH_IMAGE_ASSET]: { id: BENCH_IMAGE_ASSET, kind: 'image', src: 'asset:picture.png', mime: 'image/png', width: 480, height: 300 },
			[BENCH_GLB_ASSET]: { id: BENCH_GLB_ASSET, kind: 'model3d', src: 'asset:gem.glb', mime: 'model/gltf-binary' },
			[BENCH_OBJ_ASSET]: { id: BENCH_OBJ_ASSET, kind: 'model3d', src: 'asset:pyramid.obj', mime: 'model/obj' }
		},
		variables: {},
		scenes: [{ id: 'frame-3d', name: '3D frame budget', durationMs, layers: [{ id: 'content', name: 'Content', visible: true, locked: false, opacity: 1, children }] }],
		audioTracks: []
	};
}

/** Asset ids the scenes' JSON mentions, plus every font asset of the document. */
function mentionedAssets(doc: CFDocument, scenes: readonly Scene[]): Set<string> {
	const text = JSON.stringify(scenes);
	const used = new Set<string>();
	for (const id of Object.keys(doc.assets)) if (text.includes(JSON.stringify(id))) used.add(id);
	for (const font of doc.fonts) used.add(font.assetId);
	return used;
}

/**
 * `doc` drawn at `width` x `height` (1920 x 1080 by default): every layer's children wrapped in one group
 * scaled by `width / doc.width` (the aspect must match), scene size overrides scaled the same way.
 * Cameras are normalised rectangles, so they stay as they are.
 */
export function scaledDocument(doc: CFDocument, width = 1920, height = 1080): CFDocument {
	const scale = width / doc.width;
	if (Math.abs(height / doc.height - scale) > 1e-9) throw new Error(`scaledDocument: ${doc.width} x ${doc.height} cannot scale to ${width} x ${height}`);
	const wrap = (layer: Layer): Layer => {
		const group: GroupNode = {
			id: `${layer.id}-scaled`,
			type: 'group',
			visible: true,
			locked: false,
			opacity: 1,
			transform: { x: 0, y: 0, scaleX: scale, scaleY: scale, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			children: layer.children
		};
		return { ...layer, children: layer.children.length > 0 ? [group] : [] };
	};
	return {
		...doc,
		width,
		height,
		scenes: doc.scenes.map((scene) => ({
			...scene,
			...(scene.width !== undefined ? { width: Math.round(scene.width * scale) } : {}),
			...(scene.height !== undefined ? { height: Math.round(scene.height * scale) } : {}),
			layers: scene.layers.map(wrap)
		}))
	};
}

/**
 * The first `durationMs` of `doc`: whole scenes while they fit, the last one shortened (never below its
 * incoming transition plus one frame), document audio clips cut at the end.
 */
export function firstMs(doc: CFDocument, durationMs: number): CFDocument {
	const scenes: Scene[] = [];
	let total = 0;
	for (const scene of doc.scenes) {
		if (total >= durationMs) break;
		const left = durationMs - total;
		const transition = scene.transitionIn && 'durationMs' in scene.transitionIn ? scene.transitionIn.durationMs : 0;
		const shortest = transition + Math.ceil(1000 / doc.fps);
		const length = Math.max(shortest, Math.min(scene.durationMs, left));
		scenes.push({ ...scene, durationMs: length });
		total += length;
	}
	const end = total;
	return {
		...doc,
		scenes,
		audioTracks: doc.audioTracks.map((track) => ({
			...track,
			clips: track.clips.filter((clip) => clip.startMs < end).map((clip) => ({ ...clip, durationMs: Math.min(clip.durationMs, end - clip.startMs) }))
		}))
	};
}

/**
 * Only the scenes with the given ids, and only the assets they use (the bundle packer refuses files the
 * document does not list, and the server transcodes every video the project can load).
 */
export function onlyScenes(doc: CFDocument, ids: readonly string[]): CFDocument {
	const scenes = doc.scenes.filter((scene) => ids.includes(scene.id));
	if (scenes.length !== ids.length) throw new Error(`onlyScenes: missing scene among ${ids.join(', ')}`);
	const first = scenes[0]!;
	const kept = [{ ...first, transitionIn: undefined }, ...scenes.slice(1)].map((scene) => {
		const { transitionIn, ...rest } = scene;
		return transitionIn ? { ...rest, transitionIn } : rest;
	});
	const used = mentionedAssets(doc, kept);
	// Only media the server would transcode or load (video, audio, 3D models) are pruned; pictures, SVG and
	// fonts stay, since template variables may name them.
	const media = new Set(['video', 'audio', 'model3d']);
	return {
		...doc,
		scenes: kept,
		assets: Object.fromEntries(Object.entries(doc.assets).filter(([id, asset]) => !media.has(asset.kind) || used.has(id))),
		audioTracks: []
	};
}
