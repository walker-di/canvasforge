import { cameraPresetKeyframes, type AssetRef, type CFDocument, type EffectRef, type Node, type ProceduralNode, type Scene, type TextRun } from '@canvasforge/editor';
import { DEMO_GREEN_SCREEN_HEIGHT, DEMO_GREEN_SCREEN_KEY, DEMO_GREEN_SCREEN_WIDTH } from './demo-greenscreen.js';
import { DEMO_PHOTO_HEIGHT, DEMO_PHOTO_WIDTH } from './demo-photo.js';
import { DEMO_AUDIO_ASSET, DEMO_AUDIO_DURATION_MS, DEMO_GREEN_SCREEN_ASSET, DEMO_MODEL_ASSET, DEMO_PHOTO_ASSET, DEMO_VIDEO_ASSET, DEMO_VIDEO_DURATION_MS, DEMO_VIDEO_HEIGHT, DEMO_VIDEO_WIDTH, type DemoFonts } from './demo.js';

/**
 * The Studio's showcase (CF-503): the six-cut project the page opens, after
 * the prototype's showcase. Each cut shows one area of the engine and plays
 * in with a transition of its own:
 *
 * 1. Cover + vectors — a template title, colour binding, SVG drawn as vectors
 *    and a vector path (first cut: nothing plays in).
 * 2. Video + filters — the synthetic clip, a chroma-keyed shot, filters and a
 *    mask (slides in from the left; the camera pans left).
 * 3. Data-viz + procedural — a bar chart, particles and a spectrum drawn from
 *    their seeds (iris).
 * 4. 3D — two primitives and an animated glTF composed with 2D (cube; the
 *    camera dollies in).
 * 5. Kinetic type + tracks — words on staggered clip windows with keyframes
 *    and effects, over the music track (glitch).
 * 6. Storyboard + HyperFrames — the cut list and the HyperFrames export, with
 *    a scene camera push-in (flip).
 *
 * Every cut carries complete storyboard notes (CF-501): cut number, shot
 * size, camera angle and move, action, dialogue, sound, on-screen text, the
 * reuse flag and the UX stage, emotion and touchpoint; a cut whose notes
 * name a camera move plays it with a scene camera (CF-309). Six cuts of 4 s make
 * 24 s, the length of the music bed. All media is synthetic (see `demo.ts`);
 * copy is in English.
 */

/** Id of the showcase document. */
export const SHOWCASE_ID = 'canvasforge-showcase';
/** Length of each cut, ms. */
export const SHOWCASE_CUT_MS = 4000;
/** The cuts' scene ids, in order. */
export const SHOWCASE_SCENES = ['cover', 'media', 'data', 'depth', 'type', 'storyboard'] as const;

/** Asset id of the rocket icon (inline SVG markup, drawn as vectors). */
export const SHOWCASE_ICON_ASSET = 'showcase-rocket';

const W = 1280;
const H = 720;

/** A flat rocket icon: paths, circles and solid fills only, so PixiJS draws it as vector shapes (CF-206). */
const ICON_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>Rocket</title>' +
	'<path d="M32 4C44 14 46 30 42 44H22C18 30 20 14 32 4Z" fill="#e8ecf8"/>' +
	'<circle cx="32" cy="24" r="6" fill="#3446c7"/>' +
	'<path d="M22 36L12 48L22 46Z M42 36L52 48L42 46Z" fill="#e0533d"/>' +
	'<path d="M26 46H38L35 58H29Z" fill="#ffb547"/></svg>';

const identity = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

function at(x: number, y: number, extra: Partial<typeof identity> = {}) {
	return { ...identity, x, y, ...extra };
}

/** Readable layer name from an id: `cover-sun` → `Sun`, `type-word-a` → `Word a`. */
function label(id: string): string {
	const words = id.split('-').slice(1).join(' ');
	return words.charAt(0).toUpperCase() + words.slice(1);
}

function base(id: string, x: number, y: number, extra: Record<string, unknown> = {}) {
	return { id, name: label(id), visible: true, locked: false, transform: at(x, y), opacity: 1, ...extra };
}

function shape(id: string, kind: 'rect' | 'ellipse' | 'polygon' | 'star', x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}): Node {
	return { ...base(id, x, y), type: 'shape', shape: kind, width: w, height: h, ...extra } as Node;
}

function text(id: string, value: string, x: number, y: number, width: number, size: number, weight: number, fill: string, extra: { align?: 'left' | 'center'; runs?: TextRun[]; node?: Record<string, unknown> } = {}): Node {
	return {
		...base(id, x, y),
		type: 'text',
		width,
		autoHeight: true,
		text: value,
		runs: extra.runs ?? [],
		paragraph: { align: extra.align ?? 'left', lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: size, fontWeight: weight, italic: false, fill, letterSpacing: 0 },
		...extra.node
	} as Node;
}

function procedural(id: string, preset: ProceduralNode['preset'], x: number, y: number, w: number, h: number, seed: number, params: ProceduralNode['params'], effects: EffectRef[]): Node {
	return { ...base(id, x, y), type: 'procedural', width: w, height: h, preset, seed, params, effects } as Node;
}

function scene(id: string, name: string, background: string, children: Node[], notes: NonNullable<Scene['storyboard']>, extra: Partial<Scene> = {}): Scene {
	return {
		id,
		name,
		background,
		durationMs: SHOWCASE_CUT_MS,
		layers: [{ id: `${id}-content`, name: 'Content', visible: true, locked: false, opacity: 1, children }],
		storyboard: notes,
		...extra
	};
}

/** The asset table of the showcase (fonts by URL, the demo media by `asset:` name, the icon inline). */
function showcaseAssets(fonts: DemoFonts): Record<string, AssetRef> {
	return {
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
		[DEMO_AUDIO_ASSET]: { id: DEMO_AUDIO_ASSET, kind: 'audio', src: 'asset:demo-audio.webm', mime: 'audio/webm', durationMs: DEMO_AUDIO_DURATION_MS },
		[SHOWCASE_ICON_ASSET]: { id: SHOWCASE_ICON_ASSET, kind: 'svg', src: `data:image/svg+xml,${encodeURIComponent(ICON_SVG)}`, mime: 'image/svg+xml' }
	};
}

const SUBTITLE = 'An open-source engine for design and video editors on the web';

/** C1 — Cover + vectors: a template title over a colour-bound sun, a vector path and the rocket drawn as vectors. */
function cover(): Scene {
	return scene(
		'cover',
		'Cover',
		'#101522',
		[
			shape('cover-band', 'rect', 0, 540, W, 180, {
				fill: { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#3446c7' }, { offset: 1, color: '#9a3fc4' }] }
			}),
			shape('cover-sun', 'ellipse', 880, 110, 280, 280, { fill: '#ffb547', colorVars: { fill: 'accent' }, effects: [{ phase: 'loop', preset: 'pulse', durationMs: 2000, amount: 0.03 }] }),
			// A vector path: a wave across the band, drawn as a stroke.
			{
				...base('cover-wave', 0, 500),
				type: 'path',
				d: 'M0 40 C160 0 320 80 480 40 S800 0 960 40 S1120 80 1280 40',
				stroke: { color: '#ffffff', width: 6, join: 'round', cap: 'round' },
				opacity: 0.55
			} as Node,
			{ ...base('cover-rocket', 1010, 420), type: 'svg', assetId: SHOWCASE_ICON_ASSET, mode: 'vector', width: 150, height: 150, effects: [{ phase: 'loop', preset: 'float', durationMs: 2000, amount: 10 }] } as Node,
			shape('cover-star', 'star', 820, 470, 70, 70, { fill: '#ffffff', points: 5, innerRatio: 0.45, transform: at(820, 470, { rotation: 18, anchorX: 0.5, anchorY: 0.5 }) }),
			// The title and subtitle show from the first frame (the stage opens there); the tag line types itself in.
			text('cover-title', '{{headline}}', 96, 190, 820, 112, 700, '#ffffff'),
			// Styled runs (CF-204): "design" and "video" bold and white.
			text('cover-subtitle', SUBTITLE, 100, 340, 720, 36, 400, '#c9d1e6', {
				runs: ['design', 'video'].map((word) => ({ start: SUBTITLE.indexOf(word), end: SUBTITLE.indexOf(word) + word.length, style: { fontWeight: 700, fill: '#ffffff' } }))
			}),
			text('cover-tag', 'MIT licence · one JSON document · browser and server', 100, 600, 900, 26, 400, '#ffffff', {
				node: { effects: [{ phase: 'in', preset: 'typewriter', durationMs: 1400, delayMs: 300 }] }
			})
		],
		{
			cutNumber: '1',
			shotSize: 'WS',
			cameraAngle: 'eye',
			cameraMove: 'static',
			action: 'Title card over a warm sun; the tag line types itself out while a vector rocket floats over the band.',
			dialogue: 'CanvasForge: one document for design and video.',
			sound: 'BGM: soft pad fades in',
			telop: 'CanvasForge',
			reuse: false,
			ux: { stage: 'Discover', emotion: 'Curious', touchpoint: 'Showcase cover' }
		}
	);
}

/** C2 — Video + filters: the synthetic clip, a keyed shot, a filtered badge and a masked photo. */
function media(): Scene {
	return scene(
		'media',
		'Video',
		'#2f6fb0',
		[
			{
				...base('media-video', 80, 130),
				name: 'Demo clip',
				type: 'video',
				assetId: DEMO_VIDEO_ASSET,
				width: 560,
				height: 315,
				trimInMs: 0,
				playbackRate: 1,
				loop: true,
				volume: 1,
				muted: true,
				filters: [{ type: 'drop_shadow', color: '#000000', alpha: 0.5, blur: 12, offsetX: 0, offsetY: 12 }]
			} as Node,
			// Green screen keyed out (see demo.ts for the values).
			{
				...base('media-keyed', 700, 110),
				name: 'Keyed robot',
				type: 'image',
				assetId: DEMO_GREEN_SCREEN_ASSET,
				width: 300,
				height: 300,
				fit: 'fill',
				filters: [{ type: 'chroma_key', color: DEMO_GREEN_SCREEN_KEY, similarity: 0.14, smoothness: 0.08, spill: 0.12 }]
			} as Node,
			// The template's photo inside a star (the star is the mask target, never drawn itself).
			{ ...base('media-photo', 1010, 120), name: 'Masked photo', type: 'image', assetId: { var: 'photo' }, width: 220, height: 200, fit: 'cover', mask: { nodeId: 'media-star' } } as Node,
			shape('media-star', 'star', 1010, 120, 220, 200, { name: 'Mask star', fill: '#ffffff', points: 5, innerRatio: 0.5 }),
			shape('media-badge', 'ellipse', 1040, 360, 150, 150, {
				name: 'Glow badge',
				fill: { type: 'radial', stops: [{ offset: 0, color: '#ffe08a' }, { offset: 1, color: '#ff7a59' }] },
				filters: [
					{ type: 'blur', strength: 2 },
					{ type: 'color', hue: -25, saturation: 0.4, brightness: 1.05 },
					{ type: 'drop_shadow', color: '#000000', alpha: 0.5, blur: 8, offsetX: 8, offsetY: 12 }
				]
			}),
			text('media-caption', 'Video, chroma key, filters and masks', 80, 540, 1120, 48, 700, '#ffffff'),
			text('media-hint', 'Frame-exact while paused or scrubbing; a <video> element while playing', 80, 610, 1120, 26, 400, '#e3eefb')
		],
		{
			cutNumber: '2',
			shotSize: 'MS',
			cameraAngle: 'eye',
			cameraMove: 'pan_left',
			action: 'A clip plays beside a keyed robot, a glowing badge and a photo masked by a star.',
			dialogue: 'Video, chroma key, filters and masks, all frame-exact.',
			sound: 'SE: light whoosh on the slide',
			telop: 'Video + filters',
			reuse: false,
			ux: { stage: 'Explore', emotion: 'Impressed', touchpoint: 'Media and effects' }
		},
		{
			transitionIn: { kind: 'slide', direction: 'left', durationMs: 700 },
			// The notes' pan left (CF-309 preset): a slight crop that drifts from the right edge to the left.
			camera: { rect: { keyframes: cameraPresetKeyframes('pan-left', SHOWCASE_CUT_MS, { scale: 0.96 }) } }
		}
	);
}

/** C3 — Data-viz + procedural: a growing bar chart, particles and a spectrum. */
function data(): Scene {
	return scene(
		'data',
		'Data',
		'#f4f1ea',
		[
			text('data-title', 'Charts, particles and a spectrum', 120, 70, 1040, 52, 700, '#1b1d22'),
			procedural(
				'data-chart',
				'bar-chart',
				120,
				170,
				600,
				400,
				7,
				{ values: '3, 5, 4, 7, 6, 9', labels: 'Jan, Feb, Mar, Apr, May, Jun', growMs: 1200, staggerMs: 120, font: 'Inter', labelColor: '#1b1d22', labelSize: 20, axisColor: '#1b1d22' },
				[{ phase: 'out', preset: 'fade', durationMs: 400 }]
			),
			procedural(
				'data-particles',
				'particles',
				800,
				160,
				360,
				260,
				42,
				{ count: 300, emitter: 'point', direction: -90, spread: 50, speed: 100, gravity: 120, lifetimeMs: 1200, size: 5, colors: '#3446c7, #e0533d, #2f9e6e, #ffb547' },
				[
					{ phase: 'in', preset: 'zoom', durationMs: 500 },
					{ phase: 'loop', preset: 'pulse', durationMs: 1000, amount: 0.04 }
				]
			),
			procedural('data-spectrum', 'spectrum', 800, 450, 360, 120, 3, { bars: 24, shape: 'mirror', speed: 1.5, colors: '#3446c7, #9a3fc4' }, [
				{ phase: 'in', preset: 'slide_up', durationMs: 600, delayMs: 300 },
				{ phase: 'out', preset: 'fade', durationMs: 500 }
			]),
			text('data-hint', 'Drawn per frame from a seed and the scene time: the same pixels in preview and export', 120, 620, 1040, 24, 400, '#4a4f5c')
		],
		{
			cutNumber: '3',
			shotSize: 'MS',
			cameraAngle: 'high',
			cameraMove: 'static',
			action: 'Bars grow month by month, particles rise from a point and a spectrum pulses.',
			dialogue: 'Data and particles are drawn from a seed, frame by frame.',
			sound: 'SE: soft ticks as the bars grow',
			telop: 'Data-viz + procedural',
			reuse: false,
			ux: { stage: 'Evaluate', emotion: 'Confident', touchpoint: 'Procedural nodes' }
		},
		{ transitionIn: { kind: 'iris', durationMs: 800 } }
	);
}

/** C4 — 3D: a spinning torus, a crystal and the animated glTF gem composed with 2D cards. */
function depth(): Scene {
	const model = { visible: true, locked: false, opacity: 1, camera: { fov: 35, distance: 4 }, environment: 'room' };
	return scene(
		'depth',
		'3D',
		'#3b2f12',
		[
			shape('depth-back', 'rect', 640, 120, 340, 230, { fill: '#6b5420', cornerRadius: 24 }),
			{ ...base('depth-torus', 660, 130), ...model, name: 'Torus', type: 'model3d', width: 300, height: 300, source: { kind: 'primitive', shape: 'torus' }, rotX: 60, rotY: 0, rotZ: 0, autoSpin: { axis: 'y', degPerSec: 90 } } as Node,
			shape('depth-front', 'rect', 900, 430, 260, 120, { fill: '#ffd166', cornerRadius: 24 }),
			{
				...base('depth-crystal', 960, 120),
				...model,
				name: 'Crystal',
				type: 'model3d',
				width: 220,
				height: 220,
				source: { kind: 'primitive', shape: 'crystal' },
				rotX: 0,
				rotY: { keyframes: [{ atMs: 0, value: 0, easing: 'ease_in_out' }, { atMs: SHOWCASE_CUT_MS, value: 180 }] },
				rotZ: 0,
				material: { color: '#7fd1ff', metalness: 0.2, roughness: 0.25 }
			} as Node,
			{ ...base('depth-gem', 940, 330), ...model, name: 'Gem', type: 'model3d', width: 220, height: 220, source: { kind: 'asset', assetId: DEMO_MODEL_ASSET }, rotX: 10, rotY: 0, rotZ: 0, clipName: 'Orbit' } as Node,
			text('depth-title', '3D in the same timeline', 100, 200, 500, 64, 700, '#ffffff'),
			text('depth-list', 'Primitives and glTF models drawn by Three.js, layered with 2D shapes in one z-order', 100, 370, 500, 28, 400, '#f2e3bd')
		],
		{
			cutNumber: '4',
			shotSize: 'MCU',
			cameraAngle: 'low',
			cameraMove: 'dolly_in',
			action: 'A torus spins behind a crystal and an animated gem, between two flat cards.',
			dialogue: 'Three-dimensional models share the timeline with everything else.',
			sound: 'SE: low swell on the cube turn',
			telop: '3D',
			reuse: false,
			ux: { stage: 'Evaluate', emotion: 'Delighted', touchpoint: '3D nodes' }
		},
		{
			transitionIn: { kind: 'cube3d', durationMs: 900 },
			// The notes' dolly in, played as a push-in (the preset `cameraPresetForMove` gives a dolly).
			camera: { rect: { keyframes: cameraPresetKeyframes('push-in', SHOWCASE_CUT_MS, { scale: 0.92 }) } }
		}
	);
}

/** C5 — Kinetic type + tracks: three words, each on its own clip window with keyframes and effects. */
function kinetic(): Scene {
	const word = (id: string, value: string, y: number, startMs: number, fill: string, effect: EffectRef): Node =>
		text(id, value, 100, y, 760, 96, 700, fill, {
			node: {
				clip: { startMs, durationMs: SHOWCASE_CUT_MS - startMs },
				transform: {
					...at(100, y),
					x: { keyframes: [{ atMs: startMs, value: 60, easing: 'ease_out' }, { atMs: startMs + 600, value: 100 }] }
				},
				effects: [effect]
			}
		});
	// The tracks: one bar per word, from its clip start to the end of the cut, like the timeline panel draws them.
	const track = (id: string, row: number, startMs: number, fill: string): Node =>
		shape(id, 'rect', 900 + (startMs / SHOWCASE_CUT_MS) * 280, 210 + row * 70, 280 - (startMs / SHOWCASE_CUT_MS) * 280, 40, { fill, cornerRadius: 10 });
	return scene(
		'type',
		'Type',
		'#2a1a3d',
		[
			word('type-design', 'Design.', 160, 0, '#ffffff', { phase: 'in', preset: 'zoom', durationMs: 500 }),
			word('type-animate', 'Animate.', 290, 900, '#ffd166', { phase: 'in', preset: 'bounce', durationMs: 700 }),
			word('type-export', 'Export.', 420, 1800, '#06d6a0', { phase: 'in', preset: 'slide_up', durationMs: 600 }),
			shape('type-ruler', 'rect', 900, 180, 280, 4, { fill: '#e4d8f5' }),
			track('type-track-a', 0, 0, '#ffffff'),
			track('type-track-b', 1, 900, '#ffd166'),
			track('type-track-c', 2, 1800, '#06d6a0'),
			{
				...base('type-playhead', 900, 170),
				type: 'shape',
				shape: 'rect',
				width: 4,
				height: 260,
				fill: '#ef476f',
				transform: { ...at(900, 170), x: { keyframes: [{ atMs: 0, value: 900 }, { atMs: SHOWCASE_CUT_MS, value: 1176 }] } }
			} as Node,
			text('type-hint', 'Clip windows, keyframes and in / loop / out effects on the timeline, over a music track', 100, 600, 1080, 26, 400, '#e4d8f5')
		],
		{
			cutNumber: '5',
			shotSize: 'CU',
			cameraAngle: 'eye',
			cameraMove: 'static',
			action: 'Three words land one after another on the beat while the playhead crosses their tracks.',
			dialogue: 'Design. Animate. Export.',
			sound: 'SE: beat accents on each word',
			telop: 'Design. Animate. Export.',
			reuse: false,
			ux: { stage: 'Engage', emotion: 'Energised', touchpoint: 'Timeline and keyframes' }
		},
		{ transitionIn: { kind: 'glitch', durationMs: 500 } }
	);
}

/** C6 — Storyboard + HyperFrames: the cuts as board cards and the HyperFrames project, with a camera push-in. */
function storyboard(): Scene {
	const card = (index: number, shot: string, fill: string): Node[] => {
		const x = 100 + index * 190;
		return [
			shape(`storyboard-card-${index + 1}`, 'rect', x, 170, 170, 96, { fill, cornerRadius: 10 }),
			text(`storyboard-cut-${index + 1}`, `${index + 1}  ${shot}`, x, 280, 170, 22, 700, '#ffffff')
		];
	};
	return scene(
		'storyboard',
		'Storyboard',
		'#101522',
		[
			text('storyboard-title', 'Board, Ekonte and Animatic', 100, 80, 1080, 48, 700, '#ffffff'),
			...card(0, 'WS', '#3446c7'),
			...card(1, 'MS', '#2f6fb0'),
			...card(2, 'MS', '#e0d6c2'),
			...card(3, 'MCU', '#6b5420'),
			...card(4, 'CU', '#5b3d86'),
			...card(5, 'WS', '#2b6e6b'),
			shape('storyboard-code', 'rect', 100, 350, 640, 230, { fill: '#1d2333', cornerRadius: 16, stroke: { color: '#3446c7', width: 2 } }),
			text('storyboard-html', '<div data-composition-id="showcase">\n  <canvas data-no-timeline></canvas>\n</div>', 130, 380, 590, 22, 400, '#bfe3df'),
			text('storyboard-modes', 'HyperFrames: exact canvas or editable HTML + GSAP', 130, 500, 590, 24, 700, '#ffd166'),
			text('storyboard-end', 'Made with CanvasForge', 800, 380, 400, 44, 700, '#ffffff', { node: { effects: [{ phase: 'in', preset: 'fade', durationMs: 600, delayMs: 800 }] } }),
			text('storyboard-repo', 'github.com/walker-di/canvasforge', 800, 500, 400, 24, 400, '#c9d1e6')
		],
		{
			cutNumber: '6',
			shotSize: 'WS',
			cameraAngle: 'eye',
			cameraMove: 'zoom_in',
			action: 'The six cuts line up as board cards above the HyperFrames project; the camera pushes in on the end title.',
			dialogue: 'Plan it as a storyboard, export it to HyperFrames.',
			sound: 'BGM: resolves and fades out',
			telop: 'Made with CanvasForge',
			reuse: false,
			ux: { stage: 'Adopt', emotion: 'Ready to build', touchpoint: 'Storyboard views and HyperFrames export' }
		},
		{
			transitionIn: { kind: 'flip3d', durationMs: 900 },
			// A subtle push-in (CF-309): from the whole scene to the middle 92 % over the cut.
			camera: { rect: { keyframes: cameraPresetKeyframes('push-in', SHOWCASE_CUT_MS, { scale: 0.92 }) } }
		}
	);
}

/**
 * The six-cut showcase document (1280 x 720, 30 fps, 24 s). Text uses Inter
 * (OFL) from `fonts`; the media are the Studio demo's synthetic picture,
 * green-screen shot, clip, glTF gem and music bed, which the page gives the
 * asset loader by id. The cover is a template (CF-209): `{{headline}}`, the
 * sun bound to `accent` and the masked photo of cut 2 from `photo`.
 */
export function showcaseDocument(fonts: DemoFonts): CFDocument {
	return {
		schemaVersion: '1.0',
		id: SHOWCASE_ID,
		title: 'CanvasForge showcase',
		width: W,
		height: H,
		fps: 30,
		background: '#ffffff',
		fonts: [
			{ family: 'Inter', weight: 400, style: 'normal', assetId: 'inter-400' },
			{ family: 'Inter', weight: 700, style: 'normal', assetId: 'inter-700' }
		],
		assets: showcaseAssets(fonts),
		variables: {
			headline: { type: 'text', default: 'CanvasForge' },
			accent: { type: 'color', default: '#ffb547' },
			photo: { type: 'image', default: DEMO_PHOTO_ASSET }
		},
		scenes: [cover(), media(), data(), depth(), kinetic(), storyboard()],
		audioTracks: [
			{
				id: 'music',
				name: 'Music',
				clips: [{ assetId: DEMO_AUDIO_ASSET, startMs: 0, trimInMs: 0, durationMs: DEMO_AUDIO_DURATION_MS, volume: 0.8, fadeInMs: 2000, fadeOutMs: 3000 }]
			}
		]
	};
}
