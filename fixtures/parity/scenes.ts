/**
 * The 20 golden scenes of the parity suite (CF-407, plan section 2.14): CanvasForge documents drawn by
 * the client (renderer-pixi in Chromium) and by the server (render-server's HyperFrames producer in
 * headless Chrome), compared with SSIM by `tests/parity`.
 *
 * Every document is synthetic and deterministic: shapes and text are written here, the pictures are
 * the Studio's generated PNGs, the video is the Studio's synthetic `demo-video.webm`, the fonts are
 * Inter and Noto Sans JP (both SIL OFL 1.1, from `@fontsource`). Asset bytes are resolved by
 * `tests/parity/assets.ts` from {@link PARITY_ASSET_SOURCES}; this module is DOM- and Node-free, so
 * the browser side imports it too.
 *
 * Times are document milliseconds on the 30 fps frame grid (multiples of 100 ms), so the client's
 * `renderAt(ms)` and the server's still of frame `ms * 30 / 1000` draw the same instant.
 */
import type { AssetRef, CFDocument, EffectRef, Filter, Model3dNode, Node, NodeTransform, Paint, ProceduralNode, Scene, ShapeNode, Stroke, TextNode, TextRun } from '@canvasforge/core';

/** Canvas of every golden document, px. Even (video output) and small (fast software rendering). */
export const PARITY_WIDTH = 480;
export const PARITY_HEIGHT = 270;
export const PARITY_FPS = 30;

/**
 * SSIM gates (plan section 2.14): lossless stills, and frames that went through a video codec.
 *
 * Where the gate is scored: stills (also the `video` scene's, whose asset the server transcodes) on RGB planes. The
 * encoded video checks ({@link PARITY_VIDEO_CHECKS}) on the codec's own yuv420p planes ({@link ParityVideoCheck.ssimDomain}),
 * because 4:2:0 chroma subsampling puts the RGB-plane SSIM of thin saturated text below this gate even when the
 * renderer matches the server bit for bit. Measured on the first Docker run (GitHub run 46931836141), server still
 * against the server's own MP4 frame (same engine, so the codec is the only difference): RGB 0.965 to 0.996 (0.977
 * at 2300 ms, 0.965 at 3800 ms, the orange typewriter text), yuv420p 0.998 to 0.9995 at every frame. The gate value
 * is unchanged; only the domain it is measured in moved to the one the codec works in. The compare step re-measures
 * that codec floor on every run (informational `mp4-codec-floor` rows of the report).
 */
export const IMAGE_GATE = 0.99;
export const VIDEO_GATE = 0.98;

/**
 * Pixel-level limits checked next to SSIM (`tests/parity/ssim.ts` `pixelStats`). SSIM is a mean over every
 * 8 x 8 window, so on these mostly flat frames a missing word (a 40 x 16 px patch) or a +6 shift of one
 * channel still scores above 0.99; these do not average them away. Local client vs server pairs measure
 * at most 0 % / 0.29 / 1.3 (filters); a missing word gives a tile shift of 75 to 150, a +6 red shift a
 * mean shift of about 6 (or a tile shift of 5 on a white frame, where most red is already at 255).
 */
export interface PixelGuard {
	/** Largest share of pixels whose largest channel difference exceeds 16. */
	maxDiffRatio: number;
	/** Largest difference of a channel's mean over the whole frame (0..255). */
	maxMeanShift: number;
	/** Largest difference of a channel's mean over any 16 x 16 window (0..255). */
	maxTileShift: number;
}
/** Lossless stills (and drift against baselines). */
export const IMAGE_PIXEL_GUARD: Readonly<PixelGuard> = Object.freeze({ maxDiffRatio: 0.001, maxMeanShift: 1, maxTileShift: 4 });
/**
 * Frames that went through a video codec: codec noise and 4:2:0 chroma move single pixels, not 16 x 16 means. Always
 * measured on the RGB-decoded frame (BT.709, limited range), also for the YUV-scored video checks: the mean and the
 * 16 x 16 window shift are the colour-matrix and range detectors (a BT.601 / BT.709 or tv / pc mismatch shifts
 * saturated colours by 10 or more but scores about 0.99 in SSIM), so they must not be loosened to make a codec row
 * pass. The codec floor measured on the first Docker run (server still vs server MP4) is at most 3.4 % / 1.24 / 5.3,
 * inside these limits.
 */
export const VIDEO_PIXEL_GUARD: Readonly<PixelGuard> = Object.freeze({ maxDiffRatio: 0.05, maxMeanShift: 2, maxTileShift: 12 });

/** The pixel guard that goes with an SSIM gate. */
export function pixelGuardFor(gate: number): Readonly<PixelGuard> {
	return gate < IMAGE_GATE ? VIDEO_PIXEL_GUARD : IMAGE_PIXEL_GUARD;
}

/** Where an asset's bytes come from (resolved in Node by `tests/parity/assets.ts`). */
export type ParityAssetSource =
	| { from: 'fontsource'; pkg: 'inter' | 'noto-sans-jp'; file: string }
	| { from: 'studio-file'; file: 'demo-video.webm' }
	| { from: 'fixture-file'; file: 'alpha-video.webm' }
	| { from: 'studio-photo' }
	| { from: 'studio-green-screen' };

/** Asset ids shared by the golden documents. */
export const ASSET = {
	inter400: 'inter-400',
	inter700: 'inter-700',
	notoJp: 'noto-jp-400',
	photo: 'photo',
	greenScreen: 'green-screen',
	video: 'video',
	alphaVideo: 'alpha-video'
} as const;

/** Bytes of every non-inline asset, by asset id. */
export const PARITY_ASSET_SOURCES: Readonly<Record<string, ParityAssetSource>> = {
	[ASSET.inter400]: { from: 'fontsource', pkg: 'inter', file: 'inter-latin-400-normal.woff2' },
	[ASSET.inter700]: { from: 'fontsource', pkg: 'inter', file: 'inter-latin-700-normal.woff2' },
	// The `japanese` subset of Noto Sans JP 400: kana, kanji and CJK punctuation (no Latin; Latin runs use Inter).
	[ASSET.notoJp]: { from: 'fontsource', pkg: 'noto-sans-jp', file: 'noto-sans-jp-japanese-400-normal.woff2' },
	[ASSET.photo]: { from: 'studio-photo' },
	[ASSET.greenScreen]: { from: 'studio-green-screen' },
	[ASSET.video]: { from: 'studio-file', file: 'demo-video.webm' },
	// VP9 with an alpha stream (AlphaMode 1), made by scripts/gen-parity-alpha-video.ts.
	[ASSET.alphaVideo]: { from: 'fixture-file', file: 'alpha-video.webm' }
};

/** A frame the parity suite knows the two renderers draw differently, with the reason. */
export interface KnownDifference {
	/** Document times (ms) concerned; all frames of the scene when omitted. */
	frames?: readonly number[];
	/** Why the frames differ and what would fix it. */
	reason: string;
}

/** One golden scene. */
export interface ParityScene {
	/** Stable kebab-case name (file names, report rows). */
	name: string;
	/** What it covers. */
	covers: string;
	document: CFDocument;
	/** Document times (ms) to compare, on the 30 fps grid. */
	frames: readonly number[];
	/** Minimum SSIM. {@link IMAGE_GATE} unless the scene decodes a lossy video asset. */
	gate: number;
	/** Why the gate is not {@link IMAGE_GATE}. */
	gateReason?: string;
	/** Expected-fail rows (`it.fails`): never a silently lowered gate. */
	known?: KnownDifference;
}

/** An encoded video check: the server renders `scene` to `format`; frames at `frames` are compared with the client at {@link VIDEO_GATE}. */
export interface ParityVideoCheck {
	scene: string;
	format: 'mp4' | 'webm';
	frames: readonly number[];
	/**
	 * Where the SSIM gate is scored: `yuv420p` = on the codec's own planes (the MP4 frame's raw planes against the client
	 * still converted with the producer's BT.709 limited-range matrix; Y, U, V weighted 4 : 1 : 1 like FFmpeg). The pixel
	 * guard always runs on the RGB-decoded frame, and the RGB SSIM is still reported. See {@link VIDEO_GATE}.
	 */
	ssimDomain: 'yuv420p';
}

// ------------------------------------------------------------------------------------------- helpers

const identity: NodeTransform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

function at(x: number, y: number, extra: Partial<NodeTransform> = {}): NodeTransform {
	return { ...identity, x, y, ...extra };
}

function base(id: string, x: number, y: number, extra: Partial<NodeTransform> = {}) {
	return { id, visible: true, locked: false, transform: at(x, y, extra), opacity: 1 } as const;
}

function shape(id: string, kind: ShapeNode['shape'], x: number, y: number, w: number, h: number, fill: Paint | undefined, extra: Partial<ShapeNode> = {}): ShapeNode {
	return { ...base(id, x, y), type: 'shape', shape: kind, width: w, height: h, ...(fill !== undefined ? { fill } : {}), ...extra };
}

function path(id: string, x: number, y: number, d: string, fill?: Paint, stroke?: Stroke): Node {
	return { ...base(id, x, y), type: 'path', d, ...(fill !== undefined ? { fill } : {}), ...(stroke ? { stroke } : {}) };
}

interface TextOptions {
	size?: number;
	weight?: 400 | 700;
	family?: string;
	fill?: string;
	align?: 'left' | 'center' | 'right' | 'justify';
	lineHeight?: number;
	letterSpacing?: number;
	runs?: TextRun[];
}

function text(id: string, value: string, x: number, y: number, width: number, options: TextOptions = {}): TextNode {
	return {
		...base(id, x, y),
		type: 'text',
		width,
		autoHeight: true,
		text: value,
		runs: options.runs ?? [],
		paragraph: { align: options.align ?? 'left', lineHeight: options.lineHeight ?? 1.25 },
		base: {
			fontFamily: options.family ?? 'Inter',
			fontSize: options.size ?? 20,
			fontWeight: options.weight ?? 400,
			italic: false,
			fill: options.fill ?? '#ffffff',
			letterSpacing: options.letterSpacing ?? 0
		}
	};
}

function scene(id: string, background: string, children: Node[], extra: Partial<Scene> = {}): Scene {
	return { id, name: id, background, durationMs: 1000, layers: [{ id: `${id}-layer`, name: 'Layer', visible: true, locked: false, opacity: 1, children }], ...extra };
}

const FONT_ASSETS: Record<string, AssetRef> = {
	[ASSET.inter400]: { id: ASSET.inter400, kind: 'font', src: 'asset:inter-400.woff2', mime: 'font/woff2' },
	[ASSET.inter700]: { id: ASSET.inter700, kind: 'font', src: 'asset:inter-700.woff2', mime: 'font/woff2' }
};
const INTER_FONTS: CFDocument['fonts'] = [
	{ family: 'Inter', weight: 400, style: 'normal', assetId: ASSET.inter400 },
	{ family: 'Inter', weight: 700, style: 'normal', assetId: ASSET.inter700 }
];

function document(id: string, scenes: Scene[], extra: Partial<CFDocument> = {}): CFDocument {
	return {
		schemaVersion: '1.0',
		id: `parity-${id}`,
		title: `Parity ${id}`,
		width: PARITY_WIDTH,
		height: PARITY_HEIGHT,
		fps: PARITY_FPS,
		background: '#000000',
		fonts: INTER_FONTS,
		assets: { ...FONT_ASSETS },
		variables: {},
		scenes,
		audioTracks: [],
		...extra
	};
}

/** `doc` with template variables declared (both sides draw their defaults: no template values are passed). */
function withVariables(variables: CFDocument['variables'], doc: CFDocument): CFDocument {
	return { ...doc, variables };
}

function svgAsset(id: string, xml: string): AssetRef {
	return { id, kind: 'svg', src: `data:image/svg+xml,${encodeURIComponent(xml)}`, mime: 'image/svg+xml' };
}

const PHOTO_ASSET: AssetRef = { id: ASSET.photo, kind: 'image', src: 'asset:photo.png', mime: 'image/png', width: 480, height: 300 };
const GREEN_SCREEN_ASSET: AssetRef = { id: ASSET.greenScreen, kind: 'image', src: 'asset:green-screen.png', mime: 'image/png', width: 320, height: 320 };

function image(id: string, assetId: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}): Node {
	return { ...base(id, x, y), type: 'image', assetId, width: w, height: h, fit: 'fill', ...extra } as Node;
}

function model3d(id: string, x: number, y: number, size: number, extra: Partial<Model3dNode>): Model3dNode {
	return {
		...base(id, x, y),
		type: 'model3d',
		width: size,
		height: size,
		source: { kind: 'primitive', shape: 'cube' },
		rotX: 0,
		rotY: 0,
		rotZ: 0,
		camera: { fov: 35, distance: 4 },
		environment: 'room',
		...extra
	};
}

function procedural(id: string, preset: ProceduralNode['preset'], x: number, y: number, w: number, h: number, seed: number, params: ProceduralNode['params'], effects?: EffectRef[]): ProceduralNode {
	return { ...base(id, x, y), type: 'procedural', width: w, height: h, preset, seed, params, ...(effects ? { effects } : {}) };
}

/** Two contrasting panels with text, so a transition between them shows every pixel of its mask or warp. */
function transitionPanel(id: string, background: string, accent: string, label: string, extra: Partial<Scene> = {}): Scene {
	return scene(
		id,
		background,
		[
			shape(`${id}-band`, 'rect', 0, 180, 480, 90, accent),
			shape(`${id}-dot`, 'ellipse', 340, 40, 100, 100, '#ffffff', { opacity: 0.85 }),
			shape(`${id}-bar`, 'rect', 30, 50, 260, 24, '#000000', { opacity: 0.35, cornerRadius: 12 }),
			text(`${id}-label`, label, 30, 100, 300, { size: 36, weight: 700 })
		],
		extra
	);
}

// ------------------------------------------------------------------------------------------- scenes

const SVG_VECTOR =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
	'<path d="M32 4C44 14 46 30 42 44H22C18 30 20 14 32 4Z" fill="#e8ecf8"/>' +
	'<circle cx="32" cy="24" r="6" fill="#3446c7"/>' +
	'<path d="M22 36L12 48L22 46Z M42 36L52 48L42 46Z" fill="#e0533d"/>' +
	'<path d="M26 46H38L35 58H29Z" fill="#ffb547"/></svg>';
/** Gradients, a group transform and a stroke dash: outside the vector subset, so drawn as a texture. No SVG text (system fonts differ by machine). */
const SVG_TEXTURE =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">' +
	'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#06d6a0"/><stop offset="1" stop-color="#118ab2"/></linearGradient></defs>' +
	'<rect x="4" y="4" width="112" height="72" rx="16" fill="url(#g)"/>' +
	'<g transform="rotate(-12 60 40)"><rect x="30" y="28" width="60" height="24" rx="6" fill="#ffffff" fill-opacity="0.8" stroke="#073b4c" stroke-width="3" stroke-dasharray="6 4"/></g></svg>';

const RICH = 'Rich text mixes bold words, bigger words, coloured words, underlined and struck words, and highlighted words in one paragraph.';

/** A style run over the first occurrence of `part` in `value`. */
function runOf(value: string, part: string, style: TextRun['style']): TextRun {
	const start = value.indexOf(part);
	if (start < 0) throw new Error(`no ${JSON.stringify(part)} in the text`);
	return { start, end: start + part.length, style };
}

/** The 20 golden scenes. */
export const PARITY_SCENES: readonly ParityScene[] = [
	{
		name: 'shapes',
		covers: 'rect, rounded rect, ellipse, polygon, star; solid fills, strokes and joins (a dashed stroke too, which renderer-pixi draws solid on both sides for now); node rotation and skew; a colour variable binding that wins over a stale literal fill',
		document: withVariables({ accent: { type: 'color', default: '#fca311' } }, document('shapes', [
			scene('s', '#14213d', [
				// The literal fill is stale on purpose: the `accent` binding (default #fca311) must win on both sides.
					shape('rect', 'rect', 20, 20, 120, 80, '#ff00ff', { colorVars: { fill: 'accent' } }),
				shape('rounded', 'rect', 160, 20, 120, 80, '#e5e5e5', { cornerRadius: 18, stroke: { color: '#d62828', width: 4 } }),
				shape('ellipse', 'ellipse', 300, 20, 150, 80, '#2a9d8f', { stroke: { color: '#ffffff', width: 3, dash: [10, 6] } }),
				{ ...shape('polygon', 'polygon', 40, 130, 110, 110, '#e76f51'), points: 6 },
				{ ...shape('star', 'star', 175, 130, 120, 120, '#ffd166', { stroke: { color: '#6a4c93', width: 5, join: 'round' } }), points: 5, innerRatio: 0.45 },
				shape('rotated', 'rect', 380, 190, 80, 50, '#8ecae6', { transform: at(380, 190, { rotation: 25, anchorX: 0.5, anchorY: 0.5, skewX: 10 }) })
			])
		])),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'paths',
		covers: 'SVG path data: cubic and quadratic curves, arcs, compound paths (even-odd hole), open strokes with round and butt caps',
		document: document('paths', [
			scene('s', '#f1faee', [
				path('wave', 20, 40, 'M0 30 C40 -10 80 70 120 30 S200 -10 240 30 S320 70 360 30', undefined, { color: '#e63946', width: 8, cap: 'round', join: 'round' }),
				path('quad', 20, 120, 'M0 40 Q60 -20 120 40 T240 40', undefined, { color: '#457b9d', width: 5, cap: 'butt' }),
				path('blob', 280, 100, 'M60 0 C100 0 120 40 110 80 C100 120 40 130 15 100 C-10 70 20 0 60 0 Z', '#1d3557', { color: '#a8dadc', width: 4 }),
				path('ring', 30, 180, 'M40 0 A40 40 0 1 1 39.9 0 Z M40 20 A20 20 0 1 0 40.1 20 Z', '#2a9d8f'),
				path('zigzag', 140, 190, 'M0 40 L30 0 L60 40 L90 0 L120 40', undefined, { color: '#f4a261', width: 6, join: 'miter' })
			])
		]),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'gradients',
		covers: 'linear gradients at several angles and stop counts, radial gradients, gradient fills on ellipse, star and path',
		document: document('gradients', [
			scene('s', '#0b090a', [
				shape('linear-0', 'rect', 10, 10, 220, 70, { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#f72585' }, { offset: 1, color: '#4cc9f0' }] }),
				shape('linear-90', 'rect', 250, 10, 220, 70, { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#ffbe0b' }, { offset: 0.5, color: '#fb5607' }, { offset: 1, color: '#3a0ca3' }] }),
				shape('linear-45', 'rect', 10, 95, 220, 70, { type: 'linear', angle: 45, stops: [{ offset: 0, color: '#06d6a0' }, { offset: 0.3, color: '#118ab2' }, { offset: 1, color: '#073b4c' }] }, { cornerRadius: 20 }),
				shape('radial', 'ellipse', 250, 90, 120, 120, { type: 'radial', stops: [{ offset: 0, color: '#ffffff' }, { offset: 0.6, color: '#ff006e' }, { offset: 1, color: '#3a0ca3' }] }),
				{ ...shape('star', 'star', 380, 100, 90, 90, { type: 'radial', stops: [{ offset: 0, color: '#ffe066' }, { offset: 1, color: '#f77f00' }] }), points: 7, innerRatio: 0.5 },
				path('leaf', 20, 180, 'M0 40 C40 -20 160 -20 200 40 C160 100 40 100 0 40 Z', { type: 'linear', angle: 120, stops: [{ offset: 0, color: '#80ed99' }, { offset: 1, color: '#22577a' }] })
			])
		]),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'image-crop',
		covers: 'raster image: fill / contain / cover fits, normalized crop rects, tint, opacity, rotation; an image variable drawn with its default asset',
		document: document(
			'image-crop',
			[
				scene('s', '#202020', [
					image('fill', '', 10, 10, 150, 100, { assetId: { var: 'picture' } }),
					image('contain', ASSET.photo, 170, 10, 140, 120, { fit: 'contain' }),
					image('cover', ASSET.photo, 320, 10, 150, 120, { fit: 'cover' }),
					image('crop', ASSET.photo, 10, 140, 150, 120, { fit: 'cover', crop: { x: 0.2, y: 0.1, w: 0.5, h: 0.6 } }),
					image('tint', ASSET.photo, 170, 150, 140, 90, { tint: '#ff8fa3' }),
					{ ...image('turned', ASSET.photo, 390, 200, 120, 80, { crop: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }), opacity: 0.8, transform: at(390, 200, { rotation: -15, anchorX: 0.5, anchorY: 0.5 }) }
				])
			],
			{ assets: { ...FONT_ASSETS, [ASSET.photo]: PHOTO_ASSET }, variables: { picture: { type: 'image', default: ASSET.photo } } }
		),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'text-latin',
		covers: 'Inter 400 / 700: left, center, right and justified paragraphs, wrapping, line height, letter spacing; a text variable placeholder drawn with its default',
		document: withVariables({ digits: { type: 'text', default: '0123' } }, document('text-latin', [
			scene('s', '#ffffff', [
				text('left', 'The quick brown fox jumps over the lazy dog, twice.', 16, 12, 210, { size: 18, fill: '#111111' }),
				text('center', 'Centered headline', 250, 12, 214, { size: 26, weight: 700, align: 'center', fill: '#1d3557' }),
				text('right', 'Right aligned text wraps onto a second line here.', 250, 80, 214, { size: 16, align: 'right', fill: '#6a040f' }),
				text('justify', 'Justified paragraphs stretch the spaces between words so that every line but the last fills the box exactly.', 16, 100, 220, { size: 15, align: 'justify', lineHeight: 1.4, fill: '#264653' }),
				text('spaced', 'LETTER SPACING', 250, 170, 220, { size: 20, weight: 700, letterSpacing: 4, fill: '#e76f51' }),
				text('big', 'Ag {{ digits }}', 250, 205, 220, { size: 44, weight: 700, fill: '#2a9d8f' })
			])
		])),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'text-japanese',
		covers: 'Noto Sans JP: kana and kanji wrapping by grapheme with the kinsoku rules (no line starting with 。、」), centred and right-aligned Japanese',
		document: document(
			'text-japanese',
			[
				scene('s', '#fefae0', [
					text('para', '吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所で泣いていた事だけは記憶している。', 16, 14, 220, {
						family: 'Noto Sans JP',
						size: 18,
						fill: '#283618',
						lineHeight: 1.5
					}),
					text('title', '「日本語」の見出し', 250, 20, 220, { family: 'Noto Sans JP', size: 26, fill: '#bc6c25', align: 'center' }),
					text('right', '右寄せの段落、禁則処理。', 250, 90, 160, { family: 'Noto Sans JP', size: 20, fill: '#606c38', align: 'right' })
				])
			],
			{
				fonts: [...INTER_FONTS, { family: 'Noto Sans JP', weight: 400, style: 'normal', assetId: ASSET.notoJp }],
				assets: { ...FONT_ASSETS, [ASSET.notoJp]: { id: ASSET.notoJp, kind: 'font', src: 'asset:noto-jp-400.woff2', mime: 'font/woff2' } }
			}
		),
		frames: [0],
		gate: IMAGE_GATE
	},
	(() => {
		// Latin runs in Inter, Japanese runs in Noto Sans JP, in one paragraph.
		const value = 'CanvasForge は デザインと動画 の editor です。Pixi と HyperFrames で同じ絵を描きます。';
		const runs: TextRun[] = [];
		const re = /[　-ヿ一-鿿]+/gu;
		for (let match = re.exec(value); match; match = re.exec(value)) runs.push({ start: match.index, end: match.index + match[0].length, style: { fontFamily: 'Noto Sans JP', fontWeight: 400 } });
		return {
			name: 'text-mixed',
			covers: 'mixed-script paragraph: Latin runs in Inter, Japanese runs in Noto Sans JP, wrapping across script boundaries',
			document: document(
				'text-mixed',
				[scene('s', '#1b263b', [text('mixed', value, 20, 20, 300, { size: 22, weight: 700, fill: '#e0e1dd', runs, lineHeight: 1.45 }), shape('rule', 'rect', 20, 230, 440, 4, '#778da9')])],
				{
					fonts: [...INTER_FONTS, { family: 'Noto Sans JP', weight: 400, style: 'normal', assetId: ASSET.notoJp }],
					assets: { ...FONT_ASSETS, [ASSET.notoJp]: { id: ASSET.notoJp, kind: 'font', src: 'asset:noto-jp-400.woff2', mime: 'font/woff2' } }
				}
			),
			frames: [0],
			gate: IMAGE_GATE
		} satisfies ParityScene;
	})(),
	{
		name: 'rich-text',
		covers: 'style runs: weight, size, colour, underline, strike-through, run background, letter spacing inside one paragraph',
		document: document('rich-text', [
			scene('s', '#f8f9fa', [
				text('rich', RICH, 20, 20, 300, {
					size: 20,
					fill: '#212529',
					lineHeight: 1.4,
					runs: [
						runOf(RICH, 'bold words', { fontWeight: 700 }),
						runOf(RICH, 'bigger words', { fontSize: 28 }),
						runOf(RICH, 'coloured words', { fill: '#d62828' }),
						runOf(RICH, 'underlined', { underline: true, fill: '#1d4ed8' }),
						runOf(RICH, 'struck words', { strike: true }),
						runOf(RICH, 'highlighted words', { background: '#ffd166', fontWeight: 700 })
					]
				}),
				text('caption', 'SMALL CAPS LINE', 340, 30, 130, { size: 12, weight: 700, letterSpacing: 2, fill: '#6c757d', runs: [runOf('SMALL CAPS LINE', 'CAPS', { fill: '#e63946' })] })
			])
		]),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'filters',
		covers: 'node filters: blur (animated strength), colour adjust, colour matrix, drop shadow, and a chain of all three',
		document: document('filters', [
			scene('s', '#e9ecef', [
				shape('blur', 'ellipse', 20, 20, 120, 90, '#7209b7', { filters: [{ type: 'blur', strength: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 8 }] } }] }),
				shape('color', 'rect', 170, 20, 120, 90, { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#f72585' }, { offset: 1, color: '#4cc9f0' }] }, { filters: [{ type: 'color', hue: 60, saturation: 0.5, brightness: 1.1, contrast: 1.2 }] }),
				shape('matrix', 'rect', 320, 20, 140, 90, '#ff9f1c', {
					cornerRadius: 12,
					filters: [{ type: 'color_matrix', matrix: [0.393, 0.769, 0.189, 0, 0, 0.349, 0.686, 0.168, 0, 0, 0.272, 0.534, 0.131, 0, 0, 0, 0, 0, 1, 0] } as Filter]
				}),
				shape('shadow', 'rect', 30, 150, 140, 80, '#2ec4b6', { cornerRadius: 16, filters: [{ type: 'drop_shadow', color: '#000000', alpha: 0.6, blur: 6, offsetX: 8, offsetY: 10 }] }),
				{
					...shape('chain', 'star', 240, 140, 110, 110, { type: 'radial', stops: [{ offset: 0, color: '#ffe08a' }, { offset: 1, color: '#ff7a59' }] }),
					points: 5,
					innerRatio: 0.5,
					filters: [{ type: 'blur', strength: 2 }, { type: 'color', hue: -25, saturation: 0.4, brightness: 1.05 }, { type: 'drop_shadow', color: '#1d3557', alpha: 0.5, blur: 4, offsetX: 6, offsetY: 6 }]
				}
			])
		]),
		frames: [0, 500],
		gate: IMAGE_GATE
	},
	{
		name: 'chroma-mask',
		covers: 'chroma key on a generated green-screen picture, a picture masked by a star, an inverse ellipse mask on a shape',
		document: document(
			'chroma-mask',
			[
				scene('s', '#3d405b', [
					shape('stripes', 'rect', 0, 0, 480, 270, { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#81b29a' }, { offset: 1, color: '#f2cc8f' }] }),
					image('keyed', ASSET.greenScreen, 10, 10, 200, 200, { filters: [{ type: 'chroma_key', color: '#22b24c', similarity: 0.14, smoothness: 0.08, spill: 0.12 }] }),
					image('masked', ASSET.photo, 220, 20, 240, 150, { fit: 'cover', mask: { nodeId: 'star-mask' } }),
					{ ...shape('star-mask', 'star', 260, 10, 170, 170, '#ffffff'), points: 5, innerRatio: 0.5 },
					shape('punched', 'rect', 240, 190, 220, 70, '#e07a5f', { cornerRadius: 10, mask: { nodeId: 'hole', inverse: true } }),
					shape('hole', 'ellipse', 320, 200, 60, 50, '#ffffff')
				])
			],
			{ assets: { ...FONT_ASSETS, [ASSET.photo]: PHOTO_ASSET, [ASSET.greenScreen]: GREEN_SCREEN_ASSET } }
		),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'svg-import',
		covers: 'SVG assets: vector mode, vector mode with recolour, texture mode (gradient, group transform and dash outside the vector subset)',
		document: document(
			'svg-import',
			[
				scene('s', '#22223b', [
					{ ...base('vector', 20, 30), type: 'svg', assetId: 'icon', mode: 'vector', width: 140, height: 140 },
					{ ...base('recolor', 170, 30), type: 'svg', assetId: 'icon', mode: 'vector', width: 140, height: 140, recolor: { '#e8ecf8': '#ffd166', '#e0533d': '#06d6a0' } },
					{ ...base('texture', 320, 60), type: 'svg', assetId: 'card', mode: 'texture', width: 150, height: 100 },
					{ ...base('texture-turned', 300, 180, { rotation: 10, anchorX: 0.5, anchorY: 0.5 }), type: 'svg', assetId: 'card', mode: 'texture', width: 120, height: 80 }
				] as Node[])
			],
			{ assets: { ...FONT_ASSETS, icon: svgAsset('icon', SVG_VECTOR), card: svgAsset('card', SVG_TEXTURE) } }
		),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'groups-blend',
		covers: 'nested groups with transforms and opacity, layer opacity, hidden layer, a guide layer (never drawn), blend modes multiply / screen / add / overlay',
		document: document('groups-blend', [
			{
				...scene('s', '#ffffff', []),
				layers: [
					{
						id: 'back',
						name: 'Back',
						visible: true,
						locked: false,
						opacity: 1,
						children: [shape('field', 'rect', 0, 0, 480, 270, { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#ffbe0b' }, { offset: 1, color: '#3a86ff' }] })]
					},
					{ id: 'hidden', name: 'Hidden', visible: false, locked: false, opacity: 1, children: [shape('never', 'rect', 0, 0, 480, 270, '#ff0000')] },
					{
						id: 'front',
						name: 'Front',
						visible: true,
						locked: false,
						opacity: 0.9,
						children: [
							{
								...base('outer', 60, 40, { rotation: 8, scaleX: 1.1, scaleY: 0.9 }),
								opacity: 0.85,
								type: 'group',
								children: [
									shape('g-rect', 'rect', 0, 0, 120, 90, '#8338ec'),
									{ ...base('inner', 70, 50, { rotation: -20 }), type: 'group', opacity: 0.7, children: [shape('g-ellipse', 'ellipse', 0, 0, 90, 70, '#ff006e')] } as Node
								]
							} as Node,
							shape('multiply', 'ellipse', 250, 20, 100, 100, '#06d6a0', { blendMode: 'multiply' }),
							shape('screen', 'ellipse', 330, 20, 100, 100, '#ef476f', { blendMode: 'screen' }),
							shape('add', 'ellipse', 250, 140, 100, 100, '#118ab2', { blendMode: 'add' }),
							shape('overlay', 'ellipse', 330, 140, 100, 100, '#073b4c', { blendMode: 'overlay' })
						]
					},
					{
						// Never drawn: the client hides it with renderer-pixi's `hideGuides`, the server's HyperFrames export skips it (separate code).
						id: 'guides',
						name: 'Guides',
						role: 'guide',
						visible: true,
						locked: false,
						opacity: 1,
						children: [shape('guide-frame', 'rect', 10, 10, 460, 250, { type: 'linear', angle: 45, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#00ff00' }] }, { opacity: 0.6, stroke: { color: '#0000ff', width: 6 } })]
					}
				]
			}
		]),
		frames: [0],
		gate: IMAGE_GATE
	},
	{
		name: 'motion',
		covers: 'keyframed x / y / rotation / scale / opacity with linear, eased and cubic-bezier easings; all nine effect presets in every phase core draws them in (in: fade, slide_up, zoom, spin, typewriter, bounce; loop: fade, spin, float, pulse, orbit; out: fade, slide_up, zoom, spin), at several times',
		document: document('motion', [
			scene(
				's',
				'#0d1b2a',
				[
					shape('mover', 'rect', 20, 30, 70, 70, '#e0e1dd', {
						cornerRadius: 10,
						transform: {
							...at(20, 30, { anchorX: 0.5, anchorY: 0.5 }),
							x: { keyframes: [{ atMs: 0, value: 60, easing: 'ease_in_out' }, { atMs: 1500, value: 420 }] },
							rotation: { keyframes: [{ atMs: 0, value: 0, easing: { cubicBezier: [0.2, 0.8, 0.2, 1] } }, { atMs: 1500, value: 270 }] }
						}
					}),
					shape('scaler', 'ellipse', 100, 140, 80, 80, '#f4a261', {
						transform: { ...at(140, 180, { anchorX: 0.5, anchorY: 0.5 }), scaleX: { keyframes: [{ atMs: 0, value: 0.4, easing: 'ease_out' }, { atMs: 1200, value: 1.6 }] }, scaleY: { keyframes: [{ atMs: 0, value: 0.4 }, { atMs: 1200, value: 1.2, easing: 'ease_in' }] } },
						opacity: { keyframes: [{ atMs: 0, value: 0.2 }, { atMs: 1000, value: 1 }] }
					}),
					{ ...text('slide', 'Slide up', 260, 130, 200, { size: 28, weight: 700, fill: '#fca311' }), effects: [{ phase: 'in', preset: 'slide_up', durationMs: 600 }] },
					{ ...shape('pulse', 'star', 380, 180, 70, 70, '#e63946'), points: 5, innerRatio: 0.45, transform: at(380, 180, { anchorX: 0.5, anchorY: 0.5 }), effects: [{ phase: 'loop', preset: 'pulse', durationMs: 800, amount: 0.2 }] },
					{ ...shape('leaver', 'rect', 260, 210, 100, 30, '#a8dadc'), effects: [{ phase: 'out', preset: 'fade', durationMs: 500 }] }
				],
				{ durationMs: 2000 }
			),
			// Every other preset / phase pair core draws (EFFECT_PHASE_PRESETS). `typewriter` is its own text path: core
			// `visibleChars` truncates the laid-out runs, which the exported project must reproduce on the server.
			scene(
				'fx',
				'#1b263b',
				[
					{ ...text('typed', 'Typewriter: one letter at a time.', 20, 14, 440, { size: 24, weight: 700, fill: '#fca311' }), effects: [{ phase: 'in', preset: 'typewriter', durationMs: 1200 }] },
					{ ...shape('zoom-in', 'rect', 20, 70, 70, 70, '#e0e1dd', { cornerRadius: 8, transform: at(20, 70, { anchorX: 0.5, anchorY: 0.5 }) }), effects: [{ phase: 'in', preset: 'zoom', durationMs: 600 }] },
					{ ...shape('spin-in', 'star', 110, 70, 70, 70, '#e63946', { transform: at(110, 70, { anchorX: 0.5, anchorY: 0.5 }) }), points: 5, innerRatio: 0.45, effects: [{ phase: 'in', preset: 'spin', durationMs: 600 }] },
					{ ...shape('bounce-in', 'ellipse', 200, 70, 70, 70, '#2a9d8f'), effects: [{ phase: 'in', preset: 'bounce', durationMs: 800 }] },
					{ ...shape('fade-in', 'rect', 290, 70, 70, 70, '#8338ec'), effects: [{ phase: 'in', preset: 'fade', durationMs: 900 }] },
					{ ...shape('float', 'polygon', 380, 70, 70, 70, '#ffd166'), points: 6, effects: [{ phase: 'loop', preset: 'float', durationMs: 1000, amount: 12 }] },
					{ ...shape('orbit', 'ellipse', 30, 170, 50, 50, '#06d6a0'), effects: [{ phase: 'loop', preset: 'orbit', durationMs: 1000, amount: 14 }] },
					{ ...shape('spin-loop', 'rect', 110, 165, 60, 60, '#ef476f', { transform: at(110, 165, { anchorX: 0.5, anchorY: 0.5 }) }), effects: [{ phase: 'loop', preset: 'spin', durationMs: 2000 }] },
					{ ...shape('fade-loop', 'ellipse', 190, 165, 60, 60, '#118ab2'), effects: [{ phase: 'loop', preset: 'fade', durationMs: 1000, amount: 0.8 }] },
					{ ...shape('zoom-out', 'rect', 270, 165, 60, 60, '#f4a261', { transform: at(270, 165, { anchorX: 0.5, anchorY: 0.5 }) }), effects: [{ phase: 'out', preset: 'zoom', durationMs: 500 }] },
					{ ...shape('spin-out', 'star', 345, 160, 60, 60, '#9d4edd', { transform: at(345, 160, { anchorX: 0.5, anchorY: 0.5 }) }), points: 4, innerRatio: 0.4, effects: [{ phase: 'out', preset: 'spin', durationMs: 500 }] },
					{ ...text('slide-out', 'Bye', 410, 175, 60, { size: 26, weight: 700, fill: '#a8dadc' }), effects: [{ phase: 'out', preset: 'slide_up', durationMs: 500 }] }
				],
				{ durationMs: 2000 }
			)
		]),
		frames: [0, 300, 700, 1200, 1800, 2300, 2700, 3200, 3800],
		gate: IMAGE_GATE
	},
	{
		name: 'transitions-2d',
		covers: '2D transitions over the tail of the outgoing scene: crossfade, slide (left, up, down), wipe (diagonal, right), zoom; crossfade, slide, wipe and zoom each mid-way and near the end',
		document: document('transitions-2d', [
			transitionPanel('a', '#264653', '#2a9d8f', 'Scene A'),
			transitionPanel('b', '#e9c46a', '#f4a261', 'Scene B', { transitionIn: { kind: 'crossfade', durationMs: 600 } }),
			transitionPanel('c', '#e76f51', '#9d0208', 'Scene C', { transitionIn: { kind: 'slide', direction: 'left', durationMs: 600 } }),
			transitionPanel('d', '#3a0ca3', '#4361ee', 'Scene D', { transitionIn: { kind: 'wipe', direction: 'diagonal', durationMs: 600 } }),
			transitionPanel('e', '#003049', '#fcbf49', 'Scene E', { transitionIn: { kind: 'zoom', durationMs: 600 } }),
			transitionPanel('f', '#6a040f', '#ffba08', 'Scene F', { transitionIn: { kind: 'slide', direction: 'up', durationMs: 600 } }),
			transitionPanel('g', '#2d6a4f', '#b7e4c7', 'Scene G', { transitionIn: { kind: 'wipe', direction: 'right', durationMs: 600 } }),
			transitionPanel('h', '#22223b', '#c9ada7', 'Scene H', { transitionIn: { kind: 'slide', direction: 'down', durationMs: 600 } })
		]),
		// Linear progress 0.5 and 0.83 of crossfade, slide (left), wipe (diagonal) and zoom; then slide up 0.5, wipe right 0.83, slide down 0.5.
		frames: [700, 900, 1700, 1900, 2700, 2900, 3700, 3900, 4700, 5900, 6700],
		gate: IMAGE_GATE
	},
	{
		name: 'transitions-2d-b',
		covers: '2D transitions: iris and glitch (quantised seeded steps) mid-way and near the end, fade through a colour a third and two thirds in, a hard cut',
		document: document('transitions-2d-b', [
			transitionPanel('a', '#1b4332', '#52b788', 'Iris'),
			transitionPanel('b', '#f8f9fa', '#adb5bd', 'Glitch', { transitionIn: { kind: 'iris', durationMs: 600 } }),
			transitionPanel('c', '#7b2cbf', '#e0aaff', 'Fade', { transitionIn: { kind: 'glitch', durationMs: 600 } }),
			transitionPanel('d', '#bc4749', '#f2e8cf', 'Cut', { transitionIn: { kind: 'fade_color', color: '#ffffff', durationMs: 600 } }),
			transitionPanel('e', '#000000', '#ffffff', 'End', { transitionIn: { kind: 'cut' } })
		]),
		frames: [700, 900, 1700, 1900, 2600, 2800, 4000],
		gate: IMAGE_GATE
	},
	{
		name: 'transitions-3d',
		covers: '3D transitions (perspective mesh): cube, flip, door, at two progress values each',
		document: document('transitions-3d', [
			transitionPanel('a', '#0077b6', '#90e0ef', 'Cube'),
			transitionPanel('b', '#d00000', '#ffba08', 'Flip', { transitionIn: { kind: 'cube3d', durationMs: 600 } }),
			transitionPanel('c', '#2b9348', '#aacc00', 'Door', { transitionIn: { kind: 'flip3d', durationMs: 600 } }),
			transitionPanel('d', '#5a189a', '#ff9e00', 'End', { transitionIn: { kind: 'door3d', durationMs: 600 } })
		]),
		frames: [600, 800, 1600, 1800, 2600, 2800],
		gate: IMAGE_GATE
	},
	{
		name: 'camera',
		covers: 'scene camera (virtual crop) keyframed from the whole scene to a push-in on the right half',
		document: document('camera', [
			scene(
				's',
				'#2b2d42',
				[
					shape('grid-a', 'rect', 0, 0, 240, 135, '#8d99ae'),
					shape('grid-b', 'rect', 240, 135, 240, 135, '#8d99ae'),
					shape('target', 'ellipse', 300, 60, 120, 120, '#ef233c', { stroke: { color: '#edf2f4', width: 6 } }),
					text('label', 'Camera', 30, 180, 200, { size: 30, weight: 700, fill: '#edf2f4' })
				],
				{ durationMs: 1500, camera: { rect: { keyframes: [{ atMs: 0, value: { x: 0, y: 0, w: 1, h: 1 }, easing: 'ease_in_out' }, { atMs: 1500, value: { x: 0.45, y: 0.1, w: 0.5, h: 0.5 } }] } } }
			)
		]),
		frames: [0, 700, 1400],
		gate: IMAGE_GATE
	},
	{
		name: 'video',
		covers: 'video node (synthetic VP9 WebM) with crop, trim, playback rate, loop and a drop shadow, decoded frame-exact; a VP9 WebM with an alpha channel (soft edges, half-transparent areas) over stripes, which the server decodes with libvpx and transcodes keeping the alpha',
		document: document(
			'video',
			[
				scene(
					's',
					'#111111',
					[
						{
							...base('clip', 20, 20),
							type: 'video',
							assetId: ASSET.video,
							width: 280,
							height: 158,
							trimInMs: 500,
							playbackRate: 1,
							loop: true,
							volume: 1,
							muted: true,
							filters: [{ type: 'drop_shadow', color: '#000000', alpha: 0.5, blur: 6, offsetX: 0, offsetY: 6 }]
						},
						{
							...base('cropped', 320, 40),
							type: 'video',
							assetId: ASSET.video,
							width: 140,
							height: 140,
							crop: { x: 0.25, y: 0, w: 0.5, h: 1 },
							trimInMs: 0,
							playbackRate: 2,
							loop: true,
							volume: 1,
							muted: true
						},
						text('label', 'Video', 20, 210, 200, { size: 28, weight: 700 }),
						shape('stripes', 'rect', 300, 184, 180, 86, {
							type: 'linear',
							angle: 0,
							stops: [0, 0.2, 0.4, 0.6, 0.8].flatMap((offset, i) => [
								{ offset, color: i % 2 ? '#f1faee' : '#1d3557' },
								{ offset: offset + 0.2, color: i % 2 ? '#f1faee' : '#1d3557' }
							])
						}),
						{
							...base('alpha', 318, 186),
							type: 'video',
							assetId: ASSET.alphaVideo,
							width: 144,
							height: 81,
							trimInMs: 0,
							playbackRate: 1,
							loop: true,
							volume: 1,
							muted: true
						}
					] as Node[],
					{ durationMs: 2000 }
				)
			],
			{
				assets: {
					...FONT_ASSETS,
					[ASSET.video]: { id: ASSET.video, kind: 'video', src: 'asset:video.webm', mime: 'video/webm', width: 480, height: 270, durationMs: 3000, hasAudio: false },
					[ASSET.alphaVideo]: { id: ASSET.alphaVideo, kind: 'video', src: 'asset:alpha-video.webm', mime: 'video/webm', width: 192, height: 108, durationMs: 2000, hasAudio: false }
				}
			}
		),
		frames: [0, 500, 1100, 1900],
		gate: VIDEO_GATE,
		gateReason: 'the server transcodes every video asset to VP9 WebM at the output fps (S3) before drawing it, so its decoded pixels went through one more lossy encode than the client'
	},
	{
		name: 'model3d',
		covers: 'all four model3d primitives (cube, torus, crystal, and the phone mockup: a group with a second, unlit screen material) through the shared Three.js bridge: room environment, material colour, metalness, wireframe, auto spin, keyframed rotation',
		document: document('model3d', [
			scene(
				's',
				'#1d3557',
				[
					model3d('cube', 0, 75, 120, { rotX: 25, rotY: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 90 }] }, material: { color: '#e63946', metalness: 0.2, roughness: 0.5 } }),
					model3d('torus', 120, 75, 120, { source: { kind: 'primitive', shape: 'torus' }, rotX: 60, autoSpin: { axis: 'y', degPerSec: 90 }, material: { color: '#f1faee', metalness: 0.6, roughness: 0.3 } }),
					model3d('crystal', 240, 75, 120, { source: { kind: 'primitive', shape: 'crystal' }, rotY: 30, material: { color: '#a8dadc', wireframe: true } }),
					model3d('mockup', 360, 35, 120, {
						height: 200,
						source: { kind: 'primitive', shape: 'mockup' },
						rotY: { keyframes: [{ atMs: 0, value: -35 }, { atMs: 1000, value: 35 }] },
						material: { color: '#457b9d', metalness: 0.3, roughness: 0.4 }
					})
				],
				{ durationMs: 1000 }
			)
		]),
		frames: [0, 500],
		gate: IMAGE_GATE
	},
	{
		name: 'procedural',
		covers: 'procedural nodes: bar chart growing in (Inter labels), seeded particles, synthetic spectrum (bars and mirror), at several times',
		document: document('procedural', [
			scene(
				's',
				'#101522',
				[
					procedural('chart', 'bar-chart', 10, 10, 220, 150, 7, {
						values: '3, 5, 4, 7, 6',
						labels: 'A, B, C, D, E',
						colors: '#4f6bed, #22b8a7, #f2a93b, #e2557a',
						growMs: 800,
						staggerMs: 100,
						font: 'Inter',
						labelColor: '#ffffff',
						labelSize: 14
					}),
					procedural('particles', 'particles', 250, 10, 220, 150, 42, { count: 300, emitter: 'point', speed: 80, gravity: 40, lifetimeMs: 1500, size: 3, colors: '#ffffff, #9fb4ff, #ffd08a' }),
					procedural('spectrum', 'spectrum', 10, 175, 220, 85, 3, { bars: 32, shape: 'bars', colors: '#06d6a0, #118ab2', gap: 0.2, radius: 2 }),
					procedural('mirror', 'spectrum', 250, 175, 220, 85, 9, { bars: 24, shape: 'mirror', colors: '#ff006e, #fb5607, #ffbe0b' })
				],
				{ durationMs: 2000 }
			)
		]),
		frames: [300, 1000, 1700],
		gate: IMAGE_GATE
	}
];

/** The encoded video check (server MP4 vs client stills, {@link VIDEO_GATE}). Docker only: it needs FFmpeg. */
export const PARITY_VIDEO_CHECKS: readonly ParityVideoCheck[] = [{ scene: 'motion', format: 'mp4', frames: [0, 300, 700, 1200, 1800, 2300, 3800], ssimDomain: 'yuv420p' }];

/** File stem of one compared frame: `<scene>@<ms>`. */
export function frameStem(scene: string, ms: number): string {
	return `${scene}@${String(ms).padStart(5, '0')}`;
}

/** Whether `ms` of `scene` is listed as a known difference. */
export function isKnownDifference(scene: ParityScene, ms: number): boolean {
	return scene.known !== undefined && (scene.known.frames === undefined || scene.known.frames.includes(ms));
}
