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
