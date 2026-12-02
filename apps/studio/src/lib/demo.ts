import { cameraPresetKeyframes, type CFDocument, type EffectRef, type Node, type ProceduralNode, type Scene, type TextRun } from '@canvasforge/editor';
import { DEMO_GREEN_SCREEN_HEIGHT, DEMO_GREEN_SCREEN_KEY, DEMO_GREEN_SCREEN_WIDTH } from './demo-greenscreen.js';
import { DEMO_PHOTO_HEIGHT, DEMO_PHOTO_WIDTH } from './demo-photo.js';

/** Asset id of the demo picture (bytes from `demoPhotoPng`, given to the asset loader by the page). */
export const DEMO_PHOTO_ASSET = 'demo-photo';
/** Asset id of the green-screen shot (bytes from `demoGreenScreenPng`, given to the asset loader by the page). */
export const DEMO_GREEN_SCREEN_ASSET = 'demo-green-screen';

/** Asset id of the demo video (CF-303): `demo-video.webm`, made by `scripts/gen-demo-video.ts`; the page gives its URL to the asset loader. */
export const DEMO_VIDEO_ASSET = 'demo-video';
/** Size and duration of the demo video (see `scripts/gen-demo-video.ts`). */
export const DEMO_VIDEO_WIDTH = 480;
export const DEMO_VIDEO_HEIGHT = 270;
export const DEMO_VIDEO_DURATION_MS = 3000;

/** Asset id of the demo music bed (CF-304): `demo-audio.webm` (Opus), made by `scripts/gen-demo-audio.ts`; the page gives its URL to the asset loader. */
export const DEMO_AUDIO_ASSET = 'demo-audio';
/** Duration of the demo music bed: the whole demo (six 3-second scenes and three 2-second ones). */
export const DEMO_AUDIO_DURATION_MS = 24000;

/** Asset id of the demo 3D model (CF-308): `demo-model.glb`, made by `scripts/gen-demo-model.ts`; the page gives its URL to the asset loader. */
export const DEMO_MODEL_ASSET = 'demo-model';

/** The SVG scene's camera push-in (CF-309): from the whole scene to its middle 90 %, over the scene's 3 s. */
export const DEMO_CAMERA_PUSH_SCALE = 0.9;
export const DEMO_CAMERA_PUSH_MS = 3000;

/** Asset id of the vector SVG icon (inline markup, drawn as vector shapes). */
export const DEMO_ICON_ASSET = 'demo-svg-icon';
/** Asset id of the SVG badge with text and a filter (inline markup, drawn as a texture). */
export const DEMO_BADGE_ASSET = 'demo-svg-badge';

/** A flat rocket icon: paths, circles and solid fills only, so PixiJS draws it as vector shapes (CF-206). */
const ICON_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>Rocket</title>' +
	'<path d="M32 4C44 14 46 30 42 44H22C18 30 20 14 32 4Z" fill="#e8ecf8"/>' +
	'<circle cx="32" cy="24" r="6" fill="#3446c7"/>' +
	'<path d="M22 36L12 48L22 46Z M42 36L52 48L42 46Z" fill="#e0533d"/>' +
	'<path d="M26 46H38L35 58H29Z" fill="#ffb547"/></svg>';

/** A badge with SVG text and a drop-shadow filter: Pixi cannot draw these as vectors, so it is rasterised (texture mode). */
const BADGE_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120"><title>SVG badge</title>' +
	'<defs><filter id="shadow" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="6" stdDeviation="5" flood-color="#000000" flood-opacity="0.45"/></filter></defs>' +
	'<rect x="12" y="12" width="216" height="88" rx="44" fill="#06d6a0" filter="url(#shadow)"/>' +
	'<text x="120" y="72" text-anchor="middle" font-family="system-ui, sans-serif" font-size="34" font-weight="700" fill="#0d3b3a">SVG</text></svg>';

/** Inline (data: URL) SVG asset. */
function svgAsset(id: string, xml: string) {
	return { id, kind: 'svg' as const, src: `data:image/svg+xml,${encodeURIComponent(xml)}`, mime: 'image/svg+xml' };
}

function svg(id: string, name: string, assetId: string, mode: 'vector' | 'texture', x: number, y: number, w: number, h: number, recolor?: Record<string, string>): Node {
	return { id, name, type: 'svg', visible: true, locked: false, transform: at(x, y), opacity: 1, assetId, mode, width: w, height: h, ...(recolor ? { recolor } : {}) };
}

/** Font files of the demo document, by asset id (URLs the asset loader fetches). */
export interface DemoFonts {
	/** Inter 400 (WOFF: the PDF export outlines text from it; opentype.js cannot read WOFF2). */
	regular: string;
	/** Inter 700 (WOFF). */
	bold: string;
}

const W = 1280;
const H = 720;

const identity = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

function at(x: number, y: number, extra: Partial<typeof identity> = {}) {
	return { ...identity, x, y, ...extra };
}

/** Readable layer name from an id: `cover-sun` → `Sun`, `shapes-tag-a` → `Tag a` (the Studio's status line shows it). */
function label(id: string): string {
	const words = id.split('-').slice(1).join(' ');
	return words.charAt(0).toUpperCase() + words.slice(1);
}

function shape(id: string, kind: 'rect' | 'ellipse' | 'polygon' | 'star', x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}): Node {
	return { id, name: label(id), type: 'shape', shape: kind, visible: true, locked: false, transform: at(x, y), opacity: 1, width: w, height: h, ...extra } as Node;
}

function text(
	id: string,
	value: string,
	x: number,
	y: number,
	width: number,
	size: number,
	weight: number,
	fill: string,
	align: 'left' | 'center' = 'left',
	runs: TextRun[] = []
): Node {
	return {
		id,
		name: label(id),
		type: 'text',
		visible: true,
		locked: false,
		transform: at(x, y),
		opacity: 1,
		width,
		autoHeight: true,
		text: value,
		runs,
		paragraph: { align, lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: size, fontWeight: weight, italic: false, fill, letterSpacing: 0 }
	};
}

function group(id: string, name: string, children: Node[]): Node {
	return { id, type: 'group', name, visible: true, locked: false, transform: at(0, 0), opacity: 1, children };
}

/** A procedural node (CF-307): a chart, particles or a spectrum drawn per frame from its seed and the scene time. */
function procedural(id: string, preset: ProceduralNode['preset'], x: number, y: number, w: number, h: number, seed: number, params: ProceduralNode['params'], effects: EffectRef[]): Node {
	return { id, name: label(id), type: 'procedural', visible: true, locked: false, transform: at(x, y), opacity: 1, width: w, height: h, preset, seed, params, effects };
}

function scene(id: string, name: string, background: string, children: Node[], extra: Partial<Scene> = {}): Scene {
	return { id, name, background, durationMs: 3000, layers: [{ id: `${id}-content`, name: 'Content', visible: true, locked: false, opacity: 1, children }], ...extra };
}

/**
 * Storyboard notes of the demo scenes (CF-501), shown by the Board, Ekonte and Animatic views:
 * cut numbers, camera notes, action, dialogue, sound and on-screen text. Generic copy written for
 * the demo.
 */
const DEMO_STORYBOARD: Readonly<Record<string, Omit<NonNullable<Scene['storyboard']>, 'cutNumber'>>> = {
	cover: { shotSize: 'WS', cameraAngle: 'eye', cameraMove: 'static', action: 'Title card over a warm sun; the band of colour settles at the bottom.', dialogue: '', sound: 'BGM: soft pad fades in', telop: 'CanvasForge' },
	shapes: { shotSize: 'MS', cameraAngle: 'eye', cameraMove: 'pan_right', action: 'Shapes, a framed photo and text slide in from the right.', dialogue: 'Every element is a node you can move, crop and animate.', sound: 'SE: light whoosh', telop: '' },
	effects: { shotSize: 'MCU', cameraAngle: 'eye', cameraMove: 'static', action: 'Iris opens on a masked photo, a keyed figure and a glowing badge.', dialogue: '', sound: '', telop: 'Masks, filters and chroma key' },
	svg: { shotSize: 'MS', cameraAngle: 'eye', cameraMove: 'zoom_in', action: 'Vector icons recoloured in place; the camera pushes in slowly.', dialogue: 'Imported SVG stays editable.', sound: 'SE: soft click', telop: '' },
	timeline: { shotSize: 'WS', cameraAngle: 'eye', cameraMove: 'static', action: 'A video clip plays inside the scene while captions come and go on their own clip windows.', dialogue: '', sound: '', telop: 'Clips, trims and keyframes' },
	data: { shotSize: 'MS', cameraAngle: 'high', cameraMove: 'static', action: 'Bars grow, particles drift and a spectrum pulses with the music.', dialogue: 'Charts and particles are drawn from a seed, frame by frame.', sound: '', telop: '' },
	transitions: { shotSize: 'CU', cameraAngle: 'eye', cameraMove: 'static', action: 'Kinetic type: words zoom, slide up and pulse.', dialogue: '', sound: 'SE: beat accents', telop: '' },
	depth: { shotSize: 'MCU', cameraAngle: 'low', cameraMove: 'follow', action: 'A spinning torus and gem next to an animated 3D model.', dialogue: 'Three-dimensional elements share the same timeline.', sound: '', telop: '' },
	end: { shotSize: 'WS', cameraAngle: 'eye', cameraMove: 'static', reuse: true, action: 'End card reusing the cover background.', dialogue: '', sound: 'BGM: fades out', telop: 'Made with CanvasForge' }
};

/** Give each demo scene its storyboard notes and a cut number in order. */
function withStoryboard(scenes: Scene[]): Scene[] {
	return scenes.map((item, index) => {
		const notes = DEMO_STORYBOARD[item.id];
		return notes ? { ...item, storyboard: { cutNumber: String(index + 1), ...notes } } : item;
	});
}

/**
 * The Studio demo: nine 1280×720 scenes of shapes and text, joined by the
 * 2D transitions (CF-301: a slide from the right, an iris, a diagonal wipe
 * and a glitch), then the 3D transitions (CF-302: a cube, a flip and a door),
 * all with default easings. Text uses Inter (OFL) from `fonts`. Scenes 1 and 2
 * each hold a group, a rotated node and an ellipse, so selection, handles,
 * rotation and grouping (CF-201) can be tried on them. Scene 2 also holds a
 * cropped picture (`cover`, generated by `demoPhotoPng`; its asset declares
 * its pixel size), so crop mode (CF-203) can be tried: select it and press
 * Enter, double-click it or use the Crop button. Scene 3 shows filters and
 * masks (CF-205): a green-screen shot (generated by `demoGreenScreenPng`)
 * keyed with `chroma_key`, a badge with blur, colour and drop shadow
 * filters, and the landscape picture masked by a star (the star itself is
 * not drawn; select the picture and use Release mask to see it). Scene 4
 * shows SVG (CF-206), all inline: a rocket icon drawn as vectors, the same
 * icon recoloured (select it to see its colours in the header), and a badge
 * with SVG text and a filter that is drawn as a texture; its scene camera
 * (CF-309) pushes in slightly, from the whole scene to the middle 90 %
 * (select the scene to see the frame, or turn on Camera view). Scene 5 plays a
 * looping synthetic video (CF-303, `demo-video.webm` from
 * `scripts/gen-demo-video.ts`): frame-exact while paused or scrubbing, a
 * `<video>` element while playing; the clip itself is silent. A quiet
 * synthetic pad (CF-304, `demo-audio.webm` from `scripts/gen-demo-audio.ts`)
 * plays under the whole demo as a document audio track, fading in and out.
 * Scene 6 (Data, CF-307) holds procedural nodes: a bar chart that grows in,
 * 300 particles and a synthetic spectrum, with in, loop and out effects (seen
 * as bands on their timeline rows). The last three scenes last 2 s each, so
 * the demo stays 24 s long.
 * Scene 1 is also a
 * template (CF-209): `{{headline}}` text, the sun bound to the `accent` colour
 * variable and a picture from the `photo` image variable.
 */
export function demoDocument(fonts: DemoFonts): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'studio-demo',
		title: 'CanvasForge demo',
		width: W,
		height: H,
		fps: 30,
		background: '#ffffff',
		fonts: [
			{ family: 'Inter', weight: 400, style: 'normal', assetId: 'inter-400' },
			{ family: 'Inter', weight: 700, style: 'normal', assetId: 'inter-700' }
		],
		assets: {
			'inter-400': { id: 'inter-400', kind: 'font', src: fonts.regular, mime: 'font/woff' },
			'inter-700': { id: 'inter-700', kind: 'font', src: fonts.bold, mime: 'font/woff' },
			[DEMO_PHOTO_ASSET]: { id: DEMO_PHOTO_ASSET, kind: 'image', src: 'asset:demo-photo.png', mime: 'image/png', width: DEMO_PHOTO_WIDTH, height: DEMO_PHOTO_HEIGHT },
			[DEMO_GREEN_SCREEN_ASSET]: {
				id: DEMO_GREEN_SCREEN_ASSET,
				kind: 'image',
				src: 'asset:demo-green-screen.png',
				mime: 'image/png',
				width: DEMO_GREEN_SCREEN_WIDTH,
				height: DEMO_GREEN_SCREEN_HEIGHT
			},
			[DEMO_VIDEO_ASSET]: {
				id: DEMO_VIDEO_ASSET,
				kind: 'video',
				src: 'asset:demo-video.webm',
				mime: 'video/webm',
				width: DEMO_VIDEO_WIDTH,
				height: DEMO_VIDEO_HEIGHT,
				durationMs: DEMO_VIDEO_DURATION_MS,
				hasAudio: false
			},
			[DEMO_MODEL_ASSET]: { id: DEMO_MODEL_ASSET, kind: 'model3d', src: 'asset:demo-model.glb', mime: 'model/gltf-binary' },
			[DEMO_AUDIO_ASSET]: {
				id: DEMO_AUDIO_ASSET,
				kind: 'audio',
				src: 'asset:demo-audio.webm',
				mime: 'audio/webm',
				durationMs: DEMO_AUDIO_DURATION_MS
			},
			[DEMO_ICON_ASSET]: svgAsset(DEMO_ICON_ASSET, ICON_SVG),
			[DEMO_BADGE_ASSET]: svgAsset(DEMO_BADGE_ASSET, BADGE_SVG)
		},
		// CF-209: the Cover scene is a template. Its title is `{{headline}}`, the sun's fill is bound to
		// `accent` and the framed picture uses `photo`; the Templates panel's Preview shows other values.
		variables: {
			headline: { type: 'text', default: 'CanvasForge' },
			accent: { type: 'color', default: '#ffb547' },
			photo: { type: 'image', default: DEMO_PHOTO_ASSET }
		},
		scenes: withStoryboard([
			scene('cover', 'Cover', '#101522', [
				shape('cover-band', 'rect', 0, 520, W, 200, {
					fill: { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#3446c7' }, { offset: 1, color: '#9a3fc4' }] }
				}),
				shape('cover-sun', 'ellipse', 900, 120, 260, 260, { fill: '#ffb547', colorVars: { fill: 'accent' } }),
				{
					id: 'cover-photo',
					name: 'Photo',
					type: 'image',
					visible: true,
					locked: false,
					transform: at(960, 560),
					opacity: 1,
					assetId: { var: 'photo' },
					width: 240,
					height: 135,
					fit: 'cover'
				},
				// Rotated 18° about its centre (anchor 0.5, so x/y is the centre).
				shape('cover-star', 'star', 1155, 465, 90, 90, {
					fill: '#ffffff',
					points: 5,
					innerRatio: 0.45,
					transform: at(1155, 465, { rotation: 18, anchorX: 0.5, anchorY: 0.5 })
				}),
				group('cover-heading', 'Heading', [
					text('cover-title', '{{headline}}', 96, 200, 800, 112, 700, '#ffffff'),
					// Styled runs (CF-204): "open-source" bold and white, "video" underlined, so the text toolbar shows mixed states.
					text('cover-subtitle', 'An open-source engine for design and video editors', 100, 350, 760, 36, 400, '#c9d1e6', 'left', [
						{ start: 3, end: 14, style: { fontWeight: 700, fill: '#ffffff' } },
						{ start: 37, end: 42, style: { underline: true } }
					])
				])
			]),
			scene(
				'shapes',
				'Shapes',
				'#f4f1ea',
				[
					shape('shapes-rect', 'rect', 140, 200, 280, 280, { fill: '#3446c7', cornerRadius: 36 }),
					{
						id: 'shapes-photo',
						name: 'Photo',
						type: 'image',
						visible: true,
						locked: false,
						transform: at(820, 24),
						opacity: 1,
						assetId: DEMO_PHOTO_ASSET,
						width: 400,
						height: 160,
						fit: 'cover',
						crop: { x: 0.1, y: 0.2, w: 0.8, h: 0.55 }
					},
					shape('shapes-ellipse', 'ellipse', 500, 200, 280, 280, { fill: '#e0533d' }),
					shape('shapes-polygon', 'polygon', 1000, 340, 280, 280, {
						fill: '#2f9e6e',
						points: 6,
						stroke: { color: '#14532d', width: 8, join: 'round' },
						transform: at(1000, 340, { rotation: 15, anchorX: 0.5, anchorY: 0.5 })
					}),
					group('shapes-tags', 'Tags', [
						shape('shapes-tag-a', 'rect', 140, 110, 120, 40, { fill: '#1b1d22', cornerRadius: 20 }),
						shape('shapes-tag-b', 'ellipse', 280, 110, 40, 40, { fill: '#e0533d' })
					]),
					text('shapes-caption', 'Shapes and text, described by one JSON document', 140, 560, 1000, 40, 700, '#1b1d22', 'center')
				],
				{ transitionIn: { kind: 'slide', direction: 'right', durationMs: 700 } }
			),
			scene(
				'effects',
				'Effects',
				'#1d1b2e',
				[
					// The landscape inside a star: the star is the mask target, so it is never drawn itself.
					{
						id: 'effects-photo',
						name: 'Masked photo',
						type: 'image',
						visible: true,
						locked: false,
						transform: at(80, 150),
						opacity: 1,
						assetId: DEMO_PHOTO_ASSET,
						width: 420,
						height: 340,
						fit: 'cover',
						mask: { nodeId: 'effects-star' }
					},
					shape('effects-star', 'star', 90, 150, 400, 340, { name: 'Mask star', fill: '#ffffff', points: 5, innerRatio: 0.5 }),
					// Green screen keyed out: similarity removes the backdrop (lighting varies by about 0.05 in CbCr),
					// smoothness softens the edge, spill takes the green cast off the fringe.
					{
						id: 'effects-keyed',
						name: 'Keyed robot',
						type: 'image',
						visible: true,
						locked: false,
						transform: at(540, 130),
						opacity: 1,
						assetId: DEMO_GREEN_SCREEN_ASSET,
						width: 320,
						height: 320,
						fit: 'fill',
						filters: [{ type: 'chroma_key', color: DEMO_GREEN_SCREEN_KEY, similarity: 0.14, smoothness: 0.08, spill: 0.12 }]
					},
					// One node with blur, colour and drop shadow filters, in that order.
					shape('effects-badge', 'ellipse', 1000, 190, 200, 200, {
						name: 'Glow badge',
						fill: { type: 'radial', stops: [{ offset: 0, color: '#ffe08a' }, { offset: 1, color: '#ff7a59' }] },
						filters: [
							{ type: 'blur', strength: 3 },
							{ type: 'color', hue: -25, saturation: 0.4, brightness: 1.05 },
							{ type: 'drop_shadow', color: '#000000', alpha: 0.55, blur: 8, offsetX: 10, offsetY: 14 }
						]
					}),
					text('effects-caption', 'Chroma key, filters and masks', 140, 560, 1000, 40, 700, '#ffffff', 'center')
				],
				{ transitionIn: { kind: 'iris', durationMs: 800 } }
			),
			scene(
				'svg',
				'SVG',
				// A mid blue, so the diagonal wipe's edge from the dark Effects scene is plain to see.
				'#2f6fb0',
				[
					svg('svg-rocket', 'Rocket', DEMO_ICON_ASSET, 'vector', 140, 150, 260, 260),
					// The same asset, recoloured: body, window, fins and flame each mapped to a new colour.
					svg('svg-rocket-recoloured', 'Recoloured rocket', DEMO_ICON_ASSET, 'vector', 500, 150, 260, 260, {
						'#e8ecf8': '#ffd166',
						'#3446c7': '#2f6fb0',
						'#e0533d': '#06d6a0',
						'#ffb547': '#ef476f'
					}),
					svg('svg-badge', 'SVG badge', DEMO_BADGE_ASSET, 'texture', 840, 200, 320, 160),
					text('svg-caption', 'SVG icons as vectors or textures, recoloured per element', 140, 560, 1000, 40, 700, '#ffffff', 'center')
				],
				{
					transitionIn: { kind: 'wipe', direction: 'diagonal', durationMs: 700 },
					// A subtle camera push-in (CF-309): from the whole scene to the middle 90 % over the scene.
					camera: { rect: { keyframes: cameraPresetKeyframes('push-in', DEMO_CAMERA_PUSH_MS, { scale: DEMO_CAMERA_PUSH_SCALE }) } }
				}
			),
			scene(
				'timeline',
				'Timeline',
				'#0d3b3a',
				[
					shape('timeline-track', 'rect', 140, 420, 1000, 16, { fill: '#2b6e6b', cornerRadius: 8 }),
					// CF-306: animated elements and clip windows to edit in the timeline panel.
					shape('timeline-clip-a', 'rect', 140, 400, 300, 56, {
						fill: '#ffd166',
						cornerRadius: 12,
						transform: { ...at(140, 400), y: { keyframes: [{ atMs: 0, value: 340, easing: 'ease_out' }, { atMs: 900, value: 400, easing: 'ease_in_out' }, { atMs: 2400, value: 380 }] } }
					}),
					shape('timeline-clip-b', 'rect', 470, 400, 420, 56, {
						fill: '#06d6a0',
						cornerRadius: 12,
						clip: { startMs: 500, durationMs: 2200 },
						opacity: { keyframes: [{ atMs: 500, value: 0, easing: { cubicBezier: [0.2, 0.9, 0.3, 1.2] } }, { atMs: 1300, value: 1 }] }
					}),
					shape('timeline-clip-c', 'rect', 920, 400, 220, 56, {
						fill: '#ef476f',
						cornerRadius: 12,
						clip: { startMs: 1000, durationMs: 2000 },
						transform: { ...at(920, 400), rotation: { keyframes: [{ atMs: 1000, value: -8, easing: 'ease_in_out' }, { atMs: 2000, value: 8, easing: 'ease_in_out' }, { atMs: 3000, value: 0 }] } }
					}),
					text('timeline-title', 'Scenes, video, transitions and export', 140, 150, 560, 64, 700, '#ffffff'),
					// CF-303: a synthetic clip (moving shapes and a frame counter), frame-exact while paused or scrubbing.
					{
						id: 'timeline-video',
						name: 'Demo clip',
						type: 'video',
						visible: true,
						locked: false,
						transform: at(760, 110),
						opacity: 1,
						assetId: DEMO_VIDEO_ASSET,
						width: 380,
						height: 214,
						trimInMs: 0,
						playbackRate: 1,
						loop: true,
						volume: 1,
						muted: true,
						filters: [{ type: 'drop_shadow', color: '#000000', alpha: 0.5, blur: 10, offsetX: 0, offsetY: 10 }]
					},
					text('timeline-hint', 'Press Space to play, Page Up / Page Down to switch scenes', 140, 520, 1000, 30, 400, '#bfe3df')
				],
				{ transitionIn: { kind: 'glitch', durationMs: 500 } }
			),
			// CF-307: procedural nodes with in / loop / out effects (a hard cut in, so the chart grows from the scene start).
			scene('data', 'Data', '#14213d', [
				text('data-title', 'Charts, particles and a spectrum', 140, 90, 1000, 56, 700, '#ffffff'),
				procedural(
					'data-chart',
					'bar-chart',
					140,
					200,
					560,
					380,
					7,
					{ values: '3, 5, 4, 7, 6, 9', labels: 'Jan, Feb, Mar, Apr, May, Jun', growMs: 1200, staggerMs: 120, font: 'Inter', labelColor: '#c9d1e6', labelSize: 20 },
					[{ phase: 'out', preset: 'fade', durationMs: 400 }]
				),
				procedural('data-particles', 'particles', 780, 180, 360, 260, 42, { count: 300, emitter: 'point', direction: -90, spread: 70, speed: 140, gravity: 120, lifetimeMs: 2000, size: 5 }, [
					{ phase: 'in', preset: 'zoom', durationMs: 500 },
					{ phase: 'loop', preset: 'pulse', durationMs: 1000, amount: 0.04 }
				]),
				procedural('data-spectrum', 'spectrum', 780, 470, 360, 110, 3, { bars: 24, shape: 'mirror', speed: 1.5 }, [
					{ phase: 'in', preset: 'slide_up', durationMs: 600, delayMs: 300 },
					{ phase: 'out', preset: 'fade', durationMs: 500 }
				]),
				text('data-hint', 'Select one to edit its data, seed and effects in the Inspector', 140, 620, 1000, 26, 400, '#c9d1e6')
			]),
			scene(
				'transitions',
				'Transitions',
				'#2a1a3d',
				[
					shape('transitions-ring', 'ellipse', 880, 200, 280, 280, { stroke: { color: '#ffd166', width: 24 } }),
					shape('transitions-square', 'rect', 960, 280, 120, 120, { fill: '#ef476f', cornerRadius: 16 }),
					text('transitions-title', 'Scene transitions', 140, 200, 700, 72, 700, '#ffffff'),
					text(
						'transitions-list',
						'Slide, iris, wipe and glitch in one shader; cube, flip and door as a perspective mesh: the same pixels in preview and export',
						140,
						320,
						680,
						30,
						400,
						'#e4d8f5'
					)
				],
				{ durationMs: 2000, transitionIn: { kind: 'cube3d', durationMs: 900 } }
			),
			scene(
				'depth',
				'Depth',
				'#3b2f12',
				[
					// CF-308, back to front: a 2D card, the demo video, a spinning 3D torus, a 2D card over it and
					// the animated glTF gem on top, so 2D, video and 3D share one z-order.
					shape('depth-back', 'rect', 700, 110, 300, 200, { fill: '#6b5420', cornerRadius: 20 }),
					{
						id: 'depth-video',
						name: 'Depth clip',
						type: 'video',
						visible: true,
						locked: false,
						transform: at(760, 150),
						opacity: 1,
						assetId: DEMO_VIDEO_ASSET,
						width: 336,
						height: 189,
						trimInMs: 0,
						playbackRate: 1,
						loop: true,
						volume: 1,
						muted: true
					},
					{
						id: 'depth-torus',
						name: 'Torus',
						type: 'model3d',
						visible: true,
						locked: false,
						transform: at(840, 220),
						opacity: 1,
						width: 280,
						height: 280,
						source: { kind: 'primitive', shape: 'torus' },
						rotX: 60,
						rotY: 0,
						rotZ: 0,
						autoSpin: { axis: 'y', degPerSec: 120 },
						camera: { fov: 35, distance: 4 },
						environment: 'room'
					},
					shape('depth-front', 'rect', 960, 420, 240, 120, { fill: '#ffd166', cornerRadius: 20 }),
					{
						id: 'depth-gem',
						name: 'Gem',
						type: 'model3d',
						visible: true,
						locked: false,
						transform: at(1010, 300),
						opacity: 1,
						width: 220,
						height: 220,
						source: { kind: 'asset', assetId: DEMO_MODEL_ASSET },
						rotX: 10,
						rotY: 0,
						rotZ: 0,
						camera: { fov: 35, distance: 4 },
						environment: 'room',
						clipName: 'Orbit'
					},
					text('depth-title', '3D models and transitions', 140, 200, 520, 64, 700, '#ffffff'),
					text('depth-list', 'A spinning torus and an animated glTF drawn by Three.js, layered with video and 2D shapes', 140, 360, 520, 28, 400, '#f2e3bd')
				],
				{ durationMs: 2000, transitionIn: { kind: 'flip3d', durationMs: 900 } }
			),
			scene(
				'end',
				'End',
				'#101522',
				[
					shape('end-sun', 'ellipse', 590, 180, 100, 100, { fill: '#ffb547' }),
					text('end-title', 'Made with CanvasForge', 140, 340, 1000, 64, 700, '#ffffff', 'center'),
					text('end-hint', 'Select a scene and change its Transition in, direction and easing in the Inspector', 140, 440, 1000, 28, 400, '#c9d1e6', 'center')
				],
				{ durationMs: 2000, transitionIn: { kind: 'door3d', durationMs: 1000 } }
			)
		]),
		// CF-304: a soft music bed under the whole demo, fading in over 2 s and out over the last 3 s.
		audioTracks: [
			{
				id: 'music',
				name: 'Music',
				clips: [{ assetId: DEMO_AUDIO_ASSET, startMs: 0, trimInMs: 0, durationMs: DEMO_AUDIO_DURATION_MS, volume: 0.8, fadeInMs: 2000, fadeOutMs: 3000 }]
			}
		]
	};
}
