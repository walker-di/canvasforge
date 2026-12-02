// Default elements of the Elements panel (CF-208): pure node factories, sized and coloured for the
// scene they go into. The editor inserts them (`Editor.insertElement`) as one undoable step.
import {
	defaultProceduralParams,
	parseHexColor,
	seedFromString,
	type AudioNode,
	type CFDocument,
	type ImageNode,
	type Node,
	type VideoNode,
	type NodeTransform,
	type PathNode,
	type ProceduralNode,
	type ShapeNode,
	type TextNode
} from '@canvasforge/core';

/**
 * Element kinds the Elements panel inserts without a file. Lines and arrows
 * are `path` nodes; `chart`, `particles` and `spectrum` are procedural nodes
 * (CF-307: presets `bar-chart`, `particles`, `spectrum`).
 */
export const ELEMENT_KINDS = ['rect', 'ellipse', 'polygon', 'star', 'line', 'arrow', 'text', 'chart', 'particles', 'spectrum'] as const;
/** The procedural element kinds and the preset each inserts. */
export const PROCEDURAL_ELEMENT_PRESETS = Object.freeze({ chart: 'bar-chart', particles: 'particles', spectrum: 'spectrum' } as const);
/** See {@link ELEMENT_KINDS}. */
export type ElementKind = (typeof ELEMENT_KINDS)[number];

/** Colours and text of new elements; any field overrides the defaults. */
export interface ElementDefaults {
	/** Fill of shapes. Default `#4f6bed` (blue). */
	fill?: string;
	/** Stroke of lines and arrows. Default the colour that contrasts most with the scene background (`#1b1d22` or `#f4f5f7`). */
	stroke?: string;
	/** Text colour. Default as `stroke`. */
	textFill?: string;
	/** Text of a new text element. Default `"Text"`. */
	text?: string;
	/** Font family of a new text element. Default the first family of the document's font manifest, else `"sans-serif"`. */
	fontFamily?: string;
	/** Name of the new element (default none: panels show the localised type). */
	name?: string;
}

/** Shape fill of new elements. */
export const DEFAULT_ELEMENT_FILL = '#4f6bed';
const DARK_INK = '#1b1d22';
const LIGHT_INK = '#f4f5f7';

function identity(x: number, y: number): NodeTransform {
	return { x, y, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };
}

/** Relative luminance of a `#rrggbb[aa]` colour (WCAG), or 1 for anything else. */
function luminance(color: string): number {
	if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/iu.test(color)) return 1;
	const { rgb } = parseHexColor(color);
	const channel = (byte: number): number => {
		const value = byte / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel((rgb >> 16) & 0xff) + 0.7152 * channel((rgb >> 8) & 0xff) + 0.0722 * channel(rgb & 0xff);
}

/** Dark ink on a light background, light ink on a dark one. */
export function inkFor(background: string): string {
	const l = luminance(background);
	return (l + 0.05) / (luminance(DARK_INK) + 0.05) >= (luminance(LIGHT_INK) + 0.05) / (l + 0.05) ? DARK_INK : LIGHT_INK;
}

/**
 * A new element of `kind` for a scene of `size` px, centred on `center`
 * (anchor 0, so `x`/`y` are its top-left corner), with id `id`. Sizes follow
 * the scene: shapes are a quarter of the shorter side (rectangles 1.5 times
 * as wide), lines and arrows a third of the width, text half the width with a
 * size of one twelfth of the height (16..96 px). Every value is valid for the
 * document schema. Procedural kinds (CF-307) get their preset's documented
 * defaults, a seed derived from `id` and colours that show on the
 * background: a chart (two thirds of the shorter side tall, 1.4 times as
 * wide) with five labelled bars in the document's first font, particles in a
 * square of the same height, a spectrum 1.6 times as wide and 0.6 times as tall. Pure.
 */
export function createElement(
	kind: ElementKind,
	id: string,
	scene: { width: number; height: number; background: string; fonts?: CFDocument['fonts'] },
	center: { x: number; y: number },
	defaults: ElementDefaults = {}
): Node {
	const ink = inkFor(scene.background);
	const unit = Math.max(8, Math.round(Math.min(scene.width, scene.height) / 4));
	const named = defaults.name !== undefined && defaults.name.length > 0 ? { name: defaults.name.slice(0, 200) } : {};
	const base = { id, ...named, visible: true, locked: false, opacity: 1 };
	const at = (width: number, height: number): NodeTransform => identity(Math.round(center.x - width / 2), Math.round(center.y - height / 2));
	switch (kind) {
		case 'rect':
		case 'ellipse':
		case 'polygon':
		case 'star': {
			const width = kind === 'rect' ? Math.round(unit * 1.5) : unit;
			const shape: ShapeNode = { ...base, type: 'shape', shape: kind, transform: at(width, unit), width, height: unit, fill: defaults.fill ?? DEFAULT_ELEMENT_FILL };
			if (kind === 'rect') shape.cornerRadius = Math.round(unit / 12);
			if (kind === 'polygon') shape.points = 6;
			if (kind === 'star') {
				shape.points = 5;
				shape.innerRatio = 0.5;
			}
			return shape;
		}
		case 'line':
		case 'arrow': {
			const length = Math.max(16, Math.round(scene.width / 3));
			const weight = Math.max(2, Math.round(length / 60));
			const head = weight * 4;
			// Drawn from (0, head) so the arrow head fits above and below the shaft.
			const d = kind === 'line' ? `M 0 ${head} L ${length} ${head}` : `M 0 ${head} L ${length} ${head} M ${length - head} 0 L ${length} ${head} L ${length - head} ${head * 2}`;
			const path: PathNode = {
				...base,
				type: 'path',
				transform: at(length, head * 2),
				d,
				stroke: { color: defaults.stroke ?? ink, width: weight, cap: 'round', join: 'round' }
			};
			return path;
		}
		case 'text': {
			const width = Math.max(16, Math.round(scene.width / 2));
			const fontSize = Math.min(96, Math.max(16, Math.round(scene.height / 12)));
			const text: TextNode = {
				...base,
				type: 'text',
				transform: at(width, Math.round(fontSize * 1.25)),
				width,
				autoHeight: true,
				text: (defaults.text ?? 'Text').slice(0, 20_000),
				runs: [],
				paragraph: { align: 'center', lineHeight: 1.25 },
				base: {
					fontFamily: defaults.fontFamily ?? scene.fonts?.[0]?.family ?? 'sans-serif',
					fontSize,
					fontWeight: 400,
					italic: false,
					fill: defaults.textFill ?? ink,
					letterSpacing: 0
				}
			};
			return text;
		}
		case 'chart':
		case 'particles':
		case 'spectrum': {
			const preset = PROCEDURAL_ELEMENT_PRESETS[kind];
			const side = Math.max(16, Math.round((Math.min(scene.width, scene.height) * 2) / 3));
			const width = kind === 'particles' ? side : Math.round(side * (kind === 'chart' ? 1.4 : 1.6));
			const height = kind === 'spectrum' ? Math.max(16, Math.round(side * 0.6)) : side;
			const params = defaultProceduralParams(preset);
			const light = inkFor(scene.background) === DARK_INK;
			if (kind === 'chart') {
				params['labels'] = 'A, B, C, D, E';
				params['font'] = defaults.fontFamily ?? scene.fonts?.[0]?.family ?? 'sans-serif';
				params['labelColor'] = defaults.textFill ?? ink;
				params['labelSize'] = Math.min(200, Math.max(10, Math.round(side / 16)));
			} else if (kind === 'particles' && light) {
				params['colors'] = '#4f6bed, #22b8a7, #f2a93b';
			}
			const node: ProceduralNode = { ...base, type: 'procedural', transform: at(width, height), width, height, preset, seed: seedFromString(id), params };
			return node;
		}
	}
}

/** Raster formats {@link createImageElement} and `Editor.insertImage` accept. */
export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
/** Largest image file `Editor.insertImage` reads (bytes): 25 MiB. The image is stored in the document as a `data:` URL. */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

/**
 * An image node of intrinsic size `width`×`height` fitted into
 * `maxWidth`×`maxHeight` (never enlarged, aspect kept), centred on `center`,
 * `fit: 'cover'` (with the exact aspect it shows the whole picture). Pure.
 */
export function createImageElement(
	id: string,
	assetId: string,
	intrinsic: { width: number; height: number },
	box: { maxWidth: number; maxHeight: number },
	center: { x: number; y: number },
	name?: string
): ImageNode {
	const scale = Math.min(1, box.maxWidth / intrinsic.width, box.maxHeight / intrinsic.height);
	const width = Math.max(1, Math.round(intrinsic.width * scale * 100) / 100);
	const height = Math.max(1, Math.round(intrinsic.height * scale * 100) / 100);
	return {
		id,
		...(name !== undefined && name.length > 0 ? { name: name.slice(0, 200) } : {}),
		type: 'image',
		visible: true,
		locked: false,
		transform: identity(Math.round(center.x - width / 2), Math.round(center.y - height / 2)),
		opacity: 1,
		assetId,
		width,
		height,
		fit: 'cover'
	};
}

/** Video containers `Editor.insertVideo` accepts (CF-303). WebM (VP8/VP9/AV1) decodes in every Chromium; MP4 needs the browser's H.264/HEVC/AV1 decoder. */
export const VIDEO_MIME_TYPES = ['video/webm', 'video/mp4'] as const;
/** Default largest video file `Editor.insertVideo` reads (bytes): 200 MiB. */
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
/** Default longest video `Editor.insertVideo` accepts (ms): 5 minutes. */
export const MAX_VIDEO_DURATION_MS = 5 * 60 * 1000;

/**
 * A video node of intrinsic size `width`×`height` fitted into
 * `maxWidth`×`maxHeight` like {@link createImageElement}: whole media
 * (`trimInMs` 0, no `trimOutMs`), rate 1, no loop, volume 1, muted unless
 * `options.muted` is `false` (the editor unmutes videos with an audio track,
 * CF-304). Pure.
 */
export function createVideoElement(
	id: string,
	assetId: string,
	intrinsic: { width: number; height: number },
	box: { maxWidth: number; maxHeight: number },
	center: { x: number; y: number },
	name?: string,
	options: { muted?: boolean } = {}
): VideoNode {
	const { fit: _fit, type: _type, assetId: _assetId, ...frame } = createImageElement(id, assetId, intrinsic, box, center, name);
	return { ...frame, type: 'video', assetId, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: options.muted ?? true };
}

/**
 * Audio files `Editor.insertAudio` accepts (CF-304), by MIME type: WAV, MP3,
 * Ogg (Vorbis, Opus), WebM (Opus) and M4A. Browsers name some of them
 * differently, so the variants are listed; a file with an empty or generic
 * type is accepted by its extension ({@link AUDIO_FILE_EXTENSIONS}), and so is
 * a `.webm`, `.ogg` or `.m4a` file the browser types as video (browsers give
 * every `.webm` file `video/webm`): the probe then checks it has decodable
 * audio.
 */
export const AUDIO_MIME_TYPES = [
	'audio/wav',
	'audio/x-wav',
	'audio/wave',
	'audio/vnd.wave',
	'audio/mpeg',
	'audio/mp3',
	'audio/ogg',
	'audio/opus',
	'audio/webm',
	'audio/mp4',
	'audio/x-m4a',
	'audio/m4a'
] as const;
/** File extensions `Editor.insertAudio` accepts when the file has no specific MIME type. */
export const AUDIO_FILE_EXTENSIONS = ['.wav', '.mp3', '.ogg', '.oga', '.opus', '.webm', '.weba', '.m4a'] as const;
/** Video MIME types browsers give audio-only container files (`.webm` is always `video/webm`); accepted with an audio extension. */
const AUDIO_CONTAINER_VIDEO_TYPES = ['video/webm', 'video/ogg', 'video/mp4'];
/** `accept` attribute of an audio file input: {@link AUDIO_MIME_TYPES} and {@link AUDIO_FILE_EXTENSIONS}. */
export const AUDIO_ACCEPT = [...AUDIO_MIME_TYPES, ...AUDIO_FILE_EXTENSIONS].join(',');
/** Default largest audio file `Editor.insertAudio` reads (bytes): 50 MiB. */
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
/** Default longest audio `Editor.insertAudio` accepts (ms): 20 minutes. */
export const MAX_AUDIO_DURATION_MS = 20 * 60 * 1000;

/** Whether `file` looks like an audio file {@link AUDIO_MIME_TYPES} / {@link AUDIO_FILE_EXTENSIONS} cover. */
export function isAcceptedAudioFile(file: { readonly type: string; readonly name?: string }): boolean {
	const type = file.type.toLowerCase().split(';')[0]?.trim() ?? '';
	if ((AUDIO_MIME_TYPES as readonly string[]).includes(type)) return true;
	if (type !== '' && type !== 'application/octet-stream' && !AUDIO_CONTAINER_VIDEO_TYPES.includes(type)) return false;
	const name = (file.name ?? '').toLowerCase();
	return AUDIO_FILE_EXTENSIONS.some((extension) => name.endsWith(extension));
}

/**
 * An audio node (CF-304): plays its whole media (`trimInMs` 0) from the
 * scene start at volume 1. Audio nodes are never drawn; `center` is only
 * where its (zero-size) origin sits, so it is listed in Layers and selected
 * there. Pure.
 */
export function createAudioElement(id: string, assetId: string, center: { x: number; y: number }, name?: string): AudioNode {
	return {
		id,
		...(name !== undefined && name.length > 0 ? { name: name.slice(0, 200) } : {}),
		type: 'audio',
		visible: true,
		locked: false,
		transform: identity(Math.round(center.x), Math.round(center.y)),
		opacity: 1,
		assetId,
		trimInMs: 0,
		volume: 1
	};
}
