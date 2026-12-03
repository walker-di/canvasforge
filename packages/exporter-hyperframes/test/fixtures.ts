/**
 * Synthetic fixture documents of the HyperFrames exporter tests and of `bun run lint:hyperframes`
 * (DOM-free: the callers supply the asset bytes). Everything here is generated; no real media.
 */
import type { AssetRef, AudioNode, CFDocument, Node, NodeTransform, Scene, ShapeNode, TextNode, VideoNode } from '@canvasforge/core';

export const at = (x: number, y: number, extra: Partial<NodeTransform> = {}): NodeTransform => ({
	x,
	y,
	scaleX: 1,
	scaleY: 1,
	rotation: 0,
	skewX: 0,
	skewY: 0,
	anchorX: 0,
	anchorY: 0,
	...extra
});

export function rect(id: string, x: number, y: number, w: number, h: number, fill: ShapeNode['fill'], extra: Partial<ShapeNode> = {}): ShapeNode {
	return { id, type: 'shape', shape: 'rect', visible: true, locked: false, transform: at(x, y), opacity: 1, width: w, height: h, fill, ...extra };
}

export function text(id: string, value: string, x: number, y: number, size: number, fill = '#ffffff'): TextNode {
	return {
		id,
		type: 'text',
		visible: true,
		locked: false,
		transform: at(x, y),
		opacity: 1,
		width: 520,
		autoHeight: true,
		text: value,
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: size, fontWeight: 700, italic: false, fill, letterSpacing: 0 }
	};
}

export function scene(id: string, durationMs: number, background: string, children: Node[], extra: Partial<Scene> = {}): Scene {
	return { id, name: id, background, durationMs, layers: [{ id: `${id}-layer`, name: 'Layer', visible: true, locked: false, opacity: 1, children }], ...extra };
}

/** Asset id of the Inter Bold face every fixture's text uses. */
export const FONT_ASSET = 'inter-700';

function base(id: string, title: string, scenes: Scene[], extra: Partial<CFDocument> = {}): CFDocument {
	return {
		schemaVersion: '1.0',
		id,
		title,
		width: 640,
		height: 360,
		fps: 30,
		background: '#101820',
		fonts: [{ family: 'Inter', weight: 700, style: 'normal', assetId: FONT_ASSET }],
		assets: { [FONT_ASSET]: { id: FONT_ASSET, kind: 'font', src: 'asset:inter-700.woff2', mime: 'font/woff2' } },
		variables: {},
		scenes,
		audioTracks: [],
		...extra
	};
}

/**
 * 2D fixture, 4 s at 30 fps: two scenes of shapes (a gradient, a keyframed
 * move, a blurred ellipse), Inter text and a procedural bar chart, joined by
 * a 500 ms crossfade over the tail of the first scene (frames 27 to 41, so
 * frame 37 is inside it).
 */
export function fixture2d(): CFDocument {
	const first = scene('s1', 1400, '#1e3a8a', [
		rect('bg-bar', 0, 300, 640, 60, { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#f97316' }, { offset: 1, color: '#facc15' }] }),
		rect('mover', 40, 60, 120, 120, '#22c55e', {
			transform: { ...at(40, 60), x: { keyframes: [{ atMs: 0, value: 40 }, { atMs: 1400, value: 460, easing: 'ease_in_out' }] } },
			cornerRadius: 16
		}),
		{ ...rect('ellipse', 380, 160, 160, 100, '#ec4899'), shape: 'ellipse', filters: [{ type: 'blur', strength: 4 }] },
		text('title', 'Hello HyperFrames', 40, 210, 40)
	]);
	const second = scene(
		's2',
		2600,
		'#0f766e',
		[
			{
				id: 'chart',
				type: 'procedural',
				visible: true,
				locked: false,
				transform: at(40, 40),
				opacity: 1,
				width: 560,
				height: 220,
				preset: 'bar-chart',
				seed: 7,
				params: { values: '3, 5, 4, 7', labels: 'A, B, C, D', growMs: 800, staggerMs: 100, font: 'Inter', labelColor: '#ffffff', labelSize: 18 }
			},
			text('caption', 'Frame-exact', 40, 290, 32, '#fef08a')
		],
		{ transitionIn: { kind: 'crossfade', durationMs: 500 } }
	);
	return base('fixture-2d', 'Fixture 2D', [first, second]);
}

/** Asset ids of {@link fixtureMedia}. */
export const MEDIA_VIDEO_ASSET = 'clip-video';
export const MEDIA_MUSIC_ASSET = 'music';
export const MEDIA_VOICE_ASSET = 'voice';

/**
 * Audio + video fixture, 5 s at 30 fps (scene 1 of 3 s, scene 2 of 2 s with a
 * 400 ms slide): an unmuted looping video node whose asset declares an
 * audio track (two loop passes in its 2.4 s window), a muted copy (no
 * sound), an audio node with a 300 ms fade-in and 500 ms fade-out, an audio
 * node with keyframed volume, and a document track clip with fades. Asset
 * metadata (durations, `hasAudio`) is what the audio schedule reads; the
 * callers supply bytes of matching synthetic media.
 */
export function fixtureMedia(video: { durationMs: number; width: number; height: number; hasAudio?: boolean } = { durationMs: 1500, width: 160, height: 90, hasAudio: true }): CFDocument {
	const videoNode = (id: string, muted: boolean, x: number): VideoNode => ({
		id,
		type: 'video',
		visible: true,
		locked: false,
		transform: at(x, 40),
		opacity: 1,
		width: 240,
		height: 135,
		assetId: MEDIA_VIDEO_ASSET,
		trimInMs: 0,
		playbackRate: 1,
		loop: true,
		volume: 0.8,
		muted,
		clip: { startMs: 200, durationMs: 2400 }
	});
	const audioNode = (id: string, assetId: string, extra: Partial<AudioNode>): AudioNode => ({
		id,
		type: 'audio',
		visible: true,
		locked: false,
		transform: at(0, 0),
		opacity: 1,
		assetId,
		trimInMs: 0,
		volume: 1,
		...extra
	});
	const assets: Record<string, AssetRef> = {
		[MEDIA_VIDEO_ASSET]: {
			id: MEDIA_VIDEO_ASSET,
			kind: 'video',
			src: 'asset:clip.webm',
			mime: 'video/webm',
			width: video.width,
			height: video.height,
			durationMs: video.durationMs,
			hasAudio: video.hasAudio ?? true
		},
		[MEDIA_MUSIC_ASSET]: { id: MEDIA_MUSIC_ASSET, kind: 'audio', src: 'asset:music.webm', mime: 'audio/webm', durationMs: 6000 },
		[MEDIA_VOICE_ASSET]: { id: MEDIA_VOICE_ASSET, kind: 'audio', src: 'asset:voice.webm', mime: 'audio/webm', durationMs: 6000 }
	};
	const first = scene('m1', 3000, '#111827', [
		videoNode('video-sound', false, 40),
		videoNode('video-muted', true, 340),
		audioNode('voice-fades', MEDIA_VOICE_ASSET, { trimInMs: 500, trimOutMs: 2500, fadeInMs: 300, fadeOutMs: 500, clip: { startMs: 500, durationMs: 2000 } }),
		text('label', 'Media', 40, 250, 36)
	]);
	const second = scene(
		'm2',
		2000,
		'#312e81',
		[
			audioNode('voice-keyed', MEDIA_VOICE_ASSET, {
				volume: { keyframes: [{ atMs: 0, value: 0.2 }, { atMs: 1000, value: 1.5, easing: 'ease_in' }, { atMs: 2000, value: 0.5 }] }
			}),
			rect('panel', 60, 60, 520, 240, '#4f46e5', { cornerRadius: 24 })
		],
		{ transitionIn: { kind: 'slide', direction: 'left', durationMs: 400 } }
	);
	return base('fixture-media', 'Fixture audio + video', [first, second], {
		assets: { ...base('', '', []).assets, ...assets },
		audioTracks: [{ id: 'bed', name: 'Music', clips: [{ assetId: MEDIA_MUSIC_ASSET, startMs: 0, trimInMs: 1000, durationMs: 5000, volume: 0.6, fadeInMs: 1000, fadeOutMs: 1500 }] }]
	});
}

/** Asset ids of {@link fixtureEditable}. */
export const EDITABLE_PHOTO_ASSET = 'photo';
export const EDITABLE_SVG_ASSET = 'badge-svg';

/** A small synthetic SVG badge (two colours the fixture recolours one of). */
export const EDITABLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#ff0000"/><rect x="30" y="30" width="40" height="40" fill="#ffffff"/></svg>';

/**
 * Mode 2 (CF-402) fixture: only what the editable composition expresses as
 * DOM + Web Animations, 4 s at 30 fps, 640 x 360. Scene `e1` (1500 ms): a gradient
 * bar, a rounded rect moving on a cubic-bezier keyframe track and rotating,
 * a stroked star, a blurred ellipse, a path, a cropped photo masked by an
 * ellipse, a group at half opacity with a pulsing child, Inter text with a
 * slide-up in-effect. Scene `e2` (1500 ms, 400 ms wipe): a camera push-in,
 * a typewriter title, a drop-shadowed card, a recoloured SVG badge with a
 * float loop, a multiply-blended square. Scene `e3` (1000 ms, 500 ms
 * cube3d): a spinning square, a bounce-in label. The photo and SVG bytes
 * are synthetic (the Studio's generated photo, an inline badge).
 */
export function fixtureEditable(): CFDocument {
	const first = scene('e1', 1500, '#1e293b', [
		rect('bar', 0, 300, 640, 60, { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#0ea5e9' }, { offset: 1, color: '#a855f7' }] }),
		rect('mover', 40, 40, 100, 80, '#22c55e', {
			cornerRadius: 12,
			transform: {
				...at(40, 40, { anchorX: 0.5, anchorY: 0.5 }),
				x: { keyframes: [{ atMs: 0, value: 90, easing: { cubicBezier: [0.2, 0.8, 0.2, 1] } }, { atMs: 1200, value: 520 }] },
				rotation: { keyframes: [{ atMs: 200, value: 0, easing: 'ease_in_out' }, { atMs: 1000, value: 90 }] }
			}
		}),
		{ ...rect('star', 200, 150, 120, 120, '#facc15', { stroke: { width: 4, color: '#78350f' } }), shape: 'star', points: 5, innerRatio: 0.45 },
		{ ...rect('soft', 360, 150, 140, 90, '#ec4899'), shape: 'ellipse', filters: [{ type: 'blur', strength: 3 }] },
		{ id: 'wave', type: 'path', visible: true, locked: false, transform: at(20, 250), opacity: 1, d: 'M0 20 C40 -10 80 50 120 20 S200 -10 240 20', stroke: { width: 6, color: '#f97316', cap: 'round' } } as Node,
		{
			id: 'photo-node',
			type: 'image',
			visible: true,
			locked: false,
			transform: at(470, 20),
			opacity: 1,
			width: 150,
			height: 110,
			assetId: EDITABLE_PHOTO_ASSET,
			fit: 'cover',
			crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.7 },
			mask: { nodeId: 'photo-mask' }
		} as Node,
		{ ...rect('photo-mask', 480, 25, 130, 100, '#ffffff'), shape: 'ellipse' },
		{
			id: 'pulse-group',
			type: 'group',
			visible: true,
			locked: false,
			transform: at(40, 150),
			opacity: 0.5,
			children: [rect('pulse', 0, 0, 80, 80, '#38bdf8', { transform: at(0, 0, { anchorX: 0.5, anchorY: 0.5 }), effects: [{ phase: 'loop', preset: 'pulse', durationMs: 1000, amount: 0.1 }] })]
		} as Node,
		{ ...text('headline', 'Editable export', 200, 290, 30), effects: [{ phase: 'in', preset: 'slide_up', durationMs: 400 }] }
	]);
	const second = scene(
		'e2',
		1500,
		'#0f172a',
		[
			{ ...text('typed', 'Typed out', 40, 40, 44, '#fde68a'), effects: [{ phase: 'in', preset: 'typewriter', durationMs: 900, delayMs: 100 }] },
			rect('card', 60, 140, 220, 140, '#f8fafc', { cornerRadius: 18, filters: [{ type: 'drop_shadow', color: '#000000', alpha: 0.5, blur: 4, offsetX: 6, offsetY: 8 }] }),
			{
				id: 'badge',
				type: 'svg',
				visible: true,
				locked: false,
				transform: at(360, 140),
				opacity: 1,
				assetId: EDITABLE_SVG_ASSET,
				mode: 'vector',
				width: 140,
				height: 140,
				recolor: { '#ff0000': '#10b981' },
				effects: [{ phase: 'loop', preset: 'float', durationMs: 1200, amount: 10 }]
			} as Node,
			rect('multiply', 520, 200, 90, 90, '#f43f5e', { blendMode: 'multiply' })
		],
		{
			transitionIn: { kind: 'wipe', direction: 'right', durationMs: 400 },
			camera: { rect: { keyframes: [{ atMs: 0, value: { x: 0, y: 0, w: 1, h: 1 } }, { atMs: 1500, value: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 }, easing: 'ease_out' }] } }
		}
	);
	const third = scene(
		'e3',
		1000,
		'#3f1d38',
		[
			rect('spinner', 280, 140, 80, 80, '#fb923c', { transform: at(320, 180, { anchorX: 0.5, anchorY: 0.5 }), effects: [{ phase: 'loop', preset: 'spin', durationMs: 1000, amount: 360 }] }),
			{ ...text('bounced', 'Bounce', 40, 40, 40), effects: [{ phase: 'in', preset: 'bounce', durationMs: 600, amount: 40 }] }
		],
		{ transitionIn: { kind: 'cube3d', durationMs: 500 } }
	);
	const svgSrc = `data:image/svg+xml;base64,${btoa(EDITABLE_SVG)}`;
	return base('fixture-editable', 'Fixture editable', [first, second, third], {
		assets: {
			...base('', '', []).assets,
			[EDITABLE_PHOTO_ASSET]: { id: EDITABLE_PHOTO_ASSET, kind: 'image', src: 'asset:photo.png', mime: 'image/png', width: 480, height: 300 },
			[EDITABLE_SVG_ASSET]: { id: EDITABLE_SVG_ASSET, kind: 'svg', src: svgSrc, mime: 'image/svg+xml' }
		}
	});
}
